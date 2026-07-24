const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');

const root = path.join(__dirname, '..');
const output = path.join(root, 'public/client/generated/sprites');
const command = path.join(root, 'tools/pack-sprites.py');

function build() {
	execFileSync('python3', [command], { cwd: root, stdio: 'pipe' });
	const files = fs.readdirSync(output).sort();
	const hashes = Object.fromEntries(files.map((file) => [
		file,
		crypto.createHash('sha256')
			.update(fs.readFileSync(path.join(output, file)))
			.digest('hex'),
	]));
	return { files, hashes };
}

test('sprite atlas build discovers, decodes, and packs deterministic output', () => {
	const first = build();
	const second = build();
	const manifest = JSON.parse(
		fs.readFileSync(path.join(output, 'manifest.json'), 'utf8'),
	);

	assert.deepEqual(second, first);
	assert.ok(manifest.pages.length >= 1);
	assert.equal(manifest.pageDimensions.length, manifest.pages.length);
	assert.ok(manifest.pageDimensions[0].height < manifest.pageSize);
	assert.ok(Object.keys(manifest.sprites).length >= 50);
	assert.equal(manifest.sprites['coin/normal.png'].frames.length, 1);
	assert.ok(manifest.sprites['trashmanred/stand_up.gif'].frames.length >= 1);
	for (const page of manifest.pages) {
		assert.match(page, /^atlas-\d+-[a-f0-9]{16}\.png$/);
		assert.ok(fs.existsSync(path.join(output, page)));
	}
});

test('atlas validation succeeds without rewriting generated output', () => {
	const before = build();
	const result = execFileSync(
		'python3',
		[command, '--check'],
		{ cwd: root, encoding: 'utf8' },
	);
	const after = {
		files: fs.readdirSync(output).sort(),
		hashes: before.hashes,
	};

	assert.match(result, /Validated \d+ sprites \/ \d+ frames for \d+ atlas page/);
	assert.deepEqual(after.files, before.files);
});
