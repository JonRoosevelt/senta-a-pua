import { describe, expect, it } from 'vitest';
import { BOMB_CONFIG, TARGETS_CONFIG, WEAPONS_CONFIG } from '../src/combat/config.ts';
import { stepCombat } from '../src/combat/simulation.ts';
import {
  createCombatState,
  getAimCandidates,
  type CombatState,
} from '../src/combat/targets.ts';
import { bombReleaseState, predictBallisticImpact } from '../src/combat/weapons.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { WORLD_CONFIG } from '../src/core/config.ts';
import {
  TOUCH_STICK_DEADZONE,
  applyVirtualStick,
  createFlightInput,
  quadraticStickCurve,
  type FlightInput,
} from '../src/core/input.ts';
import { createRng } from '../src/core/rng.ts';
import {
  createInitialGameState,
  snapshotPlayerPrevious,
  type GameState,
  type PlayerState,
} from '../src/core/state.ts';
import { FLIGHT_CONFIG } from '../src/flight/config.ts';
import { stepPlayerFlight } from '../src/flight/flightModel.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { TOUCH_DEFAULT_THROTTLE } from '../src/platform/touchControls.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { MemoryStorage } from '../src/save/storage.ts';

const GROUND_Y = WORLD_CONFIG.runway.y;
const FIXED_NOW = 1_700_000_000;

function setAirborne(
  player: PlayerState,
  pos: { x: number; y: number; z: number },
  speed: number,
  pitchDeg = 0,
  yawDeg = 180,
  rollDeg = 0,
  throttle = 0.8,
): void {
  player.pos.x = pos.x;
  player.pos.y = pos.y;
  player.pos.z = pos.z;
  player.rotationDeg.x = pitchDeg;
  player.rotationDeg.y = yawDeg;
  player.rotationDeg.z = rollDeg;
  const yawRad = (yawDeg * Math.PI) / 180;
  const pitchRad = (pitchDeg * Math.PI) / 180;
  player.speed = speed;
  player.velocity.x = -Math.sin(yawRad) * Math.cos(pitchRad) * speed;
  player.velocity.y = Math.sin(pitchRad) * speed;
  player.velocity.z = -Math.cos(yawRad) * Math.cos(pitchRad) * speed;
  player.throttle = throttle;
  player.isOnGround = false;
  player.takeoffMode = false;
  player.crashGraceTimer = 0;
  player.pitchRate = 0;
  player.rollRate = 0;
  snapshotPlayerPrevious(player);
}

function stepFlight(player: PlayerState, input: FlightInput, seconds: number, assist: boolean): void {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i += 1) {
    snapshotPlayerPrevious(player);
    stepPlayerFlight(player, input, FIXED_DT, { groundY: GROUND_Y, invincible: true, assist });
  }
}

function makeSession(): { state: GameState; session: ReturnType<typeof createMissionSession>; storage: MemoryStorage } {
  const state = createInitialGameState();
  const storage = new MemoryStorage();
  const manager = new SaveManager(storage, { now: () => FIXED_NOW });
  const session = createMissionSession(state, { saveManager: manager });
  session.bootToMenu();
  return { state, session, storage };
}

