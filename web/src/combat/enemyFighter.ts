import {
  clamp,
  distVec3,
  dotVec3,
  normalizeVec3,
  quatFromEulerYXZDeg,
  quatLookRotation,
  quatRotateVec,
  quatSlerp,
  quatToEulerYXZDeg,
  scaleVec3,
  subVec3,
  type Quat,
} from '../core/math.ts';
import type { Vec3 } from '../core/state.ts';
import { ENEMY_CONFIG } from './config.ts';
import {
  pushExplosion,
  type CombatState,
  type EnemyFighterState,
} from './targets.ts';
import { spawnEnemyBullet } from './weapons.ts';

export interface EnemyAiStepResult {
  firedShot: boolean;
}

const WORLD_UP: Vec3 = { x: 0, y: 1, z: 0 };
const FORWARD_LOCAL: Vec3 = { x: 0, y: 0, z: -1 };

function orientationOf(enemy: EnemyFighterState): Quat {
  return quatFromEulerYXZDeg(enemy.rotationDeg.x, enemy.rotationDeg.y, enemy.rotationDeg.z);
}

function forwardOf(q: Quat): Vec3 {
  return quatRotateVec(q, FORWARD_LOCAL);
}

function turnToward(q: Quat, pos: Vec3, targetPos: Vec3, turnRate: number, dt: number): Quat {
  const dx = targetPos.x - pos.x;
  const dy = targetPos.y - pos.y;
  const dz = targetPos.z - pos.z;
  if (dx * dx + dy * dy + dz * dz < 0.01) return q;
  const desired = quatLookRotation({ x: dx, y: dy, z: dz }, WORLD_UP);
  return quatSlerp(q, desired, clamp(turnRate * dt, 0, 1));
}

// Deterministic boom-and-zoom state machine ported from enemy_fighter.gd.
export function stepEnemyFighterAI(
  enemy: EnemyFighterState,
  targetPos: Vec3 | null,
  dt: number,
): EnemyAiStepResult {
  const cfg = ENEMY_CONFIG;
  const q0 = orientationOf(enemy);

  if (!targetPos) {
    const fwd = forwardOf(q0);
    enemy.velocity.x = fwd.x * enemy.speed;
    enemy.velocity.y = fwd.y * enemy.speed;
    enemy.velocity.z = fwd.z * enemy.speed;
    enemy.pos.x += enemy.velocity.x * dt;
    enemy.pos.y += enemy.velocity.y * dt;
    enemy.pos.z += enemy.velocity.z * dt;
    return { firedShot: false };
  }

  enemy.stateTimer += dt;
  const toPlayer = subVec3(targetPos, enemy.pos);
  const dist = distVec3(enemy.pos, targetPos);
  const toDir: Vec3 = dist > 1e-6 ? scaleVec3(toPlayer, 1 / dist) : { x: 0, y: 0, z: 0 };
  const dotFwdBeforeTurn = dotVec3(forwardOf(q0), toDir);

  let q = q0;
  let firedShot = false;

  switch (enemy.aiState) {
    case 'CHASE': {
      q = turnToward(q, enemy.pos, targetPos, cfg.turnSpeed, dt);
      const fwd = forwardOf(q);
      enemy.velocity.x = fwd.x * cfg.speed;
      enemy.velocity.y = fwd.y * cfg.speed;
      enemy.velocity.z = fwd.z * cfg.speed;

      if (dist <= cfg.shootRange && dotVec3(fwd, toDir) > Math.cos(cfg.shootAngleRad)) {
        enemy.fireTimer += dt;
        if (enemy.fireTimer >= cfg.fireRate) {
          enemy.fireTimer = 0;
          firedShot = true;
        }
      } else {
        enemy.fireTimer = 0;
      }

      if (dist < cfg.closeRange && enemy.stateTimer > cfg.mergeMinChaseTimeSec) {
        enemy.aiState = 'EXTEND';
        enemy.stateTimer = 0;
        enemy.fireTimer = 0;
      }
      break;
    }
    case 'EXTEND': {
      const fwd = forwardOf(q);
      enemy.velocity.x = fwd.x * cfg.extendSpeed;
      enemy.velocity.y = fwd.y * cfg.extendSpeed;
      enemy.velocity.z = fwd.z * cfg.extendSpeed;
      enemy.fireTimer = 0;
      if (enemy.stateTimer >= cfg.extendDurationSec) {
        enemy.aiState = 'RETURN';
        enemy.stateTimer = 0;
      }
      break;
    }
    case 'RETURN': {
      q = turnToward(q, enemy.pos, targetPos, cfg.turnSpeed * cfg.returnTurnFactor, dt);
      const fwd = forwardOf(q);
      const returnSpeed = cfg.speed * 0.75;
      enemy.velocity.x = fwd.x * returnSpeed;
      enemy.velocity.y = fwd.y * returnSpeed;
      enemy.velocity.z = fwd.z * returnSpeed;
      if (dotFwdBeforeTurn > cfg.reacquireDot && enemy.stateTimer > cfg.reacquireMinTimeSec) {
        enemy.aiState = 'CHASE';
        enemy.stateTimer = 0;
        enemy.fireTimer = 0;
      }
      break;
    }
  }

  quatToEulerYXZDeg(q, enemy.rotationDeg);
  enemy.pos.x += enemy.velocity.x * dt;
  enemy.pos.y += enemy.velocity.y * dt;
  enemy.pos.z += enemy.velocity.z * dt;

  return { firedShot };
}

