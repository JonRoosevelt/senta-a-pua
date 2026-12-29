import { TARGETS_CONFIG, TRUCKS_CONFIG } from '../combat/config.ts';
import { railXAtZ } from '../combat/railPath.ts';
import { WORLD_CONFIG } from '../core/config.ts';

function smoothstep(x: number, min: number, max: number): number {
  if (x <= min) return 0;
  if (x >= max) return 1;
  const t = (x - min) / (max - min);
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export interface FarmPondSpec {
  readonly id: string;
  readonly cx: number;
  readonly cz: number;
  readonly rx: number;
  readonly rz: number;
  readonly ry: number;
}

export const FARM_PONDS: ReadonlyArray<FarmPondSpec> = [
  { id: 'pond_sw', cx: -490, cz: 620, rx: 26, rz: 18, ry: 0.35 },
  { id: 'pond_east', cx: 460, cz: 1380, rx: 30, rz: 22, ry: -0.2 },
  { id: 'pond_nw', cx: -480, cz: 2840, rx: 24, rz: 16, ry: 0.15 },
];

export function pondNormalizedDist(x: number, z: number, pond: FarmPondSpec): number {
  const dx = x - pond.cx;
  const dz = z - pond.cz;
  const cos = Math.cos(-pond.ry);
  const sin = Math.sin(-pond.ry);
  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;
  return Math.hypot(lx / pond.rx, lz / pond.rz);
}

export function getPiaveCenterZ(x: number): number {
  return (
    WORLD_CONFIG.landmarks.piaveBridgePos.z +
    Math.sin((x - 80) * 0.00085) * 185 +
    Math.cos((x - 80) * 0.00032) * 75 -
    75
  );
}

export function evalBasePoValleyHeight(x: number, z: number): number {
  const dxRunway = Math.max(0, Math.abs(x) - 200);
  const dzRunway = z < -860 ? -860 - z : z > 250 ? z - 250 : 0;
  const runwayMask = smoothstep(Math.hypot(dxRunway, dzRunway), 0, 320);

  const distRiver = Math.abs(z - getPiaveCenterZ(x));
  const riverMask = smoothstep(distRiver, 165, 380);

  const dxBridge = Math.max(0, Math.abs(x - WORLD_CONFIG.landmarks.piaveBridgePos.x) - 90);
  const dzBridge = z < 1950 ? 1950 - z : z > 2950 ? z - 2950 : 0;
  const bridgeMask = smoothstep(Math.hypot(dxBridge, dzBridge), 0, 160);

  const railMask = smoothstep(Math.abs(x - railXAtZ(z)), 26, 95);

  let flakMask = 1;
  for (const flak of TARGETS_CONFIG.flakPositions) {
    const d = Math.hypot(x - flak.pos.x, z - flak.pos.z);
    flakMask *= smoothstep(d, 55, 135);
  }

  const distScramble = Math.hypot(x - 585, z - 3015);
  const scrambleMask = smoothstep(distScramble, 180, 360);

  // Baseline rail-aligned formula matching combat/railPath.ts along railXAtZ(z).
  const valleyFlatMask = smoothstep(Math.abs(x), 380, 1600);
  const lowRoll =
    Math.sin(x * 0.0017 + 0.4) * Math.cos(z * 0.0014) * 14 +
    Math.sin((x + z) * 0.0031) * 6;
  const railFoothills =
    Math.max(0, Math.abs(x) - 1150) * 0.032 * (0.65 + 0.35 * Math.sin(z * 0.0023));
  const railNorthRise =
    Math.max(0, z - 3050) * 0.045 * (0.6 + 0.4 * Math.cos(x * 0.0019));
  const baseRailH =
    (lowRoll * valleyFlatMask + railFoothills + railNorthRise) *
    runwayMask *
    riverMask *
    bridgeMask;

  // Central plain gentle undulations (<= 6 m inside low-pass attack corridor).
  const riversideRoll =
    (2.6 +
      Math.sin(x * 0.0042 + 0.7) * Math.cos(z * 0.0037 - 0.4) * 1.9 +
      Math.sin((x - z) * 0.0059 + 1.2) * 0.9) *
    (1 - valleyFlatMask * 0.65);

  // Zone A: Montello Karst Shoulder (x in [-1750, -520], z in [650, 2250], +38..+92 m).
  const mx = smoothstep(-x, 460, 960);
  const mz = smoothstep(z, 480, 920) * (1 - smoothstep(z, 1740, 2240));
  const mWave =
    0.78 +
    0.16 * Math.sin(x * 0.0029 + 0.6) * Math.cos(z * 0.0024 - 0.3) +
    0.1 * Math.cos((x - z) * 0.0019 + 1.1);
  const mCrown = Math.exp(-(((x + 1220) / 520) ** 2 + ((z - 1340) / 480) ** 2)) * 28;
  const montelloH = mx * mz * (60 * mWave + mCrown);

  // Zone B: East Colline Spurs (x in [520, 1750], z in [450, 2100], twin spurs + saddle near z=1250).
  const ex = smoothstep(x, 450, 900);
  const ez = smoothstep(z, 320, 620) * (1 - smoothstep(z, 1950, 2280));
  const spurS = Math.exp(-(((x - 1150) / 560) ** 2 + ((z - 820) / 260) ** 2));
  const spurN = Math.exp(-(((x - 1220) / 580) ** 2 + ((z - 1740) / 270) ** 2));
  const eWave = 1 + 0.14 * Math.sin(x * 0.0032 - 0.5) * Math.cos(z * 0.0028 + 0.8);
  const eastH = ex * ez * (10 + 50 * spurS + 54 * spurN) * eWave;

  // Zone C: Conegliano-Trevigiane Foothills (z in [2850, 3950], stepped peaks + central pass).
  const nz = smoothstep(z, 2760, 3160);
  const passOpen = 1 - 0.72 * Math.exp(-(((x - 60) / 340) ** 2));
  const peakW = Math.exp(-(((x + 950) / 600) ** 2 + ((z - 3650) / 480) ** 2)) * 58;
  const peakE = Math.exp(-(((x - 920) / 600) ** 2 + ((z - 3580) / 480) ** 2)) * 54;
  const cShelf =
    (32 + Math.max(0, z - 3100) * 0.022) *
    (0.86 + 0.14 * Math.sin(x * 0.0025) * Math.cos(z * 0.0022));
  const coneglianoH = nz * (cShelf * passOpen + peakW + peakE);

  // Zone D: Southern Alluvial Folds (z in [-1350, -450], |x| > 420, +8..+24 m).
  const sx = smoothstep(Math.abs(x), 380, 760);
  const sz = smoothstep(-z, 380, 700) * (1 - smoothstep(-z, 1420, 1850));
  const southH = sx * sz * (15 + 6.5 * Math.sin(x * 0.0027 + 0.9) * Math.cos(z * 0.0029 - 0.5));

  const farOuter =
    Math.max(0, Math.abs(x) - 1750) * 0.028 * (0.65 + 0.35 * Math.sin(z * 0.0023)) +
    Math.max(0, z - 3950) * 0.038 * (0.6 + 0.4 * Math.cos(x * 0.0019));

  const safeMask = runwayMask * riverMask * bridgeMask * flakMask * scrambleMask;
  const venetoRelief =
    Math.max(0, riversideRoll + montelloH + eastH + coneglianoH + southH + farOuter) * safeMask;

  return lerp(baseRailH, venetoRelief, railMask);
}

export function samplePondFlattenWeight(
  x: number,
  z: number,
): { weight: number; cx: number; cz: number } {
  for (const pond of FARM_PONDS) {
    const nd = pondNormalizedDist(x, z, pond);
    if (nd < 2.8) {
      const w = 1 - smoothstep(nd, 1.3, 2.8);
      if (w > 0) return { weight: w, cx: pond.cx, cz: pond.cz };
    }
  }
  return { weight: 0, cx: 0, cz: 0 };
}

export function samplePoValleyHeight(x: number, z: number): number {
  const h = evalBasePoValleyHeight(x, z);
  const pondFlat = samplePondFlattenWeight(x, z);
  if (pondFlat.weight > 0) {
    const centerH = evalBasePoValleyHeight(pondFlat.cx, pondFlat.cz);
    return lerp(h, centerH, pondFlat.weight);
  }
  return h;
}

// A 75 m cell can span both sides of the cutting and bury the curved track.
function terrainAxis(start: number, bendStart: number, nearStart: number, nearEnd: number) {
  const values: number[] = [];
  for (let v = start; v <= start + 9600;) {
    values.push(v);
    if (v >= bendStart && v < bendStart + 750) v += 12.5;
    else v += v < nearStart || v >= nearEnd ? 150 : 75;
  }
  return values;
}

export const terrainX = terrainAxis(-4800, -750, -2400, 2400);
export const terrainZ = terrainAxis(-3600, 1125, -1800, 4350);

function cellIndex(axis: number[], value: number): number {
  let lo = 0;
  let hi = axis.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (axis[mid]! <= value) lo = mid;
    else hi = mid;
  }
  return lo;
}

