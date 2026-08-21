/**
 * trash-battle-render.mjs
 *
 * The SHARED Trash Battle renderer for Milestone 1: the loading screen, the
 * LOBBY / "click to join" screen, and the CHARACTER-SELECT screen.
 *
 * Every draw function below was COPIED VERBATIM from
 * `public/client/game.html`. The ONLY edits are the enumerated
 * environment-boundary substitutions documented in `render-host.mjs`:
 *
 *   1. `ctx` -> module `ctx` bound to `host.ctx`; `gameWidth`/`gameHeight`
 *      -> module vars derived from `host.canvasWidth`/`host.canvasHeight`.
 *   2. `updateScreenSizes()` reads the host surface instead of
 *      `window.innerWidth/innerHeight`, with NO sidebar reservation.
 *   3. `document.getElementById('sidebarcontainer'|'gametd'|'sidebar').style...`
 *      page-chrome writes were REMOVED (they are not part of the game canvas).
 *   5. `loadImage(path)` / `new Image()` -> `host.getImage(path)`
 *      (via the thin `loadImage` wrapper so the bodies stay byte-identical).
 *   6. `playSound`/`stopSound`/music -> `host.playSound`/`stopSound`/`setMusic`.
 *   7. `window.trashBattleMirrorRenderSource()` -> `host.getMirrorFrame()`;
 *      `uname` seeded from `host.localName`, re-derived from the frame verbatim.
 *
 * The standalone game.html is intentionally left untouched (it still has its
 * own inline copy); this module is the extraction that a Webspace worker host
 * and, later, game.html itself can import.
 */

import {
	initGameWidth,
	initGameHeight,
	standardLineWidth,
	font,
} from './webspace/render-host.mjs';

// --- module-scoped runtime state (game.html globals) -----------------------

/** @type {import('./webspace/render-host.mjs').RenderHost|null} */
let host = null;

// game.html: `var ctx;` / `var gameWidth;` / `var gameHeight;`
let ctx = null;
let gameWidth = 0;
let gameHeight = 0;
let viewportWidth = 0;
let viewportHeight = 0;

// game.html global `uname`. Seeded from host.localName, then re-derived from
// the mirror frame every draw exactly as game.html's draw() does. Exported as
// a LIVE binding so the input module observes the same value.
export let uname = null;

// game.html `var userjoined = false;` — set by drawLobby()/drawSlot() and read
// by the input hit-testing. Exported as a live binding.
export let userjoined = false;

// Lightweight profiling seam. renderFrame() records how long the model sync
// (mirror read + projection) took and the current phase; the worker entry reads
// this to split render time into sync-vs-draw. Zero cost when unread.
const rfNow = () => (globalThis.performance && globalThis.performance.now ? globalThis.performance.now() : Date.now());
export const renderProfile = { syncMs: 0, phase: '' };

// game.html globals set once by resources.js `setLoadedImages()`.
let coinimg = null;
let rankingimg = null;
let winbinimg = null;

// --- in-game (M2) module state, mirroring game.html's top-level globals -----
// Entity-prototype instance collections (distinct from the view-model
// game.players etc). game.html: `var players = []` (keyed by username), enemies
// / items (keyed by identifier), trashcans / floors (indexed).
let players = [];
let enemies = [];
let items = [];
let trashcans = [];
let floors = [];

// Camera + frame-tick pacing (game.html globals).
let levelViewX = 0;
let levelViewY = 0;
let frameTickTime = 50;
let lastFrameTick = 0;

// Offscreen level-canvas swap buffers (game.html globals).
let savectx = null;
let tempCanvas = null;
let tempctx = null;
let drawLevelCanvasWidth = 0;
let drawLevelCanvasHeight = 0;

// Score-screen win-bin rise animation origin (game.html `var drawingWinBin`).
let drawingWinBin = 0;

// game.html `var startTime = new Date().getTime();` — fixed origin for the
// lobby scroll. Bound lazily to host.now() on first frame so the animation
// phase is stable.
let startTime = null;

// game.html `var lastState;`
let lastState = null;

// game.html `var debugmode = false;`
const debugmode = false;

// displayFPS() state (game.html globals). Inert while debugmode is false.
let frameNum = 0;
let oldtimestamp = 0;
let fps = 0;

// --- the view-model, COPIED VERBATIM from js/game.js -----------------------
// (serverTimeDifference is a page global there; it is irrelevant to the
// lobby/select screens, so it is pinned to 0 here.)
const serverTimeDifference = 0;

const game = (function () {
	var game = {
		version: 1.0,
		author: "Rob van den Berg, Mitchell Olsthoorn",
		updated: "",
		maxPlayers: 4,
		enemies: [],
		players: [],
		items: [],
		trashcans: [],
		floorHitpoints: [],
		state: "loading",
		gameStarting: false,
		gameStarts: 0,
		guests: 0,
		chat: 0,
		packetId: 0,
		maxScore: 5,
		maxCoins: 10,
		lives: 3,
		maxWins: 5,
		itemSettings: {coin: 1, bowlingball: 1, star: 1, heart: 1, tnt: 1},
		difficulty: 'medium',
		passwordLength: 0,
		scoreState: null,
		round: 0,
		host: null,
		getready: null,
		timedifference: serverTimeDifference,
		oldmethodtimediffernce: serverTimeDifference,
		timedifferences: [],
		selectablePlayers: [],
		level: null,
		sounds: [],
		trashcans: [],
		lastState: null,
		checkNum: 0,
		won: null,
		gameEnd: null,
		animations: [],
		showingGoal: null,
		testDividedBy: 0,
		getStarting: function()
		{
			if(this.gameStarting)
			{
				return this.gameStarts;
			}
			return false;
		},
		getPlayer: function(playerid)
		{
			return this.players[playerid-1];
		},
		getPlayerByName: function(username)
		{
			for(var i in this.players)
			{
				if(this.players[i] && this.players[i].username == username)
				{
					return this.players[i];
				}
			}
			return null;
		},
		getMaxPlayers: function()
		{
			return this.maxPlayers;
		},
		getSelectablePlayers: function()
		{
			return this.selectablePlayers;
		},
		getPlayers: function()
		{
			return this.players;
		},
		getAmountOfPlayers: function()
		{
			var amount = 0;
			for(var i in this.players)
			{
				if(this.players[i])
				{
					amount++;
				}
			}
			return amount;
		},
		isParticipant: function(username)
		{
			for(var i in this.players)
			{
				if(this.players[i].username == username)
				{
					return true;
				}
			}
			return false;
		},
		getTimeDifference: function()
		{
			return this.timedifference;
		},
		calculateServerTime: function(time)
		{
			if(!time)
			{
				time = new Date().getTime();
			}
			return time + this.getTimeDifference(time);
		},
		// Boundary substitution (M2): game.html routed gameplay key input to
		// `window.trashBattleLocalInputController`. In the shared module it is
		// routed through the host (the worker feeds/overrides these; no window
		// listeners are attached). No-op when the host provides no hook.
		keyDownSend: function (keyAction) {
			if(host && typeof host.sendKeyDown === 'function') {
				host.sendKeyDown(keyAction);
			}
		},
		keyUpSend: function (keyAction) {
			if(host && typeof host.sendKeyUp === 'function') {
				host.sendKeyUp(keyAction);
			}
		},
	};

	return game;
}());

// Exported so the input module shares the exact same view-model instance.
export { game };

// --- boundary wrappers (substitutions 5, 6, 7) -----------------------------
// Thin delegates so the copied draw bodies remain byte-for-byte identical to
// game.html while every environment reference is funnelled through the host.

function loadImage(url) {
	return host.getImage(url);
}

function playSound(name) {
	host.playSound(name);
}

function stopSound(name) {
	host.stopSound(name);
}

// game.html: profile_picture_url() ignores its argument and always returns the
// default. VERBATIM.
function profile_picture_url() {
	return 'images/default_profile_picture.png';
}

// =========================================================================
// The following functions are COPIED VERBATIM from game.html. Only the
// enumerated boundary references differ (see the header). Do not restyle.
// =========================================================================

function drawTextCentered(drawText,x,y)
{
	var textWidth = ctx.measureText(drawText).width;
	ctx.fillText(drawText, x - Math.round(textWidth/2), y);
}

function imageIsValid(img) {
    // During the onload event, IE correctly identifies any images that
    // werent downloaded as not complete. Others should too. Gecko-based
    // browsers act like NS4 in that they report this incorrectly.
    if (!img.complete) {
        return false;
    }

    // However, they do have two very useful properties: naturalWidth and
    // naturalHeight. These give the true size of the image. If it failed
    // to load, either of these should be zero.

    if (typeof img.naturalWidth !== "undefined" && img.naturalWidth === 0) {
        return false;
    }

    // No other way of checking: assume its ok.
    return true;
}

