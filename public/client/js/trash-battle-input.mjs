/**
 * trash-battle-input.mjs
 *
 * The SHARED lobby + character-select input hit-testing for Milestone 1,
 * COPIED VERBATIM from `public/client/game.html` (the input block, lines
 * ~2553-2960: handleKey, lobbySlotAt, canvasPointerMove, canvasPointerActivate,
 * inBox and the joinGame/leaveGame/claimGameSlot helpers).
 *
 * The hit-test MATH is byte-for-byte identical to game.html so a pointer lands
 * on exactly the same slot / character box that the renderer drew. Only the
 * enumerated boundary references changed (see render-host.mjs):
 *
 *   3. `document.activeElement` / `document.body.focus()` chat-focus guards
 *      and `c.style.cursor` writes -> removed / routed to optional
 *      `host.setCursor`. They are page chrome, not game-canvas logic.
 *   7. `uname` comes from the shared model; the mirror frame is read via
 *      `host.getMirrorFrame()` (through `syncModel`).
 *   8. Exposed as `pointerActivate(host,x,y)`, `pointerMove(host,x,y)`,
 *      `handleKey(host,keyFunction,releasing)` where x,y are canvas pixel
 *      coordinates (0..canvasWidth/Height).
 *      `window.trashBattleSetLocalClaimSlot` -> `host.setLocalClaimSlot`,
 *      `window.trashBattleSetLocalCharacterChoice` -> `host.setLocalCharacter`,
 *      `window.trashBattleRequestLocalStart` -> `host.requestStart`.
 *
 * The renderer and this module share ONE view-model instance and the exact
 * same `newDimension()` scaling, imported from trash-battle-render.mjs, so the
 * boxes tested here are the boxes drawn there.
 */

import {
	game,
	newDimension,
	inBox,
	syncModel,
	registerLeaveGame,
} from './trash-battle-render.mjs';
import { initGameWidth, initGameHeight } from './webspace/render-host.mjs';

// The live `uname` / `userjoined` bindings exported by the render module. These
// are live ES bindings, so they reflect whatever the last renderFrame/syncModel
// produced. `userjoined` is (as in game.html) set by drawLobby(); it is fresh
// so long as the host renders before dispatching input, which it does.
import * as model from './trash-battle-render.mjs';

/** @type {import('./webspace/render-host.mjs').RenderHost|null} */
let host = null;

// game.html `var localClaimedSlot = null;`
let localClaimedSlot = null;

// game.html `var keys = [];`
const keys = [];

// Substitution 3: cursor feedback is optional (no cursor element in a worker).
function setCursor(style) {
	if (host && typeof host.setCursor === 'function') {
		host.setCursor(style);
	}
}

// =========================================================================
// COPIED VERBATIM from game.html. Only boundary references differ.
// =========================================================================

// game.html joinGame() — `window.trashBattleSetLocalClaimSlot` guard replaced
// by the host contract (setLocalClaimSlot is always present).
function joinGame() {
	var occupied = {};
	for(var i in game.getPlayers()) {
		occupied[game.getPlayers()[i].slot] = true;
	}
	for(var slot = 0; slot < game.getMaxPlayers(); slot++) {
		if(!occupied[slot]) {
			claimGameSlot(slot);
			return;
		}
	}
}

function leaveGame() {
	localClaimedSlot = null;
	host.setLocalClaimSlot(null);
}

function claimGameSlot(slot) {
	localClaimedSlot = slot;
	host.setLocalClaimSlot(slot);
}

// Let the renderer's verbatim `lobbyClickAction = leaveGame;` resolve to this
// instance.
registerLeaveGame(leaveGame);

/**
 * game.html handleKey(keyFunction,releasing). The two leading
 * `document.activeElement` chat-focus guards were REMOVED (page chrome). All
 * lobby/select intent routes through the host.
 *
 * @param {import('./webspace/render-host.mjs').RenderHost} activeHost
 * @param {string} keyFunction one of enter/left/up/right/down/spacebar
 * @param {boolean} [releasing]
 */
