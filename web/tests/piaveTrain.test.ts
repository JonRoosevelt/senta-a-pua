import { readFileSync } from 'node:fs';
import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { beforeAll, expect, it, vi } from 'vitest';
import { BOMB_CONFIG, TARGETS_CONFIG, TRAIN_CONFIG, WEAPONS_CONFIG } from '../src/combat/config.ts';
import { railPitchAtS, railSurfaceYAtZ, sAtZ } from '../src/combat/railPath.ts';
import {
  predictPiaveBombImpact, createCombatState, damagePillar, damageTrainCar, getAimCandidates, isBridgeDestroyed,
  stepBombsAndBlasts, stepPlayerBullets, stepTrain, trainCarCenter, type CombatState, type TrainCarState,
} from '../src/combat/targets.ts';
import { predictGunIntercept, selectGunAim, spawnBullet, spawnPlayerVolley, type AimCandidate } from '../src/combat/weapons.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createRng } from '../src/core/rng.ts';
import { buildWorldRenderState, createInitialGameState } from '../src/core/state.ts';
import { createMissionFlowState } from '../src/mission/missionFlow.ts';
import { buildHudOverlay } from '../src/ui/hudData.ts';
import { AssetLoader } from '../src/render/assetLoader.ts';
import { CombatVisuals } from '../src/world/combatVisuals.ts';
import { samplePoValleyHeight } from '../src/world/poValleyHeight.ts';
import { bridgeEndTilt } from '../src/world/railway.ts';

const models = new Map<string, T.Group>();
beforeAll(async () => {
  const loader = new GLTFLoader().register(parser => ({
    name: 'embedded-png',
    async loadTexture(index) {
      const image = parser.json.images[parser.json.textures[index].source];
      expect(new DataView(await parser.loadBufferView(image.bufferView)).getUint32(0)).toBe(0x89504e47);
      return new T.Texture();
    },
  }));
  for (const id of ['segunda-engine', 'segunda-boxcar']) {
    const bytes = readFileSync('public/assets/' + id + '.glb');
    const { scene } = await loader.parseAsync(new Uint8Array(bytes).buffer, '');
    scene.traverse(node => {
      if (node instanceof T.Mesh) node.material.side = T.DoubleSide;
    });
    scene.updateMatrixWorld();
    models.set(id, scene);
  }
});

function at(z: number) {
  const c = createCombatState();
  c.train.headS = sAtZ(z) + TRAIN_CONFIG.locoCenterOffset;
  stepTrain(c, 0);
  stepTrain(c, 0);
  return c;
}

function matrix(c: CombatState, car: TrainCarState, alpha = 1) {
  const p = new T.Vector3().lerpVectors(car.prevPos, car.pos, alpha);
  const s = car.prevS + (car.s - car.prevS) * alpha;
  const m = new T.Matrix4().makeRotationFromEuler(new T.Euler(railPitchAtS(s), car.headingRad, 0, 'YXZ'));
  m.setPosition(p.x, railSurfaceYAtZ(p.z, p.y), p.z);
  const tilt = bridgeEndTilt(p.z, c, isBridgeDestroyed(c));
  return tilt ? m.premultiply(tilt) : m;
}

function shoot(c: CombatState, start: T.Vector3, end: T.Vector3) {
  spawnBullet(c.playerBullets, start, end.clone().sub(start).divideScalar(FIXED_DT),
    WEAPONS_CONFIG.bulletTtlSec, WEAPONS_CONFIG.bulletDamage);
  return stepPlayerBullets(c, FIXED_DT, 0, samplePoValleyHeight);
}

