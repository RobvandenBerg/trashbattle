'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

// game-engine.js loads the database adapter at module initialization. Characterization
// tests retain the production engine methods but replace this external output boundary.
const mysqlPath = require.resolve('../server/modules/mysql.js');
require.cache[mysqlPath] = {
  id: mysqlPath,
  filename: mysqlPath,
  loaded: true,
  exports: function noDatabaseQuery() {},
};

const gameEngine = require('../server/modules/game-engine.js');
const Enemy = require('../server/modules/enemy.js');
const Item = require('../server/modules/item.js');
const Player = require('../server/modules/player.js');

function resetEngine(emittedPackets) {
  gameEngine.state = 'lobby';
  gameEngine.players = [];
  gameEngine.enemies = [];
  gameEngine.items = [];
  gameEngine.spawnItems = [];
  gameEngine.floorHitpoints = [];
  gameEngine.spawnItemTime = 0;
  gameEngine.maxPlayers = 4;
  gameEngine.guests = false;
  gameEngine.gameStarting = false;
  gameEngine.gameStarts = 0;
  gameEngine.maxCoins = 10;
  gameEngine.maxScore = 5;
  gameEngine.lives = 3;
  gameEngine.difficulty = 'medium';
  gameEngine.itemSettings = { coin: 1, bowlingball: 1, star: 1, heart: 1, tnt: 1 };
  gameEngine.packetId = 0;
  gameEngine.level = null;
  gameEngine.lastDeath = 0;
  gameEngine.round = 0;
  gameEngine.sounds = [];
  gameEngine.won = null;
  gameEngine.gameEndReason = null;
  gameEngine.scorePlayers = [];
  gameEngine.scoreState = 'begin';
  gameEngine.pausedState = 0;
  gameEngine.showingGoal = 0;
  gameEngine.updatePlayersInDatabase = function noDatabaseUpdate() {};
  gameEngine.setEmitCallback(function capturePacket(packet) {
    emittedPackets.push(packet);
  });
}

function makePlayer(slot) {
  const number = slot + 1;
  return new Player(
    `player-${number}`,
    number,
    0,
    0,
    `socket-${number}`,
    { coins: 0, ranking: 0 },
  );
}

// This is the gameplay portion of gameEngine.tick(), in production order, without
// its wall-clock phase changes, database work, packet broadcast, or self-scheduling.
function runGameplayTick() {
  gameEngine.floorHitpoints = [];
  gameEngine.playerUpdate();
  gameEngine.enemyUpdate();
  gameEngine.itemUpdate();
  gameEngine.trashcanUpdate();
  gameEngine.playerPostUpdate();
  gameEngine.enemyPostUpdate();
  gameEngine.itemPostUpdate();
  gameEngine.trashcanPostUpdate();
}

function startFourPlayerGame(emittedPackets) {
  resetEngine(emittedPackets);

  const players = [0, 1, 2, 3].map(makePlayer);
  for (const player of players) {
    assert.equal(gameEngine.join(player), true);
  }
  assert.equal(gameEngine.join(makePlayer(4)), false, 'the fifth player is rejected');
  assert.equal(gameEngine.amountOfPlayers(), 4);

  const originalRandom = Math.random;
  Math.random = () => 0;
  try {
    gameEngine.startGame();
  } finally {
    Math.random = originalRandom;
  }

  assert.deepEqual(players.map((player) => player.playerNumber), [1, 2, 3, 4]);
  assert.deepEqual(players.map((player) => player.x), [500, 2102, 700, 1902]);
  assert.deepEqual(players.map((player) => player.direction), ['right', 'left', 'right', 'left']);
  return players;
}

function withoutLegacyLogs(run) {
  const originalLog = console.log;
  console.log = function suppressLegacyLogs() {};
  try {
    return run();
  } finally {
    console.log = originalLog;
  }
}

function runEngineTickAt(time) {
  const OriginalDate = global.Date;
  const originalSetTimeout = global.setTimeout;
  global.Date = class FixedDate extends OriginalDate {
    constructor(...args) {
      super(...(args.length ? args : [time]));
    }

    static now() {
      return time;
    }
  };
  global.setTimeout = function suppressNextTick() {};
  try {
    withoutLegacyLogs(() => gameEngine.tick(time));
  } finally {
    global.Date = OriginalDate;
    global.setTimeout = originalSetTimeout;
  }
}

