import { expect, it } from 'vitest';
import { FIXED_DT } from '../src/core/clock.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { SegundaSession } from '../src/mission/segundaSession.ts';

it('breaks once, restores split spacing silently and reports the actual reunion', () => {
  const state = createInitialGameState();
  const session = new SegundaSession();
  session.start(state);
  const formation = session.formation;
  const leader = formation.wingmen[0]!;
  expect(new Set(formation.wingmen.map(w => w.id)).size).toBe(3);
  const fly = (stops: number, seconds: number) => {
    const cues = [];
    for (let t = 0; t < seconds; t += FIXED_DT) {
      state.player.pos.z -= state.player.speed * FIXED_DT;
      const cue = formation.step(state, stops, FIXED_DT);
      if (cue) cues.push(cue);
    }
    return cues;
  };
  expect(fly(0, 3)).toEqual(['joined']);
  expect(fly(1, 1)).toEqual(['break']);
  expect(leader.rotationDeg.z).toBeGreaterThan(20);
  formation.reset(state, 1);
  expect(leader.prevPos).toEqual(leader.pos);
  expect(fly(1, 1)).toEqual([]);
  expect(fly(2, 0.1)).toEqual([]);
  expect(fly(2, 3)).toEqual(['rejoined']);
  state.player.pos.y = 3;
  state.player.rotationDeg.y = 90;
  fly(2, 2);
  for (const w of formation.wingmen) {
    expect(w.pos.y).toBeGreaterThanOrEqual(32);
    expect(Math.abs(w.pos.z - state.player.pos.z)).toBeGreaterThanOrEqual(23.99);
  }
});
