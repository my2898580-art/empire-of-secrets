
const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const crypto = require("crypto");

const {
  MIN_PLAYERS,
  MAX_PLAYERS,
  TOTAL_ROUNDS,
  TIMERS,
  createMatchState,
  resolveRound,
  startNextRound,
  getFinalLeaderboard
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

const rooms = new Map();
const ROOM_CODE_LENGTH = 5;

// ==========================================
// COMMUNICATION
// ==========================================

function send(socket, data) {
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(data));
  }
}

function sendError(socket, message) {
  send(socket, {
    type: "error",
    message
  });
}

function broadcast(room, data) {
  for (const player of room.players) {
    if (player.connected) {
      send(player.socket, data);
    }
  }
}

function getMatchPlayer(room, playerId) {
  if (!room.match) return null;

  return room.match.players.find(
    (player) => player.id === playerId
  );
}

function getRoundPlayer(room, playerId) {
  if (!room.match) return null;

  return room.match.round.assignments.find(
    (item) => item.playerId === playerId
  );
}

// ==========================================
// ROOM UTILITIES
// ==========================================

function createRoomCode() {
  const characters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;

  do {
    code = "";

    for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
      code += characters[crypto.randomInt(characters.length)];
    }
  } while (rooms.has(code));

  return code;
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
  broadcast(room, {
    type: "room_update",
    room: getRoomState(room)
  });
}

function cleanName(value) {
  if (typeof value !== "string") return "";

  return value
    .trim()
    .replace(/[<>]/g, "")
    .slice(0, 18);
}

// ==========================================
// TIMER MANAGEMENT
// ==========================================

function clearRoomTimer(room) {
  if (room.timer) {
    clearTimeout(room.timer);
    room.timer = null;
  }
}

function startPhaseTimer(room, seconds, callback) {
  clearRoomTimer(room);

  const endsAt = Date.now() + seconds * 1000;

  room.match.round.endsAt = endsAt;

  broadcast(room, {
    type: "phase_timer",
    phase: room.match.round.phase,
    duration: seconds,
    endsAt
  });

  room.timer = setTimeout(() => {
    room.timer = null;
    callback();
  }, seconds * 1000);
}

// ==========================================
// ROUND PLAYER INFORMATION
// ==========================================

function getPublicPlayers(room) {
  return room.match.players.map((player) => ({
    id: player.id,
    name: player.name
  }));
}

function getVoteSummary(room) {
  const counts = {};

  for (const player of room.match.players) {
    counts[player.id] = 0;
  }

  for (const vote of room.match.round.votes) {
    counts[vote.targetId] =
      (counts[vote.targetId] || 0) + 1;
  }

  return room.match.players.map((player) => ({
    playerId: player.id,
    name: player.name,
    votes: counts[player.id] || 0
  }));
}

// ==========================================
// DISCUSSION PHASE
// ==========================================

function startDiscussion(room) {
  const round = room.match.round;

  round.phase = "discussion";

  broadcast(room, {
    type: "phase_changed",
    phase: "discussion",
    roundNumber: room.match.currentRound,
    totalRounds: TOTAL_ROUNDS,
    players: getPublicPlayers(room)
  });

  startPhaseTimer(
    room,
    TIMERS.discussion,
    () => startPublicVoting(room)
  );
}

// ==========================================
// PUBLIC VOTING PHASE
// ==========================================

function startPublicVoting(room) {
  const round = room.match.round;

  if (room.match.phase !== "in_progress") return;

  round.phase = "public_voting";
  round.votes = [];

  broadcast(room, {
    type: "phase_changed",
    phase: "public_voting",
    roundNumber: room.match.currentRound,
    players: getPublicPlayers(room),
    message: "Vote for the player you suspect is the Thief."
  });

  startPhaseTimer(
    room,
    TIMERS.publicVoting,
    () => revealVotingResults(room)
  );
}

