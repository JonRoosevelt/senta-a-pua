import * as T from 'three';
import { TARGETS_CONFIG, TRAIN_CONFIG } from '../combat/config.ts';
import { sAtZ } from '../combat/railPath.ts';
import { SEGUNDA_DEFENSE } from '../combat/segundaDefense.ts';
import { segundaRailPoseAt } from '../combat/segundaRail.ts';
import { SEGUNDA_TRAIN, SEGUNDA_WEST_TRAIN, segundaCarPoseAt } from '../combat/segundaTrain.ts';
import {
  createCombatState, damageFlak, damagePillar, damageTrainCar, resetCombatState, revealFlak,
  stepExplosions, stepFlak, stepTrain,
} from '../combat/targets.ts';
import { createRng } from '../core/rng.ts';
import { buildWorldRenderState, createInitialGameState } from '../core/state.ts';
import { SegundaSession } from '../mission/segundaSession.ts';
import type { AssetLoader } from '../render/assetLoader.ts';
import { CombatVisuals } from '../world/combatVisuals.ts';
import { createCountryside } from '../world/countryside.ts';
import { createPiaveRiverAndBridge, updatePiaveWater } from '../world/piave.ts';
import { convoyZAtX, createPoValleyTerrain } from '../world/poValley.ts';
import { brazilLandscape } from '../world/segundaBrazil.ts';
import { SegundaWorld } from '../world/segundaWorld.ts';

const { x, z } = TARGETS_CONFIG.bridgePos;
const east = TARGETS_CONFIG.flakPositions[2]!.pos;
const overview = [x, 9, z, 232, 93, -20] as const;
const site = [east.x + 2, 5, east.z, -16, 8, 17] as const;
export const losses: Record<string, number> = {
  'Piave intact': 0, 'South down': 1, 'Center down': 2, 'South + center': 3,
  'North down': 4, 'Both ends': 5, 'Center + north': 6, 'All down': 7,
};
export const crossingViews = {
  ...Object.fromEntries(Object.keys(losses).map(key => [key, overview])),
  'Train pass': [x, 17, z, 41, 12, 14],
  'Engine hit': [x, 18, z, 31, 9, 8],
  'East hidden': site, 'East firing': site, 'East hit': site,
  Roggia: [-364, 1, convoyZAtX(-364), 9, 19, 38],
  'Piave bank': [183, 3, 2301, 8, 6, 14],
  'Cobbles': [226, 1, 2364, 5, 4, 8],
  'Pond alders': [-490, 2, 636, 5, 9, 22],
  'Field hedge': [-270, 2, 440, 6, 12, 28],
  'Brazil creek': [-165, 3, -336, 11, 26, 48],
} as const;

const rear = SEGUNDA_TRAIN.cars[3];
const loco = segundaCarPoseAt(SEGUNDA_TRAIN.cars[0], SEGUNDA_TRAIN.startS);
const engine = [loco.x, 5, loco.z, 21, 8, 8] as const;
const cargo = segundaCarPoseAt(rear, SEGUNDA_TRAIN.startS);
const west = segundaCarPoseAt(rear, SEGUNDA_WEST_TRAIN.startS, 0, 'west');
const boards = segundaRailPoseAt(1150);
const pad = SEGUNDA_DEFENSE.crossing.base;
const wagon = [west.x, 3, west.z, 10, 4, 3] as const;
const fixed = [pad.x, 1.6, pad.z, 6, 2, 4] as const;
export const winterViews = {
  Cargo: [cargo.x, 3, cargo.z, 9, 5, 9],
  'Wagon spark': [cargo.x, 3, cargo.z, 9, 5, 9],
  'Engine steam': engine, 'Engine disabled': engine,
  'Winter hearth': [-484, 10, 370, 28, 15, 41],
  'Wagon firing': wagon, 'Wagon disabled': wagon,
  'Level crossing': [boards.x, 1, boards.z, 11, 10, 23],
  'Crossing fire': fixed, 'Crossing disabled': fixed,
  'Winter bank': [-1050, 3, 302, 14, 8, 7],
  'Winter hedge': [-830, 1, 70, 5, 8, 19],
  'Box reeds': [-1034, 1, 254, 5, 3, 5],
  'Marsh reeds': [-1129, 0.6, 279, 3, 2, 5],
  'Flock flight': [-1133, 4, 270, 108, 38, 0],
} as const;

