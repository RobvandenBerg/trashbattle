'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const entityPath = path.resolve(__dirname, '../js/entity-state.js');
const entityUrl = pathToFileURL(entityPath).href;
const playerUrl = pathToFileURL(path.resolve(__dirname, '../js/player-state.js')).href;

function makeWorld(level) {
  return {
    phaseTick: 0,
    rngState: 1,
    nextEntityId: 1,
    level,
    width: level.width,
    height: level.height,
    settings: { maxCoins: 10 },
    floors: Object.values(level.floors),
    floorEffects: {},
    players: {},
    enemies: {},
    items: {},
    trashcans: {},
    spawnQueue: [],
    playerSpawns: level.playerSpawns,
  };
}

test('plain entity updates preserve enemy contact and trashcan respawn ordering', async () => {
  const entities = await import(entityUrl);
  const { createPlayerState } = await import(playerUrl);
  const level = entities.createLevelState();
  const world = makeWorld(level);
  const player = createPlayerState({ id: 'player:contact', slot: 0, x: 1200, y: 1728, onFloor: true });
  const enemy = entities.createEnemyState('enemy:0', 'trashbag', 1200, 1856, 'right');
  enemy.onFloor = true;
  world.players[player.id] = player;
  world.enemies[enemy.id] = enemy;

  entities.updateEnemy(world, enemy);
  assert.equal(enemy.x, 1200, 'grounded trashbag stops before contact');
  assert.equal(enemy.speedX, 0);
  assert.equal(entities.enemyContactsPlayer(world, enemy, player), true);
  assert.deepEqual(
    { lives: player.lives, invincibility: player.invincibility, speedX: player.speedX },
    { lives: 2, invincibility: 75, speedX: 0 },
  );

  const trashcan = entities.createTrashcanState('trashcan:0', 1266, 1600);
  assert.equal(trashcan.character, 'trashcan');
  world.trashcans[trashcan.id] = trashcan;
  enemy.x = 1200;
  enemy.y = 1856;
  assert.equal(entities.enemyEntersTrashcan(trashcan, enemy), true);
  assert.deepEqual(
    { x: enemy.x, y: enemy.y, respawnIn: enemy.respawnIn, availableIn: trashcan.availableIn },
    { x: 1301, y: 1702, respawnIn: 10, availableIn: 30 },
  );
  for (let tick = 0; tick < 10; tick += 1) entities.updateEnemy(world, enemy);
  assert.equal(enemy.respawnIn, 0);
  assert.equal(world.enemies[enemy.id], enemy);
  assert.equal(world.spawnQueue.length, 0);
  entities.updateEnemy(world, enemy);
  assert.equal(world.enemies[enemy.id], null);
  const [, queuedCharacter, queuedX, queuedY, queuedDirection] = world.spawnQueue[0].split('|');
  assert.deepEqual(
    { character: queuedCharacter, x: Number(queuedX),
      y: Number(queuedY), direction: queuedDirection },
    { character: 'trashbag', x: -128, y: 64, direction: 'right' },
  );
});