function drawSlot(Number,usedBoxColor,usedLineColor)
{
	if(Number > game.getMaxPlayers())
	{
		return;
	}

	var lineColor = "#000000";
	var boxColor = "#FFFFFF";

	var thisPlayer = game.getPlayer(Number);

	if(thisPlayer)
	{
		boxColor = usedBoxColor;
		lineColor = usedLineColor;
	}

	ctx.fillStyle = boxColor;
	ctx.fillRect(newDimension(initGameWidth/4*Number + (4 - game.getMaxPlayers()) * initGameWidth/8 - initGameWidth/8 - initGameWidth/16/2*3),newDimension(initGameHeight/2 - initGameHeight/4),newDimension(initGameWidth/8/2*3),newDimension(initGameHeight/2));
	ctx.strokeStyle = lineColor;
	ctx.lineWidth = newDimension(standardLineWidth);
	ctx.strokeRect(newDimension(initGameWidth/4*Number + (4 - game.getMaxPlayers()) * initGameWidth/8 - initGameWidth/8 - initGameWidth/16/2*3),newDimension(initGameHeight/2 - initGameHeight/4),newDimension(initGameWidth/8/2*3),newDimension(initGameHeight/2));


	if(thisPlayer)
	{
		ctx.fillStyle = "#000000";
		ctx.font= newDimension(70) + "px " + font;
		drawTextCentered(thisPlayer.username,newDimension(initGameWidth/4*Number + (4 - game.getMaxPlayers()) * initGameWidth/8 - initGameWidth/8),newDimension(initGameHeight/4 + 80), newDimension(initGameWidth/8/2*3 - 10));

		var profileImage = loadImage(profile_picture_url(thisPlayer.userid));
		if(!imageIsValid(profileImage))
		{
			profileImage = loadImage('images/default_profile_picture.png');
		}

		ctx.drawImage(profileImage,newDimension(initGameWidth/4*Number + (4 - game.getMaxPlayers()) * initGameWidth/8 - initGameWidth/8 - 150),newDimension(initGameHeight/4 + 80 + 50), newDimension(300), newDimension(300));

		ctx.drawImage(coinimg,newDimension(initGameWidth/4*Number + (4 - game.getMaxPlayers()) * initGameWidth/8 - initGameWidth/8 - initGameWidth/16/2*3 + 35),newDimension(initGameHeight/2),newDimension(70),newDimension(70));
		ctx.fillText(thisPlayer.coins,newDimension(initGameWidth/4*Number + (4 - game.getMaxPlayers()) * initGameWidth/8 - initGameWidth/8 - initGameWidth/16/2*3 + 120),newDimension(initGameHeight/2 + 70));
		ctx.drawImage(rankingimg,newDimension(initGameWidth/4*Number + (4 - game.getMaxPlayers()) * initGameWidth/8 - initGameWidth/8 - initGameWidth/16/2*3 + 35),newDimension(initGameHeight/2 + 90),newDimension(70),newDimension(70));
		ctx.fillText(thisPlayer.ranking,newDimension(initGameWidth/4*Number + (4 - game.getMaxPlayers()) * initGameWidth/8 - initGameWidth/8 - initGameWidth/16/2*3 + 120),newDimension(initGameHeight/2 + 160));


		if(thisPlayer.username == uname)
		{
			userjoined = true;

			lobbyClickBox = [newDimension(initGameWidth/4*Number + (4 - game.getMaxPlayers()) * initGameWidth/8 - initGameWidth/8 - initGameWidth/16/2*3),newDimension(initGameHeight/2 - initGameHeight/4),newDimension(initGameWidth/8/2*3),newDimension(initGameHeight/2)];
			lobbyClickAction = leaveGame;

			ctx.font= newDimension(60) + "px " + font;
			drawTextCentered("CLICK TO LEAVE",newDimension(initGameWidth/4*Number + (4 - game.getMaxPlayers()) * initGameWidth/8 - initGameWidth/8),newDimension(initGameHeight/2 + 350), newDimension(initGameWidth/8/2*3 - 10));
			drawTextCentered("(OR PRESS DOWN)",newDimension(initGameWidth/4*Number + (4 - game.getMaxPlayers()) * initGameWidth/8 - initGameWidth/8),newDimension(initGameHeight/2 + 450), newDimension(initGameWidth/8/2*3 - 10));

		}
	}
	else if(!userjoined)
	{
		ctx.fillStyle = "#000000";
		ctx.font= newDimension(60) + "px " + font;
		drawTextCentered("CLICK TO JOIN",newDimension(initGameWidth/4*Number + (4 - game.getMaxPlayers()) * initGameWidth/8 - initGameWidth/8),newDimension(initGameHeight/2 - 50), newDimension(initGameWidth/8/2*3 - 20));
	}

}

function drawLoopingBackground(ctx,img,startTime)
{
	var fillHeight = gameHeight;
	var drawWidth = parseInt(gameHeight / img.height * img.width);
	var speed = 0.2;
	var pixelsToTheLeft = newDimension((host.now() - startTime) * speed);

	while(pixelsToTheLeft > drawWidth)
	{
		pixelsToTheLeft -= drawWidth;
	}
	ctx.drawImage(img,-pixelsToTheLeft,0,drawWidth,fillHeight);
	ctx.drawImage(img,drawWidth-pixelsToTheLeft,0,drawWidth,fillHeight);
}

function drawLobby(timestamp)
{
	ctx.fillStyle = "#FFFF00";
	ctx.fillRect(0,0,gameWidth,gameHeight);

	// Draw looping bgImage
	drawLoopingBackground(ctx,loadImage('backgrounds/lobby.png'),startTime,timestamp);

	userjoined = game.isParticipant(uname);

	ctx.fillStyle = "#FFFFFF";
	ctx.fillRect(newDimension(initGameWidth/4 + (4 - game.getMaxPlayers()) * initGameWidth/8 - initGameWidth/8 - initGameWidth/16/2*3),newDimension(initGameHeight/2 - initGameHeight/4),newDimension(initGameWidth/8/2*3),newDimension(initGameHeight/2));
	ctx.strokeStyle = "#000000";
	ctx.lineWidth = newDimension(standardLineWidth);
	ctx.strokeRect(newDimension(initGameWidth/4 + (4 - game.getMaxPlayers()) * initGameWidth/8 - initGameWidth/8 - initGameWidth/16/2*3),newDimension(initGameHeight/2 - initGameHeight/4),newDimension(initGameWidth/8/2*3),newDimension(initGameHeight/2));


	drawSlot(1,"pink","red");

	drawSlot(2,"aqua","blue");

	drawSlot(3,"yellow","orange");

	drawSlot(4,"green","lime");

	if(game.getAmountOfPlayers() < 2)
	{
		ctx.fillStyle = "#000000";
		ctx.font= newDimension(100) + "px " + font;
		ctx.fillText("Waiting for more players to join...",newDimension(initGameWidth/2 - 750),newDimension(initGameHeight/6*5 + 100));

	}
	if(game.getAmountOfPlayers() >= 2 && !game.getStarting() && userjoined)
	{
		ctx.fillStyle = "#FFFFFF";
		ctx.fillRect(newDimension(initGameWidth/2 - 300),newDimension(initGameHeight/6*5),newDimension(600),newDimension(200));
		ctx.strokeStyle = "#000000";
		ctx.lineWidth = newDimension(standardLineWidth);
		ctx.strokeRect(newDimension(initGameWidth/2 - 300),newDimension(initGameHeight/6*5),newDimension(600),newDimension(200));
		ctx.fillStyle = "#000000";
		ctx.font= newDimension(100) + "px " + font;
		drawTextCentered("Start game",newDimension(initGameWidth/2),newDimension(initGameHeight/6*5 + 120));
	}
	if(game.getAmountOfPlayers() >= 2 && game.getStarting())
	{
		var startsIn = game.getStarting();
		ctx.fillStyle = "#000000";
		ctx.font= newDimension(120) + "px " + font;
		ctx.fillText("Game starts in " + startsIn + " seconds",newDimension(initGameWidth/2 - 700),newDimension(initGameHeight/6*5 + 100));
	}

	displayFPS(timestamp);
}

function drawSelectableCharacter(selectable,cols,rows)
{
	var lineColor = "#000000";
	var boxColor = "#FFFFFF";

	var boxDimensions = [newDimension(initGameWidth/4*selectable.x + (4 - cols) * initGameWidth/8 - initGameWidth/8 - initGameWidth/16/2*3),newDimension(initGameHeight/4*selectable.y + (4 - rows) * initGameHeight/8 - initGameHeight/8 - initGameHeight/16/2*3),newDimension(initGameWidth/8/2*3),newDimension(initGameHeight/8/2*3)];

	if(selectable.selectedUser)
	{
		var username = selectable.selectedUser[0];
		var color = selectable.selectedUser[1];

		boxColor = color;

		ctx.fillStyle = "gray";
		ctx.font= newDimension(70) + "px " + font;
		ctx.fillText(username,boxDimensions[0], boxDimensions[1] - newDimension(50), boxDimensions[2] - newDimension(20));

	}

	ctx.fillStyle = boxColor;
	ctx.fillRect(boxDimensions[0],boxDimensions[1],boxDimensions[2],boxDimensions[3]);
	ctx.strokeStyle = lineColor;
	ctx.lineWidth = newDimension(standardLineWidth);
	ctx.strokeRect(boxDimensions[0],boxDimensions[1],boxDimensions[2],boxDimensions[3]);

	var spriteurl = 'sprites/' + selectable.sprite + '/stand_down.png';
	var sprite = loadImage(spriteurl);
	var sx = 0;
	var sy = 0;
	var swidth = sprite.width;
	var sheight = Math.round(sprite.height / 2);
	ctx.drawImage(sprite,sx,sy,swidth,sheight,boxDimensions[0],boxDimensions[1],boxDimensions[2],boxDimensions[3]);


	for(var i in selectable.hoveringUsers)
	{
		var username = selectable.hoveringUsers[i][0];
		var color = selectable.hoveringUsers[i][1];

		var cornerSize = 100;
		var xOffset = 0;
		var yOffset = 0;
		if(color == 'blue' || color == 'green')
		{
			xOffset = initGameWidth/8/2*3 - cornerSize;
		}
		if(color == 'yellow' || color == 'green')
		{
			yOffset = initGameHeight/8/2*3 - cornerSize;
		}
		ctx.fillStyle = color;
		ctx.fillRect(newDimension(initGameWidth/4*selectable.x + (4 - cols) * initGameWidth/8 - initGameWidth/8 - initGameWidth/16/2*3 + xOffset),newDimension(initGameHeight/4*selectable.y + (4 - rows) * initGameHeight/8 - initGameHeight/8 - initGameHeight/16/2*3 + yOffset),newDimension(cornerSize),newDimension(cornerSize));
		ctx.strokeStyle = color;
		ctx.lineWidth = newDimension(standardLineWidth);
		ctx.strokeRect(boxDimensions[0],boxDimensions[1],boxDimensions[2],boxDimensions[3]);

	}

}

function drawPlayerSelection(timestamp)
{
	ctx.fillStyle = "aqua";
	ctx.fillRect(0,0,gameWidth,gameHeight);

	ctx.fillStyle = "#000000";
	ctx.font= newDimension(100) + "px " + font;
	ctx.fillText("SELECT A CHARACTER",newDimension(initGameWidth/2 - 600),newDimension(300));

	var rows = 0;
	var cols = 0;
	var selectablePlayers = game.getSelectablePlayers();
	for(var i in selectablePlayers)
	{
		var selectable = selectablePlayers[i];
		if(selectable.x > cols)
		{
			cols = selectable.x;
		}
		if(selectable.x > rows)
		{
			rows = selectable.y;
		}
	}
	for(var i in selectablePlayers)
	{
		drawSelectableCharacter(selectablePlayers[i],cols,rows);
	}

	if(game.getStarting())
	{
		var startsIn = game.getStarting();
		ctx.fillStyle = "#000000";
		ctx.font= newDimension(120) + "px " + font;
		ctx.fillText("Game starts in " + startsIn + " seconds",newDimension(initGameWidth/2 - 700),newDimension(initGameHeight/6*5 + 100));
	}
	if(game.getready)
	{
		var startsIn = Math.round(game.getStarting()/1000);
		ctx.fillStyle = "#000000";
		ctx.font= newDimension(120) + "px " + font;
		ctx.fillText("Get ready!",newDimension(initGameWidth/2 - 350),newDimension(initGameHeight/6*5 + 100));
	}

	displayFPS(timestamp);
}

