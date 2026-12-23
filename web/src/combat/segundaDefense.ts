import { addVec3, distVec3, lenVec3, lerp, RAD_TO_DEG, scaleVec3, segmentSphereHit, subVec3, wrapDegrees } from '../core/math.ts';
import type { PlayerState, Vec3 } from '../core/state.ts';
import { WEAPONS_CONFIG as GUNS } from './config.ts';
import { SEGUNDA_RAIL } from './segundaRail.ts';
import { SEGUNDA_TRAIN, segundaCarPoseAt } from './segundaTrain.ts';
import { advanceBullets, createBulletPool, resetBulletPool, spawnEnemyBullet, type BulletState } from './weapons.ts';

export const SEGUNDA_DEFENSE = {
  wagon: { range: 750, socketY: 1.75 },
  crossing: { range: 650, base: { x: 35, y: SEGUNDA_RAIL.groundY + 0.36, z: -680 } },
  health: 9,
  mountHitRadius: 1.15,
  mountHitCenter: { x: 0, y: 1.1, z: 0 },
  pivotY: 1.65,
  barrelLength: 1.62,
  minRange: 90,
  maxElevation: Math.PI / 3,
  warningSec: 1.2,
  commitSec: 0.6,
  rounds: 3,
  intervalSec: 0.18,
  restSec: 2,
} as const;

export const SEGUNDA_REAR_CAR = SEGUNDA_TRAIN.cars[3];
const CFG = SEGUNDA_DEFENSE;
const IDS = ['wagon', 'crossing'] as const;
const ORIGIN = { x: 0, y: 0, z: 0 };
const PLAYER_HIT_CUE_SEC = 0.3;
export type SegundaDefenseId = typeof IDS[number];
type GunBase = { pos: Vec3; headingRad: number };
type Obstruction = (from: Vec3, to: Vec3, source: SegundaDefenseId | undefined, swept: boolean) => number;
type TargetTrack = { pos: Vec3; vel: Vec3; elapsed: number };

function createGun() {
  return {
    health: Number(CFG.health),
    disabled: false,
    yaw: 0,
    elevation: 0,
    shotAge: Infinity,
    warning: false,
    engaged: false,
    aimSec: 0,
    nextShotSec: 0,
    rounds: 0,
    track: null as TargetTrack | null,
  };
}

function resetAim(gun: ReturnType<typeof createGun>): void {
  gun.warning = false;
  gun.aimSec = 0;
  gun.rounds = 0;
  gun.track = null;
}

function trackPlayer(player: PlayerState): TargetTrack {
  return { pos: { ...player.pos }, vel: { ...player.velocity }, elapsed: 0 };
}

function barrelSolution(base: GunBase, track: TargetTrack) {
  const pivot = { ...base.pos, y: base.pos.y + CFG.pivotY };
  const predicted = addVec3(track.pos, scaleVec3(track.vel, track.elapsed));
  let aim = predicted;
  // ponytail: Fixed passes suffice at current aircraft speeds. Solve to a tolerance for faster aircraft.
  for (let pass = 0; pass < 4; pass++) {
    const time = Math.max(0, distVec3(aim, pivot) - CFG.barrelLength) / GUNS.enemyBulletSpeed;
    aim = addVec3(predicted, scaleVec3(track.vel, time));
  }
  const offset = subVec3(aim, pivot);
  const distance = lenVec3(offset);
  if (distance <= CFG.barrelLength ||
      distance - CFG.barrelLength > GUNS.enemyBulletSpeed * GUNS.enemyBulletTtlSec) return null;
  const direction = scaleVec3(offset, 1 / distance);
  const elevation = Math.asin(Math.max(-1, Math.min(1, direction.y)));
  if (elevation <= 0 || elevation > CFG.maxElevation) return null;
  const yaw = wrapDegrees((Math.atan2(direction.x, direction.z) - base.headingRad) * RAD_TO_DEG) / RAD_TO_DEG;
  const muzzle = addVec3(pivot, scaleVec3(direction, CFG.barrelLength));
  return { aim, direction, yaw, elevation, muzzle };
}

export class SegundaDefenses {
  readonly wagon = createGun();
  readonly crossing = { ...createGun(), base: { ...CFG.crossing.base } };
  readonly bullets = createBulletPool(GUNS.enemyBulletPoolSize);
  playerHit: { direction: Vec3; remainingSec: number } | null = null;
  private readonly sources = new WeakMap<BulletState, SegundaDefenseId>();

  get warning(): boolean {
    return IDS.some(id => this[id].warning);
  }

  damage(id: SegundaDefenseId, amount: number): void {
    const gun = this[id];
    gun.health = Math.max(0, gun.health - amount);
    if (gun.health === 0) {
      gun.disabled = true;
      resetAim(gun);
    }
  }

