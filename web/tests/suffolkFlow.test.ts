import { killCurrentPilot } from '../src/mission/campaign.ts';
import { BOMB_CONFIG } from '../src/combat/config.ts';
import { SoundEngine } from '../src/audio/soundEngine.ts';
import { describe, expect, it, vi } from 'vitest';
import { FIXED_DT } from '../src/core/clock.ts';
import { WORLD_CONFIG } from '../src/core/config.ts';
import { createFlightInput, type FlightInput } from '../src/core/input.ts';
import { RAD_TO_DEG } from '../src/core/math.ts';
import { createInitialGameState, type GameState } from '../src/core/state.ts';
import { FLIGHT_CONFIG } from '../src/flight/config.ts';
import { SUFFOLK_RETURN } from '../src/mission/campaignRunways.ts';
import { getChapter } from '../src/mission/chapter.ts';
import { runwayReturnTask } from '../src/mission/runwayReturn.ts';
import { getChapterCheckpointById, chapterForCheckpointId } from '../src/mission/chapterCheckpoints.ts';
import { resolveCheckpointDef } from '../src/mission/checkpointResolver.ts';
import { stateIndex } from '../src/mission/states.ts';
import {
  countSuffolkPanelsDestroyed,
  damageSuffolkPanel,
} from '../src/mission/suffolkCombat.ts';
import {
  SUFFOLK_BANNERS,
  SUFFOLK_CONFIG,
  SUFFOLK_RADIO_LINES,
  SUFFOLK_RING_VISUAL_RADIUS,
  SUFFOLK_STATE_BY_PHASE,
  suffolkPhaseSpawn,
} from '../src/mission/suffolkConfig.ts';
import {
  completeSuffolkFlow,
  playSuffolkRadio,
  createSuffolkFlowState,
  stepSuffolkFlow,
  suffolkRingState,
  type SuffolkFlowInputs,
} from '../src/mission/suffolkFlow.ts';
import { createMissionSession, type MissionSession } from '../src/mission/session.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { validateAndNormalize } from '../src/save/saveSchema.ts';
import { MemoryStorage } from '../src/save/storage.ts';
import { SUFFOLK_LAYOUT } from '../src/world/theatreHeights.ts';
import { predictBallisticImpact, bombReleaseState } from '../src/combat/weapons.ts';

const FIXED_NOW = 1_700_000_000;

