import {
  canPlayerWin,
  createPlayerState,
  losePlayer,
  postUpdatePlayer,
  preparePlayerForGame,
  resolvePlayerCollision,
  updatePlayer,
  winPlayer,
} from './player-state.js';
import {
  createEnemyState,
  createLevelState,
  createTrashcanState,
  hitFloor,
  nextRandom,
  postUpdateEnemy,
  postUpdateItem,
  postUpdateTrashcan,
  resolveBowlingBallEnemyCollision,
  resolveEnemyPlayerCollision,
  resolveEnemyCollision,
  resolveItemPlayerCollision,
  struggleTrashcan,
  updateEnemy,
  updateItem,
  updateTrashcan,
} from './entity-state.js';

export function claimSlot(input, context) {
  const slot = input?.claimSlot;
  if (!Number.isInteger(slot) || slot < 0 || slot > 3) return false;
  return !Number.isInteger(context?.slot) || slot === context.slot;
}

function moveAxis(inputs) {
  const input = inputs[0];
  if (!input) return 0;
  const left = input.left === true;
  const right = input.right === true;
  return left === right ? 0 : left ? -1 : 1;
}

function jumpHeld(inputs) {
  return inputs[0]?.jump === true;
}

function jumpPress(inputs, context) {
  const sequence = inputs[0]?.presses?.jump;
  return Number.isInteger(sequence) && sequence >= 0
    && sequence > (context?.lastConsumed ?? 0)
    ? sequence
    : null;
}

function horizontalPress(inputs, context) {
  const input = inputs[0];
  if (!input) return null;
  const left = input.left === true;
  const right = input.right === true;
  if (left === right) return null;

  const sequence = input.presses?.[left ? 'left' : 'right'];
  const lastConsumed = left
    ? (context?.lastConsumedLeft ?? context?.lastConsumed ?? 0)
    : (context?.lastConsumedRight ?? context?.lastConsumed ?? 0);
  if (!Number.isInteger(sequence) || sequence < 0 || sequence <= lastConsumed) return null;
  const axis = left ? -1 : 1;
  return { axis, sequence };
}

function holdHeld(inputs) {
  return inputs[0]?.hold === true;
}

function characterChoice(inputs) {
  const choice = inputs[0]?.characterChoice;
  return Number.isInteger(choice) && choice >= 0 && choice <= 3 ? choice : null;
}

function startPress(inputs, context) {
  const sequence = inputs[0]?.presses?.start;
  return Number.isInteger(sequence) && sequence >= 0
    && sequence > (context?.lastConsumed ?? 0)
    ? sequence
    : null;
}

function rematchPress(inputs, context) {
  const sequence = inputs[0]?.presses?.rematch;
  return Number.isInteger(sequence) && sequence >= 0
    && sequence > (context?.lastConsumed ?? 0)
    ? sequence
    : null;
}

const trashBattleQueries = Object.freeze({
  claimSlot,
  moveAxis,
  jumpHeld,
  jumpPress,
  horizontalPress,
  holdHeld,
  characterChoice,
  startPress,
  rematchPress,
});
const SLOT_CHARACTERS = Object.freeze([
  'trashmanred',
  'trashmanblue',
  'trashmangreen',
  'trashmanyellow',
]);

export { createPlayerState } from './player-state.js';
export {
  createEnemyState,
  createFloorState,
  createItemState,
  createLevelState,
  createTrashcanState,
} from './entity-state.js';

function createInitialState() {
  return {
    phase: 'waiting',
    phaseTick: 0,
    roundStart: createRoundStartState(),
    goalTicks: 0,
    goalStartedTick: null,
    roundEndTicks: 0,
    scoreStartedTick: null,
    scoreTicks: 0,
    scoreState: 0,
    gameEndReason: null,
    selectionTicks: 0,
    selectionPostTicks: 0,
    selectionCutoff: false,
    round: 0,
    winnerSlot: null,
    settings: {
      maxCoins: 10,
      lives: 3,
      maxScore: 5,
      difficulty: 'medium',
      survivalTicks: 100,
      itemSettings: { coin: 1, bowlingball: 1, star: 1, heart: 1, tnt: 1 },
    },
    levelId: 0,
    level: createLevelState(),
    players: {},
    enemies: {},
    items: {},
    trashcans: {},
    floorEffects: {},
    presentationEvents: [],
    presentationEventLog: [],
    spawnQueue: [],
    spawnCooldown: 0,
    slotClaims: {},
    rngState: 1,
    nextEntityId: 1,
    lastDeathTick: null,
  };
}