function drawLoading()
{
	ctx.fillStyle = "#000000";
	ctx.fillRect(0,0,gameWidth,gameHeight);


	ctx.fillStyle = "#FFFFFF";
	ctx.font="30px " + font;
	ctx.fillText("LOADING GAME",Math.round(gameWidth/2) - 100,Math.round(gameHeight/2));
}

function displayFPS(timestamp)
{
	if(!debugmode)
	{
		return;
	}
	frameNum++;
	if(frameNum % 10 == 0)
	{
		fps = (timestamp - oldtimestamp / 1000);
		fps = Math.round(1/((timestamp - oldtimestamp) / 1000 / 10));
		oldtimestamp = timestamp;
		frameNum = 0;
	}

	ctx.fillStyle = "#FFFFFF";
	ctx.font= newDimension(50) + "px " + font;
	ctx.fillText(fps + "fps",newDimension(initGameHeight) - 50,40);
}

// game.html `function newDimension(dimension,level_based)` — VERBATIM.
function newDimension(dimension,level_based)
{
	var viewWidth = initGameWidth;
	if(level_based && game.level)
	{
		viewWidth = game.level.viewWidth;
	}
	return Math.round(dimension * gameWidth/viewWidth);
}

// game.html `function updateScreenSizes()` — substitution 2: derive the game
// size from the host surface with NO sidebar reservation. The host guarantees
// the surface already carries the 2730:2048 game-area aspect, so the
// letterboxing/aspect math is otherwise identical to game.html (sidebarWidth
// removed, initTotalWidth/Height -> initGameWidth/Height).
function updateScreenSizes()
{
	viewportWidth = host.canvasWidth;
	viewportHeight = host.canvasHeight;
	if((viewportWidth/initGameWidth) < (viewportHeight/initGameHeight))
	{
		// Width shortest
		gameWidth = viewportWidth;
		gameHeight = Math.round(gameWidth * initGameHeight / initGameWidth);
	}
	else
	{
		// Height shortest
		gameHeight = viewportHeight;
		gameWidth = Math.round(gameHeight * initGameWidth / initGameHeight);
	}
}

// --- exported hit-test helpers shared with the input module ----------------

// game.html `function inBox(...)` — VERBATIM.
function inBox(x,y,x1,y1,width,height)
{
	if(x >= x1 && x <= x1 + width && y >= y1 && y <= y1 + height)
	{
		return true;
	}
	return false;
}

// game.html globals used by drawSlot (`lobbyClickBox`/`lobbyClickAction` are
// carried over verbatim; they are inert for the M1 render/input paths).
export let lobbyClickBox = [];
export let lobbyClickAction = function(){};

// The input module registers leaveGame here so the verbatim
// `lobbyClickAction = leaveGame;` assignment inside drawSlot resolves.
let leaveGame = function(){};
export function registerLeaveGame(fn) { leaveGame = fn; }

export { newDimension, inBox };

// =========================================================================
// MILESTONE 2 - the in-game and score screens.
//
// Everything below is COPIED VERBATIM from game.html. The ONLY edits are the
// same enumerated environment-boundary substitutions as M1:
//   - `sidebarcontainer.style.width = ...` page-chrome writes REMOVED.
//   - `loadImage(...)` kept verbatim (the module `loadImage` wrapper delegates
//     to host.getImage); `new Image()` -> host.getImage('').
//   - `document.createElement('canvas')` scratch/tint/pattern buffers ->
//     host.createScratchCanvas(0,0).
//   - `new Date().getTime()` -> host.now().
//   - `window.trashBattleSoundEventConsumer.consume(...)` -> optional
//     host.consumeSoundEvents(...).
//   - `game.keyDownSend/keyUpSend` route through host (done on the game object).
// Coordinates, colors, sprite frame timing, camera/level looping and the star
// rainbow tint are unchanged.
//
// NOTE (verbatim boundary): generateRGBKs() converts a canvas to an Image via
// `rendercanvas.toDataURL()` + `new Image()`. That is a DOM-only construct kept
// verbatim to preserve pixel-identical star-tint output; a worker host will
// need a portable equivalent (e.g. keep the scratch canvas or an ImageBitmap).
// =========================================================================

function updateCameraCoordinates()
{
	var player;
	if(players[uname] && !players[uname].dead)
	{
		player = players[uname];
	}
	var x = 0;
	var y = 0;
	if(!player)
	{
		for(var i in players)
		{
			if(!player && !players[i].dead)
			{
				player = players[i];
			}
		}
	}
	if(player)
	{
		x = player.x + player.width/2;
		y = player.y + player.height/2;
	}

	levelViewY = Math.max(0,Math.min(game.level.levelHeight - game.level.viewHeight,y - game.level.viewHeight/2));

	if(!game.level.loop)
	{
		// This level doesn't loop
		levelViewX = Math.max(0,Math.min(game.level.levelWidth - game.level.viewWidth,x - game.level.viewWidth/2));
		return;
	}

	// This level loops
	levelViewX = x - game.level.viewWidth/2;
	if(levelViewX < 0)
	{
		levelViewX += game.level.levelWidth;
	}
	if(levelViewX > game.level.levelWidth + 128)
	{
		levelViewX -= (game.level.levelWidth);
	}


}

function drawGame(timestamp, nextPacket) {
	ctx.fillStyle = "#FF0000";
	ctx.fillRect(0,0,gameWidth,gameHeight);
	ctx.drawImage(loadImage('backgrounds/background2.png'),0,0,gameWidth,gameHeight);

	if(!nextPacket) { return; }
	var gamePlayers = nextPacket.players;
	var currentRenderTime = nextPacket.renderTime.timeMs;
	var frameTick = false;
	game.level = nextPacket.level;
	if(currentRenderTime - lastFrameTick >= frameTickTime) {
		frameTick = true;
		lastFrameTick = currentRenderTime;
	}

	for(var playerUsername in players) {
		// Set the updated status to false for each player
		players[playerUsername].updated = false;
	}
	for(var identifier in enemies) {
		// Set the updated status to false for each player
		enemies[identifier].updated = false;
	}
	for(var identifier in items) {
		// Set the updated status to false for each player
		items[identifier].updated = false;
	}

	{
		// Just update directly

		// PLAYERS
		for(var i in nextPacket.players) {
			var playerUsername = nextPacket.players[i].username;
			if(players[playerUsername]) {
				players[playerUsername].x = nextPacket.players[i].x;
				players[playerUsername].y = nextPacket.players[i].y;
				players[playerUsername].setCurrentSprite(nextPacket.players[i].sprite);
				players[playerUsername].height = nextPacket.players[i].height;
				players[playerUsername].dead = nextPacket.players[i].dead;
				players[playerUsername].intrashcan = nextPacket.players[i].intrashcan;
				players[playerUsername].invincibility = nextPacket.players[i].invincibility;
				players[playerUsername].close = nextPacket.players[i].close;
				players[playerUsername].starred = nextPacket.players[i].starred;
				players[playerUsername].lives = nextPacket.players[i].lives;
				if(frameTick) {
					players[playerUsername].frameTick();
				}
				players[playerUsername].updated = true;
			} else {
				console.log('adding playa');
				var p = new player(nextPacket.players[i].username,nextPacket.players[i].x,nextPacket.players[i].y);
				p.loadSprites(nextPacket.players[i].character);
				p.setCurrentSprite(nextPacket.players[i].sprite);
				p.height = nextPacket.players[i].height;
				p.dead = nextPacket.players[i].dead;
				p.intrashcan = nextPacket.players[i].intrashcan;
				p.invincibility = nextPacket.players[i].invincibility;
				p.close = nextPacket.players[i].close;
				p.starred = nextPacket.players[i].starred;
				p.lives = nextPacket.players[i].lives;
				players[playerUsername] = p;
			}
		}

		// ENEMIES
		for(var i in nextPacket.enemies) {
			var identifier = nextPacket.enemies[i].identifier;
			if(enemies[identifier]) {
				enemies[identifier].x = nextPacket.enemies[i].x;
				enemies[identifier].y = nextPacket.enemies[i].y;
				enemies[identifier].setCurrentSprite(nextPacket.enemies[i].sprite);
				enemies[identifier].height = nextPacket.enemies[i].height;
				enemies[identifier].intrashcan = nextPacket.enemies[i].intrashcan;
				enemies[identifier].angle = nextPacket.enemies[i].angle;
				if(frameTick) {
					enemies[identifier].frameTick();
				}
				enemies[identifier].updated = true;
			} else {
				console.log('adding enemy');
				var e = new enemy(nextPacket.enemies[i].identifier,nextPacket.enemies[i].x,nextPacket.enemies[i].y);
				e.loadSprites(nextPacket.enemies[i].character);
				e.setCurrentSprite(nextPacket.enemies[i].sprite);
				e.height = nextPacket.enemies[i].height;
				e.intrashcan = nextPacket.enemies[i].intrashcan;
				e.angle = nextPacket.enemies[i].angle;
				enemies[identifier] = e;
			}
		}

		// ITEMS
		for(var i in nextPacket.items) {
			var identifier = nextPacket.items[i].identifier;
			if(items[identifier]) {
				items[identifier].x = nextPacket.items[i].x;
				items[identifier].y = nextPacket.items[i].y;
				items[identifier].setCurrentSprite(nextPacket.items[i].sprite);
				items[identifier].intrashcan = nextPacket.items[i].intrashcan;
				items[identifier].height = nextPacket.items[i].height;
				items[identifier].intrashcan = nextPacket.items[i].intrashcan;
				items[identifier].angle = nextPacket.items[i].angle;
				items[identifier].disappearing = nextPacket.items[i].disappearing;
				if(frameTick) {
					items[identifier].frameTick();
				}
				items[identifier].updated = true;
			} else {
				console.log('adding item');
				var it = new item(nextPacket.items[i].identifier,nextPacket.items[i].x,nextPacket.items[i].y);
				it.loadSprites(nextPacket.items[i].character);
				it.setCurrentSprite(nextPacket.items[i].sprite);
				it.intrashcan = nextPacket.items[i].intrashcan;
				it.height = nextPacket.items[i].height;
				it.intrashcan = nextPacket.items[i].intrashcan;
				it.angle = nextPacket.items[i].angle;
				it.disappearing = nextPacket.items[i].disappearing;
				items[identifier] = it;
			}
		}
	}

	for(var i in nextPacket.floorHitpoints)
	{
		// console.log(nextPacket.floorHitpoints);
		floors[nextPacket.floorHitpoints[i][0]].hit(nextPacket.floorHitpoints[i][1]);
	}

	for(var playerUsername in players)
	{
		if(!players[playerUsername].updated)
		{
			// This player left the game, so delete it
			delete players[playerUsername];
		}
	}

	for(var identifier in enemies)
	{
		if(!enemies[identifier].updated)
		{
			// This player left the game, so delete it
			delete enemies[identifier];
		}
	}

	for(var identifier in items)
	{
		if(!items[identifier].updated)
		{
			// This player left the game, so delete it
			console.log('deleting item with identifier '+identifier+' here');
			delete items[identifier];
		}
	}

	savectx = ctx;

	ctx = tempctx;

	// OPTIMIZE BELOW CODE TO AVOID DOM ACCESS
	ctx.clearRect ( 0, 0, drawLevelCanvasWidth, drawLevelCanvasHeight);

	var tx = newDimension(128,1);
	ctx.translate(tx, 0);

	for(var i in floors)
	{
		if(frameTick)
		{
			floors[i].frameTick();
		}
		floors[i].draw();
	}

	for(var playerUsername in players)
	{
		if(!players[playerUsername].dead && players[playerUsername].intrashcan)
		{
			players[playerUsername].draw();
		}
	}

	for(var identifier in enemies)
	{
		if(!enemies[identifier].dead && enemies[identifier].intrashcan)
		{
			enemies[identifier].draw();
		}
	}

	for(var identifier in items)
	{
		if(items[identifier].intrashcan)
		{
			items[identifier].draw();
		}
	}

	for(var i in nextPacket.trashcans)
	{
		if(!trashcans[i])
		{
			trashcans[i] = new trashcan(nextPacket.trashcans[i].x,nextPacket.trashcans[i].y);
			trashcans[i].loadSprites(nextPacket.trashcans[i].character);
		}
		trashcans[i].setCurrentSprite(nextPacket.trashcans[i].sprite);
		trashcans[i].setHolding(nextPacket.trashcans[i].holdingUsername);
		if(frameTick)
		{
			trashcans[i].frameTick();
		}
		trashcans[i].draw();
	}

	for(var playerUsername in players)
	{
		if(!players[playerUsername].dead && !players[playerUsername].intrashcan)
		{
			players[playerUsername].draw();
		}
	}

	for(var identifier in enemies)
	{
		if(enemies[identifier] && !enemies[identifier].intrashcan)
		{
			enemies[identifier].draw();
		}
	}

	for(var identifier in items)
	{
		if(items[identifier] && !items[identifier].intrashcan)
		{
			items[identifier].draw();
		}
	}

	ctx.translate(-tx, 0);

	updateCameraCoordinates();
	var translateX = newDimension(-levelViewX,1);
	var translateY = newDimension(-levelViewY,1);
	ctx = savectx;

	ctx.translate(translateX, translateY);

	ctx.drawImage(tempCanvas,-tx,0,drawLevelCanvasWidth,drawLevelCanvasHeight);
	//if(game.level.loop)
	//{
		// This level loops
		ctx.drawImage(tempCanvas,drawLevelCanvasWidth - 2 * tx,0,drawLevelCanvasWidth,drawLevelCanvasHeight);
	//}


	ctx.translate(-translateX, -translateY);

	for(var i in nextPacket.players)
	{
		drawCorner(i,nextPacket.players[i].username,nextPacket.players[i].character,nextPacket.players[i].lives,nextPacket.players[i].coins);
	}


	if(host.consumeSoundEvents)
	{
		host.consumeSoundEvents(nextPacket.presentationEvents);
	}

	if(nextPacket.goal.visible)
	{
		drawGoal(nextPacket.goal);
	}


	ctx.fillStyle = "#000000";
	ctx.font="15px " + font;
	ctx.fillText(gameWidth + "x" + gameHeight,20,20);

	drawInterpolError(false, '');

	displayFPS(timestamp);
}

