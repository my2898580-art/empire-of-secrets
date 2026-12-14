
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

const MIN_PLAYERS = 4;
const MAX_PLAYERS = 16;

let socket = null;
let currentRoom = null;
let currentPlayerId = null;
let assignedRole = null;
let reconnectTimer = null;
let countdownInterval = null;

let currentRound = 1;
let totalRounds = 5;
let currentPhase = "waiting";
let gamePlayers = [];
let cumulativeScores = {};
let votingResults = [];
let phaseEndsAt = null;

let voteSubmitted = false;
let policeGuessAvailable = false;
let policeGuessSubmitted = false;

const ROLE_DETAILS = {
  King: {
    symbol: "♛",
    description: "The ruler of the empire."
  },
  Queen: {
    symbol: "♕",
    description: "Royal power and influence."
  },
  Minister: {
    symbol: "⚜",
    description: "A trusted figure of the empire."
  },
  Soldier: {
    symbol: "⚔",
    description: "The defender of the kingdom."
  },
  Police: {
    symbol: "★",
    description: "Find the Thief."
  },
  Thief: {
    symbol: "♠",
    description: "Stay hidden and escape."
  },
  Commoner: {
    symbol: "●",
    description: "An ordinary citizen of the empire."
  }
};

// ==========================================
// BASIC HELPERS
// ==========================================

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

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[character]);
}

function sendMessage(data) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    setHomeMessage("Not connected to the server. Please wait.", true);
    return false;
  }

  socket.send(JSON.stringify(data));
  return true;
}

function getPlayerName(playerId) {
  const player = gamePlayers.find(
    (item) => item.id === playerId
  );

  return player ? player.name : "Unknown player";
}

function stopCountdown() {
  clearInterval(countdownInterval);
  countdownInterval = null;
  phaseEndsAt = null;
}

function startCountdown() {
  clearInterval(countdownInterval);

  countdownInterval = setInterval(() => {
    if (!phaseEndsAt) return;

    const remaining = Math.max(
      0,
      Math.ceil((phaseEndsAt - Date.now()) / 1000)
    );

    const timer = document.getElementById("phaseCountdown");

    if (timer) {
      timer.textContent = remaining;
    }

    if (remaining <= 0) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }
  }, 250);
}

function showGameNotice(message, isError = false) {
  const gameScreen = document.getElementById("gameScreen");
  let notice = document.getElementById("gameNotice");

  if (!notice) {
    notice = document.createElement("p");
    notice.id = "gameNotice";
    notice.className = "message";
    gameScreen.prepend(notice);
  }

  notice.textContent = message;
  notice.style.color = isError ? "#e47777" : "#d8b46a";
}

// ==========================================
// SERVER CONNECTION
// ==========================================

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

// ==========================================
// SERVER MESSAGE HANDLER
// ==========================================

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

    case "game_started":
      totalRounds = data.totalRounds || 5;
      showScreen("gameScreen");
      renderWaitingScreen("Preparing the first round...");
      break;

    case "role_assigned":
      assignedRole = data.role;
      currentRound = data.roundNumber;
      totalRounds = data.totalRounds || 5;

      voteSubmitted = false;
      policeGuessAvailable = false;
      policeGuessSubmitted = false;

      renderRoleCard();
      break;

    case "round_started":
      currentRound = data.roundNumber;
      totalRounds = data.totalRounds;
      gamePlayers = data.players || [];
      cumulativeScores = data.cumulativeScores || cumulativeScores;

      voteSubmitted = false;
      policeGuessAvailable = false;
      policeGuessSubmitted = false;
      votingResults = [];

      showScreen("gameScreen");
      renderRoleCard();
      break;

    case "phase_changed":
      currentPhase = data.phase;

      if (data.players) {
        gamePlayers = data.players;
      }

      renderCurrentPhase(data);
      break;

    case "phase_timer":
      phaseEndsAt = data.endsAt;
      startCountdown();
      break;

    case "vote_submitted":
      voteSubmitted = true;
      renderVotingScreen();
      showGameNotice("Your public vote has been recorded.");
      break;

    case "voting_results":
      votingResults = data.results || [];
      currentPhase = "voting_results";
      stopCountdown();
      renderVotingResults();
      break;

    case "police_guess_required":
      policeGuessAvailable = true;
      votingResults = data.votingResults || votingResults;
      currentPhase = "police_guess";
      renderPoliceGuessScreen();
      break;

    case "round_result":
      stopCountdown();
      currentPhase = "round_result";
      cumulativeScores = data.cumulativeScores || cumulativeScores;
      renderRoundResult(data);
      break;

    case "next_round_ready":
      stopCountdown();
      currentPhase = "next_round_ready";
      renderNextRoundScreen(data);
      break;

    case "match_completed":
      stopCountdown();
      currentPhase = "completed";
      renderFinalLeaderboard(data.leaderboard || []);
      break;

    case "left_room":
      stopCountdown();

      currentRoom = null;
      currentPlayerId = null;
      assignedRole = null;

      showScreen("homeScreen");
      setHomeMessage("You left the room.");
      break;

    case "error":
      if (document.getElementById("gameScreen").classList.contains("active")) {
        showGameNotice(data.message, true);
      } else if (document.getElementById("lobbyScreen").classList.contains("active")) {
        setLobbyMessage(data.message, true);
      } else {
        setHomeMessage(data.message, true);
      }
      break;

    case "game_error":
      showGameNotice(data.message, true);
      break;

    default:
      console.warn("Unknown server message:", data.type);
  }
}

