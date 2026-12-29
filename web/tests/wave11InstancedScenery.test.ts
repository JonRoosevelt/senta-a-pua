import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { PoValleyWorldScene } from '../src/world/worldScene.ts';
import { TARGETS_CONFIG } from '../src/combat/config.ts';
import { railXAtZ } from '../src/combat/railPath.ts';
import { AssetLoader, type AssetManifest } from '../src/render/assetLoader.ts';
import { createAirfieldStructures } from '../src/world/airfieldProps.ts';
import { createCountryside } from '../src/world/countryside.ts';
import {
  createEmptyWorldPropPlacements,
  createGermanScrambleStrip,
  createItalianVillages,
  getPiaveCenterZ,
  piaveScenery,
  samplePoValleyVisualY,
  type WorldPropPlacements,
} from '../src/world/poValley.ts';

interface NodeFsSubset {
  readdirSync(path: URL): string[];
  readFileSync(path: URL): Uint8Array;
  readFileSync(path: URL, encoding: 'utf8'): string;
}

interface GlbJsonChunk {
  meshes?: Array<{
    primitives?: Array<{
      indices?: number;
      attributes?: { POSITION?: number };
    }>;
  }>;
  accessors?: Array<{ count?: number }>;
  materials?: Array<{ emissiveTexture?: unknown }>;
}

interface GlbInspection {
  meshCount: number;
  primitiveCount: number;
  materialCount: number;
  emissiveTextureCount: number;
  triangles: number;
}

const INSTANCED_KEYS: ReadonlyArray<keyof WorldPropPlacements> = [
  'piave-truck',
  'house01',
  'village_building',
  'farmhouse',
  'church',
  'church01',
  'ammo_depot',
  'bunker',
  'barrel01',
  'boxes01',
  'barricade01',
];

function inspectGlbBytes(bytes: Uint8Array): GlbInspection {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) {
    throw new Error('Invalid GLB header');
  }
  const chunkLen = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a) {
    throw new Error('GLB chunk 0 is not JSON');
  }
  const gltf = JSON.parse(
    new TextDecoder('utf8').decode(bytes.subarray(20, 20 + chunkLen)),
  ) as GlbJsonChunk;
  const meshes = gltf.meshes ?? [];
  const accessors = gltf.accessors ?? [];
  const materials = gltf.materials ?? [];
  let primitiveCount = 0;
  let triangles = 0;
  for (const mesh of meshes) {
    for (const prim of mesh.primitives ?? []) {
      primitiveCount += 1;
      const accessorIdx = prim.indices !== undefined ? prim.indices : prim.attributes?.POSITION;
      const count = accessorIdx !== undefined ? (accessors[accessorIdx]?.count ?? 0) : 0;
      triangles += Math.round(count / 3);
    }
  }
  const emissiveTextureCount = materials.filter((m) => m.emissiveTexture !== undefined).length;
  return {
    meshCount: meshes.length,
    primitiveCount,
    materialCount: materials.length,
    emissiveTextureCount,
    triangles,
  };
}

async function loadNodeFs(): Promise<NodeFsSubset> {
  const fsSpec = 'node:fs';
  return (await import(/* @vite-ignore */ fsSpec)) as unknown as NodeFsSubset;
}

