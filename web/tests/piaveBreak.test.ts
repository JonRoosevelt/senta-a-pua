import * as THREE from 'three';
import { expect, it } from 'vitest';
import { TRAIN_CONFIG } from '../src/combat/config.ts';
import { piaveCarPose, RAIL_POINTS, sAtZ, SOUTH_END } from '../src/combat/railPath.ts';
import {
  createCombatState, damagePillar, damageTrainCar, getAimCandidates, isBridgeDestroyed,
  stepTrain, trainCarHalfLength, trainCars, type CombatState,
} from '../src/combat/targets.ts';
import type { AimCandidate } from '../src/combat/weapons.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { buildWorldRenderState, createInitialGameState } from '../src/core/state.ts';
import { AssetLoader } from '../src/render/assetLoader.ts';
import { CombatVisuals } from '../src/world/combatVisuals.ts';
import { createPiaveRiverAndBridge } from '../src/world/piave.ts';
import { preparePiaveBatch } from '../src/world/piaveStatic.ts';
import { bridgeEndTilt } from '../src/world/railway.ts';

it('cuts both rails and the proxy, then filters late spans in both passes and restores them', () => {
  const loader = new AssetLoader();
  let load!: () => void;
  let pack!: ReturnType<typeof preparePiaveBatch>;
  let spans!: THREE.InstancedMesh;
  loader.loadInstancedAsset = async (id, transforms, parent, _fallback, options) => {
    expect(id).toBe('piave-railway-bridge');
    load = () => {
      spans = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), transforms.length);
      transforms.forEach(({ pos }, i) => spans.setMatrixAt(i, new THREE.Matrix4().makeTranslation(0, 0, pos.z)));
      parent.add(spans);
      options!.onLoaded!(spans);
    };
    return null;
  };
  const group = createPiaveRiverAndBridge(loader, undefined, (mesh, include) => {
    pack = preparePiaveBatch(mesh, include);
  });
  const scene = new THREE.Scene();
  scene.add(group);
  const visuals = new CombatVisuals(scene);
  const frame = buildWorldRenderState(createInitialGameState(), 1);
  const camera = new THREE.PerspectiveCamera();
  const combat = createCombatState();
  const piers = group.getObjectByName('piave_bridge_piers') as THREE.InstancedMesh;
  expect(piers.castShadow && piers.receiveShadow).toBe(true);
  const proxy = group.getObjectByName('piave_proxy_spans') as THREE.InstancedMesh;
  const rails = (group.getObjectByName('railway_steel_rails') as THREE.Mesh).geometry;
  const sleepers = group.getObjectByName('railway_sleepers') as THREE.InstancedMesh;
  const position = rails.getAttribute('position');
  const level = position.array.slice();
  const levelTies = sleepers.instanceMatrix.array.slice();
  const normal = rails.getAttribute('normal');
  expect(position.count % 18).toBe(0);
  for (let i = 0; i < position.count; i += 18) {
    for (const j of [i, i + 3]) expect(normal.getY(j)).toBeGreaterThan(0.5);
    expect(normal.getX(i + 6)).toBeLessThan(0);
    expect(normal.getX(i + 12)).toBeGreaterThan(0);
    expect(position.getY(i) - position.getY(i + 6)).toBeCloseTo(0.04, 4);
    expect(position.getY(i + 2) - position.getY(i + 14)).toBeCloseTo(0.04, 4);
  }
  sleepers.geometry.computeBoundingBox();
  expect(sleepers.geometry.boundingBox!.min.y).toBeCloseTo(-0.02, 5);
  expect(sleepers.geometry.boundingBox!.max.y).toBeCloseTo(0.02, 5);
  const matrix = new THREE.Matrix4();
  const all = new THREE.Frustum();
  for (const plane of all.planes) plane.constant = 10000;
  for (const loaded of [false, true]) {
    if (loaded) load();
    for (const mask of [3, 5, 6, 7, 4, 2, 1, 0, 5]) {
      combat.pillars.forEach(p => { p.destroyed = Boolean(mask & (1 << p.index)); });
      const down = [3, 5, 6, 7].includes(mask);
      expect(group.syncBridge(combat)).toBe(down);
      visuals.sync(combat, frame, 1, camera, down);
      for (const p of combat.pillars) {
        piers.getMatrixAt(p.index, matrix);
        expect(matrix.elements[0]).toBe(p.destroyed ? 0 : 1);
      }
      const zs = Array.from({ length: Math.min(position.count, rails.drawRange.count) }, (_, i) => position.getZ(i));
      expect(zs.some(z => z > 2370 && z < 2530)).toBe(!down);
      if (!mask) {
        expect(position.array).toEqual(level);
        expect(sleepers.instanceMatrix.array).toEqual(levelTies);
      }
      const supported: number[] = [];
      for (const side of [-1, 1]) {
        const tipped = down && combat.pillars[side < 0 ? 0 : 2]!.destroyed;
        if (!tipped) supported.push(side * 120);
        const end = 2450 + side * 80;
        expect(zs.filter(v => v === end)).toHaveLength(tipped ? 0 : down ? 18 : 36);
        const closest = zs.findIndex(z => Math.abs(z - end) < 3);
        expect(closest).toBeGreaterThanOrEqual(0);
        if (tipped) expect(position.getY(closest)).toBeLessThan(0);
        else expect(position.getY(closest)).toBeCloseTo(15.16, 4);
      }
      const ties = Array.from({ length: sleepers.count }, (_, i) => {
        sleepers.getMatrixAt(i, matrix);
        const z = matrix.elements[14]!;
        if (Math.abs(Math.abs(z - 2450) - 85) < 3) {
          const tipped = down && combat.pillars[z < 2450 ? 0 : 2]!.destroyed;
          if (tipped) expect(matrix.elements[13]).toBeLessThan(0);
          else expect(matrix.elements[13]).toBeCloseTo(15.10, 4);
        }
        return z;
      });
      expect(ties.some(z => z > 2370 && z < 2530)).toBe(!down);
      for (const z of [2330, 2570]) expect(ties.some(tie => Math.abs(tie - z) < 2)).toBe(true);
      expect(group.userData.riverUniforms.uPierActive.value.toArray()).toEqual(combat.pillars.map(p => +!p.destroyed));
      if (!loaded) {
        expect(proxy.count).toBe(down ? supported.length : 4);
        expect(proxy.castShadow && proxy.receiveShadow).toBe(true);
        expect(group.getObjectByName('piave_sunken_spans')!.visible).toBe(down);
      } else {
        expect(proxy.parent).toBeNull();
        const wrecks = group.getObjectByName('piave_sunken_spans') as THREE.InstancedMesh;
        expect(wrecks.visible).toBe(down);
        expect(wrecks.count).toBe(4 - supported.length);
        for (let i = 2; i < wrecks.count; i++) {
          wrecks.getMatrixAt(i, matrix);
          const side = Math.sign(matrix.elements[14]!);
          expect(supported).not.toContain(side * 120);
          const inner = new THREE.Vector3(0, 15.08, -40 * side).applyMatrix4(matrix);
          const bank = new THREE.Vector3(0, 15.08, 40 * side).applyMatrix4(matrix);
          expect(inner.y).toBeLessThan(0);
          expect(bank.y).toBeCloseTo(15.08);
        }
        pack(all, all);
        const expected = down ? supported : [-120, -40, 40, 120];
        expect(Array.from({ length: spans.count }, (_, i) => {
          spans.getMatrixAt(i, matrix);
          return matrix.elements[14];
        })).toEqual(expected);
        const away = new THREE.Frustum();
        away.planes[0]!.constant = -10000;
        pack(away, all);
        expect(spans.count).toBe(0);
        (spans.onBeforeShadow as () => void)();
        expect(spans.count).toBe(expected.length);
        (spans.onAfterShadow as () => void)();
        expect(spans.count).toBe(0);
      }
    }
  }
});

