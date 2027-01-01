import { afterEach, expect, it, vi } from 'vitest';
import { campaignMusic } from '../src/audio/music.ts';
import { SoundEngine } from '../src/audio/soundEngine.ts';
import { createInitialGameState } from '../src/core/state.ts';

afterEach(() => vi.unstubAllGlobals());

it('routes screens and combat across all four chapters', () => {
  expect(campaignMusic('menu', 'ATTACK_TARGET', true)).toBe('menu-choro');
  expect(campaignMusic('briefing', 'TAKEOFF', false)).toBe('briefing');
  expect(campaignMusic('debrief', 'ATTACK_TARGET', true)).toBe('briefing');
  expect(campaignMusic('out_of_ordnance', 'ATTACK_TARGET', true)).toBeNull();
  expect(campaignMusic('mission', 'PROLOGUE_BLAST', false)).toBeNull();
  expect(campaignMusic('mission', 'FLASHBACK_LIFE', false)).toBe('briefing');
  for (const state of ['PROLOGUE_HANGAR_ATTACK', 'SUFFOLK_GUNNERY', 'GERMAN_RESPONSE'] as const) {
    expect(campaignMusic('mission', state, false)).toBe('combat');
  }
  expect(campaignMusic('mission', 'SEGUNDA_RETRY', true)).toBe('combat');
  expect(campaignMusic('mission', 'SEGUNDA_RETRY', false)).toBe('flight');
  expect(campaignMusic('mission', 'EGRESS', false)).toBe('flight');
});

it('limits Brazil to the deck and cadet flight, including replay during combat', () => {
  for (const phase of ['approach', 'italy', 'finished', 'cancelled'] as const) {
    expect(campaignMusic('mission', 'SEGUNDA_RETRY', true, phase)).toBe('flight');
  }
  for (const phase of ['deck', 'join', 'alongside', 'pass', 'choose', 'follow', 'closing'] as const) {
    expect(campaignMusic('mission', 'SEGUNDA_RETRY', true, phase)).toBe('brazil');
  }
});

function setup() {
  const sound = new SoundEngine();
  const { mission } = createInitialGameState();
  const fetchAudio = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) }));
  vi.stubGlobal('fetch', fetchAudio);
  const source = { start: vi.fn(), stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn(), loop: false, onended: null as (() => void) | null };
  const gain = { gain: {
    value: 0, setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(),
  }, connect: vi.fn(), disconnect: vi.fn() };
  const master = { gain: { setTargetAtTime: vi.fn() } };
  const ctx = {
    state: 'running', currentTime: 1, createGain: () => gain, createBufferSource: () => source,
    decodeAudioData: vi.fn(async () => ({})), suspend: vi.fn(async () => {}), resume: vi.fn(async () => {}),
  };
  return { sound, mission, fetchAudio, source, gain, master, ctx };
}

it.each([
  ['menu-choro', 'menu', 'TAKEOFF', 0.25, 0.045],
  ['menu', 'game_over', 'ATTACK_TARGET', 0.25, 0.045],
  ['menu', 'victory', 'EGRESS', 0.25, 0.045],
  ['brazil', 'mission', 'FLASHBACK_LIFE', 0.13, 0.045],
  ['briefing', 'briefing', 'TAKEOFF', 0.23, 0.11],
  ['flight', 'mission', 'EGRESS', 0.23, 0.11],
  ['combat', 'mission', 'ATTACK_TARGET', 0.23, 0.11],
] as const)('ducks and restores %s music on %s during speech', async (track, screen, state, normal, ducked) => {
  const { sound, mission, fetchAudio, source, gain, master, ctx } = setup();
  Object.assign(sound, { ctx, master });
  mission.screen = screen;
  mission.state = state;
  const sync = () => sound.syncMusic(mission, false, 'flashback_02_roots_inah');
  sync();
  await vi.waitFor(() => expect(source.start).toHaveBeenCalledOnce());
  expect(fetchAudio.mock.calls[0]![0]).toBe(`/audio/music/${track}.mp3`);
  Object.assign(sound, { voicePlaying: true });
  sync();
  Object.assign(sound, { voicePlaying: false });
  sync();
  expect(gain.gain.setTargetAtTime.mock.calls.map(([level]) => level)).toEqual([normal, ducked, normal]);
});

it('cuts menu music immediately before a film with its own soundtrack', async () => {
  const { sound, mission, source, gain, master, ctx } = setup();
  Object.assign(sound, { ctx, master });
  sound.syncMusic(mission);
  await vi.waitFor(() => expect(source.start).toHaveBeenCalledOnce());
  sound.stopMusic(0);
  expect(source.stop).toHaveBeenCalledWith(ctx.currentTime);
  expect(gain.disconnect).toHaveBeenCalledOnce();
  expect(source.disconnect).toHaveBeenCalledOnce();
});

