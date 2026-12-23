import {
  addVec3,
  DEG_TO_RAD,
  RAD_TO_DEG,
  dotVec3,
  normalizeVec3,
  quatFromEulerYXZDeg,
  quatRotateVec,
  subVec3,
  lenVec3,
} from '../core/math.ts';
import type { Rng } from '../core/rng.ts';
import type { PlayerState, Vec3 } from '../core/state.ts';
import { BOMB_CONFIG, WEAPONS_CONFIG } from './config.ts';

export interface BulletState {
  active: boolean;
  pos: Vec3;
  prevPos: Vec3;
  vel: Vec3;
  ttl: number;
  damage: number;
}

export interface BulletPool {
  items: BulletState[];
  cursor: number;
}

export interface BombState {
  active: boolean;
  pos: Vec3;
  prevPos: Vec3;
  vel: Vec3;
  ttl: number;
  touchAssist: boolean;
}

export interface BombPool {
  items: BombState[];
  cursor: number;
}

export interface AimCandidate {
  id: string;
  pos: Vec3;
  positionAt?: (timeSec: number) => Vec3;
}

export interface GunAim {
  id: string;
  pos: Vec3;
  timeSec: number;
  errorDeg: number;
  aligned: boolean;
}

export function createBulletPool(size: number): BulletPool {
  const items: BulletState[] = [];
  for (let i = 0; i < size; i += 1) {
    items.push({
      active: false,
      pos: { x: 0, y: 0, z: 0 },
      prevPos: { x: 0, y: 0, z: 0 },
      vel: { x: 0, y: 0, z: 0 },
      ttl: 0,
      damage: 0,
    });
  }
  return { items, cursor: 0 };
}

export function resetBulletPool(pool: BulletPool): void {
  for (const item of pool.items) {
    item.active = false;
    item.ttl = 0;
  }
  pool.cursor = 0;
}

export function createBombPool(size: number): BombPool {
  const items: BombState[] = [];
  for (let i = 0; i < size; i += 1) {
    items.push({
      active: false,
      pos: { x: 0, y: 0, z: 0 },
      prevPos: { x: 0, y: 0, z: 0 },
      vel: { x: 0, y: 0, z: 0 },
      ttl: 0,
      touchAssist: false,
    });
  }
  return { items, cursor: 0 };
}

export function resetBombPool(pool: BombPool): void {
  for (const item of pool.items) {
    item.active = false;
    item.ttl = 0;
  }
  pool.cursor = 0;
}

function acquireSlot<T extends { active: boolean }>(items: T[], cursor: number): number {
  for (let i = 0; i < items.length; i += 1) {
    const idx = (cursor + i) % items.length;
    if (!items[idx]!.active) return idx;
  }
  return cursor % items.length;
}

export function spawnBullet(
  pool: BulletPool,
  pos: Vec3,
  vel: Vec3,
  ttl: number,
  damage: number,
): BulletState {
  const idx = acquireSlot(pool.items, pool.cursor);
  pool.cursor = (idx + 1) % pool.items.length;
  const b = pool.items[idx]!;
  b.active = true;
  b.pos.x = pos.x;
  b.pos.y = pos.y;
  b.pos.z = pos.z;
  b.prevPos.x = pos.x;
  b.prevPos.y = pos.y;
  b.prevPos.z = pos.z;
  b.vel.x = vel.x;
  b.vel.y = vel.y;
  b.vel.z = vel.z;
  b.ttl = ttl;
  b.damage = damage;
  return b;
}

export function playerForward(player: PlayerState): Vec3 {
  const q = quatFromEulerYXZDeg(player.rotationDeg.x, player.rotationDeg.y, player.rotationDeg.z);
  return quatRotateVec(q, { x: 0, y: 0, z: -1 });
}

export function playerGunMuzzles(player: PlayerState): Vec3[] {
  const q = quatFromEulerYXZDeg(player.rotationDeg.x, player.rotationDeg.y, player.rotationDeg.z);
  return WEAPONS_CONFIG.gunMounts.map(mount => addVec3(player.pos, quatRotateVec(q, mount)));
}

