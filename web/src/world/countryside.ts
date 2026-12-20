import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TARGETS_CONFIG } from '../combat/config.ts';
import { railXAtZ } from '../combat/railPath.ts';
import { getPiaveCenterZ, samplePoValleyHeight } from './poValley.ts';

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function isClearPlacement(x: number, z: number, pad = 28): boolean {
  if (x > -155 - pad && x < 165 + pad && z > -820 - pad && z < 245 + pad) return false;
  if (Math.abs(x - railXAtZ(z)) < 28 + pad * 0.4) return false;
  if (Math.abs(z - getPiaveCenterZ(x)) < 152 + pad * 0.4) return false;
  for (const flak of TARGETS_CONFIG.flakPositions) {
    if (Math.hypot(x - flak.pos.x, z - flak.pos.z) < 34 + pad * 0.4) return false;
  }
  return true;
}

function colorize(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const out = geo.index ? geo.toNonIndexed() : geo.clone();
  geo.dispose();
  out.deleteAttribute('uv');
  out.computeVertexNormals();
  const count = out.attributes.position!.count;
  const col = new THREE.Color(hex);
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    arr[i * 3] = col.r;
    arr[i * 3 + 1] = col.g;
    arr[i * 3 + 2] = col.b;
  }
  out.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return out;
}

function pushBox(
  parts: THREE.BufferGeometry[],
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  ry: number,
  hex: number,
): void {
  const box = new THREE.BoxGeometry(w, h, d);
  if (ry !== 0) box.rotateY(ry);
  box.translate(x, y, z);
  parts.push(colorize(box, hex));
}

function pushRoof(
  parts: THREE.BufferGeometry[],
  w: number,
  h: number,
  d: number,
  x: number,
  baseY: number,
  z: number,
  ry: number,
  hex: number,
): void {
  const cone = new THREE.ConeGeometry(0.76, 1, 4);
  cone.rotateY(Math.PI / 4);
  cone.scale(w * 1.12, h, d * 1.12);
  if (ry !== 0) cone.rotateY(ry);
  cone.translate(x, baseY + h * 0.5, z);
  parts.push(colorize(cone, hex));
}

function mergeStaticMesh(
  parts: THREE.BufferGeometry[],
  name: string,
  castShadow: boolean,
): THREE.Mesh {
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error(`Failed to merge countryside mesh: ${name}`);
  }
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.92,
    metalness: 0.02,
  });
  const mesh = new THREE.Mesh(merged, mat);
  mesh.name = name;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  return mesh;
}

interface CasaleSpot {
  x: number;
  z: number;
  ry: number;
  driveDirX: number;
  driveDirZ: number;
}

const CASALI_SPOTS: ReadonlyArray<CasaleSpot> = [
  { x: -115, z: 360, ry: 0.25, driveDirX: 0.9, driveDirZ: -0.4 },
  { x: 245, z: 460, ry: -0.45, driveDirX: -0.95, driveDirZ: 0.3 },
  { x: -340, z: 710, ry: 0.12, driveDirX: 0.85, driveDirZ: 0.52 },
  { x: 210, z: 890, ry: -0.2, driveDirX: -0.9, driveDirZ: -0.3 },
  { x: -390, z: 1240, ry: 0.5, driveDirX: 0.92, driveDirZ: 0.35 },
  { x: 310, z: 1360, ry: -0.65, driveDirX: -0.88, driveDirZ: 0.46 },
  { x: -355, z: 1690, ry: 0.18, driveDirX: 0.94, driveDirZ: 0.32 },
  { x: 265, z: 1730, ry: -0.35, driveDirX: -0.9, driveDirZ: 0.42 },
  { x: -455, z: 2020, ry: 0.32, driveDirX: 0.35, driveDirZ: 0.93 },
  { x: 455, z: 2715, ry: -0.28, driveDirX: -0.45, driveDirZ: 0.89 },
];

