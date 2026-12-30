import { SceneryGroup } from './sceneryKit.ts';
import { railPost, routeBatch, routeMaterial, segundaRailSection, sleeper, sluice, westernSignal } from './routeProps.ts';
import { paintVegetation, plantTile } from './vegetation.ts';
import { finishBuild } from './worldBuild.ts';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { crossingMaterial, timber } from './crossings.ts';
import { SEGUNDA_DEFENSE } from '../combat/segundaDefense.ts';
import { segundaCanalX as wetX, SEGUNDA_POLES, SEGUNDA_RAIL, SEGUNDA_WEST_RAIL, segundaRailPoseAt, segundaWestRailPoseAt } from '../combat/segundaRail.ts';
import { SEGUNDA_TRAIN } from '../combat/segundaTrain.ts';
import { localPoint, segmentBoxT } from '../core/math.ts';
import { createRng } from '../core/rng.ts';
import { PISA_RUNWAY } from '../mission/segundaRunway.ts';
import type { AssetLoader, InstancedAssetTransform } from '../render/assetLoader.ts';
import { applyGroundDetail, treeFloor } from './groundDetail.ts';
import { rushClump, winterCrown, winterWater } from './segundaWinter.ts';
import { preparePiaveBatch } from './piaveStatic.ts';
import { applyDecemberMist, shadeDecemberAsset } from './segundaHorizon.ts';
import { winterSceneryShadow } from './segundaShadows.ts';

