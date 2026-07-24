import {
  dropPlayerEntity,
  hitPlayerByBasketball,
  hitPlayerByBowlingBall,
  hitPlayerByEnemy,
  hitPlayerByFloor,
  playerEntersTrashcan as enterPlayerIntoTrashcan,
  setPlayerStarred,
  unStunPlayer,
} from './player-state.js';

export function nextRandom(world) {
  let value = Number(world.rngState) >>> 0;
  if (value === 0) value = 1;
  value ^= value << 13;
  value ^= value >>> 17;
  value ^= value << 5;
  world.rngState = value >>> 0;
  return world.rngState / 0x100000000;
}

function randomIndex(world, length) {
  return Math.min(Math.floor(nextRandom(world) * length), length - 1);
}

function chooseTrashcanItem(world) {
  const enabled = world.settings.itemSettings ?? {
    coin: 1, star: 1, bowlingball: 1, heart: 1, tnt: 1,
  };
  const chances = [
    ['coin', 6], ['star', 9], ['bowlingball', 6], ['heart', 18], ['tnt', 6],
  ].filter(([name]) => enabled[name]);
  const totalChance = chances.reduce((total, [, denominator]) => total * denominator, 1);
  let roll = Math.floor(nextRandom(world) * totalChance) + 1;
  for (const [name, denominator] of chances) {
    const weight = totalChance / denominator;
    if (roll <= weight) return name;
    roll -= weight;
  }
  return 'fish';
}

function chooseEggContent(world) {
  return ['coin', 'star', 'heart'][randomIndex(world, 3)];
}

export function createFloorState(id, x, y, width) {
  return { id, x, y, width, height: 64 };
}

export function hitFloor(world, floor, hitX, sourceId = null) {
  if (hitX < floor.x - 64) hitX += world.level.width;
  else if (hitX > floor.x + floor.width + 64) hitX -= world.level.width;
  if (hitX < floor.x - 64 || hitX > floor.x + floor.width + 64) return null;

  const id = `floor-effect:${world.nextEntityId++}`;
  world.floorEffects[id] = {
    id,
    floorId: floor.id,
    x: hitX,
    sourceId,
    tick: world.phaseTick,
    age: 0,
  };
  const hitMargin = 70;
  for (const player of Object.values(world.players)) {
    if (player && player.y + player.height === floor.y
      && player.x - hitMargin <= hitX && player.x + player.width + hitMargin >= hitX) {
      hitPlayerByFloor(world, player, hitX);
    }
  }
  for (const enemy of Object.values(world.enemies)) {
    if (enemy && enemy.y + enemy.height === floor.y
      && enemy.x - hitMargin <= hitX && enemy.x + enemy.width + hitMargin >= hitX) {
      hitEnemyByFloor(enemy, hitX);
    }
  }
  for (const item of Object.values(world.items)) {
    if (item && item.y + item.height === floor.y
      && item.x - hitMargin <= hitX && item.x + item.width + hitMargin >= hitX
      && item.character === 'coin' && item.sprite !== 'gain') {
      const sourcePlayer = world.players[sourceId];
      if (sourcePlayer) {
        item.speedX = 0;
        item.disappearing = false;
        item.sprite = 'gain';
        item.disappearsIn = 10;
        sourcePlayer.coins += 1;
      }
    }
  }
  return world.floorEffects[id];
}

function hitEnemyByFloor(enemy, hitX) {
  if (enemy.kicked) return;
  if (enemy.stunned) {
    enemy.stunned = 0;
    enemy.sprite = `walk_${enemy.direction}`;
  } else {
    enemy.stunned = 180;
    enemy.sprite = 'stunned';
  }
  enemy.y -= enemy.height;
  enemy.speedY = -50;
  const enemyMidX = enemy.x + Math.round(enemy.width / 2);
  enemy.speedX = Math.round((enemyMidX - hitX) / 3);
}

