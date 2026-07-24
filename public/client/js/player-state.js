const DEFAULT_PLAYER = Object.freeze({
  id: null,
  slot: null,
  username: '',
  character: null,
  selectedCharacter: null,
  x: 0,
  y: 0,
  lastX: 0,
  lastY: 0,
  speedX: 0,
  speedY: 0,
  direction: 'right',
  sprite: 'stand_right',
  width: 128,
  height: 256,
  standardHeight: 256,
  maxSpeedX: 40,
  maxSpeedY: 100,
  accelerationX: 15,
  gravitySpeed: 16,
  extendJumpSpeed: 5,
  jumpSpeed: 115,
  floating: 0,
  stunned: 0,
  lives: 3,
  coins: 0,
  totalScore: 0,
  prizeCoins: 0,
  dead: false,
  invincibility: 0,
  starred: 0,
  onFloor: false,
  kicked: 0,
  intrashcan: false,
  setOutOfTrashcan: false,
  trashcanId: null,
  leftTrashcan: false,
  holding: false,
  holdingType: null,
  holdingId: null,
  holdTicksLeft: 0,
  beingHeld: false,
  beingHeldId: null,
  input: null,
  consumedPresses: null,
});

export function createPlayerState(overrides = {}) {
  return {
    ...DEFAULT_PLAYER,
    input: { left: false, right: false, jump: false, hold: false },
    consumedPresses: { jump: 0, left: 0, right: 0, start: 0, rematch: 0 },
    ...overrides,
    id: overrides.id ?? `player:${overrides.slot}`,
  };
}

export function preparePlayerForGame(player, spawn, lives) {
  Object.assign(player, {
    x: spawn.x,
    y: spawn.y,
    lastX: spawn.x,
    lastY: spawn.y,
    direction: spawn.direction,
    sprite: `stand_${spawn.direction}`,
    speedX: 0,
    speedY: 0,
    floating: 0,
    stunned: 0,
    height: player.standardHeight,
    lives,
    coins: 0,
    dead: false,
    invincibility: 0,
    starred: 0,
    onFloor: false,
    kicked: 0,
    intrashcan: false,
    setOutOfTrashcan: false,
    trashcanId: null,
    leftTrashcan: false,
    holding: false,
    holdingType: null,
    holdingId: null,
    holdTicksLeft: 0,
    beingHeld: false,
    beingHeldId: null,
    input: { left: false, right: false, jump: false, hold: false },
  });
  return player;
}

export function gainPlayerCoin(player) {
  player.coins += 1;
}

export function losePlayerCoin(player) {
  player.coins -= 1;
}

export function setPlayerStarred(player, ticks) {
  player.starred = ticks;
}

export function canPlayerWin(world, player) {
  if (player.coins >= world.settings.maxCoins) return true;
  if (player.intrashcan || player.lives === 0) return false;
  return player.onFloor;
}

export function winPlayer(world, player) {
  player.totalScore += 1;
  player.sprite = 'win';
  player.invincibility = 0;
  player.starred = 0;
  const playerCount = Object.values(world.players).filter(Boolean).length;
  player.prizeCoins += Math.max(playerCount - 1, 0);
}

export function losePlayer(player) {
  player.invincibility = 0;
  player.starred = 0;
  if (player.sprite === 'walk_right') player.sprite = 'stand_right';
  if (player.sprite === 'walk_left') player.sprite = 'stand_left';
}

export function unStunPlayer(player) {
  if (!player.stunned) return false;
  player.stunned = 0;
  player.height = player.standardHeight;
  player.y -= Math.round(player.standardHeight / 2);
  return true;
}

function heldCollection(world, type) {
  if (type === 'player') return world.players;
  if (type === 'enemy') return world.enemies;
  if (type === 'item') return world.items;
  return null;
}

export function dropPlayerEntity(world, player) {
  if (!player.holding) return false;
  const collection = heldCollection(world, player.holdingType);
  const held = collection?.[player.holdingId];
  if (held) {
    held.beingHeld = false;
    held.beingHeldId = null;
    held.y = player.y;
    held.x = player.direction === 'right'
      ? player.x + player.width
      : player.x - (held.width ?? 128);
    if (player.holdingType === 'player') {
      held.height = held.standardHeight;
      held.stunned = 0;
    }
    if (player.holdingType === 'item') held.kicked = 0;
  }
  player.holding = false;
  player.holdingType = null;
  player.holdingId = null;
  player.holdTicksLeft = 0;
  return true;
}