function buildFarmhousesMesh(): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  const stone = 0xb2a895;
  const plaster = 0xdfd5be;
  const plasterWarm = 0xd6cab0;
  const roofA = 0xc46233;
  const roofB = 0xb15027;
  const shutter = 0x4e6e46;
  const hay = 0xc8a446;
  const wallStone = 0x9c9482;

  for (let i = 0; i < CASALI_SPOTS.length; i += 1) {
    const c = CASALI_SPOTS[i]!;
    if (!isClearPlacement(c.x, c.z, 24)) continue;
    const gy = samplePoValleyHeight(c.x, c.z);
    const cos = Math.cos(c.ry);
    const sin = Math.sin(c.ry);
    const localToWorld = (lx: number, lz: number): [number, number] => [
      c.x + lx * cos + lz * sin,
      c.z - lx * sin + lz * cos,
    ];

    // Main 2-story stone & plaster estate house
    const mw = 13.5;
    const mh = 7.4;
    const md = 9.5;
    pushBox(parts, mw + 0.5, 2.2, md + 0.5, c.x, gy + 1.1, c.z, c.ry, stone);
    pushBox(parts, mw, mh - 2.0, md, c.x, gy + 2.2 + (mh - 2.0) * 0.5, c.z, c.ry, i % 2 === 0 ? plaster : plasterWarm);
    pushBox(parts, mw + 0.35, 1.35, md * 0.52, c.x, gy + mh * 0.68, c.z, c.ry, shutter);
    pushRoof(parts, mw, 3.3, md, c.x, gy + mh, c.z, c.ry, roofA);

    // Tall stone chimney
    const [chx, chz] = localToWorld(mw * 0.28, -md * 0.16);
    pushBox(parts, 1.35, 4.4, 1.35, chx, gy + mh + 1.6, chz, c.ry, stone);

    // Lower stone annex
    const [ax, az] = localToWorld(mw * 0.72, 0.8);
    const ay = samplePoValleyHeight(ax, az);
    pushBox(parts, 7.6, 4.6, 7.4, ax, ay + 2.3, az, c.ry, stone);
    pushRoof(parts, 7.6, 2.2, 7.4, ax, ay + 4.6, az, c.ry, roofB);

    // Adjacent timber & stone hay barn with golden hayloft fill
    const [bx, bz] = localToWorld(-11.5, 6.2);
    const by = samplePoValleyHeight(bx, bz);
    pushBox(parts, 9.2, 4.0, 6.8, bx, by + 2.0, bz, c.ry + 0.08, stone);
    pushBox(parts, 7.8, 1.4, 5.4, bx, by + 4.3, bz, c.ry + 0.08, hay);
    pushRoof(parts, 9.4, 2.5, 7.0, bx, by + 4.9, bz, c.ry + 0.08, roofB);

    // Dry-stone yard walls framing the farmhouse court
    const [wx1, wz1] = localToWorld(0, -10.5);
    pushBox(parts, 22, 1.25, 0.85, wx1, samplePoValleyHeight(wx1, wz1) + 0.62, wz1, c.ry, wallStone);
    const [wx2, wz2] = localToWorld(-14.5, -2.0);
    pushBox(parts, 0.85, 1.25, 16, wx2, samplePoValleyHeight(wx2, wz2) + 0.62, wz2, c.ry, wallStone);
  }

  return mergeStaticMesh(parts, 'countryside_farmhouses', true);
}

