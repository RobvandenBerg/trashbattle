const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const gameModuleUrl = pathToFileURL(
	path.resolve(__dirname, '../public/client/js/trash-battle-game.js'),
).href;
const easyMultiplayerRoot = process.env.EASY_MULTIPLAYER_ROOT
	?? path.resolve(__dirname, '../../Easy-Multiplayer/easy_multiplayer/releases/0.4');
const queryContextUrl = pathToFileURL(path.join(easyMultiplayerRoot, 'QueryContext.js')).href;

test('irrelevant active and spectator control changes produce no rollback anchor', async () => {
	const [{ createPlayerState, createTrashBattleGame }, { QueryLog }] = await Promise.all([
		import(gameModuleUrl),
		import(queryContextUrl),
	]);
	const game = createTrashBattleGame();
	const state = game.initialState();
	state.phase = 'game';
	state.level.floors = {};
	const active = createPlayerState({
		id: 'participant:active', slot: 0, x: 500, y: 1000, speedY: 0, onFloor: false,
	});
	const spectator = createPlayerState({
		id: 'spectator:fifth', slot: 3, x: 2000, y: 1000, speedY: 0, onFloor: false,
	});
	state.players[active.id] = active;
	state.players[spectator.id] = spectator;
	state.slotClaims[0] = active.id;

	const originalInputs = {
		[active.id]: {
			left: false, right: true, jump: false, hold: false,
			presses: { left: 0, right: 1, jump: 0, hold: 0 },
		},
		[spectator.id]: {
			left: false, right: false, jump: false, hold: false,
			presses: { left: 0, right: 0, jump: 0, hold: 0 },
		},
	};
	const log = new QueryLog({ queryRegistry: game.queries, devMode: true });
	const queriedParticipants = [];
	const context = {
		state,
		tick: 0,
		dt: 50,
		query(id, queryContext, name) {
			queriedParticipants.push(id);
			return log.query({
				tick: 0,
				participantIds: id,
				ctx: queryContext,
				predicate: game.queries[name],
				inputAt: (participantId) => originalInputs[participantId] ?? null,
			});
		},
	};

	game.step(Object.freeze(context));
	assert.deepEqual(queriedParticipants, [active.id]);
	assert.equal(log.querySize, 1);
	assert.deepEqual(log.ticks(), [0]);

	const activeCorrection = {
		...originalInputs[active.id],
		jump: true,
		hold: true,
		presses: { left: 0, right: 1, jump: 99, hold: 99 },
	};
	const activeRollback = log.recheck({
		changedPlayers: new Set([active.id]),
		fromTick: 0,
		toTick: 0,
		inputAt: (participantId) => participantId === active.id
			? activeCorrection
			: originalInputs[participantId] ?? null,
	});
	assert.equal(activeRollback, null, 'unqueried active controls do not request rollback');
	assert.equal(log.querySize, 1, 'recheck preserves query instrumentation');

	const spectatorCorrection = {
		left: true,
		right: true,
		jump: true,
		hold: true,
		presses: { left: 40, right: 40, jump: 40, hold: 40 },
	};
	const spectatorRollback = log.recheck({
		changedPlayers: new Set([spectator.id]),
		fromTick: 0,
		toTick: 0,
		inputAt: (participantId) => participantId === spectator.id
			? spectatorCorrection
			: originalInputs[participantId] ?? null,
	});
	assert.equal(spectatorRollback, null, 'spectator controls do not request rollback');
	assert.equal(log.querySize, 1);
	assert.deepEqual(queriedParticipants, [active.id], 'spectator was never queried');
});

test('relevant correction returns the earliest affected recorded tick', async () => {
	const [{ createPlayerState, createTrashBattleGame }, { QueryLog }] = await Promise.all([
		import(gameModuleUrl),
		import(queryContextUrl),
	]);
	const game = createTrashBattleGame();
	const state = game.initialState();
	state.phase = 'game';
	state.level.floors = {};
	const active = createPlayerState({
		id: 'participant:active', slot: 0, x: 500, y: 1000, speedY: 0, onFloor: false,
	});
	state.players[active.id] = active;
	state.slotClaims[0] = active.id;
	const neutral = {
		left: false, right: false, jump: false, hold: false,
		presses: { left: 0, right: 0, jump: 0, hold: 0 },
	};
	const originalByTick = [structuredClone(neutral), structuredClone(neutral), structuredClone(neutral)];
	const correctedAtTwo = {
		...neutral,
		right: true,
		presses: { ...neutral.presses, right: 1 },
	};
	const log = new QueryLog({ queryRegistry: game.queries, devMode: true });
	let currentTick = 0;
	const context = {
		state,
		dt: 50,
		query(id, queryContext, name) {
			return log.query({
				tick: currentTick,
				participantIds: id,
				ctx: queryContext,
				predicate: game.queries[name],
				inputAt: () => originalByTick[currentTick],
			});
		},
	};

	for (currentTick = 0; currentTick < 3; currentTick += 1) {
		game.step(Object.freeze({ ...context, tick: currentTick }));
	}
	assert.equal(log.querySize, 3);
	assert.deepEqual(log.ticks(), [0, 1, 2]);

	const correctedInputAt = (_participantId, tick) => (
		tick === 2 ? correctedAtTwo : originalByTick[tick]
	);
	assert.equal(log.recheck({
		changedPlayers: new Set([active.id]),
		fromTick: 0,
		toTick: 1,
		inputAt: correctedInputAt,
	}), null, 'no tick before the correction is selected');
	assert.equal(log.recheck({
		changedPlayers: new Set([active.id]),
		fromTick: 0,
		toTick: 2,
		inputAt: correctedInputAt,
	}), 2, 'the changed queried axis anchors rollback at tick 2');
	assert.equal(log.querySize, 3);
	assert.deepEqual(log.ticks(), [0, 1, 2]);
});