// ==========================================
// LOBBY
// ==========================================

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

    if (player.connected === false) {
      const disconnected = document.createElement("span");
      disconnected.className = "host-tag";
      disconnected.textContent = "OFFLINE";
      card.appendChild(disconnected);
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
    !isHost ||
    room.playerCount < MIN_PLAYERS ||
    room.matchStarted;

  if (room.matchStarted) {
    setLobbyMessage("The match has already started.");
  } else if (!isHost) {
    setLobbyMessage("Waiting for the host to start the game.");
  } else if (room.playerCount < MIN_PLAYERS) {
    setLobbyMessage(
      `At least ${MIN_PLAYERS} players are required to start.`
    );
  } else {
    setLobbyMessage("Your empire is ready. The host can start the game.");
  }
}

// ==========================================
// GAME SCREEN LAYOUT
// ==========================================

function gameHeader(title, subtitle = "") {
  return `
    <div class="game-header">
      <p class="eyebrow">EMPIRE OF SECRETS</p>
      <h2>${escapeHtml(title)}</h2>
      <p class="game-subtitle">${escapeHtml(subtitle)}</p>
      <div class="round-indicator">
        ROUND ${currentRound} / ${totalRounds}
      </div>
    </div>
  `;
}

function roleCardMarkup() {
  const details = ROLE_DETAILS[assignedRole];

  if (!details) return "";

  return `
    <div class="panel role-card-small">
      <div class="role-card-symbol">${details.symbol}</div>
      <div>
        <span class="muted-label">YOUR SECRET ROLE</span>
        <h3>${escapeHtml(assignedRole)}</h3>
        <p>${escapeHtml(details.description)}</p>
      </div>
    </div>
  `;
}

function timerMarkup() {
  return `
    <div class="timer-panel">
      <span>TIME REMAINING</span>
      <strong id="phaseCountdown">15</strong>
      <small>SECONDS</small>
    </div>
  `;
}

function renderWaitingScreen(message) {
  const gameScreen = document.getElementById("gameScreen");

  gameScreen.innerHTML = `
    ${gameHeader("The empire awakens")}
    <div class="panel game-panel">
      <div class="loading-symbol">♛</div>
      <h3>${escapeHtml(message)}</h3>
      <p class="message">Stay ready, your round is about to begin.</p>
    </div>
  `;
}

// ==========================================
// ROLE REVEAL
// ==========================================

function renderRoleCard() {
  const details = ROLE_DETAILS[assignedRole];

  if (!details) return;

  const gameScreen = document.getElementById("gameScreen");

  gameScreen.innerHTML = `
    ${gameHeader("Your secret identity")}
    <div class="panel role-reveal-panel">
      <div class="role-symbol-large">${details.symbol}</div>
      <p class="eyebrow">YOUR ROLE THIS ROUND</p>
      <h1>${escapeHtml(assignedRole)}</h1>
      <p>${escapeHtml(details.description)}</p>
      <div class="secret-warning">
        Keep your identity secret. Other players cannot see your role.
      </div>
    </div>
    <p class="message">
      Your role will remain visible to you during the round.
    </p>
  `;
}

// ==========================================
// PHASE ROUTER
// ==========================================

