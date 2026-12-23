import { expect, it, vi } from 'vitest';
import { SegundaEffects } from '../src/audio/segundaEffects.ts';
import { SoundEngine } from '../src/audio/soundEngine.ts';
import { listenerFrameFromEulerDeg } from '../src/audio/spatial.ts';
import { SEGUNDA_TRAIN } from '../src/combat/segundaTrain.ts';
import type { SimEvent } from '../src/mission/session.ts';

function audioFixture() {
  const param = () => ({ value: 0, setTargetAtTime: vi.fn() });
  const createBufferSource = vi.fn(() => ({
    playbackRate: param(), loop: false, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(),
  }));
  const createGain = vi.fn(() => ({ gain: param(), connect: vi.fn(), disconnect: vi.fn() }));
  const createStereoPanner = vi.fn(() => ({ pan: param(), connect: vi.fn(), disconnect: vi.fn() }));
  const ctx = {
    sampleRate: 8000, currentTime: 5, createBufferSource, createGain, createStereoPanner,
    createBuffer: (_channels: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
  };
  const ambience = {} as AudioNode;
  const master = {} as AudioNode;
  return { ctx, ambience, master, effects: new SegundaEffects(ctx as unknown as AudioContext, ambience, master) };
}

it('pans and attenuates the moving train, trades steam for braking, and stops its sources', () => {
  const { ctx, ambience, effects } = audioFixture();
  const origin = { x: 0, y: 0, z: 0 };
  const listener = listenerFrameFromEulerDeg(origin, origin);
  const motion = { pos: { x: 50, y: 0, z: 0 }, speed: SEGUNDA_TRAIN.cruiseSpeed, powered: true, braking: false };
  effects.updateTrain('opening', motion, listener);
  expect(ctx.createBufferSource).toHaveBeenCalledTimes(3);
  const [rail, steam, brake] = ctx.createGain.mock.results.map(({ value }) => value.gain);
  const pan = ctx.createStereoPanner.mock.results[0]!.value;
  expect(pan.connect).toHaveBeenCalledWith(ambience);
  expect(pan.pan.setTargetAtTime.mock.lastCall?.[0]).toBe(1);
  const nearRail = rail!.setTargetAtTime.mock.lastCall?.[0];
  expect(nearRail).toBeGreaterThan(0);
  expect(steam!.setTargetAtTime.mock.lastCall?.[0]).toBeGreaterThan(0);

  effects.updateTrain('opening', { ...motion, pos: { ...motion.pos, x: -350 } }, listener);
  expect(pan.pan.setTargetAtTime.mock.lastCall?.[0]).toBe(-1);
  expect(rail!.setTargetAtTime.mock.lastCall?.[0]).toBeLessThan(nearRail);
  effects.updateTrain('opening', { ...motion, speed: motion.speed / 2, powered: false, braking: true }, listener);
  const sources = ctx.createBufferSource.mock.results.map(({ value }) => value);
  expect(sources[0]!.playbackRate.setTargetAtTime.mock.lastCall?.[0]).toBeLessThan(1);
  expect(steam!.setTargetAtTime.mock.lastCall?.[0]).toBe(0);
  expect(brake!.setTargetAtTime.mock.lastCall?.[0]).toBeGreaterThan(0);

  effects.updateTrain('opening', { ...motion, speed: 0, powered: false, braking: true }, listener);
  for (const source of sources) expect(source.stop.mock.lastCall?.[0]).toBeGreaterThan(ctx.currentTime);
  effects.updateTrain('west', motion, listener);
  effects.clear();
  for (const { value } of ctx.createBufferSource.mock.results) {
    expect(value.stop.mock.lastCall?.[0]).toBeGreaterThan(ctx.currentTime);
  }
  for (const { value } of ctx.createGain.mock.results) {
    expect(value.gain.setTargetAtTime.mock.lastCall?.[0]).toBe(0);
  }
});

it('plays directional flak muzzle transients on the master bus and clears their tails on exit', () => {
  const { ctx, master, effects } = audioFixture();
  const origin = { x: 0, y: 0, z: 0 };
  const listener = listenerFrameFromEulerDeg(origin, origin);
  effects.playShot('wagon', { x: 150, y: 0, z: 0 }, 150, listener);
  effects.playShot('crossing', { x: -550, y: 0, z: 0 }, 550, listener);
  effects.playShot('crossing', { x: -1200, y: 0, z: 0 }, 1200, listener);
  expect(ctx.createBufferSource).toHaveBeenCalledTimes(2);
  const [near, far] = ctx.createGain.mock.results.map(({ value }) => value.gain.value);
  expect(near).toBeGreaterThan(far!);
  const panners = ctx.createStereoPanner.mock.results.map(({ value }) => value);
  expect(panners.map((node) => node.pan.value)).toEqual([1, -1]);
  for (const node of panners) expect(node.connect).toHaveBeenCalledWith(master);

  effects.clear();
  for (const { value } of ctx.createBufferSource.mock.results) {
    expect(value.loop).toBe(false);
    expect(value.stop).toHaveBeenCalledOnce();
  }
});

it('uses the flight context for December pause and the master gain for mute', () => {
  const { ctx } = audioFixture();
  const sound = new SoundEngine();
  const suspend = vi.fn(async () => undefined);
  const resume = vi.fn(async () => undefined);
  const master = { gain: { setTargetAtTime: vi.fn() } };
  Object.assign(sound, { ctx: { ...ctx, suspend, resume }, master });
  const shot: SimEvent = { type: 'segunda_flak_fire', source: 'wagon', pos: { x: 150, y: 0, z: 0 }, distance: 150 };
  sound.handleEvents([shot]);

  sound.setPaused(true);
  sound.handleEvents([shot]);
  expect(suspend).toHaveBeenCalledOnce();
  expect(ctx.createBufferSource).toHaveBeenCalledOnce();

  sound.toggleMute();
  sound.setPaused(false);
  expect(resume).toHaveBeenCalledOnce();
  expect(master.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, ctx.currentTime, 0.03);
  sound.clearSegundaEffects();
  expect(ctx.createBufferSource.mock.results[0]!.value.stop).toHaveBeenCalledOnce();
});
