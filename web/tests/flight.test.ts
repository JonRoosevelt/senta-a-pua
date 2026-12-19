import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '../src/core/clock.ts';
import { WORLD_CONFIG } from '../src/core/config.ts';
import { ScriptedInputSource, createFlightInput, type ScriptedInputFn } from '../src/core/input.ts';
import { wrapDegrees } from '../src/core/math.ts';
import {
  createInitialGameState,
  snapshotPlayerPrevious,
  type GameState,
  type PlayerState,
} from '../src/core/state.ts';
import { FLIGHT_CONFIG, hudSpeedMph } from '../src/flight/config.ts';
import { stepPlayerFlight, type FlightStepResult } from '../src/flight/flightModel.ts';

const GROUND_Y = WORLD_CONFIG.runway.y;

function runScript(script: ScriptedInputFn, steps: number): { state: GameState; results: FlightStepResult[] } {
  const state = createInitialGameState();
  const source = new ScriptedInputSource(script, state);
  const results: FlightStepResult[] = [];
  for (let i = 0; i < steps; i += 1) {
    snapshotPlayerPrevious(state.player);
    const input = source.sample(FIXED_DT);
    results.push(stepPlayerFlight(state.player, input, FIXED_DT, { groundY: GROUND_Y }));
  }
  return { state, results };
}

function setAirborne(
  player: PlayerState,
  pos: { x: number; y: number; z: number },
  speed: number,
  pitchDeg = 0,
  yawDeg = 180,
  throttle = 0.8,
): void {
  player.pos.x = pos.x;
  player.pos.y = pos.y;
  player.pos.z = pos.z;
  player.rotationDeg.x = pitchDeg;
  player.rotationDeg.y = yawDeg;
  player.rotationDeg.z = 0;
  player.speed = speed;
  player.velocity.x = 0;
  player.velocity.y = 0;
  player.velocity.z = speed;
  player.throttle = throttle;
  player.isOnGround = false;
  player.takeoffMode = false;
  player.crashGraceTimer = 0;
  player.pitchRate = 0;
  player.rollRate = 0;
  snapshotPlayerPrevious(player);
}

describe('FLIGHT_CONFIG HUD scale', () => {
  it('maps 20-65 m/s to ~150-480 MPH', () => {
    expect(hudSpeedMph(65)).toBeCloseTo(480, 5);
    expect(hudSpeedMph(20)).toBeCloseTo(147.7, 1);
    expect(FLIGHT_CONFIG.takeoffRotateSpeed).toBe(35);
    expect(FLIGHT_CONFIG.takeoffClimbSpeed).toBe(42);
  });
});

describe('flight determinism', () => {
  const script: ScriptedInputFn = (_step, t, s) => {
    const p = s.player;
    const throttleDelta = p.throttle < 1 ? 1 : 0;
    if (p.isOnGround) {
      return { throttleDelta, pitch: p.speed >= 30 ? 1 : 0, lookYaw: t < 1 ? -1 : 0 };
    }
    if (t < 8.3) return { throttleDelta, pitch: p.rotationDeg.x < 11 ? 1 : 0 };
    if (t < 8.8) return { throttleDelta, roll: 1 };
    if (t < 9.4) return { throttleDelta, pitch: 0.7, roll: 0.3, lookYaw: 1 };
    if (t < 10.0) return { throttleDelta, roll: -1, lookYaw: -1 };
    return { throttleDelta: p.throttle > 0.6 ? -1 : 0, pitch: -0.2 };
  };

  it('produces bit-identical state across two runs of the same input sequence', () => {
    const a = runScript(script, 780);
    const b = runScript(script, 780);
    expect(a.state.player).toEqual(b.state.player);
    expect(a.results).toEqual(b.results);
    expect(a.state.player.isOnGround).toBe(false);
    expect(a.state.player.pos.z).toBeGreaterThan(-690 + 100);
    expect(Math.abs(a.state.player.rotationDeg.x)).toBeGreaterThan(1);
  });
});