function renderCurrentPhase(data) {
  stopCountdown();

  switch (data.phase) {
    case "discussion":
      renderDiscussionScreen();
      break;

    case "public_voting":
      voteSubmitted = false;
      renderVotingScreen();
      break;

    case "police_guess":
      renderPoliceWaitingScreen();
      break;

    default:
      renderWaitingScreen("The empire is moving...");
  }
}

// ==========================================
// DISCUSSION
// ==========================================

function renderDiscussionScreen() {
  const gameScreen = document.getElementById("gameScreen");

  gameScreen.innerHTML = `
    ${gameHeader("Discussion")}
    ${roleCardMarkup()}
    <div class="panel game-panel">
      <div class="phase-icon">⚖</div>
      <h3>Who is the Thief?</h3>
      <p>
        Discuss with the other players.
        Watch their behaviour and choose carefully.
      </p>
      ${timerMarkup()}
    </div>
    <div class="panel player-list-panel">
      <h3>Players in this round</h3>
      <div class="game-player-list">
        ${gamePlayers.map((player) => `
          <div class="game-player-row">
            <span class="mini-avatar">${escapeHtml(player.name.charAt(0).toUpperCase())}</span>
            <strong>${escapeHtml(player.name)}</strong>
          </div>
        `).join("")}
      </div>
    </div>
  `;

  if (phaseEndsAt) startCountdown();
}

// ==========================================
// PUBLIC VOTING
// ==========================================

function renderVotingScreen() {
  const gameScreen = document.getElementById("gameScreen");

  gameScreen.innerHTML = `
    ${gameHeader("Public voting")}
    ${roleCardMarkup()}
    <div class="panel game-panel">
      <div class="phase-icon">⚔</div>
      <h3>Who do you suspect?</h3>
      <p>Select one player you believe is the Thief.</p>
      ${timerMarkup()}
    </div>

    <div class="panel player-list-panel">
      <h3>Cast your vote</h3>
      <div class="vote-grid">
        ${gamePlayers.map((player) => `
          <button
            class="vote-button"
            data-player-id="${escapeHtml(player.id)}"
            ${voteSubmitted ? "disabled" : ""}
          >
            <span class="mini-avatar">
              ${escapeHtml(player.name.charAt(0).toUpperCase())}
            </span>
            <strong>${escapeHtml(player.name)}</strong>
            <small>VOTE</small>
          </button>
        `).join("")}
      </div>
      <p class="message" id="voteStatus">
        ${voteSubmitted ? "Your vote has been recorded." : "You can vote only once."}
      </p>
    </div>
  `;

  gameScreen.querySelectorAll(".vote-button").forEach((button) => {
    button.addEventListener("click", () => {
      if (voteSubmitted) return;

      const targetId = button.dataset.playerId;

      if (!targetId) return;

      const sent = sendMessage({
        type: "submit_vote",
        targetId
      });

      if (sent) {
        voteSubmitted = true;
        renderVotingScreen();
      }
    });
  });

  if (phaseEndsAt) startCountdown();
}

// ==========================================
// VOTING RESULTS
// ==========================================

function renderVotingResults() {
  const gameScreen = document.getElementById("gameScreen");

  const sortedResults = [...votingResults].sort(
    (a, b) => b.votes - a.votes
  );

  gameScreen.innerHTML = `
    ${gameHeader("Public voting results")}
    <div class="panel game-panel">
      <div class="phase-icon">📜</div>
      <h3>The votes are revealed</h3>
      <p>These results are public. They do not decide who gets caught.</p>
    </div>

    <div class="panel player-list-panel">
      <h3>Vote count</h3>
      ${sortedResults.map((item) => `
        <div class="result-row">
          <strong>${escapeHtml(item.name)}</strong>
          <span>${item.votes} vote${item.votes === 1 ? "" : "s"}</span>
        </div>
      `).join("")}
    </div>

    <div class="panel game-panel">
      <h3>The Police must decide</h3>
      <p>The official guess comes next. Only the Police's choice decides the result.</p>
    </div>
  `;
}

// ==========================================
// POLICE GUESS
// ==========================================

function renderPoliceWaitingScreen() {
  const gameScreen = document.getElementById("gameScreen");

  gameScreen.innerHTML = `
    ${gameHeader("Police decision")}
    <div class="panel game-panel">
      <div class="phase-icon">★</div>
      <h3>The Police is making the official guess</h3>
      <p>
        Public voting has ended. The Police is reviewing the results
        and making a separate decision.
      </p>
      ${timerMarkup()}
    </div>
  `;

  if (phaseEndsAt) startCountdown();
}