export function throwPlayerEntity(world, player) {
  if (!player.holding) return false;
  const collection = heldCollection(world, player.holdingType);
  const held = collection?.[player.holdingId];
  if (held) {
    held.beingHeld = false;
    held.beingHeldId = null;
    held.x = player.direction === 'right'
      ? player.x + player.width
      : player.x - (held.width ?? 128);
    held.speedX = player.direction === 'right'
      ? Math.round(player.maxSpeedX * 1.5) + Math.round(player.speedX / 2)
      : -Math.round(player.maxSpeedX * 1.5) + Math.round(player.speedX / 2);
    held.speedY = player.holdingType === 'item'
      ? -20
      : Math.max(Math.round(player.speedY / 2), 0) - 20;
    held.kicked = 1;
  }
  player.holding = false;
  player.holdingType = null;
  player.holdingId = null;
  player.holdTicksLeft = 0;
  return true;
}

export function stunPlayer(world, player) {
  if (player.stunned || player.invincibility || player.starred) return false;
  player.height = Math.round(player.standardHeight / 2);
  player.stunned = 70;
  if (player.holding) dropPlayerEntity(world, player);
  return true;
}

export function interactPlayers(world, player, otherPlayer, holdHeld = player.input.hold) {
  if (holdHeld && !player.holding) {
    player.holding = true;
    player.holdingType = 'player';
    player.holdingId = otherPlayer.id;
    player.holdTicksLeft = 200;
    otherPlayer.beingHeld = true;
    otherPlayer.beingHeldId = player.id;
    otherPlayer.speedX = 0;
    otherPlayer.speedY = 0;
    return 'pickup';
  }

  const kickRight = player.speedX - otherPlayer.speedX > 0;
  otherPlayer.x = kickRight ? player.x + player.width : player.x - otherPlayer.width;
  otherPlayer.speedX = kickRight
    ? Math.round(player.maxSpeedX * 1.5) + Math.round(player.speedX / 2)
    : -Math.round(player.maxSpeedX * 1.5) + Math.round(player.speedX / 2);
  otherPlayer.speedY = -70;
  otherPlayer.kicked = 1;
  return 'kick';
}

export function playersCollide(first, second) {
  return first.x - 50 + first.width >= second.x
    && first.x <= second.x + second.width - 50
    && first.y + first.height >= second.y
    && first.y <= second.y + second.height;
}

export function resolvePlayerCollision(world, first, second, getHoldHeld = null) {
  if (first.lives <= 0 || second.lives <= 0 || first.beingHeld || second.beingHeld
    || first.intrashcan || second.intrashcan || !playersCollide(first, second)) return false;

  if (Boolean(first.starred) !== Boolean(second.starred)) {
    hitPlayerByEnemy(world, first.starred ? second : first);
    return true;
  }

  const verticallySeparated = first.lastY - (second.lastY + second.height) > 0
    || second.lastY - (first.lastY + first.height) > 0;
  if (verticallySeparated) {
    const upper = first.lastY <= second.lastY ? first : second;
    const lower = upper === first ? second : first;
    upper.y = lower.y - upper.height;
    upper.speedY = -100;
    lower.speedY = 100;
    stunPlayer(world, lower);
    return true;
  }

  if (Boolean(first.stunned) === Boolean(second.stunned)) {
    let collisionPowerX = first.speedX - second.speedX;
    collisionPowerX += Math.round((collisionPowerX + 10) / 2);
    const midX = Math.round((first.x + second.x) / 2);
    if (first.speedX >= second.speedX) {
      first.x = midX - 64;
      second.x = midX + 64;
    } else {
      first.x = midX + 64;
      second.x = midX - 64;
    }
    first.speedX -= collisionPowerX;
    second.speedX += collisionPowerX;
  } else if (!first.stunned && second.stunned) {
    interactPlayers(world, first, second,
      getHoldHeld && !first.holding ? getHoldHeld(first) : first.input.hold);
  } else if (!second.stunned && first.stunned) {
    interactPlayers(world, second, first,
      getHoldHeld && !second.holding ? getHoldHeld(second) : second.input.hold);
  }
  return true;
}

