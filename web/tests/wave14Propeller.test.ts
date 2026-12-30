import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fighterLoader } from './trainer.ts';
import { createFlightInput } from '../src/core/input.ts';
import { createCombatState } from '../src/combat/targets.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { PoValleyWorldScene } from '../src/world/worldScene.ts';
import { AssetLoader } from '../src/render/assetLoader.ts';
import { CombatVisuals } from '../src/world/combatVisuals.ts';
import { buildWorldRenderState, createInitialGameState } from '../src/core/state.ts';
import { computePropSpinRate, stepPlayerFlight } from '../src/flight/flightModel.ts';
import { createP47Proxy } from '../src/world/p47Proxy.ts';

interface NodeFsSubset {
  readFileSync(path: URL): Uint8Array;
}

interface GlbNode {
  name?: string;
  mesh?: number;
  children?: number[];
  translation?: [number, number, number];
  rotation?: [number, number, number, number];
  scale?: [number, number, number];
}

interface GlbJsonChunk {
  nodes?: GlbNode[];
  meshes?: Array<{
    name?: string;
    primitives?: Array<{ material?: number }>;
  }>;
  materials?: Array<{
    name?: string;
    emissiveTexture?: unknown;
  }>;
}

function parseGlbJson(bytes: Uint8Array): GlbJsonChunk {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) {
    throw new Error('Invalid GLB magic header');
  }
  const chunkLen = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a) {
    throw new Error('GLB chunk 0 is not JSON');
  }
  return JSON.parse(
    new TextDecoder('utf8').decode(bytes.subarray(20, 20 + chunkLen)),
  ) as GlbJsonChunk;
}

async function loadNodeFs(): Promise<NodeFsSubset> {
  const fsSpec = 'node:fs';
  return (await import(/* @vite-ignore */ fsSpec)) as unknown as NodeFsSubset;
}