test('enemy updater resolves floor landing, floor hits, and available-can entry', async () => {
  const entities = await import(entityUrl);
  const { createPlayerState } = await import(playerUrl);
  const level = entities.createLevelState();
  const world = makeWorld(level);
  const landing = entities.createEnemyState('enemy:landing', 'trashbag', 1200, 1700, 'right');
  landing.speedY = 200;
  world.enemies[landing.id] = landing;
  entities.updateEnemy(world, landing);
  assert.deepEqual(
    { x: landing.x, y: landing.y, speedX: landing.speedX, speedY: landing.speedY, onFloor: landing.onFloor },
    { x: 1200, y: 1856, speedX: 0, speedY: 0, onFloor: true },
  );

  const ceiling = entities.createFloorState('ceiling', 1000, 1000, 600);
  level.floors = { ceiling };
  const source = createPlayerState({ id: 'player:source', slot: 0, x: 0, y: 744 });
  const floorPlayer = createPlayerState({ id: 'player:floor', slot: 1, x: 1200, y: 744, onFloor: true });
  const floorEnemy = entities.createEnemyState('enemy:on-floor', 'banana', 1200, 872, 'right');
  const stunnedFloorEnemy = entities.createEnemyState(
    'enemy:stunned-on-floor', 'banana', 1250, 872, 'right',
  );
  stunnedFloorEnemy.stunned = 10;
  stunnedFloorEnemy.sprite = 'stunned';
  const floorCoin = entities.createItemState('item:on-floor', 'coin', {
    x: 1200, y: 872, onFloor: true,
  });
  world.players = { [source.id]: source, [floorPlayer.id]: floorPlayer };
  world.enemies[floorEnemy.id] = floorEnemy;
  world.enemies[stunnedFloorEnemy.id] = stunnedFloorEnemy;
  world.items[floorCoin.id] = floorCoin;
  const hitting = entities.createEnemyState('enemy:hitting', 'banana', 1200, 1100, 'right');
  hitting.speedX = 0;
  hitting.speedY = -100;
  hitting.floorHitSourceId = source.id;
  world.enemies[hitting.id] = hitting;
  entities.updateEnemy(world, hitting);
  assert.deepEqual(
    { y: hitting.y, speedY: hitting.speedY, floating: hitting.floating },
    { y: 1064, speedY: 0, floating: 5 },
  );
  assert.deepEqual(world.floorEffects['floor-effect:1'], {
    id: 'floor-effect:1', floorId: 'ceiling', x: 1264, sourceId: 'player:source', tick: 0, age: 0,
  });
  assert.deepEqual(
    { stunned: floorPlayer.stunned, height: floorPlayer.height, speedX: floorPlayer.speedX,
      speedY: floorPlayer.speedY },
    { stunned: 70, height: 128, speedX: 0, speedY: -50 },
  );
  assert.deepEqual(
    { y: floorEnemy.y, stunned: floorEnemy.stunned, sprite: floorEnemy.sprite,
      speedX: floorEnemy.speedX, speedY: floorEnemy.speedY },
    { y: 744, stunned: 180, sprite: 'stunned', speedX: 0, speedY: -50 },
  );
  assert.deepEqual(
    { y: stunnedFloorEnemy.y, stunned: stunnedFloorEnemy.stunned,
      sprite: stunnedFloorEnemy.sprite, speedX: stunnedFloorEnemy.speedX,
      speedY: stunnedFloorEnemy.speedY },
    { y: 744, stunned: 0, sprite: 'walk_right', speedX: 17, speedY: -50 },
    'legacy stun toggle completes before the unconditional floor launch',
  );
  assert.deepEqual(
    { sprite: floorCoin.sprite, disappearsIn: floorCoin.disappearsIn, sourceCoins: source.coins },
    { sprite: 'gain', disappearsIn: 10, sourceCoins: 1 },
  );

  level.floors = {};
  const trashcan = entities.createTrashcanState('trashcan:entry', 1266, 1600);
  world.trashcans[trashcan.id] = trashcan;
  const entering = entities.createEnemyState('enemy:entry', 'banana', 1301, 1500, 'right');
  entering.speedX = 0;
  entering.speedY = 100;
  world.enemies[entering.id] = entering;
  entities.updateEnemy(world, entering);
  assert.deepEqual(
    { intrashcan: entering.intrashcan, x: entering.x, y: entering.y,
      speedX: entering.speedX, speedY: entering.speedY, respawnIn: entering.respawnIn,
      canSprite: trashcan.sprite, availableIn: trashcan.availableIn },
    { intrashcan: true, x: 1301, y: 1702, speedX: 0, speedY: 16, respawnIn: 10,
      canSprite: 'closed', availableIn: 30 },
  );
});

test('grounded trashbag uses the legacy jump timer instead of sticking at spawn ledges', async () => {
  const entities = await import(entityUrl);
  const level = entities.createLevelState();
  const world = makeWorld(level);
  const enemy = entities.createEnemyState('enemy:hopper', 'trashbag', 1200, 1856, 'right');
  enemy.nextJumpIn = 1;
  world.enemies[enemy.id] = enemy;

  entities.updateEnemy(world, enemy);
  assert.deepEqual(
    {
      x: enemy.x,
      y: enemy.y,
      speedX: enemy.speedX,
      speedY: enemy.speedY,
      nextJumpIn: enemy.nextJumpIn,
      sprite: enemy.sprite,
    },
    {
      x: 1220,
      y: 1806,
      speedX: 20,
      speedY: -50,
      nextJumpIn: 40,
      sprite: 'walk_right',
    },
  );
});