export function createRoundStartState(sequence = 0) {
  return {
    started: false,
    sequence,
    countdownTicks: 0,
    consumedStartPresses: {},
    readySlots: [],
    startedSlots: [],
    rematchReadySlots: [],
  };
}

function initializeRound(world) {
  const levelId = nextRandom(world) < 0.5 ? 0 : 1;
  world.levelId = levelId;
  world.level = createLevelState(levelId);
  world.enemies = {};
  world.items = {};
  world.trashcans = {};
  world.spawnQueue = [];
  world.spawnCooldown = 0;
  const slots = claimedSlots(world);
  const difficultyBase = { easy: 4, medium: 6, hard: 8 }[
    world.settings.difficulty
  ] ?? 6;
  const enemyCount = Math.max(difficultyBase - Math.max(slots.length - 2, 0), 2);
  const characters = ['banana', 'robdeprop', 'trashbag', 'robdeprop',
    'trashbag', 'robdeprop', 'trashbag', 'robdeprop', 'trashbag'];
  for (let index = 0; index < enemyCount; index += 1) {
    const spawn = world.level.enemySpawns[
      Math.floor(nextRandom(world) * world.level.enemySpawns.length)
    ];
    const id = `enemy:${world.nextEntityId++}`;
    world.spawnQueue.push([
      id, characters[index], spawn.x, spawn.y, spawn.direction,
    ].join('|'));
  }
  for (const spawn of world.level.trashcanSpawns) {
    const id = `trashcan:${world.nextEntityId++}`;
    world.trashcans[id] = createTrashcanState(id, spawn.x, spawn.y);
  }
  for (const player of liveEntries(world.players)) {
    const spawn = world.level.playerSpawns[player.slot];
    preparePlayerForGame(player, spawn, world.settings.lives);
  }
  world.goalTicks = 60;
  world.goalStartedTick = null;
  world.roundEndTicks = 0;
  world.scoreStartedTick = null;
  world.scoreTicks = 0;
  world.scoreState = 0;
  world.gameEndReason = null;
  world.winnerSlot = null;
  world.lastDeathTick = null;
}

export function resetRoundStart(world) {
  const sequence = Number.isInteger(world.roundStart?.sequence)
    ? world.roundStart.sequence
    : 0;
  world.roundStart = createRoundStartState(sequence);
  world.phase = 'waiting';
  world.phaseTick = 0;
}

export function updateRoundStart(world) {
  if (!world.roundStart) world.roundStart = createRoundStartState();
  const seenParticipants = new Set();
  const readySlots = Object.keys(world.slotClaims)
    .map(Number)
    .filter((slot) => Number.isInteger(slot) && slot >= 0 && slot <= 3)
    .sort((first, second) => first - second)
    .filter((slot) => {
      const participantId = world.slotClaims[slot];
      if (typeof participantId !== 'string' || seenParticipants.has(participantId)) return false;
      seenParticipants.add(participantId);
      return true;
    });
  world.roundStart.readySlots = readySlots;
  if (world.roundStart.started || readySlots.length < 2) return false;

  world.roundStart.started = true;
  world.roundStart.sequence += 1;
  world.roundStart.startedSlots = [...readySlots];
  world.phase = 'game';
  world.phaseTick = 0;
  if (world.round < 1) world.round = 1;
  return true;
}

