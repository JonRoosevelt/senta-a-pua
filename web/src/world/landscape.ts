import { sceneryFailures } from '../render/assetRecovery.ts';
import { paintVegetation } from './vegetation.ts';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { treeFloor } from './groundDetail.ts';
import { applyValleyMist } from './valleyMist.ts';

export type Species = 'broadleaf' | 'poplar' | 'low-shrub' | 'turf-revetment' | 'dune-grass'
  | 'coastal-pine-spread' | 'coastal-pine-upright' | 'coastal-canopy';

const sources = new Map<string, ReturnType<GLTFLoader['loadAsync']>>();

const matte = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.96 });
const grass = matte.clone();
grass.side = THREE.DoubleSide;
const canopy = matte.clone();
applyValleyMist([matte, grass, canopy]);

export function landscapeBatch(
  group: THREE.Group,
  height: (x: number, z: number) => number,
  register?: (mesh: THREE.InstancedMesh) => void,
  missing?: (species: Species) => void,
) {
  const batches = new Map<Species, THREE.Matrix4[]>();
  const dummy = new THREE.Object3D();
  const plant = (species: Species, x: number, z: number, scale: number, yaw: number, width = 1) => {
    const sink = species === 'dune-grass' ? 0.03 : species === 'coastal-canopy' ? 0.5 : 0.09;
    dummy.position.set(x, height(x, z) - sink, z);
    dummy.rotation.y = yaw;
    dummy.scale.set(scale * width, scale, scale);
    dummy.updateMatrix();
    if (!batches.has(species)) batches.set(species, []);
    batches.get(species)!.push(dummy.matrix.clone());
  };
  const placements = new Map<Species, () => void>();
  const load = () => {
    if (typeof document === 'undefined') return;
    const loader = new GLTFLoader();
    for (const [species, matrices] of batches) {
      const previous = placements.get(species);
      if (previous && !sceneryFailures.delete(previous)) continue;
      const url = new URL('assets/wave25/' + species + '.glb', document.baseURI);
      const place = () => {
        let request = sources.get(url.href);
        if (!request) {
          request = loader.loadAsync(url.href);
          sources.set(url.href, request);
          request.catch(() => sources.delete(url.href));
        }
        void request.then(({ scene }) => {
          const source = scene.getObjectByProperty('isMesh', true) as THREE.Mesh;
          if (!source?.geometry) {
            sources.delete(url.href);
            throw new Error('Missing plant geometry');
          }
          const material = species === 'coastal-canopy' ? canopy : species === 'dune-grass' ? grass : matte;
          if (material !== canopy && !material.map) paintVegetation(material);
          const mesh = new THREE.InstancedMesh(source.geometry, material, matrices.length);
          mesh.name = 'grove-' + species;
          mesh.castShadow = ['broadleaf', 'poplar', 'coastal-pine-spread', 'coastal-pine-upright'].includes(species);
          mesh.receiveShadow = true;
          matrices.forEach((matrix, i) => {
            mesh.setMatrixAt(i, matrix);
            mesh.setColorAt(i, new THREE.Color().setScalar(0.72 + (i * 0.618 % 1) * 0.5));
          });
          if (mesh.castShadow) {
            group.add(treeFloor(mesh, height, species.startsWith('coastal') ? 'coast' : 'autumn', applyValleyMist));
          }
          mesh.computeBoundingSphere();
          group.add(mesh);
          register?.(mesh);
        }).catch(error => {
          sceneryFailures.set(place, species);
          missing?.(species);
          console.warn('Scenery unavailable', species, error);
        });
      };
      placements.set(species, place);
      place();
    }
  };
  return { plant, load };
}