export function createLevelState(levelId = 0) {
  const hard = levelId === 1;
  const width = hard ? 5460 : 2730;
  const height = hard ? 4096 : 2048;
  const floorRecords = hard ? [
    [-128, height - 64, (width + 128) / 2 - 200],
    [(width + 128) / 2 + 200, height - 64, (width + 128) / 2 - 200],
    [-128, height - 576, 1678],
    [width - 1550, height - 576, 1550],
    [Math.round(width / 4), height - 1088, Math.round(width / 2)],
    [-128, height - 1600, 1578],
    [width - 1450, height - 1600, 1450],
  ] : [
    [-128, height - 64, width + 128],
    [-128, Math.round(height * 3 / 4) - 64, 1078],
    [width - 950, Math.round(height * 3 / 4) - 64, 950],
    [Math.round(width / 4), Math.round(height / 2) - 64, Math.round(width / 2)],
    [-128, Math.round(height / 4) - 64, 1278],
    [width - 1150, Math.round(height / 4) - 64, 1150],
  ];
  return {
    id: hard ? 1 : 0,
    width,
    height,
    floors: Object.fromEntries(floorRecords.map(([x, y, floorWidth], index) => {
      const id = index === 0 ? 'ground' : `floor:${index}`;
      return [id, createFloorState(id, x, y, floorWidth)];
    })),
    playerSpawns: {
      0: { x: 500, y: height - 320, direction: 'right' },
      1: { x: width - 628, y: height - 320, direction: 'left' },
      2: { x: 700, y: height - 832, direction: 'right' },
      3: { x: width - 828, y: height - 832, direction: 'left' },
    },
    enemySpawns: [
      { x: -128, y: height - 1984, direction: 'right' },
      { x: hard ? width : width - 128, y: height - 1984, direction: 'left' },
    ],
    trashcanSpawns: hard
      ? [{ x: width / 2 - 99, y: height - 448 }, { x: width / 2 - 99, y: height - 1472 }]
      : [{ x: width / 2 - 99, y: height - 448 }],
  };
}

export function createEnemyState(id, character, x, y, direction = 'right') {
  const standardSpeedX = character === 'trashbag' ? 20 : 15;
  return {
    entityType: 'enemy',
    id,
    character,
    sprite: `walk_${direction}`,
    x,
    y,
    lastX: x,
    lastY: y,
    width: 128,
    height: 128,
    speedX: direction === 'left' ? -standardSpeedX : standardSpeedX,
    speedY: 0,
    standardSpeedX,
    standardJumpTime: 40,
    nextJumpIn: 20,
    jumpSpeed: -50,
    angriness: 0,
    maxSpeedX: standardSpeedX,
    maxSpeedY: 250,
    gravitySpeed: 16,
    floating: 0,
    direction,
    stunned: 0,
    kicked: 0,
    beingHeld: false,
    beingHeldId: null,
    intrashcan: false,
    trashcanId: null,
    respawnIn: 0,
    angle: 0,
    onFloor: false,
  };
}

export function queueEnemyRespawn(world, enemy) {
  const spawn = world.level.enemySpawns[randomIndex(world, world.level.enemySpawns.length)];
  const id = `enemy:${world.nextEntityId++}`;
  world.spawnQueue.push([id, enemy.character, spawn.x, spawn.y, spawn.direction].join('|'));
  world.enemies[enemy.id] = null;
}

function trashcanLeft(trashcan, extraMargin = false) {
  return trashcan.x + 68 - (extraMargin ? 50 : 0);
}

function trashcanRight(trashcan, extraMargin = false) {
  return trashcan.x + trashcan.width - 68 + (extraMargin ? 50 : 0);
}

