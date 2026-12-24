import { Euler, MathUtils, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { SEGUNDA_WEST_TRAIN, SEGUNDA_TRAIN, segundaCarPoseAt } from '../src/combat/segundaTrain.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { SEGUNDA_CONFIG, SEGUNDA_LOOK_SEC } from '../src/mission/segundaSession.ts';
import { segundaRailPoseAt } from '../src/combat/segundaRail.ts';
import { defaultConvergencePoint } from '../src/combat/weapons.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { projectGunSight } from '../src/ui/hudProjection.ts';
import { ChaseCameraController } from '../src/render/camera.ts';

function settle(controller: ChaseCameraController, player: ReturnType<typeof createInitialGameState>['player']) {
  const end = player.pos;
  const step = new Vector3(0, 0, -player.speed * FIXED_DT).applyEuler(new Euler(
    MathUtils.degToRad(player.rotationDeg.x), MathUtils.degToRad(player.rotationDeg.y), 0, 'YXZ'));
  for (let frame = Math.round(2 / FIXED_DT); frame >= 0; frame--) {
    player.pos = new Vector3().copy(end).addScaledVector(step, -frame);
    controller.update(player, FIXED_DT);
  }
  player.pos = end;
  controller.camera.updateMatrixWorld();
}

it.each([[640, 320], [844, 390], [1280, 720]] as const)(
  'matches a moving regular chase and gun projection at %i × %i', (width, height) => {
    const player = createInitialGameState().player;
    player.isOnGround = false;
    const regular = new ChaseCameraController(width / height);
    const verona = new ChaseCameraController(width / height);
    verona.setSegundaFraming(true);
    for (const [speed, pitch, bank] of [[60, 0, 0], [60, 8, 30], [40, -3, 0]] as const) {
      player.speed = speed;
      player.pos = { x: 0, y: 100, z: 520 };
      player.rotationDeg = { x: pitch, y: 0, z: bank };
      settle(regular, player);
      settle(verona, player);
      const { camera } = verona;
      expect(camera.position).toEqual(regular.camera.position);
      expect(camera.position.z - player.pos.z).toBeGreaterThan(16);
      expect(camera.quaternion.toArray()).toEqual(regular.camera.quaternion.toArray());
      expect(camera.projectionMatrix.elements).toEqual(regular.camera.projectionMatrix.elements);
      const pos = defaultConvergencePoint(player);
      const sight = projectGunSight({ id: 'loco', pos, aligned: true, errorDeg: 0, timeSec: 0 },
        id => id, player, camera, width, height);
      expect(sight?.onScreen).toBe(true);
      expect(sight?.x).toBeCloseTo(width / 2);
      expect(sight?.y).toBeCloseTo(height / 2);
    }
  },
);

it.each([
  {
    phase: 'early rest', width: 1280, height: 720, station: 646.133,
    pos: { x: -139.767, y: 93.569, z: 274.856 },
    rotationDeg: { x: 4.791, y: -4.563, z: -2.198 },
  },
  {
    phase: 'early rest', width: 640, height: 320, station: 628.4,
    pos: { x: -134.369, y: 72.406, z: 339.291 },
    rotationDeg: { x: -2.005, y: 0.371, z: 0.248 },
  },
  {
    phase: 'rest', width: 1280, height: 720, station: 670.16667,
    pos: { x: -131.18247, y: 88.4734, z: 171.22382 },
    rotationDeg: { x: 7.16268, y: -5.77923, z: -2.22386 },
  },
  {
    phase: 'clearance', width: 1280, height: 720, station: 670.16667,
    pos: { x: -128.93827, y: 91.13377, z: 150.17335 },
    rotationDeg: { x: 7.16268, y: -6.32398, z: -0.18809 },
  },
  {
    phase: 'rest', width: 640, height: 320, station: 677.86667,
    pos: { x: -118.77646, y: 61.32934, z: 124.13844 },
    rotationDeg: { x: 1.27686, y: -3.30697, z: -0.00031 },
  },
  {
    phase: 'clearance', width: 640, height: 320, station: 677.86667,
    pos: { x: -117.48585, y: 61.9592, z: 101.8025 },
    rotationDeg: { x: 1.86054, y: -3.307, z: -1e-05 },
  },
])('clears the stopped engine at $phase on $width × $height without changing chase distance', ({ width, height, station, pos, rotationDeg }) => {
  const player = { ...createInitialGameState().player, pos, rotationDeg, speed: 60, isOnGround: false };
  const controller = new ChaseCameraController(width / height);
  const regular = new ChaseCameraController(width / height);
  controller.setSegundaFraming(true);
  controller.railView = 'braking';
  controller.railSubject = segundaRailPoseAt(station);
  settle(regular, player);
  settle(controller, player);
  const { camera } = controller;
  expect(camera.position.distanceTo(pos)).toBeCloseTo(regular.camera.position.distanceTo(pos));
  expect(camera.fov).toBe(regular.camera.fov);
  const rail = segundaRailPoseAt(station);
  const stack = new Vector3(0, 5.12, 6).applyAxisAngle(new Vector3(0, 1, 0), rail.headingRad).add(rail);
  const attitude = new Euler(
    MathUtils.degToRad(rotationDeg.x), MathUtils.degToRad(rotationDeg.y), MathUtils.degToRad(rotationDeg.z), 'YXZ',
  );
  const propTop = new Vector3(0, 1.64, -4.55).applyEuler(attitude).add(pos);
  const tail = new Vector3(0, 0, 5.26).applyEuler(attitude).add(pos);
  const screenY = (point: Vector3) => (1 - point.clone().project(camera).y) * height / 2;
  const stackY = screenY(stack);
  expect(stackY).toBeGreaterThan(0);
  expect(screenY(propTop) - stackY).toBeGreaterThan(12);
  expect(screenY(tail)).toBeLessThan(height - 20);
  controller.railView = 'west';
  controller.update(player, FIXED_DT);
  camera.updateMatrixWorld();
  expect(screenY(propTop) - screenY(stack)).toBeGreaterThan(12);
  expect(screenY(tail)).toBeLessThan(height - 20);
});

it.each([[640, 320], [844, 390], [1280, 720]] as const)(
  'keeps the tail above the flight strip during rollout at %i × %i', (width, height) => {
    const player = createInitialGameState().player;
    player.rotationDeg = { x: 0, y: 0, z: 0 };
    for (const speed of [40, 25, 0]) {
      player.speed = speed;
      const controller = new ChaseCameraController(width / height);
      controller.setSegundaFraming(true);
      settle(controller, player);
      const tail = new Vector3(0, 0, 5.26).add(player.pos).project(controller.camera);
      expect((1 - tail.y) * height / 2).toBeLessThan(height - 40);
    }
  },
);

it.each([-78, 35])('keeps the December blast in frame at pitch %i', pitch => {
  const player = createInitialGameState().player;
  player.isDead = true;
  player.pos.y = pitch < 0 ? 1.6 : 94;
  player.rotationDeg.x = pitch;
  const controller = new ChaseCameraController(844 / 390);
  controller.setSegundaFraming(true);
  controller.snapToPlayer(player);
  const { camera } = controller;
  camera.updateMatrixWorld();
  const hit = new Vector3().copy(player.pos);
  if (pitch < 0) hit.y = 0;
  else hit.x += 5;
  hit.project(camera);
  expect(camera.position.y).toBeGreaterThan(0);
  expect(Math.max(Math.abs(hit.x), Math.abs(hit.y))).toBeLessThan(0.5);
  expect(Math.abs(hit.z)).toBeLessThan(1);
});

it.each([[640, 320], [844, 390]] as const)('frames a level west look at %i × %i and restores the gun line', (width, height) => {
  const controller = new ChaseCameraController(width / height);
  controller.setSegundaFraming(true);
  controller.railView = 'west';
  const { camera } = controller;
  const player = createInitialGameState().player;
  const rail = segundaCarPoseAt(SEGUNDA_TRAIN.cars[3], SEGUNDA_WEST_TRAIN.searchHoldS, 0, 'west');
  controller.railSubject = rail;
  const mount = new Vector3(rail.x, rail.y + 6.8, rail.z);
  const end = mount.clone().add(new Vector3(0, 0, 2.09));
  player.rotationDeg = { x: 0, y: 90, z: 0 };
  player.speed = SEGUNDA_CONFIG.approach.speed;
  player.isOnGround = false;
  const initialOffset = width === 640 ? 188 : 205;
  for (let frame = 0; frame <= Math.ceil(SEGUNDA_LOOK_SEC / FIXED_DT); frame++) {
    player.pos = { x: mount.x + initialOffset - frame * FIXED_DT * SEGUNDA_CONFIG.approach.speed,
      y: SEGUNDA_CONFIG.searchPos.y, z: mount.z + 50 };
    if (!frame) settle(controller, player);
    else controller.update(player, FIXED_DT);
    camera.updateMatrixWorld();
    const a = mount.clone().project(camera);
    const b = end.clone().project(camera);
    expect(Math.abs(a.x)).toBeLessThan(0.64);
    expect(Math.abs(a.y)).toBeLessThan(0.72);
    expect(Math.hypot((a.x - b.x) * width, (a.y - b.y) * height) / 2).toBeGreaterThan(2.8);
  }
  const before = camera.quaternion.clone();
  const regular = new ChaseCameraController(width / height);
  settle(regular, player);
  controller.railView = null;
  for (let frame = 0; frame < Math.ceil(1 / FIXED_DT); frame++) {
    player.pos.x -= player.speed * FIXED_DT;
    controller.update(player, FIXED_DT);
    regular.update(player, FIXED_DT);
    if (!frame) expect(camera.quaternion.angleTo(before)).toBeLessThan(MathUtils.degToRad(0.25));
  }
  camera.updateMatrixWorld();
  regular.camera.updateMatrixWorld();
  const aim = new Vector3().copy(defaultConvergencePoint(player)).project(camera);
  const baseline = new Vector3().copy(defaultConvergencePoint(player)).project(regular.camera);
  expect(Math.hypot((aim.x - baseline.x) * width, (aim.y - baseline.y) * height) / 2).toBeLessThan(1);
});

it.each(['opening', 'west', 'braking'] as const)('uses ordinary chase outside a close %s look', view => {
  const player = createInitialGameState().player;
  player.speed = 60;
  player.isOnGround = false;
  player.rotationDeg = { x: 0, y: 0, z: 0 };
  const regular = new ChaseCameraController(2);
  const rail = new ChaseCameraController(2);
  rail.setSegundaFraming(true);
  rail.railView = view;
  for (const [x, z, pitch] of [[0, -1800, 0], [0, 100, 0], [300, -100, 0], [0, -300, -18]] as const) {
    player.rotationDeg.x = pitch;
    rail.railSubject = new Vector3(x, -100, z).add(player.pos);
    settle(regular, player);
    settle(rail, player);
    expect(rail.camera.matrixWorld.elements).toEqual(regular.camera.matrixWorld.elements);
    expect(rail.camera.projectionMatrix.elements).toEqual(regular.camera.projectionMatrix.elements);
  }
});

it.each([[640, 320], [1280, 720]])('matches the first airborne frame to moving chase at %i × %i', (width, height) => {
  const player = createInitialGameState().player;
  player.speed = 60;
  player.isOnGround = false;
  player.rotationDeg = { x: 0, y: 0, z: 0 };
  const regular = new ChaseCameraController(width / height);
  settle(regular, player);
  const controller = new ChaseCameraController(width / height);
  controller.setSegundaFraming(true);
  controller.railView = 'opening';
  controller.railSubject = new Vector3(0, -100, -1100).add(player.pos);
  controller.snapToPlayer(player);
  controller.camera.updateMatrixWorld();
  for (const z of [0, 5.26]) {
    const point = new Vector3(0, 0, z).add(player.pos);
    const y = (1 - point.clone().project(controller.camera).y) * height / 2;
    expect(y).toBeCloseTo((1 - point.project(regular.camera).y) * height / 2);
    expect(y).toBeLessThan(height - 40);
  }
});
