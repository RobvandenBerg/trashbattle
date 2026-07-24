'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');

test('README documents the production static-hosting contract and exact v0.4 URL', () => {
	const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
	const sessionSource = fs.readFileSync(
		path.join(root, 'public/client/js/easy-multiplayer-session.mjs'),
		'utf8',
	);
	const dependency = sessionSource.match(
		/export const EASY_MULTIPLAYER_V04_URL\s*=\s*['"]([^'"]+)['"]/,
	)?.[1];

	assert.equal(
		dependency,
		'https://libs.letsinspire.com/easy_multiplayer/releases/0.4/EasyMultiplayer.js',
	);
	assert.match(readme, /Deploy `public\/` as the static-site root/);
	assert.match(readme, /game at `\/client\/game\.html`/);
	assert.match(readme, /No application server is required/);
	assert.match(readme, /Real WebRTC multiplayer must be served over HTTPS/);
	assert.ok(readme.includes(`\`${dependency}\``), 'README dependency URL matches production');
});
