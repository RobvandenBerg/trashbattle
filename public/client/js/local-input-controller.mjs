const KEY_ACTIONS = Object.freeze({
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

export function createLocalInputController({ eventTarget = null } = {}) {
	const held = { left: false, right: false, jump: false, hold: false };
	const presses = { left: 0, right: 0, jump: 0, hold: 0 };
	const actions = new Set(Object.keys(held));

	function actionFor(event) {
		return KEY_ACTIONS[event.key] ?? null;
	}

	function keyDown(action) {
		if (!actions.has(action)) return false;
		if (held[action]) return;

		held[action] = true;
		presses[action] += 1;
		return true;
	}

	function keyUp(action) {
		if (!actions.has(action)) return false;
		held[action] = false;
		return true;
	}

	function onKeyDown(event) {
		const action = actionFor(event);
		if (!action) return;
		if (typeof event.preventDefault === 'function') event.preventDefault();
		keyDown(action);
	}

	function onKeyUp(event) {
		const action = actionFor(event);
		if (!action) return;
		if (typeof event.preventDefault === 'function') event.preventDefault();
		keyUp(action);
	}

	if (eventTarget) {
		eventTarget.addEventListener('keydown', onKeyDown);
		eventTarget.addEventListener('keyup', onKeyUp);
	}

	return Object.freeze({
		keyDown,
		keyUp,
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
		destroy() {
			if (!eventTarget) return;
			eventTarget.removeEventListener('keydown', onKeyDown);
			eventTarget.removeEventListener('keyup', onKeyUp);
		},
	});
}

export const browserLocalInputController = createLocalInputController({
	eventTarget: typeof window !== 'undefined' ? window : null,
});

if (typeof window !== 'undefined') {
	window.trashBattleLocalInputController = browserLocalInputController;
}
