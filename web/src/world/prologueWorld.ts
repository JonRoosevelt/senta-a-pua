import { landscapeBatch } from './landscape.ts';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { AssetLoader, InstancedAssetTransform } from '../render/assetLoader.ts';
import { PROLOGUE_LAYOUT, samplePrologueHeight } from './theatreHeights.ts';
import { applyValleyMist, applyValleyMistToObject } from './valleyMist.ts';

const PROLOGUE_TERRAIN_SIZE = 7200;
const PROLOGUE_TERRAIN_SEGMENTS = 128;
const PROLOGUE_TERRAIN_STEP = PROLOGUE_TERRAIN_SIZE / PROLOGUE_TERRAIN_SEGMENTS;
const PROLOGUE_TERRAIN_Z_OFFSET = 1400;
const PROLOGUE_TERRAIN_HALF = PROLOGUE_TERRAIN_SIZE * 0.5;

export interface PrologueEcologicalCounts {
  ridgePines: number;
  foothillPines: number;
  compoundEdgePines: number;
  totalTrees: number;
  roadSegments: number;
  hamletHouses: number;
  slopeFarmhouses: number;
}

export interface PrologueWorld {
  readonly group: THREE.Group;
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

function gridVertexY(ix: number, iz: number): number {
  const vx = -PROLOGUE_TERRAIN_HALF + ix * PROLOGUE_TERRAIN_STEP;
  const vz = -PROLOGUE_TERRAIN_HALF + PROLOGUE_TERRAIN_Z_OFFSET + iz * PROLOGUE_TERRAIN_STEP;
  return samplePrologueHeight(vx, vz);
}

export function samplePrologueVisualY(x: number, z: number): number {
  const fx = (x + PROLOGUE_TERRAIN_HALF) / PROLOGUE_TERRAIN_STEP;
  const fz = (z + PROLOGUE_TERRAIN_HALF - PROLOGUE_TERRAIN_Z_OFFSET) / PROLOGUE_TERRAIN_STEP;
  if (
    fx < 0 ||
    fx >= PROLOGUE_TERRAIN_SEGMENTS ||
    fz < 0 ||
    fz >= PROLOGUE_TERRAIN_SEGMENTS
  ) {
    return samplePrologueHeight(x, z);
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

function sampleSlopedFoundationY(
  x: number,
  z: number,
  halfW: number,
  halfD: number,
  glbMinY: number,
): number {
  const minCorner = Math.min(
    samplePrologueVisualY(x, z),
    samplePrologueVisualY(x - halfW, z - halfD),
    samplePrologueVisualY(x + halfW, z - halfD),
    samplePrologueVisualY(x - halfW, z + halfD),
    samplePrologueVisualY(x + halfW, z + halfD),
  );
  return minCorner - glbMinY - 0.08;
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

function createFieldMap(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 2048;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const rand = seededRand(194504);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 2048, 2048);
  ctx.translate(1024, -376);
  ctx.beginPath();
  ctx.rect(-1020, 380, 2040, 2040);
  ctx.clip();
  const fleck = seededRand(1729);
  const palette = ['#b2c391', '#ede6bb', '#a8b994', '#ded8aa', '#c4ce9d', '#f7d29d'];
  const corner = (i: number, j: number) => [
    i * 139 + 36 * Math.sin(j * 2.4 + i * 1.2) + 32 * Math.sin(j),
    1400 + j * 108 + 27 * Math.sin(i * 2.1 - j * 0.6),
  ] as const;
  for (let j = -11; j <= 10; j++) {
    for (let i = -9; i <= 8; i++) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(...corner(i,j));
      ctx.lineTo(...corner(i+1,j));
      ctx.lineTo(...corner(i+1,j+1));
      ctx.lineTo(...corner(i,j+1));
      ctx.closePath();
      ctx.fillStyle = palette[Math.floor(rand() * palette.length)]!;
      ctx.fill();
      ctx.strokeStyle = rand() < 0.33 ? '#f4deb2' : '#82906b';
      ctx.lineWidth = 2 + rand() * 3;
      ctx.stroke();
      ctx.clip();
      ctx.fillStyle = 'rgba(58,72,32,0.42)';
      for (let k = 0; k < 64; k++) {
        const [ax, az] = corner(i, j);
        const [bx, bz] = corner(i + k % 2, j + 1 - k % 2);
        const t = fleck();
        ctx.fillRect(ax + (bx - ax) * t - 3, az + (bz - az) * t - 3, 2 + fleck() * 6, 2 + fleck() * 6);
      }
      ctx.translate(...corner(i,j));
      ctx.rotate(rand() < 0.5 ? 0.2 : 1.42);
      ctx.fillStyle = 'rgba(80,65,41,0.06)';
      for (let row = -230; row < 230; row += 5 + rand()) ctx.fillRect(row, -240, 1.5, 480);
      ctx.restore();
    }
  }
  ctx.fillStyle = '#fff6e2';
  ctx.fillRect(-145, 1691, 290, 338);
  ctx.fillStyle = '#b79c7a';
  for (const x of [-95, 0, 95]) {
    ctx.fillRect(x - 19, 1862, 38, 40);
    ctx.fillRect(x - 6, 1845, 12, 21);
  }
  for (const [x,z] of farmCenters) {
    ctx.fillStyle = '#ffeac5';
    ctx.fillRect(x - 22, z - 14, 44, 32);
    ctx.beginPath();
    ctx.moveTo(x, z);
    ctx.lineTo(x * 0.55, z + 18);
    ctx.lineTo(0, z + 29);
    ctx.strokeStyle = '#f3dab0';
    ctx.lineWidth = 4;
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(74,61,33,0.075)';
  for (let i = 0; i < 52000; i++) {
    ctx.fillRect(fleck() * 2048 - 1024, 376 + fleck() * 2048, 2 + fleck() * 6, 1 + fleck() * 3);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.repeat.setScalar(PROLOGUE_TERRAIN_SIZE / canvas.width);
  map.offset.setScalar((1 - map.repeat.x) / 2);
  map.anisotropy = 4;
  return map;
}

const farmCenters = [[-134,1440],[92,1445],[-310,860],[320,910],[-410,1785],[390,1890]] as const;

function dressValley(group: THREE.Group, road: readonly RoadWaypoint[]): void {
  const rand = seededRand(25194);
  const { plant, load } = landscapeBatch(group, samplePrologueVisualY);
  for (const start of [770, 925, 1090, 1310, 1490, 1570]) {
    for (const side of [-1, 1]) {
      for (let i = 0; i < 4; i++) {
        const z = start + i * 14 + rand() * 5;
        const index = road.findIndex(p => p.z > z);
        const a = road[index - 1]!, b = road[index]!;
        const x = THREE.MathUtils.lerp(a.x, b.x, (z - a.z) / (b.z - a.z));
        plant('poplar', x + side * (17 + rand() * 4), z, 0.75 + rand() * 0.44, rand() * 6);
      }
    }
  }
  for (const [x,z] of [[-89,1498],[151,1550],[-222,1610],[210,1760]] as const) {
    for (let i = 0; i < 9; i++) {
      const orchard = x === -89;
      plant('broadleaf', x + (i % 3) * 13 + rand() * (orchard ? 1 : 8),
        z + Math.floor(i / 3) * 14 + rand() * (orchard ? 1 : 7),
        orchard ? 0.73 : 1 + rand() * 0.55, rand() * 6);
    }
  }
  for (let i = 0; i < 36; i++) {
    plant('broadleaf', -136 + i * 8, 2050 + rand() * 49, 1.3 + rand() * 0.7, rand() * 6);
  }
  for (const [x,z] of farmCenters) {
    for (const side of [-1,1]) {
      for (let i = 0; i < 8; i++) plant('low-shrub', x + side * (8 + 1.9 * i), z - 15 + rand(), 1.25, 0, 1.45);
    }
  }
  for (const [x,z] of [[-95,1908],[95,1908],[0,1983],[-122,1924],[122,1924]] as const) {
    plant('turf-revetment', x, z, 1, z === 1924 ? Math.PI / 2 : 0);
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 22; i++) {
      plant('broadleaf', side * (157 + rand() * 30), 1700 + i * 6, 1.45 + rand() * 0.8, rand() * 6);
    }
    for (let i = 0; i < 9; i++) {
      plant('broadleaf', side * (105 + i * 6), 1652 + rand() * 23, 1.55 + rand() * 0.65, rand() * 6);
    }
    for (let i = 0; i < 380; i++) {
      const z = 1350 + rand() * 1550;
      const x = side * (230 + rand() * 850);
      if (x < 0 && z > 1790 && z < 2300) continue;
      if (farmCenters.some(([fx,fz]) => Math.hypot(x - fx, z - fz) < 60)) continue;
      plant('coastal-canopy', x, z, 1.25 + rand() * 1.45, rand() * 3);
    }
    for (let i = 0; i < 100; i++) {
      plant('coastal-canopy', side * (198 + rand() * 96), 1510 + rand() * 300, 1 + rand() * 0.75, Math.PI / 2 + rand() - 0.5);
    }
  }
  for (let i = 0; i < 300; i++) {
    plant('coastal-canopy', (rand() - 0.5) * 950, 2090 + rand() * 560, 1.24 + rand() * 1.32, rand() * 3);
  }
  load();
}

function createPrologueTerrain(): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(
    PROLOGUE_TERRAIN_SIZE,
    PROLOGUE_TERRAIN_SIZE,
    PROLOGUE_TERRAIN_SEGMENTS,
    PROLOGUE_TERRAIN_SEGMENTS,
  );
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position!;
  const colors = new Float32Array(pos.count * 3);
  const cTerracotta = new THREE.Color(0x8a563c);
  const cOlive = new THREE.Color(0x969851);
  const cOchre = new THREE.Color(0xc3ac6a);
  const cLimestone = new THREE.Color(0x807b78);
  const cCompoundDirt = new THREE.Color(0xd3b48e);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const z = pos.getZ(i) + PROLOGUE_TERRAIN_Z_OFFSET;
    pos.setZ(i, z);
    const y = samplePrologueHeight(x, z);
    pos.setY(i, y);

    const hX = samplePrologueHeight(x + 28, z);
    const hZ = samplePrologueHeight(x, z + 28);
    const slope = Math.hypot(hX - y, hZ - y) / 28;

    const facetHash = Math.abs(Math.sin(x * 0.0173 + z * 0.0231) * 43758.5453) % 1;
    const inCompound = Math.abs(x) <= 175 && z >= 1660 && z <= 2100;

    if (inCompound) {
      tmp.copy(cCompoundDirt).lerp(cOchre, facetHash * 0.25);
    } else if (slope > 0.21 || y > 125) {
      tmp.copy(cLimestone).lerp(cTerracotta, facetHash * 0.18);
    } else if (y > 42) {
      tmp.copy(cTerracotta).lerp(cOlive, 0.35 + 0.6 * facetHash);
    } else {
      const field = Math.floor((x + z * 0.24) / 155) + 3 * Math.floor((z - x * 0.24) / 115);
      tmp.copy(cOlive).lerp(cOchre, field % 5 === 1 ? 0.78 : facetHash * 0.12);
    }

    const jitter = 0.92 + facetHash * 0.16;
    colors[i * 3] = Math.min(1, tmp.r * jitter);
    colors[i * 3 + 1] = Math.min(1, tmp.g * jitter);
    colors[i * 3 + 2] = Math.min(1, tmp.b * jitter);
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: createFieldMap(),
    roughness: 0.94,
    metalness: 0.0,
    flatShading: true,
  });
  applyValleyMist(mat);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'prologue_apennine_terrain';
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}

