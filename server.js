
const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const crypto = require("crypto");

const {
  assignRoles,
  MIN_PLAYERS,
  MAX_PLAYERS
} = require("./game-engine");

// ==========================================
// SERVER SETUP
// ==========================================

const app = express();
const server = http.createServer(app);

const wss = new WebSocket.Server({
  server,
  maxPayload: 10 * 1024
});

app.use(express.static("public"));

app.get("/health", (req, res) => {
  res.json({
    status: "online",
    game: "EMPIRE OF SECRETS",
    server: "running"
  });
});

// ==========================================
// GAME CONFIGURATION
// ==========================================

const rooms = new Map();
const ROOM_CODE_LENGTH = 5;

// ==========================================
// ROOM UTILITIES
// ==========================================

function createRoomCode() {
  const characters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;

  do {
    code = "";

    for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
      code += characters[
        crypto.randomInt(0, characters.length)
      ];
    }
  } while (rooms.has(code));

  return code;
}

function send(socket, data) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(data));
  }
}

function sendError(socket, message) {
  send(socket, {
    type: "error",
    message
  });
}

function getRoomState(room) {
  return {
    roomCode: room.code,
    hostId: room.hostId,

    players: room.players.map((player) => ({
      id: player.id,
      name: player.name,
      isHost: player.id === room.hostId,
      connected: player.connected
    })),

    playerCount: room.players.length,
    maxPlayers: MAX_PLAYERS,
    matchStarted: room.matchStarted
  };
}

function broadcastRoom(room) {
  const state = getRoomState(room);

  for (const player of room.players) {
    if (player.connected) {
      send(player.socket, {
        type: "room_update",
        room: state
      });
    }
  }
}

// ==========================================
// PLAYER MANAGEMENT
// ==========================================

function removePlayer(socket) {
  const roomCode = socket.roomCode;
  const playerId = socket.playerId;

  if (!roomCode) return;

  const room = rooms.get(roomCode);

  socket.roomCode = null;
  socket.playerId = null;

  if (!room) return;

  // During a match, preserve the player's
  // seat and secret role for possible reconnect.
  if (room.matchStarted) {
    const player = room.players.find(
      (item) => item.id === playerId
    );

    if (player) {
      player.connected = false;
      broadcastRoom(room);
    }

    return;
  }

  room.players = room.players.filter(
    (player) => player.id !== playerId
  );

  if (room.players.length === 0) {
    rooms.delete(roomCode);
    return;
  }

  // Transfer host to the next available player.
  if (!room.players.some(
    (player) => player.id === room.hostId
  )) {
    room.hostId = room.players[0].id;
  }

  broadcastRoom(room);
}

function cleanName(value) {
  if (typeof value !== "string") return "";

  return value
    .trim()
    .replace(/[<>]/g, "")
    .slice(0, 18);
}

// ==========================================
// CREATE ROOM
// ==========================================

function createRoom(socket, name) {
  if (socket.roomCode) {
    removePlayer(socket);
  }

  const playerName = cleanName(name);

  if (!playerName) {
    sendError(socket, "Enter a valid player name.");
    return;
  }

  const code = createRoomCode();
  const playerId = crypto.randomUUID();

  const player = {
    id: playerId,
    name: playerName,
    socket,
    connected: true
  };

  const room = {
    code,
    hostId: playerId,
    players: [player],
    matchStarted: false,
    match: null,
    createdAt: Date.now()
  };

  rooms.set(code, room);

  socket.roomCode = code;
  socket.playerId = playerId;

  send(socket, {
    type: "room_joined",
    playerId,
    room: getRoomState(room)
  });

  broadcastRoom(room);
}

// ==========================================
// JOIN ROOM
// ==========================================

function joinRoom(socket, roomCode, name) {
  if (socket.roomCode) {
    removePlayer(socket);
  }

  const code = typeof roomCode === "string"
    ? roomCode.trim().toUpperCase()
    : "";

  const room = rooms.get(code);

  if (!room) {
    sendError(socket, "Room not found. Check the room code.");
    return;
  }

  if (room.matchStarted) {
    sendError(socket, "This match has already started.");
    return;
  }

  if (room.players.length >= MAX_PLAYERS) {
    sendError(socket, "This room is full.");
    return;
  }

  const playerName = cleanName(name);

  if (!playerName) {
    sendError(socket, "Enter a valid player name.");
    return;
  }

  const nameExists = room.players.some(
    (player) =>
      player.name.toLowerCase() === playerName.toLowerCase()
  );

  if (nameExists) {
    sendError(socket, "That player name is already in this room.");
    return;
  }

  const playerId = crypto.randomUUID();

  const player = {
    id: playerId,
    name: playerName,
    socket,
    connected: true
  };

  room.players.push(player);

  socket.roomCode = code;
  socket.playerId = playerId;

  send(socket, {
    type: "room_joined",
    playerId,
    room: getRoomState(room)
  });

  broadcastRoom(room);
}

