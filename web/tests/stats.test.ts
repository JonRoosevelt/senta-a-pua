import { describe, expect, it } from 'vitest';
import { nearestRankPercentile, PerfRingBuffer } from '../src/debug/stats.ts';

describe('PerfRingBuffer & nearestRankPercentile', () => {
  it('returns 0 percentiles when fewer than 2 samples exist', () => {
    expect(nearestRankPercentile([16.67], 50)).toBe(0);
    const ring = new PerfRingBuffer(10);
    ring.record(16.67, 2.0); // baseline frame, skipped
    ring.record(16.67, 2.0); // 1st real sample
    const summary = ring.compute();
    expect(summary.samples).toBe(1);
    expect(summary.frameMsP50).toBe(0);
    expect(summary.fpsMean).toBe(0);
    expect(summary.fpsInstant).toBeCloseTo(59.99, 1);
  });

  it('computes nearest-rank p50/p95/p99 and tracks longFrames (> 25 ms)', () => {
    const ring = new PerfRingBuffer(100);
    ring.record(16, 2); // baseline

    for (let i = 1; i <= 100; i += 1) {
      // 98 frames at 16ms, 2 long frames at 30ms and 40ms
      const frameMs = i === 99 ? 30 : i === 100 ? 40 : 16;
      const cpuMs = i === 100 ? 9 : 3;
      ring.record(frameMs, cpuMs);
    }

    const s = ring.compute();
    expect(s.samples).toBe(100);
    expect(s.frameMsP50).toBe(16);
    expect(s.frameMsP95).toBe(16);
    expect(s.frameMsP99).toBe(30);
    expect(s.frameMsMax).toBe(40);
    expect(s.longFrames).toBe(2);
    expect(s.cpuMsP50).toBe(3);
    expect(s.cpuMsP95).toBe(3);
  });

  it('evicts old longFrames cleanly when ring wraps and resets window capacity', () => {
    const ring = new PerfRingBuffer(4);
    ring.record(16, 1); // baseline
    ring.record(30, 1); // long
    ring.record(16, 1);
    ring.record(16, 1);
    ring.record(16, 1);
    expect(ring.compute().longFrames).toBe(1);

    // Next sample overwrites the 30ms slot
    ring.record(16, 1);
    expect(ring.compute().longFrames).toBe(0);

    ring.reset(12);
    expect(ring.compute().windowFrames).toBe(12);
    expect(ring.compute().samples).toBe(0);
  });
});
