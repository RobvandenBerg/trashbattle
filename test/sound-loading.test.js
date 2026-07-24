const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(
	path.join(__dirname, '../public/client/js/sound.js'),
	'latin1',
);

function createHarness() {
	const created = [];
	class Howl {
		constructor(options) {
			this.options = options;
			this._loaded = options.preload;
			this.listeners = {};
			this.calls = [];
			created.push(this);
		}

		once(name, callback) {
			this.listeners[name] = callback;
		}

		load() {
			this.calls.push('load');
		}

		finishLoading() {
			this._loaded = true;
			this.listeners.load?.();
		}

		stop() {
			this.calls.push('stop');
		}

		play() {
			this.calls.push('play');
		}

		pause() {
			this.calls.push('pause');
		}
	}
	const context = {
		Howl,
		console,
		newSoundLoaded() {},
		sound: true,
		sounds: [],
		soundsToBeLoaded: 0,
		updateLoaded() {},
	};
	vm.runInNewContext(source, context);
	return { context, created };
}

test('required effects preload while music waits for first use', () => {
	const { context, created } = createHarness();
	context.loadSounds({
		jump: { url: './sounds/jump.mp3', required: true },
		music: { url: './sounds/music.mp3', loop: true },
	});

	assert.equal(created[0].options.preload, true);
	assert.equal(created[1].options.preload, false);
	assert.equal(context.soundsToBeLoaded, 1);
});

test('lazy music starts on demand and cancelled loading does not start it', () => {
	const { context } = createHarness();
	context.loadSounds({
		music: { url: './sounds/music.mp3', loop: true },
	});
	const music = context.sounds.music;

	context.playSound('music');
	assert.deepEqual(music.calls, ['load']);
	context.stopSound('music');
	music.finishLoading();
	assert.deepEqual(music.calls, ['load']);

	context.playSound('music');
	assert.deepEqual(music.calls, ['load', 'stop', 'play']);
});
