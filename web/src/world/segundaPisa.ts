import * as THREE from 'three';
import { applyRunwayPaint, type MarkingRect } from './runwayPaint.ts';
import { createRng } from '../core/rng.ts';
import { PISA_BASE, PISA_RUNWAY } from '../mission/segundaRunway.ts';
import type { AssetLoader } from '../render/assetLoader.ts';
import { buildHangarProxyGroup, createRedWhiteWindsockMesh } from './airfieldProps.ts';
import { applyDecemberMist } from './segundaHorizon.ts';
import { batch } from './segundaLandscape.ts';

export function createPisa(loader: AssetLoader) {
  const group = new THREE.Group();
  group.name = 'segunda_pisa';
  const { center, headingDeg, width, length } = PISA_RUNWAY;
  group.position.copy(center);
  group.rotation.y = THREE.MathUtils.degToRad(headingDeg);
  const edge = width / 2;
  const near = length / 2;
  const rng = createRng(10121944);
  const plane = new THREE.PlaneGeometry().rotateX(-Math.PI / 2);
  const pavement = new THREE.Mesh(plane, new THREE.MeshStandardMaterial({
    color: 0x625951, roughness: 1,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
  }));
  pavement.name = 'pisa_pavement';
  pavement.scale.set(width, 1, length);
  pavement.receiveShadow = true;
  const markings: MarkingRect[] = [];
  for (const side of [-1, 1]) {
    markings.push({ x: side * (edge - 0.7), z: 0, w: 1.2, l: length });
    markings.push({ x: 0, z: side * (near - 1), w: width - 2, l: 2 });
    for (const offset of [-0.73, -0.44, -0.15, 0.15, 0.44, 0.73]) {
      markings.push({ x: edge * offset, z: side * (near - 12), w: width * 0.075, l: 14 });
    }
  }
  for (let z = -near + 40; z <= near - 40; z += 30) markings.push({ x: 0, z, w: 1.15, l: 16 });
  applyRunwayPaint(pavement.material, 0xf4e6c6, width, -near, near, markings);
  applyDecemberMist(pavement.material);
  group.add(pavement);

  const props = batch(group, 'pisa_landmarks', new THREE.BoxGeometry());
  const towerZ = PISA_BASE.z - center.z - 140;
  props.add(-760, 19, towerZ, 12, 38, 12, 0xe7d9bb);
  props.add(-760, 39, towerZ, 22, 10, 22, 0x9c3828);
  props.add(-760, 45, towerZ, 23, 2, 23, 0xf4e6c6);
  const sock = createRedWhiteWindsockMesh();
  sock.name = 'pisa_windsock';
  sock.position.set(-edge - 21, 9, near - 148);
  sock.rotation.z = -0.22;
  sock.scale.setScalar(1.6);
  props.add(sock.position.x, 4.5, sock.position.z, 0.32, 9, 0.32, 0x49453e);
  group.add(sock);

  for (const x of [-116, 196, 320, -470]) {
    for (let i = 0; i < 9; i++) {
      const h = rng.range(10, 22);
      const z = x < 0 ? near - 80 - i * 12 : -near + i * 10;
      props.add(x, h / 2, z, 0.8, h, 0.8, 0x493d35);
      for (const side of [-1, 1]) {
        props.add(x + side, h * 0.65, z, 1.1, h * 0.59, 1.4, 0x574b3c, 0, -side * 0.18);
      }
    }
  }
  for (let i = 0; i < 6; i++) {
    const x = 225 + i * 19;
    const z = -near + rng.int(-30, 30);
    props.add(x, 3, z, 15, 6, 10, 0xb59b75);
    props.add(x, 6.5, z, 16, 1, 11, 0x874e37);
  }
  props.add(258, 12, -near - 48, 6, 24, 6, 0xc3a475);
  props.add(258, 25, -near - 48, 7, 2, 7, 0x784735);
  props.finish().castShadow = true;

  const walls = new THREE.MeshStandardMaterial({ color: 0x998771 });
  const roof = new THREE.MeshStandardMaterial({ color: 0x655e54 });
  const door = new THREE.MeshStandardMaterial({ color: 0x373534 });
  const hangars = [96, 153].map(distance => ({
    pos: { x: -edge - 48, y: 0, z: near - distance }, rotY: Math.PI / 2, scale: 2,
  }));
  const fallback = hangars.map(({ pos }) => {
    const proxy = buildHangarProxyGroup({ x: 0, z: 0, w: 19, h: 8, d: 36 }, walls, roof, door);
    proxy.rotation.y = Math.PI;
    proxy.position.copy(pos);
    group.add(proxy);
    return proxy;
  });
  void loader.loadInstancedAsset('hangar02', hangars, group, fallback, {
    name: 'pisa_hangars', matteClamp: false, frustumCulled: true,
    onLoaded(mesh) {
      if (mesh.material instanceof THREE.MeshStandardMaterial) {
        const local = mesh.material.clone();
        // Material.clone copies userData but drops the Suffolk shader hook.
        delete local.userData.valleyMistPatched;
        applyDecemberMist(local);
        mesh.material = local;
      }
    },
  });
  return group;
}
