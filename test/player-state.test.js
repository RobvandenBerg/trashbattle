'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const moduleUrl = pathToFileURL(path.resolve(__dirname, '../js/player-state.js')).href;

function makeWorld() {
  return {
    phaseTick: 40,
    lastDeathTick: null,
    width: 2730,
    height: 2048,
    settings: { maxCoins: 10 },
    floors: [{ x: -128, y: 1984, width: 3000 }],
    playerSpawns: {
      0: { x: 500, y: 1728, direction: 'right' },
      1: { x: 2102, y: 1728, direction: 'left' },
    },
    players: {},
    enemies: {},
    items: {},
  };
}

test('plain player functions receive explicit state and preserve characterized transitions', async () => {
  const playerState = await import(moduleUrl);
  const world = makeWorld();
  const first = playerState.createPlayerState({ slot: 0, username: 'first' });
  const second = playerState.createPlayerState({ slot: 1, username: 'second' });
  world.players = { [first.id]: first, [second.id]: second };

  assert.equal(Object.getPrototypeOf(first), Object.prototype);
  assert.notEqual(first.input, second.input);
  playerState.preparePlayerForGame(first, world.playerSpawns[0], 3);
  assert.deepEqual(
    { x: first.x, y: first.y, direction: first.direction, lives: first.lives, sprite: first.sprite },
    { x: 500, y: 1728, direction: 'right', lives: 3, sprite: 'stand_right' },
  );

  first.input.right = true;
  playerState.updatePlayer(world, first);
  assert.deepEqual(
    { x: first.x, y: first.y, speedX: first.speedX, speedY: first.speedY, onFloor: first.onFloor },
    { x: 515, y: 1728, speedX: 15, speedY: 0, onFloor: true },
  );
  playerState.updatePlayer(world, first);
  assert.deepEqual({ x: first.x, speedX: first.speedX, sprite: first.sprite }, {
    x: 545, speedX: 30, sprite: 'walk_right',
  });

  first.input.right = false;
  first.input.jump = true;
  playerState.updatePlayer(world, first);
  assert.deepEqual({ x: first.x, y: first.y, speedX: first.speedX, speedY: first.speedY }, {
    x: 565, y: 1613, speedX: 20, speedY: -115,
  });
  playerState.updatePlayer(world, first);
  assert.equal(first.speedY, -104, 'held jump extends before gravity in the airborne update');

  second.stunned = 70;
  second.height = 128;
  first.input.hold = true;
  assert.equal(playerState.interactPlayers(world, first, second), 'pickup');
  assert.deepEqual(
    { holding: first.holding, holdingId: first.holdingId, held: second.beingHeld, holder: second.beingHeldId },
    { holding: true, holdingId: 'player:1', held: true, holder: 'player:0' },
  );
  assert.equal(playerState.dropPlayerEntity(world, first), true);
  assert.equal(first.holding, false);
  assert.equal(second.beingHeld, false);

  second.stunned = 70;
  second.height = 128;
  first.input.hold = true;
  playerState.interactPlayers(world, first, second);
  first.input.hold = false;
  first.direction = 'right';
  first.speedX = 20;
  first.speedY = -10;
  playerState.updatePlayer(world, first);
  assert.deepEqual(
    { holding: first.holding, x: second.x, speedX: second.speedX, speedY: second.speedY, kicked: second.kicked },
    { holding: false, x: first.lastX + first.width, speedX: 70, speedY: -20, kicked: 1 },
  );

  const ball = { x: first.x, width: 128, speedX: 0, speedY: 0, kicked: 0 };
  assert.equal(playerState.hitPlayerByBowlingBall(world, first, ball), 'kick');
  assert.deepEqual(
    { x: ball.x, speedX: ball.speedX, speedY: ball.speedY, kicked: ball.kicked },
    { x: first.x + first.width, speedX: first.speedX + 40, speedY: -40, kicked: 1 },
  );

  first.stunned = 0;
  first.height = first.standardHeight;
  first.invincibility = 0;
  first.starred = 0;
  first.direction = 'left';
  first.speedX = 0;
  const basketball = {
    x: first.x, width: 128, speedX: 20, speedY: 0, kicked: 0, direction: 'right',
  };
  playerState.hitPlayerByBasketball(world, first, basketball);
  assert.deepEqual(
    { ballX: basketball.x, ballSpeedX: basketball.speedX, playerSpeedX: first.speedX,
      playerSpeedY: first.speedY, stunned: first.stunned, height: first.height },
    { ballX: first.x - basketball.width, ballSpeedX: -30, playerSpeedX: -30,
      playerSpeedY: -40, stunned: 70, height: 128 },
  );

  first.coins = 10;
  first.intrashcan = true;
  assert.equal(playerState.canPlayerWin(world, first), true);
  playerState.winPlayer(world, first);
  assert.deepEqual(
    { totalScore: first.totalScore, prizeCoins: first.prizeCoins, sprite: first.sprite },
    { totalScore: 1, prizeCoins: 1, sprite: 'win' },
  );

  first.intrashcan = false;
  first.lives = 1;
  first.coins = 7;
  first.y = world.height + 1;
  playerState.screenEndWarpPlayer(world, first);
  assert.deepEqual(
    { lives: first.lives, coins: first.coins, dead: first.dead, lastDeathTick: world.lastDeathTick },
    { lives: 0, coins: 0, dead: true, lastDeathTick: 40 },
  );
});