function stableProjection(packet, players) {
  return {
    slots: players.map((player) => ({
      username: player.username,
      playerNumber: player.playerNumber,
      character: player.character,
    })),
    localState: {
      x: players[0].x,
      y: players[0].y,
      speedX: players[0].speedX,
      speedY: players[0].speedY,
      holding: players[0].holding,
      holdingType: players[0].holdingType,
      heldPlayerKicked: players[1].kicked,
    },
    renderState: {
      state: packet.state,
      players: packet.players,
      enemies: packet.enemies,
      items: packet.items,
      floorHitpoints: packet.floorHitpoints,
      level: packet.level,
      showingGoal: packet.showingGoal,
      sounds: packet.sounds,
    },
  };
}

function runScenario() {
  const emittedPackets = [];
  const players = startFourPlayerGame(emittedPackets);

  const first = players[0];
  gameEngine.inputDown(first.socketid, 'right');
  assert.equal(first.keys.right, true);
  assert.equal(first.newRightPress, true);
  runGameplayTick();
  assert.equal(first.x, 515);
  assert.equal(first.speedX, 15);
  assert.equal(first.sprite, 'stand_right', 'the first acceleration tick retains the standing sprite');
  runGameplayTick();
  assert.equal(first.x, 545);
  assert.equal(first.speedX, 30);
  assert.equal(first.sprite, 'walk_right');

  gameEngine.inputUp(first.socketid, 'right');
  gameEngine.inputDown(first.socketid, 'jump');
  runGameplayTick();
  assert.equal(first.x, 565, 'ground friction is applied after releasing right');
  assert.equal(first.y, 1613);
  assert.equal(first.speedY, -115);
  assert.equal(first.newJumpPress, false, 'jump edge is consumed by the player update');
  gameEngine.inputUp(first.socketid, 'jump');

  const second = players[1];
  second.stunned = 10;
  second.playerHeight = Math.round(second.standardPlayerHeight / 2);
  gameEngine.inputDown(first.socketid, 'hold');
  first.interactPlayer(1);
  assert.equal(first.holding, true);
  assert.equal(first.holdingType, 'player');
  assert.equal(second.beingheld, true);

  gameEngine.inputUp(first.socketid, 'hold');
  first.update();
  assert.equal(first.holding, false);
  assert.equal(first.holdingType, '');
  assert.equal(second.beingheld, false);
  assert.equal(second.kicked, 1);
  assert.ok(gameEngine.sounds.includes('throw'));

  gameEngine.sendgamedata();
  const packet = emittedPackets.at(-1);
  assert.ok(packet);
  assert.equal(packet.state, 'game');
  assert.equal(packet.players.length, 4);
  assert.deepEqual(
    Object.keys(packet.players[0]).sort(),
    [
      'character', 'close', 'coins', 'dead', 'height', 'intrashcan', 'invincibility',
      'lives', 'sprite', 'starred', 'userid', 'username', 'x', 'y',
    ].sort(),
  );
  assert.equal(Object.hasOwn(packet.players[0], 'keys'), false);
  assert.equal(Object.hasOwn(packet.players[0], 'speedX'), false);
  assert.doesNotThrow(() => structuredClone(packet));
  assert.doesNotThrow(() => JSON.stringify(packet));

  return stableProjection(packet, players);
}

test('legacy local multiplayer state transitions remain deterministic and render-safe', () => {
  withoutLegacyLogs(() => {
    const firstRun = runScenario();
    const secondRun = runScenario();
    assert.deepEqual(secondRun, firstRun);
  });
});

