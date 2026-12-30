import { PROLOGUE_CONFIG } from '../mission/prologueConfig.ts';
import { createFlakGunGeometry, createTruckGeometry } from './combatVisuals.ts';
import { applyGroundDetail } from './groundDetail.ts';
import { landscapeBatch } from './landscape.ts';
import { addCereaFallback, ITALIAN_BUILDINGS } from './poValley.ts';
import { preparePiaveBatch } from './piaveStatic.ts';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { retireFallbackObject, type AssetLoader, type InstancedAssetTransform } from '../render/assetLoader.ts';
import {
  PROLOGUE_LAYOUT,
  PROLOGUE_TERRAIN_SEGMENTS,
  PROLOGUE_TERRAIN_SIZE,
  PROLOGUE_TERRAIN_Z_OFFSET,
  samplePrologueHeight,
} from './theatreHeights.ts';
import { applyValleyMist, applyValleyMistToObject } from './valleyMist.ts';

export interface PrologueEcologicalCounts {
  fieldTrees: number;
  roadsideTrees: number;
  orchardTrees: number;
  pitPoplars: number;
  bankTrees: number;
  reedClumps: number;
  shrubs: number;
  totalTrees: number;
  roadSegments: number;
  hamletHouses: number;
  slopeFarmhouses: number;
}

export interface PrologueWorld {
  readonly group: THREE.Group;
  readonly sceneryBatches: ReturnType<typeof preparePiaveBatch>[];
  readonly terrainMesh: THREE.Mesh;
  readonly roadMesh: THREE.Mesh;
  readonly ecologicalCounts: PrologueEcologicalCounts;
  triggerMunitionsHangarBlast(pilotView?: boolean): void;
  resetBlast(): void;
  isBlastTriggered(): boolean;
  setTargetDestroyed(id: string, destroyed?: boolean): boolean;
  isTargetDestroyed(id: string): boolean;
  update(dtSec: number, simTimeSec: number): void;
}

interface BlastParticle {
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  baseScale: number;
  age: number;
  life: number;
  phase: number;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function farmBuilding(x: number, z: number, rotY: number, halfW: number, halfD: number) {
  const c = Math.cos(rotY), s = Math.sin(rotY);
  let y = samplePrologueHeight(x, z);
  for (const dx of [-halfW, halfW]) {
    for (const dz of [-halfD, halfD]) {
      y = Math.min(y, samplePrologueHeight(x + dx * c + dz * s, z - dx * s + dz * c));
    }
  }
  return { pos: { x, y: y - 0.08, z }, rotY };
}

const farms = ([
  [-134, 1440, 28, 1450], [92, 1445, 25, 1515], [-310, 860, -42, 830],
  [320, 910, 324, 1280], [-410, 1785, -310, 1920], [390, 1890, 324, 1280],
  [167, 2400, -570, 2210], [-208, 2640, -570, 2210], [525, 2780, 347, 1280],
  [-590, 1320, -24, 1270],
] as const).map(([x, z, roadX, roadZ], i) => {
  const yaw = Math.atan2(x - roadX, z - roadZ);
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const cottage = (dx: number, dz: number, angle: number) =>
    farmBuilding(x + dx * c + dz * s, z - dx * s + dz * c, yaw + angle, 5, 3.63);
  const cottages = [
    cottage(-15 - i % 4, i % 2 ? 8 : -9, i % 2 ? 0.1 : Math.PI / 2),
    cottage(17 + i % 3, i % 3 ? -6 : 6, i % 3 ? -Math.PI / 2 : -0.15),
  ];
  const farmhouse = farmBuilding(x + 7 * s, z + 7 * c, yaw + (i % 3 - 1) * 0.13, 7, 4.68);
  const lane = new THREE.Line3(new THREE.Vector3(x, 0, z), new THREE.Vector3(roadX, 0, roadZ));
  return { x, z, lane, yaw, cottages, farmhouse, buildings: [farmhouse, ...cottages] };
});

function ditchX(z: number) {
  return 260 + Math.min(0, z - 700) * 0.08 + Math.max(0, z - 2400) * 0.12;
}

function colorGeo(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const out = geo.index ? geo.toNonIndexed() : geo.clone();
  geo.dispose();
  out.deleteAttribute('uv');
  if (!out.attributes.normal) {
    out.computeVertexNormals();
  }
  const count = out.attributes.position!.count;
  const c = new THREE.Color(hex);
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  out.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return out;
}

function pushColoredBox(
  target: THREE.BufferGeometry[],
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  hex: number,
  ry = 0,
): void {
  const box = new THREE.BoxGeometry(w, h, d);
  if (ry !== 0) box.rotateY(ry);
  box.translate(x, y, z);
  target.push(colorGeo(box, hex));
}

const fieldBanks = ([
  [29, 1119, 175, 1104], [-198, 1108, -90, 1116],
  [55, 1214, 225, 1203], [-207, 1199, -64, 1214],
  [-334, 1304, -188, 1294], [62, 1310, 226, 1302],
  [-195, 1391, -24, 1399], [46, 1402, 182, 1409],
  [127, 1501, 228, 1506], [-323, 1601, -125, 1597],
  [55, 1586, 199, 1601], [-336, 1696, -222, 1691],
  [-350, 2063, -171, 2072], [162, 2071, 232, 2062],
  [61, 2179, 221, 2163], [-132, 2164, -28, 2178],
] as const).map(([x0, z0, x1, z1], row) => {
  const steps = Math.ceil((x1 - x0) / 5);
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const taper = THREE.MathUtils.smoothstep(Math.min(i, steps - i), 0, 5);
    const x = THREE.MathUtils.lerp(x0, x1, t);
    const z = THREE.MathUtils.lerp(z0, z1, t) + taper * (5 * Math.sin(row + 7 * t) + 2 * Math.sin(17 * t + row));
    const height = taper * (1.16 + 0.46 * Math.sin(i * 0.65 + row));
    const scrub = taper > 0.6 && Math.sin(i * 0.42 + row * 3) + Math.cos(i * 0.75) > -0.25;
    const width = 0.85 + 0.28 * Math.sin(row + i * 0.61);
    const crest = 0.45 + 0.36 * Math.sin(row * 2 + i * 0.78);
    return { x, z, height, scrub, width, crest, taper };
  });
});

