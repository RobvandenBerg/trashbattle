'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const gameUrl = pathToFileURL(path.resolve(
	__dirname,
	'../public/client/js/trash-battle-game.js',
)).href;

function addPlayers(gameModule, state, count) {
	for (let slot = 0; slot < count; slot += 1) {
		const id = `peer:${slot}`;
		state.slotClaims[slot] = id;
		state.players[id] = gameModule.createPlayerState({
			id,
			slot,
			character: ['trashmanred', 'trashmanblue', 'trashmangreen', 'trashmanyellow'][slot],
			selectedCharacter: null,
		});
	}
}

test('selection timeout assigns defaults, blocks late admission, and keeps the legacy post delay', async () => {
	const gameModule = await import(gameUrl);
	const game = gameModule.createTrashBattleGame();
	const state = game.initialState();
	addPlayers(gameModule, state, 2);
	state.phase = 'playerselection';
	state.selectionTicks = 1;
	let discoveryCalls = 0;
	const context = {
		state,
		getStoppedParticipating: () => [],
		discoverParticipants() {
			discoveryCalls += 1;
			return ['peer:late'];
		},
		query: () => null,
	};

	game.step(context);
	assert.equal(discoveryCalls, 0, 'legacy admission is lobby-only');
	assert.equal(state.selectionCutoff, true);
	assert.equal(state.selectionPostTicks, 39);
	assert.deepEqual(Object.values(state.players).map((player) => player.selectedCharacter), [0, 1]);
	assert.equal(state.phase, 'playerselection');

	for (let tick = 0; tick < 39; tick += 1) game.step(context);
	assert.equal(state.phase, 'game');
	assert.equal(state.round, 1);
});

test('dropping below two participants during selection or gameplay returns to lobby', async () => {
	const gameModule = await import(gameUrl);
	const game = gameModule.createTrashBattleGame();
	for (const phase of ['playerselection', 'game']) {
		const state = game.initialState();
		addPlayers(gameModule, state, 2);
		state.phase = phase;
		game.step({
			state,
			getStoppedParticipating: () => ['peer:1'],
			discoverParticipants: () => [],
		});
		assert.equal(state.phase, 'waiting', `${phase} returns to lobby`);
		assert.deepEqual(state.slotClaims, { 0: 'peer:0' });
		assert.deepEqual(Object.keys(state.players), ['peer:0']);
	}
});

test('score stages, terminal reasons, and automatic next round preserve legacy tick boundaries', async () => {
	const gameModule = await import(gameUrl);
	const game = gameModule.createTrashBattleGame();
	const makeScore = () => {
		const state = game.initialState();
		addPlayers(gameModule, state, 2);
		state.phase = 'score';
		state.round = 1;
		return state;
	};
	const step = (state) => game.step({ state, getStoppedParticipating: () => [] });

	const staged = makeScore();
	staged.scoreTicks = 20;
	step(staged);
	assert.equal(staged.scoreState, 1);
	staged.scoreTicks = 300;
	step(staged);
	assert.equal(staged.scoreState, 10);
	staged.scoreTicks = 400;
	step(staged);
	assert.equal(staged.scoreState, 11);
	staged.scoreTicks = 440;
	step(staged);
	assert.equal(staged.phase, 'game');
	assert.equal(staged.round, 2);

	const terminal = makeScore();
	terminal.gameEndReason = 'somebodyWon';
	terminal.scoreTicks = 400;
	step(terminal);
	assert.equal(terminal.phase, 'waiting');

	const insufficient = makeScore();
	delete insufficient.slotClaims[1];
	delete insufficient.players['peer:1'];
	insufficient.scoreState = 9;
	insufficient.scoreTicks = 300;
	step(insufficient);
	assert.equal(insufficient.gameEndReason, 'lackOfPlayers');
	assert.equal(insufficient.scoreTicks, 0);
	for (let tick = 0; tick < 101; tick += 1) step(insufficient);
	assert.equal(insufficient.phase, 'waiting');
});

test('legacy difficulty and participant counts determine initial enemy population', async () => {
	const gameModule = await import(gameUrl);
	const game = gameModule.createTrashBattleGame();
	for (const [difficulty, count, expected] of [
		['easy', 2, 4], ['easy', 4, 2],
		['medium', 2, 6], ['medium', 4, 4],
		['hard', 2, 8], ['hard', 4, 6],
	]) {
		const state = game.initialState();
		addPlayers(gameModule, state, count);
		for (const player of Object.values(state.players)) player.selectedCharacter = player.slot;
		state.settings.difficulty = difficulty;
		state.phase = 'playerselection';
		state.selectionCutoff = true;
		state.selectionPostTicks = 1;
		game.step({ state, getStoppedParticipating: () => [], query: () => null });
		assert.equal(state.spawnQueue.length, expected, `${difficulty}/${count}`);
	}
});