function resolveSolidCollisions(world, entity, kind) {
  const lastX = entity.x;
  const lastY = entity.y;
  const nextX = entity.x + entity.speedX;
  const nextY = entity.y + entity.speedY;
  let onFloor = false;

  for (const floor of Object.values(world.level.floors)) {
    if (nextX + entity.width >= floor.x && lastX + entity.width < floor.x
      && nextY + entity.height > floor.y && nextY < floor.y - floor.height) {
      entity.x = floor.x - entity.width;
      entity.speedX = -entity.speedX;
    } else if (nextX <= floor.x + floor.width && lastX > floor.x + floor.width
      && nextY + entity.height > floor.y && nextY < floor.y - floor.height) {
      entity.x = floor.x + floor.width;
      entity.speedX = -entity.speedX;
    } else if (entity.kicked < 2 && floor.x < lastX + entity.width
      && floor.x + floor.width > nextX && nextY + entity.height >= floor.y
      && lastY + entity.height <= floor.y) {
      onFloor = true;
      entity.y = floor.y - entity.height;
      if (kind !== 'item' || entity.character !== 'basketball' || entity.speedY < 2) {
        entity.speedY = 0;
      }
    } else if (floor.x < nextX + entity.width && floor.x + floor.width > nextX
      && nextY <= floor.y + floor.height && lastY > floor.y + floor.height) {
      hitFloor(
        world,
        floor,
        entity.x + Math.round(entity.width / 2),
        entity.floorHitSourceId ?? null,
      );
      entity.y = floor.y + floor.height;
      entity.speedY = 0;
      if (kind === 'enemy') entity.floating = 6;
    }
  }

  if (entity.kicked !== 2) {
    for (const trashcan of Object.values(world.trashcans)) {
      if (!trashcan) continue;
      const top = trashcanTop(trashcan);
      if (!trashcanAvailable(trashcan)) {
        if (trashcanLeft(trashcan) < lastX + entity.width
          && trashcanRight(trashcan) > nextX
          && nextY + entity.height >= top && lastY + entity.height <= top) {
          onFloor = true;
          entity.y = top - entity.height;
          entity.speedY = 0;
        }
      } else {
        const extraMargin = kind === 'enemy';
        if (trashcanLeft(trashcan, extraMargin) < lastX + entity.width
          && trashcanRight(trashcan, extraMargin) > nextX
          && nextY + entity.height >= top && lastY + entity.height <= top) {
          if (kind === 'enemy') enemyEntersTrashcan(trashcan, entity);
          else itemEntersTrashcan(trashcan, entity);
        }
      }
    }
  }
  return onFloor;
}

export function updateEnemy(world, enemy) {
  enemy.lastX = enemy.x;
  enemy.lastY = enemy.y;
  enemy.x = parseInt(enemy.x, 10);
  enemy.speedX = parseInt(enemy.speedX, 10);
  if (enemy.beingHeld) return;
  if (enemy.nextJumpIn > 0) enemy.nextJumpIn -= 1;
  if (enemy.intrashcan) {
    enemy.angle -= enemy.angle % 90;
    if (enemy.respawnIn > 0) {
      enemy.respawnIn -= 1;
      return;
    }
    queueEnemyRespawn(world, enemy);
    return;
  }
  if (enemy.kicked === 0 && !enemy.stunned && enemy.character === 'robdeprop') {
    enemy.angle += enemy.direction === 'right' ? 20 : -20;
  }
  if (enemy.kicked === 1) {
    if (enemy.speedX > 0) {
      enemy.direction = 'right';
      enemy.angle -= 30;
    } else {
      enemy.direction = 'left';
      enemy.angle += 30;
    }
  }
  if (enemy.kicked === 2) enemy.angle += enemy.direction === 'right' ? 40 : -40;

  const onFloor = resolveSolidCollisions(world, enemy, 'enemy');
  enemy.onFloor = onFloor;
  if (onFloor && enemy.kicked === 1) {
    enemy.kicked = 2;
    enemy.speedX = 0;
    enemy.speedY = -20;
  } else if (onFloor && enemy.stunned) {
    enemy.speedX = 0;
    enemy.sprite = 'stunned';
  } else if (onFloor && enemy.character === 'trashbag') {
    enemy.speedX = 0;
    enemy.sprite = `stand_${enemy.direction}`;
    if (enemy.nextJumpIn === 0) {
      enemy.speedY = enemy.jumpSpeed;
      enemy.nextJumpIn = enemy.standardJumpTime
        - Math.round(enemy.standardJumpTime / 4 * enemy.angriness);
      enemy.speedX = enemy.direction === 'right' ? enemy.maxSpeedX : -enemy.maxSpeedX;
      enemy.sprite = `walk_${enemy.direction}`;
    }
  } else if (onFloor) {
    enemy.speedX = enemy.direction === 'right' ? enemy.maxSpeedX : -enemy.maxSpeedX;
    enemy.sprite = `walk_${enemy.direction}`;
  }
  enemy.y += enemy.speedY;
  if (!onFloor) {
    if (enemy.floating > 0) enemy.floating -= 1;
    if (enemy.floating <= 0 && enemy.speedY < enemy.maxSpeedY) enemy.speedY += enemy.gravitySpeed;
  }
  if (enemy.stunned > 0 && !enemy.kicked) {
    enemy.stunned -= 1;
    if (enemy.stunned === 0) {
      if (enemy.angriness < 3) enemy.angriness += 1;
      enemy.angle -= enemy.angle % 360;
      enemy.sprite = `walk_${enemy.direction}`;
      enemy.maxSpeedX = Math.round(
        enemy.standardSpeedX * ((enemy.angriness + 2) / 2),
      );
    }
  }
  enemy.x += enemy.speedX;
  if (enemy.stunned && enemy.sprite !== 'stunned') enemy.sprite = 'stunned';
  if (enemy.y > world.level.height) {
    queueEnemyRespawn(world, enemy);
    return;
  }
  if (enemy.y > world.level.height - 512
    && (enemy.x > world.level.width - 128 || enemy.x < -128)) {
    queueEnemyRespawn(world, enemy);
    return;
  }
  if (enemy.x > world.level.width - 128) enemy.x -= world.level.width;
  if (enemy.x < -128) enemy.x += world.level.width;
}