function startNextRound(world) {
  world.roundStart.started = true;
  world.roundStart.sequence += 1;
  world.roundStart.readySlots = claimedSlots(world);
  world.roundStart.startedSlots = [...world.roundStart.readySlots];
  world.roundStart.rematchReadySlots = [];
  world.round += 1;
  world.phase = 'game';
  world.phaseTick = 0;
  initializeRound(world);
}

function updateScore(world) {
  world.scoreTicks += 1;
  const participantCount = claimedSlots(world).length;

  if (!world.gameEndReason && world.scoreState > 8
    && world.scoreTicks > 300 && participantCount < 2) {
    world.gameEndReason = 'lackOfPlayers';
    world.scoreTicks = 0;
    return false;
  }
  if (world.gameEndReason) {
    if (world.scoreTicks <= (world.gameEndReason === 'lackOfPlayers' ? 100 : 400)) {
      return false;
    }
    resetRoundStart(world);
    return true;
  }
  if (world.scoreTicks > 440) {
    startNextRound(world);
    return true;
  }
  if (world.scoreTicks > 400) world.scoreState = 11;
  else if (world.scoreTicks > 300) world.scoreState = 10;
  else if (world.scoreTicks > 20) {
    world.scoreState = Math.min(Math.floor((world.scoreTicks - 1) / 20), 9);
  }
  return false;
}

function captureSoundState(world) {
  const pick = (collection, fields) => Object.fromEntries(Object.entries(collection).map(([id, entity]) => [
    id,
    entity && Object.fromEntries(fields.map((field) => [field, entity[field]])),
  ]));
  return {
    players: pick(world.players, [
      'speedY', 'onFloor', 'holding', 'holdingId', 'kicked', 'stunned',
      'intrashcan', 'lives', 'dead', 'sprite',
    ]),
    enemies: pick(world.enemies, ['kicked', 'stunned', 'intrashcan']),
    items: pick(world.items, ['kicked', 'intrashcan', 'sprite', 'beingHeld']),
    winnerSlot: world.winnerSlot,
  };
}

export function emitGameplaySoundEvents(ctx, before, world) {
  const events = [];
  const soundNames = {
    jump: 'jump', kick: 'kick', throw: 'throw', stun: 'stun',
    trashcan: 'entertrashcan', item: 'playerhit', death: 'playerhit', victory: 'jump',
  };
  const add = (action, entityId) => {
    const event = {
      key: `trash-battle:sound:${action}:tick:${world.phaseTick}:entity:${entityId}`,
      tick: world.phaseTick,
      confirm: 'rollback-confirmed',
      action,
      name: soundNames[action],
      entityId,
    };
    events.push(event);
    if (typeof ctx.emit === 'function') ctx.emit('sound', { ...event });
  };
  for (const [id, player] of Object.entries(world.players)) {
    const old = before.players[id];
    if (!old || !player) continue;
    if (old.onFloor && old.speedY >= 0 && player.speedY < 0 && !player.stunned) add('jump', id);
    if (!old.kicked && player.kicked) add('kick', id);
    if (old.holding && !player.holding) add('throw', id);
    if (!old.stunned && player.stunned) add('stun', id);
    if (old.intrashcan !== player.intrashcan) add('trashcan', id);
    if (!old.dead && player.dead) add('death', id);
  }
  for (const [id, enemy] of Object.entries(world.enemies)) {
    const old = before.enemies[id];
    if (!old || !enemy) continue;
    if (!old.kicked && enemy.kicked) add('kick', id);
    if (!old.stunned && enemy.stunned) add('stun', id);
    if (old.intrashcan !== enemy.intrashcan) add('trashcan', id);
  }
  for (const [id, item] of Object.entries(world.items)) {
    const old = before.items[id];
    if (!old || !item) continue;
    if (!old.kicked && item.kicked) add('kick', id);
    if (old.intrashcan !== item.intrashcan) add('trashcan', id);
    if (old.sprite !== item.sprite || old.beingHeld !== item.beingHeld) add('item', id);
  }
  for (const id of Object.keys(before.items)) {
    if (!world.items[id]) add('item', id);
  }
  if (before.winnerSlot === null && world.winnerSlot !== null) {
    add('victory', `slot:${world.winnerSlot}`);
  }
  if (!Array.isArray(world.presentationEventLog)) world.presentationEventLog = [];
  const retained = world.presentationEventLog;
  const retainedKeys = new Set(retained.map((record) => JSON.parse(record).key));
  for (const event of events) {
    if (!retainedKeys.has(event.key)) retained.push(JSON.stringify(event));
  }
  if (retained.length > 128) retained.splice(0, retained.length - 128);
  return events;
}

