import { afterEach, expect, it, vi } from 'vitest';
import { SPEECH_WAIT_SEC } from '../src/audio/radioQueue.ts';
import { SoundEngine } from '../src/audio/soundEngine.ts';
import { advancePiaveRadio, createMissionFlowState, playRadio, RADIO_LINES } from '../src/mission/missionFlow.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(['blocked', 'error', 'stalled'] as const)('retries %s narration from zero and fences stale events', async reason => {
  vi.useFakeTimers();
  const play = vi.fn().mockResolvedValue(undefined);
  if (reason === 'blocked') play.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));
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
  sound.playVoiceover('/diary.mp3', { onBlocked, onEnded });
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
  sound.retryVoiceover({ onPlaying });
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
