import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WORLD_CONFIG } from '../core/config.ts';
import { TARGETS_CONFIG } from '../combat/config.ts';
import { railXAtZ } from '../combat/railPath.ts';
import type { AssetLoader } from '../render/assetLoader.ts';
import { PALETTE } from '../render/palette.ts';
import {
  distanceToDirtRoads,
  getPiaveCenterZ,
  samplePoValleyHeight,
  samplePoValleyVisualY,
  type WorldPropPlacements,
} from './poValley.ts';
import {
  distanceToCreeks,
  FARM_PONDS,
  getCanaleEstWaypoints,
  getRoggiaOvestWaypoints,
  isNearSecondaryWater,
  sampleTributarySpline,
} from './waterways.ts';
import { buildFlagpoleParts, createWavingFlagMesh } from './airfieldFlags.ts';
import { applyValleyMist, applyValleyMistToObject } from './valleyMist.ts';

function normalizeForMerge(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo.clone();
  nonIndexed.deleteAttribute('uv');
  if (!nonIndexed.attributes.normal) {
    nonIndexed.computeVertexNormals();
  }
  return nonIndexed;
}

function mergeList(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = geos.map(normalizeForMerge);
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  for (const g of geos) g.dispose();
  if (!merged) {
    throw new Error('Failed to merge airfield prop geometries');
  }
  return merged;
}

function disposeGroupGeometries(group: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  group.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      geometries.add(child.geometry);
    }
  });
  for (const g of geometries) g.dispose();
}

function addTransformedBox(
  target: THREE.BufferGeometry[],
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): void {
  const box = new THREE.BoxGeometry(w, h, d);
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(1, 1, 1),
  );
  box.applyMatrix4(m);
  target.push(box);
}

function addSandbagArc(
  target: THREE.BufferGeometry[],
  cx: number,
  cz: number,
  radius: number,
  segments: number,
): void {
  for (let i = 0; i < segments; i += 1) {
    const angle = (i / segments) * Math.PI * 1.45 - 0.3;
    const bx = cx + Math.cos(angle) * radius;
    const bz = cz + Math.sin(angle) * radius;
    addTransformedBox(target, 1.8, 0.95, 0.85, bx, 0.48, bz, 0, -angle + Math.PI / 2, 0);
  }
}

function addGableRoof(
  target: THREE.BufferGeometry[],
  w: number,
  ridgeHeight: number,
  d: number,
  x: number,
  baseY: number,
  z: number,
): void {
  const shape = new THREE.Shape();
  shape.moveTo(-w * 0.52, 0);
  shape.lineTo(w * 0.52, 0);
  shape.lineTo(0, ridgeHeight);
  shape.closePath();

  const extrude = new THREE.ExtrudeGeometry(shape, {
    depth: d * 1.03,
    bevelEnabled: false,
  });
  extrude.translate(x, baseY, z - d * 0.515);
  target.push(extrude);
}

function colorGeometry(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const out = normalizeForMerge(geo);
  geo.dispose();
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

function addColoredBox(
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
  target.push(colorGeometry(box, hex));
}

export function createRedWhiteWindsockMesh(): THREE.Mesh {
  const bands: THREE.BufferGeometry[] = [];
  const colors = [0xc94a38, 0xe6dec8, 0xc94a38, 0xe6dec8];
  const segLen = 3.1 / colors.length;
  for (let i = 0; i < colors.length; i += 1) {
    const r0 = THREE.MathUtils.lerp(0.48, 0.16, i / colors.length);
    const r1 = THREE.MathUtils.lerp(0.48, 0.16, (i + 1) / colors.length);
    const seg = new THREE.CylinderGeometry(r1, r0, segLen, 7, 1, true);
    seg.rotateZ(-Math.PI / 2);
    seg.translate(segLen * (i + 0.5), 0, 0);
    bands.push(colorGeometry(seg, colors[i]!));
  }
  const merged = mergeGeometries(bands, false);
  for (const b of bands) b.dispose();
  if (!merged) {
    throw new Error('Failed to merge striped windsock geometry');
  }
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
    metalness: 0.0,
    flatShading: true,
    side: THREE.DoubleSide,
  });
  return new THREE.Mesh(merged, mat);
}