function liveEntries(collection) {
  return Object.keys(collection).map((id) => collection[id]).filter(Boolean);
}

function retainFloorEffects(world) {
  for (const [id, effect] of Object.entries(world.floorEffects)) {
    if (!effect || !Number.isInteger(effect.tick)
      || world.phaseTick - effect.tick >= 128) {
      delete world.floorEffects[id];
      continue;
    }
    effect.age = Math.max(world.phaseTick - effect.tick, 0);
  }
  const ids = Object.keys(world.floorEffects);
  for (let index = 0; index < ids.length - 128; index += 1) {
    delete world.floorEffects[ids[index]];
  }
}

function removeStoppedParticipants(ctx, world) {
  if (typeof ctx.getStoppedParticipating !== 'function') return;

  let removed = false;
  for (const participantId of ctx.getStoppedParticipating()) {
    removed = true;
    for (const slot of Object.keys(world.slotClaims)) {
      if (world.slotClaims[slot] === participantId) delete world.slotClaims[slot];
    }
    delete world.players[participantId];
  }
  if (!removed) return;
  if (claimedSlots(world).length >= 2) return;
  if (world.phase === 'playerselection' || world.phase === 'game') {
    resetRoundStart(world);
    world.selectionTicks = 0;
    world.selectionPostTicks = 0;
    world.selectionCutoff = false;
  }
}

function admitSlotClaims(ctx, world) {
  if (typeof ctx.discoverParticipants !== 'function') return;

  for (let slot = 0; slot < 4; slot += 1) {
    if (world.slotClaims[slot] !== undefined) continue;
    const winners = ctx.discoverParticipants(trashBattleQueries.claimSlot, 1, { slot });
    if (winners.length === 0) continue;

    const participantId = winners[0];
    world.slotClaims[slot] = participantId;
    if (world.players[participantId]) continue;

    const spawn = world.level.playerSpawns[slot];
    world.players[participantId] = createPlayerState({
      id: participantId,
      slot,
      character: SLOT_CHARACTERS[slot],
      selectedCharacter: null,
      x: spawn.x,
      y: spawn.y,
      lastX: spawn.x,
      lastY: spawn.y,
      direction: spawn.direction,
      sprite: `stand_${spawn.direction}`,
    });
  }
}

function claimedSlots(world) {
  return Object.keys(world.slotClaims)
    .map(Number)
    .filter((slot) => Number.isInteger(slot) && slot >= 0 && slot <= 3
      && world.players[world.slotClaims[slot]])
    .sort((first, second) => first - second);
}

function updateWaitingStart(ctx, world) {
  const slots = claimedSlots(world);
  world.roundStart.readySlots = slots;
  if (slots.length < 2) {
    world.roundStart.countdownTicks = 0;
    return false;
  }

  if (world.roundStart.countdownTicks > 0) {
    world.roundStart.countdownTicks -= 1;
    if (world.roundStart.countdownTicks === 0) {
      world.phase = 'playerselection';
      world.phaseTick = 0;
      world.selectionTicks = 400;
      world.selectionPostTicks = 0;
      world.selectionCutoff = false;
      return true;
    }
    return false;
  }

  for (const slot of slots) {
    const player = world.players[world.slotClaims[slot]];
    const sequence = queryGameplay(ctx, player, 'startPress', {
      lastConsumed: world.roundStart.consumedStartPresses[player.id] ?? 0,
    });
    if (sequence === null) continue;
    player.consumedPresses.start = sequence;
    world.roundStart.consumedStartPresses[player.id] = sequence;
    world.roundStart.countdownTicks = 100;
    return true;
  }
  return false;
}

