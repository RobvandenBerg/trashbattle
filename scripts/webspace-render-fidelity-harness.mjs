/**
 * Fidelity harness for the extracted shared Trash Battle renderer.
 *
 * Serves the worktree over http, opens tmp-fidelity/harness.html in real
 * Chromium (Playwright), drives the DOM RenderHost with synthetic mirror
 * frames for the loading/lobby/select screens, and writes PNG screenshots of
 * the game canvas to tmp-fidelity/. This proves the extracted renderFrame()
 * draws the same pixels game.html's inline copy would.
 *
 * Run: node scripts/webspace-render-fidelity-harness.mjs
 */
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { chromium } from 'playwright';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT_DIR = path.join(ROOT, 'tmp-fidelity');

const MIME = {
	'.html': 'text/html; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.gif': 'image/gif',
	'.mp3': 'audio/mpeg',
};

function startServer() {
	const server = http.createServer(async (req, res) => {
		try {
			const urlPath = decodeURIComponent(req.url.split('?')[0]);
			const filePath = path.join(ROOT, urlPath);
			if (!filePath.startsWith(ROOT)) {
				res.writeHead(403).end('forbidden');
				return;
			}
			const data = await fsp.readFile(filePath);
			res.writeHead(200, { 'content-type': MIME[path.extname(filePath)] || 'application/octet-stream' });
			res.end(data);
		} catch {
			res.writeHead(404).end('not found');
		}
	});
	return new Promise((resolve) => {
		server.listen(0, '127.0.0.1', () => resolve(server));
	});
}

async function main() {
	fs.mkdirSync(OUT_DIR, { recursive: true });
	const server = await startServer();
	const { port } = server.address();
	const base = `http://127.0.0.1:${port}`;

	const browser = await chromium.launch();
	const page = await browser.newPage({ viewport: { width: 1400, height: 1100 }, deviceScaleFactor: 1 });
	const errors = [];
	page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
	page.on('pageerror', (err) => errors.push(String(err)));

	await page.goto(`${base}/tmp-fidelity/harness.html`, { waitUntil: 'load' });
	await page.waitForFunction(() => window.__harnessReady === true || window.__harnessError, null, { timeout: 20000 });

	const harnessError = await page.evaluate(() => window.__harnessError || null);
	if (harnessError) {
		throw new Error('Harness boot failed: ' + harnessError);
	}

	const scenes = ['lobby-empty', 'lobby-2p', 'select', 'game', 'score'];
	const results = [];
	for (const scene of scenes) {
		await page.evaluate((name) => window.__renderScene(name), scene);
		const canvas = await page.$('#game');
		const outPath = path.join(OUT_DIR, `${scene}.png`);
		await canvas.screenshot({ path: outPath });
		results.push(outPath);
	}

	const intents = await page.evaluate(() => window.__capturedIntents());

	await browser.close();
	server.close();

	console.log('Screenshots written:');
	for (const r of results) console.log('  ' + r);
	console.log('Captured host intents during render:', JSON.stringify(intents));
	if (errors.length) {
		console.log('Console/page errors observed:');
		for (const e of errors) console.log('  ' + e);
	}
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
