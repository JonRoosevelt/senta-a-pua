// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { SegundaMemory } from '../src/ui/segundaMemory.ts';
import { loadTrainer } from './trainer.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { computePropSpinRate } from '../src/flight/flightModel.ts';
import { SEGUNDA_CONFIG } from '../src/mission/segundaSession.ts';
import { ChaseCameraController } from '../src/render/camera.ts';
import { SegundaMemoryFlight } from '../src/mission/segundaMemoryFlight.ts';
import { createP47 } from '../src/world/p47.ts';
import { SegundaMemoryView } from '../src/world/segundaMemoryView.ts';

function aircraft(name: string) {
  const root = new THREE.Group();
  root.name = name;
  for (const part of ['propeller', 'fuselage']) {
    const node = new THREE.Group();
    node.name = part;
    root.add(node);
  }
  return root;
}

it('renders independent world poses with regular chase and restores Italy on render failure', () => {
  const ctx = { beginPath() {}, lineTo() {}, stroke() {}, fillRect() {} };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
  const scene = new THREE.Scene();
  const escorts = new THREE.Group();
  escorts.name = 'segunda_world_root';
  const player = createP47();
  player.name = 'player_aircraft';
  const blur = new THREE.Group();
  blur.name = 'player_prop_blur';
  player.add(blur);
  player.getObjectByName('gear')!.visible = true;
  const joel = createP47();
  joel.position.set(-34, 15, 48);
  escorts.add(joel);
  scene.add(player, escorts);
  const trainer = aircraft('trainer');
  const view = new SegundaMemoryView(scene, trainer);
  vi.unstubAllGlobals();
  const planes = new SegundaMemoryFlight(() => {}).planes;
  for (const [width, height] of [[640, 320], [844, 390]] as const) {
    for (const inset of [0, 44]) {
      const frame = { width, height, left: 158 + inset, right: 198 + 44 - inset, top: 76, bottom: 64 };
      const renderer = {
        render(world: THREE.Scene, camera: THREE.Camera) {
          world.updateMatrixWorld();
          camera.updateMatrixWorld();
          const pair = world.children.find(node => node instanceof THREE.Group && node.visible && node !== escorts)!;
          expect(pair.children).toHaveLength(2);
          expect(pair.getObjectByName('player_prop_blur')).toBeUndefined();
          expect(pair.getObjectsByProperty('name', 'gear').map(gear => gear.visible)).toEqual([false, false]);
          for (const plane of pair.children) {
            for (const x of [-0.5, 0.5]) for (const y of [-0.2, 0.2]) for (const z of [-0.5, 0.5]) {
              const point = new THREE.Vector3(x, y, z).multiplyScalar(world === scene ? 12.43 : 1)
                .applyMatrix4(plane.matrixWorld).project(camera);
              const px = (point.x + 1) * width / 2;
              const py = (1 - point.y) * height / 2;
              expect(px >= frame.left && px <= width - frame.right && py >= frame.top && py <= height - frame.bottom).toBe(true);
            }
          }
        },
      } as THREE.WebGLRenderer;
      for (const t of [0, 2.6, 3.55]) view.render(renderer, { phase: 'approach', planes, paused: false }, frame, t, t);
      const broken = { render() { throw new Error('lost'); } } as unknown as THREE.WebGLRenderer;
      expect(() => view.render(broken, { phase: 'italy', planes, paused: false }, frame, 0, 9)).toThrow('lost');
      expect(scene.children).toEqual([player, escorts]);
      expect(player.visible && joel.visible).toBe(true);
      expect(joel.position.toArray()).toEqual([-34, 15, 48]);
    }
  }
  const spinFrame = { width: 640, height: 320, left: 0, right: 0, top: 0, bottom: 0 };
  const sample = (phase: 'approach' | 'italy', time: number) => {
    let angles: number[] = [];
    const renderer = { render(world: THREE.Scene, _camera: THREE.Camera) {
      angles = world.children.at(-1)!.children.map(plane => plane.getObjectByName('propeller')!.rotation.z);
    } } as THREE.WebGLRenderer;
    view.render(renderer, { phase, planes, paused: false }, spinFrame, time, time + (phase === 'italy' ? 50 : 0));
    return angles;
  };
  const cruise = computePropSpinRate(SEGUNDA_CONFIG.approach.throttle, 38);
  for (const phase of ['approach', 'italy'] as const) {
    const start = sample(phase, 0);
    const closing = sample(phase, 1);
    expect(closing[0]! - start[0]!).toBeCloseTo(cruise, 8);
    expect(closing[1]! - start[1]!).toBeGreaterThan(cruise);
    expect(sample(phase, 1)).toEqual(closing);
    const joined = sample(phase, 3);
    sample(phase, 4).forEach((angle, i) => expect(angle - joined[i]!).toBeCloseTo(cruise, 8));
  }
  const chase = new ChaseCameraController(2);
  const frame = { width: 640, height: 320, left: 158, right: 198, top: 76, bottom: 64 };
  const capture = {
    render(world: THREE.Scene, camera: THREE.Camera) {
      expect(camera.position.toArray()).toEqual(chase.camera.position.toArray());
      expect(camera.quaternion.toArray()).toEqual(chase.camera.quaternion.toArray());
      expect(camera.projectionMatrix.elements).toEqual(chase.camera.projectionMatrix.elements);
      const trainers = world.getObjectsByProperty('name', 'trainer');
      expect(trainers).toHaveLength(2);
      for (const [i, pose] of [planes.ramos, planes.peixoto].entries()) {
        const trainer = trainers[i]!;
        expect(trainer.position).toMatchObject(pose.pos);
        expect(trainer.rotation.x).toBeCloseTo(THREE.MathUtils.degToRad(pose.rotationDeg.x));
        expect(trainer.rotation.y).toBeCloseTo(THREE.MathUtils.degToRad(pose.rotationDeg.y));
        expect(trainer.rotation.z).toBeCloseTo(THREE.MathUtils.degToRad(pose.rotationDeg.z));
      }
    },
  } as THREE.WebGLRenderer;
  chase.updateProjection(frame.width, frame.height);
  chase.snapToPlayer(planes.ramos);
  view.render(capture, { phase: 'join', planes, paused: false }, frame, 0, 0);
  Object.assign(planes.ramos.rotationDeg, { x: 14, y: -25, z: -35 });
  Object.assign(planes.peixoto.rotationDeg, { x: 9, y: -12, z: -23 });
  planes.ramos.pos.y += 2;
  chase.update(planes.ramos, 0.05);
  view.render(capture, { phase: 'follow', planes, paused: false }, frame, 1, 0.05);
  const flight = new SegundaMemoryFlight(() => {});
  flight.startDeck();
  flight.startCadets(0);
  const idle = createFlightInput();
  const held = { ...idle, roll: -1, pitch: -1, throttleDelta: 1 };
  let checkedLead = false;
  const leadCamera = new THREE.PerspectiveCamera();
  const leadRenderer = { render(_: THREE.Scene, eye: THREE.PerspectiveCamera) {
    leadCamera.copy(eye);
    leadCamera.updateMatrixWorld();
  } } as THREE.WebGLRenderer;
  for (let i = 0; i < 4200 && flight.phase !== 'closing'; i++) {
    flight.allowPass();
    if (flight.phase === 'pass' || flight.phase === 'choose') {
      view.render(leadRenderer, flight, frame, 0, i / 60);
      if (flight.phase === 'choose' && !checkedLead) {
        const { ramos, peixoto } = flight.planes;
        expect(peixoto.pos.z).toBeGreaterThan(ramos.pos.z);
        for (const plane of [ramos, peixoto]) {
          const point = new THREE.Vector3().copy(plane.pos).project(leadCamera);
          expect(Math.abs(point.x)).toBeLessThan(0.5);
          expect(Math.abs(point.y)).toBeLessThan(0.5);
        }
        checkedLead = true;
      }
    }
    flight.step(1 / 60, flight.phase === 'follow' || flight.assist === 'choose' ? held : idle);
  }
  expect(checkedLead).toBe(true);
  expect(flight.phase).toBe('closing');
  expect(flight.canSteer).toBe(false);
  const { ramos, peixoto } = flight.planes;
  peixoto.pos.x -= 100;
  const camera = new THREE.PerspectiveCamera();
  const record = { render(_: THREE.Scene, eye: THREE.PerspectiveCamera) {
    camera.copy(eye);
    camera.updateMatrixWorld();
  } } as THREE.WebGLRenderer;
  view.render(record, { phase: 'follow', planes: flight.planes, paused: false }, frame, 5, 65);
  const handoff = camera.clone();
  const frozen = structuredClone(flight.planes);
  flight.setSuspended(true);
  flight.step(1 / 60, held);
  expect(flight.planes).toEqual(frozen);
  flight.setSuspended(false);
  const stop = new THREE.Vector3();
  let distance = 0;
  for (let i = 0; i <= 240; i++) {
    if (i) flight.step(1 / 60, held);
    view.render(record, flight, frame, i / 60, 65 + i / 60);
    if (!i) {
      expect(camera.position).toEqual(handoff.position);
      expect(camera.quaternion.angleTo(handoff.quaternion)).toBeLessThan(1e-6);
    }
    expect(camera.projectionMatrix).toEqual(handoff.projectionMatrix);
    expect(ramos.pos.y).toBeGreaterThanOrEqual(40);
    if (i === 100) stop.copy(camera.position);
    if (i < 100) continue;
    expect(camera.position).toEqual(stop);
    const range = camera.position.distanceTo(ramos.pos);
    expect(range).toBeGreaterThan(distance);
    distance = range;
    if (i >= 180) for (const plane of [ramos, peixoto]) {
      const point = new THREE.Vector3().copy(plane.pos).project(camera);
      expect(Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z))).toBeLessThan(1);
    }
  }
  expect(distance).toBeGreaterThan(140);
  expect(new THREE.Vector3().copy(ramos.pos).distanceTo(peixoto.pos)).toBeLessThan(22);
  expect(Math.abs(ramos.rotationDeg.z)).toBeLessThan(0.1);
  view.dispose();
});

