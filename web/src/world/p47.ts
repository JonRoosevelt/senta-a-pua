import * as THREE from 'three';
import { FLIGHT_CONFIG } from '../flight/config.ts';
import { retireFallbackObject, type AssetLoader } from '../render/assetLoader.ts';
import { createP47Proxy } from './p47Proxy.ts';

export function createP47(loader?: AssetLoader) {
  const root = new THREE.Group();
  root.rotation.order = 'YXZ';
  const proxy = createP47Proxy();
  const wheels = proxy.getObjectByName('gear')!;
  wheels.visible = false;
  root.add(proxy);
  void loader?.loadAssetOrProxy('p47', () => proxy).then(({ object, source }) => {
    if (source !== 'glb') return;
    const gear = object.getObjectByName('gear');
    const prop = object.getObjectByName('propeller');
    if (gear) gear.visible = wheels.visible;
    if (prop) prop.rotation.z = proxy.getObjectByName('propeller')!.rotation.z;
    retireFallbackObject(proxy);
    root.add(object);
  });
  return root;
}

const parkedPitch = THREE.MathUtils.degToRad(4);

export function poseP47(root: THREE.Group, height: number) {
  const gear = root.getObjectByName('gear');
  if (gear) gear.visible = height < 8;
  if (height >= 8) return;

  const r = root.rotation;
  // Bound the vertical sweep of the 6.7 m wing tips even at the steepest part of smoothstep.
  const travel = 8 * (Math.abs(r.x - parkedPitch) + Math.abs(r.z));
  const blend = THREE.MathUtils.smoothstep(height - FLIGHT_CONFIG.wheelHeight, 0, Math.max(2, travel));
  r.set(THREE.MathUtils.lerp(parkedPitch, r.x, blend), r.y, r.z * blend, 'YXZ');
}
