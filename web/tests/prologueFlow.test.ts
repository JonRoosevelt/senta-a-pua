import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput, type FlightInput } from '../src/core/input.ts';
import { createInitialGameState, type GameState } from '../src/core/state.ts';
import { getChapter } from '../src/mission/chapter.ts';
import {
  PROLOGUE_BANNERS,
  PROLOGUE_CONFIG,
  PROLOGUE_RADIO_LINES,
  PROLOGUE_STATE_BY_PHASE,
} from '../src/mission/prologueConfig.ts';
import {
  damagePrologueFlak,
  damagePrologueHangar,
  damagePrologueTruck,
} from '../src/mission/prologueCombat.ts';
import {
  completePrologueFlashback,
  createPrologueFlowState,
  prologuePhaseOrdinal,
  stepPrologueFlow,
  type PrologueFlowInputs,
} from '../src/mission/prologueFlow.ts';
import { createMissionSession, type MissionSession } from '../src/mission/session.ts';
import { stateIndex } from '../src/mission/states.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { MemoryStorage } from '../src/save/storage.ts';
import { CANOPY_OIL_DURATION_SEC } from '../src/world/canopyOilVfx.ts';
import { PROLOGUE_LAYOUT } from '../src/world/theatreHeights.ts';

const FIXED_NOW = 1_700_000_000;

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

function input(partial: Partial<FlightInput> = {}): FlightInput {
  return { ...createFlightInput(), ...partial };
}

function teleport(state: GameState, x: number, y: number, z: number, yaw = 180): void {
  const p = state.player;
  p.pos.x = x;
  p.pos.y = y;
  p.pos.z = z;
  p.prevPos.x = x;
  p.prevPos.y = y;
  p.prevPos.z = z;
  p.altitudeY = y;
  p.rotationDeg.x = 0;
  p.rotationDeg.y = yaw;
  p.rotationDeg.z = 0;
  p.prevRotationDeg.x = 0;
  p.prevRotationDeg.y = yaw;
  p.prevRotationDeg.z = 0;
  p.isOnGround = false;
  p.takeoffMode = false;
  p.crashGraceTimer = 5;
  p.velocity.x = 0;
  p.velocity.y = 0;
  p.velocity.z = 0;
  p.speed = 62;
  p.throttle = 0.8;
}

function stepHold(
  state: GameState,
  session: MissionSession,
  seconds: number,
  pos: [number, number, number] = [0, 160, 800],
): void {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i += 1) {
    teleport(state, pos[0], pos[1], pos[2]);
    session.step(FIXED_DT, input());
  }
}

function stepUntil(
  state: GameState,
  session: MissionSession,
  predicate: () => boolean,
  maxSeconds: number,
  pos: [number, number, number] = [0, 160, 800],
): number {
  const steps = Math.round(maxSeconds / FIXED_DT);
  for (let i = 0; i < steps; i += 1) {
    if (predicate()) return i * FIXED_DT;
    teleport(state, pos[0], pos[1], pos[2]);
    session.step(FIXED_DT, input());
  }
  return -1;
}

function stepRespawn(state: GameState, session: MissionSession): void {
  const steps = Math.round((PROLOGUE_CONFIG.respawnDelaySec + 0.1) / FIXED_DT);
  for (let i = 0; i < steps; i += 1) {
    if (!state.player.isDead) break;
    session.step(FIXED_DT, input());
  }
}

function destroyFlaks(session: MissionSession): void {
  const c = session.prologue.combat;
  for (const flak of c.flaks) damagePrologueFlak(c, flak, 999);
}

function destroyTwoTrucks(session: MissionSession): void {
  const c = session.prologue.combat;
  damagePrologueTruck(c, c.trucks[0]!, 999);
  damagePrologueTruck(c, c.trucks[1]!, 999);
}

function damageHangar(session: MissionSession): void {
  damagePrologueHangar(session.prologue.combat, 999);
}

function launchPrologue(): ReturnType<typeof makeSession> {
  const ctx = makeSession();
  ctx.session.newCampaign();
  ctx.session.launchMission();
  return ctx;
}