function teleportAir(session: ReturnType<typeof createMissionSession>, x: number, y: number, z: number, rotY = 180): void {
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

describe('Touch stick deadzone + quadratic response curve', () => {
  it('uses a 0.12 deadzone and squares the normalized deflection', () => {
    expect(TOUCH_STICK_DEADZONE).toBe(0.12);
    expect(quadraticStickCurve(0)).toBe(0);
    expect(quadraticStickCurve(0.5)).toBeCloseTo(0.25, 6);
    expect(quadraticStickCurve(-0.5)).toBeCloseTo(-0.25, 6);
    expect(quadraticStickCurve(1)).toBe(1);
    expect(quadraticStickCurve(-1)).toBe(-1);

    const out = createFlightInput();
    applyVirtualStick(out, 0.08, -0.07);
    expect(out.roll).toBe(0);
    expect(out.pitch).toBe(0);
    applyVirtualStick(out, 0.12, 0);
    expect(out.roll).toBe(0);

    // Tiny thumb movement just past the deadzone stays fine-grained.
    applyVirtualStick(out, 0.13, 0);
    const expectedSmall = ((0.13 - 0.12) / (1 - 0.12)) ** 2;
    expect(out.roll).toBeCloseTo(expectedSmall, 6);
    expect(out.roll).toBeGreaterThan(0);
    expect(out.roll).toBeLessThan(0.001);

    // Half deflection gives a quarter of full authority.
    applyVirtualStick(out, 0.12 + 0.88 * 0.5, 0);
    expect(out.roll).toBeCloseTo(0.25, 6);
    expect(out.roll).toBeGreaterThan(0);

    // Full deflection stays 1 on both axes and keeps its direction.
    applyVirtualStick(out, 1, 0);
    expect(out.roll).toBeCloseTo(1, 6);
    expect(out.pitch).toBe(0);
    applyVirtualStick(out, 0, 1);
    expect(out.pitch).toBeCloseTo(1, 6);
    applyVirtualStick(out, 0, -1);
    expect(out.pitch).toBeCloseTo(-1, 6);
    applyVirtualStick(out, 3, 4);
    expect(Math.hypot(out.roll, out.pitch)).toBeCloseTo(1, 5);
    expect(out.roll).toBeCloseTo(0.6, 5);
    expect(out.pitch).toBeCloseTo(0.8, 5);

    // Mirror symmetry (left roll / nose down).
    applyVirtualStick(out, -0.56, -0.56);
    const diag = Math.hypot(out.roll, out.pitch);
    expect(out.roll).toBeLessThan(0);
    expect(out.pitch).toBeLessThan(0);
    expect(out.roll).toBeCloseTo(out.pitch, 6);
    expect(diag).toBeCloseTo((((Math.hypot(0.56, 0.56) - 0.12) / 0.88) ** 2), 5);
  });

  it('starts touch throttle ready for takeoff/cruise instead of parked idle', () => {
    expect(TOUCH_DEFAULT_THROTTLE).toBeGreaterThanOrEqual(0.8);
    expect(TOUCH_DEFAULT_THROTTLE).toBeLessThanOrEqual(0.95);
  });
});

describe('Mobile flight assist (auto-level, pitch stabilization, effortless takeoff)', () => {
  it('levels the wings smoothly when the stick is released, only with assist enabled', () => {
    const state = createInitialGameState();
    const p = state.player;
    setAirborne(p, { x: 0, y: 400, z: 0 }, 56, 0, 180, 0);
    const rollIn = createFlightInput();
    rollIn.roll = 1;
    stepFlight(p, rollIn, 0.55, true);
    const bankAtRelease = Math.abs(p.rotationDeg.z);
    expect(bankAtRelease).toBeGreaterThan(35);

    // Without assist, releasing the stick holds the bank.
    const noAssist = createInitialGameState();
    setAirborne(noAssist.player, { x: 0, y: 400, z: 0 }, 56, 0, 180, 0);
    stepFlight(noAssist.player, rollIn, 0.55, false);
    const bankNoAssist = Math.abs(noAssist.player.rotationDeg.z);
    stepFlight(noAssist.player, createFlightInput(), 3, false);
    expect(Math.abs(noAssist.player.rotationDeg.z)).toBeGreaterThan(bankNoAssist * 0.8);

    // With assist, the wings come back toward level.
    stepFlight(p, createFlightInput(), 4, true);
    expect(Math.abs(p.rotationDeg.z)).toBeLessThan(bankAtRelease * 0.18);
    expect(Math.abs(p.rotationDeg.z)).toBeLessThan(6);
    expect(Math.abs(p.rollRate)).toBeLessThan(0.05);
  });

  it('recovers from an inverted attitude when the stick is released', () => {
    const state = createInitialGameState();
    const p = state.player;
    setAirborne(p, { x: 0, y: 500, z: 0 }, 56, 0, 180, 175);
    stepFlight(p, createFlightInput(), 4.5, true);
    const normalizedRoll = Math.abs(((p.rotationDeg.z + 180) % 360) - 180);
    expect(normalizedRoll).toBeLessThan(25);
  });

  it('stabilizes pitch toward the gentle climb/horizon target and climbs when low', () => {
    const cruise = createInitialGameState();
    const p = cruise.player;
    setAirborne(p, { x: 0, y: 300, z: 0 }, 56, 14, 180, 0);
    stepFlight(p, createFlightInput(), 3.5, true);
    expect(p.rotationDeg.x).toBeCloseTo(FLIGHT_CONFIG.assistCruisePitchDeg, 0);
    expect(Math.abs(p.pitchRate)).toBeLessThan(0.02);

    // Diving attitude is pulled back up as well.
    const dive = createInitialGameState();
    setAirborne(dive.player, { x: 0, y: 400, z: 0 }, 56, -18, 180, 0);
    stepFlight(dive.player, createFlightInput(), 3.5, true);
    expect(dive.player.rotationDeg.x).toBeGreaterThan(-6);

    // Low altitude: climbs out instead of sinking into the ground.
    const low = createInitialGameState();
    const lp = low.player;
    setAirborne(lp, { x: 0, y: 30, z: 0 }, 56, 0, 180, 0);
    stepFlight(lp, createFlightInput(), 2.5, true);
    expect(lp.rotationDeg.x).toBeGreaterThan(3);
    expect(lp.velocity.y).toBeGreaterThan(0);
    expect(lp.pos.y).toBeGreaterThan(30);
    expect(lp.isDead).toBe(false);
  });

  it('auto-advances throttle and rotates for takeoff on the runway with zero stick input', () => {
    const assisted = createInitialGameState();
    const p = assisted.player;
    stepFlight(p, createFlightInput(), 14, true);
    expect(p.isOnGround).toBe(false);
    expect(p.pos.y).toBeGreaterThan(20);
    expect(p.speed).toBeGreaterThan(FLIGHT_CONFIG.takeoffClimbSpeed);
    expect(p.throttle).toBeGreaterThan(0.95);

    // The same zero input without assist stays parked.
    const plain = createInitialGameState();
    stepFlight(plain.player, createFlightInput(), 6, false);
    expect(plain.player.isOnGround).toBe(true);
    expect(plain.player.speed).toBe(0);
  });

  it('inverts pitch through the session only when invertPitch is enabled', () => {
    const up = makeSession();
    up.session.newGame();
    up.session.launchMission();
    expect(up.session.jumpToCheckpoint('form_up')).toBe(true);
    const input = createFlightInput();
    input.pitch = 1;
    for (let i = 0; i < 30; i += 1) up.session.step(FIXED_DT, input);
    expect(up.state.player.pitchRate).toBeGreaterThan(0.1);
    expect(up.state.player.rotationDeg.x).toBeGreaterThan(0);

    const inv = makeSession();
    inv.session.newGame();
    inv.session.launchMission();
    expect(inv.session.jumpToCheckpoint('form_up')).toBe(true);
    inv.state.mission.invertPitch = true;
    for (let i = 0; i < 30; i += 1) inv.session.step(FIXED_DT, input);
    expect(inv.state.player.pitchRate).toBeLessThan(-0.1);
    expect(inv.state.player.rotationDeg.x).toBeLessThan(0);
  });
});

describe('Mobile aim assist (.50 cal and bombs)', () => {
  function combatHarness(): {
    state: GameState;
    combat: CombatState;
    rng: ReturnType<typeof createRng>;
    step(input: Partial<FlightInput>, frames: number, touchAssist: boolean): void;
  } {
    const state = createInitialGameState();
    state.mission.screen = 'mission';
    state.mission.invincible = true;
    const combat = createCombatState();
    const rng = createRng(99);
    return {
      state,
      combat,
      rng,
      step(input, frames, touchAssist) {
        for (let i = 0; i < frames; i += 1) {
          stepCombat(
            state,
            combat,
            { ...createFlightInput(), ...input },
            FIXED_DT,
            rng,
            GROUND_Y,
            { onPlayerDamage: () => undefined },
            touchAssist,
          );
        }
      },
    };
  }

  function placeAbovePillar(h: ReturnType<typeof combatHarness>, angleDeg: number): void {
    // Pillar center (80, 8, 2450); player faces -Z at 650 m, nose offset by angleDeg from the target.
    const p = h.state.player;
    const bridge = TARGETS_CONFIG.bridgePos;
    const dz = 650;
    const targetRelY = TARGETS_CONFIG.pillarCenterY - 120;
    const baseAngle = Math.atan2(targetRelY, dz) * (180 / Math.PI);
    const pitchDeg = baseAngle + angleDeg;
    p.pos.x = bridge.x;
    p.pos.y = 120;
    p.pos.z = bridge.z + dz;
    p.rotationDeg.x = pitchDeg;
    p.rotationDeg.y = 0;
    p.rotationDeg.z = 0;
    p.prevRotationDeg.x = pitchDeg;
    p.prevRotationDeg.y = 0;
    p.prevRotationDeg.z = 0;
    p.prevPos.x = p.pos.x;
    p.prevPos.y = p.pos.y;
    p.prevPos.z = p.pos.z;
    p.speed = 55;
    p.throttle = 0.8;
    p.velocity.x = 0;
    p.velocity.y = 0;
    p.velocity.z = -55;
    p.isOnGround = false;
    p.takeoffMode = false;
    p.crashGraceTimer = 0;
    p.ammo = p.maxAmmo;
  }

  it('locks targets inside the wider mobile gun cone and ignores those outside it', () => {
    // ~10.5 deg below the nose: outside desktop 5.5 deg, inside mobile 14 deg.
    const desktop = combatHarness();
    placeAbovePillar(desktop, 10.5);
    desktop.step({ fire: true }, 2, false);
    expect(desktop.combat.lockedTargetId).toBe('');
    expect(desktop.combat.stats.roundsFired).toBeGreaterThan(0);

    const mobile = combatHarness();
    placeAbovePillar(mobile, 10.5);
    mobile.step({ fire: true }, 2, true);
    expect(mobile.combat.lockedTargetId.startsWith('pillar:')).toBe(true);
    desktop.step({ fire: false }, 1, false);
    mobile.step({ fire: false }, 1, true);

    // Within the desktop cone both modes lock.
    const near = combatHarness();
    placeAbovePillar(near, 3);
    near.step({ fire: true }, 2, false);
    expect(near.combat.lockedTargetId.startsWith('pillar:')).toBe(true);

    // Outside both cones (20 deg) mobile does not lock.
    const far = combatHarness();
    placeAbovePillar(far, 20);
    far.step({ fire: true }, 2, true);
    expect(far.combat.lockedTargetId).toBe('');
    expect(WEAPONS_CONFIG.touchAimAssistDeg).toBeGreaterThan(WEAPONS_CONFIG.aimAssistDeg);
    expect(WEAPONS_CONFIG.touchAimAssistDeg).toBeGreaterThanOrEqual(12);
  });

  it('converging gunfire on mobile destroys a pillar that desktop fire at the same aim misses', () => {
    const run = (touchAssist: boolean): {
      locked: string;
      pillarLocked: boolean;
      destroyedCount: number;
      minHealth: number;
    } => {
      const h = combatHarness();
      placeAbovePillar(h, 10.5);
      let locked = '';
      let pillarLocked = false;
      for (let i = 0; i < 60 * 4; i += 1) {
        h.step({ fire: true }, 1, touchAssist);
        if (h.combat.lockedTargetId) locked = h.combat.lockedTargetId;
        if (h.combat.lockedTargetId.startsWith('pillar:')) pillarLocked = true;
      }
      const destroyed = h.combat.pillars.filter((pl) => pl.destroyed);
      const minHealth = Math.min(...h.combat.pillars.map((pl) => pl.health));
      return { locked, pillarLocked, destroyedCount: destroyed.length, minHealth };
    };
    const desktop = run(false);
    expect(desktop.locked).toBe('');
    expect(desktop.pillarLocked).toBe(false);
    expect(desktop.destroyedCount).toBe(0);
    expect(desktop.minHealth).toBe(100);

    const mobile = run(true);
    expect(mobile.pillarLocked).toBe(true);
    expect(mobile.destroyedCount).toBeGreaterThanOrEqual(1);
    expect(mobile.minHealth).toBe(0);
  });

  function placeBombRun(missX: number): ReturnType<typeof combatHarness> {
    const h = combatHarness();
    const p = h.state.player;
    const bridge = TARGETS_CONFIG.bridgePos;
    p.pos.x = bridge.x + missX;
    p.pos.y = 200;
    p.pos.z = bridge.z + 330;
    p.rotationDeg.x = 0;
    p.rotationDeg.y = 0;
    p.rotationDeg.z = 0;
    p.prevRotationDeg.x = 0;
    p.prevRotationDeg.y = 0;
    p.prevRotationDeg.z = 0;
    p.prevPos.x = p.pos.x;
    p.prevPos.y = p.pos.y;
    p.prevPos.z = p.pos.z;
    p.speed = 55;
    p.throttle = 0.8;
    p.velocity.x = 0;
    p.velocity.y = 0;
    p.velocity.z = -55;
    p.isOnGround = false;
    p.takeoffMode = false;
    p.crashGraceTimer = 0;
    return h;
  }

  it('nudges a narrowly missing mobile bomb onto the nearest target while desktop drops stay pure ballistic', () => {
    const probe = createInitialGameState();
    const pp = probe.player;
    const bridge = TARGETS_CONFIG.bridgePos;
    pp.pos.x = bridge.x + 62;
    pp.pos.y = 200;
    pp.pos.z = bridge.z + 330;
    pp.rotationDeg.x = 0;
    pp.rotationDeg.y = 0;
    pp.rotationDeg.z = 0;
    pp.speed = 55;
    pp.velocity.x = 0;
    pp.velocity.y = 0;
    pp.velocity.z = -55;
    const release = bombReleaseState(pp);
    const rawImpact = predictBallisticImpact(
      release.pos,
      release.vel,
      TARGETS_CONFIG.pillarCenterY,
      BOMB_CONFIG.ttlSec,
    );
    const missDist = Math.hypot(rawImpact.pos.x - bridge.x, rawImpact.pos.z - bridge.z);
    expect(missDist).toBeGreaterThan(BOMB_CONFIG.blastRadius + 5);
    expect(missDist).toBeLessThan(BOMB_CONFIG.touchAssistRadius - 5);

    const run = (touchAssist: boolean): {
      centerDestroyed: boolean;
      centerHealth: number;
      bombsDropped: number;
      bombsRemaining: number;
    } => {
      const h = placeBombRun(62);
      let bombDropped = false;
      for (let i = 0; i < 60 * 10; i += 1) {
        const drop: boolean = !bombDropped;
        h.step({ bomb: drop }, 1, touchAssist);
        if (drop) bombDropped = true;
      }
      const center = h.combat.pillars.find((pl) => pl.id === 'pillar_center')!;
      return {
        centerDestroyed: center.destroyed,
        centerHealth: center.health,
        bombsDropped: h.combat.stats.bombsDropped,
        bombsRemaining: h.combat.bombsRemaining,
      };
    };

    const desktop = run(false);
    expect(desktop.bombsDropped).toBe(1);
    expect(desktop.bombsRemaining).toBe(BOMB_CONFIG.count - 1);
    expect(desktop.centerDestroyed).toBe(false);
    expect(desktop.centerHealth).toBe(100);

    const mobile = run(true);
    expect(mobile.bombsDropped).toBe(1);
    expect(mobile.bombsRemaining).toBe(BOMB_CONFIG.count - 1);
    expect(mobile.centerDestroyed).toBe(true);
    expect(mobile.centerHealth).toBe(0);
  });
});

describe('Session touch assist flag', () => {
  it('routes assist and invert settings through session state without altering non-touch defaults', () => {
    const { state, session } = makeSession();
    expect(state.mission.touchAssist).toBe(false);
    expect(state.mission.invertPitch).toBe(false);
    session.newGame();
    session.launchMission();
    state.mission.touchAssist = true;
    teleportAir(session, 0, 40, 120, 180);
    for (let i = 0; i < 12; i += 1) session.step(FIXED_DT, createFlightInput());
    expect(session.flow.state).toBe('FORM_UP');
    // With assist on, wingman takeoff is rolling and the player is auto-leveled (not spinning out).
    expect(session.combat.wingmen[0]!.active).toBe(true);
    const aimCandidates: Array<{ id: string; pos: { x: number; y: number; z: number } }> = [];
    expect(getAimCandidates(session.combat, state.player.pos, aimCandidates).length).toBeGreaterThan(0);
  });
});