it.each([[1280, 720], [844, 390], [640, 320]])(
  'keeps both trainers inside the frame through peak bank and rollout at %i × %i', async (width, height) => {
    const trainer = await loadTrainer();
    trainer.name = 'trainer';
    const { min, max } = new THREE.Box3().setFromObject(trainer);
    const frame = { width, height, left: 0, right: 0, top: 0, bottom: 0 };
    for (const side of [-1, 1]) {
      const scene = new THREE.Scene();
      const escorts = new THREE.Group();
      escorts.name = 'segunda_world_root';
      escorts.add(aircraft('Joel'));
      scene.add(aircraft('player_aircraft'), escorts);
      const ctx = { beginPath() {}, lineTo() {}, stroke() {}, fillRect() {} };
      vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
      const view = new SegundaMemoryView(scene, trainer);
      vi.unstubAllGlobals();
      const flight = new SegundaMemoryFlight(() => {});
      flight.startDeck();
      flight.startCadets(0);
      let peak = 0;
      let edge = 0;
      let depth = 0;
      let chooseSec = 0;
      let checkedProps = false;
      const renderer = { render(world: THREE.Scene, eye: THREE.Camera) {
        if (flight.phase !== 'follow') return;
        eye.updateMatrixWorld();
        world.updateMatrixWorld();
        const planes = world.getObjectsByProperty('name', 'trainer');
        expect(planes).toHaveLength(2);
        if (!checkedProps) {
          const { ramos, peixoto } = flight.planes;
          expect(ramos.propAngle).not.toBe(peixoto.propAngle);
          for (const [i, pose] of [ramos, peixoto].entries()) {
            const plane = planes[i]!;
            expect(plane.scale.toArray()).toEqual([8, 8, 8]);
            expect(plane.getObjectByName('propeller')!.rotation.z).toBeCloseTo(pose.propAngle, 8);
            expect(plane.rotation.x).toBeCloseTo(THREE.MathUtils.degToRad(pose.rotationDeg.x), 8);
          }
          checkedProps = true;
        }
        for (const plane of planes) {
          for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) {
            const point = new THREE.Vector3(x, y, z).applyMatrix4(plane.matrixWorld).project(eye);
            edge = Math.max(edge, Math.abs(point.x), Math.abs(point.y));
            depth = Math.max(depth, Math.abs(point.z));
          }
        }
      } } as THREE.WebGLRenderer;
      for (let i = 0; i < 2400 && flight.phase !== 'closing'; i++) {
        flight.allowPass();
        const input = createFlightInput();
        if (flight.phase === 'join' || flight.phase === 'pass') input.throttleDelta = 1;
        if (flight.phase === 'choose') chooseSec += FIXED_DT;
        if (chooseSec >= 2.35 && peak < 53) input.roll = side;
        const { ramos, peixoto } = flight.planes;
        const previous = [ramos.propAngle, peixoto.propAngle];
        flight.step(FIXED_DT, input, true);
        if (!checkedProps && flight.phase === 'follow') {
          for (const [j, pose] of [ramos, peixoto].entries()) {
            expect(pose.propAngle - previous[j]!).toBeCloseTo(computePropSpinRate(pose.throttle, pose.speed) * FIXED_DT, 8);
          }
        }
        peak = Math.max(peak, -side * flight.planes.ramos.rotationDeg.z);
        view.render(renderer, flight, frame, 0, i * FIXED_DT);
      }
      expect(checkedProps).toBe(true);
      expect(peak).toBeGreaterThan(53);
      expect(flight.phase).toBe('closing');
      expect(Math.abs(flight.planes.ramos.rotationDeg.z)).toBeLessThan(1);
      expect(depth).toBeLessThan(1);
      expect(edge).toBeGreaterThan(0);
      expect(edge).toBeLessThan(0.95);
      view.dispose();
    }
  },
);