test('item and floor functions preserve deferred egg spawning and landing state', async () => {
  const entities = await import(entityUrl);
  const { createPlayerState, updatePlayer } = await import(playerUrl);
  const level = entities.createLevelState();
  const world = makeWorld(level);
  const player = createPlayerState({
    slot: 0, x: 1200, y: 1600, speedY: 200, input: { left: false, right: false, jump: false, hold: false },
  });
  world.players[player.id] = player;
  updatePlayer(world, player);
  assert.deepEqual(
    { x: player.x, y: player.y, speedX: player.speedX, speedY: player.speedY, onFloor: player.onFloor },
    { x: 1200, y: 1728, speedX: 0, speedY: 0, onFloor: true },
  );
  const effect = entities.hitFloor(world, level.floors.ground, 1264, player.id);
  assert.deepEqual(effect, {
    id: 'floor-effect:1', floorId: 'ground', x: 1264, sourceId: 'player:0', tick: 0, age: 0,
  });

  const egg = entities.createItemState('item:egg', 'egg', {
    x: 1200, y: 1856, onFloor: true, itemInside: 'coin',
  });
  world.items[egg.id] = egg;
  entities.updateItem(world, egg);
  assert.deepEqual(
    { sprite: egg.sprite, disappearing: egg.disappearing, disappearsIn: egg.disappearsIn },
    { sprite: 'broken', disappearing: true, disappearsIn: 10 },
  );
  const coin = world.items['item:2'];
  assert.deepEqual(
    { character: coin.character, sprite: coin.sprite, x: coin.x, y: coin.y,
      speedY: coin.speedY, disappearsIn: coin.disappearsIn },
    { character: 'coin', sprite: 'normal', x: 1200, y: 1856, speedY: -30, disappearsIn: 100 },
    'new egg contents are appended but not updated in the breaking item call',
  );
});

test('item updater resolves floor landing, floor hits, and available-can entry', async () => {
  const entities = await import(entityUrl);
  const { createPlayerState } = await import(playerUrl);
  const level = entities.createLevelState();
  const world = makeWorld(level);
  const landing = entities.createItemState('item:landing', 'coin', {
    x: 1200, y: 1700, speedY: 200,
  });
  world.items[landing.id] = landing;
  entities.updateItem(world, landing);
  assert.deepEqual(
    { x: landing.x, y: landing.y, speedX: landing.speedX, speedY: landing.speedY, onFloor: landing.onFloor },
    { x: 1200, y: 1856, speedX: 0, speedY: 0, onFloor: true },
  );

  const ceiling = entities.createFloorState('ceiling', 1000, 1000, 600);
  level.floors = { ceiling };
  const source = createPlayerState({ id: 'player:item-source', slot: 0, x: 0, y: 744 });
  const floorPlayer = createPlayerState({ id: 'player:item-floor', slot: 1, x: 1200, y: 744, onFloor: true });
  const floorEnemy = entities.createEnemyState('enemy:item-floor-target', 'banana', 1200, 872, 'right');
  const floorCoin = entities.createItemState('item:coin-target', 'coin', {
    x: 1200, y: 872, onFloor: true,
  });
  world.players = { [source.id]: source, [floorPlayer.id]: floorPlayer };
  world.enemies[floorEnemy.id] = floorEnemy;
  world.items[floorCoin.id] = floorCoin;
  const hitting = entities.createItemState('item:hitting', 'coin', {
    x: 1200, y: 1100, speedY: -100, floorHitSourceId: source.id,
  });
  world.items[hitting.id] = hitting;
  entities.updateItem(world, hitting);
  assert.deepEqual({ y: hitting.y, speedY: hitting.speedY }, { y: 1064, speedY: 16 });
  assert.deepEqual(world.floorEffects['floor-effect:1'], {
    id: 'floor-effect:1', floorId: 'ceiling', x: 1264, sourceId: 'player:item-source', tick: 0, age: 0,
  });
  assert.deepEqual(
    { stunned: floorPlayer.stunned, height: floorPlayer.height, speedY: floorPlayer.speedY },
    { stunned: 70, height: 128, speedY: -50 },
  );
  assert.deepEqual(
    { y: floorEnemy.y, stunned: floorEnemy.stunned, speedY: floorEnemy.speedY },
    { y: 744, stunned: 180, speedY: -50 },
  );
  assert.deepEqual(
    { sprite: floorCoin.sprite, disappearsIn: floorCoin.disappearsIn, sourceCoins: source.coins },
    { sprite: 'gain', disappearsIn: 10, sourceCoins: 1 },
  );

  level.floors = {};
  const trashcan = entities.createTrashcanState('trashcan:item-entry', 1266, 1600);
  world.trashcans[trashcan.id] = trashcan;
  const entering = entities.createItemState('item:entry', 'fish', {
    x: 1301, y: 1500, speedY: 100,
  });
  world.items[entering.id] = entering;
  entities.updateItem(world, entering);
  assert.deepEqual(
    { intrashcan: entering.intrashcan, x: entering.x, y: entering.y,
      speedX: entering.speedX, speedY: entering.speedY, disappearsIn: entering.disappearsIn,
      canSprite: trashcan.sprite, availableIn: trashcan.availableIn },
    { intrashcan: true, x: 1301, y: 1702, speedX: 0, speedY: 16, disappearsIn: 5,
      canSprite: 'closed', availableIn: 50 },
  );
});

