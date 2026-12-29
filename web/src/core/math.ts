import type { Vec3 } from './state.ts';

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function moveToward(current: number, target: number, maxDelta: number): number {
  if (Math.abs(target - current) <= maxDelta) return target;
  return current + Math.sign(target - current) * maxDelta;
}

// Frame-rate independent first-order approach: equivalent to exp decay at fixed 60 Hz.
export function damp(current: number, target: number, tauSeconds: number, dt: number): number {
  if (tauSeconds <= 0) return target;
  const alpha = 1 - Math.exp(-dt / tauSeconds);
  return current + (target - current) * alpha;
}

export function wrapDegrees(deg: number): number {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (d === -180) d = 180;
  return d;
}

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function copyVec3(out: Vec3, src: Vec3): Vec3 {
  out.x = src.x;
  out.y = src.y;
  out.z = src.z;
  return out;
}

export function addVec3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function subVec3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scaleVec3(v: Vec3, s: number): Vec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

export function dotVec3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function crossVec3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function lenVec3(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

export function distVec3(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function distSqVec3(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

export function normalizeVec3(v: Vec3): Vec3 {
  const len = lenVec3(v);
  if (len < 1e-9) return { x: 0, y: 0, z: 0 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

export function quatIdentity(): Quat {
  return { x: 0, y: 0, z: 0, w: 1 };
}

export function quatFromAxisAngle(ax: number, ay: number, az: number, angle: number): Quat {
  const len = Math.hypot(ax, ay, az);
  if (len < 1e-9 || angle === 0) return quatIdentity();
  const half = angle * 0.5;
  const s = Math.sin(half) / len;
  return { x: ax * s, y: ay * s, z: az * s, w: Math.cos(half) };
}

export function quatMul(a: Quat, b: Quat): Quat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

export function quatNormalize(q: Quat): Quat {
  const len = Math.hypot(q.x, q.y, q.z, q.w);
  if (len < 1e-9) return quatIdentity();
  return { x: q.x / len, y: q.y / len, z: q.z / len, w: q.w / len };
}

export function quatRotateVec(q: Quat, v: Vec3): Vec3 {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

// Matches THREE.Euler order 'YXZ': R = Ry(y) * Rx(x) * Rz(z).
export function quatFromEulerYXZDeg(xDeg: number, yDeg: number, zDeg: number): Quat {
  const hx = xDeg * DEG_TO_RAD * 0.5;
  const hy = yDeg * DEG_TO_RAD * 0.5;
  const hz = zDeg * DEG_TO_RAD * 0.5;
  const qx: Quat = { x: Math.sin(hx), y: 0, z: 0, w: Math.cos(hx) };
  const qy: Quat = { x: 0, y: Math.sin(hy), z: 0, w: Math.cos(hy) };
  const qz: Quat = { x: 0, y: 0, z: Math.sin(hz), w: Math.cos(hz) };
  return quatNormalize(quatMul(quatMul(qy, qx), qz));
}

export function quatToEulerYXZDeg(q: Quat, out: Vec3): Vec3 {
  const { x, y, z, w } = q;
  const m11 = 1 - 2 * (y * y + z * z);
  const m13 = 2 * (x * z + w * y);
  const m21 = 2 * (x * y + w * z);
  const m22 = 1 - 2 * (x * x + z * z);
  const m23 = 2 * (y * z - w * x);
  const m31 = 2 * (x * z - w * y);
  const m33 = 1 - 2 * (x * x + y * y);

  const sinX = clamp(-m23, -1, 1);
  out.x = Math.asin(sinX) * RAD_TO_DEG;
  if (Math.abs(m23) < 0.9999999) {
    out.y = Math.atan2(m13, m33) * RAD_TO_DEG;
    out.z = Math.atan2(m21, m22) * RAD_TO_DEG;
  } else {
    out.y = Math.atan2(-m31, m11) * RAD_TO_DEG;
    out.z = 0;
  }
  return out;
}

export function quatSlerp(a: Quat, b: Quat, t: number): Quat {
  let bx = b.x;
  let by = b.y;
  let bz = b.z;
  let bw = b.w;
  let cosHalf = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (cosHalf < 0) {
    cosHalf = -cosHalf;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  let s0: number;
  let s1: number;
  if (cosHalf > 0.9995) {
    s0 = 1 - t;
    s1 = t;
  } else {
    const halfTheta = Math.acos(cosHalf);
    const sinHalf = Math.sin(halfTheta);
    s0 = Math.sin((1 - t) * halfTheta) / sinHalf;
    s1 = Math.sin(t * halfTheta) / sinHalf;
  }
  return quatNormalize({
    x: a.x * s0 + bx * s1,
    y: a.y * s0 + by * s1,
    z: a.z * s0 + bz * s1,
    w: a.w * s0 + bw * s1,
  });
}

// Orientation whose local -Z points along `forward` with local +Y biased toward `up`.
export function quatLookRotation(forward: Vec3, up: Vec3): Quat {
  const f = normalizeVec3(forward);
  const zAxis = { x: -f.x, y: -f.y, z: -f.z };
  let xAxis = crossVec3(up, zAxis);
  const xLen = lenVec3(xAxis);
  if (xLen < 1e-6) {
    xAxis = { x: 1, y: 0, z: 0 };
  } else {
    xAxis = { x: xAxis.x / xLen, y: xAxis.y / xLen, z: xAxis.z / xLen };
  }
  const yAxis = crossVec3(zAxis, xAxis);

  const m11 = xAxis.x;
  const m12 = yAxis.x;
  const m13 = zAxis.x;
  const m21 = xAxis.y;
  const m22 = yAxis.y;
  const m23 = zAxis.y;
  const m31 = xAxis.z;
  const m32 = yAxis.z;
  const m33 = zAxis.z;
  const trace = m11 + m22 + m33;

  let q: Quat;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    q = {
      w: 0.25 / s,
      x: (m32 - m23) * s,
      y: (m13 - m31) * s,
      z: (m21 - m12) * s,
    };
  } else if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33);
    q = {
      w: (m32 - m23) / s,
      x: 0.25 * s,
      y: (m12 + m21) / s,
      z: (m13 + m31) / s,
    };
  } else if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33);
    q = {
      w: (m13 - m31) / s,
      x: (m12 + m21) / s,
      y: 0.25 * s,
      z: (m23 + m32) / s,
    };
  } else {
    const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
    q = {
      w: (m21 - m12) / s,
      x: (m13 + m31) / s,
      y: (m23 + m32) / s,
      z: 0.25 * s,
    };
  }
  return quatNormalize(q);
}

export interface SegmentHit {
  hit: boolean;
  t: number;
}

// Closest approach of segment p0->p1 to a sphere; returns earliest entry fraction t in [0,1].
export function segmentSphereHit(p0: Vec3, p1: Vec3, center: Vec3, radius: number): SegmentHit {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const dz = p1.z - p0.z;
  const fx = p0.x - center.x;
  const fy = p0.y - center.y;
  const fz = p0.z - center.z;

  const a = dx * dx + dy * dy + dz * dz;
  const c = fx * fx + fy * fy + fz * fz - radius * radius;
  if (c <= 0) return { hit: true, t: 0 };
  if (a < 1e-12) return { hit: false, t: -1 };

  const b = 2 * (fx * dx + fy * dy + fz * dz);
  const disc = b * b - 4 * a * c;
  if (disc < 0) return { hit: false, t: -1 };
  const sqrtDisc = Math.sqrt(disc);
  const t1 = (-b - sqrtDisc) / (2 * a);
  if (t1 >= 0 && t1 <= 1) return { hit: true, t: t1 };
  return { hit: false, t: -1 };
}

export function localPoint(p: Vec3, origin: Vec3, heading: number, pitch = 0): Vec3 {
  const x = p.x - origin.x, y = p.y - origin.y, z = p.z - origin.z;
  const c = Math.cos(heading), s = Math.sin(heading);
  const forward = x * s + z * c;
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  return { x: x * c - z * s, y: y * cp + forward * sp, z: forward * cp - y * sp };
}

export function segmentBoxT(
  p0: Vec3, p1: Vec3, minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number,
): number {
  let enter = 0;
  let exit = 1;
  for (const [start, end, min, max] of [
    [p0.x, p1.x, minX, maxX],
    [p0.y, p1.y, minY, maxY],
    [p0.z, p1.z, minZ, maxZ],
  ] as const) {
    const delta = end - start;
    if (delta === 0) {
      if (start < min || start > max) return Infinity;
      continue;
    }
    const a = (min - start) / delta;
    const b = (max - start) / delta;
    enter = Math.max(enter, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
    if (enter > exit) return Infinity;
  }
  return enter;
}
