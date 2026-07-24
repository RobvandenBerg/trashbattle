const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const moduleUrl = pathToFileURL(
	path.join(__dirname, '../public/client/js/local-input-controller.mjs'),
);

function createEventTarget() {
	const listeners = new Map();
	return {
		addEventListener(type, listener) {
			const current = listeners.get(type) ?? [];
			current.push(listener);
			listeners.set(type, current);
		},
		removeEventListener(type, listener) {
			listeners.set(type, (listeners.get(type) ?? []).filter((entry) => entry !== listener));
		},
		dispatch(type, key, options = {}) {
			let prevented = false;
			const event = {
				key,
				repeat: options.repeat ?? false,
				preventDefault() { prevented = true; },
			};
			for (const listener of listeners.get(type) ?? []) listener(event);
			return { prevented };
		},
	};
}

test('controller tracks held keys, releases, and monotonic action counters', async () => {
	const { createLocalInputController } = await import(moduleUrl.href);
	const events = createEventTarget();
	const controller = createLocalInputController({ eventTarget: events });

	events.dispatch('keydown', 'ArrowLeft');
	events.dispatch('keydown', 'ArrowUp');
	events.dispatch('keydown', ' ');
	assert.deepEqual(controller.snapshot(), {
		left: true,
		right: false,
		jump: true,
		hold: true,
		presses: { left: 1, right: 0, jump: 1, hold: 1 },
	});

	events.dispatch('keyup', 'ArrowLeft');
	events.dispatch('keyup', 'ArrowUp');
	events.dispatch('keyup', ' ');
	assert.deepEqual(controller.snapshot(), {
		left: false,
		right: false,
		jump: false,
		hold: false,
		presses: { left: 1, right: 0, jump: 1, hold: 1 },
	});

	events.dispatch('keydown', 'd');
	events.dispatch('keyup', 'd');
	assert.deepEqual(controller.snapshot().presses, {
		left: 1,
		right: 1,
		jump: 1,
		hold: 1,
	});
});

test('repeated keydown does not increment counters until release', async () => {
	const { createLocalInputController } = await import(moduleUrl.href);
	const events = createEventTarget();
	const controller = createLocalInputController({ eventTarget: events });

	events.dispatch('keydown', 'w');
	events.dispatch('keydown', 'w', { repeat: true });
	events.dispatch('keydown', 'w');
	assert.deepEqual(controller.snapshot().presses, {
		left: 0,
		right: 0,
		jump: 1,
		hold: 0,
	});

	events.dispatch('keyup', 'w');
	events.dispatch('keydown', 'w');
	assert.deepEqual(controller.snapshot().presses, {
		left: 0,
		right: 0,
		jump: 2,
		hold: 0,
	});
});

test('legacy key send actions update the same local controller snapshot', async () => {
	const { createLocalInputController } = await import(moduleUrl.href);
	const controller = createLocalInputController();

	controller.keyDown('jump');
	controller.keyDown('jump');
	assert.equal(controller.snapshot().jump, true);
	assert.equal(controller.snapshot().presses.jump, 1);
	controller.keyUp('jump');
	assert.equal(controller.snapshot().jump, false);
	assert.equal(controller.snapshot().presses.jump, 1);

	controller.keyDown('left');
	controller.keyUp('left');
	assert.deepEqual(controller.snapshot().presses, {
		left: 1, right: 0, jump: 1, hold: 0,
	});
});

test('snapshots are independent plain deterministic values', async () => {
	const { createLocalInputController } = await import(moduleUrl.href);
	const events = createEventTarget();
	const controller = createLocalInputController({ eventTarget: events });
	const first = controller.snapshot();
	const second = controller.snapshot();

	assert.deepEqual(first, second);
	assert.notEqual(first, second);
	assert.notEqual(first.presses, second.presses);
	assert.equal(Object.getPrototypeOf(first), Object.prototype);
	assert.equal(Object.getPrototypeOf(first.presses), Object.prototype);
	assert.doesNotThrow(() => structuredClone(first));
	first.left = true;
	first.presses.jump = 99;
	assert.deepEqual(controller.snapshot(), {
		left: false,
		right: false,
		jump: false,
		hold: false,
		presses: { left: 0, right: 0, jump: 0, hold: 0 },
	});
});