test('legacy movement branches preserve jump extension, stunned hop, and wrapping values', () => {
  withoutLegacyLogs(() => {
    let players = startFourPlayerGame([]);
    let first = players[0];

    first.x = 1200;
    gameEngine.inputDown(first.socketid, 'jump');
    runGameplayTick();
    assert.equal(first.y, 1613);
    assert.equal(first.speedY, -115);
    runGameplayTick();
    assert.equal(first.y, 1498, 'position advances using pre-extension vertical speed');
    assert.equal(first.speedY, -104, 'held jump extends by 5 before gravity adds 16');

    players = startFourPlayerGame([]);
    first = players[0];
    first.stun();
    first.y = gameEngine.level.getFloors()[0].y - first.playerHeight;
    gameEngine.inputDown(first.socketid, 'right');
    runGameplayTick();
    assert.equal(first.newRightPress, false, 'the fresh horizontal edge is consumed');
    assert.equal(first.stunned, 69);
    assert.equal(first.x, 515);
    assert.equal(first.y, 1856, 'hop velocity is applied after this tick position update');
    assert.equal(first.speedX, 15);
    assert.equal(first.speedY, -30);
    assert.equal(first.sprite, 'stunned');

    players = startFourPlayerGame([]);
    first = players[0];
    assert.equal(gameEngine.gameWidth, 2730);
    first.x = 2610;
    first.speedX = 0;
    first.update();
    assert.equal(first.x, -120, 'right overflow subtracts one world width');
    first.x = -129;
    first.speedX = 0;
    first.update();
    assert.equal(first.x, 2601, 'left overflow adds one world width');
  });
});

test('leaving during gameplay preserves null slot and surviving player identities', () => {
  withoutLegacyLogs(() => {
    const emittedPackets = [];
    const players = startFourPlayerGame(emittedPackets);

    gameEngine.leave(players[1].socketid);

    assert.equal(gameEngine.players.length, 4);
    assert.equal(gameEngine.players[0], players[0]);
    assert.equal(gameEngine.players[1], null);
    assert.equal(gameEngine.players[2], players[2]);
    assert.equal(gameEngine.players[3], players[3]);
    assert.deepEqual(
      gameEngine.players.map((player) => player && player.playerNumber),
      [1, null, 3, 4],
    );
    assert.equal(players[0].getArrayId(), 0);
    assert.equal(players[2].getArrayId(), 2);
    assert.equal(players[3].getArrayId(), 3);
    assert.equal(gameEngine.amountOfPlayers(), 3);

    const packet = emittedPackets.at(-1);
    assert.equal(packet.state, 'game');
    assert.deepEqual(packet.players.map((player) => player.username), [
      'player-1', 'player-3', 'player-4',
    ]);
  });
});

test('production updates characterize floor landing and ordered player collision', () => {
  withoutLegacyLogs(() => {
    let players = startFourPlayerGame([]);
    let first = players[0];

    first.x = 1200;
    first.y = 1600;
    first.speedX = 0;
    first.speedY = 200;
    runGameplayTick();
    assert.equal(first.x, 1200);
    assert.equal(first.y, 1728, 'ground top 1984 minus player height 256');
    assert.equal(first.speedX, 0);
    assert.equal(first.speedY, 0);
    assert.equal(first.onFloor, true);
    assert.equal(first.sprite, 'stand_right');

    players = startFourPlayerGame([]);
    first = players[0];
    const second = players[1];
    first.x = 1000;
    first.y = 1728;
    first.speedX = 20;
    first.speedY = 0;
    second.x = 1080;
    second.y = 1728;
    second.speedX = 0;
    second.speedY = 0;

    let secondStateBeforeOwnUpdate = null;
    const productionSecondUpdate = second.update;
    second.update = function observeOrderedUpdate() {
      secondStateBeforeOwnUpdate = { x: this.x, speedX: this.speedX };
      return productionSecondUpdate.call(this);
    };
    try {
      gameEngine.playerUpdate();
    } finally {
      second.update = productionSecondUpdate;
    }

    assert.deepEqual(
      secondStateBeforeOwnUpdate,
      { x: 1109, speedX: 20 },
      'player 1 resolves the collision before player 2 takes its own update',
    );
    assert.equal(first.x, 981);
    assert.equal(first.speedX, -10);
    assert.equal(first.speedY, 0);
    assert.equal(first.onFloor, true);
    assert.equal(first.stunned, 0);
    assert.equal(second.x, 1119);
    assert.equal(second.speedX, 10);
    assert.equal(second.speedY, 0);
    assert.equal(second.onFloor, true);
    assert.equal(second.stunned, 0);
  });
});