export function hitPlayerByEnemy(world, player) {
  if (player.invincibility || player.starred) return false;
  if (player.beingHeld) {
    const holder = world.players[player.beingHeldId];
    if (holder) dropPlayerEntity(world, holder);
  }
  player.lives -= 1;
  player.invincibility = 75;
  if (player.lives <= 0) {
    dropPlayerEntity(world, player);
    player.speedX = 0;
    player.speedY = -80;
    player.height = player.standardHeight;
    player.sprite = 'stand_down';
    player.invincibility = 0;
    player.coins = 0;
  }
  return true;
}

export function hitPlayerByFloor(world, player, hitX) {
  stunPlayer(world, player);
  player.speedY = -50;
  const playerMidX = player.x + Math.round(player.width / 2);
  player.speedX = Math.round((playerMidX - hitX) / 3);
}

export function hitPlayerByBowlingBall(world, player, ball) {
  if (player.starred || ball.speedX === 0) {
    let extraSpeed = player.starred ? 50 : 40;
    if (player.speedX < ball.speedX) {
      extraSpeed = -extraSpeed;
      ball.x = player.x - ball.width;
    } else {
      ball.x = player.x + player.width;
    }
    ball.speedX = player.speedX + extraSpeed;
    ball.speedY = -40;
    ball.kicked = 1;
    return 'kick';
  }
  if (!player.invincibility) {
    player.speedX = ball.speedX;
    player.speedY = -40;
    hitPlayerByEnemy(world, player);
    return 'hit';
  }
  return null;
}

export function hitPlayerByBasketball(world, player, ball) {
  const originalSpeedX = ball.speedX;
  const originalDirection = ball.direction;
  let extraSpeed = player.starred ? 50 : 10;
  if (player.speedX < ball.speedX) {
    extraSpeed = -extraSpeed;
    ball.x = player.x - ball.width;
  } else {
    ball.x = player.x + player.width;
  }
  ball.speedX = -ball.speedX + player.speedX + extraSpeed;
  ball.speedY = -40;
  ball.kicked = 1;
  if (!player.starred && !player.invincibility && player.direction !== originalDirection) {
    player.speedX = ball.speedX;
    player.speedY = -40 * originalSpeedX / 20;
    stunPlayer(world, player);
  }
}

export function screenEndWarpPlayer(world, player) {
  const width = world.level?.width ?? world.width;
  const height = world.level?.height ?? world.height;
  if (player.x > width - 128) player.x -= width;
  if (player.x < -128) player.x += width;
  if (player.y <= height) return;

  player.lives -= 1;
  if (player.lives < 1) {
    player.lives = 0;
    player.coins = 0;
    player.dead = true;
    world.lastDeathTick = world.phaseTick;
    return;
  }

  player.invincibility = 75;
  unStunPlayer(player);
  player.starred = 0;
  player.beingHeld = false;
  dropPlayerEntity(world, player);
  const spawn = world.level?.playerSpawns[player.slot] ?? world.playerSpawns[player.slot];
  Object.assign(player, {
    x: spawn.x,
    y: spawn.y,
    speedX: 0,
    speedY: 0,
    direction: spawn.direction,
  });
}

function trashcanTop(trashcan) {
  return trashcan.y + 92;
}

function trashcanLeft(trashcan, extraMargin = false) {
  return trashcan.x + 68 - (extraMargin ? 50 : 0);
}

function trashcanRight(trashcan, extraMargin = false) {
  return trashcan.x + trashcan.width - 68 + (extraMargin ? 50 : 0);
}

function trashcanAvailable(trashcan) {
  return !trashcan.holding && !trashcan.availableIn && !trashcan.stayClosed;
}