function memoryScene() {
  const scene = new THREE.Scene();
  const escorts = new THREE.Group();
  escorts.name = 'segunda_world_root';
  escorts.add(aircraft('Joel'));
  scene.add(aircraft('player_aircraft'), escorts);
  return scene;
}

it('builds Brazil across Italy and deck frames and releases each replay independently', () => {
  const scene = memoryScene();
  const trainer = aircraft('trainer');
  const { planes } = new SegundaMemoryFlight(() => {});
  const frame = { width: 640, height: 320, left: 0, right: 0, top: 0, bottom: 0 };
  const render = vi.fn();
  const compile = vi.fn();
  const renderer = { render, compile } as unknown as THREE.WebGLRenderer;
  let time = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => time += 2);
  try {
    const skipped = new SegundaMemoryView(scene, trainer);
    expect(skipped['ground']).toBeUndefined();
    skipped.render(renderer, { phase: 'approach', planes, paused: false }, frame, 1, 1);
    expect(render.mock.calls[0]![0]).toBe(scene);
    expect(skipped['ground']).toBeUndefined();
    const meshes = (view: SegundaMemoryView) => view['brazil'].children.filter(node => node instanceof THREE.Mesh);
    for (let i = 0; i < 40; i++) skipped.render(renderer, { phase: 'deck', planes, paused: false }, frame, i / 60, 15 + i / 60);
    expect(meshes(skipped)).toHaveLength(0);
    const release = vi.spyOn(THREE.MeshBasicMaterial.prototype, 'dispose');
    try {
      skipped.dispose();
      expect(release).toHaveBeenCalledTimes(1);
    } finally {
      release.mockRestore();
    }
    expect(skipped['preparation'].next().done).toBe(true);

    const replay = new SegundaMemoryView(scene, trainer);
    for (let i = 0; i < 130 && !replay['ground']; i++) {
      replay.render(renderer, { phase: 'deck', planes, paused: false }, frame, i / 60, 15 + i / 60);
    }
    replay.render(renderer, { phase: 'deck', planes, paused: true }, frame, 3, 18);
    expect(compile).not.toHaveBeenCalled();
    for (const t of [3, 4]) replay.render(renderer, { phase: 'deck', planes, paused: false }, frame, t, 15 + t);
    expect(compile).toHaveBeenCalledExactlyOnceWith(replay['brazil'], replay['chase'].camera);
    expect(render).toHaveBeenCalledTimes(1);
    const parts = meshes(replay);
    expect(parts).toHaveLength(10);
    expect(parts.every(part => part.scale.x === 14)).toBe(true);
    const geometries = new Set(parts.map(part => part.geometry));
    expect(geometries.size).toBe(2);
    for (const geometry of geometries) expect(geometry.boundingSphere).not.toBeNull();
    const disposed = [...geometries].map(geometry => vi.spyOn(geometry, 'dispose'));
    const ground = replay['ground'];
    replay.render(renderer, { phase: 'join', planes, paused: false }, frame, 0, 29);
    expect(replay['ground']).toBe(ground);
    expect(render.mock.calls[1]![0]).toBe(replay['brazil']);
    expect(new Set(meshes(replay).slice(1).map(part => part.position.toArray().join())).size).toBe(9);
    replay.dispose();
    replay.dispose();
    expect(meshes(replay)).toHaveLength(0);
    for (const dispose of disposed) expect(dispose).toHaveBeenCalledTimes(1);
  } finally {
    clock.mockRestore();
  }
});

