const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const gameUrl = pathToFileURL(path.join(
	__dirname,
	'../public/client/js/trash-battle-game.js',
));
const consumerUrl = pathToFileURL(path.join(
	__dirname,
	'../public/client/js/sound-event-consumer.mjs',
));
const sessionUrl = pathToFileURL(path.join(
	__dirname,
	'../public/client/js/easy-multiplayer-session.mjs',
));

function deepFreeze(value) {
	Object.freeze(value);
	for (const child of Object.values(value)) {
		if (child && typeof child === 'object' && !Object.isFrozen(child)) deepFreeze(child);
	}
	return value;
}

test('simulation emits deterministic rollback-confirmed gameplay sound families', async () => {
	const { emitGameplaySoundEvents } = await import(gameUrl.href);
	const before = {
		players: {
			'p:action': {
				speedY: 0, onFloor: true, holding: true, holdingId: 'item:held',
				kicked: 0, stunned: 0, intrashcan: false, lives: 1,
				dead: false, sprite: 'stand_right',
			},
			'p:hit': {
				speedY: 0, onFloor: false, holding: false, holdingId: null,
				kicked: 0, stunned: 0, intrashcan: false, lives: 1,
				dead: false, sprite: 'stand_left',
			},
		},
		enemies: {},
		items: { 'item:coin': { kicked: 0, intrashcan: false, sprite: 'normal', beingHeld: false } },
		winnerSlot: null,
	};
	const world = {
		phaseTick: 12,
		winnerSlot: 0,
		players: {
			'p:action': {
				speedY: -115, onFloor: false, holding: false, holdingId: null,
				kicked: 0, stunned: 0, intrashcan: false, lives: 1,
				dead: false, sprite: 'jump_right',
			},
			'p:hit': {
				speedY: -40, onFloor: false, holding: false, holdingId: null,
				kicked: 1, stunned: 70, intrashcan: true, lives: 0,
				dead: true, sprite: 'stunned',
			},
		},
		enemies: {},
		items: { 'item:coin': { kicked: 0, intrashcan: false, sprite: 'gain', beingHeld: false } },
		presentationEvents: [],
		presentationEventLog: [],
	};
	const emitted = [];

	const events = emitGameplaySoundEvents({
		emit: (type, event) => emitted.push({ type, event }),
	}, before, world);

	assert.deepEqual(events.map((event) => event.action).sort(), [
		'death', 'item', 'jump', 'kick', 'stun', 'throw', 'trashcan', 'victory',
	]);
	assert.deepEqual(new Set(events.map((event) => event.name)), new Set([
		'entertrashcan', 'jump', 'kick', 'playerhit', 'stun', 'throw',
	]));
	assert.equal(events.every((event) => event.confirm === 'rollback-confirmed'), true);
	assert.equal(new Set(events.map((event) => event.key)).size, events.length);
	assert.equal(events.every((event) => event.key.includes('tick:12')), true);
	assert.deepEqual(emitted, events.map((event) => ({ type: 'sound', event })));
	assert.deepEqual(world.presentationEventLog.map(JSON.parse), events);
	assert.equal(world.presentationEventLog.every((record) => typeof record === 'string'), true);
	for (let index = 0; index < events.length; index += 1) {
		assert.notStrictEqual(emitted[index].event, events[index]);
	}
});

test('browser consumes each rollback-confirmed sound key once without mutation', async () => {
	const { createSoundEventConsumer } = await import(consumerUrl.href);
	const played = [];
	const consumer = createSoundEventConsumer((name) => played.push(name));
	const events = Object.freeze([
		Object.freeze({
			key: 'trash-battle:sound:jump:tick:4:entity:p:1',
			tick: 4,
			confirm: 'rollback-confirmed',
			confirmed: true,
			name: 'jump',
		}),
	]);

	consumer.consume(Object.freeze([{
		...events[0],
		key: 'trash-battle:sound:jump:tick:3:entity:p:1',
		confirmed: false,
	}]));
	assert.deepEqual(played, []);
	consumer.consume(events);
	consumer.consume(events);
	consumer.consume(Object.freeze([{ ...events[0] }]));
	consumer.consume(Object.freeze([{
		...events[0],
		key: 'trash-battle:sound:jump:tick:5:entity:p:1',
	}]));

	assert.deepEqual(played, ['jump', 'jump']);
	assert.equal(Object.isFrozen(events), true);
	assert.equal(Object.isFrozen(events[0]), true);
	const gameHtml = fs.readFileSync(path.join(__dirname, '../public/client/game.html'), 'latin1');
	const mirrorAudio = gameHtml.slice(
		gameHtml.indexOf('\tif(window.trashBattleSoundEventConsumer)', gameHtml.indexOf('drawCorner')),
		gameHtml.indexOf('\n\tif(nextPacket.goal.visible)', gameHtml.indexOf('drawCorner')),
	);
	assert.match(mirrorAudio, /consume\(nextPacket\.presentationEvents\)/);
	assert.doesNotMatch(mirrorAudio, /splice|push|pop|shift/);
});