interface RoadWaypoint {
  x: number;
  z: number;
  halfWidth: number;
}

function buildPrologueRoadNetwork(group: THREE.Group, dress: boolean): { mesh: THREE.Mesh; segmentCount: number } {
  const paths: ReadonlyArray<ReadonlyArray<RoadWaypoint>> = [
    // Main hillside supply road winding north from approach corridor into compound gate.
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
    // Western egress dirt track exiting toward the western valley.
    [
      { x: -120, z: 1845, halfWidth: 7.5 },
      { x: -205, z: 1860, halfWidth: 7.0 },
      { x: -310, z: 1920, halfWidth: 6.5 },
      { x: -435, z: 2040, halfWidth: 6.5 },
      { x: -570, z: 2210, halfWidth: 6.0 },
    ],
  ];

  if (dress) dressValley(group, paths[0]!);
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
      const ly = Math.max(samplePrologueVisualY(lx, lz), samplePrologueHeight(lx, lz)) + lift;
      const ry = Math.max(samplePrologueVisualY(rpx, rpz), samplePrologueHeight(rpx, rpz)) + lift;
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
        const aby = b[1] - a[1];
        const abz = b[2] - a[2];
        const acx = c[0] - a[0];
        const acy = c[1] - a[1];
        const acz = c[2] - a[2];
        const ny = abz * acx - abx * acz;
        if (ny >= 0) {
          positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
          colors.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
        } else {
          positions.push(a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2]);
          colors.push(ca.r, ca.g, ca.b, cc.r, cc.g, cc.b, cb.r, cb.g, cb.b);
        }
        void aby;
        void acy;
      };

      pushUpTri(l0, l1, r1, cLeft, cLeft, cRight);
      pushUpTri(l0, r1, r0, cLeft, cRight, cRight);
      segmentCount += 1;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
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

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'prologue_supply_road';
  mesh.receiveShadow = true;
  mesh.userData.segmentCount = segmentCount;
  return { mesh, segmentCount };
}

