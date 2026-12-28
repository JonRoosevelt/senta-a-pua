import * as THREE from 'three';
import { SEGUNDA_DEFENSE } from '../combat/segundaDefense.ts';
import { segundaCanalX as wetX, SEGUNDA_POLES, SEGUNDA_RAIL, SEGUNDA_WEST_RAIL, segundaRailPoseAt, segundaWestRailPoseAt } from '../combat/segundaRail.ts';
import { SEGUNDA_TRAIN } from '../combat/segundaTrain.ts';
import { createRng } from '../core/rng.ts';
import type { AssetLoader, InstancedAssetTransform } from '../render/assetLoader.ts';
import { rushClump, winterCrown, winterWater } from './segundaWinter.ts';
import { preparePiaveBatch } from './piaveStatic.ts';
import { applyDecemberMist, shadeDecemberAsset } from './segundaHorizon.ts';

function fieldTexture() {
  const rng = createRng(1944);
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  for (let x = 0; x < size; x++) {
    const row = rng.int(198, 250) - (x % 6 === 0 ? 41 : 0);
    for (let z = 0; z < size; z++) {
      const i = (z * size + x) * 4;
      const furrow = Math.sin(x * 0.26 + Math.sin(z * 0.1)) * 7;
      const soil = Math.cos(z * 0.19 + x * 0.08) * Math.sin(x * 0.13) * 24 + Math.cos(z * 0.06 - x * 0.09) * 14;
      data.fill(Math.min(255, row + furrow + soil + rng.int(-13, 9)), i, i + 3);
      data[i + 3] = 255;
    }
  }
  const map = new THREE.DataTexture(data, size, size);
  map.generateMipmaps = true;
  map.anisotropy = 4;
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
      const material = new THREE.MeshStandardMaterial({ roughness: 1, vertexColors: geometry.hasAttribute('color') });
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

export type UpdateBatch = (view: THREE.Frustum, light: THREE.Frustum | null, eye: THREE.Vector3) => void;

export function createSegundaLandscape(loader?: AssetLoader, onReady?: (updates: UpdateBatch[], obstacles: THREE.InstancedMesh[]) => void) {
  const group = new THREE.Group();
  group.name = 'segunda_world_root';
  const rng = createRng(10121944);
  const scatter = createRng(784);
  const fields: number[] = [];
  const fieldColors: number[] = [];
  const uv: number[] = [];
  const props = batch(group, 'winter_props', new THREE.BoxGeometry());
  const box = props.add;
  function scenery(name: string) {
    return { fallback: batch(group, name, new THREE.BoxGeometry()), sites: [] as InstancedAssetTransform[] };
  }
  const trees = scenery('winter_branches');
  const treeYaw = createRng(231244);
  const ground: number[] = [];
  const colors: number[] = [];
  const tint = new THREE.Color();
  function quad(a: Point, b: Point, c: Point, d: Point, color: number | null, positions = ground, shades = colors) {
    positions.push(...a, ...b, ...c, ...a, ...c, ...d);
    if (color === null) return;
    tint.setHex(color);
    for (let i = 0; i < 6; i++) shades.push(tint.r, tint.g, tint.b);
  }
  function patch(x: number, z: number, w: number, d: number, y: number, color: number) {
    quad([x, y, z], [x, y, z + d], [x + w, y, z + d], [x + w, y, z], color);
  }

  const westEnd = segundaWestRailPoseAt(SEGUNDA_WEST_RAIL.endS);
  function poplar(x: number, z: number, h = rng.range(12, 21)) {
    if (z < westEnd.z && Math.abs(x - westEnd.x - (z - westEnd.z) * Math.tan(westEnd.headingRad)) < 12) return;
    trees.sites.push({ pos: { x, y: 0, z }, rotY: treeYaw.range(0, Math.PI * 2), scale: h / 14 });
    const box = trees.fallback.add;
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

  const crops = [0xb29a64, 0x737947, 0x946d50, 0x858153, 0xc2a575, 0x684d40, 0x8c8a58, 0x675f3f, 0xa57c58];
  const planting = createRng(31244);
  const pollards = batch(group, 'winter_pollards', winterCrown(true));
  const slender = batch(group, 'winter_alders', winterCrown(false));
  const hedges = batch(group, 'winter_hedges', new THREE.IcosahedronGeometry(0.5));
  const rushes = batch(group, 'winter_rushes', rushClump());
  const pools: number[] = [];
  const poolColors: number[] = [];
  function thicket(x: number, z: number, h: number, w: number) {
    hedges.add(x, h * 0.38, z, w, h, w * 0.78, planting.next() < 0.5 ? 0x594a35 : 0x555435, planting.range(0, 6));
  }
  function willow(x: number, z: number, h: number) {
    const w = h * planting.range(0.65, 1.17);
    (w < h * 0.83 ? slender : pollards).add(x, 0, z, w, h, w, planting.next() < 0.6 ? 0x493a31 : 0x664d39, planting.range(0, 6));
    thicket(x, z, h * 0.18, h * 0.55);
  }
  const lockZ = -690;
  const lockX = wetX(lockZ);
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
  const borders = createRng(885);
  function parcel(a: THREE.Vector2, b: THREE.Vector2, c: THREE.Vector2, d: THREE.Vector2) {
    const length = a.distanceTo(b);
    const wet = length > 95 && farms.next() < 0.24;
    const margin = wet ? 9 : farms.range(0.5, 2.8);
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
        if (clear) {
          quad(at(prev, lo), at(t, l), at(t, r + 2), at(prev, hi + 2), 0x566967, pools, poolColors);
        } else {
          quad(at(prev, lo), at(t, l), at(t, r + 2), at(prev, hi + 2), t === 1 || prev === 0 ? 0x5e543e : 0x777960);
        }
        quad(at(prev, hi + 2), at(t, r + 2), at(t, margin), at(prev, margin), 0x817447);
        prev = t;
        lo = l;
        hi = r;
      }
      if (clear && farms.next() < 0.52) reeds(x + 1, z, 0, (b.x - a.x) / (b.y - a.y));
    } else {
      quad(at(0, 0), at(1, 0), at(1, margin), at(0, margin), 0x6a6244);
    }
    if (clear && x > -2530 && x < -1500 && z > -1450 && z < 320) {
      for (const end of [b, d]) {
        const distance = a.distanceTo(end);
        const edge = (t: number, offset: number): Point => [
          a.x + (end.x - a.x) * t + (end.y - a.y) / distance * offset, 0.07,
          a.y + (end.y - a.y) * t - (end.x - a.x) / distance * offset,
        ];
        let left = edge(0, -2), right = edge(0, 2);
        const steps = Math.ceil(distance / 9);
        for (let k = 1; k <= steps; k++) {
          const t = k / steps;
          const drift = Math.sin(t * 9) * 2 + borders.range(-1, 1);
          const l = edge(t, drift - borders.range(1, 3)), r = edge(t, drift + borders.range(1, 4));
          quad(left, l, r, right, borders.next() < 0.5 ? 0x514b2e : 0x6a6036);
          left = l;
          right = r;
          const [tx, , tz] = l;
          if (rails.some(([rx, , rz]) => (tx - rx) ** 2 + (tz - rz) ** 2 < 135 ** 2)) continue;
          if (borders.next() < 0.44) thicket(tx, tz, borders.range(1, 4), borders.range(4, 10));
          if (borders.next() < 0.075) willow(tx, tz, borders.range(7, 18));
          for (let j = 0; j < 3; j++) {
            const [gx, , gz] = edge(t - borders.next() / steps, drift + borders.range(-3, 3));
            rushes.add(gx, 0.07, gz, 4, borders.range(0.8, 2.1), 5, j ? 0xa57a39 : 0x826433, j);
          }
        }
      }
    }
    if (clear && length > 85 && Math.abs(x - wetX(z)) > 210 && planting.next() < 0.27) {
      const wooded = planting.next() < 0.42;
      const count = planting.int(6, 15);
      for (let k = 0; k < count; k++) {
        const [tx, , tz] = at(0.5 + (k - count / 2) * 5 / length, planting.range(-3, 0));
        if (rails.some(([rx, , rz]) => (tx - rx) ** 2 + (tz - rz) ** 2 < 125 ** 2) ||
            Math.abs(tx - wetX(tz)) < 170 || (Math.abs(tx) < 710 && Math.abs(tz) < 1520)) continue;
        if (wooded && k % 3 === 0) willow(tx, tz, planting.range(10, 23));
        else thicket(tx, tz, planting.range(2, 5), planting.range(5, 10));
      }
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

  const canal: number[] = [];
  const waterColors: number[] = [];
  for (let z = -4500; z < 4500; z += 15) {
    const a = wetX(z);
    const b = wetX(z + 15);
    const bank = (offset: number, y: number): Point => [a + offset, y, z];
    const next = (offset: number, y: number): Point => [b + offset, y, z + 15];
    for (const [l, r] of [[-11, -8], [-8, 8], [8, 11]] as const) {
      quad(bank(l, 0.24), next(l, 0.24), next(r, 0.24), bank(r, 0.24), null, canal);
      for (const offset of [l, l, r, l, r, r]) {
        const edge = Math.abs(offset) === 11;
        tint.setHex(edge ? 0x48594e : 0x638795);
        waterColors.push(tint.r, tint.g, tint.b);
      }
    }
    for (const sign of [-1, 1]) {
      const crest = 1.16 + 0.18 * Math.sin(z / 66);
      const endCrest = 1.16 + 0.18 * Math.sin((z + 15) / 66);
      const strip = (l: number, r: number, y: number, h: number, ny: number, nh: number, color: number) => {
        if (sign > 0) quad(bank(l, y), next(l, ny), next(r, nh), bank(r, h), color);
        else quad(bank(-r, h), next(-r, nh), next(-l, ny), bank(-l, y), color);
      };
      strip(11, 15, 0.24, crest, 0.24, endCrest, 0x535335);
      strip(15, 19, crest, crest, endCrest, endCrest, sign > 0 ? 0xbba071 : 0x97864f);
      strip(19, 25, crest, 0, endCrest, 0, 0x787442);
      if (Math.abs(z) < 2100 && planting.next() < 0.54) {
        for (let i = 0; i < 10; i++) {
          const t = planting.next();
          rushes.add(a + (b - a) * t + sign * planting.range(9, 12), 0.24, z + 15 * t,
            2.8, planting.range(1.4, 3.2), 3.5, i % 3 ? 0xc09550 : 0x9b713b, i);
        }
      }
      if (Math.abs(z) < 2250 && rng.next() < 0.52) reeds(a + sign * 12, z, 0.28, (b - a) / 15);
    }
  }

  for (const [start, side, length, width] of [
    [60, -1, 330, 98], [505, 1, 150, 52], [-1050, -1, 230, 72], [-420, 1, 240, 85],
  ] as const) {
    const shore = (t: number, outer: boolean): Point => {
      const z = start + length * t;
      const span = Math.sin(Math.PI * t) * (0.78 + 0.16 * Math.sin(17 * t) + 0.06 * Math.sin(43 * t));
      return [wetX(z) + side * (42 + (outer ? 2 + width * span : -12 * span)), 0.12, z];
    };
    for (let i = 0; i < 24; i++) {
      const t = i / 24;
      const u = (i + 1) / 24;
      const a = shore(t, side < 0), b = shore(u, side < 0);
      const c = shore(u, side > 0), d = shore(t, side > 0);
      const inner = (p: Point, q: Point): Point => [p[0] + (q[0] - p[0]) * Math.min(0.35, 14 / Math.abs(q[0] - p[0])), p[1], p[2]];
      const l = inner(a, d), r = inner(d, a), nl = inner(b, c), nr = inner(c, b);
      function waterBand(p: Point, q: Point, r: Point, s: Point, left: number, right: number) {
        quad(p, q, r, s, null, pools);
        for (const color of [left, left, right, left, right, right]) {
          tint.setHex(color);
          poolColors.push(tint.r, tint.g, tint.b);
        }
      }
      waterBand(a, b, nl, l, 0x253523, 0x607e88);
      waterBand(l, nl, nr, r, 0x607e88, 0x607e88);
      waterBand(r, nr, c, d, 0x607e88, 0x253523);
      for (const [x, , z] of [a, d]) {
        for (let j = 0; j < 13; j++) {
          rushes.add(x + planting.range(-5, 5), 0.1, z + planting.range(-7, 7), 5, planting.range(1.6, 3.6), 5,
            j % 3 ? 0xb68a4b : 0x91713d, j);
        }
      }
    }
  }
  for (const side of [-1, 1]) {
    for (let z = -1750; z < 1850; z += planting.range(145, 315)) {
      const count = planting.int(5, 13);
      for (let i = 0; i < count; i++) {
        const tz = z + i * 10 + planting.range(-2, 2);
        if (Math.abs(tz - lockZ) < 48) continue;
        willow(wetX(tz) + side * planting.range(25, 30), tz, planting.range(8, 17));
      }
    }
  }

  const houses = {
    farmhouse: scenery('winter_farms'),
    house01: scenery('winter_village'),
    hamlet: scenery('winter_hamlet'),
    shed: scenery('winter_sheds'),
    smoke: scenery('winter_hearth'),
  };
  function house(x: number, z: number, w: number, h: number, d: number, wall: number,
    asset: keyof typeof houses = 'hamlet', turn = false) {
    const { fallback, sites } = houses[asset];
    const box = turn
      ? (px: number, y: number, pz: number, width: number, height: number, depth: number, color: number, yaw = 0, tilt = 0) =>
        fallback.add(x + pz - z, y, z - (px - x), width, height, depth, color, yaw + Math.PI / 2, tilt)
      : fallback.add;
    if (asset === 'smoke' || asset === 'shed') {
      sites.push({ pos: { x, y: 0, z }, rotY: 0, scale: asset === 'smoke' ? 1 : { x: w / 12, y: 1, z: d / 8 } });
    } else {
      const [width, height, depth] = asset === 'farmhouse' ? [14, 9.1, 9.35] as const
        : asset === 'house01' ? [10, 7, 7.25] as const : [10.003, 7.026, 7.25] as const;
      sites.push({
        pos: { x, y: asset === 'hamlet' ? 0 : 0.18, z },
        rotY: (x < 0 ? Math.PI : 0) + (turn ? Math.PI / 2 : 0),
        scale: { x: w / width, y: (h + 2) / height, z: d / depth },
      });
    }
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
    const [width, depth] = turn ? [d, w] : [w, d];
    patch(x - width / 2, z - depth / 2, width + 4, depth + 5, 0.19, 0x796346);
  }
  function court(x: number, z: number, cottages: 'house01' | 'shed' = 'shed') {
    patch(x - 26, z - 20, 52, 41, 0.14, 0xb3986d);
    house(x - 8, z - 10, 21, 7, 10, 0xbaa282, x === -470 ? 'smoke' : 'farmhouse');
    const sideCourt = cottages === 'house01';
    house(x + (sideCourt ? 10 : 16), z + 1, 12, 4, 9, 0xb98466, cottages, sideCourt);
    house(x - 15, z + 13, 14, 4, 8, 0xc3a17a, cottages);
    box(x + 12, 0.9, z + 18, 22, 1.8, 0.65, 0xbfa37d);
    for (let k = 0; k < 5; k++) poplar(x - scatter.range(29, 35), z - 20 + k * 8 + scatter.range(-2, 2));
  }
  for (const [x, z] of [[-470, 380], [175, 380], [-545, -460], [530, -1180], [1420, 230], [-1510, 120]] as const) {
    court(x, z);
  }
  patch(-495, 400, 695, 4, 0.13, 0xaf956d);
  patch(-570, -440, 4, 844, 0.13, 0xaf956d);
  patch(-566, 400, 71, 4, 0.13, 0xaf956d);
  for (const [x, turn] of [
    [-540], [-519, true], [-482], [-456, true], [-431], [-395], [-345, true],
    [-324], [-310, true], [-274], [-246], [-225, true], [-192],
  ] as const) {
    house(x, rng.range(-1430, -1360), 19, rng.range(5, 9), 12, 0xc4a783, 'house01', turn);
  }
  const towers = batch(group, 'winter_towers', new THREE.BoxGeometry());
  towers.add(-380, 15, -1370, 8, 30, 8, 0xc69e76);
  towers.add(-380, 26, -1370, 4, 5, 8.2, 0x56473d);
  towers.add(-380, 30, -1370, 9, 1, 9, 0xdfc79c);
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
      quad(a(-6, -0.89), b(-6, -0.89), b(-2.2, -0.25), a(-2.2, -0.25), 0x574b42);
      quad(a(-2.2, -0.25), b(-2.2, -0.25), b(2.2, -0.25), a(2.2, -0.25), 0xbfb39d);
      quad(a(2.2, -0.25), b(2.2, -0.25), b(6, -0.89), a(6, -0.89), 0x493f3b);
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
  for (const [west, start, side] of [[true, 290, 1], [true, 1260, -1], [false, 1730, -1]] as const) {
    for (let i = 0; i < 19; i++) {
      const at = track(start + i * 11, west);
      const [x, , z] = at(side * planting.range(164, 196), 0);
      willow(x, z, planting.range(12, 24));
      const [hx, , hz] = at(side * planting.range(152, 162), 0);
      thicket(hx, hz, planting.range(3, 6), planting.range(9, 15));
    }
  }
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
  court(475, -655, 'house01');
  house(507, -662, 31, 11, 16, 0xc3ac8b, 'farmhouse');
  house(555, -651, 25, 8, 13, 0xb69d7d, 'house01');
  house(585, -663, 18, 7, 11, 0xc3a17a, 'house01', true);
  towers.add(525, 18, -643, 10, 36, 10, 0xc69e76);
  towers.add(525, 31, -643, 5, 6, 10.2, 0x56473d);
  towers.add(525, 36, -643, 12, 1.5, 12, 0xdfc79c);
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
  const keeperX = lockX - 36;
  patch(keeperX - 14, lockZ - 16, 31, 32, 0.16, 0xb69b77);
  box(keeperX, 5, lockZ, 16, 10, 21, 0xfff2d3);
  box(keeperX, 10, lockZ, 18, 0.8, 23, 0x30474d);
  box(keeperX, 11.6, lockZ, 10, 3.2, 21, 0xfff2d3);
  box(keeperX, 14.2, lockZ, 4, 4, 15, 0xfff2d3);
  box(keeperX, 16.4, lockZ, 5.2, 0.9, 17, 0x254751);
  for (const side of [-1, 1]) {
    box(keeperX + side * 4.5, 12.1, lockZ, 10.4, 0.85, 23, 0x2d5961, 0, -side * 0.44);
    for (const dz of [-7, 0, 7]) {
      box(keeperX + side * 8, 6.8, lockZ + dz, 0.32, 3.3, 2.8, 0x374443);
    }
    box(lockX + side * 11, 1.4, lockZ, 3, 2.8, 12, 0x988369);
    box(lockX + side * 8, 2.3, lockZ, 1.3, 4.6, 1.3, 0x504033);
  }
  box(lockX, 1, lockZ, 22, 1.6, 2, 0x614d39);
  box(lockX, 2.7, lockZ, 26, 0.5, 3, 0xb09a79);
  box(lockX, 4.4, lockZ, 17, 0.36, 0.42, 0x453531);
  for (const [x, z] of [[-845, 214], [-1495, -315], [-2130, -540], [2620, -1810], [3920, -2490]] as const) {
    court(x, z);
    box(x - 24, 1.5, z, 1, 3, 38, 0xc2a17a);
    box(x + 24, 1.5, z, 1, 3, 38, 0xc2a17a);
    for (const side of [-1, 1]) box(x + side * 15, 1.5, z + 19, 18, 3, 1, 0xba9367);
    for (let i = 0; i < 3; i++) thicket(x + 32, z - 10 + i * 8, 20 + i * 3, 6);
  }
  for (const [x, z, width, depth, count] of [
    [-2010, -535, 59, 33, 54], [-2230, -431, 42, 28, 37], [-2370, -812, 105, 45, 80],
    [-1290, 214, 55, 75, 58], [-1020, 38, 42, 54, 41], [-1480, -602, 77, 41, 54],
    [-1750, -1130, 99, 55, 66], [-897, -510, 57, 26, 34],
  ] as const) {
    for (let i = 0; i < count; i++) {
      const angle = i * 2.4;
      const radius = Math.sqrt(planting.next());
      const tx = x + Math.cos(angle) * radius * width;
      const tz = z + Math.sin(angle) * radius * depth;
      if (Math.abs(tx - wetX(tz)) < 45) continue;
      willow(tx, tz, planting.range(12, 28) * (1.2 - radius * 0.4));
    }
  }
  const grove = pollards.finish();
  const alders = slender.finish();
  const hedge = hedges.finish();
  const rush = rushes.finish();
  rush.material.side = THREE.DoubleSide;
  const branches = trees.fallback.finish();
  const sheds = houses.shed.fallback.finish();
  const hearth = houses.smoke.fallback.finish();
  const hamlet = houses.hamlet.fallback.finish();
  const obstacles: THREE.InstancedMesh[] = [props.finish(), branches, sheds, hearth, hamlet, grove, alders, hedge];
  const updates: UpdateBatch[] = [preparePiaveBatch(grove, 160), preparePiaveBatch(alders, 160), preparePiaveBatch(hedge, 160)];
  const cullRushes = preparePiaveBatch(rush, 150);
  updates.push(view => cullRushes(view, null));
  function load(id: string, sites: InstancedAssetTransform[], fallback?: THREE.Object3D[], castShadow = true) {
    return loader?.loadInstancedAsset(id, sites, group, fallback, {
      name: 'winter_' + id.replace(/^winter-/, ''),
      matteClamp: false, frustumCulled: true, castShadow,
      onLoaded(mesh) {
        shadeDecemberAsset(mesh);
        if (!fallback) mesh.visible = false;
      },
    });
  }
  async function prop(id: string, sites: InstancedAssetTransform[], proxy: THREE.InstancedMesh, casts = true) {
    proxy.castShadow = casts;
    const mesh = await load(id, sites, [proxy], casts);
    if (!mesh) return;
    const update = preparePiaveBatch(mesh);
    updates.push(casts ? update : view => update(view, null));
  }
  async function landmark(id: string, lod: string | null, sites: InstancedAssetTransform[], proxy: THREE.InstancedMesh,
    extras: THREE.Object3D[] = []) {
    proxy.castShadow = true;
    const fallback = [proxy, ...extras];
    const cottages = id === 'house01';
    const [far, near] = await Promise.all([
      lod && load(lod, cottages ? sites.concat(houses.hamlet.sites) : sites, cottages ? [...fallback, hamlet] : fallback),
      load(id, sites),
    ]);
    // Cargo rays use the original landmark bounds even when the distant mesh is active.
    obstacles.push(near || proxy);
    if (!near) {
      if (far) updates.push(preparePiaveBatch(far));
      return;
    }
    if (!far) {
      for (const node of fallback) node.visible = false;
      near.visible = true;
      updates.push(preparePiaveBatch(near));
      return;
    }
    const close = new Uint8Array(sites.length);
    const detail = preparePiaveBatch(near, i => !!close[i]);
    const distant = preparePiaveBatch(far, i => !close[i]);
    updates.push((view, light, eye) => {
      for (let i = 0; i < sites.length; i++) {
        const { x, y, z } = sites[i]!.pos;
        close[i] = (eye.x - x) ** 2 + (eye.y - y) ** 2 + (eye.z - z) ** 2 < 300 ** 2 ? 1 : 0;
      }
      detail(view, light);
      distant(view, light);
    });
  }
  const loads = [
    prop('winter-poplar', trees.sites, branches, false),
    prop('winter-outbuilding', houses.shed.sites, sheds),
    prop('winter-smoking-farmhouse', houses.smoke.sites, hearth),
    landmark('farmhouse', 'winter-farmhouse-lod', houses.farmhouse.sites, houses.farmhouse.fallback.finish()),
    landmark('house01', 'winter-house-lod', houses.house01.sites, houses.house01.fallback.finish()),
    landmark('church', null, [
      { pos: { x: -380, y: 0, z: -1350 }, rotY: Math.PI, scale: 1.8 },
      { pos: { x: 525, y: 0, z: -638 }, rotY: 0, scale: 2 },
    ], towers.finish(), [spire, steeple]),
  ];
  if (onReady) void Promise.all(loads).then(() => onReady(updates, obstacles));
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
    return material;
  }
  surface('winter_fields', fields, fieldColors, uv);
  surface('segunda_banks_and_rail', ground, colors);
  winterWater(surface('winter_canal', canal, waterColors));
  winterWater(surface('winter_marsh', pools, poolColors));
  return group;
}