// Bomb prediction samples the same four grid vertices for several hundred ticks per frame.
const gridHeights: number[][] = terrainZ.map(() => []);
function gridY(ix: number, iz: number, vertexY: typeof samplePoValleyHeight) {
  const x = terrainX[ix]!;
  const z = terrainZ[iz]!;
  if (vertexY !== samplePoValleyHeight) return vertexY(x, z);
  return gridHeights[iz]![ix] ??= samplePoValleyHeight(x, z);
}

export function samplePoValleyGrid(x: number, z: number, vertexY = samplePoValleyHeight): number {
  if (x < terrainX[0]! || x > terrainX.at(-1)! || z < terrainZ[0]! || z > terrainZ.at(-1)!) {
    return samplePoValleyHeight(x, z);
  }
  const ix = cellIndex(terrainX, x);
  const iz = cellIndex(terrainZ, z);
  const u = (x - terrainX[ix]!) / (terrainX[ix + 1]! - terrainX[ix]!);
  const v = (z - terrainZ[iz]!) / (terrainZ[iz + 1]! - terrainZ[iz]!);

  const hA = gridY(ix, iz, vertexY);
  const hB = gridY(ix, iz + 1, vertexY);
  const hC = gridY(ix + 1, iz + 1, vertexY);
  const hD = gridY(ix + 1, iz, vertexY);

  if (u + v <= 1) {
    return hA + u * (hD - hA) + v * (hB - hA);
  }
  return hC + (1 - u) * (hB - hC) + (1 - v) * (hD - hC);
}

const truckYaw = Math.atan2(-TRUCKS_CONFIG.fleeDir.x, -TRUCKS_CONFIG.fleeDir.z);
const convoySin = Math.sin(truckYaw);
const convoyCos = Math.cos(truckYaw);

export function sampleTruckPose(x: number, z: number, yaw?: number) {
  const sinYaw = yaw === undefined ? convoySin : Math.sin(yaw);
  const cosYaw = yaw === undefined ? convoyCos : Math.cos(yaw);
  // The centered GLB puts the axles 2.58 m ahead and 2.29 m behind the hit center.
  const wheel = (side: number, forward: number) =>
    samplePoValleyGrid(x + side * cosYaw - forward * sinYaw, z - side * sinYaw - forward * cosYaw);
  const fl = wheel(-1.1, 2.58);
  const fr = wheel(1.1, 2.58);
  const rl = wheel(-1.1, -2.29);
  const rr = wheel(1.1, -2.29);
  const grade = (fl + fr - rl - rr) / (2 * 4.87);
  const pitch = Math.atan(grade);
  const roll = Math.atan((fr + rr - fl - rl) * Math.cos(pitch) / (2 * 2.2));
  return { y: (rl + rr) / 2 + grade * 2.29, pitch, roll };
}