function submitPublicVote(socket, targetId) {
  const room = rooms.get(socket.roomCode);

  if (!room || !room.match) {
    sendError(socket, "Match not found.");
    return;
  }

  const match = room.match;
  const round = match.round;

  if (match.phase !== "in_progress" ||
      round.phase !== "public_voting") {
    sendError(socket, "Public voting is not active.");
    return;
  }

  const voterId = socket.playerId;

  if (!getMatchPlayer(room, voterId)) {
    sendError(socket, "You are not part of this match.");
    return;
  }

  if (!getMatchPlayer(room, targetId)) {
    sendError(socket, "Invalid vote target.");
    return;
  }

  const alreadyVoted = round.votes.some(
    (vote) => vote.voterId === voterId
  );

  if (alreadyVoted) {
    sendError(socket, "You have already voted this round.");
    return;
  }

  round.votes.push({
    voterId,
    targetId
  });

  send(socket, {
    type: "vote_submitted",
    message: "Your vote has been recorded."
  });

  const connectedPlayers = match.players.filter((player) => {
    const roomPlayer = room.players.find(
      (item) => item.id === player.id
    );

    return roomPlayer && roomPlayer.connected;
  });

  if (round.votes.length >= connectedPlayers.length) {
    revealVotingResults(room);
  }
}

// ==========================================
// VOTING RESULTS
// ==========================================

function revealVotingResults(room) {
  if (room.match.round.phase !== "public_voting") {
    return;
  }

  clearRoomTimer(room);

  const round = room.match.round;
  const results = getVoteSummary(room);

  round.phase = "voting_results";

  broadcast(room, {
    type: "voting_results",
    roundNumber: room.match.currentRound,
    results,
    totalVotes: round.votes.length,
    totalPlayers: room.match.players.length,
    message: "Public voting results are revealed."
  });

  startPoliceGuess(room);
}

// ==========================================
// POLICE OFFICIAL GUESS
// ==========================================

function startPoliceGuess(room) {
  const round = room.match.round;

  round.phase = "police_guess";
  round.policeGuess = null;

  const police = round.assignments.find(
    (item) => item.role === "Police"
  );

  const policePlayer = room.players.find(
    (player) => player.id === police.playerId
  );

  broadcast(room, {
    type: "phase_changed",
    phase: "police_guess",
    roundNumber: room.match.currentRound,
    message: "The Police is making the official guess."
  });

  if (policePlayer && policePlayer.connected) {
    send(policePlayer.socket, {
      type: "police_guess_required",
      players: getPublicPlayers(room),
      votingResults: getVoteSummary(room),
      duration: TIMERS.policeGuess
    });
  }

  startPhaseTimer(
    room,
    TIMERS.policeGuess,
    () => finishRound(room, null)
  );
}

function submitPoliceGuess(socket, targetId) {
  const room = rooms.get(socket.roomCode);

  if (!room || !room.match) {
    sendError(socket, "Match not found.");
    return;
  }

  const round = room.match.round;

  if (room.match.phase !== "in_progress" ||
      round.phase !== "police_guess") {
    sendError(socket, "The official guess phase is not active.");
    return;
  }

  const police = round.assignments.find(
    (item) => item.role === "Police"
  );

  if (!police || police.playerId !== socket.playerId) {
    sendError(socket, "Only the Police can make the official guess.");
    return;
  }

  if (!getMatchPlayer(room, targetId)) {
    sendError(socket, "Invalid guess target.");
    return;
  }

  if (round.policeGuess !== null) {
    sendError(socket, "The official guess has already been made.");
    return;
  }

  round.policeGuess = targetId;

  clearRoomTimer(room);
  finishRound(room, targetId);
}

// ==========================================
// ROUND RESULT AND SCORING
// ==========================================

