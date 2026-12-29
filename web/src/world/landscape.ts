import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { treeFloor } from './groundDetail.ts';
import { applyValleyMist } from './valleyMist.ts';

type Species = 'broadleaf' | 'poplar' | 'low-shrub' | 'turf-revetment' | 'dune-grass'
  | 'coastal-pine-spread' | 'coastal-pine-upright' | 'coastal-canopy';

export function landscapeBatch(
  group: THREE.Group,
  height: (x: number, z: number) => number,
  register?: (mesh: THREE.InstancedMesh) => void,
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
  const load = () => {
    if (typeof document === 'undefined') return;
    const loader = new GLTFLoader();
    const matte = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.96 });
    const grass = matte.clone();
    grass.side = THREE.DoubleSide;
    applyValleyMist(matte);
    applyValleyMist(grass);
    for (const [species, matrices] of batches) {
      const url = new URL('assets/wave25/' + species + '.glb', document.baseURI);
      void loader.loadAsync(url.href).then(({ scene }) => {
        const source = scene.getObjectByProperty('isMesh', true) as THREE.Mesh;
        const mesh = new THREE.InstancedMesh(source.geometry, species === 'dune-grass' ? grass : matte, matrices.length);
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
      }).catch(error => console.warn('Scenery unavailable', species, error));
    }
  };
  return { plant, load };
}
