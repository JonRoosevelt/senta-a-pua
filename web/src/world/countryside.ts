import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { crossingMaterial, projectStone } from './crossings.ts';
import { TARGETS_CONFIG } from '../combat/config.ts';
import { railXAtZ } from '../combat/railPath.ts';
import {
  convoyZAtX,
  distanceToDirtRoads,
  distanceToSeedRoads,
  ROGGIA_EAST,
  ROGGIA_WEST,
  getPiaveCenterZ,
  sampleGroundedY,
  samplePoValleyHeight,
  samplePoValleyVisualY,
  type WorldPropPlacements,
} from './poValley.ts';
import { sampleTruckPose } from './poValleyHeight.ts';
import { applyValleyMist } from './valleyMist.ts';
import {
  FARM_PONDS,
  getCanaleEstWaypoints,
  getRoggiaOvestWaypoints,
  isNearSecondaryWater,
  sampleTributarySpline,
} from './waterways.ts';

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function isClearPlacement(x: number, z: number, pad = 28): boolean {
  if (x > -170 - pad && x < 180 + pad && z > -830 - pad && z < 250 + pad) return false;
  if (Math.abs(x - railXAtZ(z)) < 28 + pad * 0.4) return false;
  if (Math.abs(z - getPiaveCenterZ(x)) < 152 + pad * 0.4) return false;
  if (Math.abs(x - 585) < 48 + pad * 0.4 && Math.abs(z - 3015) < 175 + pad * 0.4) return false;
  for (const flak of TARGETS_CONFIG.flakPositions) {
    if (Math.hypot(x - flak.pos.x, z - flak.pos.z) < 34 + pad * 0.4) return false;
  }
  if (isNearSecondaryWater(x, z, getPiaveCenterZ, Math.max(8, pad * 0.45))) return false;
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
  applyValleyMist(mat);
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

function placeFarmhouses(placements: WorldPropPlacements): void {
  for (const [i, c] of CASALI_SPOTS.entries()) {
    if (!isClearPlacement(c.x, c.z, 24)) continue;
    const scale = 0.94 + (i % 4) * 0.045;
    placements.farmhouse.push({
      pos: { x: c.x, y: sampleGroundedY(c.x, c.z, 5.8 * scale, 0.22), z: c.z },
      rotY: c.ry,
      scale,
    });
  }
  const hillsideChapels: Array<[number, number, number]> = [
    [-720, 1340, 0.35],
    [780, 1280, -0.45],
  ];
  for (const [cx, cz, ry] of hillsideChapels) {
    if (!isClearPlacement(cx, cz, 18)) continue;
    placements.church01.push({
      pos: { x: cx, y: sampleGroundedY(cx, cz, 5.2, 0.24), z: cz },
      rotY: ry,
      scale: 1.0,
    });
  }
}

function buildFloraVineyardsAndBanksMesh(placements?: WorldPropPlacements): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  const rand = seededRand(19441122);

  const trunkWood = 0x5c4028;
  const pineTrunk = 0x4b3624;
  const pinePalette = [0x2a3e2f, 0x243629, 0x324735] as const;
  const hedgerowCol = 0x4d5932;
  const scrubPalette = [0x6a6f3b, 0x856b3e, 0x566134] as const;
  const soilDark = 0x5d4a34;
  const vinePalette = [0x6a6f3b, 0x856b3e, 0x767a3f] as const;
  const poplarPalette = [0x5e7342, 0x9e8b4b, 0x768247] as const;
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

  // 2-tier stacked conifer pine (r1=3.2 m, r2=2.2 m, 35% overlap) for Montello, Spurs & Conegliano hillsides.
  const pushHillsidePine = (x: number, z: number, scale: number) => {
    const gy = samplePoValleyVisualY(x, z);
    const trunkH = 3.4 * scale;
    const trunk = new THREE.CylinderGeometry(0.28 * scale, 0.44 * scale, trunkH, 5, 1, true);
    trunk.translate(x, gy + trunkH * 0.5 - 0.35, z);
    parts.push(colorize(trunk, pineTrunk));

    const colLower = pinePalette[Math.floor(rand() * pinePalette.length)]!;
    const colUpper = pinePalette[Math.floor(rand() * pinePalette.length)]!;
    const yaw = rand() * Math.PI * 2;

    const lowerH = 6.8 * scale;
    const lowerCone = new THREE.ConeGeometry(3.2 * scale, lowerH, 5);
    lowerCone.rotateY(yaw);
    lowerCone.translate(x, gy + 2.6 * scale + lowerH * 0.5, z);
    parts.push(colorize(lowerCone, colLower));

    const upperH = 5.6 * scale;
    const upperCone = new THREE.ConeGeometry(2.2 * scale, upperH, 5);
    upperCone.rotateY(yaw + 0.52);
    upperCone.translate(x, gy + 6.9 * scale + upperH * 0.5, z);
    parts.push(colorize(upperCone, colUpper));
  };

  // 1) Dense hillside conifer pine forests on Montello, East Colline Spurs, Conegliano Foothills & South Folds.
  const pineZones: Array<{
    xMin: number;
    xMax: number;
    zMin: number;
    zMax: number;
    clusters: number;
    minH: number;
  }> = [
    { xMin: -1700, xMax: -520, zMin: 600, zMax: 2080, clusters: 46, minH: 18 },
    { xMin: 560, xMax: 1660, zMin: 520, zMax: 2060, clusters: 34, minH: 18 },
    { xMin: -1640, xMax: 1640, zMin: 2840, zMax: 3880, clusters: 58, minH: 20 },
    { xMin: -1580, xMax: -440, zMin: -1240, zMax: -360, clusters: 14, minH: 8 },
    { xMin: 440, xMax: 1580, zMin: -1240, zMax: -360, clusters: 14, minH: 8 },
  ];
  for (const zone of pineZones) {
    for (let c = 0; c < zone.clusters; c += 1) {
      const cx = zone.xMin + rand() * (zone.xMax - zone.xMin);
      const cz = zone.zMin + rand() * (zone.zMax - zone.zMin);
      if (samplePoValleyHeight(cx, cz) < zone.minH) continue;
      if (!isClearPlacement(cx, cz, 16) || distanceToDirtRoads(cx, cz) < 5) continue;
      const count = 3 + Math.floor(rand() * 4);
      for (let i = 0; i < count; i += 1) {
        const px = cx + (rand() - 0.5) * 62;
        const pz = cz + (rand() - 0.5) * 62;
        if (samplePoValleyHeight(px, pz) < zone.minH - 2) continue;
        if (!isClearPlacement(px, pz, 12) || distanceToDirtRoads(px, pz) < 4.5) continue;
        pushHillsidePine(px, pz, 0.78 + rand() * 0.3);
      }
    }
  }

  // 2) Ground-stepped brush hedgerows & 2-node low scrub along valley & foothill parcel seams.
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
    [-640, 1140, 74, 0.28],
    [680, 1340, 76, -0.2],
  ];
  for (const [hx, hz, len, ry] of hedgerows) {
    if (!isClearPlacement(hx, hz, 18)) continue;
    const segs = 4;
    const segLen = len / segs;
    const cos = Math.cos(ry);
    const sin = Math.sin(ry);
    for (let s = 0; s < segs; s += 1) {
      const offset = (s - (segs - 1) * 0.5) * segLen;
      const sx = hx + offset * cos;
      const sz = hz - offset * sin;
      if (!isClearPlacement(sx, sz, 10)) continue;
      const gy = samplePoValleyVisualY(sx, sz);
      pushBox(parts, segLen * 0.92, 1.85, 2.3, sx, gy + 0.72, sz, ry, hedgerowCol);

      // 2-node low scrub polyhedra accenting each hedgerow seam.
      const scrubCol = scrubPalette[Math.floor(rand() * scrubPalette.length)]!;
      const scrubA = new THREE.DodecahedronGeometry(1.15 + rand() * 0.45, 0);
      scrubA.scale(1.2, 0.95, 1.1);
      scrubA.translate(sx + (rand() - 0.5) * 3.5, gy + 1.05, sz + (rand() - 0.5) * 3.5);
      parts.push(colorize(scrubA, scrubCol));
      const scrubB = new THREE.ConeGeometry(1.1, 1.85 + rand() * 0.45, 5);
      scrubB.translate(sx - sin * 2.2, gy + 0.9, sz - cos * 2.2);
      parts.push(colorize(scrubB, scrubPalette[(s + 1) % scrubPalette.length]!));
    }
  }

  // 3) Valley & terraced hillside vineyard plots (ground-stepped strips hugging Montello & Conegliano slopes).
  const vineyards: Array<{ x: number; z: number; ry: number; rows: number; len: number }> = [
    { x: -345, z: 880, ry: 0.18, rows: 9, len: 62 },
    { x: 255, z: 1120, ry: -0.24, rows: 10, len: 68 },
    { x: -315, z: 1935, ry: 0.1, rows: 9, len: 64 },
    { x: 405, z: 2870, ry: -0.16, rows: 9, len: 62 },
    // Terraced hillside plots per Wave 10 spec
    { x: -760, z: 1480, ry: 0.34, rows: 9, len: 64 },
    { x: 740, z: 1680, ry: -0.28, rows: 9, len: 66 },
    { x: -520, z: 3260, ry: 0.14, rows: 9, len: 62 },
    { x: 440, z: 3380, ry: -0.2, rows: 9, len: 62 },
  ];
  for (let v = 0; v < vineyards.length; v += 1) {
    const plot = vineyards[v]!;
    if (!isClearPlacement(plot.x, plot.z, 22)) continue;
    const spacing = 4.6;
    const cos = Math.cos(plot.ry);
    const sin = Math.sin(plot.ry);
    const subSegs = 3;
    const subLen = plot.len / subSegs;
    for (let r = 0; r < plot.rows; r += 1) {
      const lx = (r - (plot.rows - 1) * 0.5) * spacing;
      const col = vinePalette[(v + r) % vinePalette.length]!;
      for (let s = 0; s < subSegs; s += 1) {
        const lz = (s - (subSegs - 1) * 0.5) * subLen;
        const rx = plot.x + lx * cos + lz * sin;
        const rz = plot.z - lx * sin + lz * cos;
        if (!isClearPlacement(rx, rz, 8) || distanceToDirtRoads(rx, rz) < Math.hypot(subLen * 0.51, 1.3)) continue;
        const ryHeight = samplePoValleyVisualY(rx, rz);
        pushBox(parts, 2.6, 0.55, subLen * 1.02, rx, ryHeight - 0.08, rz, plot.ry, soilDark);
        pushBox(parts, 1.25, 1.45, subLen * 0.94, rx, ryHeight + 0.68, rz, plot.ry, col);
      }
    }
  }

  // 4) Dense pond & meandering tributary reeds (#596B3A) + continuous bank alder/willow bushes.
  const alderPalette = [0x465832, 0x556436, 0x3f502d] as const;
  for (const pond of FARM_PONDS) {
    const cos = Math.cos(pond.ry);
    const sin = Math.sin(pond.ry);
    const count = 20;
    for (let i = 0; i < count; i += 1) {
      const a = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.25;
      const rMul = 0.96 + rand() * 0.16;
      const lx = Math.cos(a) * pond.rx * rMul;
      const lz = Math.sin(a) * pond.rz * rMul;
      const rx = pond.cx + lx * cos - lz * sin;
      const rz = pond.cz + lx * sin + lz * cos;
      const ry = samplePoValleyVisualY(rx, rz, true);
      pushReedTuft(rx, ry + 0.04, rz, 0.95 + rand() * 0.45, rand() * Math.PI * 2);
      if (rand() < 0.72 && distanceToDirtRoads(rx, rz) > 4.0) {
        const br = 1.15 + rand() * 0.5;
        const bush = new THREE.DodecahedronGeometry(br, 0);
        bush.scale(1.2, 0.85, 1.15);
        bush.rotateY(rand() * Math.PI);
        bush.translate(rx + Math.cos(a) * 1.9, ry + br * 0.58, rz + Math.sin(a) * 1.9);
        parts.push(colorize(bush, alderPalette[i % alderPalette.length]!));
      }
    }
  }

  const creekLines = [
    sampleTributarySpline(getRoggiaOvestWaypoints(getPiaveCenterZ), 10),
    sampleTributarySpline(getCanaleEstWaypoints(getPiaveCenterZ), 10),
  ];
  for (const samples of creekLines) {
    for (let i = 1; i < samples.length - 1; i += 1) {
      const s = samples[i]!;
      for (const side of [-1, 1]) {
        if (rand() < 0.92) {
          const offset = s.halfWidth + 0.6 + rand() * 1.8;
          const rx = s.x + s.nx * offset * side;
          const rz = s.z + s.nz * offset * side;
          const ry = samplePoValleyVisualY(rx, rz, true);
          pushReedTuft(rx, ry + 0.03, rz, 0.95 + rand() * 0.5, rand() * Math.PI * 2);
          if (rand() < 0.65) {
            pushReedTuft(
              rx + (rand() - 0.5) * 2.4,
              ry + 0.03,
              rz + (rand() - 0.5) * 2.4,
              0.85 + rand() * 0.45,
              rand() * Math.PI * 2,
            );
          }
        }
        if (rand() < 0.82) {
          const bOff = s.halfWidth + 1.5 + rand() * 2.5;
          const bx = s.x + s.nx * bOff * side;
          const bz = s.z + s.nz * bOff * side;
          if (distanceToSeedRoads(bx, bz) > 3.2 && Math.abs(bx - railXAtZ(bz)) > 16) {
            const br = 1.1 + rand() * 0.55;
            const by = samplePoValleyVisualY(bx, bz, true);
            const alder = new THREE.DodecahedronGeometry(br, 0);
            alder.scale(1.22, 0.82 + rand() * 0.22, 1.15);
            alder.rotateY(rand() * Math.PI);
            alder.translate(bx, by + br * 0.56, bz);
            const color = alderPalette[Math.floor(rand() * alderPalette.length)]!;
            if (Math.abs(bz - convoyZAtX(bx)) < 13) alder.dispose();
            else parts.push(colorize(alder, color));
          }
        }
      }
    }
  }

  // 4b) Pillar 1: Kitchen gardens (orti) & lush perimeter foundation shrubs around EVERY village/farmhouse building.
  const ortoSoil = 0x4e3b27;
  const ortoLeaf = 0x49522b;
  const shrubCols = [0x46502d, 0x5b6b46, 0x4e5e35] as const;
  const homesteads: Array<{
    x: number;
    z: number;
    ry: number;
    rx: number;
    rz: number;
    hasOrto: boolean;
  }> = [];
  for (const c of CASALI_SPOTS) {
    if (isClearPlacement(c.x, c.z, 24)) {
      homesteads.push({ x: c.x, z: c.z, ry: c.ry, rx: 7.4, rz: 5.2, hasOrto: true });
    }
  }
  if (placements) {
    const pushHost = (
      list: ReadonlyArray<{ pos: { x: number; z: number }; rotY: number; scale?: number | { x: number } }>,
      rx: number,
      rz: number,
      hasOrto: boolean,
    ) => {
      for (const h of list) {
        if (Math.abs(h.pos.x) < 62 && h.pos.z > -760 && h.pos.z < 140) continue;
        const sc = typeof h.scale === 'number' ? h.scale : (h.scale?.x ?? 1);
        homesteads.push({ x: h.pos.x, z: h.pos.z, ry: h.rotY, rx: rx * sc, rz: rz * sc, hasOrto });
      }
    };
    pushHost(placements.house01, 5.2, 4.0, true);
    pushHost(placements.village_building, 5.5, 5.6, true);
    pushHost(placements.church, 5.6, 6.6, false);
    pushHost(placements.church01, 6.0, 5.2, false);
  }
  for (const home of homesteads) {
    const cos = Math.cos(home.ry);
    const sin = Math.sin(home.ry);
    if (home.hasOrto) {
      const gx = home.x + sin * (home.rz + 4.4);
      const gz = home.z + cos * (home.rz + 4.4);
      if (
        distanceToSeedRoads(gx, gz) > 2.2 &&
        !isNearSecondaryWater(gx, gz, getPiaveCenterZ, 5) &&
        Math.abs(gz - getPiaveCenterZ(gx)) > 156
      ) {
        const gy = samplePoValleyVisualY(gx, gz);
        pushBox(parts, 5.5, 0.16, 4.0, gx, gy + 0.08, gz, home.ry, ortoSoil);
        for (const rowOff of [-1.15, 0, 1.15]) {
          const lx = gx + sin * rowOff;
          const lz = gz + cos * rowOff;
          pushBox(parts, 4.8, 0.58, 0.54, lx, gy + 0.36, lz, home.ry, ortoLeaf);
        }
      }
    }
    const shrubCount = 4 + (rand() < 0.5 ? 1 : 0);
    for (let k = 0; k < shrubCount; k += 1) {
      const a = (k / shrubCount) * Math.PI * 2 + (rand() - 0.5) * 0.55;
      const sx = home.x + Math.cos(a) * (home.rx + 1.2 + rand() * 1.5);
      const sz = home.z + Math.sin(a) * (home.rz + 1.2 + rand() * 1.5);
      if (distanceToSeedRoads(sx, sz) < 1.8) continue;
      const sy = samplePoValleyVisualY(sx, sz);
      const r = 1.0 + rand() * 0.55;
      const shrub = new THREE.DodecahedronGeometry(r, 0);
      shrub.scale(1.15, 0.85 + rand() * 0.25, 1.08);
      shrub.rotateY(rand() * Math.PI);
      shrub.translate(sx, sy + r * 0.62, sz);
      parts.push(colorize(shrub, shrubCols[k % shrubCols.length]!));
    }
  }

  // 5) Piave riverbank upright poplars/willows, cobble boulders, and shoreline reed tufts.
  for (let x = -1180; x <= 1280; x += 52) {
    if (Math.abs(x - 80) < 68) continue;
    const centerZ = getPiaveCenterZ(x);
    for (const bankSign of [-1, 1]) {
      const jitterX = x + (rand() - 0.5) * 24;
      const rockZ = centerZ + bankSign * (108 + rand() * 22);
      const rockR = 1.2 + rand() * 1.6;
      const rock = new THREE.DodecahedronGeometry(rockR, 0);
      rock.scale(1.3, 0.55, 1.05);
      rock.rotateY(rand() * Math.PI);
      rock.translate(jitterX, 0.28 + rockR * 0.22, rockZ);
      parts.push(colorize(rock, rockPalette[Math.floor(rand() * rockPalette.length)]!));

      const tuftCount = 2 + (rand() < 0.45 ? 1 : 0);
      for (let t = 0; t < tuftCount; t += 1) {
        const rx = jitterX + (rand() - 0.5) * 14;
        const rz = centerZ + bankSign * (104 + rand() * 12);
        pushReedTuft(rx, 0.26, rz, 1.0 + rand() * 0.45, rand() * Math.PI * 2);
      }

      if (rand() < 0.72) {
        const px = jitterX + (rand() - 0.5) * 18;
        const pz = centerZ + bankSign * (146 + rand() * 28);
        if (Math.abs(px - railXAtZ(pz)) < 32) continue;
        if (isNearSecondaryWater(px, pz, getPiaveCenterZ, 6)) continue;
        const py = samplePoValleyVisualY(px, pz);
        const s = 0.66 + rand() * 0.24;
        const trunk = new THREE.CylinderGeometry(0.26 * s, 0.42 * s, 3.6 * s, 5, 1, true);
        trunk.translate(px, py + 1.6 * s, pz);
        parts.push(colorize(trunk, trunkWood));
        const crown = new THREE.IcosahedronGeometry(2.8 * s, 0);
        crown.scale(0.85, 1.55, 0.85);
        crown.rotateY(rand() * Math.PI);
        crown.translate(px, py + 5.8 * s, pz);
        parts.push(colorize(crown, poplarPalette[Math.floor(rand() * poplarPalette.length)]!));
      }
    }
  }

  return mergeStaticMesh(parts, 'countryside_flora_vineyards', false);
}

