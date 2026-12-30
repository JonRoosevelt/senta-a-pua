import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { expect, it } from 'vitest';
import { createCombatState, damageTrainCar, pushExplosion, resetCombatState } from '../src/combat/targets.ts';
import { spawnBullet } from '../src/combat/weapons.ts';
import { buildWorldRenderState, createInitialGameState } from '../src/core/state.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { AssetLoader, type LoadedAssetResult } from '../src/render/assetLoader.ts';
import { railPitchAtS, railSurfaceYAtZ } from '../src/world/railway.ts';
import { CombatVisuals } from '../src/world/combatVisuals.ts';
import { PoValleyWorldScene } from '../src/world/worldScene.ts';

it('draws player rounds only for the active chapter and clears them between flights', () => {
  const world = new PoValleyWorldScene(new AssetLoader({ manifestUrl: 'invalid://skip' }));
  const camera = new THREE.PerspectiveCamera();
  const state = createInitialGameState();
  const session = createMissionSession(state);
  session.segunda.start(state);
  const frame = buildWorldRenderState(state, 1);
  const sync = () => world.syncCombat(session, frame, 1, camera);
  const shared = world.scene.getObjectByName('player_tracers') as THREE.InstancedMesh;
  for (const [theatre, pool, x] of [
    ['piave', session.combat.playerBullets, 10],
    ['prologue', session.prologue.combat.playerBullets, 20],
    ['suffolk', session.suffolk.combat.playerBullets, 30],
    ['segunda', session.segunda.bullets, 40],
  ] as const) {
    world.setTheatre(theatre);
    expect(shared.count).toBe(0);
    spawnBullet(pool, { x, y: 30, z: 50 }, { x: 0, y: 0, z: -100 }, 1, 1);
    frame.screen = 'mission';
    sync();
    const visible: number[] = [];
    world.scene.traverseVisible(node => {
      if (node.name !== 'player_tracers' && node.name !== 'segunda_tracers') return;
      if (!(node instanceof THREE.InstancedMesh)) return;
      const matrix = new THREE.Matrix4();
      for (let i = 0; i < node.count; i++) {
        node.getMatrixAt(i, matrix);
        visible.push(matrix.elements[12]!);
      }
    });
    expect(visible, theatre).toEqual([x]);
    if (theatre !== 'segunda') {
      frame.screen = 'menu';
      sync();
      expect(shared.visible).toBe(false);
      expect(shared.count).toBe(0);
      frame.screen = 'mission';
      sync();
    }
  }
});

it('restores sparse Piave pools after destruction, chapter changes and combat reset', () => {
  const scene = new THREE.Scene();
  const visuals = new CombatVisuals(scene);
  const camera = new THREE.PerspectiveCamera();
  const frame = buildWorldRenderState(createInitialGameState(), 1);
  frame.screen = 'mission';
  const combat = createCombatState();
  const sync = (time: number) => {
    frame.simTimeSec = time;
    visuals.sync(combat, frame, 1, camera);
  };
  const pool = (name: string) => scene.getObjectByName(name) as THREE.InstancedMesh;
  const shots = ['player_tracers', 'enemy_tracers', 'bombs'];
  const idle = () => {
    for (const name of [...shots, 'trucks', 'explosion_puffs', 'aa_tracers', 'flak_flash']) {
      expect(pool(name).visible, name).toBe(false);
      expect(pool(name).count, name).toBe(0);
    }
  };

  sync(0);
  idle();
  for (const time of [5, 10]) {
    for (const item of [combat.playerBullets, combat.enemyBullets, combat.bombs]) {
      const shot = item.items.at(-1)!;
      shot.active = true;
      shot.vel.z = 100;
      shot.pos.x = time;
    }
    combat.trucksStarted = true;
    const truck = combat.trucks.at(-1)!;
    truck.active = true;
    combat.flakShells[0]!.active = true;
    combat.flakShells[0]!.vel.y = 100;
    pushExplosion(combat, 'bomb', truck.pos).ageSec = 0.06;
    sync(time);
    for (const name of shots) {
      const matrix = new THREE.Matrix4();
      pool(name).getMatrixAt(0, matrix);
      expect(matrix.elements[12], name).toBe(time);
      expect(pool(name).count, name).toBe(1);
      expect(pool(name).visible, name).toBe(true);
    }
    for (const name of ['trucks', 'explosion_puffs', 'aa_tracers', 'flak_flash']) {
      expect(pool(name).count, name).toBeGreaterThan(0);
      expect(pool(name).visible, name).toBe(true);
    }
    visuals.setPiaveEntitiesVisible(false);
    const visible = new Set<THREE.Object3D>();
    scene.traverseVisible(node => visible.add(node));
    expect(visible.has(pool('bombs'))).toBe(false);
    visuals.setPiaveEntitiesVisible(true);
    scene.traverseVisible(node => visible.add(node));
    expect(visible.has(pool('bombs'))).toBe(true);
    truck.destroyed = true;
    sync(time + 0.2);
    expect(pool('trucks').visible).toBe(false);
    expect(pool('flak_flash').visible).toBe(false);
    expect(pool('aa_tracers').visible).toBe(true);
    resetCombatState(combat);
    sync(0);
    idle();
  }
});