function buildFloraVineyardsAndBanksMesh(): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  const rand = seededRand(19441122);

  const cypressFoliage = 0x3a4d32;
  const trunkWood = 0x5c4028;
  const hedgerowCol = 0x46502d;
  const soilDark = 0x5d4a34;
  const vinePalette = [0x6e7b4a, 0x8a8d4c, 0xa6863e] as const;
  const poplarPalette = [0xcc5500, 0xc27a24, 0x9b5218] as const;
  const rockPalette = [0x7c786e, 0x8d887d, 0x6b685f] as const;
  const reedCol = 0x596b3a;

  const pushReedTuft = (x: number, y: number, z: number, height: number, rotY: number) => {
    for (let b = 0; b < 3; b += 1) {
      const a = rotY + (b * Math.PI * 2) / 3;
      const bladeH = height * (0.86 + (b % 2) * 0.18);
      const blade = new THREE.ConeGeometry(0.16, bladeH, 3);
      blade.translate(0, bladeH * 0.5, 0);
      blade.rotateZ(0.24);
      blade.rotateY(a);
      blade.translate(x + Math.cos(a) * 0.14, y, z + Math.sin(a) * 0.14);
      parts.push(colorize(blade, reedCol));
    }
  };

  const addCypress = (x: number, z: number, scale: number) => {
    const gy = samplePoValleyHeight(x, z);
    const trunk = new THREE.CylinderGeometry(0.24 * scale, 0.38 * scale, 3.2 * scale, 5);
    trunk.translate(x, gy + 1.6 * scale, z);
    parts.push(colorize(trunk, trunkWood));
    const cone = new THREE.ConeGeometry(1.75 * scale, 12.2 * scale, 6);
    cone.translate(x, gy + 7.4 * scale, z);
    parts.push(colorize(cone, cypressFoliage));
  };

  // 1) Cypress windbreak avenues along farmhouse driveways & road turns
  for (const c of CASALI_SPOTS) {
    const dirLen = Math.hypot(c.driveDirX, c.driveDirZ) || 1;
    const dx = c.driveDirX / dirLen;
    const dz = c.driveDirZ / dirLen;
    const px = -dz;
    const pz = dx;
    for (let k = 0; k < 6; k += 1) {
      const dist = 16 + k * 11.5;
      for (const side of [-5.5, 5.5]) {
        const tx = c.x + dx * dist + px * side;
        const tz = c.z + dz * dist + pz * side;
        if (!isClearPlacement(tx, tz, 14)) continue;
        addCypress(tx, tz, 0.85 + rand() * 0.3);
      }
    }
  }

  // Roadside cypress rows lining key valley approach road segments & Piave villages
  const roadAvenues: Array<[number, number, number, number, number]> = [
    [-65, 290, -145, 530, 8],
    [-195, 620, -225, 860, 8],
    [-250, 1080, -255, 1340, 8],
    [-245, 1440, -230, 1710, 8],
    [-205, 1820, -175, 2060, 7],
    [-420, 2115, -240, 2140, 7],
    [135, 2810, 240, 2775, 7],
    [325, 2765, 510, 2815, 7],
    [-455, 2675, -265, 2650, 7],
  ];
  for (const [x0, z0, x1, z1, count] of roadAvenues) {
    for (let i = 0; i < count; i += 1) {
      const t = i / Math.max(1, count - 1);
      const tx = THREE.MathUtils.lerp(x0, x1, t);
      const tz = THREE.MathUtils.lerp(z0, z1, t);
      if (!isClearPlacement(tx, tz, 14)) continue;
      addCypress(tx, tz, 0.9 + rand() * 0.25);
    }
  }

  // 2) Low hedgerow bands dividing Po Valley agricultural parcels
  const hedgerows: Array<[number, number, number, number]> = [
    [-270, 440, 75, 0.12],
    [195, 640, 88, -0.18],
    [-310, 1060, 82, 0.22],
    [225, 1120, 76, -0.08],
    [-110, 1420, 92, 0.05],
    [325, 1560, 84, -0.25],
    [-315, 1840, 78, 0.16],
    [195, 1890, 74, -0.12],
    [390, 2660, 72, 0.2],
    [-290, 2680, 80, -0.15],
  ];
  for (const [hx, hz, len, ry] of hedgerows) {
    if (!isClearPlacement(hx, hz, 22)) continue;
    const segs = 3;
    const segLen = len / segs;
    const cos = Math.cos(ry);
    const sin = Math.sin(ry);
    for (let s = 0; s < segs; s += 1) {
      const offset = (s - (segs - 1) * 0.5) * segLen;
      const sx = hx + offset * cos;
      const sz = hz - offset * sin;
      if (!isClearPlacement(sx, sz, 12)) continue;
      const gy = samplePoValleyHeight(sx, sz);
      pushBox(parts, segLen * 0.94, 1.85, 2.3, sx, gy + 0.9, sz, ry, hedgerowCol);
    }
  }

  // 3) 4 Vineyard plots (dark soil bed + parallel olive/gold vine row strips)
  const vineyards: Array<{ x: number; z: number; ry: number; rows: number; len: number }> = [
    { x: -345, z: 880, ry: 0.18, rows: 10, len: 64 },
    { x: 255, z: 1120, ry: -0.24, rows: 11, len: 72 },
    { x: -315, z: 1935, ry: 0.1, rows: 10, len: 68 },
    { x: 405, z: 2870, ry: -0.16, rows: 10, len: 66 },
  ];
  for (let v = 0; v < vineyards.length; v += 1) {
    const plot = vineyards[v]!;
    if (!isClearPlacement(plot.x, plot.z, 26)) continue;
    const spacing = 4.6;
    const totalW = plot.rows * spacing;
    const gy = samplePoValleyHeight(plot.x, plot.z);
    pushBox(parts, totalW + 4, 0.25, plot.len + 4, plot.x, gy + 0.12, plot.z, plot.ry, soilDark);
    const cos = Math.cos(plot.ry);
    const sin = Math.sin(plot.ry);
    for (let r = 0; r < plot.rows; r += 1) {
      const lx = (r - (plot.rows - 1) * 0.5) * spacing;
      const rx = plot.x + lx * cos;
      const rz = plot.z - lx * sin;
      const ryHeight = samplePoValleyHeight(rx, rz);
      const col = vinePalette[(v + r) % vinePalette.length]!;
      pushBox(parts, 1.25, 1.45, plot.len, rx, ryHeight + 0.72, rz, plot.ry, col);
    }
  }

  // 4) Piave riverbank golden poplars, cypresses, cobble boulders, and shoreline reed tufts
  for (let x = -1180; x <= 1280; x += 52) {
    if (Math.abs(x - 80) < 68) continue;
    const centerZ = getPiaveCenterZ(x);
    for (const bankSign of [-1, 1]) {
      const jitterX = x + (rand() - 0.5) * 24;
      // Cobble boulders along water edge
      const rockZ = centerZ + bankSign * (108 + rand() * 22);
      const rockR = 1.2 + rand() * 1.6;
      const rock = new THREE.DodecahedronGeometry(rockR, 0);
      rock.scale(1.3, 0.55, 1.05);
      rock.rotateY(rand() * Math.PI);
      rock.translate(jitterX, 0.28 + rockR * 0.22, rockZ);
      parts.push(colorize(rock, rockPalette[Math.floor(rand() * rockPalette.length)]!));

      // Small crossed low-poly reed tufts tucked strictly along the wet shingle shoreline
      const tuftCount = 2 + (rand() < 0.45 ? 1 : 0);
      for (let t = 0; t < tuftCount; t += 1) {
        const rx = jitterX + (rand() - 0.5) * 14;
        const rz = centerZ + bankSign * (104 + rand() * 12);
        pushReedTuft(rx, 0.26, rz, 1.1 + rand() * 0.5, rand() * Math.PI * 2);
      }

      // Denser autumn poplars and riverside cypress accents along upper riverbank berm
      if (rand() < 0.84) {
        const px = jitterX + (rand() - 0.5) * 18;
        const pz = centerZ + bankSign * (146 + rand() * 28);
        if (Math.abs(px - railXAtZ(pz)) < 32) continue;
        if (rand() < 0.26) {
          addCypress(px, pz, 0.88 + rand() * 0.34);
        } else {
          const py = samplePoValleyHeight(px, pz);
          const s = 0.95 + rand() * 0.58;
          const trunk = new THREE.CylinderGeometry(0.28 * s, 0.45 * s, 4.0 * s, 5);
          trunk.translate(px, py + 2.0 * s, pz);
          parts.push(colorize(trunk, trunkWood));
          const crown = new THREE.IcosahedronGeometry(3.0 * s, 0);
          crown.scale(1.0, 1.35, 1.0);
          crown.rotateY(rand() * Math.PI);
          crown.translate(px, py + 6.2 * s, pz);
          parts.push(colorize(crown, poplarPalette[Math.floor(rand() * poplarPalette.length)]!));
        }
      }
    }
  }

  return mergeStaticMesh(parts, 'countryside_flora_vineyards', false);
}

