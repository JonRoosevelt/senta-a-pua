import { expect, it, vi } from 'vitest';
import * as THREE from 'three';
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
      for (const t of [0, 2.6, 3.55]) view.render(renderer, { phase: 'approach', planes }, frame, t, t);
      const broken = { render() { throw new Error('lost'); } } as unknown as THREE.WebGLRenderer;
      expect(() => view.render(broken, { phase: 'italy', planes }, frame, 0, 9)).toThrow('lost');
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
    view.render(renderer, { phase, planes }, spinFrame, time, time + (phase === 'italy' ? 50 : 0));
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
  view.render(capture, { phase: 'join', planes }, frame, 0, 0);
  Object.assign(planes.ramos.rotationDeg, { x: 14, y: -25, z: -35 });
  Object.assign(planes.peixoto.rotationDeg, { x: 9, y: -12, z: -23 });
  planes.ramos.pos.y += 2;
  chase.update(planes.ramos, 0.05);
  view.render(capture, { phase: 'follow', planes }, frame, 1, 0.05);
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
  view.render(record, { phase: 'follow', planes: flight.planes }, frame, 5, 65);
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