it('lets the camera and light cull each loaded wingman and locomotive independently', async () => {
  const scene = new THREE.Scene();
  const loader = new AssetLoader();
  loader.loadAssetOrProxy = async (id, proxy): Promise<LoadedAssetResult> => {
    if (id !== 'p47' && id !== 'segunda-engine') return { source: 'proxy', object: proxy() };
    const mesh = new THREE.Mesh(new THREE.BoxGeometry());
    mesh.name = id;
    mesh.castShadow = true;
    const root = new THREE.Group().add(mesh);
    if (id === 'segunda-engine') {
      const stack = new THREE.Object3D();
      stack.name = 'StackLip';
      const glb = readFileSync('public/assets/segunda-engine.glb');
      const nodes: { name: string; translation: number[] }[] = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString()).nodes;
      stack.position.fromArray(nodes.find(node => node.name === stack.name)!.translation);
      root.add(stack);
    }
    return { source: 'glb', object: root };
  };
  const visuals = new CombatVisuals(scene, loader);
  const frame = buildWorldRenderState(createInitialGameState(), 1);
  const combat = createCombatState();
  const sync = () => visuals.sync(combat, frame, 0.5, new THREE.PerspectiveCamera());
  sync();
  await Promise.resolve();
  expect(scene.getObjectByName('segunda-engine')).toBeUndefined();
  frame.screen = 'mission';
  sync();
  await Promise.resolve();
  sync();
  for (const [id, count] of [['p47', 2], ['segunda-engine', 1]] as const) {
    const models = scene.getObjectsByProperty('name', id);
    expect(models).toHaveLength(count);
    for (const model of models) expect(model).toMatchObject({ frustumCulled: true, castShadow: true });
  }
  const stack = scene.getObjectByName('StackLip')!;
  const loco = combat.train.loco;
  loco.prevPos.z -= 2;
  loco.headingRad = 0.4;
  sync();
  const z = loco.pos.z - 1;
  const expected = stack.position.clone()
    .applyEuler(new THREE.Euler(railPitchAtS(loco.s), loco.headingRad, 0, 'YXZ'))
    .add(new THREE.Vector3(loco.pos.x, railSurfaceYAtZ(z, loco.pos.y), z));
  expect(stack.getWorldPosition(new THREE.Vector3()).distanceTo(expected)).toBeLessThan(1e-5);
  const smoke = scene.getObjectByName('smoke_puffs') as THREE.InstancedMesh;
  const heights = () => Array.from({ length: smoke.count }, (_, i) => {
    const m = new THREE.Matrix4();
    smoke.getMatrixAt(i, m);
    return m.elements[13];
  });
  const before = heights();
  stack.position.y += 1;
  sync();
  expect(heights().some((y, i) => Math.abs(y - before[i]! - 1) < 1e-4)).toBe(true);
});

