'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

const moduleUrl = pathToFileURL(path.resolve(__dirname, '../js/trash-battle-game.js')).href;

test('Trash Battle factory exposes independent canonical state and worker metadata', async () => {
  const { createLevelState, createTrashBattleGame } = await import(moduleUrl);
  const game = createTrashBattleGame();

  assert.equal(typeof game.initialState, 'function');
  assert.equal(typeof game.step, 'function');
  assert.equal(game.dt, 50);
  assert.equal(game.autoDiscoverParticipants, false);
  assert.deepEqual(Object.keys(game.queries), [
    'claimSlot', 'moveAxis', 'jumpHeld', 'jumpPress', 'horizontalPress', 'holdHeld',
    'characterChoice', 'startPress', 'rematchPress',
  ]);
  for (const predicate of Object.values(game.queries)) assert.equal(typeof predicate, 'function');
  assert.equal(Object.getPrototypeOf(game.queries), Object.prototype);

  const expectedState = {
    phase: 'waiting',
    phaseTick: 0,
    roundStart: {
      started: false, sequence: 0, countdownTicks: 0,
      consumedStartPresses: {},
      readySlots: [], startedSlots: [], rematchReadySlots: [],
    },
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
      maxCoins: 10, lives: 3, maxScore: 5, difficulty: 'medium', survivalTicks: 100,
      itemSettings: { coin: 1, bowlingball: 1, star: 1, heart: 1, tnt: 1 },
    },
    levelId: 0,
    level: createLevelState(0),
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
  const first = game.initialState();
  const second = game.initialState();

  assert.deepEqual(first, expectedState);
  assert.deepEqual(second, expectedState);
  assert.notEqual(first, second);
  for (const field of [
    'roundStart', 'settings', 'level', 'players', 'enemies', 'items', 'trashcans', 'floorEffects',
    'slotClaims',
  ]) {
    assert.equal(Object.getPrototypeOf(first[field]), Object.prototype, `${field} is plain`);
    assert.notEqual(first[field], second[field], `${field} is not shared between states`);
  }
  assert.ok(Array.isArray(first.spawnQueue));
  assert.notEqual(first.spawnQueue, second.spawnQueue, 'spawnQueue is not shared between states');
  assert.ok(Array.isArray(first.presentationEvents));
  assert.ok(Array.isArray(first.presentationEventLog));
  assert.notEqual(
    first.presentationEvents,
    second.presentationEvents,
    'presentationEvents is not shared between states',
  );
  assert.notEqual(
    first.presentationEventLog,
    second.presentationEventLog,
    'presentationEventLog is not shared between states',
  );

  first.players['slot:0'] = { x: 100 };
  first.settings.lives = 5;
  assert.deepEqual(second.players, {});
  assert.deepEqual(second.settings, {
    maxCoins: 10, lives: 3, maxScore: 5, difficulty: 'medium', survivalTicks: 100,
    itemSettings: { coin: 1, bowlingball: 1, star: 1, heart: 1, tnt: 1 },
  });

  const beforeStep = structuredClone(first);
  assert.equal(game.step(Object.freeze({ state: first, tick: 0, dt: 50 })), undefined);
  assert.deepEqual(first, { ...beforeStep, phaseTick: 1 }, 'waiting step only advances deterministic time');
});

test('gameplay query names are registered while discovery reads only input.claimSlot', async () => {
	const { createTrashBattleGame } = await import(moduleUrl);
	const game = createTrashBattleGame();

	assert.deepEqual(Object.keys(game.queries), [
		'claimSlot',
		'moveAxis',
		'jumpHeld',
		'jumpPress',
		'horizontalPress',
		'holdHeld',
		'characterChoice',
		'startPress',
		'rematchPress',
	]);
	for (const name of [
		'moveAxis', 'jumpHeld', 'jumpPress', 'horizontalPress', 'holdHeld',
		'characterChoice', 'rematchPress',
	]) {
		assert.equal(typeof game.queries[name], 'function', `${name} is registered`);
	}
	const reads = [];
	const input = new Proxy({ claimSlot: 2, left: true, jump: true }, {
		get(target, property) {
			reads.push(property);
			return target[property];
		},
	});
	assert.equal(game.queries.claimSlot(input, Object.freeze({})), true);
	assert.deepEqual(reads, ['claimSlot']);

	for (const invalid of [undefined, null, -1, 4, 1.5, '2']) {
		assert.equal(game.queries.claimSlot({ claimSlot: invalid }, {}), false);
	}
	for (const valid of [0, 1, 2, 3]) {
		assert.equal(game.queries.claimSlot({ claimSlot: valid }, {}), true);
	}
	assert.equal(game.queries.claimSlot({ claimSlot: 2 }, Object.freeze({ slot: 2 })), true);
	assert.equal(game.queries.claimSlot({ claimSlot: 1 }, Object.freeze({ slot: 2 })), false);

	const discoveryPredicates = [];
	const state = game.initialState();
	game.step(Object.freeze({
		state,
		tick: 0,
		dt: 50,
		discoverParticipants(predicate) {
			discoveryPredicates.push(predicate);
			return [];
		},
		query() {
			throw new Error('gameplay input must not be queried in this slice');
		},
	}));
	assert.equal(discoveryPredicates.length, 4);
	assert.ok(discoveryPredicates.every((predicate) => predicate === game.queries.claimSlot));
});

function trackPredicateInput(value) {
	const reads = [];
	const presses = value.presses
		? new Proxy(value.presses, {
			get(target, property) {
				reads.push(`presses.${String(property)}`);
				return target[property];
			},
		})
		: undefined;
	const input = new Proxy({ ...value, ...(presses ? { presses } : {}) }, {
		get(target, property) {
			reads.push(String(property));
			return target[property];
		},
	});
	return { input, reads };
}

