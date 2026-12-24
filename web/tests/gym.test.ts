// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { SEGUNDA_DEFENSE } from '../src/combat/segundaDefense.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { createMixer, enterStation, installGym } from '../src/debug/gym.ts';
import { PISA_FINAL, PISA_TAKEOFF } from '../src/mission/segundaRunway.ts';
import { SEGUNDA_CONFIG } from '../src/mission/segundaSession.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { TouchControls } from '../src/platform/touchControls.ts';
import { flyPisaDeparture, landAtPisa } from './segundaFlightFixture.ts';

const ready = () => createMissionSession(createInitialGameState(), { getSegundaLaunchStatus: () => 'ready' });

it.each([
  ['takeoff', PISA_TAKEOFF, false],
  ['search', { ...SEGUNDA_CONFIG.approach, pos: SEGUNDA_CONFIG.searchPos }, false],
  ['rail', SEGUNDA_CONFIG.approach, true],
  ['final', PISA_FINAL, false],
] as const)('restores %s after combat and death', (entry, spawn, identified) => {
  const session = ready();
  const { state, segunda } = session;
  const tick = () => {
    session.step(FIXED_DT, createFlightInput());
    return structuredClone([state.player, state.mission, segunda.train, segunda.westTrain, segunda.radio]);
  };
  expect(enterStation(session, entry)).toBe(true);
  expect(state.player).toMatchObject({ pos: spawn.pos, prevPos: spawn.pos, speed: spawn.speed, throttle: spawn.throttle });
  expect([segunda.train.identified, segunda.westTrain.identified]).toEqual([identified, identified]);
  const first = tick();
  session.step(FIXED_DT, { ...createFlightInput(), fire: true });
  segunda.defenses!.damage('wagon', SEGUNDA_DEFENSE.health);
  state.mission.score = 123;
  session.killPlayer();
  expect(state.player.isDead).toBe(true);
  expect(enterStation(session, entry)).toBe(true);
  expect(session.respawnTimerSec).toBe(0);
  expect(session.takeEvents()).toEqual([]);
  expect(segunda.defenses!.wagon.disabled).toBe(false);
  expect(state.mission.campaignStarted).toBe(false);
  expect(state.save.writeCount).toBe(0);
  expect(tick()).toEqual(first);
});

it('flies through departure and repeats after rollout without saving', () => {
  const session = ready();
  enterStation(session, 'takeoff');
  flyPisaDeparture(session);
  expect(session.segunda.phase).toBe('search');
  enterStation(session, 'final');
  landAtPisa(session);
  expect(session.state.mission.screen).toBe('debrief');
  expect(session.state.save.writeCount).toBe(0);
  expect(enterStation(session, 'final')).toBe(true);
  expect(session.segundaDebrief).toBeNull();
  expect(session.state.player.pos).toEqual(PISA_FINAL.pos);
});

it('rejects missing defenses before changing state', () => {
  const session = createMissionSession(createInitialGameState());
  expect(enterStation(session, 'rail')).toBe(false);
  expect(session.state.mission.screen).toBe('menu');
});

it('switches stations, pauses and repeats only with focused shortcuts', () => {
  const session = ready();
  const actions = { pause: vi.fn(), snap: vi.fn(), mist: vi.fn(), mix: vi.fn() };
  const gym = installGym(session, actions);
  const click = (label: string) => [...document.querySelectorAll('button')].find(b => b.textContent === label)!.click();
  const key = (code: string, key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code, key }));
  expect(actions.pause).toHaveBeenLastCalledWith(true);
  click('2 · Verona search');
  expect(session.segunda.phase).toBe('search');
  expect(actions.pause).toHaveBeenLastCalledWith(false);
  key('Digit3', '3');
  expect(session.segunda.phase).toBe('search');
  key('F9', 'F9');
  click('Mist on');
  click('Observer');
  click('Engine solo');
  expect(actions.mist).toHaveBeenCalledWith(false);
  expect(actions.mix).toHaveBeenCalledWith('Engine solo');
  key('Digit3', '3');
  expect(session.segunda.phase).toBe('intercept');
  expect(gym.camera(2)).toBeDefined();
  gym.tick(true);
  expect(gym.camera(2)).toBeUndefined();
  session.killPlayer();
  click('Repeat');
  expect(session.state.player.isDead).toBe(false);
  click('F9 · Gym');
  key('KeyR', 'r');
  expect(actions.snap).toHaveBeenCalledTimes(4);
  expect(gym.choosing).toBe(false);
});

it('handles second-finger taps once and clears held fire on Repeat and Gym', () => {
  const session = ready();
  const touch = new TouchControls(document.createElement('div'), {
    base: { sample: createFlightInput }, getThrottle: () => session.state.player.throttle,
  });
  touch.setVisible(true);
  const snap = vi.fn();
  const gym = installGym(session, { snap, pause: () => touch.clearHeldActions(), mist: vi.fn(), mix: vi.fn() });
  const bar = document.querySelector('.flight-gym-bar:last-child')!;
  const panel = bar.previousElementSibling!;
  const click = (label: string) => [...panel.querySelectorAll('button')].find(b => b.textContent === label)!.click();
  const open = bar.querySelector('button:first-child')!;
  const repeat = bar.querySelector('button:last-child')!;
  vi.spyOn(repeat, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 90, 40));
  const fire = touch.root.querySelector('.touch-btn--fire')!;
  const send = (target: Element, type: string, pointerId = 2, clientX = 0) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', isPrimary: pointerId === 1, pointerId, clientX }));
  try {
    click('3 · Rail attack');
    send(fire, 'pointerdown', 1);
    expect(touch.sample(FIXED_DT).fire).toBe(true);
    send(repeat, 'pointerdown');
    send(repeat, 'pointercancel');
    send(repeat, 'pointerup');
    send(repeat, 'pointerdown');
    send(repeat, 'pointerup', 2, 500);
    send(repeat, 'click');
    expect(snap).toHaveBeenCalledTimes(1);
    send(repeat, 'pointerdown');
    send(repeat, 'pointerup');
    expect(snap).toHaveBeenCalledTimes(2);
    expect(touch.sample(FIXED_DT).fire).toBe(false);
    send(repeat, 'click');
    expect(snap).toHaveBeenCalledTimes(2);
    send(fire, 'pointerup', 1);
    send(repeat, 'pointerdown', 1);
    send(repeat, 'pointerup', 1);
    send(repeat, 'click', 1);
    expect(snap).toHaveBeenCalledTimes(3);
    send(fire, 'pointerdown', 1);
    expect(touch.sample(FIXED_DT).fire).toBe(true);
    send(open, 'pointerdown');
    send(open, 'pointerup');
    expect(gym.choosing).toBe(true);
    expect(touch.sample(FIXED_DT).fire).toBe(false);
    click('Hide labels');
    send(repeat, 'pointerdown');
    send(repeat, 'pointerup');
    expect(gym.choosing).toBe(true);
    expect(snap).toHaveBeenCalledTimes(3);
  } finally {
    touch.dispose();
  }
});

it('routes both solos and restores all channels', () => {
  const mix = createMixer();
  const ctx = { createGain: () => ({ connect() {}, gain: { value: 1 } }) };
  const buses = mix.connect(ctx as unknown as AudioContext, {} as GainNode);
  const levels = () => [buses.engine, buses.radio, buses.other].map(node => node.gain.value);
  mix.select('Radio solo');
  expect(levels()).toEqual([0, 1, 0]);
  mix.select('Engine solo');
  expect(levels()).toEqual([1, 0, 0]);
  mix.select('Full mix');
  expect(levels()).toEqual([1, 1, 1]);
});
