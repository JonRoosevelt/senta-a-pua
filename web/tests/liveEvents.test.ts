import { describe, expect, it } from 'vitest';
import { FLAK_CONFIG, LIVE_EVENTS_CONFIG, TRUCKS_CONFIG, WINGMEN_CONFIG } from '../src/combat/config.ts';
import { stepCombat } from '../src/combat/simulation.ts';
import {
  addShake,
  createCombatState,
  flakBarrageInterval,
  getAimCandidates,
  stepBombsAndBlasts,
  stepFlak,
} from '../src/combat/targets.ts';
import {
  createWingmen,
  stepWingmen,
  syncWingmenToCheckpoint,
  wingmanSlotTarget,
} from '../src/combat/wingmen.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { WORLD_CONFIG } from '../src/core/config.ts';
import { createFlightInput, type FlightInput } from '../src/core/input.ts';
import { createRng } from '../src/core/rng.ts';
import {
  buildWorldRenderState,
  createInitialGameState,
  snapshotPlayerPrevious,
  type GameState,
} from '../src/core/state.ts';
import { RADIO_LINES } from '../src/mission/missionFlow.ts';
import { createMissionSession, type MissionSession } from '../src/mission/session.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { MemoryStorage } from '../src/save/storage.ts';

const FIXED_NOW = 1_700_000_000;
const GROUND_Y = WORLD_CONFIG.runway.y;

function makeInput(partial: Partial<FlightInput> = {}): FlightInput {
  return { ...createFlightInput(), ...partial };
}

function makeSession(): { state: GameState; session: MissionSession; storage: MemoryStorage } {
  const state = createInitialGameState();
  const storage = new MemoryStorage();
  const manager = new SaveManager(storage, { now: () => FIXED_NOW });
  const session = createMissionSession(state, { saveManager: manager });
  session.bootToMenu();
  return { state, session, storage };
}

function stepFor(session: MissionSession, seconds: number, input: FlightInput = makeInput()): void {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i += 1) session.step(FIXED_DT, input);
}

function teleportAir(session: MissionSession, x: number, y: number, z: number, rotY = 180): void {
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
}

