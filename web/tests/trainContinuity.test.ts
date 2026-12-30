import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BOMB_CONFIG, TARGETS_CONFIG, TRAIN_CONFIG, WEAPONS_CONFIG } from '../src/combat/config.ts';
import { RAIL_ESCAPE_Z, RAIL_POINTS, RAIL_PATH, railLength, railPoseAt, sAtZ, SOUTH_END } from '../src/combat/railPath.ts';
import {
  applyBlastDamage,
  countDestroyedBoxcars,
  createCombatState,
  damagePillar,
  damageTrainCar,
  getAimCandidates,
  isBridgeDestroyed,
  isLocomotiveDestroyed,
  isTrainCarOverBridgeGap,
  isTrainCarRenderedLive,
  isTrainCarTargetable,
  isTrainWreckVisible,
  predictPiaveBombImpact,
  resetCombatState,
  stepBombsAndBlasts,
  stepPlayerBullets,
  stepTrain,
  trainCarCenter,
  trainCarHalfLength,
  trainCars,
  type CombatState,
  type TrainCarState,
} from '../src/combat/targets.ts';
import { predictGunIntercept, type AimCandidate } from '../src/combat/weapons.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { MISSION_ID_PROLOGUE, MISSION_ID_SEGUNDA, MISSION_ID_SUFFOLK } from '../src/mission/catalog.ts';
import { getChapter } from '../src/mission/chapter.ts';
import { RADIO_LINES, createMissionFlowState, stepMissionFlow } from '../src/mission/missionFlow.ts';
import { applyMissionProgress } from '../src/mission/progress.ts';
import { computeMissionRating } from '../src/mission/rules.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import type { SaveSnapshotV1 } from '../src/save/saveSchema.ts';
import { MemoryStorage } from '../src/save/storage.ts';
import { buildHudOverlay } from '../src/ui/hudData.ts';

const FIXED_NOW = 1_700_000_000;
const SPEED = TRAIN_CONFIG.speed;

function stepFor(combat: ReturnType<typeof createCombatState>, seconds: number): void {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i += 1) stepTrain(combat, FIXED_DT);
}

function locoDeckTime(combat: ReturnType<typeof createCombatState>, targetZ: number): number {
  let t = 0;
  while (t < 260 && !combat.train.escaped) {
    const z = combat.train.loco.pos.z;
    if (combat.train.loco.prevPos.z < targetZ && z >= targetZ) return t;
    stepTrain(combat, FIXED_DT);
    t += FIXED_DT;
  }
  return -1;
}

function destroyPillarPair(
  combat: ReturnType<typeof createCombatState>,
  first = 0,
  second = 1,
): void {
  damagePillar(combat, combat.pillars[first]!, 999, 'bomb');
  damagePillar(combat, combat.pillars[second]!, 999, 'bomb');
}

function advanceTrainUntil(
  combat: ReturnType<typeof createCombatState>,
  predicate: () => boolean,
  maxSeconds = 200,
): number {
  let elapsed = 0;
  const maxSteps = Math.round(maxSeconds / FIXED_DT);
  for (let i = 0; i < maxSteps && !predicate(); i += 1) {
    stepTrain(combat, FIXED_DT);
    elapsed += FIXED_DT;
  }
  return elapsed;
}

const GAP_EPS = 1e-3;
const LOCO_HALF = TRAIN_CONFIG.locoVisualHalfLength;
const limitZForMask = (mask: number) => (mask & 1 ? SOUTH_END.z : RAIL_POINTS.bridgeGapStartZ);

function seedTrainAtZ(z: number): CombatState {
  const combat = createCombatState();
  combat.train.headS = sAtZ(z) + TRAIN_CONFIG.locoCenterOffset;
  stepTrain(combat, 0);
  stepTrain(combat, 0);
  return combat;
}

function destroyPillarMask(combat: CombatState, mask: number): void {
  combat.pillars.forEach((p, i) => {
    if (mask & (1 << i)) damagePillar(combat, p, 999, 'bomb');
  });
}

function restorePillarMask(combat: CombatState, mask: number): void {
  applyMissionProgress(
    combat,
    {
      phase: 'EGRESS',
      destroyed: {
        pillars: TARGETS_CONFIG.pillarIds.filter((_, i) => Boolean(mask & (1 << i))),
        flaks: [],
        train: [],
        trucks: [],
        fighter: false,
      },
      train_started: true,
    },
    'EGRESS',
  );
}

function brakeToStableHalt(combat: CombatState, smooth = false): void {
  const maxSmoothStep = (SPEED / TRAIN_CONFIG.brakeTimeSec) * FIXED_DT + 1e-3;
  let prevHead = combat.train.headS;
  let prevSpeed = combat.train.speed;
  for (let i = 0; i < Math.round(15 / FIXED_DT); i += 1) {
    stepTrain(combat, FIXED_DT);
    expect(combat.train.headS).toBeGreaterThanOrEqual(prevHead);
    if (smooth) {
      expect(combat.train.speed).toBeLessThanOrEqual(prevSpeed + 1e-9);
      expect(prevSpeed - combat.train.speed).toBeLessThanOrEqual(maxSmoothStep);
    }
    prevHead = combat.train.headS;
    prevSpeed = combat.train.speed;
  }
  expect(combat.train.speed).toBe(0);
  expect(combat.train.stopped).toBe(true);
  const halted = combat.train.headS;
  stepFor(combat, 3);
  expect(combat.train.headS).toBe(halted);
  expect(combat.train.speed).toBe(0);
  expect(combat.train.stopped).toBe(true);
}

function expectCarsBeforeLimit(cars: ReadonlyArray<TrainCarState>, limitZ: number, intact = true): void {
  for (const car of cars) {
    expect(car.lostInGap).toBe(false);
    if (intact) expect(car.destroyed).toBe(false);
    expect(car.pos.z + trainCarHalfLength(car)).toBeLessThanOrEqual(limitZ - GAP_EPS + 1e-6);
  }
}

function expectCoupledLead(combat: CombatState, leadCar: TrainCarState, limitZ: number, sec = 10): void {
  const tail = combat.train.boxcars[combat.train.boxcars.length - 1]!;
  const rem = Math.max(0, sAtZ(limitZ) - GAP_EPS - (leadCar.s + trainCarHalfLength(leadCar)));
  const candidates: AimCandidate[] = [];
  getAimCandidates(combat, candidates);
  const lead = candidates.find((c) => c.id === `train:${tail.id}`)!.positionAt!(sec);
  expect(lead.z).toBeCloseTo(railPoseAt(Math.min(tail.s + SPEED * sec, tail.s + rem)).z, 3);
}