export function playerEntersTrashcan(world, trashcan, player) {
  if (!trashcanAvailable(trashcan)) return false;
  dropPlayerEntity(world, player);
  unStunPlayer(player);
  player.trashcanId = trashcan.id;
  player.intrashcan = true;
  player.setOutOfTrashcan = false;
  player.x = trashcan.inX;
  player.y = trashcanTop(trashcan) + 10;
  player.speedX = 0;
  player.speedY = 0;
  if (player.kicked && player.coins > 0) {
    player.coins -= 1;
    player.kicked = 0;
    trashcan.openToRelease = 5;
    trashcan.ejectCoins += 1;
  }
  trashcan.holding = true;
  trashcan.holdingId = player.id;
  trashcan.strugglesLeft = 5;
  trashcan.struggleRestricted = 20;
  trashcan.forceQuit = 400;
  trashcan.sprite = 'closed';
  return true;
}

function horizontallyOverlapsWrapped(world, floor, nextX, width) {
  const worldWidth = world.level?.width ?? world.width;
  return [floor.x, floor.x + worldWidth, floor.x - worldWidth].some((floorX) => (
    floorX < nextX + width && floorX + floor.width > nextX
  ));
}

export function updatePlayer(world, player, controls = null, hooks = {}) {
  const input = controls ?? player.input;
  const result = { jumpPressActed: false, horizontalPressActed: false };
  player.lastX = player.x;
  player.lastY = player.y;
  player.x = parseInt(player.x, 10);
  player.speedX = parseInt(player.speedX, 10);
  player.accelerationX = parseInt(player.accelerationX, 10);
  if (player.dead) return result;
  if (player.invincibility > 0) player.invincibility -= 1;
  if (player.starred > 0) player.starred -= 1;

  if (player.intrashcan) {
    if (!player.setOutOfTrashcan) return result;
    player.setOutOfTrashcan = false;
    player.intrashcan = false;
    player.trashcanId = null;
  }
  if (player.beingHeld) return result;

  if (player.holding) {
    if (player.holdTicksLeft > 0) player.holdTicksLeft -= 1;
    if (player.holdTicksLeft <= 0 && player.holdingType !== 'item') {
      dropPlayerEntity(world, player);
    } else if (!input.hold) {
      throwPlayerEntity(world, player);
    }
  }

  let attemptHop = null;
  if (input.right && !input.left && player.speedX < player.maxSpeedX && player.lives > 0) {
    if (!player.stunned) {
      if (player.speedX > 0) {
        player.speedX = Math.min(player.speedX + player.accelerationX, player.maxSpeedX);
        player.sprite = 'walk_right';
      } else {
        player.speedX += player.accelerationX;
      }
    } else if (input.horizontalPress?.axis > 0) {
      attemptHop = 'right';
    }
  } else if (input.left && !input.right && player.speedX > -player.maxSpeedX && player.lives > 0) {
    if (!player.stunned) {
      if (player.speedX < 0) {
        player.speedX = Math.max(player.speedX - player.accelerationX, -player.maxSpeedX);
        player.sprite = 'walk_left';
      } else {
        player.speedX -= player.accelerationX;
      }
    } else if (input.horizontalPress?.axis < 0) {
      attemptHop = 'left';
    }
  }

  let onFloor = false;
  const lastX = player.x;
  const lastY = player.y;
  const nextX = player.x + player.speedX;
  const nextY = player.y + player.speedY;
  const floors = world.level ? Object.values(world.level.floors) : world.floors;
  for (const floor of floors) {
    if (nextX + player.width >= floor.x && lastX + player.width < floor.x
      && nextY + player.height > floor.y && nextY < floor.y - 64 && player.lives > 0) {
      player.x = floor.x - player.width;
      player.speedX = -player.speedX;
    } else if (nextX <= floor.x + floor.width && lastX > floor.x + floor.width
      && nextY + player.height > floor.y && nextY < floor.y - 64 && player.lives > 0) {
      player.x = floor.x + floor.width;
      player.speedX = -player.speedX;
    } else if (floor.x < lastX + player.width
      && floor.x + floor.width > nextX
      && nextY + player.height >= floor.y
      && lastY + player.height <= floor.y
      && player.lives > 0) {
      onFloor = true;
      player.y = floor.y - player.height;
      const hasJumpPress = input.jumpPress !== null && input.jumpPress !== undefined;
      const startsJump = (input.jump || hasJumpPress) && !player.stunned;
      player.speedY = startsJump ? -player.jumpSpeed : 0;
      if (startsJump && hasJumpPress) result.jumpPressActed = true;
    } else if (horizontallyOverlapsWrapped(world, floor, nextX, player.width)
      && nextY <= floor.y + 64 && lastY > floor.y + 64 && player.lives > 0) {
      if (typeof hooks.hitFloor === 'function') {
        hooks.hitFloor(world, floor, player.x + Math.round(player.width / 2), player.id);
      }
      player.y = floor.y + 64;
      player.speedY = 0;
      player.floating = 6;
    }
  }

  for (const trashcan of Object.values(world.trashcans ?? {})) {
    if (!trashcan) continue;
    const top = trashcanTop(trashcan);
    if (!trashcanAvailable(trashcan)) {
      if (trashcanLeft(trashcan) < lastX + player.width
        && trashcanRight(trashcan) > nextX
        && nextY + player.height >= top && lastY + player.height <= top
        && player.lives > 0) {
        onFloor = true;
        player.y = top - player.height;
        player.speedY = (input.jump && !player.stunned) ? -player.jumpSpeed : 0;
      }
    } else if (trashcanLeft(trashcan, Boolean(player.kicked)) < lastX + player.width
      && trashcanRight(trashcan, Boolean(player.kicked)) > nextX
      && nextY + player.height >= top && lastY + player.height <= top
      && player.lives > 0 && (!player.leftTrashcan || player.kicked)) {
      playerEntersTrashcan(world, trashcan, player);
    }
  }
  player.onFloor = onFloor;
  if (onFloor) player.leftTrashcan = false;
  player.y += player.speedY;

  if (player.kicked && onFloor && !player.stunned) player.kicked = 0;
  if ((onFloor || (!onFloor && !player.stunned))
    && ((!player.stunned && input.left === input.right) || player.stunned)) {
    if (player.speedX > 0) {
      player.speedX = Math.max(player.speedX - Math.round(player.accelerationX / 3 * 2), 0);
      player.sprite = 'stand_right';
    } else if (player.speedX < 0) {
      player.speedX = Math.min(player.speedX + Math.round(player.accelerationX / 3 * 2), 0);
      player.sprite = 'stand_left';
    }
  }
  if (onFloor && Math.abs(player.speedX) > player.maxSpeedX) {
    const friction = Math.round(player.accelerationX / 3 * 2);
    player.speedX += player.speedX > 0 ? -friction : friction;
  }
  if (!onFloor) {
    if (!player.floating && !player.stunned && player.speedY < 0 && input.jump) {
      player.speedY -= player.extendJumpSpeed;
    }
    if (player.floating > 0) player.floating -= 1;
    if (player.floating <= 0 && player.speedY < player.maxSpeedY) {
      player.speedY += player.gravitySpeed;
    }
  }
  if (player.stunned && player.lives > 0) {
    player.stunned -= 1;
    if (!player.stunned) {
      player.height = player.standardHeight;
      player.y -= Math.round(player.standardHeight / 2);
    }
    if (attemptHop && onFloor) {
      player.sprite = attemptHop === 'right' ? 'stand_right' : 'stand_left';
      if (attemptHop === 'right' && player.speedX < player.maxSpeedX) {
        player.speedX += player.accelerationX;
      }
      if (attemptHop === 'left' && player.speedX > -player.maxSpeedX) {
        player.speedX -= player.accelerationX;
      }
      player.speedY = -30;
      result.horizontalPressActed = true;
    }
  }
  player.x += player.speedX;
  if (player.speedX > 0) player.direction = 'right';
  if (player.speedX < 0) player.direction = 'left';
  if (player.stunned) player.sprite = 'stunned';
  if (player.sprite === 'stunned' && !player.stunned) player.sprite = `stand_${player.direction}`;
  screenEndWarpPlayer(world, player);
  return result;
}

export function postUpdatePlayer(world, player) {
  if (!player.beingHeld || player.dead) return;
  const holder = world.players[player.beingHeldId];
  if (!holder || holder.holdingType !== 'player' || holder.holdingId !== player.id) {
    player.height = player.standardHeight;
    player.stunned = 0;
    player.beingHeld = false;
    player.beingHeldId = null;
    return;
  }
  player.x = holder.direction === 'right'
    ? holder.x + holder.width - 30
    : holder.x - player.width + 30;
  player.y = holder.y + Math.round(holder.height / 2) - Math.round(player.height / 2);
}
