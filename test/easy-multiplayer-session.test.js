const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const moduleUrl = pathToFileURL(
	path.join(__dirname, '../public/client/js/easy-multiplayer-session.mjs'),
);

async function loadSessionModule() {
	return import(moduleUrl.href);
}

test('builds the exact Easy Multiplayer v0.4 Trash Battle configuration', async () => {
	const {
		EASY_MULTIPLAYER_V04_URL,
		createTrashBattleSessionConfig,
		sampleLocalInput,
	} = await loadSessionModule();
	const config = createTrashBattleSessionConfig({
		roomId: 'shared-room',
		pageUrl: 'https://trash.example/client/game.html?room=shared-room#play',
	});

	assert.equal(
		EASY_MULTIPLAYER_V04_URL,
		'https://libs.letsinspire.com/easy_multiplayer/releases/0.4/EasyMultiplayer.js',
	);
	assert.deepEqual(config, {
		room: { id: 'shared-room', appId: 'trash-battle-v04' },
		game: {
			module: 'https://trash.example/client/js/trash-battle-game.js',
			export: 'createTrashBattleGame',
		},
		getLocalInputs: sampleLocalInput,
		tickMs: 50,
		maxParticipants: 4,
		dev: true,
		advanced: {
			workerFactory: config.advanced.workerFactory,
			engine: { inputDelay: 1 },
		},
	});
	assert.equal(config.getLocalInputs, sampleLocalInput);
});

test('local input sampling exposes a normalized slot claim alongside its plain snapshot', async () => {
	const { getLocalClaimSlot, sampleLocalInput, setLocalClaimSlot } = await loadSessionModule();

	for (const slot of [0, 1, 2, 3]) {
		setLocalClaimSlot(slot);
		assert.equal(getLocalClaimSlot(), slot);
		assert.deepEqual(sampleLocalInput(), {
			discoverable: true,
			input: {
				claimSlot: slot,
				characterChoice: null,
				left: false,
				right: false,
				jump: false,
				hold: false,
				presses: {
					left: 0, right: 0, jump: 0, hold: 0, start: 0, rematch: 0,
				},
			},
		});
	}

	setLocalClaimSlot(null);
	assert.equal(getLocalClaimSlot(), null);
	assert.deepEqual(sampleLocalInput(), { stopParticipating: true });

	for (const invalid of [undefined, null, -1, 4, 1.5, '2']) {
		setLocalClaimSlot(invalid);
		assert.equal(getLocalClaimSlot(), null);
		assert.deepEqual(sampleLocalInput(), {
			discoverable: false,
			input: {
				claimSlot: null,
				characterChoice: null,
				left: false,
				right: false,
				jump: false,
				hold: false,
				presses: {
					left: 0, right: 0, jump: 0, hold: 0, start: 0, rematch: 0,
				},
			},
		});
	}
});

test('configured browser module exists under the public root and exports the factory', async () => {
	const { createTrashBattleSessionConfig } = await loadSessionModule();
	const config = createTrashBattleSessionConfig({
		roomId: 'served-module',
		pageUrl: 'https://trash.example/client/game.html?room=served-module',
	});
	const pathname = new URL(config.game.module).pathname;
	const publicModulePath = path.resolve(__dirname, `../public${pathname}`);

	assert.equal(pathname, '/client/js/trash-battle-game.js');
	assert.equal(fs.existsSync(publicModulePath), true);
	const gameModule = await import(pathToFileURL(publicModulePath).href);
	assert.equal(typeof gameModule.createTrashBattleGame, 'function');
});

test('startup reuses the bootstrapped room and connects exactly one session', async () => {
	const { startTrashBattleSession } = await loadSessionModule();
	const calls = [];
	let connects = 0;
	const session = {
		connect() { connects += 1; },
	};
	const EasyMultiplayer = {
		performanceMode: {
			createSession(config) {
				calls.push(config);
				return session;
			},
		},
	};

	const result = await startTrashBattleSession({
		roomReady: Promise.resolve({
			roomId: 'already-generated',
			shareUrl: 'https://trash.example/client/game.html?room=already-generated',
		}),
		pageUrl: 'https://trash.example/client/game.html?room=already-generated',
		loadEasyMultiplayer: async () => ({ EasyMultiplayer }),
	});

	assert.equal(result.session, session);
	assert.equal(connects, 1);
	assert.equal(calls.length, 1);
	assert.equal(calls[0].room.id, 'already-generated');
	assert.equal(calls[0].game.export, 'createTrashBattleGame');
	assert.equal(typeof calls[0].getLocalInputs, 'function');
});