function drawInterpolError(a, b)
{
	ctx.fillStyle = 'blue';
	ctx.font = '20px blue';
	ctx.fillText(game.testDividedBy, 2,15);
	if(!a) { return; }
	if(b == 'Behind!')
	{
		ctx.fillStyle = 'red';

	}
	else
	{
		ctx.fillStyle = 'yellow';

	}
	ctx.fillRect(0, 0, 20, 20);
	ctx.fillStyle = 'blue';
	ctx.font = '20px blue';
	ctx.fillText(game.testDividedBy, 2,15);
}

function drawGoal(goal)
{
	var coins = goal['coins'];
	var itemSettings = goal['itemSettings'];

	var drawText = "Be the first to collect " + coins + " coins!";

	ctx.fillStyle = "#FFFFFF";
	ctx.font= newDimension(120) + "px " + font;
	var textWidth = ctx.measureText(drawText).width;

	ctx.fillText(drawText, Math.round(gameWidth / 2 - textWidth / 2), Math.round(gameHeight / 2));

}

function drawCorner(Number,username,character,lives,coins)
{
	var x = 10;
	var y = 10;
	var width = 500;
	var height = 100;
	var operationDirection = 1;
	var cornerNumber = parseInt(Number) + 1;
	var spritex = x;
	var drawtext = username;
	ctx.fillStyle = "#FFFFFF";
	var fontsize = 70;
	ctx.font= newDimension(fontsize) + "px " + font;
	var textx = newDimension(110);
	var iconSize = 50;
	var iconx = x + 5;
	var hearty = y + 110;
	var coiny = hearty + iconSize + 10;
	if(cornerNumber == 2 || cornerNumber == 4)
	{
		operationDirection = -1;
		x = initGameWidth - 10;
		spritex = x - 100;
		textx = newDimension(spritex) - ctx.measureText(drawtext).width - newDimension(10);
		iconx = x - iconSize - 5;
	}
	if(cornerNumber == 3 || cornerNumber == 4)
	{
		y = initGameHeight - 100 - 10;
		coiny = y - iconSize - 10;
		hearty = coiny - iconSize - 10;
	}
	//ctx.fillText(username,newDimension(x),newDimension(y + height/2), newDimension(width));
	//ctx.fillText("L x" + lives,newDimension(x),newDimension(y + height/2 + 50), newDimension(width));
	//ctx.fillText("C x" + coins,newDimension(x + 250),newDimension(y + height/2 + 50), newDimension(width - 250));
	ctx.drawImage(players[username].sprites['stand_down'],0,0,128,128,newDimension(spritex),newDimension(y),newDimension(100),newDimension(100));
	ctx.fillText(drawtext,textx,newDimension(y + 50));

	for(var i = 0; i < lives; i++)
	{
		ctx.drawImage(loadImage('sprites/heart/normal.png'),newDimension(iconx + operationDirection * i * (iconSize + 10)),newDimension(hearty), newDimension(iconSize), newDimension(iconSize));
	}
	if(lives > 0)
	{
		for(var j = 0; j < coins; j++)
		{
			ctx.drawImage(loadImage('sprites/coin/normal.png'),newDimension(iconx + operationDirection * j * (iconSize + 10)),newDimension(coiny), newDimension(iconSize), newDimension(iconSize));
		}
	}
}

function drawScore(timestamp)
{
	ctx.fillStyle = "#CCBADF";
	ctx.fillRect(0,0,gameWidth,gameHeight);

	ctx.fillStyle = "#000000";
	ctx.font= newDimension(100) + "px " + font;
	var text = "";
	if(game.scoreState > 0)
	{
		text = "ROUND ";
		if(game.scoreState > 1)
		{
			text = "ROUND " + game.round;
			if(game.scoreState > 2)
			{
				text = "ROUND " + game.round + " RESULTS";
			}
		}
	}
	drawTextCentered(text,newDimension(initGameWidth/2),newDimension(150));

	if(game.scoreState > 4)
	{
		if(game.won)
		{
			// Somebody won
			var wintext = 'won this round!';
			if(game.gameEnd == 'somebodyWon')
			{
				wintext = 'won the match!';
			}
			drawTextCentered(game.won + " " + wintext,newDimension(initGameWidth/2),newDimension(300));

			if(game.won == uname && game.scoreState > 7)
			{
				var playerwinstext = 'Good job! Win ' + (parseInt(game.maxScore) - parseInt(game.getPlayerByName(uname).totalScore)) + ' more to win the match!';
				if(game.gameEnd == 'somebodyWon')
				{
					playerwinstext = 'Congratulations, ' + uname + '!';
				}
				drawTextCentered(playerwinstext,newDimension(initGameWidth/2),newDimension(initGameHeight - 100));
			}
			else if(game.isParticipant(uname) && game.scoreState > 7)
			{
				var playerlosestext = 'Too bad... Good luck next round!';
				if(game.gameEnd == 'somebodyWon')
				{
					playerlosestext = 'Better luck next time...';
				}
				drawTextCentered(playerlosestext,newDimension(initGameWidth/2),newDimension(initGameHeight - 100));
			}
		}
		else
		{
			// It's a draw
			drawTextCentered("It's a draw!",newDimension(initGameWidth/2),newDimension(450));
		}
	}

	ctx.fillStyle = "#000000";
	ctx.font="15px " + font;

	drawScoreSlot(1,"pink","red");

	drawScoreSlot(2,"aqua","blue");

	drawScoreSlot(3,"yellow","orange");

	drawScoreSlot(4,"green","lime");

	if(game.getStarting() && game.gameEnd != 'lackOfPlayers')
	{
		var startsIn = game.getStarting();
		ctx.fillStyle = "#000000";
		ctx.font= newDimension(120) + "px " + font;
		drawTextCentered("Next round starts in " + startsIn + " seconds",newDimension(initGameWidth/2),newDimension(initGameHeight/6*5 + 100));
	}

	if(game.scoreState > 8 && game.gameEnd == 'somebodyWon')
	{
		ctx.fillStyle = "#000000";
		ctx.font= newDimension(120) + "px " + font;
		drawTextCentered("Thank you for playing!",newDimension(initGameWidth/2),newDimension(initGameHeight/6*5 + 100));
	}
	if(game.scoreState > 8 && game.gameEnd == 'lackOfPlayers')
	{
		ctx.fillStyle = "#000000";
		ctx.font= newDimension(120) + "px " + font;
		console.log('LACK OF PLAYERS');
		drawTextCentered("There are not enough players left to continue playing.",newDimension(initGameWidth/2),newDimension(initGameHeight/6*5 + 100));
		drawTextCentered("Thank you for playing!",newDimension(initGameWidth/2),newDimension(initGameHeight/6*5 + 240));

	}
	if(game.scoreState > 8 && game.isParticipant(uname))
	{
		ctx.fillStyle = "#000000";
		ctx.font= newDimension(70) + "px " + font;
		drawTextCentered("CLICK OR PRESS ENTER WHEN READY",newDimension(initGameWidth/2),newDimension(initGameHeight - 80));
	}



	if(game.getready)
	{
		var startsIn = Math.round(game.getStarting()/1000);
		ctx.fillStyle = "#000000";
		ctx.font= newDimension(120) + "px " + font;
		drawTextCentered("Get ready!",newDimension(initGameWidth/2),newDimension(initGameHeight/6*5 + 100));
	}

	displayFPS(timestamp);
}