test('gameplay predicates return documented values with narrow input reads', async () => {
	const { createTrashBattleGame } = await import(moduleUrl);
	const { moveAxis, jumpHeld, jumpPress, horizontalPress, holdHeld, rematchPress } =
		createTrashBattleGame().queries;

	for (const [value, expected] of [
		[{ left: true, right: false }, -1],
		[{ left: false, right: true }, 1],
		[{ left: true, right: true }, 0],
		[{}, 0],
	]) {
		const tracked = trackPredicateInput(value);
		assert.equal(moveAxis([tracked.input], Object.freeze({})), expected);
		assert.deepEqual(tracked.reads, ['left', 'right']);
	}
	assert.equal(moveAxis([], Object.freeze({})), 0);

	for (const [predicate, field] of [[jumpHeld, 'jump'], [holdHeld, 'hold']]) {
		for (const [value, expected] of [[{ [field]: true }, true], [{ [field]: false }, false], [{}, false]]) {
			const tracked = trackPredicateInput(value);
			assert.equal(predicate([tracked.input], Object.freeze({})), expected);
			assert.deepEqual(tracked.reads, [field]);
		}
		assert.equal(predicate([], Object.freeze({})), false);
	}

	for (const [sequence, lastConsumed, expected] of [
		[3, 2, 3],
		[3, 3, null],
		[2, 3, null],
		[undefined, 0, null],
		[-1, 0, null],
	]) {
		const tracked = trackPredicateInput({ presses: { jump: sequence } });
		assert.equal(jumpPress(
			[tracked.input],
			Object.freeze({ lastConsumed }),
		), expected);
		assert.deepEqual(tracked.reads, ['presses', 'presses.jump']);
	}
	assert.equal(jumpPress([], Object.freeze({ lastConsumed: 0 })), null);
	for (const [sequence, lastConsumed, expected] of [
		[2, 1, 2], [2, 2, null], [1, 2, null], [undefined, 0, null],
	]) {
		const tracked = trackPredicateInput({ presses: { rematch: sequence } });
		assert.equal(rematchPress(
			[tracked.input],
			Object.freeze({ lastConsumed }),
		), expected);
		assert.deepEqual(tracked.reads, ['presses', 'presses.rematch']);
	}

	for (const [value, lastConsumed, expected, expectedReads] of [
		[{ left: true, right: false, presses: { left: 4, right: 99 } }, 3,
			{ axis: -1, sequence: 4 }, ['left', 'right', 'presses', 'presses.left']],
		[{ left: false, right: true, presses: { left: 99, right: 5 } }, 3,
			{ axis: 1, sequence: 5 }, ['left', 'right', 'presses', 'presses.right']],
		[{ left: true, right: true, presses: { left: 9, right: 9 } }, 0,
			null, ['left', 'right']],
		[{}, 0, null, ['left', 'right']],
		[{ left: true, right: false, presses: { left: 3, right: 99 } }, 3,
			null, ['left', 'right', 'presses', 'presses.left']],
		[{ left: false, right: true, presses: { left: 99, right: 3 } }, 3,
			null, ['left', 'right', 'presses', 'presses.right']],
	]) {
		const tracked = trackPredicateInput(value);
		assert.deepEqual(horizontalPress(
			[tracked.input],
			Object.freeze({ lastConsumed }),
		), expected);
		assert.deepEqual(tracked.reads, expectedReads);
	}
	assert.equal(horizontalPress([], Object.freeze({ lastConsumed: 0 })), null);
});

function createQuerySpy(game, inputsById) {
	const calls = [];
	return {
		calls,
		query(id, context, name) {
			calls.push({ id, name, context: structuredClone(context) });
			return game.queries[name]([inputsById[id]], context);
		},
	};
}

test('active player queries are branch-specific and consume jump edges once', async () => {
	const { createPlayerState, createTrashBattleGame } = await import(moduleUrl);
	const game = createTrashBattleGame();
	const state = game.initialState();
	state.phase = 'game';
	const player = createPlayerState({
		id: 'participant:normal', slot: 0, x: 500, y: 1728,
		lastX: 500, lastY: 1728, onFloor: true,
	});
	state.players[player.id] = player;
	state.slotClaims[0] = player.id;
	const spy = createQuerySpy(game, {
		[player.id]: {
			left: false, right: true, jump: true, hold: false,
			presses: { left: 0, right: 1, jump: 1, hold: 0 },
		},
	});
	const context = { state, tick: 0, dt: 50, query: spy.query };

	game.step(Object.freeze({ ...context }));
	assert.deepEqual(spy.calls.map(({ name }) => name), [
		'moveAxis', 'jumpHeld', 'jumpPress',
	]);
	assert.equal(player.consumedPresses.jump, 1);
	assert.equal(player.speedY, -115, 'fresh edge starts a floor jump before airborne gravity');

	spy.calls.length = 0;
	context.tick = 1;
	game.step(Object.freeze({ ...context }));
	assert.deepEqual(spy.calls.map(({ name }) => name), ['moveAxis', 'jumpHeld', 'jumpPress']);
	assert.deepEqual(spy.calls.at(-1).context, { lastConsumed: 1 });
	assert.equal(player.consumedPresses.jump, 1, 'the same edge is not consumed twice');
});

test('restricted branches query only actionable edges and never query spectators', async () => {
	const { createPlayerState, createTrashBattleGame, createTrashcanState } = await import(moduleUrl);
	const game = createTrashBattleGame();
	const state = game.initialState();
	state.phase = 'game';
	const stunned = createPlayerState({
		id: 'participant:stunned', slot: 0, x: 500, y: 1856,
		lastX: 500, lastY: 1856, onFloor: true, stunned: 70, height: 128,
	});
	const binned = createPlayerState({
		id: 'participant:binned', slot: 1, intrashcan: true, trashcanId: 'trashcan:1',
	});
	const held = createPlayerState({
		id: 'participant:held', slot: 2, beingHeld: true, beingHeldId: 'holder:npc',
	});
	const holder = createPlayerState({
		id: 'holder:npc', slot: 3, holding: true, holdingType: 'player',
		holdingId: held.id, holdTicksLeft: 20, dead: true,
	});
	const spectator = createPlayerState({ id: 'spectator:fifth', slot: 3, x: 900, y: 1728 });
	state.players[stunned.id] = stunned;
	state.players[binned.id] = binned;
	state.players[held.id] = held;
	state.players[holder.id] = holder;
	state.players[spectator.id] = spectator;
	state.slotClaims[0] = stunned.id;
	state.slotClaims[1] = binned.id;
	state.slotClaims[2] = held.id;
	const trashcan = createTrashcanState('trashcan:1', 1266, 1600);
	trashcan.holding = true;
	trashcan.holdingId = binned.id;
	trashcan.strugglesLeft = 2;
	trashcan.struggleRestricted = 0;
	state.trashcans[trashcan.id] = trashcan;
	const spy = createQuerySpy(game, {
		[stunned.id]: {
			left: false, right: true, jump: false, hold: false,
			presses: { left: 0, right: 4, jump: 0, hold: 0 },
		},
		[binned.id]: {
			left: false, right: false, jump: true, hold: false,
			presses: { left: 0, right: 0, jump: 3, hold: 0 },
		},
		[held.id]: {
			left: true, right: false, jump: false, hold: false,
			presses: { left: 2, right: 0, jump: 0, hold: 0 },
		},
		[spectator.id]: new Proxy({}, {
			get() { throw new Error('spectator input was queried'); },
		}),
	});

	game.step(Object.freeze({ state, tick: 0, dt: 50, query: spy.query }));
	assert.deepEqual(spy.calls.map(({ id, name }) => [id, name]), [
		[stunned.id, 'horizontalPress'],
		[binned.id, 'jumpPress'],
		[held.id, 'horizontalPress'],
	]);
	assert.equal(stunned.consumedPresses.right, 4);
	assert.equal(stunned.speedY, -30);
	assert.equal(binned.consumedPresses.jump, 3);
	assert.equal(trashcan.strugglesLeft, 1);
	assert.equal(held.consumedPresses.left, 2);
	assert.equal(holder.holdTicksLeft, 10);
	assert.equal(spy.calls.some(({ id }) => id === spectator.id), false);
});

