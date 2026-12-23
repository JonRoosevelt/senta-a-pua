import * as THREE from 'three';
import { SEGUNDA_DEFENSE } from '../combat/segundaDefense.ts';
import { SEGUNDA_POLES, SEGUNDA_RAIL, SEGUNDA_WEST_RAIL, segundaRailPoseAt, segundaWestRailPoseAt } from '../combat/segundaRail.ts';
import { SEGUNDA_TRAIN } from '../combat/segundaTrain.ts';
import { createRng } from '../core/rng.ts';
import { applyDecemberMist } from './segundaHorizon.ts';

function fieldTexture() {
  const rng = createRng(1944);
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  for (let x = 0; x < size; x++) {
    const row = rng.int(214, 247) - (x % 6 === 0 ? 20 : 0);
    for (let z = 0; z < size; z++) {
      const i = (z * size + x) * 4;
      data.fill(row + rng.int(-13, 9), i, i + 3);
      data[i + 3] = 255;
    }
  }
  const map = new THREE.DataTexture(data, size, size);
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

export function batch(group: THREE.Group, name: string, geometry: THREE.BufferGeometry) {
  const matrices: THREE.Matrix4[] = [];
  const colors: number[] = [];
  const tmp = new THREE.Object3D();
  return {
    add(x: number, y: number, z: number, w: number, h: number, d: number, color: number, yaw = 0, tilt = 0) {
      tmp.position.set(x, y, z);
      tmp.rotation.set(0, yaw, tilt, 'YXZ');
      tmp.scale.set(w, h, d);
      tmp.updateMatrix();
      matrices.push(tmp.matrix.clone());
      colors.push(color);
    },
    finish() {
      const material = new THREE.MeshStandardMaterial({ roughness: 1 });
      applyDecemberMist(material);
      const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
      mesh.name = name;
      mesh.receiveShadow = true;
      const tint = new THREE.Color();
      matrices.forEach((matrix, i) => {
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, tint.setHex(colors[i]!));
      });
      group.add(mesh);
      return mesh;
    },
  };
}

type Point = [number, number, number];

