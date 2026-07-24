const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const sessionPath = path.join(__dirname, '../public/client/js/easy-multiplayer-session.mjs');
const gamePath = path.join(__dirname, '../public/client/js/trash-battle-game.js');
const htmlPath = path.join(__dirname, '../public/client/game.html');

test('legacy score timeline starts the next canonical round automatically without server state', async () => {
	const gameModule = await import(pathToFileURL(gamePath).href);
	const forbiddenSource = [sessionPath, gamePath]
		.map((file) => fs.readFileSync(file, 'utf8'))
		.join('\n');
	assert.doesNotMatch(forbiddenSource, /socket|XMLHttpRequest|fetch\s*\(|submitResult|game\.start/i);
	const html = fs.readFileSync(htmlPath, 'utf8');
	assert.match(html, /function drawScore\(timestamp\)/);
	assert.doesNotMatch(html, /trashBattleRequestLocalRematch\(\)/);
	assert.doesNotMatch(html, /local-score-display|data-score-rematch/);

	const game = gameModule.createTrashBattleGame();
	const state = game.initialState();
	state.phase = 'game';
	state.round = 1;
	state.slotClaims = { 0: 'peer:one', 2: 'peer:two' };
	state.players['peer:one'] = gameModule.createPlayerState({
		id: 'peer:one', slot: 0, character: 'trashmanred',
		x: 500, y: 1728, onFloor: true, coins: state.settings.maxCoins,
	});
	state.players['peer:two'] = gameModule.createPlayerState({
		id: 'peer:two', slot: 2, character: 'trashmangreen',
		x: 700, y: 1728, onFloor: true,
	});
	game.step({ state, tick: 80, getStoppedParticipating: () => [] });
	state.roundEndTicks = 1;
	game.step({ state, tick: 81, getStoppedParticipating: () => [] });
	assert.equal(state.phase, 'score');
	assert.equal(state.scoreStartedTick, 81);

	for (let tick = 82; tick <= 522; tick += 1) {
		game.step({ state, tick, getStoppedParticipating: () => [] });
	}
	assert.equal(state.phase, 'game');
	assert.equal(state.phaseTick, 0);
	assert.equal(state.round, 2);
	assert.deepEqual(state.slotClaims, { 0: 'peer:one', 2: 'peer:two' });
	assert.deepEqual(state.roundStart.startedSlots, [0, 2]);
	assert.equal(state.roundStart.sequence, 1);
	assert.equal(state.players['peer:one'].totalScore, 1);
	assert.equal(state.players['peer:two'].totalScore, 0);
	assert.equal(state.players['peer:one'].coins, 0);
	assert.equal(state.players['peer:one'].lives, state.settings.lives);
	assert.equal(state.players['peer:one'].x, state.level.playerSpawns[0].x);
	assert.equal(state.players['peer:two'].x, state.level.playerSpawns[2].x);
	assert.deepEqual(state.items, {});
	assert.ok(state.spawnQueue.length > 0);
	assert.ok(Object.keys(state.trashcans).length > 0);
});
