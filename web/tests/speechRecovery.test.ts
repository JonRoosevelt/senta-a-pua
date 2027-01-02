import { afterEach, expect, it, vi } from 'vitest';
import { SPEECH_WAIT_SEC } from '../src/audio/radioQueue.ts';
import { SoundEngine } from '../src/audio/soundEngine.ts';
import { advancePiaveRadio, createMissionFlowState, playRadio, RADIO_LINES } from '../src/mission/missionFlow.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(['blocked', 'error', 'stalled', 'unmute'] as const)('retries %s narration from zero and fences stale events', async reason => {
  vi.useFakeTimers();
  const play = vi.fn().mockResolvedValue(undefined);
  if (reason === 'blocked' || reason === 'unmute') play.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));
  if (reason === 'stalled') play.mockReturnValueOnce(new Promise(() => {}));
  const media: Media[] = [];
  class Media {
    currentTime = 0;
    onerror?: () => void;
    onended?: () => void;
    play = play;
    pause = vi.fn();
    setAttribute = vi.fn();
    constructor() { media.push(this); }
  }
  vi.stubGlobal('Audio', Media);
  const sound = new SoundEngine();
  const onBlocked = vi.fn();
  const onEnded = vi.fn();
  const onPlaying = vi.fn();
  if (reason === 'unmute') sound.toggleMute();
  sound.playVoiceover('/diary.mp3', { onBlocked, onEnded, onPlaying: reason === 'unmute' ? onPlaying : undefined });
  const first = media[0]!;
  const staleError = first.onerror!;
  const staleEnd = first.onended!;
  await Promise.resolve();
  if (reason === 'error') staleError();
  if (reason === 'stalled') {
    expect(sound.getVoiceoverTimeSec()).toBe('pending');
    vi.advanceTimersByTime(SPEECH_WAIT_SEC * 1000);
  }
  expect(onBlocked).toHaveBeenCalledOnce();
  if (reason === 'unmute') sound.toggleMute();
  else sound.retryVoiceover({ onPlaying });
  await Promise.resolve();
  staleError();
  staleEnd();
  expect(onPlaying).toHaveBeenCalledOnce();
  expect(onEnded).not.toHaveBeenCalled();
  expect(sound.getVoiceoverTimeSec()).toBe(0);
  media[1]!.currentTime = 3;
  expect(sound.getVoiceoverTimeSec()).toBe(3);
  media[1]!.onended!();
  expect(onEnded).toHaveBeenCalledOnce();
  sound.stopVoiceover();
  sound.retryVoiceover();
  expect(play).toHaveBeenCalledTimes(2);
});

it.each(['fetch', 'decode', 'timeout', 'mute', 'warning'] as const)('releases pending Piave speech on %s', async reason => {
  const flow = createMissionFlowState();
  playRadio(flow, RADIO_LINES.discoverTrain);
  const cue = flow.radio!;
  const sound = new SoundEngine();
  const start = vi.fn();
  let resolve!: (value: { duration: number }) => void;
  const decoded = new Promise<{ duration: number }>(done => { resolve = done; });
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: reason !== 'fetch', arrayBuffer: async () => new ArrayBuffer(8),
  })));
  const ctx = { state: 'running', currentTime: 1, createBufferSource: () => ({ start, connect: vi.fn() }),
    createGain: () => ({ gain: {}, connect: vi.fn() }),
    decodeAudioData: () => reason === 'decode' ? Promise.reject(new Error('broken')) : decoded };
  if (reason === 'mute') sound.toggleMute();
  Object.assign(sound, { ctx, master: {}, playRadioChime: vi.fn() });
  sound.syncRadio(cue);
  if (reason === 'timeout') advancePiaveRadio(flow, SPEECH_WAIT_SEC);
  if (reason === 'warning') {
    playRadio(flow, RADIO_LINES.outOfBounds);
    expect(flow.radio?.id).toBe(RADIO_LINES.outOfBounds.id);
    sound.syncRadio(null);
  }
  resolve({ duration: cue.durationSec });
  await vi.waitFor(() => expect(reason === 'warning' || !cue.waitSec).toBe(true));
  await new Promise(done => setTimeout(done, 0));
  expect(start).not.toHaveBeenCalled();
  if (reason !== 'warning') {
    advancePiaveRadio(flow, 0.1);
    expect(cue.remainingSec).toBeLessThan(cue.durationSec);
  }
});