it('waits for activation, loops once through master, ducks speech and stops on exit', async () => {
  const { sound, mission, fetchAudio, source, gain, master, ctx } = setup();
  sound.syncMusic(mission);
  Object.assign(sound, { ctx, master });
  ctx.state = 'suspended';
  sound.syncMusic(mission);
  expect(fetchAudio).not.toHaveBeenCalled();
  ctx.state = 'running';
  sound.syncMusic(mission);
  await vi.waitFor(() => expect(source.start).toHaveBeenCalledOnce());
  expect(source.loop).toBe(true);
  expect(gain.connect).toHaveBeenCalledWith(master);
  const level = gain.gain.setTargetAtTime;
  for (const voice of [{ voicePlaying: true }, { radioSource: {} }, { memoryPlayback: { phase: 'deck', cue: 'boarding' } }]) {
    Object.assign(sound, voice);
    sound.syncMusic(mission);
    expect(level.mock.calls.at(-1)![0]).toBeLessThan(level.mock.calls[0]![0]);
    Object.assign(sound, { voicePlaying: false, radioSource: null, memoryPlayback: null });
    sound.syncMusic(mission);
    expect(level.mock.calls.at(-1)![0]).toBe(level.mock.calls[0]![0]);
  }
  sound.toggleMute();
  expect(master.gain.setTargetAtTime.mock.calls[0]![0]).toBe(0);
  sound.setPaused(true);
  expect(ctx.suspend).toHaveBeenCalledOnce();
  sound.setPaused(false);
  sound.toggleMute();
  sound.syncMusic(mission);
  expect(fetchAudio).toHaveBeenCalledOnce();
  gain.gain.value = 0.1;
  sound.syncMusic(null);
  const end = source.stop.mock.calls[0]![0];
  expect(end).toBeGreaterThan(ctx.currentTime);
  expect(gain.gain.setValueAtTime).toHaveBeenCalledWith(0.1, ctx.currentTime);
  expect(gain.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, end);
  expect(gain.disconnect).not.toHaveBeenCalled();
  expect(source.disconnect).not.toHaveBeenCalled();
  source.onended!();
  expect(source.onended).toBeNull();
  expect(source.disconnect).toHaveBeenCalledOnce();
  expect(gain.disconnect).toHaveBeenCalledOnce();
});

it('resumes the same Brazil loop after a local memory pause', async () => {
  const { sound, mission, fetchAudio, source, master, ctx } = setup();
  mission.screen = 'mission';
  const frame = { phase: 'follow' as const, cue: null, seconds: 0, fadeSeconds: 0.45, paused: false };
  Object.assign(sound, { ctx, master, memoryPlayback: frame });
  sound.syncMusic(mission, true);
  await vi.waitFor(() => expect(source.start).toHaveBeenCalledOnce());
  for (const paused of [true, false]) {
    sound.setPaused(paused);
    sound.syncMemory({ ...frame, paused });
    sound.syncMusic(mission, true);
  }
  expect(ctx.suspend).toHaveBeenCalledOnce();
  expect(ctx.resume).toHaveBeenCalledOnce();
  expect(fetchAudio.mock.calls.map(([url]) => url)).toEqual(['/audio/music/brazil.mp3']);
  expect(source.start).toHaveBeenCalledOnce();
  expect(source.stop).not.toHaveBeenCalled();
});

it('releases a suspended loop without waiting for the audio clock', async () => {
  const { sound, mission, source, gain, master, ctx } = setup();
  Object.assign(sound, { ctx, master });
  sound.syncMusic(mission);
  await vi.waitFor(() => expect(source.start).toHaveBeenCalledOnce());
  ctx.state = 'suspended';
  sound.syncMusic(null);
  expect(source.stop).toHaveBeenCalledWith(ctx.currentTime);
  expect(source.disconnect).toHaveBeenCalledOnce();
  expect(gain.disconnect).toHaveBeenCalledOnce();
  expect(source.onended).toBeNull();
});

it('rejects late decodes and avoids retrying missing files every frame', async () => {
  const { sound, mission, fetchAudio, source, master, ctx } = setup();
  Object.assign(sound, { ctx, master });
  let finish!: () => void;
  ctx.decodeAudioData.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({}); }));
  sound.syncMusic(mission);
  await vi.waitFor(() => expect(ctx.decodeAudioData).toHaveBeenCalledOnce());
  mission.screen = 'briefing';
  fetchAudio.mockRejectedValueOnce(new Error('offline'));
  sound.syncMusic(mission);
  expect(fetchAudio.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  finish();
  await new Promise(resolve => setTimeout(resolve, 0));
  sound.syncMusic(mission);
  expect(source.start).not.toHaveBeenCalled();
  expect(fetchAudio).toHaveBeenCalledTimes(2);
  mission.screen = 'mission';
  sound.syncMusic(mission);
  await vi.waitFor(() => expect(source.start).toHaveBeenCalledOnce());
  expect(fetchAudio.mock.calls.map(([url]) => url)).toEqual([
    '/audio/music/menu-choro.mp3', '/audio/music/briefing.mp3', '/audio/music/flight.mp3',
  ]);
});