test('production updates characterize enemy, item, and trashcan collision effects', () => {
  withoutLegacyLogs(() => {
    let players = startFourPlayerGame([]);
    let first = players[0];
    first.x = 1200;
    first.y = 1728;
    const enemy = new Enemy('trashbag', 1200, 1856, 'right');
    enemy.speedX = 0;
    enemy.speedY = 0;
    gameEngine.enemies = [enemy];

    let enemyStateAtPlayerHit = null;
    const productionHitByEnemy = first.hitByEnemy;
    first.hitByEnemy = function observeEnemyCollisionOrder() {
      enemyStateAtPlayerHit = {
        x: enemy.x,
        y: enemy.y,
        speedX: enemy.speedX,
        onFloor: enemy.onFloor,
        direction: enemy.direction,
      };
      return productionHitByEnemy.call(this);
    };
    try {
      gameEngine.enemyUpdate();
    } finally {
      first.hitByEnemy = productionHitByEnemy;
    }

    assert.deepEqual(enemyStateAtPlayerHit, {
      x: 1200,
      y: 1856,
      speedX: -0,
      onFloor: true,
      direction: 'left',
    });
    assert.equal(first.lives, 2);
    assert.equal(first.invincibility, 75);
    assert.equal(first.speedX, 0);
    assert.equal(first.speedY, 0);
    assert.ok(gameEngine.sounds.includes('playerhit'));

    players = startFourPlayerGame([]);
    first = players[0];
    first.x = 1200;
    first.y = 1728;
    const coin = new Item();
    coin.spawnCoin(1200, 1856, 0, 0, 100, false);
    gameEngine.items = [coin];

    let coinStateAtInteraction = null;
    const productionInteractItem = coin.interactItem;
    coin.interactItem = function observeItemCollisionOrder(playerId) {
      coinStateAtInteraction = {
        x: this.x,
        y: this.y,
        speedX: this.speedX,
        speedY: this.speedY,
        onfloor: this.onfloor,
        disappearsIn: this.disappearsIn,
      };
      return productionInteractItem.call(this, playerId);
    };
    gameEngine.itemUpdate();

    assert.deepEqual(coinStateAtInteraction, {
      x: 1200,
      y: 1856,
      speedX: 0,
      speedY: 0,
      onfloor: true,
      disappearsIn: 99,
    });
    assert.equal(first.coins, 1);
    assert.equal(coin.sprite, 'gain');
    assert.equal(coin.disappearing, false);
    assert.equal(coin.disappearsIn, 10);
    assert.equal(gameEngine.items[0], coin);

    players = startFourPlayerGame([]);
    first = players[0];
    const trashcan = gameEngine.level.trashcans[0];
    assert.equal(trashcan.available(), true);
    first.x = trashcan.inx;
    first.y = 1400;
    first.speedX = 0;
    first.speedY = 50;
    runGameplayTick();

    assert.equal(first.intrashcan, true);
    assert.equal(first.trashcanId, '0', 'for-in trashcan index is stored as a string');
    assert.equal(first.x, 1301);
    assert.equal(first.y, 1702);
    assert.equal(first.speedX, 0);
    assert.equal(first.speedY, 16, 'gravity runs after playerEnters zeroes vertical speed');
    assert.equal(first.onFloor, false);
    assert.equal(trashcan.holding, true);
    assert.equal(trashcan.holdingId, 0);
    assert.equal(trashcan.strugglesLeft, 5);
    assert.equal(trashcan.struggleRestricted, 19);
    assert.equal(trashcan.forceQuit, 399);
    assert.equal(trashcan.sprite, 'closed');
    assert.ok(gameEngine.sounds.includes('entertrashcan'));
  });
});

