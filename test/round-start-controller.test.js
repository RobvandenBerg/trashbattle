const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const gamePath = path.join(__dirname, '../public/client/js/trash-battle-game.js');
const gameUrl = pathToFileURL(gamePath);
const sessionUrl = pathToFileURL(path.join(
	__dirname,
	'../public/client/js/easy-multiplayer-session.mjs',
));

function discovery(claims) {
	return (predicate, limit, context) => claims
		.filter(({ input }) => predicate(input, context))
		.map(({ id }) => id)
		.sort()
		.slice(0, limit);
}

test('round starts once at two distinct ready claims and remains resettable', async () => {
	const { createTrashBattleSession } = await import(sessionUrl.href);
	const configuredSession = createTrashBattleSession({
		EasyMultiplayer: {
			performanceMode: {
				createSession(config) { return { config }; },
			},
		},
		roomId: 'round-start-room',
		pageUrl: pathToFileURL(path.join(__dirname, '../public/client/game.html')).href,
	});
	const configuredGameModule = await import(configuredSession.config.game.module);
	const createGame = configuredGameModule[configuredSession.config.game.export];
	const { resetRoundStart } = configuredGameModule;
	assert.equal(typeof createGame, 'function');
	assert.equal(configuredSession.config.maxParticipants, 4);
	const game = createGame();
	const state = game.initialState();
	const inputs = {
		'peer:a': { presses: { start: 0 }, characterChoice: null },
		'peer:b': { presses: { start: 0 }, characterChoice: null },
	};
	const query = (id, context, name) => game.queries[name]([inputs[id]], context);

	game.step({
		state,
		discoverParticipants: discovery([{ id: 'peer:b', input: { claimSlot: 3 } }]),
		getStoppedParticipating: () => [],
	});
	assert.equal(state.phase, 'waiting');
	assert.equal(state.roundStart.started, false);
	assert.deepEqual(state.roundStart.readySlots, [3]);

	game.step({
		state,
		discoverParticipants: discovery([
			{ id: 'peer:b', input: { claimSlot: 3 } },
			{ id: 'peer:a', input: { claimSlot: 1 } },
		]),
		getStoppedParticipating: () => [],
		query,
	});
	assert.equal(state.phase, 'waiting', 'two claims alone do not start the round');
	assert.equal(state.roundStart.started, false);
	assert.deepEqual(state.roundStart.readySlots, [1, 3]);

	inputs['peer:a'].presses.start = 1;
	game.step({
		state,
		discoverParticipants: discovery([]),
		getStoppedParticipating: () => [],
		query,
	});
	assert.equal(state.phase, 'waiting');
	assert.equal(state.roundStart.countdownTicks, 100);

	game.step({
		state,
		discoverParticipants: discovery([]),
		getStoppedParticipating: () => ['peer:b'],
		query,
	});
	assert.equal(state.phase, 'waiting');
	assert.equal(state.roundStart.countdownTicks, 0, 'leaving below two cancels countdown');

	game.step({
		state,
		discoverParticipants: discovery([{ id: 'peer:b', input: { claimSlot: 3 } }]),
		getStoppedParticipating: () => [],
		query,
	});
	assert.equal(state.roundStart.countdownTicks, 0,
		'rejoin does not replay the previously consumed start press');
	inputs['peer:a'].presses.start = 2;
	game.step({
		state,
		discoverParticipants: discovery([]),
		getStoppedParticipating: () => [],
		query,
	});
	assert.equal(state.roundStart.countdownTicks, 100);
	for (let tick = 0; tick < 100; tick += 1) {
		game.step({
			state,
			discoverParticipants: discovery([]),
			getStoppedParticipating: () => [],
			query,
		});
	}
	assert.equal(state.phase, 'playerselection');

	inputs['peer:a'].characterChoice = 0;
	inputs['peer:b'].characterChoice = 1;
	game.step({
		state,
		discoverParticipants: discovery([]),
		getStoppedParticipating: () => [],
		query,
	});
	assert.equal(state.phase, 'playerselection');
	assert.equal(state.selectionPostTicks, 39);
	for (let tick = 0; tick < 39; tick += 1) {
		game.step({
			state,
			discoverParticipants: discovery([]),
			getStoppedParticipating: () => [],
			query,
		});
	}
	assert.equal(state.phase, 'game');
	assert.equal(state.phaseTick, 0);
	assert.equal(state.round, 1);
	assert.ok(Object.keys(state.level.floors).length >= 6);
	assert.ok(Object.keys(state.trashcans).length >= 1);
	assert.equal(state.spawnQueue.length, 6, 'medium two-player round queues six enemies');
	assert.deepEqual(state.roundStart, {
		started: true,
		sequence: 1,
		countdownTicks: 0,
		consumedStartPresses: { 'peer:a': 2 },
		readySlots: [1, 3],
		startedSlots: [1, 3],
		rematchReadySlots: [],
	});

	game.step({ state, getStoppedParticipating: () => [] });
	assert.equal(state.roundStart.sequence, 1);
	assert.deepEqual(state.roundStart.startedSlots, [1, 3]);

	resetRoundStart(state);
	assert.equal(state.phase, 'waiting');
	assert.equal(state.phaseTick, 0);
	assert.deepEqual(state.roundStart, {
		started: false,
		sequence: 1,
		countdownTicks: 0,
		consumedStartPresses: {},
		readySlots: [],
		startedSlots: [],
		rematchReadySlots: [],
	});
});

test('round readiness is distinct and deterministically slot ordered', async () => {
	const { createRoundStartState, updateRoundStart } = await import(gameUrl.href);
	const source = fs.readFileSync(gamePath, 'utf8');
	const controllerSource = source.slice(
		source.indexOf('export function createRoundStartState'),
		source.indexOf('function captureSoundState'),
	);
	assert.doesNotMatch(controllerSource, /game\.start|socket|lobby|playerselection|selectCharacter/i);

	const world = {
		phase: 'waiting',
		phaseTick: 9,
		round: 0,
		roundStart: createRoundStartState(),
		slotClaims: { 3: 'peer:c', 0: 'peer:a', 2: 'peer:c', 1: 'peer:b' },
	};
	assert.equal(updateRoundStart(world), true);
	assert.deepEqual(world.roundStart.readySlots, [0, 1, 2]);
	assert.deepEqual(world.roundStart.startedSlots, [0, 1, 2]);
	assert.equal(updateRoundStart(world), false);
	assert.equal(world.roundStart.sequence, 1);

	const duplicateOnly = {
		phase: 'waiting', phaseTick: 0, round: 0,
		roundStart: createRoundStartState(),
		slotClaims: { 0: 'peer:a', 1: 'peer:a' },
	};
	assert.equal(updateRoundStart(duplicateOnly), false);
	assert.deepEqual(duplicateOnly.roundStart.readySlots, [0]);
});