function drawScoreSlot(Number,boxColor,lineColor)
{
	if(Number > game.getAmountOfPlayers())
	{
		return;
	}

	var thisPlayer = game.getPlayer(Number);

	var drawImg = host.getImage('');
	var showScore = thisPlayer.totalScore;
	if(game.scoreState <= 6)
	{
		drawImg = loadImage('sprites/'+thisPlayer.character+'/stand_down.png');
		if(thisPlayer.username == game.won)
		{
			// This player just won, show the previous score
			showScore--;
		}
	}

	var winner = false;
	if(thisPlayer.username == game.won)
	{
		// This player won
		winner = true;
	}

	if(game.scoreState >= 6)
	{
		if(game.gameEnd == 'somebodyWon')
		{
			// The server sent a message about if we should show a win bin and what expression the player has
			if(thisPlayer.expression == 'happy')
			{
				drawImg = loadImage('sprites/'+thisPlayer.character+'/win.png');
			}
			if(thisPlayer.expression == 'normal')
			{
				drawImg = loadImage('sprites/'+thisPlayer.character+'/stand_down.png');
			}
			if(thisPlayer.expression == 'sad')
			{
				drawImg = loadImage('sprites/'+thisPlayer.character+'/stand_up.gif');
			}
		}
		else
		{
			// Let's look for ourself what players are happy
			if(game.won)
			{
				if(winner)
				{
					// This player won
					winner = true;
					drawImg = loadImage('sprites/'+thisPlayer.character+'/win.png');
				}
				else
				{
					// This player lost
					drawImg = loadImage('sprites/'+thisPlayer.character+'/stand_up.gif');
				}
			}
			else if(game.scoreState > 6)
			{
				// It's a draw
				drawImg = loadImage('sprites/'+thisPlayer.character+'/stand_down.png');
			}
		}
	}

	if(!game.animations[thisPlayer.username])
	{
		game.animations[thisPlayer.username] = [];
	}
	var animations = game.animations[thisPlayer.username];

	var displayTotalCoins = parseInt(thisPlayer.coinsTotal);
	var displayGainedCoins = parseInt(thisPlayer.coinsGained);
	var displayTotalRanking = parseInt(thisPlayer.ranking);
	var displayGainedRanking = parseInt(thisPlayer.rankingGained);
	if(game.scoreState >= 7)
	{
		if(!animations['gainCoin'])
		{
			animations['gainCoin'] = new valueAnimation(0,thisPlayer.coinsGained,1000,host.now());
		}
		var currentValue = animations['gainCoin'].getValue();
		displayTotalCoins += currentValue;
		displayGainedCoins -= currentValue;

		if(!animations['ranking'])
		{
			animations['ranking'] = new valueAnimation(0,thisPlayer.rankingGained,1000,host.now());
		}
		var currentValue = animations['ranking'].getValue();
		displayTotalRanking += currentValue;
		displayGainedRanking -= currentValue;
	}

	var coinDisplayer = displayTotalCoins;
	var rankingDisplayer = displayTotalRanking;
	if(game.scoreState <= 8)
	{
		if(thisPlayer.coinsGained != 0)
		{
			coinDisplayer += " + " + displayGainedCoins;
		}
		if(thisPlayer.rankingGained != 0)
		{
			rankingDisplayer += " + " + displayGainedRanking;
		}
	}

	var playerGraphicHeight = 350;
	var playerGraphicWidth = playerGraphicHeight / 2;
	var maxPixelsUp = playerGraphicHeight;

	var pixelsUp = 0;
	var playerPixelsUp = 0;
	if(thisPlayer.showWinBin)
	{
		maxPixelsUp = maxPixelsUp - (thisPlayer.place - 1) * 1/4 * maxPixelsUp;
		var now = host.now();
		if(drawingWinBin == 0 && game.scoreState >= 6)
		{
			drawingWinBin = host.now();
		}
		if (game.scoreState < 6)
		{
			drawingWinBin = 0;
		}
		if(drawingWinBin)
		{
			var timePassed = now - drawingWinBin;
			var pixelsUp = timePassed/3;
			if(pixelsUp > maxPixelsUp)
			{
				pixelsUp = maxPixelsUp;
			}
		}
		if(pixelsUp > 30)
		{
			playerPixelsUp = pixelsUp - 30;
		}
	}

	if(thisPlayer.showWinBin)
	{
		ctx.drawImage(winbinimg[thisPlayer.place],0,0,winbinimg[thisPlayer.place].width,Math.max(0,Math.min((pixelsUp / playerGraphicHeight * winbinimg[1].height),winbinimg[thisPlayer.place].height)),newDimension(initGameWidth/4*Number + (4 - game.getAmountOfPlayers()) * initGameWidth/8 - initGameWidth/8 - playerGraphicWidth/2),newDimension(initGameHeight/2 - pixelsUp), newDimension(playerGraphicWidth), newDimension(pixelsUp));
	}
	ctx.drawImage(drawImg,newDimension(initGameWidth/4*Number + (4 - game.getAmountOfPlayers()) * initGameWidth/8 - initGameWidth/8 - playerGraphicWidth/2),newDimension(initGameHeight/2 - playerGraphicHeight - playerPixelsUp), newDimension(playerGraphicWidth), newDimension(playerGraphicHeight));

	ctx.fillStyle = boxColor;
	ctx.fillRect(newDimension(initGameWidth/4*Number + (4 - game.getAmountOfPlayers()) * initGameWidth/8 - initGameWidth/8 - initGameWidth/16/2*3),newDimension(initGameHeight/2),newDimension(initGameWidth/8/2*3),newDimension(initGameHeight/4));
	ctx.strokeStyle = lineColor;
	ctx.lineWidth = newDimension(standardLineWidth);
	ctx.strokeRect(newDimension(initGameWidth/4*Number + (4 - game.getAmountOfPlayers()) * initGameWidth/8 - initGameWidth/8 - initGameWidth/16/2*3),newDimension(initGameHeight/2),newDimension(initGameWidth/8/2*3),newDimension(initGameHeight/4));

	ctx.fillStyle = "#000000";
	ctx.font= newDimension(70) + "px " + font;
	drawTextCentered(thisPlayer.username,newDimension(initGameWidth/4*Number + (4 - game.getAmountOfPlayers()) * initGameWidth/8 - initGameWidth/8),newDimension(initGameHeight/2 + 80));


	ctx.font = newDimension(100) + "px " + font;
	drawTextCentered(showScore + " / " + game.maxScore,newDimension(initGameWidth/4*Number + (4 - game.getAmountOfPlayers()) * initGameWidth/8 - initGameWidth/8),newDimension(initGameHeight/2 + 250), newDimension(initGameWidth/8/2*3 - 10));


	ctx.font = newDimension(70) + "px " + font;

	ctx.drawImage(coinimg,newDimension(initGameWidth/4*Number + (4 - game.getAmountOfPlayers()) * initGameWidth/8 - initGameWidth/8 - initGameWidth/16/2*3 + 35),newDimension(initGameHeight/2 + 300),newDimension(70),newDimension(70));

	ctx.fillText(coinDisplayer,newDimension(initGameWidth/4*Number + (4 - game.getAmountOfPlayers()) * initGameWidth/8 - initGameWidth/8 - initGameWidth/16/2*3 + 120),newDimension(initGameHeight/2 + 370));

	ctx.drawImage(rankingimg,newDimension(initGameWidth/4*Number + (4 - game.getAmountOfPlayers()) * initGameWidth/8 - initGameWidth/8 - initGameWidth/16/2*3 + 35),newDimension(initGameHeight/2 + 390),newDimension(70),newDimension(70));

	ctx.fillText(rankingDisplayer,newDimension(initGameWidth/4*Number + (4 - game.getAmountOfPlayers()) * initGameWidth/8 - initGameWidth/8 - initGameWidth/16/2*3 + 120),newDimension(initGameHeight/2 + 460));


}


function valueAnimation(from,to,duration,startTime)
{
	this.from = from;
	this.to = to;
	this.duration = duration;
	if(!startTime)
	{
		startTime = host.now();
	}
	this.startTime = startTime;
}

valueAnimation.prototype.getValue = function(now)
{
	if(!now)
	{
		now = host.now();
	}
	if(this.to > this.from)
	{
		return Math.round(Math.min(this.from + (this.to-this.from)/this.duration*(now - this.startTime),this.to));
	}
	return Math.round(Math.max(this.from + (this.to-this.from)/this.duration*(now - this.startTime),this.to));
}

