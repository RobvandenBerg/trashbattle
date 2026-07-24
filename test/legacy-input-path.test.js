const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const gamePath = path.resolve(__dirname, '../public/client/js/game.js');

test('legacy gameplay key methods target the local controller and never emit socket input', () => {
	const source = fs.readFileSync(gamePath, 'utf8');

	assert.doesNotMatch(source, /socket\.emit\(\s*['"]input(?:Down|Up)['"]/);
	assert.doesNotMatch(source, /['"]input(?:Down|Up)['"]/);
	assert.match(
		source,
		/keyDownSend[\s\S]*?trashBattleLocalInputController\.keyDown\(keyAction\)/,
	);
	assert.match(
		source,
		/keyUpSend[\s\S]*?trashBattleLocalInputController\.keyUp\(keyAction\)/,
	);
});
