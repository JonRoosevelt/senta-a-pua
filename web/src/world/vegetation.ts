import { paintSurface } from '../render/assetRecovery.ts';
import * as THREE from 'three';


export function paintVegetation(material: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial) {
  paintSurface(material, './assets/vegetation.png', map => {
    map.flipY = false;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.generateMipmaps = true;
  });
}

export function plantUV(tile: number, s: number, t: number): [number, number] {
  return [((tile % 4) * 128 + 17.5 + 93 * s) / 512, (Math.floor(tile / 4) * 128 + 17.5 + 93 * t) / 512];
}

export function plantTile<G extends THREE.BufferGeometry>(geometry: G, tile: number) {
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, ...plantUV(tile, THREE.MathUtils.clamp(uv.getX(i), 0, 1), 1 - uv.getY(i)));
  }
  return geometry;
}
