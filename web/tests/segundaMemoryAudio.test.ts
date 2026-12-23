import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { RADIO_DUCK_FACTOR } from '../src/audio/radioQueue.ts';
import { MEMORY_LINES, SEGUNDA_MEMORY_MASTERS, SEGUNDA_RADIO, type MemoryCue, type MemoryMasters } from '../src/audio/segundaAudio.ts';
import { SoundEngine } from '../src/audio/soundEngine.ts';
import type { MemoryPlayback } from '../src/ui/segundaMemory.ts';

const buffer = { duration: 12 };

function audioParam() {
  return {
    value: 1,
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
  };
}

function fixture(masters: MemoryMasters = {}) {
  const sound = new SoundEngine(masters);
  const aircraft = { gain: audioParam() };
  const radioDuck = { gain: audioParam() };
  const master = { gain: audioParam() };
  const wakeGain = { gain: audioParam(), connect: vi.fn(), disconnect: vi.fn() };
  const wakeDuck = { gain: audioParam(), connect: vi.fn(), disconnect: vi.fn() };
  const sources: ReturnType<typeof makeSource>[] = [];
  function makeSource() {
    return {
      buffer: null, loop: false, loopStart: -1, loopEnd: 0, playbackRate: { value: 0 },
      onended: null as (() => void) | null,
      start: vi.fn(), stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn(),
    };
  }
  let decode!: (value: typeof buffer | PromiseLike<typeof buffer>) => void;
  const decoding = new Promise<typeof buffer>((resolve) => { decode = resolve; });
  const ctx = {
    currentTime: 4, state: 'running',
    createBufferSource: () => {
      const source = makeSource();
      sources.push(source);
      return source;
    },
    createGain: vi.fn(() => wakeGain).mockReturnValueOnce(wakeGain).mockReturnValueOnce(wakeDuck),
    decodeAudioData: vi.fn(() => decoding),
    suspend: vi.fn(async (): Promise<void> => { ctx.state = 'suspended'; }),
    resume: vi.fn(async (): Promise<void> => { ctx.state = 'running'; }),
  };
  const fetchWake = vi.fn(async (_url: string, _options?: RequestInit) => ({
    ok: true, arrayBuffer: async () => new ArrayBuffer(8),
  }));
  vi.stubGlobal('fetch', fetchWake);
  Object.assign(sound, { ctx, master, engine: { memoryGain: aircraft, duckGain: radioDuck }, applyEngine: vi.fn() });
  const publish = (phase: MemoryPlayback['phase'], fadeSeconds = 0.45, paused = false,
    cue: MemoryPlayback['cue'] = null, seconds = 0) => sound.syncMemory({ phase, fadeSeconds, paused, cue, seconds });
  return { sound, aircraft, radioDuck, master, wakeGain, wakeDuck, sources, decode, ctx, fetchWake, publish };
}

it.each(['pro_hit_blind', 'first_hit', 'german_response', 'suf_rings'])(
  'ducks ongoing effects only while %s is audible', id => {
    const { sound, master, radioDuck, wakeGain, wakeDuck, sources, ctx } = fixture();
    const effectsGain = { gain: audioParam() };
    Object.assign(sound, {
      effectsGain, radioBuffers: new Map([[id, buffer]]), sfxBuffers: new Map([['gunShot', buffer]]),
    });
    sound.handleEvents([{ type: 'volley' }]);
    expect(wakeGain.connect).toHaveBeenCalledWith(effectsGain);
    const ramp = effectsGain.gain.linearRampToValueAtTime;
    expect(ramp).not.toHaveBeenCalled();
    const cue = { id, durationSec: buffer.duration, remainingSec: buffer.duration };
    sound.syncRadio(cue);
    expect(wakeDuck.connect).toHaveBeenCalledWith(master);
    expect(ramp).toHaveBeenLastCalledWith(0.32, ctx.currentTime + 0.025);
    if (id === 'suf_rings') expect(radioDuck.gain.linearRampToValueAtTime)
      .toHaveBeenLastCalledWith(0.32, ctx.currentTime + 0.12);
    sound.toggleMute();
    expect(ramp).toHaveBeenLastCalledWith(1, ctx.currentTime + 0.25);
    sound.toggleMute();
    expect(ramp).toHaveBeenLastCalledWith(0.32, ctx.currentTime + 0.025);
    sources[1]!.onended!();
    expect(ramp).toHaveBeenLastCalledWith(1, ctx.currentTime + 0.25);
    sound.syncRadio({ ...cue, waitSec: undefined });
    expect(ramp).toHaveBeenLastCalledWith(0.32, ctx.currentTime + 0.025);
    sound.syncRadio(null);
    expect(ramp).toHaveBeenLastCalledWith(1, ctx.currentTime + 0.25);
  },
);

