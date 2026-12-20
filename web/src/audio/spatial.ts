import { clamp, quatFromEulerYXZDeg, quatRotateVec } from '../core/math.ts';
import type { Vec3 } from '../core/state.ts';

export interface ListenerFrame {
  pos: Vec3;
  forward: Vec3;
  up: Vec3;
  right: Vec3;
  velocity: Vec3;
}

export const SOUND_SPEED_MPS = 343;
export const FIGHTER_DOPPLER_MIN_RATE = 0.86;
export const FIGHTER_DOPPLER_MAX_RATE = 1.18;
export const ENEMY_CANNON_MIN_GAIN = 0.25;
export const ENEMY_CANNON_MAX_GAIN = 0.58;
export const ENEMY_CANNON_RANGE_M = 550;
export const WINGMAN_PROP_MAX_GAIN = 0.24;
export const WINGMAN_PROP_SECOND_GAIN = 0.22;
export const WINGMAN_PROP_REF_DISTANCE = 45;
export const WINGMAN_PROP_ROLLOFF = 1.15;
export const WINGMAN_PROP_MAX_DISTANCE = 900;
export const WINGMAN_BASE_RATES: readonly [number, number] = [0.94, 1.07];
export const BOMB_WHISTLE_GAIN = 0.36;
export const BOMB_WHISTLE_RATE_MIN = 0.98;
export const BOMB_WHISTLE_RATE_MAX = 1.04;

const LOCAL_FORWARD: Vec3 = { x: 0, y: 0, z: -1 };
const LOCAL_UP: Vec3 = { x: 0, y: 1, z: 0 };
const LOCAL_RIGHT: Vec3 = { x: 1, y: 0, z: 0 };

export function distanceBetween(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function listenerFrameFromEulerDeg(
  pos: Vec3,
  rotationDeg: Vec3,
  velocity: Vec3 = { x: 0, y: 0, z: 0 },
): ListenerFrame {
  const q = quatFromEulerYXZDeg(rotationDeg.x, rotationDeg.y, rotationDeg.z);
  return {
    pos: { x: pos.x, y: pos.y, z: pos.z },
    forward: quatRotateVec(q, LOCAL_FORWARD),
    up: quatRotateVec(q, LOCAL_UP),
    right: quatRotateVec(q, LOCAL_RIGHT),
    velocity: { x: velocity.x, y: velocity.y, z: velocity.z },
  };
}

export function stereoPan(listener: ListenerFrame, sourcePos: Vec3): number {
  const dx = sourcePos.x - listener.pos.x;
  const dy = sourcePos.y - listener.pos.y;
  const dz = sourcePos.z - listener.pos.z;
  const dist = Math.hypot(dx, dy, dz);
  if (!(dist > 1e-6)) return 0;
  const lateral = (dx * listener.right.x + dy * listener.right.y + dz * listener.right.z) / dist;
  return Number.isFinite(lateral) ? clamp(lateral, -1, 1) : 0;
}

export function inverseDistanceGain(
  distance: number,
  refDistance: number,
  rolloffFactor: number,
  maxDistance = Infinity,
): number {
  const ref = Math.max(1e-6, refDistance);
  const rolloff = Math.max(0, rolloffFactor);
  const d = Number.isFinite(distance) ? Math.max(0, distance) : 0;
  if (d <= ref) return 1;
  if (!Number.isFinite(maxDistance)) {
    return ref / (ref + rolloff * (d - ref));
  }
  if (d >= maxDistance) return 0;
  const base = ref / (ref + rolloff * (d - ref));
  const fadeSpan = Math.max(1e-6, (maxDistance - ref) * 0.15);
  const fade = clamp((maxDistance - d) / fadeSpan, 0, 1);
  return base * fade;
}

export function enemyCannonGain(distance: number): number {
  const d = Number.isFinite(distance) ? Math.max(0, distance) : 0;
  if (d === 0) return ENEMY_CANNON_MAX_GAIN;
  if (d >= ENEMY_CANNON_RANGE_M) return ENEMY_CANNON_MIN_GAIN;
  const inv = 1 / (1 + d / (ENEMY_CANNON_RANGE_M * 0.2));
  const invMin = 1 / (1 + 1 / 0.2);
  const t = clamp((inv - invMin) / (1 - invMin), 0, 1);
  return ENEMY_CANNON_MIN_GAIN + (ENEMY_CANNON_MAX_GAIN - ENEMY_CANNON_MIN_GAIN) * t;
}

export function wingmanPropGain(distance: number, slotIndex: number): number {
  const base = slotIndex === 1 ? WINGMAN_PROP_SECOND_GAIN : WINGMAN_PROP_MAX_GAIN;
  return base * inverseDistanceGain(
    distance,
    WINGMAN_PROP_REF_DISTANCE,
    WINGMAN_PROP_ROLLOFF,
    WINGMAN_PROP_MAX_DISTANCE,
  );
}

export function closingSpeed(
  listenerPos: Vec3,
  listenerVel: Vec3,
  sourcePos: Vec3,
  sourceVel: Vec3,
): number {
  const ux = listenerPos.x - sourcePos.x;
  const uy = listenerPos.y - sourcePos.y;
  const uz = listenerPos.z - sourcePos.z;
  const dist = Math.hypot(ux, uy, uz);
  if (!(dist > 1e-6)) return 0;
  return ((sourceVel.x - listenerVel.x) * ux + (sourceVel.y - listenerVel.y) * uy + (sourceVel.z - listenerVel.z) * uz) / dist;
}

export function dopplerRate(
  baseRate: number,
  closing: number,
  soundSpeed = SOUND_SPEED_MPS,
  minRate = FIGHTER_DOPPLER_MIN_RATE,
  maxRate = FIGHTER_DOPPLER_MAX_RATE,
): number {
  const c = Math.max(1, soundSpeed);
  const denom = c - closing;
  const factor = denom > 1 ? c / denom : maxRate / Math.max(1e-6, baseRate);
  return clamp(baseRate * factor, minRate, maxRate);
}

export function fighterDopplerPlaybackRate(
  listener: ListenerFrame,
  sourcePos: Vec3,
  sourceVelocity: Vec3,
  sourceSpeed = 0,
): number {
  const closing = closingSpeed(listener.pos, listener.velocity, sourcePos, sourceVelocity);
  const baseRate = clamp(0.98 + Math.max(0, sourceSpeed) * 0.0016, 0.98, 1.08);
  return dopplerRate(baseRate, closing, SOUND_SPEED_MPS, FIGHTER_DOPPLER_MIN_RATE, FIGHTER_DOPPLER_MAX_RATE);
}
