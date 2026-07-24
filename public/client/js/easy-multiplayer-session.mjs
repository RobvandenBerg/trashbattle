import { roomBootstrapReady } from './room-bootstrap.mjs';
import { browserLocalInputController } from './local-input-controller.mjs';
import { createMirrorRenderSource } from './mirror-render-adapter.mjs?v=slot-release-20260723';
import { createSoundEventConsumer } from './sound-event-consumer.mjs';

export const EASY_MULTIPLAYER_V04_URL =
	'https://libs.letsinspire.com/easy_multiplayer/releases/0.4/EasyMultiplayer.js';
export const TRASH_BATTLE_APP_ID = 'trash-battle-v04';
export const TRASH_BATTLE_GAME_EXPORT = 'createTrashBattleGame';
export const TRASH_BATTLE_TICK_MS = 50;
export const TRASH_BATTLE_MAX_PARTICIPANTS = 4;
export const TRASH_BATTLE_INPUT_DELAY_TICKS = 1;

export function createTrashBattleWorker() {
	return new Worker(new URL('./easy-multiplayer-worker.mjs', import.meta.url), { type: 'module' });
}

export function loadEasyMultiplayerV04() {
	return import(EASY_MULTIPLAYER_V04_URL);
}

let localClaimSlot = null;
let localCharacterChoice = null;
let localStartPress = 0;
let localRematchPress = 0;
let localStopParticipatingPending = false;

export function setLocalClaimSlot(slot) {
	const nextSlot = Number.isInteger(slot) && slot >= 0 && slot <= 3 ? slot : null;
	localStopParticipatingPending = nextSlot === null && localClaimSlot !== null;
	localClaimSlot = nextSlot;
	if (localClaimSlot === null) localCharacterChoice = null;
}

export function getLocalClaimSlot() {
	return localClaimSlot;
}

export function setLocalCharacterChoice(choice) {
	localCharacterChoice = Number.isInteger(choice) && choice >= 0 && choice <= 3
		? choice
		: null;
}

export function requestLocalRematch() {
	localRematchPress += 1;
	return localRematchPress;
}

export function requestLocalStart() {
	localStartPress += 1;
	return localStartPress;
}

export function sampleLocalInput() {
	if (localStopParticipatingPending) {
		localStopParticipatingPending = false;
		return { stopParticipating: true };
	}
	const controls = browserLocalInputController.snapshot();
	return {
		discoverable: Number.isInteger(localClaimSlot),
		input: {
			claimSlot: localClaimSlot,
			characterChoice: localCharacterChoice,
			...controls,
			presses: {
				...controls.presses,
				start: localStartPress,
				rematch: localRematchPress,
			},
		},
	};
}

export function createTrashBattleSessionConfig({
	roomId,
	pageUrl,
	getLocalInputs = sampleLocalInput,
}) {
	if (typeof roomId !== 'string' || roomId.length === 0) {
		throw new Error('Trash Battle multiplayer requires a nonempty room ID');
	}

	return {
		room: {
			id: roomId,
			appId: TRASH_BATTLE_APP_ID,
		},
		game: {
			module: new URL('./js/trash-battle-game.js', pageUrl).href,
			export: TRASH_BATTLE_GAME_EXPORT,
		},
		getLocalInputs,
		tickMs: TRASH_BATTLE_TICK_MS,
		maxParticipants: TRASH_BATTLE_MAX_PARTICIPANTS,
		dev: true,
		advanced: {
			workerFactory: createTrashBattleWorker,
			engine: { inputDelay: TRASH_BATTLE_INPUT_DELAY_TICKS },
		},
	};
}

export function createTrashBattleSession({ EasyMultiplayer, roomId, pageUrl }) {
	const config = createTrashBattleSessionConfig({ roomId, pageUrl });
	const session = EasyMultiplayer.performanceMode.createSession(config);
	return { config, session };
}

export async function startTrashBattleSession({
	roomReady = roomBootstrapReady,
	pageUrl = globalThis.location?.href,
	loadEasyMultiplayer = loadEasyMultiplayerV04,
} = {}) {
	const room = await roomReady;
	if (!room) {
		throw new Error('Trash Battle room bootstrap did not produce a room');
	}

	const { EasyMultiplayer } = await loadEasyMultiplayer();
	const result = createTrashBattleSession({
		EasyMultiplayer,
		roomId: room.roomId,
		pageUrl,
	});
	result.session.connect();
	return result;
}

export function exposeTrashBattleSession({ browserWindow, session }) {
	browserWindow.trashBattleMultiplayerSession = session;
	browserWindow.trashBattleMirrorRenderSource = createMirrorRenderSource(session);
	browserWindow.trashBattleSoundEventConsumer = createSoundEventConsumer((name) => {
		if (typeof browserWindow.playSound === 'function') browserWindow.playSound(name);
	});
	browserWindow.trashBattleSetLocalClaimSlot = setLocalClaimSlot;
	browserWindow.trashBattleGetLocalClaimSlot = getLocalClaimSlot;
	browserWindow.trashBattleSetLocalCharacterChoice = setLocalCharacterChoice;
	browserWindow.trashBattleRequestLocalStart = requestLocalStart;
	browserWindow.trashBattleRequestLocalRematch = requestLocalRematch;
	browserWindow.dispatchEvent(new browserWindow.CustomEvent(
		'trashbattle:session-ready',
		{ detail: { session } },
	));
	if (typeof session.pump === 'function' && typeof browserWindow.requestAnimationFrame === 'function') {
		const pumpSession = () => {
			if (browserWindow.trashBattleMultiplayerSession !== session) return;
			session.pump();
			browserWindow.requestAnimationFrame(pumpSession);
		};
		browserWindow.requestAnimationFrame(pumpSession);
	}
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
	startTrashBattleSession().then(({ session }) => {
		exposeTrashBattleSession({ browserWindow: window, session });
	}).catch((error) => {
		console.error('Trash Battle multiplayer startup failed', error);
	});
}
