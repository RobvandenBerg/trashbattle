const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const moduleUrl = pathToFileURL(
	path.join(__dirname, '../public/client/js/room-bootstrap.mjs'),
);

async function loadBootstrap() {
	return import(moduleUrl.href);
}

test('an existing nonempty room is preserved exactly', async () => {
	const { ensureRoomUrl } = await loadBootstrap();
	const href = 'https://trash.example/game.html?id=legacy&room=friends#play';
	let replacements = 0;
	let randomCalls = 0;
	const result = ensureRoomUrl({
		location: { href },
		history: {
			replaceState() { replacements += 1; },
		},
		cryptoApi: {
			getRandomValues() { randomCalls += 1; },
		},
	});

	assert.deepEqual(result, {
		roomId: 'friends',
		shareUrl: href,
		replaced: false,
	});
	assert.equal(replacements, 0);
	assert.equal(randomCalls, 0);
});

test('a missing room is generated and replaced while preserving URL components', async () => {
	const { ensureRoomUrl } = await loadBootstrap();
	const calls = [];
	const history = {
		state: { navigation: 1 },
		replaceState(...args) { calls.push(args); },
	};
	const result = ensureRoomUrl({
		location: {
			href: 'https://trash.example/game.html?id=legacy&mode=fast#play',
		},
		history,
		cryptoApi: {
			getRandomValues(bytes) {
				bytes.forEach((_, index) => { bytes[index] = index; });
				return bytes;
			},
		},
	});
	const expectedUrl = 'https://trash.example/game.html?id=legacy&mode=fast&room=000102030405060708090a0b0c0d0e0f#play';

	assert.deepEqual(result, {
		roomId: '000102030405060708090a0b0c0d0e0f',
		shareUrl: expectedUrl,
		replaced: true,
	});
	assert.deepEqual(calls, [[history.state, '', expectedUrl]]);
});

test('room generation uses crypto.getRandomValues and returns a nonempty ID', async () => {
	const { generateSecureRoomId } = await loadBootstrap();
	let suppliedBytes;
	let calls = 0;
	const roomId = generateSecureRoomId({
		getRandomValues(bytes) {
			calls += 1;
			suppliedBytes = bytes;
			bytes.fill(0xab);
			return bytes;
		},
	});

	assert.equal(calls, 1);
	assert.ok(suppliedBytes instanceof Uint8Array);
	assert.equal(suppliedBytes.length, 16);
	assert.equal(roomId, 'ab'.repeat(16));
	assert.notEqual(roomId, '');
});

test('share action copies the exact room URL', async () => {
	const { bindShareRoomAction } = await loadBootstrap();
	const writes = [];
	let click;
	const button = {
		dataset: {},
		textContent: 'Share room',
		addEventListener(type, handler) {
			assert.equal(type, 'click');
			click = handler;
		},
	};
	const shareUrl = 'https://trash.example/game.html?room=exact#play';

	bindShareRoomAction({
		button,
		clipboard: { async writeText(value) { writes.push(value); } },
		shareUrl,
	});
	await click();

	assert.equal(button.dataset.shareUrl, shareUrl);
	assert.deepEqual(writes, [shareUrl]);
	assert.equal(button.textContent, 'Copied');
});