function appendParkedTruck(
  parts: THREE.BufferGeometry[],
  x: number,
  z: number,
  ry: number,
): void {
  const gy = samplePoValleyHeight(x, z);
  const cos = Math.cos(ry);
  const sin = Math.sin(ry);
  const at = (lx: number, ly: number, lz: number): [number, number, number] => [
    x + lx * cos + lz * sin,
    gy + ly,
    z - lx * sin + lz * cos,
  ];
  const olive = 0x4f5540;
  const canvas = 0x7b725e;
  const black = 0x1e2022;
  const glass = 0x2b3842;

  const [cx, cy, cz] = at(0, 1.35, -2.4);
  pushBox(parts, 2.3, 1.7, 2.0, cx, cy, cz, ry, olive);
  const [hx, hy, hz] = at(0, 1.0, -3.8);
  pushBox(parts, 2.0, 1.0, 1.2, hx, hy, hz, ry, olive);
  const [wx, wy, wz] = at(0, 1.8, -3.42);
  pushBox(parts, 2.0, 0.55, 0.14, wx, wy, wz, ry, glass);
  const [bx, by, bz] = at(0, 1.0, 0.9);
  pushBox(parts, 2.5, 0.35, 4.6, bx, by, bz, ry, olive);
  const [tx, ty, tz] = at(0, 1.95, 0.9);
  pushBox(parts, 2.4, 1.7, 4.3, tx, ty, tz, ry, canvas);
  for (const lz of [-3.0, 0.3, 2.4]) {
    for (const side of [-1.15, 1.15]) {
      const [ux, uy, uz] = at(side, 0.58, lz);
      pushBox(parts, 0.42, 1.12, 1.12, ux, uy, uz, ry, black);
    }
  }
}