describe('Rail path module', () => {
  it('exports a dense path along the bridge axis and clears the airfield', () => {
    expect(RAIL_ESCAPE_Z).toBe(3800);
    expect(RAIL_PATH.length).toBeGreaterThan(900);
    expect(railLength).toBeGreaterThan(9500);
    for (let i = 0; i < RAIL_PATH.length; i += 1) {
      const p = RAIL_PATH[i]!;
      if (i < RAIL_PATH.length - 1) expect(p.s).toBeCloseTo(i * 10, 3);
      else expect(p.s).toBeCloseTo(railLength, 3);
      if (i > 0) {
        const prev = RAIL_PATH[i - 1]!;
        expect(p.s).toBeGreaterThan(prev.s);
        if (i < RAIL_PATH.length - 1) {
          expect(Math.hypot(p.x - prev.x, p.z - prev.z)).toBeGreaterThan(8);
        }
      }
      if (p.z >= 1974 && p.z <= 2926) {
        expect(p.x).toBeCloseTo(TARGETS_CONFIG.bridgePos.x, 5);
        expect(p.y).toBeCloseTo(TRAIN_CONFIG.y, 5);
      }
      if (p.z >= 2280 && p.z <= 2620) {
        expect(Math.abs(p.headingRad)).toBeLessThan(1e-6);
      }
    }
    const start = railPoseAt(sAtZ(1600));
    expect(start.z).toBeCloseTo(1600, 1);
    expect(start.x).toBeLessThan(-180);
    expect(Math.abs(start.headingRad)).toBeGreaterThan(0.5);
    const south = railPoseAt(sAtZ(-3400));
    expect(south.x).toBeCloseTo(-700, 3);
    const north = railPoseAt(sAtZ(5700));
    expect(north.x).toBeCloseTo(80, 3);
    expect(north.y).toBeGreaterThan(30);
  });
});