test('corrected speculative sound is suppressed while delayed finalized sound plays once', async () => {
	const gameModule = await import(gameUrl.href);
	const { createPlayerState, createTrashBattleGame } = gameModule;
	const { createTrashBattleSession } = await import(sessionUrl.href);
	const { createMirrorRenderSource } = await import(pathToFileURL(path.join(
		__dirname,
		'../public/client/js/mirror-render-adapter.mjs',
	)).href);
	const { createSoundEventConsumer } = await import(consumerUrl.href);
	const game = createTrashBattleGame();
	const base = game.initialState();
	base.phase = 'game';
	base.phaseTick = 20;
	base.slotClaims[0] = 'p:late-render';
	base.players['p:late-render'] = createPlayerState({
		id: 'p:late-render', slot: 0, character: 'trashmanred',
		x: 500, y: 1728, lastX: 500, lastY: 1728, onFloor: true,
	});
	const tickContext = (state, jump) => ({
		state,
		getStoppedParticipating: () => [],
		query: (_id, _context, name) => {
			if (name === 'jumpHeld') return jump;
			if (name === 'jumpPress') return jump ? 1 : null;
			if (name === 'moveAxis') return 0;
			if (name === 'holdHeld') return false;
			return null;
		},
	});

	let sessionState = null;
	let finalizedFloor = -1;
	const EasyMultiplayer = {
		performanceMode: {
			createSession(config) {
				assert.equal(config.game.module, gameUrl.href);
				assert.equal(config.game.export, 'createTrashBattleGame');
				const configuredGame = gameModule[config.game.export]();
				return {
					loadState(state) { sessionState = state; },
					drive(jump) { configuredGame.step(tickContext(sessionState, jump)); },
					finalize(tick) { finalizedFloor = tick; },
					getMirror() { return deepFreeze({ tick: sessionState.phaseTick, state: sessionState }); },
					getRuntimeStatus() { return { finalizedFloor }; },
				};
			},
		},
	};
	const { session } = createTrashBattleSession({
		EasyMultiplayer,
		roomId: 'sound-correction-room',
		pageUrl: pathToFileURL(path.join(__dirname, '../public/client/game.html')).href,
	});
	const renderSource = createMirrorRenderSource(session);

	const speculative = structuredClone(base);
	session.loadState(speculative);
	session.drive(true);
	assert.equal(JSON.parse(speculative.presentationEventLog[0]).action, 'jump');
	const corrected = structuredClone(base);
	session.loadState(corrected);
	session.drive(false);
	assert.deepEqual(corrected.presentationEventLog, []);

	const played = [];
	const consumer = createSoundEventConsumer((name) => played.push(name));
	session.finalize(20);
	consumer.consume(renderSource().presentationEvents);
	assert.deepEqual(played, []);

	const delayed = structuredClone(base);
	session.loadState(delayed);
	session.drive(true);
	session.drive(false);
	assert.equal(delayed.phaseTick, 22);
	assert.equal(delayed.presentationEventLog.length, 1);
	const renderState = renderSource();
	assert.equal(renderState.presentationEvents[0].confirmed, true);
	consumer.consume(renderState.presentationEvents);
	consumer.consume(renderState.presentationEvents);

	assert.deepEqual(played, ['jump']);
	assert.equal(consumer.hasAcknowledged(JSON.parse(delayed.presentationEventLog[0]).key), true);
	assert.equal(Object.isFrozen(delayed.presentationEventLog), true);
	assert.equal(delayed.presentationEventLog.length, 1);
});

test('Easy Multiplayer v0.4 publishes finalizedFloor through runtime status', async () => {
	const easyMultiplayerRoot = process.env.EASY_MULTIPLAYER_ROOT
		?? path.resolve(__dirname, '../../Easy-Multiplayer/easy_multiplayer/releases/0.4');
	const { EasyMultiplayer } = await import(pathToFileURL(path.join(
		easyMultiplayerRoot,
		'EasyMultiplayer.js',
	)).href);
	const transport = {
		localId: 'local:confirmation-api',
		connect() {}, disconnect() {}, send() {}, broadcast() {}, sendClockSync() {},
		getPeers: () => [],
		onMessage: () => () => {},
		onPeerJoin: () => () => {},
		onPeerLeave: () => () => {},
		attachClockSync: () => () => {},
	};
	const session = EasyMultiplayer.performanceMode.createSession({
		transport,
		runtimeMode: 'time-sliced',
		game: {
			initialState: () => ({ tick: 0 }),
			step: (ctx) => ctx.state,
			dt: 50,
			autoDiscoverParticipants: false,
		},
		getLocalInputs: () => ({ discoverable: true, input: {} }),
		tickMs: 50,
		maxParticipants: 4,
	});
	const status = session.getRuntimeStatus();

	assert.equal('finalizedFloor' in status, true);
	assert.equal(typeof status.finalizedFloor, 'number');
	session.disconnect();
});