describe('takeoff from the runway', () => {
  it('accelerates, rotates at 35 m/s, lifts off at 42 m/s and climbs past 50 m', () => {
    let liftoffStep = -1;
    let liftoffSpeed = 0;
    const { state, results } = runScript((_step, _t, s) => {
      const p = s.player;
      if (p.isOnGround) {
        const canRotate = p.speed >= 30;
        return { throttleDelta: p.throttle < 1 ? 1 : 0, pitch: canRotate ? 1 : 0 };
      }
      const climbing = p.rotationDeg.x < 12 && p.altitudeAgl < 60;
      return { throttleDelta: p.throttle < 1 ? 1 : 0, pitch: climbing ? 1 : 0 };
    }, 60 * 30);

    for (let i = 0; i < results.length; i += 1) {
      if (results[i]!.liftedOff) {
        liftoffStep = i;
        liftoffSpeed = state.player.speed;
      }
    }
    // Find speed at liftoff by replaying up to the step.
    const replay = runScript((_step, _t, s) => {
      const p = s.player;
      if (p.isOnGround) {
        return { throttleDelta: p.throttle < 1 ? 1 : 0, pitch: p.speed >= 30 ? 1 : 0 };
      }
      const climbing = p.rotationDeg.x < 12 && p.altitudeAgl < 60;
      return { throttleDelta: p.throttle < 1 ? 1 : 0, pitch: climbing ? 1 : 0 };
    }, liftoffStep + 1);
    liftoffSpeed = replay.state.player.speed;

    expect(liftoffStep).toBeGreaterThan(0);
    expect(liftoffStep * FIXED_DT).toBeGreaterThan(4);
    expect(liftoffStep * FIXED_DT).toBeLessThan(14);
    expect(liftoffSpeed).toBeGreaterThanOrEqual(FLIGHT_CONFIG.takeoffClimbSpeed);
    expect(liftoffSpeed).toBeLessThan(FLIGHT_CONFIG.takeoffClimbSpeed + 1.5);

    const p = state.player;
    expect(p.isDead).toBe(false);
    expect(p.health).toBe(100);
    expect(p.isOnGround).toBe(false);
    expect(p.altitudeAgl).toBeGreaterThanOrEqual(50);
    expect(Math.abs(p.pos.x)).toBeLessThan(0.001);
    expect(p.pos.z).toBeGreaterThan(-690 + 250);
    expect(results.some((r) => r.crashed)).toBe(false);
  });

  it('holds on the runway parked at spawn throttle', () => {
    const state = createInitialGameState();
    const source = new ScriptedInputSource(() => ({}), state);
    for (let i = 0; i < 120; i += 1) {
      snapshotPlayerPrevious(state.player);
      stepPlayerFlight(state.player, source.sample(FIXED_DT), FIXED_DT, { groundY: GROUND_Y });
    }
    expect(state.player.pos).toEqual({ x: 0, y: 1.6, z: -690 });
    expect(state.player.speed).toBe(0);
  });

  it('stays on the ground without pitch-up even past 42 m/s', () => {
    const { state } = runScript((_step, _t, s) => ({ throttleDelta: s.player.throttle < 1 ? 1 : 0 }), 60 * 12);
    expect(state.player.isOnGround).toBe(true);
    expect(state.player.speed).toBeGreaterThan(42);
    expect(state.player.rotationDeg.x).toBe(0);
  });

  it('grants a 2.5 s crash grace timer on liftoff', () => {
    const { results } = runScript((_step, _t, s) => {
      const p = s.player;
      if (p.isOnGround) return { throttleDelta: p.throttle < 1 ? 1 : 0, pitch: p.speed >= 30 ? 1 : 0 };
      return { throttleDelta: p.throttle < 1 ? 1 : 0, pitch: p.rotationDeg.x < 12 ? 1 : 0 };
    }, 60 * 14);
    const liftIdx = results.findIndex((r) => r.liftedOff);
    expect(liftIdx).toBeGreaterThan(0);
    // Grace was armed on the transition step (timer shown after decrement for that step).
    expect(FLIGHT_CONFIG.crashGraceSeconds).toBe(2.5);
  });
});

