// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from 'vitest';
import { WEAPONS_CONFIG } from '../src/combat/config.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { WORLD_CONFIG } from '../src/core/config.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { BrowserInputSource } from '../src/platform/browserInput.ts';
import { TouchControls } from '../src/platform/touchControls.ts';

function controls() {
  const base = new BrowserInputSource(window, () => []);
  const touch = new TouchControls(document.body, { base, getThrottle: () => 0.5 });
  touch.setVisible(true);
  onTestFinished(() => {
    touch.dispose();
    base.dispose();
    vi.restoreAllMocks();
  });
  const fire = touch.root.querySelector('.touch-btn--fire')!;
  const stick = touch.root.querySelector('.touch-stick')!;
  const throttle = touch.root.querySelector('.touch-throttle')!;
  vi.spyOn(throttle, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 44, 100));
  return { touch, fire, stick, throttle, sample: () => touch.sample(FIXED_DT) };
}

function pointer(target: EventTarget, type: string, pointerId = 1, clientY = 0) {
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', pointerId, clientX: 40, clientY }));
}

function cancel(target: Element, ...remaining: Element[]) {
  target.dispatchEvent(new TouchEvent('touchcancel', {
    bubbles: true,
    changedTouches: [new Touch({ target, identifier: 90 })],
    touches: remaining.map((target, i) => new Touch({ target, identifier: 100 + i })),
  }));
}

it('spends one volley for a between-tick tap, respects launch and cooldown, and repeats only while held', () => {
  const { fire, stick, sample } = controls();
  const session = createMissionSession(createInitialGameState());
  session.newGame('prologue');
  session.launchMission();
  const { player } = session.state;
  const { roundsPerVolley, volleyIntervalSec } = WEAPONS_CONFIG;
  const interval = Math.ceil(volleyIntervalSec / FIXED_DT);
  const initial = player.ammo;
  const step = (ticks = 1) => {
    for (let i = 0; i < ticks; i++) session.step(FIXED_DT, sample());
  };
  const tap = () => {
    pointer(fire, 'pointerdown');
    pointer(fire, 'pointerup');
    pointer(fire, 'lostpointercapture');
  };
  tap();
  step(2);
  expect(player.ammo).toBe(initial);
  tap();
  step();
  expect(player.ammo).toBe(initial - roundsPerVolley);
  tap();
  step(interval + 1);
  expect(player.ammo).toBe(initial - roundsPerVolley);

  pointer(stick, 'pointerdown', 2);
  pointer(fire, 'pointerdown');
  pointer(stick, 'pointercancel', 2);
  cancel(stick);
  step(interval + 1);
  expect(player.ammo).toBe(initial - 3 * roundsPerVolley);
  pointer(window, 'pointerup');
  step(interval + 1);
  expect(player.ammo).toBe(initial - 3 * roundsPerVolley);
});

it('keeps steering and throttle live when only FOGO is cancelled, then releases each control', () => {
  const { fire, stick, throttle, sample, touch } = controls();
  pointer(stick, 'pointerdown', 2);
  pointer(throttle, 'pointerdown', 3);
  pointer(fire, 'pointerdown');
  cancel(fire, stick, throttle);
  pointer(throttle, 'pointermove', 3, 100);
  expect(sample()).toMatchObject({ fire: false, roll: 1, throttleDelta: -1 });
  pointer(fire, 'pointerdown');
  pointer(window, 'pointercancel', 3);
  pointer(throttle, 'pointermove', 3, 0);
  cancel(stick, fire);
  expect(sample()).toMatchObject({ fire: true, roll: 0, throttleDelta: -1 });
  pointer(window, 'pointercancel');
  expect(sample().fire).toBe(false);
  expect(touch.isInteracting()).toBe(false);
});

it('keeps a second firing finger and keyboard independent of cancellation', () => {
  const { fire, sample } = controls();
  pointer(fire, 'pointerdown');
  pointer(fire, 'pointerdown', 2);
  pointer(fire, 'pointercancel');
  cancel(fire, fire);
  expect(sample().fire).toBe(true);
  pointer(fire, 'pointerup', 2);
  expect(sample().fire).toBe(false);
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
  pointer(window, 'pointercancel');
  cancel(fire);
  expect(sample().fire).toBe(true);
  window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
  expect(sample().fire).toBe(false);
});

it.each(['pointercancel', 'lostpointercapture', 'touchcancel', 'blur', 'hidden', 'hide', 'reset'])(
  'discards unsampled fire on %s', reason => {
    const { fire, touch, sample } = controls();
    pointer(fire, 'pointerdown');
    if (reason === 'touchcancel') cancel(fire);
    else if (reason === 'blur') window.dispatchEvent(new Event('blur'));
    else if (reason === 'hidden') {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
    } else if (reason === 'hide') {
      pointer(fire, 'pointerup');
      touch.setVisible(false);
      touch.setVisible(true);
    } else if (reason === 'reset') {
      pointer(fire, 'pointerup');
      touch.clearHeldActions();
    } else pointer(fire, reason);
    expect(fire.classList.contains('is-pressed')).toBe(false);
    expect(sample().fire).toBe(false);
  },
);