it.each([false, true])('matches mesh intersections and gaps with motion %s', moving => {
  const probe = (box: boolean, x: number, y: number, z: number, hit: boolean, vertical = false) => {
    const c = at(2420);
    const car = box ? c.train.boxcars[0]! : c.train.loco;
    const mesh = models.get(box ? 'segunda-boxcar' : 'segunda-engine')!;
    const start = new T.Vector3(x, y, z);
    const direction = vertical ? new T.Vector3(0, -1, 0) : new T.Vector3(1, 0, 0);
    const distance = WEAPONS_CONFIG.bulletSpeed * FIXED_DT;
    const end = start.clone().addScaledVector(direction, distance);
    const ray = new T.Raycaster(start, direction, 0, distance);
    const label = [car.id, x, y, z].join(' ');
    expect(ray.intersectObject(mesh).length > 0, label).toBe(hit);
    if (moving) stepTrain(c, FIXED_DT);
    const hp = car.health;
    expect(shoot(c, start.applyMatrix4(matrix(c, car, 0)), end.applyMatrix4(matrix(c, car))), label).toBe(+hit);
    expect(car.health, label).toBe(hp - Number(hit) * WEAPONS_CONFIG.bulletDamage);
  };
  probe(false, -3.5, 3, 3, true);
  probe(false, -3.5, 4.84, 7.15, true);
  probe(false, -3.5, 4.5, 7.15, true);
  for (const sign of [-1, 1]) {
    probe(false, sign * 1.1, 6, 9.15, true, true);
    probe(false, sign * 1.48, 6, -8.52, true, true);
    probe(true, -3.5, 4, sign * 6.6, true);
    probe(false, sign * 3, 6, 0, false, true);
  }
  probe(false, -3.5, 6, 0, false);
  probe(true, -3.5, 6, 0, false);
  probe(false, -3.5, 4.94, 7.15, false);
  probe(false, 0.55, 6, 9.15, false, true);
  probe(false, -3.5, 1.1, -9.5, false);
  probe(true, -3.5, 1.1, -7.9, false);
});

it('catches a rear buffer that has already passed the round at tick end', () => {
  const c = at(2420);
  stepTrain(c, FIXED_DT);
  const m = matrix(c, c.train.loco, 0);
  expect(shoot(c, new T.Vector3(-3.5, 1.06, -9.11).applyMatrix4(m),
    new T.Vector3(3.5, 1.06, -9.11).applyMatrix4(m))).toBe(1);
});

it.each([1650, 1937, 2400, 3080, 3280])('locks on the moving body at z=%i', z => {
  const c = at(z);
  const player = createInitialGameState().player;
  const candidates: AimCandidate[] = [];
  getAimCandidates(c, candidates);
  const loco = c.train.loco;
  const aim = candidates.find(a => a.id === 'train:loco')!;
  expect(new T.Vector3(0, 2.4, 0).applyMatrix4(matrix(c, loco)).distanceTo(aim.pos)).toBeLessThan(1e-6);
  player.pos = { x: loco.pos.x + 150, y: loco.pos.y + 55, z: loco.pos.z };
  const predicted = predictGunIntercept(player.pos, aim).pos;
  const d = new T.Vector3().subVectors(predicted, player.pos);
  player.rotationDeg = { x: Math.asin(d.y / d.length()) * 180 / Math.PI + 1.1,
    y: Math.atan2(-d.x, -d.z) * 180 / Math.PI, z: 0 };
  const lock = selectGunAim(player, candidates)!;
  expect(lock).toMatchObject({ aligned: true, id: aim.id });
  expect(lock.errorDeg).toBeCloseTo(1.1);
  spawnPlayerVolley(c.playerBullets, player, lock.pos, createRng(7));
  for (let i = 0; i < 30; i++) {
    stepTrain(c, FIXED_DT);
    stepPlayerBullets(c, FIXED_DT, 0, samplePoValleyHeight);
  }
  expect(loco.health).toBe(loco.maxHealth - WEAPONS_CONFIG.roundsPerVolley * WEAPONS_CONFIG.bulletDamage);
  for (const zLocal of [8.5, -8.4]) {
    const p = new T.Vector3(-3.5, 1.5, zLocal).applyMatrix4(matrix(c, loco, 0));
    const q = new T.Vector3(3.5, 1.5, zLocal).applyMatrix4(matrix(c, loco));
    expect(shoot(c, p, q)).toBe(1);
  }
});

