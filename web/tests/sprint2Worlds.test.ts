import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it, vi } from 'vitest';
import { buildWorldRenderState, createInitialGameState } from '../src/core/state.ts';
import { AssetLoader } from '../src/render/assetLoader.ts';
import { mergeLiveTuning } from '../src/tuning/tuningSchema.ts';
import {
  createFlagpolesGroup,
  createSentaAPuaPlaque,
  SHARED_FLAG_TIME,
  updateAirfieldFlags,
} from '../src/world/airfieldFlags.ts';
import { CANOPY_OIL_DURATION_SEC, CanopyOilVfx } from '../src/world/canopyOilVfx.ts';
import { ChaseCameraController } from '../src/render/camera.ts';
import * as landscape from '../src/world/landscape.ts';
import { createPrologueWorld, marchTips } from '../src/world/prologueWorld.ts';
import { FLIGHT_CONFIG } from '../src/flight/config.ts';
import { SUFFOLK_RETURN } from '../src/mission/campaignRunways.ts';
import { PROLOGUE_CONFIG } from '../src/mission/prologueConfig.ts';
import { SUFFOLK_CONFIG } from '../src/mission/suffolkConfig.ts';
import { createCheckeredBullseyeTexture, createSuffolkWorld, fitsSuffolkCanopy, sampleSuffolkVisualY } from '../src/world/suffolkWorld.ts';
import {
  computeCombinedFogMistOpacity,
  PROLOGUE_LAYOUT,
  PROLOGUE_TERRAIN_SIZE,
  PROLOGUE_TERRAIN_Z_OFFSET,
  samplePrologueHeight,
  sampleSuffolkHeight,
  shoreX,
  suffolkRangeEdge,
  sampleTheatreHeight,
  SUFFOLK_LAYOUT,
  THEATRE_ATMOSPHERE,
} from '../src/world/theatreHeights.ts';
import { SHARED_VALLEY_MIST, SHARED_VALLEY_MIST_UNIFORMS } from '../src/world/valleyMist.ts';
import { PoValleyWorldScene } from '../src/world/worldScene.ts';

interface GltfJson {
  accessors?: Array<{ count: number; min?: number[]; max?: number[] }>;
  meshes?: Array<{
    primitives: Array<{
      indices?: number;
      attributes?: { POSITION?: number };
    }>;
  }>;
}

function readGlb(relAssetName: string): GltfJson {
  const path = fileURLToPath(new URL(`../public/assets/${relAssetName}`, import.meta.url));
  const buf = readFileSync(path);
  const magic = buf.readUInt32LE(0);
  if (magic !== 0x46546c67) {
    throw new Error(`Invalid GLB header in ${relAssetName}`);
  }
  const jsonLen = buf.readUInt32LE(12);
  const jsonChunk = buf.subarray(20, 20 + jsonLen).toString('utf8');
  return JSON.parse(jsonChunk) as GltfJson;
}

function parseGlbTriangleCount(relAssetName: string): number {
  const gltf = readGlb(relAssetName);
  const accessors = gltf.accessors ?? [];
  let tris = 0;
  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives) {
      if (typeof prim.indices === 'number') {
        tris += Math.floor((accessors[prim.indices]?.count ?? 0) / 3);
      } else if (typeof prim.attributes?.POSITION === 'number') {
        tris += Math.floor((accessors[prim.attributes.POSITION]?.count ?? 0) / 3);
      }
    }
  }
  expect(tris, relAssetName).toBeGreaterThan(0);
  return tris;
}

function assertAllTrianglesFaceUp(mesh: THREE.Mesh, label: string, minNy = 0.5): void {
  const geo = mesh.geometry;
  const pos = geo.attributes.position;
  expect(pos, `${label} has position attribute`).toBeDefined();
  if (!pos) return;
  const idx = geo.index;
  const triCount = idx ? idx.count / 3 : pos.count / 3;
  expect(triCount, `${label} has triangles`).toBeGreaterThan(0);

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let t = 0; t < triCount; t += 1) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    n.crossVectors(ab, ac);
    if (n.lengthSq() < 1e-10) continue;
    n.normalize();
    expect(n.y, `${label} tri #${t} normal.y`).toBeGreaterThan(minNy);
  }
}

function geometryTriCount(geo: THREE.BufferGeometry): number {
  if (geo.index) return geo.index.count / 3;
  return (geo.attributes.position?.count ?? 0) / 3;
}

function groupProceduralTris(root: THREE.Object3D): number {
  let total = 0;
  root.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) {
      total += geometryTriCount(obj.geometry) * obj.count;
    } else if (obj instanceof THREE.Mesh) {
      total += geometryTriCount(obj.geometry);
    }
  });
  return total;
}