function renderPoliceGuessScreen() {
  const gameScreen = document.getElementById("gameScreen");

  if (!policeGuessAvailable || policeGuessSubmitted) {
    renderPoliceWaitingScreen();
    return;
  }

  gameScreen.innerHTML = `
    ${gameHeader("Your official guess")}
    ${roleCardMarkup()}

    <div class="panel game-panel">
      <div class="phase-icon">★</div>
      <h3>You are the Police</h3>
      <p>
        Review the public voting results.
        Now choose who you believe is the Thief.
      </p>
      ${timerMarkup()}
    </div>

    <div class="panel player-list-panel">
      <h3>Public voting results</h3>
      ${votingResults.map((item) => `
        <div class="result-row">
          <strong>${escapeHtml(item.name)}</strong>
          <span>${item.votes} vote${item.votes === 1 ? "" : "s"}</span>
        </div>
      `).join("")}
    </div>

    <div class="panel player-list-panel">
      <h3>Make your official guess</h3>
      <div class="vote-grid">
        ${gamePlayers.map((player) => `
          <button
            class="guess-button"
            data-player-id="${escapeHtml(player.id)}"
          >
            <span class="mini-avatar">
              ${escapeHtml(player.name.charAt(0).toUpperCase())}
            </span>
            <strong>${escapeHtml(player.name)}</strong>
            <small>SELECT</small>
          </button>
        `).join("")}
      </div>
    </div>
  `;

  gameScreen.querySelectorAll(".guess-button").forEach((button) => {
    button.addEventListener("click", () => {
      if (policeGuessSubmitted) return;

      const targetId = button.dataset.playerId;

      if (!targetId) return;

            const sent = sendMessage({
        type: "police_guess",
        targetId
      });

      if (sent) {
        policeGuessSubmitted = true;
        renderWaitingScreen("Your official guess has been submitted.");
      } else {
        showGameNotice("Connection lost. Your guess was not submitted. Try again.", true);
      }
    });
  });

  if (phaseEndsAt) startCountdown();
}

// ==========================================
// ROUND RESULT
// ==========================================

function renderRoundResult(data) {
  window.lastRoundResult = data;

  const gameScreen = document.getElementById("gameScreen");

  const reaction = data.thiefCaught
    ? "Aah.. pett pett!"
    : "Ayye pattiche ayyayye pattiche!";

  gameScreen.innerHTML = `
    ${gameHeader("Round result")}
    <div class="panel game-panel result-celebration">
      <div class="phase-icon">${data.thiefCaught ? "⚖" : "♠"}</div>
      <h2 class="animated-reaction">${escapeHtml(reaction)}</h2>
      <h3>${data.thiefCaught ? "The Thief was caught!" : "The Thief escaped!"}</h3>
      <p>
        The Thief was
        <strong>${escapeHtml(data.thiefName)}</strong>.
      </p>
      <p>
        Police:
        <strong>${escapeHtml(data.policeName)}</strong>
      </p>
      <p>
        Official guess:
        <strong>${escapeHtml(data.policeGuessName || "No guess")}</strong>
      </p>
      <p>
        ${data.policeCorrect
          ? "The Police guessed correctly."
          : "The Police did not identify the Thief."}
      </p>
    </div>

    <div class="panel player-list-panel">
      <h3>Secret identities revealed</h3>
      ${data.assignments.map((item) => `
        <div class="result-row">
          <strong>${escapeHtml(item.name)}</strong>
          <span>${escapeHtml(item.role)}</span>
        </div>
      `).join("")}
    </div>

    <div class="panel player-list-panel">
      <h3>Round ${data.roundNumber} points</h3>
      ${data.assignments.map((item) => `
        <div class="result-row">
          <strong>${escapeHtml(item.name)}</strong>
          <span>+${data.pointsByPlayer[item.playerId] || 0}</span>
        </div>
      `).join("")}
    </div>

    <div class="panel player-list-panel">
      <h3>Cumulative leaderboard</h3>
      ${data.assignments
        .map((item) => ({
          name: item.name,
          score: data.cumulativeScores[item.playerId] || 0
        }))
        .sort((a, b) => b.score - a.score)
        .map((item, index) => `
          <div class="result-row">
            <strong>${index + 1}. ${escapeHtml(item.name)}</strong>
            <span>${item.score} pts</span>
          </div>
        `).join("")}
    </div>
  `;
}

// ==========================================
// NEXT ROUND
// ==========================================