test('holding space through trashcan escape retains the reward until a later release', async () => {
	const { createPlayerState, createTrashBattleGame, createTrashcanState } = await import(moduleUrl);
	const game = createTrashBattleGame();
	const state = game.initialState();
	state.phase = 'game';
	state.goalTicks = 0;
	const player = createPlayerState({
		id: 'participant:escape-hold',
		slot: 0,
		intrashcan: true,
		trashcanId: 'trashcan:escape-hold',
	});
	const trashcan = createTrashcanState('trashcan:escape-hold', 1266, 1600);
	trashcan.holding = true;
	trashcan.holdingId = player.id;
	trashcan.strugglesLeft = 1;
	state.players[player.id] = player;
	state.slotClaims[0] = player.id;
	state.trashcans[trashcan.id] = trashcan;
	const input = {
		left: false, right: false, jump: true, hold: true,
		presses: { left: 0, right: 0, jump: 1, hold: 0 },
	};
	const query = (id, context, name) => game.queries[name]([input], context);
	const context = {
		state, dt: 50, query, isParticipant: () => true,
		getStoppedParticipating: () => [],
	};

	game.step(Object.freeze({ ...context, tick: 1 }));
	assert.equal(player.setOutOfTrashcan, true);
	assert.equal(player.holding, true, 'escape tick returns before normal throw handling');
	const rewardId = player.holdingId;
	game.step(Object.freeze({ ...context, tick: 2 }));
	assert.equal(player.intrashcan, false);
	assert.equal(player.holding, true, 'held space keeps the reward on the following tick');
	assert.equal(player.holdingId, rewardId);

	input.hold = false;
	game.step(Object.freeze({ ...context, tick: 3 }));
	assert.equal(player.holding, false);
	assert.equal(state.items[rewardId].beingHeld, false);
});

test('canonical player state never queries input after EM participation has ended', async () => {
	const { createPlayerState, createTrashBattleGame } = await import(moduleUrl);
	const game = createTrashBattleGame();
	const state = game.initialState();
	state.phase = 'game';
	state.goalTicks = 0;
	const departed = createPlayerState({
		id: 'participant:departed',
		slot: 0,
		x: 500,
		y: 1728,
		onFloor: true,
	});
	state.players[departed.id] = departed;
	state.slotClaims[0] = departed.id;
	let queryCalls = 0;

	assert.doesNotThrow(() => game.step(Object.freeze({
		state,
		tick: 10,
		dt: 50,
		isParticipant: (id) => id !== departed.id,
		query() {
			queryCalls += 1;
			throw new Error('nonparticipant input must not be queried');
		},
	})));
	assert.equal(queryCalls, 0);
	assert.equal(state.players[departed.id], departed, 'canonical cleanup remains a separate step');
});

test('worker context participant roster guards stale canonical players', async () => {
	const { createPlayerState, createTrashBattleGame } = await import(moduleUrl);
	const game = createTrashBattleGame();
	const state = game.initialState();
	state.phase = 'game';
	state.goalTicks = 0;
	const survivor = createPlayerState({
		id: 'participant:survivor',
		slot: 0,
		x: 500,
		y: 1728,
		onFloor: true,
	});
	const departed = createPlayerState({
		id: 'participant:worker-departed',
		slot: 1,
		x: 900,
		y: 1728,
		onFloor: true,
	});
	state.players[survivor.id] = survivor;
	state.players[departed.id] = departed;
	state.slotClaims[0] = survivor.id;
	state.slotClaims[1] = departed.id;
	const queried = [];

	assert.doesNotThrow(() => game.step(Object.freeze({
		state,
		tick: 11,
		dt: 50,
		participants: () => [survivor.id],
		query(id, context, name) {
			queried.push(id);
			return game.queries[name]([{}], context);
		},
	})));
	assert.ok(queried.length > 0, 'surviving participant remains queryable');
	assert.equal(queried.every((id) => id === survivor.id), true);
	assert.equal(
		queried.includes(departed.id),
		false,
		'stale canonical player is not passed to the worker input gate',
	);
});

test('hold is queried only while carrying or after an eligible pickup overlap', async () => {
	const { createItemState, createPlayerState, createTrashBattleGame } = await import(moduleUrl);
	const game = createTrashBattleGame();
	const state = game.initialState();
	state.phase = 'game';
	state.level.floors = {};
	const carrier = createPlayerState({
		id: 'participant:carrier', slot: 0, x: 500, y: 1000,
		holding: true, holdingType: 'item', holdingId: 'item:held', holdTicksLeft: 20,
	});
	const picker = createPlayerState({ id: 'participant:picker', slot: 1, x: 1200, y: 1000 });
	state.players[carrier.id] = carrier;
	state.players[picker.id] = picker;
	state.slotClaims[0] = carrier.id;
	state.slotClaims[1] = picker.id;
	const held = createItemState('item:held', 'egg', {
		x: 500, y: 1000, beingHeld: true, beingHeldId: carrier.id,
	});
	const pickup = createItemState('item:pickup', 'egg', { x: 1200, y: 1000 });
	state.items[held.id] = held;
	state.items[pickup.id] = pickup;
	const spy = createQuerySpy(game, {
		[carrier.id]: {
			left: false, right: false, jump: false, hold: false,
			presses: { left: 0, right: 0, jump: 0, hold: 1 },
		},
		[picker.id]: {
			left: false, right: false, jump: false, hold: true,
			presses: { left: 0, right: 0, jump: 0, hold: 1 },
		},
	});

	game.step(Object.freeze({ state, tick: 0, dt: 50, query: spy.query }));
	assert.deepEqual(spy.calls.filter(({ name }) => name === 'holdHeld').map(({ id }) => id).sort(), [
		carrier.id, picker.id,
	]);
	assert.equal(carrier.holding, false, 'released hold throws the carried item');
	assert.equal(picker.holdingId, pickup.id, 'eligible overlap reads hold and picks up');
});