it('holds the commander at the same playback position while paused and resumes muted', async () => {
  vi.useFakeTimers();
  const play = vi.fn().mockResolvedValue(undefined);
  const pause = vi.fn();
  const media = { currentTime: 3.867, play, pause, muted: false, setAttribute: vi.fn() };
  vi.stubGlobal('Audio', class { constructor() { return media; } });
  const sound = new SoundEngine();
  const onBlocked = vi.fn();
  sound.playVoiceover('/audio/briefing/prologue_brief_02.mp3', { onBlocked });
  await Promise.resolve();
  sound.setPaused(true);
  expect(pause).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(SPEECH_WAIT_SEC * 2000);
  expect(onBlocked).not.toHaveBeenCalled();
  sound.toggleMute();
  sound.setPaused(false);
  await Promise.resolve();
  expect(media.muted).toBe(true);
  expect(play).toHaveBeenCalledTimes(2);
  expect(sound.getVoiceoverTimeSec()).toBe(3.867);
  sound.stopVoiceover();
});

it('plays preloaded WebAudio voiceover across pause/resume, fences stale ends and preserves retry onPlaying', async () => {
  vi.useFakeTimers();
  const sources: Array<{
    buffer: { duration: number } | null;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    onended: (() => void) | null;
  }> = [];
  const ctx = {
    state: 'running' as AudioContextState,
    currentTime: 2,
    createBufferSource: vi.fn(() => {
      const src = {
        buffer: null as { duration: number } | null,
        start: vi.fn(),
        stop: vi.fn(),
        connect: vi.fn(),
        disconnect: vi.fn(),
        onended: null as (() => void) | null,
      };
      sources.push(src);
      return src;
    }),
    createGain: vi.fn(() => ({ gain: { value: 1, setTargetAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() })),
    decodeAudioData: vi.fn(async () => ({ duration: 5.8 })),
    suspend: vi.fn(async () => { ctx.state = 'suspended'; }),
    resume: vi.fn(async () => { ctx.state = 'running'; }),
  };
  const master = { gain: { value: 0.6, setTargetAtTime: vi.fn() } };
  const fetchMock = vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }));
  vi.stubGlobal('fetch', fetchMock);
  const sound = new SoundEngine();
  Object.assign(sound, { ctx, output: master, master });
  sound.preloadVoiceover('/audio/piave/ramos-return.mp3');
  await vi.waitFor(() => expect(ctx.decodeAudioData).toHaveBeenCalledOnce());

  const onPlaying = vi.fn();
  const onEnded = vi.fn();
  const onBlocked = vi.fn();
  sound.playVoiceover('/audio/piave/ramos-return.mp3', { onPlaying, onEnded, onBlocked });
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(onPlaying).toHaveBeenCalledOnce();
  expect(sources).toHaveLength(1);
  expect(sources[0]!.start).toHaveBeenCalledWith(2, 0);

  ctx.currentTime = 4.2;
  expect(sound.getVoiceoverTimeSec()).toBeCloseTo(2.2, 5);
  sound.setPaused(true);
  expect(sources[0]!.stop).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(SPEECH_WAIT_SEC * 2000);
  expect(onBlocked).not.toHaveBeenCalled();
  expect(sound.getVoiceoverTimeSec()).toBeCloseTo(2.2, 5);

  sound.toggleMute();
  sound.setPaused(false);
  await Promise.resolve();
  expect(sources).toHaveLength(2);
  expect(sources[1]!.start).toHaveBeenCalledWith(4.2, expect.closeTo(2.2, 5));
  ctx.currentTime = 6.5;
  expect(sound.getVoiceoverTimeSec()).toBeCloseTo(4.5, 5);
  sources[1]!.onended!();
  expect(onEnded).toHaveBeenCalledOnce();
  sound.dispose();

  const play = vi.fn()
    .mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'))
    .mockResolvedValueOnce(undefined);
  vi.stubGlobal('Audio', class {
    currentTime = 0;
    play = play;
    pause = vi.fn();
    setAttribute = vi.fn();
  });
  const fallback = new SoundEngine();
  const firstOnPlaying = vi.fn();
  const retryOnPlaying = vi.fn();
  fallback.playVoiceover('/audio/piave/ramos-return.mp3', { onPlaying: firstOnPlaying, onBlocked });
  await Promise.resolve();
  expect(fallback.isVoiceoverBlocked).toBe(true);
  fallback.retryVoiceover({ onPlaying: retryOnPlaying });
  await Promise.resolve();
  expect(firstOnPlaying).toHaveBeenCalledOnce();
  expect(retryOnPlaying).toHaveBeenCalledOnce();
  fallback.stopVoiceover();
});

