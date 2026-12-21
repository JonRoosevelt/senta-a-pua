import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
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
  samplePoValleyVisualY,
  type WorldPropPlacements,
} from '../src/world/poValley.ts';

interface NodeFsSubset {
  existsSync(path: URL): boolean;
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

const WAVE11_GLB_KEYS: ReadonlyArray<string> = [...INSTANCED_KEYS, 'hangar02'];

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
  it('populates all 10 shared instanced keys with slope-grounded, clear transforms within real GLB tri budget', async () => {
    const fsMod = await loadNodeFs();
    const placements = createEmptyWorldPropPlacements();
    createItalianVillages(placements);
    createGermanScrambleStrip(placements);
    createAirfieldStructures(undefined, placements);
    createCountryside(placements);

    const glbStats = new Map<string, GlbInspection>();
    for (const key of WAVE11_GLB_KEYS) {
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
      const list = placements[key];
      expect(list.length, `${key} should have >= 1 instance`).toBeGreaterThan(0);
      totalInstancedTris += list.length * glbStats.get(key)!.triangles;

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

  it('builds one matte-clamped InstancedMesh per key and hides fallback only on load success', async () => {
    const loader = new AssetLoader();
    const manifest: AssetManifest = {
      schema: 1,
      assets: {
        house01: { url: './assets/house01.glb' },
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
    internal.templateCache.set('house01', Promise.resolve(stubTemplate));

    const parent = new THREE.Group();
    const fallback = new THREE.Group();
    const result = await loader.loadInstancedAsset(
      'house01',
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
      'house01',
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

  it('has all 19 manifest GLB files present on disk in public/assets/', async () => {
    const fsMod = await loadNodeFs();
    const manifestUrl = new URL('../public/assets/manifest.json', import.meta.url);
    const manifest = JSON.parse(fsMod.readFileSync(manifestUrl, 'utf8')) as AssetManifest;
    const keys = Object.keys(manifest.assets);
    expect(keys.length).toBe(19);
    for (const key of keys) {
      const rel = manifest.assets[key]!.url.replace(/^\.\//, '');
      const assetUrl = new URL(`../public/${rel}`, import.meta.url);
      expect(fsMod.existsSync(assetUrl), `${key} missing at ${rel}`).toBe(true);
    }
  });
});