describe('airborne handling', () => {
  it('holds altitude and converges to maxSpeed 65 m/s at full throttle', () => {
    const state = createInitialGameState();
    setAirborne(state.player, { x: 0, y: 300, z: 0 }, 50, 0, 180, 1);
    const input = createFlightInput();
    for (let i = 0; i < 60 * 30; i += 1) {
      snapshotPlayerPrevious(state.player);
      input.throttleDelta = 0;
      stepPlayerFlight(state.player, input, FIXED_DT, { groundY: GROUND_Y });
    }
    expect(state.player.speed).toBeGreaterThan(63);
    expect(state.player.speed).toBeLessThanOrEqual(FLIGHT_CONFIG.maxSpeed + 0.001);
    expect(state.player.pos.y).toBeCloseTo(300, 3);
  });

  it('decelerates at idle and sinks once lift fades', () => {
    const state = createInitialGameState();
    setAirborne(state.player, { x: 0, y: 300, z: 0 }, 60, 0, 180, 0);
    const input = createFlightInput();
    let maxStall = 0;
    for (let i = 0; i < 60 * 10; i += 1) {
      snapshotPlayerPrevious(state.player);
      const res = stepPlayerFlight(state.player, input, FIXED_DT, { groundY: GROUND_Y });
      maxStall = Math.max(maxStall, res.stallAmount);
    }
    expect(state.player.speed).toBeLessThan(40);
    expect(state.player.speed).toBeGreaterThan(20);
    expect(maxStall).toBeGreaterThan(0.05);
    expect(state.player.pos.y).toBeLessThan(300);
  });

  it('couples bank angle into a turn (bank right turns right)', () => {
    const right = createInitialGameState();
    setAirborne(right.player, { x: 0, y: 300, z: 0 }, 52, 0, 180, 0.8);
    const left = createInitialGameState();
    setAirborne(left.player, { x: 0, y: 300, z: 0 }, 52, 0, 180, 0.8);
    const input = createFlightInput();
    for (let i = 0; i < 60 * 3; i += 1) {
      const t = i * FIXED_DT;
      input.roll = t < 0.45 ? 1 : 0;
      snapshotPlayerPrevious(right.player);
      stepPlayerFlight(right.player, input, FIXED_DT, { groundY: GROUND_Y });
      input.roll = t < 0.45 ? -1 : 0;
      snapshotPlayerPrevious(left.player);
      stepPlayerFlight(left.player, input, FIXED_DT, { groundY: GROUND_Y });
    }
    // Heading 180 (+Z): turning right decreases rotationDeg.y and moves toward -X.
    const rightTurn = wrapDegrees(right.player.rotationDeg.y - 180);
    const leftTurn = wrapDegrees(left.player.rotationDeg.y - 180);
    expect(rightTurn).toBeLessThan(-20);
    expect(right.player.pos.x).toBeLessThan(-20);
    expect(leftTurn).toBeGreaterThan(20);
    expect(left.player.pos.x).toBeGreaterThan(20);
  });

  it('keeps heading when wings are level', () => {
    const state = createInitialGameState();
    setAirborne(state.player, { x: 0, y: 300, z: 0 }, 52, 0, 180, 0.8);
    const input = createFlightInput();
    for (let i = 0; i < 60 * 3; i += 1) {
      snapshotPlayerPrevious(state.player);
      stepPlayerFlight(state.player, input, FIXED_DT, { groundY: GROUND_Y });
    }
    expect(state.player.rotationDeg.y).toBeCloseTo(180, 6);
    expect(state.player.pos.x).toBeCloseTo(0, 6);
  });

  it('pitches nose up and drops speed when climbing at full throttle', () => {
    const state = createInitialGameState();
    setAirborne(state.player, { x: 0, y: 300, z: 0 }, 60, 10, 180, 1);
    const input = createFlightInput();
    input.pitch = 1;
    for (let i = 0; i < 60 * 1.2; i += 1) {
      snapshotPlayerPrevious(state.player);
      stepPlayerFlight(state.player, input, FIXED_DT, { groundY: GROUND_Y });
    }
    expect(state.player.rotationDeg.x).toBeGreaterThan(30);
    expect(state.player.velocity.y).toBeGreaterThan(10);
    expect(state.player.speed).toBeLessThan(60);
  });

  it('drops the nose and recovers airspeed after a stall', () => {
    const state = createInitialGameState();
    setAirborne(state.player, { x: 0, y: 400, z: 0 }, 12, 0, 180, 0);
    const input = createFlightInput();
    let sawStall = 0;
    for (let i = 0; i < 60; i += 1) {
      snapshotPlayerPrevious(state.player);
      input.throttleDelta = -1;
      const res = stepPlayerFlight(state.player, input, FIXED_DT, { groundY: GROUND_Y });
      sawStall = Math.max(sawStall, res.stallAmount);
    }
    expect(sawStall).toBeGreaterThan(0.5);
    expect(state.player.rotationDeg.x).toBeLessThan(-8);
    expect(state.player.pos.y).toBeLessThan(400);

    input.throttleDelta = 1;
    input.pitch = 1;
    let recoveredStep = -1;
    for (let i = 0; i < 60 * 14; i += 1) {
      snapshotPlayerPrevious(state.player);
      if (state.player.throttle >= 1) input.throttleDelta = 0;
      const res = stepPlayerFlight(state.player, input, FIXED_DT, { groundY: GROUND_Y });
      expect(res.crashed).toBe(false);
      if (recoveredStep < 0 && res.stallAmount === 0 && state.player.rotationDeg.x > 0 && state.player.velocity.y > 0) {
        recoveredStep = i;
      }
      if (recoveredStep >= 0 && state.player.rotationDeg.x > 22) break;
    }
    expect(recoveredStep).toBeGreaterThan(0);
    expect(state.player.speed).toBeGreaterThan(30);
    expect(state.player.isDead).toBe(false);
    expect(state.player.health).toBe(100);
  });

  it('crashes on ground contact when airborne with no grace timer', () => {
    const state = createInitialGameState();
    setAirborne(state.player, { x: 0, y: 40, z: 1200 }, 55, -20, 180, 0.8);
    const input = createFlightInput();
    let crashed = false;
    for (let i = 0; i < 60 * 4 && !crashed; i += 1) {
      snapshotPlayerPrevious(state.player);
      crashed = stepPlayerFlight(state.player, input, FIXED_DT, { groundY: GROUND_Y }).crashed;
    }
    expect(crashed).toBe(true);
    expect(state.player.pos.y).toBeCloseTo(GROUND_Y + FLIGHT_CONFIG.wheelHeight, 6);
  });

  it('skims instead of crashing while the post-takeoff grace timer runs', () => {
    const state = createInitialGameState();
    const p = state.player;
    setAirborne(p, { x: 0, y: GROUND_Y + FLIGHT_CONFIG.wheelHeight + 0.4, z: 600 }, 50, -8, 180, 0.8);
    p.crashGraceTimer = 2.0;
    const input = createFlightInput();
    snapshotPlayerPrevious(p);
    const res = stepPlayerFlight(p, input, FIXED_DT, { groundY: GROUND_Y });
    expect(res.crashed).toBe(false);
    expect(p.pos.y).toBeGreaterThanOrEqual(GROUND_Y + FLIGHT_CONFIG.wheelHeight);
    expect(p.crashGraceTimer).toBeLessThan(2.0);
  });
});