test('trashcan entry and final struggle preserve holder and escape state', async () => {
  const entities = await import(entityUrl);
  const { createPlayerState } = await import(playerUrl);
  const level = entities.createLevelState();
  const world = makeWorld(level);
  const player = createPlayerState({ slot: 0, x: 1200, y: 1728, coins: 2 });
  const trashcan = entities.createTrashcanState('trashcan:0', 1266, 1600);
  world.players[player.id] = player;
  world.trashcans[trashcan.id] = trashcan;

  assert.equal(entities.playerEntersTrashcan(world, trashcan, player), true);
  assert.deepEqual(
    { intrashcan: player.intrashcan, x: player.x, y: player.y, holding: trashcan.holding,
      holdingId: trashcan.holdingId, strugglesLeft: trashcan.strugglesLeft,
      restricted: trashcan.struggleRestricted, forceQuit: trashcan.forceQuit },
    { intrashcan: true, x: 1301, y: 1702, holding: true, holdingId: 'player:0',
      strugglesLeft: 5, restricted: 20, forceQuit: 400 },
  );

  trashcan.strugglesLeft = 1;
  trashcan.struggleRestricted = 0;
  assert.equal(entities.struggleTrashcan(world, trashcan, 'jump'), true);
  assert.deepEqual(
    { intrashcan: player.intrashcan, setOut: player.setOutOfTrashcan, x: player.x, y: player.y,
      speedX: player.speedX, speedY: player.speedY, holdingType: player.holdingType,
      canHolding: trashcan.holding, strugglesLeft: trashcan.strugglesLeft,
      restricted: trashcan.struggleRestricted },
    { intrashcan: true, setOut: true, x: 1301, y: 1436, speedX: 0, speedY: -80,
      holdingType: 'item', canHolding: false, strugglesLeft: 0, restricted: 6 },
  );
  const egg = world.items[player.holdingId];
  entities.postUpdateItem(world, egg);
  assert.deepEqual(
    { character: egg.character, itemInside: egg.itemInside, beingHeld: egg.beingHeld,
      holder: egg.beingHeldId, x: egg.x, y: egg.y },
    { character: 'egg', itemInside: 'coin', beingHeld: true, holder: 'player:0', x: 1399, y: 1500 },
  );
  entities.updateTrashcan(trashcan);
  assert.equal(trashcan.struggleRestricted, 5, 'trashcan restriction decrements later that tick');
});

test('bowling ball trashcan rewards retain legacy rolling behavior after release', async () => {
  const entities = await import(entityUrl);
  const { createPlayerState } = await import(playerUrl);
  const level = entities.createLevelState();
  const world = makeWorld(level);
  world.rngState = 1;
  world.settings.itemSettings = {
    coin: 0, star: 0, bowlingball: 1, heart: 0, tnt: 0,
  };
  const player = createPlayerState({ id: 'player:bowler', slot: 0 });
  const trashcan = entities.createTrashcanState('trashcan:bowler', 1266, 1600);
  world.players[player.id] = player;
  world.trashcans[trashcan.id] = trashcan;
  entities.playerEntersTrashcan(world, trashcan, player);
  trashcan.strugglesLeft = 1;
  trashcan.struggleRestricted = 0;

  assert.equal(entities.struggleTrashcan(world, trashcan, 'jump'), true);
  const ball = world.items[player.holdingId];
  assert.deepEqual(
    { character: ball.character, moving: ball.moving, beingHeld: ball.beingHeld },
    { character: 'bowlingball', moving: true, beingHeld: true },
  );
  ball.beingHeld = false;
  ball.beingHeldId = null;
  ball.x = 1200;
  ball.y = 1856;
  ball.direction = 'right';
  ball.kicked = 1;
  ball.speedX = 70;
  entities.updateItem(world, ball);
  assert.equal(ball.speedX, 50, 'released bowling ball rolls at its legacy ground speed');
});