afterEach(() => {
  vi.unstubAllGlobals();
});

it.each([0.45, 0.12])('crossfades both deck edges over %s seconds with one source', async (fade) => {
  const { sound, publish, aircraft, radioDuck, master, wakeGain, wakeDuck, sources, decode, ctx, fetchWake } = fixture();
  const loading = sound.prepareMemoryWake();
  publish('approach', fade);
  expect(aircraft.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.78, 4 + fade);
  decode(buffer);
  await loading;
  expect(sources).toHaveLength(0);

  publish('deck', fade, false, 'boarding');
  const source = sources[0]!;
  expect(source).toMatchObject({ buffer, loop: true, loopStart: 0, loopEnd: buffer.duration, playbackRate: { value: 1 } });
  expect(source.connect).toHaveBeenCalledWith(wakeGain);
  expect(wakeGain.connect).toHaveBeenCalledWith(wakeDuck);
  expect(wakeDuck.connect).toHaveBeenCalledWith(master);
  expect(source.start).toHaveBeenCalledWith(4);
  expect(aircraft.gain.setValueAtTime).toHaveBeenCalledWith(1, 4);
  expect(aircraft.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, 4 + fade);
  expect(wakeGain.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.62, 4 + fade);
  publish('deck', fade, false, 'boarding', 2.5);
  publish('deck', fade);
  expect(radioDuck.gain.linearRampToValueAtTime).not.toHaveBeenCalled();
  expect(wakeGain.gain.linearRampToValueAtTime).toHaveBeenCalledOnce();
  expect(aircraft.gain.linearRampToValueAtTime).toHaveBeenCalledTimes(2);

  sound.toggleMute();
  expect(master.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 4, 0.03);
  sound.setPaused(true);
  publish('deck', fade, true);
  sound.setPaused(false);
  publish('deck', fade);
  expect(ctx.suspend).toHaveBeenCalledOnce();
  expect(ctx.resume).toHaveBeenCalledOnce();
  expect(source.stop).not.toHaveBeenCalled();
  expect(sources).toHaveLength(1);

  ctx.currentTime = 12;
  aircraft.gain.value = 0;
  wakeGain.gain.value = 0.62;
  publish('join', fade, false, 'join');
  expect(aircraft.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 12);
  expect(wakeGain.gain.setValueAtTime).toHaveBeenLastCalledWith(0.62, 12);
  expect(aircraft.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, 12 + fade);
  expect(wakeGain.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 12 + fade);
  expect(source.stop).toHaveBeenCalledWith(12 + fade);
  source.onended?.();
  expect(source.disconnect).toHaveBeenCalledOnce();
  expect(wakeGain.disconnect).toHaveBeenCalledOnce();
  expect(wakeDuck.disconnect).toHaveBeenCalledOnce();
  publish('italy', fade);
  expect(source.stop).toHaveBeenCalledOnce();
  expect(fetchWake).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/\/audio\/memory\/segunda\/open-water-wake\.wav$/), undefined);
  expect(ctx.decodeAudioData).toHaveBeenCalledOnce();
});

