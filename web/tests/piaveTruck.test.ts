import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { expect, it, vi } from 'vitest';
import { TRUCKS_CONFIG, WEAPONS_CONFIG } from '../src/combat/config.ts';
import { createCombatState, getAimCandidates, predictPiaveBombImpact, resetCombatState, startTrucks, stepBombsAndBlasts, stepPlayerBullets, stepTrucks } from '../src/combat/targets.ts';
import { spawnBullet } from '../src/combat/weapons.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { buildWorldRenderState, createInitialGameState } from '../src/core/state.ts';
import { AssetLoader } from '../src/render/assetLoader.ts';
import { CombatVisuals } from '../src/world/combatVisuals.ts';
import { createCountryside } from '../src/world/countryside.ts';
import { createPiaveRiverAndBridge } from '../src/world/piave.ts';
import { sampleTruckPose } from '../src/world/poValleyHeight.ts';
import { getRoggiaOvestWaypoints, sampleTributarySpline } from '../src/world/waterways.ts';
import { convoyZAtX, createPoValleyTerrain, createWindingRoads, distanceToDirtRoads, getPiaveCenterZ, samplePoValleyHeight, samplePoValleyVisualY } from '../src/world/poValley.ts';

async function convoy() {
  const entry = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8')).assets['piave-truck'];
  expect(entry).toEqual({ url: './assets/piave-truck.glb' });
  const bytes = readFileSync('public/' + entry.url);
  const gltf = new GLTFLoader().register(parser => ({
    name: 'embedded-png',
    async loadTexture(index) {
      // Node has no image decoder.
      const image = parser.json.images[parser.json.textures[index].source];
      const data = await parser.loadBufferView(image.bufferView);
      expect(new DataView(data).getUint32(0)).toBe(0x89504e47);
      const texture = new THREE.Texture();
      texture.name = image.name;
      return texture;
    },
  }));
  const asset = await gltf.parseAsync(new Uint8Array(bytes).buffer, '');
  const loader = new AssetLoader();
  vi.spyOn(loader, 'loadManifest').mockResolvedValue({ schema: 1, assets: { 'piave-truck': entry } });
  const load = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(asset);
  const scene = new THREE.Scene();
  const visuals = new CombatVisuals(scene, loader);
  const batch = scene.getObjectByName('trucks') as THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  const gun = scene.getObjectByName('train_boxcars') as THREE.InstancedMesh;
  const gunMaterial = gun.material as THREE.MeshStandardMaterial;
  const keep = vi.spyOn(gunMaterial, 'dispose');
  const retire = [vi.spyOn(batch.geometry, 'dispose'), vi.spyOn(batch.material, 'dispose')];
  const combat = createCombatState();
  const frame = buildWorldRenderState(createInitialGameState(), 1);
  const camera = new THREE.PerspectiveCamera();
  const sync = (alpha = 1) => visuals.sync(combat, frame, alpha, camera);
  try {
    sync();
    expect(load).not.toHaveBeenCalled();
    frame.screen = 'mission';
    startTrucks(combat, samplePoValleyHeight);
    sync();
    sync();
    await expect.poll(() => batch.material.map?.name).toBe('Paint');
    expect(load).toHaveBeenCalledExactlyOnceWith(entry.url);
    for (const dispose of retire) expect(dispose).toHaveBeenCalledOnce();
    expect(keep).not.toHaveBeenCalled();
    expect(gun.material).toBe(gunMaterial);
    expect(gunMaterial).toMatchObject({ map: null, roughness: 0.86, metalness: 0.1, vertexColors: true });
    expect(batch.material).not.toBe(gunMaterial);
    expect(batch.material).toMatchObject({
      normalMap: { name: 'Relief' }, roughnessMap: { name: 'Patina' }, metalness: 0, roughness: 1,
    });
    expect(batch.castShadow && batch.receiveShadow && batch.frustumCulled).toBe(true);
    return { combat, sync, batch, visuals, scene };
  } finally {
    load.mockRestore();
  }
}

