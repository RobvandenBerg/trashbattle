const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const htmlPath = path.join(__dirname, '../public/client/game.html');
const gamePath = path.join(__dirname, '../public/client/js/game.js');
const removedTransportPaths = [
	path.join(__dirname, '../public/client/js/socket.io.js'),
	path.join(__dirname, '../public/client/js/chat.js'),
];
const legacyReference = /["']\/ajax\/|socket\.io|io\.connect|socket\.(?:on|emit|disconnect)|chat\.(?:connect|join|send|changeUsernameColor)|new\s+Meeting|webrtc-experiment|Firebase|firebase\.com|game\.(?:connect|verify|join|leave|start|hoverCharacter|selectCharacter|unselectCharacter|changeSettings|claimHost|disconnect)\s*\(/i;

function scriptSources(html) {
	return [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)]
		.map((match) => match[1]);
}

function staticModuleDependencies(source) {
	const imports = [...source.matchAll(
		/\bimport\s+(?:\/\*[\s\S]*?\*\/\s*)?(?:[^'"()]*?\s+from\s+)?["']([^"']+)["']/g,
	)].map((match) => match[1]);
	const reexports = [...source.matchAll(
		/\bexport\s+(?:\*\s*(?:as\s+[A-Za-z_$][\w$]*\s*)?|\{[^}]*\})\s*from\s*["']([^"']+)["']/g,
	)].map((match) => match[1]);
	return [...imports, ...reexports];
}

function collectPlayableGraph({ entryHtml, readFile = fs.readFileSync, exists = fs.existsSync }) {
	const graph = new Map();
	const html = readFile(entryHtml, 'latin1');
	graph.set(entryHtml, html);
	const queue = scriptSources(html).map((specifier) => ({ parent: entryHtml, specifier }));

	while (queue.length > 0) {
		const { parent, specifier } = queue.shift();
		if (/^(?:[a-z]+:)?\/\//i.test(specifier)) continue;
		const cleanSpecifier = specifier.split(/[?#]/, 1)[0];
		const file = path.resolve(path.dirname(parent), cleanSpecifier);
		if (graph.has(file)) continue;
		assert.equal(exists(file), true, `reachable browser dependency is missing: ${file}`);
		const source = readFile(file, 'latin1');
		graph.set(file, source);
		for (const dependency of staticModuleDependencies(source)) {
			queue.push({ parent: file, specifier: dependency });
		}
	}
	return graph;
}

function assertGraphHasNoLegacyNetworking(graph) {
	for (const [file, source] of graph) {
		assert.doesNotMatch(source, legacyReference, `legacy gameplay networking is reachable in ${file}`);
	}
}

test('playable browser path has no legacy gameplay networking and keeps local facade', () => {
	const html = fs.readFileSync(htmlPath, 'latin1');
	const graph = collectPlayableGraph({ entryHtml: htmlPath });
	const gameSource = graph.get(gamePath);

	for (const removedPath of removedTransportPaths) {
		assert.equal(fs.existsSync(removedPath), false, `legacy transport asset remains: ${removedPath}`);
	}
	assert.doesNotMatch(html, /src=["'][^"']*(?:common|chat|socket\.io)\.js/i);
	assertGraphHasNoLegacyNetworking(graph);
	assert.ok(graph.size >= 12, 'expected the complete recursive playable graph');
	assert.match(html, /js\/easy-multiplayer-session\.mjs/);
	assert.doesNotMatch(html, /js\/room-slot-screen\.mjs|js\/local-score-display\.mjs/);
	assert.match(html, /trashBattleStartupGate\.markPageInitialized\(\)/);
	assert.match(html, /trashBattleMirrorRenderSource/);

	const actions = [];
	const context = {
		serverTimeDifference: 100,
		window: {
			trashBattleLocalInputController: {
				keyDown(action) { actions.push(['down', action]); },
				keyUp(action) { actions.push(['up', action]); },
			},
		},
	};
	vm.runInNewContext(gameSource, context, { filename: gamePath });
	assert.equal(typeof context.game.getPlayers, 'function');
	assert.equal(typeof context.game.keyDownSend, 'function');
	assert.equal('connect' in context.game, false);
	assert.equal('start' in context.game, false);
	context.game.keyDownSend('left');
	context.game.keyUpSend('left');
	assert.deepEqual(actions, [['down', 'left'], ['up', 'left']]);
});

test('recursive playable graph rejects a transitively imported legacy helper', () => {
	const files = new Map([
		['/fixture/game.html', '<script type="module" src="js/entry.mjs"></script>'],
		['/fixture/js/entry.mjs', 'import "./nested/presentation.mjs";'],
		['/fixture/js/nested/presentation.mjs', 'import "./legacy-helper.mjs";'],
		['/fixture/js/nested/legacy-helper.mjs', 'export const connect = () => io.connect("/game");'],
	]);
	const graph = collectPlayableGraph({
		entryHtml: '/fixture/game.html',
		exists: (file) => files.has(file),
		readFile: (file) => files.get(file),
	});

	assert.equal(graph.size, 4);
	assert.throws(
		() => assertGraphHasNoLegacyNetworking(graph),
		/legacy gameplay networking is reachable.*legacy-helper\.mjs/,
	);
});

test('recursive playable graph rejects a legacy helper reachable only by re-export', () => {
	const files = new Map([
		['/fixture/game.html', '<script type="module" src="js/entry.mjs"></script>'],
		['/fixture/js/entry.mjs', 'export { localFacade } from "./facade.mjs";'],
		['/fixture/js/facade.mjs', 'export * from "./legacy-helper.mjs";'],
		['/fixture/js/legacy-helper.mjs', 'export const localFacade = () => socket.emit("game", "start");'],
	]);
	const graph = collectPlayableGraph({
		entryHtml: '/fixture/game.html',
		exists: (file) => files.has(file),
		readFile: (file) => files.get(file),
	});

	assert.equal(graph.size, 4);
	assert.throws(
		() => assertGraphHasNoLegacyNetworking(graph),
		/legacy gameplay networking is reachable.*legacy-helper\.mjs/,
	);
});

test('production hostname redirects are not classified as legacy gameplay networking', () => {
	const graph = new Map([
		['/fixture/game.html', `
			if (window.location.hostname === "trashbattle.com") {
				window.location.hostname = "www.trashbattle.com";
			}
		`],
	]);

	assert.doesNotThrow(() => assertGraphHasNoLegacyNetworking(graph));
	assert.throws(
		() => assertGraphHasNoLegacyNetworking(new Map([
			['/fixture/game.html', 'fetch("/ajax/game/start");'],
		])),
		/legacy gameplay networking is reachable/,
	);
});