// Fires one 8-gun volley converged on aimPoint (target lock or default convergence point).
export function spawnPlayerVolley(
  pool: BulletPool,
  player: PlayerState,
  aimPoint: Vec3,
  rng: Rng,
): number {
  const cfg = WEAPONS_CONFIG;
  let spawned = 0;
  for (const muzzle of playerGunMuzzles(player)) {
    const dir = normalizeVec3(subVec3(aimPoint, muzzle));
    const sp = cfg.bulletSpreadRad;
    const jittered = normalizeVec3({
      x: dir.x + rng.range(-sp, sp),
      y: dir.y + rng.range(-sp, sp),
      z: dir.z + rng.range(-sp, sp),
    });
    spawnBullet(
      pool,
      muzzle,
      {
        x: jittered.x * cfg.bulletSpeed,
        y: jittered.y * cfg.bulletSpeed,
        z: jittered.z * cfg.bulletSpeed,
      },
      cfg.bulletTtlSec,
      cfg.bulletDamage,
    );
    spawned += 1;
  }
  return spawned;
}

export function spawnEnemyBullet(
  pool: BulletPool,
  origin: Vec3,
  direction: Vec3,
): BulletState {
  const cfg = WEAPONS_CONFIG;
  const dir = normalizeVec3(direction);
  return spawnBullet(
    pool,
    origin,
    {
      x: dir.x * cfg.enemyBulletSpeed,
      y: dir.y * cfg.enemyBulletSpeed,
      z: dir.z * cfg.enemyBulletSpeed,
    },
    cfg.enemyBulletTtlSec,
    cfg.enemyBulletDamage,
  );
}

// Advances every live bullet; onSegment returns true when the bullet was consumed by a hit.
export function advanceBullets(
  pool: BulletPool,
  dt: number,
  groundY: number,
  onSegment: (b: BulletState, p0: Vec3, p1: Vec3) => boolean,
  groundHeightAt?: (x: number, z: number) => number,
): void {
  for (const b of pool.items) {
    if (!b.active) continue;
    b.prevPos.x = b.pos.x;
    b.prevPos.y = b.pos.y;
    b.prevPos.z = b.pos.z;
    b.pos.x += b.vel.x * dt;
    b.pos.y += b.vel.y * dt;
    b.pos.z += b.vel.z * dt;
    b.ttl -= dt;
    if (onSegment(b, b.prevPos, b.pos)) {
      b.active = false;
      continue;
    }
    const surfaceY = groundHeightAt ? Math.max(groundY, groundHeightAt(b.pos.x, b.pos.z)) : groundY;
    if (b.ttl <= 0 || b.pos.y <= surfaceY) {
      b.active = false;
    }
  }
}

export function predictGunIntercept(origin: Vec3, candidate: AimCandidate): { pos: Vec3; timeSec: number } {
  let pos = candidate.pos;
  let timeSec = lenVec3(subVec3(pos, origin)) / WEAPONS_CONFIG.bulletSpeed;
  if (candidate.positionAt) {
    // ponytail: Fixed passes suffice at current target speeds. Solve to a tolerance if those speeds rise.
    for (let pass = 0; pass < 3; pass += 1) {
      pos = candidate.positionAt(timeSec);
      timeSec = lenVec3(subVec3(pos, origin)) / WEAPONS_CONFIG.bulletSpeed;
    }
  }
  return { pos, timeSec };
}

export function selectGunAim(
  player: PlayerState,
  candidates: readonly AimCandidate[],
  previousLockId?: string,
  hasClearShot?: (id: string, aim: Vec3) => boolean,
): GunAim | null {
  const forward = playerForward(player);
  const cosLimit = Math.cos(WEAPONS_CONFIG.aimAssistDeg * DEG_TO_RAD);
  let bestCos = 0;
  let best: GunAim | null = null;

  for (const c of candidates) {
    const prediction = predictGunIntercept(player.pos, c);
    if (prediction.timeSec > WEAPONS_CONFIG.bulletTtlSec) continue;
    const to = subVec3(prediction.pos, player.pos);
    const dist = lenVec3(to);
    if (dist < 1e-3) continue;
    const cosAngle = dotVec3(forward, to) / dist;
    const aligned = cosAngle >= cosLimit;
    if (aligned && hasClearShot && !hasClearShot(c.id, prediction.pos)) continue;
    if (cosAngle > bestCos || (aligned && c.id === previousLockId)) {
      best = { id: c.id, ...prediction, errorDeg: Math.acos(Math.min(1, cosAngle)) * RAD_TO_DEG, aligned };
      if (aligned && c.id === previousLockId) return best;
      bestCos = cosAngle;
    }
  }
  return best;
}

export function defaultConvergencePoint(player: PlayerState): Vec3 {
  const f = playerForward(player);
  const d = WEAPONS_CONFIG.convergenceDistance;
  return { x: player.pos.x + f.x * d, y: player.pos.y + f.y * d, z: player.pos.z + f.z * d };
}