function appendStaffCar(
  parts: THREE.BufferGeometry[],
  x: number,
  z: number,
  ry: number,
): void {
  const gy = samplePoValleyVisualY(x, z);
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

function appendRoggiaCrossing(parts: THREE.BufferGeometry[]) {
  // The cut extends well past the water. Flare the earth approaches into the carved banks.
  const section = (west: number, east: number, width: number, offset: number, top: number, depth: number, color: number) => {
    const box = new THREE.BoxGeometry(east - west, 1, width, Math.ceil((east - west) / 5), 1, 4);
    const pos = box.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) + (east + west) / 2;
      const bottom = pos.getY(i) < 0;
      const footing = bottom && !depth;
      const z = convoyZAtX(x) + offset + pos.getZ(i) * (footing ? 1.28 : 1);
      const y = footing ? samplePoValleyVisualY(x, z, true) - 0.2
        : samplePoValleyVisualY(x, z) + top - (bottom ? depth : 0);
      pos.setXYZ(i, x, y, z);
    }
    parts.push(colorize(box, color));
  };
  const stone = 0x726958;
  section(ROGGIA_WEST[0], -384, 18, 0, 0.015, 0, 0x8a6e4e);
  section(-344, ROGGIA_EAST[0], 18, 0, 0.015, 0, 0x8a6e4e);
  section(-384, -344, 18, 0, 0.015, 0.33, 0x786449);
  const walls = parts.length;
  for (const side of [-1, 1]) section(-384, -344, 0.42, side * 8.78, 0.35, 0.42, stone);
  for (const x of [-379, -369, -359, -349]) section(x - 0.48, x + 0.48, 17, 0, -0.24, 0, stone);
  return walls;
}

