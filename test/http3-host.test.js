const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const gameHtml = fs.readFileSync(
	path.join(__dirname, '../public/client/game.html'),
	'latin1',
);

test('production apex redirects to the HTTP/3 host before loading assets', () => {
	const redirectStart = gameHtml.indexOf('<script>', gameHtml.indexOf('<head>'));
	const redirectEnd = gameHtml.indexOf('</script>', redirectStart);
	const firstAsset = gameHtml.indexOf('<script src=', redirectEnd);
	const source = gameHtml.slice(redirectStart + '<script>'.length, redirectEnd);
	let replacedUrl = null;
	const location = {
		hostname: 'trashbattle.com',
		href: 'https://trashbattle.com/client/game.html?room=shared-room#play',
		replace(url) {
			replacedUrl = url;
		},
	};

	vm.runInNewContext(source, {
		URL,
		window: { location },
	});

	assert.ok(redirectStart < firstAsset);
	assert.equal(
		replacedUrl,
		'https://www.trashbattle.com/client/game.html?room=shared-room#play',
	);
});

test('non-production hosts are not redirected', () => {
	const redirectStart = gameHtml.indexOf('<script>', gameHtml.indexOf('<head>'));
	const redirectEnd = gameHtml.indexOf('</script>', redirectStart);
	const source = gameHtml.slice(redirectStart + '<script>'.length, redirectEnd);
	let redirected = false;

	vm.runInNewContext(source, {
		URL,
		window: {
			location: {
				hostname: 'localhost',
				href: 'http://localhost:8000/client/game.html',
				replace() {
					redirected = true;
				},
			},
		},
	});

	assert.equal(redirected, false);
});