it('plays one dry narration over the live wake, stops on skip and starts fresh on replay', async () => {
  const { sound, publish, decode, sources, fetchWake } = fixture(SEGUNDA_MEMORY_MASTERS);
  publish('approach');
  decode(buffer);
  await sound.prepareMemoryWake();
  publish('deck');
  publish('deck', 0.45, false, 'boarding');
  await vi.waitFor(() => expect(sources).toHaveLength(2));
  expect(sources[0]!.loop).toBe(true);
  const voice = sources[1]!;
  expect(voice.start).toHaveBeenCalledExactlyOnceWith(4, 0, 5.295);
  sound.setPaused(true);
  publish('deck', 0.45, true, 'boarding', 1);
  sound.setPaused(false);
  publish('deck', 0.45, false, 'boarding', 1);
  publish('deck', 0.45, false, 'boarding', 3);
  expect(sources).toHaveLength(2);
  expect(voice.start).toHaveBeenCalledOnce();
  sound.syncMemory(null);
  expect(voice.stop).toHaveBeenCalledOnce();
  expect(voice.disconnect).toHaveBeenCalledOnce();
  publish('approach');
  publish('deck');
  publish('deck', 0.45, false, 'boarding');
  await vi.waitFor(() => expect(sources).toHaveLength(4));
  expect(sources[3]!.start).toHaveBeenCalledExactlyOnceWith(4, 0, 5.295);
  expect(fetchWake.mock.calls.filter(([url]) => url.endsWith('/ramos-deck-narration-dry.mp3'))).toHaveLength(1);
});

const clip = { url: '/test/registered-memory-voice.mp3', durationSec: 4 };