function createCompoundPerimeterWall(): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  const wallColor = 0x6e655b;
  const sandbagColor = 0x9b866c;
  const postColor = 0x524234;

  // South wall split for the compound entrance gate at x in [-22, 22].
  pushColoredBox(parts, 122, 2.8, 1.6, -83, 1.4, 1692, wallColor);
  pushColoredBox(parts, 122, 2.8, 1.6, 83, 1.4, 1692, wallColor);
  // North, West, East perimeter walls around x in [-144, 144], z in [1692, 2028].
  pushColoredBox(parts, 288, 2.8, 1.6, 0, 1.4, 2028, wallColor);
  pushColoredBox(parts, 1.6, 2.8, 336, -144, 1.4, 1860, wallColor);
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

  // Corner watchposts and sandbag breastworks around Flak positions.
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
    const rad = 7.2;
    for (let i = 0; i < segs; i += 1) {
      const a = (i / segs) * Math.PI * 2;
      const sx = flak.x + Math.cos(a) * rad;
      const sz = flak.z + Math.sin(a) * rad;
      pushColoredBox(parts, 2.8, 1.25, 1.15, sx, 0.62, sz, sandbagColor, -a + Math.PI / 2);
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

function createApennineFoliage(): {
  group: THREE.Group;
  counts: { ridgePines: number; foothillPines: number; compoundEdgePines: number; totalTrees: number };
} {
  const rand = seededRand(19450321);
  const transforms: Array<{ x: number; y: number; z: number; scale: number; rotY: number; shade: number }> = [];
  let ridgePines = 0;
  let foothillPines = 0;
  let compoundEdgePines = 0;

  const isBlocked = (x: number, z: number): boolean => {
    if (Math.abs(x) < 165 && z > 1670 && z < 2050) return true;
    // Keep approach road corridor clear.
    if (Math.abs(x) < 40 && z > 1250 && z <= 1670) return true;
    return false;
  };

  const groves = [
    [-155, 1370], [178, 1400], [152, 1490], [-170, 1550], [72, 1610], [-110, 1630],
    [410, 1680], [-370, 1710], [540, 1930], [-480, 2100], [245, 2200], [-190, 2260],
  ] as const;
  for (let attempt = 0; attempt < 2600 && transforms.length < 1050; attempt += 1) {
    const zoneRoll = rand();
    let x = 0;
    let z = 0;
    let zone: 'ridge' | 'foothill' | 'edge';

    if (zoneRoll < 0.31) {
      const [cx, cz] = groves[Math.floor(rand() * groves.length)]!;
      x = cx + (rand() - 0.5) * 55;
      z = cz + (rand() - 0.5) * 38;
      zone = 'foothill';
    } else if (zoneRoll < 0.42) {
      // Compound perimeter pines framing the fortified clearing.
      const angle = rand() * Math.PI * 2;
      const radius = 175 + rand() * 145;
      x = Math.cos(angle) * radius;
      z = 1850 + Math.sin(angle) * radius;
      zone = 'edge';
    } else if (zoneRoll < 0.69) {
      // Terraced foothills flanking the approach corridor and valley sides.
      const side = rand() < 0.5 ? -1 : 1;
      x = side * (165 + rand() * 980);
      z = 260 + rand() * 2450;
      zone = 'foothill';
    } else {
      // High Apennine backdrop ridges behind and beside the depot.
      x = (rand() * 2 - 1) * 570;
      z = 2080 + rand() * 310;
      zone = 'ridge';
    }

    if (isBlocked(x, z) || farmCenters.some(([fx,fz]) => Math.abs(x-fx) < 27 && Math.abs(z-fz) < 20)) continue;
    const y = samplePrologueVisualY(x, z);
    if (y > 195) continue;

    transforms.push({
      x,
      y: y - 0.35,
      z,
      scale: 1.04 + rand() * 0.91,
      rotY: rand() * Math.PI * 2,
      shade: rand(),
    });
    if (zone === 'edge') compoundEdgePines += 1;
    else if (zone === 'foothill') foothillPines += 1;
    else ridgePines += 1;
  }

  const group = new THREE.Group();
  group.name = 'prologue_apennine_pines';

  const trunkGeo = new THREE.CylinderGeometry(0.28, 0.45, 3.2, 5);
  trunkGeo.translate(0, 1.6, 0);
  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0x4b3626,
    roughness: 0.94,
    metalness: 0.0,
    flatShading: true,
  });
  applyValleyMist(trunkMat);

  const tier1 = new THREE.ConeGeometry(2.8, 5.2, 6);
  tier1.translate(0, 5.1, 0);
  const tier2 = new THREE.ConeGeometry(2.1, 4.4, 6);
  tier2.translate(0, 7.6, 0);
  const tier3 = new THREE.ConeGeometry(1.3, 3.4, 6);
  tier3.translate(0, 9.7, 0);
  const crownMerged = mergeGeometries([tier1, tier2, tier3], false);
  tier1.dispose();
  tier2.dispose();
  tier3.dispose();
  if (!crownMerged) {
    throw new Error('Failed to merge Prologue pine crown geometry');
  }
  const crownMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0.0,
    flatShading: true,
  });
  applyValleyMist(crownMat);

  const count = transforms.length;
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
  trunks.name = 'prologue_pine_trunks';
  trunks.castShadow = true;
  trunks.receiveShadow = true;
  trunks.frustumCulled = false;

  const crowns = new THREE.InstancedMesh(crownMerged, crownMat, count);
  crowns.name = 'prologue_pine_crowns';
  crowns.castShadow = true;
  crowns.receiveShadow = true;
  crowns.frustumCulled = false;

  const palette = [new THREE.Color(0x2f3d26), new THREE.Color(0x3a4a2c), new THREE.Color(0x25321e)];
  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i += 1) {
    const t = transforms[i]!;
    dummy.position.set(t.x, t.y, t.z);
    dummy.rotation.set(0, t.rotY, 0);
    dummy.scale.set(t.scale, t.scale * (0.9 + t.shade * 0.28), t.scale);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
    crowns.setMatrixAt(i, dummy.matrix);
    const base = palette[i % palette.length]!;
    crowns.setColorAt(i, base);
  }
  trunks.instanceMatrix.needsUpdate = true;
  crowns.instanceMatrix.needsUpdate = true;
  if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;

  group.add(trunks, crowns);
  return {
    group,
    counts: {
      ridgePines,
      foothillPines,
      compoundEdgePines,
      totalTrees: count,
    },
  };
}