function renderNextRoundScreen(data) {
  const gameScreen = document.getElementById("gameScreen");
  const result = window.lastRoundResult;

  const resultMarkup = result ? `
    <div class="panel game-panel">
      <h3>Round ${result.roundNumber} completed</h3>
      <p>
        ${result.thiefCaught
          ? "The Police caught the Thief."
          : "The Thief escaped."}
      </p>
    </div>
  ` : "";

  const isHost = currentPlayerId === data.hostId;

  gameScreen.innerHTML = `
    ${gameHeader("Round completed")}
    ${resultMarkup}
    <div class="panel game-panel">
      <div class="phase-icon">♛</div>
      <h3>Prepare for round ${data.nextRound}</h3>
      <p>New roles will be randomly assigned to every player.</p>
      ${isHost
        ? `<button class="primary-button" id="nextRoundBtn">
             Start round ${data.nextRound}
           </button>`
        : `<p class="message">Waiting for the host to start the next round.</p>`
      }
    </div>
  `;

  const nextRoundBtn = document.getElementById("nextRoundBtn");

  if (nextRoundBtn) {
    nextRoundBtn.addEventListener("click", () => {
      nextRoundBtn.disabled = true;
      nextRoundBtn.textContent = "Preparing...";

      sendMessage({
        type: "next_round"
      });
    });
  }
}

// ==========================================
// FINAL LEADERBOARD
// ==========================================

function renderFinalLeaderboard(leaderboard) {
  const gameScreen = document.getElementById("gameScreen");

  const winner = leaderboard.length > 0
    ? leaderboard[0]
    : null;

  gameScreen.innerHTML = `
    ${gameHeader("Empire completed")}
    <div class="panel game-panel winner-panel">
      <div class="phase-icon">👑</div>
      <h2>THE EMPIRE HAS SPOKEN</h2>
      ${winner
        ? `<h1 class="winner-name">${escapeHtml(winner.name)}</h1>
           <p>Champion of the Empire</p>
           <h3>${winner.score} points</h3>`
        : `<p>No winner available.</p>`
      }
    </div>

    <div class="panel player-list-panel">
      <h3>Final leaderboard</h3>
      ${leaderboard.map((player, index) => `
        <div class="result-row">
          <strong>${index + 1}. ${escapeHtml(player.name)}</strong>
          <span>${player.score} pts</span>
        </div>
      `).join("")}
    </div>

    <div class="panel game-panel">
      <p class="message">
        All five rounds are complete. Thank you for playing EMPIRE OF SECRETS.
      </p>
    </div>
  `;
}

// ==========================================
// CREATE ROOM
// ==========================================

createRoomBtn.addEventListener("click", () => {
  const name = playerNameInput.value.trim();

  if (!name) {
    setHomeMessage("Enter your player name first.", true);
    playerNameInput.focus();
    return;
  }

  setHomeMessage("Creating your room...");

  sendMessage({
    type: "create_room",
    name
  });
});

// ==========================================
// JOIN ROOM
// ==========================================

joinRoomBtn.addEventListener("click", () => {
  const name = playerNameInput.value.trim();

  const roomCode = roomCodeInput.value
    .trim()
    .toUpperCase();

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

// ==========================================
// COPY ROOM CODE
// ==========================================

copyCodeBtn.addEventListener("click", async () => {
  if (!currentRoom) return;

  try {
    await navigator.clipboard.writeText(currentRoom.roomCode);
    setLobbyMessage("Room code copied.");
  } catch {
    setLobbyMessage("Room code: " + currentRoom.roomCode);
  }
});

// ==========================================
// LEAVE ROOM
// ==========================================

leaveRoomBtn.addEventListener("click", () => {
  if (!currentRoom) return;

  sendMessage({
    type: "leave_room"
  });
});

// ==========================================
// START MATCH
// ==========================================

startGameBtn.addEventListener("click", () => {
  if (!currentRoom) return;

  if (currentRoom.playerCount < MIN_PLAYERS) {
    setLobbyMessage("At least four players are required.", true);
    return;
  }

  startGameBtn.disabled = true;
  setLobbyMessage("Preparing the empire...");

  sendMessage({
    type: "start_game"
  });
});

// ==========================================
// ROOM CODE INPUT
// ==========================================

roomCodeInput.addEventListener("input", () => {
  roomCodeInput.value = roomCodeInput.value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 5);
});

// ==========================================
// INITIALIZE
// ==========================================

connect();