export function createSegundaLandscape() {
  const group = new THREE.Group();
  group.name = 'segunda_world_root';
  const rng = createRng(10121944);
  const scatter = createRng(784);
  const fields: number[] = [];
  const fieldColors: number[] = [];
  const uv: number[] = [];
  const props = batch(group, 'winter_props', new THREE.BoxGeometry());
  const box = props.add;
  const ground: number[] = [];
  const colors: number[] = [];
  const tint = new THREE.Color();
  function quad(a: Point, b: Point, c: Point, d: Point, color: number, positions = ground, shades = colors) {
    positions.push(...a, ...b, ...c, ...a, ...c, ...d);
    tint.setHex(color);
    for (let i = 0; i < 6; i++) shades.push(tint.r, tint.g, tint.b);
  }
  function patch(x: number, z: number, w: number, d: number, y: number, color: number) {
    quad([x, y, z], [x, y, z + d], [x + w, y, z + d], [x + w, y, z], color);
  }

  const westEnd = segundaWestRailPoseAt(SEGUNDA_WEST_RAIL.endS);
  function poplar(x: number, z: number, h = rng.range(12, 21)) {
    if (z < westEnd.z && Math.abs(x - westEnd.x - (z - westEnd.z) * Math.tan(westEnd.headingRad)) < 12) return;
    box(x, h / 2, z, 0.62, h, 0.62, 0x443938);
    for (let i = 0; i < 8; i++) {
      const angle = i * 2.4;
      const y = h * (0.32 + i * 0.072);
      const length = h * (0.37 - i * 0.029);
      const r = length * 0.22;
      box(x + r * Math.cos(angle), y + length * 0.46, z - r * Math.sin(angle),
        0.32, length, 0.32, 0x50443e, angle, -0.46);
    }
    patch(x - 0.6, z - 0.4, 1.4, 6, 0.07, 0x594e39);
  }

  const crossing = segundaRailPoseAt(1150);
  const pad = SEGUNDA_DEFENSE.crossing.base;
  const laneYaw = Math.PI - crossing.headingRad;
  const laneCos = Math.cos(laneYaw);
  const laneSin = Math.sin(laneYaw);
  function reeds(x: number, z: number, base = 0.2, slope = 0) {
    const spread = scatter.range(2, 6);
    for (let i = 0; i < 9; i++) {
      const h = rng.range(0.65, 1.75);
      const offset = rng.range(-0.6, 0.6);
      const along = rng.range(-spread, spread);
      const tilt = rng.range(-0.45, 0.45);
      const rx = x + offset + along * slope;
      const rz = z + along;
      const dx = rx - crossing.x;
      const dz = rz - crossing.z;
      if (Math.abs(dx * laneCos - dz * laneSin) < 365 && Math.abs(dx * laneSin + dz * laneCos) < 5) continue;
      if (Math.abs(rx - pad.x) < 8 && Math.abs(rz - pad.z) < 8) continue;
      box(rx, base + h / 2, rz, 0.35, h, 0.54, i % 2 ? 0xa78a59 : 0x857044, i, tilt);
    }
  }

  const crops = [0x9f875d, 0x807753, 0x917455, 0x796f50, 0xaa905f, 0x766047];
  const wetX = (z: number) => -1100 + 135 * Math.sin(z / 240) + 52 * Math.cos(z / 104);
  const farms = createRng(12044);
  const corners = Array.from({ length: 17 }, (_, i) => Array.from({ length: 17 }, (_, j) =>
    new THREE.Vector2((i - 8) * 600 + farms.range(-120, 120), (j - 8) * 600 + farms.range(-115, 115))));
  // Keep the horizon outside the fields. A single underlying plane flickers through them at grazing angles.
  function horizon(a: THREE.Vector2, b: THREE.Vector2) {
    quad([a.x, 0, a.y], [a.x * 4, 0, a.y * 4], [b.x * 4, 0, b.y * 4], [b.x, 0, b.y], 0x746343);
  }
  const last = corners.length - 1;
  for (let i = 0; i < last; i++) {
    horizon(corners[0]![i]!, corners[0]![i + 1]!);
    horizon(corners[i]![last]!, corners[i + 1]![last]!);
    horizon(corners[last]![i + 1]!, corners[last]![i]!);
    horizon(corners[i + 1]![0]!, corners[i]![0]!);
  }
  const rails: Point[] = [];
  for (let s = -3000; s <= SEGUNDA_RAIL.length; s += 20) rails.push(track(s)(0, 0));
  for (let s = -3000; s <= 2700; s += 20) rails.push(track(s, true)(0, 0));
  function cuts(count: number) {
    return Array.from({ length: count + 1 }, (_, i) =>
      i === 0 || i === count ? i / count : (i + farms.range(-0.26, 0.26)) / count);
  }
  function parcel(a: THREE.Vector2, b: THREE.Vector2, c: THREE.Vector2, d: THREE.Vector2) {
    const length = a.distanceTo(b);
    const wet = length > 95 && farms.next() < 0.24;
    const margin = wet ? 6 : farms.range(0.5, 2.8);
    const startDir = d.clone().sub(a).normalize();
    const endDir = c.clone().sub(b).normalize();
    const at = (t: number, offset: number): Point => {
      const p = a.clone().lerp(b, t);
      const dir = startDir.clone().lerp(endDir, t);
      return [p.x + dir.x * offset, 0, p.y + dir.y * offset];
    };
    quad(at(0, margin), at(1, margin), [c.x, 0, c.y], [d.x, 0, d.y],
      crops[farms.int(0, crops.length)]!, fields, fieldColors);
    if (farms.next() < 0.45) uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
    else uv.push(0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0);
    const [x, , z] = at(0.5, 0);
    const near = Math.abs(x) < 3100 && Math.abs(z) < 2550;
    const clear = near && Math.abs(x - wetX(z)) > 50 &&
      !rails.some(([rx, , rz]) => (x - rx) ** 2 + (z - rz) ** 2 < 45 ** 2);
    if (wet) {
      let prev = 0;
      let lo = 2.8, hi = 3.2;
      for (const t of [farms.range(0.12, 0.34), 0.5, farms.range(0.62, 0.88), 1]) {
        const l = t === 1 ? 2.8 : farms.range(1.3, 2.7);
        const r = t === 1 ? 3.2 : farms.range(3.5, 4.9);
        quad(at(prev, 0), at(t, 0), at(t, l), at(prev, lo), 0x676441);
        quad(at(prev, lo), at(t, l), at(t, r), at(prev, hi), t === 1 || prev === 0 ? 0x5e543e : 0x777960);
        quad(at(prev, hi), at(t, r), at(t, margin), at(prev, margin), 0x817447);
        prev = t;
        lo = l;
        hi = r;
      }
      if (clear && farms.next() < 0.52) reeds(x + 1, z, 0, (b.x - a.x) / (b.y - a.y));
    } else {
      quad(at(0, 0), at(1, 0), at(1, margin), at(0, margin), 0x6a6244);
    }
    if (clear && Math.abs(x) < 2450 && Math.abs(x + 1100) > 260 &&
        (x < -1400 || x > 1350 || (x > -540 && z > 720) || (x > 0 && z < -2350)) && farms.next() < 0.1) {
      for (let m = -2; m <= 2; m++) {
        const [tx, , tz] = at(0.5 + m * 8 / length, -2);
        poplar(tx, tz);
      }
    }
  }

  for (let i = 0; i < corners.length - 1; i++) {
    for (let j = 0; j < corners[i]!.length - 1; j++) {
      const across = cuts(farms.int(2, 5));
      const edge = (row: number, u: number) => corners[i]![row]!.clone().lerp(corners[i + 1]![row]!, u);
      for (let k = 1; k < across.length; k++) {
        const left = edge(j, across[k - 1]!);
        const right = edge(j, across[k]!);
        const end = edge(j + 1, across[k - 1]!);
        const far = edge(j + 1, across[k]!);
        const along = cuts(farms.int(2, 6));
        for (let n = 1; n < along.length; n++) {
          const a = left.clone().lerp(end, along[n - 1]!);
          const b = left.clone().lerp(end, along[n]!);
          const c = right.clone().lerp(far, along[n]!);
          const d = right.clone().lerp(far, along[n - 1]!);
          parcel(a, b, c, d);
        }
      }
    }
  }

  for (let z = -4500; z < 4500; z += 15) {
    const a = wetX(z);
    const b = wetX(z + 15);
    const bank = (offset: number, y: number): Point => [a + offset, y, z];
    const next = (offset: number, y: number): Point => [b + offset, y, z + 15];
    quad(bank(-11, 0.24), next(-11, 0.24), next(11, 0.24), bank(11, 0.24), 0x6f86a5);
    for (const sign of [-1, 1]) {
      const l = sign < 0 ? -19 : 11;
      const r = l + 8;
      const left = sign < 0 ? 0 : 0.24;
      const right = sign < 0 ? 0.24 : 0;
      quad(bank(l, left), next(l, left), next(l + 4, 0.64), bank(l + 4, 0.64), 0x505432);
      quad(bank(l + 4, 0.64), next(l + 4, 0.64), next(r, right), bank(r, right), 0x797342);
      if (Math.abs(z) < 2250 && rng.next() < 0.52) reeds(a + sign * 12, z, 0.28, (b - a) / 15);
    }
  }

  function house(x: number, z: number, w: number, h: number, d: number, wall: number) {
    box(x, h / 2, z, w, h, d, wall);
    const roof = rng.next() < 0.5 ? 0x94563e : 0x9e694e;
    for (const side of [-1, 1]) {
      box(x, h + d * 0.09, z + side * d / 4, d * 0.55 + 0.6, 0.46, w + 1, roof, Math.PI / 2, side * 0.36);
      for (let k = -1; k <= 1; k++) {
        box(x + k * w * 0.32, h * 0.65, z + side * d / 2, 1.2, 1.65, 0.18, 0x493e37);
      }
    }
    box(x, h + d * 0.08, z, w, d * 0.16, d * 0.56, wall);
    box(x - w * 0.3, h + 1, z, 0.95, 4, 1.1, 0x996c56);
    box(x, 1.4, z + d / 2, 2, 2.8, 0.22, 0x604738);
    patch(x - w / 2, z - d / 2, w + 4, d + 5, 0.19, 0x796346);
  }
  function court(x: number, z: number) {
    patch(x - 26, z - 20, 52, 41, 0.14, 0xb3986d);
    house(x - 8, z - 10, 21, 7, 10, 0xbaa282);
    house(x + 16, z + 1, 12, 4, 9, 0xb98466);
    house(x - 15, z + 13, 14, 4, 8, 0xc3a17a);
    box(x + 12, 0.9, z + 18, 22, 1.8, 0.65, 0xbfa37d);
    for (let k = 0; k < 5; k++) poplar(x - scatter.range(29, 35), z - 20 + k * 8 + scatter.range(-2, 2));
  }
  for (const [x, z] of [[-470, 380], [175, 380], [-545, -460], [530, -1180], [1420, 230], [-1510, 120]] as const) {
    court(x, z);
  }
  patch(-495, 400, 695, 4, 0.13, 0xaf956d);
  patch(-570, -440, 4, 844, 0.13, 0xaf956d);
  patch(-566, 400, 71, 4, 0.13, 0xaf956d);
  for (let i = 0; i < 13; i++) house(-540 + i * 29, rng.range(-1430, -1360), 19, rng.range(5, 9), 12, 0xc4a783);
  box(-380, 15, -1370, 8, 30, 8, 0xc69e76);
  box(-380, 26, -1370, 4, 5, 8.2, 0x56473d);
  box(-380, 30, -1370, 9, 1, 9, 0xdfc79c);
  const spire = new THREE.Mesh(new THREE.ConeGeometry(6.5, 10, 4), new THREE.MeshStandardMaterial({ color: 0x935b43 }));
  applyDecemberMist(spire.material);
  spire.position.set(-380, 35, -1370);
  spire.rotation.y = Math.PI / 4;
  group.add(spire);

  for (const z of [190, 670, 1040]) {
    for (let k = 0; k < 5; k++) {
      const along = z + k * 7 + scatter.range(-2, 2);
      poplar(wetX(along) + scatter.range(22, 31), along);
    }
  }

  function track(s: number, west = false) {
    const pose = west ? segundaWestRailPoseAt(s) : segundaRailPoseAt(s);
    const extra = s - (west
      ? THREE.MathUtils.clamp(s, SEGUNDA_WEST_RAIL.startS, SEGUNDA_WEST_RAIL.endS)
      : THREE.MathUtils.clamp(s, 0, SEGUNDA_RAIL.length));
    // Ease the off-map track north-south before it reaches the winding channel.
    const run = west ? extra : 220 * Math.tanh(extra / 220);
    const sin = Math.sin(pose.headingRad);
    const cos = Math.cos(pose.headingRad);
    return (offset: number, height: number): Point =>
      [pose.x + run * sin + offset * cos, pose.y + height, pose.z + run * cos - (extra - run) - offset * sin];
  }
  function railway(start: number, end: number, west: boolean) {
    for (let s = start - 4200; s < end + (west ? 2300 : 4200); s += 10) {
      const a = track(s, west);
      const b = track(s + 10, west);
      quad(a(-5, -0.89), b(-5, -0.89), b(-2.2, -0.25), a(-2.2, -0.25), 0x716344);
      quad(a(-2.2, -0.25), b(-2.2, -0.25), b(2.2, -0.25), a(2.2, -0.25), 0x968777);
      quad(a(2.2, -0.25), b(2.2, -0.25), b(5, -0.89), a(5, -0.89), 0x61563f);
      for (const u of [-0.86, 0.86]) {
        quad(a(u - 0.12, 0), b(u - 0.12, 0), b(u + 0.12, 0), a(u + 0.12, 0), 0x423e39);
      }
    }
    for (let s = start; s < end; s += 1.2) {
      const p = west ? segundaWestRailPoseAt(s) : segundaRailPoseAt(s);
      box(p.x, p.y - 0.17, p.z, 3.1, 0.19, 0.34, 0x503f31, p.headingRad);
    }
  }
  railway(0, SEGUNDA_RAIL.length, false);
  railway(SEGUNDA_WEST_RAIL.startS, SEGUNDA_WEST_RAIL.endS, true);
  const padHeight = pad.y - SEGUNDA_RAIL.groundY;
  box(pad.x, pad.y - padHeight / 2, pad.z, 11, padHeight, 10, 0x8e7451, laneYaw);
  const boardY = crossing.y - 0.03;
  const laneY = SEGUNDA_RAIL.groundY + 0.28;
  for (const side of [-1, 1]) {
    const at = (distance: number, y: number): Point =>
      [crossing.x + side * distance * laneCos, y, crossing.z - side * distance * laneSin];
    box(...at(186, laneY / 2), 348, laneY, 6, 0xc6ad82, laneYaw);
    const slope = Math.atan2(laneY - boardY, 9.94);
    const center = at(7.03 + 0.45 * Math.sin(slope), (boardY + laneY) / 2 - 0.45 * Math.cos(slope));
    box(...center, 9.94 / Math.cos(slope), 0.9, 6, 0xb69b71, laneYaw, side * slope);
  }
  // Leave the rail heads and wheel flanges clear on both sides of each rail.
  for (const offset of [-1.56, 0, 1.56]) {
    for (let i = 0; i < 10; i++) {
      const along = i * 0.6 - 2.7;
      box(crossing.x + offset * laneCos + along * laneSin, boardY - 0.11,
        crossing.z - offset * laneSin + along * laneCos,
        offset === 0 ? 1.3 : 1, 0.22, 0.58, i % 2 ? 0x94714e : 0xa98760, laneYaw);
    }
  }

  function pole(x: number, z: number, headingRad: number) {
    const y = SEGUNDA_RAIL.groundY;
    box(x, y + 4.5, z, 0.52, 9, 0.52, 0x392d25, headingRad);
    box(x, y + 8.1, z, 4.6, 0.52, 0.46, 0x392d25, headingRad);
    for (const u of [-1.8, 1.8]) {
      box(x + u * Math.cos(headingRad), y + 8.65, z - u * Math.sin(headingRad),
        0.48, 0.62, 0.48, 0xe7d9bb, headingRad);
    }
  }
  for (const { x, z, headingRad } of SEGUNDA_POLES) pole(x, z, headingRad);
  for (let s = 680; s <= SEGUNDA_TRAIN.escapeS; s += 55) {
    if (SEGUNDA_POLES.some(p => p.s === s)) continue;
    const [x, , z] = track(s)(SEGUNDA_RAIL.poleOffset, 0);
    pole(x, z, segundaRailPoseAt(s).headingRad);
  }
  const westernTrees = createRng(1222);
  for (let z = -1180; z <= -980; z += 40) poplar(-3100, z, westernTrees.range(12, 21));
  const { startS, bendS, endS } = SEGUNDA_WEST_RAIL;
  for (let s = bendS - 55 * Math.floor((bendS - startS) / 55); s <= endS; s += 55) {
    const at = track(s, true);
    const { headingRad } = segundaWestRailPoseAt(s);
    const [x, , z] = at(SEGUNDA_RAIL.poleOffset, 0);
    pole(x, z, headingRad);
    if (s === bendS) {
      const [otherX, , otherZ] = at(-SEGUNDA_RAIL.poleOffset, 0);
      pole(otherX, otherZ, headingRad);
    }
  }
  const [sx, , sz] = track(1400, true)(-6, 0);
  const yaw = segundaWestRailPoseAt(1400).headingRad;
  box(sx, 5, sz, 0.55, 10, 0.55, 0xe9dcc1, yaw);
  box(sx, 9, sz, 4.8, 1, 0.65, 0xad3925, yaw);
  box(sx, 7, sz, 1.3, 1.9, 0.8, 0x302b29, yaw);

  // Place the yards inside field corners after the original scenery has consumed its random sequence.
  for (const [i, j, count] of [[2, 5, 2], [2, 7, 5], [5, 6, 3], [5, 9, 6],
    [10, 7, 5], [11, 9, 3], [12, 6, 2]] as const) {
    const corner = corners[i]![j]!;
    const x = corner.x + 48;
    const z = corner.y + 42;
    court(x, z);
    for (let k = 0; k < count; k++) {
      house(x + rng.range(-9, 15), z + 42 + k * 24, rng.range(16, 29), rng.range(6, 10), 13, 0xb69d7d);
    }
    if (count < 5) continue;
    house(x + 49, z + 52, 33, 11, 17, 0xc3ac8b);
    box(x + 40, 16, z + 68, 8, 32, 8, 0xb39b7c);
    box(x + 40, 28, z + 68, 8.2, 5, 4, 0x56473d);
    box(x + 40, 32, z + 68, 10, 1, 10, 0xd2bd9e);
    box(x + 40, 34, z + 68, 8, 3, 8, 0x89563f);
  }
  court(475, -655);
  house(507, -662, 31, 11, 16, 0xc3ac8b);
  house(555, -651, 25, 8, 13, 0xb69d7d);
  house(581, -660, 18, 7, 11, 0xc3a17a);
  box(525, 18, -643, 10, 36, 10, 0xc69e76);
  box(525, 31, -643, 5, 6, 10.2, 0x56473d);
  box(525, 36, -643, 12, 1.5, 12, 0xdfc79c);
  const steeple = spire.clone();
  steeple.position.set(525, 42, -643);
  steeple.scale.setScalar(1.25);
  group.add(steeple);

  for (const [x, z, count, slope] of [
    [-1870, -955, 14, 0.18], [-1515, -1100, 9, -0.12], [-865, -740, 15, 0.26],
    [-730, -1120, 8, -0.15], [369, -844, 10, 0.1], [722, -790, 12, -0.24],
    [1120, -960, 8, 0.3], [1180, -598, 11, -0.12],
  ] as const) {
    for (let k = 0; k < count; k++) {
      const along = k * 12 + scatter.range(-2, 2);
      poplar(x + along, z + slope * along, scatter.range(18, 29));
    }
  }
  props.finish();
  function surface(name: string, positions: number[], shades: number[], texcoords?: number[]) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3));
    if (texcoords) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(texcoords, 2));
    geometry.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({ map: texcoords ? fieldTexture() : null, vertexColors: true, roughness: 1 });
    applyDecemberMist(material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  surface('winter_fields', fields, fieldColors, uv);
  surface('segunda_banks_and_rail', ground, colors);
  return group;
}
