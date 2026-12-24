import { PISA_RUNWAY } from '../src/mission/segundaRunway.ts';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { BoxGeometry, PerspectiveCamera, Group, InstancedMesh, Matrix4, Mesh, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { AssetLoader, type AssetManifest, type LoadedAssetResult } from '../src/render/assetLoader.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { ChaseCameraController } from '../src/render/camera.ts';
import { SEGUNDA_TRAIN, segundaCarPoseAt } from '../src/combat/segundaTrain.ts';
import { SegundaSession } from '../src/mission/segundaSession.ts';
import { SegundaWorld } from '../src/world/segundaWorld.ts';

const assets = {
  open_wagon: { url: '/open_wagon.glb' },
  light_gun: { url: '/light_gun.glb' },
};

function setup(manifest: AssetManifest | null, models?: (id: string) => Promise<LoadedAssetResult>) {
  const loader = new AssetLoader();
  vi.spyOn(loader, 'loadManifest').mockResolvedValue(manifest);
  const load = vi.spyOn(loader, 'loadAssetOrProxy').mockImplementation((id, proxy) =>
    id in assets && models ? models(id) : Promise.resolve({ object: proxy(), source: 'proxy' }),
  );
  const world = new SegundaWorld(loader, new Vector3(1, 1, 1).normalize());
  return { world, load };
}

async function loadedWorld() {
  const spec = 'node:fs';
  const fs = await import(/* @vite-ignore */ spec) as { readFileSync(path: URL): Uint8Array };
  const { world } = setup({ schema: 1, assets }, async key => {
    const bytes = fs.readFileSync(new URL(`../public/assets/${key}.glb`, import.meta.url));
    const { scene } = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '');
    return { object: scene, source: 'glb' };
  });
  await expect.poll(() => world.defenseStatus).toBe('ready');
  return world;
}

it('recognizes the west wagon on the recorded 640 × 320 level pass above the flight strip', async () => {
  const world = await loadedWorld();
  const state = createInitialGameState();
  const session = new SegundaSession();
  session.start(state, true, null, 'search');
  Object.assign(session.train, {
    identified: true, engineHealth: 0, speed: 0, restTimeSec: SEGUNDA_TRAIN.restBeforeClearanceSec,
  });
  const controller = new ChaseCameraController(2);
  controller.setSegundaFraming(true);
  controller.railView = 'west';
  const { camera } = controller;
  const aircraft = new Group();
  const poses = [
    [0, -2623.7034, 100.2924, -796.1936, 0.5688, 79.7173, 2.7856, 550.9331, 8.5837],
    [3, -2626.8774, 100.3215, -796.766, 0.481, 79.8073, 3.0081, 551.3556, 8.3829],
    [6, -2630.0524, 100.3443, -797.3332, 0.3791, 79.9045, 3.3231, 551.768, 8.1821],
    [9, -2633.2285, 100.3647, -797.8944, 0.3624, 80.0176, 3.6992, 552.1704, 7.9813],
    [12, -2636.4058, 100.3864, -798.4488, 0.4021, 80.1455, 3.8821, 552.5628, 7.7804],
    [15, -2639.5844, 100.4118, -798.9959, 0.4781, 80.279, 3.8315, 552.9451, 7.5795],
    [18, -2642.7642, 100.442, -799.5356, 0.558, 80.4091, 3.6293, 553.3174, 7.3787],
    [21, -2645.945, 100.4727, -800.0687, 0.5271, 80.5244, 3.3359, 553.6797, 7.1777],
    [24, -2649.1269, 100.4982, -800.5958, 0.4093, 80.6263, 3.2134, 554.0318, 6.9768],
    [27, -2652.3098, 100.5182, -801.1174, 0.3373, 80.7291, 3.301, 554.374, 6.7758],
    [30, -2655.4937, 100.5371, -801.6329, 0.3412, 80.8409, 3.5272, 554.7061, 6.5748],
    [31, -2656.5552, 100.5437, -801.8033, 0.3546, 80.8807, 3.6247, 554.8145, 6.5078],
    [33, -2658.6787, 100.5581, -802.1417, 0.395, 80.9646, 3.8447, 555.0281, 6.3738],
    [36, -2661.8649, 100.5835, -802.6432, 0.4805, 81.102, 4.2225, 555.3401, 6.1727],
    [39, -2665.0522, 100.613, -803.1366, 0.5322, 81.2498, 4.5079, 555.642, 5.9716],
    [42, -2668.2408, 100.641, -803.6219, 0.4689, 81.3945, 4.4972, 555.9339, 5.7705],
    [45, -2671.4307, 100.6624, -804.0994, 0.3299, 81.5309, 4.292, 556.2157, 5.5693],
    [48, -2674.6217, 100.6774, -804.5695, 0.2452, 81.6635, 4.0118, 556.4875, 5.368],
  ] as const;
  const clearFrames: number[] = [];
  for (const [frame, x, y, z, pitch, yaw, bank, headS, speed] of poses) {
    Object.assign(session.westTrain, { headS, speed, departed: true });
    state.player.pos = { x, y, z };
    state.player.rotationDeg = { x: pitch, y: yaw, z: bank };
    controller.railSubject = segundaCarPoseAt(SEGUNDA_TRAIN.cars[3], headS, 0, 'west');
    controller.snapToPlayer(state.player);
    camera.updateMatrixWorld();
    world.sync(session, 1, camera.position);
    world.group.updateMatrixWorld(true);
    const visible = world.cargoVisible('west', camera, aircraft, 320, false, (u, v) =>
      u * 640 >= 123 && u * 640 <= 517 && v * 320 >= 285 && v * 320 <= 308);
    if (visible) clearFrames.push(frame);
    session.observeCargo('west', visible, frame / 60);
    if (session.westTrain.identified) break;
  }
  expect(session.westTrain.identified, JSON.stringify(clearFrames)).toBe(true);
});