  clearFire(): void {
    this.playerHit = null;
    resetBulletPool(this.bullets);
    for (const id of IDS) {
      resetAim(this[id]);
      this[id].shotAge = Infinity;
      this[id].engaged = false;
    }
  }

  baseAt(id: SegundaDefenseId, station: number, compression: number): GunBase {
    if (id === 'crossing') return { pos: this.crossing.base, headingRad: 0 };
    const { x, y, z, headingRad } = segundaCarPoseAt(SEGUNDA_REAR_CAR, station, compression, 'west');
    return { pos: { x, y: y + CFG.wagon.socketY, z }, headingRad };
  }

  sweepMounts(
    from: Vec3,
    to: Vec3,
    prevStation: number,
    station: number,
    prevCompression: number,
    compression: number,
    radius: number,
    source?: SegundaDefenseId,
  ) {
    let nearest: { id: SegundaDefenseId; t: number } | null = null;
    for (const id of IDS) {
      if (id === source) continue;
      const previous = this.baseAt(id, prevStation, prevCompression).pos;
      const current = this.baseAt(id, station, compression).pos;
      const hit = segmentSphereHit(subVec3(from, previous), subVec3(to, current),
        CFG.mountHitCenter, CFG.mountHitRadius + radius);
      if (hit.hit && (!nearest || hit.t < nearest.t)) nearest = { id, t: hit.t };
    }
    return nearest;
  }

  step(
    player: PlayerState,
    dt: number,
    station: number,
    compression: number,
    crossingActive: boolean,
    obstructedAt: Obstruction,
    invincible: boolean,
    onShot?: (id: SegundaDefenseId, muzzle: Vec3) => void,
  ): Vec3 | null {
    let fatalHit: Vec3 | null = null;
    if (this.playerHit) {
      this.playerHit.remainingSec -= dt;
      if (this.playerHit.remainingSec <= 0) this.playerHit = null;
    }
    advanceBullets(this.bullets, dt, SEGUNDA_RAIL.groundY, (bullet, from, to) => {
      const obstruction = obstructedAt(from, to, this.sources.get(bullet), true);
      const hit = segmentSphereHit(subVec3(from, player.prevPos), subVec3(to, player.pos),
        ORIGIN, GUNS.playerHitRadius + GUNS.enemyBulletRadius);
      if (!hit.hit || obstruction <= hit.t || bullet.ttl + dt * (1 - hit.t) < 0 ||
          from.y + (to.y - from.y) * hit.t <= SEGUNDA_RAIL.groundY) return obstruction <= 1;
      const health = player.health;
      if (!invincible) player.health = Math.max(0, health - bullet.damage);
      if (player.health < health) {
        this.playerHit = { direction: scaleVec3(bullet.vel, -1), remainingSec: PLAYER_HIT_CUE_SEC };
        if (player.health === 0) {
          fatalHit = {
            x: lerp(from.x, to.x, hit.t),
            y: lerp(from.y, to.y, hit.t),
            z: lerp(from.z, to.z, hit.t),
          };
        }
      }
      return true;
    });

    if (fatalHit) return fatalHit;
    for (const id of IDS) {
      const gun = this[id];
      gun.shotAge += dt;
      gun.engaged = false;
      gun.nextShotSec = Math.max(0, gun.nextShotSec - dt);
      const base = this.baseAt(id, station, compression);
      const range = distVec3(player.pos, base.pos);
      if (gun.disabled || player.isOnGround || player.health <= 0 ||
          (id === 'crossing' && !crossingActive) || range < CFG.minRange || range > CFG[id].range) {
        resetAim(gun);
        continue;
      }

      if (gun.track) gun.track.elapsed += dt;
      const solution = barrelSolution(base, gun.track ?? trackPlayer(player));
      if (!solution || obstructedAt(solution.muzzle, solution.aim, id, false) <= 1) {
        resetAim(gun);
        continue;
      }

      gun.engaged = true;
      gun.yaw = solution.yaw;
      gun.elevation = solution.elevation;
      if (gun.rounds === 0) {
        if (gun.nextShotSec > 0) continue;
        gun.warning = true;
        gun.aimSec += dt;
        if (!gun.track && gun.aimSec >= CFG.commitSec) gun.track = trackPlayer(player);
        if (gun.aimSec < CFG.warningSec) continue;
        gun.rounds = CFG.rounds;
      }
      if (gun.nextShotSec > 0) continue;
      const bullet = spawnEnemyBullet(this.bullets, solution.muzzle, solution.direction);
      this.sources.set(bullet, id);
      onShot?.(id, solution.muzzle);
      gun.shotAge = 0;
      gun.rounds -= 1;
      gun.nextShotSec = CFG.intervalSec;
      if (gun.rounds === 0) {
        resetAim(gun);
        gun.nextShotSec = CFG.restSec;
      }
    }
    return null;
  }
}