it('removes lost wagons, chimney steam and burning wrecks without hiding safe wagons', () => {
  const scene = new THREE.Scene();
  const visuals = new CombatVisuals(scene);
  const combat = createCombatState();
  const frame = buildWorldRenderState(createInitialGameState(), 1);
  frame.simTimeSec = 10;
  const sync = () => visuals.sync(combat, frame, 1, new THREE.PerspectiveCamera());
  const count = (name: string) => (scene.getObjectByName(name) as THREE.InstancedMesh).count;
  const { loco, boxcars } = combat.train;
  sync();
  const steam = count('smoke_puffs');
  loco.lostInGap = boxcars[0]!.lostInGap = true;
  sync();
  expect(count('train_boxcars')).toBe(boxcars.length - 1);
  const idle = count('smoke_puffs');
  expect(idle).toBeLessThan(steam);
  const depot = count('fire_cores');
  const wreck = boxcars[1]!;
  damageTrainCar(combat, wreck, wreck.health, 'gun');
  sync();
  expect(count('fire_cores')).toBeGreaterThan(depot);
  expect(count('smoke_puffs')).toBeGreaterThan(idle);
  wreck.lostInGap = true;
  sync();
  expect(count('fire_cores')).toBe(depot);
  expect(count('smoke_puffs')).toBe(idle);
});