function runSlotAdmission(game, candidates) {
	const state = game.initialState();
	const participants = new Set();
	const discoverParticipants = (predicate, limit, context) => {
		const frozenContext = Object.freeze({ ...context });
		const eligible = candidates
			.filter(({ id }) => !participants.has(id))
			.filter(({ input }) => predicate(input, frozenContext))
			.map(({ id }) => id)
			.sort();
		const winners = eligible.slice(0, Math.min(limit, 4 - participants.size));
		for (const id of winners) participants.add(id);
		return winners;
	};

	game.step(Object.freeze({ state, tick: 0, dt: 50, discoverParticipants }));
	return {
		slotClaims: structuredClone(state.slotClaims),
		players: structuredClone(state.players),
		participants: [...participants].sort(),
		spectators: candidates.map(({ id }) => id)
			.filter((id) => !participants.has(id)).sort(),
	};
}

test('claimed players select distinct characters before the canonical round starts', async () => {
	const { createTrashBattleGame } = await import(moduleUrl);
	const game = createTrashBattleGame();
	const state = game.initialState();
	const inputs = {
		'peer:alpha': { claimSlot: 0, characterChoice: null, presses: { start: 0 } },
		'peer:beta': { claimSlot: 1, characterChoice: null, presses: { start: 0 } },
	};
	const admitted = new Set();
	const discoverParticipants = (predicate, limit, context) => {
		const winners = Object.keys(inputs)
			.filter((id) => !admitted.has(id))
			.filter((id) => predicate(inputs[id], Object.freeze({ ...context })))
			.sort()
			.slice(0, limit);
		winners.forEach((id) => admitted.add(id));
		return winners;
	};
	const query = (id, context, name) => game.queries[name]([inputs[id]], context);

	game.step(Object.freeze({ state, tick: 0, dt: 50, discoverParticipants, query }));
	assert.equal(state.phase, 'waiting');

	inputs['peer:alpha'].presses.start = 1;
	game.step(Object.freeze({ state, tick: 1, dt: 50, discoverParticipants, query }));
	assert.equal(state.phase, 'waiting');
	assert.equal(state.roundStart.countdownTicks, 100);
	for (let tick = 2; tick <= 101; tick += 1) {
		game.step(Object.freeze({ state, tick, dt: 50, discoverParticipants, query }));
	}
	assert.equal(state.phase, 'playerselection');
	assert.equal(state.round, 0);

	inputs['peer:beta'].characterChoice = 2;
	game.step(Object.freeze({ state, tick: 102, dt: 50, discoverParticipants, query }));
	assert.equal(state.players['peer:beta'].character, 'trashmangreen');
	assert.equal(state.players['peer:alpha'].selectedCharacter, null);

	inputs['peer:alpha'].characterChoice = 2;
	game.step(Object.freeze({ state, tick: 103, dt: 50, discoverParticipants, query }));
	assert.equal(state.phase, 'playerselection', 'late contention does not start');
	assert.equal(state.players['peer:beta'].selectedCharacter, 2);
	assert.equal(state.players['peer:alpha'].selectedCharacter, null);

	inputs['peer:alpha'].characterChoice = 0;
	game.step(Object.freeze({ state, tick: 104, dt: 50, discoverParticipants, query }));
	assert.equal(state.phase, 'playerselection');
	assert.equal(state.selectionPostTicks, 39);
	for (let tick = 105; tick <= 143; tick += 1) {
		game.step(Object.freeze({ state, tick, dt: 50, discoverParticipants, query }));
	}
	assert.equal(state.phase, 'game');
	assert.equal(state.round, 1);
	assert.deepEqual(state.roundStart.startedSlots, [0, 1]);
	assert.equal(state.players['peer:alpha'].character, 'trashmanred');
	assert.equal(state.players['peer:beta'].character, 'trashmangreen');
});

test('slot contention is stable across arrival order with spectator fallback', async () => {
	const { createTrashBattleGame } = await import(moduleUrl);
	const game = createTrashBattleGame();
	const candidates = [
		{ id: 'peer:zeta', input: { claimSlot: 0 } },
		{ id: 'peer:alpha', input: { claimSlot: 0 } },
		{ id: 'peer:beta', input: { claimSlot: 2 } },
		{ id: 'peer:missing', input: {} },
		{ id: 'peer:invalid', input: { claimSlot: 8 } },
	];
	const expected = {
		slotClaims: { 0: 'peer:alpha', 2: 'peer:beta' },
		players: null,
		participants: ['peer:alpha', 'peer:beta'],
		spectators: ['peer:invalid', 'peer:missing', 'peer:zeta'],
	};

	for (const ordered of [
		candidates,
		[...candidates].reverse(),
		[candidates[2], candidates[0], candidates[4], candidates[1], candidates[3]],
	]) {
		const result = runSlotAdmission(game, ordered);
		assert.deepEqual(
			{ ...result, players: null },
			expected,
		);
		assert.deepEqual(Object.keys(result.players).sort(), ['peer:alpha', 'peer:beta']);
		assert.equal(result.players['peer:zeta'], undefined);
	}
});

test('slot admission never exceeds four participants', async () => {
	const { createTrashBattleGame } = await import(moduleUrl);
	const game = createTrashBattleGame();
	const result = runSlotAdmission(game, [
		{ id: 'peer:d', input: { claimSlot: 3 } },
		{ id: 'peer:b', input: { claimSlot: 1 } },
		{ id: 'peer:e', input: { claimSlot: 3 } },
		{ id: 'peer:a', input: { claimSlot: 0 } },
		{ id: 'peer:c', input: { claimSlot: 2 } },
	]);

	assert.deepEqual(result.slotClaims, {
		0: 'peer:a', 1: 'peer:b', 2: 'peer:c', 3: 'peer:d',
	});
	assert.deepEqual(result.participants, ['peer:a', 'peer:b', 'peer:c', 'peer:d']);
	assert.deepEqual(result.spectators, ['peer:e']);
	assert.equal(result.participants.length, 4);
});

