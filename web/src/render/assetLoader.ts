import { FailedAssets, paintedScene, sceneryFailures } from './assetRecovery.ts';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export interface AssetManifestEntry {
  url: string;
  scale?: [number, number, number];
  rotationDeg?: [number, number, number];
  lodUrls?: string[];
}

export interface AssetManifest {
  schema: number;
  assets: Record<string, AssetManifestEntry>;
}

export interface LoadedAssetResult {
  object: THREE.Object3D;
  source: 'glb' | 'proxy';
}

export interface InstancedAssetTransform {
  pos: { x: number; y: number; z: number };
  rotY: number;
  pitch?: number;
  roll?: number;
  scale?: number | { x: number; y: number; z: number };
}

export interface InstancedAssetOptions {
  name?: string;
  castShadow?: boolean;
  receiveShadow?: boolean;
  frustumCulled?: boolean;
  matteClamp?: boolean;
  localMaterial?: boolean;
  signal?: AbortSignal;
  onLoaded?: (mesh: THREE.InstancedMesh) => void;
}

interface QueuedLoadTask {
  id: string;
  priority: number;
  entry: AssetManifestEntry;
  resolve: (obj: THREE.Object3D) => void;
  reject: (err: unknown) => void;
}

// These small, uncompressed models share maps. A stalled map must not block mission trains.
const INDEPENDENT_LOADS = new Set([
  'p47', 'hangar01', 'hangar02', 'tower', 'pisa-tower', 'bay', 'ruin',
  'segunda-house', 'segunda-house-lod',
]);
const ASSET_LOAD_PRIORITY: Readonly<Record<string, number>> = {
  'piave-railway-bridge': 4,
  flak88: 6,
  'piave-truck': 7,
  'segunda-engine': 8,
  'segunda-boxcar': 9,
  'seconda-church': 9,
  bf109: 10,
  'winter-farmhouse-lod': 11,
  'suffolk-house': 10,
  ammo_depot: 14,
  bunker: 15,
  boxes01: 16,
  barrel01: 17,
  barricade01: 18,
  crate: 19,
};

const HERO_AIRCRAFT_IDS = new Set(['p47', 'bf109']);
const SHARED_ATLAS_IDS = new Set([
  'flak88',
  'suzzara-flak-wreck',
  'suzzara-flak-pit',
  'piave-flak-tower',
  'piave-flak-casemate',
  'ammo_depot',
  'bunker',
  'barrel01',
  'boxes01',
  'barricade01',
  'crate',
]);
const NON_BLOCKING_LOADS = new Set([
  ...SHARED_ATLAS_IDS, 'piave-railway-bridge',
  'winter-farmhouse-lod', 'winter-outbuilding', 'winter-smoking-farmhouse',
]);
const GLASS_NAME_RE = /glass|canopy|windshield|cockpit_glass/i;

function applyHeroMatteClamp(meshName: string, material: THREE.Material): void {
  if (!(material instanceof THREE.MeshStandardMaterial)) return;
  const isGlass =
    material.transparent ||
    material.opacity < 0.99 ||
    GLASS_NAME_RE.test(meshName) ||
    GLASS_NAME_RE.test(material.name);
  if (isGlass) {
    material.roughness = Math.min(material.roughness, 0.25);
    material.needsUpdate = true;
    return;
  }
  material.roughness = Math.max(material.roughness, 0.72);
  material.metalness = Math.min(material.metalness, 0.1);
  if (material instanceof THREE.MeshPhysicalMaterial) {
    material.clearcoat = 0;
  }
  // Also clamp post-texture factors so low-roughness glTF ORM maps never render glossy wet paint.
  if (material.roughnessMap || material.metalnessMap) {
    material.customProgramCacheKey = () => 'hero-matte-clamp-v7';
    material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\nroughnessFactor = max(roughnessFactor, 0.72);',
        )
        .replace(
          '#include <metalnessmap_fragment>',
          '#include <metalnessmap_fragment>\nmetalnessFactor = min(metalnessFactor, 0.10);',
        );
    };
  }
  material.needsUpdate = true;
}

