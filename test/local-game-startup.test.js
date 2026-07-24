const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const gameHtmlPath = path.join(__dirname, '../public/client/game.html');
const sessionPath = path.join(__dirname, '../public/client/js/easy-multiplayer-session.mjs');
const sessionUrl = pathToFileURL(sessionPath);
const gatePath = path.join(__dirname, '../public/client/js/startup-gate.mjs');
const gateUrl = pathToFileURL(gatePath);

test('playable startup uses only the local Easy Multiplayer room/session path', async () => {
	const html = fs.readFileSync(gameHtmlPath, 'latin1');
	const sessionSource = fs.readFileSync(sessionPath, 'utf8');
	const startup = html.slice(
		html.indexOf('window.trashBattleCompleteStartup'),
		html.indexOf('function updateScreenSizes'),
	);

	assert.ok(html.indexOf('js/startup-gate.mjs') < html.indexOf('js/easy-multiplayer-session.mjs'));
	assert.match(startup, /loadResources\(\)[\s\S]*markPageInitialized\(\)/);
	assert.doesNotMatch(html, /\benterGame\s*\(|\bgame\.connect\s*\(|\bchat\.connect\s*\(/);
	assert.doesNotMatch(startup, /verify|lobby|playerselection|settings|socket/i);
	assert.doesNotMatch(sessionSource, /socket|verify|lobby|playerselection|settings/i);

	const {
		exposeTrashBattleSession,
		startTrashBattleSession,
	} = await import(sessionUrl.href);
	let configured;
	let connectCount = 0;
	const session = {
		connect() { connectCount += 1; },
		getMirror() { return null; },
	};
	const EasyMultiplayer = {
		performanceMode: {
			createSession(config) {
				configured = config;
				return session;
			},
		},
	};
	const result = await startTrashBattleSession({
		roomReady: Promise.resolve({ roomId: 'local-room' }),
		pageUrl: 'https://trash.example/client/game.html?room=local-room',
		loadEasyMultiplayer: async () => ({ EasyMultiplayer }),
	});

	const events = [];
	class CustomEvent {
		constructor(type, options) {
			this.type = type;
			this.detail = options.detail;
		}
	}
	const browserWindow = {
		CustomEvent,
		dispatchEvent(event) { events.push(event); },
	};
	exposeTrashBattleSession({ browserWindow, session: result.session });

	assert.equal(connectCount, 1);
	assert.equal(configured.room.id, 'local-room');
	assert.equal(configured.room.appId, 'trash-battle-v04');
	assert.equal(configured.game.export, 'createTrashBattleGame');
	assert.equal(typeof configured.getLocalInputs, 'function');
	assert.equal(browserWindow.trashBattleMultiplayerSession, session);
	assert.equal(typeof browserWindow.trashBattleMirrorRenderSource, 'function');
	assert.equal(typeof browserWindow.trashBattleGetLocalClaimSlot, 'function');
	assert.equal(events.length, 1);
	assert.equal(events[0].type, 'trashbattle:session-ready');
	assert.equal(events[0].detail.session, session);
});

test('early session readiness cannot complete loading before resource initialization', async () => {
	const { installBrowserStartupGate } = await import(gateUrl.href);
	const listeners = new Map();
	let resourcesInitialized = false;
	let loadingCompleted = false;
	const browserWindow = {
		addEventListener(type, listener) { listeners.set(type, listener); },
		trashBattleCompleteStartup() {
			assert.equal(resourcesInitialized, true);
			loadingCompleted = true;
		},
	};
	const gate = installBrowserStartupGate(browserWindow);

	listeners.get('trashbattle:session-ready')();
	assert.deepEqual(gate.getState(), {
		pageInitialized: false,
		sessionReady: true,
		completed: false,
	});
	assert.equal(loadingCompleted, false);

	resourcesInitialized = true;
	gate.markPageInitialized();
	assert.equal(loadingCompleted, true);
	assert.deepEqual(gate.getState(), {
		pageInitialized: true,
		sessionReady: true,
		completed: true,
	});
	assert.equal(gate.markPageInitialized(), false);
});