function trashcan(x,y)
{
	this.x = x;
	this.y = y;
	this.width = 198;
	this.height = 256 + 128;
	this.displayX = 0;
	this.displayY = 0;
	this.displayWidth = 0;
	this.displayHeight = 0;
	this.sprites = [];
	this.spriteCount = [];
	this.currentSprite = "open";
	this.previousTickSprite = this.currentSprite;
	this.holdingUsername = null;
	this.currentFrame = 1;
	this.trashcanClosedFrames = 0;
	this.starswidth = 238;
	this.starsheight = 80;

	this.updateDimensions = function ()
	{
		this.displayX = newDimension(this.x,1);
		this.displayY = newDimension(this.y,1);
		this.displayWidth = newDimension(this.width,1);
		this.displayHeight = newDimension(this.height,1);

		this.starsDisplayX = newDimension(this.x - 19, 1);
		this.starsDisplayY = newDimension(this.y - 0, 1);
		this.starsDisplayWidth = newDimension(this.starswidth,1);
		this.starsDisplayHeight = newDimension(this.starsheight,1);
	},

	this.drawLid = function()
	{

	},
	this.draw = function()
	{
		this.updateDimensions();
		ctx.fillStyle = "#CDCDCD";
		if(this.currentSprite == "open" || this.currentSprite == "closed" || this.currentSprite == "hit_left" || this.currentSprite == "hit_right")
		{
			// Draw the sprite
			var sx = 0;
			var sy = 0;
			var swidth = this.sprites[this.currentSprite].width;
			var sheight = this.sprites[this.currentSprite].height;
			if(this.spriteCount[this.currentSprite])
			{
				swidth = swidth / this.spriteCount[this.currentSprite];
				sx = (this.currentFrame - 1) * swidth;
			}
			ctx.drawImage(this.sprites[this.currentSprite],sx,sy,swidth,sheight,this.displayX,this.displayY,this.displayWidth,this.displayHeight);

		}
		else
		{
			// Show a representation

			ctx.fillRect(this.displayX,this.displayY,this.displayWidth,this.displayHeight);
		}

		if(this.trashcanClosedFrames > 0 && this.trashcanClosedFrames < 6)
		{
			// Draw the sprite
			var frameNumber = this.trashcanClosedFrames;
			var sx = 0;
			var sy = 0;
			var swidth = this.sprites['stars'].width;
			var sheight = this.sprites['stars'].height;
			if(this.spriteCount['stars'])
			{
				swidth = swidth / this.spriteCount['stars'];
				sx = (frameNumber - 1) * swidth;
			}
			ctx.drawImage(this.sprites['stars'], sx, sy, swidth, sheight, this.starsDisplayX, this.starsDisplayY, this.starsDisplayWidth, this.starsDisplayHeight);
		}
	}
}

trashcan.prototype.setHolding = function(holdingUsername)
{
	if(holdingUsername)
	{
		this.holdingUsername = holdingUsername;
		return;
	}
	this.holdingUsername = null;
}

trashcan.prototype.setCurrentSprite = function(newCurrentSprite)
{
	if(newCurrentSprite == this.currentSprite)
	{
		// Sprite doesn't need to be updated
		return;
	}
	this.currentSprite = newCurrentSprite;
	this.currentFrame = 1;
}

trashcan.prototype.frameTick = function()
{
	this.currentFrame++;
	if(this.currentFrame > this.spriteCount[this.currentSprite])
	{
		this.currentFrame = 1;
	}
	if((this.previousTickSprite == 'open' && this.currentSprite == 'closed') || (this.currentSprite == 'closed' && this.trashcanClosedFrames > 0))
	{
		if(this.trashcanClosedFrames < 6)
		{
			this.trashcanClosedFrames++;
		}
	}
	else
	{
		this.trashcanClosedFrames = 0;
	}
	this.previousTickSprite = this.currentSprite;

}

trashcan.prototype.loadSprites = function(url)
{
	this.sprites['open'] = loadImage("sprites/" + url + "/open.png");
	this.sprites['closed'] = loadImage("sprites/" + url + "/closed.png");
	this.sprites['hit_left'] = loadImage("sprites/" + url + "/hit_left.png");
	//this.spriteCount['hit_left'] = 4;
	this.sprites['hit_right'] = loadImage("sprites/" + url + "/hit_right.png");
	//this.spriteCount['hit_right'] = 4;
	this.sprites['stars'] = loadImage("sprites/" + url + "/trashcan_stars.png");
	this.spriteCount['stars'] = 5;
	//this.spriteLoop['stars'] = false;
}

var starfases = [];
starfases[0] = [255,50,50];
starfases[1] = [50,255,50];
starfases[2] = [50,50,255];
starfases[3] = [255,255,50];
starfases[4] = [50,255,255];
starfases[5] = [255,50,255];

function generateRGBKs( img ) {
	// WORKER BOUNDARY (single documented seam): the rainbow star tint below
	// converts a canvas to an <Image> via `rendercanvas.toDataURL()` + `new
	// Image()`. A Webspace content worker cannot do that synchronously
	// (OffscreenCanvas.toDataURL is host-shimmed to 'OC:<id>' and `new Image()`
	// is unavailable), so a starred player would crash rendering. When the host
	// declares it cannot convert a canvas to an Image, skip tint generation and
	// return null; player.draw()'s `this.starred && this.starredSprites[...]`
	// guard then draws the untinted sprite. Cosmetic only. DOM hosts (flag
	// unset/true) are unaffected and stay pixel-identical.
	if (host && host.supportsCanvasToImage === false) {
		return null;
	}
	var w = img.width;
	if(w == 0)
	{
		console.error('FATAL: Width of '+img.src+' is 0!');
	}
	var h = img.height;
	var rgbks = [];

	var rendercanvas = host.createScratchCanvas(0,0);
	rendercanvas.width = w;
	rendercanvas.height = h;

	var renderctx = rendercanvas.getContext("2d");
	renderctx.drawImage( img, 0, 0 );

	console.log(img.src);
	var pixels = renderctx.getImageData( 0, 0, w, h ).data;
	console.log(img.src);

	// 4 is used to ask for 3 images: red, green, blue and
	// black in that order.
	for ( var rgbI = 0; rgbI < 4; rgbI++ ) {
		var rendercanvas = host.createScratchCanvas(0,0);
		rendercanvas.width  = w;
		rendercanvas.height = h;

		var renderctx = rendercanvas.getContext('2d');
		renderctx.drawImage( img, 0, 0 );
		var to = renderctx.getImageData( 0, 0, w, h );
		var toData = to.data;

		for (
				var i = 0, len = pixels.length;
				i < len;
				i += 4
		) {
			toData[i  ] = (rgbI === 0) ? pixels[i  ] : 0;
			toData[i+1] = (rgbI === 1) ? pixels[i+1] : 0;
			toData[i+2] = (rgbI === 2) ? pixels[i+2] : 0;
			toData[i+3] =                pixels[i+3]    ;
		}

		renderctx.putImageData( to, 0, 0 );

		// image is _slightly_ faster then canvas for this, so convert
		var imgComp = new Image();
		imgComp.src = rendercanvas.toDataURL();

		rgbks.push( imgComp );
	}

	return rgbks;
}

 function generateTintImage( img, rgbks, red, green, blue ) {
	var buff = host.createScratchCanvas(0,0);
	buff.width  = img.width;
	buff.height = img.height;

	var ctx  = buff.getContext("2d");

	ctx.globalAlpha = 1;
	ctx.globalCompositeOperation = 'copy';
	ctx.drawImage( rgbks[3], 0, 0 );

	ctx.globalCompositeOperation = 'lighter';
	if ( red > 0 ) {
		ctx.globalAlpha = red   / 255.0;
		ctx.drawImage( rgbks[0], 0, 0 );
	}
	if ( green > 0 ) {
		ctx.globalAlpha = green / 255.0;
		ctx.drawImage( rgbks[1], 0, 0 );
	}
	if ( blue > 0 ) {
		ctx.globalAlpha = blue  / 255.0;
		ctx.drawImage( rgbks[2], 0, 0 );
	}

	return buff;
}

function player(username,x,y)
{
	this.username = username;
	this.x = x;
	this.y = y;
	this.width = 128;
	this.height = 256;
	this.displayX = this.x;
	this.displayY = this.y;
	this.displayWidth = this.width;
	this.displayHeight = this.Height;
	this.sprites = [];
	this.spriteCount = [];
	this.spriteLoop = [];
	this.currentSprite = "walk_right";
	this.currentFrame = 1;
	this.updated = true;
	this.lives = 3;
	this.dead = false;
	this.intrashcan = false;
	this.invincibility = 0;
	this.close = false;
	this.starred = false;
	this.starfase = 0;
	this.closeAnimationNum = 0;
}

player.prototype.setCurrentSprite = function(newCurrentSprite)
{
	if(newCurrentSprite == this.currentSprite)
	{
		// Sprite doesn't need to be updated
		return;
	}
	this.currentSprite = newCurrentSprite;
	this.currentFrame = 1;
}

player.prototype.frameTick = function()
{
	this.currentFrame++;
	this.closeAnimationNum++;
	if(this.closeAnimationNum > 80)
	{
		this.closeAnimationNum = 0;
	}
	if(this.currentFrame > this.spriteCount[this.currentSprite])
	{
		this.currentFrame = 1;
	}
	if(!this.starred)
	{
		return;
	}
	this.starfase++;
	if(this.starfase >= starfases.length)
	{
		this.starfase = 0;
	}
}

player.prototype.loadSprites = function(url)
{
	this.sprites['walk_right'] = loadImage("sprites/" + url + "/walk_right.png");
	this.spriteCount['walk_right'] = 8;
	this.spriteLoop['walk_right'] = true;
	this.sprites['walk_left'] = loadImage("sprites/" + url + "/walk_left.png");;
	this.spriteCount['walk_left'] = 8;
	this.spriteLoop['walk_left'] = true;
	this.sprites['stand_right'] = loadImage("sprites/" + url + "/stand_right.png");
	this.sprites['stand_left'] = loadImage("sprites/" + url + "/stand_left.png");
	this.sprites['jump_right'] = loadImage("sprites/" + url + "/stand_right.png");
	this.sprites['jump_left'] = loadImage("sprites/" + url + "/stand_left.png");
	//this.sprites['hurt_right'] = loadImage("sprites/" + url + "/hurt_right.gif");
	//this.sprites['hurt_left'] = loadImage("sprites/" + url + "/hurt_left.gif");

	this.sprites['stand_down'] = loadImage("sprites/" + url + "/stand_down.png");
	this.sprites['win'] = loadImage("sprites/" + url + "/win.png");

	this.sprites['stunned'] = loadImage("sprites/" + url + "/stunned.png");


	this.starredSprites = [];
	for(var i in this.sprites)
	{
		console.log(i);
		this.starredSprites[i] = generateRGBKs(this.sprites[i]);
	}
}

player.prototype.updateDimensions = function ()
{
	this.displayX = newDimension(this.x,1);
	this.displayY = newDimension(this.y,1);
	this.displayWidth = newDimension(this.width,1);
	this.displayHeight = newDimension(this.height,1);
}

