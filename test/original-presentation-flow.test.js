'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const htmlPath = path.join(__dirname, '../public/client/game.html');

test('playable page retains original canvas presentation and removes replacement screens', () => {
	const html = fs.readFileSync(htmlPath, 'utf8');

	for (const renderer of ['drawLobby', 'drawPlayerSelection', 'drawGame', 'drawScore']) {
		assert.match(html, new RegExp(`function ${renderer}\\(`), `${renderer} remains active`);
	}
	assert.match(html, /game\.state = mirrorFrame\.presentationPhase/);
	assert.match(html, /trashBattleSetLocalClaimSlot\(slot\)/);
	assert.match(html, /trashBattleSetLocalCharacterChoice\(Number\(i\)\)/);
	assert.doesNotMatch(html, /trashBattleRequestLocalRematch\(\)/);
	assert.match(html, /js\/canvas-pointer-controller\.mjs/);
	assert.match(html, /function canvasPointerMove\(x,y\)/);
	assert.match(html, /function canvasPointerActivate\(x,y\)/);
	assert.match(html, /selectedSlot === localClaimedSlot[\s\S]*selectedPlayer\.username == uname/);
	assert.match(html, /else if\(selectedSlot !== null && !selectedPlayer\)/);
	assert.match(html, /localClaimedSlot = null;[\s\S]*trashBattleSetLocalClaimSlot\(null\)/);
	assert.match(html, /function drawLobby\(timestamp\)[\s\S]*userjoined = game\.isParticipant\(uname\);[\s\S]*drawSlot\(1/);
	assert.doesNotMatch(html, /game\.getPlayers\(\)\.length/);
	assert.doesNotMatch(html, /onmousemove=|onmouseup=|function mouseHover|function mouseClick/);
	assert.doesNotMatch(html, /room-slot-screen|local-score-display|data-slot-claim|data-score-rematch/);
	assert.doesNotMatch(html, /WAITING FOR SERVER/);
});