function appendStaffCar(
  parts: THREE.BufferGeometry[],
  x: number,
  z: number,
  ry: number,
): void {
  const gy = samplePoValleyHeight(x, z);
  const cos = Math.cos(ry);
  const sin = Math.sin(ry);
  const at = (lx: number, ly: number, lz: number): [number, number, number] => [
    x + lx * cos + lz * sin,
    gy + ly,
    z - lx * sin + lz * cos,
  ];
  const feldgrau = 0x3d4347;
  const roofDark = 0x2b2f32;
  const black = 0x1a1c1e;

  const [bx, by, bz] = at(0, 0.85, 0);
  pushBox(parts, 1.85, 0.85, 4.5, bx, by, bz, ry, feldgrau);
  const [cx, cy, cz] = at(0, 1.55, 0.3);
  pushBox(parts, 1.65, 0.72, 2.1, cx, cy, cz, ry, roofDark);
  for (const lz of [-1.45, 1.45]) {
    for (const side of [-0.9, 0.9]) {
      const [ux, uy, uz] = at(side, 0.42, lz);
      pushBox(parts, 0.34, 0.84, 0.84, ux, uy, uz, ry, black);
    }
  }
}

function buildRoadPropsMesh(): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  const crateWood = 0x9b7448;
  const crateDark = 0x7a5934;
  const barrelSteel = 0x484d52;

  // 6 parked/staged supply trucks along valley roads & north depot road
  const parkedTrucks: Array<[number, number, number]> = [
    [-148, 555, 0.28],
    [-222, 915, -0.14],
    [-230, 1720, 0.12],
    [-120, 2135, 1.45],
    [188, 2772, 1.25],
    [455, 2805, 1.38],
  ];
  for (const [tx, tz, ry] of parkedTrucks) {
    if (!isClearPlacement(tx, tz, 12)) continue;
    appendParkedTruck(parts, tx, tz, ry);
    // Wooden crates & fuel barrels beside staged trucks
    const gy = samplePoValleyHeight(tx + 4.2, tz + 1.5);
    pushBox(parts, 1.7, 1.4, 1.7, tx + 4.2, gy + 0.7, tz + 1.5, ry + 0.2, crateWood);
    pushBox(parts, 1.3, 1.1, 1.3, tx + 5.9, gy + 0.55, tz + 2.2, ry - 0.15, crateDark);
    const barrel = new THREE.CylinderGeometry(0.42, 0.42, 1.15, 7);
    barrel.translate(tx + 4.6, gy + 0.58, tz + 3.4);
    parts.push(colorize(barrel, barrelSteel));
  }

  // 2 staff cars parked along access tracks near the south and north Flak sites
  const staffCars: Array<[number, number, number]> = [
    [-58, 2175, 0.85],
    [262, 2728, -0.55],
  ];
  for (const [sx, sz, ry] of staffCars) {
    if (!isClearPlacement(sx, sz, 10)) continue;
    appendStaffCar(parts, sx, sz, ry);
  }

  return mergeStaticMesh(parts, 'countryside_road_props', true);
}

export function createCountryside(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'po_valley_countryside';
  group.add(buildFarmhousesMesh());
  group.add(buildFloraVineyardsAndBanksMesh());
  group.add(buildRoadPropsMesh());
  return group;
}
