
const connectionStatus = document.getElementById("connectionStatus");

const playerNameInput = document.getElementById("playerName");
const roomCodeInput = document.getElementById("roomCodeInput");

const createRoomBtn = document.getElementById("createRoomBtn");
const joinRoomBtn = document.getElementById("joinRoomBtn");
const copyCodeBtn = document.getElementById("copyCodeBtn");
const leaveRoomBtn = document.getElementById("leaveRoomBtn");
const startGameBtn = document.getElementById("startGameBtn");

const homeMessage = document.getElementById("homeMessage");
const lobbyMessage = document.getElementById("lobbyMessage");

const roomCodeDisplay = document.getElementById("roomCodeDisplay");
const playerCount = document.getElementById("playerCount");
const playerGrid = document.getElementById("playerGrid");
const lobbyStatus = document.getElementById("lobbyStatus");

let socket = null;
let currentRoom = null;
let currentPlayerId = null;
let reconnectTimer = null;

const MIN_PLAYERS = 4;
const MAX_PLAYERS = 16;

function showScreen(screenId) {
  document.querySelectorAll(".screen").forEach((screen) => {
    screen.classList.remove("active");
  });

  document.getElementById(screenId).classList.add("active");
}

function setHomeMessage(message, isError = false) {
  homeMessage.textContent = message;
  homeMessage.style.color = isError ? "#e47777" : "#9299aa";
}

function setLobbyMessage(message, isError = false) {
  lobbyMessage.textContent = message;
  lobbyMessage.style.color = isError ? "#e47777" : "#9299aa";
}

function connect() {
  if (
    socket &&
    (
      socket.readyState === WebSocket.OPEN ||
      socket.readyState === WebSocket.CONNECTING
    )
  ) {
    return;
  }

  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  socket = new WebSocket(`${protocol}//${location.host}`);

  socket.addEventListener("open", () => {
    connectionStatus.textContent = "● Connected";
    connectionStatus.className = "connection-status online";
    clearTimeout(reconnectTimer);
  });

  socket.addEventListener("message", (event) => {
    let data;

    try {
      data = JSON.parse(event.data);
    } catch {
      return;
    }

    handleServerMessage(data);
  });

  socket.addEventListener("close", () => {
    connectionStatus.textContent = "● Disconnected";
    connectionStatus.className = "connection-status offline";

    reconnectTimer = setTimeout(connect, 3000);
  });

  socket.addEventListener("error", () => {
    connectionStatus.textContent = "● Connection error";
    connectionStatus.className = "connection-status offline";
  });
}

function sendMessage(data) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    setHomeMessage("Not connected to the server. Please wait.", true);
    return false;
  }

  socket.send(JSON.stringify(data));
  return true;
}

function handleServerMessage(data) {
  switch (data.type) {
    case "connected":
      break;

    case "room_joined":
      currentPlayerId = data.playerId;
      updateRoom(data.room);
      showScreen("lobbyScreen");
      setLobbyMessage("Welcome to the empire.");
      break;

    case "room_update":
      updateRoom(data.room);
      break;

    case "left_room":
      currentRoom = null;
      currentPlayerId = null;
      showScreen("homeScreen");
      setHomeMessage("You left the room.");
      break;

    case "error":
      setHomeMessage(data.message, true);
      setLobbyMessage(data.message, true);
      break;

    default:
      console.warn("Unknown server message:", data.type);
  }
}

function updateRoom(room) {
  if (!room) return;

  currentRoom = room;

  roomCodeDisplay.textContent = room.roomCode;
  playerCount.textContent = room.playerCount;
  lobbyStatus.textContent =
    room.playerCount >= MIN_PLAYERS
      ? "Ready to begin"
      : `Need ${MIN_PLAYERS - room.playerCount} more`;

  playerGrid.innerHTML = "";

  room.players.forEach((player) => {
    const card = document.createElement("div");
    card.className = "player-card";

    const avatar = document.createElement("div");
    avatar.className = "player-avatar";
    avatar.textContent = player.name.charAt(0).toUpperCase();

    const name = document.createElement("strong");
    name.textContent = player.name;

    card.appendChild(avatar);
    card.appendChild(name);

    if (player.isHost) {
      const hostTag = document.createElement("span");
      hostTag.className = "host-tag";
      hostTag.textContent = "HOST";
      card.appendChild(hostTag);
    }

    playerGrid.appendChild(card);
  });

  const emptySlots = MAX_PLAYERS - room.playerCount;

  for (let i = 0; i < emptySlots; i++) {
    const slot = document.createElement("div");
    slot.className = "player-card empty-slot";

    const avatar = document.createElement("div");
    avatar.className = "player-avatar";
    avatar.textContent = "+";

    const label = document.createElement("strong");
    label.textContent = "Waiting";

    slot.appendChild(avatar);
    slot.appendChild(label);
    playerGrid.appendChild(slot);
  }

  const isHost = room.hostId === currentPlayerId;

  startGameBtn.disabled =
    !isHost || room.playerCount < MIN_PLAYERS;

  if (!isHost) {
    setLobbyMessage("Waiting for the host to start the game.");
  } else if (room.playerCount < MIN_PLAYERS) {
    setLobbyMessage(
      `At least ${MIN_PLAYERS} players are required to start.`
    );
  } else {
    setLobbyMessage("Your empire is ready. The host can start the game.");
  }
}

createRoomBtn.addEventListener("click", () => {
  const name = playerNameInput.value.trim();

  if (!name) {
    setHomeMessage("Enter your player name first.", true);
    playerNameInput.focus();
    return;
  }

  if (name.length > 18) {
    setHomeMessage("Name must be 18 characters or fewer.", true);
    return;
  }

  setHomeMessage("Creating your room...");

  sendMessage({
    type: "create_room",
    name
  });
});

joinRoomBtn.addEventListener("click", () => {
  const name = playerNameInput.value.trim();
  const roomCode = roomCodeInput.value.trim().toUpperCase();

  if (!name) {
    setHomeMessage("Enter your player name first.", true);
    playerNameInput.focus();
    return;
  }

  if (roomCode.length !== 5) {
    setHomeMessage("Enter a valid 5-character room code.", true);
    roomCodeInput.focus();
    return;
  }

  setHomeMessage("Joining the room...");

  sendMessage({
    type: "join_room",
    name,
    roomCode
  });
});

copyCodeBtn.addEventListener("click", async () => {
  if (!currentRoom) return;

  try {
    await navigator.clipboard.writeText(currentRoom.roomCode);
    setLobbyMessage("Room code copied.");
  } catch {
    setLobbyMessage("Copy unavailable. Room code: " + currentRoom.roomCode);
  }
});

leaveRoomBtn.addEventListener("click", () => {
  if (!currentRoom) return;

  sendMessage({
    type: "leave_room"
  });
});

startGameBtn.addEventListener("click", () => {
  if (!currentRoom) return;

  setLobbyMessage(
    "Game start will be enabled when the match system is implemented."
  );
});

roomCodeInput.addEventListener("input", () => {
  roomCodeInput.value = roomCodeInput.value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 5);
});

connect();