function createFieldBanks() {
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  const soil = new THREE.Color(0x505825), grass = new THREE.Color(0xa6a54a);
  const color = new THREE.Color();
  for (const bank of fieldBanks) {
    for (const [i, { x, z, height, width, crest, scrub, taper }] of bank.entries()) {
      const n = positions.length / 3;
      const sun = scrub ? 0.12 : crest;
      const profile = [
        [-9 * width, 0, 0, 0], [-4 * width, 0.53, 0.12, 0.82],
        [-crest, 1, sun, 1], [1 + crest, 0.86, sun, 0.94], [7 * width, 0, 0, 0],
      ] as const;
      for (const [j, [offset, scale, light, opacity]] of profile.entries()) {
        const depth = z + offset;
        positions.push(x, samplePrologueHeight(x, depth) + height * scale + 0.012, depth);
        color.copy(soil).lerp(grass, light);
        colors.push(color.r, color.g, color.b, opacity * taper);
        if (i && j) {
          const k = n + j, prev = k - profile.length;
          indices.push(prev - 1, prev, k - 1, k - 1, prev, k);
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, transparent: true, depthWrite: false });
  applyValleyMist(mat);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'prologue_field_banks';
  mesh.receiveShadow = true;
  return mesh;
}

const FIELD_MAP_SIZE = 6144;
const fieldCorner = (i: number, j: number) => [
  i * 184 + 17 * Math.sin(j * 2.4 + i * 1.2) + 32 * Math.sin(j),
  1400 + j * 96 + 12 * Math.sin(i * 2.1 - j * 0.6),
] as const;

function createFieldMap(rows: THREE.Matrix4[]): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = FIELD_MAP_SIZE / 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const rand = seededRand(194504);
  ctx.fillStyle = '#928b4e';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(0.5, 0.5);
  ctx.translate(0, -1400);

  const fleck = seededRand(1729);
  const palette = ['#769348', '#c19e55', '#567b40', '#998749', '#88953f', '#ceaf60'];
  const fringe = seededRand(30446);
  for (let j = -33; j <= 32; j++) {
    for (let i = -18; i <= 17; i++) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(...fieldCorner(i,j));
      ctx.lineTo(...fieldCorner(i+1,j));
      ctx.lineTo(...fieldCorner(i+1,j+1));
      ctx.lineTo(...fieldCorner(i,j+1));
      ctx.closePath();
      if (j < -22 || j > 21 || i < -12 || i > 11) {
        ctx.fillStyle = palette[Math.floor(fringe() * palette.length)]!;
        ctx.fill();
        ctx.restore();
        continue;
      }
      const crop = palette[Math.floor(rand() * palette.length)]!;
      ctx.fillStyle = i === 0 && j === -3 ? '#819443' : crop;
      ctx.fill();
      ctx.strokeStyle = rand() < 0.33 ? '#988952' : '#586736';
      ctx.lineWidth = 1 + rand() * 2;
      ctx.stroke();
      ctx.clip();
      ctx.fillStyle = 'rgba(58,72,32,0.42)';
      for (let k = 0; k < 64; k++) {
        const [ax, az] = fieldCorner(i, j);
        const [bx, bz] = fieldCorner(i + k % 2, j + 1 - k % 2);
        const t = fleck();
        ctx.fillRect(ax + (bx - ax) * t - 3, az + (bz - az) * t - 3, 2 + fleck() * 6, 2 + fleck() * 6);
      }
      ctx.translate(...fieldCorner(i,j));
      ctx.rotate(rand() < 0.5 ? 0.2 : 1.42);
      ctx.fillStyle = 'rgba(80,65,41,0.14)';
      for (let row = -230; row < 230; row += 5 + rand()) ctx.fillRect(row, -240, 1.5, 480);
      ctx.restore();
    }
  }
  ctx.lineCap = 'round';
  for (const bank of fieldBanks) {
    for (const [width, alpha] of [[15, 0.23], [10, 0.54]] as const) {
      ctx.lineWidth = width;
      ctx.strokeStyle = `rgba(23,36,33,${alpha})`;
      ctx.beginPath();
      for (const { x, z, scrub, taper } of bank) if (taper > 0.3) ctx.lineTo(x + 2, z - (scrub ? 7 : 4));
      ctx.stroke();
    }
  }
  ctx.fillStyle = '#c8b28d';
  ctx.fillRect(-145, 1691, 290, 338);
  ctx.fillStyle = '#dcc49d';
  for (const { x, z } of PROLOGUE_LAYOUT.flakPositions) {
    ctx.fillRect(x - 7, z, 14, 111);
    ctx.fillRect(x - 14, 1871, 34, 52);
  }
  ctx.fillStyle = '#ffe4b9';
  ctx.fillRect(-28, 1862, 56, 55);
  for (const { x, z } of PROLOGUE_LAYOUT.flakPositions) {
    ctx.beginPath();
    for (let i = 0; i < 32; i++) {
      const a = i * Math.PI / 16;
      const r = 32 + fleck() * 3;
      ctx.lineTo(x + Math.cos(a) * r, z + Math.sin(a) * r);
    }
    ctx.fill();
  }
  for (const { x, z } of [...PROLOGUE_LAYOUT.truckPositions, ...PROLOGUE_LAYOUT.flakPositions]) {
    const turn = Math.sign(x) * 21;
    for (const [offset, width, tone] of [[0, 12, '#bea47b'], [-2, 2.5, '#947a59'], [2, 2.5, '#987f5d']] as const) {
      ctx.strokeStyle = tone;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(x - turn, 1845 + offset);
      ctx.quadraticCurveTo(x + offset, 1845, x + offset, z);
      ctx.stroke();
    }
  }
  ctx.fillStyle = 'rgba(58,54,31,0.42)';
  for (const { x, z } of PROLOGUE_LAYOUT.ammoDepotPositions) {
    ctx.beginPath();
    ctx.ellipse(x + 3, z - 5, 23, 16, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#897559';
  for (const { x, z } of PROLOGUE_LAYOUT.truckPositions) ctx.fillRect(x - 5, z - 10, 10, 20);
  ctx.strokeStyle = '#d7b580';
  ctx.lineWidth = 4;
  ctx.beginPath();
  for (const { lane } of farms) {
    ctx.moveTo(lane.start.x, lane.start.z);
    ctx.lineTo(lane.end.x, lane.end.z);
  }
  ctx.moveTo(-24, 1270);
  ctx.lineTo(189, 1280);
  ctx.stroke();
  for (const { x, z, buildings } of farms) {
    ctx.fillStyle = 'rgba(39,44,27,0.36)';
    ctx.beginPath();
    ctx.ellipse(x + 3, z - 6, 26, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#b09a66';
    ctx.lineWidth = 14;
    ctx.beginPath();
    for (const { pos } of buildings) {
      ctx.moveTo(x, z);
      ctx.lineTo(pos.x, pos.z);
    }
    ctx.stroke();
    ctx.fillStyle = '#c9ae7a';
    ctx.beginPath();
    ctx.ellipse(x, z, 8, 7, 0, 0, 2 * Math.PI);
    ctx.fill();
  }
  for (const [width, color] of [[34, '#706c37'], [26, '#ae995c'], [19, '#384a40'], [14, '#5795a6']] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    for (const z of [-1672, 700, 2400, 4472]) ctx.lineTo(ditchX(z), z);
    ctx.stroke();
  }
  ctx.fillStyle = '#dbc08a';
  ctx.fillRect(189, 1272, 158, 16);
  ctx.fillStyle = 'rgba(74, 61, 33, 0.075)';
  for (let i = 0; i < 52000; i++) {
    ctx.fillRect(fleck() * 4096 - 2048, fleck() * 4096 - 648, 2 + fleck() * 6, 1 + fleck() * 3);
  }
  for (const { elements: e } of rows) {
    const x = e[12] + 3 * e[5], z = e[14] - 6 * e[5], radius = 9 * e[5];
    const shade = ctx.createRadialGradient(x, z, 0, x, z, radius);
    shade.addColorStop(0, 'rgba(38,30,18,0.65)');
    shade.addColorStop(0.55, 'rgba(28,38,28,0.47)');
    shade.addColorStop(1, 'rgba(38,30,18,0)');
    ctx.fillStyle = shade;
    ctx.fillRect(x - radius, z - radius, radius * 2, radius * 2);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.MirroredRepeatWrapping;
  map.anisotropy = 4;
  return map;
}

function pruneMarchTree(mesh: THREE.InstancedMesh) {
  const broadleaf = mesh.name === 'grove-broadleaf';
  const pos = mesh.geometry.getAttribute('position');
  const color = mesh.geometry.getAttribute('color');
  const vertices: number[] = [], colors: number[] = [];
  // The rooted GLBs use flat face colors. Keep the wood and the upper poplar foliage.
  for (let i = 0; i < pos.count; i += 3) {
    if (color.getY(i) > color.getX(i) && (broadleaf || pos.getY(i) < 2)) continue;
    for (let j = i; j < i + 3; j++) {
      const x = pos.getX(j), y = pos.getY(j), z = pos.getZ(j);
      const sink = y < 0.6 ? Math.max(0, Math.hypot(x, z) - 0.38) * 0.55 : 0;
      vertices.push(x, y - sink, z);
      colors.push(color.getX(j), color.getY(j), color.getZ(j));
    }
  }
  if (broadleaf) {
    // Local fork tips on the rooted broadleaf, with gaps on the outer limbs.
    const tips = [[-1.87, 8.51, -2.45], [-1.61, 7.58, 0.13], [-1.35, 6.8, 1.9],
      [-0.88, 6.44, 4.1], [-0.74, 6.96, 2.54], [-0.12, 7.75, -2.33],
      [0.18, 7.49, -3.43], [0.37, 7.06, 2.21], [1.21, 6.94, 3.6], [1.86, 7.11, -0.23]] as const;
    const rand = seededRand(30445);
    for (const [x, y, z] of tips) {
      const r = 0.52 + rand() * 0.45;
      const shoot = new THREE.IcosahedronGeometry(r).scale(1, 1.45, 0.85)
        .rotateZ(rand() - 0.5).rotateY(rand() * 6).translate(x, y + r * 0.35, z);
      const leaf = new THREE.Color(rand() < 0.5 ? 0x929239 : 0x747d34);
      const points = shoot.getAttribute('position');
      for (let i = 0; i < points.count; i++) {
        vertices.push(points.getX(i), points.getY(i), points.getZ(i));
        colors.push(leaf.r, leaf.g, leaf.b);
      }
      shoot.dispose();
    }
  }
  mesh.geometry = new THREE.BufferGeometry();
  mesh.geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  mesh.geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  mesh.geometry.computeVertexNormals();
  mesh.computeBoundingSphere();
}

function dressPlain(group: THREE.Group, road: readonly RoadWaypoint[], batches: PrologueWorld['sceneryBatches']) {
  const rand = seededRand(25194);
  const { plant, load } = landscapeBatch(group, samplePrologueHeight, mesh => {
    if (mesh.name === 'grove-broadleaf' || mesh.name === 'grove-poplar') pruneMarchTree(mesh);
    if (mesh.name === 'grove-broadleaf') batches.push(preparePiaveBatch(mesh, 65));
  });
  const poplars = [[158, 1712, 2.1], [174, 1718, 2.55], [192, 1710, 1.88]] as const;
  for (const [x, z, h] of poplars) plant('poplar', x, z, h, rand() * 6, 1.35);
  let orchardTrees = 0;
  for (const [x, z] of [[-198, 1708], [-109, 1490], [-222, 1980]] as const) {
    for (let i = 0; i < 12; i++) {
      plant('broadleaf', x + (i % 4) * 13 + rand() * 2, z + Math.floor(i / 4) * 15 + rand() * 3,
        0.78 + rand() * 0.34, rand() * 6, 1.15);
      orchardTrees++;
    }
  }
  let shrubs = 0;
  for (const { yaw, cottages } of farms) {
    cottages.forEach(({ pos }, index) => {
      const side = index ? 1 : -1;
      for (let i = 0; i < 8; i++) {
        const jitter = rand();
        const dx = side * (9 + jitter), dz = 2 * i - 7;
        shrubs++;
        plant('low-shrub', pos.x + dx * Math.cos(yaw) + dz * Math.sin(yaw),
          pos.z - dx * Math.sin(yaw) + dz * Math.cos(yaw), 1.1 + 0.3 * jitter, yaw + Math.PI / 2, 1.45);
      }
    });
  }
  for (const [x, z] of [[-95, 1908], [95, 1908], [-122, 1924], [122, 1924]] as const) {
    plant('turf-revetment', x, z, 1, z === 1924 ? Math.PI / 2 : 0);
  }
  let bankTrees = 0;
  for (const start of [440, 1040, 1340, 1570, 1920, 2530]) {
    for (let i = 0; i < 5; i++) {
      const offset = 20 + rand() * 4;
      const z = start + i * 15 + rand() * 8;
      plant('poplar', ditchX(z) + offset, z, 0.8 + rand() * 0.45, rand() * 6);
      bankTrees++;
    }
    for (let i = 0; i < 11; i++) {
      const z = start + i * 3;
      shrubs++;
      plant('low-shrub', ditchX(z) - 14 + rand() * 4, z, 2, 1.5, 1.7);
    }
  }
  let reedClumps = 0;
  const reeds = seededRand(1280);
  for (const [bank, start, count] of [[-1, 1238, 8], [1, 1255, 5], [-1, 1294, 4], [1, 1316, 9]] as const) {
    for (let i = 0; i < count; i++) {
      const z = start + i * 1.5 + reeds();
      plant('dune-grass', ditchX(z) + bank * (10 + reeds() * 5), z, 1.1 + reeds() * 0.9, reeds() * 6);
      reedClumps++;
    }
  }
  for (const [x, z] of [[156, 1711], [157, 1710], [175, 1719], [177, 1718], [178, 1717]] as const) {
    plant('dune-grass', x, z, 1 + reeds(), reeds() * 6, 1.3);
    reedClumps++;
  }
  let roadsideTrees = 0;
  const trees: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  const nearest = new THREE.Vector3();
  const tree = (x: number, z: number, roadside = false, random = rand) => {
    if (Math.abs(x - ditchX(z)) < 22) return;
    dummy.position.set(x, 0, z);
    for (const { buildings, lane } of farms) {
      if (buildings.some(({ pos }) => (x - pos.x) ** 2 + (z - pos.z) ** 2 < 18 ** 2)) return;
      if (lane.closestPointToPoint(dummy.position, true, nearest).distanceToSquared(dummy.position) < 6 ** 2) return;
    }
    dummy.position.set(x, samplePrologueHeight(x, z) - 0.2, z);
    dummy.rotation.y = random() * 6;
    dummy.scale.set(1.05 + random(), 0.8 + random() * 1.15, 1 + random());
    if (z > 2800) dummy.scale.y *= 0.63;
    if (roadside || (Math.abs(x) < 185 && z > 1100 && z < 1600)) {
      plant('broadleaf', x, z, 0.52 + dummy.scale.y * 0.45, dummy.rotation.y, 0.85 + dummy.scale.x * 0.18);
      roadsideTrees++;
      return;
    }
    dummy.updateMatrix();
    trees.push(dummy.matrix.clone());
  };
  const gap = seededRand(194409);
  for (const index of [1, 3, 4, 5]) {
    const a = road[index]!, b = road[index + 1]!;
    for (let i = 0; i < 5; i++) {
      const t = (i + gap() * 0.54) / 5;
      tree(THREE.MathUtils.lerp(a.x, b.x, t) + (index % 2 ? -1 : 1) * (21 + gap() * 10),
        THREE.MathUtils.lerp(a.z, b.z, t) + rand() * 5, true);
    }
  }
  for (const [x, z] of [[-198, 1110], [92, 1220], [126, 1515], [-315, 1590], [172, 2060], [-238, 2110],
    [82, 2260], [-174, 2420], [360, 1370], [-126, 2790], [105, 2900]] as const) {
    for (let i = 0; i < 13; i++) {
      if (rand() > 0.23) tree(x + Math.sign(x) * i * 10, z + i * 2 + rand() * 6);
    }
  }
  for (let row = 0; row < 145; row++) {
    const start = (row % 2 ? -1 : 1) * (185 + rand() * 1140);
    const depth = 480 + Math.floor(rand() * 27) * 96;
    for (let i = 0; i < 11; i++) {
      if (rand() < 0.22) continue;
      const x = start + Math.sign(start) * i * 13;
      const z = depth + i * 1.3 + rand() * 7;
      if (Math.abs(x) < 340 && z > 1400 && z < 2070) continue;
      if (x < 0 && x > -610 && z > 1790 && z < 2240) continue;
      tree(x, z);
    }
  }
  const fringe = seededRand(30447);
  for (let j = 15; j <= 24; j++) {
    for (let i = -5; i <= 4; i++) {
      if (fringe() < 0.53) continue;
      const [x, z] = fieldCorner(i, j);
      const [endX, endZ] = fieldCorner(i + 1, j);
      const start = fringe() * 0.54;
      const length = 0.18 + fringe() * 0.28;
      for (let t = start; t < start + length; t += 0.046) {
        const px = THREE.MathUtils.lerp(x, endX, t);
        if (Math.abs(px) < 70 || fringe() < 0.22) continue;
        tree(px, THREE.MathUtils.lerp(z, endZ, t) + fringe() * 9 - 4, false, fringe);
      }
    }
  }
  const scrubRand = seededRand(30445);
  for (const bank of fieldBanks) {
    for (const { x, z, scrub } of bank) {
      if (!scrub) continue;
      const scale = 2.8 + scrubRand() * 4.3;
      plant('low-shrub', x + scrubRand() * 2, z - 3 + scrubRand() * 5, scale, scrubRand() * 1.6 - 0.8, 1.34);
      shrubs++;
    }
  }
  load();
  const parts = [colorGeo(new THREE.CylinderGeometry(0.32, 0.55, 5, 5).translate(0, 2.5, 0), 0x594831)];
  for (const [x, y, z, r, color] of [[0, 6, 0, 3.8, 0x81843b], [-2, 5, 1, 2.7, 0x696e39], [2, 5, -1, 2.5, 0x969044]] as const) {
    parts.push(colorGeo(new THREE.IcosahedronGeometry(r).translate(x, y, z), color));
  }
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true });
  applyValleyMist(mat);
  const rows = new THREE.InstancedMesh(mergeGeometries(parts), mat, trees.length);
  for (const part of parts) part.dispose();
  rows.name = 'prologue_field_rows';
  trees.forEach((matrix, i) => {
    rows.setMatrixAt(i, matrix);
    rows.setColorAt(i, new THREE.Color().setScalar(0.5 + rand() * 0.55));
  });
  group.add(rows);
  return { trees, counts: { fieldTrees: trees.length, roadsideTrees, orchardTrees, pitPoplars: poplars.length, bankTrees, reedClumps, shrubs,
    totalTrees: trees.length + roadsideTrees + orchardTrees + poplars.length + bankTrees } };
}

function createPrologueTerrain(rows: THREE.Matrix4[]): THREE.Mesh {
  // Keep the flight grid intact. Coarse outer rows carry the plain past the fog limit.
  const half = PROLOGUE_TERRAIN_SEGMENTS / 2;
  const segments = PROLOGUE_TERRAIN_SEGMENTS + 16;
  const coord = (i: number) => {
    const core = THREE.MathUtils.clamp(i, -half, half);
    return core * PROLOGUE_TERRAIN_SIZE / PROLOGUE_TERRAIN_SEGMENTS + (i - core) * 450;
  };
  const geo = new THREE.PlaneGeometry(1, 1, segments, segments);
  const pos = geo.attributes.position!;
  const uv = geo.attributes.uv!;
  const colors = new Float32Array(pos.count * 3);
  const shade = new THREE.Color(0x717db8);
  const light = new THREE.Color(0xfffbe6);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i += 1) {
    const x = coord(i % (segments + 1) - segments / 2);
    const dz = coord(Math.floor(i / (segments + 1)) - segments / 2);
    const z = dz + PROLOGUE_TERRAIN_Z_OFFSET;
    pos.setXYZ(i, x, samplePrologueHeight(x, z), z);
    uv.setXY(i, 0.5 + x / FIELD_MAP_SIZE, 0.5 - dz / FIELD_MAP_SIZE);

    const cloud = Math.sin(x * 0.006 + z * 0.004) * Math.cos(z * 0.009 - x * 0.002);
    const sunlight = THREE.MathUtils.smoothstep(cloud, -0.85, 0.25);
    tmp.copy(shade).lerp(light, sunlight);
    const outer = THREE.MathUtils.smoothstep(Math.hypot(x, z - 1740), 660, 1600);
    tmp.r *= 1 - 0.42 * outer;
    tmp.b *= 1 + 0.44 * outer;
    if (Math.abs(x) <= 175 && z >= 1660 && z <= 2100) tmp.setHex(0xfffdf4);
    tmp.toArray(colors, i * 3);
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: createFieldMap(rows),
    roughness: 0.94,
    metalness: 0.0,
    flatShading: true,
  });
  applyValleyMist(mat);

  applyGroundDetail(mat, 'soil');
  mat.blending = THREE.CustomBlending;
  mat.blendSrcAlpha = THREE.OneFactor;
  const compile = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => key + '|suzzara-radial-fog-v2';
  mat.onBeforeCompile = (shader, renderer) => {
    compile.call(mat, shader, renderer);
    // View-space Z underestimates distance at the edges of a wide turn.
    shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>',
      `#ifdef USE_FOG
        float haze = smoothstep(fogNear, fogFar, vMistDist);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, haze);
        gl_FragColor.a = 1.0 - smoothstep(0.72, 1.0, haze);
      #endif`);
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -9;
  mesh.name = 'prologue_plain_terrain';
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}