function buildRoadPropsMesh(placements?: WorldPropPlacements): THREE.Mesh {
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
  let propIdx = 0;
  for (const [tx, tz, ry] of parkedTrucks) {
    if (!isClearPlacement(tx, tz, 12)) continue;
    if (placements) {
      const x = tx - 0.6 * Math.sin(ry);
      const z = tz - 0.6 * Math.cos(ry);
      const { y, pitch, roll } = sampleTruckPose(x, z, ry);
      const pos = new THREE.Vector3(0, 0, 0.6).applyEuler(new THREE.Euler(pitch, ry, roll, 'YXZ'));
      pos.add(new THREE.Vector3(x, y, z));
      placements['piave-truck'].push({ pos, rotY: ry, pitch, roll });
      if (propIdx < 5) {
        const cx = tx + 4.4;
        const cz = tz + 1.6;
        placements.boxes01.push({
          pos: { x: cx, y: sampleGroundedY(cx, cz, 1.2, 0.04), z: cz },
          rotY: ry + 0.2,
          scale: 1.0,
        });
        const bx = tx + 4.8;
        const bz = tz + 3.6;
        placements.barrel01.push({
          pos: { x: bx, y: sampleGroundedY(bx, bz, 1.0, 0.04), z: bz },
          rotY: ry - 0.3,
          scale: 0.95,
        });
      }
      propIdx += 1;
    } else {
      const gy = samplePoValleyVisualY(tx + 4.2, tz + 1.5);
      pushBox(parts, 1.7, 1.4, 1.7, tx + 4.2, gy + 0.7, tz + 1.5, ry + 0.2, crateWood);
      pushBox(parts, 1.3, 1.1, 1.3, tx + 5.9, gy + 0.55, tz + 2.2, ry - 0.15, crateDark);
      const barrel = new THREE.CylinderGeometry(0.42, 0.42, 1.15, 7);
      barrel.translate(tx + 4.6, gy + 0.58, tz + 3.4);
      parts.push(colorize(barrel, barrelSteel));
    }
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

  const road = parts.length;
  const walls = appendRoggiaCrossing(parts);
  const start = (end: number) => parts.slice(0, end).reduce((n, part) => n + part.getAttribute('position').count, 0);
  const roadStart = start(road), wallStart = start(walls);
  const mesh = mergeStaticMesh(parts, 'countryside_road_props', true);
  const geometry = mesh.geometry;
  projectStone(geometry, wallStart);
  const pos = geometry.getAttribute('position'), uv = geometry.getAttribute('uv');
  for (let i = roadStart; i < wallStart; i++) {
    const x = pos.getX(i);
    uv.setXY(i, (x + 364) / 20, 0.5 + (pos.getZ(i) - convoyZAtX(x)) / 18);
  }
  geometry.addGroup(0, roadStart, 0);
  geometry.addGroup(roadStart, wallStart - roadStart, 1);
  geometry.addGroup(wallStart, pos.count - wallStart, 2);
  const surfaces = [crossingMaterial('dust'), crossingMaterial('bank')];
  applyValleyMist(surfaces);
  mesh.material = [mesh.material as THREE.Material, ...surfaces];
  return mesh;
}

export function createCountryside(placements?: WorldPropPlacements): THREE.Group {
  const group = new THREE.Group();
  group.name = 'po_valley_countryside';
  if (placements) placeFarmhouses(placements);
  group.add(buildFloraVineyardsAndBanksMesh(placements));
  group.add(buildRoadPropsMesh(placements));
  return group;
}