player.prototype.draw = function()
{
	if(this.close)
	{
		this.drawCloseBalloon();
	}
	if(this.invincibility % 2 != 0)
	{
		// Don't draw the sprite because of invincibility
		return;
	}
	this.updateDimensions();
	ctx.fillStyle = "#FF00FF";
	if(this.sprites[this.currentSprite])
	{
		var sx = 0;
		var sy = 0;
		var swidth = this.sprites[this.currentSprite].width;
		var sheight = this.sprites[this.currentSprite].height;
		if(this.spriteCount[this.currentSprite])
		{
			swidth = swidth / this.spriteCount[this.currentSprite];
			sx = (this.currentFrame - 1) * swidth;
		}
		if(this.starred && this.starredSprites[this.currentSprite])
		{
			var tintImg = generateTintImage( this.sprites[this.currentSprite], this.starredSprites[this.currentSprite], starfases[this.starfase][0], starfases[this.starfase][1], starfases[this.starfase][2] );
			ctx.drawImage(tintImg,sx,sy,swidth,sheight,this.displayX,this.displayY,this.displayWidth,this.displayHeight);
		}
		else
		{
			ctx.drawImage(this.sprites[this.currentSprite],sx,sy,swidth,sheight,this.displayX,this.displayY,this.displayWidth,this.displayHeight);
		}
	}
	else
	{
		ctx.fillRect(this.displayX,this.displayY,this.displayWidth,this.displayHeight);
	}
}

player.prototype.drawCloseBalloon = function()
{
	ctx.fillStyle = "#FFFFFF";
	ctx.strokeStyle = "#000000";

	// Draw the balloon
	ctx.beginPath();
	ctx.moveTo(newDimension(this.x - 40,1),newDimension(this.y - 90,1));
	ctx.lineTo(newDimension(this.x + this.width + 40,1),newDimension(this.y - 90,1));
	ctx.lineTo(newDimension(this.x + this.width + 40,1),newDimension(this.y - 30,1));
	ctx.lineTo(newDimension(this.x + this.width - 30,1),newDimension(this.y - 30,1));
	ctx.lineTo(newDimension(this.x + this.width/2,1),newDimension(this.y - 5,1));
	ctx.lineTo(newDimension(this.x + 30,1),newDimension(this.y - 30,1));
	ctx.lineTo(newDimension(this.x - 40,1),newDimension(this.y - 30,1));
	ctx.fill();
	ctx.stroke();

	ctx.fillStyle = "#000000";
	ctx.font= newDimension(50,1) + "px " + font;
	var drawString = this.getCloseString();
	for(var i = 0; i < drawString.length; i++)
	{
		ctx.fillText(drawString[i],newDimension(this.x - 30 + (i - 1) * 30,1),newDimension(this.y - 45,1));
	}
}

player.prototype.getCloseString = function()
{
	var str = [' ','C','L','O','S','E','!',' '];
	var newstr = [' ',' ',' ',' ',' ',' ',' ',' '];
	var animNum = Math.floor(this.closeAnimationNum / 4);
	if(animNum < str.length)
	{
		newstr[animNum] = str[animNum];
		return newstr;
	}
	return str;
}


function enemy(identifier,x,y)
{
	this.identifier = identifier;
	this.x = x;
	this.y = y;
	this.width = 128;
	this.height = 128;
	this.displayX = this.x;
	this.displayY = this.y;
	this.displayWidth = this.width;
	this.displayHeight = this.Height;
	this.angle = 0;
	this.sprites = [];
	this.spriteCount = [];
	this.spriteLoop = [];
	this.currentSprite = "walk_right";
	this.currentFrame = 1;
	this.updated = true;
}

enemy.prototype.setCurrentSprite = function(newCurrentSprite)
{
	if(newCurrentSprite == this.currentSprite)
	{
		// Sprite doesn't need to be updated
		return;
	}
	this.currentSprite = newCurrentSprite;
	this.currentFrame = 1;
}

enemy.prototype.frameTick = function()
{
	this.currentFrame++;
	if(this.currentFrame > this.spriteCount[this.currentSprite])
	{
		this.currentFrame = 1;
	}
}

enemy.prototype.loadSprites = function(url)
{
	this.sprites['walk_right'] = loadImage("sprites/" + url + "/walk_right.png");
	if(url == 'banana')
	{
		this.spriteCount['walk_right'] = 4;
		this.spriteLoop['walk_right'] = false;
	}
	this.sprites['walk_left'] = loadImage("sprites/" + url + "/walk_left.png");
	if(url == 'banana')
	{
		this.spriteCount['walk_left'] = 4;
		this.spriteLoop['walk_left'] = true;
	}

	this.sprites['stand_right'] = loadImage("sprites/" + url + "/stand_right.png");
	this.sprites['stand_left'] = loadImage("sprites/" + url + "/stand_left.png");
	this.sprites['stunned'] = loadImage("sprites/" + url + "/stunned.png");
}

enemy.prototype.updateDimensions = function ()
{
	this.displayX = newDimension(this.x,1);
	this.displayY = newDimension(this.y,1);
	this.displayWidth = newDimension(this.width,1);
	this.displayHeight = newDimension(this.height,1);
}

enemy.prototype.draw = function()
{
	this.updateDimensions();
	ctx.fillStyle = "#00CCC0";
	var sx = 0;
	var sy = 0;
	ctx.fillStyle = "#000000";
	if(this.currentSprite == 'stunned')
	{
		ctx.fillStyle = "yellow";
	}
	var angleInRadians = this.angle * 0.0174532925;
	var x = this.displayX + this.displayWidth/2;
	var y = this.displayY + this.displayHeight/2;
	ctx.translate(x, y);
	ctx.rotate(angleInRadians);
	if(this.sprites[this.currentSprite])
	{
		var swidth = this.sprites[this.currentSprite].width;
		var sheight = this.sprites[this.currentSprite].height;
		if(this.spriteCount[this.currentSprite])
		{
			swidth = swidth / this.spriteCount[this.currentSprite];
			sx = (this.currentFrame - 1) * swidth;
		}
		ctx.drawImage(this.sprites[this.currentSprite],sx,sy,swidth,sheight,-this.displayWidth/2,-this.displayHeight/2,this.displayWidth,this.displayHeight);
	}
	else
	{
		ctx.fillRect(-this.displayWidth/2,-this.displayHeight/2,this.displayWidth,this.displayHeight);
	}
	// context.drawImage(image, -width / 2, -height / 2, width, height);
	// ctx.fillRect(-this.displayWidth/2,-this.displayHeight/2,this.displayWidth,this.displayHeight);
	ctx.rotate(-angleInRadians);
	ctx.translate(-x, -y);


	// ctx.fillRect(this.displayX,this.displayY,this.displayWidth,this.displayHeight);

	//ctx.drawImage(this.sprites[this.currentSprite],sx,sy,swidth,sheight,this.displayX,this.displayY,this.displayWidth,this.displayHeight);
}

function item(identifier,x,y)
{
	this.identifier = identifier;
	this.x = x;
	this.y = y;
	this.width = 128;
	this.height = 128;
	this.displayX = this.x;
	this.displayY = this.y;
	this.displayWidth = this.width;
	this.displayHeight = this.Height;
	this.angle = 0;
	this.intrashcan = false;
	this.sprites = [];
	this.spriteCount = [];
	this.spriteLoop = [];
	this.currentSprite = "normal";
	this.currentFrame = 1;
	this.disappearing = 0;
	this.updated = true;
}

item.prototype.setCurrentSprite = function(newCurrentSprite)
{
	if(newCurrentSprite == this.currentSprite)
	{
		// Sprite doesn't need to be updated
		return;
	}
	this.currentSprite = newCurrentSprite;
	this.currentFrame = 1;
}

item.prototype.frameTick = function()
{
	this.currentFrame++;
	if(this.currentFrame > this.spriteCount[this.currentSprite] && this.spriteLoop[this.currentSprite])
	{
		this.currentFrame = 1;
	}
	else if(this.currentFrame > this.spriteCount[this.currentSprite])
	{
		this.currentFrame--;
	}
}

item.prototype.loadSprites = function(url)
{
	this.sprites['normal'] = loadImage("sprites/" + url + "/normal.png");

	if(url == 'coin')
	{
		this.sprites['gain'] = loadImage("sprites/" + url + "/gain.png");
		this.spriteCount['gain'] = 4;
		this.spriteLoop['gain'] = false;
	}
}

item.prototype.updateDimensions = function ()
{
	this.displayX = newDimension(this.x,1);
	this.displayY = newDimension(this.y,1);
	this.displayWidth = newDimension(this.width,1);
	this.displayHeight = newDimension(this.height,1);
}

item.prototype.draw = function()
{
	if(this.disappearing % 2 != 0)
	{
		// Don't display the sprite
		return;
	}

	this.updateDimensions();
	ctx.fillStyle = "#00CCC0";
	if(this.sprites[this.currentSprite])
	{
		var sx = 0;
		var sy = 0;
		var swidth = this.sprites[this.currentSprite].width;
		var sheight = this.sprites[this.currentSprite].height;
		if(this.spriteCount[this.currentSprite])
		{
			swidth = swidth / this.spriteCount[this.currentSprite];
			sx = (this.currentFrame - 1) * swidth;
		}
	}
	ctx.fillStyle = "#000000";
	var angleInRadians = this.angle * 0.0174532925;
	var x = this.displayX + this.displayWidth/2;
	var y = this.displayY + this.displayHeight/2;
	ctx.translate(x, y);
	ctx.rotate(angleInRadians);
	if(this.sprites[this.currentSprite])
	{
		ctx.drawImage(this.sprites[this.currentSprite],sx,sy,swidth,sheight,-this.displayWidth/2,-this.displayHeight/2,this.displayWidth,this.displayHeight);
	}
	else
	{
		ctx.fillStyle = "#000000";
		ctx.fillRect(-this.displayWidth/2,-this.displayHeight/2,this.displayWidth,this.displayHeight);
	}
	ctx.rotate(-angleInRadians);
	ctx.translate(-x, -y);

	// ctx.drawImage(this.sprites[this.currentSprite],sx,sy,swidth,sheight,this.displayX,this.displayY,this.displayWidth,this.displayHeight);


}

function floor(x,y,width)
{
	this.x = x;
	this.y = y;
	this.width = width;
	this.height = 64;
	this.displayX = this.x;
	this.displayY = this.y;
	this.displayWidth = this.width;
	this.displayHeight = this.Height;
	this.hitWidth = 150;
	this.hitpoints = [];
	this.sprites = [];
	this.sprites['middle'] = loadImage("sprites/bar/middle.png");
	this.sprites['left'] = loadImage("sprites/bar/left.png");
	this.sprites['right'] = loadImage("sprites/bar/right.png");
	this.sprites['hit'] = loadImage("sprites/bar/hit.png");
	this.patterns = [];
	this.checkWidth = 0;
	this.checkNum = 0;
}

floor.prototype.updateDimensions = function ()
{
	this.displayX = newDimension(this.x,1);
	this.displayY = newDimension(this.y,1);
	this.displayWidth = newDimension(this.width,1);
	this.displayHeight = newDimension(this.height,1);
}

