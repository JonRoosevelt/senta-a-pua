import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

export function paintedScene({ scene, parser }: GLTF) {
  // Three can resolve a failed texture as null. Only slots declared by this material are required.
  scene.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      const index = parser?.associations.get(material)?.materials;
      if (index === undefined) continue;
      const definition = parser.json.materials[index];
      const pbr = definition.pbrMetallicRoughness;
      if ((pbr?.baseColorTexture && !material.map) ||
          (pbr?.metallicRoughnessTexture && (!material.roughnessMap || !material.metalnessMap)) ||
          (definition.normalTexture && !material.normalMap) ||
          (definition.occlusionTexture && !material.aoMap) ||
          (definition.emissiveTexture && !material.emissiveMap)) {
        throw new Error('Missing texture on ' + material.name);
      }
    }
  });
  return scene;
}

export class FailedAssets<T = string> extends Map<() => void, T> {
  retry() {
    const failed = [...this.keys()];
    this.clear();
    for (const load of failed) load();
  }
}

export const sceneryFailures = new FailedAssets();
const maps = new Map<string, Promise<THREE.Texture>>();

export function paintSurface(material: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial,
  url: string, configure: (map: THREE.Texture) => void) {
  if (typeof document === 'undefined') return;
  let disposed = false;
  const cancel = () => {
    disposed = true;
    sceneryFailures.delete(load);
    material.removeEventListener('dispose', cancel);
  };
  function load() {
    let request = maps.get(url);
    if (!request) {
      request = new THREE.TextureLoader().loadAsync(url);
      if (url.startsWith('./emblems/')) request = request.then(async map => {
        await map.image?.decode?.();
        return map;
      });
      maps.set(url, request);
      request.catch(() => maps.delete(url));
    }
    void request.then(map => {
      if (disposed) return;
      cancel();
      if (material.map === map) return;
      map.colorSpace = THREE.SRGBColorSpace;
      configure(map);
      material.map = map;
      material.needsUpdate = true;
    }, () => {
      if (!disposed) sceneryFailures.set(load, url);
    });
  }
  material.addEventListener('dispose', cancel);
  load();
}