test('production updates characterize pickup, throw, kick, and trashcan escape ordering', () => {
  withoutLegacyLogs(() => {
    let players = startFourPlayerGame([]);
    let first = players[0];
    let second = players[1];
    first.x = 1000;
    first.y = 1728;
    second.x = 1070;
    second.y = 1728;
    second.stun();
    gameEngine.inputDown(first.socketid, 'hold');
    runGameplayTick();

    assert.equal(first.holding, true);
    assert.equal(first.holdingId, '1', 'for-in collision index is stored as a string');
    assert.equal(first.holdingType, 'player');
    assert.equal(first.holdticksLeft, 200, 'pickup occurs after the holder own update');
    assert.equal(second.beingheld, true);
    assert.equal(second.beingheldId, 0);
    assert.equal(second.x, 1098, 'postUpdate positions the held player after collision pickup');
    assert.equal(second.y, 1792);
    assert.equal(second.speedX, 0);
    assert.equal(second.speedY, 0);
    assert.equal(second.stunned, 70, 'being-held early return prevents stun countdown');

    let thrownStateBeforeOwnUpdate = null;
    const productionSecondUpdate = second.update;
    second.update = function observeThrownPlayerOrder() {
      thrownStateBeforeOwnUpdate = {
        x: this.x,
        y: this.y,
        speedX: this.speedX,
        speedY: this.speedY,
        kicked: this.kicked,
        beingheld: this.beingheld,
      };
      return productionSecondUpdate.call(this);
    };
    gameEngine.inputUp(first.socketid, 'hold');
    try {
      runGameplayTick();
    } finally {
      second.update = productionSecondUpdate;
    }

    assert.deepEqual(thrownStateBeforeOwnUpdate, {
      x: 1128,
      y: 1792,
      speedX: 60,
      speedY: -20,
      kicked: 1,
      beingheld: false,
    });
    assert.equal(first.holding, false);
    assert.equal(first.holdingId, 0);
    assert.equal(first.holdingType, '');
    assert.equal(first.holdticksLeft, 199);
    assert.equal(second.x, 1188);
    assert.equal(second.y, 1772);
    assert.equal(second.speedX, 60);
    assert.equal(second.speedY, -4, 'airborne gravity follows thrown position integration');
    assert.equal(second.stunned, 69);
    assert.ok(gameEngine.sounds.includes('throw'));

    players = startFourPlayerGame([]);
    first = players[0];
    second = players[1];
    first.x = 1000;
    first.y = 1728;
    second.x = 1070;
    second.y = 1728;
    second.stun();

    let kickedStateBeforeOwnUpdate = null;
    const productionKickedUpdate = second.update;
    second.update = function observeKickedPlayerOrder() {
      kickedStateBeforeOwnUpdate = {
        x: this.x,
        y: this.y,
        speedX: this.speedX,
        speedY: this.speedY,
        kicked: this.kicked,
      };
      return productionKickedUpdate.call(this);
    };
    try {
      runGameplayTick();
    } finally {
      second.update = productionKickedUpdate;
    }

    assert.deepEqual(kickedStateBeforeOwnUpdate, {
      x: 872,
      y: 1728,
      speedX: -60,
      speedY: -70,
      kicked: 1,
    });
    assert.equal(first.holding, false);
    assert.equal(second.x, 812);
    assert.equal(second.y, 1658);
    assert.equal(second.speedX, -60);
    assert.equal(second.speedY, -54, 'airborne gravity follows kicked position integration');
    assert.equal(second.stunned, 69);
    assert.ok(gameEngine.sounds.includes('kick'));

    players = startFourPlayerGame([]);
    first = players[0];
    const trashcan = gameEngine.level.trashcans[0];
    first.x = trashcan.inx;
    first.y = 1400;
    first.speedX = 0;
    first.speedY = 50;
    runGameplayTick();
    trashcan.struggleRestricted = 0;
    trashcan.strugglesLeft = 1;
    gameEngine.inputDown(first.socketid, 'jump');

    const originalRandom = Math.random;
    Math.random = () => 0;
    try {
      runGameplayTick();
    } finally {
      Math.random = originalRandom;
    }

    assert.equal(first.newJumpPress, false);
    assert.equal(first.intrashcan, true, 'setOutOfTrashcan is consumed on the following tick');
    assert.equal(first.setOutOfTrashcan, true);
    assert.equal(first.leftTrashCan, true);
    assert.equal(first.x, 1301);
    assert.equal(first.y, 1436);
    assert.equal(first.speedX, 0);
    assert.equal(first.speedY, -80);
    assert.equal(first.holding, true);
    assert.equal(first.holdingId, '0', 'spawned item array ID is stored as a string');
    assert.equal(first.holdingType, 'item');
    assert.equal(first.holdticksLeft, 200);
    assert.equal(trashcan.holding, false);
    assert.equal(trashcan.holdingId, 0);
    assert.equal(trashcan.strugglesLeft, 0);
    assert.equal(trashcan.struggleRestricted, 5);
    assert.equal(trashcan.forceQuit, 399);
    assert.equal(trashcan.sprite, 'open');
    assert.equal(gameEngine.items.length, 1);
    assert.equal(gameEngine.items[0].character, 'egg');
    assert.equal(gameEngine.items[0].itemInside, 'coin');
    assert.equal(gameEngine.items[0].beingheld, true);
    assert.equal(gameEngine.items[0].beingheldId, 0);
    assert.equal(gameEngine.items[0].x, 1399);
    assert.equal(gameEngine.items[0].y, 1500);
    assert.ok(gameEngine.sounds.includes('struggletrashcan'));
    assert.ok(gameEngine.sounds.includes('jump'));
  });
});