interface RoadWaypoint {
  x: number;
  z: number;
  halfWidth: number;
}

function buildPrologueRoadNetwork(group: THREE.Group, batches: PrologueWorld['sceneryBatches']) {
  const paths: ReadonlyArray<ReadonlyArray<RoadWaypoint>> = [
    [
      { x: -115, z: 420, halfWidth: 7.5 },
      { x: -88, z: 620, halfWidth: 7.5 },
      { x: -42, z: 830, halfWidth: 7.5 },
      { x: -64, z: 1050, halfWidth: 7.5 },
      { x: -24, z: 1270, halfWidth: 7.5 },
      { x: 28, z: 1450, halfWidth: 6 },
      { x: 25, z: 1515, halfWidth: 6 },
      { x: -9, z: 1600, halfWidth: 7 },
      { x: 0, z: 1650, halfWidth: 9.0 },
      { x: 0, z: 1745, halfWidth: 11.0 },
      { x: 0, z: 1835, halfWidth: 13.0 },
    ],
    // Compound cross-road connecting western and eastern munitions depots.
    [
      { x: -120, z: 1845, halfWidth: 8.5 },
      { x: -55, z: 1845, halfWidth: 9.5 },
      { x: 0, z: 1845, halfWidth: 10.0 },
      { x: 55, z: 1845, halfWidth: 9.5 },
      { x: 120, z: 1845, halfWidth: 8.5 },
    ],
    [
      { x: -120, z: 1845, halfWidth: 7.5 },
      { x: -205, z: 1860, halfWidth: 7.0 },
      { x: -310, z: 1920, halfWidth: 6.5 },
      { x: -435, z: 2040, halfWidth: 6.5 },
      { x: -570, z: 2210, halfWidth: 6.0 },
    ],
  ];

  const { counts, trees } = dressPlain(group, paths[0]!, batches);
  const uv: number[] = [];
  const positions: number[] = [];
  const colors: number[] = [];
  const cRight = new THREE.Color(0xc6a575);
  const cLeft = new THREE.Color(0xb39269);
  let segmentCount = 0;

  for (const raw of paths) {
    const dense: RoadWaypoint[] = [];
    for (let i = 0; i < raw.length - 1; i += 1) {
      const a = raw[i]!;
      const b = raw[i + 1]!;
      const dist = Math.hypot(b.x - a.x, b.z - a.z);
      const steps = Math.max(2, Math.ceil(dist / 24));
      for (let s = 0; s < steps; s += 1) {
        const t = s / steps;
        dense.push({
          x: a.x + (b.x - a.x) * t,
          z: a.z + (b.z - a.z) * t,
          halfWidth: a.halfWidth + (b.halfWidth - a.halfWidth) * t,
        });
      }
    }
    dense.push(raw[raw.length - 1]!);

    const leftPts: Array<[number, number, number]> = [];
    const rightPts: Array<[number, number, number]> = [];

    for (let i = 0; i < dense.length; i += 1) {
      const prev = dense[Math.max(0, i - 1)]!;
      const next = dense[Math.min(dense.length - 1, i + 1)]!;
      const cur = dense[i]!;
      const dx = next.x - prev.x;
      const dz = next.z - prev.z;
      const len = Math.max(1e-4, Math.hypot(dx, dz));
      // Tangent T = (dx, dz)/len; right perpendicular in XZ (so left -> right crosses +Y upward)
      const rx = -dz / len;
      const rz = dx / len;
      const lx = cur.x - rx * cur.halfWidth;
      const lz = cur.z - rz * cur.halfWidth;
      const rpx = cur.x + rx * cur.halfWidth;
      const rpz = cur.z + rz * cur.halfWidth;

      const lift = 0.28;
      const ly = samplePrologueHeight(lx, lz) + lift;
      const ry = samplePrologueHeight(rpx, rpz) + lift;
      leftPts.push([lx, ly, lz]);
      rightPts.push([rpx, ry, rpz]);
    }

    for (let i = 0; i < dense.length - 1; i += 1) {
      const l0 = leftPts[i]!;
      const r0 = rightPts[i]!;
      const l1 = leftPts[i + 1]!;
      const r1 = rightPts[i + 1]!;

      // Check cross product (v1 - v0) x (v2 - v0) has positive Y so every face points upward.
      const pushUpTri = (
        a: [number, number, number],
        b: [number, number, number],
        c: [number, number, number],
        ca: THREE.Color,
        cb: THREE.Color,
        cc: THREE.Color,
      ) => {
        const abx = b[0] - a[0];
        const abz = b[2] - a[2];
        const acx = c[0] - a[0];
        const acz = c[2] - a[2];
        const ny = abz * acx - abx * acz;
        if (ny >= 0) {
          positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
          colors.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
        } else {
          positions.push(a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2]);
          colors.push(ca.r, ca.g, ca.b, cc.r, cc.g, cc.b, cb.r, cb.g, cb.b);
        }
        for (const color of ny >= 0 ? [ca, cb, cc] : [ca, cc, cb]) uv.push(color === cLeft ? -1 : 1, 0);
      };

      pushUpTri(l0, l1, r1, cLeft, cLeft, cRight);
      pushUpTri(l0, r1, r0, cLeft, cRight, cRight);
      segmentCount += 1;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.96,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  applyValleyMist(mat);

  applyGroundDetail(mat, 'road');
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'prologue_supply_road';
  mesh.receiveShadow = true;
  mesh.userData.segmentCount = segmentCount;
  return { mesh, segmentCount, counts, trees };
}

function createCompoundPerimeterWall(): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  const wallColor = 0xb29f80;
  const sandbagColor = 0x9b866c;
  const postColor = 0x847154;

  // South wall split for the compound entrance gate at x in [-22, 22].
  pushColoredBox(parts, 122, 2.8, 1.6, -83, 1.4, 1692, wallColor);
  pushColoredBox(parts, 122, 2.8, 1.6, 83, 1.4, 1692, wallColor);
  pushColoredBox(parts, 288, 2.8, 1.6, 0, 1.4, 2028, wallColor);
  pushColoredBox(parts, 1.6, 2.8, 144, -144, 1.4, 1764, wallColor);
  pushColoredBox(parts, 1.6, 2.8, 166, -144, 1.4, 1945, wallColor);
  const deck = samplePrologueHeight(260, 1280);
  pushColoredBox(parts, 32, 1.4, 16, 260, deck + 0.45, 1280, 0xbba47b);
  for (const side of [-1, 1]) {
    pushColoredBox(parts, 26, 0.76, 1.4, 260, deck + 1.6, 1280 + side * 8, 0xe7d1a5);
    pushColoredBox(parts, 11, 1.32, 0.5, 260, deck + 0.57, 1280 + side * 8.15, 0x192329);
  }
  pushColoredBox(parts, 1.6, 2.8, 336, 144, 1.4, 1860, wallColor);

  for (const side of [-1, 1]) {
    for (const x of [74, 112]) {
      pushColoredBox(parts, 13, 1.1, 6, side * x, 0.55, 1871, 0x766751);
      for (let i = 0; i < 3; i++) {
        const height = 1.5 + (i % 2) * 1.3;
        pushColoredBox(parts, 2.8, height, 3.2, side * (x - 4 + i * 3.1), 1.1 + height / 2, 1871, 0x927146);
      }
    }
  }

  for (const [cx, cz] of [
    [-144, 1692],
    [144, 1692],
    [-144, 2028],
    [144, 2028],
    [-23, 1692],
    [23, 1692],
  ] as const) {
    pushColoredBox(parts, 4.2, 4.4, 4.2, cx, 2.2, cz, postColor);
    pushColoredBox(parts, 4.8, 0.5, 4.8, cx, 4.5, cz, wallColor);
  }

  for (const flak of PROLOGUE_LAYOUT.flakPositions) {
    const segs = 10;
    const rad = 10;
    for (let i = 0; i < segs; i += 1) {
      const a = (i / segs) * Math.PI * 2;
      const sx = flak.x + Math.cos(a) * rad;
      const sz = flak.z + Math.sin(a) * rad;
      pushColoredBox(parts, 4.8, 1.25, 1.7, sx, 0.62, sz, sandbagColor, -a + Math.PI / 2);
    }
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error('Failed to merge Prologue compound wall');
  }
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.04,
    flatShading: true,
  });
  applyValleyMist(mat);
  const mesh = new THREE.Mesh(merged, mat);
  mesh.name = 'prologue_compound_wall';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function createHangarRuinGroup() {
  const ruin = new THREE.Group();
  ruin.name = 'prologue_munitions_hangar_ruin';
  const parts: THREE.BufferGeometry[] = [];

  // Scorched concrete pad and blast crater rim.
  const craterRim = new THREE.TorusGeometry(12.5, 1.4, 6, 14);
  craterRim.rotateX(Math.PI / 2);
  craterRim.scale(1.15, 0.45, 0.9);
  craterRim.translate(0, 0.35, 0);
  parts.push(colorGeo(craterRim, 0x26211f));

  const ashBed = new THREE.CylinderGeometry(12.2, 12.6, 0.35, 12);
  ashBed.translate(0, 0.18, 0);
  parts.push(colorGeo(ashBed, 0x1b1817));

  // Collapsed charred hangar walls and twisted steel roof ribs.
  pushColoredBox(parts, 18.5, 2.4, 0.8, 0, 1.2, 6.2, 0x2c2624, 0.05);
  pushColoredBox(parts, 0.9, 3.1, 11.4, -9.6, 1.5, 0, 0x2f2926, -0.08);
  pushColoredBox(parts, 0.9, 2.2, 9.2, 9.4, 1.1, 1.2, 0x292421, 0.12);
  for (let i = -2; i <= 2; i += 1) {
    pushColoredBox(parts, 0.35, 4.8, 0.35, i * 3.8, 2.1, -1.8, 0x1e1c1c, i * 0.25);
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error('Failed to merge Prologue hangar ruin');
  }
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.96,
    metalness: 0.05,
    flatShading: true,
  });
  applyValleyMist(mat);
  const mesh = new THREE.Mesh(merged, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  ruin.add(mesh);

  const emberGeo = new THREE.CircleGeometry(7.8, 12);
  emberGeo.rotateX(-Math.PI / 2);
  const emberMat = new THREE.MeshBasicMaterial({
    color: 0xff6a1e,
    transparent: true,
    opacity: 0.72,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const ember = new THREE.Mesh(emberGeo, emberMat);
  ember.position.y = 0.42;
  ruin.add(ember);

  ruin.visible = false;
  return { ruin, mesh, ember };
}

function createHangarFallbackMesh(): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  pushColoredBox(parts, 20.0, 6.2, 12.6, 0, 3.1, 0, 0x65654a);
  pushColoredBox(parts, 20.6, 2.8, 13.0, 0, 7.6, 0, 0x494f43);
  pushColoredBox(parts, 11.0, 4.8, 0.6, 0, 2.4, -6.2, 0x22201e);
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Failed to merge Prologue hangar fallback');
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.05,
    flatShading: true,
  });
  applyValleyMist(mat);
  const mesh = new THREE.Mesh(merged, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function createPitScorch(seed: number) {
  const rand = seededRand(seed);
  const geometry = new THREE.CircleGeometry(1, 36).rotateX(-Math.PI / 2);
  const pos = geometry.getAttribute('position');
  const color = [1, 1, 1, 0.95];
  for (let i = 1; i < pos.count; i++) {
    const radius = 5 + rand() * 4;
    pos.setXYZ(i, pos.getX(i) * radius, 0, pos.getZ(i) * radius);
    color.push(1, 1, 1, rand() * 0.2);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 4));
  const material = new THREE.MeshStandardMaterial({
    color: 0x33281e, vertexColors: true, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });
  applyValleyMist(material);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'pit_scorch';
  mesh.receiveShadow = true;
  return mesh;
}

