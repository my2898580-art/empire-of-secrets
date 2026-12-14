
const crypto = require("crypto");

const MIN_PLAYERS = 4;
const MAX_PLAYERS = 16;
const TOTAL_ROUNDS = 5;

const TIMERS = {
  discussion: 15,
  publicVoting: 15,
  policeGuess: 15
};

const ROLE_POINTS = {
  King: 1500,
  Queen: 1000,
  Minister: 800,
  Soldier: 500,
  Police: 100,
  Thief: 100,
  Commoner: 50
};

// ==========================================
// RANDOM ROLE ASSIGNMENT
// ==========================================

function secureShuffle(items) {
  const result = [...items];

  for (let i = result.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }

  return result;
}

function buildRolePool(playerCount) {
  if (
    !Number.isInteger(playerCount) ||
    playerCount < MIN_PLAYERS ||
    playerCount > MAX_PLAYERS
  ) {
    throw new Error(
      `A match requires ${MIN_PLAYERS}–${MAX_PLAYERS} players.`
    );
  }

  const roles = [
    "King",
    "Police",
    "Thief",
    "Minister"
  ];

  if (playerCount >= 5) roles.push("Queen");
  if (playerCount >= 6) roles.push("Commoner");
  if (playerCount >= 7) roles.push("Soldier");

  while (roles.length < playerCount) {
    roles.push("Commoner");
  }

  return roles;
}

function assignRoles(players) {
  if (!Array.isArray(players)) {
    throw new Error("Players must be an array.");
  }

  const ids = players.map((player) => player.id);

  if (ids.some((id) => !id)) {
    throw new Error("Every player must have a valid ID.");
  }

  if (new Set(ids).size !== ids.length) {
    throw new Error("Duplicate player IDs are not allowed.");
  }

  const roles = secureShuffle(buildRolePool(players.length));
  const shuffledPlayers = secureShuffle(players);

  return shuffledPlayers.map((player, index) => ({
    playerId: player.id,
    role: roles[index]
  }));
}

// ==========================================
// ROUND CREATION
// ==========================================

function createRoundState(roundNumber, players) {
  if (
    !Number.isInteger(roundNumber) ||
    roundNumber < 1 ||
    roundNumber > TOTAL_ROUNDS
  ) {
    throw new Error("Invalid round number.");
  }

  return {
    roundNumber,
    totalRounds: TOTAL_ROUNDS,
    phase: "role_reveal",
    timers: { ...TIMERS },
    assignments: assignRoles(players),
    votes: [],
    policeGuess: null,
    result: null,
    scores: {}
  };
}

// ==========================================
// MATCH CREATION
// ==========================================

function createMatchState(players) {
  if (!Array.isArray(players)) {
    throw new Error("Players must be an array.");
  }

  if (
    players.length < MIN_PLAYERS ||
    players.length > MAX_PLAYERS
  ) {
    throw new Error(
      `A match requires ${MIN_PLAYERS}–${MAX_PLAYERS} players.`
    );
  }

  const playerIds = players.map((player) => player.id);

  if (
    playerIds.some((id) => !id) ||
    new Set(playerIds).size !== playerIds.length
  ) {
    throw new Error("Every player must have a unique ID.");
  }

  const cumulativeScores = {};

  for (const player of players) {
    cumulativeScores[player.id] = 0;
  }

  return {
    totalRounds: TOTAL_ROUNDS,
    currentRound: 1,
    phase: "in_progress",
    players: players.map((player) => ({
      id: player.id,
      name: player.name
    })),
    cumulativeScores,
    roundHistory: [],
    round: createRoundState(1, players)
  };
}

// ==========================================
// ROUND SCORING
// ==========================================

function calculateRoundScores(assignments, policeGuessPlayerId) {
  const thief = assignments.find(
    (item) => item.role === "Thief"
  );

  const police = assignments.find(
    (item) => item.role === "Police"
  );

  if (!thief || !police) {
    throw new Error("Round must contain a Police and a Thief.");
  }

  const policeCorrect =
    policeGuessPlayerId === thief.playerId;

  const thiefCaught = policeCorrect;
  const pointsByPlayer = {};

  for (const assignment of assignments) {
    const { playerId, role } = assignment;

    if (role === "Police") {
      pointsByPlayer[playerId] = policeCorrect ? 100 : 0;
    } else if (role === "Thief") {
      pointsByPlayer[playerId] = thiefCaught ? 0 : 100;
    } else {
      pointsByPlayer[playerId] = ROLE_POINTS[role];
    }
  }

  return {
    thiefPlayerId: thief.playerId,
    policePlayerId: police.playerId,
    policeGuessPlayerId: policeGuessPlayerId || null,
    policeCorrect,
    thiefCaught,
    pointsByPlayer
  };
}

// ==========================================
// RESOLVE ROUND
// ==========================================

function resolveRound(match, policeGuessPlayerId) {
  if (!match || match.phase !== "in_progress") {
    throw new Error("There is no active match.");
  }

  if (match.round.result) {
    throw new Error("This round has already been resolved.");
  }

  const validPlayerIds = match.players.map(
    (player) => player.id
  );

  if (
    policeGuessPlayerId !== null &&
    policeGuessPlayerId !== undefined &&
    !validPlayerIds.includes(policeGuessPlayerId)
  ) {
    throw new Error("Invalid Police guess.");
  }

  const result = calculateRoundScores(
    match.round.assignments,
    policeGuessPlayerId || null
  );

  for (const [playerId, points] of Object.entries(
    result.pointsByPlayer
  )) {
    match.cumulativeScores[playerId] += points;
  }

  match.round.result = result;
  match.round.phase = "round_result";

  match.roundHistory.push({
    roundNumber: match.currentRound,
    result,
    cumulativeScores: { ...match.cumulativeScores }
  });

  return match;
}

// ==========================================
// ADVANCE TO NEXT ROUND
// ==========================================

function startNextRound(match) {
  if (!match || match.phase !== "in_progress") {
    throw new Error("There is no active match.");
  }

  if (!match.round.result) {
    throw new Error("The current round is not finished.");
  }

  if (match.currentRound >= TOTAL_ROUNDS) {
    match.phase = "completed";
    match.round.phase = "match_complete";
    return match;
  }

  match.currentRound += 1;

  match.round = createRoundState(
    match.currentRound,
    match.players
  );

  return match;
}

// ==========================================
// FINAL LEADERBOARD
// ==========================================

function getFinalLeaderboard(match) {
  if (!match) {
    throw new Error("Match not found.");
  }

  return match.players
    .map((player) => ({
      playerId: player.id,
      name: player.name,
      score: match.cumulativeScores[player.id] || 0
    }))
    .sort((a, b) => b.score - a.score);
}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {
  MIN_PLAYERS,
  MAX_PLAYERS,
  TOTAL_ROUNDS,
  TIMERS,
  ROLE_POINTS,
  buildRolePool,
  assignRoles,
  createRoundState,
  createMatchState,
  calculateRoundScores,
  resolveRound,
  startNextRound,
  getFinalLeaderboard
};
