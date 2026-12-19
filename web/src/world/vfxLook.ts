import * as THREE from 'three';
import { clamp } from '../core/math.ts';

export const VFX_CAPACITIES = {
  explosionPuffs: 256,
  flakFx: 160,
  aaTracers: 112,
  flakFlash: 32,
  fireCores: 48,
  smokePuffs: 224,
  emberSparks: 128,
  contrails: 96,
} as const;

export const FIREBALL_STOPS: ReadonlyArray<[number, number]> = [
  [0.0, 0xfff3cf],
  [0.24, 0xffc23a],
  [0.58, 0xe2531d],
  [1.0, 0x5a3324],
];

export const OIL_SMOKE_STOPS: ReadonlyArray<[number, number]> = [
  [0.0, 0x2c1b14],
  [0.14, 0x141312],
  [0.55, 0x2e2a27],
  [1.0, 0x5a544f],
];

export const FLAK_INKBLOT_STOPS: ReadonlyArray<[number, number]> = [
  [0.0, 0x221b18],
  [0.14, 0x1b1c1e],
  [0.58, 0x2a2c2f],
  [1.0, 0x3d4044],
];

export const LOCO_STEAM_STOPS: ReadonlyArray<[number, number]> = [
  [0.0, 0xd8d2c4],
  [0.52, 0xb4aea2],
  [1.0, 0x8c8880],
];

export const LOCO_COAL_STOPS: ReadonlyArray<[number, number]> = [
  [0.0, 0x1d1c1b],
  [0.48, 0x363330],
  [1.0, 0x5a5652],
];

export const EMBER_STOPS: ReadonlyArray<[number, number]> = [
  [0.0, 0xfff0a8],
  [0.35, 0xffd27d],
  [0.75, 0xff6a1e],
  [1.0, 0xc83214],
];

export const FIRE_LAYER_COLORS = [0xe2531d, 0xff9b26, 0xfff0a8] as const;

export const FIREBALL_COLORS = FIREBALL_STOPS.map(([, hex]) => new THREE.Color(hex));
export const OIL_SMOKE_COLORS = OIL_SMOKE_STOPS.map(([, hex]) => new THREE.Color(hex));
export const FLAK_INKBLOT_COLORS = FLAK_INKBLOT_STOPS.map(([, hex]) => new THREE.Color(hex));
export const LOCO_STEAM_COLORS = LOCO_STEAM_STOPS.map(([, hex]) => new THREE.Color(hex));
export const LOCO_COAL_COLORS = LOCO_COAL_STOPS.map(([, hex]) => new THREE.Color(hex));
export const EMBER_COLORS = EMBER_STOPS.map(([, hex]) => new THREE.Color(hex));

export function sampleColorStops(
  colors: readonly THREE.Color[],
  stops: ReadonlyArray<[number, number]>,
  t: number,
  out: THREE.Color,
): THREE.Color {
  const clamped = clamp(t, 0, 1);
  for (let i = 0; i < stops.length - 1; i += 1) {
    const a = stops[i]!;
    const b = stops[i + 1]!;
    if (clamped <= b[0]) {
      const local = (clamped - a[0]) / Math.max(1e-6, b[0] - a[0]);
      return out.lerpColors(colors[i]!, colors[i + 1]!, local);
    }
  }
  return out.copy(colors[colors.length - 1]!);
}

export function createFireCoreGeometry(): THREE.BufferGeometry {
  const geo = new THREE.ConeGeometry(0.95, 2.0, 5);
  geo.translate(0, 0.85, 0);
  return geo;
}

export function createEmberSparkGeometry(): THREE.BufferGeometry {
  const geo = new THREE.OctahedronGeometry(0.32, 0);
  geo.scale(0.65, 0.65, 2.6);
  return geo;
}

export function createEmberSparkMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    toneMapped: false,
    transparent: true,
    opacity: 0.96,
    depthWrite: false,
  });
}

export function createSmokePlumeMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    flatShading: true,
    roughness: 0.96,
    metalness: 0.0,
    emissive: 0x0b0a09,
  });
}

export interface BallisticEmber {
  active: boolean;
  bornSec: number;
  lifeSec: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  gravity: number;
}

export interface PlumePuffSeed {
  ox: number;
  oy: number;
  oz: number;
  riseSpeed: number;
  size0: number;
  size1: number;
  lifeSec: number;
  delaySec: number;
  curlAmp: number;
  phase: number;
}

export interface ExplosionPlumeResidue {
  active: boolean;
  id: number;
  x: number;
  y: number;
  z: number;
  bornSec: number;
  maxLifeSec: number;
  puffCount: number;
  puffs: PlumePuffSeed[];
}

export function createBallisticEmberPool(capacity: number): BallisticEmber[] {
  const pool: BallisticEmber[] = [];
  for (let i = 0; i < capacity; i += 1) {
    pool.push({
      active: false,
      bornSec: 0,
      lifeSec: 1,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      size: 1,
      gravity: 18,
    });
  }
  return pool;
}

export function createExplosionResiduePool(
  slotCount: number,
  maxPuffsPerSlot: number,
): ExplosionPlumeResidue[] {
  const pool: ExplosionPlumeResidue[] = [];
  for (let i = 0; i < slotCount; i += 1) {
    const puffs: PlumePuffSeed[] = [];
    for (let j = 0; j < maxPuffsPerSlot; j += 1) {
      puffs.push({
        ox: 0,
        oy: 0,
        oz: 0,
        riseSpeed: 18,
        size0: 3,
        size1: 12,
        lifeSec: 7,
        delaySec: 0,
        curlAmp: 2.5,
        phase: 0,
      });
    }
    pool.push({
      active: false,
      id: -1,
      x: 0,
      y: 0,
      z: 0,
      bornSec: 0,
      maxLifeSec: 8,
      puffCount: 0,
      puffs,
    });
  }
  return pool;
}
