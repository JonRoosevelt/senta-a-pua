import { FARM_PONDS, pondNormalizedDist } from './poValleyHeight.ts';
export { FARM_PONDS, pondNormalizedDist, samplePondFlattenWeight, type FarmPondSpec } from './poValleyHeight.ts';

import * as THREE from 'three';

export interface WaterwayPoint {
  readonly x: number;
  readonly z: number;
  readonly halfWidth: number;
  readonly skirt: number;
}

export interface TributarySample {
  x: number;
  z: number;
  nx: number;
  nz: number;
  halfWidth: number;
  skirt: number;
  t: number;
}


export function getRoggiaOvestWaypoints(getRiverZ: (x: number) => number): WaterwayPoint[] {
  const mouthZ = getRiverZ(-360) - 92;
  return [
    { x: -1080, z: 1020, halfWidth: 6.0, skirt: 4.2 },
    { x: -780, z: 1260, halfWidth: 6.8, skirt: 4.2 },
    { x: -560, z: 1520, halfWidth: 7.4, skirt: 4.4 },
    { x: -420, z: 1780, halfWidth: 8.2, skirt: 4.5 },
    { x: -380, z: 2040, halfWidth: 8.6, skirt: 4.5 },
    { x: -360, z: mouthZ, halfWidth: 9.2, skirt: 4.5 },
  ];
}

export function getCanaleEstWaypoints(getRiverZ: (x: number) => number): WaterwayPoint[] {
  const mouthZ = getRiverZ(560) + 92;
  return [
    { x: 980, z: 3260, halfWidth: 5.2, skirt: 3.5 },
    { x: 780, z: 2980, halfWidth: 5.8, skirt: 3.5 },
    { x: 650, z: 2740, halfWidth: 6.4, skirt: 3.6 },
    { x: 560, z: mouthZ, halfWidth: 7.0, skirt: 3.8 },
  ];
}

export function sampleTributarySpline(
  waypoints: ReadonlyArray<WaterwayPoint>,
  segmentsPerSpan = 8,
): TributarySample[] {
  const pts = waypoints.map((w) => new THREE.Vector3(w.x, 0, w.z));
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
  const totalSteps = Math.max(4, (waypoints.length - 1) * segmentsPerSpan);
  const samples: TributarySample[] = [];

  for (let i = 0; i <= totalSteps; i += 1) {
    const t = i / totalSteps;
    const p = curve.getPoint(t);
    const tangent = curve.getTangent(t);
    const len = Math.hypot(tangent.x, tangent.z) || 1;
    const nx = -tangent.z / len;
    const nz = tangent.x / len;

    const spanPos = t * (waypoints.length - 1);
    const idx0 = Math.min(waypoints.length - 2, Math.floor(spanPos));
    const frac = spanPos - idx0;
    const w0 = waypoints[idx0]!;
    const w1 = waypoints[idx0 + 1]!;

    samples.push({
      x: p.x,
      z: p.z,
      nx,
      nz,
      halfWidth: THREE.MathUtils.lerp(w0.halfWidth, w1.halfWidth, frac),
      skirt: THREE.MathUtils.lerp(w0.skirt, w1.skirt, frac),
      t,
    });
  }

  return samples;
}

interface PolylineSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfWidth: number;
}

function buildPolylineSegments(samples: ReadonlyArray<TributarySample>): PolylineSegment[] {
  const segs: PolylineSegment[] = [];
  for (let i = 0; i < samples.length - 1; i += 1) {
    const a = samples[i]!;
    const b = samples[i + 1]!;
    segs.push({
      ax: a.x,
      az: a.z,
      bx: b.x,
      bz: b.z,
      halfWidth: (a.halfWidth + b.halfWidth) * 0.5,
    });
  }
  return segs;
}

function distToSegmentSq(x: number, z: number, s: PolylineSegment): number {
  const dx = s.bx - s.ax;
  const dz = s.bz - s.az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) {
    const ex = x - s.ax;
    const ez = z - s.az;
    return ex * ex + ez * ez;
  }
  const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / lenSq));
  const px = s.ax + dx * t;
  const pz = s.az + dz * t;
  const ex = x - px;
  const ez = z - pz;
  return ex * ex + ez * ez;
}

let cachedRoggiaSegs: PolylineSegment[] | null = null;
let cachedCanaleSegs: PolylineSegment[] | null = null;

function ensureCreekSegments(getRiverZ: (x: number) => number): {
  roggia: PolylineSegment[];
  canale: PolylineSegment[];
} {
  if (!cachedRoggiaSegs) {
    cachedRoggiaSegs = buildPolylineSegments(sampleTributarySpline(getRoggiaOvestWaypoints(getRiverZ), 6));
  }
  if (!cachedCanaleSegs) {
    cachedCanaleSegs = buildPolylineSegments(sampleTributarySpline(getCanaleEstWaypoints(getRiverZ), 6));
  }
  return { roggia: cachedRoggiaSegs, canale: cachedCanaleSegs };
}


export function sampleSecondaryWaterCarve(
  x: number,
  z: number,
  getRiverZ: (x: number) => number,
): number {
  let carve = 0;

  for (const pond of FARM_PONDS) {
    const nd = pondNormalizedDist(x, z, pond);
    if (nd < 2.2) {
      const c = (1 - THREE.MathUtils.smoothstep(nd, 0.85, 2.15)) * 0.65;
      if (c > carve) carve = c;
    }
  }

  const { roggia, canale } = ensureCreekSegments(getRiverZ);
  for (const list of [roggia, canale]) {
    let minD = Infinity;
    for (let i = 0; i < list.length; i += 1) {
      const dSq = distToSegmentSq(x, z, list[i]!);
      if (dSq < minD) minD = dSq;
    }
    const dist = Math.sqrt(minD);
    if (dist < 58) {
      const c = (1 - THREE.MathUtils.smoothstep(dist, 10, 58)) * 0.55;
      if (c > carve) carve = c;
    }
  }

  return carve;
}


export function distanceToCreeks(x: number, z: number, getRiverZ: (x: number) => number): number {
  const { roggia, canale } = ensureCreekSegments(getRiverZ);
  let minSq = Infinity;
  for (const list of [roggia, canale]) {
    for (let i = 0; i < list.length; i += 1) {
      const dSq = distToSegmentSq(x, z, list[i]!);
      if (dSq < minSq) minSq = dSq;
    }
  }
  return Math.sqrt(minSq);
}

export function isNearSecondaryWater(
  x: number,
  z: number,
  getRiverZ: (x: number) => number,
  pad = 14,
): boolean {
  for (const pond of FARM_PONDS) {
    const dx = x - pond.cx;
    const dz = z - pond.cz;
    if (Math.hypot(dx, dz) < Math.max(pond.rx, pond.rz) + pad) {
      const cos = Math.cos(-pond.ry);
      const sin = Math.sin(-pond.ry);
      const lx = dx * cos - dz * sin;
      const lz = dx * sin + dz * cos;
      if (Math.hypot(lx / (pond.rx + pad), lz / (pond.rz + pad)) < 1.0) {
        return true;
      }
    }
  }
  return distanceToCreeks(x, z, getRiverZ) < 10 + pad;
}