describe('Wingmen (Ala 2 / Ala 3) formation state', () => {
  it('starts parked on the runway and takes off / joins in V-formation during FORM_UP', () => {
    const state = createInitialGameState();
    const wingmen = createWingmen();
    expect(wingmen.map((w) => w.callsign)).toEqual(['Ala 2', 'Ala 3']);
    expect(wingmen.every((w) => w.phase === 'GROUND' && !w.active && !w.joined)).toBe(true);

    // While the player is still rolling for takeoff, wingmen hold on the runway.
    for (let i = 0; i < 60; i += 1) stepWingmen(wingmen, state, 'TAKEOFF', FIXED_DT);
    expect(wingmen.every((w) => w.phase === 'GROUND' && !w.active)).toBe(true);

    // Player lifts off near the airfield and enters FORM_UP.
    const p = state.player;
    p.isOnGround = false;
    p.takeoffMode = false;
    p.pos = { x: 0, y: 40, z: 120 };
    p.prevPos = { x: 0, y: 40, z: 120 };
    p.rotationDeg = { x: 4, y: 180, z: 0 };
    p.prevRotationDeg = { x: 4, y: 180, z: 0 };
    p.speed = 55;
    p.velocity = { x: 0, y: 4, z: 55 };

    stepWingmen(wingmen, state, 'FORM_UP', FIXED_DT);
    for (const w of wingmen) {
      expect(w.active).toBe(true);
      expect(w.phase === 'TAKEOFF' || w.phase === 'JOIN').toBe(true);
      expect(w.pos.z).toBeGreaterThan(-640);
      expect(w.speed).toBeGreaterThan(0);
    }
    const zAfterFirst = wingmen.map((w) => w.pos.z);
    for (let i = 0; i < 180; i += 1) {
      stepWingmen(wingmen, state, 'FORM_UP', FIXED_DT);
    }
    for (let i = 0; i < wingmen.length; i += 1) {
      expect(wingmen[i]!.pos.z).toBeGreaterThan(zAfterFirst[i]!);
      expect(wingmen[i]!.speed).toBeGreaterThan(20);
    }

    // Fly the formation: the wingmen climb out, join and hold their V slots.
    for (let i = 0; i < 60 * 12; i += 1) {
      p.prevPos = { ...p.pos };
      p.prevRotationDeg = { ...p.rotationDeg };
      p.pos.z += 55 * FIXED_DT;
      p.pos.y = Math.min(80, p.pos.y + 4 * FIXED_DT);
      stepWingmen(wingmen, state, 'FORM_UP', FIXED_DT);
    }
    for (const w of wingmen) {
      expect(w.joined).toBe(true);
      expect(w.phase).toBe('FORMATION');
      expect(w.active).toBe(true);
      const slot = wingmanSlotTarget(p, w.slot);
      const dist = Math.hypot(w.pos.x - slot.x, w.pos.y - slot.y, w.pos.z - slot.z);
      expect(dist).toBeLessThan(WINGMEN_CONFIG.joinRadius);
      expect(w.prevPos.z).not.toBe(w.pos.z);
      expect(Number.isFinite(w.rotationDeg.y)).toBe(true);
    }
    // Flank V formation ahead of the player (player-local -Z is forward): visible in the chase cam.
    expect(wingmen[0]!.slot).toEqual({ x: -24, y: 3, z: -18 });
    expect(wingmen[1]!.slot).toEqual({ x: 26, y: 2, z: -22 });
    expect(wingmen[0]!.slot.x).toBeLessThan(0);
    expect(wingmen[1]!.slot.x).toBeGreaterThan(0);
    expect(wingmen[0]!.slot.z).toBeLessThan(0);
    expect(wingmen[1]!.slot.z).toBeLessThan(0);
    // World slot lies ahead of the player when flying +Z (yaw 180): local -Z maps to world +Z.
    const slotAhead = wingmanSlotTarget(p, wingmen[0]!.slot);
    expect(slotAhead.z - p.pos.z).toBeGreaterThan(10);
    expect(slotAhead.x - p.pos.x).toBeCloseTo(24, 4);
  });

  it('weaves during combat states and returns to formation on egress', () => {
    const state = createInitialGameState();
    const p = state.player;
    p.isOnGround = false;
    p.takeoffMode = false;
    p.pos = { x: 0, y: 120, z: 2500 };
    p.prevPos = { x: 0, y: 120, z: 2500 };
    p.rotationDeg = { x: 0, y: 180, z: 0 };
    p.prevRotationDeg = { x: 0, y: 180, z: 0 };
    p.speed = 60;
    p.velocity = { x: 0, y: 0, z: 60 };
    const wingmen = createWingmen();
    let root = { phase: '', joined: false, active: false };
    syncWingmenToCheckpoint(wingmen, state, 'TARGET_RUN');
    for (const w of wingmen) {
      expect(w.active).toBe(true);
      expect(w.joined).toBe(true);
      expect(w.phase).toBe('COMBAT');
      const slot = wingmanSlotTarget(p, w.slot);
      expect(w.pos.x).toBeCloseTo(slot.x, 5);
      expect(w.pos.y).toBeCloseTo(slot.y, 5);
      expect(w.pos.z).toBeCloseTo(slot.z, 5);
    }

    let maxOffset = 0;
    let minOffset = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 60 * 5; i += 1) {
      p.prevPos = { ...p.pos };
      p.pos.z += 60 * FIXED_DT;
      stepWingmen(wingmen, state, 'TARGET_RUN', FIXED_DT);
      const w = wingmen[0]!;
      const slot = wingmanSlotTarget(p, w.slot);
      const off = Math.hypot(w.pos.x - slot.x, w.pos.y - slot.y);
      maxOffset = Math.max(maxOffset, off);
      minOffset = Math.min(minOffset, off);
    }
    for (const w of wingmen) {
      expect(w.phase).toBe('COMBAT');
      expect(w.joined).toBe(true);
    }
    expect(maxOffset).toBeGreaterThan(3);
    expect(maxOffset).toBeLessThan(WINGMEN_CONFIG.defs[0]!.weaveAmp + 25);
    expect(minOffset).toBeLessThan(maxOffset);

    // Egress: wingmen stop weaving and re-form on the player's wing.
    for (let i = 0; i < 60 * 6; i += 1) {
      p.prevPos = { ...p.pos };
      p.pos.z -= 60 * FIXED_DT;
      stepWingmen(wingmen, state, 'EGRESS', FIXED_DT);
    }
    for (const w of wingmen) {
      expect(w.phase).toBe('FORMATION');
      expect(w.joined).toBe(true);
      const slot = wingmanSlotTarget(p, w.slot);
      // Exponential pursuit trails a fast mover by ~speed/gain (~23 m at 60 m/s).
      expect(Math.hypot(w.pos.x - slot.x, w.pos.y - slot.y, w.pos.z - slot.z)).toBeLessThan(WINGMEN_CONFIG.joinRadius);
      expect(Math.abs(w.pos.x - slot.x)).toBeLessThan(12);
      expect(Math.abs(w.pos.y - slot.y)).toBeLessThan(12);
    }
    root = { phase: wingmen[0]!.phase, joined: wingmen[0]!.joined, active: wingmen[0]!.active };
    expect(root.active).toBe(true);
  });

  it('exposes wingmen in CombatState and positions them with the player after checkpoint jumps', () => {
    const { state, session } = makeSession();
    session.newGame();
    session.launchMission();
    expect(session.combat.wingmen).toHaveLength(2);
    expect(session.combat.wingmen.every((w) => w.phase === 'GROUND' && !w.active)).toBe(true);

    expect(session.jumpToCheckpoint('navigate')).toBe(true);
    for (const w of session.combat.wingmen) {
      expect(w.active).toBe(true);
      expect(w.joined).toBe(true);
      expect(w.phase).toBe('FORMATION');
      const slot = wingmanSlotTarget(state.player, w.slot);
      expect(w.pos.x).toBeCloseTo(slot.x, 5);
      expect(w.pos.z).toBeCloseTo(slot.z, 5);
      // Field contract for renderers.
      expect(w.prevPos).toBeDefined();
      expect(w.prevRotationDeg).toBeDefined();
      expect(w.callsign.length).toBeGreaterThan(0);
    }

    expect(session.jumpToCheckpoint('target_run')).toBe(true);
    expect(session.combat.wingmen.every((w) => w.phase === 'COMBAT')).toBe(true);
    const before = session.combat.wingmen.map((w) => ({ ...w.pos }));
    stepFor(session, 0.5, makeInput());
    expect(session.flow.state).toBe('TARGET_RUN');
    for (let i = 0; i < session.combat.wingmen.length; i += 1) {
      const w = session.combat.wingmen[i]!;
      expect(w.phase).toBe('COMBAT');
      expect(Number.isFinite(w.rotationDeg.x)).toBe(true);
      expect(Number.isFinite(w.speed)).toBe(true);
      expect(Math.hypot(w.pos.x - before[i]!.x, w.pos.y - before[i]!.y, w.pos.z - before[i]!.z)).toBeGreaterThan(1);
    }
  });

  it('takes off behind the player from a real runway start', () => {
    const { state, session } = makeSession();
    session.newGame();
    session.launchMission();
    stepFor(session, 0.2, makeInput({ throttleDelta: 1 }));
    expect(session.combat.wingmen.every((w) => w.phase === 'GROUND' && !w.active)).toBe(true);
    teleportAir(session, 0, 40, 120, 180);
    state.player.speed = 55;
    state.player.throttle = 0.85;
    state.player.velocity = { x: 0, y: 2, z: 55 };
    stepFor(session, 0.1, makeInput({ throttleDelta: 0 }));
    expect(session.flow.state).toBe('FORM_UP');
    expect(session.combat.wingmen.every((w) => w.active && (w.phase === 'TAKEOFF' || w.phase === 'JOIN'))).toBe(true);
    stepFor(session, 1.5, makeInput({ throttleDelta: 0 }));
    expect(session.combat.wingmen.every((w) => w.speed > 10)).toBe(true);
  });
});