export function enemyContactsPlayer(world, enemy, player) {
  if (enemy.stunned || enemy.kicked || enemy.intrashcan) return false;
  return hitPlayerByEnemy(world, player);
}

function enemyOverlapsPlayer(enemy, player) {
  return enemy.x - 50 + enemy.width >= player.x
    && enemy.x <= player.x + player.width - 50
    && enemy.y + enemy.height >= player.y
    && enemy.y <= player.y + player.height;
}

function flipEnemyDirection(enemy, newDirection = null) {
  if (enemy.kicked) return;
  enemy.speedX = -enemy.speedX;
  if (newDirection) {
    enemy.direction = newDirection;
    return;
  }
  enemy.direction = enemy.direction === 'right' ? 'left' : 'right';
}

function enemiesOverlap(first, second) {
  return first.x - 50 + first.width >= second.x
    && first.x <= second.x + second.width - 50
    && first.y + first.height >= second.y
    && first.y <= second.y + second.height;
}

export function resolveEnemyCollision(first, second) {
  if (first.id === second.id || first.beingHeld || second.beingHeld
    || !enemiesOverlap(first, second)) return false;
  let midX = 0;
  let firstDirection = 'left';
  let secondDirection = 'left';
  const sameDirection = (first.speedX >= 0 && second.speedX >= 0)
    || (first.speedX <= 0 && second.speedX <= 0);
  if (sameDirection) {
    if (Math.abs(first.speedX) >= Math.abs(second.speedX)) {
      midX = first.speedX > 0 ? second.x - 64 : second.x + 64;
    } else {
      midX = second.speedX > 0 ? first.x - 64 : first.x + 64;
    }
  } else {
    midX = Math.round((first.x + second.x) / 2);
  }
  if (first.speedX >= second.speedX) {
    first.x = midX - 64;
    second.x = midX + 64;
    secondDirection = 'right';
  } else {
    first.x = midX + 64;
    second.x = midX - 64;
    firstDirection = 'right';
  }
  flipEnemyDirection(first, firstDirection);
  flipEnemyDirection(second, secondDirection);
  return true;
}

function interactEnemyWithPlayer(enemy, player, stunOnKick = false, holdHeld = player.input.hold) {
  if (holdHeld && !player.holding && !player.stunned && !player.starred) {
    player.holding = true;
    player.holdingId = enemy.id;
    player.holdingType = 'enemy';
    player.holdTicksLeft = 200;
    enemy.beingHeld = true;
    enemy.beingHeldId = player.id;
    enemy.speedX = 0;
    enemy.speedY = 0;
    return 'pickup';
  }
  if (enemy.kicked === 2) return null;
  if (stunOnKick) enemy.stunned = 180;
  if (player.speedX - enemy.speedX > 0) {
    enemy.x = player.x + player.width;
    enemy.speedX = Math.round(player.maxSpeedX * 1.5) + Math.round(player.speedX / 2);
  } else {
    enemy.x = player.x - enemy.width;
    enemy.speedX = -Math.round(player.maxSpeedX * 1.5) + Math.round(player.speedX / 2);
  }
  enemy.speedY = -70;
  enemy.kicked = 1;
  return 'kick';
}