function createSupplyTruckWreck(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  pushColoredBox(parts, 2.4, 0.45, 4.4, 0, 0.75, -0.5, 0x1d1a18);
  pushColoredBox(parts, 0.3, 1.3, 3.8, -1.05, 1.2, -0.5, 0x332a23, 0.12);
  pushColoredBox(parts, 1.8, 0.35, 1.9, 1.6, 0.35, -1.8, 0x332a23, -0.45);
  pushColoredBox(parts, 2.2, 1.35, 1.9, 0, 1.3, 2.4, 0x25211f);
  pushColoredBox(parts, 2.55, 0.85, 0.85, 0, 0.45, -1.7, 0x1b1b1b);
  pushColoredBox(parts, 2.55, 0.85, 0.85, 0, 0.45, 2.0, 0x1b1b1b);
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Failed to merge supply truck geometry');
  return merged;
}

function createSupplyTruckMesh() {
  const truck = createTruckGeometry().rotateY(Math.PI);
  truck.computeBoundingBox();
  const bounds = truck.boundingBox!;
  const size = bounds.getSize(new THREE.Vector3());
  // Keep the old truck footprint and the cab facing +Z.
  truck.translate(0, -bounds.min.y, -(bounds.min.z + bounds.max.z) / 2);
  truck.scale(PROLOGUE_CONFIG.truckWidth / size.x, PROLOGUE_CONFIG.truckHeight / size.y,
    PROLOGUE_CONFIG.truckLength / size.z);
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.06,
    flatShading: true,
  });
  applyValleyMist(mat);
  const mesh = new THREE.Mesh(truck, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function createMunitionsHangar(x: number, z: number, load: (id: string) => Promise<THREE.Object3D | null>) {
  const intact = new THREE.Group();
  intact.name = 'prologue_munitions_hangar';
  intact.position.set(x, 0.004, z);
  intact.scale.set(1.76, 1.28, 1.6);
  const bay: THREE.BufferGeometry[] = [];
  for (const end of [-1, 1]) {
    pushColoredBox(bay, 15, 5.9, 0.5, 0, 2.95, end * 6.43, 0x15191b);
    pushColoredBox(bay, 20.6, 0.68, 1.55, 0, 6.18, end * 6.45, 0xdfd5a2);
    for (const side of [-1, 1]) {
      pushColoredBox(bay, 0.54, 6, 0.9, side * 7.6, 3, end * 6.55, 0x988b66);
    }
  }
  const facade = new THREE.Mesh(mergeGeometries(bay), new THREE.MeshStandardMaterial({ vertexColors: true }));
  for (const part of bay) part.dispose();
  applyValleyMist(facade.material);
  const hall = createHangarFallbackMesh();
  intact.add(hall, facade);
  const { ruin, mesh, ember } = createHangarRuinGroup();
  ruin.position.set(x, 0, z);

  for (const [id, fallback, parent] of [
    ['hangar01', hall, intact], ['bay', facade, intact], ['ruin', mesh, ruin],
  ] as const) {
    void load(id).then(object => {
      if (!object) return;
      if (id === 'hangar01') {
        object.traverse(child => {
          if (child instanceof THREE.Mesh && child.material instanceof THREE.MeshStandardMaterial) {
            child.material = child.material.clone();
            delete child.material.userData.valleyMistPatched;
            child.material.color.setHex(0x9ca981);
          }
        });
      }
      applyValleyMistToObject(object);
      retireFallbackObject(fallback);
      parent.add(object);
    });
  }

  return {
    intact, ruin, ember,
    setDestroyed(destroyed: boolean) {
      intact.visible = !destroyed;
      ruin.visible = destroyed;
    },
  };
}

export function createPrologueWorld(assetLoader?: AssetLoader): PrologueWorld {
  const group = new THREE.Group();
  const sceneryBatches: PrologueWorld['sceneryBatches'] = [];
  group.name = 'prologue_world';

  const { mesh: roadMesh, segmentCount: roadSegments, counts, trees } = buildPrologueRoadNetwork(group, sceneryBatches);
  const terrainMesh = createPrologueTerrain(trees);
  group.add(terrainMesh, roadMesh, createFieldBanks());

  group.add(createCompoundPerimeterWall());

  const site = PROLOGUE_LAYOUT.munitionsHangarPos;
  const hangar = createMunitionsHangar(site.x, site.z, async id => {
    const loaded = await assetLoader?.loadAssetOrProxy(id, () => new THREE.Group());
    return loaded?.source === 'glb' ? loaded.object : null;
  });
  group.add(hangar.intact, hangar.ruin);

  const destroyedIds = new Set<string>();
  const targets = new Map<string, { intact: THREE.Object3D; wrecked: THREE.Object3D }>();
  for (const { id, x, z } of PROLOGUE_LAYOUT.flakPositions) {
    const gate = PROLOGUE_CONFIG.approachGate;
    const mount = (key: 'flak88' | 'suzzara-flak-wreck') => {
      const slot = new THREE.Group();
      slot.position.set(x, 0.01, z);
      slot.rotation.y = Math.atan2(gate.z - z, x - gate.x);
      slot.scale.setScalar(2.1);
      const gun = new THREE.Mesh(createFlakGunGeometry(key !== 'flak88'), new THREE.MeshStandardMaterial({ vertexColors: true }));
      // The sculpt points along -X. The temporary gun points along -Z at world scale.
      gun.rotation.y = Math.PI / 2;
      gun.scale.setScalar(1 / slot.scale.x);
      gun.castShadow = gun.receiveShadow = true;
      applyValleyMist(gun.material);
      slot.add(gun);
      void assetLoader?.loadAssetOrProxy(key, () => new THREE.Group()).then(loaded => {
        if (loaded.source !== 'glb') return;
        slot.remove(gun);
        gun.geometry.dispose();
        gun.material.dispose();
        applyValleyMistToObject(loaded.object);
        slot.add(loaded.object);
      });
      return slot;
    };
    const intact = mount('flak88');
    intact.name = id + '_intact';
    const wrecked = new THREE.Group();
    const scorch = createPitScorch(x);
    scorch.position.set(x, 0.001, z);
    wrecked.add(mount('suzzara-flak-wreck'), scorch);
    wrecked.name = id + '_wrecked';
    wrecked.visible = false;
    group.add(intact, wrecked);
    targets.set(id, { intact, wrecked });
  }
  const truck = createSupplyTruckMesh();
  const wreck = createSupplyTruckWreck();
  const supply = PROLOGUE_LAYOUT.truckPositions.map((tr) => {
    const intact = truck.clone();
    const wrecked = new THREE.Mesh(wreck, truck.material);
    wrecked.castShadow = wrecked.receiveShadow = true;
    const y = samplePrologueHeight(tr.x, tr.z);
    intact.position.set(tr.x, y, tr.z);
    intact.scale.setScalar(PROLOGUE_CONFIG.truckScale);
    wrecked.scale.copy(intact.scale);
    intact.rotation.y = tr.yaw;
    intact.name = `${tr.id}_intact`;

    wrecked.position.set(tr.x, y, tr.z);
    wrecked.rotation.set(0.08, tr.yaw + 0.14, 0.12);
    wrecked.visible = false;
    wrecked.name = `${tr.id}_wrecked`;

    group.add(intact, wrecked);
    targets.set(tr.id, { intact, wrecked });
    return { intact, wrecked };
  });
  void assetLoader?.loadAssetOrProxy('piave-truck', () => new THREE.Group()).then(loaded => {
    if (loaded.source !== 'glb') return;
    const mesh = loaded.object.getObjectByProperty('isMesh', true);
    if (!(mesh instanceof THREE.Mesh) || !(mesh.material instanceof THREE.MeshStandardMaterial)) return;
    const body = mesh.geometry.clone().translate(0, 0, 0.6).rotateY(Math.PI);
    body.scale(PROLOGUE_CONFIG.truckWidth / 2.76, PROLOGUE_CONFIG.truckHeight / 2.8, PROLOGUE_CONFIG.truckLength / 7.6);
    const paint = mesh.material.clone();
    const burnt = paint.clone();
    burnt.color.setHex(0x483a32);
    burnt.roughness = 1;
    applyValleyMist([paint, burnt]);
    for (const { intact, wrecked } of supply) {
      intact.geometry = wrecked.geometry = body;
      intact.material = paint;
      wrecked.material = burnt;
      wrecked.scale.y *= 0.62;
      wrecked.position.y -= 0.18;
    }
    truck.geometry.dispose();
    truck.material.dispose();
    wreck.dispose();
  });

  const ammoTransforms: InstancedAssetTransform[] = PROLOGUE_LAYOUT.ammoDepotPositions.map(
    (p, i) => ({
      pos: { x: p.x, y: 0, z: p.z },
      rotY: i === 2 ? 0 : Math.PI / 2,
    }),
  );

  const bunkerTransforms: InstancedAssetTransform[] = [
    { pos: { x: -128, y: 0, z: 1712 }, rotY: Math.PI * 0.25 },
    { pos: { x: 128, y: 0, z: 1712 }, rotY: -Math.PI * 0.25 },
    { pos: { x: 125, y: 0, z: 1995 }, rotY: -Math.PI * 0.75 },
  ];

  const barrelTransforms: InstancedAssetTransform[] = [
    { pos: { x: -82, y: 0, z: 1875 }, rotY: 0.2 },
    { pos: { x: -79, y: 0, z: 1878 }, rotY: 1.1 },
    { pos: { x: -104, y: 0, z: 1906 }, rotY: 0.5 },
    { pos: { x: 82, y: 0, z: 1874 }, rotY: -0.4 },
    { pos: { x: 85, y: 0, z: 1879 }, rotY: 0.9 },
    { pos: { x: 106, y: 0, z: 1905 }, rotY: -0.8 },
    { pos: { x: -83, y: 0, z: 1900 }, rotY: 0.3 },
    { pos: { x: 82, y: 0, z: 1901 }, rotY: -0.3 },
    { pos: { x: 55, y: 0, z: 1960 }, rotY: 0.7 },
    { pos: { x: 56, y: 0, z: 1963 }, rotY: -0.6 },
    { pos: { x: -79, y: 0, z: 1876 }, rotY: 1.4 },
    { pos: { x: 84, y: 0, z: 1876 }, rotY: 0.1 },
  ];

  const boxesTransforms: InstancedAssetTransform[] = [
    { pos: { x: -64, y: 0, z: 1882 }, rotY: 0.15 },
    { pos: { x: -68, y: 0, z: 1896 }, rotY: -0.2 },
    { pos: { x: 66, y: 0, z: 1882 }, rotY: 0.4 },
    { pos: { x: 70, y: 0, z: 1897 }, rotY: -0.1 },
    { pos: { x: -72, y: 0, z: 1889 }, rotY: 0.08 },
    { pos: { x: 74, y: 0, z: 1888 }, rotY: -0.12 },
    { pos: { x: 54, y: 0, z: 1967 }, rotY: 0.32 },
    { pos: { x: 57, y: 0, z: 1955 }, rotY: -0.28 },
    { pos: { x: -69, y: 0, z: 1879 }, rotY: 0.5 },
    { pos: { x: 69, y: 0, z: 1878 }, rotY: -0.45 },
  ];

  // barricade01 minY = +0.001 -> y = groundY - 0.001.
  const barricadeTransforms: InstancedAssetTransform[] = [
    { pos: { x: -16, y: -0.001, z: 1684 }, rotY: 0.08 },
    { pos: { x: 16, y: -0.001, z: 1684 }, rotY: -0.08 },
    { pos: { x: -28, y: -0.001, z: 1702 }, rotY: 0.25 },
    { pos: { x: 28, y: -0.001, z: 1702 }, rotY: -0.25 },
    { pos: { x: -110, y: -0.001, z: 1716 }, rotY: 0.1 },
    { pos: { x: 110, y: -0.001, z: 1716 }, rotY: -0.1 },
    { pos: { x: 132, y: -0.001, z: 1838 }, rotY: Math.PI / 2 },
  ];

  const houseTransforms = farms.flatMap(farm => farm.cottages);
  const farmhouseTransforms = farms.map(farm => farm.farmhouse);

  // Lightweight procedural fallback for compound depots & bunkers until GLBs stream in.
  const fallbackParts: THREE.BufferGeometry[] = [];
  for (const t of ammoTransforms) {
    const scale = typeof t.scale === 'number' ? t.scale : 1;
    pushColoredBox(fallbackParts, 13.8 * scale, 7.2 * scale, 11.4 * scale, t.pos.x, t.pos.y + 3.6 * scale, t.pos.z, 0x5c5347, t.rotY);
  }
  for (const t of bunkerTransforms) {
    pushColoredBox(fallbackParts, 8.6, 4.6, 8.6, t.pos.x, t.pos.y + 2.3, t.pos.z, 0x62605a, t.rotY);
  }
  const fallbackMerged = mergeGeometries(fallbackParts, false);
  for (const p of fallbackParts) p.dispose();
  const compoundFallback = fallbackMerged
    ? new THREE.Mesh(
        fallbackMerged,
        new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.92,
          metalness: 0.04,
          flatShading: true,
        }),
      )
    : null;
  if (compoundFallback) {
    applyValleyMist(compoundFallback.material);
    compoundFallback.name = 'prologue_compound_fallback';
    compoundFallback.castShadow = true;
    compoundFallback.receiveShadow = true;
    group.add(compoundFallback);
  }

  const instancedRoot = new THREE.Group();
  instancedRoot.name = 'prologue_instanced_scenery';
  group.add(instancedRoot);

  if (assetLoader) {
    const loadList: Array<[string, InstancedAssetTransform[]]> = [
      ['ammo_depot', ammoTransforms],
      ['bunker', bunkerTransforms],
      ['barrel01', barrelTransforms],
      ['boxes01', boxesTransforms],
      ['barricade01', barricadeTransforms],
      ['house01', houseTransforms],
      ['farmhouse', farmhouseTransforms],
    ];
    const depotBunkerLoads: Array<Promise<THREE.InstancedMesh | null>> = [];
    for (const [key, list] of loadList) {
      const building = key === 'house01' || key === 'farmhouse';
      const proxy = key === 'house01' ? addCereaFallback(instancedRoot, list, 'prologue_house01') : null;
      const p = assetLoader.loadInstancedAsset(building ? ITALIAN_BUILDINGS[key] : key, list, instancedRoot, undefined, {
        localMaterial: building,
        name: `prologue_${key}`,
        castShadow: true,
        receiveShadow: true,
        frustumCulled: true,
        matteClamp: true,
        onLoaded: (mesh) => {
          retireFallbackObject(proxy);
          applyValleyMist(mesh.material);
          if (building) sceneryBatches.push(preparePiaveBatch(mesh));
        },
      });
      if (key === 'ammo_depot' || key === 'bunker') {
        depotBunkerLoads.push(p);
      }
    }
    if (compoundFallback) {
      void Promise.all(depotBunkerLoads).then((res) => {
        if (res.every((m) => m !== null)) {
          compoundFallback.visible = false;
          compoundFallback.parent?.remove(compoundFallback);
          compoundFallback.geometry.dispose();
          (compoundFallback.material as THREE.Material).dispose();
        }
      });
    }
  }

  // Pooled colossal multi-stage munitions blast VFX (3 DC: fireball spheres + oily soot + sparks).
  const FIRE_COUNT = 28;
  const SMOKE_COUNT = 36;
  const SPARK_COUNT = 44;

  const fireGeo = new THREE.IcosahedronGeometry(1.0, 1);
  const fireMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const fireMesh = new THREE.InstancedMesh(fireGeo, fireMat, FIRE_COUNT);
  fireMesh.name = 'prologue_blast_fireballs';
  fireMesh.frustumCulled = false;
  fireMesh.visible = false;
  group.add(fireMesh);

  const smokeGeo = new THREE.DodecahedronGeometry(1.0, 1);
  const smokeMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.98,
    metalness: 0.0,
    flatShading: true,
  });
  applyValleyMist(smokeMat);
  const smokeMesh = new THREE.InstancedMesh(smokeGeo, smokeMat, SMOKE_COUNT);
  smokeMesh.name = 'prologue_blast_oil_smoke';
  smokeMesh.frustumCulled = false;
  smokeMesh.visible = false;
  group.add(smokeMesh);

  const sparkGeo = new THREE.BoxGeometry(0.45, 0.45, 5.2);
  const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffb84d });
  const sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, SPARK_COUNT);
  sparkMesh.name = 'prologue_blast_sparks';
  sparkMesh.frustumCulled = false;
  sparkMesh.visible = false;
  group.add(sparkMesh);

  const fireParticles: BlastParticle[] = [];
  const smokeParticles: BlastParticle[] = [];
  const sparkParticles: BlastParticle[] = [];
  const blastOrigin = PROLOGUE_LAYOUT.munitionsHangarPos;

  const seedBlastParticles = (): void => {
    const r = seededRand(441945);
    fireParticles.length = 0;
    smokeParticles.length = 0;
    sparkParticles.length = 0;

    for (let i = 0; i < FIRE_COUNT; i += 1) {
      const a = r() * Math.PI * 2;
      const rad = i < 6 ? r() * 8 : 6 + r() * 24;
      fireParticles.push({
        px: blastOrigin.x + Math.cos(a) * rad,
        py: 4 + r() * 16,
        pz: blastOrigin.z + Math.sin(a) * rad,
        vx: Math.cos(a) * (4 + r() * 14),
        vy: 14 + r() * 24,
        vz: Math.sin(a) * (4 + r() * 14),
        baseScale: i < 6 ? 12 + r() * 7 : 6 + r() * 9,
        age: r() * 0.4,
        life: 1.4 + r() * 1.3,
        phase: r() * Math.PI * 2,
      });
    }

    for (let i = 0; i < SMOKE_COUNT; i += 1) {
      const a = r() * Math.PI * 2;
      const rad = r() * 22;
      smokeParticles.push({
        px: blastOrigin.x + Math.cos(a) * rad,
        py: 18 + (i / SMOKE_COUNT) * 62,
        pz: blastOrigin.z + Math.sin(a) * rad,
        vx: Math.cos(a) * (3 + r() * 9),
        vy: 12 + r() * 16,
        vz: Math.sin(a) * (3 + r() * 9),
        baseScale: 10 + r() * 13,
        age: (i / SMOKE_COUNT) * 3.8,
        life: 4.2 + r() * 2.4,
        phase: r() * Math.PI * 2,
      });
    }

    for (let i = 0; i < SPARK_COUNT; i += 1) {
      const a = r() * Math.PI * 2;
      const spd = 28 + r() * 58;
      sparkParticles.push({
        px: blastOrigin.x + Math.cos(a) * 4,
        py: 8 + r() * 10,
        pz: blastOrigin.z + Math.sin(a) * 4,
        vx: Math.cos(a) * spd,
        vy: 26 + r() * 44,
        vz: Math.sin(a) * spd,
        baseScale: 0.7 + r() * 1.1,
        age: r() * 0.25,
        life: 1.1 + r() * 1.2,
        phase: a,
      });
    }
  };

  let blastTriggered = false;
  let blastElapsed = 0;
  const dummy = new THREE.Object3D();
  const colCore = new THREE.Color(0xfff2b2);
  const colOrange = new THREE.Color(0xff7a1e);
  const colCrimson = new THREE.Color(0xb83416);
  const colSootDark = new THREE.Color(0x1a1718);
  const colSootMid = new THREE.Color(0x2f2826);
  const tmpColor = new THREE.Color();
  const dirVec = new THREE.Vector3();
  const zAxis = new THREE.Vector3(0, 0, 1);

  const syncBlastMeshes = (dtSec: number, simTimeSec: number): void => {
    if (!blastTriggered || !fireMesh.visible) return;
    blastElapsed += Math.max(0, dtSec);

    const flashPulse = Math.max(0.28, 1 - blastElapsed * 0.14);

    for (let i = 0; i < fireParticles.length; i += 1) {
      const p = fireParticles[i]!;
      p.age += dtSec;
      if (p.age > p.life) {
        p.age = p.age % p.life;
        const a = p.phase + simTimeSec * 0.7;
        const r = 4 + (i % 7) * 2.8;
        p.px = blastOrigin.x + Math.cos(a) * r;
        p.py = 3 + (i % 4) * 3.5;
        p.pz = blastOrigin.z + Math.sin(a) * r;
      }
      const t = p.age / p.life;
      const x = p.px + p.vx * p.age * 0.38;
      const y = p.py + p.vy * p.age * 0.58;
      const z = p.pz + p.vz * p.age * 0.38;
      const s = p.baseScale * (0.55 + Math.sin(t * Math.PI) * 0.95) * (0.75 + flashPulse * 0.55);
      dummy.position.set(x, y, z);
      dummy.rotation.set(p.phase + t * 1.5, p.phase * 1.3, 0);
      dummy.scale.setScalar(Math.max(0.01, s));
      dummy.updateMatrix();
      fireMesh.setMatrixAt(i, dummy.matrix);

      if (t < 0.32) {
        tmpColor.lerpColors(colCore, colOrange, t / 0.32);
      } else {
        tmpColor.lerpColors(colOrange, colCrimson, (t - 0.32) / 0.68);
      }
      fireMesh.setColorAt(i, tmpColor);
    }
    fireMesh.instanceMatrix.needsUpdate = true;
    if (fireMesh.instanceColor) fireMesh.instanceColor.needsUpdate = true;

    for (let i = 0; i < smokeParticles.length; i += 1) {
      const p = smokeParticles[i]!;
      p.age += dtSec;
      if (p.age > p.life) {
        p.age = p.age % p.life;
      }
      const t = p.age / p.life;
      const driftX = Math.sin(simTimeSec * 0.4 + p.phase) * 9 * t;
      const x = p.px + p.vx * t * 1.4 + driftX;
      const y = 18 + t * 112 + (i % 5) * 3;
      const z = p.pz + p.vz * t * 1.4;
      const s = p.baseScale * (0.7 + t * 1.15) * (1 - t * 0.25);
      dummy.position.set(x, y, z);
      dummy.rotation.set(t * 0.8 + p.phase, t * 0.6, p.phase);
      dummy.scale.setScalar(Math.max(0.01, s));
      dummy.updateMatrix();
      smokeMesh.setMatrixAt(i, dummy.matrix);
      tmpColor.lerpColors(colSootDark, colSootMid, t * 0.75);
      smokeMesh.setColorAt(i, tmpColor);
    }
    smokeMesh.instanceMatrix.needsUpdate = true;
    if (smokeMesh.instanceColor) smokeMesh.instanceColor.needsUpdate = true;

    for (let i = 0; i < sparkParticles.length; i += 1) {
      const p = sparkParticles[i]!;
      p.age += dtSec;
      if (p.age > p.life) {
        p.age = p.age % p.life;
      }
      const t = p.age;
      const x = p.px + p.vx * t;
      const y = Math.max(0.5, p.py + p.vy * t - 16 * t * t);
      const z = p.pz + p.vz * t;
      const vx = p.vx;
      const vy = p.vy - 32 * t;
      const vz = p.vz;
      dirVec.set(vx, vy, vz).normalize();
      dummy.position.set(x, y, z);
      dummy.quaternion.setFromUnitVectors(zAxis, dirVec);
      const fade = Math.max(0.01, 1 - p.age / p.life);
      dummy.scale.set(p.baseScale * fade, p.baseScale * fade, p.baseScale * (0.6 + fade));
      dummy.updateMatrix();
      sparkMesh.setMatrixAt(i, dummy.matrix);
    }
    sparkMesh.instanceMatrix.needsUpdate = true;
  };

  const triggerMunitionsHangarBlast = (pilotView = false): void => {
    if (!blastTriggered) {
      blastTriggered = true;
      blastElapsed = 0;
      destroyedIds.add('munitions_hangar');
      hangar.setDestroyed(true);
      if (pilotView) return;
      fireMesh.visible = true;
      smokeMesh.visible = true;
      sparkMesh.visible = true;
      seedBlastParticles();
      syncBlastMeshes(0.08, 0.08);
    }
  };

  const resetBlast = (): void => {
    blastTriggered = false;
    blastElapsed = 0;
    destroyedIds.clear();
    hangar.setDestroyed(false);
    fireMesh.visible = false;
    smokeMesh.visible = false;
    sparkMesh.visible = false;
    for (const [, node] of targets) {
      node.intact.visible = true;
      node.wrecked.visible = false;
    }
  };

  const setTargetDestroyed = (id: string, destroyed = true): boolean => {
    if (id === 'munitions_hangar') {
      if (destroyed) triggerMunitionsHangarBlast();
      else resetBlast();
      return true;
    }
    const target = targets.get(id);
    if (target) {
      target.intact.visible = !destroyed;
      target.wrecked.visible = destroyed;
      if (destroyed) destroyedIds.add(id);
      else destroyedIds.delete(id);
      return true;
    }
    return false;
  };

  const ecologicalCounts: PrologueEcologicalCounts = {
    ...counts,
    roadSegments,
    hamletHouses: houseTransforms.length,
    slopeFarmhouses: farmhouseTransforms.length,
  };
  group.userData.ecologicalCounts = ecologicalCounts;

  return {
    group,
    sceneryBatches,
    terrainMesh,
    roadMesh,
    ecologicalCounts,
    triggerMunitionsHangarBlast,
    resetBlast,
    isBlastTriggered: () => blastTriggered,
    setTargetDestroyed,
    isTargetDestroyed: (id: string) => destroyedIds.has(id),
    update(dtSec: number, simTimeSec: number): void {
      syncBlastMeshes(dtSec, simTimeSec);
    },
  };
}