function createHangarRuinGroup(): THREE.Group {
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

  ruin.position.set(PROLOGUE_LAYOUT.munitionsHangarPos.x, 0, PROLOGUE_LAYOUT.munitionsHangarPos.z);
  ruin.visible = false;
  return ruin;
}

function createHangarFallbackMesh(): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  pushColoredBox(parts, 20.0, 6.2, 12.6, 0, 3.1, 0, 0x625a50);
  pushColoredBox(parts, 20.6, 2.8, 13.0, 0, 7.6, 0, 0x453f3a);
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

function createSupplyTruckMesh(destroyed: boolean): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  const bodyCol = destroyed ? 0x25211f : 0x4d5144;
  const canopyCol = destroyed ? 0x1d1a18 : 0x69644f;
  const wheelCol = 0x1b1b1b;

  pushColoredBox(parts, 2.4, 1.5, 4.4, 0, 1.45, -0.5, canopyCol);
  pushColoredBox(parts, 2.2, 1.35, 1.9, 0, 1.3, 2.4, bodyCol);
  pushColoredBox(parts, 2.55, 0.85, 0.85, 0, 0.45, -1.7, wheelCol);
  pushColoredBox(parts, 2.55, 0.85, 0.85, 0, 0.45, 2.0, wheelCol);

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Failed to merge supply truck geometry');
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.06,
    flatShading: true,
  });
  applyValleyMist(mat);
  const mesh = new THREE.Mesh(merged, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function createPrologueWorld(assetLoader?: AssetLoader): PrologueWorld {
  const group = new THREE.Group();
  group.name = 'prologue_world';

  const terrainMesh = createPrologueTerrain();
  group.add(terrainMesh);

  const { mesh: roadMesh, segmentCount: roadSegments } = buildPrologueRoadNetwork(group, !!assetLoader);
  group.add(roadMesh);

  group.add(createCompoundPerimeterWall());

  const foliage = createApennineFoliage();
  group.add(foliage.group);

  // Hero munitions hangar (hangar01.glb minY = -0.004 -> y = groundY + 0.004).
  const hangarSlot = new THREE.Group();
  hangarSlot.name = 'prologue_munitions_hangar';
  hangarSlot.position.set(
    PROLOGUE_LAYOUT.munitionsHangarPos.x,
    0.004,
    PROLOGUE_LAYOUT.munitionsHangarPos.z,
  );
  // Keep the entire footprint inside the 22 m bomb radius.
  hangarSlot.scale.set(1.86, 2.15, 1.75);
  const bay: THREE.BufferGeometry[] = [];
  pushColoredBox(bay, 15, 5.9, 0.5, 0, 2.95, -6.43, 0x171820);
  pushColoredBox(bay, 20.6, 0.48, 1.45, 0, 6.1, -6.45, 0xe7b776);
  for (const side of [-1, 1]) {
    const rake = new THREE.BoxGeometry(10.65, 0.32, 0.5);
    rake.rotateZ(-side * 0.27);
    rake.translate(side * 5, 7.63, -6.4);
    bay.push(colorGeo(rake, 0xc4996c));
    pushColoredBox(bay, 0.54, 6, 0.9, side * 7.6, 3, -6.55, 0xd2a468);
    pushColoredBox(bay, 0.3, 5.8, 0.1, side * 7.12, 2.9, -6.71, 0x393330);
  }
  const facade = new THREE.Mesh(mergeGeometries(bay), new THREE.MeshStandardMaterial({ vertexColors: true }));
  for (const part of bay) part.dispose();
  hangarSlot.add(facade);
  const hangarFallback = createHangarFallbackMesh();
  hangarSlot.add(hangarFallback);
  group.add(hangarSlot);

  const hangarRuin = createHangarRuinGroup();
  group.add(hangarRuin);

  if (assetLoader) {
    void assetLoader
      .loadAssetOrProxy('hangar01', () => new THREE.Group())
      .then((loaded) => {
        if (loaded.source !== 'glb') return;
        hangarSlot.remove(hangarFallback);
        hangarFallback.geometry.dispose();
        (hangarFallback.material as THREE.Material).dispose();
        applyValleyMistToObject(loaded.object);
        hangarSlot.add(loaded.object);
      });
  }

  // Stylized supply trucks at PROLOGUE_LAYOUT.truckPositions (toggleable intact/destroyed state).
  const destroyedIds = new Set<string>();
  const truckNodes = new Map<
    string,
    { intact: THREE.Mesh; wrecked: THREE.Mesh; x: number; z: number }
  >();
  const truckYaws = [0.22, -0.35, 1.18];
  PROLOGUE_LAYOUT.truckPositions.forEach((tr, idx) => {
    const intact = createSupplyTruckMesh(false);
    const wrecked = createSupplyTruckMesh(true);
    const y = samplePrologueVisualY(tr.x, tr.z);
    intact.position.set(tr.x, y, tr.z);
    intact.rotation.y = truckYaws[idx % truckYaws.length]!;
    intact.name = `${tr.id}_intact`;

    wrecked.position.set(tr.x, y, tr.z);
    wrecked.rotation.set(0.08, truckYaws[idx % truckYaws.length]! + 0.14, 0.12);
    wrecked.visible = false;
    wrecked.name = `${tr.id}_wrecked`;

    group.add(intact, wrecked);
    truckNodes.set(tr.id, { intact, wrecked, x: tr.x, z: tr.z });
  });

  // Grounded GLB placements using Theo's exact minY & slope-grounding rules.
  const ammoTransforms: InstancedAssetTransform[] = PROLOGUE_LAYOUT.ammoDepotPositions.map(
    (p, i) => ({
      pos: { x: p.x, y: 0, z: p.z },
      rotY: i === 2 ? 0 : Math.PI / 2,
    }),
  );

  for (const side of [-1, 1]) {
    for (const [x, z] of [[48, 1905], [85, 1932]] as const) {
      ammoTransforms.push({ pos: { x: side * x, y: 0, z }, rotY: 0, scale: 1.48 });
    }
  }

  const bunkerTransforms: InstancedAssetTransform[] = [
    { pos: { x: -128, y: 0, z: 1712 }, rotY: Math.PI * 0.25 },
    { pos: { x: 128, y: 0, z: 1712 }, rotY: -Math.PI * 0.25 },
    { pos: { x: 125, y: 0, z: 1995 }, rotY: -Math.PI * 0.75 },
  ];

  // 2 compound Flaks + 1 northern perimeter Flak (flak88 minY = -0.003 -> y = groundY + 0.003).
  const flakTransforms: InstancedAssetTransform[] = [
    ...PROLOGUE_LAYOUT.flakPositions.map((f) => ({
      pos: { x: f.x, y: 0.003, z: f.z },
      rotY: Math.PI,
    })),
    { pos: { x: 0, y: 0.003, z: 2012 }, rotY: Math.PI },
  ];

  const barrelTransforms: InstancedAssetTransform[] = [
    { pos: { x: -82, y: 0, z: 1875 }, rotY: 0.2 },
    { pos: { x: -79, y: 0, z: 1878 }, rotY: 1.1 },
    { pos: { x: -104, y: 0, z: 1906 }, rotY: 0.5 },
    { pos: { x: 82, y: 0, z: 1874 }, rotY: -0.4 },
    { pos: { x: 85, y: 0, z: 1879 }, rotY: 0.9 },
    { pos: { x: 106, y: 0, z: 1905 }, rotY: -0.8 },
    { pos: { x: -24, y: 0, z: 1898 }, rotY: 0.3 },
    { pos: { x: 24, y: 0, z: 1898 }, rotY: -0.3 },
    { pos: { x: -18, y: 0, z: 1962 }, rotY: 0.7 },
    { pos: { x: 19, y: 0, z: 1960 }, rotY: -0.6 },
    { pos: { x: -58, y: 0, z: 1812 }, rotY: 1.4 },
    { pos: { x: 60, y: 0, z: 1808 }, rotY: 0.1 },
  ];

  const boxesTransforms: InstancedAssetTransform[] = [
    { pos: { x: -64, y: 0, z: 1882 }, rotY: 0.15 },
    { pos: { x: -68, y: 0, z: 1896 }, rotY: -0.2 },
    { pos: { x: 66, y: 0, z: 1882 }, rotY: 0.4 },
    { pos: { x: 70, y: 0, z: 1897 }, rotY: -0.1 },
    { pos: { x: -20, y: 0, z: 1874 }, rotY: 0.08 },
    { pos: { x: 20, y: 0, z: 1874 }, rotY: -0.12 },
    { pos: { x: -14, y: 0, z: 1948 }, rotY: 0.32 },
    { pos: { x: 14, y: 0, z: 1948 }, rotY: -0.28 },
    { pos: { x: -48, y: 0, z: 1732 }, rotY: 0.5 },
    { pos: { x: 48, y: 0, z: 1732 }, rotY: -0.45 },
  ];

  // barricade01 minY = +0.001 -> y = groundY - 0.001.
  const barricadeTransforms: InstancedAssetTransform[] = [
    { pos: { x: -16, y: -0.001, z: 1684 }, rotY: 0.08 },
    { pos: { x: 16, y: -0.001, z: 1684 }, rotY: -0.08 },
    { pos: { x: -28, y: -0.001, z: 1702 }, rotY: 0.25 },
    { pos: { x: 28, y: -0.001, z: 1702 }, rotY: -0.25 },
    { pos: { x: -110, y: -0.001, z: 1716 }, rotY: 0.1 },
    { pos: { x: 110, y: -0.001, z: 1716 }, rotY: -0.1 },
    { pos: { x: -132, y: -0.001, z: 1838 }, rotY: Math.PI / 2 },
    { pos: { x: 132, y: -0.001, z: 1838 }, rotY: Math.PI / 2 },
  ];

  // 16 Apennine hamlet houses (house01: 10.0 x 7.25 m, minY = 0) grounded via minCornerY - 0.08.
  const houseCoords: ReadonlyArray<[number, number, number]> = [
    ...farmCenters.flatMap(([x,z]) => [
      [x - 15, z + 7, 0.15], [x + 16, z - 4, -0.2],
    ] as [number, number, number][]),
    [-290, 2195, 0.25], [-306, 2192, 0.3],
    [285, 2210, -0.3], [300, 2204, -0.25],
  ];
  const houseTransforms: InstancedAssetTransform[] = houseCoords.map(([x, z, rotY]) => ({
    pos: { x, y: sampleSlopedFoundationY(x, z, 5.0, 3.63, 0), z },
    rotY,
  }));

  // 6 terraced slope farmhouses (farmhouse: 14.01 x 9.35 m, minY = 0) grounded via minCornerY - 0.08.
  const farmhouseCoords = farmCenters.map(([x,z]) => [x, z, Math.sin(z) * 0.32] as const);
  const farmhouseTransforms: InstancedAssetTransform[] = farmhouseCoords.map(([x, z, rotY]) => ({
    pos: { x, y: sampleSlopedFoundationY(x, z, 7.0, 4.68, 0), z },
    rotY,
  }));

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
      ['flak88', flakTransforms],
      ['barrel01', barrelTransforms],
      ['boxes01', boxesTransforms],
      ['barricade01', barricadeTransforms],
      ['house01', houseTransforms],
      ['farmhouse', farmhouseTransforms],
    ];
    const depotBunkerLoads: Array<Promise<THREE.InstancedMesh | null>> = [];
    for (const [key, list] of loadList) {
      const p = assetLoader.loadInstancedAsset(key, list, instancedRoot, undefined, {
        name: `prologue_${key}`,
        castShadow: true,
        receiveShadow: true,
        frustumCulled: false,
        matteClamp: true,
        onLoaded: (mesh) => applyValleyMist(mesh.material),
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
      hangarSlot.visible = false;
      hangarRuin.visible = true;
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
    hangarSlot.visible = true;
    hangarRuin.visible = false;
    fireMesh.visible = false;
    smokeMesh.visible = false;
    sparkMesh.visible = false;
    for (const [, node] of truckNodes) {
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
    const truck = truckNodes.get(id);
    if (truck) {
      truck.intact.visible = !destroyed;
      truck.wrecked.visible = destroyed;
      if (destroyed) destroyedIds.add(id);
      else destroyedIds.delete(id);
      return true;
    }
    if (PROLOGUE_LAYOUT.flakPositions.some((f) => f.id === id)) {
      if (destroyed) destroyedIds.add(id);
      else destroyedIds.delete(id);
      return true;
    }
    return false;
  };

  const ecologicalCounts: PrologueEcologicalCounts = {
    ...foliage.counts,
    roadSegments,
    hamletHouses: houseTransforms.length,
    slopeFarmhouses: farmhouseTransforms.length,
  };
  group.userData.ecologicalCounts = ecologicalCounts;

  return {
    group,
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
