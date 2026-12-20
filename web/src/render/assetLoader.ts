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

interface QueuedLoadTask {
  id: string;
  priority: number;
  entry: AssetManifestEntry;
  resolve: (obj: THREE.Object3D) => void;
  reject: (err: unknown) => void;
}

const ASSET_LOAD_PRIORITY: Readonly<Record<string, number>> = {
  p47: 0,
  hangar01: 1,
  tower: 2,
  railway_bridge: 3,
  bf109: 4,
  flak88: 5,
  steam_train: 6,
  boxcar: 7,
};

const HERO_AIRCRAFT_IDS = new Set(['p47', 'bf109']);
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
    if (!tex) continue;
    // Skipping mipmap pyramids saves ~33% GPU texture memory per map on iOS Safari.
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
  }
}

export class AssetLoader {
  private readonly gltfLoader: GLTFLoader;
  private readonly dracoLoader: DRACOLoader;
  private readonly manifestUrl: string;
  private readonly mobile: boolean;
  private manifestPromise: Promise<AssetManifest | null> | null = null;
  private readonly templateCache = new Map<string, Promise<THREE.Object3D>>();
  private readonly loadQueue: QueuedLoadTask[] = [];
  private isDraining = false;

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
  }

  async loadManifest(): Promise<AssetManifest | null> {
    if (!this.manifestPromise) {
      this.manifestPromise = fetch(this.manifestUrl)
        .then(async (res) => {
          if (!res.ok) return null;
          const json = (await res.json()) as Partial<AssetManifest>;
          if (!json || typeof json !== 'object' || typeof json.assets !== 'object') {
            return null;
          }
          return {
            schema: typeof json.schema === 'number' ? json.schema : 1,
            assets: json.assets ?? {},
          };
        })
        .catch(() => null);
    }
    return this.manifestPromise;
  }

  async loadAssetOrProxy(
    id: string,
    createProxy: () => THREE.Object3D,
  ): Promise<LoadedAssetResult> {
    const manifest = await this.loadManifest();
    const entry = manifest?.assets[id];
    if (!entry?.url) {
      return { object: createProxy(), source: 'proxy' };
    }

    try {
      let templateReq = this.templateCache.get(id);
      if (!templateReq) {
        templateReq = this.enqueueTemplateLoad(id, entry);
        this.templateCache.set(id, templateReq);
      }
      const template = await templateReq;
      // Object3D.clone(true) shares underlying GPU geometry, materials, and textures.
      return { object: template.clone(true), source: 'glb' };
    } catch {
      this.templateCache.delete(id);
      return { object: createProxy(), source: 'proxy' };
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
        try {
          const template = await this.loadGlbTemplate(task.id, task.entry);
          task.resolve(template);
        } catch (err) {
          task.reject(err);
        }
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
    const scene = gltf.scene;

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
    const visitedMaterials = new Set<THREE.Material>();
    scene.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const mat of mats) {
          if (!mat || visitedMaterials.has(mat)) continue;
          visitedMaterials.add(mat);
          if (isHeroAircraft) {
            applyHeroMatteClamp(child.name, mat);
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
    this.dracoLoader.dispose();
    this.templateCache.clear();
    this.loadQueue.length = 0;
  }
}