it('waits for decoding but releases a started voice when the running audio clock stays frozen', async () => {
  vi.useFakeTimers();
  let resolve!: (buffer: { duration: number }) => void;
  const decoded = new Promise<{ duration: number }>(done => { resolve = done; });
  vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }));
  const sound = new SoundEngine();
  const ctx = {
    state: 'running', currentTime: 0.0058, decodeAudioData: () => decoded,
    createBufferSource: () => ({ connect: vi.fn(), start: vi.fn(), stop: vi.fn(), disconnect: vi.fn() }),
    createGain: () => ({ gain: {}, connect: vi.fn(), disconnect: vi.fn() }),
  };
  Object.assign(sound, { ctx, master: {} });
  const onBlocked = vi.fn();
  sound.playVoiceover('/diary.mp3', { onBlocked });
  await vi.advanceTimersByTimeAsync(SPEECH_WAIT_SEC * 1000 - 1);
  expect(sound.getVoiceoverTimeSec()).toBe('pending');
  resolve({ duration: 6.8 });
  await vi.advanceTimersByTimeAsync(0);
  expect(sound.getVoiceoverTimeSec()).toBe(0);
  vi.advanceTimersByTime(1000);
  expect(onBlocked).toHaveBeenCalledOnce();
  expect(sound.getVoiceoverTimeSec()).toBeNull();

  const play = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('Audio', class {
    currentTime = 0;
    setAttribute = vi.fn();
    pause = vi.fn();
    play = play;
  });
  vi.spyOn(sound, 'unlock').mockImplementation(() => {});
  sound.retryVoiceover();
  expect(play).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(0);
  expect(sound.getVoiceoverTimeSec()).toBe(0);
  vi.advanceTimersByTime(SPEECH_WAIT_SEC * 1000);
  expect(sound.getVoiceoverTimeSec()).toBeNull();
  expect(onBlocked).toHaveBeenCalledTimes(2);
  onBlocked.mockClear();

  sound.playVoiceover('/next.mp3', { onBlocked });
  await vi.advanceTimersByTimeAsync(0);
  ctx.currentTime += 1;
  vi.advanceTimersByTime(1000);
  expect(sound.getVoiceoverTimeSec()).toBeCloseTo(1);
  expect(onBlocked).not.toHaveBeenCalled();
  sound.stopVoiceover();
});

it('bounds retained WebAudio voiceBuffers to active and next including late decode responses', async () => {
  const sources: Array<{ onended: (() => void) | null; stop: ReturnType<typeof vi.fn> }> = [];
  const deferred = new Map<string, (buf: { duration: number }) => void>();
  const ctx = {
    state: 'running' as AudioContextState,
    currentTime: 0,
    createBufferSource: vi.fn(() => {
      const src = {
        buffer: null as { duration: number } | null,
        start: vi.fn(),
        stop: vi.fn(),
        connect: vi.fn(),
        disconnect: vi.fn(),
        onended: null as (() => void) | null,
      };
      sources.push(src);
      return src;
    }),
    createGain: vi.fn(() => ({ gain: { value: 1, setTargetAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() })),
    decodeAudioData: vi.fn((bytes: ArrayBuffer) => {
      const tag = new TextDecoder().decode(bytes);
      if (tag === '/v-late.mp3') {
        return new Promise<{ duration: number }>(resolve => { deferred.set(tag, resolve); });
      }
      return Promise.resolve({ duration: 4 });
    }),
  };
  const master = { gain: { value: 0.6, setTargetAtTime: vi.fn() } };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
    ok: true,
    arrayBuffer: async () => new TextEncoder().encode(url).buffer,
  })));
  const sound = new SoundEngine();
  Object.assign(sound, { ctx, output: master, master });
  const voiceBuffers = (sound as unknown as { voiceBuffers: Map<string, unknown> }).voiceBuffers;

  const urls = ['/v1.mp3', '/v2.mp3', '/v3.mp3', '/v4.mp3'];
  sound.preloadVoiceover('/v-late.mp3');
  sound.playVoiceover(urls[0]!);
  await vi.waitFor(() => expect(sources).toHaveLength(1));
  expect([...voiceBuffers.keys()]).toEqual([urls[0]]);

  sound.preloadVoiceover(urls[1]!);
  await vi.waitFor(() => expect(voiceBuffers.has(urls[1]!)).toBe(true));
  expect(voiceBuffers.size).toBe(2);

  // Late decode for an obsolete preloaded track must not be retained.
  deferred.get('/v-late.mp3')!({ duration: 9 });
  await Promise.resolve();
  await Promise.resolve();
  expect(voiceBuffers.has('/v-late.mp3')).toBe(false);
  expect(voiceBuffers.size).toBe(2);

  // Finishing active evicts active while preserving preloaded next.
  sources[0]!.onended!();
  expect([...voiceBuffers.keys()]).toEqual([urls[1]]);

  for (let i = 1; i < urls.length; i += 1) {
    sound.playVoiceover(urls[i]!);
    if (urls[i + 1]) {
      sound.preloadVoiceover(urls[i + 1]!);
      await vi.waitFor(() => expect(voiceBuffers.has(urls[i + 1]!)).toBe(true));
    }
    expect(voiceBuffers.size).toBeLessThanOrEqual(2);
  }
  expect([...voiceBuffers.keys()]).toEqual([urls[3]]);

  sound.preloadVoiceover('/v5.mp3');
  await vi.waitFor(() => expect(voiceBuffers.has('/v5.mp3')).toBe(true));
  sound.stopVoiceover('/v5.mp3');
  expect([...voiceBuffers.keys()]).toEqual(['/v5.mp3']);

  sound.stopVoiceover();
  expect(voiceBuffers.size).toBe(0);
  sound.dispose();
});