function applySceneryMatteClamp(material: THREE.Material): void {
  if (!(material instanceof THREE.MeshStandardMaterial)) return;
  if (material.userData.sceneryMatteClamped) return;
  material.userData.sceneryMatteClamped = true;
  material.roughness = Math.max(material.roughness, 0.8);
  material.metalness = Math.min(material.metalness, 0.1);
  if (material instanceof THREE.MeshPhysicalMaterial) {
    material.clearcoat = 0;
  }
  if (material.roughnessMap || material.metalnessMap) {
    material.customProgramCacheKey = () => 'scenery-matte-clamp-v11';
    material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\nroughnessFactor = max(roughnessFactor, 0.80);',
        )
        .replace(
          '#include <metalnessmap_fragment>',
          '#include <metalnessmap_fragment>\nmetalnessFactor = min(metalnessFactor, 0.10);',
        );
    };
  }
  material.needsUpdate = true;
}

function findPrimaryMesh(root: THREE.Object3D): THREE.Mesh | null {
  let found: THREE.Mesh | null = null;
  root.traverse((child) => {
    if (!found && child instanceof THREE.Mesh) {
      found = child;
    }
  });
  return found;
}

function optimizeMaterialForMobile(material: THREE.Material): void {
  if (!(material instanceof THREE.MeshStandardMaterial)) return;
  // Meshy exports carry redundant blank emissive maps; drop them on mobile before VRAM upload.
  if (material.emissiveMap) {
    material.emissiveMap.dispose();
    material.emissiveMap = null;
    material.emissive.setHex(0x000000);
    material.needsUpdate = true;
  }
  const textures: Array<THREE.Texture | null> = [
    material.map,
    material.normalMap,
    material.roughnessMap,
    material.metalnessMap,
    material.aoMap,
  ];
  for (const tex of textures) {
    if (!tex || tex.userData.keepMipmaps || (!tex.generateMipmaps && tex.minFilter === THREE.LinearFilter)) continue;
    // Skipping mipmap pyramids saves ~33% GPU texture memory per map on iOS Safari.
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
  }
}

export function setAssetMatrices(
  mesh: THREE.InstancedMesh,
  transforms: ReadonlyArray<InstancedAssetTransform>,
  local?: THREE.Matrix4,
): void {
  const dummy = new THREE.Object3D();
  const hasLocal = local && !local.equals(dummy.matrix);
  transforms.forEach(({ pos, rotY, pitch, roll, scale = 1 }, i) => {
    dummy.position.copy(pos);
    dummy.rotation.set(pitch ?? 0, rotY, roll ?? 0, 'YXZ');
    if (typeof scale === 'number') dummy.scale.setScalar(scale);
    else dummy.scale.copy(scale);
    dummy.updateMatrix();
    if (hasLocal) dummy.matrix.multiply(local);
    mesh.setMatrixAt(i, dummy.matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
}

export function retireFallbackObject(target: THREE.Object3D | null): void {
  if (!target) return;
  target.visible = false;
  target.parent?.remove(target);
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  target.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      if (child instanceof THREE.InstancedMesh) child.dispose();
      geometries.add(child.geometry);
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) materials.add(m);
    }
  });
  for (const g of geometries) g.dispose();
  for (const m of materials) m.dispose();
}

export class AssetLoader {
  private readonly gltfLoader: GLTFLoader;
  private readonly dracoLoader: DRACOLoader;
  private readonly manifestUrl: string;
  private readonly mobile: boolean;
  private manifestPromise: Promise<AssetManifest | null> | null = null;
  private readonly templateCache = new Map<string, Promise<THREE.Object3D>>();
  private readonly sharedTextures = new Map<string, Promise<THREE.Texture>>();
  private readonly loadQueue: QueuedLoadTask[] = [];
  private isDraining = false;
  readonly failures = new FailedAssets<{ id: string; proxy: boolean }>();
  private missingEntry = false;
  private disposed = false;

  retryFailed() {
    if (this.missingEntry) {
      this.manifestPromise = null;
      this.missingEntry = false;
    }
    this.failures.retry();
    sceneryFailures.retry();
  }

  discardTemplate(id: string) {
    this.templateCache.delete(id);
  }

  placeModel(id: string, install: (object: THREE.Object3D) => void | false, failed?: () => void) {
    const unavailable = () => {
      if (this.disposed) return;
      this.failures.set(retry, { id, proxy: true });
      failed?.();
    };
    const retry = () => {
      void this.loadAssetOrProxy(id, () => new THREE.Group()).then(result => {
        if (this.disposed) return;
        if (result.source === 'glb') {
          if (install(result.object) !== false) return;
          this.discardTemplate(id);
        }
        unavailable();
      }, unavailable);
    };
    retry();
  }

