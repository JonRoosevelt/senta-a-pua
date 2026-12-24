import * as THREE from 'three';
import { applyRunwayPaint, type MarkingRect } from './runwayPaint.ts';
import { createRng } from '../core/rng.ts';
import { PISA_BASE, PISA_RUNWAY } from '../mission/segundaRunway.ts';
import type { AssetLoader } from '../render/assetLoader.ts';
import { buildHangarProxyGroup, createRedWhiteWindsockMesh } from './airfieldProps.ts';
import { applyDecemberMist, shadeDecemberAsset } from './segundaHorizon.ts';
import { rushClump, winterCrown, winterWater } from './segundaWinter.ts';
import { preparePiaveBatch } from './piaveStatic.ts';
import { batch, type UpdateBatch } from './segundaLandscape.ts';

export function createPisa(loader: AssetLoader, updates: UpdateBatch[] = []) {
  const group = new THREE.Group();
  group.name = 'segunda_pisa';
  const { center, headingDeg, width, length } = PISA_RUNWAY;
  group.position.copy(center);
  group.rotation.y = THREE.MathUtils.degToRad(headingDeg);
  const edge = width / 2;
  const near = length / 2;
  const rng = createRng(10121944);
  const plane = new THREE.PlaneGeometry().rotateX(-Math.PI / 2);
  const asphalt = new THREE.PlaneGeometry(1, 1, 36, 400).rotateX(-Math.PI / 2);
  const wear = createRng(433);
  const shades: number[] = [];
  const points = asphalt.getAttribute('position');
  for (let i = 0; i < points.count; i++) {
    const x = Math.abs(points.getX(i) * width);
    const z = points.getZ(i) * length;
    const rubber = Math.exp(-((x - 2.4) ** 2)) * (0.25 + 0.1 * Math.cos(z / 7));
    const patch = Math.sin(z * 0.42 + Math.sin(x)) * Math.cos(x * 0.96 + z * 0.04);
    const value = wear.range(0.86, 1.32) + patch * 0.25 - rubber;
    shades.push(value, value, value);
  }
  asphalt.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3));
  const pavement = new THREE.Mesh(asphalt, new THREE.MeshStandardMaterial({
    vertexColors: true, color: 0x494543, roughness: 1,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
  }));
  pavement.name = 'pisa_pavement';
  pavement.scale.set(width, 1, length);
  pavement.receiveShadow = true;
  const markings: MarkingRect[] = [];
  for (const side of [-1, 1]) {
    markings.push({ x: side * (edge - 0.7), z: 0, w: 1.2, l: length });
    markings.push({ x: 0, z: side * (near - 2), w: width - 2, l: 4 });
    for (const offset of [-0.73, -0.44, -0.15, 0.15, 0.44, 0.73]) {
      markings.push({ x: edge * offset, z: side * (near - 17), w: width * 0.097, l: 22 });
    }
  }
  for (let z = -near + 40; z <= near - 40; z += 30) markings.push({ x: 0, z, w: 1.15, l: 16 });
  applyRunwayPaint(pavement.material, 0xfff6dc, width, -near, near, markings);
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

  const oaks = batch(group, 'pisa_oaks', winterCrown(true));
  const willows = batch(group, 'pisa_willows', winterCrown(false));
  const verge = batch(group, 'pisa_verge', plane);
  const drains = batch(group, 'pisa_drains', plane);
  const tufts = batch(group, 'pisa_grass', rushClump());
  const planting = createRng(1210);
  for (const [x, z, count, drift] of [
    [126, 128, 12, 0.35], [-113, 185, 16, -0.16], [137, -138, 12, 0.32],
    [65, 216, 8, 0.33], [-64, 46, 9, -0.46], [69, -92, 12, 0.12],
    [-81, -251, 15, -0.37], [111, -366, 16, -0.15], [-132, -404, 21, 0.23],
    [174, -508, 14, -0.47], [-214, -317, 19, 0.14], [204, 306, 20, -0.33],
    [-105, 360, 8, -0.22], [-74, 145, 5, 0.18], [82, 325, 6, 0.32],
    [123, 32, 11, -0.18], [-158, -138, 13, 0.32], [182, -275, 7, 0.12],
    [-370, 580, 18, 0.56], [290, 630, 11, -0.72], [475, 230, 15, 0.67],
    [-280, -565, 19, -0.83], [382, -570, 17, 0.88], [-560, -875, 14, 0.32],
    [250, -925, 13, -0.6], [595, -1220, 21, -0.92], [-225, -1250, 16, 0.45],
  ] as const) {
    for (let i = 0; i < count; i++) {
      const along = i * 11 + planting.range(-3, 3);
      const tx = x + drift * along + planting.range(-9, 9);
      const tz = z - along;
      const h = planting.range(7, 25);
      const w = h * planting.range(0.76, 1.52);
      const tree = planting.next() < 0.6 ? oaks : willows;
      tree.add(tx, 0, tz, w, h, w, i % 3 ? 0x594638 : 0x78604a, planting.range(0, 6.28));
      verge.add(tx, 0.035, tz, w * 0.46, 1, h * 0.45, 0x615035, i);
    }
  }
  for (const side of [-1, 1]) {
    const ditch = (z: number) => side * (44 + 7 * Math.sin(z / 66) + 3 * Math.cos(z / 38));
    verge.add(side * (edge + 4), 0.045, 0, 8, 1, length, 0x89724e);
    for (let z = -near; z < near; z += 8) {
      const wet = side > 0 || z < 190;
      const x = ditch(z);
      const dx = ditch(z + 8) - x;
      const yaw = Math.atan2(dx, 8);
      if (wet) {
        verge.add(x + dx / 2, 0.064, z + 4, 10, 1, 8.5, 0x5d5938, yaw);
        drains.add(x + dx / 2, 0.085, z + 4, 4.6, 1, 8.35, 0x586e73, yaw);
      }
      if (planting.next() < 0.31) {
        drains.add(side * (edge + planting.range(2, 5)), 0.07, z + 4,
          planting.range(0.7, 2.4), 1, planting.range(2, 7), 0x645d4f, planting.range(-0.15, 0.15));
      }
      for (let i = 0; i < 20; i++) {
        const tz = z + planting.range(0, 8);
        const reed = wet && i < 7;
        const tx = reed ? ditch(tz) + (i % 2 ? 3 : -3) : side * (edge + planting.range(3, 26));
        tufts.add(tx, 0.05, tz, planting.range(1, 4), planting.range(0.3, reed ? 1.65 : 1.12), 3.3,
          i % 3 ? 0xb18a50 : 0x807340, i);
      }
    }
  }
  updates.push(preparePiaveBatch(oaks.finish(), 120), preparePiaveBatch(willows.finish(), 120));
  verge.finish();
  winterWater(drains.finish().material);
  tufts.finish().material.side = THREE.DoubleSide;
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
    onLoaded: shadeDecemberAsset,
  });
  return group;
}