it('skips HTMLAudioElement preload while unlocked WebAudio handles voiceovers', async () => {
  const audioCtor = vi.fn();
  class Media {
    src = '';
    preload = '';
    getAttribute(name: string) { return name === 'src' ? this.src : null; }
    constructor() { audioCtor(); }
  }
  vi.stubGlobal('Audio', Media);
  const fetchMock = vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }));
  vi.stubGlobal('fetch', fetchMock);
  const ctx = {
    state: 'running' as AudioContextState,
    currentTime: 0,
    createBufferSource: vi.fn(),
    createGain: vi.fn(),
    decodeAudioData: vi.fn(async () => ({ duration: 5.8 })),
  };
  const master = { gain: { value: 0.6, setTargetAtTime: vi.fn() } };
  const sound = new SoundEngine();
  Object.assign(sound, { ctx, output: master, master });

  sound.preloadVoiceover('/audio/piave/ramos-return.mp3');
  await vi.waitFor(() => expect(ctx.decodeAudioData).toHaveBeenCalledOnce());
  expect(audioCtor).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledOnce();

  ctx.state = 'suspended';
  sound.preloadVoiceover('/audio/briefing/slide_01.mp3');
  expect(audioCtor).toHaveBeenCalledOnce();
  expect(fetchMock).toHaveBeenCalledOnce();
  sound.dispose();
});

it.each(['fetch', 'decode'] as const)('invokes HTMLAudioElement.play synchronously in retryVoiceover after WebAudio %s failure', async failure => {
  const play = vi.fn()
    .mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'))
    .mockResolvedValueOnce(undefined);
  vi.stubGlobal('Audio', class {
    src = '';
    preload = '';
    muted = false;
    volume = 1;
    currentTime = 0;
    play = play;
    pause = vi.fn();
    setAttribute = vi.fn();
    getAttribute(name: string) { return name === 'src' ? this.src : null; }
  });
  const fetchMock = vi.fn(async () => (
    failure === 'fetch'
      ? { ok: false, arrayBuffer: async () => new ArrayBuffer(0) }
      : { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }
  ));
  vi.stubGlobal('fetch', fetchMock);
  const ctx = {
    state: 'running' as AudioContextState,
    currentTime: 1,
    createBufferSource: vi.fn(),
    createGain: vi.fn(),
    decodeAudioData: vi.fn(async () => { throw new Error('bad mp3'); }),
    resume: vi.fn(async () => undefined),
  };
  const master = { gain: { value: 0.6, setTargetAtTime: vi.fn() } };
  const sound = new SoundEngine();
  Object.assign(sound, { ctx, output: master, master, samplesLoadStarted: true, propLoadStarted: true });
  const onBlocked = vi.fn();
  const firstOnPlaying = vi.fn();
  const retryOnPlaying = vi.fn();

  sound.playVoiceover('/audio/piave/ramos-return.mp3', { onBlocked, onPlaying: firstOnPlaying });
  await vi.waitFor(() => expect(onBlocked).toHaveBeenCalledOnce());
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(play).toHaveBeenCalledOnce();

  // Synchronous check: play() must fire inside the tap call stack before any microtask, with no second fetch.
  sound.retryVoiceover({ onPlaying: retryOnPlaying });
  expect(play).toHaveBeenCalledTimes(2);
  expect(fetchMock).toHaveBeenCalledOnce();

  await Promise.resolve();
  expect(firstOnPlaying).toHaveBeenCalledOnce();
  expect(retryOnPlaying).toHaveBeenCalledOnce();
  sound.dispose();
});