test('a fifth peer stays spectator and discovery reads only its claimSlot', async () => {
	const { createTrashBattleGame } = await import(moduleUrl);
	const game = createTrashBattleGame();
	const fifthReads = [];
	const fifthInput = new Proxy({ claimSlot: 3 }, {
		get(target, property) {
			fifthReads.push(property);
			if (property !== 'claimSlot') {
				throw new Error(`discovery read forbidden fifth-peer control ${String(property)}`);
			}
			return target[property];
		},
	});
	const result = runSlotAdmission(game, [
		{ id: 'peer:a', input: { claimSlot: 0 } },
		{ id: 'peer:b', input: { claimSlot: 1 } },
		{ id: 'peer:c', input: { claimSlot: 2 } },
		{ id: 'peer:d', input: { claimSlot: 3 } },
		{ id: 'peer:z-fifth', input: fifthInput },
	]);

	assert.deepEqual(result.participants, ['peer:a', 'peer:b', 'peer:c', 'peer:d']);
	assert.deepEqual(result.slotClaims, {
		0: 'peer:a', 1: 'peer:b', 2: 'peer:c', 3: 'peer:d',
	});
	assert.equal(Object.values(result.slotClaims).includes('peer:z-fifth'), false);
	assert.deepEqual(Object.keys(result.players).sort(), [
		'peer:a', 'peer:b', 'peer:c', 'peer:d',
	]);
	assert.deepEqual(result.spectators, ['peer:z-fifth']);
	assert.equal(result.players['peer:z-fifth'], undefined);
	assert.ok(fifthReads.length > 0, 'the fifth candidate was evaluated');
	assert.deepEqual([...new Set(fifthReads)], ['claimSlot']);
});

test('slot winners bind to stable players with deterministic spawn and character', async () => {
	const { createTrashBattleGame } = await import(moduleUrl);
	const game = createTrashBattleGame();
	const result = runSlotAdmission(game, [
		{ id: 'participant:red', input: { claimSlot: 0 } },
		{ id: 'participant:blue', input: { claimSlot: 1 } },
		{ id: 'participant:green', input: { claimSlot: 2 } },
		{ id: 'participant:yellow', input: { claimSlot: 3 } },
	]);

	assert.deepEqual(Object.keys(result.players).sort(), [
		'participant:blue',
		'participant:green',
		'participant:red',
		'participant:yellow',
	]);
	assert.deepEqual(
		Object.fromEntries(Object.entries(result.players).map(([id, player]) => [id, {
			id: player.id,
			slot: player.slot,
			character: player.character,
			x: player.x,
			y: player.y,
			lastX: player.lastX,
			lastY: player.lastY,
			direction: player.direction,
			sprite: player.sprite,
		}])),
		{
			'participant:red': {
				id: 'participant:red', slot: 0, character: 'trashmanred',
				x: 500, y: 1728, lastX: 500, lastY: 1728,
				direction: 'right', sprite: 'stand_right',
			},
			'participant:blue': {
				id: 'participant:blue', slot: 1, character: 'trashmanblue',
				x: 2102, y: 1728, lastX: 2102, lastY: 1728,
				direction: 'left', sprite: 'stand_left',
			},
			'participant:green': {
				id: 'participant:green', slot: 2, character: 'trashmangreen',
				x: 700, y: 1216, lastX: 700, lastY: 1216,
				direction: 'right', sprite: 'stand_right',
			},
			'participant:yellow': {
				id: 'participant:yellow', slot: 3, character: 'trashmanyellow',
				x: 1902, y: 1216, lastX: 1902, lastY: 1216,
				direction: 'left', sprite: 'stand_left',
			},
		},
	);
});

test('replaying waiting admission does not duplicate or alter bound players', async () => {
	const { createTrashBattleGame } = await import(moduleUrl);
	const game = createTrashBattleGame();
	const state = game.initialState();
	const claims = {
		0: { id: 'participant:red', input: { claimSlot: 0 } },
		1: { id: 'participant:blue', input: { claimSlot: 1 } },
		2: { id: 'participant:green', input: { claimSlot: 2 } },
		3: { id: 'participant:yellow', input: { claimSlot: 3 } },
	};
	const discoverParticipants = (predicate, limit, context) => {
		const frozenContext = Object.freeze({ ...context });
		const candidate = claims[frozenContext.slot];
		return limit > 0 && predicate(candidate.input, frozenContext)
			? [candidate.id]
			: [];
	};
	const projectBindings = () => Object.fromEntries(
		Object.entries(state.players).map(([id, player]) => [id, {
			id: player.id,
			slot: player.slot,
			character: player.character,
			x: player.x,
			y: player.y,
			lastX: player.lastX,
			lastY: player.lastY,
			direction: player.direction,
			sprite: player.sprite,
		}]),
	);

	game.step(Object.freeze({ state, tick: 0, dt: 50, discoverParticipants }));
	const firstBindings = projectBindings();
	game.step(Object.freeze({ state, tick: 1, dt: 50, discoverParticipants }));

	assert.deepEqual(Object.keys(state.players).sort(), [
		'participant:blue',
		'participant:green',
		'participant:red',
		'participant:yellow',
	]);
	assert.equal(Object.keys(state.players).length, 4);
	assert.deepEqual(projectBindings(), firstBindings);
	assert.deepEqual(state.slotClaims, {
		0: 'participant:red',
		1: 'participant:blue',
		2: 'participant:green',
		3: 'participant:yellow',
	});
});

test('explicit leave cleans only the departed player and permits stable rejoin', async () => {
	const { createTrashBattleGame, resetRoundStart } = await import(moduleUrl);
	const game = createTrashBattleGame();
	const state = game.initialState();
	const candidates = new Map([
		['participant:leaver', { claimSlot: 0 }],
		['participant:survivor', { claimSlot: 1 }],
	]);
	const participants = new Set();
	let stopped = [];
	const context = {
		state,
		dt: 50,
		tick: 0,
		getStoppedParticipating() {
			const result = stopped;
			stopped = [];
			return result;
		},
		discoverParticipants(predicate, limit, slotContext) {
			const frozenContext = Object.freeze({ ...slotContext });
			const eligible = [...candidates]
				.filter(([id]) => !participants.has(id))
				.filter(([, input]) => predicate(input, frozenContext))
				.map(([id]) => id)
				.sort();
			const winners = eligible.slice(0, Math.min(limit, 4 - participants.size));
			for (const id of winners) participants.add(id);
			return winners;
		},
	};

	game.step(Object.freeze({ ...context }));
	const survivorBeforeLeave = structuredClone(state.players['participant:survivor']);
	resetRoundStart(state);
	assert.deepEqual(state.slotClaims, {
		0: 'participant:leaver',
		1: 'participant:survivor',
	});

	candidates.delete('participant:leaver');
	participants.delete('participant:leaver');
	stopped = ['participant:leaver'];
	context.tick = 1;
	game.step(Object.freeze({ ...context }));

	assert.deepEqual(state.slotClaims, { 1: 'participant:survivor' });
	assert.equal(state.players['participant:leaver'], undefined);
	assert.deepEqual(state.players['participant:survivor'], survivorBeforeLeave);

	candidates.set('participant:leaver', { claimSlot: 2 });
	context.tick = 2;
	game.step(Object.freeze({ ...context }));

	assert.deepEqual(state.slotClaims, {
		1: 'participant:survivor',
		2: 'participant:leaver',
	});
	assert.deepEqual(state.players['participant:survivor'], survivorBeforeLeave);
	assert.deepEqual(
		{
			id: state.players['participant:leaver'].id,
			slot: state.players['participant:leaver'].slot,
			character: state.players['participant:leaver'].character,
			x: state.players['participant:leaver'].x,
			y: state.players['participant:leaver'].y,
			direction: state.players['participant:leaver'].direction,
		},
		{
			id: 'participant:leaver',
			slot: 2,
			character: 'trashmangreen',
			x: 700,
			y: 1216,
			direction: 'right',
		},
	);
});