function collapse(c: CombatState, north: boolean) {
  for (const i of [1, north ? 2 : 0]) damagePillar(c, c.pillars[i]!, 999, 'bomb');
}

it.each([false, true])('targets only the tipped survivor on north=%s', north => {
  const c = at(north ? 2548 : 2371);
  collapse(c, north);
  stepTrain(c, FIXED_DT);
  const car = north ? c.train.loco : c.train.boxcars[0]!;
  expect(car.lostInGap).toBe(false);
  const center = new T.Vector3(0, 2.4, 0).applyMatrix4(matrix(c, car));
  const candidates: AimCandidate[] = [];
  getAimCandidates(c, candidates);
  const aim = candidates.find(a => a.id === 'train:' + car.id)!;
  expect(center.distanceTo(aim.pos)).toBeLessThan(1e-6);
  const state = createInitialGameState();
  state.mission.screen = 'mission';
  state.player.isOnGround = false;
  state.player.pos = { x: 220, y: 120, z: 2250 };
  const flow = createMissionFlowState('GERMAN_RESPONSE');
  flow.discovered.train = true;
  const camera = new T.PerspectiveCamera(60, 16 / 9, 0.1, 12000);
  camera.position.copy(state.player.pos);
  camera.lookAt(center);
  camera.updateMatrixWorld();
  const hud = buildHudOverlay(state, c, flow, camera, 1280, 720, 0);
  const marker = hud.secondary.find(m => m.label === 'TREM')!;
  const point = new T.Vector3(0, 7, 0).applyMatrix4(matrix(c, car));
  expect(marker.distanceM).toBeCloseTo(point.distanceTo(state.player.pos), 5);
  for (const y of [TRAIN_CONFIG.y, center.y]) {
    const p = new T.Vector3(center.x - 3.5, y, center.z);
    expect(shoot(c, p, p.clone().setX(center.x + 3.5))).toBe(Number(y === center.y));
  }
  expect(car.health).toBe(car.maxHealth - WEAPONS_CONFIG.bulletDamage);
  damageTrainCar(c, car, car.health, 'gun');
  expect(c.explosions.at(-1)?.pos).toEqual(trainCarCenter(c, car));
  const scene = new T.Scene();
  const visuals = new CombatVisuals(scene);
  visuals.sync(c, buildWorldRenderState(createInitialGameState(), 1), 1, new T.PerspectiveCamera(), true);
  const cores = scene.getObjectByName('fire_cores') as T.InstancedMesh;
  const fire = new T.Matrix4();
  cores.getMatrixAt(cores.count - 3, fire);
  expect(new T.Vector3().setFromMatrixPosition(fire).distanceTo(center)).toBeLessThan(1);
});

it('loads the train only in Piave and follows the StackLip across both ramps and a tipped span', async () => {
  const scene = new T.Scene();
  const loader = new AssetLoader();
  const request = vi.spyOn(loader, 'loadAssetOrProxy').mockImplementation(async (id, proxy) => {
    const model = models.get(id);
    return model ? { object: model.clone(), source: 'glb' } : { object: proxy(), source: 'proxy' };
  });
  const visuals = new CombatVisuals(scene, loader);
  const cars = scene.getObjectByName('train_boxcars') as T.InstancedMesh<T.BufferGeometry, T.MeshStandardMaterial>;
  const gun = vi.spyOn(cars.material, 'dispose');
  const frame = buildWorldRenderState(createInitialGameState(), 1);
  const sync = (c: CombatState) => visuals.sync(c, frame, 0.5, new T.PerspectiveCamera(), isBridgeDestroyed(c));
  sync(at(1650));
  const trainLoads = () => request.mock.calls.filter(([id]) => models.has(id));
  expect(trainLoads()).toHaveLength(0);
  frame.screen = 'mission';
  sync(at(1650));
  await Promise.resolve();
  for (const z of [1650, 1937, 2400, 3080, 3280, 2548]) {
    const c = at(z);
    if (z === 2548) collapse(c, true);
    stepTrain(c, FIXED_DT);
    sync(c);
    const loco = c.train.loco;
    const m = matrix(c, loco, 0.5);
    const stack = scene.getObjectByName('StackLip')!;
    expect(stack.getWorldPosition(new T.Vector3()).distanceTo(
      new T.Vector3(0, 4.89, 7.15).applyMatrix4(m))).toBeLessThan(0.005);
    const batch = new T.Matrix4();
    const first = c.train.boxcars.find(car => !car.lostInGap);
    if (first) {
      cars.getMatrixAt(0, batch);
      expect(new T.Vector3().setFromMatrixPosition(batch).distanceTo(
        new T.Vector3().setFromMatrixPosition(matrix(c, first, 0.5)))).toBeLessThan(0.001);
    }
  }
  expect(trainLoads()).toHaveLength(2);
  expect(gun).not.toHaveBeenCalled();
});