export function piaveYard(loader: AssetLoader, camera: T.PerspectiveCamera) {
  const scene = new T.Scene();
  const river = createPiaveRiverAndBridge(loader);
  scene.add(river, createPoValleyTerrain());
  const visuals = new CombatVisuals(scene, loader);
  const state = createInitialGameState();
  const frame = buildWorldRenderState(state, 1);
  frame.screen = 'mission';
  const combat = createCombatState();
  const rng = createRng(47);
  let fields: T.Group | undefined;
  return (view: string, time: number, dt: number, reset: boolean) => {
    const countryside = ['Roggia', 'Piave bank', 'Cobbles', 'Pond alders', 'Field hedge'].includes(view);
    if (countryside && !fields) scene.add(fields = createCountryside());
    if (fields) fields.visible = countryside;
    if (reset) {
      visuals.resetTransientVfx();
      resetCombatState(combat);
      combat.train.headS = sAtZ(z - (view === 'Train pass' ? 45 : 0)) + TRAIN_CONFIG.locoCenterOffset;
      stepTrain(combat, 0);
      const lost = losses[view] ?? 0;
      for (const p of combat.pillars) if (lost & (1 << p.index)) damagePillar(combat, p, p.health, 'bomb');
      if (view === 'Engine hit') damageTrainCar(combat, combat.train.loco, combat.train.loco.health, 'gun');
      const gun = combat.flaks[2]!;
      if (view === 'East firing' || view === 'East hit') revealFlak(combat, gun);
      if (view === 'East hit') damageFlak(combat, gun, gun.health);
    }
    combat.timeSec = frame.simTimeSec = time;
    stepExplosions(combat, dt);
    if (view === 'Train pass' && combat.train.headZ > z + 100) {
      combat.train.headS = sAtZ(z - 45) + TRAIN_CONFIG.locoCenterOffset;
    }
    if (view === 'Train pass' || view === 'Engine hit') stepTrain(combat, dt);
    if (view === 'East firing') {
      state.player.isOnGround = false;
      state.player.pos = { x: east.x + 125, y: 80, z: east.z + 140 };
      stepFlak(combat, state.player, dt, rng, 0, () => {});
    }
    scene.userData.load = river.getObjectByName('piave_proxy_spans') ? 'Piave bridge · proxy' : '';
    updatePiaveWater(river, time);
    visuals.sync(combat, frame, 1, camera, river.syncBridge(combat));
    return scene;
  };
}

export function brazilYard(camera: T.PerspectiveCamera) {
  const scene = new T.Scene();
  const valley = brazilLandscape(scene, 14);
  return () => {
    valley.move(camera);
    return scene;
  };
}

export function winterYard(loader: AssetLoader, camera: T.PerspectiveCamera, light: T.DirectionalLight) {
  const scene = new T.Scene();
  const world = new SegundaWorld(loader, light.position.clone().sub(light.target.position).normalize());
  scene.add(world.group);
  const state = createInitialGameState();
  const session = new SegundaSession();
  const projection = new T.Matrix4(), frustum = new T.Frustum();
  scene.onBeforeRender = renderer => {
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const shadows = renderer.shadowMap.enabled && light.castShadow;
    if (shadows) light.shadow.updateMatrices(light);
    for (const update of world.sceneryBatches) update(frustum, shadows ? light.shadow.getFrustum() : null, camera.position);
  };
  return (view: string, time: number, dt: number, reset: boolean) => {
    if (reset) {
      world.reset(false);
      session.start(state, true);
      session.train.speed = 0;
      if (view === 'Engine disabled') {
        session.train.engineHealth = 0;
        session.events.push({ type: 'engine_strike', trainId: 'opening', carId: 'loco',
          pos: { x: loco.x + 1.6, y: loco.y + 3, z: loco.z } });
      }
      if (view === 'Wagon spark') {
        session.events.push({ type: 'wagon_spark', trainId: 'opening', carId: rear.id,
          pos: { x: cargo.x + 2, y: cargo.y + 2, z: cargo.z } });
      }
      if (view === 'Wagon disabled') session.defenses!.damage('wagon', SEGUNDA_DEFENSE.health);
      if (view === 'Crossing disabled') session.defenses!.damage('crossing', SEGUNDA_DEFENSE.health);
    }
    if (world.defenseStatus === 'ready' && (view === 'Wagon firing' || view === 'Crossing fire')) {
      const base = view === 'Wagon firing' ? west : pad;
      const player = state.player;
      player.prevPos = player.pos;
      player.pos = { x: base.x + 160, y: 70, z: base.z - 130 * Math.cos(time * 0.4) };
      player.velocity = { x: 0, y: 0, z: 52 * Math.sin(time * 0.4) };
      session.defenses!.step(player, dt, session.westTrain.headS, 0, true, () => Infinity, true);
    }
    scene.userData.load = world.defenseStatus === 'ready' ? '' : 'Gun mounts · ' + world.defenseStatus;
    world.step(session, dt);
    session.events.length = 0;
    world.sync(session, 1, camera.position);
    return scene;
  };
}