describe('Wave 14 aircraft spinning propellers', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('checks both shipped propeller pivots, rotating meshes and non-emissive materials', async () => {
    const fsMod = await loadNodeFs();
    const expectedShaftZ: Record<string, number> = {
      p47: 4.38,
      bf109: 3.81,
    };

    for (const key of ['p47', 'bf109'] as const) {
      const url = new URL(`../public/assets/${key}.glb`, import.meta.url);
      const gltf = parseGlbJson(fsMod.readFileSync(url));
      const nodes = gltf.nodes ?? [];
      const materials = gltf.materials ?? [];

      const fuselage = nodes.find((n) => n.name === 'fuselage');
      const propeller = nodes.find((n) => n.name === 'propeller');
      expect(fuselage, `${key} fuselage node`).toBeDefined();
      expect(fuselage?.mesh, `${key} fuselage mesh`).toBeTypeOf('number');
      expect(propeller, `${key} propeller node`).toBeDefined();
      const rotor = key === 'bf109' ? nodes[propeller!.children![0]!] : propeller;
      expect(rotor?.mesh, `${key} propeller mesh`).toBeTypeOf('number');
      if (key === 'bf109') expect(gltf.meshes![rotor!.mesh!]!.name).toBe('Spinner');
      expect(materials).toHaveLength(key === 'bf109' ? 2 : 1);
      const emissiveCount = materials.filter((m) => m.emissiveTexture !== undefined).length;
      expect(emissiveCount, `${key} zero emissive textures`).toBe(0);

      expect(propeller?.translation, `${key} propeller pivot translation`).toBeDefined();
      expect(propeller!.translation![2]).toBeCloseTo(expectedShaftZ[key]!, 2);
      if (propeller?.rotation) {
        expect(propeller.rotation[0]).toBeCloseTo(0, 4);
        expect(propeller.rotation[1]).toBeCloseTo(0, 4);
        expect(propeller.rotation[2]).toBeCloseTo(0, 4);
        expect(propeller.rotation[3]).toBeCloseTo(1, 4);
      }
      if (propeller?.scale) {
        expect(propeller.scale[0]).toBeCloseTo(1, 4);
        expect(propeller.scale[1]).toBeCloseTo(1, 4);
        expect(propeller.scale[2]).toBeCloseTo(1, 4);
      }
    }
  });

  it('preserves propeller child node name and local pivot across clone(true) for local Z spin', () => {
    const template = createP47Proxy();
    const cloned = template.clone(true);
    const prop = cloned.getObjectByName('propeller');
    expect(prop).toBeInstanceOf(THREE.Object3D);
    const pivotBefore = prop!.position.clone();
    prop!.rotation.z = 1.25;
    cloned.updateMatrixWorld(true);
    expect(prop!.position.distanceTo(pivotBefore)).toBe(0);
    expect(prop!.rotation.z).toBeCloseTo(1.25, 6);
  });

  it('requests the Bf 109 once on the first Piave mission frame, even across chapter changes', async () => {
    const loader = fighterLoader();
    const load = vi.spyOn(loader, 'loadAssetOrProxy');
    const requests = () => load.mock.calls.filter(([id]) => id === 'bf109');
    const world = new PoValleyWorldScene(loader);
    const state = createInitialGameState();
    const session = createMissionSession(state);
    const frame = buildWorldRenderState(state, 1);
    const camera = new THREE.PerspectiveCamera();
    const sync = () => world.syncCombat(session, frame, 1, camera);
    sync();
    session.segunda.start(state);
    frame.screen = 'mission';
    for (const theatre of ['prologue', 'suffolk', 'segunda'] as const) {
      world.setTheatre(theatre);
      sync();
    }
    world.setTheatre('piave');
    frame.screen = 'briefing';
    sync();
    expect(requests()).toHaveLength(0);
    await Promise.resolve();
    expect(GLTFLoader.prototype.loadAsync).not.toHaveBeenCalled();

    frame.screen = 'mission';
    sync();
    expect(requests()).toHaveLength(1);
    sync();
    await expect.poll(() => world.scene.getObjectByName('bf109')).toBeDefined();
    world.setTheatre('segunda');
    sync();
    world.setTheatre('piave');
    sync();
    expect(requests()).toHaveLength(1);
    expect(GLTFLoader.prototype.loadAsync).toHaveBeenCalledExactlyOnceWith('./assets/bf109.glb');
    loader.dispose();
  });

  it('finishes both train models before a stalled Bf 109 on a cold Piave launch', async () => {
    const loader = new AssetLoader();
    const ids = ['segunda-engine', 'segunda-boxcar', 'bf109'];
    const assets = Object.fromEntries(ids.map(id => [id, { url: id }]));
    vi.spyOn(loader, 'loadManifest').mockResolvedValue({ schema: 1, assets });
    let release!: () => void;
    const stalled = new Promise<void>(resolve => { release = resolve; });
    const load = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async id => {
      if (id === 'bf109') await stalled;
      const scene = new THREE.Group();
      scene.add(Object.assign(new THREE.Mesh(), { name: id === 'segunda-engine' ? 'StackLip' : id }));
      return { scene } as GLTF;
    });
    try {
      const scene = new THREE.Scene();
      const visuals = new CombatVisuals(scene, loader);
      const cars = scene.getObjectByName('train_boxcars') as THREE.InstancedMesh;
      const proxy = cars.geometry;
      const frame = buildWorldRenderState(createInitialGameState(), 1);
      frame.screen = 'mission';
      visuals.sync(createCombatState(), frame, 1, new THREE.PerspectiveCamera());
      await expect.poll(() => load.mock.calls.at(-1)?.[0]).toBe('bf109');
      expect(load.mock.calls.map(([id]) => id)).toEqual(ids);
      expect(scene.getObjectByName('StackLip')).toBeDefined();
      expect(cars.geometry).not.toBe(proxy);
    } finally {
      release();
      loader.dispose();
    }
  });

  it('keeps the Piave shaft phase through loading and spins the spinner and blades together in every pursuit mode', async () => {
    const loader = fighterLoader();
    const scene = new THREE.Scene();
    const visuals = new CombatVisuals(scene, loader);
    const combat = createCombatState();
    const fighter = combat.fighter;
    const frame = buildWorldRenderState(createInitialGameState(), 1);
    const camera = new THREE.PerspectiveCamera();
    const sync = () => visuals.sync(combat, frame, 1, camera);
    frame.screen = 'mission';
    fighter.active = fighter.alive = true;
    sync();
    frame.simTimeSec += 0.02;
    sync();
    const proxy = scene.getObjectsByProperty('name', 'propeller').find(node => node instanceof THREE.Mesh)!;
    const clone = await loader.loadAssetOrProxy('bf109', () => new THREE.Group());
    expect(clone.source).toBe('glb');
    const body = scene.getObjectByName('bf109')!;
    const prop = body.getObjectByName('propeller')!;
    const rotor = body.getObjectByName('propeller_blades') as THREE.Mesh;
    const cowl = body.getObjectByName('fuselage') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    const glass = body.getObjectByName('Hood') as THREE.Mesh;
    expect(proxy.rotation.z).toBeGreaterThan(0);
    expect(prop.rotation.z).toBe(proxy.rotation.z);
    expect(proxy.parent!.parent).toBeNull();
    expect(prop.position.distanceTo(new THREE.Vector3(-0.0014, 0.328, 3.81))).toBeLessThan(1e-6);
    expect(new THREE.Vector3(0, 0, 1).applyQuaternion(body.parent!.quaternion).z).toBeCloseTo(-1);
    expect(rotor.parent).toBe(prop);
    expect(rotor.material).toBe(cowl.material);
    expect(cowl.material.map!.minFilter).toBe(THREE.LinearFilter);
    expect(glass.material).toMatchObject({ transparent: true, depthWrite: false, opacity: expect.closeTo(0.29), roughness: expect.closeTo(0.16) });
    expect(glass.castShadow).toBe(false);
    expect(body.getObjectByName('gear')!.visible).toBe(false);
    expect(clone.object.getObjectByName('gear')!.visible).toBe(true);
    expect(clone.object.getObjectByName('propeller')!.rotation.z).toBeCloseTo(0);
    expect((clone.object.getObjectByName('propeller_blades') as THREE.Mesh).geometry).toBe(rotor.geometry);
    const vertices = rotor.geometry.getAttribute('position');
    const points = Array.from({ length: vertices.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(vertices, i));
    const spinner = points.find(p => p.z > 0.3 && Math.hypot(p.x, p.y) > 0.01)!;
    const blade = points.find(p => Math.hypot(p.x, p.y) > 1.47)!;
    const fixed = cowl.matrix.clone();
    for (const [mode, speed] of [['CHASE', 52], ['EXTEND', 78], ['RETURN', 39]] as const) {
      fighter.aiState = mode;
      fighter.velocity = { x: 0, y: speed * 0.6, z: -speed * 0.8 };
      const angle = (prop.rotation.z + computePropSpinRate(0.92, speed) * 0.02) % (2 * Math.PI);
      frame.simTimeSec += 0.02;
      sync();
      expect(prop.rotation.z).toBeCloseTo(angle, 8);
      for (const point of [spinner, blade]) {
        const actual = body.worldToLocal(rotor.localToWorld(point.clone()));
        const expected = point.clone().applyAxisAngle(new THREE.Vector3(0, 0, 1), angle).add(prop.position);
        expect(actual.distanceTo(expected)).toBeLessThan(1e-6);
      }
      cowl.updateMatrix();
      expect(cowl.matrix.equals(fixed)).toBe(true);
      sync();
      expect(prop.rotation.z).toBeCloseTo(angle, 8);
    }
    loader.dispose();
  });

  it('keeps spinning the proxy at fighter speed after a failed load and stops on death', async () => {
    const loader = fighterLoader();
    vi.mocked(GLTFLoader.prototype.loadAsync).mockRejectedValueOnce(new Error('404'));
    const load = vi.spyOn(loader, 'loadAssetOrProxy');
    const scene = new THREE.Scene();
    const visuals = new CombatVisuals(scene, loader);
    const combat = createCombatState();
    const frame = buildWorldRenderState(createInitialGameState(), 1);
    const camera = new THREE.PerspectiveCamera();
    const fighter = combat.fighter;
    frame.screen = 'mission';
    fighter.active = fighter.alive = true;
    visuals.sync(combat, frame, 1, camera);
    const prop = scene.getObjectsByProperty('name', 'propeller').find(node => node instanceof THREE.Mesh)!;
    const request = load.mock.calls.findIndex(([id]) => id === 'bf109');
    await expect(load.mock.results[request]!.value).resolves.toMatchObject({ source: 'proxy' });
    expect(prop.parent!.parent!.visible).toBe(true);
    for (const speed of [52, 78, 39, 0]) {
      const angle = prop.rotation.z;
      fighter.velocity = { x: speed, y: 0, z: 0 };
      fighter.alive = speed > 0;
      frame.simTimeSec += 0.02;
      visuals.sync(combat, frame, 1, camera);
      expect(prop.rotation.z - angle).toBeCloseTo(speed ? computePropSpinRate(0.92, speed) * 0.02 : 0, 8);
    }
    loader.dispose();
  });

  it('advances propAngle smoothly at idle, scales up strongly with throttle/airspeed, and stops on death', () => {
    const input = createFlightInput();
    const dt = 0.05;

    const idleState = createInitialGameState().player;
    idleState.isOnGround = true;
    idleState.throttle = 0.32;
    idleState.speed = 0;
    idleState.propAngle = 0;
    stepPlayerFlight(idleState, input, dt, { groundY: 0 });
    const idleDelta = idleState.propAngle;
    expect(idleDelta).toBeGreaterThan(0);

    const takeoffState = createInitialGameState().player;
    takeoffState.isOnGround = true;
    takeoffState.throttle = 1.0;
    takeoffState.speed = 25;
    takeoffState.propAngle = 0;
    stepPlayerFlight(takeoffState, input, dt, { groundY: 0 });
    const takeoffDelta = takeoffState.propAngle;
    expect(takeoffDelta).toBeGreaterThan(idleDelta * 3.0);

    const cruiseState = createInitialGameState().player;
    cruiseState.isOnGround = false;
    cruiseState.pos.y = 180;
    cruiseState.throttle = 1.0;
    cruiseState.speed = 65;
    cruiseState.propAngle = 0;
    stepPlayerFlight(cruiseState, input, dt, { groundY: 0 });
    const cruiseDelta = cruiseState.propAngle;
    expect(cruiseDelta).toBeGreaterThan(takeoffDelta);
    expect(cruiseDelta).toBeGreaterThan(idleDelta * 4.0);

    const diveRate = computePropSpinRate(1.0, 82);
    const cruiseRate = computePropSpinRate(1.0, 65);
    const idleRate = computePropSpinRate(0.32, 0);
    expect(diveRate).toBeGreaterThan(cruiseRate);
    expect(diveRate).toBeGreaterThan(idleRate * 4.5);

    const deadState = createInitialGameState().player;
    deadState.isOnGround = false;
    deadState.pos.y = 180;
    deadState.throttle = 1.0;
    deadState.speed = 60;
    deadState.isDead = true;
    deadState.propAngle = 2.5;
    stepPlayerFlight(deadState, input, dt, { groundY: 0 });
    expect(deadState.propAngle).toBe(2.5);
  });
});
