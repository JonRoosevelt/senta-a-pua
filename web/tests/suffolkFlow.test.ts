import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput, type FlightInput } from '../src/core/input.ts';
import { createInitialGameState, type GameState } from '../src/core/state.ts';
import { getChapter } from '../src/mission/chapter.ts';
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
      'suf_gunnery',
      'suf_rings',
      'suf_takeoff',
      'suf_wingman',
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
    const recovery = stepSuffolkFlow(flow, { ...air, altitudeAgl: SUFFOLK_CONFIG.diveRecoverMinAltitudeAgl }, 0.1);
    expect(recovery.transition).toBe('CLEARANCE');
    expect(flow.bombDrop?.recovered).toBe(true);
    expect(flow.cuesPlayed.suf_clearance).toBe(true);
    expect(hasCue(flow, 'suf_clearance')).toBe(true);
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
    expect(rClear.transition).toBe('DEBRIEF');
    expect(rClear.ringPassed).toBe('ring_clearance');
    expect(flow.clearancePassed).toBe(true);
    expect(flow.cuesPlayed.suf_wingman).toBe(true);
    expect(hasCue(flow, 'suf_wingman')).toBe(true);
    expect(suffolkRingState(flow, 'ring_clearance')).toBe('passed');
    expect(completeSuffolkFlow(flow)).toBe('DONE');
  });
});

describe('Suffolk tutorial runtime via MissionSession', () => {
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
    flushSuffolkRadio(session);
    expect(state.mission.objectives.completed).toContain('suffolk_bomb');
    const bombEvents = session.takeEvents();
    expect(bombEvents.some((e) => e.type === 'sfx' && e.key === 'rangeBullseyeHit')).toBe(true);
    const dust = session.suffolk.consumeBullseyeDust();
    expect(dust).not.toBeNull();
    expect(Math.hypot(dust!.x - SUFFOLK_CONFIG.bullseye.x, dust!.z - SUFFOLK_CONFIG.bullseye.z)).toBeLessThanOrEqual(
      SUFFOLK_CONFIG.bullseyeQualifyRadius,
    );

    // Pass the clearance ring -> Suffolk debrief screen (campaign boundary not written yet).
    const cring = SUFFOLK_CONFIG.clearanceRing;
    place(state, cring.x, cring.y, cring.z);
    session.step(FIXED_DT, input());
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
    const cring = SUFFOLK_CONFIG.clearanceRing;
    place(state, cring.x, cring.y, cring.z);
    session.step(FIXED_DT, input());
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

  it('missed bombs are resupplied in DIVE_BOMB and recovery altitude gates completion', () => {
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

    // Second bomb also misses: tutorial resupplies one bomb instead of dead-ending.
    dropBombAtBullseye(state, session, 120, 0);
    expect(session.suffolk.phase).toBe('DIVE_BOMB');
    expect(session.suffolk.combat.bombsRemaining).toBe(SUFFOLK_CONFIG.missResupplyBombs);
    expect(session.suffolk.flow.banner?.title).toBe('BOMBA FORA DO ALVO');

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