function updateCharacterSelection(ctx, world) {
  const slots = claimedSlots(world);
  world.roundStart.readySlots = slots;
  if (slots.length < 2) {
    resetRoundStart(world);
    return false;
  }

  const participantIds = slots.map((slot) => world.slotClaims[slot]).sort();
  const selected = new Set(participantIds
    .map((id) => world.players[id].selectedCharacter)
    .filter(Number.isInteger));
  for (const participantId of participantIds) {
    const player = world.players[participantId];
    if (Number.isInteger(player.selectedCharacter)) continue;
    const choice = queryGameplay(ctx, player, 'characterChoice');
    if (!Number.isInteger(choice) || selected.has(choice)) {
      continue;
    }
    selected.add(choice);
    player.selectedCharacter = choice;
    player.character = SLOT_CHARACTERS[choice];
  }

  if (!world.selectionCutoff) {
    const complete = participantIds.every((id) => (
      Number.isInteger(world.players[id].selectedCharacter)
    ));
    if (complete) {
      world.selectionCutoff = true;
      world.selectionTicks = 0;
      world.selectionPostTicks = 40;
    } else if (world.selectionTicks > 0) {
      world.selectionTicks -= 1;
      if (world.selectionTicks > 0) return false;
    }
  }

  if (!world.selectionCutoff) {
    const assigned = new Set(participantIds
      .map((id) => world.players[id].selectedCharacter)
      .filter(Number.isInteger));
    for (const slot of slots) {
      const player = world.players[world.slotClaims[slot]];
      if (Number.isInteger(player.selectedCharacter)) continue;
      const preferred = !assigned.has(slot) ? slot
        : [0, 1, 2, 3].find((choice) => !assigned.has(choice));
      player.selectedCharacter = preferred;
      player.character = SLOT_CHARACTERS[preferred];
      assigned.add(preferred);
    }
    world.selectionCutoff = true;
    world.selectionPostTicks = 40;
  }

  if (world.selectionPostTicks > 0) {
    world.selectionPostTicks -= 1;
    if (world.selectionPostTicks > 0) return false;
  }
  if (!updateRoundStart(world)) return false;
  initializeRound(world);
  return true;
}

function isAdmittedPlayer(world, player) {
  return world.slotClaims[player.slot] === player.id && !player.dead;
}

function queryGameplay(ctx, player, name, context = {}) {
  if (typeof ctx.query !== 'function') return null;
  if (typeof ctx.isParticipant === 'function' && !ctx.isParticipant(player.id)) return null;
  if (typeof ctx.isParticipant !== 'function' && typeof ctx.participants === 'function') {
    const participants = ctx.participants();
    if (!Array.isArray(participants) || !participants.includes(player.id)) return null;
  }
  return ctx.query(player.id, Object.freeze(context), name);
}

function consumeHorizontalPress(player, press) {
  if (press.axis < 0) player.consumedPresses.left = press.sequence;
  if (press.axis > 0) player.consumedPresses.right = press.sequence;
}

function horizontalPressContext(player) {
  return {
    lastConsumedLeft: player.consumedPresses.left,
    lastConsumedRight: player.consumedPresses.right,
  };
}

function handleRestrictedPlayerInput(ctx, world, player) {
  if (player.intrashcan) {
    const trashcan = world.trashcans[player.trashcanId];
    if (!trashcan || trashcan.struggleRestricted > 0) return true;
    const jump = queryGameplay(ctx, player, 'jumpPress', {
      lastConsumed: player.consumedPresses.jump,
    });
    if (jump !== null && struggleTrashcan(world, trashcan, 'jump')) {
      player.consumedPresses.jump = jump;
      return true;
    }
    const horizontal = queryGameplay(ctx, player, 'horizontalPress', horizontalPressContext(player));
    if (horizontal && struggleTrashcan(
      world,
      trashcan,
      horizontal.axis < 0 ? 'left' : 'right',
    )) consumeHorizontalPress(player, horizontal);
    return true;
  }

  if (player.beingHeld) {
    const holder = world.players[player.beingHeldId];
    if (!holder || holder.holdTicksLeft <= 0) return true;
    const horizontal = queryGameplay(ctx, player, 'horizontalPress', horizontalPressContext(player));
    if (horizontal) {
      holder.holdTicksLeft = Math.max(holder.holdTicksLeft - 10, 0);
      consumeHorizontalPress(player, horizontal);
    }
    return true;
  }
  return false;
}

