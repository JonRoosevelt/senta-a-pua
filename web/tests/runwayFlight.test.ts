// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { FLIGHT_CONFIG } from '../src/flight/config.ts';
import { stepPlayerFlight, type FlightRunway } from '../src/flight/flightModel.ts';
import { TouchControls } from '../src/platform/touchControls.ts';

const runway: FlightRunway = {
  center: { x: 100, y: 7, z: 300 },
  headingDeg: 180,
  length: 800,
  width: 36,
};
const thresholdZ = runway.center.z - runway.length / 2;
const wheelY = runway.center.y + FLIGHT_CONFIG.wheelHeight;
const baseGroundY = runway.center.y - 1;

function final(altitude = 0.01) {
  const { player } = createInitialGameState();
  player.pos = { x: runway.center.x, y: wheelY + altitude, z: thresholdZ + 80 };
  player.rotationDeg = { x: FLIGHT_CONFIG.runway.assistFinalPitchDeg, y: runway.headingDeg, z: 0 };
  player.speed = 40;
  player.throttle = 0.35;
  player.altitudeAgl = altitude;
  player.isOnGround = false;
  player.takeoffMode = false;
  return player;
}

function simulate(player = final(), assist = false, activeRunway: FlightRunway | null = runway) {
  const input = createFlightInput();
  const options = { groundY: baseGroundY, runway: activeRunway ?? undefined, assist };
  return {
    input,
    step: () => stepPlayerFlight(player, input, FIXED_DT, options),
  };
}

describe('opt-in runway flight', () => {
  it('touches down, steers and stops on idle power with touch assist', () => {
    const player = final(22);
    player.pos.z = thresholdZ - 300;
    const flight = simulate(player, true);

    let result = flight.step();
    for (let frame = 0; frame < 60 * 20 && !result.runwayStatus && !result.crashed; frame++) {
      result = flight.step();
    }
    expect(result).toMatchObject({ crashed: false, runwayStatus: 'touchdown' });
    expect(player.pos.y).toBe(wheelY);
    expect(player.velocity.y).toBe(0);
    expect(player.pos.z).toBeGreaterThan(thresholdZ);

    const contactZ = player.pos.z;
    flight.input.roll = 0.12;
    flight.input.throttleDelta = -1;
    expect(flight.step().runwayStatus).toBe('rollout');
    expect(player.rotationDeg.y).toBeLessThan(runway.headingDeg);
    flight.input.roll = 0;
    for (let frame = 0; frame < 60 * 20 && player.speed > 0; frame++) {
      expect(flight.step().crashed).toBe(false);
    }
    flight.input.throttleDelta = 0;
    expect(flight.step()).toMatchObject({ crashed: false, runwayStatus: 'stopped', liftedOff: false });
    expect(player.throttle).toBe(0);
    expect(player.pos.z).toBeGreaterThan(contactZ);
    expect(player.pos.z).toBeLessThan(thresholdZ + runway.length);
  });

  it.each([
    ['hard', { x: -18 }, 40],
    ['banked', { z: FLIGHT_CONFIG.runway.maxBankDeg + 4 }, 40],
    ['misaligned', { y: runway.headingDeg + FLIGHT_CONFIG.runway.maxHeadingErrorDeg + 4 }, 40],
    ['over speed', {}, FLIGHT_CONFIG.runway.maxTouchdownSpeed + 4],
    ['below lift speed', {}, FLIGHT_CONFIG.liftFullSpeed - 4],
  ] as const)('reports a %s impact through the existing crash result', (_case, rotation, speed) => {
    const player = final();
    Object.assign(player.rotationDeg, rotation);
    player.speed = speed;
    expect(simulate(player).step().crashed).toBe(true);
    expect(player.isOnGround).toBe(false);
    expect(player.pos.y).toBe(wheelY);
    expect(player.velocity.y).toBeLessThan(0);
  });

  it('rejects contact outside the paved rectangle and a rollout overrun', () => {
    const player = final();
    player.pos.x += runway.width / 2 + 1;
    player.pos.y -= runway.center.y - baseGroundY;
    expect(simulate(player).step().crashed).toBe(true);
    expect(player.isOnGround).toBe(false);

    const short = final();
    short.pos.z = thresholdZ - 0.5;
    expect(simulate(short).step()).toMatchObject({ crashed: true });
    expect(short.isOnGround).toBe(false);

    const overrun = final();
    overrun.pos.z = thresholdZ + runway.length - 1;
    const flight = simulate(overrun);
    expect(flight.step().runwayStatus).toBe('touchdown');
    flight.step();
    expect(flight.step()).toMatchObject({ crashed: true, liftedOff: false });
  });

  it('allows a powered climb from final and keeps the existing crash path without a runway', () => {
    const player = final(16);
    const flight = simulate(player, true);
    flight.input.throttleDelta = 1;
    for (let frame = 0; frame < 60 * 4; frame++) {
      const result = flight.step();
      expect(result.crashed).toBe(false);
      expect(result.runwayStatus).toBeUndefined();
    }
    expect(player.isOnGround).toBe(false);
    expect(player.altitudeAgl).toBeGreaterThan(16);
    expect(player.throttle).toBe(1);

    const legacy = final();
    legacy.pos.y -= runway.center.y - baseGroundY;
    expect(simulate(legacy, false, null).step()).toEqual({ crashed: true, liftedOff: false, stallAmount: 0 });
  });

  it('still takes off with pilot power and rotation when runway handling is enabled', () => {
    const player = final(0);
    player.pos.z = thresholdZ + 30;
    player.isOnGround = true;
    player.takeoffMode = true;
    player.speed = 0;
    player.throttle = 0;
    player.rotationDeg.x = 0;
    const flight = simulate(player, true);
    expect(flight.step().liftedOff).toBe(false);
    expect(player.throttle).toBe(0);

    flight.input.throttleDelta = 1;
    for (let frame = 0; frame < 60 * 14 && player.speed < FLIGHT_CONFIG.takeoffClimbSpeed; frame++) {
      expect(flight.step().crashed).toBe(false);
    }
    expect(player.isOnGround).toBe(true);
    expect(player.speed).toBeGreaterThanOrEqual(FLIGHT_CONFIG.takeoffClimbSpeed);
    flight.input.pitch = 1;
    for (let frame = 0; frame < 60 && player.isOnGround; frame++) {
      expect(flight.step().crashed).toBe(false);
    }
    expect(player.isOnGround).toBe(false);
    expect(player.takeoffMode).toBe(false);
  });

  it('keeps the touch lever at player power after a runway sync and still accepts a drag', () => {
    let allowPreset = true;
    const player = final();
    player.throttle = 0.2;
    const flight = simulate(player, true);
    const touch = new TouchControls(document.createElement('div'), {
      getThrottle: () => player.throttle,
      getOnGround: () => player.isOnGround,
      allowTakeoffThrottlePreset: () => allowPreset,
      base: { sample: createFlightInput },
    });
    try {
      expect(flight.step().runwayStatus).toBe('touchdown');
      touch.setVisible(true);
      expect(touch.sample(FIXED_DT).throttleDelta).toBe(1);
      allowPreset = false;
      touch.syncThrottle();
      expect(touch.sample(FIXED_DT).throttleDelta).toBe(0);
      const slider = touch.root.querySelector<HTMLDivElement>('.touch-throttle')!;
      vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 20, 100));
      slider.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, clientY: 100 }));
      expect(touch.sample(FIXED_DT).throttleDelta).toBe(-1);
      slider.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientY: 0 }));
      expect(touch.sample(FIXED_DT).throttleDelta).toBe(1);
    } finally {
      touch.dispose();
    }
  });
});
