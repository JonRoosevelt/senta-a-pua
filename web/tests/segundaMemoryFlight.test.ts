// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput, sampleGamepad, sampleKeyboard } from '../src/core/input.ts';
import { stepPlayerFlight } from '../src/flight/flightModel.ts';
import { CADET_FLIGHT as FLIGHT, SegundaMemoryFlight } from '../src/mission/segundaMemoryFlight.ts';
import { TouchControls } from '../src/platform/touchControls.ts';

const idle = createFlightInput();

function fly(memory: SegundaMemoryFlight, sec: number, input = idle, touch = false, invert = false): void {
  for (let frame = 0; frame < Math.ceil(sec / FIXED_DT); frame++) memory.step(FIXED_DT, input, touch, invert);
}

function cadets() {
  const end = vi.fn();
  const memory = new SegundaMemoryFlight(end);
  memory.startDeck();
  memory.startCadets(0);
  fly(memory, FLIGHT.revealSec);
  return { memory, end };
}

describe('Second Pass friendship memory', () => {
  it.each([false, true])('flies the keyboard pitch and throttle with invert=%s', invert => {
    const { memory } = cadets();
    const input = createFlightInput();
    sampleKeyboard(new Set(['KeyS', 'ShiftLeft', 'KeyQ']), input);
    const { ramos } = memory.planes;
    const expected = structuredClone(ramos);
    const start = ramos.pos.y;
    fly(memory, 0.5, input, false, invert);
    for (let i = 0; i < 30; i++) {
      stepPlayerFlight(expected, { ...input, pitch: invert ? -1 : 1 }, FIXED_DT, { groundY: 0 });
    }
    expect(ramos.pos).toEqual(expected.pos);
    expect(ramos.rotationDeg).toEqual(expected.rotationDeg);
    expect((ramos.pos.y - start) * (invert ? -1 : 1)).toBeGreaterThan(3);
    expect(ramos.lookYawDeg).toBeLessThan(0);
    expect(memory.throttle).toBeGreaterThan(FLIGHT.cruise);
  });

  it.each([-1, 1] as const)('joins, passes and follows a %s controller turn', side => {
    const { memory, end } = cadets();
    const { ramos, peixoto } = memory.planes;
    fly(memory, 0.2, { ...idle, throttleDelta: -1 });
    fly(memory, 4);
    expect(memory.settled).toBe(true);
    expect(peixoto.pos.z).toBeLessThan(ramos.pos.z);
    memory.allowPass();
    expect(memory.phase).toBe('pass');
    fly(memory, 3, { ...idle, throttleDelta: 1 });
    expect(memory.phase).toBe('choose');
    expect(peixoto.pos.z).toBeGreaterThan(ramos.pos.z);
    const turn = createFlightInput();
    sampleGamepad({ axes: [side, 0, 0, 0], buttons: [] }, turn);
    fly(memory, 0.25, turn);
    expect(memory.phase).toBe('follow');
    expect(Math.abs(peixoto.rotationDeg.y)).toBeLessThan(Math.abs(ramos.rotationDeg.y));
    fly(memory, 1);
    expect(ramos.pos.x * side).toBeGreaterThan(5);
    for (const plane of [ramos, peixoto]) {
      expect(plane.rotationDeg.y * side).toBeLessThan(-5);
      expect(plane.rotationDeg.z * side).toBeLessThan(-2);
    }
    fly(memory, 0.5, { ...idle, roll: -side });
    fly(memory, 1);
    expect(peixoto.rotationDeg.z * side).toBeGreaterThan(2);
    fly(memory, FLIGHT.followHoldSec);
    expect(memory.phase).toBe('closing');
    memory.startItalyReturn();
    memory.complete();
    memory.skip();
    expect(end).toHaveBeenCalledExactlyOnceWith('complete');
  });

  it.each([-1, 1] as const)('waits for neutral before accepting a fresh yaw of %s', side => {
    const { memory } = cadets();
    fly(memory, FLIGHT.timeoutSec + FLIGHT.settleSec);
    memory.allowPass();
    const held = { ...idle, roll: -side, yaw: -side };
    for (let i = 0; i < FLIGHT.timeoutSec / FIXED_DT && memory.phase === 'pass'; i++) fly(memory, FIXED_DT);
    expect(memory.phase).toBe('choose');
    memory.planes.ramos.rotationDeg.z = 4;
    fly(memory, FLIGHT.timeoutSec + 1, held);
    expect(memory.phase).toBe('choose');
    expect(memory.hint('keyboard')).toContain('Centralize');
    fly(memory, FIXED_DT);
    memory.setSuspended(true);
    memory.setSuspended(false);
    fly(memory, 0.25, held);
    expect(memory.phase).toBe('choose');
    fly(memory, FIXED_DT);
    fly(memory, FIXED_DT, { ...idle, yaw: side });
    expect(memory.phase).toBe('follow');
  });

  it.each([-1, 1] as const)('lets the pilot explicitly choose %s with help', side => {
    const { memory } = cadets();
    fly(memory, FLIGHT.timeoutSec + FLIGHT.settleSec);
    memory.planes.ramos.rotationDeg.z = 30;
    memory.allowPass();
    expect(memory.hint('touch')).toBe('Nivele as asas.');
    expect(memory.phase).toBe('alongside');
    memory.planes.ramos.rotationDeg.z = 0;
    fly(memory, FLIGHT.timeoutSec + FLIGHT.assistSec);
    expect(memory.assist).toBe('choose');
    memory.assistTurn(side);
    fly(memory, 0.15);
    expect(memory.phase).toBe('follow');
    expect(memory.planes.ramos.rotationDeg.z * side).toBeLessThan(0);
  });

  it('recovers separation gradually, protects the ground and leaves pitch under pilot control', () => {
    const { memory } = cadets();
    const { ramos, peixoto } = memory.planes;
    peixoto.pos.x -= 150;
    fly(memory, 0.5, { ...idle, pitch: -1 });
    expect(peixoto.pos.x).toBeLessThan(-120);
    fly(memory, 3);
    expect(ramos.pos.y).toBe(FLIGHT.minAltitude);
    expect(ramos.rotationDeg.x).toBeLessThan(-25);
    fly(memory, 0.8, { ...idle, pitch: 1 });
    fly(memory, 3);
    expect(ramos.pos.y).toBeGreaterThan(FLIGHT.minAltitude + 5);
    expect(Math.hypot(peixoto.pos.x - ramos.pos.x, peixoto.pos.y - ramos.pos.y,
      peixoto.pos.z - ramos.pos.z)).toBeLessThan(18);
    expect(ramos.isDead).toBe(false);
  });

  it('pauses both planes and advances idle story beats without steering or using ammunition', () => {
    const { memory, end } = cadets();
    const before = structuredClone(memory.planes);
    memory.setSuspended(true);
    fly(memory, 30, { ...idle, roll: 1 });
    expect(memory.planes).toEqual(before);
    memory.setSuspended(false);
    fly(memory, FLIGHT.assistSec + 0.5);
    expect(memory.assist).toBe('join');
    fly(memory, 9);
    expect(memory.settled).toBe(true);
    memory.allowPass();
    fly(memory, FLIGHT.timeoutSec + 1);
    expect(memory.phase).toBe('choose');
    fly(memory, FLIGHT.timeoutSec + FLIGHT.followHoldSec + 1, { ...idle, fire: true, bomb: true });
    expect(memory.phase).toBe('choose');
    expect(memory.assist).toBe('choose');
    for (const angle of Object.values(memory.planes.ramos.rotationDeg)) expect(angle).toBeCloseTo(0);
    expect(memory.throttle).toBe(FLIGHT.cruise);
    expect(memory.planes.ramos.ammo).toBe(before.ramos.ammo);
    memory.skip();
    memory.skip();
    expect(end).toHaveBeenCalledExactlyOnceWith('skip');
  });

  it('recovers from idle at the floor and ignores held controls throughout the exit', () => {
    const { memory } = cadets();
    const held = { ...idle, pitch: -1, throttleDelta: -1, roll: 1, lookYaw: 1 };
    for (let i = 0; i < 4200 && memory.phase !== 'closing'; i++) {
      memory.allowPass();
      memory.step(FIXED_DT, memory.assist === 'choose' ? { ...idle, roll: 1 } : idle);
    }
    const { ramos } = memory.planes;
    Object.assign(ramos, { speed: 0, throttle: 0, lookYawDeg: 60 });
    Object.assign(ramos.rotationDeg, { x: -80, z: 150 });
    ramos.pos.y = FLIGHT.minAltitude;
    fly(memory, FIXED_DT, held);
    expect(ramos.rotationDeg.z).toBeGreaterThan(140);
    expect(ramos.pos.y).toBe(FLIGHT.minAltitude);
    fly(memory, FLIGHT.closingSec, held);
    expect(ramos.pos.z).toBeLessThan(memory.planes.peixoto.pos.z);
    expect(ramos.speed).toBeGreaterThan(45);
    expect(ramos.throttle).toBeCloseTo(FLIGHT.cruise);
    expect(ramos.lookYawDeg).toBeCloseTo(0);
    expect(ramos.rotationDeg.x).toBeCloseTo(0);
    expect(ramos.pos.y).toBe(FLIGHT.minAltitude);
    expect(memory.hint('touch')).toBe('');
  });

  it('uses both touch axes and the lever together, then levels on release without weapons', () => {
    const { memory } = cadets();
    const root = document.createElement('div');
    document.body.append(root);
    const touch = new TouchControls(root, {
      base: { sample: () => idle }, getThrottle: () => memory.throttle, cadet: true,
    });
    try {
      const stick = touch.root.querySelector<HTMLElement>('.touch-stick')!;
      const lever = touch.root.querySelector<HTMLElement>('.touch-throttle')!;
      vi.spyOn(stick, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100));
      vi.spyOn(lever, 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 0, 40, 100));
      touch.setVisible(true);
      stick.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, clientX: 80, clientY: 80 }));
      lever.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2, clientX: 220, clientY: 5 }));
      for (let i = 0; i < 20; i++) memory.step(FIXED_DT, touch.sample(FIXED_DT), true);
      const { ramos } = memory.planes;
      expect(ramos.rotationDeg.x).toBeGreaterThan(5);
      expect(ramos.rotationDeg.z).toBeLessThan(-10);
      expect(memory.throttle).toBeGreaterThan(0.7);
      stick.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }));
      lever.dispatchEvent(new PointerEvent('pointerup', { pointerId: 2 }));
      for (let i = 0; i < 180; i++) memory.step(FIXED_DT, touch.sample(FIXED_DT), true);
      expect(Math.abs(ramos.rotationDeg.z)).toBeLessThan(1);
      expect(memory.throttle).toBeGreaterThan(0.9);
      expect([...touch.root.querySelectorAll('button')].every(button => button.disabled)).toBe(true);
    } finally {
      touch.dispose();
      root.remove();
    }
  });
});