it('centers all six moving trucks on their targets and hides them outside Piave and after escape', async () => {
  const { combat, sync, batch, visuals, scene } = await convoy();
  const before = batch.boundingSphere!.clone();
  stepTrucks(combat, 50, samplePoValleyHeight);
  stepTrucks(combat, FIXED_DT, samplePoValleyHeight);
  sync(0.5);
  expect(batch.count).toBe(6);
  expect(batch.boundingSphere!.intersectsSphere(before)).toBe(false);
  batch.geometry.computeBoundingBox();
  const box = batch.geometry.boundingBox!;
  expect(box.min.y).toBeCloseTo(0);
  const direction = new THREE.Vector3().copy(TRUCKS_CONFIG.fleeDir).normalize();
  for (const truck of combat.trucks) {
    const matrix = new THREE.Matrix4();
    batch.getMatrixAt(truck.index, matrix);
    const center = box.getCenter(new THREE.Vector3()).setY(0).applyMatrix4(matrix);
    const x = (truck.prevPos.x + truck.pos.x) / 2;
    const z = (truck.prevPos.z + truck.pos.z) / 2;
    expect(center.distanceTo(new THREE.Vector3(x, sampleTruckPose(x, z).y, z))).toBeLessThan(0.001);
    expect(matrix.determinant()).toBeCloseTo(1);
    expect(new THREE.Vector3(0, 0, -1).transformDirection(matrix).setY(0).normalize().dot(direction)).toBeCloseTo(1);
    const hit = new THREE.Vector3().copy(truck.pos);
    hit.y += TRUCKS_CONFIG.hitOffsetY;
    const vertices = batch.geometry.getAttribute('position');
    const point = new THREE.Vector3();
    let farthest = 0;
    for (let i = 0; i < vertices.count; i++) {
      point.fromBufferAttribute(vertices, i).applyMatrix4(matrix);
      farthest = Math.max(farthest, point.distanceTo(hit));
    }
    expect(farthest).toBeLessThan(TRUCKS_CONFIG.hitRadius);
  }
  visuals.setPiaveEntitiesVisible(false);
  scene.traverseVisible(node => expect(node).not.toBe(batch));
  visuals.setPiaveEntitiesVisible(true);
  stepTrucks(combat, 100, samplePoValleyHeight);
  sync();
  expect(batch.visible).toBe(false);
  expect(batch.count).toBe(0);
});