it('syncs south-hinge approach stops, deterministic collapse survivors and tipped spans', () => {
  const seed = (z: number, mask: number): CombatState => {
    const combat = createCombatState();
    combat.train.headS = sAtZ(z) + TRAIN_CONFIG.locoCenterOffset;
    stepTrain(combat, 0);
    stepTrain(combat, 0);
    combat.pillars.forEach((p, i) => {
      if (mask & (1 << i)) damagePillar(combat, p, 999, 'bomb');
    });
    return combat;
  };
  const brakeMonotone = (combat: CombatState) => {
    let prevHead = combat.train.headS;
    for (let i = 0; i < Math.round(15 / FIXED_DT); i += 1) {
      stepTrain(combat, FIXED_DT);
      expect(combat.train.headS).toBeGreaterThanOrEqual(prevHead);
      prevHead = combat.train.headS;
    }
    expect(combat.train.stopped).toBe(true);
    expect(combat.train.speed).toBe(0);
  };
  const scene = new THREE.Scene();
  const group = createPiaveRiverAndBridge(new AssetLoader());
  scene.add(group);
  const visuals = new CombatVisuals(scene);
  const frame = buildWorldRenderState(createInitialGameState(), 1);
  frame.simTimeSec = 10;
  const camera = new THREE.PerspectiveCamera();
  const count = (name: string) => (scene.getObjectByName(name) as THREE.InstancedMesh).count;
  const syncDown = (combat: CombatState) => {
    combat.explosions.length = 0;
    expect(group.syncBridge(combat)).toBe(true);
    visuals.sync(combat, frame, 1, camera, true);
  };

  let approachSteam = 0;
  for (const mask of [3, 5, 7, 6] as const) {
    const combat = seed(2245, mask);
    const limitZ = mask & 1 ? SOUTH_END.z : RAIL_POINTS.bridgeGapStartZ;
    brakeMonotone(combat);
    expect(
      Math.abs(combat.train.loco.pos.z - (limitZ - TRAIN_CONFIG.gapStopMargin - TRAIN_CONFIG.locoVisualHalfLength)),
    ).toBeLessThanOrEqual(0.2);
    for (const car of trainCars(combat.train)) {
      expect(car.lostInGap).toBe(false);
      expect(car.pos.z + trainCarHalfLength(car)).toBeLessThanOrEqual(limitZ - 1e-3 + 1e-6);
    }
    syncDown(combat);
    expect(count('train_boxcars')).toBe(combat.train.boxcars.length);
    expect(count('train_drawbars')).toBe(combat.train.boxcars.length);
    approachSteam = count('smoke_puffs');
    expect(approachSteam).toBeGreaterThan(0);
  }

  let noSteam = 0;
  for (const { z, mask, lostIds, boxcars, drawbars, keepsSteam } of [
    {
      z: 2432.6,
      mask: 3,
      lostIds: ['loco', 'boxcar_1', 'boxcar_2', 'boxcar_3', 'boxcar_4'],
      boxcars: 1,
      drawbars: 0,
      keepsSteam: false,
    },
    {
      z: 2591.32,
      mask: 6,
      lostIds: ['boxcar_4', 'boxcar_5'],
      boxcars: 3,
      drawbars: 3,
      keepsSteam: true,
    },
  ] as const) {
    const combat = seed(z, mask);
    expect(trainCars(combat.train).filter((c) => c.lostInGap).map((c) => c.id)).toEqual([...lostIds]);
    syncDown(combat);
    expect(count('train_boxcars')).toBe(boxcars);
    expect(count('train_drawbars')).toBe(drawbars);
    if (!keepsSteam) {
      noSteam = count('smoke_puffs');
      expect(noSteam).toBeLessThan(approachSteam);
    } else {
      expect(count('smoke_puffs')).toBeGreaterThan(noSteam);
    }
    brakeMonotone(combat);
    visuals.sync(combat, frame, 1, camera, true);
    expect(count('train_boxcars')).toBe(boxcars);
    expect(count('train_drawbars')).toBe(drawbars);
    if (!keepsSteam) {
      const survivor = combat.train.boxcars[4]!;
      expect(survivor.pos.z + trainCarHalfLength(survivor)).toBeLessThanOrEqual(
        RAIL_POINTS.bridgeGapStartZ - 1e-3 + 1e-6,
      );
      const aim: AimCandidate[] = [];
      getAimCandidates(combat, aim);
      expect(aim.filter((c) => c.id.startsWith('train:')).map((c) => c.id)).toEqual(['train:boxcar_5']);
      const baseFire = count('fire_cores');
      damageTrainCar(combat, survivor, survivor.health, 'gun');
      syncDown(combat);
      expect(count('train_boxcars')).toBe(0);
      expect(count('fire_cores')).toBeGreaterThan(baseFire);
      expect(count('smoke_puffs')).toBeGreaterThan(noSteam);
    }
  }

  for (const [z, mask] of [[2330, 3], [2570, 6]] as const) {
    const supported = seed(z, mask);
    expect(isBridgeDestroyed(supported)).toBe(true);
    const tipped = piaveCarPose(supported.train.loco, supported, true);
    const unbanked = new THREE.Vector3(tipped.x, tipped.y, tipped.z).applyMatrix4(
      bridgeEndTilt(z, supported, true)!.clone().invert(),
    );
    expect(unbanked.y).toBeCloseTo(15.16, 4);
    expect(unbanked.z).toBeCloseTo(z, 4);
    for (const pillar of supported.pillars) pillar.destroyed = false;
    expect(group.syncBridge(supported)).toBe(false);
    const level = piaveCarPose(supported.train.loco, supported, false);
    expect(level.y).toBeCloseTo(15.16, 4);
    expect(level.pitchRad).toBeCloseTo(0, 5);
  }
});
