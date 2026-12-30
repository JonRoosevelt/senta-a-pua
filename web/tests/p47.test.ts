import { readFileSync } from 'node:fs';
import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { expect, it, vi } from 'vitest';
import { buildWorldRenderState, createInitialGameState } from '../src/core/state.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { computePropSpinRate } from '../src/flight/flightModel.ts';
import { SegundaSession } from '../src/mission/segundaSession.ts';
import { SegundaWorld } from '../src/world/segundaWorld.ts';
import { PIAVE_RETURN, SUFFOLK_RETURN } from '../src/mission/campaignRunways.ts';
import { PISA_RUNWAY } from '../src/mission/segundaRunway.ts';
import { PoValleyWorldScene } from '../src/world/worldScene.ts';
import { FLIGHT_CONFIG } from '../src/flight/config.ts';
import { AssetLoader, type AssetManifest } from '../src/render/assetLoader.ts';
import { createP47, poseP47 } from '../src/world/p47.ts';

const manifest: AssetManifest = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8'));

async function aircraft() {
  const entry = manifest.assets.p47!;
  const bytes = readFileSync('public/' + entry.url);
  const loader = new GLTFLoader().register(parser => ({
    name: 'embedded-png',
    async loadTexture(index) {
      const image = parser.json.images[parser.json.textures[index].source];
      const data = new DataView(await parser.loadBufferView(image.bufferView));
      expect(data.getUint32(0)).toBe(0x89504e47);
      expect([data.getUint32(16), data.getUint32(20)]).toEqual([1024, 1024]);
      return new T.Texture();
    },
  }));
  return loader.parseAsync(new Uint8Array(bytes).buffer, '');
}

function checkPose(plane: T.Object3D, height: number) {
  const wheels = plane.getObjectByName('gear') as T.Mesh;
  const prop = plane.getObjectByName('propeller')!;
  const point = new T.Vector3();
  plane.updateMatrixWorld();
  expect(wheels.visible).toBe(height < 8);
  const bottoms = [Infinity, Infinity, Infinity];
  const positions = wheels.geometry.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    point.fromBufferAttribute(positions, i);
    const slot = Math.abs(point.x) < 1 ? 1 : point.x < 0 ? 0 : 2;
    bottoms[slot] = Math.min(bottoms[slot]!, point.applyMatrix4(wheels.matrixWorld).y);
  }
  expect(Math.min(...bottoms)).toBeGreaterThanOrEqual(-0.0001);
  if (height === FLIGHT_CONFIG.wheelHeight) {
    expect(Math.max(...bottoms)).toBeLessThan(0.015);
    expect(T.MathUtils.radToDeg(plane.rotation.x)).toBeCloseTo(4);
  }

  // Minimize world Y over a full turn around the shaft for every blade vertex.
  let tip = Infinity;
  prop.traverse(node => {
    if (!(node instanceof T.Mesh)) return;
    const vertices = node.geometry.getAttribute('position');
    const m = node.matrixWorld.elements;
    for (let i = 0; i < vertices.count; i++) {
      point.fromBufferAttribute(vertices, i);
      tip = Math.min(tip, m[13] + m[9] * point.z - Math.hypot(m[1], m[5]) * Math.hypot(point.x, point.y));
    }
  });
  expect(tip).toBeGreaterThan(0.08);
  expect(Number.isFinite(tip)).toBe(true);
}

function checkClearance(plane: T.Group) {
  for (const [pitch, bank] of [[14, 0], [-3, 12], [0, -12]] as const) {
    for (const lift of [0, 0.02, 0.25, 0.5, 1, 1.5, 2, 4, 7]) {
      const height = FLIGHT_CONFIG.wheelHeight + lift;
      plane.position.y = height;
      plane.rotation.set(T.MathUtils.degToRad(pitch), Math.PI, T.MathUtils.degToRad(bank), 'YXZ');
      poseP47(plane, height);
      checkPose(plane, height);
      if (lift >= 4) expect(T.MathUtils.radToDeg(plane.rotation.x)).toBeCloseTo(pitch);
    }
  }
}

it('keeps the proxy and shipped P-47 clear through rotation and flare, sharing only static resources', async () => {
  const gltf = await aircraft();
  const loader = new AssetLoader();
  vi.spyOn(loader, 'loadManifest').mockResolvedValue(manifest);
  let finish!: () => void;
  const delay = new Promise<void>(resolve => { finish = resolve; });
  const load = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async url => {
    if (url === manifest.assets.p47!.url) {
      await delay;
      return gltf;
    }
    return { ...gltf, scene: new T.Group() };
  });
  try {
    const player = createP47(loader);
    const escort = createP47(loader);
    checkClearance(player);
    poseP47(player, 1.5);
    player.getObjectByName('propeller')!.rotation.z = 1.21;
    const train = await loader.loadAssetOrProxy('segunda-engine', () => new T.Group());
    expect(train.source).toBe('glb');
    expect(player.getObjectByName('p47_proxy')).toBeDefined();
    finish();
    await vi.waitFor(() => expect(player.getObjectByName('p47_proxy')).toBeUndefined());
    expect(load).toHaveBeenCalledTimes(2);
    expect(player.getObjectByName('propeller')!.rotation.z).toBeCloseTo(1.21);
    expect(escort.getObjectByName('propeller')!.rotation.z).toBe(0);
    expect(player.getObjectByName('gear')!.visible).toBe(true);
    expect(escort.getObjectByName('gear')!.visible).toBe(false);
    const body = player.getObjectByName('fuselage') as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
    expect(body.geometry).toBe((escort.getObjectByName('fuselage') as T.Mesh).geometry);
    expect(body.material.map).toBeTruthy();
    expect(body.material.roughnessMap).toBeTruthy();
    expect(body.material.roughnessMap).toBe(body.material.metalnessMap);
    expect(body.material.map).not.toBe(body.material.roughnessMap);
    let triangles = 0;
    player.traverse(node => {
      if (!(node instanceof T.Mesh)) return;
      expect(node.material).toBe(body.material);
      triangles += node.geometry.index.count / 3;
    });
    expect(triangles).toBeLessThanOrEqual(18000);
    checkClearance(player);
  } finally {
    finish();
    load.mockRestore();
  }
});

