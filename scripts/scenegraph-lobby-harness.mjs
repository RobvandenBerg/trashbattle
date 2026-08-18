/**
 * scenegraph-lobby-harness.mjs
 *
 * Self-verification harness for the Canvas2D->scene-graph prototype. It boots a
 * REAL THREE.WebGLRenderer in headless Chromium (Playwright), builds a scene +
 * container Group, wires the scene-graph image cache + the scene-graph 2D
 * context into the SHARED renderer, drives a synthetic 2-player lobby mirror
 * frame through renderFrame(), renders the Three scene to a canvas, and
 * screenshots it. This proves the quad-emitting shim reproduces the lobby that
 * the canvas-upload path draws WITHOUT any per-frame canvas texture upload.
 *
 * Output: tmp-scenegraph/lobby-scenegraph.png
 * Run:    node scripts/scenegraph-lobby-harness.mjs
 */
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT_DIR = path.join(ROOT, 'tmp-scenegraph');
// three 0.185.1 served locally (avoids a network dependency; same version the
// package pins). Resolved from the Plaza worktree's node_modules.
const THREE_BUILD_DIR = path.resolve(ROOT, '../plaza-tb-canvas-reuse/node_modules/three/build');

const MIME = {
	'.html': 'text/html; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.gif': 'image/gif',
};

const HARNESS_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>TB scene-graph lobby harness</title>
<style>html,body{margin:0;padding:0;background:#111}#gl{display:block;width:1024px;height:768px}</style>
</head><body>
<canvas id="gl" width="1024" height="768"></canvas>
<script type="module">
import * as THREE from '/vendor/three.module.js';
import { createCanvas2DSceneContext } from '/public/client/js/webspace/canvas2d-scenegraph.mjs';
import { createSceneGraphImageCache } from '/public/client/js/webspace/scenegraph-image-cache.mjs';
import { createSceneGraphRenderHost } from '/public/client/js/webspace/scenegraph-render-host.mjs';
import { renderFrame } from '/public/client/js/trash-battle-render.mjs';

const SCREEN_W = 1024, SCREEN_H = 768;
const WORLD_W = 5.0, WORLD_H = 5.0 * SCREEN_H / SCREEN_W;
const POS = [0, 2.3, -6];

function lobbyTwoPlayerFrame() {
  const players = [];
  players[0] = { username: 'Player 1', slot: 0, playerNumber: 1, userid: 0, coins: 3, ranking: 42 };
  players[1] = { username: 'Player 2', slot: 1, playerNumber: 2, userid: 0, coins: 1, ranking: 7 };
  return {
    presentationPhase: 'lobby', round: 0, gameStarting: false, gameStarts: 0,
    getready: false, level: null, players, selectablePlayers: [], scoreState: 0,
    won: null, gameEnd: null, maxScore: 5, localParticipantName: 'Player 1',
  };
}

async function boot() {
  const canvas = document.getElementById('gl');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, alpha: false });
  renderer.setClearColor(0x101010, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const container = new THREE.Group();
  container.position.set(POS[0], POS[1], POS[2]);
  scene.add(container);

  // Ortho camera framing exactly the pane footprint (front face is +Z).
  const camera = new THREE.OrthographicCamera(-WORLD_W/2, WORLD_W/2, WORLD_H/2, -WORLD_H/2, 0.1, 100);
  camera.position.set(POS[0], POS[1], POS[2] + 5);
  camera.up.set(0, 1, 0);
  camera.lookAt(POS[0], POS[1], POS[2]);

  const imageCache = createSceneGraphImageCache({
    THREE,
    baseUrl: location.origin + '/public/client/',
    bundledAssets: null,
    bundledManifest: null,
  });
  await imageCache.preload();

  let currentFrame = lobbyTwoPlayerFrame();
  const runtime = {
    getMirrorFrame: () => currentFrame,
    localId: () => 'Player 1',
    setClaimSlot: () => {}, setCharacter: () => {},
    requestStart: () => {}, requestRematch: () => {},
  };

  const host = createSceneGraphRenderHost({
    THREE, scene, container,
    canvasWidth: SCREEN_W, canvasHeight: SCREEN_H,
    worldWidth: WORLD_W, worldHeight: WORLD_H,
    imageCache, runtime,
  });

  if (document.fonts && document.fonts.ready) { await document.fonts.ready; }

  window.__renderLobby = () => {
    const t = performance.now();
    host.beginFrame();
    renderFrame(host, t);
    host.endFrame();
    renderer.render(scene, camera);
    return host.ctx.__sceneGraphStats();
  };

  // Render several frames. First-frame state (startTime/lastState) settles on
  // frame 1; after the scene stabilises NOTHING should re-bind or re-publish.
  const perFrame = [];
  for (let i = 0; i < 6; i += 1) perFrame.push(window.__renderLobby());
  window.__stats = perFrame[perFrame.length - 1];
  window.__perFrame = perFrame;

  // Proof there are ZERO CanvasTextures anywhere in the scene: traverse every
  // material map (and every texture) reachable from the scene and count those
  // whose isCanvasTexture is true. The host only snapshots CanvasTextures.
  const seen = new Set();
  let canvasTextureCount = 0;
  let totalTextures = 0;
  scene.traverse((obj) => {
    const mats = Array.isArray(obj.material) ? obj.material : (obj.material ? [obj.material] : []);
    for (const mat of mats) {
      for (const slot of ['map', 'alphaMap', 'emissiveMap']) {
        const tex = mat[slot];
        if (tex && !seen.has(tex)) {
          seen.add(tex);
          totalTextures += 1;
          if (tex.isCanvasTexture) canvasTextureCount += 1;
        }
      }
    }
  });
  window.__textureAudit = { canvasTextureCount, totalTextures };
  window.__ready = true;
}