it.each(['opening', 'west'] as const)('requires a clear look at the loaded %s gun wagon', async id => {
  const world = await loadedWorld();
  const session = new SegundaSession();
  session.start(createInitialGameState(), true);
  const camera = new PerspectiveCamera(53.13, 2, 0.1, 5000);
  const player = new Group();
  world.sync(session, 1, camera.position);
  world.group.updateMatrixWorld(true);
  const rear = world.group.getObjectByName(id === 'west' ? 'segunda_west_wagon_3' : 'segunda_wagon_3')!;
  const socket = rear.getObjectByName('GunSocket')!;
  const center = rear.localToWorld(new Vector3(0, 3.4, 0));
  const check = (paused = false) => {
    camera.updateMatrixWorld(true);
    player.updateMatrixWorld(true);
    return world.cargoVisible(id, camera, player, 320, paused);
  };
  camera.position.copy(rear.localToWorld(new Vector3(-170, 55, 0)));
  camera.lookAt(rear.localToWorld(new Vector3(0, 3.4, 36)));
  expect(check()).toBe(true);
  expect(check(true)).toBe(false);
  const mask = vi.fn((u: number, v: number) => u > 0.25 && u < 0.75 && v > 0.25 && v < 0.75);
  expect(world.cargoVisible(id, camera, player, 320, false, mask)).toBe(false);
  expect(mask).toHaveReturnedWith(true);
  const blocker = new Mesh(new BoxGeometry(18, 12, 18));
  blocker.position.lerpVectors(camera.position, center, 0.5);
  player.add(blocker);
  expect(check()).toBe(false);
  blocker.visible = false;
  expect(check()).toBe(true);
  socket.visible = false;
  expect(check()).toBe(false);
  socket.visible = true;
  camera.lookAt(camera.position.clone().sub(center).add(camera.position));
  expect(check()).toBe(false);
  camera.position.copy(rear.localToWorld(new Vector3(-1000, 100, 0)));
  camera.lookAt(center);
  expect(check()).toBe(false);
  camera.position.copy(rear.localToWorld(new Vector3(-170, 55, 0)));
  camera.lookAt(center);
  expect(check()).toBe(true);
  session.atPisa = true;
  world.sync(session, 1, camera.position);
  expect(check()).toBe(false);
});

