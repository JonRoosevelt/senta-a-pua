import { SEGUNDA_RAIL } from '../combat/segundaRail.ts';
import { samplePoValleyHeight } from './poValleyHeight.ts';

export type TheatreId = 'prologue' | 'suffolk' | 'piave' | 'segunda';

export interface Vec3Tuple {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface NamedPoint2D {
  readonly id: string;
  readonly x: number;
  readonly z: number;
}

export interface Point2D {
  readonly x: number;
  readonly z: number;
}

export interface NavRingSpec {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
}

export interface GunneryTargetSpec {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface BombBullseyeSpec {
  readonly x: number;
  readonly z: number;
  readonly outerRadius: number;
  readonly innerRadius: number;
  readonly directRadius: number;
}

export interface TheatreAtmospherePreset {
  readonly id: TheatreId;
  readonly sunElevationDeg: number;
  readonly sunAzimuthDeg: number;
  readonly sunColor: number;
  readonly sunIntensity: number;
  readonly ambientSky: number;
  readonly ambientGround: number;
  readonly hemiIntensity: number;
  readonly skyRimColor: number;
  readonly rimIntensity: number;
  readonly skyZenith: number;
  readonly skyMid: number;
  readonly skyHorizon: number;
  readonly fogColor: number;
  readonly mistColor: number;
  readonly fogNear: number;
  readonly fogFar: number;
  readonly mistStrength: number;
  readonly mistCloseBase: number;
  readonly mistFarRamp: number;
  readonly mistFalloff: number;
  readonly mistBaseY: number;
  readonly mistCap: number;
}

export const THEATRE_ATMOSPHERE: Readonly<Record<TheatreId, TheatreAtmospherePreset>> = {
  prologue: {
    id: 'prologue',
    sunElevationDeg: 34,
    sunAzimuthDeg: 342.0,
    sunColor: 0xffe0ad,
    sunIntensity: 3.65,
    ambientSky: 0xa8c6ff,
    ambientGround: 0x998996,
    hemiIntensity: 1.65,
    skyRimColor: 0xffebce,
    rimIntensity: 1.12,
    skyZenith: 0x1756b5,
    skyMid: 0x418ee6,
    skyHorizon: 0xd3d9fc,
    fogColor: 0x91acd2,
    mistColor: 0x8384be,
    fogNear: 450,
    fogFar: 4200,
    mistStrength: 0.75,
    mistCloseBase: 0.04,
    mistFarRamp: 0.34,
    mistFalloff: 0.01,
    mistBaseY: 22,
    mistCap: 0.45,
  },
  suffolk: {
    id: 'suffolk',
    sunElevationDeg: 58.0,
    sunAzimuthDeg: 165.0,
    sunColor: 0xfff9ec,
    sunIntensity: 3.35,
    ambientSky: 0x7eb8e8,
    ambientGround: 0xc4b38a,
    hemiIntensity: 0.86,
    skyRimColor: 0xd6eeff,
    rimIntensity: 0.6,
    skyZenith: 0x3a7ec2,
    skyMid: 0x6fb2df,
    skyHorizon: 0x9ed4ec,
    fogColor: 0xbfe2f2,
    mistColor: 0xbfe2f2,
    fogNear: 1200,
    fogFar: 7200,
    mistStrength: 0.15,
    mistCloseBase: 0.01,
    mistFarRamp: 0.16,
    mistFalloff: 0.018,
    mistBaseY: 8,
    mistCap: 0.18,
  },
  segunda: {
    id: 'segunda',
    sunElevationDeg: 10.5,
    sunAzimuthDeg: 209,
    sunColor: 0xffe6bc,
    sunIntensity: 4.6,
    ambientSky: 0xcbdcf6,
    ambientGround: 0xab997b,
    hemiIntensity: 1.8,
    skyRimColor: 0xd9e4f0,
    rimIntensity: 0.85,
    skyZenith: 0x698ac0,
    skyMid: 0x8ea9d0,
    skyHorizon: 0xb9b6b5,
    fogColor: 0xb9b6b5,
    mistColor: 0xb9b6b5,
    fogNear: 650,
    fogFar: 3500,
    mistStrength: 0.5,
    mistCloseBase: 0.02,
    mistFarRamp: 0.25,
    mistFalloff: 0.02,
    mistBaseY: 6,
    mistCap: 0.3,
  },
  piave: {
    id: 'piave',
    sunElevationDeg: 11.5,
    sunAzimuthDeg: 130.5,
    sunColor: 0xffe0a8,
    sunIntensity: 3.6,
    ambientSky: 0x7b8fa6,
    ambientGround: 0x8a724e,
    hemiIntensity: 1.15,
    skyRimColor: 0xb8cae0,
    rimIntensity: 0.8,
    skyZenith: 0x6e96b8,
    skyMid: 0xb9c8d0,
    skyHorizon: 0xe5dbc6,
    fogColor: 0xe5dbc6,
    mistColor: 0xece3ce,
    fogNear: 280,
    fogFar: 3100,
    mistStrength: 1.0,
    mistCloseBase: 0.07,
    mistFarRamp: 0.44,
    mistFalloff: 0.012,
    mistBaseY: 14,
    mistCap: 0.62,
  },
};

export const PROLOGUE_LAYOUT = {
  airStartPos: { x: 0, y: 210, z: 220 } as Vec3Tuple,
  compoundCenter: { x: 0, z: 1850 } as Point2D,
  munitionsHangarPos: { x: 0, z: 1890 } as Point2D,
  flakPositions: [
    { id: 'pro_flak_w', x: -110, z: 1730 },
    { id: 'pro_flak_e', x: 110, z: 1730 },
  ] as ReadonlyArray<NamedPoint2D>,
  truckPositions: [
    { id: 'pro_truck_1', x: -72, z: 1835 },
    { id: 'pro_truck_2', x: 74, z: 1825 },
    { id: 'pro_truck_3', x: -42, z: 1935 },
  ] as ReadonlyArray<NamedPoint2D>,
  ammoDepotPositions: [
    { x: -95, z: 1890 },
    { x: 95, z: 1890 },
    { x: 68, z: 1965 },
  ] as ReadonlyArray<Point2D>,
} as const;

export const SUFFOLK_LAYOUT = {
  runway: { centerX: 0, y: 0.1, startZ: -720, endZ: 260, width: 40 },
  runwayStart: { x: 0, z: -420 } as Point2D,
  navRings: [
    { id: 'ring_1', x: 0, y: 120, z: 580, yaw: 0 },
    { id: 'ring_2', x: 180, y: 145, z: 1120, yaw: 0.35 },
    { id: 'ring_3', x: 320, y: 140, z: 1680, yaw: 0.15 },
    { id: 'ring_4', x: 140, y: 130, z: 2200, yaw: -0.45 },
  ] as ReadonlyArray<NavRingSpec>,
  gunneryTargets: [
    { id: 'gun_1', x: -70, y: 2.4, z: 2720 },
    { id: 'gun_2', x: -42, y: 2.4, z: 2720 },
    { id: 'gun_3', x: -14, y: 2.4, z: 2720 },
    { id: 'gun_4', x: 14, y: 2.4, z: 2720 },
    { id: 'gun_5', x: 42, y: 2.4, z: 2720 },
    { id: 'gun_6', x: 70, y: 2.4, z: 2720 },
  ] as ReadonlyArray<GunneryTargetSpec>,
  bombBullseye: {
    x: 0,
    z: 3380,
    outerRadius: 38,
    innerRadius: 24,
    directRadius: 12,
  } as BombBullseyeSpec,
  clearanceRing: {
    id: 'ring_clearance',
    x: 0,
    y: 150,
    z: 3950,
    yaw: 0,
  } as NavRingSpec,
} as const;

function smoothstep(x: number, min: number, max: number): number {
  if (x <= min) return 0;
  if (x >= max) return 1;
  const t = (x - min) / (max - min);
  return t * t * (3 - 2 * t);
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function computeCombinedFogMistOpacity(
  preset: TheatreAtmospherePreset,
  distM: number,
  worldY: number,
): { linFog: number; vMist: number; combined: number } {
  const linFog = clamp((distM - preset.fogNear) / Math.max(1, preset.fogFar - preset.fogNear), 0, 1);
  const vMistRamp =
    smoothstep(distM, 50, 220) * preset.mistCloseBase +
    smoothstep(distM, 320, 2200) * preset.mistFarRamp;
  const heightAtten = Math.exp(-Math.max(0, worldY - preset.mistBaseY) * preset.mistFalloff);
  const vMist = clamp(heightAtten * vMistRamp * preset.mistStrength, 0, preset.mistCap);
  const combined = 1 - (1 - vMist) * (1 - linFog);
  return { linFog, vMist, combined };
}

export const PROLOGUE_TERRAIN_SIZE = 7200;
export const PROLOGUE_TERRAIN_SEGMENTS = 128;
const PROLOGUE_TERRAIN_STEP = PROLOGUE_TERRAIN_SIZE / PROLOGUE_TERRAIN_SEGMENTS;
export const PROLOGUE_TERRAIN_Z_OFFSET = 1400;
const PROLOGUE_TERRAIN_HALF = PROLOGUE_TERRAIN_SIZE * 0.5;

function plainHeight(x: number, z: number): number {
  // Extend the level pad to the surrounding grid vertices so edge triangles stay flat.
  const dx = Math.max(0, Math.abs(x) - 225);
  const dz = Math.max(0, 1625 - z, z - 2131.25);
  const pad = smoothstep(Math.hypot(dx, dz), 0, 240);
  const relief = 6 + 3.6 * Math.sin(x * 0.007 + 0.4) * Math.cos(z * 0.0048)
    + 2.4 * Math.sin((x + z) * 0.0055);
  return relief * pad;
}

function gridVertexY(ix: number, iz: number): number {
  const vx = -PROLOGUE_TERRAIN_HALF + ix * PROLOGUE_TERRAIN_STEP;
  const vz = -PROLOGUE_TERRAIN_HALF + PROLOGUE_TERRAIN_Z_OFFSET + iz * PROLOGUE_TERRAIN_STEP;
  return plainHeight(vx, vz);
}

export function samplePrologueHeight(x: number, z: number): number {
  const fx = (x + PROLOGUE_TERRAIN_HALF) / PROLOGUE_TERRAIN_STEP;
  const fz = (z + PROLOGUE_TERRAIN_HALF - PROLOGUE_TERRAIN_Z_OFFSET) / PROLOGUE_TERRAIN_STEP;
  if (
    fx < 0 ||
    fx >= PROLOGUE_TERRAIN_SEGMENTS ||
    fz < 0 ||
    fz >= PROLOGUE_TERRAIN_SEGMENTS
  ) {
    return plainHeight(x, z);
  }
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const u = fx - ix;
  const v = fz - iz;

  const hA = gridVertexY(ix, iz);
  const hB = gridVertexY(ix, iz + 1);
  const hC = gridVertexY(ix + 1, iz + 1);
  const hD = gridVertexY(ix + 1, iz);

  if (u + v <= 1) {
    return hA + u * (hD - hA) + v * (hB - hA);
  }
  return hC + (1 - u) * (hB - hC) + (1 - v) * (hD - hC);
}

export function shoreX(z: number): number {
  const t = z - 1200;
  return 390 + 37 * Math.sin(t * 0.011) + 10 * Math.sin(t * 0.028) + 4 * Math.sin(t * 0.074);
}

export function sampleSuffolkHeight(x: number, z: number): number {
  const dxAirfield = Math.max(0, Math.abs(x) - 220);
  const dzAirfield = z < -900 ? -900 - z : z > 350 ? z - 350 : 0;
  const airfieldFlat = 1 - smoothstep(Math.hypot(dxAirfield, dzAirfield), 0, 95);

  const dxRange = x < -260 ? -260 - x : x > 200 ? x - 200 : 0;
  const dzRange = z < 2450 ? 2450 - z : z > 3650 ? z - 3650 : 0;
  const rangeFlat = 1 - smoothstep(Math.hypot(dxRange, dzRange), 0, 95);

  const flatWeight = Math.max(airfieldFlat, rangeFlat);

  const inland = shoreX(z) - x;
  if (inland <= 0) return -3 * smoothstep(-inland, 0, 70);

  const duneWave =
    2.6 +
    Math.sin(x * 0.0038 + 0.6) * Math.cos(z * 0.0031 - 0.5) * 1.8 +
    Math.sin((x - z) * 0.0062 + 1.1) * 1.1;
  const inlandDune = clamp(duneWave, 0.2, 6.0);

  const coast = smoothstep(inland, 0, 65);
  const beach = 0.065 * inland + 0.45 * Math.sin(z * 0.052) * smoothstep(inland, 8, 24);
  const inlandRun = -x;
  const outwash = 10 * smoothstep(inlandRun, 1400, 3500);
  const crest = 3100 + 420 * Math.sin(z * 0.0011) + 190 * Math.cos(z * 0.0025);
  const ridge = (30 + 8 * Math.cos(z * 0.0017)) *
    (1 - smoothstep(Math.abs(inlandRun - crest), 0, 1150));
  return (lerp(beach, inlandDune, coast) + outwash + ridge) * (1 - flatWeight);
}

export function sampleTheatreHeight(theatre: TheatreId, x: number, z: number): number {
  if (theatre === 'prologue') return samplePrologueHeight(x, z);
  if (theatre === 'suffolk') return sampleSuffolkHeight(x, z);
  if (theatre === 'segunda') return SEGUNDA_RAIL.groundY;
  return samplePoValleyHeight(x, z);
}