it('keeps boxcars aligned through proxy swap, destruction, track exit and reset', async () => {
  const scene = new THREE.Scene();
  const model = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  mesh.position.set(0.3, 0.1, -0.5);
  mesh.castShadow = mesh.receiveShadow = true;
  model.add(mesh);
  const loader = new AssetLoader();
  loader.loadAssetOrProxy = async (id, proxy): Promise<LoadedAssetResult> =>
    id === 'segunda-boxcar' ? { source: 'glb', object: model } : { source: 'proxy', object: proxy() };
  const visuals = new CombatVisuals(scene, loader);
  const batch = scene.getObjectByName('train_boxcars') as THREE.InstancedMesh;
  const combat = createCombatState();
  const frame = buildWorldRenderState(createInitialGameState(), 1);
  const camera = new THREE.PerspectiveCamera();
  frame.screen = 'mission';
  const sync = () => visuals.sync(combat, frame, 0.5, camera);
  const cars = combat.train.boxcars;
  const car = cars[1]!;
  const actual = new THREE.Matrix4();

  sync();
  expect(batch.count).toBe(cars.length);
  batch.getMatrixAt(1, actual);
  expect(actual.elements[13]).toBeCloseTo(railSurfaceYAtZ(car.pos.z, car.pos.y));
  for (const proxy of [batch, scene.getObjectByName('train_loco_proxy') as THREE.InstancedMesh]) {
    expect(proxy.castShadow && proxy.receiveShadow).toBe(true);
    proxy.geometry.computeBoundingBox();
    expect(proxy.geometry.boundingBox!.min.y).toBeCloseTo(0, 5);
  }

  await Promise.resolve();
  expect(batch.geometry).toBe(mesh.geometry);
  expect(batch.material).toBe(mesh.material);
  expect(batch.castShadow && batch.receiveShadow).toBe(true);
  expect(batch.frustumCulled).toBe(true);
  expect(damageTrainCar(combat, cars[0]!, cars[0]!.health, 'gun')).toBe(true);
  car.prevPos.x -= 2;
  car.prevPos.z -= 4;
  car.headingRad = 0.4;
  sync();
  expect(batch.count).toBe(cars.length - 1);
  const wrapper = new THREE.Group();
  const z = car.pos.z - 2;
  wrapper.position.set(car.pos.x - 1, railSurfaceYAtZ(z, car.pos.y), z);
  wrapper.rotation.set(railPitchAtS(car.s), car.headingRad, 0, 'YXZ');
  const expected = new THREE.Group();
  expected.add(mesh.clone());
  wrapper.add(expected);
  wrapper.updateMatrixWorld(true);
  batch.getMatrixAt(0, actual);
  expected.children[0]!.matrixWorld.elements.forEach((value, i) => {
    expect(actual.elements[i]).toBeCloseTo(value, 3);
  });

  const start = batch.boundingSphere!.clone();
  for (const item of cars) {
    item.pos.x += 500;
    item.prevPos.x += 500;
  }
  sync();
  expect(batch.boundingSphere!.center.x).toBeCloseTo(start.center.x + 500, 3);
  expect(batch.boundingSphere!.intersectsSphere(start)).toBe(false);
  for (const item of cars) item.pos.z = item.prevPos.z = 6000;
  sync();
  expect(batch.count).toBe(0);
  expect(batch.visible).toBe(false);
  resetCombatState(combat);
  sync();
  expect(batch.visible).toBe(true);
  expect(batch.count).toBe(cars.length);
  expect(batch.boundingSphere!.intersectsSphere(start)).toBe(true);
});

it('draws December impact at contact, isolates Piave and clears reused particles', () => {
  const scene = new THREE.Scene();
  const visuals = new CombatVisuals(scene);
  const combat = createCombatState();
  const pool = (name: string) => scene.getObjectByName(name) as THREE.InstancedMesh;
  const pools = ['explosion_puffs', 'smoke_puffs', 'ember_sparks'].map(pool);
  const flash = pools[0]!;
  const matrix = new THREE.Matrix4();
  const velocity = { x: 0, y: -8, z: -60 };
  visuals.setPiaveEntitiesVisible(false);
  for (const cause of ['ground', 'flak'] as const) {
    const pos = { x: 12, y: cause === 'ground' ? 0 : 96, z: -60 };
    const impact = { cause, pos, velocity };
    resetCombatState(combat);
    pushExplosion(combat, 'bomb', velocity).ageSec = 0.1;
    const event = pushExplosion(combat, 'player', pos);
    visuals.syncFatalImpact(combat, 10, impact);
    expect(flash.count).toBe(1);
    flash.getMatrixAt(0, matrix);
    expect(new THREE.Vector3().setFromMatrixPosition(matrix)).toMatchObject(pos);
    event.ageSec = 0.6;
    visuals.syncFatalImpact(combat, 10.6, impact);
    const visible = new Set<THREE.Object3D>();
    scene.traverseVisible(node => visible.add(node));
    expect(visible.has(scene.getObjectByName('piave_combat_entities')!)).toBe(false);
    for (const mesh of pools) {
      expect(visible.has(mesh)).toBe(true);
      expect(mesh.count).toBeGreaterThan(0);
    }
    if (cause === 'ground') visuals.resetTransientVfx();
    else visuals.setPiaveEntitiesVisible(true);
    for (const mesh of pools) expect(mesh.count).toBe(0);
  }
});