it.each(['campaign', 'replay'])('keeps both drags through Piave flight checkpoints in %s', mode => {
  const { touch, stick, throttle, fire, sample } = controls();
  const bomb = touch.root.querySelector('.touch-btn--bomb')!;
  const session = createMissionSession(createInitialGameState(), { previewMissions: true });
  session.bootToMenu();
  if (mode === 'replay') expect(session.startChapterReplay('piave')).toBe(true);
  else session.newGame('piave');
  session.launchMission();
  const { mission, player, save } = session.state;
  const writes = save.writeCount;
  expect(mission.checkpointId).toBe('takeoff');
  Object.assign(player, { isOnGround: false, takeoffMode: false, speed: 55, throttle: 0.75 });
  pointer(stick, 'pointerdown', 2);
  pointer(throttle, 'pointerdown', 3);
  const { formationPoint, ipPoint } = WORLD_CONFIG.landmarks;
  for (const [checkpoint, z] of [['form_up', 600], ['navigate', formationPoint.z], ['target_run', ipPoint.z]] as const) {
    const spawn = session.piaveSpawnRevision;
    Object.assign(player.pos, { x: 0, y: 80, z });
    session.step(FIXED_DT, sample());
    expect(mission.checkpointId).toBe(checkpoint);
    pointer(fire, 'pointerdown', 4);
    pointer(bomb, 'pointerdown', 5);
    pointer(bomb, 'pointerup', 5);
    touch.clearHeldActions(session.isContinuousPiaveFlight(spawn));
    expect(sample()).toMatchObject({ roll: 1, throttleDelta: 1, fire: false, bomb: false });
    expect(fire.classList.contains('is-pressed')).toBe(false);
    pointer(fire, 'pointerup', 4);
    pointer(stick, 'pointermove', 2, 100);
    pointer(throttle, 'pointermove', 3, 100);
    expect(sample()).toMatchObject({ throttleDelta: -1, fire: false, bomb: false });
    expect(sample().pitch).toBeGreaterThan(0);
    pointer(stick, 'pointermove', 2);
    pointer(throttle, 'pointermove', 3);
  }
  if (mode === 'campaign') expect(save.lastCheckpointId).toBe('target_run');
  else expect(save.writeCount).toBe(writes);
  pointer(stick, 'pointerup', 2);
  pointer(throttle, 'pointercancel', 3);
  expect(touch.isInteracting()).toBe(false);
});

it.each(['jump', 'reset', 'pause', 'death', 'recon', 'blur'])('drops both Piave drags on %s', reason => {
  const { touch, stick, throttle, sample } = controls();
  const session = createMissionSession(createInitialGameState());
  session.newGame('piave');
  session.launchMission();
  const spawn = session.piaveSpawnRevision;
  pointer(stick, 'pointerdown', 2);
  pointer(throttle, 'pointerdown', 3);
  if (reason === 'jump') expect(session.jumpToCheckpoint('form_up')).toBe(true);
  if (reason === 'reset') {
    session.step(FIXED_DT, { ...sample(), reset: true });
    expect(session.state.mission.checkpointId).toBe('takeoff');
    expect(session.state.player.throttle).toBeGreaterThan(0);
  }
  if (reason === 'pause') session.pause();
  if (reason === 'death') session.killPlayer();
  if (reason === 'recon') session.state.mission.reconActive = true;
  if (reason === 'blur') window.dispatchEvent(new Event('blur'));
  else touch.clearHeldActions(session.isContinuousPiaveFlight(spawn));
  touch.syncThrottle();
  pointer(stick, 'pointermove', 2, 100);
  pointer(throttle, 'pointermove', 3, 100);
  expect(sample()).toMatchObject({ pitch: 0, roll: 0, throttleDelta: 0 });
  expect(touch.isInteracting()).toBe(false);
});

it('keeps held flight keys through formation until release or blur', () => {
  const base = new BrowserInputSource(window, () => []);
  onTestFinished(() => base.dispose());
  const key = (type: 'keydown' | 'keyup', code: string, repeat = false) =>
    window.dispatchEvent(new KeyboardEvent(type, { code, repeat }));
  const session = createMissionSession(createInitialGameState());
  session.newGame('piave');
  session.launchMission();
  const spawn = session.piaveSpawnRevision;
  const { player, mission } = session.state;
  Object.assign(player, { isOnGround: false, takeoffMode: false, speed: 55, throttle: 0.75 });
  Object.assign(player.pos, { x: 0, y: 80, z: 600 });
  const axes = ['ArrowDown', 'KeyD', 'ShiftRight'];
  const actions = ['Space', 'KeyB', 'KeyG', 'KeyR', 'KeyQ'];
  const held = { pitch: 1, roll: 1, throttleDelta: 1, fire: false, bomb: false, reset: false, lookYaw: 0 };
  for (const code of axes) key('keydown', code);
  expect(base.sample(FIXED_DT)).toMatchObject(held);
  session.step(FIXED_DT, base.sample(FIXED_DT));
  expect(mission.checkpointId).toBe('form_up');
  for (const code of actions) key('keydown', code);
  expect(base.sample(FIXED_DT)).toMatchObject({ fire: true, bomb: true, reset: true, lookYaw: -1 });
  base.clearHeldActions(session.isContinuousPiaveFlight(spawn));
  expect(base.sample(FIXED_DT)).toMatchObject(held);
  for (const code of [...axes, ...actions]) key('keydown', code, true);
  expect(base.sample(FIXED_DT)).toMatchObject(held);
  for (const code of [...axes, ...actions]) key('keyup', code);
  expect(base.sample(FIXED_DT)).toMatchObject({ pitch: 0, roll: 0, throttleDelta: 0 });
  key('keydown', 'KeyA');
  key('keydown', 'Space');
  expect(base.sample(FIXED_DT)).toMatchObject({ roll: -1, fire: true });
  window.dispatchEvent(new Event('blur'));
  key('keydown', 'KeyA', true);
  expect(base.sample(FIXED_DT)).toMatchObject({ roll: 0, fire: false });
});