function finishRound(room, policeGuessPlayerId) {
  const match = room.match;
  const round = match.round;

  if (!match || match.phase !== "in_progress") return;
  if (round.result) return;

  clearRoomTimer(room);

  try {
    resolveRound(match, policeGuessPlayerId);

    const result = round.result;

    const playerNames = {};

    for (const player of match.players) {
      playerNames[player.id] = player.name;
    }

    const publicAssignments = round.assignments.map(
      (assignment) => ({
        playerId: assignment.playerId,
        name: playerNames[assignment.playerId],
        role: assignment.role
      })
    );

    const resultData = {
      type: "round_result",
      roundNumber: match.currentRound,
      totalRounds: TOTAL_ROUNDS,
      thiefPlayerId: result.thiefPlayerId,
      thiefName: playerNames[result.thiefPlayerId],
      policePlayerId: result.policePlayerId,
      policeName: playerNames[result.policePlayerId],
      policeGuessPlayerId: result.policeGuessPlayerId,
      policeGuessName: result.policeGuessPlayerId
        ? playerNames[result.policeGuessPlayerId]
        : null,
      policeCorrect: result.policeCorrect,
      thiefCaught: result.thiefCaught,
      assignments: publicAssignments,
      pointsByPlayer: result.pointsByPlayer,
      cumulativeScores: { ...match.cumulativeScores }
    };

    broadcast(room, resultData);

    if (match.currentRound === TOTAL_ROUNDS) {
      startNextRound(match);

      broadcast(room, {
        type: "match_completed",
        leaderboard: getFinalLeaderboard(match),
        totalRounds: TOTAL_ROUNDS
      });
    } else {
      broadcast(room, {
        type: "next_round_ready",
        completedRound: match.currentRound,
        nextRound: match.currentRound + 1,
        hostId: room.hostId
      });
    }

  } catch (error) {
    console.error("Round resolution error:", error);
    broadcast(room, {
      type: "game_error",
      message: "There was a problem resolving this round."
    });
  }
}

// ==========================================
// START NEXT ROUND
// ==========================================

function advanceRound(socket) {
  const room = rooms.get(socket.roomCode);

  if (!room || !room.match) {
    sendError(socket, "Match not found.");
    return;
  }

  if (room.hostId !== socket.playerId) {
    sendError(socket, "Only the host can start the next round.");
    return;
  }

  if (room.match.phase !== "in_progress") {
    sendError(socket, "The match is already complete.");
    return;
  }

  if (!room.match.round.result) {
    sendError(socket, "The current round has not finished.");
    return;
  }

  try {
    startNextRound(room.match);

    startRound(room);

  } catch (error) {
    sendError(socket, error.message);
  }
}

// ==========================================
// START A ROUND
// ==========================================

function startRound(room) {
  const match = room.match;
  const round = match.round;

  const playerNames = {};

  for (const player of match.players) {
    playerNames[player.id] = player.name;
  }

  // Each player receives only their own role.
  for (const player of match.players) {
    const roomPlayer = room.players.find(
      (item) => item.id === player.id
    );

    if (!roomPlayer || !roomPlayer.connected) continue;

    const assignment = round.assignments.find(
      (item) => item.playerId === player.id
    );

    send(roomPlayer.socket, {
      type: "role_assigned",
      role: assignment.role,
      roundNumber: match.currentRound,
      totalRounds: TOTAL_ROUNDS
    });
  }

  broadcast(room, {
    type: "round_started",
    roundNumber: match.currentRound,
    totalRounds: TOTAL_ROUNDS,
    players: getPublicPlayers(room),
    cumulativeScores: { ...match.cumulativeScores }
  });

  startDiscussion(room);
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
    room.match = createMatchState(
      connectedPlayers.map((player) => ({
        id: player.id,
        name: player.name
      }))
    );

    room.matchStarted = true;

    room.match.players.forEach((player) => {
      playerNamesSafe(room, player.id);
    });

    broadcast(room, {
      type: "game_started",
      totalPlayers: connectedPlayers.length,
      totalRounds: TOTAL_ROUNDS
    });

    startRound(room);

    console.log(
      `Match started in room ${room.code} with ${connectedPlayers.length} players.`
    );

  } catch (error) {
    console.error("Match start error:", error);
    sendError(socket, "Unable to start the match.");
  }
}

function playerNamesSafe(room, playerId) {
  return room.players.find(
    (player) => player.id === playerId
  )?.name || "Player";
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

  if (!room.players.some(
    (player) => player.id === room.hostId
  )) {
    room.hostId = room.players[0].id;
  }

  broadcastRoom(room);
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
    timer: null,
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
        joinRoom(socket, data.roomCode, data.name);
        break;

      case "leave_room":
        removePlayer(socket);
        send(socket, { type: "left_room" });
        break;

      case "start_game":
        startMatch(socket);
        break;

      case "submit_vote":
        submitPublicVote(socket, data.targetId);
        break;

      case "police_guess":
        submitPoliceGuess(socket, data.targetId);
        break;

      case "next_round":
        advanceRound(socket);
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
// SERVER START
// ==========================================

const PORT = process.env.PORT || 3000;

server.listen(PORT, "0.0.0.0", () => {
  console.log(
    `EMPIRE OF SECRETS server running on port ${PORT}`
  );
});
