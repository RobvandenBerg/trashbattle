const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');

function scriptSources(html) {
	return [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)]
		.map((match) => match[1]);
}

async function fetchOk(url, requested) {
	requested.push(url.href);
	const response = await fetch(url);
	assert.equal(response.status, 200, `expected HTTP 200 for ${url.href}`);
	const body = await response.text();
	assert.ok(body.length > 0, `expected nonempty response for ${url.href}`);
	return { response, body };
}

function createBrowserModuleLoader({ pageOrigin, requested }) {
	assert.equal(typeof vm.SourceTextModule, 'function', 'run Node with --experimental-vm-modules');
	const context = vm.createContext({
		console,
		URL,
		URLSearchParams,
		Uint8Array,
		ArrayBuffer,
		DataView,
		TextEncoder,
		TextDecoder,
		structuredClone,
		crypto: globalThis.crypto,
		performance: globalThis.performance,
		setTimeout,
		clearTimeout,
		setInterval,
		clearInterval,
		queueMicrotask,
	});
	const modules = new Map();

	async function load(urlLike) {
		const url = new URL(urlLike);
		if (modules.has(url.href)) return modules.get(url.href);
		const pending = (async () => {
			const loaded = await fetchOk(url, requested);
			const mime = loaded.response.headers.get('content-type') ?? '';
			assert.match(mime, /(?:java|ecma)script/i, `invalid module MIME for ${url.href}: ${mime}`);
			if (url.origin !== pageOrigin) {
				const allowOrigin = loaded.response.headers.get('access-control-allow-origin');
				assert.ok(
					allowOrigin === '*' || allowOrigin === pageOrigin,
					`module CORS rejected ${url.href}: ${allowOrigin}`,
				);
			}
			const module = new vm.SourceTextModule(loaded.body, {
				context,
				identifier: url.href,
				initializeImportMeta(meta) { meta.url = url.href; },
				importModuleDynamically: async (specifier, referencingModule) => {
					return evaluate(new URL(specifier, referencingModule.identifier));
				},
			});
			return module;
		})();
		modules.set(url.href, pending);
		return pending;
	}

	async function evaluate(url) {
		const module = await load(url);
		if (module.status === 'unlinked') {
			await module.link((specifier, referencingModule) => (
				load(new URL(specifier, referencingModule.identifier))
			));
		}
		if (module.status === 'linked') await module.evaluate();
		assert.equal(module.status, 'evaluated', `module did not evaluate: ${module.identifier}`);
		return module;
	}

	return { evaluate, modules };
}

test('ordinary static host loads generated room and complete playable module graph', async () => {
	const base = process.env.TRASH_BATTLE_STATIC_URL;
	assert.ok(base, 'TRASH_BATTLE_STATIC_URL must point at the ordinary static server');
	const initialUrl = new URL('/client/game.html', base);
	assert.equal(initialUrl.search, '');
	const requested = [];
	const initial = await fetchOk(initialUrl, requested);

	const moduleLoader = createBrowserModuleLoader({ pageOrigin: initialUrl.origin, requested });
	const bootstrapModule = await moduleLoader.evaluate(new URL('js/room-bootstrap.mjs', initialUrl));
	const { ensureRoomUrl } = bootstrapModule.namespace;
	let replacedUrl;
	const room = ensureRoomUrl({
		location: { href: initialUrl.href },
		history: {
			state: null,
			replaceState(_state, _title, href) { replacedUrl = href; },
		},
		cryptoApi: {
			getRandomValues(bytes) {
				bytes.forEach((_, index) => { bytes[index] = index + 1; });
				return bytes;
			},
		},
	});
	assert.equal(room.replaced, true);
	assert.ok(room.roomId.length > 0);
	assert.equal(new URL(replacedUrl).searchParams.get('room'), room.roomId);
	await fetchOk(new URL(replacedUrl), requested);

	const localScripts = scriptSources(initial.body).map((source) => new URL(source, initialUrl));
	assert.ok(localScripts.length > 0);
	assert.ok(localScripts.every((url) => url.origin === initialUrl.origin));

	for (const scriptUrl of localScripts) {
		const loaded = await fetchOk(scriptUrl, requested);
		if (scriptUrl.pathname.endsWith('.mjs')) await moduleLoader.evaluate(scriptUrl);
	}

	const hostedSession = await moduleLoader.evaluate(new URL(
		'js/easy-multiplayer-session.mjs',
		initialUrl,
	));
	const { createTrashBattleSessionConfig, EASY_MULTIPLAYER_V04_URL, loadEasyMultiplayerV04 } =
		hostedSession.namespace;
	const config = createTrashBattleSessionConfig({ roomId: room.roomId, pageUrl: replacedUrl });
	const gameModuleUrl = new URL(config.game.module);
	await moduleLoader.evaluate(gameModuleUrl);
	const easyMultiplayerNamespace = await loadEasyMultiplayerV04();
	assert.equal(typeof easyMultiplayerNamespace.EasyMultiplayer, 'function');
	assert.ok(moduleLoader.modules.has(new URL(EASY_MULTIPLAYER_V04_URL).href));
	assert.ok(moduleLoader.modules.has(gameModuleUrl.href));
	assert.equal(
		requested.some((url) => /trashbattle\.com|\/ajax\/|socket\.io|firebase|webrtc-experiment/i.test(url)),
		false,
	);
});