describe('Sprint 2 — 3-theatre worlds, atmosphere curves, procedural invariants & canopy oil VFX', () => {
  it('keeps theatreHeights.ts pure zero-Three and validates Prologue & Suffolk topography/layouts', () => {
    const src = readFileSync(
      fileURLToPath(new URL('../src/world/theatreHeights.ts', import.meta.url)),
      'utf8',
    );
    expect(src).not.toMatch(/from\s+['"]three['"]/);
    expect(src).not.toMatch(/document\.|window\./);

    // Prologue flat compound pad y == 0 inside |x| <= 185, z in [1650, 2120].
    for (const [x, z] of [
      [0, 1850],
      [-180, 1660],
      [180, 2110],
      [PROLOGUE_LAYOUT.munitionsHangarPos.x, PROLOGUE_LAYOUT.munitionsHangarPos.z],
    ] as const) {
      expect(samplePrologueHeight(x, z)).toBe(0);
    }
    const plain = [];
    for (let x = -1800; x <= 1800; x += 90) {
      for (let z = 200; z <= 3200; z += 50) plain.push(samplePrologueHeight(x, z));
    }
    expect(Math.min(...plain)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...plain)).toBeLessThanOrEqual(12);
    expect(Math.max(...plain)).toBeGreaterThan(10);

    // Suffolk flat airfield pad & firing/bombing range, clean beach shelf dropping to -3 m ocean.
    expect(sampleSuffolkHeight(0, -420)).toBe(0);
    expect(sampleSuffolkHeight(-180, 200)).toBe(0);
    expect(sampleSuffolkHeight(0, 2720)).toBe(0);
    expect(sampleSuffolkHeight(0, 3380)).toBe(0);
    expect(sampleSuffolkHeight(390, 1200)).toBeCloseTo(0, 5);
    expect(sampleSuffolkHeight(460, 1200)).toBeCloseTo(-3.0, 5);
    expect(sampleSuffolkHeight(900, 1200)).toBeCloseTo(-3.0, 5);
    expect(sampleSuffolkHeight(-420, 1100)).toBeLessThanOrEqual(6.0);

    expect(sampleTheatreHeight('prologue', 0, 1890)).toBe(0);
    expect(sampleTheatreHeight('suffolk', 480, 500)).toBeCloseTo(-3.0, 5);
    expect(SUFFOLK_LAYOUT.gunneryTargets.length).toBe(6);
    expect(SUFFOLK_LAYOUT.gunneryTargets[1]!.x - SUFFOLK_LAYOUT.gunneryTargets[0]!.x).toBe(28);
  });

  it('matches Luz Section 3 combined linear-fog * vMist opacities at 600 / 1200 / 2200 m', () => {
    const pro = THEATRE_ATMOSPHERE.prologue;
    expect(computeCombinedFogMistOpacity(pro, 600, 0).combined * 100).toBeCloseTo(8.3, 1);
    expect(computeCombinedFogMistOpacity(pro, 600, 60).combined * 100).toBeCloseTo(7.0, 1);
    expect(computeCombinedFogMistOpacity(pro, 1200, 0).combined * 100).toBeCloseTo(31.6, 1);
    expect(computeCombinedFogMistOpacity(pro, 1200, 60).combined * 100).toBeCloseTo(27.9, 1);
    expect(computeCombinedFogMistOpacity(pro, 2200, 0).combined * 100).toBeCloseTo(61.9, 1);
    expect(computeCombinedFogMistOpacity(pro, 2200, 60).combined * 100).toBeCloseTo(57.1, 1);

    const suf = THEATRE_ATMOSPHERE.suffolk;
    expect(computeCombinedFogMistOpacity(suf, 600, 0).combined * 100).toBeCloseTo(0.3, 1);
    expect(computeCombinedFogMistOpacity(suf, 600, 60).combined * 100).toBeCloseTo(0.1, 1);
    expect(computeCombinedFogMistOpacity(suf, 1200, 0).combined * 100).toBeCloseTo(1.2, 1);
    expect(computeCombinedFogMistOpacity(suf, 1200, 60).combined * 100).toBeCloseTo(0.5, 1);
    expect(computeCombinedFogMistOpacity(suf, 2200, 0).combined * 100).toBeCloseTo(18.8, 1);
    expect(computeCombinedFogMistOpacity(suf, 2200, 60).combined * 100).toBeCloseTo(17.5, 1);
  });

  it('keeps Suzzara fork tips clear of the ground cover and seats each reed and root on the plain', async () => {
    const loader = new GLTFLoader();
    const load = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(url =>
      loader.parseAsync(new Uint8Array(readFileSync(new URL(url))).buffer, ''));
    vi.stubGlobal('document', {
      baseURI: new URL('../public/', import.meta.url).href,
      createElement: () => ({ getContext: () => null }),
    });
    let pro;
    try {
      pro = createPrologueWorld();
      await Promise.all(load.mock.results.map(result => result.value));
    } finally {
      vi.unstubAllGlobals();
      load.mockRestore();
    }
    const matrix = new THREE.Matrix4(), point = new THREE.Vector3();
    const shrubs = pro.group.getObjectByName('grove-low-shrub') as THREE.InstancedMesh;
    expect(shrubs.count).toBe(pro.ecologicalCounts.shrubs);
    const hedgeSides = new Set<number>();
    for (let i = 0; i < shrubs.count; i++) {
      shrubs.getMatrixAt(i, matrix);
      point.setFromMatrixPosition(matrix);
      if (point.z > 1100 && point.z < 1250 && Math.abs(point.x) < 225) {
        expect(point.y).toBeLessThan(samplePrologueHeight(point.x, point.z));
        hedgeSides.add(Math.sign(point.x));
      }
    }
    expect(hedgeSides).toEqual(new Set([-1, 1]));
    for (const species of ['broadleaf', 'poplar', 'dune-grass']) {
      const mesh = pro.group.getObjectByName('grove-' + species) as THREE.InstancedMesh;
      expect(mesh.count).toBeGreaterThan(0);
      const pos = mesh.geometry.getAttribute('position');
      const color = mesh.geometry.getAttribute('color');
      const feet: number[] = [];
      const foliage = species === 'broadleaf' ? marchTips.length * 60 : 0;
      const olives = new Set<number>();
      for (let i = 0; i < pos.count; i++) {
        if (pos.getY(i) <= 0) feet.push(i);
        if (species === 'dune-grass') continue;
        if (color.getY(i) > color.getX(i)) {
          expect(pos.getY(i)).toBeGreaterThan(2);
        }
        if (i >= pos.count - foliage) {
          expect(pos.getY(i)).toBeGreaterThan(2);
          olives.add(new THREE.Color().fromBufferAttribute(color, i).getHex());
        }
        if (pos.getY(i) < 0.6 && Math.hypot(pos.getX(i), pos.getZ(i)) > 1.3) {
          expect(pos.getY(i)).toBeLessThan(0);
        }
      }
      if (species === 'broadleaf') {
        expect(olives).toEqual(new Set([0x747d34, 0x929239]));
        expect(marchTips).toHaveLength(10);
        const pointAt = (i: number) => new THREE.Vector3().fromBufferAttribute(pos, i);
        const wood = new Set(Array.from({ length: pos.count - foliage }, (_, i) => pointAt(i).toArray().join()));
        for (const [k, tip] of marchTips.entries()) {
          expect(wood.has(tip.join())).toBe(true);
          const anchor = new THREE.Vector3(...tip), bounds = new THREE.Box3();
          const start = pos.count - foliage + k * 60;
          for (let i = start; i < start + 60; i += 3) {
            const face = new THREE.Triangle(pointAt(i), pointAt(i + 1), pointAt(i + 2));
            expect(face.getPlane(new THREE.Plane()).distanceToPoint(anchor)).toBeLessThan(0);
            bounds.expandByPoint(face.a).expandByPoint(face.b).expandByPoint(face.c);
          }
          expect(bounds.max.y - bounds.min.y).toBeGreaterThan(0.69);
          expect(bounds.max.y - bounds.min.y).toBeLessThan(1.25);
        }
      }
      if (species !== 'dune-grass') {
        const bytes = new Uint8Array(readFileSync('public/assets/wave25/' + species + '.glb'));
        const original = (await loader.parseAsync(bytes.buffer, '')).scene.children[0] as THREE.Mesh;
        const raw = original.geometry;
        expect(raw.index).toBeNull();
        const uv = raw.getAttribute('uv'), tint = raw.getAttribute('color'), xyz = raw.getAttribute('position');
        expect(uv.normalized).toBe(true);
        const kept: number[] = [];
        let upperCuts = 0;
        for (let i = 0; i < xyz.count; i += 3) {
          const filler = Math.floor(uv.getY(i) * 4) === 0 && Math.floor(uv.getX(i) * 4) === 2;
          if (tint.getY(i) > tint.getX(i) && (species === 'broadleaf' || xyz.getY(i) < 2 || filler)) {
            if (xyz.getY(i) >= 2) upperCuts++;
            continue;
          }
          for (let j = i; j < i + 3; j++) kept.push(uv.getX(j), uv.getY(j));
        }
        expect(upperCuts).toBeGreaterThan(0);
        if (species === 'broadleaf') kept.push(...Array(2 * foliage).fill(0.875));
        const retained = mesh.geometry.getAttribute('uv');
        expect(retained.count).toBe(pos.count);
        expect(retained.array).toEqual(new Float32Array(kept));
      }
      expect(feet.length).toBeGreaterThan(0);
      let clearance = -Infinity;
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        for (const foot of feet) {
          point.fromBufferAttribute(pos, foot).applyMatrix4(matrix);
          clearance = Math.max(clearance, point.y - samplePrologueHeight(point.x, point.z));
        }
      }
      expect(clearance).toBeLessThanOrEqual(0);
    }
  });

  it('enforces upward normals, zero below-terrain road verts, ecological counts, and blast state on Prologue', () => {
    const pro = createPrologueWorld();
    assertAllTrianglesFaceUp(pro.terrainMesh, 'prologue_terrain', 0.5);
    assertAllTrianglesFaceUp(pro.roadMesh, 'prologue_road', 0.5);

    const banks = pro.group.getObjectByName('prologue_field_banks') as THREE.Mesh;
    assertAllTrianglesFaceUp(banks, banks.name);
    const bank = banks.geometry.getAttribute('position');
    const bankColor = banks.geometry.getAttribute('color');
    expect(bankColor.itemSize).toBe(4);
    expect((banks.material as THREE.Material).transparent).toBe(true);
    const sides = new Set<number>();
    let minHeight = Infinity;
    for (let i = 0; i < bank.count; i++) {
      const x = bank.getX(i), z = bank.getZ(i);
      const h = bank.getY(i) - samplePrologueHeight(x, z);
      minHeight = Math.min(minHeight, h);
      if (h < 0.02) expect(bankColor.getW(i)).toBe(0);
      if (h > 1) expect(bankColor.getW(i)).toBeGreaterThan(0.5);
      if (z < 1600 && h > 1) sides.add(Math.sign(x));
    }
    expect(minHeight).toBeGreaterThanOrEqual(0);
    expect(sides).toEqual(new Set([-1, 1]));

    const terrain = pro.terrainMesh.geometry;
    terrain.computeBoundingBox();
    const bounds = terrain.boundingBox!;
    const fogFar = THEATRE_ATMOSPHERE.prologue.fogFar;
    for (const z of [PROLOGUE_LAYOUT.airStartPos.z, 2800]) {
      expect(Math.min(bounds.max.z - z, z - bounds.min.z, bounds.max.x, -bounds.min.x)).toBeGreaterThan(fogFar);
    }
    expect((pro.terrainMesh.material as THREE.Material).blending).toBe(THREE.CustomBlending);
    const face = new THREE.Triangle();
    const center = new THREE.Vector3();
    for (let i = 0; i < terrain.index!.count; i += 291) {
      face.setFromAttributeAndIndices(terrain.attributes.position!,
        terrain.index!.getX(i), terrain.index!.getX(i + 1), terrain.index!.getX(i + 2),
      );
      face.getMidpoint(center);
      if (Math.max(Math.abs(center.x), Math.abs(center.z - PROLOGUE_TERRAIN_Z_OFFSET)) <= PROLOGUE_TERRAIN_SIZE / 2) {
        expect(samplePrologueHeight(center.x, center.z)).toBeCloseTo(center.y, 5);
      } else {
        for (const { x, y, z } of [face.a, face.b, face.c]) expect(samplePrologueHeight(x, z)).toBeCloseTo(y, 5);
      }
    }

    const roadPos = pro.roadMesh.geometry.attributes.position!;
    const shoulder = pro.roadMesh.geometry.getAttribute('uv');
    expect(shoulder.count).toBe(roadPos.count);
    for (let i = 0; i < shoulder.count; i += 3) {
      expect(new Set([shoulder.getX(i), shoulder.getX(i + 1), shoulder.getX(i + 2)])).toEqual(new Set([-1, 1]));
    }
    expect(pro.ecologicalCounts.roadsideTrees).toBeGreaterThan(0);
    for (let i = 0; i < roadPos.count; i += 1) {
      const x = roadPos.getX(i);
      const y = roadPos.getY(i);
      const z = roadPos.getZ(i);
      expect(y, `prologue road vert #${i}`).toBeGreaterThanOrEqual(samplePrologueHeight(x, z));
    }

    expect(pro.ecologicalCounts.pitPoplars).toBe(3);
    expect(pro.ecologicalCounts.bankTrees).toBeGreaterThan(0);
    expect(pro.ecologicalCounts.orchardTrees).toBeGreaterThan(0);
    const rows = pro.group.getObjectByName('prologue_field_rows') as THREE.InstancedMesh;
    expect(rows.count).toBe(pro.ecologicalCounts.fieldTrees);
    expect(rows.castShadow).toBe(false);
    const matrix = new THREE.Matrix4();
    const outerSides = new Set<number>();
    for (let i = 0; i < rows.count; i++) {
      rows.getMatrixAt(i, matrix);
      const { x, y, z } = new THREE.Vector3().setFromMatrixPosition(matrix);
      expect(y + 0.2).toBeCloseTo(samplePrologueHeight(x, z), 3);
      if (z > 1600 && z < 2050) expect(Math.abs(x)).toBeGreaterThan(165);
      if (z > 3100) {
        expect(Math.abs(x)).toBeGreaterThanOrEqual(70);
        outerSides.add(Math.sign(x));
      }
    }
    expect(outerSides).toEqual(new Set([-1, 1]));
    expect(pro.ecologicalCounts.totalTrees).toBeGreaterThanOrEqual(500);
    expect(pro.ecologicalCounts.roadSegments).toBeGreaterThan(20);
    expect(pro.ecologicalCounts.hamletHouses).toBe(20);
    expect(pro.ecologicalCounts.slopeFarmhouses).toBe(10);

    expect(pro.isBlastTriggered()).toBe(false);
    const wall = pro.group.getObjectByName('prologue_compound_wall')!;
    const fork = new THREE.Raycaster(new THREE.Vector3(-120, 2, 1849), new THREE.Vector3(-1, 0, 0), 0, 40);
    expect(fork.intersectObject(wall)).toHaveLength(0);
    fork.ray.origin.z = 1878;
    expect(fork.intersectObject(wall).length).toBeGreaterThan(0);
    const hangar = pro.group.getObjectByName('prologue_munitions_hangar')!;
    const size = new THREE.Box3().setFromObject(hangar).getSize(new THREE.Vector3());
    expect(Math.hypot(size.x, size.z) / 2).toBeLessThan(22);
    expect(size.y).toBeLessThan(size.x / 2);
    expect(PROLOGUE_LAYOUT.ammoDepotPositions.every(p => Math.abs(p.x) > size.x / 2)).toBe(true);
    const visible = (id: string) => pro.group.getObjectByName(id)?.visible;
    expect(pro.group.children.filter(child => /^pro_flak_.*_intact$/.test(child.name))).toHaveLength(2);
    for (const { id } of PROLOGUE_LAYOUT.flakPositions) {
      const intact = pro.group.getObjectByName(id + '_intact')!;
      const wreck = pro.group.getObjectByName(id + '_wrecked')!;
      const scorch = wreck.getObjectByName('pit_scorch') as THREE.Mesh;
      const mount = wreck.children.find(child => child !== scorch)!;
      expect(mount.position).toEqual(intact.position);
      expect(mount.rotation.y).toBe(intact.rotation.y);
      expect(mount.scale).toEqual(intact.scale);
      assertAllTrianglesFaceUp(scorch, 'pit_scorch');
      const rim = scorch.geometry.getAttribute('position');
      const radii = Array.from({ length: rim.count - 1 }, (_, i) => Math.hypot(rim.getX(i + 1), rim.getZ(i + 1)));
      expect(Math.max(...radii)).toBeLessThan(9.15);
      expect(Math.max(...radii) - Math.min(...radii)).toBeGreaterThan(2);
      expect(scorch.position.y).toBeGreaterThan(samplePrologueHeight(scorch.position.x, scorch.position.z));
      expect(pro.setTargetDestroyed(id)).toBe(true);
      expect(visible(id + '_intact')).toBe(false);
      expect(visible(id + '_wrecked')).toBe(true);
      pro.resetBlast();
      expect(visible(id + '_intact')).toBe(true);
      expect(visible(id + '_wrecked')).toBe(false);
    }
    expect(pro.setTargetDestroyed('pro_truck_1', true)).toBe(true);
    expect(pro.isTargetDestroyed('pro_truck_1')).toBe(true);
    expect(visible('pro_truck_1_wrecked')).toBe(true);
    expect(visible('pro_truck_2_wrecked')).toBe(false);
    pro.triggerMunitionsHangarBlast();
    expect(pro.isBlastTriggered()).toBe(true);
    expect(pro.isTargetDestroyed('munitions_hangar')).toBe(true);
    pro.update(0.25, 1.0);
    pro.resetBlast();
    expect(pro.isBlastTriggered()).toBe(false);
    expect(pro.isTargetDestroyed('pro_truck_1')).toBe(false);
  });

  it('paints the Suffolk scoring line at the qualifying radius in disc UVs', () => {
    let radius = 0;
    const strokes: number[] = [];
    const ctx = {
      clearRect() {}, beginPath() {}, closePath() {}, fill() {},
      arc(_x: number, _y: number, r: number) { radius = r; },
      stroke() { strokes.push(radius); },
    };
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
    try {
      const texture = createCheckeredBullseyeTexture();
      const metersPerPixel = SUFFOLK_CONFIG.bullseyeOuterRadius * 2 / texture.image.width;
      expect(strokes.map(r => r * metersPerPixel)).toContainEqual(expect.closeTo(SUFFOLK_CONFIG.bullseyeQualifyRadius));
      texture.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps Suffolk relief beside the firing lane and carries the barrens past clearance', () => {
    for (const { x, z } of SUFFOLK_LAYOUT.gunneryTargets) {
      expect(sampleSuffolkVisualY(x, z)).toBe(0);
    }
    for (let z = 2580; z <= 3480; z += 15) {
      for (const x of [-48, 0, 48]) expect(sampleSuffolkVisualY(x, z)).toBe(0);
    }
    expect(sampleSuffolkVisualY(0, 3950)).toBeLessThan(6);
    expect(sampleSuffolkVisualY(0, 4610)).toBeGreaterThan(21);
    expect(sampleSuffolkVisualY(0, 5100)).toBeLessThan(12);
    expect(sampleSuffolkVisualY(0, 5620)).toBeGreaterThan(20);
    for (const z of [2200, 2720, 3380, 3950]) {
      const section = Array.from({ length: 46 }, (_, i) => sampleSuffolkVisualY(-600 + i * 10, z));
      expect(Math.max(...section)).toBeGreaterThan(14);
    }
    for (const z of [1150, 2100, 3150, 4200]) {
      const beach = shoreX(z);
      const dunes = Array.from({ length: 12 }, (_, i) => sampleSuffolkVisualY(beach - 45 - i * 6, z));
      expect(Math.max(...dunes)).toBeGreaterThan(5);
    }
  });

  it('keeps Suffolk woodland clear of farms, takeoff, beach and range', () => {
    expect(fitsSuffolkCanopy(-440, 1280, 0.9)).toBe(false);
    expect(fitsSuffolkCanopy(-460, 1280, 0.9)).toBe(true);
    expect(fitsSuffolkCanopy(-460, 1280, 2.4)).toBe(false);
    expect(fitsSuffolkCanopy(122, 580, 1)).toBe(false);
    expect(fitsSuffolkCanopy(-240, 2800, 1)).toBe(false);
    expect(fitsSuffolkCanopy(252, 810, 1)).toBe(false);
    expect(fitsSuffolkCanopy(shoreX(1680) - 48, 1680, 1)).toBe(false);
    expect(fitsSuffolkCanopy(240, 1680, 1)).toBe(true);
    const { terrainMesh } = createSuffolkWorld();
    const map = (terrainMesh.material as THREE.MeshStandardMaterial).map!;
    expect(map.generateMipmaps).toBe(true);
    expect(map.minFilter).toBe(THREE.LinearMipmapLinearFilter);
    expect(map.wrapS).toBe(THREE.RepeatWrapping);
    expect(map.wrapT).toBe(THREE.RepeatWrapping);
  });

  it('softens distant clearings and limits Suffolk shadow submissions to nearby trees', () => {
    const world = createSuffolkWorld();
    const { position, color } = world.terrainMesh.geometry.attributes;
    const greens: number[] = [];
    for (let i = 0; i < position!.count; i++) {
      const x = position!.getX(i), z = position!.getZ(i);
      if (x < -2000 && x > -3000 && z > 500 && z < 5200) greens.push(color!.getY(i));
    }
    expect(Math.max(...greens) - Math.min(...greens)).toBeLessThan(0.13);

    const crowns = world.group.getObjectByName('suffolk_pine_crowns') as THREE.InstancedMesh;
    const total = crowns.count;
    const view = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().makeOrthographic(-950, 500, 150, -150, -2000, 0),
    );
    const light = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().makeOrthographic(-850, -500, 115, -115, -1100, -900),
    );
    for (const update of world.sceneryBatches) update(view, light);
    const visible = crowns.count;
    expect(visible).toBeGreaterThan(0);
    expect(visible).toBeLessThan(total);
    Reflect.apply(crowns.onBeforeShadow, crowns, []);
    expect(crowns.count).toBeGreaterThan(0);
    expect(crowns.count).toBeLessThan(visible);
    Reflect.apply(crowns.onAfterShadow, crowns, []);
    expect(crowns.count).toBe(visible);
  });

  it('keeps inland green variation off the old 185 m parcel seams and trees off snapped rows', () => {
    const world = createSuffolkWorld();
    const { position, color } = world.terrainMesh.geometry.attributes;
    let seam = 0, interior = 0, seamCount = 0, interiorCount = 0;
    for (let i = 1; i < position!.count; i++) {
      const x = position!.getX(i), z = position!.getZ(i);
      if (x < -1400 || x > -530 || z < 500 || z > 5200) continue;
      const u = (x - 11.25) * Math.cos(0.38) + z * Math.sin(0.38);
      const delta = Math.abs(color!.getY(i) - color!.getY(i - 1));
      if (Math.abs(u - 185 * Math.round(u / 185)) < 11) {
        seam += delta;
        seamCount++;
      } else {
        interior += delta;
        interiorCount++;
      }
    }
    expect(interior / interiorCount).toBeGreaterThan(0.005);
    expect(seam / seamCount).toBeLessThan(1.35 * interior / interiorCount);

    const trees = world.group.getObjectByName('suffolk_pine_trunks') as THREE.InstancedMesh;
    const matrix = new THREE.Matrix4();
    let offGrid = 0, beyond = 0;
    for (let i = 0; i < trees.count; i++) {
      trees.getMatrixAt(i, matrix);
      const { x, y, z } = new THREE.Vector3().setFromMatrixPosition(matrix);
      const oldRow = z - Math.sin(x * 0.035) * 23;
      if (Math.abs(oldRow - Math.round(oldRow / 118) * 118) > 46) offGrid++;
      expect(y + 0.25).toBeCloseTo(sampleSuffolkVisualY(x, z), 3);
      expect(suffolkRangeEdge(x, z)).toBeGreaterThan(20);
      if (z > 3950) {
        expect(Math.abs(x)).toBeGreaterThanOrEqual(110);
        beyond++;
      }
    }
    expect(offGrid).toBeGreaterThan(trees.count * 0.14);
    expect(beyond).toBeGreaterThan(250);
    const stooks = world.group.getObjectByName('suffolk_hay_stooks') as THREE.InstancedMesh;
    expect(stooks.count).toBe(56);
    expect(stooks.castShadow).toBe(false);
  });

  it('enforces upward normals, zero below-terrain range/runway verts, ecological counts, and ring/gunnery states on Suffolk', () => {
    const suf = createSuffolkWorld();
    assertAllTrianglesFaceUp(suf.terrainMesh, 'suffolk_terrain', 0.5);
    assertAllTrianglesFaceUp(suf.oceanMesh, 'suffolk_ocean', 0.95);
    assertAllTrianglesFaceUp(suf.runwayMesh, 'suffolk_runway', 0.95);
    assertAllTrianglesFaceUp(suf.bullseyeMesh, 'suffolk_bullseye', 0.95);

    suf.terrainMesh.geometry.computeBoundingBox();
    suf.oceanMesh.geometry.computeBoundingBox();
    const land = suf.terrainMesh.geometry.boundingBox!;
    const sea = suf.oceanMesh.geometry.boundingBox!;
    const reach = THEATRE_ATMOSPHERE.suffolk.fogFar + 20 * FLIGHT_CONFIG.hardMaxSpeed;
    expect(land.max.z).toBe(sea.max.z);
    expect(land.min.z).toBe(sea.min.z);
    expect(land.max.z).toBeGreaterThan(SUFFOLK_LAYOUT.clearanceRing.z + reach);
    expect(land.min.z).toBeLessThan(SUFFOLK_RETURN.circuit[0].z - reach);
    expect(land.min.x).toBeLessThan(-reach);
    expect(sea.max.x).toBeGreaterThan(reach);

    const water = suf.oceanMesh.geometry.attributes.position!;
    let minOverlap = Infinity;
    for (let i = 0; i < water.count; i += 2) {
      const ground = sampleSuffolkVisualY(water.getX(i), water.getZ(i));
      minOverlap = Math.min(minOverlap, ground - water.getY(i));
    }
    expect(minOverlap).toBeGreaterThan(0);
    const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
    for (const z of [land.min.z + 37, -1325, 4999, 5590, 5937, land.max.z - 37]) {
      ray.ray.origin.set(-137, 100, z);
      const hit = ray.intersectObject(suf.terrainMesh)[0]!;
      expect(hit.point.y).toBeCloseTo(sampleSuffolkVisualY(-137, z), 5);
    }
    const inlandCrest = sampleSuffolkVisualY(-3250, 1200);
    expect(inlandCrest).toBeGreaterThan(25);
    expect(inlandCrest).toBeLessThan(55);
    expect(sampleSuffolkVisualY(-5500, 1200)).toBeLessThan(inlandCrest);

    const bullPos = suf.bullseyeMesh.geometry.attributes.position!;
    const bx = suf.bullseyeMesh.position.x;
    const by = suf.bullseyeMesh.position.y;
    const bz = suf.bullseyeMesh.position.z;
    for (let i = 0; i < bullPos.count; i += 1) {
      const wx = bullPos.getX(i) + bx;
      const wy = bullPos.getY(i) + by;
      const wz = bullPos.getZ(i) + bz;
      expect(wy, `bullseye vert #${i}`).toBeGreaterThanOrEqual(sampleSuffolkVisualY(wx, wz));
    }

    const rwPos = suf.runwayMesh.geometry.attributes.position!;
    for (let i = 0; i < rwPos.count; i += 1) {
      const x = rwPos.getX(i);
      const y = rwPos.getY(i);
      const z = rwPos.getZ(i);
      expect(y, `suffolk runway vert #${i}`).toBeGreaterThanOrEqual(sampleSuffolkVisualY(x, z));
    }

    expect(suf.ecologicalCounts.westPineBarrens).toBeGreaterThan(0);
    expect(suf.ecologicalCounts.northRangeWoods).toBeGreaterThan(0);
    expect(suf.ecologicalCounts.coastalScrub).toBeGreaterThan(0);
    expect(suf.ecologicalCounts.totalTrees).toBeGreaterThanOrEqual(1000);
    expect(suf.ecologicalCounts.coastalFarmhouses).toBe(8);
    expect(suf.ecologicalCounts.gunneryPanels).toBe(6);
    expect(suf.ecologicalCounts.navRings).toBe(5);
    expect(suf.group.getObjectByName('suffolk_farmhouse_fallback')).toBeDefined();

    // Golden nav gates: thick torus (r = 16 m), emissive-boosted shader, all 4 coastal + clearance placed.
    const ringMesh = suf.group.getObjectByName('suffolk_nav_rings') as THREE.InstancedMesh;
    expect(ringMesh).toBeDefined();
    const ringParams = (ringMesh.geometry as THREE.TorusGeometry).parameters;
    expect(ringParams.radius).toBe(16);
    expect(ringParams.tube).toBeGreaterThanOrEqual(1.4);
    const ringMat = ringMesh.material as THREE.MeshStandardMaterial;
    expect(ringMat.customProgramCacheKey()).toContain('suffolk-nav-rings-v1');
    const ringMat4 = new THREE.Matrix4();
    const ringPos = new THREE.Vector3();
    const ringScale = new THREE.Vector3();
    const ringQuat = new THREE.Quaternion();
    const expectedRings = [...SUFFOLK_LAYOUT.navRings, SUFFOLK_LAYOUT.clearanceRing];
    expect(ringMesh.count).toBe(expectedRings.length);
    for (let i = 0; i < expectedRings.length; i += 1) {
      ringMesh.getMatrixAt(i, ringMat4);
      ringMat4.decompose(ringPos, ringQuat, ringScale);
      const exp = expectedRings[i]!;
      expect(ringPos.x).toBeCloseTo(exp.x, 3);
      expect(ringPos.y).toBeCloseTo(exp.y, 3);
      expect(ringPos.z).toBeCloseTo(exp.z, 3);
      expect(ringScale.x).toBeGreaterThan(0.9);
    }
    // Active gate is luminous gold; passing it collapses it out of view.
    suf.resetRings();
    suf.update(0.016, 0.1);
    const ringColor = new THREE.Color();
    ringMesh.getColorAt(0, ringColor);
    expect(ringColor.r).toBeGreaterThan(0.9);
    expect(ringColor.g).toBeGreaterThan(0.6);
    expect(ringColor.b).toBeLessThan(0.4);
    suf.setRingState('ring_1', 'passed');
    suf.update(0.4, 1.5);
    ringMesh.getMatrixAt(0, ringMat4);
    ringMat4.decompose(ringPos, ringQuat, ringScale);
    expect(ringScale.x).toBeLessThan(0.01);
    suf.resetRings();

    // Field patchwork + hedgerows on terrain: vertex colors carry strong green variety, not a flat wash.
    const tColors = suf.terrainMesh.geometry.attributes.color!;
    const uniqueQuantized = new Set<number>();
    for (let i = 0; i < tColors.count; i += 7) {
      const qr = Math.round(tColors.getX(i) * 31);
      const qg = Math.round(tColors.getY(i) * 31);
      const qb = Math.round(tColors.getZ(i) * 31);
      uniqueQuantized.add((qr * 32 + qg) * 32 + qb);
    }
    expect(uniqueQuantized.size).toBeGreaterThanOrEqual(25);

    expect(suf.getRingState('ring_1')).toBe('active');
    expect(suf.setRingState('ring_1', 'passed')).toBe(true);
    expect(suf.getRingState('ring_1')).toBe('passed');
    expect(suf.setRingState('ring_2', 'active')).toBe(true);
    suf.update(0.1, 2.5);
    suf.resetRings();
    expect(suf.getRingState('ring_1')).toBe('active');

    expect(suf.setGunneryTargetDestroyed('gun_3', true)).toBe(true);
    expect(suf.isGunneryTargetDestroyed('gun_3')).toBe(true);
    suf.triggerBullseyeDust();
    suf.update(0.2, 2.7);
    suf.resetGunneryTargets();
    expect(suf.isGunneryTargetDestroyed('gun_3')).toBe(false);
  });

  it.each(['early kill', 'reset during load', 'offline'])('keeps Suzzara truck state through %s', async mode => {
    const loader = new AssetLoader();
    const batches = vi.spyOn(loader, 'loadInstancedAsset').mockResolvedValue(null);
    const bytes = readFileSync('public/assets/piave-truck.glb');
    const gltf = new GLTFLoader().register(() => ({
      name: 'placeholder-textures',
      async loadTexture() { return new THREE.Texture(); },
    }));
    const { scene } = await gltf.parseAsync(new Uint8Array(bytes).buffer, '');
    const source = scene.getObjectByProperty('isMesh', true) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    const color = source.material.color.clone();
    const load = vi.spyOn(loader, 'loadAssetOrProxy').mockImplementation(async (id, proxy) =>
      id === 'piave-truck' && mode !== 'offline' ? { source: 'glb', object: scene }
        : { source: 'proxy', object: proxy() });
    const world = createPrologueWorld(loader);
    function checkTrucks() {
      for (const { id, x, z, yaw } of PROLOGUE_LAYOUT.truckPositions) {
        const mesh = world.group.getObjectByName(id + '_intact') as THREE.Mesh;
        mesh.geometry.computeBoundingBox();
        const bounds = mesh.geometry.boundingBox!;
        const size = bounds.getSize(new THREE.Vector3()).multiply(mesh.scale);
        const { truckScale, truckWidth, truckLength, truckHeight } = PROLOGUE_CONFIG;
        expect(size.x).toBeCloseTo(truckWidth * truckScale);
        expect(size.y).toBeCloseTo(truckHeight * truckScale);
        expect(size.z).toBeCloseTo(truckLength * truckScale);
        expect(bounds.getCenter(new THREE.Vector3()).z).toBeCloseTo(0);
        expect(mesh.position.toArray()).toEqual([x, samplePrologueHeight(x, z), z]);
        expect(mesh.rotation.y).toBe(yaw);
      }
    }
    checkTrucks();
    const first = world.group.getObjectByName('pro_truck_1_wrecked') as THREE.Mesh;
    const fallback = first.geometry;
    const retired = vi.spyOn(fallback, 'dispose');
    world.setTargetDestroyed('pro_truck_1');
    expect(first.visible).toBe(true);
    if (mode === 'reset during load') world.resetBlast();
    await Promise.resolve();
    expect(load.mock.calls.filter(([id]) => id === 'piave-truck')).toHaveLength(1);
    expect(retired).toHaveBeenCalledTimes(mode === 'offline' ? 0 : 1);
    checkTrucks();
    expect(batches.mock.calls.slice(-2).map(([id, sites]) => [id, sites.length]))
      .toEqual([['segunda-house', 20], ['winter-farmhouse-lod', 10]]);
    for (const { id, yaw } of PROLOGUE_LAYOUT.truckPositions) {
      const live = world.group.getObjectByName(id + '_intact') as typeof source;
      const wreck = world.group.getObjectByName(id + '_wrecked') as typeof source;
      expect(live.visible).toBe(mode === 'reset during load' || id !== 'pro_truck_1');
      expect(wreck.visible).toBe(!live.visible);
      expect(wreck.rotation.toArray()).toEqual([0.08, yaw + 0.14, 0.12, 'XYZ']);
      expect(live.castShadow && live.receiveShadow && wreck.castShadow && wreck.receiveShadow).toBe(true);
      world.setTargetDestroyed(id);
      world.setTargetDestroyed(id);
      expect(wreck.visible && !live.visible).toBe(true);
      if (mode === 'offline') {
        expect(wreck.geometry).toBe(fallback);
        expect(wreck.geometry).not.toBe(live.geometry);
        expect(wreck.scale).toEqual(live.scale);
        expect(wreck.position).toEqual(live.position);
      } else {
        expect(wreck.geometry).toBe(live.geometry);
        expect(live.geometry.boundingBox!.min.y).toBeCloseTo(0);
        expect(wreck.material).not.toBe(live.material);
        expect(wreck.material.map).toBe(source.material.map);
        expect(live.material.map).toBe(source.material.map);
        expect(wreck.material.color.getHex()).toBe(0x483a32);
        expect(wreck.material.roughness).toBe(1);
        expect(live.material.color).toEqual(color);
        expect(source.material.color).toEqual(color);
        expect(wreck.scale.y).toBeCloseTo(live.scale.y * 0.62);
        expect(wreck.position.y).toBeCloseTo(live.position.y - 0.18);
      }
      world.setTargetDestroyed(id, false);
      expect(live.visible && !wreck.visible).toBe(true);
    }
  });

  it('seats Suffolk plinths and steps after yaw and swaps the proxy only after loading', async () => {
    const loader = new AssetLoader();
    const id = 'suffolk-house';
    const root = new URL('../public/', import.meta.url);
    const manifest = JSON.parse(readFileSync(new URL('assets/manifest.json', root), 'utf8'));
    const bytes = readFileSync(new URL(manifest.assets[id].url, root));
    const gltf = new GLTFLoader().register(() => ({
      name: 'placeholder-textures',
      async loadTexture() { return new THREE.Texture(); },
    }));
    const model = await gltf.parseAsync(new Uint8Array(bytes).buffer, '');
    vi.spyOn(gltf, 'loadAsync').mockResolvedValue(model);
    Object.assign(loader, { gltfLoader: gltf });
    vi.spyOn(loader, 'loadManifest').mockResolvedValue({ schema: 1, assets: { [id]: manifest.assets[id] } });
    const { group } = createSuffolkWorld(loader);
    expect(group.getObjectByName('suffolk_farmhouse_fallback')!.visible).toBe(true);
    await vi.waitFor(() => expect(group.getObjectByName('suffolk_farmhouse_fallback')).toBeUndefined());
    const batch = group.getObjectByName('suffolk_farmhouses') as THREE.InstancedMesh;
    expect(batch.count).toBe(8);
    const paint = batch.material as THREE.MeshStandardMaterial;
    expect(paint.customProgramCacheKey()).toContain('scenery-matte-clamp');
    expect(paint.customProgramCacheKey()).toContain('valley-mist');
    expect(paint.customProgramCacheKey()).not.toContain('winter');
    expect((group.getObjectByName('suffolk_hay_stooks') as THREE.InstancedMesh).count).toBe(56);
    const vertices = batch.geometry.getAttribute('position');
    const base = new Map<string, THREE.Vector3>();
    for (let i = 0; i < vertices.count; i++) {
      if (vertices.getY(i) !== 0) continue;
      const point = new THREE.Vector3().fromBufferAttribute(vertices, i);
      base.set(point.toArray().join(','), point);
    }
    expect(base.size).toBeGreaterThanOrEqual(12);
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < batch.count; i++) {
      batch.getMatrixAt(i, matrix);
      expect(matrix.getMaxScaleOnAxis()).toBeCloseTo(1.35);
      for (const point of base.values()) {
        const { x, y, z } = point.clone().applyMatrix4(matrix);
        const burial = sampleSuffolkVisualY(x, z) - y;
        expect(burial).toBeGreaterThanOrEqual(0.079);
        expect(burial).toBeLessThan(0.23 * 1.35);
      }
    }
    loader.dispose();
  });

  it('culls Suffolk field batches per camera while retaining their shadows', () => {
    const loader = new AssetLoader({ manifestUrl: 'invalid://skip' });
    const batches = vi.spyOn(loader, 'loadInstancedAsset').mockResolvedValue(null);
    vi.spyOn(loader, 'loadAssetOrProxy').mockResolvedValue({ source: 'proxy', object: new THREE.Group() });
    const plant = vi.fn<ReturnType<typeof landscape.landscapeBatch>['plant']>();
    const scenery = vi.spyOn(landscape, 'landscapeBatch').mockReturnValue({ plant, load: vi.fn() });
    try {
      createSuffolkWorld(loader);
    } finally {
      scenery.mockRestore();
    }
    const inland = plant.mock.calls.filter(([, x, z]) => x > 140 && x < 225 && z > 805 && z < 900);
    expect(inland.filter(([kind]) => kind.startsWith('coastal-pine')).length).toBeGreaterThan(5);
    expect(inland.filter(([kind]) => kind === 'dune-grass').length).toBeGreaterThan(5);
    const canopy = plant.mock.calls.filter(([kind]) => kind === 'coastal-canopy');
    expect(canopy.every(([, x, z, scale]) => fitsSuffolkCanopy(x, z, scale))).toBe(true);
    expect(canopy.filter(([, x, z]) => x > -235 && x < 10 && z > 740 && z < 1100).length).toBeGreaterThan(30);

    const grass = readGlb('wave25/dune-grass.glb');
    const position = grass.meshes![0]!.primitives[0]!.attributes!.POSITION!;
    const height = grass.accessors![position]!.max![1]!;
    const clearings = plant.mock.calls.filter(([kind, , , , , width]) => kind === 'dune-grass' && width === 1.2);
    const tallest = Math.max(...clearings.map(([, , , scale]) => scale * height));
    expect(tallest).toBeGreaterThan(1.5);
    expect(tallest).toBeLessThanOrEqual(2);
    for (const [cx, cz] of [[76, 1040], [138, 1747], [-43, 1758], [6, 1862]] as const) {
      const edge = plant.mock.calls.filter(([, x, z]) => Math.abs(x - cx) < 36 && Math.abs(z - cz) < 30);
      const straw = clearings.filter(([, x, z]) => Math.abs(x - cx) < 36 && Math.abs(z - cz) < 30);
      expect(straw.length).toBeGreaterThan(20);
      const depth = straw.map(([, , z]) => z);
      expect(Math.max(...depth) - Math.min(...depth)).toBeGreaterThan(10);
      expect(Math.min(...depth)).toBeGreaterThan(cz - 16);
      expect(Math.max(...depth)).toBeLessThan(cz + 24);
      expect(edge.some(([kind, , z, scale]) => kind === 'coastal-pine-upright' && z > cz && scale > 2.2)).toBe(true);
    }

    for (const z0 of [820, 1200, 1580, 1960]) {
      const strip = plant.mock.calls.filter(([, x, z]) => z >= z0 && z < z0 + 300 && x > 130);
      expect(strip.filter(([kind]) => kind === 'coastal-canopy').length, String(z0)).toBeGreaterThan(10);
      expect(strip.some(([kind, , , scale]) => kind === 'coastal-pine-upright' && scale > 1.6)).toBe(true);
    }

    expect(batches.mock.calls.map(([id]) => id).sort()).toEqual(['barrel01', 'boxes01', 'hangar02', 'suffolk-house']);
    for (const [id, , , , options] of batches.mock.calls) {
      expect(options, id).toMatchObject({ frustumCulled: true, castShadow: true, receiveShadow: true });
    }
  });

  it('budgets Prologue and the loaded Suffolk approach with all five plant batches', async () => {
    const pro = createPrologueWorld();
    const assets = new AssetLoader();
    vi.spyOn(assets, 'loadInstancedAsset').mockResolvedValue(null);
    vi.spyOn(assets, 'loadAssetOrProxy').mockResolvedValue({ source: 'proxy', object: new THREE.Group() });
    const loader = new GLTFLoader();
    const load = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(url =>
      loader.parseAsync(new Uint8Array(readFileSync(new URL(url))).buffer, ''));
    vi.stubGlobal('document', {
      baseURI: new URL('../public/', import.meta.url).href,
      createElement: () => ({ getContext: () => null }),
    });
    let suf;
    try {
      suf = createSuffolkWorld(assets);
      await Promise.all(load.mock.results.map(result => result.value));
    } finally {
      vi.unstubAllGlobals();
      load.mockRestore();
      assets.dispose();
    }
    const counts = { 'dune-grass': 3875, 'low-shrub': 843, 'coastal-canopy': 1210,
      'coastal-pine-spread': 267, 'coastal-pine-upright': 432 };
    let loaded = 0;
    for (const [id, count] of Object.entries(counts)) {
      const mesh = suf.group.getObjectByName('grove-' + id) as THREE.InstancedMesh;
      expect(mesh.count, id).toBe(count);
      expect(geometryTriCount(mesh.geometry)).toBe(parseGlbTriangleCount('wave25/' + id + '.glb'));
      loaded += mesh.count * geometryTriCount(mesh.geometry);
    }
    expect(loaded).toBeLessThanOrEqual(1_183_633);
    const grass = suf.group.getObjectByName('grove-dune-grass') as THREE.InstancedMesh;
    const tint = new THREE.Color(), pose = new THREE.Matrix4();
    let clearing = 0;
    for (let i = 0; i < grass.count; i++) {
      grass.getColorAt(i, tint);
      if (tint.r <= 7) continue;
      clearing++;
      grass.getMatrixAt(i, pose);
      const x = pose.elements[12], z = pose.elements[14], r = pose.elements[5] * 0.56;
      const foundation = Math.min(sampleSuffolkVisualY(x, z), sampleSuffolkVisualY(x - r, z - r),
        sampleSuffolkVisualY(x - r, z + r), sampleSuffolkVisualY(x + r, z - r), sampleSuffolkVisualY(x + r, z + r));
      expect(pose.elements[13]).toBeCloseTo(foundation - 0.08, 3);
    }
    expect(clearing).toBe(3084);

    const p47Tris = parseGlbTriangleCount('p47.glb');
    const prologueGlbTris =
      p47Tris * 3 +
      Math.max(parseGlbTriangleCount('hangar01.glb') + parseGlbTriangleCount('bay.glb'), parseGlbTriangleCount('ruin.glb')) +
      parseGlbTriangleCount('ammo_depot.glb') * 3 +
      parseGlbTriangleCount('bunker.glb') * 3 +
      parseGlbTriangleCount('suzzara-flak-pit.glb') * PROLOGUE_LAYOUT.flakPositions.length +
      Math.max(parseGlbTriangleCount('flak88.glb'), parseGlbTriangleCount('suzzara-flak-wreck.glb')) * PROLOGUE_LAYOUT.flakPositions.length +
      parseGlbTriangleCount('wave25/broadleaf.glb') * (pro.ecologicalCounts.orchardTrees + pro.ecologicalCounts.roadsideTrees) +
      parseGlbTriangleCount('wave25/dune-grass.glb') * pro.ecologicalCounts.reedClumps +
      parseGlbTriangleCount('wave25/poplar.glb') * (pro.ecologicalCounts.bankTrees + pro.ecologicalCounts.pitPoplars) +
      parseGlbTriangleCount('wave25/low-shrub.glb') * pro.ecologicalCounts.shrubs +
      parseGlbTriangleCount('wave25/turf-revetment.glb') * 4 +
      parseGlbTriangleCount('barrel01.glb') * 12 +
      parseGlbTriangleCount('boxes01.glb') * 10 +
      parseGlbTriangleCount('barricade01.glb') * 7 +
      parseGlbTriangleCount('crate.glb') * 12 +
      parseGlbTriangleCount('piave-truck.glb') * PROLOGUE_LAYOUT.truckPositions.length +
      parseGlbTriangleCount('segunda-house.glb') * pro.ecologicalCounts.hamletHouses +
      parseGlbTriangleCount('winter-farmhouse-lod.glb') * pro.ecologicalCounts.slopeFarmhouses;

    const suffolkGlbTris =
      p47Tris * 2 +
      parseGlbTriangleCount('hangar02.glb') * 6 +
      parseGlbTriangleCount('tower.glb') * 1 +
      parseGlbTriangleCount('suffolk-house.glb') * 8 +
      parseGlbTriangleCount('barrel01.glb') * 10 +
      parseGlbTriangleCount('boxes01.glb') * 10;

    const prologueTotalTris = prologueGlbTris + groupProceduralTris(pro.group);
    const camera = new ChaseCameraController(844 / 390).camera;
    camera.position.set(76, 25, 960);
    camera.lookAt(76, -12, 1170);
    camera.updateMatrixWorld();
    const view = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const update of suf.sceneryBatches) update(view, null);
    expect(grass.count).toBeGreaterThan(0);
    expect(grass.count).toBeLessThan(counts['dune-grass']);
    const suffolkTotalTris = suffolkGlbTris + groupProceduralTris(suf.group);

    expect(pro.ecologicalCounts.orchardTrees + pro.ecologicalCounts.roadsideTrees).toBe(67);
    expect(pro.ecologicalCounts.bankTrees + pro.ecologicalCounts.pitPoplars).toBe(33);
    expect(pro.ecologicalCounts.reedClumps).toBe(31);
    expect(pro.ecologicalCounts.shrubs).toBe(456);
    expect(prologueTotalTris).toBeLessThan(1_300_000);
    expect(suffolkTotalTris).toBeLessThan(1_300_000);
  });

  it('isolates delayed Piave art and retries a failed sky on re-entry', async () => {
    const world = new PoValleyWorldScene(new AssetLoader({ manifestUrl: 'invalid://skip' }));
    const frame = buildWorldRenderState(createInitialGameState(), 1);
    const camera = new THREE.PerspectiveCamera();
    const dome = world['skyDome'];
    const gradient = dome.material;
    const clouds = new THREE.Texture();
    const peaks = new THREE.Texture();
    let finish!: (texture: THREE.Texture) => void;
    const load = vi.fn<(url: string) => Promise<THREE.Texture>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('still offline'))
      .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(clouds);
    const textures = vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockImplementation(url =>
      url.includes('/wave25-sky/') ? load(url) : Promise.resolve(new THREE.Texture()));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sync = () => {
      vi.stubGlobal('document', { baseURI: 'https://example.test/' });
      try {
        world.syncFromState(frame, camera);
      } finally {
        vi.unstubAllGlobals();
      }
    };
    try {
      frame.screen = 'menu';
      sync();
      expect(load).not.toHaveBeenCalled();
      frame.screen = 'mission';
      sync();
      await vi.waitFor(() => expect(warn).toHaveBeenCalledWith('Using gradient sky', expect.any(Error)));
      expect(dome.material).toBe(gradient);
      expect(world.failedPanorama).toBe('piave-dolomites.png');
      vi.stubGlobal('document', { baseURI: 'https://example.test/' });
      try {
        world.retryAssets();
        world.retryAssets();
      } finally {
        vi.unstubAllGlobals();
      }
      await vi.waitFor(() => expect(world.failedPanorama).toBe('piave-dolomites.png'));
      expect(load).toHaveBeenCalledTimes(2);
      world.setTheatre('piave');
      expect(world.failedPanorama).toBeUndefined();
      sync();
      expect(load.mock.calls[2]?.[0]).toMatch(/piave-dolomites\.png$/);
      world.setTheatre('suffolk');
      sync();
      const uniforms = world['paintedSky'].uniforms;
      await vi.waitFor(() => expect(uniforms.panorama!.value).toBe(clouds));
      finish(peaks);
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(uniforms.panorama!.value).toBe(clouds);
      expect(uniforms.piave!.value).toBe(false);
      world.setTheatre('piave');
      sync();
      await vi.waitFor(() => expect(uniforms.panorama!.value).toBe(peaks));
      expect(uniforms.piave!.value).toBe(true);
      expect(peaks.anisotropy).toBe(8);
      expect(clouds.anisotropy).toBe(1);
      camera.position.y = 66;
      sync();
      expect(uniforms.horizonDrop!.value).toBeCloseTo(66 / (world.scene.fog as THREE.Fog).far, 6);
      const terrain = world.scene.getObjectByName('po_valley_terrain') as THREE.Mesh;
      expect(terrain.renderOrder).toBeGreaterThan(dome.renderOrder);
      expect((terrain.material as THREE.Material).blending).toBe(THREE.CustomBlending);
      expect(load).toHaveBeenCalledTimes(4);
    } finally {
      textures.mockRestore();
      warn.mockRestore();
    }
  });

  it('wires waving flagpoles, plaque, and PoValleyWorldScene 3-theatre switching without clobbering dusk/midday', () => {
    const flags = createFlagpolesGroup([
      { x: -10, groundY: 0, z: 0, flag: 'usa_1944' },
      { x: 10, groundY: 0, z: 0, flag: 'brazil_1944' },
    ]);
    const flagMesh = flags.getObjectByName('airfield_flag_brazil_1944') as THREE.Mesh;
    expect(flagMesh).toBeDefined();
    const flagMat = flagMesh.material as THREE.MeshStandardMaterial;
    expect(flagMat.customProgramCacheKey()).toContain('flag-flutter-v1');
    expect(flagMat.customProgramCacheKey()).toContain('valley-mist-v15');
    updateAirfieldFlags(3.25);
    expect(SHARED_FLAG_TIME.value).toBe(3.25);

    const plaque = createSentaAPuaPlaque({ x: 0, groundY: 0, z: 0, freestanding: true });
    expect(plaque.getObjectByName('senta_a_pua_plaque_emblem')).toBeDefined();

    const loader = new AssetLoader({ manifestUrl: 'invalid://skip' });
    const world = new PoValleyWorldScene(loader, { shadowMapSize: 512 });
    try {
      expect(world.getTheatre()).toBe('piave');

      world.setTheatre('prologue');
      expect(world.getTheatre()).toBe('prologue');
      const fog = world.scene.fog as THREE.Fog;
      expect(fog.near).toBe(450);
      expect(fog.far).toBe(4200);
      expect(SHARED_VALLEY_MIST.value).toBeCloseTo(0.75, 4);
      expect(SHARED_VALLEY_MIST_UNIFORMS.uMistFarRamp.value).toBeCloseTo(0.34, 4);

      // Remote Piave live-tuning arrival must NOT overwrite Prologue dusk fog.
      world.applyLiveTuning(mergeLiveTuning({ fogNear: 280, fogFar: 3100, mistStrength: 1.0 }));
      expect(fog.near).toBe(450);
      expect(fog.far).toBe(4200);
      expect(SHARED_VALLEY_MIST.value).toBeCloseTo(0.75, 4);

      world.triggerPrologueBlast();
      expect(world.getPrologueWorld().isBlastTriggered()).toBe(true);
      world.resetPrologueBlast();
      expect(world.getPrologueWorld().isBlastTriggered()).toBe(false);

      world.setTheatre('suffolk');
      expect(world.getTheatre()).toBe('suffolk');
      expect(fog.near).toBe(1200);
      expect(fog.far).toBe(7200);
      expect(SHARED_VALLEY_MIST.value).toBeCloseTo(0.15, 4);

      world.setTheatre('piave');
      expect(world.getTheatre()).toBe('piave');
      expect(fog.near).toBe(280);
      expect(fog.far).toBe(3100);
      expect(SHARED_VALLEY_MIST.value).toBeCloseTo(1.0, 4);
    } finally {
      world.setTheatre('piave');
      world.applyLiveTuning(mergeLiveTuning());
    }
  });

  it('keeps the chase camera projection upright when the blast VFX FOV boost is applied per frame (Wave 21 P1)', () => {
    const makePlayer = () => ({
      pos: { x: 0, y: 150, z: 3720 },
      rotationDeg: { x: 0, y: 180, z: 0 },
      propAngle: 0,
      speed: 58,
      throttle: 0.8,
      altitudeAgl: 150,
      health: 100,
      maxHealth: 100,
      ammo: 720,
      maxAmmo: 720,
      isDead: false,
      lookYawDeg: 0,
    });

    for (const [w, h] of [
      [1280, 720],
      [844, 390],
    ] as const) {
      const ctrl = new ChaseCameraController(w / h);
      const cam = ctrl.camera;
      const initialBaseFov = cam.fov;
      expect(initialBaseFov).toBeGreaterThan(44);
      expect(initialBaseFov).toBeLessThanOrEqual(56);
      ctrl.snapToPlayer(makePlayer());
      expect(cam.projectionMatrix.elements[5]).toBeGreaterThan(0);

      // Mirror main.ts syncAll(): controller.update() then add canopy-oil FOV boost on top.
      const vfx = new CanopyOilVfx();
      const dt = 1 / 60;
      vfx.trigger();
      let maxFov = 0;
      let minM11 = Number.POSITIVE_INFINITY;
      for (let frame = 0; frame < 130; frame += 1) {
        vfx.update(dt);
        ctrl.update(makePlayer(), dt, 0, null);
        if (vfx.isActive()) {
          cam.fov = cam.fov + vfx.getFovBoost();
          cam.updateProjectionMatrix();
        }
        maxFov = Math.max(maxFov, cam.fov);
        minM11 = Math.min(minM11, cam.projectionMatrix.elements[5]);
        if (frame === 50) vfx.reset();
      }
      // Boost decays over the 2.15 s blast: accumulated FOV must never approach 180 deg (flip threshold).
      expect(maxFov).toBeLessThanOrEqual(initialBaseFov + 6.01);
      expect(minM11).toBeGreaterThan(0);
      expect(cam.fov).toBeCloseTo(initialBaseFov, 3);
      expect(cam.projectionMatrix.elements[5]).toBeGreaterThan(0);

      // Even if an external caller leaves a corrupted FOV/projection, the next update restores it.
      cam.fov = 185.53;
      cam.updateProjectionMatrix();
      expect(cam.projectionMatrix.elements[5]).toBeLessThan(0);
      ctrl.update(makePlayer(), dt, 0, null);
      expect(cam.fov).toBeCloseTo(initialBaseFov, 3);
      expect(cam.projectionMatrix.elements[5]).toBeGreaterThan(0);
      cam.fov = 185.53;
      cam.updateProjectionMatrix();
      ctrl.snapToPlayer(makePlayer());
      expect(cam.fov).toBeCloseTo(initialBaseFov, 3);
      expect(cam.projectionMatrix.elements[5]).toBeGreaterThan(0);
    }
  });

  it('progresses CanopyOilVfx through impact flash, oil strike, drip, blackout, shake/FOV decay, and reset', () => {
    const vfx = new CanopyOilVfx();
    expect(vfx.isActive()).toBe(false);
    expect(vfx.isComplete()).toBe(false);
    expect(vfx.getFovBoost()).toBe(0);

    vfx.trigger();
    expect(vfx.isActive()).toBe(true);

    // Peak amber flash at 0.08 s.
    vfx.update(0.08);
    const atFlash = vfx.getSnapshot();
    expect(atFlash.flashOpacity).toBeCloseTo(0.92, 2);
    expect(atFlash.oilOpacity).toBe(0);

    // Oil strike at 0.18 s.
    vfx.update(0.1);
    const atStrike = vfx.getSnapshot();
    expect(atStrike.oilOpacity).toBeGreaterThan(0.95);
    expect(atStrike.oilScale).toBeGreaterThan(1.0);
    expect(atStrike.sootOpacity).toBeGreaterThanOrEqual(0.85);
    expect(vfx.getFovBoost()).toBeGreaterThan(4.5);
    const shake = vfx.getCameraShakeOffset();
    expect(Math.hypot(shake.pitchDeg, shake.rollDeg, shake.yawDeg)).toBeGreaterThan(0.5);

    // Drip and blackout at 1.45 s.
    vfx.update(1.27);
    const atDrip = vfx.getSnapshot();
    expect(atDrip.oilDripPx).toBeGreaterThan(15);
    expect(atDrip.blackoutOpacity).toBeGreaterThan(0.65);
    expect(atDrip.hudOpacity).toBeLessThan(0.35);
    expect(vfx.getFovBoost()).toBe(0);

    // Completion at 2.15 s.
    vfx.update(CANOPY_OIL_DURATION_SEC - 1.45 + 0.02);
    expect(vfx.isComplete()).toBe(true);
    expect(vfx.getSnapshot().blackoutOpacity).toBeCloseTo(0.98, 2);

    vfx.reset();
    expect(vfx.isActive()).toBe(false);
    expect(vfx.isComplete()).toBe(false);
    expect(vfx.getElapsedSec()).toBe(0);
  });
});