describe('Wave 11 instanced Godot buildings & props', () => {
  it('populates all Piave batches with slope-grounded, clear transforms within real GLB tri budget', async () => {
    const fsMod = await loadNodeFs();
    const placements = createEmptyWorldPropPlacements();
    createItalianVillages(placements);
    createGermanScrambleStrip(placements);
    createAirfieldStructures(undefined, placements);
    createCountryside(placements);

    const glbStats = new Map<string, GlbInspection>();
    expect(INSTANCED_KEYS.slice(0, 6).map(key => {
      const { id, sites } = piaveScenery(key, placements);
      return [id, sites.length];
    })).toEqual([
      ['piave-truck', 8], ['segunda-house', 28], ['segunda-house', 2],
      ['winter-farmhouse-lod', 10], ['seconda-church', 2], ['seconda-church', 3],
    ]);
    const ids = INSTANCED_KEYS.map(key => piaveScenery(key, placements).id);
    for (const key of new Set([...ids, 'hangar02'])) {
      const url = new URL(`../public/assets/${key}.glb`, import.meta.url);
      const info = inspectGlbBytes(fsMod.readFileSync(url));
      expect(info.meshCount, `${key} meshCount`).toBe(1);
      expect(info.primitiveCount, `${key} primitiveCount`).toBe(1);
      expect(info.materialCount, `${key} materialCount`).toBe(1);
      expect(info.emissiveTextureCount, `${key} emissiveTextureCount`).toBe(0);
      expect(info.triangles, `${key} triangles`).toBeGreaterThan(0);
      glbStats.set(key, info);
    }

    let totalInstancedTris = 0;
    for (const key of INSTANCED_KEYS) {
      const { id, sites: list } = piaveScenery(key, placements);
      expect(list.length, `${key} should have >= 1 instance`).toBeGreaterThan(0);
      totalInstancedTris += list.length * glbStats.get(id)!.triangles;

      for (const t of list) {
        const { x, y, z } = t.pos;
        const onRunwayTarmac = Math.abs(x) < 23 && z > -760 && z < 140;
        expect(onRunwayTarmac, `${key} at (${x}, ${z}) overlaps runway`).toBe(false);
        expect(Math.abs(z - getPiaveCenterZ(x)), `${key} at (${x}, ${z}) in Piave`).toBeGreaterThanOrEqual(150);
        expect(Math.abs(x - railXAtZ(z)), `${key} at (${x}, ${z}) on rail`).toBeGreaterThanOrEqual(20);
        for (const flak of TARGETS_CONFIG.flakPositions) {
          expect(
            Math.hypot(x - flak.pos.x, z - flak.pos.z),
            `${key} at (${x}, ${z}) crowds ${flak.id}`,
          ).toBeGreaterThanOrEqual(16);
        }

        if (key === 'piave-truck') {
          if (z < 0) {
            expect(y).toBeCloseTo(0.085);
            expect(Math.cos(t.rotY)).toBeLessThan(0);
            expect(placements.boxes01.every(crate => Math.hypot(x - crate.pos.x, z - crate.pos.z) > 5)).toBe(true);
          } else {
            expect(y).toBeCloseTo(samplePoValleyVisualY(x, z), 0);
          }
          continue;
        }
        const centerY = samplePoValleyVisualY(x, z);
        expect(y, `${key} at (${x}, ${z}) floats above terrain`).toBeLessThanOrEqual(centerY + 0.06);
        if (centerY > 1.5) {
          const r = key === 'barrel01' || key === 'boxes01' || key === 'barricade01' ? 1.0 : 4.0;
          const minCorner = Math.min(
            samplePoValleyVisualY(x - r, z - r),
            samplePoValleyVisualY(x + r, z - r),
            samplePoValleyVisualY(x - r, z + r),
            samplePoValleyVisualY(x + r, z + r),
          );
          expect(y, `${key} at (${x}, ${z}) has floating downhill corner`).toBeLessThanOrEqual(minCorner);
        }
      }
    }

    expect(totalInstancedTris).toBeLessThanOrEqual(1_000_000);
  });

  it('keeps Piave farms independent of failed house and church batches', async () => {
    const loader = new AssetLoader();
    const id = 'winter-farmhouse-lod';
    const farm = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    Object.assign(loader, { templateCache: new Map([[id, Promise.resolve(farm)]]) });
    vi.spyOn(loader, 'loadManifest').mockResolvedValue({ schema: 1, assets: { [id]: { url: './assets/' + id + '.glb' } } });
    const requests = vi.spyOn(loader, 'loadInstancedAsset');
    const world = new PoValleyWorldScene(loader);
    await Promise.all(requests.mock.results.map(result => result.value));
    const ids = requests.mock.calls.map(([key]) => key);
    expect(ids).toEqual(expect.arrayContaining(['segunda-house', 'seconda-church', id]));
    for (const retired of ['house01', 'farmhouse', 'church', 'church01', 'village_building']) {
      expect(ids).not.toContain(retired);
    }
    const batch = world.scene.getObjectByName('scenery_farmhouse') as THREE.InstancedMesh;
    expect(batch.count).toBe(10);
    expect(batch.material).not.toBe(farm.material);
    expect((batch.material as THREE.Material).customProgramCacheKey()).not.toContain('winter');
    expect(world.scene.getObjectByName('scenery_house01')).toBeUndefined();
    loader.dispose();
  });

  it('builds one matte-clamped InstancedMesh per key and hides fallback only on load success', async () => {
    const loader = new AssetLoader();
    const manifest: AssetManifest = {
      schema: 1,
      assets: {
        'segunda-house': { url: './assets/segunda-house.glb' },
      },
    };
    const stubMat = new THREE.MeshStandardMaterial({ roughness: 0.25, metalness: 0.8 });
    const stubMesh = new THREE.Mesh(new THREE.BoxGeometry(10, 7, 7), stubMat);
    const stubTemplate = new THREE.Group();
    stubTemplate.add(stubMesh);

    const internal = loader as unknown as {
      manifestPromise: Promise<AssetManifest | null> | null;
      templateCache: Map<string, Promise<THREE.Object3D>>;
    };
    internal.manifestPromise = Promise.resolve(manifest);
    internal.templateCache.set('segunda-house', Promise.resolve(stubTemplate));

    const parent = new THREE.Group();
    const fallback = new THREE.Group();
    const result = await loader.loadInstancedAsset(
      'segunda-house',
      [
        { pos: { x: 10, y: 0, z: 20 }, rotY: 0.5, scale: 1.1 },
        { pos: { x: -15, y: 2, z: 40 }, rotY: -0.25, scale: { x: 1, y: 1.2, z: 1 } },
      ],
      parent,
      fallback,
      { name: 'scenery_house01', matteClamp: true },
    );

    expect(result).toBeInstanceOf(THREE.InstancedMesh);
    expect(result?.count).toBe(2);
    expect(result?.castShadow).toBe(true);
    expect(result?.receiveShadow).toBe(true);
    expect(result?.frustumCulled).toBe(false);
    expect(parent.children).toContain(result);
    expect(fallback.visible).toBe(false);
    expect(stubMat.roughness).toBeGreaterThanOrEqual(0.8);
    expect(stubMat.metalness).toBeLessThanOrEqual(0.1);

    const fixed = await loader.loadInstancedAsset(
      'segunda-house',
      [
        { pos: { x: 0, y: 0, z: -100 }, rotY: 0 },
        { pos: { x: 0, y: 0, z: 100 }, rotY: Math.PI / 2, scale: { x: 2, y: 1, z: 1 } },
      ],
      parent,
      undefined,
      { frustumCulled: true },
    );
    expect(fixed?.frustumCulled).toBe(true);
    expect(fixed?.boundingSphere?.containsPoint(new THREE.Vector3(0, 0, -103.5))).toBe(true);
    expect(fixed?.boundingSphere?.containsPoint(new THREE.Vector3(0, 0, 110))).toBe(true);

    const missingFallback = new THREE.Group();
    const missing = await loader.loadInstancedAsset(
      'missing_key',
      [{ pos: { x: 0, y: 0, z: 0 }, rotY: 0 }],
      parent,
      missingFallback,
    );
    expect(missing).toBeNull();
    expect(missingFallback.visible).toBe(true);

    stubMesh.geometry.dispose();
    stubMat.dispose();
    loader.dispose();
  });

  it('matches the manifest to the GLBs shipped in public/assets/', async () => {
    const fsMod = await loadNodeFs();
    const manifestUrl = new URL('../public/assets/manifest.json', import.meta.url);
    const manifest = JSON.parse(fsMod.readFileSync(manifestUrl, 'utf8')) as AssetManifest;
    const shipped = fsMod.readdirSync(new URL('.', manifestUrl)).filter(file => file.endsWith('.glb'));
    const registered = Object.values(manifest.assets).map(asset => asset.url);
    expect(registered.sort()).toEqual(shipped.map(file => `./assets/${file}`).sort());
  });
});
