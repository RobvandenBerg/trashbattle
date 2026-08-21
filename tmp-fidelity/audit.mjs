import fs from 'node:fs';

const gh = fs.readFileSync('public/client/game.html', 'utf8').split('\n');
const mod = fs.readFileSync('public/client/js/trash-battle-render.mjs', 'utf8').split('\n');

// Extract a top-level function/statement block by a start-line predicate,
// counting braces until balanced.
function extractByStart(lines, startPred) {
	const start = lines.findIndex(startPred);
	if (start < 0) return null;
	let depth = 0, started = false, out = [];
	for (let i = start; i < lines.length; i++) {
		const line = lines[i];
		out.push(line);
		for (const ch of line) {
			if (ch === '{') { depth++; started = true; }
			else if (ch === '}') { depth--; }
		}
		if (started && depth === 0) break;
	}
	return out.join('\n');
}

function norm(s) {
	return s.split('\n').map((l) => l.replace(/^\s+/, '').replace(/\s+$/, '')).filter((l) => l.length).join('\n');
}

// Apply the ALLOWED boundary substitutions to game.html source so a clean diff
// means "only enumerated changes". Each is a documented M2 substitution.
function applyAllowedSubs(s) {
	return s
		.split('\n')
		.filter((l) => !l.includes("sidebarcontainer.style.width"))
		.join('\n')
		.replaceAll('new Date().getTime()', 'host.now()')
		.replaceAll('document.createElement("canvas")', 'host.createScratchCanvas(0,0)')
		.replaceAll("document.createElement('canvas')", 'host.createScratchCanvas(0,0)')
		.replace('var drawImg = new Image();', "var drawImg = host.getImage('');")
		.replace(
			"if(window.trashBattleSoundEventConsumer)\n{\nwindow.trashBattleSoundEventConsumer.consume(nextPacket.presentationEvents);\n}",
			"if(host.consumeSoundEvents)\n{\nhost.consumeSoundEvents(nextPacket.presentationEvents);\n}"
		);
}

const cases = [
	['updateCameraCoordinates', (l) => l.startsWith('function updateCameraCoordinates('), (l) => l.startsWith('function updateCameraCoordinates(')],
	['drawGame', (l) => l.startsWith('function drawGame('), (l) => l.startsWith('function drawGame(')],
	['drawInterpolError', (l) => l.startsWith('function drawInterpolError('), (l) => l.startsWith('function drawInterpolError(')],
	['drawGoal', (l) => l.startsWith('function drawGoal('), (l) => l.startsWith('function drawGoal(')],
	['drawCorner', (l) => l.startsWith('function drawCorner('), (l) => l.startsWith('function drawCorner(')],
	['drawScore', (l) => l.startsWith('function drawScore('), (l) => l.startsWith('function drawScore(')],
	['drawScoreSlot', (l) => l.startsWith('function drawScoreSlot('), (l) => l.startsWith('function drawScoreSlot(')],
	['valueAnimation-ctor', (l) => l.startsWith('function valueAnimation('), (l) => l.startsWith('function valueAnimation(')],
	['valueAnimation.getValue', (l) => l.startsWith('valueAnimation.prototype.getValue'), (l) => l.startsWith('valueAnimation.prototype.getValue')],
	['trashcan-ctor', (l) => l.startsWith('function trashcan('), (l) => l.startsWith('function trashcan(')],
	['trashcan.loadSprites', (l) => l.startsWith('trashcan.prototype.loadSprites'), (l) => l.startsWith('trashcan.prototype.loadSprites')],
	['generateRGBKs', (l) => l.startsWith('function generateRGBKs('), (l) => l.startsWith('function generateRGBKs(')],
	['generateTintImage', (l) => l.trimStart().startsWith('function generateTintImage('), (l) => l.trimStart().startsWith('function generateTintImage(')],
	['player-ctor', (l) => l.startsWith('function player('), (l) => l.startsWith('function player(')],
	['player.loadSprites', (l) => l.startsWith('player.prototype.loadSprites'), (l) => l.startsWith('player.prototype.loadSprites')],
	['player.draw', (l) => l.startsWith('player.prototype.draw ='), (l) => l.startsWith('player.prototype.draw =')],
	['enemy.draw', (l) => l.startsWith('enemy.prototype.draw ='), (l) => l.startsWith('enemy.prototype.draw =')],
	['item.draw', (l) => l.startsWith('item.prototype.draw ='), (l) => l.startsWith('item.prototype.draw =')],
	['floor-ctor', (l) => l.startsWith('function floor('), (l) => l.startsWith('function floor(')],
	['floor.updatePatterns', (l) => l.startsWith('floor.prototype.updatePatterns'), (l) => l.startsWith('floor.prototype.updatePatterns')],
	['floor.draw', (l) => l.startsWith('floor.prototype.draw ='), (l) => l.startsWith('floor.prototype.draw =')],
];

let allClean = true;
for (const [name, ghPred, modPred] of cases) {
	const a = extractByStart(gh, ghPred);
	const b = extractByStart(mod, modPred);
	if (a == null || b == null) { console.log(`MISSING ${name}: gh=${a!=null} mod=${b!=null}`); allClean = false; continue; }
	const an = norm(applyAllowedSubs(a));
	const bn = norm(b);
	if (an === bn) {
		console.log(`OK  ${name}  (verbatim + allowed subs)`);
	} else {
		allClean = false;
		console.log(`DIFF ${name}:`);
		const al = an.split('\n'), bl = bn.split('\n');
		const max = Math.max(al.length, bl.length);
		for (let i = 0; i < max; i++) {
			if (al[i] !== bl[i]) console.log(`  gh: ${al[i]}\n  md: ${bl[i]}`);
		}
	}
}
console.log(allClean ? '\nALL VERBATIM (only enumerated substitutions)' : '\nSOME DIFFERENCES FOUND');