floor.prototype.updatePatterns = function()
{
	//console.log('update patterns ' +gameWidth);
	//this.checkWidth = gameWidth;
	//this.checkNum++;
	var patternSize = newDimension(64,1);
	var patternCanvas = host.createScratchCanvas(0,0);
	patternCanvas.width = patternSize;
	patternCanvas.height = patternSize;
	var patternCtx = patternCanvas.getContext("2d");
	patternCtx.drawImage(this.sprites['middle'], 0, 0, patternSize, patternSize);

	this.patterns['normal'] = ctx.createPattern(patternCanvas, 'repeat-x');
}

floor.prototype.draw = function()
{
	this.updateDimensions();
	ctx.fillStyle = "#00FF00";
	var frompoint = 0;
	var topoint = this.width;
	var j = 1;

	this.updatePatterns();

	var drawstart = true;
	var drawend = true;
	for(var i in this.hitpoints)
	{
		j++;
		topoint = i - 64 - (this.hitWidth / 2);

		if(topoint >= 0 && topoint <= this.width && topoint >= frompoint)
		{
			//console.log('topoint: ' + topoint + '. frompoint '+frompoint+'. x: '+this.x);
			ctx.fillStyle = "#00FF00";
			ctx.fillStyle = this.patterns['normal'];
			var offset_x = newDimension(this.x,1);
			var offset_y = newDimension(this.y,1);
			ctx.translate(offset_x, offset_y);
			ctx.fillRect(newDimension(frompoint,1),0,newDimension(topoint - frompoint,1),newDimension(this.height,1));
			ctx.translate(-offset_x, -offset_y);

		}
		if(topoint >= 0 && topoint + this.hitWidth <= this.width && topoint >= frompoint)
		{
			ctx.fillStyle = "#FF0000";
			ctx.drawImage(this.sprites['hit'],newDimension(this.x + topoint,1) - 1,newDimension(this.y - this.height,1),newDimension(this.hitWidth,1) + 2,newDimension(this.height * 2,1));
			frompoint = topoint + this.hitWidth;
		}
		else if(topoint < 0 && topoint + this.hitWidth <= this.width)
		{
			drawstart = false;
			var sx = -topoint/this.hitWidth * this.sprites['hit'].width;
			var sy = 0;
			var swidth = (this.hitWidth + topoint)/this.hitWidth * this.sprites['hit'].width;
			var sheight = this.sprites['hit'].height;

			ctx.drawImage(this.sprites['hit'],sx,sy,swidth,sheight, newDimension(this.x,1), newDimension(this.y - this.height,1), newDimension(this.hitWidth + topoint,1) + 1, newDimension(this.height * 2,1));
			frompoint = topoint + this.hitWidth;
		}
		else if(topoint > 0 && topoint + this.hitWidth > this.width)
		{
			drawend = false;
			var sx = 0;
			var sy = 0;
			var swidth = (this.width - topoint)/this.hitWidth * this.sprites['hit'].width;
			var sheight = this.sprites['hit'].height;

			ctx.drawImage(this.sprites['hit'],sx,sy,swidth,sheight, newDimension(this.x + topoint,1) - 1, newDimension(this.y - this.height,1), newDimension(this.width - topoint,1) + 1, newDimension(this.height * 2,1));
			frompoint = topoint + this.hitWidth;
		}

	}
	if(frompoint <= this.width)
	{
		topoint = this.width;
		ctx.fillStyle = "#00FF00";
		ctx.fillStyle = this.patterns['normal'];
		//console.log(this.patterns['normal']);
		var offset_x = newDimension(this.x,1);
		var offset_y = newDimension(this.y,1);
		ctx.translate(offset_x, offset_y);
		ctx.fillRect(newDimension(frompoint,1),0,newDimension(topoint - frompoint,1),newDimension(this.height,1));
		ctx.translate(-offset_x, -offset_y);
	}

	if(drawstart && this.x >= 0)
	{
		ctx.drawImage(this.sprites['left'],newDimension(this.x,1),newDimension(this.y,1),newDimension(4,1),newDimension(this.height,1));
	}
	if(drawend && this.x < game.level.levelWidth)
	{
		ctx.drawImage(this.sprites['right'],newDimension(this.x + this.width - 4,1),newDimension(this.y,1),newDimension(4,1),newDimension(this.height,1));
	}
}

floor.prototype.frameTick = function()
{
	var splicePoints = [];
	for(var i in this.hitpoints)
	{
		this.hitpoints[i]--;
		if(this.hitpoints[i] <= 0)
		{
			this.hitpoints.splice(i,1);
		}
	}
}

floor.prototype.hit = function(x)
{
	// console.log('hit at '+x);
	x += 64;
	var margin = 80;
	if(x < margin)
	{
		//x = margin;
	}
	if(x > this.width - margin)
	{
		//x = this.width - margin;
	}
	this.hitpoints[x] = 5;
}

// --- frame population + dispatch -------------------------------------------

/**
 * Binds the host and refreshes the view-model + canvas sizing from the current
 * mirror frame. This is the `draw()` populate step (game.html lines ~1502-1530)
 * with substitution 7 applied, WITHOUT drawing. Both `renderFrame` and the
 * input module call this so they observe an identical, current game model.
 *
 * @param {import('./webspace/render-host.mjs').RenderHost} activeHost
 */
export function syncModel(activeHost) {
	host = activeHost;
	ctx = host.ctx;
	if (startTime === null) {
		startTime = host.now();
	}
	// game.html seeds `uname` from the logged-in identity; here that is
	// host.localName. It is then overwritten by the frame below, verbatim.
	if (uname === null) {
		uname = host.localName;
	}
	// coinimg / rankingimg are set once by resources.js setLoadedImages(); the
	// host preloads them, so these are cache lookups.
	coinimg = host.getImage('sprites/coin/normal.png');
	rankingimg = host.getImage('sprites/ranking/normal.png');
	// game.html setLoadedImages(): winbinimg[1..3] = 1st/2nd/3rd place bins.
	winbinimg = [];
	winbinimg[1] = host.getImage('sprites/trashcan/1st.png');
	winbinimg[2] = host.getImage('sprites/trashcan/2nd.png');
	winbinimg[3] = host.getImage('sprites/trashcan/3rd.png');

	var mirrorFrame = host.getMirrorFrame();
	if(mirrorFrame)
	{
		game.state = mirrorFrame.presentationPhase;
		game.round = mirrorFrame.round;
		game.gameStarting = mirrorFrame.gameStarting;
		game.gameStarts = mirrorFrame.gameStarts;
		game.getready = mirrorFrame.getready;
		game.level = mirrorFrame.level;
		game.players = mirrorFrame.players;
		game.selectablePlayers = mirrorFrame.selectablePlayers;
		game.scoreState = mirrorFrame.scoreState;
		game.won = mirrorFrame.won;
		game.gameEnd = mirrorFrame.gameEnd;
		game.maxScore = mirrorFrame.maxScore;
		uname = mirrorFrame.localParticipantName;
	}

	updateScreenSizes();
}

/**
 * The `draw()` dispatcher (game.html lines ~1502-1642) for all screens
 * (loading / lobby / playerselection / game / score). Page-chrome DOM writes
 * (gametd/sidebar/on-screen buttons), the DOM canvas-element resize, the mobile
 * button setup and the requestAnimationFrame self-schedule were REMOVED (the
 * host owns the surface and the render loop). Sound/music transitions and the
 * level scratch buffer are routed through the host. Everything else -- the
 * updateSizes gate, the game state-entry reset and the drawGame/drawScore
 * dispatch -- is game.html's draw() body verbatim.
 *
 * @param {import('./webspace/render-host.mjs').RenderHost} activeHost
 * @param {number} timestamp host.now()-style ms timestamp for this frame
 */
export function renderFrame(activeHost, timestamp) {
	// game.html: capture the previous size before updateScreenSizes() so the
	// updateSizes gate below can rebuild the level scratch canvas on resize.
	var savedGameWidth = gameWidth;
	var savedGameHeight = gameHeight;
	var __sync0 = rfNow();
	syncModel(activeHost); // binds host, populates the model, runs updateScreenSizes()
	renderProfile.syncMs = rfNow() - __sync0;
	renderProfile.phase = game.state;
	var updateSizes = (gameWidth != savedGameWidth || gameHeight != savedGameHeight);

	if(game.state == 'loading')
	{
		drawLoading();
	}
	else if(game.state == 'lobby')
	{
		drawLobby(timestamp);
		if(lastState != 'lobby')
		{
			playSound('lobbyMusic');
		}
	}
	else if(game.state == 'playerselection')
	{
		drawPlayerSelection(timestamp);
		if(lastState != 'playerselection')
		{
			playSound('playerselectionMusic');
		}
	}
	else if(game.state == 'score')
	{
		drawScore(timestamp);
	}
	else if(game.state == 'game')
	{
		if(lastState != 'game')
		{
			// The game starts for us now
			players = [];
			enemies = [];
			trashcans = [];
			items = [];
			floors = [];

			// (game.html reserved on-screen buttons for mobile here; that is
			// page chrome and has been removed.)

			for(var i in game.level.floors)
			{
				var f = new floor(game.level.floors[i].x,game.level.floors[i].y,game.level.floors[i].width);
				floors.push(f);
			}
			playSound('gameMusic');
			tempCanvas = host.createScratchCanvas(0,0);
			drawLevelCanvasWidth = newDimension(game.level.levelWidth + 128,1);
			drawLevelCanvasHeight = newDimension(game.level.levelHeight,1);
			tempCanvas.width = drawLevelCanvasWidth;
			tempCanvas.height = drawLevelCanvasHeight;
			tempctx = tempCanvas.getContext("2d");
		}
		if(updateSizes)
		{
			drawLevelCanvasWidth = newDimension(game.level.levelWidth + 128,1);
			drawLevelCanvasHeight = newDimension(game.level.levelHeight,1);
			tempCanvas.width = drawLevelCanvasWidth;
			tempCanvas.height = drawLevelCanvasHeight;
		}
		drawGame(timestamp, host.getMirrorFrame());
	}

	if(game.state != 'game' && lastState == 'game')
	{
		stopSound('gameMusic');
	}

	if(game.state != 'lobby' && lastState == 'lobby')
	{
		stopSound('lobbyMusic');
	}

	if(game.state != 'playerselection' && lastState == 'playerselection')
	{
		stopSound('playerselectionMusic');
	}

	lastState = game.state;
}
