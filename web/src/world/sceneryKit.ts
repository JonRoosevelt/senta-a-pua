import * as THREE from 'three';
import { scenery } from './scenery.ts';
import { applyDecemberMist } from './segundaHorizon.ts';
import { winterSceneryShadow } from './segundaShadows.ts';

type Kit = ReturnType<typeof scenery>;
type Install = (kit: Kit) => void;

export const shedSites = [[13, -77.5], [16, -77.5], [19, -77.5]] as const;

export class SceneryGroup extends THREE.Group {
  private kit?: Kit;
  private winter?: THREE.MeshStandardMaterial;
  private pending = new Set<Install>();
  private instances: THREE.InstancedMesh[] = [];
  disposed = false;

  supply(mesh: THREE.Mesh) {
    const source = mesh.material;
    if (this.disposed || this.kit || !(source instanceof THREE.MeshStandardMaterial) ||
        !source.map || !source.normalMap || !source.roughnessMap) return;
    this.kit = scenery(source);
    // Brazil uses the same buffers and maps without the December horizon.
    this.winter = this.kit.material.clone();
    applyDecemberMist(this.winter);
    winterSceneryShadow(this.winter);
    for (const install of this.pending) install(this.kit);
    this.pending.clear();
  }

  whenReady(install: Install) {
    if (this.kit) install(this.kit);
    else if (!this.disposed) this.pending.add(install);
    return () => this.pending.delete(install);
  }

  place(parent: THREE.Object3D, kind: Parameters<Kit['batch']>[0], sites: Parameters<Kit['batch']>[1]) {
    const mesh = this.kit!.batch(kind, sites);
    if (kind !== 'shed') mesh.material = this.winter!;
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    this.instances.push(mesh);
    return mesh;
  }

  dispose() {
    this.disposed = true;
    this.pending.clear();
    for (const instance of this.instances) {
      instance.removeFromParent();
      instance.traverse(node => { if (node instanceof THREE.InstancedMesh) node.dispose(); });
    }
    this.instances.length = 0;
    this.kit?.dispose();
    this.kit = undefined;
    this.winter?.dispose();
    this.winter = undefined;
  }
}