test('active step preserves enemy entry before trashcan countdown ordering', async () => {
  const {
    createEnemyState, createPlayerState, createTrashBattleGame, createTrashcanState,
  } = await import(moduleUrl);
  const game = createTrashBattleGame();
  const state = game.initialState();
  state.phase = 'game';
  state.level.floors = {};
  state.floorEffects.stale = { id: 'stale' };
  const player = createPlayerState({ id: 'player:inert', slot: 0, x: 500, y: 1728 });
  state.players[player.id] = player;

  const trashcan = createTrashcanState('trashcan:0', 1266, 1600);
  const enemy = createEnemyState('enemy:0', 'banana', 1301, 1500, 'right');
  enemy.speedX = 0;
  enemy.speedY = 100;
  state.trashcans[trashcan.id] = trashcan;
  state.enemies[enemy.id] = enemy;

  game.step(Object.freeze({ state, tick: 0, dt: 50 }));

  assert.deepEqual(state.floorEffects, {}, 'transient floor effects clear before updates');
  assert.equal(state.phaseTick, 1);
  assert.deepEqual(
    { intrashcan: enemy.intrashcan, x: enemy.x, y: enemy.y, speedY: enemy.speedY,
      respawnIn: enemy.respawnIn, canSprite: trashcan.sprite,
      availableIn: trashcan.availableIn },
    { intrashcan: true, x: 1301, y: 1702, speedY: 16, respawnIn: 10,
      canSprite: 'closed', availableIn: 29 },
    'enemy update enters the can before trashcan update decrements availability',
  );
});

test('active step resolves each player collision before the next player update', async () => {
  const { createPlayerState, createTrashBattleGame } = await import(moduleUrl);
  const game = createTrashBattleGame();
  const state = game.initialState();
  state.phase = 'game';
  const first = createPlayerState({
    id: 'player:1', slot: 0, x: 1000, y: 1728, lastX: 1000, lastY: 1728,
    speedX: 20, onFloor: true,
  });
  const second = createPlayerState({
    id: 'player:2', slot: 1, x: 1080, y: 1728, lastX: 1080, lastY: 1728,
    speedX: 0, onFloor: true,
  });
  state.players[first.id] = first;
  state.players[second.id] = second;

  game.step(Object.freeze({ state, tick: 0, dt: 50 }));

  assert.deepEqual(
    { x: first.x, speedX: first.speedX, y: first.y, speedY: first.speedY },
    { x: 981, speedX: -10, y: 1728, speedY: 0 },
  );
  assert.deepEqual(
    { x: second.x, speedX: second.speedX, y: second.y, speedY: second.speedY },
    { x: 1119, speedX: 10, y: 1728, speedY: 0 },
    'second player receives collision velocity before applying its own friction and integration',
  );
});

test('active step resolves grounded enemy contact immediately after enemy update', async () => {
  const {
    createEnemyState, createPlayerState, createTrashBattleGame,
  } = await import(moduleUrl);
  const game = createTrashBattleGame();
  const state = game.initialState();
  state.phase = 'game';
  const player = createPlayerState({
    id: 'player:1', slot: 0, x: 1200, y: 1728, lastX: 1200, lastY: 1728,
    onFloor: true,
  });
  const enemy = createEnemyState('enemy:1', 'trashbag', 1200, 1856, 'right');
  enemy.onFloor = true;
  state.players[player.id] = player;
  state.enemies[enemy.id] = enemy;

  game.step(Object.freeze({ state, tick: 0, dt: 50 }));

  assert.deepEqual(
    { x: enemy.x, y: enemy.y, speedX: enemy.speedX, speedY: enemy.speedY,
      direction: enemy.direction, onFloor: enemy.onFloor },
    { x: 1200, y: 1856, speedX: -0, speedY: 0, direction: 'left', onFloor: true },
    'ground resolution precedes contact and contact flips the stopped enemy direction',
  );
  assert.deepEqual(
    { lives: player.lives, invincibility: player.invincibility,
      speedX: player.speedX, speedY: player.speedY },
    { lives: 2, invincibility: 75, speedX: 0, speedY: 0 },
  );
});

test('active step resolves grounded coin collection immediately after item update', async () => {
  const {
    createItemState, createPlayerState, createTrashBattleGame,
  } = await import(moduleUrl);
  const game = createTrashBattleGame();
  const state = game.initialState();
  state.phase = 'game';
  const player = createPlayerState({
    id: 'player:1', slot: 0, x: 1200, y: 1728, lastX: 1200, lastY: 1728,
    onFloor: true,
  });
  const coin = createItemState('item:coin', 'coin', {
    x: 1200, y: 1856, onFloor: true, disappearsIn: 100,
  });
  state.players[player.id] = player;
  state.items[coin.id] = coin;

  game.step(Object.freeze({ state, tick: 0, dt: 50 }));

  assert.equal(player.coins, 1);
  assert.deepEqual(
    { x: coin.x, y: coin.y, speedX: coin.speedX, speedY: coin.speedY,
      sprite: coin.sprite, disappearsIn: coin.disappearsIn },
    { x: 1200, y: 1856, speedX: 0, speedY: 0, sprite: 'gain', disappearsIn: 10 },
    'item update resolves ground and decrements lifetime before collection resets gain lifetime',
  );
});

