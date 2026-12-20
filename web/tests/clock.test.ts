import { describe, expect, it } from 'vitest';
import { FIXED_DT, FixedTimestepClock, MAX_FRAME_DT } from '../src/core/clock.ts';

describe('FixedTimestepClock', () => {
  it('runs deterministic 60 Hz steps with interpolation alpha', () => {
    const clock = new FixedTimestepClock();
    const dts: number[] = [];

    const first = clock.step(0.025, (dt) => dts.push(dt));
    expect(first.steps).toBe(1);
    expect(dts).toEqual([FIXED_DT]);
    expect(first.alpha).toBeCloseTo((0.025 - FIXED_DT) / FIXED_DT, 6);

    const second = clock.step(0.01, (dt) => dts.push(dt));
    expect(second.steps).toBe(1);
    expect(clock.getStepCount()).toBe(2);
    expect(clock.getSimTime()).toBeCloseTo(2 * FIXED_DT, 6);
  });

  it('clamps raw frame dt to MAX_FRAME_DT (0.1s)', () => {
    const clock = new FixedTimestepClock();
    let count = 0;

    const result = clock.step(2.5, () => {
      count += 1;
    });

    expect(result.clampedDt).toBe(MAX_FRAME_DT);
    expect(count).toBe(6);
    expect(result.steps).toBe(6);
  });

  it('ignores non-positive and NaN deltas', () => {
    const clock = new FixedTimestepClock();
    let count = 0;

    expect(clock.step(-0.05, () => (count += 1)).steps).toBe(0);
    expect(clock.step(Number.NaN, () => (count += 1)).steps).toBe(0);
    expect(count).toBe(0);
  });

  it('produces identical simTime across different frame cadences for equal total duration', () => {
    const clockA = new FixedTimestepClock();
    const clockB = new FixedTimestepClock();
    let posA = 0;
    let posB = 0;

    for (let i = 0; i < 60; i += 1) {
      clockA.step(1 / 60, (dt) => {
        posA += 60 * dt;
      });
    }

    for (let i = 0; i < 30; i += 1) {
      clockB.step(1 / 30, (dt) => {
        posB += 60 * dt;
      });
    }

    expect(clockA.getStepCount()).toBe(clockB.getStepCount());
    expect(posA).toBeCloseTo(posB, 6);
  });

  it('respects timeScale and resets cleanly', () => {
    const clock = new FixedTimestepClock();
    const res = clock.step(1 / 60, () => {}, 2);
    expect(res.steps).toBe(2);

    clock.reset();
    expect(clock.getStepCount()).toBe(0);
    expect(clock.getSimTime()).toBe(0);
    expect(clock.getAlpha()).toBe(0);
  });
});
