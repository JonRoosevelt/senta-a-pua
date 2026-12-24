import { expect, it } from 'vitest';
import { flightBlurStrength } from '../src/render/flightBlur.ts';

it('leaves slow flight sharp and caps peripheral sampling on phones', () => {
  for (const mobile of [false, true]) {
    expect(flightBlurStrength(0, mobile)).toBe(0);
    expect(flightBlurStrength(40, mobile)).toBe(0);
    expect(flightBlurStrength(55, mobile)).toBeGreaterThan(0);
    expect(flightBlurStrength(55, mobile)).toBeLessThan(flightBlurStrength(65, mobile));
    expect(flightBlurStrength(100, mobile)).toBe(flightBlurStrength(65, mobile));
  }
  expect(flightBlurStrength(65, true)).toBeLessThan(flightBlurStrength(65, false));
});