test('active step resolves bowling ball contact before the next item update', async () => {
  const {
    createEnemyState, createItemState, createPlayerState, createTrashBattleGame,
  } = await import(moduleUrl);
  const game = createTrashBattleGame();
  const state = game.initialState();
  state.phase = 'game';
  state.level.floors = {};
  const player = createPlayerState({ id: 'player:inert', slot: 0, x: 500, y: 1000 });
  state.players[player.id] = player;
  const enemy = createEnemyState('enemy:ball-target', 'banana', 1230, 1000, 'right');
  enemy.speedX = 0;
  enemy.speedY = 0;
  enemy.stunned = 10;
  const ball = createItemState('item:ball', 'bowlingball', {
    x: 1200, y: 1000, speedX: 30, speedY: 0,
  });
  state.enemies[enemy.id] = enemy;
  state.items[ball.id] = ball;

  game.step(Object.freeze({ state, tick: 0, dt: 50 }));

  assert.deepEqual(
    { ballX: ball.x, ballSpeedX: ball.speedX, ballSpeedY: ball.speedY,
      enemyKicked: enemy.kicked, enemySpeedX: enemy.speedX, enemySpeedY: enemy.speedY },
    { ballX: 1230, ballSpeedX: 30, ballSpeedY: 16,
      enemyKicked: 1, enemySpeedX: 20, enemySpeedY: -40 },
    'moving bowling ball updates first, then transfers impact velocity to the enemy',
  );
});

test('active step applies enemy collision state before the next enemy update', async () => {
  const { createEnemyState, createPlayerState, createTrashBattleGame } = await import(moduleUrl);
  const game = createTrashBattleGame();
  const state = game.initialState();
  state.phase = 'game';
  state.level.floors = {};
  const player = createPlayerState({ id: 'player:inert', slot: 0, x: 500, y: 1000 });
  state.players[player.id] = player;
  const first = createEnemyState('enemy:first', 'banana', 1000, 1000, 'right');
  first.speedX = 20;
  const second = createEnemyState('enemy:second', 'banana', 1080, 1000, 'right');
  second.speedX = 15;
  state.enemies[first.id] = first;
  state.enemies[second.id] = second;

  game.step(Object.freeze({ state, tick: 0, dt: 50 }));

  assert.deepEqual(
    { x: first.x, speedX: first.speedX, direction: first.direction,
      y: first.y, speedY: first.speedY },
    { x: 952, speedX: -20, direction: 'left', y: 1000, speedY: 16 },
  );
  assert.deepEqual(
    { x: second.x, speedX: second.speedX, direction: second.direction,
      y: second.y, speedY: second.speedY },
    { x: 1065, speedX: -15, direction: 'right', y: 1000, speedY: 16 },
    'second enemy integrates the velocity flipped by the first enemy collision',
  );
});

test('removing a middle entity preserves stable identities and surviving references', async () => {
  const { createPlayerState, createTrashBattleGame } = await import(moduleUrl);
  const game = createTrashBattleGame();
  const state = game.initialState();
  state.phase = 'game';
  state.level.floors = {};
  const holder = createPlayerState({ id: 'player:alpha', slot: 0, x: 500, y: 1000 });
  const removed = createPlayerState({ id: 'player:beta', slot: 1, x: 900, y: 1000 });
  const held = createPlayerState({
    id: 'player:gamma', slot: 2, x: 700, y: 1000, height: 128,
    stunned: 70, beingHeld: true, beingHeldId: holder.id,
  });
  holder.input.hold = true;
  holder.holding = true;
  holder.holdingType = 'player';
  holder.holdingId = held.id;
  holder.holdTicksLeft = 200;
  state.players[holder.id] = holder;
  state.players[removed.id] = removed;
  state.players[held.id] = held;

  delete state.players[removed.id];
  game.step(Object.freeze({ state, tick: 0, dt: 50 }));

  assert.deepEqual(Object.keys(state.players), ['player:alpha', 'player:gamma']);
  assert.deepEqual(
    { holderId: holder.id, holderSlot: holder.slot, holdingId: holder.holdingId,
      heldId: held.id, heldSlot: held.slot, beingHeldId: held.beingHeldId },
    { holderId: 'player:alpha', holderSlot: 0, holdingId: 'player:gamma',
      heldId: 'player:gamma', heldSlot: 2, beingHeldId: 'player:alpha' },
  );
  assert.deepEqual(
    { x: held.x, y: held.y, holding: holder.holding, held: held.beingHeld },
    { x: 598, y: 1064, holding: true, held: true },
    'post-update resolves the stable holder ID after the middle entity is removed',
  );
});