export function handleKey(activeHost,keyFunction,releasing)
{
	host = activeHost;
	syncModel(activeHost);
	var uname = model.uname;

	if(game.state == "lobby")
	{
		if(keyFunction == 'up')
		{
			joinGame();
		}
		if(keyFunction == 'down')
		{
			leaveGame();
		}
		if(keyFunction == 'enter' && model.userjoined && game.getAmountOfPlayers() >= 2 && !game.getStarting())
		{
		}
	}
	if(game.state == "playerselection" && game.isParticipant(uname))
	{
		var x = 1;
		var y = 1;
		var cols = 0;
		var rows = 0;
		var characterTaken = false;
		var characterChosen = false;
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
			for(var i in selectable.hoveringUsers)
			{
				if(selectable.hoveringUsers[i][0] == uname)
				{
					x = selectable.x;
					y = selectable.y;
					if(selectable.selectedUser)
					{
						characterTaken = true;
					}
				}
			}
			if(selectable.selectedUser && selectable.selectedUser[0] == uname)
			{
				characterChosen = true;
			}
		}
		var sendRequest = false;
		if(keyFunction == 'left' && x > 1 && !characterChosen)
		{
			x--;
			sendRequest = true;
		}
		if(keyFunction == 'right' && x < cols && !characterChosen)
		{
			x++;
			sendRequest = true;
		}
		if(keyFunction == 'up' && y > 1 && !characterChosen)
		{
			y--;
			sendRequest = true;
		}
		if(keyFunction == 'down' && y < rows && !characterChosen)
		{
			y++;
			sendRequest = true;
		}
		if(keyFunction == 'enter' && !characterTaken && !characterChosen)
		{
			var choice = (y - 1) * cols + (x - 1);
			host.setLocalCharacter(choice);
		}
		if(keyFunction == 'enter' && characterChosen)
		{
		}
		if(sendRequest)
		{
		}
	}
	if(game.state == 'game' && game.isParticipant(uname))
	{
		var gameFunc = null;
		if(keyFunction == 'left' || keyFunction == 'right')
		{
			gameFunc = keyFunction;
		}
		if(keyFunction == 'up')
		{
			gameFunc = 'jump';
		}
		if(keyFunction == 'spacebar')
		{
			gameFunc = 'hold';
		}
		if(!keyFunction)
		{
			return;
		}
		if(releasing)
		{
			// The user is releasing this button
			game.keyUpSend(gameFunc);
		}
		else
		{
			// The user is pressing this button
			game.keyDownSend(gameFunc);
		}
	}
}

// game.html `function lobbySlotAt(x,y)` — VERBATIM.
function lobbySlotAt(x,y)
{
	for(var Number = 1; Number <= game.getMaxPlayers(); Number++)
	{
		var box = [
			newDimension(initGameWidth/4*Number + (4 - game.getMaxPlayers()) * initGameWidth/8 - initGameWidth/8 - initGameWidth/16/2*3),
			newDimension(initGameHeight/2 - initGameHeight/4),
			newDimension(initGameWidth/8/2*3),
			newDimension(initGameHeight/2)
		];
		if(inBox(x,y,box[0],box[1],box[2],box[3])) { return Number - 1; }
	}
	return null;
}

/**
 * game.html canvasPointerMove(x,y). `c.style.cursor` -> host.setCursor
 * (optional). @param {import('./webspace/render-host.mjs').RenderHost} activeHost
 */