function queryNormalPlayerControls(ctx, player, readHoldHeld) {
  const controls = {
    left: false,
    right: false,
    jump: false,
    hold: player.holding ? readHoldHeld(player) : false,
    jumpPress: null,
    horizontalPress: null,
  };

  if (player.stunned) {
    controls.horizontalPress = queryGameplay(
      ctx,
      player,
      'horizontalPress',
      horizontalPressContext(player),
    );
    controls.left = controls.horizontalPress?.axis < 0;
    controls.right = controls.horizontalPress?.axis > 0;
    return controls;
  }

  const axis = queryGameplay(ctx, player, 'moveAxis') ?? 0;
  controls.left = axis < 0;
  controls.right = axis > 0;
  if (player.onFloor || player.speedY < 0) {
    controls.jump = queryGameplay(ctx, player, 'jumpHeld') === true;
  }
  if (player.onFloor) {
    controls.jumpPress = queryGameplay(ctx, player, 'jumpPress', {
      lastConsumed: player.consumedPresses.jump,
    });
  }
  return controls;
}

function beginActiveGameTick(world, canonicalTick) {
  const players = liveEntries(world.players);
  if (world.roundEndTicks > 0) {
    world.roundEndTicks -= 1;
    if (world.roundEndTicks === 0) {
      world.phase = 'score';
      world.scoreStartedTick = canonicalTick;
      world.scoreTicks = 0;
      world.scoreState = 0;
      world.gameEndReason = players.some((player) => (
        player.totalScore >= world.settings.maxScore
      )) ? 'somebodyWon' : null;
    }
    return false;
  }

  const alive = players.filter((player) => !player.dead);
  let winner = players.find((player) => (
    player.coins >= world.settings.maxCoins && canPlayerWin(world, player)
  ));
  if (!winner && (alive.length === 0 || (alive.length === 1
    && world.lastDeathTick !== null
    && world.lastDeathTick + world.settings.survivalTicks < world.phaseTick))) {
    winner = alive.length === 1 && canPlayerWin(world, alive[0]) ? alive[0] : null;
    if (alive.length === 0 || winner) world.roundEndTicks = 100;
  }
  if (winner) {
    world.winnerSlot = winner.slot;
    winPlayer(world, winner);
    for (const player of players) if (player.id !== winner.id) losePlayer(player);
    world.roundEndTicks = 100;
  }
  if (world.roundEndTicks > 0) return false;

  if (world.goalTicks > 0) {
    if (!Number.isInteger(world.goalStartedTick)) world.goalStartedTick = world.phaseTick;
    world.goalTicks -= 1;
    if (world.goalTicks === 0) world.goalStartedTick = null;
  }
  return world.goalTicks === 0;
}

