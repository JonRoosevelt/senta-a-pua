import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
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
import { createPrologueWorld } from '../src/world/prologueWorld.ts';
import { FLIGHT_CONFIG } from '../src/flight/config.ts';
import { SUFFOLK_RETURN } from '../src/mission/campaignRunways.ts';
import { SUFFOLK_CONFIG } from '../src/mission/suffolkConfig.ts';
import { createCheckeredBullseyeTexture, createSuffolkWorld, sampleSuffolkVisualY } from '../src/world/suffolkWorld.ts';
import {
  computeCombinedFogMistOpacity,
  PROLOGUE_LAYOUT,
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
  accessors?: Array<{ count: number }>;
  meshes?: Array<{
    primitives: Array<{
      indices?: number;
      attributes?: { POSITION?: number };
    }>;
  }>;
}

function parseGlbTriangleCount(relAssetName: string): number {
  const path = fileURLToPath(new URL(`../public/assets/${relAssetName}`, import.meta.url));
  const buf = readFileSync(path);
  const magic = buf.readUInt32LE(0);
  if (magic !== 0x46546c67) {
    throw new Error(`Invalid GLB header in ${relAssetName}`);
  }
  const jsonLen = buf.readUInt32LE(12);
  const jsonChunk = buf.subarray(20, 20 + jsonLen).toString('utf8');
  const gltf = JSON.parse(jsonChunk) as GltfJson;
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

  it('enforces upward normals, zero below-terrain road verts, ecological counts, and blast state on Prologue', () => {
    const pro = createPrologueWorld();
    assertAllTrianglesFaceUp(pro.terrainMesh, 'prologue_terrain', 0.5);
    assertAllTrianglesFaceUp(pro.roadMesh, 'prologue_road', 0.5);

    const terrain = pro.terrainMesh.geometry;
    const face = new THREE.Triangle();
    const center = new THREE.Vector3();
    for (let i = 0; i < terrain.index!.count; i += 291) {
      face.setFromAttributeAndIndices(terrain.attributes.position!,
        terrain.index!.getX(i), terrain.index!.getX(i + 1), terrain.index!.getX(i + 2),
      );
      face.getMidpoint(center);
      expect(samplePrologueHeight(center.x, center.z)).toBeCloseTo(center.y, 5);
    }

    const roadPos = pro.roadMesh.geometry.attributes.position!;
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
    for (let i = 0; i < rows.count; i++) {
      rows.getMatrixAt(i, matrix);
      const { x, y, z } = new THREE.Vector3().setFromMatrixPosition(matrix);
      expect(y + 0.2).toBeCloseTo(samplePrologueHeight(x, z), 3);
      if (z > 1600 && z < 2050) expect(Math.abs(x)).toBeGreaterThan(165);
    }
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
      new THREE.Matrix4().makeOrthographic(-500, 500, 150, -150, -2000, 0),
    );
    const light = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().makeOrthographic(-200, 200, 115, -115, -1100, -900),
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

  it('culls Suffolk field batches per camera while retaining their shadows', () => {
    const loader = new AssetLoader({ manifestUrl: 'invalid://skip' });
    const batches = vi.spyOn(loader, 'loadInstancedAsset').mockResolvedValue(null);
    vi.spyOn(loader, 'loadAssetOrProxy').mockResolvedValue({ source: 'proxy', object: new THREE.Group() });
    createSuffolkWorld(loader);

    expect(batches.mock.calls.map(([id]) => id).sort()).toEqual(['barrel01', 'boxes01', 'hangar02', 'house01']);
    for (const [id, , , , options] of batches.mock.calls) {
      expect(options, id).toMatchObject({ frustumCulled: true, castShadow: true, receiveShadow: true });
    }
  });

  it('verifies binary GLB triangle counts keep Prologue and Suffolk well below 1.30M tris', () => {
    const pro = createPrologueWorld();
    const suf = createSuffolkWorld();

    const p47Tris = parseGlbTriangleCount('p47.glb');
    const prologueGlbTris =
      p47Tris * 3 +
      parseGlbTriangleCount('hangar01.glb') * 1 +
      parseGlbTriangleCount('ammo_depot.glb') * 3 +
      parseGlbTriangleCount('bunker.glb') * 3 +
      parseGlbTriangleCount('flak88.glb') * PROLOGUE_LAYOUT.flakPositions.length +
      parseGlbTriangleCount('wave25/broadleaf.glb') * pro.ecologicalCounts.orchardTrees +
      parseGlbTriangleCount('wave25/poplar.glb') * (pro.ecologicalCounts.bankTrees + pro.ecologicalCounts.pitPoplars) +
      parseGlbTriangleCount('wave25/low-shrub.glb') * 226 +
      parseGlbTriangleCount('wave25/turf-revetment.glb') * 4 +
      parseGlbTriangleCount('barrel01.glb') * 12 +
      parseGlbTriangleCount('boxes01.glb') * 10 +
      parseGlbTriangleCount('barricade01.glb') * 7 +
      parseGlbTriangleCount('house01.glb') * pro.ecologicalCounts.hamletHouses +
      parseGlbTriangleCount('farmhouse.glb') * pro.ecologicalCounts.slopeFarmhouses;

    const suffolkGlbTris =
      p47Tris * 2 +
      parseGlbTriangleCount('hangar02.glb') * 6 +
      parseGlbTriangleCount('tower.glb') * 1 +
      parseGlbTriangleCount('house01.glb') * 8 +
      parseGlbTriangleCount('barrel01.glb') * 10 +
      parseGlbTriangleCount('boxes01.glb') * 10;

    const prologueTotalTris = prologueGlbTris + groupProceduralTris(pro.group);
    const suffolkTotalTris = suffolkGlbTris + groupProceduralTris(suf.group);

    expect(prologueGlbTris).toBeGreaterThan(400_000);
    expect(suffolkGlbTris).toBeGreaterThan(150_000);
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
    const load = vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync')
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(clouds);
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
      world.setTheatre('piave');
      sync();
      expect(load.mock.calls[1]?.[0]).toMatch(/piave-dolomites\.png$/);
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
      expect(load).toHaveBeenCalledTimes(3);
    } finally {
      load.mockRestore();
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