describe('Continuous train on railPath (Wave 5)', () => {
  it('is already started and rolling at t = 0, targetable from the first tick', () => {
    const combat = createCombatState();
    const train = combat.train;
    expect(train.started).toBe(true);
    expect(train.escaped).toBe(false);
    expect(train.stopped).toBe(false);
    expect(train.speed).toBe(11);
    expect(train.loco.pos.z).toBeCloseTo(TRAIN_CONFIG.startLocoZ, 0);
    expect(train.loco.headingRad).toBeCloseTo(railPoseAt(sAtZ(1600)).headingRad, 5);
    expect(isTrainCarTargetable(train, train.loco)).toBe(true);
    expect(trainCars(train).every((c) => isTrainCarTargetable(train, c))).toBe(true);

    const candidates: AimCandidate[] = [];
    getAimCandidates(combat, candidates);
    expect(candidates.some((c) => c.id === 'train:loco')).toBe(true);
    expect(candidates.some((c) => c.id === 'train:boxcar_1')).toBe(true);

    const z0 = train.loco.pos.z;
    stepTrain(combat, FIXED_DT);
    expect(train.loco.pos.z).toBeGreaterThan(z0);
    expect(train.headS - (sAtZ(TRAIN_CONFIG.startLocoZ) + TRAIN_CONFIG.locoCenterOffset)).toBeCloseTo(
      SPEED * FIXED_DT,
      4,
    );
  });

  it('moves at 11 m/s with no per-tick teleports and never stops before escape', () => {
    const combat = createCombatState();
    const train = combat.train;
    let t = 0;
    let maxStep = 0;
    let maxSpeedError = 0;
    while (!train.escaped && t < 260) {
      const before = { ...train.loco.pos };
      const prevS = train.loco.s;
      stepTrain(combat, FIXED_DT);
      t += FIXED_DT;
      const moved = Math.hypot(
        train.loco.pos.x - before.x,
        train.loco.pos.y - before.y,
        train.loco.pos.z - before.z,
      );
      maxStep = Math.max(maxStep, moved);
      maxSpeedError = Math.max(maxSpeedError, Math.abs(moved - SPEED * FIXED_DT));
      if (!train.escaped) {
        expect(train.stopped).toBe(false);
        expect(train.speed).toBe(SPEED);
      }
      expect(moved).toBeLessThanOrEqual(SPEED * FIXED_DT * 1.05);
      expect(train.loco.s - prevS).toBeCloseTo(SPEED * FIXED_DT, 3);
      for (const car of trainCars(train)) {
        const dx = car.pos.x - car.prevPos.x;
        const dy = car.pos.y - car.prevPos.y;
        const dz = car.pos.z - car.prevPos.z;
        expect(Math.hypot(dx, dy, dz)).toBeLessThanOrEqual(SPEED * FIXED_DT * 1.05);
      }
    }
    expect(train.escaped).toBe(true);
    expect(maxStep).toBeCloseTo(SPEED * FIXED_DT, 3);
    expect(maxSpeedError).toBeLessThan(SPEED * FIXED_DT * 0.01);
  });

  it('crosses the bridge deck in the verified window, keeps rolling past it and escapes', () => {
    const combat1 = createCombatState();
    const enterT = locoDeckTime(combat1, RAIL_POINTS.deckStartZ);
    const combat2 = createCombatState();
    const exitT = locoDeckTime(combat2, RAIL_POINTS.deckEndZ);
    expect(enterT).toBeGreaterThan(72);
    expect(enterT).toBeLessThan(74);
    expect(exitT).toBeGreaterThan(103);
    expect(exitT).toBeLessThan(105);
    expect(exitT - enterT).toBeGreaterThan(30);
    expect(exitT - enterT).toBeLessThan(32);

    const combat = createCombatState();
    const train = combat.train;
    stepFor(combat, 104.5);
    expect(train.loco.pos.z).toBeGreaterThan(RAIL_POINTS.deckEndZ);
    expect(train.loco.pos.x).toBeCloseTo(80, 3);
    expect(train.loco.pos.y).toBeGreaterThan(16.3);
    expect(train.escaped).toBe(false);
    expect(train.stopped).toBe(false);
    expect(isTrainCarTargetable(train, train.loco)).toBe(true);

    let escapeT = -1;
    let t = 104.5;
    while (!train.escaped && t < 260) {
      stepTrain(combat, FIXED_DT);
      t += FIXED_DT;
      if (train.escaped && escapeT < 0) escapeT = t;
    }
    expect(escapeT).toBeGreaterThan(209.5);
    expect(escapeT).toBeLessThan(213);
    expect(train.loco.pos.z).toBeGreaterThanOrEqual(TRAIN_CONFIG.escapeZ);
    expect(isTrainCarTargetable(train, train.loco)).toBe(false);
    expect(trainCars(train).every((c) => !isTrainCarTargetable(train, c))).toBe(true);
    const candidates: AimCandidate[] = [];
    getAimCandidates(combat, candidates);
    expect(candidates.some((c) => c.id.startsWith('train:'))).toBe(false);
    const frozen = { ...train.loco.pos };
    stepFor(combat, 1);
    expect(train.loco.pos).toEqual(frozen);
  });

  it('brakes to a halt within 1.5 s when the locomotive is destroyed and keeps wrecks at destroyedPos', () => {
    const combat = createCombatState();
    const train = combat.train;
    stepFor(combat, 60);
    const boxcars = [...train.boxcars];
    damageTrainCar(combat, train.loco, 999, 'gun');
    expect(train.loco.destroyed).toBe(true);
    expect(train.stopRequested).toBe(true);
    expect(isTrainCarTargetable(train, train.loco)).toBe(false);
    const locoWreck = { ...train.loco.destroyedPos! };
    const boxcarBefore = { ...boxcars[0]!.pos };
    stepFor(combat, 0.5);
    expect(train.stopped).toBe(false);
    expect(train.speed).toBeGreaterThan(0);
    expect(boxcars[0]!.pos.z).toBeGreaterThan(boxcarBefore.z);
    stepFor(combat, 1.0);
    expect(train.speed).toBe(0);
    expect(train.stopped).toBe(true);
    const locoAtHalt = { ...train.loco.pos };
    const boxcarsAtHalt = boxcars.map((c) => ({ ...c.pos }));
    expect(train.loco.pos).toEqual(locoWreck);
    stepFor(combat, 2);
    expect(train.loco.pos).toEqual(locoAtHalt);
    boxcars.forEach((c, i) => expect(c.pos).toEqual(boxcarsAtHalt[i]));
    const candidates: AimCandidate[] = [];
    getAimCandidates(combat, candidates);
    expect(candidates.some((c) => c.id === 'train:loco')).toBe(false);
    const boxcarCand = candidates.find((c) => c.id === `train:${boxcars[0]!.id}`)!;
    expect(boxcarCand.pos.z).toBeCloseTo(boxcars[0]!.pos.z, 6);
    expect(boxcarCand.pos.x).toBeCloseTo(boxcars[0]!.pos.x, 6);
  });

  it('brakes approaching trains before the south gap cut after early or late bridge collapse', () => {
    expect(RAIL_POINTS.bridgeGapStartZ).toBe(TARGETS_CONFIG.bridgePos.z + TARGETS_CONFIG.pillarOffsetsZ[0]);
    expect(RAIL_POINTS.bridgeGapEndZ).toBe(TARGETS_CONFIG.bridgePos.z + TARGETS_CONFIG.pillarOffsetsZ[2]);

    const lateApproach = createCombatState();
    stepFor(lateApproach, 80);
    expect(lateApproach.train.loco.pos.z).toBeGreaterThan(RAIL_POINTS.deckStartZ);
    expect(lateApproach.train.loco.pos.z + trainCarHalfLength(lateApproach.train.loco)).toBeLessThan(
      RAIL_POINTS.bridgeGapStartZ,
    );
    destroyPillarPair(lateApproach, 0, 1);
    expect(lateApproach.train.stopRequested).toBe(true);
    const speedBefore = lateApproach.train.speed;
    const headBefore = lateApproach.train.headS;
    let prevZ = lateApproach.train.loco.pos.z;
    for (let i = 0; i < Math.round(1.5 / FIXED_DT); i += 1) {
      stepTrain(lateApproach, FIXED_DT);
      expect(lateApproach.train.loco.pos.z).toBeGreaterThanOrEqual(prevZ - 1e-9);
      prevZ = lateApproach.train.loco.pos.z;
    }
    expect(lateApproach.train.speed).toBe(0);
    expect(lateApproach.train.stopped).toBe(true);
    expect(lateApproach.train.escaped).toBe(false);
    const brakeDistance = lateApproach.train.headS - headBefore;
    expect(brakeDistance).toBeGreaterThan(0);
    expect(brakeDistance).toBeLessThan((speedBefore * TRAIN_CONFIG.brakeTimeSec) / 2 + 0.25);
    expect(
      lateApproach.train.loco.pos.z + trainCarHalfLength(lateApproach.train.loco),
    ).toBeLessThanOrEqual(RAIL_POINTS.bridgeGapStartZ);
    expect(trainCars(lateApproach.train).every((c) => !c.lostInGap && !c.destroyed)).toBe(true);
    const haltHead = lateApproach.train.headS;
    stepFor(lateApproach, 3);
    expect(lateApproach.train.headS).toBe(haltHead);

    for (const [first, second] of [
      [0, 1],
      [1, 2],
      [0, 2],
    ] as const) {
      const early = createCombatState();
      stepFor(early, 10);
      destroyPillarPair(early, first, second);
      expect(isBridgeDestroyed(early)).toBe(true);
      expect(early.train.stopRequested).toBe(false);
      let lastZ = early.train.loco.pos.z;
      for (let i = 0; i < Math.round(120 / FIXED_DT); i += 1) {
        stepTrain(early, FIXED_DT);
        expect(early.train.loco.pos.z).toBeGreaterThanOrEqual(lastZ - 1e-9);
        lastZ = early.train.loco.pos.z;
      }
      expect(early.train.stopped).toBe(true);
      expect(early.train.speed).toBe(0);
      expect(early.train.escaped).toBe(false);
      const expectedLimit = first === 0 ? SOUTH_END.z : RAIL_POINTS.bridgeGapStartZ;
      for (const car of trainCars(early.train)) {
        expect(car.lostInGap).toBe(false);
        expect(car.destroyed).toBe(false);
        expect(car.pos.z + trainCarHalfLength(car)).toBeLessThanOrEqual(expectedLimit);
        expect(isTrainCarRenderedLive(early.train, car)).toBe(true);
        expect(isTrainCarTargetable(early.train, car)).toBe(true);
      }
    }
  });

  it('preserves intact, single-pillar and already-clear crossings', () => {
    for (const pillarIndex of [0, 1, 2]) {
      const oneDown = createCombatState();
      stepFor(oneDown, 10);
      damagePillar(oneDown, oneDown.pillars[pillarIndex]!, 999, 'bomb');
      expect(isBridgeDestroyed(oneDown)).toBe(false);
      let crossedGap = false;
      for (let i = 0; i < Math.round(250 / FIXED_DT) && !oneDown.train.escaped; i += 1) {
        stepTrain(oneDown, FIXED_DT);
        if (isTrainCarOverBridgeGap(oneDown.train.loco.pos.z, trainCarHalfLength(oneDown.train.loco))) {
          crossedGap = true;
        }
      }
      expect(crossedGap).toBe(true);
      expect(oneDown.train.escaped).toBe(true);
      expect(oneDown.train.stopped).toBe(false);
      expect(trainCars(oneDown.train).every((c) => !c.lostInGap)).toBe(true);
    }

    const clear = createCombatState();
    const tail = clear.train.boxcars[clear.train.boxcars.length - 1]!;
    advanceTrainUntil(
      clear,
      () => tail.pos.z - trainCarHalfLength(tail) >= RAIL_POINTS.bridgeGapEndZ,
    );
    expect(tail.pos.z - trainCarHalfLength(tail)).toBeGreaterThanOrEqual(RAIL_POINTS.bridgeGapEndZ);
    destroyPillarPair(clear, 0, 2);
    expect(clear.train.stopRequested).toBe(false);
    expect(trainCars(clear.train).every((c) => !c.lostInGap)).toBe(true);
    stepFor(clear, 140);
    expect(clear.train.escaped).toBe(true);
    expect(clear.train.stopped).toBe(false);
  });

  it('handles cars occupying or straddling the gap without free kills, invisible targets, reappearance or backward teleports', () => {
    // South straddle: front cars over gap, rear boxcars still on south end span.
    const southStraddle = createCombatState();
    advanceTrainUntil(southStraddle, () => southStraddle.train.loco.pos.z >= 2413);
    const snapBefore = trainCars(southStraddle.train).map((c) => c.pos.z);
    destroyPillarPair(southStraddle, 0, 1);

    const lostCars = trainCars(southStraddle.train).filter((c) => c.lostInGap);
    const southLive = trainCars(southStraddle.train).filter((c) => !c.lostInGap);
    expect(lostCars.length).toBeGreaterThanOrEqual(3);
    expect(southLive.length).toBeGreaterThanOrEqual(1);
    expect(southStraddle.train.loco.lostInGap).toBe(true);
    expect(southStraddle.train.stopRequested).toBe(true);

    const lostFreezeZ = lostCars.map((c) => c.pos.z);
    let prevSouthZ = southLive.map((c) => c.pos.z);
    for (let i = 0; i < Math.round(120 / FIXED_DT); i += 1) {
      stepTrain(southStraddle, FIXED_DT);
      southLive.forEach((car, idx) => {
        expect(car.pos.z).toBeGreaterThanOrEqual(prevSouthZ[idx]! - 1e-9);
        expect(car.pos.z + trainCarHalfLength(car)).toBeLessThanOrEqual(RAIL_POINTS.bridgeGapStartZ);
        prevSouthZ[idx] = car.pos.z;
      });
    }
    expect(southStraddle.train.stopped).toBe(true);
    expect(southStraddle.train.speed).toBe(0);
    expect(southStraddle.train.escaped).toBe(false);
    lostCars.forEach((car, idx) => {
      expect(car.pos.z).toBe(lostFreezeZ[idx]);
      expect(car.pos.z).toBeGreaterThanOrEqual(snapBefore[trainCars(southStraddle.train).indexOf(car)]! - 1e-9);
      expect(car.destroyed).toBe(false);
      expect(isTrainCarTargetable(southStraddle.train, car)).toBe(false);
      expect(isTrainCarRenderedLive(southStraddle.train, car)).toBe(false);
      expect(isTrainWreckVisible(southStraddle.train, car)).toBe(false);
    });
    for (const car of southLive) {
      expect(car.destroyed).toBe(false);
      expect(isTrainCarTargetable(southStraddle.train, car)).toBe(true);
      expect(isTrainCarRenderedLive(southStraddle.train, car)).toBe(true);
    }

    // Whole train inside gap: every car lost, zero free kills, zero extra rating points.
    const fullGap = createCombatState();
    advanceTrainUntil(fullGap, () => fullGap.train.loco.pos.z >= 2495);
    destroyPillarPair(fullGap, 1, 2);
    expect(fullGap.train.stopped).toBe(true);
    expect(fullGap.train.speed).toBe(0);
    expect(fullGap.train.escaped).toBe(false);
    expect(trainCars(fullGap.train).every((c) => c.lostInGap && !c.destroyed)).toBe(true);
    expect(isLocomotiveDestroyed(fullGap)).toBe(false);
    expect(countDestroyedBoxcars(fullGap)).toBe(0);
    const baseRating = computeMissionRating({
      outcome: 'debrief',
      bridgeDestroyed: true,
      flaksDestroyed: 0,
      locomotiveDestroyed: isLocomotiveDestroyed(fullGap),
      boxcarsDestroyed: countDestroyedBoxcars(fullGap),
      trucksDestroyed: 0,
      fightersDestroyed: 0,
      pilotsLost: 0,
      integrityPct: 100,
    });
    expect(baseRating.secondariesHit).toBe(0);
    expect(baseRating.groups.loco).toBe(false);
    expect(baseRating.groups.boxcars).toBe(false);

    // North straddle: locomotive past 2530, rear wagons still over gap.
    const northStraddle = createCombatState();
    advanceTrainUntil(northStraddle, () => northStraddle.train.loco.pos.z >= 2545);
    const locoBefore = northStraddle.train.loco.pos.z;
    destroyPillarPair(northStraddle, 0, 2);
    expect(northStraddle.train.loco.lostInGap).toBe(false);
    expect(northStraddle.train.boxcars.some((c) => c.lostInGap)).toBe(true);
    expect(northStraddle.train.stopRequested).toBe(true);
    const northLost = northStraddle.train.boxcars.filter((c) => c.lostInGap);
    const northLostZ = northLost.map((c) => c.pos.z);
    stepFor(northStraddle, 120);
    expect(northStraddle.train.stopped).toBe(true);
    expect(northStraddle.train.escaped).toBe(false);
    expect(northStraddle.train.loco.pos.z).toBeGreaterThan(locoBefore);
    expect(
      northStraddle.train.loco.pos.z - trainCarHalfLength(northStraddle.train.loco),
    ).toBeGreaterThanOrEqual(RAIL_POINTS.bridgeGapEndZ);
    northLost.forEach((car, idx) => {
      expect(car.pos.z).toBe(northLostZ[idx]);
      expect(car.pos.z).toBeLessThan(RAIL_POINTS.bridgeGapEndZ + trainCarHalfLength(car));
      expect(car.destroyed).toBe(false);
    });

    // Player-destroyed wreck over the gap keeps kill credit while suppressing floating wreck visuals.
    const wreckGap = createCombatState();
    advanceTrainUntil(wreckGap, () => wreckGap.train.boxcars[1]!.pos.z >= 2450);
    const wrecked = wreckGap.train.boxcars[1]!;
    damageTrainCar(wreckGap, wrecked, 999, 'gun');
    expect(wrecked.destroyed).toBe(true);
    expect(isTrainWreckVisible(wreckGap.train, wrecked)).toBe(true);
    destroyPillarPair(wreckGap, 0, 1);
    expect(wrecked.destroyed).toBe(true);
    expect(countDestroyedBoxcars(wreckGap)).toBe(1);
    expect(wrecked.lostInGap).toBe(true);
    expect(isTrainWreckVisible(wreckGap.train, wrecked)).toBe(false);
  });

  it('excludes gap-lost cars from gun aim, bullets, bomb contact, blast damage and bomb prediction', () => {
    const combat = createCombatState();
    advanceTrainUntil(combat, () => combat.train.loco.pos.z >= 2495);
    destroyPillarPair(combat, 0, 1);

    const loco = combat.train.loco;
    expect(loco.lostInGap).toBe(true);
    const candidates: AimCandidate[] = [];
    getAimCandidates(combat, candidates);
    expect(candidates.some((c) => c.id.startsWith('train:'))).toBe(false);

    // Direct bullet pass through the lost locomotive position must miss.
    const slot = combat.playerBullets.items[0]!;
    slot.active = true;
    slot.pos = { x: loco.pos.x, y: loco.pos.y, z: loco.pos.z - 20 };
    slot.prevPos = { ...slot.pos };
    slot.vel = { x: 0, y: 0, z: WEAPONS_CONFIG.bulletSpeed };
    slot.ttl = 1;
    slot.damage = 50;
    expect(stepPlayerBullets(combat, 0.1, 0)).toBe(0);
    expect(loco.health).toBe(loco.maxHealth);
    expect(loco.destroyed).toBe(false);

    // Blast centered on the lost locomotive (and away from surviving north pillar at 2530) hits nothing.
    expect(
      applyBlastDamage(
        combat,
        { x: loco.pos.x, y: loco.pos.y, z: 2450 },
        BOMB_CONFIG.blastRadius,
        BOMB_CONFIG.maxDamage,
        BOMB_CONFIG.minDamageRatio,
        'bomb',
      ),
    ).toBe(false);
    expect(damageTrainCar(combat, loco, 999, 'gun')).toBe(false);
    expect(loco.destroyed).toBe(false);

    // Bomb prediction aimed over empty gap center (2450, surviving pillar_north at 2530 > 42 m away) is not on target.
    const prediction = predictPiaveBombImpact(
      combat,
      { pos: { x: loco.pos.x, y: 60, z: 2450 }, vel: { x: 0, y: -20, z: 0 } },
      false,
      0,
    );
    expect(prediction).not.toBeNull();
    expect(prediction!.onTarget).toBe(false);
  });

  it('halts approaching trains before the south cut on restored wins while preserving 1-pillar restores', () => {
    const restoredWin = createCombatState();
    applyMissionProgress(
      restoredWin,
      {
        phase: 'EGRESS',
        destroyed: {
          pillars: ['pillar_south', 'pillar_center'],
          flaks: [],
          train: [],
          trucks: [],
          fighter: false,
        },
        train_started: true,
      },
      'EGRESS',
    );
    expect(isBridgeDestroyed(restoredWin)).toBe(true);
    expect(restoredWin.train.loco.pos.z).toBeCloseTo(TRAIN_CONFIG.startLocoZ, 0);
    const zBySec: Record<number, number> = {};
    for (const [sec, delta] of [
      [60, 60],
      [69, 9],
      [78, 9],
      [90, 12],
      [150, 60],
    ] as const) {
      stepFor(restoredWin, delta);
      zBySec[sec] = restoredWin.train.loco.pos.z;
    }
    expect(zBySec[69]!).toBeGreaterThan(zBySec[60]!);
    expect(zBySec[78]!).toBeGreaterThan(zBySec[69]!);
    expect(zBySec[90]! + trainCarHalfLength(restoredWin.train.loco)).toBeLessThanOrEqual(
      SOUTH_END.z,
    );
    expect(zBySec[150]!).toBeCloseTo(zBySec[90]!, 5);
    expect(restoredWin.train.stopped).toBe(true);
    expect(restoredWin.train.speed).toBe(0);
    expect(restoredWin.train.escaped).toBe(false);
    expect(trainCars(restoredWin.train).every((c) => !c.lostInGap && !c.destroyed)).toBe(true);

    // Continue from a saved win through MissionSession behaves identically.
    const state = createInitialGameState();
    const storage = new MemoryStorage();
    const mgr = new SaveManager(storage, { now: () => FIXED_NOW });
    const winSnap: SaveSnapshotV1 = {
      version: 1,
      mission_id: 'piave',
      checkpoint_id: 'target_run',
      state: 3,
      player: { position: [80, 130, 2050], rotation: [0, 0, 0], speed: 65, health: 90 },
      objectives: { progress: { pillar_1: 1 }, completed: ['pillar_1'] },
      campaign: { mission_index: 0, pilot_index: 0, dead_pilots: [], score: 1, pilots_lost_this_mission: 0 },
      deaths_at_checkpoint: 0,
      flags: {},
      saved_at: FIXED_NOW,
      progress: {
        phase: 'EGRESS',
        destroyed: {
          pillars: ['pillar_south', 'pillar_north'],
          flaks: [],
          train: [],
          trucks: [],
          fighter: false,
        },
        train_started: true,
      },
    };
    expect(mgr.saveSnapshot(winSnap)).toBe(true);
    const session = createMissionSession(state, { saveManager: mgr });
    session.bootToMenu();
    expect(session.continueFromMenu()).toBe(true);
    session.launchMission();
    expect(isBridgeDestroyed(session.combat)).toBe(true);
    stepFor(session.combat, 120);
    expect(session.combat.train.stopped).toBe(true);
    expect(session.combat.train.escaped).toBe(false);
    expect(
      session.combat.train.loco.pos.z + trainCarHalfLength(session.combat.train.loco),
    ).toBeLessThanOrEqual(SOUTH_END.z);

    // Restoring a 1-pillar partial save still lets the train cross and escape.
    const restoredOne = createCombatState();
    applyMissionProgress(
      restoredOne,
      {
        phase: 'ATTACK_TARGET',
        destroyed: {
          pillars: ['pillar_center'],
          flaks: [],
          train: [],
          trucks: [],
          fighter: false,
        },
        train_started: true,
      },
      'ATTACK_TARGET',
    );
    expect(isBridgeDestroyed(restoredOne)).toBe(false);
    stepFor(restoredOne, 250);
    expect(restoredOne.train.escaped).toBe(true);
    expect(restoredOne.train.stopped).toBe(false);
  });

  it('leaves Suzzara, Suffolk and Segunda chapters unaffected', () => {
    for (const [missionId, expectedState] of [
      [MISSION_ID_PROLOGUE, 'PROLOGUE_APPROACH'],
      [MISSION_ID_SUFFOLK, 'SUFFOLK_TAKEOFF'],
      [MISSION_ID_SEGUNDA, 'SEGUNDA_TAKEOFF'],
    ] as const) {
      const state = createInitialGameState();
      const mgr = new SaveManager(new MemoryStorage(), { now: () => FIXED_NOW });
      const session = createMissionSession(state, { saveManager: mgr });
      session.bootToMenu();
      session.newGame(missionId);
      session.launchMission();
      for (let i = 0; i < 60; i += 1) session.step(FIXED_DT, createFlightInput());
      expect(getChapter(state)).toBe(missionId);
      expect(state.mission.state).toBe(expectedState);
      expect(trainCars(session.combat.train).every((c) => !c.lostInGap)).toBe(true);
    }
  });

  it('keeps destroyed boxcars frozen while the rest of the train continues', () => {
    const combat = createCombatState();
    const train = combat.train;
    stepFor(combat, 30);
    const victim = train.boxcars[0]!;
    damageTrainCar(combat, victim, 999, 'gun');
    expect(victim.destroyed).toBe(true);
    const wreck = { ...victim.destroyedPos! };
    const survivorStart = { ...train.loco.pos };
    const otherStart = { ...train.boxcars[1]!.pos };
    stepFor(combat, 5);
    expect(victim.pos).toEqual(wreck);
    expect(train.loco.pos.z).toBeGreaterThan(survivorStart.z + 35);
    expect(train.boxcars[1]!.pos.z).toBeGreaterThan(otherStart.z + 35);
    expect(isTrainCarTargetable(train, victim)).toBe(false);
    expect(isTrainCarTargetable(train, train.boxcars[1]!)).toBe(true);
    expect(train.stopped).toBe(false);
  });

  it('resets the schedule to t = 0 on combat reset and checkpoint jump', () => {
    const combat = createCombatState();
    stepFor(combat, 40);
    expect(combat.train.loco.pos.z).toBeGreaterThan(1800);
    resetCombatState(combat);
    expect(combat.train.started).toBe(true);
    expect(combat.train.escaped).toBe(false);
    expect(combat.train.stopped).toBe(false);
    expect(combat.train.stopRequested).toBe(false);
    expect(combat.train.speed).toBe(SPEED);
    expect(combat.train.loco.pos.z).toBeCloseTo(TRAIN_CONFIG.startLocoZ, 0);
    expect(combat.train.loco.destroyed).toBe(false);

    const state = createInitialGameState();
    const storage = new MemoryStorage();
    const mgr = new SaveManager(storage, { now: () => FIXED_NOW });
    const session = createMissionSession(state, { saveManager: mgr });
    session.bootToMenu();
    session.newGame();
    session.launchMission();
    for (let i = 0; i < 180; i += 1) session.step(FIXED_DT, createFlightInput());
    expect(session.combat.train.loco.pos.z).toBeGreaterThan(TRAIN_CONFIG.startLocoZ + 10);
    expect(session.jumpToCheckpoint('target_run')).toBe(true);
    expect(session.combat.train.loco.pos.z).toBeCloseTo(TRAIN_CONFIG.startLocoZ, 0);
    expect(session.combat.train.escaped).toBe(false);
    session.step(FIXED_DT, createFlightInput());
    expect(session.combat.train.loco.pos.z).toBeGreaterThan(TRAIN_CONFIG.startLocoZ);
  });

  it('aim lead prediction follows the rail curve and stops leading when halted', () => {
    const combat = createCombatState();
    const train = combat.train;
    stepFor(combat, 20);
    const loco = train.loco;
    expect(Math.abs(loco.headingRad)).toBeGreaterThan(0.2);
    const playerPos = { x: 0, y: 100, z: 2400 };
    const candidates: AimCandidate[] = [];
    getAimCandidates(combat, candidates);
    const cand = candidates.find((c) => c.id === 'train:loco')!;
    const { pos, timeSec } = predictGunIntercept(playerPos, cand);
    const expected = railPoseAt(loco.s + SPEED * timeSec);
    expect(timeSec).toBeCloseTo(Math.hypot(pos.x - playerPos.x, pos.y - playerPos.y, pos.z - playerPos.z) /
      WEAPONS_CONFIG.bulletSpeed, 5);
    expect(pos.x).toBeCloseTo(expected.x, 3);
    expect(pos.y).toBeCloseTo(expected.y + 2.4, 3);
    expect(pos.z).toBeCloseTo(expected.z, 3);
    expect(Math.abs(pos.x - loco.pos.x)).toBeGreaterThan(0.05);
    expect(pos.z).not.toBeCloseTo(loco.pos.z + SPEED * timeSec, 3);

    damageTrainCar(combat, loco, 999, 'gun');
    stepFor(combat, 2);
    expect(train.stopped).toBe(true);
    const boxcar = train.boxcars[1]!;
    const candidates2: AimCandidate[] = [];
    getAimCandidates(combat, candidates2);
    const boxcarCand = predictGunIntercept(playerPos, candidates2.find((c) => c.id === `train:${boxcar.id}`)!);
    expect(boxcarCand.pos.x).toBeCloseTo(boxcar.pos.x, 8);
    expect(boxcarCand.pos.y).toBeCloseTo(boxcar.pos.y + 2.4, 8);
    expect(boxcarCand.pos.z).toBeCloseTo(boxcar.pos.z, 8);
  });

  it('excludes gap-lost cars from TREM HUD markers and missionFlow proximity discovery', () => {
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 12000);
    camera.position.set(80, 140, 1850);
    camera.lookAt(80, 16, 2450);
    camera.updateMatrixWorld();

    // 1. All cars lost in the collapsed gap -> no TREM HUD marker and no phantom proximity discovery/callout.
    const fullGap = createCombatState();
    advanceTrainUntil(fullGap, () => fullGap.train.loco.pos.z >= 2495);
    destroyPillarPair(fullGap, 0, 1);
    expect(trainCars(fullGap.train).every((c) => c.lostInGap && !c.destroyed)).toBe(true);

    const state = createInitialGameState();
    state.mission.screen = 'mission';
    state.player.isOnGround = false;
    state.player.pos = { x: 80, y: 120, z: 2300 }; // 195 m from frozen gap-lost loco (well inside 950 m)
    const flow = createMissionFlowState('GERMAN_RESPONSE');
    stepMissionFlow(flow, state, fullGap, FIXED_DT);
    expect(flow.discovered.train).toBe(false);
    expect(flow.radio?.id).not.toBe(RADIO_LINES.discoverTrain.id);
    expect(flow.queuedRadio.some((q) => q.id === RADIO_LINES.discoverTrain.id)).toBe(false);

    flow.discovered.train = true;
    const gapOverlay = buildHudOverlay(state, fullGap, flow, camera, 1280, 720, 0);
    expect(gapOverlay.secondary.some((m) => m.kind === 'train')).toBe(false);

    // 2. South straddle (loco lost in gap, rear boxcar still targetable on south span) -> TREM targets the surviving car and proximity discovers it.
    const straddle = createCombatState();
    advanceTrainUntil(straddle, () => straddle.train.loco.pos.z >= 2413);
    destroyPillarPair(straddle, 0, 1);
    expect(straddle.train.loco.lostInGap).toBe(true);
    const survivor = trainCars(straddle.train).find((c) => isTrainCarTargetable(straddle.train, c))!;
    expect(survivor.kind).toBe('boxcar');

    const s2 = createInitialGameState();
    s2.mission.screen = 'mission';
    s2.player.isOnGround = false;
    s2.player.pos = { x: 80, y: 120, z: 2250 };
    const flow2 = createMissionFlowState('GERMAN_RESPONSE');
    stepMissionFlow(flow2, s2, straddle, FIXED_DT);
    expect(flow2.discovered.train).toBe(true);
    expect(flow2.radio).toBeNull();

    const sideCam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 12000);
    sideCam.position.set(220, 120, 2250);
    sideCam.lookAt(survivor.pos.x, survivor.pos.y, survivor.pos.z);
    sideCam.updateMatrixWorld();
    const straddleOverlay = buildHudOverlay(s2, straddle, flow2, sideCam, 1280, 720, 0);
    const trainMarker = straddleOverlay.secondary.find((m) => m.kind === 'train');
    expect(trainMarker).toBeDefined();
    const marker = trainCarCenter(straddle, survivor, 7);
    expect(marker.y).toBeLessThan(survivor.pos.y);
    const expectedDist = new THREE.Vector3().copy(marker).distanceTo(s2.player.pos);
    expect(trainMarker!.distanceM).toBeCloseTo(expectedDist, 2);
  });

  it('snaps north-edge prevPos on collapse and clamps rear-boxcar gun lead to coupled south headroom', () => {
    // 1. North-edge single-frame interpolation: car exits 2530 on tick T, then bridge collapses in same tick.
    const north = createCombatState();
    const locoHalf = trainCarHalfLength(north.train.loco);
    advanceTrainUntil(north, () => north.train.loco.pos.z - locoHalf >= RAIL_POINTS.bridgeGapEndZ);
    // Confirm prevPos was still inside the gap before collapse.
    expect(isTrainCarOverBridgeGap(north.train.loco.prevPos.z, locoHalf)).toBe(true);
    expect(isTrainCarOverBridgeGap(north.train.loco.pos.z, locoHalf)).toBe(false);
    destroyPillarPair(north, 0, 1);
    expect(north.train.loco.lostInGap).toBe(false);
    for (const alpha of [0, 0.25, 0.5, 0.75, 1]) {
      const interpZ = north.train.loco.prevPos.z + (north.train.loco.pos.z - north.train.loco.prevPos.z) * alpha;
      expect(interpZ - locoHalf).toBeGreaterThanOrEqual(RAIL_POINTS.bridgeGapEndZ);
    }

    // 2. Coupled south-approach rear-boxcar lead clamp: rear boxcar cannot lead further forward than the loco's remaining headroom.
    const south = createCombatState();
    advanceTrainUntil(south, () => south.train.loco.pos.z + locoHalf >= RAIL_POINTS.bridgeGapStartZ - 2);
    destroyPillarPair(south, 0, 1);
    expect(south.train.loco.lostInGap).toBe(false);
    const headroom = Math.max(0, RAIL_POINTS.bridgeGapStartZ - (south.train.loco.pos.z + locoHalf));
    const rear = south.train.boxcars[4]!;
    const candidates: AimCandidate[] = [];
    getAimCandidates(south, candidates);
    const rearCand = candidates.find((c) => c.id === `train:${rear.id}`)!;
    const predictedFar = rearCand.positionAt!(10);
    expect(predictedFar.z - rear.pos.z).toBeLessThanOrEqual(headroom + 0.05);
  });

  it.each([3, 5, 7, 6] as const)(
    'brakes approaching train before south limit for destroyed mask %i',
    (mask) => {
      const combat = seedTrainAtZ(2245);
      const startHeadS = combat.train.headS;
      const limitZ = limitZForMask(mask);
      destroyPillarMask(combat, mask);
      expect(isBridgeDestroyed(combat)).toBe(true);
      expect(combat.train.stopRequested).toBe(false);
      expectCoupledLead(combat, combat.train.loco, limitZ, 10);
      if (mask === 6) expectCoupledLead(combat, combat.train.loco, limitZ, 15);
      brakeToStableHalt(combat, true);
      expect(combat.train.escaped).toBe(false);
      expect(combat.train.headS).toBeGreaterThan(startHeadS);
      expect(
        Math.abs(combat.train.loco.pos.z - (limitZ - TRAIN_CONFIG.gapStopMargin - LOCO_HALF)),
      ).toBeLessThanOrEqual(0.2);
      expectCarsBeforeLimit(trainCars(combat.train), limitZ);
    },
  );

  it.each([0, 1, 2, 4] as const)(
    'passes intact bridge mask %i without stopping or losing cars',
    (mask) => {
      const combat = seedTrainAtZ(2245);
      destroyPillarMask(combat, mask);
      expect(isBridgeDestroyed(combat)).toBe(false);
      advanceTrainUntil(combat, () => combat.train.loco.pos.z > RAIL_POINTS.bridgeGapEndZ, 60);
      expect(combat.train.loco.pos.z).toBeGreaterThan(RAIL_POINTS.bridgeGapEndZ);
      expect(combat.train.stopped).toBe(false);
      expect(combat.train.speed).toBe(SPEED);
      expect(trainCars(combat.train).every((c) => !c.lostInGap)).toBe(true);
    },
  );

  it.each([3, 5, 7, 6].flatMap((mask) => ([-0.01, 0.01] as const).map((delta) => [mask, delta] as const)))(
    'handles hinge boundary mask %i offset %f without backward snap',
    (mask, delta) => {
      const combat = seedTrainAtZ(SOUTH_END.z - LOCO_HALF + delta);
      const startHead = combat.train.headS;
      const southDropped = Boolean(mask & 1);
      const committed = southDropped && delta > 0;
      const limitZ = southDropped && !committed ? SOUTH_END.z : RAIL_POINTS.bridgeGapStartZ;
      destroyPillarMask(combat, mask);
      expect(combat.train.stopRequested).toBe(southDropped);
      expectCoupledLead(combat, combat.train.loco, limitZ);
      brakeToStableHalt(combat);
      if (delta > 0 || !southDropped) expect(combat.train.headS).toBeGreaterThan(startHead);
      else expect(combat.train.headS).toBeGreaterThanOrEqual(startHead);
      if (committed) expect(combat.train.loco.pos.z + LOCO_HALF).toBeGreaterThan(SOUTH_END.z);
      if (!southDropped) {
        expect(
          Math.abs(combat.train.loco.pos.z - (RAIL_POINTS.bridgeGapStartZ - TRAIN_CONFIG.gapStopMargin - LOCO_HALF)),
        ).toBeLessThanOrEqual(0.2);
      }
      expectCarsBeforeLimit(trainCars(combat.train), limitZ);
    },
  );

  it.each([
    { startZ: 2245, mask: 3, committed: false, checkCenter: true },
    { startZ: 2245, mask: 5, committed: false, checkCenter: true },
    { startZ: 2245, mask: 7, committed: false, checkCenter: true },
    { startZ: 2245, mask: 6, committed: false, checkCenter: true },
    { startZ: SOUTH_END.z - LOCO_HALF - 0.01, mask: 3, committed: false, checkCenter: false },
    { startZ: SOUTH_END.z - LOCO_HALF + 0.01, mask: 3, committed: true, checkCenter: false },
  ])('preserves south limit after restore at z=$startZ mask=$mask', ({ startZ, mask, committed, checkCenter }) => {
    const combat = seedTrainAtZ(startZ);
    const startHead = combat.train.headS;
    const limitZ = committed ? RAIL_POINTS.bridgeGapStartZ : limitZForMask(mask);
    restorePillarMask(combat, mask);
    if (!checkCenter) expect(combat.train.stopRequested).toBe(true);
    brakeToStableHalt(combat);
    if (checkCenter || committed) expect(combat.train.headS).toBeGreaterThan(startHead);
    else expect(combat.train.headS).toBeGreaterThanOrEqual(startHead);
    if (checkCenter) {
      expect(
        Math.abs(combat.train.loco.pos.z - (limitZ - TRAIN_CONFIG.gapStopMargin - LOCO_HALF)),
      ).toBeLessThanOrEqual(0.2);
    }
    if (committed) expect(combat.train.loco.pos.z + LOCO_HALF).toBeGreaterThan(SOUTH_END.z);
    expectCarsBeforeLimit(trainCars(combat.train), limitZ);
  });

  it.each([
    { startZ: 2245, mask: 3 },
    { startZ: 2245, mask: 5 },
    { startZ: 2245, mask: 7 },
    { startZ: 2245, mask: 6 },
    { startZ: 2295, mask: 3 },
    { startZ: 2295, mask: 6 },
  ])('halts live boxcars before south limit when loco is destroyed at z=$startZ mask=$mask', ({ startZ, mask }) => {
    const combat = seedTrainAtZ(startZ);
    const limitZ = limitZForMask(mask);
    damageTrainCar(combat, combat.train.loco, 999, 'gun');
    const wreckZ = combat.train.loco.destroyedPos!.z;
    destroyPillarMask(combat, mask);
    const leadVan = combat.train.boxcars[0]!;
    const leadHalf = trainCarHalfLength(leadVan);
    if (startZ === 2295) {
      expect(leadVan.pos.z + leadHalf).toBeLessThan(SOUTH_END.z);
      expectCoupledLead(combat, leadVan, limitZ);
    }
    brakeToStableHalt(combat);
    expect(combat.train.loco.pos.z).toBe(wreckZ);
    expectCarsBeforeLimit(combat.train.boxcars, limitZ);
    if (startZ === 2295 && mask === 6) {
      expect(leadVan.pos.z + leadHalf).toBeGreaterThan(SOUTH_END.z);
    }
  });

  it.each([
    {
      z: 2432.6,
      mask: 3,
      lostIds: ['loco', 'boxcar_1', 'boxcar_2', 'boxcar_3', 'boxcar_4'],
      survivorIds: ['boxcar_5'],
      southSide: true,
    },
    {
      z: 2591.32,
      mask: 6,
      lostIds: ['boxcar_4', 'boxcar_5'],
      survivorIds: ['loco', 'boxcar_1', 'boxcar_2', 'boxcar_3'],
      southSide: false,
    },
  ])('matches deterministic collapse loss set at z=$z mask=$mask', ({ z, mask, lostIds, survivorIds, southSide }) => {
    const combat = seedTrainAtZ(z);
    const cars = trainCars(combat.train);
    destroyPillarMask(combat, mask);
    expect(cars.filter((c) => c.lostInGap).map((c) => c.id)).toEqual(lostIds);
    expect(cars.filter((c) => !c.lostInGap).map((c) => c.id)).toEqual(survivorIds);
    for (const car of cars) expect(car.destroyed).toBe(false);
    expect(combat.train.stopRequested).toBe(true);
    const survivors = cars.filter((c) => !c.lostInGap);
    const startZs = survivors.map((c) => c.pos.z);
    brakeToStableHalt(combat);
    survivors.forEach((car, i) => {
      expect(isTrainCarTargetable(combat.train, car)).toBe(true);
      if (southSide) {
        expect(car.pos.z).toBeGreaterThan(startZs[i]!);
        expect(car.pos.z + trainCarHalfLength(car)).toBeLessThanOrEqual(RAIL_POINTS.bridgeGapStartZ - GAP_EPS + 1e-6);
      } else {
        expect(car.pos.z - trainCarHalfLength(car)).toBeGreaterThanOrEqual(RAIL_POINTS.bridgeGapEndZ);
      }
    });
  });

  it.each([3, 6] as const)(
    'matches predicted and live bomb impact during south hinge braking for mask %i',
    (mask) => {
      const release = { pos: { x: TRAIN_CONFIG.trackX, y: 120, z: 2295.65 }, vel: { x: 0, y: -35, z: 0 } };
      const combat = seedTrainAtZ(2272);
      destroyPillarMask(combat, mask);
      const prediction = predictPiaveBombImpact(combat, release, false, 0)!;
      expect(prediction).not.toBeNull();
      const bomb = combat.bombs.items[0]!;
      Object.assign(bomb, {
        active: true,
        pos: { ...release.pos },
        prevPos: { ...release.pos },
        vel: { ...release.vel },
        ttl: BOMB_CONFIG.ttlSec,
        touchAssist: false,
      });
      let elapsed = 0;
      while (bomb.active && elapsed < 5) {
        stepTrain(combat, FIXED_DT);
        stepBombsAndBlasts(combat, FIXED_DT, 0);
        elapsed += FIXED_DT;
      }
      const impact = combat.explosions.find((e) => e.kind === 'bomb')!.pos;
      const fraction = (impact.y - bomb.prevPos.y) / (bomb.pos.y - bomb.prevPos.y);
      expect(prediction.timeSec).toBeCloseTo(elapsed - (1 - fraction) * FIXED_DT, 6);
      expect(prediction.pos).toEqual(impact);
      if (mask === 3) {
        expect(combat.train.loco.pos.z + LOCO_HALF).toBeLessThanOrEqual(SOUTH_END.z - GAP_EPS + 1e-6);
        expect(impact.y).toBeLessThan(TARGETS_CONFIG.deckHitY);
      } else {
        expect(combat.train.loco.pos.z + LOCO_HALF).toBeGreaterThan(SOUTH_END.z);
        expect(impact.y).toBeGreaterThan(TARGETS_CONFIG.deckHitY);
        expect(combat.train.loco.destroyed).toBe(true);
      }
    },
  );
});
