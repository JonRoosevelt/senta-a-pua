import { expect, it } from 'vitest';
import { SEGUNDA_RADIO } from '../src/audio/segundaAudio.ts';
import { SEGUNDA_TRAIN } from '../src/combat/segundaTrain.ts';
import { spawnBullet } from '../src/combat/weapons.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { SegundaSession } from '../src/mission/segundaSession.ts';
import { PISA_CIRCUIT, PISA_FINAL, PISA_RUNWAY, PISA_TAKEOFF } from '../src/mission/segundaRunway.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { flyPisaDeparture } from './segundaFlightFixture.ts';

const idle = createFlightInput();

it('keeps Pisa idle with escorts on their wheels, then freezes a safe climb for the memory hook', () => {
  const state = createInitialGameState();
  let resume: (() => void) | undefined;
  const mission = createMissionSession(state, { onSegundaOutboundMemory: next => { resume = next; } });
  mission.newGame('segunda');
  mission.launchMission();
  state.mission.touchAssist = true;
  const { player } = state;
  const { segunda } = mission;
  const head = segunda.train.headS;
  mission.step(FIXED_DT, { ...idle, fire: true });
  expect(player.pos).toEqual(PISA_TAKEOFF.pos);
  expect(player.throttle).toBe(0);
  expect(segunda.train.headS).toBe(head);
  expect(segunda.formation.wingmen.every(w => w.active && w.pos.y === PISA_TAKEOFF.pos.y)).toBe(true);
  for (let frame = 0; frame < 0.9 / FIXED_DT; frame++) {
    mission.step(FIXED_DT, { ...idle, throttleDelta: 1 });
  }
  expect(segunda.formation.wingmen.map(w => w.speed > 0)).toEqual([true, false, false]);
  flyPisaDeparture(mission);
  expect(segunda.phase).toBe('memory');
  expect(segunda.atPisa).toBe(true);
  const position = { ...player.pos };
  mission.step(FIXED_DT, { ...idle, pitch: -1 });
  expect(player.pos).toEqual(position);
  expect(segunda.train.headS).toBe(head);
  resume!();
  mission.step(FIXED_DT, { ...idle, fire: true });
  expect(segunda.phase).toBe('intercept');
  expect(segunda.atPisa).toBe(false);
  expect(player.prevPos).toEqual(player.pos);
  expect(segunda.train.headS).toBe(head);
  mission.step(FIXED_DT, { ...idle, fire: true });
  expect(player.ammo).toBe(player.maxAmmo);
});

it.each(['short', 'hard'] as const)('reports a %s final as a ground crash over Pisa', miss => {
  const state = createInitialGameState();
  const session = new SegundaSession();
  session.start(state, true, null, 'final');
  const { player } = state;
  player.pos = {
    x: PISA_RUNWAY.center.x,
    y: PISA_TAKEOFF.pos.y + 0.01,
    z: PISA_RUNWAY.center.z + (miss === 'short' ? PISA_RUNWAY.length / 2 + 5 : 0),
  };
  player.rotationDeg.x = miss === 'short' ? -3 : -18;
  session.step(state, idle, FIXED_DT);
  expect(session.phase).toBe('crashed');
  expect(session.fatalImpact).toMatchObject({ cause: 'ground', pos: { y: PISA_RUNWAY.center.y } });
});

it('flies two powered missed approaches with no rail fire, pose reset or mission credit', () => {
  const state = createInitialGameState();
  const session = new SegundaSession();
  session.start(state, true, null, 'final');
  const { player } = state;
  const head = session.train.headS;
  player.health -= 25;
  player.ammo -= 20;
  const { health, ammo } = player;
  const round = spawnBullet(session.defenses!.bullets, player.pos, player.velocity, 1, health);
  const revision = session.revision;
  for (let pass = 0; pass < 2; pass++) {
    player.pos = { ...PISA_FINAL.pos };
    player.rotationDeg = { x: 0, y: 0, z: 0 };
    player.speed = PISA_FINAL.speed;
    player.throttle = PISA_FINAL.throttle;
    for (let i = 0; i < 1 / FIXED_DT && session.phase === 'final'; i++) {
      session.step(state, { ...idle, pitch: 0.25, throttleDelta: 1, fire: true }, FIXED_DT);
    }
    expect(session.phase).toBe('go_around');
    expect(session.radio?.key).toBe('go_around');
    expect(player.velocity.y).toBeGreaterThan(2);
    expect(player.pos.z).toBeLessThan(PISA_FINAL.pos.z);
    for (const pos of PISA_CIRCUIT) {
      player.pos = { ...pos };
      if (pos === PISA_CIRCUIT.at(-1)) player.throttle = PISA_FINAL.throttle;
      player.rotationDeg.y = PISA_RUNWAY.headingDeg;
      session.step(state, idle, FIXED_DT);
    }
    expect(session.phase).toBe('final');
    expect(player.pos.y).toBeGreaterThan(PISA_FINAL.pos.y);
    expect(session.revision).toBe(revision);
  }
  expect(round.ttl).toBe(1);
  expect(session.train.headS).toBe(head);
  expect(player.health).toBe(health);
  expect(player.ammo).toBe(ammo);
  expect(state.mission.score).toBe(0);
});

it('clears the alignment call on touchdown even while audio is loading', () => {
  const state = createInitialGameState();
  const session = new SegundaSession();
  session.start(state, false, null, 'final');
  session.step(state, idle, FIXED_DT);
  expect(session.radio?.key).toBe('aligned');
  session.radio!.waitSec = 2;
  state.player.pos = { ...PISA_RUNWAY.center, y: PISA_TAKEOFF.pos.y + 0.01 };
  session.step(state, idle, FIXED_DT);
  expect(session.phase).toBe('rollout');
  expect(session.radio).toBeNull();
});

it.each(['clearance', 'final'] as const)('finishes active Pisa %s speech on rollout', key => {
  const state = createInitialGameState();
  const session = new SegundaSession();
  session.start(state, false, null, 'final');
  const cue = SEGUNDA_RADIO[key];
  const active = { ...cue, key, remainingSec: cue.durationSec, captionOnly: false };
  session.radio = active;
  state.player.pos = { ...PISA_RUNWAY.center, y: PISA_TAKEOFF.pos.y + 0.01 };
  session.step(state, idle, FIXED_DT);
  expect(session.phase).toBe('rollout');
  expect(session.radio).toBe(active);
  for (let t = 0; t < cue.durationSec; t += FIXED_DT) session.step(state, idle, FIXED_DT);
  expect(session.radio).toBeNull();
});

it('keeps a legacy rail spawn and does not award rollout credit without stopping on the strip', () => {
  const state = createInitialGameState();
  const session = new SegundaSession();
  session.start(state);
  expect(session.atPisa).toBe(false);
  expect(session.phase).toBe('intercept');
  session.start(state, false, null, 'final');
  const { player } = state;
  player.pos = {
    x: PISA_RUNWAY.center.x, y: PISA_TAKEOFF.pos.y + 0.01,
    z: PISA_RUNWAY.center.z - PISA_RUNWAY.length / 2 + 5,
  };
  session.train.restTimeSec = SEGUNDA_TRAIN.restBeforeClearanceSec;
  session.westTrain.restTimeSec = SEGUNDA_TRAIN.restBeforeClearanceSec;
  session.step(state, idle, FIXED_DT);
  expect(session.phase).toBe('rollout');
  for (let frame = 0; frame < 30 && session.phase === 'rollout'; frame++) {
    session.step(state, { ...idle, throttleDelta: -1 }, FIXED_DT);
  }
  expect(session.phase).toBe('crashed');
});
