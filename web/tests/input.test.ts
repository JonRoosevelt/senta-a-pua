import { describe, expect, it } from 'vitest';
import {
  applyVirtualStick,
  combineFlightInputs,
  createFlightInput,
  throttleDeltaToward,
  TOUCH_STICK_DEADZONE,
} from '../src/core/input.ts';

describe('Device-agnostic FlightInput helpers (touch → FlightInput)', () => {
  it('maps the virtual stick with a deadzone and full-deflection clamping', () => {
    const out = createFlightInput();
    applyVirtualStick(out, 0.05, -0.05);
    expect(out.pitch).toBe(0);
    expect(out.roll).toBe(0);

    applyVirtualStick(out, 1, 0);
    expect(out.roll).toBe(1);
    expect(out.pitch).toBe(0);

    // Stick pulled down = nose up (matches S key convention).
    applyVirtualStick(out, 0, 1);
    expect(out.pitch).toBe(1);
    expect(out.roll).toBe(0);

    // Out-of-range values are clamped to the unit circle.
    applyVirtualStick(out, 3, 4);
    expect(Math.hypot(out.roll, out.pitch)).toBeCloseTo(1, 5);
    expect(out.roll).toBeCloseTo(0.6, 5);
    expect(out.pitch).toBeCloseTo(0.8, 5);

    // Slight deflection past the deadzone stays small.
    const small = TOUCH_STICK_DEADZONE + 0.02;
    applyVirtualStick(out, small, 0);
    expect(out.roll).toBeGreaterThan(0);
    expect(out.roll).toBeLessThan(0.2);
  });

  it('combines keyboard/gamepad with touch overlay: overlay wins where it has intent', () => {
    const base = createFlightInput();
    const overlay = createFlightInput();
    const out = createFlightInput();

    base.pitch = -0.5;
    base.roll = 0.25;
    base.throttleDelta = 1;
    base.fire = false;
    base.reset = false;
    overlay.roll = -0.8;
    overlay.fire = true;
    overlay.bomb = true;

    combineFlightInputs(base, overlay, out);
    expect(out.pitch).toBe(-0.5);
    expect(out.roll).toBe(-0.8);
    expect(out.throttleDelta).toBe(1);
    expect(out.fire).toBe(true);
    expect(out.bomb).toBe(true);
    expect(out.reset).toBe(false);
  });

  it('throttle slider seeks the requested throttle with a small epsilon', () => {
    expect(throttleDeltaToward(0.4, 0.9)).toBe(1);
    expect(throttleDeltaToward(0.9, 0.4)).toBe(-1);
    expect(throttleDeltaToward(0.5, 0.51)).toBe(0);
    expect(throttleDeltaToward(0.5, 0.53)).toBe(1);
    expect(throttleDeltaToward(0.5, 0.47)).toBe(-1);
  });
});