function advanceToBlast(): ReturnType<typeof makeSession> {
  const ctx = launchPrologue();
  const { state, session } = ctx;
  state.mission.invincible = true;
  stepHold(state, session, 0.1);
  expect(session.prologue.phase).toBe('SUPPRESS_FLAK');
  destroyFlaks(session);
  stepHold(state, session, 0.05);
  expect(session.prologue.phase).toBe('DISABLE_SUPPORT');
  destroyTwoTrucks(session);
  stepHold(state, session, 0.05);
  expect(session.prologue.phase).toBe('HANGAR_ATTACK');
  damageHangar(session);
  stepHold(state, session, 0.05);
  expect(session.prologue.phase).toBe('BLAST');
  return ctx;
}

describe('Prologue pure flow state machine', () => {
  it('walks APPROACH -> SUPPRESS_FLAK -> DISABLE_SUPPORT -> HANGAR_ATTACK -> BLAST -> FLASHBACK', () => {
    const flow = createPrologueFlowState();
    const base: PrologueFlowInputs = {
      playerX: 0,
      playerZ: 220,
      flakDestroyed: 0,
      trucksDestroyed: 0,
      hangarDestroyed: false,
      playerDead: false,
    };
    expect(prologuePhaseOrdinal('APPROACH')).toBe(0);
    expect(prologuePhaseOrdinal('FLASHBACK_LIFE')).toBe(5);
    stepPrologueFlow(flow, base, 1);
    expect(flow.phase).toBe('APPROACH');

    const r1 = stepPrologueFlow(flow, { ...base, playerZ: 900 }, 1 / 60);
    expect(r1).toMatchObject({ transition: 'SUPPRESS_FLAK', previous: 'APPROACH', natural: true });
    expect(flow.radio?.id).toBe('pro_flak');
    expect(flow.radio?.text).toBe(PROLOGUE_RADIO_LINES.pro_flak.text);
    expect(flow.banner?.title).toBe(PROLOGUE_BANNERS.SUPPRESS_FLAK.title);

    // Wing flak cue fires once after wingFlakDelaySec.
    stepPrologueFlow(flow, base, PROLOGUE_CONFIG.wingFlakDelaySec + 0.1);
    expect(flow.cuesPlayed.pro_wing_flak).toBe(true);
    // A single destroyed flak is not enough.
    const r2 = stepPrologueFlow(flow, { ...base, flakDestroyed: 1 }, 0.1);
    expect(r2.transition).toBeNull();
    const r3 = stepPrologueFlow(flow, { ...base, flakDestroyed: 2 }, 0.1);
    expect(r3.transition).toBe('DISABLE_SUPPORT');
    expect(flow.radio).toBeNull();
    expect(flow.queuedRadio).toEqual([]);

    const r4 = stepPrologueFlow(flow, { ...base, trucksDestroyed: 1 }, 0.1);
    expect(r4.transition).toBeNull();
    const r5 = stepPrologueFlow(flow, { ...base, trucksDestroyed: 2 }, 0.1);
    expect(r5.transition).toBe('HANGAR_ATTACK');
    expect(flow.radio).toBeNull();

    const r6 = stepPrologueFlow(flow, { ...base, hangarDestroyed: true }, 0.1);
    expect(r6.transition).toBe('BLAST');
    expect(flow.blastTriggered).toBe(true);
    expect(flow.radio?.id).toBe('pro_hit_blind');
    expect(flow.radio?.speaker).toBe('Líder');
    expect(flow.queuedRadio).toEqual([]);

    const r7 = stepPrologueFlow(flow, base, 1.0);
    expect(r7.transition).toBeNull();
    const r8 = stepPrologueFlow(flow, base, PROLOGUE_CONFIG.blastDurationSec);
    expect(r8.transition).toBe('FLASHBACK_LIFE');
    expect(flow.radio).toBeNull();
    expect(flow.queuedRadio).toEqual([]);
    expect(stepPrologueFlow(flow, base, 30).transition).toBeNull();
    expect(completePrologueFlashback(flow)).toBe('DONE');
    expect(flow.flashbackCompleted).toBe(true);
    expect(flow.phase).toBe('DONE');
  });

  it('uses the 2.15 s canopy oil VFX duration and recorded radio ids for the blast beat', () => {
    expect(PROLOGUE_CONFIG.blastDurationSec).toBe(CANOPY_OIL_DURATION_SEC);
    expect(PROLOGUE_CONFIG.oilCanopyHitDelaySec).toBe(0.12);
    expect(PROLOGUE_CONFIG.flakRequired).toBe(PROLOGUE_LAYOUT.flakPositions.length);
    expect(PROLOGUE_CONFIG.trucksRequired).toBe(2);
    expect(PROLOGUE_LAYOUT.truckPositions).toHaveLength(3);
    expect(PROLOGUE_RADIO_LINES.pro_hit_blind.priority).toBe(true);
    expect(PROLOGUE_STATE_BY_PHASE.FLASHBACK_LIFE).toBe('FLASHBACK_LIFE');
    expect(PROLOGUE_CONFIG.flashbackDestination).toBe('suffolk');
  });
});