describe('Flak 88 elevated tower hit geometry', () => {
  it('places the Flak target center and aim candidate near the 8.4 m tower gun deck (~9 m)', () => {
    const combat = createCombatState();
    const candidates: Array<{ id: string; pos: { x: number; y: number; z: number } }> = [];
    getAimCandidates(combat, { x: 0, y: 100, z: 2400 }, candidates);
    for (const flak of combat.flaks) {
      const centerY = flak.pos.y + FLAK_CONFIG.hitOffsetY;
      expect(centerY).toBeGreaterThan(8.4);
      expect(centerY).toBeLessThan(10);
      expect(centerY).toBeCloseTo(9.1, 1);
      const candidate = candidates.find((c) => c.id === `flak:${flak.id}`);
      if (candidate) expect(candidate.pos.y).toBeCloseTo(centerY, 5);
    }
    // The two visible emplacements are targetable at tower-top height.
    expect(candidates.some((c) => c.id === 'flak:flak_south')).toBe(true);
    expect(candidates.some((c) => c.id === 'flak:flak_north')).toBe(true);
  });
});

describe('Scripted mid-flight events (recon callouts, smoke beacons, flak barrage, shake)', () => {
  it('spots smoke beacons, reveals Flak by observed fire and reports discovery via pt-BR radio callouts', () => {
    const { state, session } = makeSession();
    session.newGame();
    session.launchMission();
    state.mission.invincible = true;
    const smoke = session.combat.smokeColumns;
    expect(smoke.map((c) => c.id)).toEqual(LIVE_EVENTS_CONFIG.smokeColumns.map((d) => d.id));
    expect(smoke.every((c) => !c.active)).toBe(true);

    // Let the long takeoff cue finish on the runway, then lift off away from the formation point.
    stepFor(session, 9.8, makeInput());
    teleportAir(session, 0, 40, 300, 180);
    state.player.speed = 60;
    state.player.throttle = 0.8;
    state.player.velocity = { x: 0, y: 0, z: 60 };
    stepFor(session, 0.1, makeInput());
    expect(session.flow.state).toBe('FORM_UP');
    expect(session.flow.radio?.text).toBe(RADIO_LINES.formUp.text);
    // Let the formation cue finish, then reach the formation point: FORM_UP -> NAVIGATE.
    stepFor(session, 4.2, makeInput());
    expect(session.flow.state).toBe('FORM_UP');
    teleportAir(session, 0, 100, 975.778, 180);
    state.player.speed = 60;
    state.player.throttle = 0.8;
    state.player.velocity = { x: 0, y: 0, z: 60 };
    stepFor(session, 0.1, makeInput());
    expect(session.flow.state).toBe('NAVIGATE');
    expect(session.flow.radio?.text).toBe(RADIO_LINES.navigate.text);
    expect(smoke.every((c) => !c.active)).toBe(true);
    // The rolling train is inside the 950 m sighting radius: train group discovered, callout queued.
    expect(session.flow.discovered.train).toBe(true);
    expect(session.flow.discovered.flak).toBe(false);

    // Delay elapsed: depot columns light up; the static loco beacon stays off. Flak opens fire ~1.4 s in,
    // revealing the flak group via the wingman callout.
    stepFor(session, 1.6, makeInput());
    expect(session.flow.reconSmokeCuePlayed).toBe(true);
    for (const id of LIVE_EVENTS_CONFIG.reconSmokeIds) {
      const col = smoke.find((c) => c.id === id)!;
      expect(col.active).toBe(true);
      expect(col.startedAtSec).toBeGreaterThan(0);
    }
    expect(smoke.find((c) => c.id === 'beacon_flak')!.active).toBe(false);
    expect(smoke.find((c) => c.id === 'depot_south')!.kind).toBe('depot');
    expect(smoke.find((c) => c.id === 'beacon_loco')!.kind).toBe('beacon');
    expect(session.flow.discovered.flak).toBe(true);
    expect(session.flow.wingFlakCuePlayed).toBe(true);

    // Queued callouts drain in order: train sighting, then the Flak observed-fire warning.
    const heard = new Set<string>();
    for (let i = 0; i < 60 * 12 && session.flow.radio !== null; i += 1) {
      state.player.pos.z = 1000;
      state.player.prevPos.z = 1000;
      session.step(FIXED_DT, makeInput());
      if (session.flow.radio) heard.add(session.flow.radio.text);
    }
    expect(heard.has(RADIO_LINES.discoverTrain.text)).toBe(true);
    expect(heard.has(RADIO_LINES.wingFlak.text)).toBe(true);
    expect(session.flow.radio).toBeNull();
    expect(session.flow.state).toBe('NAVIGATE');

    // Reach the IP south of the bridge: TARGET_RUN; after the recon delay the north-bank beacon lights up.
    teleportAir(session, 0, 100, 1600, 180);
    state.player.speed = 25;
    state.player.throttle = 0.35;
    state.player.velocity = { x: 0, y: 0, z: 25 };
    stepFor(session, 0.1, makeInput());
    expect(session.flow.state).toBe('TARGET_RUN');
    expect(session.flow.radio?.text).toBe(RADIO_LINES.targetRun.text);
    stepFor(session, 1.1, makeInput());
    expect(session.flow.reconFlakCuePlayed).toBe(true);
    const flakSmoke = smoke.find((c) => c.id === 'beacon_flak')!;
    expect(flakSmoke.active).toBe(true);
    expect(flakSmoke.kind).toBe('beacon');
    expect(flakSmoke.startedAtSec).toBeGreaterThan(0);
    expect(smoke.every((c) => c.active || c.id === 'beacon_loco')).toBe(true);
    expect(smoke.find((c) => c.id === 'beacon_loco')!.active).toBe(false);

    // The wingmen's target chatter follows.
    let heardWingTarget = false;
    for (let i = 0; i < 60 * 10 && !heardWingTarget; i += 1) {
      state.player.pos.z = 1600;
      state.player.prevPos.z = 1600;
      session.step(FIXED_DT, makeInput());
      if (session.flow.radio?.text === RADIO_LINES.wingTarget.text) heardWingTarget = true;
    }
    expect(heardWingTarget).toBe(true);
    expect(session.flow.wingTargetCuePlayed).toBe(true);
    expect(RADIO_LINES.wingTarget.text).toContain('Ala Dois');
    expect(RADIO_LINES.wingFlak.text).toContain('Ala Três');
  });

  it('schedules a dynamic Flak barrage: fast bursts then a slow pause, staggered per emplacement', () => {
    const fast = FLAK_CONFIG.barrageFastIntervalSec;
    const slow = FLAK_CONFIG.barrageSlowIntervalSec;
    expect(fast).toBeLessThan(slow);
    expect(flakBarrageInterval(1.0, 0)).toBe(fast);
    expect(flakBarrageInterval(9.0, 0)).toBe(slow);
    expect(flakBarrageInterval(FLAK_CONFIG.barrageCycleSec + 1.0, 0)).toBe(fast);
    // Stagger: gun 1 is offset by 2 s, so at t=6.5 gun 0 is still in its burst window while gun 1 pauses.
    expect(flakBarrageInterval(6.5, 0)).toBe(fast);
    expect(flakBarrageInterval(6.5, 1)).toBe(slow);

    const state = createInitialGameState();
    state.mission.screen = 'mission';
    const combat = createCombatState();
    const rng = createRng(7);
    const player = state.player;
    player.isOnGround = false;
    player.isDead = false;
    player.pos = { x: 80, y: 200, z: 2410 };
    player.prevPos = { ...player.pos };
    player.velocity = { x: 0, y: 0, z: 0 };
    player.speed = 0;
    const shotTimes: number[] = [];
    let lastShots = combat.flaks[0]!.shotsFired;
    const steps = Math.round(22 / FIXED_DT);
    const zeroInput = createFlightInput();
    for (let i = 0; i < steps; i += 1) {
      stepCombat(state, combat, zeroInput, FIXED_DT, rng, GROUND_Y, { onPlayerDamage: () => undefined });
      if (combat.flaks[0]!.shotsFired > lastShots) {
        lastShots = combat.flaks[0]!.shotsFired;
        shotTimes.push((i + 1) * FIXED_DT);
      }
    }
    expect(shotTimes.length).toBeGreaterThanOrEqual(5);
    const gaps: number[] = [];
    for (let i = 1; i < shotTimes.length; i += 1) gaps.push(shotTimes[i]! - shotTimes[i - 1]!);
    // Burst gaps match the fast interval; one gap reaches the slow pause interval.
    expect(Math.abs(gaps[0]! - fast)).toBeLessThan(0.08);
    expect(gaps.some((g) => Math.abs(g - slow) < 0.08)).toBe(true);
    expect(gaps.some((g) => Math.abs(g - fast) < 0.08)).toBe(true);
  });

  it('emits camera shake impulses for nearby Flak bursts and bomb blasts and decays them', () => {
    const combat = createCombatState();
    expect(combat.shakeIntensity).toBe(0);
    addShake(combat, 0.4);
    addShake(combat, 0.2);
    expect(combat.shakeIntensity).toBeCloseTo(0.4, 6);
    addShake(combat, 5);
    expect(combat.shakeIntensity).toBe(1);
    expect(addShake(combat, 0)).toBeUndefined();
    expect(combat.shakeIntensity).toBe(1);

    // Flak burst near the player.
    const state = createInitialGameState();
    state.mission.screen = 'mission';
    const flakCombat = createCombatState();
    const rng = createRng(11);
    const player = state.player;
    player.isOnGround = false;
    player.isDead = false;
    player.pos = { x: 80, y: 200, z: 2410 };
    player.prevPos = { ...player.pos };
    player.velocity = { x: 0, y: 0, z: 0 };
    player.speed = 0;
    let maxFlakShake = 0;
    for (let i = 0; i < Math.round(12 / FIXED_DT); i += 1) {
      stepFlak(flakCombat, player, FIXED_DT, rng, GROUND_Y, () => undefined);
      maxFlakShake = Math.max(maxFlakShake, flakCombat.shakeIntensity);
    }
    expect(maxFlakShake).toBeGreaterThan(0.15);
    expect(maxFlakShake).toBeLessThanOrEqual(1);

    // Bomb blast near the player.
    const bombCombat = createCombatState();
    const bomb = bombCombat.bombs.items[0]!;
    bomb.active = true;
    bomb.pos = { x: 100, y: 30, z: 2500 };
    bomb.prevPos = { ...bomb.pos };
    bomb.vel = { x: 0, y: 0, z: 0 };
    bomb.ttl = 14;
    const watchPos = { x: 100, y: 30, z: 2450 };
    let maxBombShake = 0;
    for (let i = 0; i < Math.round(4 / FIXED_DT); i += 1) {
      stepBombsAndBlasts(bombCombat, FIXED_DT, GROUND_Y, watchPos);
      maxBombShake = Math.max(maxBombShake, bombCombat.shakeIntensity);
    }
    expect(bomb.active).toBe(false);
    expect(maxBombShake).toBeGreaterThan(0.2);

    // Decay through the combat step (2.4/s).
    const decayState = createInitialGameState();
    decayState.mission.screen = 'mission';
    const decayCombat = createCombatState();
    decayCombat.shakeIntensity = 0.8;
    const decayRng = createRng(3);
    const zero = createFlightInput();
    for (let i = 0; i < 6; i += 1) {
      stepCombat(decayState, decayCombat, zero, FIXED_DT, decayRng, GROUND_Y, {
        onPlayerDamage: () => undefined,
      });
    }
    expect(decayCombat.shakeIntensity).toBeCloseTo(0.8 - 2.4 * 6 * FIXED_DT, 3);
    for (let i = 0; i < 40; i += 1) {
      stepCombat(decayState, decayCombat, zero, FIXED_DT, decayRng, GROUND_Y, {
        onPlayerDamage: () => undefined,
      });
    }
    expect(decayCombat.shakeIntensity).toBe(0);
  });

  it('exposes clamped shakeIntensity on WorldRenderState', () => {
    const state = createInitialGameState();
    snapshotPlayerPrevious(state.player);
    expect(buildWorldRenderState(state, 0.5).shakeIntensity).toBe(0);
    expect(buildWorldRenderState(state, 0.5, undefined, 0.42).shakeIntensity).toBeCloseTo(0.42, 6);
    expect(buildWorldRenderState(state, 0.5, undefined, 2).shakeIntensity).toBe(1);
    expect(buildWorldRenderState(state, 0.5, undefined, -1).shakeIntensity).toBe(0);
    expect(buildWorldRenderState(state, 0.5, undefined, Number.NaN).shakeIntensity).toBe(0);
  });

  it('keeps smoke columns, wingmen and shake reset across restoreCheckpoint/restart', () => {
    const { state, session } = makeSession();
    session.newGame();
    session.launchMission();
    teleportAir(session, 0, 100, 975.778, 180);
    state.player.speed = 60;
    state.player.throttle = 0.8;
    state.player.velocity = { x: 0, y: 0, z: 60 };
    stepFor(session, 0.1, makeInput());
    stepFor(session, 2.0, makeInput());
    expect(session.combat.smokeColumns.some((c) => c.active)).toBe(true);
    addShake(session.combat, 0.7);

    expect(session.pause()).toBe(true);
    expect(session.restartCheckpointFromPause()).toBe(true);
    expect(session.flow.state).toBe('NAVIGATE');
    expect(session.combat.smokeColumns.every((c) => !c.active)).toBe(true);
    expect(session.combat.shakeIntensity).toBe(0);
    expect(session.flow.reconSmokeCuePlayed).toBe(false);
    expect(session.combat.wingmen.every((w) => w.active && w.joined && w.phase === 'FORMATION')).toBe(true);
    expect(TRUCKS_CONFIG.count).toBe(6);
  });
});
