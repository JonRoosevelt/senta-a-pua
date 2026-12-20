import { describe, expect, it } from 'vitest';
import { ENEMY_CONFIG, TARGETS_CONFIG, TRAIN_CONFIG, WEAPONS_CONFIG } from '../src/combat/config.ts';
import { RAIL_ESCAPE_Z, RAIL_POINTS, RAIL_PATH, railLength, railPoseAt, sAtZ } from '../src/combat/railPath.ts';
import {
  createCombatState,
  damagePillar,
  damageTrainCar,
  getAimCandidates,
  isTrainCarTargetable,
  nearestBombAssistTarget,
  resetCombatState,
  stepTrain,
  trainCars,
} from '../src/combat/targets.ts';
import type { AimCandidate } from '../src/combat/weapons.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { MemoryStorage } from '../src/save/storage.ts';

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

function destroyTwoPillars(combat: ReturnType<typeof createCombatState>): void {
  damagePillar(combat, combat.pillars[0]!, 999, 'bomb');
  damagePillar(combat, combat.pillars[1]!, 999, 'bomb');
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
    getAimCandidates(combat, { x: 0, y: 100, z: 1600 }, candidates);
    expect(candidates.some((c) => c.id === 'train:loco')).toBe(true);
    expect(candidates.some((c) => c.id === 'train:boxcar_1')).toBe(true);
    expect(nearestBombAssistTarget(combat, { x: 0, y: 0, z: train.loco.pos.z })).not.toBeNull();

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
    getAimCandidates(combat, { x: 0, y: 100, z: 3000 }, candidates);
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
    getAimCandidates(combat, { x: 80, y: 100, z: 1900 }, candidates);
    expect(candidates.some((c) => c.id === 'train:loco')).toBe(false);
    const boxcarCand = candidates.find((c) => c.id === `train:${boxcars[0]!.id}`)!;
    expect(boxcarCand.pos.z).toBeCloseTo(boxcars[0]!.pos.z, 6);
    expect(boxcarCand.pos.x).toBeCloseTo(boxcars[0]!.pos.x, 6);
  });

  it('stops only when the bridge collapses with a live car on the deck', () => {
    const onDeck = createCombatState();
    stepFor(onDeck, 80);
    expect(onDeck.train.loco.pos.z).toBeGreaterThan(RAIL_POINTS.deckStartZ);
    expect(onDeck.train.loco.pos.z).toBeLessThan(RAIL_POINTS.deckEndZ);
    destroyTwoPillars(onDeck);
    expect(onDeck.train.stopRequested).toBe(true);
    const speedBefore = onDeck.train.speed;
    const headBefore = onDeck.train.headS;
    stepFor(onDeck, 1.5);
    expect(onDeck.train.speed).toBe(0);
    expect(onDeck.train.stopped).toBe(true);
    const brakeDistance = onDeck.train.headS - headBefore;
    expect(brakeDistance).toBeGreaterThan(0);
    expect(brakeDistance).toBeLessThan((speedBefore * TRAIN_CONFIG.brakeTimeSec) / 2 + 0.25);
    const haltHead = onDeck.train.headS;
    stepFor(onDeck, 3);
    expect(onDeck.train.headS).toBe(haltHead);

    const beforeDeck = createCombatState();
    stepFor(beforeDeck, 10);
    destroyTwoPillars(beforeDeck);
    expect(beforeDeck.train.stopRequested).toBe(false);
    stepFor(beforeDeck, 250);
    expect(beforeDeck.train.escaped).toBe(true);
    expect(beforeDeck.train.stopped).toBe(false);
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
    getAimCandidates(combat, playerPos, candidates);
    const cand = candidates.find((c) => c.id === 'train:loco')!;
    const tof =
      Math.hypot(loco.pos.x - playerPos.x, loco.pos.y - playerPos.y, loco.pos.z - playerPos.z) /
      WEAPONS_CONFIG.bulletSpeed;
    const lead = ENEMY_CONFIG.aimLeadFactor * tof;
    const expected = railPoseAt(loco.s + SPEED * lead);
    expect(cand.pos.x).toBeCloseTo(expected.x, 5);
    expect(cand.pos.y).toBeCloseTo(expected.y, 5);
    expect(cand.pos.z).toBeCloseTo(expected.z, 5);
    expect(Math.abs(cand.pos.x - loco.pos.x)).toBeGreaterThan(0.05);
    expect(cand.pos.z).not.toBeCloseTo(loco.pos.z + SPEED * lead, 3);

    damageTrainCar(combat, loco, 999, 'gun');
    stepFor(combat, 2);
    expect(train.stopped).toBe(true);
    const boxcar = train.boxcars[1]!;
    const candidates2: AimCandidate[] = [];
    getAimCandidates(combat, playerPos, candidates2);
    const boxcarCand = candidates2.find((c) => c.id === `train:${boxcar.id}`)!;
    expect(boxcarCand.pos.x).toBeCloseTo(boxcar.pos.x, 8);
    expect(boxcarCand.pos.y).toBeCloseTo(boxcar.pos.y, 8);
    expect(boxcarCand.pos.z).toBeCloseTo(boxcar.pos.z, 8);
  });
});