it.each([1650, 1937, 2410, 3080, 2371, 2548, 2450])('matches predicted and live bomb time and location at z=%i', z => {
  const c = at(z);
  const gap = z === 2450;
  if (gap || z === 2371 || z === 2548) collapse(c, z === 2548);
  const car = z === 2371 ? c.train.boxcars[0]! : c.train.loco;
  const p = trainCarCenter(c, car);
  const release = {
    pos: { x: p.x, y: 35, z: p.z },
    vel: { x: Math.sin(car.headingRad) * TRAIN_CONFIG.speed, y: -50,
      z: gap || z === 2371 ? 0 : Math.cos(car.headingRad) * TRAIN_CONFIG.speed },
  };
  const prediction = predictPiaveBombImpact(c, release, false, 0, samplePoValleyHeight)!;
  const bomb = c.bombs.items[0]!;
  Object.assign(bomb, { active: true, pos: { ...release.pos }, vel: { ...release.vel }, ttl: BOMB_CONFIG.ttlSec });
  let elapsed = 0;
  while (bomb.active && elapsed < 2) {
    stepTrain(c, FIXED_DT);
    stepBombsAndBlasts(c, FIXED_DT, 0, undefined, samplePoValleyHeight);
    elapsed += FIXED_DT;
  }
  const impact = c.explosions.find(e => e.kind === 'bomb')!.pos;
  const fraction = (impact.y - bomb.prevPos.y) / (bomb.pos.y - bomb.prevPos.y);
  expect(prediction.timeSec).toBeCloseTo(elapsed - (1 - fraction) * FIXED_DT, 7);
  expect(prediction.pos).toEqual(impact);
  if (gap) {
    expect(impact.y).toBeCloseTo(0.2);
    expect(prediction.onTarget).toBe(false);
  } else {
    expect(prediction.onTarget).toBe(true);
    expect(car.destroyed).toBe(true);
    expect(impact.y).toBeGreaterThan(trainCarCenter(c, car).y + 1);
    if (isBridgeDestroyed(c)) expect(impact.y).toBeLessThan(TARGETS_CONFIG.deckHitY);
    if (z === 1650) expect(c.lastBombImpact?.outcome).toBe('secondary');
  }
});

it.each([false, true])('drops onto the sloping deck behind the last car on north=%s', north => {
  const c = at(1650);
  collapse(c, north);
  const z = north ? 2570 : 2330;
  const deck = new T.Vector3(TRAIN_CONFIG.trackX, TARGETS_CONFIG.deckHitY, z)
    .applyMatrix4(bridgeEndTilt(z, c, true)!);
  const release = { pos: { x: deck.x, y: 30, z: deck.z }, vel: { x: 0, y: -30, z: 0 } };
  const prediction = predictPiaveBombImpact(c, release, false, 0)!;
  expect(prediction.pos.y).toBeCloseTo(deck.y, 6);
});
