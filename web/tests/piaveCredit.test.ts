import { describe, expect, it } from 'vitest';
import { BOMB_CONFIG, TARGETS_CONFIG } from '../src/combat/config.ts';
import { hasLivePlayerProjectiles, isMissionWinnable } from '../src/combat/ordnance.ts';
import { damagePillar, isBridgeDestroyed, type PillarTargetState } from '../src/combat/targets.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput, type FlightInput } from '../src/core/input.ts';
import { createInitialGameState, type GameState } from '../src/core/state.ts';
import {
  MISSION_ID_PIAVE,
  MISSION_ID_SEGUNDA,
  PIAVE_BRIDGE_OBJECTIVE,
  SEGUNDA_EXIT_OBJECTIVE,
  getMissionDefById,
} from '../src/mission/catalog.ts';
import { reportObjective } from '../src/mission/campaign.ts';
import { getChapter } from '../src/mission/chapter.ts';
import { MISSION_FLOW_CONFIG } from '../src/mission/missionFlow.ts';
import { createMissionSession, type MissionSession } from '../src/mission/session.ts';
import { stateIndex } from '../src/mission/states.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { SAVE_VERSION, type SaveSnapshotV1 } from '../src/save/saveSchema.ts';
import { MemoryStorage } from '../src/save/storage.ts';
import { landAtPiave } from './piaveLandingFixture.ts';

const FIXED_NOW = 1_700_000_000;
const SUFFOLK_SCORE = 9;
const PILLAR_IDS = TARGETS_CONFIG.pillarIds;
type PillarId = (typeof PILLAR_IDS)[number];

const WINNING_PAIRS: ReadonlyArray<[PillarId, PillarId]> = [
  ['pillar_south', 'pillar_center'],
  ['pillar_south', 'pillar_north'],
  ['pillar_center', 'pillar_north'],
];

class RejectNextWriteStorage extends MemoryStorage {
  fail = false;

  override setItem(key: string, value: string): void {
    if (this.fail) throw new Error('Disk write rejected');
    super.setItem(key, value);
  }
}

function makeInput(partial: Partial<FlightInput> = {}): FlightInput {
  return { ...createFlightInput(), ...partial };
}

function makeSession(storage: MemoryStorage = new MemoryStorage()): {
  state: GameState;
  session: MissionSession;
  storage: MemoryStorage;
  mgr: SaveManager;
} {
  const state = createInitialGameState();
  const mgr = new SaveManager(storage, { now: () => FIXED_NOW });
  const session = createMissionSession(state, { saveManager: mgr });
  session.bootToMenu();
  return { state, session, storage, mgr };
}

function suffolkHandoffSnapshot(score = SUFFOLK_SCORE): SaveSnapshotV1 {
  return {
    version: SAVE_VERSION,
    mission_id: MISSION_ID_PIAVE,
    checkpoint_id: 'piave_briefing',
    state: stateIndex('PIAVE_BRIEFING'),
    player: { position: [0, 1.6, -690], rotation: [0, 180, 0], speed: 0, health: 100 },
    objectives: { progress: {}, completed: [] },
    campaign: {
      mission_index: 0,
      pilot_index: 0,
      dead_pilots: [],
      score,
      pilots_lost_this_mission: 0,
    },
    deaths_at_checkpoint: 0,
    flags: {},
    saved_at: FIXED_NOW,
  };
}

function teleportAir(session: MissionSession, x: number, y: number, z: number, rotY = 180): void {
  const p = session.state.player;
  p.pos = { x, y, z };
  p.prevPos = { x, y, z };
  p.altitudeY = y;
  p.rotationDeg = { x: 0, y: rotY, z: 0 };
  p.prevRotationDeg = { x: 0, y: rotY, z: 0 };
  p.isOnGround = false;
  p.takeoffMode = false;
  p.crashGraceTimer = 5;
  p.velocity = { x: 0, y: 0, z: 0 };
  p.speed = 60;
  p.throttle = 0.8;
}

function stepFor(session: MissionSession, seconds: number, input: FlightInput = makeInput()): void {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i += 1) session.step(FIXED_DT, input);
}

function pillarById(session: MissionSession, id: PillarId): PillarTargetState {
  const pillar = session.combat.pillars.find((p) => p.id === id);
  if (!pillar) throw new Error(`Missing pillar ${id}`);
  return pillar;
}

function launchFromSuffolkToAttack(storage: MemoryStorage = new MemoryStorage(), score = SUFFOLK_SCORE) {
  const ctx = makeSession(storage);
  expect(ctx.mgr.saveSnapshot(suffolkHandoffSnapshot(score))).toBe(true);
  ctx.session.bootToMenu();
  expect(ctx.session.continueFromMenu()).toBe(true);
  ctx.session.launchMission();
  ctx.state.mission.invincible = true;

  teleportAir(ctx.session, 0, 40, 600, 180);
  stepFor(ctx.session, 0.1);
  teleportAir(ctx.session, 0, 100, 975.778, 180);
  stepFor(ctx.session, 0.1);
  teleportAir(ctx.session, 0, 100, 1600, 180);
  stepFor(ctx.session, 0.1);
  teleportAir(ctx.session, 80, 120, TARGETS_CONFIG.bridgePos.z - MISSION_FLOW_CONFIG.suppressGateRadius, 180);
  ctx.session.step(FIXED_DT, makeInput());
  teleportAir(ctx.session, 80, 120, TARGETS_CONFIG.bridgePos.z - MISSION_FLOW_CONFIG.attackCommitRadius, 180);
  ctx.session.step(FIXED_DT, makeInput());
  expect(ctx.session.flow.state).toBe('ATTACK_TARGET');
  expect(ctx.state.mission.score).toBe(score);
  return ctx;
}

