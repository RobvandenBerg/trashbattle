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

// game.html globals set once by resources.js `setLoadedImages()`.
let coinimg = null;
let rankingimg = null;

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
		keyDownSend: function (keyAction) {
			if(window.trashBattleLocalInputController) {
				window.trashBattleLocalInputController.keyDown(keyAction);
			}
		},
		keyUpSend: function (keyAction) {
			if(window.trashBattleLocalInputController) {
				window.trashBattleLocalInputController.keyUp(keyAction);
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
 * The `draw()` dispatcher (game.html lines ~1502-1642), reduced to the M1
 * screens (loading / lobby / playerselection). Page-chrome DOM writes,
 * canvas-element resizing and the requestAnimationFrame self-schedule were
 * REMOVED (the host owns the surface and the render loop). Music transitions
 * are routed through the host. The score/game branches are intentionally left
 * as marked TODOs so later milestones slot in without reshaping the seam.
 *
 * @param {import('./webspace/render-host.mjs').RenderHost} activeHost
 * @param {number} timestamp host.now()-style ms timestamp for this frame
 */
export function renderFrame(activeHost, timestamp) {
	syncModel(activeHost);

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
	// TODO(milestone 2+): game.state == 'score' -> drawScore(timestamp)
	// TODO(milestone 2+): game.state == 'game'  -> drawGame(timestamp, frame)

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
