import { describe, expect, it } from 'vitest';
import { BOMB_CONFIG, ENEMY_CONFIG, TARGETS_CONFIG, TRAIN_CONFIG, TRUCKS_CONFIG } from '../src/combat/config.ts';
import { stepCombat } from '../src/combat/simulation.ts';
import {
  countDestroyedBoxcars,
  countDestroyedFlaks,
  countDestroyedPillars,
  countDestroyedTrucks,
  countKilledFighters,
  createCombatState,
  damageFighter,
  damageFlak,
  damagePillar,
  damageTrainCar,
  damageTruck,
  isBridgeDestroyed,
  startTrucks,
  stepTrain,
  stepTrucks,
  trainCars,
} from '../src/combat/targets.ts';
import { isMissionWinnable } from '../src/combat/ordnance.ts';
import { FLIGHT_CONFIG } from '../src/flight/config.ts';
import { PIAVE_RETURN } from '../src/mission/campaignRunways.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput, type FlightInput } from '../src/core/input.ts';
import { createInitialGameState, type GameState } from '../src/core/state.ts';
import { getPhaseRespawn } from '../src/mission/checkpoints.ts';
import { prepareDeathSnapshot } from '../src/mission/campaign.ts';
import { createMissionSession, type MissionSession } from '../src/mission/session.ts';
import { MISSION_STATE_ORDER, type MissionState } from '../src/mission/states.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import type { SaveSnapshotV1 } from '../src/save/saveSchema.ts';
import { MemoryStorage } from '../src/save/storage.ts';

const FIXED_NOW = 1_700_000_000;

function makeInput(partial: Partial<FlightInput> = {}): FlightInput {
  return { ...createFlightInput(), ...partial };
}

function makeSession(): {
  state: GameState;
  session: MissionSession;
  storage: MemoryStorage;
  mgr: SaveManager;
} {
  const state = createInitialGameState();
  const storage = new MemoryStorage();
  const mgr = new SaveManager(storage, { now: () => FIXED_NOW });
  const session = createMissionSession(state, { saveManager: mgr });
  session.bootToMenu();
  return { state, session, storage, mgr };
}

function stepFor(session: MissionSession, seconds: number, input: FlightInput = makeInput()): void {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i += 1) session.step(FIXED_DT, input);
}

function teleportAir(
  session: MissionSession,
  x: number,
  y: number,
  z: number,
  rotY = 180,
): void {
  const p = session.state.player;
  p.pos.x = x;
  p.pos.y = y;
  p.pos.z = z;
  p.prevPos.x = x;
  p.prevPos.y = y;
  p.prevPos.z = z;
  p.altitudeY = y;
  p.rotationDeg.x = 0;
  p.rotationDeg.y = rotY;
  p.rotationDeg.z = 0;
  p.prevRotationDeg.x = 0;
  p.prevRotationDeg.y = rotY;
  p.prevRotationDeg.z = 0;
  p.isOnGround = false;
  p.takeoffMode = false;
  p.crashGraceTimer = 5;
  p.velocity.x = 0;
  p.velocity.y = 0;
  p.velocity.z = 0;
  p.speed = 60;
  p.throttle = 0.8;
}

function launchNewGame(session: MissionSession): void {
  session.newGame();
  session.launchMission();
}

function flyToFormUp(session: MissionSession): void {
  teleportAir(session, 0, 40, 600, 180);
  stepFor(session, 0.1, makeInput());
}

function flyToNavigate(session: MissionSession): void {
  teleportAir(session, 0, 100, 975.778, 180);
  stepFor(session, 0.1, makeInput());
}

function flyToTargetRun(session: MissionSession): void {
  teleportAir(session, 0, 100, 1600, 180);
  stepFor(session, 0.1, makeInput());
}

function reachSuppressDefenses(session: MissionSession): void {
  flyToFormUp(session);
  flyToNavigate(session);
  flyToTargetRun(session);
  expect(session.flow.state).toBe('TARGET_RUN');
  session.step(FIXED_DT, makeInput());
  expect(session.combat.train.started).toBe(true);
  damageFlak(session.combat, session.combat.flaks[0]!, 10);
  session.step(FIXED_DT, makeInput());
  expect(session.flow.state).toBe('SUPPRESS_DEFENSES');
}