it('poses all three Pisa escorts through staggered takeoff and a delayed model swap', async () => {
  const loader = new AssetLoader();
  vi.spyOn(loader, 'loadManifest').mockResolvedValue({ schema: 1, assets: { p47: manifest.assets.p47! } });
  const gltf = await aircraft();
  let release!: () => void;
  const delay = new Promise<void>(resolve => { release = resolve; });
  const load = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async () => {
    await delay;
    return gltf;
  });
  try {
    const world = new SegundaWorld(loader, new T.Vector3(0, 1, 0));
    const planes = world.group.children.filter(node => node.getObjectByName('p47_proxy'));
    expect(planes).toHaveLength(3);
    const session = new SegundaSession();
    const { wingmen } = session.formation;
    const eye = new T.Vector3();
    const phase = (node: T.Object3D) => node.getObjectByName('propeller')!.rotation.z;
    for (const proxy of [true, false]) {
      session.start(createInitialGameState(), true, null, 'takeoff');
      const starts: number[] = [];
      const angles = planes.map(phase);
      for (let tick = 0; tick <= 12 / FIXED_DT; tick++) {
        if (tick) {
          session.formation.stepPisa(tick * FIXED_DT, FIXED_DT, false);
          world.step(session, FIXED_DT);
          wingmen.forEach((w, i) => {
            if (w.speed > 0) starts[i] ??= tick;
            angles[i]! += computePropSpinRate(0.86, w.speed) * FIXED_DT;
          });
        }
        if (wingmen[0]!.phase === 'FORMATION') session.phase = 'climb';
        world.sync(session, 0.5, eye);
        planes.forEach((plane, i) => {
          const w = wingmen[i]!;
          const height = (w.prevPos.y + w.pos.y) / 2 - PISA_RUNWAY.center.y;
          expect(plane.visible).toBe(true);
          expect(phase(plane)).toBeCloseTo(angles[i]!, 8);
          expect(plane.position.y).toBeCloseTo(PISA_RUNWAY.center.y + height);
          expect(w.rotationDeg.x).toBe(w.phase === 'GROUND' ? 0 : 9);
          checkPose(plane, height);
          if (height >= 8) expect(T.MathUtils.radToDeg(plane.rotation.x)).toBeCloseTo(w.rotationDeg.x);
        });
      }
      expect(starts).toEqual([1, 66, 132]);
      for (const w of wingmen) w.pos.y = PISA_RUNWAY.center.y + 8;
      world.sync(session, 1, eye);
      for (const plane of planes) checkPose(plane, 8);
      if (proxy) {
        session.formation.stagePisa(false);
        world.sync(session, 1, eye);
        release();
        await vi.waitFor(() => expect(world.group.getObjectByName('p47_proxy')).toBeUndefined());
        planes.forEach((plane, i) => {
          expect(phase(plane)).toBeCloseTo(angles[i]!, 8);
          checkPose(plane, FLIGHT_CONFIG.wheelHeight);
        });
      }
    }
    session.start(createInitialGameState(), true, null, 'search');
    for (const w of wingmen) w.pos.y = FLIGHT_CONFIG.wheelHeight;
    world.sync(session, 1, eye);
    for (const plane of planes) expect(plane.getObjectByName('gear')!.visible).toBe(false);
    expect(load).toHaveBeenCalledTimes(1);
  } finally {
    release();
    load.mockRestore();
    loader.dispose();
  }
});

it('uses each runway elevation without changing the flight attitude or exposing gear in combat', () => {
  const loader = new AssetLoader();
  vi.spyOn(loader, 'loadManifest').mockResolvedValue(null);
  const world = new PoValleyWorldScene(loader);
  const camera = new T.PerspectiveCamera();
  const frame = buildWorldRenderState(createInitialGameState(), 1);
  const player = world.scene.getObjectByName('player_aircraft')!;
  const gear = player.getObjectByName('gear')!;
  for (const [theatre, runway] of [
    ['piave', PIAVE_RETURN.runway], ['suffolk', SUFFOLK_RETURN.runway], ['segunda', PISA_RUNWAY],
  ] as const) {
    world.setTheatre(theatre);
    frame.player.pos = { ...runway.center, y: runway.center.y + FLIGHT_CONFIG.wheelHeight };
    frame.player.rotationDeg.x = 14;
    world.syncFromState(frame, camera);
    expect(gear.visible).toBe(true);
    expect(T.MathUtils.radToDeg(player.rotation.x)).toBeCloseTo(4);
    expect(frame.player.rotationDeg.x).toBe(14);
    frame.player.pos.y += 30;
    world.syncFromState(frame, camera, true);
    expect(player.visible).toBe(false);
    expect(gear.visible).toBe(false);
    expect(T.MathUtils.radToDeg(player.rotation.x)).toBeCloseTo(14);
  }
  world.setTheatre('prologue');
  frame.player.pos.y = 5;
  world.syncFromState(frame, camera);
  expect(player.visible).toBe(true);
  expect(gear.visible).toBe(false);
  expect(player.getObjectsByProperty('name', 'player_prop_blur')).toHaveLength(1);
});