export function resolveEnemyPlayerCollision(world, enemy, player, getHoldHeld = null) {
  if (enemy.beingHeld || enemy.kicked >= 2 || enemy.intrashcan || player.intrashcan
    || player.lives <= 0 || player.beingHeld || !enemyOverlapsPlayer(enemy, player)) return false;
  if (!enemy.stunned) {
    if (!player.invincibility && !player.starred) {
      flipEnemyDirection(enemy);
      hitPlayerByEnemy(world, player);
    } else if (player.starred) {
      interactEnemyWithPlayer(enemy, player, true, false);
    }
  } else {
    const canPickUp = !player.holding && !player.stunned && !player.starred;
    interactEnemyWithPlayer(enemy, player, false,
      getHoldHeld && canPickUp ? getHoldHeld(player) : player.input.hold);
  }
  return true;
}

export function postUpdateEnemy(world, enemy) {
  if (!enemy.beingHeld) return;
  const holder = world.players[enemy.beingHeldId];
  if (!holder || holder.holdingType !== 'enemy' || holder.holdingId !== enemy.id) {
    enemy.beingHeld = false;
    enemy.beingHeldId = null;
    return;
  }
  enemy.x = holder.direction === 'right'
    ? holder.x + holder.width - 30
    : holder.x - enemy.width + 30;
  enemy.y = holder.y + Math.round(holder.height / 2) - Math.round(enemy.height / 2);
}

export function createItemState(id, character = 'egg', overrides = {}) {
  return {
    entityType: 'item',
    id,
    character,
    sprite: 'normal',
    x: 0,
    y: 0,
    lastX: 0,
    lastY: 0,
    width: 128,
    height: 128,
    speedX: 0,
    speedY: 0,
    maxSpeedX: 15,
    bowlingBallSpeedX: 50,
    maxSpeedY: 250,
    gravitySpeed: 16,
    direction: 'right',
    kicked: 0,
    beingHeld: false,
    beingHeldId: null,
    intrashcan: false,
    disappearsIn: 0,
    disappearing: false,
    itemInside: null,
    angle: 0,
    moving: false,
    onFloor: false,
    ...overrides,
  };
}

export function breakEgg(world, egg) {
  if (egg.sprite === 'broken') return null;
  egg.sprite = 'broken';
  egg.disappearing = true;
  egg.disappearsIn = 10;
  const id = `item:${world.nextEntityId++}`;
  const itemInside = egg.itemInside ?? chooseEggContent(world);
  egg.itemInside = itemInside;
  const inside = createItemState(id, itemInside, {
    x: egg.x,
    y: egg.y,
    speedY: -30,
    disappearsIn: 100,
  });
  world.items[id] = inside;
  return inside;
}

export function collectItem(world, item, player) {
  if (item.sprite === 'gain') return false;
  switch (item.character) {
    case 'coin':
      player.coins += 1;
      break;
    case 'egg':
      breakEgg(world, item);
      return true;
    case 'star':
      setPlayerStarred(player, 160);
      break;
    case 'heart':
      player.lives += 1;
      break;
    case 'fish':
      item.speedX = player.speedX + (item.speedX > player.speedX ? -60 : 60);
      item.speedY = -40;
      item.kicked = 1;
      return true;
    case 'bowlingball':
      hitPlayerByBowlingBall(world, player, item);
      return true;
    case 'basketball':
      hitPlayerByBasketball(world, player, item);
      return true;
    case 'tnt':
      return true;
    default:
      return false;
  }
  item.disappearing = false;
  item.sprite = 'gain';
  item.disappearsIn = 10;
  return true;
}

function itemOverlapsPlayer(item, player) {
  return item.x - 50 + item.width >= player.x
    && item.x <= player.x + player.width - 50
    && item.y + item.height >= player.y
    && item.y <= player.y + player.height;
}

function itemCanBePickedUp(item, player) {
  return !player.holding && !player.stunned && !player.beingHeld
    && !['star', 'coin', 'heart'].includes(item.character)
    && (item.character !== 'bowlingball' || item.speedX === 0)
    && (item.character !== 'egg' || item.sprite !== 'broken');
}

