const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const policy = fs.readFileSync(
	path.join(__dirname, '../public/.htaccess'),
	'utf8',
);

test('static cache policy revalidates documents and code', () => {
	assert.ok(policy.includes('<FilesMatch "\\.(?:html?)$">'));
	assert.match(policy, /Cache-Control "no-cache, must-revalidate"/);
	assert.ok(policy.includes('<FilesMatch "\\.(?:js|mjs|css|json)$">'));
	assert.match(policy, /Cache-Control "no-store"/);
});

test('static cache policy caches media for thirty days without immutable URLs', () => {
	assert.ok(policy.includes(
		'<FilesMatch "\\.(?:png|jpe?g|gif|webp|avif|svg|ico|mp3|ogg|wav|woff2?)$">',
	));
	assert.match(policy, /Cache-Control "public, max-age=2592000"/);
	assert.doesNotMatch(policy, /\bimmutable\b/);
});
