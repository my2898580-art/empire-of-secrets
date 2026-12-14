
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

  if (playerCount >= 5) {
    roles.push("Queen");
  }

  if (playerCount >= 6) {
    roles.push("Commoner");
  }

  if (playerCount >= 7) {
    roles.push("Soldier");
  }

  while (roles.length < playerCount) {
    roles.push("Commoner");
  }

  return roles;
}

function assignRoles(players) {
  if (!Array.isArray(players)) {
    throw new Error("Players must be an array.");
  }

  const playerCount = players.length;

  const ids = players.map((player) => player.id);

  if (ids.some((id) => !id)) {
    throw new Error("Every player must have a valid ID.");
  }

  if (new Set(ids).size !== playerCount) {
    throw new Error("Duplicate player IDs are not allowed.");
  }

  const roles = secureShuffle(
    buildRolePool(playerCount)
  );

  const shuffledPlayers = secureShuffle(players);

  return shuffledPlayers.map((player, index) => ({
    playerId: player.id,
    role: roles[index]
  }));
}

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

module.exports = {
  MIN_PLAYERS,
  MAX_PLAYERS,
  TOTAL_ROUNDS,
  TIMERS,
  ROLE_POINTS,
  buildRolePool,
  assignRoles,
  createRoundState
};