it.each(['approach', 'deck fade'])('defers a pending scenery failure while paused during %s', async shot => {
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined);
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue({ scene: aircraft('trainer') } as GLTF);
  const memory = new SegundaMemory(document.body, { sample: createFlightInput }, vi.fn());
  const resume = vi.fn();
  const scene = memoryScene();
  try {
    await memory.prepare();
    expect(memory.start(scene, resume)).toBe(true);
    for (let i = 0; i < 60 * 30 && (shot === 'approach' ? memory.entering : !memory.onDeck); i++) {
      memory.tick(FIXED_DT, 'keyboard', 'generic');
    }
    expect(memory.entering).toBe(false);
    expect(memory.onDeck).toBe(shot === 'deck fade');
    const panel = document.querySelector<HTMLElement>('.segunda-memory')!;
    Object.defineProperties(panel, { clientWidth: { value: 640 }, clientHeight: { value: 320 } });
    const pause = panel.querySelector<HTMLButtonElement>('.segunda-memory-pause')!;
    const failure = new Error('pending scenery failure');
    const step = vi.spyOn(memory['view']!['preparation'], 'next').mockImplementationOnce(() => { throw failure; });
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    const draw = vi.fn(() => scene.children.at(-1)!.position.clone());
    const renderer = { render: draw } as unknown as THREE.WebGLRenderer;
    pause.click();
    memory.render(renderer);
    memory.tick(FIXED_DT, 'keyboard', 'generic');
    memory.render(renderer);
    expect(draw).toHaveBeenCalledTimes(2);
    expect(draw.mock.results[1]!.value).toEqual(draw.mock.results[0]!.value);
    expect(step).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
    expect(memory.paused).toBe(true);
    expect(pause.textContent).toBe('Continuar');

    pause.click();
    memory.render(renderer);
    memory.render(renderer);
    expect(step).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalledExactlyOnceWith('Could not prepare Brazil scenery', failure);
    expect(memory.active).toBe(false);
    expect(resume).toHaveBeenCalledExactlyOnceWith(false);
  } finally {
    memory.cancel();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  }
});