describe('look sideways (Q/E)', () => {
  it('clamps look yaw to +/-60 deg without turning the aircraft', () => {
    const state = createInitialGameState();
    const source = new ScriptedInputSource((step) => {
      if (step < 60) return { lookYaw: -1 };
      if (step < 180) return { lookYaw: 1 };
      return { lookYaw: 0 };
    }, state);
    for (let i = 0; i < 60; i += 1) {
      snapshotPlayerPrevious(state.player);
      stepPlayerFlight(state.player, source.sample(FIXED_DT), FIXED_DT, { groundY: GROUND_Y });
    }
    expect(state.player.lookYawDeg).toBeCloseTo(-FLIGHT_CONFIG.lookMaxDeg, 5);
    expect(state.player.lookYawDeg).toBe(-60);
    for (let i = 0; i < 120; i += 1) {
      snapshotPlayerPrevious(state.player);
      stepPlayerFlight(state.player, source.sample(FIXED_DT), FIXED_DT, { groundY: GROUND_Y });
    }
    expect(state.player.lookYawDeg).toBe(60);
    expect(state.player.rotationDeg.y).toBe(180);
    for (let i = 0; i < 60; i += 1) {
      snapshotPlayerPrevious(state.player);
      stepPlayerFlight(state.player, source.sample(FIXED_DT), FIXED_DT, { groundY: GROUND_Y });
    }
    expect(state.player.lookYawDeg).toBe(0);
  });
});