it.each(Object.keys(MEMORY_LINES) as MemoryCue[])('plays production %s from the first sample once', async cue => {
  const masterClip = SEGUNDA_MEMORY_MASTERS[cue];
  const { sound, publish, decode, sources, radioDuck, wakeDuck, master, fetchWake } = fixture(SEGUNDA_MEMORY_MASTERS);
  const deck = cue === 'boarding';
  const phase = deck ? 'deck' : cue === 'italy' || cue === 'joel' ? 'italy' : cue === 'laugh' ? 'closing' : 'join';
  publish('approach');
  decode(buffer);
  await sound.prepareMemoryWake();
  if (deck) publish('deck');
  publish(phase, 0.45, false, cue, 0.25);
  const voice = await vi.waitFor(() => {
    const source = sources.find(item => !item.loop);
    expect(source).toBeDefined();
    return source!;
  });
  expect(voice.start).toHaveBeenCalledExactlyOnceWith(4, 0, masterClip.durationSec);
  expect(voice.connect).toHaveBeenCalledWith(master);
  const duck = deck ? wakeDuck : radioDuck;
  expect(duck.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(RADIO_DUCK_FACTOR, 4.12);
  if (deck) expect(radioDuck.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, 4.25);
  voice.onended?.();
  expect(duck.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, 4.25);
  publish(phase, 0.45, false, cue, 1);
  expect(sources.filter(item => !item.loop)).toEqual([voice]);
  expect(fetchWake.mock.calls.filter(([url]) => url.endsWith(masterClip.url))).toHaveLength(1);
});

it('waits out a paused decode, preserves speech through mute and clears it before flight radio', async () => {
  const { sound, publish, decode, sources, radioDuck, ctx } = fixture({ italy: clip });
  const flightRadio = { id: 'joined', durationSec: 2, remainingSec: 2, audio: { url: clip.url } };
  publish('italy', 0.45, false, 'italy', 0.5);
  sound.setPaused(true);
  publish('italy', 0.45, true, 'italy', 0.5);
  decode(buffer);
  await sound.prepareMemoryWake();
  expect(sources).toHaveLength(0);

  sound.toggleMute();
  sound.setPaused(false);
  publish('italy', 0.45, false, 'italy', 0.5);
  await vi.waitFor(() => expect(sources).toHaveLength(1));
  const voice = sources[0]!;
  expect(voice.start).toHaveBeenCalledExactlyOnceWith(4, 0, clip.durationSec);
  expect(radioDuck.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, 4.25);
  sound.toggleMute();
  expect(radioDuck.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(RADIO_DUCK_FACTOR, 4.12);

  sound.setPaused(true);
  publish('italy', 0.45, true, 'italy', 1);
  expect(ctx.suspend).toHaveBeenCalledTimes(2);
  sound.setPaused(false);
  publish('italy', 0.45, false, 'italy', 1);
  expect(ctx.resume).toHaveBeenCalledTimes(2);
  expect(voice.start).toHaveBeenCalledOnce();
  expect(radioDuck.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(RADIO_DUCK_FACTOR, 4.12);

  sound.syncRadio(flightRadio);
  expect(sources).toEqual([voice]);
  sound.syncMemory(null);
  expect(voice.stop).toHaveBeenCalledOnce();
  expect(voice.disconnect).toHaveBeenCalledOnce();
  sound.syncRadio(flightRadio);
  expect(sources).toHaveLength(2);
  expect(sources[1]!.start).toHaveBeenCalledOnce();
  publish('approach');
  expect(sources[1]!.stop).toHaveBeenCalledOnce();
  publish('italy', 0.45, false, 'italy', 0.1);
  await vi.waitFor(() => expect(sources).toHaveLength(3));
  expect(sources[2]!.start).toHaveBeenCalledExactlyOnceWith(4, 0, clip.durationSec);
});

it.each(['skip', 'cue end', 'late tail', 'failed decode'] as const)('leaves speech silent after %s during decode', async exit => {
  const { sound, publish, sources, decode, radioDuck } = fixture({ italy: clip });
  publish('italy', 0.45, false, 'italy');
  const pendingVoice = (sound as unknown as { radioLoads: Map<string, Promise<unknown>> }).radioLoads.get(clip.url);
  if (exit === 'skip') sound.syncMemory(null);
  if (exit === 'cue end') publish('italy');
  if (exit === 'late tail') publish('italy', 0.45, false, 'italy', clip.durationSec);
  decode(exit === 'failed decode' ? Promise.reject(new Error('bad test clip')) : buffer);
  await sound.prepareMemoryWake();
  await pendingVoice;
  expect(sources).toHaveLength(0);
  expect(radioDuck.gain.linearRampToValueAtTime).not.toHaveBeenCalled();
});

it.each(['deck', 'paused', 'join', 'skip', 'failed decode'] as const)('handles a cold decode during %s', async (state) => {
  const { sound, publish, wakeGain, sources, decode, ctx } = fixture();
  publish('deck');
  if (state === 'paused') {
    sound.setPaused(true);
    publish('deck', 0.45, true);
  }
  if (state === 'join') publish('join');
  if (state === 'skip') sound.syncMemory(null);
  ctx.currentTime = 6;
  decode(state === 'failed decode' ? Promise.reject(new Error('invalid audio')) : buffer);
  await sound.prepareMemoryWake();
  expect(sources).toHaveLength(state === 'deck' ? 1 : 0);
  if (state === 'paused') {
    sound.setPaused(false);
    publish('deck');
  }
  if (state === 'deck' || state === 'paused') {
    expect(sources[0]!.start).toHaveBeenCalledOnce();
    expect(wakeGain.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.62, 6.12);
  }
  if (state === 'skip') {
    publish('approach');
    publish('deck');
    expect(sources[0]!.start).toHaveBeenCalledOnce();
    expect(ctx.decodeAudioData).toHaveBeenCalledOnce();
  }
});

it.each([false, true])('cleans up a skip and uses the cached buffer for replay (paused %s)', async (paused) => {
  const { sound, aircraft, wakeGain, publish, sources, decode, fetchWake } = fixture();
  decode(buffer);
  await sound.prepareMemoryWake();
  publish('deck');
  const first = sources[0]!;
  if (paused) sound.setPaused(true);
  sound.syncMemory(null);
  sound.syncMemory(null);
  if (paused) {
    expect(first.stop).toHaveBeenCalledWith();
    expect(aircraft.gain.setValueAtTime).toHaveBeenLastCalledWith(1, 4);
  } else {
    expect(first.stop).toHaveBeenCalledWith(4.045);
    expect(wakeGain.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 4.045);
    expect(aircraft.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, 4.12);
    first.onended?.();
  }
  expect(first.stop).toHaveBeenCalledOnce();
  expect(first.disconnect).toHaveBeenCalledOnce();
  sound.setPaused(false);
  publish('approach');
  publish('deck');
  expect(sources).toHaveLength(2);
  expect(sources[1]!.start).toHaveBeenCalledOnce();
  expect(fetchWake).toHaveBeenCalledOnce();
});

it.each([
  [SEGUNDA_MEMORY_MASTERS.joel, 84480, 'aa02840455aec07bc6a8b267966e94a32afdef8fa3700bd101bb20fe98987c92', 48000, '/audio/memory/segunda/joel-sp-return-radio.mp3'],
  [SEGUNDA_RADIO.joined, 84000, '477367e1b85e8f57e3907ff4b0b8a2ce7f4d0e8548cc8d620dc901457e6fe181', 48000, '/audio/radio/segunda/joel-sp-join-radio.mp3'],
  [SEGUNDA_RADIO.search_hint, 251520, '80ddf3fb7265d2e818324d40faa29574ffb8e7c405d392f6b460a0cfffa64e0a', 48000, '/audio/radio/segunda/joel-sp-search-hint-radio.mp3'],
  [SEGUNDA_RADIO.spot_opening, 109680, '25b11dc376344e63f5b00d6bc6b527593c4fdf2d3fed08e547860e33266a6f94', 48000, '/audio/radio/segunda/joel-sp-spot-opening-radio.mp3'],
  [SEGUNDA_RADIO.break, 101280, '9b658a0282c07dcfd9de3f41d1e36d037dfc62d859da11728c0b15663593b025', 48000, '/audio/radio/segunda/joel-sp-break-radio.mp3'],
  [SEGUNDA_RADIO.rejoined, 53768, '1c70bd173826134406946e90c0fef9a45fb9d19c2b747ec27667c7ad43e14b45', 48000, '/audio/radio/segunda/joel-sp-rejoined-radio.mp3'],
  [SEGUNDA_MEMORY_MASTERS.join, 103680, 'fea674c9f6df06439a2bdb3171607f6839072a72b1d56d34af75bde31dd32ef9', 48000],
  [SEGUNDA_MEMORY_MASTERS.lead, 69167, '4598ed963d8d010af9ded50b6c4b7436773ec0db243a97437d8669d775f0f1b0', 48000],
  [SEGUNDA_MEMORY_MASTERS.reply, 62400, '59ecf94b33d703200ad644e096d6c8947310124fad3a21e99125d8d51a26e9c5', 48000],
  [SEGUNDA_MEMORY_MASTERS.laugh, 126248, '72c77d3626bac0c89dda62ade34057dd627881166a7c9a3ff8d36fcfe954c187', 48000],
  [SEGUNDA_MEMORY_MASTERS.italy, 40320, '3e502beae7babd5606fdc3b0267c4845284436d5ddfa945addcb415c17bd7fa8'],
] as const)('matches the approved take and decoded length for %o', (clip, samples, hash, rate: number = 24000, expectedUrl?: string) => {
  const url = 'audio' in clip ? clip.audio.url : clip.url;
  if (expectedUrl) expect(url).toBe(expectedUrl);
  const bytes = readFileSync(new URL('../public' + url, import.meta.url));
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(hash);
  expect(clip.durationSec).toBe(samples / rate);
});

it('keeps the engine under Joel and releases the memory voice without cutting its tail', async () => {
  expect(MEMORY_LINES.joel[1]).toBe(2.8);
  const { sound, publish, aircraft, sources, decode } = fixture(SEGUNDA_MEMORY_MASTERS);
  publish('approach');
  decode(buffer);
  await sound.prepareMemoryWake();
  publish('closing', 0.45, false, 'laugh');
  expect(aircraft.gain.setTargetAtTime).toHaveBeenLastCalledWith(1, 4, 0.08);
  sound.syncMemory({ phase: 'closing', phaseSeconds: 3.5, paused: false, cue: null, seconds: 0.5, fadeSeconds: 0.45 });
  expect(aircraft.gain.setTargetAtTime).toHaveBeenLastCalledWith(0.1, 4, 0.08);
  publish('italy', 0.45, false, 'joel');
  expect(aircraft.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, 4.45);
  await vi.waitFor(() => expect(sources.length).toBeGreaterThan(0));
  const voice = sources.at(-1)!;
  publish('italy', 0.45, false, 'italy');
  expect(voice.stop).not.toHaveBeenCalled();
  voice.onended?.();
  expect(voice.disconnect).toHaveBeenCalledOnce();
});