// Release state of a bomb dropped right now (position at the rack offset, velocity inherited).
export function bombReleaseState(player: PlayerState): { pos: Vec3; vel: Vec3 } {
  const cfg = BOMB_CONFIG;
  const q = quatFromEulerYXZDeg(player.rotationDeg.x, player.rotationDeg.y, player.rotationDeg.z);
  const off = quatRotateVec(q, cfg.launchOffset);
  return {
    pos: { x: player.pos.x + off.x, y: player.pos.y + off.y, z: player.pos.z + off.z },
    vel: { x: player.velocity.x, y: player.velocity.y, z: player.velocity.z },
  };
}

export function spawnBomb(pool: BombPool, player: PlayerState, touchAssist = false): BombState {
  const cfg = BOMB_CONFIG;
  const release = bombReleaseState(player);
  const idx = acquireSlot(pool.items, pool.cursor);
  pool.cursor = (idx + 1) % pool.items.length;
  const b = pool.items[idx]!;
  b.active = true;
  b.pos.x = release.pos.x;
  b.pos.y = release.pos.y;
  b.pos.z = release.pos.z;
  b.prevPos.x = b.pos.x;
  b.prevPos.y = b.pos.y;
  b.prevPos.z = b.pos.z;
  b.vel.x = release.vel.x;
  b.vel.y = release.vel.y;
  b.vel.z = release.vel.z;
  b.ttl = cfg.ttlSec;
  b.touchAssist = touchAssist;
  return b;
}

export interface BallisticImpact {
  pos: Vec3;
  timeSec: number;
}

// Forward-integrates the same gravity/drag law as stepBombs to predict where a bomb meets impactY.
export function predictBallisticImpact(
  startPos: Vec3,
  startVel: Vec3,
  impactY: number,
  maxTimeSec = 20,
  groundHeightAt?: (x: number, z: number) => number,
): BallisticImpact {
  const cfg = BOMB_CONFIG;
  const dt = 1 / 30;
  let x = startPos.x;
  let y = startPos.y;
  let z = startPos.z;
  let vx = startVel.x;
  let vy = startVel.y;
  let vz = startVel.z;
  let t = 0;
  while (t < maxTimeSec) {
    const py = y;
    const px = x;
    const pz = z;
    vy -= cfg.gravity * dt;
    const speed = Math.hypot(vx, vy, vz);
    const drag = 1 - cfg.dragK * speed * dt;
    vx *= drag;
    vy *= drag;
    vz *= drag;
    x += vx * dt;
    y += vy * dt;
    z += vz * dt;
    t += dt;
    const floorY = groundHeightAt ? Math.max(impactY, groundHeightAt(x, z)) : impactY;
    if (y <= floorY) {
      const span = py - y;
      const frac = span > 1e-6 ? (py - floorY) / span : 1;
      return {
        pos: { x: px + (x - px) * frac, y: floorY, z: pz + (z - pz) * frac },
        timeSec: t - dt * (1 - frac),
      };
    }
  }
  return { pos: { x, y, z }, timeSec: t };
}

export function advanceBomb(b: BombState, dt: number): void {
  const cfg = BOMB_CONFIG;
  b.prevPos.x = b.pos.x;
  b.prevPos.y = b.pos.y;
  b.prevPos.z = b.pos.z;

  b.vel.y -= cfg.gravity * dt;
  const speed = lenVec3(b.vel);
  const drag = 1 - cfg.dragK * speed * dt;
  b.vel.x *= drag;
  b.vel.y *= drag;
  b.vel.z *= drag;

  b.pos.x += b.vel.x * dt;
  b.pos.y += b.vel.y * dt;
  b.pos.z += b.vel.z * dt;
  b.ttl -= dt;
}

// Ballistic bomb integration: inherits launch velocity, gravity + mild drag.
// onImpact returns true to consume the bomb (detonation handled by caller).
export function stepBombs(
  pool: BombPool,
  dt: number,
  groundY: number,
  onImpact: (b: BombState, p0: Vec3, p1: Vec3) => boolean,
  groundHeightAt?: (x: number, z: number) => number,
): void {
  for (const b of pool.items) {
    if (!b.active) continue;
    advanceBomb(b, dt);

    if (onImpact(b, b.prevPos, b.pos)) {
      b.active = false;
      continue;
    }
    const surfaceY = groundHeightAt
      ? Math.max(groundY, groundHeightAt(b.pos.x, b.pos.z))
      : groundY;
    if (b.pos.y <= surfaceY || b.ttl <= 0) {
      b.active = false;
    }
  }
}

export function blastDamageAt(
  dist: number,
  radius: number,
  maxDamage: number,
  minRatio: number,
): number {
  if (dist >= radius) return 0;
  return maxDamage * (1 - (1 - minRatio) * (dist / radius));
}