export function resolveItemPlayerCollision(world, item, player, getHoldHeld = null) {
  if (item.intrashcan || player.intrashcan || item.beingHeld || player.lives <= 0
    || !itemOverlapsPlayer(item, player)
    || (player.holding && player.holdingType === 'item' && player.holdingId === item.id)) {
    return false;
  }
  if (itemCanBePickedUp(item, player)
    && (getHoldHeld ? getHoldHeld(player) : player.input.hold)) {
    player.holding = true;
    player.holdingId = item.id;
    player.holdingType = 'item';
    player.holdTicksLeft = 200;
    item.beingHeld = true;
    item.beingHeldId = player.id;
    item.angle -= item.angle % 360;
    item.speedX = 0;
    item.speedY = 0;
    return true;
  }
  return collectItem(world, item, player);
}

function itemOverlapsEnemy(item, enemy) {
  return item.x - 50 + item.width >= enemy.x
    && item.x <= enemy.x + enemy.width - 50
    && item.y + item.height >= enemy.y
    && item.y <= enemy.y + enemy.height;
}

export function resolveBowlingBallEnemyCollision(ball, enemy) {
  if (ball.character !== 'bowlingball' || ball.intrashcan || ball.beingHeld
    || enemy.intrashcan || enemy.beingHeld || !itemOverlapsEnemy(ball, enemy)
    || (enemy.holding && enemy.holdingType === 'item' && enemy.holdingId === ball.id)) {
    return false;
  }
  if (!enemy.stunned && ball.speedX === 0) {
    const extraSpeed = enemy.direction === 'left' ? -40 : 40;
    ball.speedX = enemy.speedX + extraSpeed;
    ball.speedY = -40;
    ball.kicked = 1;
  } else {
    enemy.kicked = 1;
    enemy.speedX = Math.round(ball.speedX / 3 * 2);
    enemy.speedY = -40;
  }
  return true;
}

export function updateItem(world, item) {
  item.x = parseInt(item.x, 10);
  item.y = parseInt(item.y, 10);
  item.lastX = item.x;
  item.lastY = item.y;
  item.speedX = parseInt(item.speedX, 10);
  item.speedY = parseInt(item.speedY, 10);
  if (item.character === 'bowlingball' && item.maxSpeedX !== item.bowlingBallSpeedX) {
    item.maxSpeedX = item.bowlingBallSpeedX;
  }
  if (item.beingHeld) return;
  if (item.disappearsIn > 0) {
    item.disappearsIn -= 1;
    if (item.disappearsIn === 0) {
      world.items[item.id] = null;
      return;
    }
  }
  if (item.sprite === 'gain' || item.intrashcan) return;
  if (item.kicked === 1 && item.character !== 'tnt' && item.character !== 'bowlingball') {
    if (item.speedX > 0) {
      item.direction = 'right';
      item.angle -= 30;
    } else {
      item.direction = 'left';
      item.angle += 30;
    }
  }
  if (item.kicked === 2 && item.character !== 'egg' && item.character !== 'tnt') {
    item.angle += item.direction === 'right' ? 40 : -40;
  } else if (item.kicked === 2 && item.character === 'egg') {
    item.angle -= item.angle % 360;
  }
  if (item.speedX > 0) item.direction = 'right';
  else if (item.speedX < 0) item.direction = 'left';
  if (item.character === 'bowlingball' && item.speedX !== 0) {
    item.angle += item.direction === 'right' ? 40 : -40;
  }
  if (item.character === 'basketball' && item.speedX !== 0) {
    item.angle += item.speedX * 2;
  }
  const onFloor = resolveSolidCollisions(world, item, 'item');
  item.onFloor = onFloor;
  if (onFloor && item.kicked === 1) {
    if (item.character !== 'bowlingball' && item.character !== 'basketball') item.kicked = 2;
    if (!['egg', 'bowlingball', 'basketball'].includes(item.character)) {
      item.speedX = 0;
      item.speedY = -20;
    }
  }
  if (onFloor && item.character === 'egg' && item.sprite === 'normal') breakEgg(world, item);
  if (onFloor && item.character === 'tnt' && item.sprite === 'normal') {
    item.sprite = 'explosion';
    item.disappearing = true;
    item.disappearsIn = 10;
    item.speedX = 0;
    item.speedY = 0;
  }
  if (onFloor && item.character !== 'basketball') item.speedX = item.moving
    ? (item.direction === 'right' ? item.maxSpeedX : -item.maxSpeedX)
    : 0;
  if (!(item.character === 'basketball' && onFloor && item.speedY > 2)) item.y += item.speedY;
  else item.speedY = 0;
  if (!onFloor && !(item.character === 'egg' && item.sprite === 'broken')
    && item.speedY < item.maxSpeedY) item.speedY += item.gravitySpeed;
  item.x += item.speedX;
  if (item.disappearsIn === 50) item.disappearing = true;
  if (item.y > world.level.height - 512
    && (item.x > world.level.width - 128 || item.x < 128)) {
    world.items[item.id] = null;
    return;
  }
  if (item.x > world.level.width - 128) item.x -= world.level.width;
  if (item.x < -128) item.x += world.level.width;
}