  constructor(options?: { manifestUrl?: string; dracoDecoderPath?: string; mobile?: boolean }) {
    this.manifestUrl = options?.manifestUrl ?? './assets/manifest.json';
    this.mobile = options?.mobile ?? false;

    this.dracoLoader = new DRACOLoader();
    this.dracoLoader.setDecoderPath(options?.dracoDecoderPath ?? './assets/draco/');
    // Limit WASM Draco decoder workers (1 on mobile) to avoid simultaneous decode RAM spikes.
    this.dracoLoader.setWorkerLimit(this.mobile ? 1 : 2);

    this.gltfLoader = new GLTFLoader();
    this.gltfLoader.setDRACOLoader(this.dracoLoader);
    this.gltfLoader.setMeshoptDecoder(MeshoptDecoder);
    this.gltfLoader.register(parser => ({
      name: 'shared-scenery-maps',
      loadTexture: index => {
        const uri = parser.json.images?.[parser.json.textures[index].source]?.uri;
        if (!/^(winter-farm-(clay|relief|matte)|(field|stores|defense|flak|bridge)-(paint|normal|orm)|cerea-(lime|relief|matte))\.png$/.test(uri)) return null;
        const key = parser.options.path + uri;
        const cached = this.sharedTextures.get(key);
        if (cached) return cached;
        const request = parser.loadTexture(index).then(texture => {
          // GLTFLoader resolves failed image requests with null. Keep the proxy until a retry succeeds.
          if (!texture) throw new Error('Missing scenery map ' + key);
          if (uri !== 'winter-farm-matte.png') texture.userData.keepMipmaps = true;
          return texture;
        });
        this.sharedTextures.set(key, request);
        request.catch(() => this.sharedTextures.delete(key));
        return request;
      },
    }));
  }

  async loadManifest(required?: readonly string[]): Promise<AssetManifest | null> {
    if (!this.manifestPromise) {
      this.manifestPromise = fetch(this.manifestUrl)
        .then(async (res) => {
          if (!res.ok) return null;
          const json = (await res.json()) as Partial<AssetManifest>;
          if (!json || typeof json !== 'object' || !json.assets || typeof json.assets !== 'object' || Array.isArray(json.assets)) {
            return null;
          }
          return {
            schema: typeof json.schema === 'number' ? json.schema : 1,
            assets: json.assets,
          };
        })
        .catch(() => null);
      void this.manifestPromise.then(manifest => {
        if (!manifest) this.manifestPromise = null;
      });
    }
    const manifest = await this.manifestPromise;
    if (manifest && required?.some(id => !manifest.assets[id]?.url)) this.missingEntry = true;
    return manifest;
  }

  async loadAssetOrProxy(
    id: string,
    createProxy: () => THREE.Object3D,
  ): Promise<LoadedAssetResult> {
    const template = await this.loadTemplate(id);
    if (!template) {
      return { object: createProxy(), source: 'proxy' };
    }
    // Object3D.clone(true) shares underlying GPU geometry, materials, and textures.
    return { object: template.clone(true), source: 'glb' };
  }

  async loadInstancedAsset(
    id: string,
    transforms: ReadonlyArray<InstancedAssetTransform>,
    parent: THREE.Object3D,
    fallback?: THREE.Object3D | ReadonlyArray<THREE.Object3D>,
    options?: InstancedAssetOptions,
  ): Promise<THREE.InstancedMesh | null> {
    if (transforms.length === 0) return null;
    const template = await this.loadTemplate(id);
    if (this.disposed || options?.signal?.aborted) return null;
    const sourceMesh = template && findPrimaryMesh(template);
    const rawMat = Array.isArray(sourceMesh?.material) ? sourceMesh.material[0] : sourceMesh?.material;
    if (!sourceMesh || !rawMat) {
      const retry = () => {
        options?.signal?.removeEventListener('abort', cancel);
        void this.loadInstancedAsset(id, transforms, parent, fallback, options);
      };
      const cancel = () => this.failures.delete(retry);
      this.failures.set(retry, { id: options?.name ?? id, proxy: !!fallback });
      options?.signal?.addEventListener('abort', cancel);
      if (template) this.discardTemplate(id);
      return null;
    }
    template.updateMatrixWorld(true);

    const material = options?.localMaterial ? rawMat.clone() : rawMat;
    if (options?.matteClamp ?? true) {
      applySceneryMatteClamp(material);
    }

    const instanced = new THREE.InstancedMesh(sourceMesh.geometry, material, transforms.length);
    instanced.name = options?.name ?? `instanced_${id}`;
    instanced.castShadow = options?.castShadow ?? true;
    instanced.receiveShadow = options?.receiveShadow ?? true;
    instanced.frustumCulled = options?.frustumCulled ?? false;

    setAssetMatrices(instanced, transforms, sourceMesh.matrixWorld);
    if (instanced.frustumCulled) instanced.computeBoundingSphere();

    parent.add(instanced);

    if (fallback) {
      const list = Array.isArray(fallback) ? fallback : [fallback];
      for (const fb of list) {
        fb.visible = false;
      }
    }
    options?.onLoaded?.(instanced);
    return instanced;
  }