it('registers grazing hits on both bumper corners, skips clear shots and removes only the destroyed truck', async () => {
  const { combat, sync, batch } = await convoy();
  const positions = batch.geometry.getAttribute('position');
  const vertices = Array.from({ length: positions.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(positions, i));
  const nose = Math.min(...vertices.map(v => v.z));
  const front = vertices.filter(p => p.z === nose);
  const truck = combat.trucks[0]!;
  const matrix = new THREE.Matrix4();
  const { bulletSpeed, bulletDamage, bulletTtlSec } = WEAPONS_CONFIG;
  for (const seconds of [0, 72]) {
    stepTrucks(combat, seconds, samplePoValleyHeight);
    sync();
    batch.getMatrixAt(0, matrix);
    for (const side of [-1, 1]) {
      const corner = front.filter(p => p.x * side > 0).sort((a, b) => a.y - b.y)[0]!;
      const velocity = new THREE.Vector3(-side, 0, 0).transformDirection(matrix).multiplyScalar(bulletSpeed);
      for (const offset of [-1.4, 0]) {
        const start = corner.clone();
        start.z += offset;
        start.applyMatrix4(matrix).addScaledVector(velocity, -FIXED_DT / 2);
        spawnBullet(combat.playerBullets, start, velocity, bulletTtlSec, bulletDamage);
        expect(stepPlayerBullets(combat, FIXED_DT, 0, samplePoValleyHeight)).toBe(offset ? 0 : 1);
      }
    }
  }
  expect(truck.health).toBe(truck.maxHealth - 4 * bulletDamage);
  spawnBullet(combat.playerBullets, { ...truck.pos, y: truck.pos.y + 6 }, { x: 0, y: -bulletSpeed, z: 0 }, bulletTtlSec, bulletDamage);
  expect(stepPlayerBullets(combat, FIXED_DT, 0, samplePoValleyHeight)).toBe(1);
  expect(truck.destroyed).toBe(true);
  expect(combat.explosions.some(e => e.kind === 'truck')).toBe(true);
  sync();
  expect(batch.count).toBe(5);
  batch.getMatrixAt(0, matrix);
  batch.geometry.computeBoundingBox();
  const center = batch.geometry.boundingBox!.getCenter(new THREE.Vector3()).setY(0).applyMatrix4(matrix);
  expect(center.distanceTo(combat.trucks[1]!.pos)).toBeLessThan(0.001);
  resetCombatState(combat);
  sync();
  expect(batch.count).toBe(0);
  startTrucks(combat, samplePoValleyHeight);
  sync();
  expect(batch.count).toBe(6);
});

it('routes both farm roads over one supported Roggia crossing', () => {
  const roads = createWindingRoads();
  const deck = createCountryside().getObjectByName('countryside_road_props')!;
  const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
  const creek = sampleTributarySpline(getRoggiaOvestWaypoints(getPiaveCenterZ), 32);
  let crossings = 0;
  let onDeck = false;
  for (const { x, z } of creek) {
    if (z < 1650 || z > 2200) continue;
    ray.ray.origin.set(x, 100, z);
    expect(ray.intersectObject(roads, false)).toHaveLength(0);
    const supported = ray.intersectObject(deck, false).length > 0;
    expect(distanceToDirtRoads(x, z) <= 0).toBe(supported);
    if (supported && !onDeck) crossings++;
    onDeck = supported;
  }
  expect(crossings).toBe(1);

  for (const [x, z, dx, dz] of [
    [-460, convoyZAtX(-460), 1, 0], [-262, convoyZAtX(-262), 1, 0],
    [-240, convoyZAtX(-262) - 6.8, 0, 1], [-174.3793, 2134, 1, -50 / 415],
  ] as const) {
    expect(samplePoValleyVisualY(x, z, true)).toBeCloseTo(samplePoValleyVisualY(x, z), 4);
    for (const offset of [-6, -3, 0, 3, 6]) {
      const heights = [-0.01, 0.01].map(step => {
        ray.ray.origin.set(x + step * dx - offset * dz, 100, z + step * dz + offset * dx);
        const hits = ray.intersectObjects([roads, deck], false);
        expect(hits).toHaveLength(1);
        return hits[0]!.point.y;
      });
      expect(Math.abs(heights[0]! - heights[1]!)).toBeLessThan(0.01);
    }
  }
});

it('supports the Roggia deck and both approaches on the carved banks', () => {
  const mesh = createCountryside().getObjectByName('countryside_road_props') as THREE.Mesh;
  const pos = mesh.geometry.getAttribute('position');
  const normal = mesh.geometry.getAttribute('normal');
  const sections = new Set<string>();
  const piers = new Set<number>();
  for (let i = 0; i < pos.count; i += 3) {
    const x = pos.getX(i);
    if (x < -460 || x > -262) continue;
    const z = pos.getZ(i);
    const dy = pos.getY(i) - samplePoValleyVisualY(x, z);
    if (dy < -1.6) piers.add(Math.round(x));
    if (![i, i + 1, i + 2].every(j =>
      Math.abs(pos.getY(j) - samplePoValleyVisualY(pos.getX(j), pos.getZ(j)) - 0.015) < 0.001)) continue;
    expect(normal.getY(i)).toBeGreaterThan(0.5);
    for (const j of [i, i + 1, i + 2]) {
      expect(pos.getY(j)).toBeGreaterThan(samplePoValleyVisualY(pos.getX(j), pos.getZ(j), true));
    }
    sections.add(x < -384 ? 'west' : x > -344 ? 'east' : 'span');
  }
  expect(sections.size).toBe(3);
  for (const x of [-379, -369, -359, -349]) expect(piers.has(x)).toBe(true);
});

it.each([[5, 1805 * FIXED_DT], [2, 95.7]] as const)(
  'keeps truck index %i on the visible surface at %f seconds', async (index, seconds) => {
    const { combat, sync, batch } = await convoy();
    stepTrucks(combat, seconds, samplePoValleyHeight);
    sync();
    const matrix = new THREE.Matrix4();
    batch.getMatrixAt(index, matrix);
    const terrain = createPoValleyTerrain();
    const crossing = createCountryside().getObjectByName('countryside_road_props')!;
    const water = createPiaveRiverAndBridge().getObjectByName('piave_river_ribbon')!;
    const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
    const pos = batch.geometry.getAttribute('position');
    const contacts = new Set<string>();
    for (let i = 0; i < pos.count; i++) {
      if (pos.getY(i) !== 0) continue;
      const tire = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(matrix);
      const key = tire.toArray().join();
      if (contacts.has(key)) continue;
      contacts.add(key);
      ray.ray.origin.set(tire.x, 100, tire.z);
      const hit = ray.intersectObjects([terrain, crossing], false)[0]!;
      expect(hit.object).toBe(index === 5 ? crossing : terrain);
      expect(Math.abs(tire.y - hit.point.y)).toBeLessThan(0.025);
      if (index === 5) expect(tire.y - ray.intersectObject(water, false)[0]!.point.y).toBeGreaterThan(0.5);
    }
    expect(contacts.size).toBe(12);
  },
);

it('tracks the rendered bumper and leads uphill shots on the late Montello slope', async () => {
  const { combat, sync, batch } = await convoy();
  stepTrucks(combat, 95.7, samplePoValleyHeight);
  sync();
  const truck = combat.trucks[2]!;
  const matrix = new THREE.Matrix4();
  batch.getMatrixAt(truck.index, matrix);
  batch.geometry.computeBoundingBox();
  const center = batch.geometry.boundingBox!.getCenter(new THREE.Vector3()).setY(0).applyMatrix4(matrix);
  expect(center.distanceTo(truck.pos)).toBeLessThan(0.001);
  const aim = getAimCandidates(combat, [], samplePoValleyHeight).find(c => c.id === `truck:${truck.id}`)!;
  const future = aim.positionAt!(1);

  const positions = batch.geometry.getAttribute('position');
  const vertices = Array.from({ length: positions.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(positions, i));
  const nose = Math.min(...vertices.map(v => v.z));
  const { bulletSpeed, bulletTtlSec } = WEAPONS_CONFIG;
  for (const side of [-1, 1]) {
    const corner = vertices.filter(p => p.z === nose && p.x * side > 0).sort((a, b) => a.y - b.y)[0]!;
    for (const degrees of [0, 20, 45]) {
      const angle = THREE.MathUtils.degToRad(degrees);
      const velocity = new THREE.Vector3(-side * Math.cos(angle), -Math.sin(angle), 0)
        .transformDirection(matrix).multiplyScalar(bulletSpeed);
      const start = corner.clone().applyMatrix4(matrix).addScaledVector(velocity, -FIXED_DT / 2);
      spawnBullet(combat.playerBullets, start, velocity, bulletTtlSec, 1);
      expect(stepPlayerBullets(combat, FIXED_DT, 0, samplePoValleyHeight)).toBe(1);
    }
  }
  expect(truck.health).toBe(truck.maxHealth - 6);
  stepTrucks(combat, 1, samplePoValleyHeight);
  expect(future.y).toBeCloseTo(truck.pos.y + TRUCKS_CONFIG.hitOffsetY, 6);
});

it('keeps low incoming rounds above the visible road only beside a live truck', () => {
  const combat = createCombatState();
  startTrucks(combat, samplePoValleyHeight);
  stepTrucks(combat, 95.7, samplePoValleyHeight);
  const truck = combat.trucks[2]!;
  const { bulletSpeed, bulletTtlSec } = WEAPONS_CONFIG;
  const { x, z } = truck.pos;
  const velocity = { x: 0, y: 0, z: -bulletSpeed };
  const endZ = z + bulletSpeed * FIXED_DT;
  const y = samplePoValleyVisualY(x, endZ) + 0.5;
  expect(y).toBeLessThan(samplePoValleyHeight(x, endZ));
  const fire = () => spawnBullet(combat.playerBullets, { x, y, z: endZ + bulletSpeed * FIXED_DT }, velocity, bulletTtlSec, 1);
  const step = () => stepPlayerBullets(combat, FIXED_DT, 0, samplePoValleyHeight);
  const shot = fire();
  expect(step()).toBe(0);
  expect(shot.active).toBe(true);
  expect(step()).toBe(1);
  truck.destroyed = true;
  const after = fire();
  expect(step()).toBe(0);
  expect(after.active).toBe(false);
});

it('detonates beside the convoy at the predicted height even below the continuous hillside', () => {
  const combat = createCombatState();
  startTrucks(combat, samplePoValleyHeight);
  stepTrucks(combat, 95.7, samplePoValleyHeight);
  const truck = combat.trucks[2]!;
  const x = truck.pos.x;
  const z = truck.pos.z + WEAPONS_CONFIG.bulletSpeed * FIXED_DT + 1;
  const release = { pos: { x, y: samplePoValleyVisualY(x, z) + 8, z }, vel: { x: 0, y: -80, z: 0 } };
  const predicted = predictPiaveBombImpact(combat, release, false, 0, samplePoValleyHeight)!;
  expect(predicted.pos.y).toBeLessThan(samplePoValleyHeight(x, z));
  const bomb = combat.bombs.items[0]!;
  Object.assign(bomb, release, { active: true, ttl: 3 });
  while (bomb.active && bomb.ttl > 0) {
    stepTrucks(combat, FIXED_DT, samplePoValleyHeight);
    stepBombsAndBlasts(combat, FIXED_DT, 0, undefined, samplePoValleyHeight);
  }
  expect(combat.explosions.find(e => e.kind === 'bomb')?.pos).toEqual(predicted.pos);
});