export function postUpdateItem(world, item) {
  if (!item.beingHeld) return;
  const holder = world.players[item.beingHeldId];
  if (!holder || holder.holdingType !== 'item' || holder.holdingId !== item.id) {
    item.beingHeld = false;
    item.beingHeldId = null;
    return;
  }
  item.x = holder.direction === 'right'
    ? holder.x + holder.width - 30
    : holder.x - item.width + 30;
  item.y = holder.y + Math.round(holder.height / 2) - Math.round(item.height / 2);
}

export function createTrashcanState(id, x, y) {
  return {
    character: 'trashcan',
    id,
    x,
    y,
    width: 198,
    height: 408,
    inX: x + Math.round(198 / 2) - 64,
    sprite: 'open',
    holding: false,
    holdingId: null,
    strugglesLeft: 0,
    struggleRestricted: 0,
    availableIn: 0,
    spriteToClosed: 0,
    forceQuit: 0,
    ejectCoins: 0,
    stayClosed: false,
    openToRelease: 0,
  };
}

export function trashcanTop(trashcan) {
  return trashcan.y + 92;
}

export function trashcanAvailable(trashcan) {
  return !trashcan.holding && !trashcan.availableIn && !trashcan.stayClosed;
}

export function playerEntersTrashcan(world, trashcan, player) {
  return enterPlayerIntoTrashcan(world, trashcan, player);
}

export function enemyEntersTrashcan(trashcan, enemy) {
  if (!trashcanAvailable(trashcan)) return false;
  enemy.intrashcan = true;
  enemy.trashcanId = trashcan.id;
  enemy.respawnIn = 10;
  enemy.x = trashcan.inX;
  enemy.y = trashcanTop(trashcan) + 10;
  enemy.speedX = 0;
  enemy.speedY = 0;
  enemy.angle = 0;
  trashcan.availableIn = 30;
  trashcan.ejectCoins += 2;
  trashcan.sprite = 'closed';
  return true;
}

export function itemEntersTrashcan(trashcan, item) {
  if (!trashcanAvailable(trashcan)) return false;
  item.intrashcan = true;
  item.disappearsIn = 5;
  item.x = trashcan.inX;
  item.y = trashcanTop(trashcan) + 10;
  item.speedX = 0;
  item.speedY = 0;
  item.angle = 0;
  trashcan.availableIn = 50;
  trashcan.sprite = 'closed';
  return true;
}

function trashcanCanOpen(world, trashcan, byForce = false) {
  let canExit = true;
  for (const player of Object.values(world.players)) {
    if (!player || player.intrashcan || player.lives <= 0) continue;
    if (trashcanLeft(trashcan) < player.x + player.width
      && trashcanRight(trashcan) > player.x
      && player.y + player.height === trashcanTop(trashcan)) {
      if (byForce) {
        player.speedY = -15;
        const playerMid = player.x + Math.round(player.width / 2);
        const trashcanMid = trashcan.x + Math.round(trashcan.width / 2);
        player.speedX += playerMid > trashcanMid ? 20 : -20;
      }
      canExit = false;
    }
  }
  return canExit;
}

