/**
 * worker-input-controller.mjs
 *
 * Worker reproduction of `local-input-controller.mjs`.
 *
 * The DOM controller listens on `window` `keydown`/`keyup`. A Webspace content
 * Worker instead receives FORWARDED keyboard events (`{ key, code, type }`) from
 * the host through `ReceiveInteraction`. This module reproduces the SAME snapshot
 * shape and the SAME keymap so the EM `getLocalInputs` sampler behaves identically
 * to the standalone page:
 *
 *   snapshot() -> { left, right, jump, hold, presses: { left, right, jump, hold } }
 *
 * Keymap (identical to local-input-controller.mjs KEY_ACTIONS):
 *   ArrowLeft / a  -> left
 *   ArrowRight / d -> right
 *   ArrowUp / w    -> jump
 *   Space (' ')    -> hold
 *
 * It ALSO exposes `keyFunctionForEvent()` for the lobby / character-select
 * `handleKey(host, keyFunction, releasing)` path (enter / left / up / right /
 * down / spacebar), mirroring `trash-battle-input.mjs` keyFunctionForKeyCode so
 * a worker can drive lobby joins/leaves and character selection from the same
 * forwarded events.
 */

// game.html / local-input-controller.mjs gameplay keymap, by KeyboardEvent.key.
const GAMEPLAY_KEY_ACTIONS = Object.freeze({
	ArrowLeft: 'left',
	a: 'left',
	A: 'left',
	ArrowRight: 'right',
	d: 'right',
	D: 'right',
	ArrowUp: 'jump',
	w: 'jump',
	W: 'jump',
	' ': 'hold',
});

// Fallback by KeyboardEvent.code for hosts that forward code but a synthetic key.
const GAMEPLAY_CODE_ACTIONS = Object.freeze({
	ArrowLeft: 'left',
	KeyA: 'left',
	ArrowRight: 'right',
	KeyD: 'right',
	ArrowUp: 'jump',
	KeyW: 'jump',
	Space: 'hold',
});

// Lobby / select keyFunction map (mirrors trash-battle-input.mjs keyFunctionForKeyCode).
const KEY_FUNCTION_BY_KEY = Object.freeze({
	Enter: 'enter',
	ArrowLeft: 'left',
	a: 'left',
	A: 'left',
	ArrowUp: 'up',
	w: 'up',
	W: 'up',
	ArrowRight: 'right',
	d: 'right',
	D: 'right',
	ArrowDown: 'down',
	s: 'down',
	S: 'down',
	' ': 'spacebar',
});

const KEY_FUNCTION_BY_CODE = Object.freeze({
	Enter: 'enter',
	NumpadEnter: 'enter',
	ArrowLeft: 'left',
	KeyA: 'left',
	ArrowUp: 'up',
	KeyW: 'up',
	ArrowRight: 'right',
	KeyD: 'right',
	ArrowDown: 'down',
	KeyS: 'down',
	Space: 'spacebar',
});

/**
 * @param {{ key?: string, code?: string }} event
 * @returns {('left'|'right'|'jump'|'hold'|null)}
 */
export function actionForEvent(event = {}) {
	if (event.key != null && GAMEPLAY_KEY_ACTIONS[event.key]) return GAMEPLAY_KEY_ACTIONS[event.key];
	if (event.code != null && GAMEPLAY_CODE_ACTIONS[event.code]) return GAMEPLAY_CODE_ACTIONS[event.code];
	return null;
}

/**
 * @param {{ key?: string, code?: string }} event
 * @returns {('enter'|'left'|'up'|'right'|'down'|'spacebar'|null)}
 */
export function keyFunctionForEvent(event = {}) {
	if (event.key != null && KEY_FUNCTION_BY_KEY[event.key]) return KEY_FUNCTION_BY_KEY[event.key];
	if (event.code != null && KEY_FUNCTION_BY_CODE[event.code]) return KEY_FUNCTION_BY_CODE[event.code];
	return null;
}

export function createWorkerInputController() {
	const held = { left: false, right: false, jump: false, hold: false };
	const presses = { left: 0, right: 0, jump: 0, hold: 0 };
	const actions = new Set(Object.keys(held));

	function keyDown(action) {
		if (!actions.has(action)) return false;
		if (held[action]) return false;
		held[action] = true;
		presses[action] += 1;
		return true;
	}

	function keyUp(action) {
		if (!actions.has(action)) return false;
		held[action] = false;
		return true;
	}

	return Object.freeze({
		keyDown,
		keyUp,
		actionForEvent,
		keyFunctionForEvent,
		snapshot() {
			return {
				left: held.left,
				right: held.right,
				jump: held.jump,
				hold: held.hold,
				presses: {
					left: presses.left,
					right: presses.right,
					jump: presses.jump,
					hold: presses.hold,
				},
			};
		},
	});
}