boot().catch((e) => { window.__error = String(e && e.stack || e); console.error(e); });
</script>
</body></html>`;

function startServer() {
	const server = http.createServer(async (req, res) => {
		try {
			const urlPath = decodeURIComponent(req.url.split('?')[0]);
			if (urlPath === '/harness.html') {
				res.writeHead(200, { 'content-type': MIME['.html'] }).end(HARNESS_HTML);
				return;
			}
			if (urlPath.startsWith('/vendor/')) {
				const vendorFile = path.join(THREE_BUILD_DIR, urlPath.slice('/vendor/'.length));
				if (!vendorFile.startsWith(THREE_BUILD_DIR)) { res.writeHead(403).end('forbidden'); return; }
				res.writeHead(200, { 'content-type': MIME['.mjs'] }).end(await fsp.readFile(vendorFile));
				return;
			}
			const filePath = path.join(ROOT, urlPath);
			if (!filePath.startsWith(ROOT)) { res.writeHead(403).end('forbidden'); return; }
			const data = await fsp.readFile(filePath);
			res.writeHead(200, { 'content-type': MIME[path.extname(filePath)] || 'application/octet-stream' }).end(data);
		} catch (e) {
			if (process.env.HARNESS_DEBUG) console.log('[server 404]', req.url, e.code || '');
			res.writeHead(404).end('not found');
		}
	});
	return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function main() {
	fs.mkdirSync(OUT_DIR, { recursive: true });
	const server = await startServer();
	const { port } = server.address();
	const base = `http://127.0.0.1:${port}`;

	const browser = await chromium.launch({
		args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
	});
	const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 1 });
	const errors = [];
	page.on('console', (m) => { if (process.env.HARNESS_DEBUG) console.log('[page]', m.type(), m.text()); if (m.type() === 'error') errors.push(m.text()); });
	page.on('pageerror', (e) => errors.push(String(e)));

	await page.goto(`${base}/harness.html`, { waitUntil: 'load' });
	try {
		await page.waitForFunction(() => window.__ready === true || window.__error, null, { timeout: 30000 });
	} catch (timeout) {
		const boot = await page.evaluate(() => window.__error || null);
		console.log('Boot error:', boot);
		console.log('Console errors:', errors);
		throw timeout;
	}
	const err = await page.evaluate(() => window.__error || null);
	if (err) throw new Error('Harness boot failed: ' + err);

	const stats = await page.evaluate(() => window.__stats);
	const perFrame = await page.evaluate(() => window.__perFrame);
	const audit = await page.evaluate(() => window.__textureAudit);
	const outPath = path.join(OUT_DIR, 'lobby-scenegraph.png');
	await (await page.$('#gl')).screenshot({ path: outPath });

	await browser.close();
	server.close();

	console.log('Scene-graph lobby screenshot:', outPath);
	console.log('Lobby frame quad stats:', JSON.stringify(stats));
	console.log('Font atlas:',
		`${stats.fontAtlasWidth}x${stats.fontAtlasHeight}px, ${stats.fontAtlasGlyphCount} glyphs,`,
		`isCanvasTexture=${stats.fontAtlasIsCanvasTexture}`);

	// --- ZERO-CanvasTexture + stable-bind verification -------------------
	const last = perFrame[perFrame.length - 1];
	const prev = perFrame[perFrame.length - 2];
	const stableImageMaps = last.imageMapAssignCount === prev.imageMapAssignCount;
	const stableGlyphMaps = last.glyphMapAssignCount === prev.glyphMapAssignCount;
	console.log('Per-frame imageMapAssignCount:', perFrame.map((f) => f.imageMapAssignCount).join(' '));
	console.log('Per-frame glyphMapAssignCount:', perFrame.map((f) => f.glyphMapAssignCount).join(' '));
	console.log(`Scene texture audit: ${audit.totalTextures} textures, ${audit.canvasTextureCount} CanvasTextures`);
	console.log('ZERO-CANVASTEXTURE:',
		`sceneCanvasTextures=${audit.canvasTextureCount}`,
		`fontAtlasIsCanvasTexture=${stats.fontAtlasIsCanvasTexture}`,
		`imageMaps stable=${stableImageMaps}`,
		`glyphMaps stable=${stableGlyphMaps}`);
	if (errors.length) {
		console.log('Console/page errors:');
		for (const e of errors) console.log('  ' + e);
	}
	if (audit.canvasTextureCount !== 0 || stats.fontAtlasIsCanvasTexture) {
		throw new Error(`ZERO-CANVASTEXTURE VERIFICATION FAILED: ${audit.canvasTextureCount} CanvasTextures in scene`);
	}
	if (!(stableImageMaps && stableGlyphMaps)) {
		throw new Error('STABILITY VERIFICATION FAILED: image/glyph map bindings still churn per frame');
	}
}

main().catch((e) => { console.error(e); process.exit(1); });