function createAirfieldChurchAndPropsFallback(): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  const stucco = PALETTE.villagePlasterA;
  const stuccoWarm = PALETTE.villagePlasterB;
  const stoneBase = PALETTE.villageStoneBase;
  const roofTerracotta = PALETTE.villageRoofA;
  const roofDark = 0x5c4738;
  const shutterGreen = PALETTE.villageTrim;
  const crateWood = 0x9b7448;
  const barrierYellow = 0xd19e2b;
  const barrierBlack = 0x2a2826;
  const drumDark = PALETTE.hangarDark;

  const cx = 82;
  const cz = -608;
  addColoredBox(parts, 12.5, 1.4, 15.5, cx, 0.7, cz, stoneBase);
  addColoredBox(parts, 12.0, 8.6, 15.0, cx, 5.7, cz, stucco);
  const churchRoof = new THREE.ConeGeometry(10.8, 4.4, 4);
  churchRoof.rotateY(Math.PI / 4);
  churchRoof.scale(0.95, 1, 1.18);
  churchRoof.translate(cx, 12.2, cz);
  parts.push(colorGeometry(churchRoof, roofTerracotta));
  addColoredBox(parts, 0.5, 3.2, 2.4, cx - 6.0, 2.2, cz, 0x3b342e);
  addColoredBox(parts, 12.3, 1.5, 7.2, cx, 6.2, cz, shutterGreen);
  addColoredBox(parts, 3.6, 8.5, 3.6, cx - 2.6, 14.5, cz - 3.6, stuccoWarm);
  addColoredBox(parts, 3.9, 1.2, 3.9, cx - 2.6, 18.8, cz - 3.6, roofDark);
  const spire = new THREE.ConeGeometry(2.1, 7.2, 6);
  spire.translate(cx - 2.6, 22.8, cz - 3.6);
  parts.push(colorGeometry(spire, roofDark));

  const cottages = [
    { x: 84, z: -584, w: 10.5, h: 6.0, d: 8.5, ry: 0.08 },
    { x: 80, z: -562, w: 9.2, h: 5.4, d: 7.8, ry: -0.06 },
  ];
  for (const cot of cottages) {
    addColoredBox(parts, cot.w + 0.4, 1.1, cot.d + 0.4, cot.x, 0.55, cot.z, stoneBase, cot.ry);
    addColoredBox(parts, cot.w, cot.h, cot.d, cot.x, 1.1 + cot.h * 0.5, cot.z, stuccoWarm, cot.ry);
    addColoredBox(parts, cot.w + 0.25, 1.3, cot.d * 0.55, cot.x, 1.1 + cot.h * 0.58, cot.z, shutterGreen, cot.ry);
    const cRoof = new THREE.ConeGeometry(Math.max(cot.w, cot.d) * 0.78, 3.2, 4);
    cRoof.rotateY(Math.PI / 4 + cot.ry);
    cRoof.translate(cot.x, 1.1 + cot.h + 1.6, cot.z);
    parts.push(colorGeometry(cRoof, roofTerracotta));
  }

  const crateStacks: Array<[number, number, number]> = [
    [35, -618, 0.2],
    [37, -598, -0.15],
    [38, -578, 0.35],
    [40, -548, 0.1],
  ];
  for (const [kx, kz, rot] of crateStacks) {
    addColoredBox(parts, 1.8, 1.6, 1.8, kx, 0.8, kz, crateWood, rot);
    addColoredBox(parts, 1.5, 1.3, 1.5, kx + 1.9, 0.65, kz + 0.4, 0x87643d, rot + 0.3);
    addColoredBox(parts, 1.3, 1.2, 1.3, kx + 0.3, 2.2, kz + 0.1, crateWood, rot - 0.2);
  }

  const barriers: Array<[number, number, number]> = [
    [25, -622, 0.04],
    [25, -592, -0.05],
    [26, -556, 0.08],
    [26, -520, -0.03],
  ];
  for (const [bx, bz, rot] of barriers) {
    addColoredBox(parts, 0.9, 1.25, 4.4, bx, 0.62, bz, barrierYellow, rot);
    for (const offset of [-1.2, 0, 1.2]) {
      addColoredBox(parts, 0.96, 1.05, 0.55, bx, 0.68, bz + offset, barrierBlack, rot);
    }
  }

  const drumClusters: Array<[number, number]> = [
    [34, -580],
    [35.8, -578],
    [36, -542],
    [32, -634],
  ];
  for (const [dx, dz] of drumClusters) {
    const drum = new THREE.CylinderGeometry(0.45, 0.45, 1.15, 7);
    drum.translate(dx, 0.58, dz);
    parts.push(colorGeometry(drum, drumDark));
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error('Failed to merge airfield church and props');
  }
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
    flatShading: true,
  });
  applyValleyMist(mat);
  const mesh = new THREE.Mesh(merged, mat);
  mesh.name = 'airfield_arch_props_fallback';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function buildHangarProxyGroup(
  h: { x: number; z: number; w: number; h: number; d: number },
  woodMat: THREE.Material,
  roofMat: THREE.Material,
  darkMat: THREE.Material,
): THREE.Group {
  const proxy = new THREE.Group();
  const hWoodGeos: THREE.BufferGeometry[] = [];
  const hRoofGeos: THREE.BufferGeometry[] = [];
  const hDarkGeos: THREE.BufferGeometry[] = [];
  addTransformedBox(hWoodGeos, h.w, h.h, h.d, h.x, h.h * 0.5, h.z);
  addGableRoof(hRoofGeos, h.w, 4.2, h.d, h.x, h.h, h.z);
  addTransformedBox(hDarkGeos, 0.8, h.h * 0.72, h.d * 0.56, h.x - h.w * 0.5 - 0.1, h.h * 0.36, h.z);
  const hWoodMesh = new THREE.Mesh(mergeList(hWoodGeos), woodMat);
  hWoodMesh.castShadow = true;
  hWoodMesh.receiveShadow = true;
  const hRoofMesh = new THREE.Mesh(mergeList(hRoofGeos), roofMat);
  hRoofMesh.castShadow = true;
  hRoofMesh.receiveShadow = true;
  const hDarkMesh = new THREE.Mesh(mergeList(hDarkGeos), darkMat);
  proxy.add(hWoodMesh, hRoofMesh, hDarkMesh);
  return proxy;
}