  private async loadTemplate(id: string): Promise<THREE.Object3D | null> {
    const manifest = await this.loadManifest([id]);
    const entry = manifest?.assets[id];
    if (!entry?.url) return null;

    try {
      let templateReq = this.templateCache.get(id);
      if (!templateReq) {
        templateReq = INDEPENDENT_LOADS.has(id) ? this.loadGlbTemplate(id, entry) : this.enqueueTemplateLoad(id, entry);
        this.templateCache.set(id, templateReq);
      }
      return await templateReq;
    } catch {
      this.templateCache.delete(id);
      return null;
    }
  }

  private enqueueTemplateLoad(id: string, entry: AssetManifestEntry): Promise<THREE.Object3D> {
    return new Promise<THREE.Object3D>((resolve, reject) => {
      this.loadQueue.push({
        id,
        priority: ASSET_LOAD_PRIORITY[id] ?? 100,
        entry,
        resolve,
        reject,
      });
      this.loadQueue.sort((a, b) => a.priority - b.priority);
      if (!this.isDraining) {
        void this.drainQueue();
      }
    });
  }

  private async drainQueue(): Promise<void> {
    this.isDraining = true;
    try {
      while (this.loadQueue.length > 0) {
        const task = this.loadQueue.shift()!;
        const load = this.loadGlbTemplate(task.id, task.entry).then(task.resolve, task.reject);
        // Pending scenery maps must not hold the serial slot needed by Segunda's gun and wagon.
        if (!NON_BLOCKING_LOADS.has(task.id)) await load;
        // Yield between models so WebKit can reclaim temporary ArrayBuffers/ImageBitmaps.
        if (this.loadQueue.length > 0) {
          await new Promise<void>((r) => setTimeout(r, 0));
        }
      }
    } finally {
      this.isDraining = false;
    }
  }

  private async loadGlbTemplate(id: string, entry: AssetManifestEntry): Promise<THREE.Object3D> {
    const gltf = await this.gltfLoader.loadAsync(entry.url);
    const root = new THREE.Group();
    const scene = paintedScene(gltf);

    if (entry.scale) {
      scene.scale.set(entry.scale[0], entry.scale[1], entry.scale[2]);
    }
    if (entry.rotationDeg) {
      scene.rotation.set(
        THREE.MathUtils.degToRad(entry.rotationDeg[0]),
        THREE.MathUtils.degToRad(entry.rotationDeg[1]),
        THREE.MathUtils.degToRad(entry.rotationDeg[2]),
      );
    }

    const isHeroAircraft = HERO_AIRCRAFT_IDS.has(id);
    const isMatteScenery = id === 'hangar02' || SHARED_ATLAS_IDS.has(id);
    const visitedMaterials = new Set<THREE.Material>();
    scene.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = !(id === 'bf109' && child.name === 'Hood');
        child.receiveShadow = true;
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const mat of mats) {
          if (!mat || visitedMaterials.has(mat)) continue;
          visitedMaterials.add(mat);
          if (isHeroAircraft) {
            applyHeroMatteClamp(child.name, mat);
          } else if (isMatteScenery) {
            applySceneryMatteClamp(mat);
          }
          if (this.mobile) {
            optimizeMaterialForMobile(mat);
          }
        }
      }
    });

    root.add(scene);
    return root;
  }

  dispose(): void {
    this.disposed = true;
    this.failures.clear();
    this.dracoLoader.dispose();
    this.templateCache.clear();
    for (const request of this.sharedTextures.values()) {
      void request.then(texture => texture.dispose(), () => {});
    }
    this.sharedTextures.clear();
    this.loadQueue.length = 0;
  }
}