test('entity extraction has no legacy engine dependency', () => {
  const source = fs.readFileSync(entityPath, 'utf8');
  assert.doesNotMatch(source, /server\/modules|gameEngine|document|window|setTimeout|Math\.random/);
});

test('canonical RNG produces identical enemy respawns from identical state', async () => {
  const entities = await import(entityUrl);
  const makeRespawnWorld = () => {
    const world = makeWorld(entities.createLevelState());
    world.rngState = 0x12345678;
    const enemy = entities.createEnemyState('enemy:respawn', 'banana', 1301, 1702, 'right');
    enemy.intrashcan = true;
    enemy.respawnIn = 0;
    world.enemies[enemy.id] = enemy;
    return { world, enemy };
  };
  const first = makeRespawnWorld();
  const second = makeRespawnWorld();

  entities.updateEnemy(first.world, first.enemy);
  entities.updateEnemy(second.world, second.enemy);

  assert.deepEqual(first.world.spawnQueue, second.world.spawnQueue);
  assert.equal(first.world.rngState, second.world.rngState);
  assert.notEqual(first.world.rngState, 0x12345678);
  const [, character, x, y, direction] = first.world.spawnQueue[0].split('|');
  assert.equal(character, 'banana', 'legacy respawn preserves character');
  assert.ok(first.world.level.enemySpawns.some((spawn) => (
    spawn.x === Number(x)
      && spawn.y === Number(y)
      && spawn.direction === direction
  )));
});

test('canonical RNG produces identical escape rewards and unspecified egg contents', async () => {
  const entities = await import(entityUrl);
  const { createPlayerState } = await import(playerUrl);
  const makeEscapeWorld = () => {
    const world = makeWorld(entities.createLevelState());
    world.rngState = 1;
    const player = createPlayerState({ slot: 0, x: 1200, y: 1728 });
    const trashcan = entities.createTrashcanState('trashcan:rng', 1266, 1600);
    world.players[player.id] = player;
    world.trashcans[trashcan.id] = trashcan;
    entities.playerEntersTrashcan(world, trashcan, player);
    trashcan.strugglesLeft = 1;
    trashcan.struggleRestricted = 0;
    entities.struggleTrashcan(world, trashcan, 'jump');
    return { world, player };
  };
  const firstEscape = makeEscapeWorld();
  const secondEscape = makeEscapeWorld();
  const firstReward = firstEscape.world.items[firstEscape.player.holdingId];
  const secondReward = secondEscape.world.items[secondEscape.player.holdingId];

  assert.deepEqual(firstReward, secondReward);
  assert.equal(firstEscape.world.rngState, secondEscape.world.rngState);
  assert.notEqual(firstEscape.world.rngState, 1);
  assert.deepEqual(
    { character: firstReward.character, itemInside: firstReward.itemInside },
    { character: 'egg', itemInside: 'coin' },
  );

  const makeEggWorld = () => {
    const world = makeWorld(entities.createLevelState());
    world.rngState = 0xabcdef01;
    const egg = entities.createItemState('item:rng-egg', 'egg', {
      x: 1200, y: 1856, onFloor: true, itemInside: null,
    });
    world.items[egg.id] = egg;
    entities.updateItem(world, egg);
    return { world, egg };
  };
  const firstEgg = makeEggWorld();
  const secondEgg = makeEggWorld();
  assert.equal(firstEgg.egg.itemInside, secondEgg.egg.itemInside);
  assert.deepEqual(firstEgg.world.items, secondEgg.world.items);
  assert.equal(firstEgg.world.rngState, secondEgg.world.rngState);
  assert.notEqual(firstEgg.world.rngState, 0xabcdef01);
});

test('basic and hard level geometry preserves legacy trashcan placement', async () => {
  const entities = await import(entityUrl);
  assert.deepEqual(entities.createLevelState(0).trashcanSpawns, [
    { x: 1266, y: 1600 },
  ]);
  assert.deepEqual(entities.createLevelState(1).trashcanSpawns, [
    { x: 2631, y: 3648 },
    { x: 2631, y: 2624 },
  ]);
});