test('player update preserves ledge underside and trashcan entry collision paths', async () => {
  const playerState = await import(moduleUrl);
  const level = {
    width: 2730,
    height: 2048,
    floors: {
      ledge: { id: 'ledge', x: 600, y: 960, width: 1000, height: 64 },
      ground: { id: 'ground', x: -128, y: 1984, width: 2858, height: 64 },
    },
    playerSpawns: { 0: { x: 500, y: 1728, direction: 'right' } },
  };
  const world = {
    ...makeWorld(),
    level,
    floors: Object.values(level.floors),
    trashcans: {},
    floorEffects: {},
  };
  const player = playerState.createPlayerState({
    id: 'player:collision',
    slot: 0,
    x: 800,
    y: 1040,
    speedY: -40,
  });
  world.players[player.id] = player;
  const floorHits = [];

  playerState.updatePlayer(world, player, player.input, {
    hitFloor(_world, floor, x, sourceId) {
      floorHits.push({ floorId: floor.id, x, sourceId });
    },
  });
  assert.deepEqual(
    { y: player.y, speedY: player.speedY, floating: player.floating, floorHits },
    {
      y: 1024,
      speedY: 0,
      floating: 5,
      floorHits: [{ floorId: 'ledge', x: 864, sourceId: player.id }],
    },
  );

  const trashcan = {
    id: 'trashcan:entry',
    x: 1266,
    y: 1600,
    width: 198,
    height: 408,
    inX: 1301,
    holding: false,
    holdingId: null,
    availableIn: 0,
    stayClosed: false,
    ejectCoins: 0,
  };
  world.trashcans[trashcan.id] = trashcan;
  Object.assign(player, {
    x: 1301,
    y: 1400,
    speedX: 0,
    speedY: 50,
    floating: 0,
    onFloor: false,
  });
  playerState.updatePlayer(world, player);
  assert.deepEqual(
    {
      intrashcan: player.intrashcan,
      trashcanId: player.trashcanId,
      x: player.x,
      y: player.y,
      holdingId: trashcan.holdingId,
    },
    {
      intrashcan: true,
      trashcanId: trashcan.id,
      x: 1301,
      y: 1702,
      holdingId: player.id,
    },
  );
});

test('player functions mutate only the explicit world and player arguments', async () => {
  const { createPlayerState, gainPlayerCoin, hitPlayerByEnemy } = await import(moduleUrl);
  const worldA = makeWorld();
  const worldB = makeWorld();
  const playerA = createPlayerState({ slot: 0 });
  const playerB = createPlayerState({ slot: 0 });
  worldA.players[playerA.id] = playerA;
  worldB.players[playerB.id] = playerB;
  const untouchedWorld = structuredClone(worldB);

  gainPlayerCoin(playerA);
  hitPlayerByEnemy(worldA, playerA);

  assert.equal(playerA.coins, 1);
  assert.equal(playerA.lives, 2);
  assert.equal(playerA.invincibility, 75);
  assert.deepEqual(playerB, createPlayerState({ slot: 0 }));
  assert.deepEqual(worldB, untouchedWorld);
});