describe('Prologue chapter runtime via MissionSession', () => {
  it('starts New Campaign at Prologue briefing and launches at the approach checkpoint', () => {
    const { state, session, mgr, storage } = makeSession();
    session.newCampaign();
    expect(state.mission.screen).toBe('briefing');
    expect(getChapter(state)).toBe('prologue');
    expect(mgr.saveFileExists()).toBe(false);

    session.launchMission();
    expect(state.mission.screen).toBe('mission');
    expect(state.mission.state).toBe('PROLOGUE_APPROACH');
    expect(state.mission.checkpointId).toBe('prologue_approach');
    expect(session.prologue.active).toBe(true);
    expect(state.player.pos).toEqual(PROLOGUE_LAYOUT.airStartPos);
    expect(state.player.isOnGround).toBe(false);
    expect(session.isPrologueChapter()).toBe(true);

    const saved = mgr.loadSave()!;
    expect(saved.mission_id).toBe('prologue');
    expect(saved.checkpoint_id).toBe('prologue_approach');
    expect(saved.campaign.mission_index).toBe(0);
    expect(storage.getItem(mgr.key)).not.toBeNull();

    stepHold(state, session, 0.05);
    const events = session.takeEvents();
    expect(events.some((e) => e.type === 'radio' && e.id === 'pro_contact')).toBe(false);
  });

  it('replays the scripted impact without repeating combat or saving', () => {
    const { state, session } = advanceToBlast();
    const prologue = session.prologue;
    const writes = state.save.writeCount;
    const objectives = structuredClone(state.mission.objectives);
    prologue.consumeBlastStart();
    stepUntil(state, session, () => prologue.consumeOilStrike(), 3);
    expect(prologue.replayBlast(state.player)).toBe(true);
    expect(prologue.consumeBlastStart()).toBe(true);
    expect(prologue.getBlastElapsedSec()).toBe(0);
    expect(prologue.flow.radio?.id).toBe('pro_hit_blind');
    const start = structuredClone(state.player.pos);
    stepHold(state, session, 0.2);
    expect(prologue.replayBlast(state.player)).toBe(true);
    expect(state.player.pos).toEqual(start);
    expect(stepUntil(state, session, () => prologue.consumeOilStrike(), 3)).toBeGreaterThan(0);
    stepUntil(state, session, () => prologue.isFlashbackActive(), 3);
    expect(prologue.isFlashbackActive()).toBe(true);
    expect(prologue.replayBlast(state.player)).toBe(false);
    expect(state.mission.objectives).toEqual(objectives);
    expect(state.save.writeCount).toBe(writes);
  });

  it('runs objectives in order, freezes combat at BLAST, exposes canopy cues, then enters flashback', () => {
    const { state, session } = advanceToBlast();
    const events = session.takeEvents();
    expect(events.some((e) => e.type === 'radio' && e.id === 'pro_contact')).toBe(false);
    expect(session.prologue.flow.radio?.id).toBe('pro_hit_blind');
    expect(session.prologue.consumeBlastStart()).toBe(true);
    expect(session.prologue.consumeBlastStart()).toBe(false);
    expect(state.mission.state).toBe('PROLOGUE_BLAST');
    expect(state.mission.stateLabel).toBe('Explosão');

    expect(session.prologue.consumeOilStrike()).toBe(false);
    const call = session.prologue.flow.radio!;
    call.waitSec = 2;
    const beforeLoad = session.prologue.getBlastElapsedSec();
    stepHold(state, session, 1.5);
    expect(session.prologue.getBlastElapsedSec()).toBeCloseTo(beforeLoad);
    expect(session.prologue.consumeOilStrike()).toBe(false);
    call.waitSec = 0;
    call.playing = true;
    stepHold(state, session, call.durationSec + FIXED_DT);
    expect(session.prologue.consumeOilStrike()).toBe(false);
    call.playing = false;
    stepHold(state, session, FIXED_DT * 2);
    expect(session.prologue.consumeOilStrike()).toBe(true);
    expect(session.prologue.consumeOilStrike()).toBe(false);

    // Combat input is ignored during BLAST (frozen).
    const bombsBefore = session.prologue.combat.bombsRemaining;
    const volleysBefore = session.prologue.combat.stats.volleysFired;
    teleport(state, 0, 160, 1500);
    session.step(FIXED_DT, input({ bomb: true, fire: true }));
    expect(session.prologue.combat.bombsRemaining).toBe(bombsBefore);
    expect(session.prologue.combat.stats.volleysFired).toBe(volleysBefore);

    // Objective progress recorded for world/save consumers.
    expect(state.mission.objectives.completed).toEqual(
      expect.arrayContaining(['prologue_approach', 'prologue_flak', 'prologue_trucks', 'prologue_hangar']),
    );
    expect(session.prologue.destroyedTargetIds.has('pro_flak_w')).toBe(true);
    expect(session.prologue.destroyedTargetIds.has('pro_flak_e')).toBe(true);
    expect(session.prologue.destroyedTargetIds.has('pro_truck_1')).toBe(true);
    expect(session.prologue.destroyedTargetIds.has('pro_truck_2')).toBe(true);
    expect(session.prologue.destroyedTargetIds.has('munitions_hangar')).toBe(true);

    stepUntil(state, session, () => session.prologue.isFlashbackActive(), 3);
    expect(session.prologue.phase).toBe('FLASHBACK_LIFE');
    expect(state.mission.state).toBe('FLASHBACK_LIFE');
    expect(session.isFlashbackActive()).toBe(true);
    expect(state.mission.screen).toBe('mission');
    // Pause is blocked while the flashback cutscene plays.
    expect(session.pause()).toBe(false);
  });

  it.each([true, false])('records a rejected Suffolk write with a previous save present = %s', previous => {
    const { state, session, storage, mgr } = advanceToBlast();
    stepUntil(state, session, () => session.prologue.isFlashbackActive(), 3);
    if (!previous) mgr.deleteSave();
    const before = storage.getItem(mgr.key);
    const writes = state.save.writeCount;
    const set = storage.setItem.bind(storage);
    storage.setItem = (key, value) => {
      if (key === mgr.key) throw new Error('QuotaExceededError');
      set(key, value);
    };
    expect(session.completePrologueFlashback()).toBe(true);
    expect(getChapter(state)).toBe('suffolk');
    expect(state.mission.screen).toBe('briefing');
    expect(state.save).toMatchObject({
      lastWriteOk: false, writeCount: writes, continueVisible: previous,
      lastCheckpointId: previous ? 'prologue_approach' : '',
    });
    expect(storage.getItem(mgr.key)).toBe(before);
    expect(storage.getItem(mgr.tmpKey)).toBeNull();
    storage.setItem = set;
    session.launchMission();
    expect(state.save.lastWriteOk).toBe(true);
    expect(mgr.loadSave()?.checkpoint_id).toBe('suffolk_takeoff');
  });

  it.each([0, 7])('restores approach score %i on repeated shortage restarts', score => {
    const { state, session, mgr } = makeSession();
    session.newCampaign();
    Object.assign(state.mission, { score, pilotIndex: 1, deadPilots: ['Ramos'], deathsTotal: 3 });
    state.mission.pilotsRemaining--;
    session.launchMission();
    for (let attempt = 0; attempt < 2; attempt++) {
      stepHold(state, session, 0.1);
      destroyFlaks(session);
      stepHold(state, session, 0.05);
      expect(state.mission.score).toBeGreaterThan(score);
      session.prologue.combat.bombsRemaining = 0;
      session.step(FIXED_DT, input());
      expect(session.restartMissionFromOutOfOrdnance()).toBe(true);
      expect(getChapter(state)).toBe('prologue');
      expect(state.mission).toMatchObject({
        score, state: 'PROLOGUE_APPROACH', pilotIndex: 1, deadPilots: ['Ramos'], deathsTotal: 3,
      });
      expect(mgr.loadSave()).toMatchObject({
        checkpoint_id: 'prologue_approach', campaign: { score, pilot_index: 1, dead_pilots: ['Ramos'] },
      });
    }
  });

  it('saves the campaign boundary exactly once at the end of the flashback and routes to Suffolk briefing', () => {
    const { state, session, mgr } = advanceToBlast();
    stepUntil(state, session, () => session.prologue.isFlashbackActive(), 3);
    expect(session.prologue.phase).toBe('FLASHBACK_LIFE');
    const writesAtFlashback = state.save.writeCount;

    // Standing on the flashback writes nothing on any frame/slide.
    stepHold(state, session, 16);
    expect(state.save.writeCount).toBe(writesAtFlashback);
    expect(mgr.loadSave()!.mission_id).toBe('prologue');

    expect(session.completePrologueFlashback()).toBe(true);
    expect(state.mission.screen).toBe('briefing');
    expect(getChapter(state)).toBe('suffolk');
    expect(state.mission.checkpointId).toBe('suffolk_briefing');
    expect(state.mission.state).toBe('SUFFOLK_BRIEFING');
    expect(state.save.writeCount).toBe(writesAtFlashback + 1);
    const boundary = mgr.loadSave()!;
    expect(boundary.mission_id).toBe('suffolk');
    expect(boundary.checkpoint_id).toBe('suffolk_briefing');
    expect(boundary.state).toBe(stateIndex('SUFFOLK_BRIEFING'));
    expect(boundary.campaign.mission_index).toBe(0);
    expect(mgr.hasSave()).toBe(true);

    // Repeat complete (natural end racing skip) is a no-op: still one save.
    expect(session.completePrologueFlashback()).toBe(false);
    expect(state.save.writeCount).toBe(writesAtFlashback + 1);

    // Suffolk briefing launch (Wave 19B) starts the Suffolk tutorial at the runway checkpoint.
    session.launchMission();
    expect(state.mission.screen).toBe('mission');
    expect(getChapter(state)).toBe('suffolk');
    expect(state.mission.state).toBe('SUFFOLK_TAKEOFF');
    expect(session.suffolk.active).toBe(true);
    expect(mgr.loadSave()!.mission_id).toBe('suffolk');
    expect(mgr.loadSave()!.checkpoint_id).toBe('suffolk_takeoff');
  });

  it('skip from the flashback preserves the Suffolk briefing destination', () => {
    const { state, session, mgr } = advanceToBlast();
    stepUntil(state, session, () => session.prologue.isFlashbackActive(), 3);
    const writes = state.save.writeCount;
    expect(session.completePrologueFlashback()).toBe(true);
    expect(state.mission.screen).toBe('briefing');
    expect(getChapter(state)).toBe('suffolk');
    expect(state.save.writeCount).toBe(writes + 1);
    const saved = mgr.loadSave()!;
    expect(saved.mission_id).toBe('suffolk');
    expect(saved.checkpoint_id).toBe('suffolk_briefing');
    expect(saved.mission_id).not.toBe('piave');
  });

  it('death and retry in the Prologue return to the prologue approach checkpoint, never a later chapter', () => {
    const { state, session, mgr } = launchPrologue();
    state.mission.invincible = true;
    stepHold(state, session, 0.1);
    expect(session.prologue.phase).toBe('SUPPRESS_FLAK');
    destroyFlaks(session);
    stepHold(state, session, 0.05);
    expect(session.prologue.phase).toBe('DISABLE_SUPPORT');

    session.killPlayer();
    expect(state.player.isDead).toBe(true);
    expect(state.mission.deathsAtCheckpoint).toBe(1);
    expect(getChapter(state)).toBe('prologue');
    const afterDeath = mgr.loadSave()!;
    expect(afterDeath.mission_id).toBe('prologue');
    expect(afterDeath.checkpoint_id).toBe('prologue_approach');
    expect(afterDeath.deaths_at_checkpoint).toBe(1);

    stepRespawn(state, session);
    expect(state.player.isDead).toBe(false);
    expect(state.mission.screen).toBe('mission');
    expect(session.prologue.active).toBe(true);
    expect(session.prologue.phase).toBe('APPROACH');
    expect(state.mission.state).toBe('PROLOGUE_APPROACH');
    expect(getChapter(state)).toBe('prologue');
    expect(state.player.pos).toEqual(PROLOGUE_LAYOUT.airStartPos);
    expect(state.player.health).toBe(state.player.maxHealth);
    expect(session.prologue.combat.flaks.every((f) => !f.destroyed)).toBe(true);
    expect(session.prologue.combat.trucks.every((t) => !t.destroyed)).toBe(true);
    expect(session.prologue.combat.hangar.destroyed).toBe(false);

    // Three deaths at the same checkpoint cost one pilot (campaign lives preserved).
    session.killPlayer();
    stepRespawn(state, session);
    session.killPlayer();
    stepRespawn(state, session);
    expect(state.mission.pilotIndex).toBe(1);
    expect(state.mission.deadPilots).toHaveLength(1);
    expect(state.mission.checkpointId).toBe('prologue_approach');
    expect(getChapter(state)).toBe('prologue');
  });

  it('Continue restores the saved Prologue chapter and approach checkpoint', () => {
    const { state, session, mgr } = launchPrologue();
    state.mission.invincible = true;
    stepHold(state, session, 0.1);
    session.returnToMenu();
    expect(state.mission.screen).toBe('menu');

    const second = createMissionSession(createInitialGameState(), { saveManager: mgr });
    second.bootToMenu();
    expect(second.state.save.continueVisible).toBe(true);
    expect(second.continueFromMenu()).toBe(true);
    expect(second.state.mission.screen).toBe('briefing');
    expect(getChapter(second.state)).toBe('prologue');
    expect(second.state.mission.pendingCheckpointId).toBe('prologue_approach');

    second.launchMission();
    expect(second.state.mission.screen).toBe('mission');
    expect(second.state.mission.state).toBe('PROLOGUE_APPROACH');
    expect(second.prologue.active).toBe(true);
    expect(second.state.player.pos).toEqual(PROLOGUE_LAYOUT.airStartPos);
  });

  it('Pause restart in the Prologue returns to approach without death or extra save writes', () => {
    const { state, session } = launchPrologue();
    state.mission.invincible = true;
    stepHold(state, session, 0.1);
    destroyFlaks(session);
    stepHold(state, session, 0.05);
    expect(session.prologue.phase).toBe('DISABLE_SUPPORT');
    const writes = state.save.writeCount;
    expect(session.pause()).toBe(true);
    expect(session.restartCheckpointFromPause()).toBe(true);
    expect(session.prologue.phase).toBe('APPROACH');
    expect(state.mission.state).toBe('PROLOGUE_APPROACH');
    expect(state.player.pos).toEqual(PROLOGUE_LAYOUT.airStartPos);
    expect(state.mission.deathsAtCheckpoint).toBe(0);
    expect(state.save.writeCount).toBe(writes);
  });
});

it('credits an early truck once and drops queued gun calls when both guns fall', () => {
  const { state, session } = launchPrologue();
  const { combat, flow } = session.prologue;
  stepHold(state, session, 0.1);
  damagePrologueTruck(combat, combat.trucks[0]!, 999);
  damagePrologueTruck(combat, combat.trucks[0]!, 999);
  stepHold(state, session, PROLOGUE_CONFIG.wingFlakDelaySec);
  expect(flow.queuedRadio.map(line => line.id)).toEqual(['pro_wing_flak']);
  destroyFlaks(session);
  stepHold(state, session, 0.1);
  expect(flow.phase).toBe('DISABLE_SUPPORT');
  expect(state.mission.objectives.progress.prologue_trucks).toBe(1);
  expect(flow.radio).toBeNull();
  expect(flow.queuedRadio).toEqual([]);
});