test('production updates characterize every item type and enemy respawn boundary', () => {
  withoutLegacyLogs(() => {
    function itemCollision(character, configure) {
      const players = startFourPlayerGame([]);
      const first = players[0];
      first.x = 1200;
      first.y = 1728;
      const currentItem = new Item();
      currentItem.setCharacter(character);
      currentItem.x = 1200;
      currentItem.y = 1856;
      currentItem.speedX = 0;
      currentItem.speedY = 0;
      if (configure) configure({ players, first, item: currentItem });
      gameEngine.items = [currentItem];
      gameEngine.itemUpdate();
      return { players, first, item: currentItem };
    }

    let result = itemCollision('coin');
    assert.equal(result.first.coins, 1);
    assert.equal(result.item.sprite, 'gain');
    assert.equal(result.item.disappearsIn, 10);
    assert.equal(result.item.x, 1200);
    assert.equal(result.item.y, 1856);

    result = itemCollision('egg', ({ item }) => {
      item.itemInside = 'coin';
    });
    assert.equal(result.item.sprite, 'broken');
    assert.equal(result.item.disappearing, true);
    assert.equal(result.item.disappearsIn, 10);
    assert.equal(gameEngine.items.length, 2);
    assert.equal(gameEngine.items[1].character, 'coin');
    assert.equal(gameEngine.items[1].sprite, 'normal');
    assert.equal(gameEngine.items[1].x, 1200);
    assert.equal(gameEngine.items[1].y, 1856);
    assert.equal(gameEngine.items[1].speedX, 0);
    assert.equal(gameEngine.items[1].speedY, -30);
    assert.equal(gameEngine.items[1].disappearsIn, 100);
    assert.equal(result.first.coins, 0, 'the appended coin is deferred to a later itemUpdate');

    result = itemCollision('star');
    assert.equal(result.first.starred, 160);
    assert.equal(result.item.sprite, 'gain');
    assert.equal(result.item.disappearsIn, 10);

    result = itemCollision('tnt', ({ players, item }) => {
      item.kicker = 0;
      players[0].onFloor = true;
      players[1].onFloor = true;
    });
    assert.equal(result.item.sprite, 'explosion');
    assert.equal(result.item.speedX, 0);
    assert.equal(result.item.speedY, 0);
    assert.equal(result.item.disappearsIn, 10);
    assert.equal(result.players[0].stunned, 0, 'numeric kicker 0 loosely matches for-in index "0"');
    assert.equal(result.players[1].stunned, 70);
    assert.equal(result.players[1].playerHeight, 128);

    result = itemCollision('fish');
    assert.equal(result.item.x, 1200, 'fish kick occurs after current-tick position integration');
    assert.equal(result.item.y, 1856);
    assert.equal(result.item.speedX, 60);
    assert.equal(result.item.speedY, -40);
    assert.equal(result.item.kicked, 1);

    result = itemCollision('bowlingball');
    assert.equal(result.first.stunned, 0);
    assert.equal(result.item.x, 1328);
    assert.equal(result.item.y, 1856);
    assert.equal(result.item.speedX, 40);
    assert.equal(result.item.speedY, -40);
    assert.equal(result.item.kicked, 1);
    assert.equal(result.item.maxSpeedX, 50);

    result = itemCollision('basketball', ({ first, item }) => {
      first.direction = 'left';
      item.speedX = 20;
      item.direction = 'right';
    });
    assert.equal(result.item.x, 1072);
    assert.equal(result.item.y, 1856);
    assert.equal(result.item.speedX, -30);
    assert.equal(result.item.speedY, -40);
    assert.equal(result.item.kicked, 1);
    assert.equal(result.first.stunned, 70);
    assert.equal(result.first.playerHeight, 128);
    assert.equal(result.first.speedX, -30);
    assert.equal(result.first.speedY, -40);

    result = itemCollision('heart');
    assert.equal(result.first.lives, 4);
    assert.equal(result.item.sprite, 'gain');
    assert.equal(result.item.disappearsIn, 10);

    const players = startFourPlayerGame([]);
    const trashcan = gameEngine.level.trashcans[0];
    const respawningEnemy = new Enemy('banana', 1200, 1856, 'right');
    gameEngine.enemies = [respawningEnemy];
    gameEngine.spawnItems = [];
    trashcan.enemyEnters(0);
    assert.equal(respawningEnemy.intrashcan, true);
    assert.equal(respawningEnemy.respawnIn, 10);
    assert.equal(respawningEnemy.x, 1301);
    assert.equal(respawningEnemy.y, 1702);

    for (let tick = 0; tick < 10; tick++) gameEngine.enemyUpdate();
    assert.equal(gameEngine.enemies[0], respawningEnemy);
    assert.equal(respawningEnemy.respawnIn, 0);
    assert.equal(gameEngine.spawnItems.length, 0);

    const originalRandom = Math.random;
    Math.random = () => 0;
    try {
      gameEngine.enemyUpdate();
    } finally {
      Math.random = originalRandom;
    }
    assert.equal(gameEngine.enemies[0], null);
    assert.equal(gameEngine.spawnItems.length, 1);
    assert.equal(gameEngine.spawnItems[0].character, 'banana');
    assert.equal(gameEngine.spawnItems[0].x, -128);
    assert.equal(gameEngine.spawnItems[0].y, 64);
    assert.equal(gameEngine.spawnItems[0].direction, 'right');
    assert.equal(gameEngine.spawnItems[0].speedX, 15);
    assert.equal(players[0].lives, 3);
  });
});