function finishBridgeAndLand(session: MissionSession): void {
  expect(session.flow.state).toBe('GERMAN_RESPONSE');
  for (let i = 0; i < Math.round(9.5 / FIXED_DT) && session.flow.state === 'GERMAN_RESPONSE'; i += 1) {
    teleportAir(session, 80, 150, 3000, 0);
    session.step(FIXED_DT, makeInput());
  }
  expect(session.flow.state).toBe('EGRESS');
  teleportAir(session, 80, 150, MISSION_FLOW_CONFIG.egressExitZ - 20, 0);
  session.step(FIXED_DT, makeInput());
  expect(session.flow.state).toBe('RETURN_TO_BASE');
  landAtPiave(session);
  expect(session.flow.state).toBe('DEBRIEFING');
}

describe('Piave two-pillar campaign credit', () => {
  it('keeps catalog objective id/target v1-compatible with two-pillar wording', () => {
    const def = getMissionDefById(MISSION_ID_PIAVE)!;
    expect(def.objectives).toEqual([
      {
        id: PIAVE_BRIDGE_OBJECTIVE,
        label: 'Destruir 2 pilares da ponte',
        type: 'bridge_pillar',
        target: 1,
      },
    ]);
  });

  it.each(WINNING_PAIRS)('awards exactly one campaign point for %s + %s and no extra for the third pillar', (first, second) => {
    const { state, session, mgr } = launchFromSuffolkToAttack();
    const third = PILLAR_IDS.find((id) => id !== first && id !== second)!;

    expect(damagePillar(session.combat, pillarById(session, first), TARGETS_CONFIG.pillarHealth, 'bomb')).toBe(true);
    session.step(FIXED_DT, makeInput());
    expect(isBridgeDestroyed(session.combat)).toBe(false);
    expect(state.mission.score).toBe(SUFFOLK_SCORE);
    expect(state.mission.objectives).toEqual({ progress: { [PIAVE_BRIDGE_OBJECTIVE]: 0 }, completed: [] });

    expect(damagePillar(session.combat, pillarById(session, second), TARGETS_CONFIG.pillarHealth, 'bomb')).toBe(true);
    session.step(FIXED_DT, makeInput());
    expect(isBridgeDestroyed(session.combat)).toBe(true);
    expect(session.flow.state).toBe('GERMAN_RESPONSE');
    expect(state.mission.score).toBe(SUFFOLK_SCORE + 1);
    expect(state.mission.objectives).toEqual({
      progress: { [PIAVE_BRIDGE_OBJECTIVE]: 1 },
      completed: [PIAVE_BRIDGE_OBJECTIVE],
    });
    expect(mgr.loadSave()).toMatchObject({
      campaign: { score: SUFFOLK_SCORE + 1 },
      objectives: { progress: { [PIAVE_BRIDGE_OBJECTIVE]: 1 }, completed: [PIAVE_BRIDGE_OBJECTIVE] },
    });

    expect(damagePillar(session.combat, pillarById(session, third), TARGETS_CONFIG.pillarHealth, 'gun')).toBe(true);
    stepFor(session, 0.2);
    expect(state.mission.score).toBe(SUFFOLK_SCORE + 1);
    expect(state.mission.objectives).toEqual({
      progress: { [PIAVE_BRIDGE_OBJECTIVE]: 1 },
      completed: [PIAVE_BRIDGE_OBJECTIVE],
    });
  });

  it.each(PILLAR_IDS)('awards zero points when only %s is destroyed', (onlyPillar) => {
    const { state, session, mgr } = launchFromSuffolkToAttack();
    expect(damagePillar(session.combat, pillarById(session, onlyPillar), TARGETS_CONFIG.pillarHealth, 'bomb')).toBe(true);
    stepFor(session, 0.3);

    expect(isBridgeDestroyed(session.combat)).toBe(false);
    expect(state.mission.score).toBe(SUFFOLK_SCORE);
    expect(state.mission.objectives).toEqual({ progress: { [PIAVE_BRIDGE_OBJECTIVE]: 0 }, completed: [] });
    expect(mgr.loadSave()).toMatchObject({
      campaign: { score: SUFFOLK_SCORE },
      objectives: { progress: { [PIAVE_BRIDGE_OBJECTIVE]: 0 }, completed: [] },
      progress: { destroyed: { pillars: [onlyPillar] } },
    });
  });

  it('awards one point once for simultaneous three-pillar destruction and repeated damage/report events', () => {
    const { state, session } = launchFromSuffolkToAttack();
    for (const id of PILLAR_IDS) {
      expect(damagePillar(session.combat, pillarById(session, id), TARGETS_CONFIG.pillarHealth, 'bomb')).toBe(true);
    }
    session.step(FIXED_DT, makeInput());
    expect(state.mission.score).toBe(SUFFOLK_SCORE + 1);
    expect(state.mission.objectives.completed).toEqual([PIAVE_BRIDGE_OBJECTIVE]);

    for (const id of PILLAR_IDS) {
      expect(damagePillar(session.combat, pillarById(session, id), TARGETS_CONFIG.pillarHealth, 'bomb')).toBe(false);
    }
    expect(reportObjective(state, 'bridge_pillar')).toBe(false);
    stepFor(session, 0.25);
    expect(state.mission.score).toBe(SUFFOLK_SCORE + 1);
    expect(state.mission.objectives.progress[PIAVE_BRIDGE_OBJECTIVE]).toBe(1);
  });

  it('credits one point when the second pillar falls to gunfire after bombs are gone', () => {
    const { state, session } = launchFromSuffolkToAttack();
    const south = pillarById(session, 'pillar_south');
    const center = pillarById(session, 'pillar_center');

    expect(damagePillar(session.combat, south, TARGETS_CONFIG.pillarHealth, 'bomb')).toBe(true);
    session.combat.bombsRemaining = 0;
    session.step(FIXED_DT, makeInput());
    expect(state.mission.score).toBe(SUFFOLK_SCORE);
    expect(isMissionWinnable(session.combat, state.player)).toBe(true);

    for (let i = 0; i < 180 && !center.destroyed; i += 1) {
      teleportAir(session, center.pos.x, center.pos.y, center.pos.z - 140, 180);
      session.step(FIXED_DT, makeInput({ fire: true }));
    }

    expect(center.destroyed).toBe(true);
    expect(center.destroyedBy).toBe('gun');
    expect(isBridgeDestroyed(session.combat)).toBe(true);
    expect(session.flow.state).toBe('GERMAN_RESPONSE');
    expect(state.mission.score).toBe(SUFFOLK_SCORE + 1);
    expect(state.mission.objectives.completed).toEqual([PIAVE_BRIDGE_OBJECTIVE]);
    expect(state.player.ammo).toBeLessThan(state.player.maxAmmo);
  });

  it('waits for a live bomb to resolve before credit or out_of_ordnance rewind', () => {
    const hitRun = launchFromSuffolkToAttack();
    damagePillar(hitRun.session.combat, pillarById(hitRun.session, 'pillar_south'), TARGETS_CONFIG.pillarHealth, 'bomb');
    hitRun.session.step(FIXED_DT, makeInput());
    const savedBeforeEmpty = hitRun.storage.dump();

    const center = pillarById(hitRun.session, 'pillar_center');
    hitRun.state.player.ammo = 0;
    hitRun.session.combat.bombsRemaining = 0;
    const hitBomb = hitRun.session.combat.bombs.items[0]!;
    hitBomb.active = true;
    hitBomb.pos = { x: center.pos.x, y: TARGETS_CONFIG.deckHitY + 12, z: center.pos.z };
    hitBomb.prevPos = { ...hitBomb.pos };
    hitBomb.vel = { x: 0, y: -40, z: 0 };
    hitBomb.ttl = BOMB_CONFIG.ttlSec;

    hitRun.session.step(FIXED_DT, makeInput());
    expect(hitRun.state.mission.screen).toBe('mission');
    expect(hasLivePlayerProjectiles(hitRun.session.combat)).toBe(true);
    expect(hitRun.state.mission.score).toBe(SUFFOLK_SCORE);
    expect(hitRun.storage.dump()).toEqual(savedBeforeEmpty);

    for (let i = 0; i < 60 && !center.destroyed; i += 1) {
      hitRun.session.step(FIXED_DT, makeInput());
    }
    expect(center.destroyed).toBe(true);
    expect(hitRun.state.mission.screen).toBe('mission');
    expect(hitRun.session.flow.state).toBe('GERMAN_RESPONSE');
    expect(hitRun.state.mission.score).toBe(SUFFOLK_SCORE + 1);

    const missRun = launchFromSuffolkToAttack();
    const viableBeforeNorth = missRun.storage.dump();
    const north = pillarById(missRun.session, 'pillar_north');
    damagePillar(missRun.session.combat, north, TARGETS_CONFIG.pillarHealth, 'bomb');
    missRun.state.player.ammo = 0;
    missRun.session.combat.bombsRemaining = 0;
    const missBomb = missRun.session.combat.bombs.items[0]!;
    missBomb.active = true;
    missBomb.pos = { x: -400, y: 80, z: 1200 };
    missBomb.prevPos = { ...missBomb.pos };
    missBomb.vel = { x: 0, y: 0, z: 0 };
    missBomb.ttl = 0.05;

    missRun.session.step(FIXED_DT, makeInput());
    expect(missRun.state.mission.screen).toBe('mission');
    expect(missRun.state.mission.score).toBe(SUFFOLK_SCORE);
    expect(missRun.storage.dump()).toEqual(viableBeforeNorth);

    for (let i = 0; i < 30 && missRun.state.mission.screen === 'mission'; i += 1) {
      missRun.session.step(FIXED_DT, makeInput());
    }
    expect(missRun.state.mission.screen).toBe('out_of_ordnance');
    expect(missRun.state.mission.score).toBe(SUFFOLK_SCORE);
    expect(missRun.storage.dump()).toEqual(viableBeforeNorth);

    expect(missRun.session.returnToCheckpointFromOutOfOrdnance()).toBe(true);
    expect(missRun.state.mission.screen).toBe('mission');
    expect(missRun.state.mission.score).toBe(SUFFOLK_SCORE);
    expect(pillarById(missRun.session, 'pillar_north').destroyed).toBe(false);
    expect(isMissionWinnable(missRun.session.combat, missRun.state.player)).toBe(true);
  });

  it('preserves score across retries and rewinds unsaved credit if the bridge save fails', () => {
    const storage = new RejectNextWriteStorage();
    const { state, session, mgr } = launchFromSuffolkToAttack(storage);
    damagePillar(session.combat, pillarById(session, 'pillar_south'), TARGETS_CONFIG.pillarHealth, 'bomb');
    session.step(FIXED_DT, makeInput());
    expect(mgr.loadSave()!.progress!.destroyed.pillars).toEqual(['pillar_south']);

    storage.fail = true;
    damagePillar(session.combat, pillarById(session, 'pillar_center'), TARGETS_CONFIG.pillarHealth, 'bomb');
    session.step(FIXED_DT, makeInput());
    expect(state.mission.score).toBe(SUFFOLK_SCORE + 1);
    expect(state.save.lastWriteOk).toBe(false);

    storage.fail = false;
    session.killPlayer();
    expect(mgr.loadSave()).toMatchObject({
      campaign: { score: SUFFOLK_SCORE },
      objectives: { progress: { [PIAVE_BRIDGE_OBJECTIVE]: 0 }, completed: [] },
      deaths_at_checkpoint: 1,
    });
    for (let i = 0; i < 200 && state.player.isDead; i += 1) session.step(FIXED_DT, makeInput());

    expect(state.mission.score).toBe(SUFFOLK_SCORE);
    expect(state.mission.objectives.completed).toEqual([]);
    expect(pillarById(session, 'pillar_south').destroyed).toBe(true);
    expect(pillarById(session, 'pillar_center').destroyed).toBe(false);

    damagePillar(session.combat, pillarById(session, 'pillar_center'), TARGETS_CONFIG.pillarHealth, 'bomb');
    session.step(FIXED_DT, makeInput());
    expect(state.mission.score).toBe(SUFFOLK_SCORE + 1);

    expect(session.pause()).toBe(true);
    expect(session.restartCheckpointFromPause()).toBe(true);
    stepFor(session, 0.2);
    expect(state.mission.score).toBe(SUFFOLK_SCORE + 1);
    expect(state.mission.objectives.completed).toEqual([PIAVE_BRIDGE_OBJECTIVE]);
  });

  it('preserves legacy saves without duplicating north-only credit and credits uncredited two-pillar saves once', () => {
    const legacyNorthStorage = new MemoryStorage();
    const legacyNorthMgr = new SaveManager(legacyNorthStorage, { now: () => FIXED_NOW });
    const legacyNorth: SaveSnapshotV1 = {
      version: SAVE_VERSION,
      mission_id: MISSION_ID_PIAVE,
      checkpoint_id: 'target_run',
      state: stateIndex('TARGET_RUN'),
      player: { position: [80, 140, 1550], rotation: [0, 180, 0], speed: 64, health: 100 },
      objectives: { progress: { [PIAVE_BRIDGE_OBJECTIVE]: 1 }, completed: [PIAVE_BRIDGE_OBJECTIVE] },
      campaign: { mission_index: 0, pilot_index: 0, dead_pilots: [], score: SUFFOLK_SCORE + 1, pilots_lost_this_mission: 0 },
      deaths_at_checkpoint: 0,
      flags: {},
      saved_at: FIXED_NOW,
      progress: {
        phase: 'ATTACK_TARGET',
        destroyed: { pillars: ['pillar_north'], flaks: [], train: [], trucks: [], fighter: false },
        train_started: true,
      },
    };
    expect(legacyNorthMgr.saveSnapshot(legacyNorth)).toBe(true);
    const northRun = makeSession(legacyNorthStorage);
    expect(northRun.session.continueFromMenu()).toBe(true);
    northRun.session.launchMission();
    northRun.state.mission.invincible = true;
    damagePillar(northRun.session.combat, pillarById(northRun.session, 'pillar_south'), TARGETS_CONFIG.pillarHealth, 'bomb');
    northRun.session.step(FIXED_DT, makeInput());
    expect(northRun.session.flow.state).toBe('GERMAN_RESPONSE');
    expect(northRun.state.mission.score).toBe(SUFFOLK_SCORE + 1);

    const legacyResponseStorage = new MemoryStorage();
    const legacyResponseMgr = new SaveManager(legacyResponseStorage, { now: () => FIXED_NOW });
    const legacyResponse: SaveSnapshotV1 = {
      ...legacyNorth,
      objectives: { progress: { [PIAVE_BRIDGE_OBJECTIVE]: 0 }, completed: [] },
      campaign: { ...legacyNorth.campaign, score: SUFFOLK_SCORE },
      progress: {
        phase: 'GERMAN_RESPONSE',
        destroyed: { pillars: ['pillar_center', 'pillar_south'], flaks: [], train: [], trucks: [], fighter: false },
        train_started: true,
      },
    };
    expect(legacyResponseMgr.saveSnapshot(legacyResponse)).toBe(true);
    const responseRun = makeSession(legacyResponseStorage);
    expect(responseRun.session.continueFromMenu()).toBe(true);
    responseRun.session.launchMission();
    responseRun.state.mission.invincible = true;
    responseRun.session.step(FIXED_DT, makeInput());
    expect(responseRun.state.mission.score).toBe(SUFFOLK_SCORE + 1);
    expect(responseRun.mgr.loadSave()).toMatchObject({
      campaign: { score: SUFFOLK_SCORE + 1 },
      objectives: { progress: { [PIAVE_BRIDGE_OBJECTIVE]: 1 }, completed: [PIAVE_BRIDGE_OBJECTIVE] },
    });
    responseRun.session.killPlayer();
    for (let i = 0; i < 200 && responseRun.state.player.isDead; i += 1) responseRun.session.step(FIXED_DT, makeInput());
    responseRun.session.step(FIXED_DT, makeInput());
    expect(responseRun.state.mission.score).toBe(SUFFOLK_SCORE + 1);

    const legacyReturnStorage = new MemoryStorage();
    const legacyReturnMgr = new SaveManager(legacyReturnStorage, { now: () => FIXED_NOW });
    const legacyReturn: SaveSnapshotV1 = {
      ...legacyResponse,
      progress: {
        phase: 'RETURN_TO_BASE',
        destroyed: { pillars: ['pillar_center', 'pillar_south'], flaks: [], train: [], trucks: [], fighter: false },
        train_started: true,
      },
    };
    expect(legacyReturnMgr.saveSnapshot(legacyReturn)).toBe(true);
    const returnRun = makeSession(legacyReturnStorage);
    expect(returnRun.session.continueFromMenu()).toBe(true);
    expect(returnRun.session.flow.state).toBe('RETURN_TO_BASE');
    landAtPiave(returnRun.session);
    expect(returnRun.state.mission.screen).toBe('debrief');
    expect(returnRun.state.mission.score).toBe(SUFFOLK_SCORE + 1);
    expect(returnRun.session.getDebrief()!.score).toBe(SUFFOLK_SCORE + 1);
    expect(returnRun.mgr.loadSave()).toMatchObject({
      campaign: { completed: true, score: SUFFOLK_SCORE + 1 },
      objectives: { progress: { [PIAVE_BRIDGE_OBJECTIVE]: 1 }, completed: [PIAVE_BRIDGE_OBJECTIVE] },
    });
  });

  it('carries the earned point across reload and into December via Debrief advance and Menu Continue, while isolating replay', () => {
    const first = launchFromSuffolkToAttack();
    damagePillar(first.session.combat, pillarById(first.session, 'pillar_south'), TARGETS_CONFIG.pillarHealth, 'bomb');
    damagePillar(first.session.combat, pillarById(first.session, 'pillar_center'), TARGETS_CONFIG.pillarHealth, 'bomb');
    first.session.step(FIXED_DT, makeInput());
    expect(first.state.mission.score).toBe(SUFFOLK_SCORE + 1);

    const midStorage = new MemoryStorage();
    midStorage.restore(first.storage.dump());
    const reloaded = makeSession(midStorage);
    expect(reloaded.session.continueFromMenu()).toBe(true);
    reloaded.session.launchMission();
    reloaded.state.mission.invincible = true;
    expect(reloaded.state.mission.score).toBe(SUFFOLK_SCORE + 1);

    finishBridgeAndLand(reloaded.session);
    expect(reloaded.state.mission.screen).toBe('debrief');
    expect(reloaded.session.getDebrief()!.score).toBe(SUFFOLK_SCORE + 1);
    const completedBytes = midStorage.dump();

    expect(reloaded.session.advanceFromPiaveDebrief()).toBe(true);
    expect(getChapter(reloaded.state)).toBe(MISSION_ID_SEGUNDA);
    expect(reloaded.state.mission.score).toBe(SUFFOLK_SCORE + 1);
    expect(reloaded.mgr.loadSave()).toMatchObject({
      mission_id: MISSION_ID_SEGUNDA,
      checkpoint_id: 'segunda_takeoff',
      objectives: { progress: { [SEGUNDA_EXIT_OBJECTIVE]: 0 }, completed: [] },
      campaign: { mission_index: 0, score: SUFFOLK_SCORE + 1, pilots_lost_this_mission: 0 },
    });

    const menuStorage = new MemoryStorage();
    menuStorage.restore(completedBytes);
    const viaMenu = makeSession(menuStorage);
    expect(viaMenu.session.continueFromMenu()).toBe(true);
    expect(getChapter(viaMenu.state)).toBe(MISSION_ID_SEGUNDA);
    expect(viaMenu.state.mission.score).toBe(SUFFOLK_SCORE + 1);
    expect(viaMenu.mgr.loadSave()).toMatchObject({
      mission_id: MISSION_ID_SEGUNDA,
      checkpoint_id: 'segunda_takeoff',
      campaign: { score: SUFFOLK_SCORE + 1 },
    });

    const replayStorage = new MemoryStorage();
    replayStorage.restore(completedBytes);
    const replay = makeSession(replayStorage);
    expect(replay.session.startChapterReplay(MISSION_ID_PIAVE)).toBe(true);
    replay.session.launchMission();
    replay.state.mission.invincible = true;
    expect(replay.session.jumpToCheckpoint('target_run')).toBe(true);
    damagePillar(replay.session.combat, pillarById(replay.session, 'pillar_north'), TARGETS_CONFIG.pillarHealth, 'bomb');
    replay.session.step(FIXED_DT, makeInput());
    expect(replay.state.mission.score).toBe(0);
    damagePillar(replay.session.combat, pillarById(replay.session, 'pillar_center'), TARGETS_CONFIG.pillarHealth, 'bomb');
    replay.session.step(FIXED_DT, makeInput());
    expect(replay.state.mission.score).toBe(1);
    finishBridgeAndLand(replay.session);
    expect(replay.session.getDebrief()!.score).toBe(1);
    expect(replay.session.advanceFromPiaveDebrief()).toBe(false);
    expect(replayStorage.dump()).toEqual(completedBytes);
  });

  it('unwinds legacy north-only credit on out_of_ordnance restart and syncs reverse disk/live mismatch', () => {
    const legacyNorth: SaveSnapshotV1 = {
      version: SAVE_VERSION,
      mission_id: MISSION_ID_PIAVE,
      checkpoint_id: 'target_run',
      state: stateIndex('TARGET_RUN'),
      player: { position: [80, 140, 1550], rotation: [0, 180, 0], speed: 64, health: 100 },
      objectives: { progress: { [PIAVE_BRIDGE_OBJECTIVE]: 1 }, completed: [PIAVE_BRIDGE_OBJECTIVE] },
      campaign: { mission_index: 0, pilot_index: 0, dead_pilots: [], score: SUFFOLK_SCORE + 1, pilots_lost_this_mission: 0 },
      deaths_at_checkpoint: 0,
      flags: {},
      saved_at: FIXED_NOW,
      progress: {
        phase: 'ATTACK_TARGET',
        destroyed: { pillars: ['pillar_north'], flaks: [], train: [], trucks: [], fighter: false },
        train_started: true,
      },
    };

    const storage = new MemoryStorage();
    const mgr = new SaveManager(storage, { now: () => FIXED_NOW });
    expect(mgr.saveSnapshot(legacyNorth)).toBe(true);
    const run = makeSession(storage);
    expect(run.session.continueFromMenu()).toBe(true);
    run.session.launchMission();
    run.state.mission.invincible = true;

    run.state.player.ammo = 0;
    run.session.combat.bombsRemaining = 0;
    run.session.step(FIXED_DT, makeInput());
    expect(run.state.mission.screen).toBe('out_of_ordnance');

    expect(run.session.restartMissionFromOutOfOrdnance()).toBe(true);
    expect(run.session.flow.state).toBe('TAKEOFF');
    expect(run.state.mission.score).toBe(SUFFOLK_SCORE);
    expect(run.state.mission.objectives).toEqual({ progress: { [PIAVE_BRIDGE_OBJECTIVE]: 0 }, completed: [] });
    expect(run.mgr.loadSave()).toMatchObject({
      checkpoint_id: 'takeoff',
      campaign: { score: SUFFOLK_SCORE },
      objectives: { progress: { [PIAVE_BRIDGE_OBJECTIVE]: 0 }, completed: [] },
    });

    teleportAir(run.session, 0, 40, 600, 180);
    stepFor(run.session, 0.1);
    teleportAir(run.session, 0, 100, 975.778, 180);
    stepFor(run.session, 0.1);
    teleportAir(run.session, 0, 100, 1600, 180);
    stepFor(run.session, 0.1);
    teleportAir(run.session, 80, 120, TARGETS_CONFIG.bridgePos.z - MISSION_FLOW_CONFIG.suppressGateRadius, 180);
    run.session.step(FIXED_DT, makeInput());
    teleportAir(run.session, 80, 120, TARGETS_CONFIG.bridgePos.z - MISSION_FLOW_CONFIG.attackCommitRadius, 180);
    run.session.step(FIXED_DT, makeInput());
    damagePillar(run.session.combat, pillarById(run.session, 'pillar_south'), TARGETS_CONFIG.pillarHealth, 'bomb');
    damagePillar(run.session.combat, pillarById(run.session, 'pillar_center'), TARGETS_CONFIG.pillarHealth, 'bomb');
    run.session.step(FIXED_DT, makeInput());
    expect(run.state.mission.score).toBe(SUFFOLK_SCORE + 1);
    finishBridgeAndLand(run.session);
    expect(run.session.advanceFromPiaveDebrief()).toBe(true);
    expect(run.state.mission.score).toBe(SUFFOLK_SCORE + 1);
    expect(run.mgr.loadSave()).toMatchObject({
      mission_id: MISSION_ID_SEGUNDA,
      campaign: { score: SUFFOLK_SCORE + 1 },
    });

    const failStorage = new RejectNextWriteStorage();
    const failMgr = new SaveManager(failStorage, { now: () => FIXED_NOW });
    expect(failMgr.saveSnapshot(legacyNorth)).toBe(true);
    const reverse = makeSession(failStorage);
    expect(reverse.session.continueFromMenu()).toBe(true);
    reverse.session.launchMission();
    reverse.state.mission.invincible = true;
    reverse.state.player.ammo = 0;
    reverse.session.combat.bombsRemaining = 0;
    reverse.session.step(FIXED_DT, makeInput());
    expect(reverse.state.mission.screen).toBe('out_of_ordnance');

    failStorage.fail = true;
    expect(reverse.session.restartMissionFromOutOfOrdnance()).toBe(true);
    expect(reverse.state.mission.score).toBe(SUFFOLK_SCORE);
    expect(reverse.state.mission.objectives.completed).toEqual([]);

    failStorage.fail = false;
    reverse.session.killPlayer();
    expect(reverse.mgr.loadSave()).toMatchObject({
      checkpoint_id: 'target_run',
      campaign: { score: SUFFOLK_SCORE + 1 },
      objectives: { completed: [PIAVE_BRIDGE_OBJECTIVE] },
      deaths_at_checkpoint: 1,
    });
    for (let i = 0; i < 200 && reverse.state.player.isDead; i += 1) reverse.session.step(FIXED_DT, makeInput());
    expect(reverse.state.mission.score).toBe(SUFFOLK_SCORE + 1);
    expect(reverse.state.mission.objectives.completed).toEqual([PIAVE_BRIDGE_OBJECTIVE]);
    damagePillar(reverse.session.combat, pillarById(reverse.session, 'pillar_south'), TARGETS_CONFIG.pillarHealth, 'bomb');
    reverse.session.step(FIXED_DT, makeInput());
    expect(reverse.session.flow.state).toBe('GERMAN_RESPONSE');
    expect(reverse.state.mission.score).toBe(SUFFOLK_SCORE + 1);
  });

  it('unwinds unsaved bridge credit on death fallback after failed initial Piave writes and preserves Suffolk score', () => {
    const storage = new RejectNextWriteStorage();
    const ctx = makeSession(storage);
    const handoff: SaveSnapshotV1 = {
      ...suffolkHandoffSnapshot(SUFFOLK_SCORE),
      objectives: {
        progress: { suffolk_takeoff: 1, suffolk_rings: 4, suffolk_gunnery: 3, suffolk_bomb: 1, suffolk_clearance: 1 },
        completed: ['suffolk_takeoff', 'suffolk_rings', 'suffolk_gunnery', 'suffolk_bomb', 'suffolk_clearance'],
      },
    };
    expect(ctx.mgr.saveSnapshot(handoff)).toBe(true);
    ctx.session.bootToMenu();
    expect(ctx.session.continueFromMenu()).toBe(true);

    storage.fail = true;
    ctx.session.launchMission();
    expect(ctx.state.mission.score).toBe(SUFFOLK_SCORE);
    ctx.state.mission.invincible = true;

    teleportAir(ctx.session, 0, 40, 600, 180);
    stepFor(ctx.session, 0.1);
    teleportAir(ctx.session, 0, 100, 975.778, 180);
    stepFor(ctx.session, 0.1);
    teleportAir(ctx.session, 0, 100, 1600, 180);
    stepFor(ctx.session, 0.1);
    teleportAir(ctx.session, 80, 120, TARGETS_CONFIG.bridgePos.z - MISSION_FLOW_CONFIG.suppressGateRadius, 180);
    ctx.session.step(FIXED_DT, makeInput());
    teleportAir(ctx.session, 80, 120, TARGETS_CONFIG.bridgePos.z - MISSION_FLOW_CONFIG.attackCommitRadius, 180);
    ctx.session.step(FIXED_DT, makeInput());

    damagePillar(ctx.session.combat, pillarById(ctx.session, 'pillar_south'), TARGETS_CONFIG.pillarHealth, 'bomb');
    damagePillar(ctx.session.combat, pillarById(ctx.session, 'pillar_center'), TARGETS_CONFIG.pillarHealth, 'bomb');
    ctx.session.step(FIXED_DT, makeInput());
    expect(ctx.state.mission.score).toBe(SUFFOLK_SCORE + 1);
    expect(ctx.state.save.lastWriteOk).toBe(false);

    storage.fail = false;
    ctx.session.killPlayer();
    expect(ctx.mgr.loadSave()).toMatchObject({
      checkpoint_id: 'piave_briefing',
      campaign: { score: SUFFOLK_SCORE },
    });
    for (let i = 0; i < 200 && ctx.state.player.isDead; i += 1) ctx.session.step(FIXED_DT, makeInput());

    expect(ctx.session.flow.state).toBe('TAKEOFF');
    expect(ctx.state.mission.score).toBe(SUFFOLK_SCORE);
    expect(ctx.state.mission.objectives).toEqual({ progress: { [PIAVE_BRIDGE_OBJECTIVE]: 0 }, completed: [] });
    expect(ctx.mgr.loadSave()).toMatchObject({
      checkpoint_id: 'takeoff',
      campaign: { score: SUFFOLK_SCORE },
      objectives: { progress: { [PIAVE_BRIDGE_OBJECTIVE]: 0 }, completed: [] },
    });

    teleportAir(ctx.session, 0, 40, 600, 180);
    stepFor(ctx.session, 0.1);
    teleportAir(ctx.session, 0, 100, 975.778, 180);
    stepFor(ctx.session, 0.1);
    teleportAir(ctx.session, 0, 100, 1600, 180);
    stepFor(ctx.session, 0.1);
    teleportAir(ctx.session, 80, 120, TARGETS_CONFIG.bridgePos.z - MISSION_FLOW_CONFIG.suppressGateRadius, 180);
    ctx.session.step(FIXED_DT, makeInput());
    teleportAir(ctx.session, 80, 120, TARGETS_CONFIG.bridgePos.z - MISSION_FLOW_CONFIG.attackCommitRadius, 180);
    ctx.session.step(FIXED_DT, makeInput());
    damagePillar(ctx.session.combat, pillarById(ctx.session, 'pillar_south'), TARGETS_CONFIG.pillarHealth, 'bomb');
    damagePillar(ctx.session.combat, pillarById(ctx.session, 'pillar_north'), TARGETS_CONFIG.pillarHealth, 'bomb');
    ctx.session.step(FIXED_DT, makeInput());
    expect(ctx.state.mission.score).toBe(SUFFOLK_SCORE + 1);

    const freshStorage = new RejectNextWriteStorage();
    const fresh = makeSession(freshStorage);
    fresh.session.newGame(MISSION_ID_PIAVE);
    freshStorage.fail = true;
    fresh.session.launchMission();
    fresh.state.mission.invincible = true;
    teleportAir(fresh.session, 0, 40, 600, 180);
    stepFor(fresh.session, 0.1);
    teleportAir(fresh.session, 0, 100, 975.778, 180);
    stepFor(fresh.session, 0.1);
    teleportAir(fresh.session, 0, 100, 1600, 180);
    stepFor(fresh.session, 0.1);
    teleportAir(fresh.session, 80, 120, TARGETS_CONFIG.bridgePos.z - MISSION_FLOW_CONFIG.suppressGateRadius, 180);
    fresh.session.step(FIXED_DT, makeInput());
    teleportAir(fresh.session, 80, 120, TARGETS_CONFIG.bridgePos.z - MISSION_FLOW_CONFIG.attackCommitRadius, 180);
    fresh.session.step(FIXED_DT, makeInput());
    damagePillar(fresh.session.combat, pillarById(fresh.session, 'pillar_south'), TARGETS_CONFIG.pillarHealth, 'bomb');
    damagePillar(fresh.session.combat, pillarById(fresh.session, 'pillar_center'), TARGETS_CONFIG.pillarHealth, 'bomb');
    fresh.session.step(FIXED_DT, makeInput());
    expect(fresh.state.mission.score).toBe(1);
    expect(fresh.mgr.loadSave()).toBeNull();

    freshStorage.fail = false;
    fresh.session.killPlayer();
    for (let i = 0; i < 200 && fresh.state.player.isDead; i += 1) fresh.session.step(FIXED_DT, makeInput());
    expect(fresh.session.flow.state).toBe('TAKEOFF');
    expect(fresh.state.mission.score).toBe(0);
    expect(fresh.state.mission.objectives.completed).toEqual([]);
    expect(fresh.mgr.loadSave()).toMatchObject({
      checkpoint_id: 'takeoff',
      campaign: { score: 0 },
      objectives: { completed: [] },
    });
  });

  it('unwinds unwinnable legacy checkpoint fallback once across takeoff death, pause restart and reload, plus null-checkpoint ordnance fallback', () => {
    const storage = new MemoryStorage();
    const mgr = new SaveManager(storage, { now: () => FIXED_NOW });
    const unwinnableLegacy: SaveSnapshotV1 = {
      version: SAVE_VERSION,
      mission_id: MISSION_ID_PIAVE,
      checkpoint_id: 'target_run',
      state: stateIndex('TARGET_RUN'),
      player: { position: [80, 140, 1550], rotation: [0, 180, 0], speed: 64, health: 100 },
      objectives: { progress: { [PIAVE_BRIDGE_OBJECTIVE]: 1 }, completed: [PIAVE_BRIDGE_OBJECTIVE] },
      campaign: { mission_index: 0, pilot_index: 0, dead_pilots: [], score: SUFFOLK_SCORE + 1, pilots_lost_this_mission: 0 },
      deaths_at_checkpoint: 0,
      flags: { loadout: { ammo: 0, bombs: 0, health: [TARGETS_CONFIG.pillarHealth, TARGETS_CONFIG.pillarHealth, 0] } },
      saved_at: FIXED_NOW,
      progress: {
        phase: 'ATTACK_TARGET',
        destroyed: { pillars: ['pillar_north'], flaks: [], train: [], trucks: [], fighter: false },
        train_started: true,
      },
    };
    expect(mgr.saveSnapshot(unwinnableLegacy)).toBe(true);

    const run = makeSession(storage);
    expect(run.session.continueFromMenu()).toBe(true);
    run.session.launchMission();
    expect(run.session.flow.state).toBe('TAKEOFF');
    expect(run.state.mission.score).toBe(SUFFOLK_SCORE);
    expect(run.state.mission.objectives).toEqual({ progress: { [PIAVE_BRIDGE_OBJECTIVE]: 0 }, completed: [] });

    run.session.killPlayer();
    expect(run.mgr.loadSave()).toMatchObject({
      campaign: { score: SUFFOLK_SCORE + 1 },
      objectives: { completed: [PIAVE_BRIDGE_OBJECTIVE] },
      deaths_at_checkpoint: 1,
    });
    for (let i = 0; i < 200 && run.state.player.isDead; i += 1) run.session.step(FIXED_DT, makeInput());
    expect(run.session.flow.state).toBe('TAKEOFF');
    expect(run.state.mission.score).toBe(SUFFOLK_SCORE);
    expect(run.state.mission.objectives.completed).toEqual([]);

    expect(run.session.pause()).toBe(true);
    expect(run.session.restartCheckpointFromPause()).toBe(true);
    expect(run.session.flow.state).toBe('TAKEOFF');
    expect(run.state.mission.score).toBe(SUFFOLK_SCORE);
    expect(run.state.mission.objectives.completed).toEqual([]);

    const reloadedStorage = new MemoryStorage();
    reloadedStorage.restore(storage.dump());
    const reloaded = makeSession(reloadedStorage);
    expect(reloaded.session.continueFromMenu()).toBe(true);
    reloaded.session.launchMission();
    reloaded.state.mission.invincible = true;
    expect(reloaded.session.flow.state).toBe('TAKEOFF');
    expect(reloaded.state.mission.score).toBe(SUFFOLK_SCORE);
    expect(reloaded.state.mission.objectives.completed).toEqual([]);

    teleportAir(reloaded.session, 0, 40, 600, 180);
    stepFor(reloaded.session, 0.1);
    teleportAir(reloaded.session, 0, 100, 975.778, 180);
    stepFor(reloaded.session, 0.1);
    teleportAir(reloaded.session, 0, 100, 1600, 180);
    stepFor(reloaded.session, 0.1);
    teleportAir(reloaded.session, 80, 120, TARGETS_CONFIG.bridgePos.z - MISSION_FLOW_CONFIG.suppressGateRadius, 180);
    reloaded.session.step(FIXED_DT, makeInput());
    teleportAir(reloaded.session, 80, 120, TARGETS_CONFIG.bridgePos.z - MISSION_FLOW_CONFIG.attackCommitRadius, 180);
    reloaded.session.step(FIXED_DT, makeInput());
    damagePillar(reloaded.session.combat, pillarById(reloaded.session, 'pillar_south'), TARGETS_CONFIG.pillarHealth, 'bomb');
    damagePillar(reloaded.session.combat, pillarById(reloaded.session, 'pillar_center'), TARGETS_CONFIG.pillarHealth, 'bomb');
    reloaded.session.step(FIXED_DT, makeInput());
    expect(reloaded.state.mission.score).toBe(SUFFOLK_SCORE + 1);

    const direct = makeSession();
    direct.session.beginDirectMission();
    expect(direct.session.jumpToCheckpoint('target_run')).toBe(true);
    direct.state.mission.invincible = true;
    expect(reportObjective(direct.state, 'bridge_pillar')).toBe(true);
    expect(direct.state.mission.score).toBe(1);
    direct.state.player.ammo = 0;
    direct.session.combat.bombsRemaining = 0;
    direct.session.step(FIXED_DT, makeInput());
    expect(direct.state.mission.screen).toBe('out_of_ordnance');
    expect(direct.session.returnToCheckpointFromOutOfOrdnance()).toBe(true);
    expect(direct.session.flow.state).toBe('TAKEOFF');
    expect(direct.state.mission.score).toBe(0);
    expect(direct.state.mission.objectives.completed).toEqual([]);
  });
});