// ==========================================
// START MATCH
// ==========================================

function startMatch(socket) {
  if (!socket.roomCode) {
    sendError(socket, "You are not in a room.");
    return;
  }

  const room = rooms.get(socket.roomCode);

  if (!room) {
    sendError(socket, "Room not found.");
    return;
  }

  if (room.hostId !== socket.playerId) {
    sendError(socket, "Only the host can start the match.");
    return;
  }

  if (room.matchStarted) {
    sendError(socket, "The match has already started.");
    return;
  }

  const connectedPlayers = room.players.filter(
    (player) =>
      player.connected &&
      player.socket.readyState === WebSocket.OPEN
  );

  if (
    connectedPlayers.length < MIN_PLAYERS ||
    connectedPlayers.length > MAX_PLAYERS
  ) {
    sendError(
      socket,
      `The match requires ${MIN_PLAYERS}–${MAX_PLAYERS} connected players.`
    );
    return;
  }

  try {
    // Assign roles randomly on the server.
    const assignments = assignRoles(
      connectedPlayers.map((player) => ({
        id: player.id
      }))
    );

    room.matchStarted = true;

    room.match = {
      roundNumber: 1,
      phase: "role_reveal",
      assignments,
      votes: [],
      policeGuess: null,
      result: null,
      startedAt: Date.now()
    };

    // Send each player only their own role.
    for (const player of connectedPlayers) {
      const assignment = assignments.find(
        (item) => item.playerId === player.id
      );

      send(player.socket, {
        type: "role_assigned",
        role: assignment.role,
        roundNumber: 1
      });

      send(player.socket, {
        type: "game_started",
        roundNumber: 1,
        totalPlayers: connectedPlayers.length,
        players: connectedPlayers.map((item) => ({
          id: item.id,
          name: item.name
        }))
      });
    }

    broadcastRoom(room);

    console.log(
      `Match started in room ${room.code} with ${connectedPlayers.length} players.`
    );

  } catch (error) {
    console.error("Match start error:", error);
    sendError(socket, "Unable to start the match.");
  }
}

// ==========================================
// WEBSOCKET CONNECTION
// ==========================================

wss.on("connection", (socket) => {
  socket.roomCode = null;
  socket.playerId = null;

  send(socket, {
    type: "connected",
    message: "Connected to EMPIRE OF SECRETS."
  });

  socket.on("message", (rawMessage) => {
    let data;

    try {
      data = JSON.parse(rawMessage.toString());
    } catch {
      sendError(socket, "Invalid message format.");
      return;
    }

    if (!data || typeof data.type !== "string") {
      sendError(socket, "Invalid request.");
      return;
    }

    switch (data.type) {
      case "create_room":
        createRoom(socket, data.name);
        break;

      case "join_room":
        joinRoom(
          socket,
          data.roomCode,
          data.name
        );
        break;

      case "leave_room":
        removePlayer(socket);

        send(socket, {
          type: "left_room"
        });
        break;

      case "start_game":
        startMatch(socket);
        break;

      case "get_room": {
        if (!socket.roomCode) {
          sendError(socket, "You are not in a room.");
          break;
        }

        const room = rooms.get(socket.roomCode);

        if (room) {
          send(socket, {
            type: "room_update",
            room: getRoomState(room)
          });
        }

        break;
      }

      default:
        sendError(socket, "Unknown request type.");
    }
  });

  socket.on("close", () => {
    removePlayer(socket);
  });

  socket.on("error", (error) => {
    console.error("WebSocket error:", error.message);
    removePlayer(socket);
  });
});

// ==========================================
// START SERVER
// ==========================================

const PORT = process.env.PORT || 3000;

server.listen(PORT, "0.0.0.0", () => {
  console.log(
    `EMPIRE OF SECRETS server running on port ${PORT}`
  );
});