function makeSession() {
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

function place(
  state: GameState,
  x: number,
  y: number,
  z: number,
  opts: { yaw?: number; speed?: number; airborne?: boolean } = {},
): void {
  const yaw = opts.yaw ?? 180;
  const speed = opts.speed ?? 62;
  const airborne = opts.airborne ?? true;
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
  p.isOnGround = !airborne;
  p.takeoffMode = !airborne;
  p.crashGraceTimer = 5;
  const yawRad = (yaw * Math.PI) / 180;
  p.velocity.x = airborne ? -Math.sin(yawRad) * speed : 0;
  p.velocity.y = 0;
  p.velocity.z = airborne ? -Math.cos(yawRad) * speed : 0;
  p.speed = speed;
  p.throttle = airborne ? 0.82 : 0.32;
}

function launchSuffolk(): ReturnType<typeof makeSession> {
  const ctx = makeSession();
  ctx.session.newGame('suffolk');
  ctx.session.launchMission();
  return ctx;
}

function hasCue(flow: { radio: { id: string } | null; queuedRadio: Array<{ id: string }> }, id: string): boolean {
  return flow.radio?.id === id || flow.queuedRadio.some((q) => q.id === id);
}

function flushSuffolkRadio(session: MissionSession): void {
  session.suffolk.flow.radio = null;
  session.suffolk.flow.queuedRadio.length = 0;
}

function skipTakeoff(state: GameState, session: MissionSession): void {
  state.mission.invincible = true;
  place(state, 0, 30, 280, { speed: 55 });
  session.step(FIXED_DT, input());
  expect(session.suffolk.phase).toBe('WAYPOINTS');
  flushSuffolkRadio(session);
}

function passRings(state: GameState, session: MissionSession): void {
  for (const ring of SUFFOLK_CONFIG.navRings) {
    place(state, ring.x, ring.y, ring.z);
    session.step(FIXED_DT, input());
  }
  expect(session.suffolk.phase).toBe('GUNNERY');
}

function passClearance(state: GameState, session: MissionSession): void {
  const ring = SUFFOLK_CONFIG.clearanceRing;
  place(state, ring.x, ring.y, ring.z);
  session.step(FIXED_DT, input());
  expect(session.suffolk.phase).toBe('FINAL');
  expect(state.mission.screen).toBe('mission');
}

function touchDownAndStop(state: GameState, session: MissionSession): void {
  state.mission.invincible = false;
  const revision = session.suffolk.runwaySpawnRevision;
  const start = session.suffolk.flow.elapsedSec;
  expect(state.player.pos).toEqual(SUFFOLK_RETURN.final.pos);
  state.mission.touchAssist = true;
  for (let frame = 0; frame < 20 / FIXED_DT && !state.player.isOnGround; frame += 1) {
    session.step(FIXED_DT, input());
  }
  expect(state.player.isOnGround).toBe(true);
  expect(state.player.speed).toBeGreaterThan(0);
  expect(session.suffolk.flow.landing.phase).toBe('rollout');
  expect(state.mission.screen).toBe('mission');
  expect(session.getSuffolkDebrief()).toBeNull();
  session.takeEvents().forEach((event) => expect(event.type).not.toBe('mission_complete'));
  for (let frame = 0; frame < 20 / FIXED_DT && state.mission.screen === 'mission'; frame += 1) {
    session.step(FIXED_DT, input({ throttleDelta: -1 }));
  }
  expect(state.player.speed).toBe(0);
  expect(session.suffolk.runwaySpawnRevision).toBe(revision);
  const duration = session.suffolk.flow.elapsedSec - start;
  expect(duration).toBeGreaterThanOrEqual(20);
  expect(duration).toBeLessThanOrEqual(30);
  expect(state.mission.screen).toBe('debrief');
  expect(session.takeEvents().filter((event) => event.type === 'mission_complete')).toEqual([
    { type: 'mission_complete', chapter: 'suffolk' },
  ]);
  session.step(FIXED_DT, input());
  expect(session.takeEvents()).toHaveLength(0);
}

function destroyPanelsViaCombat(session: MissionSession, count: number): void {
  const panels = session.suffolk.combat.panels;
  for (let i = 0; i < count; i += 1) damageSuffolkPanel(session.suffolk.combat, panels[i]!, 999);
}

function computeReleasePoint(targetX: number, targetZ: number, altitude = 140): { z: number; dist: number } {
  const state = createInitialGameState();
  place(state, targetX, altitude, targetZ - 300);
  let releaseZ = targetZ - 300;
  for (let iter = 0; iter < 8; iter += 1) {
    place(state, targetX, altitude, releaseZ);
    const rel = bombReleaseState(state.player);
    const impact = predictBallisticImpact(rel.pos, rel.vel, SUFFOLK_CONFIG.groundY, 20);
    releaseZ += targetZ - impact.pos.z;
  }
  place(state, targetX, altitude, releaseZ);
  const rel = bombReleaseState(state.player);
  const impact = predictBallisticImpact(rel.pos, rel.vel, SUFFOLK_CONFIG.groundY, 20);
  return { z: releaseZ, dist: Math.hypot(impact.pos.x - targetX, impact.pos.z - targetZ) };
}

function dropBombAtBullseye(
  state: GameState,
  session: MissionSession,
  offsetX = 0,
  offsetZ = 0,
): void {
  const bx = SUFFOLK_CONFIG.bullseye.x + offsetX;
  const bz = SUFFOLK_CONFIG.bullseye.z + offsetZ;
  const { z: releaseZ } = computeReleasePoint(bx, bz);
  place(state, bx, 140, releaseZ);
  const prevImpact = session.suffolk.combat.lastBullseyeImpact;
  const prevPhase = session.suffolk.phase;
  // Latch the bomb press (prev must be false) then release the key.
  place(state, bx, 140, releaseZ);
  session.step(FIXED_DT, input({ bomb: true }));
  place(state, bx, 140, releaseZ);
  session.step(FIXED_DT, input({ bomb: false }));
  // Hold high above the range while the bomb falls so recovery altitude is satisfied.
  for (let i = 0; i < Math.round(12 / FIXED_DT); i += 1) {
    if (session.suffolk.combat.lastBullseyeImpact !== prevImpact) break;
    place(state, bx, 140, releaseZ);
    session.step(FIXED_DT, input());
  }
  // One more step lets the flow advance from the recorded impact (e.g. DIVE_BOMB -> CLEARANCE).
  if (prevPhase === 'DIVE_BOMB' && session.suffolk.phase === 'DIVE_BOMB') {
    place(state, bx, 140, releaseZ);
    session.step(FIXED_DT, input());
  }
}

describe('Suffolk config & phase layout', () => {
  it('derives ring, gunnery, bomb and clearance constants from SUFFOLK_LAYOUT', () => {
    expect(SUFFOLK_CONFIG.navRings).toHaveLength(4);
    expect(SUFFOLK_CONFIG.ringsRequired).toBe(SUFFOLK_LAYOUT.navRings.length);
    expect(SUFFOLK_CONFIG.gunneryTargets).toHaveLength(6);
    expect(SUFFOLK_CONFIG.gunneryRequired).toBe(3);
    expect(SUFFOLK_RING_VISUAL_RADIUS).toBe(16);
    expect(SUFFOLK_CONFIG.ringPassRadius).toBeGreaterThanOrEqual(SUFFOLK_RING_VISUAL_RADIUS);
    expect(SUFFOLK_CONFIG.bullseyeOuterRadius).toBe(SUFFOLK_LAYOUT.bombBullseye.outerRadius);
    expect(SUFFOLK_CONFIG.bullseyeQualifyRadius).toBe(SUFFOLK_LAYOUT.bombBullseye.innerRadius);
    expect(SUFFOLK_CONFIG.bullseyeDirectRadius).toBe(SUFFOLK_LAYOUT.bombBullseye.directRadius);
    expect(SUFFOLK_CONFIG.bullseyeOuterRadius).toBeGreaterThan(SUFFOLK_CONFIG.bullseyeQualifyRadius);
    expect(SUFFOLK_CONFIG.bullseyeQualifyRadius).toBeGreaterThan(SUFFOLK_CONFIG.bullseyeDirectRadius);
    expect(SUFFOLK_CONFIG.clearanceRing).toEqual(SUFFOLK_LAYOUT.clearanceRing);
    expect(SUFFOLK_CONFIG.takeoffSpawn.x).toBe(SUFFOLK_LAYOUT.runwayStart.x);
    expect(SUFFOLK_CONFIG.takeoffSpawn.z).toBe(SUFFOLK_LAYOUT.runwayStart.z);
    expect(suffolkPhaseSpawn('TAKEOFF').airborne).toBe(false);
    expect(suffolkPhaseSpawn('WAYPOINTS').airborne).toBe(true);
    expect(SUFFOLK_STATE_BY_PHASE.DEBRIEF).toBe('SUFFOLK_DEBRIEF');
    expect(Object.keys(SUFFOLK_RADIO_LINES).sort()).toEqual([
      'suf_bombing',
      'suf_clearance',
      'suf_final',
      'suf_go_around',
      'suf_gunnery',
      'suf_rings',
      'suf_takeoff',
    ]);
    expect(SUFFOLK_BANNERS.WAYPOINTS.text).toContain('4 portões');
  });

  it('adds Suffolk checkpoints without touching the Piave CheckpointRegistry', () => {
    const takeoff = getChapterCheckpointById('suffolk_takeoff')!;
    expect(takeoff.state).toBe('SUFFOLK_TAKEOFF');
    expect(takeoff.enabled && takeoff.savable).toBe(true);
    expect(chapterForCheckpointId('suffolk_takeoff')).toBe('suffolk');
    expect(chapterForCheckpointId('piave_briefing')).toBe('piave');
    const piaveBriefing = resolveCheckpointDef('piave_briefing')!;
    expect(piaveBriefing.state).toBe('PIAVE_BRIEFING');
    expect(piaveBriefing.stateIndex).toBe(stateIndex('PIAVE_BRIEFING'));
    expect(resolveCheckpointDef('navigate')?.id).toBe('navigate');
  });
});

describe('Suffolk pure flow state machine', () => {
  const base = (): SuffolkFlowInputs => ({
    playerX: 0,
    playerY: 1.6,
    playerZ: -420,
    altitudeAgl: 0,
    onGround: true,
    panelsDestroyed: 0,
    bullseyeImpact: null,
  });

  it('enforces ring order: out-of-order rings do not count, each ring passes once in sequence', () => {
    const flow = createSuffolkFlowState();
    flow.phase = 'WAYPOINTS';
    const ring2 = SUFFOLK_CONFIG.navRings[1]!;
    const r0 = stepSuffolkFlow(
      flow,
      { ...base(), ...ring2, playerY: ring2.y, onGround: false, altitudeAgl: 120 },
      1 / 60,
    );
    expect(r0.ringPassed).toBeNull();
    expect(flow.nextRingIndex).toBe(0);
    expect(suffolkRingState(flow, 'ring_1')).toBe('active');
    expect(suffolkRingState(flow, 'ring_2')).toBe('upcoming');

    const seen: string[] = [];
    for (const ring of SUFFOLK_CONFIG.navRings) {
      const res = stepSuffolkFlow(
        flow,
        { ...base(), playerX: ring.x, playerY: ring.y, playerZ: ring.z, onGround: false, altitudeAgl: 120 },
        1 / 60,
      );
      if (res.ringPassed) seen.push(res.ringPassed);
    }
    expect(seen).toEqual(['ring_1', 'ring_2', 'ring_3', 'ring_4']);
    expect(flow.phase).toBe('GUNNERY');
    expect(flow.cuesPlayed.suf_gunnery).toBe(true);
    expect(flow.radio?.id).toBe('suf_gunnery');
    expect(suffolkRingState(flow, 'ring_1')).toBe('passed');
    expect(suffolkRingState(flow, 'ring_4')).toBe('passed');
    expect(suffolkRingState(flow, 'ring_clearance')).toBe('upcoming');
  });

  it('requires the gunnery threshold, qualifying bullseye drop and recovery altitude before clearance', () => {
    const flow = createSuffolkFlowState();
    flow.phase = 'GUNNERY';
    const air = { ...base(), onGround: false, altitudeAgl: 130 };
    expect(stepSuffolkFlow(flow, { ...air, panelsDestroyed: 2 }, 0.1).transition).toBeNull();
    const rGun = stepSuffolkFlow(flow, { ...air, panelsDestroyed: 3 }, 0.1);
    expect(rGun.transition).toBe('DIVE_BOMB');
    expect(flow.radio?.id).toBe('suf_bombing');

    const miss = {
      x: 60,
      z: 3380,
      distance: 60,
      withinOuter: false,
      withinInner: false,
      direct: false,
      timeSec: 1,
    };
    stepSuffolkFlow(flow, { ...air, bullseyeImpact: miss }, 0.1);
    expect(flow.bombDrop).toBeNull();
    expect(flow.phase).toBe('DIVE_BOMB');

    const hit = {
      x: 3,
      z: 3380,
      distance: 3,
      withinOuter: true,
      withinInner: true,
      direct: true,
      timeSec: 2,
    };
    // Qualifying drop while still below the recovery altitude does not advance yet.
    const low = stepSuffolkFlow(
      flow,
      { ...air, altitudeAgl: 20, bullseyeImpact: hit },
      0.1,
    );
    expect(low.transition).toBeNull();
    expect(flow.bombDrop?.qualified).toBe(true);
    expect(flow.bombDrop?.recovered).toBe(false);
    expect(flow.radio?.id).toBe('suf_bombing');
    const serial = flow.radioSerial;
    const recovery = stepSuffolkFlow(flow, { ...air, altitudeAgl: SUFFOLK_CONFIG.diveRecoverMinAltitudeAgl }, 0.1);
    expect(recovery.transition).toBe('CLEARANCE');
    expect(flow.bombDrop?.recovered).toBe(true);
    expect(flow.cuesPlayed.suf_clearance).toBe(true);
    expect(flow.radio).toMatchObject(SUFFOLK_RADIO_LINES.suf_clearance);
    expect(flow.radioSerial).toBe(serial + 1);
    expect(flow.queuedRadio).toEqual([]);
    expect(suffolkRingState(flow, 'ring_clearance')).toBe('active');

    const ring = SUFFOLK_CONFIG.clearanceRing;
    const rClear = stepSuffolkFlow(
      flow,
      {
        ...air,
        playerX: ring.x,
        playerY: ring.y,
        playerZ: ring.z,
        altitudeAgl: ring.y,
      },
      0.1,
    );
    expect(rClear.transition).toBe('FINAL');
    expect(rClear.ringPassed).toBe('ring_clearance');
    expect(flow.clearancePassed).toBe(true);
    expect(suffolkRingState(flow, 'ring_clearance')).toBe('passed');
    expect(stepSuffolkFlow(flow, { ...air, onGround: true }, 0.1).transition).toBeNull();
    expect(stepSuffolkFlow(flow, { ...air, onGround: true, landingComplete: true }, 0.1).transition).toBe('DEBRIEF');
    expect(completeSuffolkFlow(flow)).toBe('DONE');
  });
});

describe('Suffolk tutorial runtime via MissionSession', () => {
  it('unlocks Piave at the end of a separate Suffolk flight and preserves the campaign save', () => {
    const { state, session, storage, mgr } = launchSuffolk();
    session.returnToMenu();
    const original = storage.dump();
    expect(session.startChapterReplay('suffolk')).toBe(true);
    session.launchMission();
    expect(storage.dump()).toEqual(original);

    session.suffolk.flow.phase = 'CLEARANCE';
    passClearance(state, session);
    expect(storage.dump()).toEqual(original);
    session.killPlayer();
    for (let frame = 0; frame < (SUFFOLK_CONFIG.respawnDelaySec + 0.1) / FIXED_DT && state.player.isDead; frame += 1) {
      session.step(FIXED_DT, input());
    }
    expect(state.player.pos.z).toBeCloseTo(SUFFOLK_RETURN.final.pos.z, 1);
    expect(session.suffolk.phase).toBe('FINAL');
    expect(state.mission.deathsAtCheckpoint).toBe(1);
    expect(session.pause()).toBe(true);
    expect(session.restartCheckpointFromPause()).toBe(true);
    expect(state.mission.deathsAtCheckpoint).toBe(1);
    expect(state.player.pos).toEqual(SUFFOLK_RETURN.final.pos);
    expect(storage.dump()).toEqual(original);
    touchDownAndStop(state, session);
    expect(new SaveManager(storage).getUnlockedChapters()).toEqual(['prologue', 'suffolk', 'piave']);
    expect(session.completeSuffolkDebrief()).toBe(true);
    expect(state.mission.screen).toBe('menu');
    expect(storage.getItem(mgr.key)).toBe(original[mgr.key]);
  });

  it('cuts paused tower speech and starts one fresh call and caption at zero on retry', () => {
    const { session, storage } = launchSuffolk();
    const { flow } = session.suffolk;
    const line = SUFFOLK_RADIO_LINES.suf_takeoff;
    const sound = new SoundEngine();
    const start = vi.fn();
    const stop = vi.fn();
    const ctx = {
      currentTime: 5, state: 'running', suspend: async () => {}, resume: async () => {},
      createBufferSource: () => ({ start, stop, connect: vi.fn() }),
      createGain: () => ({ gain: {}, connect: vi.fn() }),
    };
    Object.assign(sound, { ctx, master: {}, radioBuffers: new Map([[line.id, { duration: line.durationSec }]]) });
    sound.syncRadio(flow.radio);
    session.step(FIXED_DT, input());
    session.takeEvents();
    const old = flow.radio;
    const serial = flow.radioSerial;
    const saved = storage.dump();
    expect(old?.remainingSec).toBeLessThan(line.durationSec);
    expect(session.pause()).toBe(true);
    sound.setPaused(true);
    expect(session.restartCheckpointFromPause()).toBe(true);
    sound.syncRadio(flow.radio);
    expect(stop).toHaveBeenCalledExactlyOnceWith();
    expect(start).toHaveBeenCalledTimes(1);
    expect(flow.radio).not.toBe(old);
    expect(flow.radio?.waitSec).toBeGreaterThan(0);
    ctx.currentTime = 6;
    sound.setPaused(false);
    sound.syncRadio(flow.radio);
    sound.syncRadio(flow.radio);
    expect(start.mock.calls).toEqual([[5, 0], [6, 0]]);
    expect(flow.radio).toMatchObject({ ...line, remainingSec: line.durationSec, waitSec: 0 });
    expect(flow.queuedRadio).toEqual([]);
    session.step(FIXED_DT, input());
    session.step(FIXED_DT, input());
    expect(session.takeEvents().filter(e => e.type === 'radio')).toEqual([
      { type: 'radio', id: line.id, serial: serial + 1 },
    ]);
    expect(storage.dump()).toEqual(saved);
  });

  it.each(['WAYPOINTS', 'FINAL'] as const)('replays the %s checkpoint call once', phase => {
    const { session, state } = launchSuffolk();
    skipTakeoff(state, session);
    if (phase === 'FINAL') {
      session.suffolk.flow.phase = 'CLEARANCE';
      passClearance(state, session);
    }
    const { flow } = session.suffolk;
    const serial = flow.radioSerial;
    session.takeEvents();
    session.pause();
    session.restartCheckpointFromPause();
    session.step(FIXED_DT, input());
    expect(session.takeEvents().filter(e => e.type === 'radio')).toEqual([
      { type: 'radio', id: phase === 'FINAL' ? 'suf_final' : 'suf_rings', serial: serial + 1 },
    ]);
    expect(flow.queuedRadio).toEqual([]);
  });

  it('launches from Suffolk briefing on the runway, takes off with real flight controls and plays suf_takeoff', () => {
    const { state, session, mgr } = makeSession();
    session.newGame('suffolk');
    expect(state.mission.screen).toBe('briefing');
    expect(getChapter(state)).toBe('suffolk');
    session.launchMission();
    expect(state.mission.screen).toBe('mission');
    expect(state.mission.state).toBe('SUFFOLK_TAKEOFF');
    expect(state.player.isOnGround).toBe(true);
    expect(state.player.pos.x).toBe(SUFFOLK_LAYOUT.runwayStart.x);
    expect(state.player.pos.z).toBeCloseTo(SUFFOLK_LAYOUT.runwayStart.z, 5);
    expect(session.suffolk.phase).toBe('TAKEOFF');
    const saved = mgr.loadSave()!;
    expect(saved.mission_id).toBe('suffolk');
    expect(saved.checkpoint_id).toBe('suffolk_takeoff');
    expect(saved.state).toBe(stateIndex('SUFFOLK_TAKEOFF'));
    expect(saved.progress?.phase).toBe('SUFFOLK_TAKEOFF');
    expect(validateAndNormalize(saved).ok).toBe(true);

    // First fixed step drains the suf_takeoff radio cue.
    session.step(FIXED_DT, input());
    const events = session.takeEvents();
    expect(events.some((e) => e.type === 'radio' && e.id === 'suf_takeoff')).toBe(true);

    state.mission.touchAssist = true;
    for (let frame = 0; frame < (SUFFOLK_RADIO_LINES.suf_takeoff.durationSec + 0.1) / FIXED_DT; frame += 1) session.step(FIXED_DT, input());
    expect(state.player.throttle).toBe(0);
    expect(state.player.speed).toBe(0);
    expect(state.player.pos).toEqual(SUFFOLK_CONFIG.takeoffSpawn);

    // Real takeoff: full throttle, then rotate once above rotate speed.
    let tookOff = false;
    for (let i = 0; i < Math.round(25 / FIXED_DT); i += 1) {
      const p = state.player;
      const pitch = !p.isOnGround || p.speed >= 38 ? 1 : 0;
      session.step(FIXED_DT, input({ throttleDelta: 1, pitch }));
      if (session.suffolk.phase === 'WAYPOINTS') {
        tookOff = true;
        break;
      }
    }
    expect(tookOff).toBe(true);
    expect(state.mission.state).toBe('SUFFOLK_WAYPOINTS');
    expect(state.player.pos.y).toBeGreaterThan(SUFFOLK_CONFIG.takeoffCompleteAltitude);
    expect(session.suffolk.flow.radio?.id).toBe('suf_rings');
    expect(state.mission.objectives.completed).toContain('suffolk_takeoff');
    // Phase transition autosaves progress at the same checkpoint (once per transition).
    expect(mgr.loadSave()!.progress?.phase).toBe('SUFFOLK_WAYPOINTS');
    expect(mgr.loadSave()!.checkpoint_id).toBe('suffolk_takeoff');
  });

  it('runs rings -> gunnery -> bullseye bomb + recovery -> clearance -> debrief -> Piave briefing handoff', () => {
    const { state, session, mgr } = launchSuffolk();
    state.mission.invincible = true;
    skipTakeoff(state, session);
    const writesAfterTakeoff = state.save.writeCount;

    passRings(state, session);
    const ringEvents = session.takeEvents();
    expect(ringEvents.filter((e) => e.type === 'sfx' && e.key === 'navRingPass')).toHaveLength(4);
    expect(state.mission.objectives.progress.suffolk_rings).toBe(4);
    expect(session.suffolk.getRingState('ring_1')).toBe('passed');
    expect(session.suffolk.getRingState('ring_4')).toBe('passed');
    expect(session.suffolk.getRingState('ring_clearance')).toBe('upcoming');
    expect(session.suffolk.flow.radio?.id).toBe('suf_gunnery');
    flushSuffolkRadio(session);
    expect(state.save.writeCount).toBe(writesAfterTakeoff + 1);

    // Gun down 3 panels through real bullet hits (one 8-round volley kills a 9 hp panel).
    for (let i = 0; i < 3; i += 1) {
      const panel = session.suffolk.combat.panels.find((p) => !p.destroyed)!;
      let guard = 0;
      while (!panel.destroyed && guard < 300) {
        place(state, panel.pos.x, 20, panel.pos.z - 250);
        state.player.rotationDeg.x = Math.atan2(panel.pos.y - state.player.pos.y, 250) * RAD_TO_DEG;
        // Bypass the ground-crash check for the static test pose; combat runs after flight.
        state.mission.invincible = true;
        session.step(FIXED_DT, input({ fire: true }));
        guard += 1;
      }
      expect(panel.destroyed).toBe(true);
    }
    expect(countSuffolkPanelsDestroyed(session.suffolk.combat)).toBeGreaterThanOrEqual(3);
    expect(session.suffolk.phase).toBe('DIVE_BOMB');
    expect(session.suffolk.flow.radio?.id).toBe('suf_bombing');
    expect(state.mission.objectives.completed).toContain('suffolk_gunnery');
    expect(mgr.loadSave()!.progress?.phase).toBe('SUFFOLK_DIVE_BOMB');

    // Drop a real bomb on the bullseye (aligns via ballistic prediction).
    dropBombAtBullseye(state, session);
    expect(session.suffolk.phase).toBe('CLEARANCE');
    expect(session.suffolk.flow.bombDrop?.qualified).toBe(true);
    expect(session.suffolk.flow.bombDrop?.recovered).toBe(true);
    expect(session.suffolk.flow.bombDrop!.impact.distance).toBeLessThanOrEqual(
      SUFFOLK_CONFIG.bullseyeQualifyRadius,
    );
    expect(hasCue(session.suffolk.flow, 'suf_clearance')).toBe(true);
    expect(SUFFOLK_RADIO_LINES.suf_clearance.captionOnly).toBeFalsy();
    expect(SUFFOLK_RADIO_LINES.suf_clearance.text).toBe('Na mosca! Passe pelo portão.');
    flushSuffolkRadio(session);
    expect(state.mission.objectives.completed).toContain('suffolk_bomb');
    const bombEvents = session.takeEvents();
    expect(bombEvents.some((e) => e.type === 'sfx' && e.key === 'rangeBullseyeHit')).toBe(true);
    const dust = session.suffolk.consumeBullseyeDust();
    expect(dust).not.toBeNull();
    expect(Math.hypot(dust!.x - SUFFOLK_CONFIG.bullseye.x, dust!.z - SUFFOLK_CONFIG.bullseye.z)).toBeLessThanOrEqual(
      SUFFOLK_CONFIG.bullseyeQualifyRadius,
    );

    const impact = session.suffolk.combat.lastBullseyeImpact;
    expect(impact).not.toBeNull();
    passClearance(state, session);
    expect(session.suffolk.combat.lastBullseyeImpact).toBe(impact);
    expect(mgr.loadSave()!.progress?.phase).toBe('SUFFOLK_FINAL');
    expect(state.mission.objectives.completed).toContain('suffolk_clearance');
    expect(mgr.getUnlockedChapters()).toEqual(['prologue', 'suffolk']);
    const score = state.mission.score;
    const finalWrites = state.save.writeCount;
    touchDownAndStop(state, session);
    expect(state.mission.score).toBe(score);
    expect(state.save.writeCount).toBe(finalWrites + 1);
    expect(session.suffolk.phase).toBe('DEBRIEF');
    expect(state.mission.screen).toBe('debrief');
    expect(state.mission.state).toBe('SUFFOLK_DEBRIEF');
    expect(session.suffolk.getRingState('ring_clearance')).toBe('passed');
    const debrief = session.getSuffolkDebrief()!;
    expect(debrief).toMatchObject({
      ringsPassed: 4,
      ringsTotal: 4,
      panelsDestroyed: 3,
      panelsTotal: 6,
      panelsRequired: 3,
      clearancePassed: true,
      pilotsLost: 0,
    });
    expect(debrief.bombDirect).toBe(true);
    expect(debrief.learned.length).toBeGreaterThanOrEqual(4);
    expect(debrief.missionTimeText).toMatch(/^\d{2}:\d{2}$/);
    expect(mgr.loadSave()!.mission_id).toBe('suffolk');
    expect(mgr.loadSave()!.progress?.phase).toBe('SUFFOLK_DEBRIEF');

    // Debrief -> Piave briefing: campaign boundary written exactly once.
    const writesBeforeHandoff = state.save.writeCount;
    expect(session.completeSuffolkDebrief()).toBe(true);
    expect(state.mission.screen).toBe('briefing');
    expect(getChapter(state)).toBe('piave');
    expect(state.mission.state).toBe('PIAVE_BRIEFING');
    expect(state.save.writeCount).toBe(writesBeforeHandoff + 1);
    const boundary = mgr.loadSave()!;
    expect(boundary.mission_id).toBe('piave');
    expect(boundary.checkpoint_id).toBe('piave_briefing');
    expect(boundary.state).toBe(stateIndex('PIAVE_BRIEFING'));
    expect(boundary.campaign.mission_index).toBe(0);
    expect(boundary.campaign.completed).toBeUndefined();
    expect(validateAndNormalize(boundary).ok).toBe(true);
    expect(mgr.hasSave()).toBe(true);
    // Repeating the handoff is a no-op.
    expect(session.completeSuffolkDebrief()).toBe(false);
    expect(state.save.writeCount).toBe(writesBeforeHandoff + 1);

    // Piave briefing launch starts Piave Mission 1 cleanly (takeoff), not auto-started before briefing.
    session.launchMission();
    expect(state.mission.screen).toBe('mission');
    expect(state.mission.state).toBe('TAKEOFF');
    expect(session.suffolk.active).toBe(false);
    const takeoff = mgr.loadSave()!;
    expect(takeoff.mission_id).toBe('piave');
    expect(takeoff.checkpoint_id).toBe('takeoff');
  });

  it('Continue from a piave_briefing save shows Piave briefing and launches Piave takeoff', () => {
    const { state, session, mgr } = launchSuffolk();
    state.mission.invincible = true;
    skipTakeoff(state, session);
    passRings(state, session);
    destroyPanelsViaCombat(session, 3);
    place(state, 0, 140, 3050);
    session.step(FIXED_DT, input());
    expect(session.suffolk.phase).toBe('DIVE_BOMB');
    dropBombAtBullseye(state, session);
    expect(session.suffolk.phase).toBe('CLEARANCE');
    passClearance(state, session);
    touchDownAndStop(state, session);
    expect(session.completeSuffolkDebrief()).toBe(true);
    expect(getChapter(state)).toBe('piave');

    const second = createMissionSession(createInitialGameState(), { saveManager: mgr });
    second.bootToMenu();
    expect(second.state.save.continueVisible).toBe(true);
    expect(second.continueFromMenu()).toBe(true);
    expect(second.state.mission.screen).toBe('briefing');
    expect(getChapter(second.state)).toBe('piave');
    expect(second.state.mission.pendingCheckpointId).toBe('piave_briefing');
    second.launchMission();
    expect(second.state.mission.screen).toBe('mission');
    expect(second.state.mission.state).toBe('TAKEOFF');
    expect(second.state.mission.checkpointId).toBe('takeoff');
    expect(mgr.loadSave()!.checkpoint_id).toBe('takeoff');
    expect(mgr.loadSave()!.mission_id).toBe('piave');
  });

  function reachDive() {
    const ctx = launchSuffolk();
    const { state, session } = ctx;
    state.mission.score = 4;
    skipTakeoff(state, session);
    passRings(state, session);
    destroyPanelsViaCombat(session, SUFFOLK_CONFIG.gunneryRequired);
    state.player.ammo = 312;
    place(state, 0, 140, 3050);
    session.step(FIXED_DT, input());
    expect(state.mission.score).toBe(7);
    return ctx;
  }

  it.each([false, true])('separates spent-rack retry from mission restart (Continue %s)', resume => {
    const ctx = reachDive();
    const { mgr } = ctx;
    const state = resume ? createInitialGameState() : ctx.state;
    const session = resume ? createMissionSession(state, { saveManager: mgr }) : ctx.session;
    if (resume) {
      expect(session.continueFromMenu()).toBe(true);
      session.launchMission();
    }
    const m = state.mission;
    killCurrentPilot(state);
    const roster = [...m.deadPilots];
    for (const restart of [false, true]) {
      session.step(FIXED_DT, input());
      for (let i = 0; i < BOMB_CONFIG.count; i++) dropBombAtBullseye(state, session, 120, 0);
      expect(m.screen).toBe('out_of_ordnance');
      if (restart) expect(session.restartMissionFromOutOfOrdnance()).toBe(true);
      else expect(session.returnToCheckpointFromOutOfOrdnance()).toBe(true);
      expect(m.score).toBe(restart ? 4 : 7);
      expect(session.suffolk.phase).toBe(restart ? 'TAKEOFF' : 'DIVE_BOMB');
      expect(session.suffolk.combat.bombsRemaining).toBe(BOMB_CONFIG.count);
      if (!restart) expect(state.player.ammo).toBe(312);
      expect(m).toMatchObject({ pilotIndex: 1, deadPilots: roster, pilotsLostThisMission: 1 });
    }
    expect(mgr.loadSave()?.campaign).toMatchObject({ score: 4, pilots_lost_this_mission: 1 });
    skipTakeoff(state, session);
    expect(m.score).toBe(5);
  });

  it('keeps Dive intact when Clearance fails, then retries locally and crashes', () => {
    const { state, session, storage, mgr } = reachDive();
    const before = storage.getItem(mgr.key);
    const dive = mgr.loadSave()!;
    const write = storage.setItem.bind(storage);
    const spy = vi.spyOn(storage, 'setItem').mockImplementation((key, value) => {
      if (key === mgr.key) throw new Error('quota');
      write(key, value);
    });
    dropBombAtBullseye(state, session);
    spy.mockRestore();
    expect(session.suffolk.flow.banner?.text).toContain('Bombardeio');
    expect(storage.getItem(mgr.key)).toBe(before);
    expect(storage.getItem(mgr.tmpKey)).toBeNull();
    session.pause();
    session.restartCheckpointFromPause();
    expect(session.suffolk.phase).toBe('CLEARANCE');
    expect(state.mission.score).toBe(8);
    session.suffolk.crashPlayer(state);
    expect(mgr.loadSave()).toEqual(dive);
    expect(state.save.lastWriteOk).toBe(false);
    state.mission.deathsAtCheckpoint = state.mission.maxDeathsAtCheckpoint - 1;
    state.player.isDead = false;
    session.suffolk.crashPlayer(state);
    expect(mgr.loadSave()).toEqual({
      ...dive,
      campaign: { ...dive.campaign, pilot_index: 1, dead_pilots: state.mission.deadPilots, pilots_lost_this_mission: 1 },
    });
    expect(state.save.lastWriteOk).toBe(false);
  });

  it.each([true, false])('starts Final fresh after two Clearance crashes (Final saved %s)', saved => {
    const { state, session, storage, mgr } = reachDive();
    killCurrentPilot(state);
    dropBombAtBullseye(state, session);
    const pilot = state.mission.pilotIndex;
    const roster = [...state.mission.deadPilots];
    function crashAndRetry() {
      session.killPlayer();
      for (let frame = 0; frame < (SUFFOLK_CONFIG.respawnDelaySec + 0.1) / FIXED_DT && state.player.isDead; frame++) {
        session.step(FIXED_DT, input());
      }
      expect(state.player.isDead).toBe(false);
    }
    crashAndRetry();
    crashAndRetry();
    expect(mgr.loadSave()).toMatchObject({ progress: { phase: 'SUFFOLK_CLEARANCE' }, deaths_at_checkpoint: 2 });
    const before = storage.dump();
    if (!saved) vi.spyOn(mgr, 'saveSnapshot').mockReturnValueOnce(false);
    passClearance(state, session);
    expect(state.player.pos).toEqual(SUFFOLK_RETURN.final.pos);
    expect(state.mission).toMatchObject({ deathsAtCheckpoint: 0, pilotIndex: pilot, deadPilots: roster, pilotsLostThisMission: 1 });
    if (saved) {
      expect(mgr.loadSave()).toMatchObject({ progress: { phase: 'SUFFOLK_FINAL' }, deaths_at_checkpoint: 0 });
    } else {
      expect(session.suffolk.flow.banner?.title).toBe('FALHA AO SALVAR');
      expect(storage.dump()).toEqual(before);
    }
    const score = state.mission.score;
    crashAndRetry();
    expect(session.suffolk.phase).toBe('FINAL');
    expect(state.player.health).toBe(state.player.maxHealth);
    expect(state.mission).toMatchObject({ score, deathsAtCheckpoint: 1, pilotIndex: pilot, deadPilots: roster });
    if (saved) {
      const resumed = createMissionSession(createInitialGameState(), { saveManager: mgr });
      resumed.bootToMenu();
      expect(resumed.continueFromMenu()).toBe(true);
      expect(resumed.suffolk.phase).toBe('FINAL');
      expect(resumed.state.mission).toMatchObject({ deathsAtCheckpoint: 1, pilotIndex: pilot, deadPilots: roster });
    } else {
      expect(storage.dump()).toEqual(before);
    }
  });

  it('fails the last miss in DIVE_BOMB but waits for recovery after a hit', () => {
    const { state, session } = launchSuffolk();
    state.mission.invincible = true;
    skipTakeoff(state, session);
    passRings(state, session);
    destroyPanelsViaCombat(session, 3);
    place(state, 0, 140, 3050);
    session.step(FIXED_DT, input());
    expect(session.suffolk.phase).toBe('DIVE_BOMB');

    // First bomb lands far from the bullseye (+120 m): no progress, one bomb left.
    dropBombAtBullseye(state, session, 120, 0);
    expect(session.suffolk.phase).toBe('DIVE_BOMB');
    expect(session.suffolk.flow.bombDrop).toBeNull();
    expect(session.suffolk.combat.bombsRemaining).toBe(1);

    dropBombAtBullseye(state, session, 120, 0);
    expect(session.suffolk.combat.bombsRemaining).toBe(0);
    expect(state.mission.screen).toBe('out_of_ordnance');
    expect(session.returnToCheckpointFromOutOfOrdnance()).toBe(true);
    expect(session.suffolk.phase).toBe('DIVE_BOMB');
    expect(session.suffolk.combat.bombsRemaining).toBe(BOMB_CONFIG.count);
    session.step(FIXED_DT, input());
    session.suffolk.combat.bombsRemaining = 1;

    // Qualifying drop while flying low: waits for recovery above minimum altitude.
    const { z: releaseZ } = computeReleasePoint(SUFFOLK_CONFIG.bullseye.x, SUFFOLK_CONFIG.bullseye.z);
    place(state, SUFFOLK_CONFIG.bullseye.x, 140, releaseZ);
    session.step(FIXED_DT, input({ bomb: true }));
    session.step(FIXED_DT, input({ bomb: false }));
    let hitRegistered = false;
    for (let i = 0; i < Math.round(12 / FIXED_DT); i += 1) {
      // Keep the player low (below recovery altitude) while the bomb falls and hits.
      place(state, 0, 22, releaseZ + 60, { speed: 50 });
      state.player.altitudeAgl = 20;
      session.step(FIXED_DT, input());
      if (session.suffolk.flow.bombDrop?.qualified) {
        hitRegistered = true;
        break;
      }
    }
    expect(hitRegistered).toBe(true);
    expect(session.suffolk.phase).toBe('DIVE_BOMB');
    // Climb above the recovery altitude -> CLEARANCE.
    place(state, 0, 140, releaseZ + 200);
    session.step(FIXED_DT, input());
    expect(session.suffolk.phase).toBe('CLEARANCE');
  });

  it('death and retry in Suffolk return to a Suffolk checkpoint (saved phase), never Piave/Prologue', () => {
    const { state, session, mgr } = launchSuffolk();
    state.mission.invincible = true;
    skipTakeoff(state, session);
    const ring1 = SUFFOLK_CONFIG.navRings[0]!;
    place(state, ring1.x, ring1.y, ring1.z);
    session.step(FIXED_DT, input());
    expect(session.suffolk.flow.nextRingIndex).toBe(1);

    session.killPlayer();
    expect(state.player.isDead).toBe(true);
    expect(state.mission.deathsAtCheckpoint).toBe(1);
    const afterDeath = mgr.loadSave()!;
    expect(afterDeath.mission_id).toBe('suffolk');
    expect(afterDeath.checkpoint_id).toBe('suffolk_takeoff');
    expect(afterDeath.deaths_at_checkpoint).toBe(1);

    for (let i = 0; i < Math.round((SUFFOLK_CONFIG.respawnDelaySec + 0.1) / FIXED_DT); i += 1) {
      if (!state.player.isDead) break;
      session.step(FIXED_DT, input());
    }
    expect(state.player.isDead).toBe(false);
    expect(state.mission.screen).toBe('mission');
    expect(getChapter(state)).toBe('suffolk');
    expect(session.suffolk.active).toBe(true);
    // Respawn returns to the start of the saved phase (WAYPOINTS), not Piave/Prologue.
    expect(session.suffolk.phase).toBe('WAYPOINTS');
    expect(state.mission.state).toBe('SUFFOLK_WAYPOINTS');
    expect(state.player.pos).toEqual({ x: 0, y: 120, z: 300 });
    expect(state.player.health).toBe(state.player.maxHealth);

    // Pause-menu restart returns to the saved phase checkpoint with no death/save writes.
    const writes = state.save.writeCount;
    place(state, ring1.x, ring1.y, ring1.z);
    session.step(FIXED_DT, input());
    expect(session.suffolk.flow.nextRingIndex).toBe(1);
    expect(session.pause()).toBe(true);
    expect(session.restartCheckpointFromPause()).toBe(true);
    expect(session.suffolk.phase).toBe('WAYPOINTS');
    expect(session.suffolk.flow.nextRingIndex).toBe(0);
    expect(state.save.writeCount).toBe(writes);
  });

  it('Continue resumes Suffolk at the saved progress phase with rings restored', () => {
    const { state, session, mgr } = launchSuffolk();
    state.mission.invincible = true;
    skipTakeoff(state, session);
    passRings(state, session);
    expect(session.suffolk.phase).toBe('GUNNERY');
    session.returnToMenu();
    expect(state.mission.screen).toBe('menu');

    const second = createMissionSession(createInitialGameState(), { saveManager: mgr });
    second.bootToMenu();
    expect(second.continueFromMenu()).toBe(true);
    expect(second.state.mission.screen).toBe('briefing');
    expect(getChapter(second.state)).toBe('suffolk');
    expect(second.state.mission.pendingCheckpointId).toBe('suffolk_takeoff');

    second.launchMission();
    expect(second.state.mission.screen).toBe('mission');
    expect(second.state.mission.state).toBe('SUFFOLK_GUNNERY');
    expect(second.suffolk.phase).toBe('GUNNERY');
    expect(second.suffolk.getRingState('ring_1')).toBe('passed');
    expect(second.suffolk.getRingState('ring_4')).toBe('passed');
    expect(second.suffolk.getRingState('ring_clearance')).toBe('upcoming');
    expect(second.state.player.pos).toEqual({ x: 0, y: 125, z: 2350 });
  });
});

describe('Suffolk landing checkpoint', () => {
  function enterFinal() {
    const ctx = launchSuffolk();
    ctx.session.suffolk.flow.phase = 'CLEARANCE';
    return ctx;
  }

  it('credits a fast gate while clearance waits for audio unlock and plays the full call once', () => {
    const { state, session } = enterFinal();
    const { flow } = session.suffolk;
    flushSuffolkRadio(session);
    const line = SUFFOLK_RADIO_LINES.suf_final;
    playSuffolkRadio(flow, SUFFOLK_RADIO_LINES.suf_clearance);
    const sound = new SoundEngine();
    sound.syncRadio(flow.radio);
    const gate = SUFFOLK_CONFIG.clearanceRing;
    place(state, gate.x, gate.y, gate.z);
    session.step(FIXED_DT, input());
    expect(flow.radio).toMatchObject(line);
    sound.syncRadio(flow.radio);
    for (let i = 0; i < 1.2 / FIXED_DT; i++) session.step(FIXED_DT, input({ roll: 0.1 }));
    expect(flow.phase).toBe('FINAL');
    expect(flow.clearancePassed).toBe(true);
    expect(flow.radio?.remainingSec).toBe(line.durationSec);
    expect(state.player.rollRate).not.toBe(0);
    const start = vi.fn();
    const ctx = { currentTime: 5, state: 'suspended', createBufferSource: () => ({ start, connect: vi.fn() }),
      createGain: () => ({ gain: {}, connect: vi.fn() }) };
    Object.assign(sound, { ctx, master: {}, radioBuffers: new Map([[line.id, { duration: line.durationSec }]]) });
    sound.syncRadio(flow.radio);
    expect(start).not.toHaveBeenCalled();
    ctx.state = 'running';
    sound.syncRadio(flow.radio);
    sound.syncRadio(flow.radio);
    expect(start).toHaveBeenCalledExactlyOnceWith(5, 0);
    expect(flow.radio?.waitSec).toBe(0);
    expect(flow.radio?.remainingSec).toBe(line.durationSec);
  });

  it('cuts to a stable final once and preserves the flight through the tower call', () => {
    const { state, session, mgr } = enterFinal();
    const { player } = state;
    const { flow, runwaySpawnRevision } = session.suffolk;
    flushSuffolkRadio(session);
    playSuffolkRadio(flow, SUFFOLK_RADIO_LINES.suf_clearance);
    const radio = flow.radio;
    const gate = SUFFOLK_CONFIG.clearanceRing;
    place(state, gate.x, gate.y, gate.z);
    player.rotationDeg.x = 8;
    player.propAngle = 1;
    player.health -= 20;
    player.ammo -= 10;
    state.mission.deathsAtCheckpoint = 2;
    const pilot = state.mission.pilotIndex;
    const score = state.mission.score;
    const elapsed = flow.elapsedSec;
    session.suffolk.combat.bombsRemaining = 1;
    session.takeEvents();
    session.step(FIXED_DT, input({ roll: 1, pitch: 1, lookYaw: 1, throttleDelta: 1 }));
    expect(flow.phase).toBe('FINAL');
    const { final, runway } = SUFFOLK_RETURN;
    expect(player).toMatchObject({
      pos: final.pos, prevPos: final.pos, throttle: final.throttle, speed: final.speed,
      rotationDeg: { x: final.pitch, y: runway.headingDeg, z: 0 },
      pitchRate: 0, rollRate: 0, lookYawDeg: 0, prevLookYawDeg: 0, crashGraceTimer: 0,
    });
    expect(player.prevRotationDeg).toEqual(player.rotationDeg);
    expect(player.velocity.z).toBeLessThan(0);
    expect(player.velocity.y).toBeLessThan(0);
    expect(session.suffolk.combat.bombsRemaining).toBe(1);
    expect(state.mission).toMatchObject({ pilotIndex: pilot, score: score + 1, deathsAtCheckpoint: 0 });
    expect(mgr.loadSave()).toMatchObject({
      player: { health: player.health, position: [final.pos.x, final.pos.y, final.pos.z] },
      deaths_at_checkpoint: 0, flags: { loadout: { ammo: player.ammo, bombs: 1 } },
    });
    expect(player.propAngle).not.toBe(0);
    expect(player.health).toBe(player.maxHealth - 20);
    expect(player.ammo).toBe(player.maxAmmo - 10);
    expect(flow.elapsedSec).toBeCloseTo(elapsed + FIXED_DT);
    state.mission.touchAssist = true;
    expect(flow.radio).not.toBe(radio);
    expect(flow.radio?.text).toBe('Alinhe com a pista. Faça o pouso e pare.');
    for (let tick = 1; tick * FIXED_DT < SUFFOLK_RADIO_LINES.suf_final.durationSec; tick++) {
      expect(flow.radio?.id).toBe('suf_final');
      session.step(FIXED_DT, input());
    }
    expect(flow.landing.phase).toBe('final');
    expect(session.suffolk.runwaySpawnRevision).toBe(runwaySpawnRevision + 1);
    expect(session.takeEvents().some(event => event.type === 'radio_stop')).toBe(false);
    session.step(FIXED_DT, input());
    expect(flow.radio).toBeNull();
    session.step(FIXED_DT, input({ reset: true }));
    expect(session.suffolk.runwaySpawnRevision).toBe(runwaySpawnRevision + 2);
    expect(player.pos).toEqual(SUFFOLK_RETURN.final.pos);
  });

  it('leaves a missed gate in Clearance until the pilot comes back', () => {
    const { state, session, storage } = enterFinal();
    const gate = SUFFOLK_CONFIG.clearanceRing;
    const revision = session.suffolk.runwaySpawnRevision;
    const before = storage.dump();
    place(state, gate.x + SUFFOLK_CONFIG.ringPassRadius + 1, gate.y, gate.z);
    session.step(FIXED_DT, input());
    expect(session.suffolk.phase).toBe('CLEARANCE');
    expect(session.suffolk.runwaySpawnRevision).toBe(revision);
    expect(storage.dump()).toEqual(before);
    passClearance(state, session);
    expect(session.suffolk.runwaySpawnRevision).toBe(revision + 1);
    touchDownAndStop(state, session);
  });

  it.each([false, true])('retains the actual Continue destination when Piave fails (stop failed %s)', failStop => {
    const { state, session, storage, mgr } = enterFinal();
    passClearance(state, session);
    const final = storage.getItem(mgr.key);
    const write = storage.setItem.bind(storage);
    const reject = () => vi.spyOn(storage, 'setItem').mockImplementation((key, value) => {
      if (key === mgr.key) throw new Error('quota');
      write(key, value);
    });
    const fault = failStop ? reject() : null;
    touchDownAndStop(state, session);
    const previous = storage.getItem(mgr.key);
    if (failStop) expect(previous).toBe(final);
    const phase = failStop ? 'SUFFOLK_FINAL' : 'SUFFOLK_DEBRIEF';
    expect(state.save.lastCheckpointState).toBe(phase);
    expect(state.save.lastWriteOk).toBe(!failStop);
    const handoff = fault ?? reject();
    expect(session.completeSuffolkDebrief()).toBe(true);
    handoff.mockRestore();
    expect(state.save).toMatchObject({ lastWriteOk: false, lastCheckpointState: phase });
    expect(storage.getItem(mgr.key)).toBe(previous);
    expect(storage.getItem(mgr.tmpKey)).toBeNull();
    const resumed = createMissionSession(createInitialGameState(), { saveManager: mgr });
    expect(resumed.continueFromMenu()).toBe(true);
    if (!failStop) resumed.launchMission();
    expect(resumed.state.mission.state).toBe(phase);
  });

  it('continues straight onto final and leaves the legacy debrief save readable', () => {
    const { state, session, storage, mgr } = enterFinal();
    passClearance(state, session);
    const saved = mgr.loadSave()!;
    const original = storage.dump();
    expect(saved.state).toBe(stateIndex('SUFFOLK_TAKEOFF'));
    expect(saved.progress?.phase).toBe('SUFFOLK_FINAL');
    const resumed = createMissionSession(createInitialGameState(), { saveManager: mgr });
    resumed.bootToMenu();
    expect(resumed.continueFromMenu()).toBe(true);
    expect(resumed.state.mission.screen).toBe('mission');
    expect(resumed.state.player.pos).toEqual(SUFFOLK_RETURN.final.pos);
    expect(resumed.state.player.throttle).toBe(SUFFOLK_RETURN.final.throttle);
    expect(resumed.state.mission.objectives.completed).toContain('suffolk_clearance');
    expect(storage.dump()).toEqual(original);
    touchDownAndStop(resumed.state, resumed);

    expect(mgr.saveSnapshot({
      ...saved,
      player: { ...saved.player, position: [0, 150, 3950], speed: 58 },
      progress: { ...saved.progress!, phase: 'SUFFOLK_DEBRIEF' },
    })).toBe(true);
    resumed.returnToMenu();
    expect(resumed.continueFromMenu()).toBe(true);
    resumed.launchMission();
    expect(resumed.state.mission.screen).toBe('debrief');
    expect(resumed.takeEvents().some(event => event.type === 'mission_complete')).toBe(false);
    expect(resumed.getSuffolkDebrief()?.learned).not.toContain('Pouso alinhado, parada na pista e arremetida com potência');
    expect(resumed.completeSuffolkDebrief()).toBe(true);
    expect(mgr.loadSave()?.checkpoint_id).toBe('piave_briefing');
  });

  it('keeps both storage keys intact through a Preview replay and stop', () => {
    const { state, session, storage, mgr } = enterFinal();
    passClearance(state, session);
    const original = storage.dump();
    const preview = createMissionSession(createInitialGameState(), { saveManager: mgr, previewMissions: true });
    preview.bootToMenu();
    expect(preview.startChapterReplay('suffolk')).toBe(true);
    preview.launchMission();
    preview.suffolk.flow.phase = 'CLEARANCE';
    passClearance(preview.state, preview);
    touchDownAndStop(preview.state, preview);
    expect(preview.completeSuffolkDebrief()).toBe(true);
    expect(storage.dump()).toEqual(original);
  });

  it('charges only one pilot across three final crashes and restores the same final', () => {
    const { state, session, mgr } = enterFinal();
    passClearance(state, session);
    const initialPilot = state.mission.pilotIndex;
    const score = state.mission.score;
    const maxDeaths = state.mission.maxDeathsAtCheckpoint;
    for (let death = 1; death <= maxDeaths; death += 1) {
      session.killPlayer();
      for (let frame = 0; frame < (SUFFOLK_CONFIG.respawnDelaySec + 0.1) / FIXED_DT && state.player.isDead; frame += 1) {
        session.step(FIXED_DT, input());
      }
      expect(state.player.pos).toEqual(SUFFOLK_RETURN.final.pos);
      expect(state.player.health).toBe(state.player.maxHealth);
      expect(state.mission.deathsAtCheckpoint).toBe(death % maxDeaths);
    }
    expect(state.mission.pilotIndex).toBe(initialPilot + 1);
    expect(state.mission.score).toBe(score);
    expect(mgr.loadSave()?.campaign.pilot_index).toBe(initialPilot + 1);
    expect(mgr.loadSave()?.progress?.phase).toBe('SUFFOLK_FINAL');
  });

  it('keeps the fatal hold until game over when the last Suffolk pilot crashes', () => {
    const { state, session, mgr } = enterFinal();
    passClearance(state, session);
    const { mission, player } = state;
    mission.pilotIndex = WORLD_CONFIG.mission.totalPilots - 1;
    mission.pilotsRemaining = 1;
    for (let death = 1; death <= mission.maxDeathsAtCheckpoint; death += 1) {
      session.killPlayer();
      if (death === mission.maxDeathsAtCheckpoint) {
        expect(mission.pilotsRemaining).toBe(0);
        expect(session.pause()).toBe(false);
        expect(session.togglePause()).toBe(false);
        expect(session.restartCheckpointFromPause()).toBe(false);
        session.suffolk.restartCheckpointFromSaved(state);
        session.suffolk.restartPhaseSpawn(state);
        session.step(FIXED_DT, input({ reset: true }));
        expect(player.isDead).toBe(true);
        expect(session.suffolk.respawnTimerSec).toBeGreaterThan(0);
      }
      for (let frame = 0; frame < (SUFFOLK_CONFIG.respawnDelaySec + 0.1) / FIXED_DT; frame += 1) {
        if (session.suffolk.respawnTimerSec <= 0) break;
        session.step(FIXED_DT, input());
      }
    }
    expect(mission.screen).toBe('game_over');
    expect(player.isDead).toBe(true);
    expect(mgr.readStatus().completed).toBe(false);
  });

  it('calls for a go-around on a level late final before the far threshold', () => {
    const { state, session } = enterFinal();
    passClearance(state, session);
    const { runway, startZ, final } = SUFFOLK_RETURN;
    const height = runway.center.y + FLIGHT_CONFIG.wheelHeight + 15;
    const { player } = state;
    place(state, runway.center.x, height, runway.center.z, { yaw: runway.headingDeg, speed: final.speed });
    player.throttle = final.throttle;
    session.step(FIXED_DT, input());
    expect(session.suffolk.flow.landing.phase).toBe('final');

    player.pos.z = startZ + 100;
    expect(runwayReturnTask(runway, session.suffolk.flow.landing, player)).toContain('Potência máxima');
    session.step(FIXED_DT, input());
    expect(session.suffolk.flow.landing.phase).toBe('go_around');
    expect(player.isOnGround).toBe(false);
  });

  it('flies two powered circuit entries without repairing or saving', () => {
    const { state, session, mgr } = enterFinal();
    state.player.health -= 20;
    state.player.ammo -= 10;
    passClearance(state, session);
    const { player } = state;
    const health = player.maxHealth - 20;
    const ammo = player.maxAmmo - 10;
    const writes = state.save.writeCount;
    const score = state.mission.score;
    for (let circuit = 0; circuit < 2; circuit += 1) {
      place(state, SUFFOLK_RETURN.final.pos.x, SUFFOLK_RETURN.final.pos.y, SUFFOLK_RETURN.final.pos.z, {
        speed: SUFFOLK_RETURN.final.speed, yaw: SUFFOLK_RETURN.runway.headingDeg,
      });
      player.rotationDeg.x = 8;
      player.throttle = 1;
      session.step(FIXED_DT, input());
      expect(session.suffolk.flow.landing).toEqual({ phase: 'go_around', circuitLeg: 0 });
      expect(session.suffolk.flow.radio?.id).toBe('suf_go_around');
      for (const [leg, point] of SUFFOLK_RETURN.circuit.entries()) {
        place(state, point.x, point.y, point.z, { yaw: SUFFOLK_RETURN.runway.headingDeg });
        if (leg === SUFFOLK_RETURN.circuit.length - 1) player.throttle = SUFFOLK_RETURN.final.throttle;
        session.step(FIXED_DT, input());
      }
      expect(session.suffolk.flow.landing.phase).toBe('final');
      expect(session.suffolk.flow.radio?.id).toBe('suf_final');
    }
    expect(player.health).toBe(health);
    expect(player.ammo).toBe(ammo);
    expect(state.mission.deathsAtCheckpoint).toBe(0);
    expect(state.mission.score).toBe(score);
    expect(state.save.writeCount).toBe(writes);
    expect(mgr.loadSave()?.progress?.phase).toBe('SUFFOLK_FINAL');
  });

  it.each(['short', 'apron', 'banked', 'misaligned', 'hard', 'fast', 'slow', 'overrun'] as const)(
    'counts %s contact as one death and keeps the earned final',
    (kind) => {
      const { state, session, mgr } = enterFinal();
      passClearance(state, session);
      const { runway, endZ, startZ, final } = SUFFOLK_RETURN;
      const x = kind === 'apron' ? runway.center.x - runway.width : runway.center.x;
      const z = kind === 'short' ? endZ + 1 : kind === 'overrun' ? startZ + 0.01 : runway.center.z;
      const wheelY = runway.center.y + FLIGHT_CONFIG.wheelHeight;
      let speed: number = final.speed;
      if (kind === 'fast') speed = FLIGHT_CONFIG.runway.maxTouchdownSpeed + 4;
      if (kind === 'slow') speed = FLIGHT_CONFIG.liftFullSpeed - 4;
      place(state, x, wheelY + 0.01, z, { yaw: runway.headingDeg, speed, airborne: kind !== 'overrun' });
      const { player } = state;
      player.throttle = final.throttle;
      player.crashGraceTimer = 0;
      player.rotationDeg.x = kind === 'hard' ? -18 : final.pitch;
      if (kind === 'banked') player.rotationDeg.z = FLIGHT_CONFIG.runway.maxBankDeg + 4;
      if (kind === 'misaligned') player.rotationDeg.y += FLIGHT_CONFIG.runway.maxHeadingErrorDeg + 4;
      if (kind === 'overrun') {
        player.takeoffMode = false;
        session.suffolk.flow.landing.phase = 'rollout';
      }
      session.step(FIXED_DT, input());
      expect(player.isDead).toBe(true);
      expect(session.getSuffolkDebrief()).toBeNull();
      expect(mgr.loadSave()?.deaths_at_checkpoint).toBe(1);
      expect(mgr.loadSave()?.progress?.phase).toBe('SUFFOLK_FINAL');
      session.step(FIXED_DT, input());
      expect(state.mission.deathsAtCheckpoint).toBe(1);
    },
  );
});

describe('Suffolk weapons before gunnery', () => {
  it('rewinds a nonzero shortage to the latest viable loadout even in the picker', () => {
    const { state, session, storage } = makeSession();
    const picker = createMissionSession(state, { saveManager: session.save, previewMissions: true });
    const before = storage.dump();
    expect(picker.startChapterReplay('suffolk')).toBe(true);
    picker.launchMission();
    state.player.ammo = 8;
    picker.suffolk.combat.bombsRemaining = 1;
    skipTakeoff(state, picker);
    passRings(state, picker);
    picker.suffolk.combat.bombsRemaining = 0;
    picker.step(FIXED_DT, input());
    expect(state.mission.screen).toBe('out_of_ordnance');
    expect(picker.returnToCheckpointFromOutOfOrdnance()).toBe(true);
    expect(picker.suffolk.phase).toBe('GUNNERY');
    expect(state.player.ammo).toBe(8);
    expect(picker.suffolk.combat.bombsRemaining).toBe(1);
    expect(storage.dump()).toEqual(before);
  });

  it('counts future panels, partial hits, and a single multi-panel blast', () => {
    const { state, session, mgr } = launchSuffolk();
    const { combat } = session.suffolk;
    state.player.ammo = 0;
    combat.bombsRemaining = 1;
    skipTakeoff(state, session);
    combat.bombsRemaining = 0;
    state.player.ammo = 8;
    combat.panels[0]!.health = 6;
    passRings(state, session);
    const resumed = createMissionSession(createInitialGameState(), { saveManager: mgr });
    expect(resumed.continueFromMenu()).toBe(true);
    resumed.launchMission();
    expect(resumed.suffolk.combat.panels[0]!.health).toBe(6);
    expect(resumed.suffolk.combat.bombsRemaining).toBe(0);
    expect(resumed.state.player.ammo).toBe(8);
    resumed.step(FIXED_DT, input());
    expect(resumed.state.mission.screen).toBe('mission');
    resumed.state.player.ammo = 7;
    resumed.step(FIXED_DT, input());
    expect(resumed.state.mission.screen).toBe('out_of_ordnance');
  });
});