test('factory runs representative canonical tick without loading the server engine', async () => {
  const enginePath = require.resolve('../server/modules/game-engine.js');
  assert.equal(require.cache[enginePath], undefined);

  const jsDirectory = path.resolve(__dirname, '../js');
  for (const filename of fs.readdirSync(jsDirectory).filter((name) => name.endsWith('.js'))) {
    const source = fs.readFileSync(path.join(jsDirectory, filename), 'utf8');
    assert.doesNotMatch(
      source,
      /server\/modules|gameEngine|require\s*\(|\bDate\b|setTimeout|setInterval/,
      filename,
    );
  }

  const {
    createEnemyState, createItemState, createPlayerState, createTrashBattleGame,
    createTrashcanState,
  } = await import(moduleUrl);
  const game = createTrashBattleGame();
  const state = game.initialState();
  state.phase = 'game';
  const player = createPlayerState({
    id: 'player:canonical', slot: 0, x: 500, y: 1728, lastX: 500, lastY: 1728,
  });
  const enemy = createEnemyState('enemy:canonical', 'banana', 1301, 1500, 'right');
  enemy.speedX = 0;
  enemy.speedY = 100;
  const item = createItemState('item:canonical', 'coin', {
    x: 800, y: 1856, onFloor: true, disappearsIn: 100,
  });
  const trashcan = createTrashcanState('trashcan:canonical', 1266, 1600);
  state.players[player.id] = player;
  state.enemies[enemy.id] = enemy;
  state.items[item.id] = item;
  state.trashcans[trashcan.id] = trashcan;

  game.step(Object.freeze({ state, tick: 0, dt: 50 }));

  assert.equal(require.cache[enginePath], undefined);
  assert.equal(state.phaseTick, 1);
  assert.equal(player.onFloor, true);
  assert.equal(enemy.intrashcan, true);
  assert.equal(item.onFloor, true);
  assert.equal(item.disappearsIn, 99);
  assert.equal(trashcan.availableIn, 29);
});

test('queued spawn promotes before updates and can collide in the same tick', async () => {
  const {
    createEnemyState, createPlayerState, createTrashBattleGame,
  } = await import(moduleUrl);
  const game = createTrashBattleGame();
  const state = game.initialState();
  state.phase = 'game';
  const player = createPlayerState({
    id: 'player:spawn-target', slot: 0, x: 1200, y: 1728,
    lastX: 1200, lastY: 1728, onFloor: true,
  });
  state.players[player.id] = player;
  state.spawnQueue.push('enemy:queued|trashbag|1200|1856|right');

  game.step(Object.freeze({ state, tick: 0, dt: 50 }));

  assert.equal(state.spawnQueue.length, 0);
  assert.equal(state.spawnCooldown, 49, 'legacy sets 50 then decrements in the promotion tick');
  const queuedEnemy = state.enemies['enemy:queued'];
  assert.equal(queuedEnemy.id, 'enemy:queued');
  assert.deepEqual(
    { enemyDirection: queuedEnemy.direction, lives: player.lives,
      invincibility: player.invincibility },
    { enemyDirection: 'left', lives: 2, invincibility: 75 },
    'promoted enemy updates and resolves player contact in the same tick',
  );
});

test('item deletion during update prevents later collision and post-update work', async () => {
  const {
    createItemState, createPlayerState, createTrashBattleGame,
  } = await import(moduleUrl);
  const game = createTrashBattleGame();
  const state = game.initialState();
  state.phase = 'game';
  const player = createPlayerState({
    id: 'player:expired-coin', slot: 0, x: 1200, y: 1728,
    lastX: 1200, lastY: 1728, onFloor: true,
  });
  const coin = createItemState('item:expired', 'coin', {
    x: 1200, y: 1856, onFloor: true, disappearsIn: 1,
  });
  state.players[player.id] = player;
  state.items[coin.id] = coin;

  game.step(Object.freeze({ state, tick: 0, dt: 50 }));

  assert.equal(state.items[coin.id], null);
  assert.equal(player.coins, 0, 'deleted item cannot collide later in its update slot');
});

test('canonical timers advance identically without access to host time', async () => {
  const { createPlayerState, createTrashBattleGame } = await import(moduleUrl);
  const game = createTrashBattleGame();
  const makeState = () => {
    const state = game.initialState();
    state.phase = 'game';
    state.goalTicks = 3;
    const player = createPlayerState({
      id: 'player:timer', slot: 0, x: 500, y: 1728, lastX: 500, lastY: 1728,
      onFloor: true,
    });
    state.players[player.id] = player;
    return state;
  };
  const first = makeState();
  const second = makeState();
  const OriginalDate = global.Date;
  const originalSetTimeout = global.setTimeout;
  const originalSetInterval = global.setInterval;
  global.Date = class ForbiddenDate {
    constructor() { throw new Error('simulation read host time'); }
    static now() { throw new Error('simulation read host time'); }
  };
  global.setTimeout = () => { throw new Error('simulation scheduled a timeout'); };
  global.setInterval = () => { throw new Error('simulation scheduled an interval'); };
  try {
    for (let tick = 0; tick < 4; tick += 1) {
      game.step(Object.freeze({ state: first, tick, dt: 50 }));
      game.step(Object.freeze({ state: second, tick, dt: 50 }));
    }
  } finally {
    global.Date = OriginalDate;
    global.setTimeout = originalSetTimeout;
    global.setInterval = originalSetInterval;
  }
  assert.deepEqual(first, second);
  assert.equal(first.phaseTick, 4);
  assert.equal(first.goalTicks, 0);
});

test('goal, cooldown, survival, and round-end timers preserve strict tick boundaries', async () => {
  const { createPlayerState, createTrashBattleGame } = await import(moduleUrl);
  const game = createTrashBattleGame();

  const goalState = game.initialState();
  goalState.phase = 'game';
  goalState.goalTicks = 2;
  goalState.spawnCooldown = 2;
  const goalPlayer = createPlayerState({
    id: 'player:goal', slot: 0, x: 500, y: 1728, lastX: 500, lastY: 1728,
    onFloor: true,
  });
  goalPlayer.input.right = true;
  goalState.players[goalPlayer.id] = goalPlayer;
  game.step(Object.freeze({ state: goalState, tick: 0, dt: 50 }));
  assert.deepEqual(
    { goalTicks: goalState.goalTicks, cooldown: goalState.spawnCooldown, x: goalPlayer.x },
    { goalTicks: 1, cooldown: 2, x: 500 },
    'goal countdown pauses the rest of the active simulation',
  );
  game.step(Object.freeze({ state: goalState, tick: 1, dt: 50 }));
  assert.deepEqual(
    { goalTicks: goalState.goalTicks, cooldown: goalState.spawnCooldown, x: goalPlayer.x },
    { goalTicks: 0, cooldown: 1, x: 515 },
    'the tick reducing goal countdown to zero runs simulation and cooldown work',
  );
  game.step(Object.freeze({ state: goalState, tick: 2, dt: 50 }));
  assert.equal(goalState.spawnCooldown, 0);

  const survivalState = game.initialState();
  survivalState.phase = 'game';
  survivalState.phaseTick = 100;
  survivalState.lastDeathTick = 0;
  const survivor = createPlayerState({
    id: 'player:survivor', slot: 0, x: 500, y: 1728, onFloor: true,
  });
  const dead = createPlayerState({ id: 'player:dead', slot: 1, lives: 0, dead: true });
  survivalState.players[survivor.id] = survivor;
  survivalState.players[dead.id] = dead;
  game.step(Object.freeze({ state: survivalState, tick: 100, dt: 50 }));
  assert.equal(survivalState.roundEndTicks, 0, 'equality at 100 ticks does not end survival');
  game.step(Object.freeze({ state: survivalState, tick: 101, dt: 50 }));
  assert.deepEqual(
    { winnerSlot: survivalState.winnerSlot, score: survivor.totalScore,
      roundEndTicks: survivalState.roundEndTicks },
    { winnerSlot: 0, score: 1, roundEndTicks: 100 },
    'strict +101 boundary starts a fresh 100-tick pause without decrementing it',
  );

  survivalState.roundEndTicks = 2;
  game.step(Object.freeze({ state: survivalState, tick: 102, dt: 50 }));
  assert.deepEqual(
    { phase: survivalState.phase, roundEndTicks: survivalState.roundEndTicks },
    { phase: 'game', roundEndTicks: 1 },
  );
  game.step(Object.freeze({ state: survivalState, tick: 103, dt: 50 }));
  assert.deepEqual(
    { phase: survivalState.phase, roundEndTicks: survivalState.roundEndTicks },
    { phase: 'score', roundEndTicks: 0 },
  );
});