test('production lifecycle characterizes death, wins, scoring, and round thresholds', () => {
  withoutLegacyLogs(() => {
    let players = startFourPlayerGame([]);
    const dying = players[0];
    dying.lives = 1;
    dying.coins = 7;
    dying.y = gameEngine.gameHeight + 1;
    const deathTime = 100000;
    const OriginalDate = global.Date;
    global.Date = class FixedDeathDate extends OriginalDate {
      constructor(...args) {
        super(...(args.length ? args : [deathTime]));
      }
    };
    try {
      dying.update();
    } finally {
      global.Date = OriginalDate;
    }
    assert.equal(dying.lives, 0);
    assert.equal(dying.dead, true);
    assert.equal(dying.coins, 0);
    assert.equal(dying.y, gameEngine.gameHeight + 1, 'death does not reposition the player');
    assert.equal(gameEngine.lastDeath, deathTime);

    players = startFourPlayerGame([]);
    const survivor = players[0];
    survivor.onFloor = true;
    for (let index = 1; index < players.length; index++) {
      players[index].dead = true;
      players[index].lives = 0;
    }
    gameEngine.showingGoal = 0;
    gameEngine.lastDeath = 200000;
    runEngineTickAt(205000);
    assert.equal(gameEngine.pausedState, 0, 'survival uses a strict less-than timeout');
    assert.equal(survivor.totalScore, 0);
    assert.equal(gameEngine.won, null);

    players = startFourPlayerGame([]);
    const timedWinner = players[0];
    timedWinner.onFloor = true;
    for (let index = 1; index < players.length; index++) {
      players[index].dead = true;
      players[index].lives = 0;
    }
    gameEngine.showingGoal = 0;
    gameEngine.lastDeath = 200000;
    runEngineTickAt(205001);
    assert.equal(gameEngine.won, timedWinner.username);
    assert.equal(timedWinner.totalScore, 1);
    assert.equal(timedWinner.prizeCoins, 3);
    assert.equal(timedWinner.sprite, 'win');
    assert.equal(gameEngine.pausedState, 100, 'newly started pause is not decremented that tick');
    assert.ok(gameEngine.level.trashcans.every((trashcan) => trashcan.stayClosed));

    players = startFourPlayerGame([]);
    const coinWinner = players[0];
    coinWinner.coins = gameEngine.maxCoins;
    coinWinner.intrashcan = true;
    coinWinner.onFloor = false;
    players[1].sprite = 'walk_left';
    gameEngine.showingGoal = 0;
    runEngineTickAt(300000);
    assert.equal(gameEngine.won, coinWinner.username);
    assert.equal(coinWinner.totalScore, 1);
    assert.equal(coinWinner.prizeCoins, 3);
    assert.equal(coinWinner.sprite, 'win', 'coin threshold bypasses floor/trashcan restrictions');
    assert.equal(players[1].sprite, 'stand_left', 'losers are normalized before the win packet');
    assert.equal(gameEngine.pausedState, 100);

    players = startFourPlayerGame([]);
    gameEngine.showingGoal = 0;
    gameEngine.won = players[0].username;
    gameEngine.pausedState = 1;
    gameEngine.maxScore = 5;
    players[0].totalScore = 5;
    players[0].coins = 2;
    players[0].prizeCoins = 3;
    players[1].totalScore = 3;
    players[2].totalScore = 3;
    players[3].totalScore = 1;
    runEngineTickAt(400000);
    assert.equal(gameEngine.state, 'score');
    assert.equal(gameEngine.pausedState, 0);
    assert.equal(gameEngine.gameEndReason, 'somebodyWon');
    assert.equal(gameEngine.gameStarts, 420000);
    assert.equal(gameEngine.scoreState, 0);
    assert.equal(players[0].coins, 8, 'winner minimum coins are applied before prize coins');
    assert.equal(players[0].coinsUser, 8);
    assert.deepEqual(players.map((player) => player.place), [1, 2, 2, 3]);
    assert.deepEqual(gameEngine.scorePlayers.map((score) => ({
      username: score.username,
      place: score.place,
      expression: score.expression,
      showWinBin: score.showWinBin,
    })), [
      { username: 'player-1', place: 1, expression: 'happy', showWinBin: true },
      { username: 'player-2', place: 2, expression: 'normal', showWinBin: true },
      { username: 'player-3', place: 2, expression: 'normal', showWinBin: true },
      { username: 'player-4', place: 3, expression: 'sad', showWinBin: false },
    ]);

    gameEngine.gameEndReason = null;
    gameEngine.gameStarts = 500000;
    gameEngine.round = 1;
    runEngineTickAt(502000);
    assert.equal(gameEngine.state, 'score', 'equality does not cross the strict round boundary');
    assert.equal(gameEngine.round, 1);

    runEngineTickAt(502001);
    assert.equal(gameEngine.state, 'game');
    assert.equal(gameEngine.round, 2);
    assert.equal(gameEngine.showingGoal, 60, 'the game block was skipped before score starts the round');
    assert.equal(gameEngine.pausedState, 0);
    assert.equal(gameEngine.won, null);
    assert.deepEqual(players.map((player) => player.totalScore), [5, 3, 3, 1]);
    assert.deepEqual(players.map((player) => player.lives), [3, 3, 3, 3]);
  });
});