export function createAirfieldStructures(
  assetLoader?: AssetLoader,
  placements?: WorldPropPlacements,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'airfield_structures';

  const woodMat = new THREE.MeshStandardMaterial({
    color: 0xa89474,
    roughness: 0.92,
    metalness: 0.0,
    flatShading: true,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x4a4640,
    roughness: 0.88,
    metalness: 0.08,
    flatShading: true,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: PALETTE.hangarDark,
    roughness: 0.94,
    metalness: 0.05,
    flatShading: true,
  });

  // Merge canvas tents, parked trucks, sandbags, windsock pole, and runway boulders into 1 DC.
  const staticParts: THREE.BufferGeometry[] = [];
  const tentGeos: THREE.BufferGeometry[] = [];
  const darkGeos: THREE.BufferGeometry[] = [];
  const tents = [
    { x: 34, z: -644, w: 7.5, h: 2.2, d: 9.5 },
    { x: 46, z: -640, w: 6.5, h: 2.0, d: 8.0 },
    { x: 44, z: -504, w: 6.0, h: 1.9, d: 7.5 },
  ];
  for (const t of tents) {
    addTransformedBox(tentGeos, t.w, t.h, t.d, t.x, t.h * 0.5, t.z);
    addGableRoof(tentGeos, t.w, 1.8, t.d, t.x, t.h, t.z);
  }
  const trucks = [
    { x: 30, z: -612, ry: 0.28 },
    { x: 34, z: -603, ry: 0.12 },
  ];
  for (const tr of trucks) {
    const cos = Math.cos(tr.ry);
    const sin = Math.sin(tr.ry);
    addTransformedBox(tentGeos, 2.3, 1.8, 4.4, tr.x, 1.5, tr.z, 0, tr.ry, 0);
    addTransformedBox(
      tentGeos,
      2.1,
      1.3,
      1.7,
      tr.x + sin * 2.5,
      1.25,
      tr.z + cos * 2.5,
      0,
      tr.ry,
      0,
    );
    addTransformedBox(darkGeos, 2.5, 0.8, 0.8, tr.x - sin * 1.4, 0.45, tr.z - cos * 1.4, 0, tr.ry, 0);
    addTransformedBox(darkGeos, 2.5, 0.8, 0.8, tr.x + sin * 1.9, 0.45, tr.z + cos * 1.9, 0, tr.ry, 0);
  }

  addSandbagArc(tentGeos, 27, -631, 4.2, 7);
  addSandbagArc(tentGeos, 29, -568, 4.5, 7);

  const poleX = 22;
  const poleZ = -652;
  const poleGeo = new THREE.CylinderGeometry(0.08, 0.12, 7.6, 5);
  poleGeo.translate(poleX, 3.8, poleZ);
  darkGeos.push(poleGeo);

  for (const g of tentGeos) staticParts.push(colorGeometry(g, PALETTE.tentCanvas));
  for (const g of darkGeos) staticParts.push(colorGeometry(g, PALETTE.hangarDark));

  const boulders: Array<[number, number, number]> = [
    [23, -664, 1.35],
    [25, -662, 0.95],
    [24, -606, 1.2],
    [23, -574, 1.4],
    [25, -540, 1.1],
    [-25, -646, 1.3],
    [-27, -602, 1.45],
    [-24, -550, 1.15],
  ];
  for (const [rx, rz, rs] of boulders) {
    const rock = new THREE.DodecahedronGeometry(rs, 0);
    rock.scale(1.15, 0.72, 1.0);
    rock.rotateY(rx * 0.7);
    rock.translate(rx, rs * 0.42, rz);
    staticParts.push(colorGeometry(rock, 0x6b6958));
  }

  // Merge single Brazilian National Flag pole beside the Piave control tower (+0 DC for pole).
  staticParts.push(...buildFlagpoleParts(31.5, 0, -626));

  const staticMerged = mergeGeometries(staticParts, false);
  for (const p of staticParts) p.dispose();
  if (!staticMerged) {
    throw new Error('Failed to merge static airfield props');
  }
  const staticMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
    flatShading: true,
  });
  applyValleyMist(staticMat);
  const staticMesh = new THREE.Mesh(staticMerged, staticMat);
  staticMesh.name = 'airfield_static_props';
  staticMesh.castShadow = true;
  staticMesh.receiveShadow = true;
  group.add(staticMesh);

  const sockPivot = new THREE.Group();
  sockPivot.name = 'airfield_windsock';
  sockPivot.position.set(poleX, 7.35, poleZ);
  sockPivot.add(createRedWhiteWindsockMesh());
  group.add(sockPivot);

  group.add(
    createWavingFlagMesh({
      x: 31.5,
      groundY: 0,
      z: -626,
      flag: 'brazil_1944',
      yaw: 0.35,
      name: 'piave_airfield_flag_brazil',
    }),
  );

  group.add(createAirfieldChurchAndPropsFallback());

  if (placements) {
    placements.church01.push({
      pos: { x: 82, y: -0.08, z: -608 },
      rotY: -Math.PI / 2,
      scale: 1.05,
    });
    placements.house01.push(
      { pos: { x: 84, y: -0.08, z: -584 }, rotY: 0.08, scale: 0.96 },
      { pos: { x: 80, y: -0.08, z: -562 }, rotY: -0.06 + Math.PI, scale: 0.9 },
    );
    placements.bunker.push(
      { pos: { x: 68, y: -0.08, z: -650 }, rotY: -Math.PI * 0.65, scale: 0.95 },
      { pos: { x: -52, y: -0.08, z: -610 }, rotY: Math.PI * 0.35, scale: 0.95 },
    );
    const apronCrates: Array<[number, number, number]> = [
      [35, -618, 0.2],
      [37, -598, -0.15],
      [38, -578, 0.35],
      [40, -548, 0.1],
    ];
    for (const [kx, kz, rot] of apronCrates) {
      placements.boxes01.push({ pos: { x: kx, y: 0.05, z: kz }, rotY: rot, scale: 1.05 });
    }
    const apronBarrels: Array<[number, number, number]> = [
      [34, -580, 0.3],
      [35.8, -578, -0.4],
      [36, -542, 0.8],
      [32, -634, -0.2],
    ];
    for (const [dx, dz, rot] of apronBarrels) {
      placements.barrel01.push({ pos: { x: dx, y: 0.05, z: dz }, rotY: rot, scale: 1.0 });
    }
    const apronBarriers: Array<[number, number, number]> = [
      [25, -622, 0.04],
      [25, -592, -0.05],
      [26, -556, 0.08],
      [26, -520, -0.03],
    ];
    for (const [bx, bz, rot] of apronBarriers) {
      placements.barricade01.push({
        pos: { x: bx, y: 0.05, z: bz },
        rotY: Math.PI / 2 + rot,
        scale: 1.15,
      });
    }
  }

  const hangar1Spec = { x: 50, z: -590, w: 22, h: 7.5, d: 34 };
  const hangar2Spec = { x: 54, z: -535, w: 20, h: 7.0, d: 30 };
  const hangar1Proxy = buildHangarProxyGroup(hangar1Spec, woodMat, roofMat, darkMat);
  const hangar2Proxy = buildHangarProxyGroup(hangar2Spec, woodMat, roofMat, darkMat);
  group.add(hangar1Proxy, hangar2Proxy);

  const tx = 36;
  const tz = -626;
  const towerProxyGroup = new THREE.Group();
  const tWoodGeos: THREE.BufferGeometry[] = [];
  const tRoofGeos: THREE.BufferGeometry[] = [];
  const tDarkGeos: THREE.BufferGeometry[] = [];
  const legOffsets = [
    [-2.4, -2.4],
    [2.4, -2.4],
    [-2.4, 2.4],
    [2.4, 2.4],
  ] as const;
  for (const [lx, lz] of legOffsets) {
    addTransformedBox(tWoodGeos, 0.45, 11, 0.45, tx + lx, 5.5, tz + lz);
  }
  addTransformedBox(tWoodGeos, 5.6, 0.35, 5.6, tx, 4.2, tz);
  addTransformedBox(tWoodGeos, 6.4, 0.45, 6.4, tx, 8.6, tz);
  addTransformedBox(tWoodGeos, 5.0, 2.2, 5.0, tx, 9.9, tz);
  addTransformedBox(tDarkGeos, 5.2, 1.1, 5.2, tx, 10.3, tz);
  addGableRoof(tRoofGeos, 6.6, 1.9, 6.6, tx, 11.1, tz);

  const tWoodMesh = new THREE.Mesh(mergeList(tWoodGeos), woodMat);
  tWoodMesh.castShadow = true;
  tWoodMesh.receiveShadow = true;
  const tRoofMesh = new THREE.Mesh(mergeList(tRoofGeos), roofMat);
  tRoofMesh.castShadow = true;
  tRoofMesh.receiveShadow = true;
  const tDarkMesh = new THREE.Mesh(mergeList(tDarkGeos), darkMat);
  towerProxyGroup.add(tWoodMesh, tRoofMesh, tDarkMesh);
  group.add(towerProxyGroup);

  if (assetLoader) {
    void assetLoader
      .loadAssetOrProxy('hangar01', () => new THREE.Group())
      .then((loaded) => {
        if (loaded.source !== 'glb') return;
        group.remove(hangar1Proxy);
        disposeGroupGeometries(hangar1Proxy);
        loaded.object.position.set(hangar1Spec.x, 0.08, hangar1Spec.z);
        loaded.object.scale.set(1.35, 1.35, 1.55);
        applyValleyMistToObject(loaded.object);
        group.add(loaded.object);
      });

    void assetLoader
      .loadAssetOrProxy('hangar02', () => new THREE.Group())
      .then((loaded) => {
        if (loaded.source !== 'glb') return;
        group.remove(hangar2Proxy);
        disposeGroupGeometries(hangar2Proxy);
        loaded.object.position.set(hangar2Spec.x, 0.08, hangar2Spec.z);
        loaded.object.rotation.set(0, Math.PI / 2, 0);
        loaded.object.scale.set(1.45, 1.55, 1.55);
        applyValleyMistToObject(loaded.object);
        group.add(loaded.object);
      });

    void assetLoader
      .loadAssetOrProxy('tower', () => new THREE.Group())
      .then((loaded) => {
        if (loaded.source !== 'glb') return;
        group.remove(towerProxyGroup);
        disposeGroupGeometries(towerProxyGroup);

        loaded.object.position.set(tx, 0.08, tz);
        applyValleyMistToObject(loaded.object);
        group.add(loaded.object);
      });
  }

  return group;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function createAutumnFoliage(
  placements?: WorldPropPlacements,
  groundOverlays?: THREE.Object3D[],
): THREE.Group {
  const group = new THREE.Group();
  const rand = seededRand(19441106);

  type TreeKind = 'poplar' | 'oak' | 'cypress' | 'fruit';
  interface TreeSpot {
    x: number;
    z: number;
    scale: number;
    kind: TreeKind;
    berm?: boolean;
    avenueRand?: () => number;
    groundY?: number;
  }

  let spots: TreeSpot[] = [];

  const buildingCenters: ReadonlyArray<readonly [number, number, number]> = [
    [-165, 2155, 22],
    [270, 2745, 22],
    [-210, 940, 20],
    [-360, 2660, 20],
    [-230, 1620, 18],
    [330, 1950, 18],
    [-115, 360, 16],
    [245, 460, 16],
    [-340, 710, 16],
    [210, 890, 16],
    [-390, 1240, 16],
    [310, 1360, 16],
    [-355, 1690, 16],
    [265, 1730, 16],
    [-455, 2020, 16],
    [455, 2715, 16],
  ];

  const isTreeClear = (
    tx: number,
    tz: number,
    allowAirfieldHero = false,
    allowRiparianEdge = false,
  ): boolean => {
    if (!allowAirfieldHero && Math.abs(tx) < 62 && tz > -765 && tz < 185) return false;
    if (Math.abs(tx - railXAtZ(tz)) < 28) return false;
    if (Math.abs(tx - 80) < 46 && tz > 2000 && tz < 2900) return false;
    const minRiverDist = allowRiparianEdge ? 124 : 144;
    if (Math.abs(tz - getPiaveCenterZ(tx)) < minRiverDist) return false;
    if (Math.abs(tx - 585) < 58 && Math.abs(tz - 3015) < 185) return false;
    for (const flak of TARGETS_CONFIG.flakPositions) {
      if (Math.hypot(tx - flak.pos.x, tz - flak.pos.z) < 40) return false;
    }
    if (isNearSecondaryWater(tx, tz, getPiaveCenterZ, allowRiparianEdge ? 2.5 : 5)) return false;
    if (!allowAirfieldHero && distanceToDirtRoads(tx, tz) < 4.5) return false;
    if (!allowAirfieldHero) {
      for (const [bx, bz, br] of buildingCenters) {
        if (Math.hypot(tx - bx, tz - bz) < br) return false;
      }
    }
    return true;
  };

  // Calibrated species scale samplers (Pillar 6: cypress 9.2-12m, poplar 8.6-11.6m, oak 5.6-7.6m, fruit 3.7-4.8m).
  const randPoplarScale = () => 0.67 + rand() * 0.23;
  const randOakScale = () => 0.7 + rand() * 0.22;
  const randCypressScale = () => 0.67 + rand() * 0.19;
  const randFruitScale = () => 0.46 + rand() * 0.12;

  const heroAirfield: Array<[number, number, number, TreeKind]> = [
    [34, -656, 0.72, 'poplar'],
    [40, -662, 0.76, 'oak'],
    [30, -640, 0.74, 'cypress'],
    [44, -616, 0.74, 'poplar'],
    [62, -610, 0.8, 'oak'],
    [94, -612, 0.82, 'cypress'],
    [92, -601, 0.76, 'cypress'],
    [66, -565, 0.78, 'poplar'],
    [40, -482, 0.72, 'cypress'],
    [54, -470, 0.82, 'oak'],
    [-72, -570, 0.78, 'cypress'],
    [-82, -558, 0.84, 'oak'],
    [-95, -545, 0.8, 'poplar'],
    [-112, -520, 0.86, 'oak'],
  ];
  for (const [x, z, scale, kind] of heroAirfield) {
    spots.push({ x, z, scale, kind });
  }

  for (let c = 0; c < 30; c += 1) {
    const side = c % 2 === 0 ? -1 : 1;
    const cx = side * (125 + rand() * 340);
    const cz = -740 + rand() * 940;
    if (!isTreeClear(cx, cz)) continue;
    const count = 4 + Math.floor(rand() * 4);
    for (let i = 0; i < count; i += 1) {
      const tx = cx + (rand() - 0.5) * 62;
      const tz = cz + (rand() - 0.5) * 62;
      if (!isTreeClear(tx, tz)) continue;
      const kind: TreeKind = rand() < 0.64 ? 'oak' : 'poplar';
      spots.push({
        x: tx,
        z: tz,
        scale: kind === 'oak' ? randOakScale() : randPoplarScale(),
        kind,
      });
    }
  }

  // Selective cypress sentinels at village churches, farmhouse courts & ridge crests (<= 10% total).
  const landmarkCypressClusters: Array<[number, number, number]> = [
    [-156, 2148, 3],
    [278, 2752, 3],
    [-202, 948, 3],
    [-352, 2668, 3],
    [-104, 355, 2],
    [234, 464, 2],
    [-328, 718, 2],
    [200, 886, 2],
    [-378, 1246, 2],
    [298, 1366, 2],
    [-344, 1696, 2],
    [254, 1736, 2],
    [-448, 2032, 2],
    [448, 2726, 2],
    [-980, 1180, 3],
    [-1180, 1460, 3],
    [-860, 1680, 2],
    [1040, 860, 3],
    [1140, 1680, 3],
    [-760, 3360, 3],
    [760, 3340, 3],
  ];
  for (const [cx, cz, count] of landmarkCypressClusters) {
    for (let i = 0; i < count; i += 1) {
      const a = (i / Math.max(1, count)) * Math.PI * 2 + rand() * 0.7;
      const dist = 5 + rand() * 10;
      const tx = cx + Math.cos(a) * dist;
      const tz = cz + Math.sin(a) * dist;
      if (!isTreeClear(tx, tz)) continue;
      spots.push({ x: tx, z: tz, scale: randCypressScale(), kind: 'cypress' });
    }
  }

  // Pillar 5: Continuous 2-row riparian willow/poplar gallery groves along both tributaries & all 3 ponds.
  const creekLines = [
    sampleTributarySpline(getRoggiaOvestWaypoints(getPiaveCenterZ), 8),
    sampleTributarySpline(getCanaleEstWaypoints(getPiaveCenterZ), 8),
  ];
  for (const line of creekLines) {
    for (let i = 1; i < line.length - 1; i += 1) {
      const s = line[i]!;
      for (const side of [-1, 1]) {
        if (rand() > 0.86) continue;
        for (let row = 0; row < 2; row += 1) {
          if (row === 1 && rand() > 0.65) continue;
          const offset = s.halfWidth + 2.8 + row * 4.8 + rand() * 4.2;
          const tx = s.x + s.nx * offset * side + (rand() - 0.5) * 5;
          const tz = s.z + s.nz * offset * side + (rand() - 0.5) * 5;
          if (Math.abs(tx) < 62 && tz > -765 && tz < 185) continue;
          if (Math.abs(tx - railXAtZ(tz)) < 24) continue;
          if (Math.abs(tx - 80) < 46 && tz > 2000 && tz < 2900) continue;
          if (Math.abs(tz - getPiaveCenterZ(tx)) < 124) continue;
          if (Math.abs(tx - 585) < 58 && Math.abs(tz - 3015) < 185) continue;
          if (distanceToCreeks(tx, tz, getPiaveCenterZ) < s.halfWidth + 1.8) continue;
          if (distanceToDirtRoads(tx, tz) < 3.8) continue;
          const kind: TreeKind = rand() < 0.78 ? 'poplar' : 'oak';
          spots.push({
            x: tx,
            z: tz,
            scale: kind === 'poplar' ? randPoplarScale() : randOakScale(),
            kind,
          });
        }
      }
    }
  }
  for (const pond of FARM_PONDS) {
    const ringCount = 18;
    for (let i = 0; i < ringCount; i += 1) {
      const a = (i / ringCount) * Math.PI * 2 + (rand() - 0.5) * 0.25;
      const tx = pond.cx + Math.cos(a) * (pond.rx + 6 + rand() * 8);
      const tz = pond.cz + Math.sin(a) * (pond.rz + 6 + rand() * 8);
      if (!isTreeClear(tx, tz, false, true)) continue;
      const kind: TreeKind = rand() < 0.72 ? 'poplar' : 'oak';
      spots.push({
        x: tx,
        z: tz,
        scale: kind === 'poplar' ? randPoplarScale() : randOakScale(),
        kind,
      });
    }
  }

  // Lush Piave gravel-berm gallery forests (145 clusters hugging ±126..198 m berms).
  for (let cluster = 0; cluster < 145; cluster += 1) {
    const cx = (rand() - 0.5) * 2900;
    const cz = getPiaveCenterZ(cx) + (rand() < 0.5 ? -1 : 1) * (126 + rand() * 72);
    if (!isTreeClear(cx, cz, false, true)) continue;
    const count = 4 + Math.floor(rand() * 4);
    for (let i = 0; i < count; i += 1) {
      const tx = cx + (rand() - 0.5) * 52;
      const tz = cz + (rand() - 0.5) * 44;
      if (!isTreeClear(tx, tz, false, true)) continue;
      const kind: TreeKind = rand() < 0.82 ? 'poplar' : 'oak';
      spots.push({
        x: tx,
        z: tz,
        scale: kind === 'poplar' ? randPoplarScale() : randOakScale(),
        kind,
        berm: true,
      });
    }
  }

  // Compact Italian orchards (3.7-4.8 m) + Pillar 1 backyard fruit trees around EVERY building yard.
  const orchards: ReadonlyArray<readonly [number, number, number]> = [
    [-40, 410, 0.14],
    [125, 680, -0.18],
    [-95, 1140, 0.08],
    [135, 1490, -0.22],
    [-125, 1860, 0.12],
    [380, 2860, -0.15],
  ];
  for (const [ox, oz, ry] of orchards) {
    const cos = Math.cos(ry);
    const sin = Math.sin(ry);
    for (let r = -1; r <= 1; r += 1) {
      for (let c = -2; c <= 1; c += 1) {
        const lx = c * 15 + (rand() - 0.5) * 2.5;
        const lz = r * 14 + (rand() - 0.5) * 2.5;
        const tx = ox + lx * cos + lz * sin;
        const tz = oz - lx * sin + lz * cos;
        if (!isTreeClear(tx, tz)) continue;
        spots.push({ x: tx, z: tz, scale: randFruitScale(), kind: 'fruit' });
      }
    }
  }

  if (placements) {
    const yardHosts = [
      ...placements.house01,
      ...placements.village_building,
      ...placements.farmhouse,
      ...placements.church,
      ...placements.church01,
    ];
    for (let i = 0; i < yardHosts.length; i += 1) {
      const host = yardHosts[i]!;
      const count = 1 + (rand() < 0.6 ? 1 : 0);
      for (let k = 0; k < count; k += 1) {
        const a = host.rotY + Math.PI * 0.55 + (k === 0 ? -0.55 : 0.7) + (rand() - 0.5) * 0.45;
        const dist = 8.2 + rand() * 3.4;
        const tx = host.pos.x + Math.cos(a) * dist;
        const tz = host.pos.z + Math.sin(a) * dist;
        if (Math.abs(tx) < 62 && tz > -765 && tz < 185) continue;
        if (Math.abs(tx - railXAtZ(tz)) < 26) continue;
        if (Math.abs(tz - getPiaveCenterZ(tx)) < 152) continue;
        if (isNearSecondaryWater(tx, tz, getPiaveCenterZ, 4)) continue;
        if (distanceToDirtRoads(tx, tz) < 3.0) continue;
        spots.push({ x: tx, z: tz, scale: randFruitScale(), kind: 'fruit' });
      }
    }
  }

  for (let cluster = 0; cluster < 110; cluster += 1) {
    const isNorthPlain = cluster >= 86;
    const cx = (rand() - 0.5) * (isNorthPlain ? 1900 : 1550);
    const cz = isNorthPlain ? 2680 + rand() * 520 : 170 + rand() * 2060;
    if (!isTreeClear(cx, cz)) continue;
    const count = 4 + Math.floor(rand() * 5);
    for (let i = 0; i < count; i += 1) {
      const tx = cx + (rand() - 0.5) * 72;
      const tz = cz + (rand() - 0.5) * 72;
      if (!isTreeClear(tx, tz)) continue;
      const kind: TreeKind = rand() < 0.65 ? 'oak' : 'poplar';
      spots.push({
        x: tx,
        z: tz,
        scale: kind === 'oak' ? randOakScale() : randPoplarScale(),
        kind,
      });
    }
  }

  // Dense hillside broadleaf woodlands across Montello, East Colline Spurs, Conegliano & South Folds.
  const hillsideZones: ReadonlyArray<{
    xMin: number;
    xMax: number;
    zMin: number;
    zMax: number;
    clusters: number;
    minH: number;
  }> = [
    { xMin: -1700, xMax: -460, zMin: 560, zMax: 2120, clusters: 54, minH: 10 },
    { xMin: 480, xMax: 1680, zMin: 460, zMax: 2100, clusters: 44, minH: 10 },
    { xMin: -1680, xMax: 1680, zMin: 2820, zMax: 3880, clusters: 62, minH: 12 },
    { xMin: -1620, xMax: -380, zMin: -1240, zMax: -260, clusters: 18, minH: 4 },
    { xMin: 380, xMax: 1620, zMin: -1240, zMax: -260, clusters: 18, minH: 4 },
  ];
  for (const zone of hillsideZones) {
    for (let c = 0; c < zone.clusters; c += 1) {
      const cx = zone.xMin + rand() * (zone.xMax - zone.xMin);
      const cz = zone.zMin + rand() * (zone.zMax - zone.zMin);
      const gyCenter = samplePoValleyHeight(cx, cz);
      if (gyCenter < zone.minH || !isTreeClear(cx, cz)) continue;
      const count = 4 + Math.floor(rand() * 5);
      for (let i = 0; i < count; i += 1) {
        const tx = cx + (rand() - 0.5) * 84;
        const tz = cz + (rand() - 0.5) * 84;
        if (!isTreeClear(tx, tz)) continue;
        let kind: TreeKind;
        if (gyCenter > 28 && rand() < 0.05) {
          kind = 'cypress';
        } else {
          kind = rand() < 0.78 ? 'oak' : 'poplar';
        }
        spots.push({
          x: tx,
          z: tz,
          scale:
            kind === 'cypress'
              ? randCypressScale()
              : kind === 'oak'
                ? randOakScale()
                : randPoplarScale(),
          kind,
        });
      }
    }
  }

  const avenueRand = seededRand(19441129);
  const outerRand = seededRand(19441228);
  const avenues = [
    [-175, 595, -221, 890],
    [-191, 995, -211, 1305],
    [-205, 1805, -167, 2085],
    [300, 2736, 468, 2772],
    [-325, 2687, -155, 2734],
    [-1060, 1850, -1170, 1815],
    [-1280, 1720, -1340, 1890],
    [-1365, 1900, -1525, 1950],
    [-1590, 1810, -1640, 1680],
    [-1750, 1970, -1880, 1930],
    [-1940, 1760, -2000, 1910],
    [-2180, 1890, -2320, 1810],
    [1170, 2030, 1270, 2180],
    [1360, 1840, 1500, 1810],
    [1440, 2030, 1550, 1975],
    [1575, 1970, 1650, 2130],
    [1730, 1730, 1800, 1910],
    [1870, 2190, 2030, 2140],
    [2010, 1890, 2180, 1840],
    [2280, 1930, 2310, 2110],
  ] as const;
  for (const [ax, az, bx, bz] of avenues) {
    const outer = Math.abs(ax) > 900;
    const draw = outer ? outerRand : avenueRand;
    const length = Math.hypot(bx - ax, bz - az);
    for (let d = 0; d < length; d += outer ? 6 + draw() * 10 : 10 + draw() * 4) {
      if (outer && draw() < 0.18) continue;
      const x = ax + (bx - ax) * d / length + draw() * (outer ? 6 : 2);
      const z = az + (bz - az) * d / length + draw() * (outer ? 6 : 2);
      if (!isTreeClear(x, z) || spots.some(s => (x - s.x) ** 2 + (z - s.z) ** 2 < 25)) continue;
      const scale = outer ? 0.48 + draw() * 0.5 : 0.74 + draw() * 0.16;
      spots.push({ x, z, avenueRand: draw, scale, kind: 'poplar' });
    }
  }

  // Filter after placement so the approach clearance does not reseed distant groves.
  const { centerX, width, startZ, endZ } = WORLD_CONFIG.runway;
  spots = spots.filter(({ x, z }) =>
    Math.abs(x - centerX) >= width / 2 + 12 || z < startZ - 250 || z > endZ + 300,
  );

  const poplars = spots.filter((s) => s.kind === 'poplar');
  const oaks = spots.filter((s) => s.kind === 'oak');
  const fruits = spots.filter((s) => s.kind === 'fruit');
  const cypresses = spots.filter((s) => s.kind === 'cypress');

  const trunkHeight = 4.4;
  const trunkInset = 0.35;
  const trunkGeo = new THREE.CylinderGeometry(0.32, 0.52, trunkHeight, 5, 1, true);
  trunkGeo.translate(0, trunkHeight * 0.5 - trunkInset, 0);
  const trunkMat = new THREE.MeshStandardMaterial({
    color: PALETTE.trunkBrown,
    roughness: 0.94,
    metalness: 0.0,
    flatShading: true,
  });
  applyValleyMist(trunkMat);
  const trunksMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, spots.length);
  trunksMesh.castShadow = true;

  const crownGeo = new THREE.IcosahedronGeometry(3.2, 0);
  const crownMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.91,
    metalness: 0.0,
    flatShading: true,
  });
  applyValleyMist(crownMat);
  const totalCrownInstances = poplars.length * 2 + oaks.length * 3 + fruits.length * 2;
  const broadleafCrowns = new THREE.InstancedMesh(crownGeo, crownMat, totalCrownInstances);
  broadleafCrowns.name = 'veneto_broadleaf_crowns';
  broadleafCrowns.castShadow = true;
  broadleafCrowns.receiveShadow = true;

  const cypressGeo = new THREE.ConeGeometry(1.85, 13.5, 6, 1, true);
  cypressGeo.translate(0, 7.6, 0);
  const cypressMat = new THREE.MeshStandardMaterial({
    color: 0x2f472b,
    roughness: 0.91,
    metalness: 0.0,
    flatShading: true,
  });
  applyValleyMist(cypressMat);
  const cypressMesh = new THREE.InstancedMesh(cypressGeo, cypressMat, cypresses.length);
  cypressMesh.name = 'veneto_cypress_landmarks';
  cypressMesh.castShadow = true;
  cypressMesh.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const poplarPalette = [
    new THREE.Color(0x526a3b),
    new THREE.Color(0x9a8646),
    new THREE.Color(0x6b7b43),
    new THREE.Color(0x455c35),
  ];
  const oakPalette = [
    new THREE.Color(0x766335),
    new THREE.Color(0x4b5d36),
    new THREE.Color(0x8a6d38),
    new THREE.Color(0x3f5231),
  ];
  const fruitPalette = [
    new THREE.Color(0x5e7342),
    new THREE.Color(0x7e6938),
    new THREE.Color(0x9e8b4b),
  ];

  const groundRay = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
  for (let i = 0; i < spots.length; i += 1) {
    const s = spots[i]!;
    let groundY = samplePoValleyVisualY(s.x, s.z);
    dummy.rotation.set(0, (s.avenueRand ?? rand)() * Math.PI * 2, 0);
    if (s.kind === 'oak') {
      dummy.scale.set(s.scale * 1.08, s.scale * 0.74, s.scale * 1.08);
    } else if (s.kind === 'fruit') {
      dummy.scale.set(s.scale * 0.92, s.scale * 0.68, s.scale * 0.92);
    } else if (s.kind === 'cypress') {
      dummy.scale.set(s.scale * 0.72, s.scale * 0.72, s.scale * 0.72);
    } else {
      dummy.scale.set(s.scale * 0.82, s.scale * 0.78, s.scale * 0.82);
    }
    if (s.berm && groundOverlays) {
      const carvedY = samplePoValleyVisualY(s.x, s.z, true);
      if (groundY - trunkInset * dummy.scale.y > carvedY) {
        groundRay.ray.origin.set(s.x, groundY + 100, s.z);
        groundRay.far = groundRay.ray.origin.y - carvedY;
        if (groundRay.intersectObjects(groundOverlays, false).length === 0) {
          groundY = carvedY;
        }
      }
    }
    s.groundY = groundY;
    dummy.position.set(s.x, groundY, s.z);
    dummy.updateMatrix();
    trunksMesh.setMatrixAt(i, dummy.matrix);
  }
  trunksMesh.instanceMatrix.needsUpdate = true;

  let crownIdx = 0;
  for (const p of poplars) {
    const draw = p.avenueRand ?? rand;
    const groundY = p.groundY!;
    const colA = poplarPalette[Math.floor(draw() * poplarPalette.length)]!;
    const colB = poplarPalette[Math.floor(draw() * poplarPalette.length)]!;

    dummy.position.set(p.x, groundY + 6.4 * p.scale, p.z);
    dummy.rotation.set(draw() * 0.25, draw() * Math.PI * 2, draw() * 0.25);
    dummy.scale.set(p.scale * 0.82, p.scale * 1.5, p.scale * 0.82);
    dummy.updateMatrix();
    broadleafCrowns.setMatrixAt(crownIdx, dummy.matrix);
    broadleafCrowns.setColorAt(crownIdx, colA);
    crownIdx += 1;

    dummy.position.set(
      p.x + (draw() - 0.5) * 1.3 * p.scale,
      groundY + 9.2 * p.scale,
      p.z + (draw() - 0.5) * 1.3 * p.scale,
    );
    dummy.rotation.set(draw() * 0.3, draw() * Math.PI * 2, draw() * 0.3);
    dummy.scale.set(p.scale * 0.6, p.scale * 1.15, p.scale * 0.6);
    dummy.updateMatrix();
    broadleafCrowns.setMatrixAt(crownIdx, dummy.matrix);
    broadleafCrowns.setColorAt(crownIdx, colB);
    crownIdx += 1;
  }

  for (const o of oaks) {
    const groundY = o.groundY!;
    const colMain = oakPalette[Math.floor(rand() * oakPalette.length)]!;
    const colSideA = oakPalette[Math.floor(rand() * oakPalette.length)]!;
    const colSideB = oakPalette[Math.floor(rand() * oakPalette.length)]!;
    const yaw = rand() * Math.PI * 2;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);

    dummy.position.set(o.x, groundY + 5.0 * o.scale, o.z);
    dummy.rotation.set(rand() * 0.2, yaw, rand() * 0.2);
    dummy.scale.set(o.scale * 1.16, o.scale * 0.9, o.scale * 1.1);
    dummy.updateMatrix();
    broadleafCrowns.setMatrixAt(crownIdx, dummy.matrix);
    broadleafCrowns.setColorAt(crownIdx, colMain);
    crownIdx += 1;

    dummy.position.set(
      o.x + cos * 1.9 * o.scale,
      groundY + 4.3 * o.scale,
      o.z + sin * 1.9 * o.scale,
    );
    dummy.rotation.set(rand() * 0.3, yaw + 1.2, rand() * 0.3);
    dummy.scale.set(o.scale * 0.9, o.scale * 0.74, o.scale * 0.86);
    dummy.updateMatrix();
    broadleafCrowns.setMatrixAt(crownIdx, dummy.matrix);
    broadleafCrowns.setColorAt(crownIdx, colSideA);
    crownIdx += 1;

    dummy.position.set(
      o.x - cos * 1.6 * o.scale - sin * 1.0 * o.scale,
      groundY + 5.7 * o.scale,
      o.z - sin * 1.6 * o.scale + cos * 1.0 * o.scale,
    );
    dummy.rotation.set(rand() * 0.3, yaw + 2.4, rand() * 0.3);
    dummy.scale.set(o.scale * 0.84, o.scale * 0.7, o.scale * 0.8);
    dummy.updateMatrix();
    broadleafCrowns.setMatrixAt(crownIdx, dummy.matrix);
    broadleafCrowns.setColorAt(crownIdx, colSideB);
    crownIdx += 1;
  }

  for (const f of fruits) {
    const groundY = f.groundY!;
    const colA = fruitPalette[Math.floor(rand() * fruitPalette.length)]!;
    const colB = fruitPalette[Math.floor(rand() * fruitPalette.length)]!;
    const yaw = rand() * Math.PI * 2;

    dummy.position.set(f.x, groundY + 4.6 * f.scale, f.z);
    dummy.rotation.set(rand() * 0.2, yaw, rand() * 0.2);
    dummy.scale.set(f.scale * 1.08, f.scale * 0.92, f.scale * 1.04);
    dummy.updateMatrix();
    broadleafCrowns.setMatrixAt(crownIdx, dummy.matrix);
    broadleafCrowns.setColorAt(crownIdx, colA);
    crownIdx += 1;

    dummy.position.set(
      f.x + Math.cos(yaw) * 1.1 * f.scale,
      groundY + 5.6 * f.scale,
      f.z + Math.sin(yaw) * 1.1 * f.scale,
    );
    dummy.rotation.set(rand() * 0.25, yaw + 1.5, rand() * 0.25);
    dummy.scale.set(f.scale * 0.82, f.scale * 0.78, f.scale * 0.8);
    dummy.updateMatrix();
    broadleafCrowns.setMatrixAt(crownIdx, dummy.matrix);
    broadleafCrowns.setColorAt(crownIdx, colB);
    crownIdx += 1;
  }

  broadleafCrowns.instanceMatrix.needsUpdate = true;
  if (broadleafCrowns.instanceColor) broadleafCrowns.instanceColor.needsUpdate = true;

  for (let i = 0; i < cypresses.length; i += 1) {
    const c = cypresses[i]!;
    const groundY = c.groundY!;
    dummy.position.set(c.x, groundY - 0.3, c.z);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(c.scale * 0.84, c.scale, c.scale * 0.84);
    dummy.updateMatrix();
    cypressMesh.setMatrixAt(i, dummy.matrix);
  }
  cypressMesh.instanceMatrix.needsUpdate = true;

  group.add(trunksMesh, broadleafCrowns, cypressMesh);
  return group;
}