it('removes partial scenery and reports a failed build before the first direct Brazil draw', () => {
  const view = new SegundaMemoryView(memoryScene(), aircraft('trainer'));
  const scene = view['brazil'];
  const original = [...scene.children];
  const failure = new Error('tile attachment failed');
  vi.spyOn(scene, 'add').mockImplementationOnce((sky, tile) => {
    scene.add(sky, tile);
    throw failure;
  });
  const report = vi.spyOn(console, 'error').mockImplementation(() => {});
  const release = vi.spyOn(THREE.MeshBasicMaterial.prototype, 'dispose');
  const render = vi.fn();
  const { planes } = new SegundaMemoryFlight(() => {});
  const frame = { width: 640, height: 320, left: 0, right: 0, top: 0, bottom: 0 };
  try {
    const renderer = { render } as unknown as THREE.WebGLRenderer;
    view.render(renderer, { phase: 'join', planes, paused: true }, frame, 0, 29);
    expect(report).not.toHaveBeenCalled();
    expect(view.render(renderer, { phase: 'join', planes, paused: false }, frame, 0, 29)).toBe(false);
    expect(report).toHaveBeenCalledWith('Could not prepare Brazil scenery', failure);
    expect(render).not.toHaveBeenCalled();
    view.dispose();
    expect(scene.children).toEqual(original);
    expect(release).toHaveBeenCalledTimes(2);
  } finally {
    release.mockRestore();
    report.mockRestore();
  }
});