describe('Mission progress persistence (Wave 4a)', () => {
  it('destroy Flak + locomotive + pillar -> die -> respawn keeps them destroyed and resumes the progressed phase with winnable ordnance', () => {
    const { state, session, mgr } = makeSession();
    launchNewGame(session);
    state.mission.invincible = true;
    reachSuppressDefenses(session);
    const baselineWrites = state.save.writeCount;

    const combat = session.combat;
    damageFlak(combat, combat.flaks[0]!, 999);
    damageTrainCar(combat, combat.train.loco, 999, 'gun');
    damagePillar(combat, combat.pillars[0]!, 100, 'bomb');
    expect(countDestroyedFlaks(combat)).toBe(1);
    expect(combat.train.loco.destroyed).toBe(true);
    expect(countDestroyedPillars(combat)).toBe(1);
    expect(isBridgeDestroyed(combat)).toBe(false);

    session.step(FIXED_DT, makeInput());
    expect(state.save.writeCount).toBeGreaterThan(baselineWrites);
    const saved = mgr.loadSave()!;
    expect(saved.checkpoint_id).toBe('target_run');
    expect(saved.state).toBe(3);
    expect(saved.progress).toBeDefined();
    expect(saved.progress!.phase).toBe('SUPPRESS_DEFENSES');
    expect(saved.progress!.destroyed.flaks).toEqual(['flak_south']);
    expect(saved.progress!.destroyed.train).toEqual(['loco']);
    expect(saved.progress!.destroyed.pillars).toEqual(['pillar_south']);

    state.player.health = 41;
    session.killPlayer();
    expect(state.player.isDead).toBe(true);
    for (let i = 0; i < 200 && state.player.isDead; i += 1) session.step(FIXED_DT, makeInput());
    expect(state.player.isDead).toBe(false);

    expect(state.mission.screen).toBe('mission');
    expect(state.player.isDead).toBe(false);
    expect(state.player.health).toBe(100);
    expect(session.flow.state).toBe('SUPPRESS_DEFENSES');
    expect(state.mission.state).toBe('SUPPRESS_DEFENSES');
    expect(state.mission.stateLabel).toBe('Supressão das Defesas');
    expect(state.mission.checkpointId).toBe('target_run');

    // Destroyed targets survive death/respawn.
    expect(combat.flaks[0]!.destroyed).toBe(true);
    expect(combat.flaks[1]!.destroyed).toBe(false);
    expect(combat.flaks[2]!.destroyed).toBe(false);
    expect(combat.train.started).toBe(true);
    expect(combat.train.loco.destroyed).toBe(true);
    expect(combat.train.boxcars.every((c) => !c.destroyed)).toBe(true);
    expect(combat.pillars[0]!.destroyed).toBe(true);
    expect(combat.pillars[1]!.destroyed).toBe(false);
    expect(combat.pillars[2]!.destroyed).toBe(false);
    expect(countDestroyedPillars(combat)).toBe(1);

    // Safe airborne respawn pose for the progressed phase.
    const pose = getPhaseRespawn('SUPPRESS_DEFENSES');
    expect(state.player.isOnGround).toBe(false);
    expect(state.player.pos.x).toBeCloseTo(pose.position.x, 3);
    expect(state.player.pos.y).toBeCloseTo(pose.position.y, 3);
    expect(state.player.pos.z).toBeCloseTo(pose.position.z, 3);
    expect(state.player.rotationDeg.y).toBeCloseTo(pose.rotationDeg.y, 3);
    expect(state.player.speed).toBeCloseTo(pose.speed, 3);

    // Ordnance is always refilled to a winnable state.
    expect(state.player.ammo).toBe(state.player.maxAmmo);
    expect(combat.bombsRemaining).toBe(BOMB_CONFIG.count);
    expect(isMissionWinnable(combat, state.player)).toBe(true);
    expect(state.mission.deathsAtCheckpoint).toBe(1);
  });

  it('Continue from the menu restores the saved phase, destroyed targets and objectives without writing', () => {
    const first = makeSession();
    launchNewGame(first.session);
    first.state.mission.invincible = true;
    reachSuppressDefenses(first.session);
    const combat = first.session.combat;
    damageFlak(combat, combat.flaks[1]!, 999);
    damageTrainCar(combat, combat.train.loco, 999, 'gun');
    damageTrainCar(combat, combat.train.boxcars[0]!, 999, 'gun');
    damagePillar(combat, combat.pillars[1]!, 100, 'bomb');
    first.session.step(FIXED_DT, makeInput());
    const saved = first.mgr.loadSave()!;
    expect(saved.progress!.phase).toBe('SUPPRESS_DEFENSES');
    expect(saved.progress!.destroyed.flaks).toEqual(['flak_north']);
    expect(saved.progress!.destroyed.train.sort()).toEqual(['boxcar_1', 'loco']);
    const bytes = first.storage.dump();

    const second = makeSession();
    second.storage.restore(bytes);
    second.session.bootToMenu();
    expect(second.session.continueFromMenu()).toBe(true);
    second.session.launchMission();
    expect(second.state.mission.screen).toBe('mission');
    expect(second.session.flow.state).toBe('SUPPRESS_DEFENSES');
    expect(second.state.mission.state).toBe('SUPPRESS_DEFENSES');
    expect(second.state.mission.checkpointId).toBe('target_run');
    expect(second.session.combat.flaks[1]!.destroyed).toBe(true);
    expect(second.session.combat.train.loco.destroyed).toBe(true);
    expect(second.session.combat.train.boxcars[0]!.destroyed).toBe(true);
    expect(second.session.combat.pillars[1]!.destroyed).toBe(true);
    expect(countDestroyedPillars(second.session.combat)).toBe(1);
    expect(second.session.combat.pillars[0]!.destroyed).toBe(false);
    expect(isMissionWinnable(second.session.combat, second.state.player)).toBe(true);
    expect(second.state.player.isOnGround).toBe(false);
    expect(second.storage.dump()).toEqual(bytes);
    expect(second.state.save.writeCount).toBe(0);
  });

  it('legacy v1 saves without a progress block still load at the checkpoint state with fresh targets', () => {
    const state = createInitialGameState();
    const storage = new MemoryStorage();
    const mgr = new SaveManager(storage, { now: () => FIXED_NOW });
    const legacy: SaveSnapshotV1 = {
      version: 1,
      mission_id: 'piave',
      checkpoint_id: 'navigate',
      state: 2,
      player: { position: [0, 100, 2500], rotation: [0, 180, 0], speed: 60, health: 88 },
      objectives: { progress: { pillar_1: 0 }, completed: [] },
      campaign: { mission_index: 0, pilot_index: 0, dead_pilots: [], score: 0, pilots_lost_this_mission: 0 },
      deaths_at_checkpoint: 0,
      flags: {},
      saved_at: FIXED_NOW,
    };
    expect(mgr.saveSnapshot(legacy)).toBe(true);
    const loaded = mgr.loadSave()!;
    expect(loaded.progress).toBeUndefined();
    expect('progress' in loaded).toBe(false);

    const session = createMissionSession(state, { saveManager: mgr });
    session.bootToMenu();
    expect(session.continueFromMenu()).toBe(true);
    session.launchMission();
    expect(session.flow.state).toBe('NAVIGATE');
    expect(state.mission.checkpointId).toBe('navigate');
    expect(state.player.pos.y).toBeCloseTo(100, 3);
    expect(state.player.pos.z).toBeCloseTo(2500, 3);
    expect(state.player.health).toBe(88);
    expect(session.combat.pillars.every((p) => !p.destroyed)).toBe(true);
    expect(session.combat.flaks.every((f) => !f.destroyed)).toBe(true);
    expect(session.combat.train.started).toBe(true);
    expect(session.combat.train.loco.destroyed).toBe(false);
    expect(session.combat.train.loco.pos.z).toBeCloseTo(TRAIN_CONFIG.startLocoZ, 0);
    expect(session.combat.trucksStarted).toBe(false);
    expect(isMissionWinnable(session.combat, state.player)).toBe(true);
  });

  it('autosaves each meaningful milestone (Flak, pillar, train, convoy, fighter) and restores them after death', () => {
    const { state, session, mgr } = makeSession();
    launchNewGame(session);
    state.mission.invincible = true;
    reachSuppressDefenses(session);
    const combat = session.combat;

    let writes = state.save.writeCount;
    damageFlak(combat, combat.flaks[0]!, 999);
    session.step(FIXED_DT, makeInput());
    expect(state.save.writeCount).toBe(writes + 1);
    expect(mgr.loadSave()!.progress!.destroyed.flaks).toEqual(['flak_south']);

    writes = state.save.writeCount;
    damagePillar(combat, combat.pillars[0]!, 100, 'bomb');
    session.step(FIXED_DT, makeInput());
    expect(state.save.writeCount).toBe(writes + 1);
    expect(mgr.loadSave()!.progress!.destroyed.pillars).toEqual(['pillar_south']);
    expect(combat.trucksStarted).toBe(true);

    writes = state.save.writeCount;
    damageTrainCar(combat, combat.train.loco, 999, 'gun');
    damageTrainCar(combat, combat.train.boxcars[0]!, 999, 'gun');
    session.step(FIXED_DT, makeInput());
    expect(state.save.writeCount).toBe(writes + 1);
    expect(mgr.loadSave()!.progress!.destroyed.train.sort()).toEqual(['boxcar_1', 'loco']);

    writes = state.save.writeCount;
    const liveTruck = combat.trucks.find((t) => t.active && !t.destroyed)!;
    damageTruck(combat, liveTruck, 999, 'bomb');
    session.step(FIXED_DT, makeInput());
    expect(state.save.writeCount).toBe(writes + 1);
    expect(mgr.loadSave()!.progress!.destroyed.trucks).toEqual([liveTruck.id]);

    writes = state.save.writeCount;
    combat.attackStarted = true;
    combat.fighter.active = true;
    combat.fighter.alive = true;
    combat.fighter.health = ENEMY_CONFIG.maxHealth;
    damageFighter(combat, 999);
    expect(countKilledFighters(combat)).toBe(1);
    session.step(FIXED_DT, makeInput());
    expect(state.save.writeCount).toBe(writes + 1);
    expect(mgr.loadSave()!.progress!.destroyed.fighter).toBe(true);

    session.killPlayer();
    stepFor(session, 1.7, makeInput());
    expect(state.player.isDead).toBe(false);
    expect(countDestroyedFlaks(session.combat)).toBe(1);
    expect(countDestroyedPillars(session.combat)).toBe(1);
    expect(session.combat.train.loco.destroyed).toBe(true);
    expect(session.combat.train.boxcars[0]!.destroyed).toBe(true);
    expect(countDestroyedTrucks(session.combat)).toBe(1);
    expect(session.combat.trucksStarted).toBe(true);
    expect(countKilledFighters(session.combat)).toBe(1);
    expect(session.combat.fighter.active && !session.combat.fighter.alive).toBe(true);
  });

  it('preserves two deaths when a flak milestone keeps the same checkpoint and phase', () => {
    const live = makeSession();
    launchNewGame(live.session);
    live.state.mission.invincible = true;
    reachSuppressDefenses(live.session);
    for (let death = 0; death < 2; death += 1) {
      live.session.killPlayer();
      stepFor(live.session, 1.7);
      expect(live.state.player.isDead).toBe(false);
    }
    expect(live.state.mission.deathsAtCheckpoint).toBe(2);

    damageFlak(live.session.combat, live.session.combat.flaks[0]!, 999);
    live.session.step(FIXED_DT, makeInput());
    expect(live.session.flow.state).toBe('SUPPRESS_DEFENSES');
    expect(live.state.mission.deathsAtCheckpoint).toBe(2);
    expect(live.mgr.loadSave()).toMatchObject({
      checkpoint_id: 'target_run',
      deaths_at_checkpoint: 2,
      progress: { phase: 'SUPPRESS_DEFENSES', destroyed: { flaks: ['flak_south'] } },
    });

    const reloaded = makeSession();
    reloaded.storage.restore(live.storage.dump());
    reloaded.session.bootToMenu();
    expect(reloaded.session.continueFromMenu()).toBe(true);
    reloaded.session.launchMission();
    expect(reloaded.state.mission.deathsAtCheckpoint).toBe(2);
    expect(reloaded.session.combat.flaks[0]!.destroyed).toBe(true);

    for (const { session, state } of [live, reloaded]) {
      session.killPlayer();
      expect(state.mission.pilotIndex).toBe(1);
      expect(state.mission.deadPilots).toHaveLength(1);
    }
  });

  it('gives zero credit for a lone north pillar and retains the last winnable checkpoint', () => {
    const { state, session, storage, mgr } = makeSession();
    launchNewGame(session);
    state.mission.invincible = true;
    state.mission.score = 4;
    reachSuppressDefenses(session);
    for (let death = 0; death < 4; death += 1) {
      session.killPlayer();
      stepFor(session, 1.7);
      expect(state.player.isDead).toBe(false);
    }
    damageFlak(session.combat, session.combat.flaks[0]!, 999);
    session.step(FIXED_DT, makeInput());

    const before = mgr.loadSave()!;
    const bytes = storage.dump();
    const writes = state.save.writeCount;
    const north = () => session.combat.pillars.find(({ id }) => id === 'pillar_north')!;
    const south = () => session.combat.pillars.find(({ id }) => id === 'pillar_south')!;
    const { pilotIndex, pilotsRemaining, deadPilots, pilotsLostThisMission, deathsAtCheckpoint } = state.mission;
    expect(pilotIndex).toBe(1);
    expect(deadPilots).toHaveLength(1);
    expect(deathsAtCheckpoint).toBe(1);
    expect(before.campaign.score).toBe(4);
    expect(before.progress!.destroyed).toMatchObject({ flaks: ['flak_south'], pillars: [] });

    state.player.ammo = 0;
    session.combat.bombsRemaining = 0;
    damagePillar(session.combat, north(), north().maxHealth, 'bomb');
    session.step(FIXED_DT, makeInput());

    expect(state.mission.screen).toBe('out_of_ordnance');
    expect(state.mission.score).toBe(4);
    expect(state.mission.objectives.completed).toEqual([]);
    expect(storage.dump()).toEqual(bytes);

    expect(session.returnToCheckpointFromOutOfOrdnance()).toBe(true);
    expect(state.mission).toMatchObject({
      screen: 'mission',
      score: before.campaign.score,
      objectives: before.objectives,
      pilotIndex,
      pilotsRemaining,
      deadPilots,
      pilotsLostThisMission,
      deathsAtCheckpoint,
    });
    expect(session.flow.state).toBe('SUPPRESS_DEFENSES');
    expect(north().destroyed).toBe(false);
    expect(session.combat.flaks[0]!.destroyed).toBe(true);
    expect(isMissionWinnable(session.combat, state.player)).toBe(true);
    expect(state.save.writeCount).toBe(writes);
    expect(storage.dump()).toEqual(bytes);

    damagePillar(session.combat, north(), north().maxHealth, 'bomb');
    session.step(FIXED_DT, makeInput());
    expect(state.mission.score).toBe(4);
    damagePillar(session.combat, south(), south().maxHealth, 'bomb');
    session.step(FIXED_DT, makeInput());
    expect(state.mission.score).toBe(5);
    expect(mgr.loadSave()).toMatchObject({
      campaign: { score: 5, pilot_index: pilotIndex, dead_pilots: deadPilots },
      deaths_at_checkpoint: deathsAtCheckpoint,
      progress: { destroyed: { flaks: ['flak_south'], pillars: ['pillar_north', 'pillar_south'] } },
    });
  });

  it('F9 checkpoint jumps leave the persisted progress snapshot untouched', () => {
    const { state, session, storage, mgr } = makeSession();
    launchNewGame(session);
    state.mission.invincible = true;
    reachSuppressDefenses(session);
    damageFlak(session.combat, session.combat.flaks[0]!, 999);
    session.step(FIXED_DT, makeInput());
    const before = storage.dump();
    const writes = state.save.writeCount;

    expect(session.jumpToCheckpoint('navigate')).toBe(true);
    stepFor(session, 0.5, makeInput());
    expect(session.flow.state).toBe('NAVIGATE');
    expect(session.combat.train.started).toBe(true);
    expect(session.combat.train.loco.destroyed).toBe(false);
    expect(session.combat.flaks[0]!.destroyed).toBe(false);
    expect(storage.dump()).toEqual(before);
    expect(state.save.writeCount).toBe(writes);
    expect(mgr.loadSave()!.progress!.destroyed.flaks).toEqual(['flak_south']);
  });

  it('provides a safe airborne respawn pose and heading for every mission phase', () => {
    const phases: MissionState[] = [
      'TAKEOFF',
      'FORM_UP',
      'NAVIGATE',
      'TARGET_RUN',
      'SUPPRESS_DEFENSES',
      'ATTACK_TARGET',
      'GERMAN_RESPONSE',
      'EGRESS',
      'RETURN_TO_BASE',
    ];
    for (const phase of phases) {
      const pose = getPhaseRespawn(phase);
      if (phase === 'TAKEOFF') {
        expect(pose.airborne).toBe(false);
        expect(pose.position.y).toBeLessThan(5);
      } else if (phase === 'RETURN_TO_BASE') {
        expect(pose.airborne).toBe(true);
        expect(pose.position).toEqual({
          x: PIAVE_RETURN.runway.center.x,
          y: PIAVE_RETURN.runway.center.y + FLIGHT_CONFIG.wheelHeight + 22,
          z: PIAVE_RETURN.endZ + 300,
        });
        expect(pose.speed).toBe(40);
        expect(pose.rotationDeg.x).toBe(FLIGHT_CONFIG.runway.assistFinalPitchDeg);
      } else {
        expect(pose.airborne).toBe(true);
        expect(pose.position.y).toBeGreaterThanOrEqual(90);
        expect(pose.speed).toBeGreaterThanOrEqual(60);
        expect(pose.position.y).toBeLessThanOrEqual(160);
      }
      expect(Number.isFinite(pose.rotationDeg.x)).toBe(true);
      expect(Number.isFinite(pose.rotationDeg.y)).toBe(true);
      expect(Number.isFinite(pose.rotationDeg.z)).toBe(true);
    }
    // South-to-north approach phases fly +Z (yaw 180); egress/return phases fly -Z (yaw 0).
    expect(getPhaseRespawn('FORM_UP').rotationDeg.y).toBe(180);
    expect(getPhaseRespawn('NAVIGATE').rotationDeg.y).toBe(180);
    expect(getPhaseRespawn('TARGET_RUN').rotationDeg.y).toBe(180);
    expect(getPhaseRespawn('SUPPRESS_DEFENSES').rotationDeg.y).toBe(180);
    expect(getPhaseRespawn('ATTACK_TARGET').rotationDeg.y).toBe(180);
    expect(getPhaseRespawn('GERMAN_RESPONSE').rotationDeg.y).toBe(0);
    expect(getPhaseRespawn('EGRESS').rotationDeg.y).toBe(0);
    expect(getPhaseRespawn('RETURN_TO_BASE').rotationDeg.y).toBe(0);
    expect(getPhaseRespawn('EGRESS').position.z).toBeLessThan(TARGETS_CONFIG.bridgePos.z);
    expect(getPhaseRespawn('RETURN_TO_BASE').position.z).toBeLessThan(1500);
    // Every save-order mission state has a pose.
    for (const phase of MISSION_STATE_ORDER) {
      expect(getPhaseRespawn(phase).position).toBeDefined();
    }
  });

  it('restores a progressed ATTACK_TARGET save at the safe airborne attack pose', () => {
    const { state, session, mgr } = makeSession();
    launchNewGame(session);
    const snapshot: SaveSnapshotV1 = {
      version: 1,
      mission_id: 'piave',
      checkpoint_id: 'target_run',
      state: 3,
      player: { position: [80, 12, 2450], rotation: [0, 0, 0], speed: 60, health: 100 },
      objectives: { progress: { pillar_1: 0 }, completed: [] },
      campaign: { mission_index: 0, pilot_index: 0, dead_pilots: [], score: 0, pilots_lost_this_mission: 0 },
      deaths_at_checkpoint: 0,
      flags: {},
      saved_at: FIXED_NOW,
      progress: {
        phase: 'ATTACK_TARGET',
        destroyed: { pillars: ['pillar_south'], flaks: ['flak_south'], train: ['loco'], trucks: [], fighter: false },
        train_started: true,
      },
    };
    expect(mgr.saveSnapshot(snapshot)).toBe(true);
    state.mission.pendingCheckpointId = 'target_run';
    state.mission.pendingSnapshot = prepareDeathSnapshot(snapshot);
    state.mission.hasPendingRestore = true;
    session.launchMission();
    expect(session.flow.state).toBe('ATTACK_TARGET');
    expect(state.mission.state).toBe('ATTACK_TARGET');
    const pose = getPhaseRespawn('ATTACK_TARGET');
    expect(state.player.pos.x).toBeCloseTo(pose.position.x, 3);
    expect(state.player.pos.y).toBeCloseTo(pose.position.y, 3);
    expect(state.player.pos.z).toBeCloseTo(pose.position.z, 3);
    expect(state.player.rotationDeg.y).toBeCloseTo(pose.rotationDeg.y, 3);
    expect(state.player.speed).toBeCloseTo(pose.speed, 3);
    expect(state.player.isOnGround).toBe(false);
    expect(session.combat.pillars[0]!.destroyed).toBe(true);
    expect(session.combat.flaks[0]!.destroyed).toBe(true);
    expect(session.combat.train.loco.destroyed).toBe(true);
    expect(isMissionWinnable(session.combat, state.player)).toBe(true);
  });

  it('train runs the shared rail line from t = 0, crosses the deck and escapes; convoy stays close', () => {
    const combat = createCombatState();
    const train = combat.train;
    const axisX = TRAIN_CONFIG.trackX;
    expect(axisX).toBe(TARGETS_CONFIG.bridgePos.x);
    expect(train.started).toBe(true);
    expect(train.loco.pos.z).toBeCloseTo(TRAIN_CONFIG.startLocoZ, 0);
    let t = 0;
    let enterT = -1;
    let exitT = -1;
    let sawAnyOnDeck = false;
    while (t < 240 && !train.escaped) {
      stepTrain(combat, FIXED_DT);
      t += FIXED_DT;
      expect(train.stopped).toBe(false);
      if (enterT < 0 && train.loco.pos.z >= 2280) enterT = t;
      if (enterT >= 0 && exitT < 0 && train.loco.pos.z >= 2620) exitT = t;
      if (trainCars(train).some((car) => car.pos.z >= 2280 && car.pos.z <= 2620)) sawAnyOnDeck = true;
    }
    expect(sawAnyOnDeck).toBe(true);
    expect(enterT).toBeGreaterThan(70);
    expect(enterT).toBeLessThan(76);
    expect(exitT).toBeGreaterThan(100);
    expect(exitT).toBeLessThan(108);
    expect(train.escaped).toBe(true);
    expect(t).toBeGreaterThan(205);
    expect(t).toBeLessThan(218);

    // Convoy spawns near the south bank and is still within marker visibility (1500 m) after 20 s.
    const combat2 = createCombatState();
    startTrucks(combat2);
    for (let i = 0; i < Math.round(20 / FIXED_DT); i += 1) stepTrucks(combat2, FIXED_DT);
    const bridge = TARGETS_CONFIG.bridgePos;
    const live = combat2.trucks.filter((truck) => truck.active && !truck.destroyed && !truck.escaped);
    expect(live).toHaveLength(TRUCKS_CONFIG.count);
    for (const truck of live) {
      const dist = Math.hypot(truck.pos.x - bridge.x, truck.pos.y + TRUCKS_CONFIG.hitOffsetY - 100, truck.pos.z - bridge.z);
      expect(dist).toBeLessThan(1500);
    }
    // Convoy eventually escapes after its route (no permanent blockage).
    for (let i = 0; i < Math.round(140 / FIXED_DT); i += 1) stepTrucks(combat2, FIXED_DT);
    expect(combat2.trucks.every((truck) => truck.escaped && !truck.active)).toBe(true);
    void countDestroyedBoxcars;
    void stepCombat;
  });
});