function ejectTrashcanCoin(world, trashcan) {
  const id = `item:${world.nextEntityId++}`;
  let speedX = Math.floor(nextRandom(world) * 20) + 20;
  if (Math.floor(nextRandom(world) * 2) + 1 === 2) speedX = -speedX;
  world.items[id] = createItemState(id, 'coin', {
    x: trashcanLeft(trashcan),
    y: trashcanTop(trashcan) - 128,
    speedX,
    speedY: -(Math.floor(nextRandom(world) * 40) + 60),
    disappearsIn: 100,
    moving: false,
  });
}

export function playerLeavesTrashcan(world, trashcan, force = false) {
  const player = world.players[trashcan.holdingId];
  if (!player || !trashcan.holding) return false;
  player.x = trashcan.inX;
  player.y = trashcanTop(trashcan) - player.height;
  player.speedX = 0;
  player.speedY = -80;
  player.leftTrashcan = true;
  if (force) {
    player.speedX = Math.floor(nextRandom(world) * 11) + 40;
    if (Math.floor(nextRandom(world) * 2) === 1) player.speedX = -player.speedX;
  }
  player.setOutOfTrashcan = true;
  const reward = chooseTrashcanItem(world);
  const id = `item:${world.nextEntityId++}`;
  const eggContents = ['coin', 'star', 'heart'].includes(reward) ? reward : null;
  world.items[id] = createItemState(id, eggContents ? 'egg' : reward, {
    x: player.x,
    y: player.y,
    beingHeld: true,
    beingHeldId: player.id,
    itemInside: eggContents,
    moving: reward === 'bowlingball' || reward === 'basketball',
  });
  player.holding = true;
  player.holdingType = 'item';
  player.holdingId = id;
  player.holdTicksLeft = 200;
  trashcan.holding = false;
  trashcan.holdingId = null;
  trashcan.strugglesLeft = 0;
  trashcan.sprite = 'open';
  return true;
}

export function struggleTrashcan(world, trashcan, direction) {
  if (trashcan.struggleRestricted) return false;
  trashcan.struggleRestricted = 6;
  if (trashcan.strugglesLeft > 0) trashcan.strugglesLeft -= 1;
  if (trashcan.strugglesLeft === 0 && direction === 'jump') {
    if (trashcanCanOpen(world, trashcan, true)) {
      return playerLeavesTrashcan(world, trashcan);
    }
  }
  trashcan.sprite = direction === 'left' ? 'hit_left' : 'hit_right';
  trashcan.spriteToClosed = 5;
  return true;
}

export function updateTrashcan(worldOrTrashcan, maybeTrashcan = null) {
  const world = maybeTrashcan ? worldOrTrashcan : null;
  const trashcan = maybeTrashcan ?? worldOrTrashcan;
  if (trashcan.sprite !== 'closed' && trashcan.spriteToClosed > 0) {
    trashcan.spriteToClosed -= 1;
    if (trashcan.spriteToClosed === 0) trashcan.sprite = 'closed';
  }
  if (trashcan.struggleRestricted > 0) trashcan.struggleRestricted -= 1;
  if (trashcan.availableIn > 0) {
    if (trashcan.availableIn === 1) {
      if (!world || trashcanCanOpen(world, trashcan)) {
        trashcan.sprite = 'open';
        trashcan.availableIn -= 1;
        if (world) {
          while (trashcan.ejectCoins > 0) {
            trashcan.ejectCoins -= 1;
            ejectTrashcanCoin(world, trashcan);
          }
        }
      }
    } else {
      trashcan.availableIn -= 1;
    }
  }
  if (trashcan.openToRelease < -10) {
    trashcan.openToRelease = 0;
    trashcan.sprite = 'closed';
  }
  if (trashcan.openToRelease > 0 || trashcan.openToRelease < 0) {
    trashcan.openToRelease -= 1;
    if (trashcan.openToRelease === 0) {
      trashcan.openToRelease = -1;
      trashcan.sprite = 'open';
      if (world) {
        while (trashcan.ejectCoins > 0) {
          trashcan.ejectCoins -= 1;
          ejectTrashcanCoin(world, trashcan);
        }
      }
    }
  }
  if (trashcan.forceQuit > 0 && trashcan.holding) {
    trashcan.forceQuit -= 1;
    if (trashcan.forceQuit === 0 && world) playerLeavesTrashcan(world, trashcan, true);
  }
}

export function postUpdateTrashcan() {}