export function pointerMove(activeHost,x,y)
{
	host = activeHost;
	syncModel(activeHost);
	var uname = model.uname;

	if(game.state == 'lobby')
	{
		var hoveredSlot = lobbySlotAt(x,y);
		var hoveredPlayer = hoveredSlot === null ? null : game.getPlayer(hoveredSlot + 1);
		var isPointer = hoveredSlot !== null
			&& ((!hoveredPlayer && !game.isParticipant(uname))
				|| (hoveredPlayer && hoveredPlayer.username == uname));

		if(isPointer)
		{
			setCursor('pointer');
		}
		else
		{
			setCursor('auto');
		}
	}
	else if(game.state == 'playerselection')
	{
		var participating = game.isParticipant(uname);
		if(!participating)
		{
			return;
		}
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
		var isPointer = false;

		var userSelectedAlready = false;
		for(var i in selectablePlayers)
		{
			if(selectablePlayers[i].selectedUser && selectablePlayers[i].selectedUser[0] == uname)
			{
				// User already selected a character
				userSelectedAlready = true;
			}
		}

		for(var i in selectablePlayers)
		{
			var selectable = selectablePlayers[i];
			if(inBox(x,y,newDimension(initGameWidth/4*selectable.x + (4 - cols) * initGameWidth/8 - initGameWidth/8 - initGameWidth/16/2*3),newDimension(initGameHeight/4*selectable.y + (4 - rows) * initGameHeight/8 - initGameHeight/8 - initGameHeight/16/2*3),newDimension(initGameWidth/8/2*3),newDimension(initGameHeight/8/2*3)))
			{
				var alreadyHovering = false;
				for(var i in selectable.hoveringUsers)
				{
					var username = selectable.hoveringUsers[i][0];
					if(username == uname)
					{
						alreadyHovering = true;
					}
				}
				if(!alreadyHovering && !userSelectedAlready)
				{
				}
				if((!selectable.selectedUser && !userSelectedAlready) || (selectable.selectedUser && selectable.selectedUser[0] == uname))
				{
					isPointer = true;
				}
			}
		}

		if(isPointer)
		{
			setCursor('pointer');
		}
		else
		{
			setCursor('auto');
		}
	}
	else
	{
		setCursor('auto');
	}
}

/**
 * game.html canvasPointerActivate(x,y). Intent calls routed to the host.
 * @param {import('./webspace/render-host.mjs').RenderHost} activeHost
 */
export function pointerActivate(activeHost,x,y)
{
	host = activeHost;
	syncModel(activeHost);
	var uname = model.uname;

	if(game.state == 'lobby')
	{
		var selectedSlot = lobbySlotAt(x,y);
		var selectedPlayer = selectedSlot === null ? null : game.getPlayer(selectedSlot + 1);
		var ownsSelectedSlot = selectedSlot !== null
			&& (selectedSlot === localClaimedSlot
				|| (selectedPlayer && selectedPlayer.username == uname));
		if(ownsSelectedSlot) {
			leaveGame();
		}
		else if(selectedSlot !== null && !selectedPlayer) {
			claimGameSlot(selectedSlot);
		}
		if(game.getAmountOfPlayers() >= 2 && !game.getStarting() && model.userjoined)
		{
			if(inBox(x,y,newDimension(2730/2 - 300),newDimension(2048/6*5),newDimension(600),newDimension(200)))
			{
				host.requestStart();
			}
		}
	}
	if(game.state == 'playerselection')
	{
		var participating = game.isParticipant(uname);
		if(!participating)
		{
			return;
		}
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
		var isPointer = false;


		for(var i in selectablePlayers)
		{
			var selectable = selectablePlayers[i];
			if(inBox(x,y,newDimension(initGameWidth/4*selectable.x + (4 - cols) * initGameWidth/8 - initGameWidth/8 - initGameWidth/16/2*3),newDimension(initGameHeight/4*selectable.y + (4 - rows) * initGameHeight/8 - initGameHeight/8 - initGameHeight/16/2*3),newDimension(initGameWidth/8/2*3),newDimension(initGameHeight/8/2*3)))
			{
				if(selectable.selectedUser && selectable.selectedUser[0] == uname)
				{
					// Unselect this character
				}
				else if(participating)
				{
					// Select this character
					host.setLocalCharacter(Number(i));
				}
				isPointer = true;
			}
		}
	}
}

/**
 * Pure keyCode -> keyFunction map lifted from game.html's KeyDownCheck /
 * KeyUpCheck. The DOM KeyboardEvent parsing (event.keyCode/which,
 * preventDefault, the chat-message activeElement guard) is a host concern; a
 * host translates a raw key event into one of these keyFunction strings and
 * calls handleKey. Returns null for keys the game ignores.
 *
 * @param {number} keyId
 * @returns {(string|null)}
 */
export function keyFunctionForKeyCode(keyId) {
	switch(keyId)
	{
		case 13: return 'enter';
		case 37:
		case 65: return 'left';
		case 38:
		case 87: return 'up';
		case 39:
		case 68: return 'right';
		case 40:
		case 83: return 'down';
		case 32: return 'spacebar';
	}
	return null;
}