describe('Segunda defense asset readiness', () => {
  it('skips both defense requests for an unconfigured manifest', async () => {
    const { world, load } = setup({ schema: 1, assets: {} });
    await expect.poll(() => world.defenseStatus).toBe('unconfigured');
    expect(load).not.toHaveBeenCalledWith('open_wagon', expect.any(Function));
    expect(load).not.toHaveBeenCalledWith('light_gun', expect.any(Function));
  });

  it('fails a partially configured manifest without requesting either defense model', async () => {
    const { world, load } = setup({ schema: 1, assets: { open_wagon: assets.open_wagon } });
    await expect.poll(() => world.defenseStatus).toBe('failed');
    expect(load).not.toHaveBeenCalledWith('open_wagon', expect.any(Function));
    expect(load).not.toHaveBeenCalledWith('light_gun', expect.any(Function));
  });

  it('fails a broken model while its partner is still pending', async () => {
    const never = new Promise<LoadedAssetResult>(() => {});
    const { world } = setup({ schema: 1, assets }, (id) =>
      id === 'open_wagon' ? Promise.resolve({ object: new Group(), source: 'proxy' }) : never,
    );
    await expect.poll(() => world.defenseStatus).toBe('failed');
  });

  it.each([true, false])('waits for the second model and checks its binding (valid=%s)', async (valid) => {
    const deck = new Group();
    const socket = new Group();
    socket.name = 'GunSocket';
    const runningGear = new Mesh();
    runningGear.name = 'WagonDeckAndRunningGear';
    deck.add(socket, runningGear);

    const yaw = new Group();
    yaw.name = 'GunYaw';
    const elevation = new Group();
    elevation.name = 'GunElevation';
    const rest = new Group();
    rest.name = 'GunDisabledPose';
    const barrel = new Mesh();
    barrel.name = 'GunCradleAndBarrel';
    const muzzle = new Group();
    muzzle.name = 'GunMuzzle';
    elevation.add(barrel);
    if (valid) elevation.add(muzzle);
    yaw.add(elevation, rest);

    let finishGun!: (asset: LoadedAssetResult) => void;
    const pendingGun = new Promise<LoadedAssetResult>(resolve => { finishGun = resolve; });
    const { world, load } = setup({ schema: 1, assets }, (id) =>
      id === 'open_wagon' ? Promise.resolve({ object: deck, source: 'glb' }) : pendingGun,
    );
    await expect.poll(() => load.mock.calls.some(([id]) => id === 'light_gun')).toBe(true);
    expect(world.defenseStatus).toBe('loading');
    expect(deck.parent).toBeNull();
    finishGun({ object: yaw, source: 'glb' });
    await expect.poll(() => world.defenseStatus).toBe(valid ? 'ready' : 'failed');
    expect(deck.parent?.name).toBe(valid ? 'segunda_west_wagon_3' : undefined);
    if (valid) expect(deck.visible).toBe(false);
  });
});

it('renders three distinct proxy escorts and hides them on reset', async () => {
  const { world } = setup({ schema: 1, assets: {} });
  await expect.poll(() => world.defenseStatus).toBe('unconfigured');
  const session = new SegundaSession();
  session.start(createInitialGameState());
  world.sync(session, 1, new Vector3());
  const planes = world.group.children.filter(node => node.getObjectByName('propeller'));
  expect(planes).toHaveLength(3);
  for (const [i, plane] of planes.entries()) {
    expect(plane.visible).toBe(true);
    expect(plane.position).toMatchObject(session.formation.wingmen[i]!.pos);
  }
  world.reset();
  expect(planes.every(plane => !plane.visible)).toBe(true);
});

it('keeps Pisa clear of the railway and shares the flight surface through a circuit', () => {
  const { world } = setup({ schema: 1, assets: {} });
  const session = new SegundaSession();
  session.start(createInitialGameState());
  const pisa = world.group.getObjectByName('segunda_pisa')!;
  const rail = world.group.getObjectByName('segunda_railway')!;
  const strip = pisa.getObjectByName('pisa_pavement') as Mesh;
  const { center, width, length, headingDeg } = PISA_RUNWAY;
  expect(pisa.position).toMatchObject(center);
  expect(pisa.rotation.y).toBeCloseTo(headingDeg * Math.PI / 180);
  expect(strip.scale.toArray()).toEqual([width, 1, length]);
  expect(pisa.getObjectByName('pisa_paint')).toBeUndefined();
  const landmarks = pisa.getObjectByName('pisa_landmarks') as InstancedMesh;
  expect(landmarks.count).toBeGreaterThan(0);
  const m = new Matrix4();
  for (let i = 0; i < landmarks.count; i++) {
    landmarks.getMatrixAt(i, m);
    const { x } = new Vector3().setFromMatrixPosition(m);
    const size = new Vector3().setFromMatrixScale(m);
    expect(Math.abs(x) - size.x / 2).toBeGreaterThan(width / 2);
  }
  const pos = strip.geometry.getAttribute('position');
  const indices = strip.geometry.getIndex()!;
  const vertex = (i: number) => new Vector3().fromBufferAttribute(pos, indices.getX(i));
  for (let i = 0; i < indices.count; i += 3) {
    const a = vertex(i);
    const b = vertex(i + 1);
    const c = vertex(i + 2);
    expect(b.sub(a).cross(c.sub(a)).normalize().y).toBeGreaterThan(0.5);
    expect(a.y).toBeCloseTo(0);
  }
  for (const atPisa of [true, false, true, true]) {
    session.atPisa = atPisa;
    world.sync(session, 1, new Vector3());
    expect(pisa.visible).toBe(true);
    expect(world.group.getObjectByName('winter_fields')!.parent!.visible).toBe(true);
    expect(rail.visible).toBe(!atPisa);
    expect(rail.getObjectByName('segunda_plume')).toBeDefined();
    expect(pisa.getObjectByName('segunda_plume')).toBeUndefined();
  }
  world.reset();
  expect(pisa.visible || rail.visible).toBe(false);
});
