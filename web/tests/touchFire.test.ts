// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from 'vitest';
import { WEAPONS_CONFIG } from '../src/combat/config.ts';
import { FIXED_DT } from '../src/core/clock.ts';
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