// Scramble: spawns the fighter at its patrol point already aimed at the player.
export function activateFighter(combat: CombatState, playerPos: Vec3): void {
  const f = combat.fighter;
  if (f.active) return;
  const spawn = ENEMY_CONFIG.spawnPos;
  f.active = true;
  f.alive = true;
  f.pos.x = spawn.x;
  f.pos.y = spawn.y;
  f.pos.z = spawn.z;
  f.prevPos.x = spawn.x;
  f.prevPos.y = spawn.y;
  f.prevPos.z = spawn.z;

  const dir = normalizeVec3(subVec3(playerPos, f.pos));
  const q = quatLookRotation(dir, WORLD_UP);
  quatToEulerYXZDeg(q, f.rotationDeg);
  f.prevRotationDeg.x = f.rotationDeg.x;
  f.prevRotationDeg.y = f.rotationDeg.y;
  f.prevRotationDeg.z = f.rotationDeg.z;

  f.velocity.x = dir.x * ENEMY_CONFIG.speed;
  f.velocity.y = dir.y * ENEMY_CONFIG.speed;
  f.velocity.z = dir.z * ENEMY_CONFIG.speed;
  f.speed = ENEMY_CONFIG.speed;
  f.health = f.maxHealth;
  f.aiState = 'CHASE';
  f.stateTimer = 0;
  f.fireTimer = 0;
  f.spawnedAtSec = combat.timeSec;
}

export function stepEnemyFighter(
  combat: CombatState,
  playerPos: Vec3 | null,
  dt: number,
  groundY: number,
  groundHeightAt?: (x: number, z: number) => number,
): void {
  const f = combat.fighter;
  if (!f.active || !f.alive) return;

  f.prevPos.x = f.pos.x;
  f.prevPos.y = f.pos.y;
  f.prevPos.z = f.pos.z;
  f.prevRotationDeg.x = f.rotationDeg.x;
  f.prevRotationDeg.y = f.rotationDeg.y;
  f.prevRotationDeg.z = f.rotationDeg.z;

  const { firedShot } = stepEnemyFighterAI(f, playerPos, dt);
  if (firedShot) {
    combat.stats.enemyShotsFired += 1;
    combat.lastEnemyShotPos.x = f.pos.x;
    combat.lastEnemyShotPos.y = f.pos.y;
    combat.lastEnemyShotPos.z = f.pos.z;
    const fwd = forwardOf(orientationOf(f));
    spawnEnemyBullet(combat.enemyBullets, {
      x: f.pos.x + fwd.x * 4.5,
      y: f.pos.y + fwd.y * 4.5,
      z: f.pos.z + fwd.z * 4.5,
    }, fwd);
  }

  const surfaceY = groundHeightAt ? Math.max(groundY, groundHeightAt(f.pos.x, f.pos.z)) : groundY;
  if (f.pos.y - ENEMY_CONFIG.groundCrashMargin <= surfaceY) {
    f.alive = false;
    pushExplosion(combat, 'fighter', { x: f.pos.x, y: surfaceY + 2, z: f.pos.z });
  }
}