export function batch(group: THREE.Group, name: string, geometry: THREE.BufferGeometry, vegetation = false) {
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
    finish(castShadow = true) {
      const material = new THREE.MeshStandardMaterial({ roughness: 1, vertexColors: geometry.hasAttribute('color') });
      if (vegetation) paintVegetation(material);
      applyDecemberMist(material);
      if (castShadow) winterSceneryShadow(material);
      const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
      mesh.name = name;
      mesh.castShadow = castShadow;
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

export function poplarBranches(box: ReturnType<typeof batch>['add'], x: number, z: number, h: number) {
  box(x, h / 2, z, 0.62, h, 0.62, 0x443938);
  for (let i = 0; i < 8; i++) {
    const angle = i * 2.4;
    const y = h * (0.32 + i * 0.072);
    const length = h * (0.37 - i * 0.029);
    const r = length * 0.22;
    box(x + r * Math.cos(angle), y + length * 0.46, z - r * Math.sin(angle),
      0.32, length, 0.32, 0x50443e, angle, -0.46);
  }
}

export function winterRoots(group: THREE.Group) {
  const shape = new THREE.CircleGeometry(1, 9).rotateX(-Math.PI / 2);
  const position = shape.getAttribute('position');
  const tones = [1, 1, 1, 0.72];
  for (let i = 1; i < position.count; i++) {
    const radius = 0.89 + 0.21 * Math.sin((i % 9) * 2.7);
    position.setXYZ(i, position.getX(i) * radius, 0, position.getZ(i) * radius);
    tones.push(1, 1, 1, 0);
  }
  shape.setAttribute('color', new THREE.Float32BufferAttribute(tones, 4));
  const roots = batch(group, 'winter_roots', shape);
  return {
    add(x: number, y: number, z: number, w: number, h: number, yaw: number) {
      roots.add(x, y, z, w * 0.17, 1, h * 0.13, 0x392c1f, yaw);
    },
    finish() {
      const mesh = roots.finish(false);
      mesh.material.transparent = true;
      mesh.material.depthWrite = false;
    },
  };
}

type Point = [number, number, number];

export function segundaTrack(...[a, b, quad]: Parameters<typeof segundaRailSection>) {
  quad(a(-6, -0.89), b(-6, -0.89), b(-3, -0.4), a(-3, -0.4), 0x787047);
  quad(a(-3, -0.4), b(-3, -0.4), b(-2.2, -0.25), a(-2.2, -0.25), 0x92816a);
  quad(a(-2.2, -0.25), b(-2.2, -0.25), b(2.2, -0.25), a(2.2, -0.25), 0xbfb39d);
  quad(a(2.2, -0.25), b(2.2, -0.25), b(3, -0.4), a(3, -0.4), 0x84735e);
  quad(a(3, -0.4), b(3, -0.4), b(6, -0.89), a(6, -0.89), 0x625c3f);
  segundaRailSection(a, b, quad);
}

export const keeper = { offset: -36, width: 21, height: 12, depth: 16, wall: 0xbf926a };

export function addWinterHouse(
  { fallback, sites }: { fallback: ReturnType<typeof batch>; sites: InstancedAssetTransform[] },
  asset: 'house01' | 'hamlet' | 'shed' | 'smoke' | 'farmhouse',
  x: number, z: number, w: number, h: number, d: number, wall: number, roof: number, turn: boolean,
) {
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
  for (const side of [-1, 1]) {
    box(x, h + d * 0.09, z + side * d / 4, d * 0.55 + 0.6, 0.46, w + 1, roof, Math.PI / 2, side * 0.36);
    for (let k = -1; k <= 1; k++) {
      box(x + k * w * 0.32, h * 0.65, z + side * d / 2, 1.2, 1.65, 0.18, 0x493e37);
    }
  }
  box(x, h + d * 0.08, z, w, d * 0.16, d * 0.56, wall);
  box(x - w * 0.3, h + 1, z, 0.95, 4, 1.1, 0x996c56);
  box(x, 1.4, z + d / 2, 2, 2.8, 0.22, 0x604738);
}

export function courtWall(box: ReturnType<typeof batch>['add'], x: number, z: number) {
  box(x + 12, 0.9, z + 18, 22, 1.8, 0.65, 0xbfa37d);
}

export function courtEnclosure(box: ReturnType<typeof batch>['add'], x: number, z: number) {
  box(x - 24, 1.5, z, 1, 3, 38, 0xc2a17a);
  box(x + 24, 1.5, z, 1, 3, 38, 0xc2a17a);
  for (const side of [-1, 1]) box(x + side * 15, 1.5, z + 19, 18, 3, 1, 0xba9367);
}

export function hamletTower(box: ReturnType<typeof batch>['add'], x: number, z: number) {
  box(x, 16, z, 8, 32, 8, 0xb39b7c);
  box(x, 28, z, 8.2, 5, 4, 0x56473d);
  box(x, 32, z, 10, 1, 10, 0xd2bd9e);
  box(x, 34, z, 8, 3, 8, 0x89563f);
}

export type UpdateBatch = (view: THREE.Frustum, light: THREE.Frustum | null, eye: THREE.Vector3) => void;

export function createSegundaLandscape(loader?: AssetLoader, onReady?: (updates: UpdateBatch[], obstacles: THREE.InstancedMesh[]) => void) {
  const { group, loadAssets } = finishBuild(buildSegundaLandscape(loader));
  loadAssets(onReady);
  return group;
}

export function* buildSegundaLandscape(loader?: AssetLoader, schedule?: (work: Generator<void, void>) => void) {
  const group = new SceneryGroup();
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
  const treeShape = createRng(231244);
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

  const wear = createRng(1224);
  function wornPatch(x: number, z: number, w: number, d: number, y: number, color: number, maxInset = Infinity) {
    const n = Math.max(2, Math.ceil(w / 8));
    const edge = (i: number, side: number): Point => {
      const trim = (i === 0 || i === n ? 0.29 : 0) + wear.range(-0.09, 0.09);
      return [x + w * i / n, y, z + d * (0.5 + side * (0.5 - Math.min(trim, maxInset / d)))];
    };
    let a = edge(0, -1), b = edge(0, 1);
    for (let i = 1; i <= n; i++) {
      const c = edge(i, 1), e = edge(i, -1);
      quad(a, b, c, e, color);
      a = e;
      b = c;
    }
  }

  const westEnd = segundaWestRailPoseAt(SEGUNDA_WEST_RAIL.endS);
  function poplar(x: number, z: number, h = rng.range(12, 21)) {
    if (z < westEnd.z && Math.abs(x - westEnd.x - (z - westEnd.z) * Math.tan(westEnd.headingRad)) < 12) return;
    const width = (h / 14) * treeShape.range(0.84, 1.64);
    trees.sites.push({ pos: { x, y: -0.09, z }, rotY: treeShape.range(0, Math.PI * 2),
      scale: { x: width, y: h / 14, z: width * treeShape.range(0.74, 1.1) } });
    poplarBranches(trees.fallback.add, x, z, h);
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

  const crops = [0xb39c6a, 0x77835b, 0x926f54, 0x928958, 0xbba376, 0x795e50, 0x92a06e, 0x756f48, 0xa28665];
  const planting = createRng(31244);
  const roots = winterRoots(group);
  const pollards = batch(group, 'winter_pollards', winterCrown(true), true);
  const slender = batch(group, 'winter_alders', winterCrown(false), true);
  const hedges = batch(group, 'winter_hedges', plantTile(new THREE.IcosahedronGeometry(0.5), 10), true);
  const blades = rushClump();
  const stems = blades.getAttribute('position');
  const straw: number[] = [];
  for (let i = 0; i < stems.count; i += 3) {
    const dx = stems.getX(i + 1) - stems.getX(i);
    const dz = stems.getZ(i + 1) - stems.getZ(i);
    stems.setX(i, stems.getX(i) + dx * 0.3);
    stems.setZ(i, stems.getZ(i) + dz * 0.3);
    stems.setX(i + 1, stems.getX(i + 1) - dx * 0.3);
    stems.setZ(i + 1, stems.getZ(i + 1) - dz * 0.3);
    stems.setX(i + 2, stems.getX(i + 2) + dx * 0.86);
    stems.setZ(i + 2, stems.getZ(i + 2) + dz * 0.86);
    straw.push(0.27, 0.32, 0.31, 0.27, 0.32, 0.31, 1.16, 1.12, 1.04);
  }
  blades.setAttribute('color', new THREE.Float32BufferAttribute(straw, 3));
  blades.computeVertexNormals();
  const rushes = batch(group, 'winter_rushes', blades, true);
  const pools: number[] = [];
  const poolColors: number[] = [];
  function thicket(x: number, z: number, h: number, w: number) {
    hedges.add(x, h * 0.38, z, w, h, w * 0.78, planting.next() < 0.5 ? 0x594a35 : 0x555435, planting.range(0, 6));
  }
  function willow(x: number, z: number, h: number) {
    const w = h * planting.range(0.65, 1.17);
    (w < h * 0.83 ? slender : pollards).add(x, 0, z, w, h, w, planting.next() < 0.6 ? 0x493a31 : 0x664d39, planting.range(0, 6));
    const bank = Math.abs(x - wetX(z)) < 32;
    if (bank) roots.add(x, 0.105, z, w * planting.range(0.85, 1.2), h, planting.range(0, 6));
    else thicket(x, z, h * 0.18, h * 0.55);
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
  function nearRail(x: number, z: number, radius: number) {
    return rails.some(([rx, , rz]) => (x - rx) ** 2 + (z - rz) ** 2 < radius ** 2);
  }
  function cuts(count: number) {
    return Array.from({ length: count + 1 }, (_, i) =>
      i === 0 || i === count ? i / count : (i + farms.range(-0.26, 0.26)) / count);
  }
  const borders = createRng(885);
  const tillage = createRng(1205);
  const margins = createRng(4012);
  const boundaries: [THREE.Vector2, THREE.Vector2][] = [];
  function parcel(a: THREE.Vector2, b: THREE.Vector2, c: THREE.Vector2, d: THREE.Vector2) {
    const length = a.distanceTo(b);
    const wet = length > 95 && farms.next() < 0.24;
    const margin = wet ? 9 : farms.range(0.5, 2.8);
    const startDir = d.clone().sub(a).normalize();
    const endDir = c.clone().sub(b).normalize();
    const at = (t: number, offset: number, height = 0): Point => {
      const p = a.clone().lerp(b, t);
      const dir = startDir.clone().lerp(endDir, t);
      return [p.x + dir.x * offset, height, p.y + dir.y * offset];
    };
    const crop = crops[farms.int(0, crops.length)]!;
    quad(at(0, margin), at(1, margin), [c.x, 0, c.y], [d.x, 0, d.y], crop, fields, fieldColors);
    const axis = farms.next() < 0.45 ? b.clone().sub(a).normalize() : startDir;
    const contrast = tillage.range(0.018, 0.072);
    for (let i = fields.length - 18; i < fields.length; i += 3) {
      uv.push((fields[i]! - a.x) * axis.x + (fields[i + 2]! - a.y) * axis.y, contrast);
    }
    const [x, , z] = at(0.5, 0);
    const near = Math.abs(x) < 3100 && Math.abs(z) < 2550;
    const clear = near && Math.abs(x - wetX(z)) > 50 &&
      !nearRail(x, z, 45);
    if (Math.abs(x) < 950 && Math.abs(z) < 1500) {
      const width = a.distanceTo(d);
      const steps = Math.ceil(width / 13);
      let left = at(0, margin), crest = at(0.35 / length, margin), right = at(0.65 / length, margin);
      for (let k = 1; k <= steps; k++) {
        const offset = margin + (width - margin) * k / steps;
        const span = (1.3 + 0.52 * Math.sin(offset * 0.16 + z)) / length;
        const l = at(0, offset), r = at(span, offset), top = at(span * 0.54, offset, k === steps ? 0 : 0.11);
        quad(left, crest, top, l, 0x746e48);
        quad(crest, right, r, top, 0x655f40);
        left = l;
        crest = top;
        right = r;
      }
    }
    if (wet) {
      const cap = 9 / length;
      const crossesLane = x > -565 && x < -170 && a.y < -1339 && b.y > -1360;
      const laneCuts = crossesLane ? [-1360, -1357, -1342, -1339].map(z => (z - a.y) / (b.y - a.y)) : [];
      function section(t: number, left: number, right: number) {
        const underLane = crossesLane && t >= laneCuts[1]! && t <= laneCuts[2]!;
        const height = t === 0 || t === 1 || underLane ? 0 : 0.39;
        const nearLane = laneCuts.some(cut => Math.abs(cut - t) * length < 3);
        const inset = nearLane ? 0 : t === cap ? 0.6 / length : t === 1 - cap ? -0.6 / length : 0;
        return [at(t, 0), at(t + inset * 2.4, left * 0.44, height), at(t + inset * 0.6, left),
          at(t + inset * 2.1, right), at(t - inset * 0.8, right + (margin - right) * 0.56, height), at(t, margin)] as const;
      }
      let previous = section(0, 4, 5);
      let start = 0, lastLeft = 4, lastRight = 5;
      const bends = [farms.range(0.12, 0.34), 0.5, farms.range(0.62, 0.88)];
      for (const t of [cap, ...bends, 1 - cap, 1]) {
        const end = t === cap || t >= 1 - cap;
        const left = end ? 3.45 : farms.range(1.6, 2.7);
        const right = end ? 4.65 : farms.range(5.5, 6.7);
        const closed = t === cap || t === 1;
        const bed = closed ? 0x645c3c : clear ? 0x64777a : 0x777960;
        const tones = [0x80794c, 0x514f32, bed, 0x898052, 0x655f40];
        for (const u of [...laneCuts.filter(cut => cut > start && cut < t), t]) {
          const f = (u - start) / (t - start);
          const next = section(u, lastLeft + f * (left - lastLeft), lastRight + f * (right - lastRight));
          for (const [i, tone] of tones.entries()) {
            quad(previous[i]!, next[i]!, next[i + 1]!, previous[i + 1]!, tone);
            if (closed) {
              tint.setHex(crop).multiplyScalar(0.85);
              for (const vertex of (t === 1 ? [1, 2, 4] : [0, 3, 5])) tint.toArray(colors, colors.length - 18 + vertex * 3);
            }
          }
          previous = next;
        }
        start = t;
        lastLeft = left;
        lastRight = right;
        const [bx, , bz] = at(t === 1 ? 1 - cap : t, 4);
        const plant = clear && !nearRail(bx, bz, 21);
        if (plant && closed) {
          for (const i of [-6, -5, -4, -1, 0, 3, 5, 6]) {
            const [rx, , rz] = at((t === cap ? cap : 1 - cap) + i * 0.58 / length, 4 + Math.sin(i) * 0.55);
            rushes.add(rx, 0, rz, 0.85, 0.84 + Math.cos(i * 3) * 0.41, 0.72, 0x977846, i);
          }
        }
        if (clear && !end) {
          const u = t + 0.85 / length;
          quad(at(t, left + 0.2, 0.025), at(u, left + 0.45, 0.025),
            at(u, right - 0.6, 0.025), at(t, right - 0.3, 0.025), 0x94a2a0);
        }
        if (plant && !end) {
          for (let i = 0; i < 5; i++) {
            const [rx, , rz] = at(t - i * 0.64 / length, left + 0.14);
            rushes.add(rx, 0, rz, 0.83, 0.6 + (i % 3) * 0.19, 0.86, 0x977846, i);
          }
        }
      }
      if (clear && farms.next() < 0.52) reeds(x + 1, z, 0, (b.x - a.x) / (b.y - a.y));
    } else {
      const ridge = Math.min(0.15, margin * 0.14);
      const { center, headingDeg, width, length: runwayLength } = PISA_RUNWAY;
      const local = (t: number) => {
        const [x, y, z] = at(t, margin / 2);
        return localPoint({ x, y, z }, center, THREE.MathUtils.degToRad(-headingDeg));
      };
      // Include both slopes when clipping the crest to the pavement.
      const w = (width + margin) / 2, d = (runwayLength + margin) / 2;
      const start = local(0), end = local(1);
      const enter = segmentBoxT(start, end, -w, w, -Infinity, Infinity, -d, d);
      function bank(from: number, to: number, h0: number, h1: number) {
        if (to <= from) return;
        const p = at(from, margin / 2, h0), q = at(to, margin / 2, h1);
        quad(at(from, 0), at(to, 0), q, p, 0x756f47);
        quad(p, q, at(to, margin), at(from, margin), 0x625e3d);
      }
      if (enter === Infinity) {
        bank(0, 1, ridge, ridge);
      } else {
        const exit = 1 - segmentBoxT(end, start, -w, w, -Infinity, Infinity, -d, d);
        const before = Math.max(0, enter - 2 / length), after = Math.min(1, exit + 2 / length);
        bank(0, before, ridge, ridge);
        bank(before, enter, ridge, 0);
        bank(enter, exit, 0, 0);
        bank(exit, after, 0, ridge);
        bank(after, 1, ridge, ridge);
      }
    }
    const east = x > -950 && x < 820 && z > -1240 && z < 320;
    const inbound = x > 2680 && x < 4310 && z > -690 && z < 430;
    if ((east || inbound) && margins.next() < 0.76) {
      boundaries.push([a, wet || margins.next() < 0.44 ? d : b]);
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
          if (nearRail(tx, tz, 135)) continue;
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
        if (nearRail(tx, tz, 125) ||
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
      yield;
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
    if (z % 450 === 0) yield;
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
      const strip = (l: number, r: number, y: number, h: number, ny: number, nh: number, color: number, end = r) => {
        if (sign > 0) quad(bank(l, y), next(l, ny), next(end, nh), bank(r, h), color);
        else quad(bank(-r, h), next(-end, nh), next(-l, ny), bank(-l, y), color);
      };
      strip(11, 15, 0.24, crest, 0.24, endCrest, 0x535335);
      strip(15, 19, crest, crest, endCrest, endCrest, sign > 0 ? 0xbba071 : 0x97864f);
      strip(19, 25, crest, 0, endCrest, 0, 0x787442);
      if (Math.abs(z) < 1900) {
        const verge = (z: number) => 32 + 2.2 * Math.sin(z / 17) + 1.4 * Math.cos(z / 6);
        strip(23, verge(z), 0.09, 0.04, 0.09, 0.04, 0x645d3b, verge(z + 15));
      }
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

  const silt = new THREE.Color(0x756242);
  for (const [start, side, length, width] of [
    [60, -1, 330, 98], [505, 1, 150, 52], [-1050, -1, 230, 72], [-420, 1, 240, 85],
  ] as const) {
    const shore = (t: number, outer: boolean, mud = 0): Point => {
      const z = start - mud + (length + 2 * mud) * t;
      const arc = Math.sqrt(4 * t * (1 - t));
      const bend = 0.16 * Math.sin(17 * t) + 0.06 * Math.sin(43 * t);
      const center = 42 + width * 0.19;
      const span = outer ? 2 + width * (0.59 + bend * arc) : -12 - width * 0.19;
      return [wetX(z) + side * (center + arc * span + (outer ? 1 : -1) * (1 + mud)), mud ? 0.075 : 0.12, z];
    };
    const station = (i: number) => (1 - Math.cos(Math.PI * i / 24)) / 2;
    for (let i = 0; i < 24; i++) {
      const t = station(i), u = station(i + 1);
      const a = shore(t, side < 0), b = shore(u, side < 0);
      const c = shore(u, side > 0), d = shore(t, side > 0);
      quad(shore(t, side < 0, 4), shore(u, side < 0, 4), shore(u, side > 0, 4), shore(t, side > 0, 4), 0x746343);
      const inner = (p: Point, q: Point): Point => [p[0] + (q[0] - p[0]) * Math.min(0.35, 14 / Math.abs(q[0] - p[0])), p[1], p[2]];
      const l = inner(a, d), r = inner(d, a), nl = inner(b, c), nr = inner(c, b);
      function waterBand(p: Point, q: Point, r: Point, s: Point, left: number, right: number) {
        quad(p, q, r, s, null, pools);
        for (const [v, color] of [[t, left], [u, left], [u, right], [t, left], [u, right], [t, right]] as const) {
          tint.setHex(color).lerp(silt, Math.max(0, 1 - Math.min(v, 1 - v) * length / 12));
          poolColors.push(tint.r, tint.g, tint.b);
        }
      }
      waterBand(a, b, nl, l, 0x675e41, 0x607e88);
      waterBand(l, nl, nr, r, 0x607e88, 0x607e88);
      waterBand(r, nr, c, d, 0x607e88, 0x675e41);
      for (const [p, q] of [[a, b], [d, c]] as const) {
        const density = Math.sin(i * 1.71 + p[0] * 0.08);
        for (let j = 0; j < 13; j++) {
          // Keep the downstream tree placements stable when a reed cluster is skipped.
          const offset = planting.range(-1.7, 1.7);
          const f = planting.next();
          const height = planting.range(0.7, 2.35);
          if (density < -0.44 || j > 7 + density * 5 || i === 0 || i === 23) continue;
          const x = p[0] + (q[0] - p[0]) * f;
          const z = p[2] + (q[2] - p[2]) * f;
          rushes.add(x + offset, 0.08, z, 1.2 + height, height, 2.2, j % 3 ? 0xb68a4b : 0x91713d, f * 6.28);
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
    addWinterHouse(houses[asset], asset, x, z, w, h, d, wall, rng.next() < 0.5 ? 0x94563e : 0x9e694e, turn);
    const [width, depth] = turn ? [d, w] : [w, d];
    // The raised yard must reach the plinth even at its most worn corners.
    wornPatch(x - width / 2 - 2, z - depth / 2 - 2, width + 4, depth + 5, 0.19, 0x796346,
      asset === 'house01' || asset === 'farmhouse' ? 2 : undefined);
  }
  const masonry = batch(group, 'winter_masonry', new THREE.BoxGeometry());
  const courts: [number, number][] = [], enclosures: [number, number][] = [], hamlets: [number, number][] = [];
  function court(x: number, z: number, cottages: 'house01' | 'shed' = 'shed') {
    wornPatch(x - 26, z - 20, 52, 41, 0.14, 0xb3986d);
    wornPatch(x - 19, z - 4, 35, 7, 0.16, 0x9a7f57);
    patch(x - 11, z - 7, 4, 18, 0.17, 0xa48960);
    house(x - 8, z - 10, 21, 7, 10, 0xbaa282, x === -470 ? 'smoke' : 'farmhouse');
    const sideCourt = cottages === 'house01';
    house(x + (sideCourt ? 10 : 16), z + 1, 12, 4, 9, 0xb98466, cottages, sideCourt);
    house(x - 15, z + 13, 14, 4, 8, 0xc3a17a, cottages);
    courts.push([x, z]);
    courtWall(masonry.add, x, z);
    for (let k = 0; k < 5; k++) poplar(x - scatter.range(29, 35), z - 20 + k * 8 + scatter.range(-2, 2));
  }
  for (const [x, z] of [[-470, 380], [175, 380], [-545, -460], [530, -1180], [1420, 230], [-1510, 120]] as const) {
    court(x, z);
  }
  patch(-495, 400, 695, 4, 0.13, 0xaf956d);
  patch(-570, -440, 4, 844, 0.13, 0xaf956d);
  patch(-566, 400, 71, 4, 0.13, 0xaf956d);
  wornPatch(-553, -1355, 377, 11, 0.14, 0xa98d66);
  for (const [x, setback, width, height, turn] of [
    [-539, -1377, 18, 6], [-519, -1420, 23, 8, true], [-478, -1381, 22, 7],
    [-446, -1394, 16, 5, true], [-436, -1326, 21, 7], [-409, -1370, 14, 4, true],
    [-342, -1371, 15, 5, true], [-320, -1325, 20, 7], [-321, -1411, 23, 8],
    [-276, -1378, 17, 5, true], [-254, -1401, 23, 8], [-228, -1374, 16, 5], [-198, -1387, 17, 6, true],
  ] as const) {
    const z = setback + rng.range(-1, 1);
    house(x, z, width, height + rng.range(-0.5, 0.5), 12, 0xc4a783, 'house01', turn);
    const dx = wear.range(-4, 4);
    const side = z < -1349 ? 1 : -1;
    quad([x - 1.6 * side, 0.16, z], [x + dx - 2.6 * side, 0.16, -1349],
      [x + dx + 2.6 * side, 0.16, -1349], [x + 1.6 * side, 0.16, z], 0x997d57);
  }
  const towers = batch(group, 'winter_towers', new THREE.BoxGeometry());
  towers.add(-380, 15, -1370, 8, 30, 8, 0xc69e76);
  towers.add(-380, 26, -1370, 4, 5, 8.2, 0x56473d);
  towers.add(-380, 30, -1370, 9, 1, 9, 0xdfc79c);
  const spire = new THREE.Mesh(new THREE.ConeGeometry(6.5, 10, 4), new THREE.MeshStandardMaterial({ color: 0x935b43 }));
  spire.castShadow = spire.receiveShadow = true;
  applyDecemberMist(spire.material);
  winterSceneryShadow(spire.material);
  spire.position.set(-380, 35, -1370);
  spire.rotation.y = Math.PI / 4;
  group.add(spire);

  for (const z of [190, 670, 1040]) {
    for (let k = 0; k < 5; k++) {
      const along = z + k * 7 + scatter.range(-2, 2);
      poplar(wetX(along) + scatter.range(25.5, 32), along);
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
  const ties: THREE.Matrix4[] = [];
  const posts: THREE.Matrix4[] = [];
  function* railway(start: number, end: number, west: boolean) {
    for (let s = start - 4200; s < end + (west ? 2300 : 4200); s += 10) {
      if ((s - start) % 500 === 0) yield;
      const a = track(s, west);
      const b = track(s + 10, west);
      segundaTrack(a, b, quad);
    }
    for (let s = start; s < end; s += 1.2) {
      const p = west ? segundaWestRailPoseAt(s) : segundaRailPoseAt(s);
      ties.push(new THREE.Matrix4().makeRotationY(p.headingRad).setPosition(p.x, p.y - 0.17, p.z));
    }
  }
  yield* railway(0, SEGUNDA_RAIL.length, false);
  yield* railway(SEGUNDA_WEST_RAIL.startS, SEGUNDA_WEST_RAIL.endS, true);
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
  const boards: THREE.BufferGeometry[] = [], ramps: THREE.BufferGeometry[] = [];
  const boardY = crossing.y - 0.03;
  const laneY = SEGUNDA_RAIL.groundY + 0.28;
  const gravelEnd = new THREE.Vector2(crossing.x + 332 * laneCos, crossing.z - 332 * laneSin);
  for (const side of [-1, 1]) {
    const at = (distance: number, y: number): Point =>
      [crossing.x + side * distance * laneCos, y, crossing.z - side * distance * laneSin];
    box(...at(186, laneY / 2), 348, laneY, 6, 0xa48d69, laneYaw);
    if (side > 0) {
      const edge = (distance: number, offset: number, y: number): Point => {
        const [x, , z] = at(distance, y);
        return [x + offset * laneSin, y, z + offset * laneCos];
      };
      const bend: Point = [447, 0.2, -704];
      const inside: Point = [445, 0.2, -698];
      const left = edge(360, -3, laneY + 0.03), right = edge(360, 3, laneY + 0.03);
      quad(edge(332, -3, laneY + 0.02), edge(332, 3, laneY + 0.02), right, left, 0xa48d69);
      quad(edge(332, -3.3, 0.02), edge(332, -3, laneY + 0.02), left, edge(360, -3.22, 0.02), 0x857150);
      quad(edge(332, 3, laneY + 0.02), edge(332, 3.3, 0.02), edge(360, 3.22, 0.02), right, 0x857150);
      for (const [s, offset, size] of [[331, -1.8, 0.2], [330.5, 1, 0.13], [329.4, -0.5, 0.16], [328, 2, 0.1]] as const) {
        quad(edge(s, offset, laneY + 0.015), edge(s, offset + size, laneY + 0.015),
          edge(s + size, offset + size, laneY + 0.015), edge(s + 2 * size, offset, laneY + 0.015), 0x8e795b);
      }
      quad(left, right, inside, bend, 0xa48d69);
      quad(bend, inside, [473, 0.15, -672], [479, 0.15, -672], 0xa48d69);
    }
    const slope = Math.atan2(laneY - boardY, 9.94);
    const centerY = (boardY + laneY) / 2 - 0.45 * Math.cos(slope);
    const ramp = new THREE.BoxGeometry(9.94 / Math.cos(slope), 0.9, 6);
    ramp.rotateZ(side * slope).translate(side * (7.03 + 0.45 * Math.sin(slope)), centerY, 0);
    const p = ramp.getAttribute('position'), uv = ramp.getAttribute('uv');
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / 20, 0.5 + p.getZ(i) / 6);
    ramps.push(ramp);
  }
  // Leave the rail heads and wheel flanges clear on both sides of each rail.
  for (const offset of [-1.56, 0, 1.56]) {
    for (let i = 0; i < 10; i++) {
      const along = i * 0.6 - 2.7;
      boards.push(timber(offset === 0 ? 1.3 : 1, 0.22, 0.58, 3 - i % 2, i % 2 ? 0x94714e : 0xa98760)
        .translate(offset, boardY - 0.11, along));
    }
  }
  for (const [parts, material, name] of [
    [boards, crossingMaterial('timber'), 'segunda_crossing_boards'],
    [ramps, crossingMaterial('dust', 0xb69b71), 'segunda_crossing_ramps'],
  ] as const) {
    applyDecemberMist(material);
    winterSceneryShadow(material);
    const mesh = new THREE.Mesh(mergeGeometries(parts)!, material);
    mesh.name = name;
    mesh.position.set(crossing.x, 0, crossing.z);
    mesh.rotation.y = laneYaw;
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }

  // Cargo sight uses per-part boxes, including the spaces under the crossarms.
  const sight = batch(group, 'winter_route_sight', new THREE.BoxGeometry());
  function pole(x: number, z: number, headingRad: number) {
    const y = SEGUNDA_RAIL.groundY;
    posts.push(new THREE.Matrix4().makeRotationY(headingRad).setPosition(x, y, z));
    sight.add(x, y + 4.5, z, 0.52, 9, 0.52, 0x392d25, headingRad);
    sight.add(x, y + 8.1, z, 4.6, 0.52, 0.46, 0x392d25, headingRad);
    for (const u of [-1.8, 1.8]) {
      sight.add(x + u * Math.cos(headingRad), y + 8.65, z - u * Math.sin(headingRad),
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
  sight.add(sx, 5, sz, 0.55, 10, 0.55, 0xe9dcc1, yaw);
  sight.add(sx, 9, sz, 4.8, 1, 0.65, 0xad3925, yaw);
  sight.add(sx, 7, sz, 1.3, 1.9, 0.8, 0x302b29, yaw);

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
    hamlets.push([x + 40, z + 68]);
    hamletTower(masonry.add, x + 40, z + 68);
  }
  court(475, -655, 'house01');
  wornPatch(486, -657, 112, 16, 0.15, 0xa98d66);
  wornPatch(507, -666, 38, 35, 0.16, 0xb3986d);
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
      const along = k * 11 + (k >= count * 0.65 ? 11 : 0) + scatter.range(-3, 3);
      poplar(x + along, z + slope * along, scatter.range(18, 29));
    }
  }
  for (const [x, z] of [[-845, 214], [-1495, -315], [-2130, -540], [2620, -1810], [3920, -2490]] as const) {
    court(x, z);
    enclosures.push([x, z]);
    courtEnclosure(masonry.add, x, z);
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
  for (const [x, z, width, depth, wall] of [
    [-550, -1437, 47, 69, 24], [-495, -1408, 68, 43, 35],
    [-353, -1427, 49, 60, 21], [-289, -1416, 73, 49, 31],
  ] as const) {
    wornPatch(x, z, width, depth, 0.15, 0x93805e);
    box(x + wall / 2, 0.7, z, wall, 1.4, 0.7, 0x897456);
    box(x, 0.7, z + depth * 0.34, 0.7, 1.4, depth * 0.68, 0x897456);
    thicket(x + wall + 8, z, 2.4, 9);
    thicket(x + wall + 13, z - 1, 1.8, 6);
  }
  for (const [x, z, h] of [
    [-557, -1415, 16], [-559, -1406, 22], [-556, -1398, 19],
    [-469, -1416, 17], [-461, -1418, 21], [-454, -1417, 15],
    [-299, -1381, 18], [-301, -1373, 22], [-298, -1365, 19],
    [-206, -1406, 20], [-205, -1398, 16], [-208, -1391, 14],
  ] as const) poplar(x, z, h);
  willow(-489, -1401, 13);
  willow(-265, -1421, 16);
  willow(571, -639, 14);
  willow(600, -666, 18);

  house(66, -36, 20, 7, 11, 0xbaa282, 'farmhouse', true);
  house(52, -53, 12, 4, 8, 0xc3a17a, 'shed');
  house(-302, 243, 17, 7, 11, 0xb69d7d, 'house01');
  house(-322, 235, 13, 4, 8, 0xbaa282, 'shed');
  house(755, 430, 24, 8, 12, 0xc4a783, 'hamlet', true);
  house(-40, 1020, 20, 7, 11, 0xb69d7d);
  house(-17, 1014, 12, 4, 9, 0xc3a17a);
  for (const [x, z, h] of [
    [54, -20, 18], [58, -14, 23], [55, -8, 26], [57, -1, 21], [59, 7, 16],
    [-283, 248, 19], [-277, 247, 25], [-271, 244, 22], [-264, 245, 17],
    [743, 447, 20], [745, 455, 25], [742, 464, 19],
    [-58, 1025, 16], [-64, 1027, 23], [-73, 1024, 20], [-81, 1022, 15],
  ] as const) poplar(x, z, h);
  willow(70, -62, 13);
  willow(-310, 259, 15);

  willow(457, -682, 13);
  willow(496, -679, 15);
  for (const [x, z] of [[-436, -1326], [-320, -1325]] as const) {
    wornPatch(x - 16, z - 11, 33, 22, 0.15, 0x93805e);
  }

  const keeperX = lockX + keeper.offset;
  wornPatch(keeperX - 14, lockZ - 16, 31, 32, 0.16, 0xa58460);
  house(keeperX, lockZ, keeper.width, keeper.height, keeper.depth, keeper.wall, 'house01', true);
  for (const side of [-1, 1]) {
    sight.add(lockX + side * 10, 1.9, lockZ, 5, 3.8, 12, 0xa17b59);
    sight.add(lockX + side * 10, 3.95, lockZ, 5.4, 0.4, 12.4, 0xc39c73);
    sight.add(lockX + side * 7, 5.15, lockZ, 0.86, 3, 0.86, 0x46372c);
  }
  sight.add(lockX, 1.6, lockZ, 15, 2.8, 1, 0x392e27);
  sight.add(lockX, 3.35, lockZ, 15, 0.7, 4, 0xb38b66);
  sight.add(lockX, 6.35, lockZ, 15, 0.55, 0.65, 0x49382d);
  const axle = lockX + 7;
  sight.add(axle, 6.55, lockZ, 3, 0.85, 0.85, 0x41332b);
  for (let i = 0; i < 10; i++) {
    const angle = i * Math.PI / 5;
    sight.add(axle + 1, 6.55 + 2 * Math.sin(angle), lockZ + 2 * Math.cos(angle),
      1.38, 0.45, 0.5, 0x392f28, -Math.PI / 2, angle + Math.PI / 2);
    if (i < 3) sight.add(axle + 1, 6.55, lockZ, 4, 0.28, 0.34, 0x392f28, -Math.PI / 2, i * Math.PI / 3);
  }

  const holdings = [
    [-694, -390, true], [-286, -929, false], [331, -319, true],
    [3315, -387, false], [3600, -68, true], [3952, -452, false],
  ] as const;
  const buildings = Object.values(houses).flatMap(({ sites }) => sites.map(site => site.pos));
  for (const [a, b] of boundaries) {
    yield;
    const length = a.distanceTo(b);
    const count = Math.ceil(length / 10);
    const dx = (b.x - a.x) / length, dz = (b.y - a.y) / length;
    let previous: { k: number; left: Point; crest: Point; right: Point } | undefined;
    for (let k = 1; k < count; k++) {
      if (margins.next() < 0.12) {
        k += margins.int(1, 5);
        continue;
      }
      const t = k / count;
      const drift = 2.8 * Math.sin(t * 11 + a.x) + margins.range(-1.5, 1.5);
      const x = a.x + dx * t * length + dz * drift, z = a.y + dz * t * length - dx * drift;
      if (holdings.some(([hx, hz]) => Math.abs(x - hx) < 42 && Math.abs(z - hz) < 32)) continue;
      if (buildings.some(site => Math.abs(x - site.x) < 27 && Math.abs(z - site.z) < 24)) continue;
      if (x < 2000) {
        if (x < -950 || z < -1240 || Math.abs(x - wetX(z)) < 115 || nearRail(x, z, 145)) continue;
        if (Math.abs((x - crossing.x) * laneSin + (z - crossing.z) * laneCos) < 22 && Math.abs(x - crossing.x) < 395) continue;
        if ((Math.abs(x + 568) < 12 && z > -460) || (Math.abs(z - 402) < 12 && x > -570 && x < 207)) continue;
      } else if (z < -690 || Math.abs(x - 3500) < 95 ||
        Math.abs(x - (3442 - 0.33 * (z + 1350))) < 48 ||
        Math.abs(x - (3544 + 0.14 * (z + 1350))) < 65) continue;
      const width = margins.range(1.7, 4.5);
      const left: Point = [x - dz * width, 0.035, z + dx * width];
      const right: Point = [x + dz * width, 0.035, z - dx * width];
      const crest: Point = [x, margins.range(0.18, 0.38), z];
      if (previous?.k === k - 1) {
        quad(previous.left, left, crest, previous.crest, 0x72653e);
        quad(previous.crest, crest, right, previous.right, 0x565232);
      }
      previous = { k, left, crest, right };
      if (margins.next() < 0.62) thicket(x, z, margins.range(1.3, 3.8), margins.range(5, 12));
      if (margins.next() < 0.08 && (x > 2000 || !nearRail(x, z, 210))) willow(x, z, margins.range(9, 18));
    }
  }

  for (const [x, z, turn] of holdings) {
    wornPatch(x - 27, z - 22, 53, 44, 0.14, 0x99805d);
    house(x - 9, z - 6, 24, 8, 12, 0xb69d7d, 'hamlet', turn);
    house(x + 12, z + 6, 16, 5, 9, 0xbc996f, 'hamlet', !turn);
    for (let i = 0; i < 7; i++) {
      const tx = x + (turn ? 33 : -34) + margins.range(-8, 8);
      const tz = z + (i - 3) * 8 + margins.range(-4, 4);
      poplar(tx, tz, margins.range(13, 26));
      thicket(tx, tz, margins.range(2, 5), margins.range(6, 12));
    }
  }

  yield;
  roots.finish();
  const grove = pollards.finish();
  const alders = slender.finish();
  const hedge = hedges.finish();
  yield;
  const rush = rushes.finish(false);
  rush.material.side = THREE.DoubleSide;
  const branches = trees.fallback.finish();
  const sheds = houses.shed.fallback.finish();
  const hearth = houses.smoke.fallback.finish();
  const hamlet = houses.hamlet.fallback.finish();
  yield;
  const structures = props.finish();
  const walls = masonry.finish();
  const proxies = sight.finish(false);
  proxies.visible = proxies.receiveShadow = false;

  // Only root instances and ordinary meshes participate in cargo recognition.
  const route = new THREE.Group();
  group.add(route);
  const paint = routeMaterial();
  applyDecemberMist(paint);
  winterSceneryShadow(paint);
  function display(name: string, geometry: THREE.BufferGeometry, poses: THREE.Matrix4[]) {
    const mesh = routeBatch(geometry, poses, paint);
    mesh.name = name;
    route.add(mesh);
    return mesh;
  }
  const sleepers = display('winter_sleepers', sleeper('segunda'), ties);
  const poles = display('winter_rail_posts', railPost('segunda'), posts);
  display('winter_signal', westernSignal(), [new THREE.Matrix4().makeRotationY(yaw).setPosition(sx, 0, sz)]);
  display('winter_sluice', sluice(), [new THREE.Matrix4().makeTranslation(lockX, 0, lockZ)]);
  const fixedObstacles = [structures, walls, proxies, branches, sheds, hearth, hamlet, grove, alders, hedge];
  const obstacles: THREE.InstancedMesh[] = [...fixedObstacles];
  const updates: UpdateBatch[] = [];
  for (const mesh of [sleepers, poles, structures, grove, alders, hedge]) {
    yield;
    updates.push(preparePiaveBatch(mesh, 96));
  }
  yield;
  let wallsReplaced = false;
  group.whenReady(() => {
    wallsReplaced = true;
    // Preserve the original per-wall sight boxes even after the visible mesh changes.
    walls.visible = false;
    for (const [kind, sites] of [['low', courts], ['enclosure', enclosures], ['tower', hamlets]] as const) {
      updates.push(preparePiaveBatch(group.place(route, kind, sites), 96));
    }
  });
  const cullRushes = preparePiaveBatch(rush, 150);
  updates.push(view => cullRushes(view, null));
  const layers = new Map<THREE.InstancedMesh, Int32Array>();
  function prepareAsset(mesh: THREE.InstancedMesh, include?: (index: number) => boolean) {
    return preparePiaveBatch(mesh, include, layers.get(mesh));
  }
  function load(id: string, sites: InstancedAssetTransform[], fallback: THREE.Object3D[] | undefined,
    install: (mesh: THREE.InstancedMesh) => void) {
    return loader?.loadInstancedAsset(id === 'church' ? 'seconda-church' : id, sites, group, fallback, {
      name: 'winter_' + id.replace(/^winter-/, ''),
      matteClamp: false, frustumCulled: true, castShadow: true,
      onLoaded(mesh) {
        if (group.disposed) {
          mesh.removeFromParent();
          mesh.dispose();
          return;
        }
        if (id === 'winter-outbuilding' || id === 'winter-farmhouse-lod') group.supply(mesh);
        const indices = shadeDecemberAsset(mesh, schedule);
        if (indices) layers.set(mesh, indices);
        if (id === 'winter-poplar') group.add(treeFloor(mesh, () => 0, 'winter', applyDecemberMist));
        install(mesh);
      },
    });
  }
  function prop(id: string, sites: InstancedAssetTransform[], proxy: THREE.InstancedMesh) {
    return load(id, sites, [proxy], mesh => updates.push(prepareAsset(mesh)));
  }
  async function landmark(id: string, lod: string | null, sites: InstancedAssetTransform[], proxy: THREE.InstancedMesh,
    extras: THREE.Object3D[] = []) {
    const fallback = [proxy, ...extras];
    const cottages = id === 'house01';
    const close = new Uint8Array(sites.length);
    const village = sites.map(({ pos }) =>
      cottages && Math.abs(pos.x + 380) < 200 && Math.abs(pos.z + 1350) < 100);
    let detail: ReturnType<typeof prepareAsset> | undefined;
    let distant: ReturnType<typeof prepareAsset> | undefined;
    let settled = false;
    const [, near] = await Promise.all([
      lod && load(lod, sites.concat(houses.hamlet.sites), [...fallback, hamlet], mesh => {
        distant = prepareAsset(mesh, i => !detail || !close[i]);
      }),
      load(cottages ? 'segunda-house' : id, sites, undefined, mesh => {
        detail = prepareAsset(mesh, i => !distant || !!close[i]);
        mesh.visible = settled;
        if (settled) for (const node of fallback) node.visible = false;
      }),
    ]);
    settled = true;
    // Keep the original sight boxes stable across retries and LOD changes.
    obstacles.push(near || proxy);
    if (near && !distant) {
      for (const node of fallback) node.visible = false;
      near.visible = true;
    }
    updates.push((view, light, eye) => {
      if (detail && distant) for (let i = 0; i < sites.length; i++) {
        const { x, y, z } = sites[i]!.pos;
        close[i] = village[i] || (eye.x - x) ** 2 + (eye.y - y) ** 2 + (eye.z - z) ** 2 < 300 ** 2 ? 1 : 0;
      }
      detail?.(view, light);
      distant?.(view, light);
    });
  }
  const farmhouse = houses.farmhouse.fallback.finish();
  const house01 = houses.house01.fallback.finish();
  const church = towers.finish();
  function loadAssets(onReady?: (updates: UpdateBatch[], obstacles: THREE.InstancedMesh[]) => void) {
    const loads = [
      prop('winter-poplar', trees.sites, branches),
      prop('winter-outbuilding', houses.shed.sites, sheds),
      prop('winter-smoking-farmhouse', houses.smoke.sites, hearth),
      landmark('winter-farmhouse-lod', null, houses.farmhouse.sites, farmhouse),
      landmark('house01', 'segunda-house-lod', houses.house01.sites, house01),
      landmark('church', null, [
        { pos: { x: -380, y: 0, z: -1350 }, rotY: Math.PI, scale: 1.8 },
        { pos: { x: 525, y: 0, z: -638 }, rotY: 0, scale: 2 },
      ], church, [spire, steeple]),
    ];
    if (onReady) void Promise.all(loads).then(() => {
      if (group.disposed) return;
      if (!wallsReplaced) {
        const cullWalls = preparePiaveBatch(walls, 96);
        updates.push((view, light) => { if (!wallsReplaced) cullWalls(view, light); });
      }
      onReady(updates, obstacles);
    });
  }
  function surface(name: string, positions: number[], shades: number[], texcoords?: number[]) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3));
    if (texcoords) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(texcoords, 2));
    geometry.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
    applyDecemberMist(material);
    const compile = material.onBeforeCompile;
    const key = material.customProgramCacheKey();
    material.customProgramCacheKey = () => key + '|winter-ground-v4-' + name;
    if (texcoords) material.defines = { ...material.defines, USE_UV: '' };
    material.onBeforeCompile = (shader, renderer) => {
      compile.call(material, shader, renderer);
      if (positions === ground) {
        shader.uniforms.uGravelEnd = { value: gravelEnd };
        shader.uniforms.uLaneColor = { value: new THREE.Color(0xa48d69) };
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform vec2 uGravelEnd;\nuniform vec3 uLaneColor;')
          .replace('#include <metalnessmap_fragment>', `
            #include <metalnessmap_fragment>
            float gravel = smoothstep(3.1, 10.0, distance(vMistWorldPos.xz, uGravelEnd));
            if (dot(vMistWorldPos.xz - uGravelEnd, vec2(${laneCos}, ${-laneSin})) < -0.5) gravel = 1.0;
            diffuseColor.rgb = mix(uLaneColor, diffuseColor.rgb, gravel);
          `);
      }
      if (texcoords) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        vec2 dx = dFdx(vMistWorldPos.xz), dz = dFdy(vMistWorldPos.xz);
        vec2 slope = dFdx(vUv.x) * dz - dFdy(vUv.x) * dx;
        vec2 axis = vec2(slope.y, -slope.x) * sign(dx.x * dz.y - dx.y * dz.x);
        axis /= max(length(axis), 0.000001);
        float relief = (1.0 - smoothstep(0.35, 2.4, fwidth(vUv.x))) * vUv.y;
        float brokenRows = clamp(0.72 + 1.45 * clods.a + grain.a, 0.18, 1.0);
        float soilSlope = relief * (sin(vUv.x * 2.1 + clods.a) * brokenRows + 0.55 * grain.a);
        normal = mat3(viewMatrix) * normalize(vec3(axis.x * soilSlope, 1.0, axis.y * soilSlope));
      `);
    };
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.receiveShadow = true;
    group.add(mesh);
    return material;
  }
  yield;
  applyGroundDetail(surface('winter_fields', fields, fieldColors, uv), 'furrows');
  yield;
  applyGroundDetail(surface('segunda_banks_and_rail', ground, colors), 'ballast');
  yield;
  winterWater(surface('winter_canal', canal, waterColors));
  winterWater(surface('winter_marsh', pools, poolColors));
  return { group, loadAssets, fixedObstacles };
}
