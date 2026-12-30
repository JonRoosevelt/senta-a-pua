// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { TRAIN_CONFIG } from '../src/combat/config.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { computePropSpinRate } from '../src/flight/flightModel.ts';
import { createFlightInput } from '../src/core/input.ts';
import { controls } from '../src/debug/labControls.ts';
import { createLab, types, type TestName } from '../src/debug/labSim.ts';

function rig() {
  const world = createLab();
  const get = (name: TestName) => world.find((e) => e.name === name)!;
  function run(seconds: number) {
    for (let i = 0; i < Math.round(seconds / FIXED_DT); i++)
      for (const e of world) e.advance(FIXED_DT, createFlightInput(), world);
  }
  return { world, get, run };
}

it('runs runway, stall, turn and collision inputs through the flight model', () => {
  const { get, run } = rig();
  const plane = (name: TestName) => get(name).state.planes[0]!;
  expect(plane('Collision').gear).toBe(true);
  run(0.5);
  expect(plane('Collision').p.pos.y).toBeGreaterThan(8);
  expect(plane('Collision').gear).toBe(true);
  expect(plane('Stall').status).toBe('Stall');
  run(2.5);
  expect(plane('Landing').p.isOnGround).toBe(true);
  expect(plane('Landing').p.isDead).toBe(false);
  expect(plane('Collision').p.isDead).toBe(true);
  expect(Math.abs(plane('Turn').p.rotationDeg.y)).toBeGreaterThan(10);
  run(5);
  expect(plane('Takeoff').p.isOnGround).toBe(false);
  expect(plane('Takeoff').p.pos.y).toBeGreaterThan(3);
});

it('tracks both dogfight speeds and the inside and outside formation slots', () => {
  const { get, run } = rig();
  const { planes, combat } = get('Evasion').state;
  const lead = planes[0]!.p, enemy = planes[1]!.p;
  for (const mode of ['CHASE', 'EXTEND', 'RETURN'] as const) {
    combat.fighter.aiState = mode;
    const before = [lead.propAngle, enemy.propAngle];
    run(FIXED_DT);
    for (const [i, p] of [lead, enemy].entries()) {
      const v = i ? combat.fighter.velocity : lead.velocity;
      const speed = Math.hypot(v.x, v.y, v.z);
      expect(p.propAngle - before[i]!).toBeCloseTo(computePropSpinRate(p.throttle, speed) * FIXED_DT, 8);
    }
  }
  const formation = get('Formation').state.planes;
  expect(formation[1]!.p.propAngle).toBeLessThan(formation[0]!.p.propAngle);
  expect(formation[2]!.p.propAngle).toBeGreaterThan(formation[0]!.p.propAngle);
});

it('hits both trucks, fires flak, drops a bomb and restarts the range', () => {
  const { get, run } = rig();
  const e = get('Gunnery'),
    c = e.state.combat;
  run(2.5);
  expect(c.trucks.map((t) => t.destroyed)).toEqual([true, true, false]);
  expect(c.flaks[0]!.shotsFired).toBeGreaterThan(0);
  expect(c.bombs.items.some((b) => b.active)).toBe(true);
  run(1.6);
  expect(c.trucks[2]!.destroyed).toBe(true);
  expect(c.explosions.some((b) => b.kind === 'bomb')).toBe(true);
  run(e.duration - 4);
  expect(e.state.combat.trucks.every((t) => !t.destroyed)).toBe(true);
});

it('brakes, destroys and resets a convoy without restarting nearby AI', () => {
  const { get, run } = rig();
  const convoy = get('Convoy'),
    ai = get('Pursuit');
  run(0.5);
  const speed = convoy.state.speed;
  run(2);
  expect(convoy.state.speed).toBeGreaterThan(speed);
  const { loco, boxcars } = convoy.state.combat.train;
  expect(loco.headingRad).toBe(Math.PI / 2);
  expect(loco.pos.x - loco.prevPos.x).toBeCloseTo(TRAIN_CONFIG.speed * FIXED_DT);
  expect(loco.pos.x - boxcars[0]!.pos.x).toBeCloseTo(TRAIN_CONFIG.firstBoxcarOffset - TRAIN_CONFIG.locoCenterOffset);
  expect(boxcars[0]!.pos.x - boxcars[1]!.pos.x).toBeCloseTo(TRAIN_CONFIG.boxcarSpacing);
  expect(ai.state.combat.fighter.aiState).toBe('EXTEND');
  run(5.8);
  expect(convoy.state.speed).toBe(0);
  run(0.4);
  expect(convoy.state.combat.train.loco.destroyed).toBe(true);
  const now = ai.state.time;
  convoy.reset();
  expect(ai.state.time).toBe(now);
  expect(convoy.state.combat.train.loco.destroyed).toBe(false);
  run(0.2);
  expect(ai.state.time).toBeGreaterThan(now);
});

it('focuses, pilots a chosen aircraft, releases, pauses, resets and hides controls', () => {
  const { world, get, run } = rig();
  const focus = vi.fn();
  const ui = controls(world, document.createElement('canvas'), focus, vi.fn());
  ui.select(world[0]!);
  const click = (key: string) => document.querySelector<HTMLButtonElement>('[data-' + key + ']')!.click();
  const select = (key: string, i: number) => {
    const el = document.querySelector<HTMLSelectElement>('[aria-label="' + key + '"]')!;
    el.selectedIndex = i;
    el.dispatchEvent(new Event('change'));
  };
  expect(new Set(ui.current.state.planes.map((a) => a.model))).toEqual(new Set(Object.keys(types)));
  const rate = document.querySelector<HTMLSelectElement>('[aria-label="Test speed"]')!;
  for (const speed of [0.25, 0.5]) {
    const check = () => {
      expect(rate.value).toBe(String(speed));
      expect(ui.current.rate).toBe(speed);
    };
    select('Test speed', speed === 0.25 ? 1 : 2);
    select('Focus', world.indexOf(get('Structures')));
    expect(rate.value).toBe('1');
    select('Focus', 0);
    check();
    click('fly');
    expect(ui.pilot).toBe(0);
    check();
    click('reset');
    check();
  }
  select('Test speed', 3);
  select('Aircraft', 2);
  click('fly');
  const pilot = ui.current.state.planes[2]!;
  expect(pilot.owned).toBe(true);
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
  ui.sample();
  for (let i = 0; i < 120; i++) ui.current.advance(FIXED_DT, ui.input, world);
  expect(pilot.p.speed).toBeGreaterThan(0);
  const angle = pilot.p.propAngle;
  ui.current.advance(FIXED_DT, ui.input, world);
  expect(pilot.p.propAngle - angle).toBeCloseTo(computePropSpinRate(pilot.p.throttle, pilot.p.speed) * FIXED_DT, 8);
  click('fly');
  expect(ui.current.state.planes[2]!.owned).toBe(false);
  expect(ui.current.state.planes[2]!.p.propAngle).toBe(pilot.p.propAngle);
  select('Focus', world.indexOf(get('Convoy')));
  click('more');
  click('blast');
  expect(ui.current.state.combat.train.loco.destroyed).toBe(true);
  select('Test speed', 0);
  click('reset');
  run(0.5);
  expect(ui.current.state.time).toBe(0);
  expect(get('Formation').state.time).toBeGreaterThan(0);
  click('hide');
  expect(ui.hidden).toBe(true);
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyH' }));
  expect(ui.hidden).toBe(false);
  expect(focus).toHaveBeenCalled();
});