function step(ctx) {
  const world = ctx.state;
  removeStoppedParticipants(ctx, world);
  if (world.phase === 'waiting') {
    admitSlotClaims(ctx, world);
    updateWaitingStart(ctx, world);
  }
  if (world.phase === 'playerselection') {
    if (updateCharacterSelection(ctx, world)) return;
  }
  if (world.phase === 'score' && updateScore(world)) return;
  if (world.phase === 'game') {
    const soundState = captureSoundState(world);
    const canonicalTick = Number.isInteger(ctx.tick) ? ctx.tick : world.phaseTick;
    const shouldSimulate = beginActiveGameTick(world, canonicalTick);
    if (!shouldSimulate) {
      emitGameplaySoundEvents(ctx, soundState, world);
      world.phaseTick += 1;
      return;
    }
    if (world.spawnQueue.length > 0 && world.spawnCooldown === 0) {
      const encoded = world.spawnQueue.shift();
      const [id, character, x, y, direction] = encoded.split('|');
      world.enemies[id] = createEnemyState(id, character, Number(x), Number(y), direction);
      world.spawnCooldown = 50;
    }
    if (world.spawnCooldown > 0) world.spawnCooldown -= 1;
    retainFloorEffects(world);

    const playerIds = Object.keys(world.players);
    const holdReads = new Map();
    const readHoldHeld = (player) => {
      if (!isAdmittedPlayer(world, player)) return false;
      if (!holdReads.has(player.id)) {
        holdReads.set(player.id, queryGameplay(ctx, player, 'holdHeld') === true);
      }
      return holdReads.get(player.id);
    };
    for (const playerId of playerIds) {
      const player = world.players[playerId];
      if (!player) continue;
      if (isAdmittedPlayer(world, player)) {
        if ((player.intrashcan && !player.setOutOfTrashcan) || player.beingHeld) {
          updatePlayer(world, player, null, { hitFloor });
          handleRestrictedPlayerInput(ctx, world, player);
        } else {
          const controls = queryNormalPlayerControls(ctx, player, readHoldHeld);
          const acted = updatePlayer(world, player, controls, { hitFloor });
          if (acted.jumpPressActed) player.consumedPresses.jump = controls.jumpPress;
          if (acted.horizontalPressActed) consumeHorizontalPress(player, controls.horizontalPress);
        }
      } else {
        updatePlayer(world, player, null, { hitFloor });
      }
      for (const otherId of playerIds) {
        if (otherId === playerId) continue;
        const other = world.players[otherId];
        if (other) resolvePlayerCollision(world, player, other, readHoldHeld);
      }
    }
    const enemyIds = Object.keys(world.enemies);
    for (const enemyId of enemyIds) {
      const enemy = world.enemies[enemyId];
      if (!enemy || enemy.beingHeld) continue;
      updateEnemy(world, enemy);
      if (!world.enemies[enemyId] || enemy.beingHeld || enemy.kicked >= 2) continue;
      for (const otherId of enemyIds) {
        if (otherId === enemyId) continue;
        const other = world.enemies[otherId];
        if (other && !other.beingHeld) resolveEnemyCollision(enemy, other);
      }
      for (const playerId of playerIds) {
        const player = world.players[playerId];
        if (player) resolveEnemyPlayerCollision(world, enemy, player, readHoldHeld);
      }
    }
    const itemIds = Object.keys(world.items);
    for (const itemId of itemIds) {
      const item = world.items[itemId];
      if (!item) continue;
      updateItem(world, item);
      if (!world.items[itemId] || item.intrashcan || item.beingHeld) continue;
      for (const playerId of playerIds) {
        const player = world.players[playerId];
        if (player) resolveItemPlayerCollision(world, item, player, readHoldHeld);
      }
      if (world.items[itemId] && item.character === 'bowlingball' && !item.intrashcan
        && !item.beingHeld) {
        for (const enemyId of enemyIds) {
          const enemy = world.enemies[enemyId];
          if (enemy) resolveBowlingBallEnemyCollision(item, enemy);
        }
      }
    }
    for (const trashcan of liveEntries(world.trashcans)) updateTrashcan(world, trashcan);

    for (const player of liveEntries(world.players)) postUpdatePlayer(world, player);
    for (const enemy of liveEntries(world.enemies)) postUpdateEnemy(world, enemy);
    for (const item of liveEntries(world.items)) postUpdateItem(world, item);
    for (const trashcan of liveEntries(world.trashcans)) postUpdateTrashcan(world, trashcan);
    emitGameplaySoundEvents(ctx, soundState, world);
  }
  world.phaseTick += 1;
}

export function createTrashBattleGame() {
  return {
    initialState: createInitialState,
    queries: trashBattleQueries,
    step,
    dt: 50,
    autoDiscoverParticipants: false,
  };
}
