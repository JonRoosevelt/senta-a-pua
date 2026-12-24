import { describe, expect, it, vi } from 'vitest';
import { SoundEngine } from '../src/audio/soundEngine.ts';
import {
  RADIO_AUDIO_MANIFEST,
  SFX_AUDIO_MANIFEST,
  resolveAudioUrl,
} from '../src/audio/radioManifest.ts';
import {
  RADIO_DUCK_FACTOR,
  RADIO_STOP_FADE_SEC,
  RadioQueue,
  type RadioQueueClip,
  type RadioQueueEvent,
} from '../src/audio/radioQueue.ts';
import { SEGUNDA_RADIO } from '../src/audio/segundaAudio.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { advancePiaveRadio, clearRadio, playRadio, RADIO_LINES, useSpotterRadio } from '../src/mission/missionFlow.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { createInitialGameState } from '../src/core/state.ts';

interface NodeFsSubset {
  existsSync(path: URL): boolean;
  statSync(path: URL): { size: number };
  readdirSync(path: URL): string[];
  readFileSync(path: URL, encoding: string): string;
}

interface NodeChildProcessSubset {
  execFileSync(file: string, args: string[], options: { encoding: string }): string;
}

// Luz's ffprobe table (wave9-audio-luz.md) used only if ffprobe is unavailable on the host.
const MANIFEST_RADIO_DURATIONS: Readonly<Record<string, number>> = {
  takeoff: 9.048,
  form_up: 2.89,
  piave_spotter_recon: 2.88,
  navigate: 3.792,
  target_run: 2.73,
  suppress: 2.136,
  attack: 1.728,
  first_hit: 3.37,
  german_response: 2.904,
  egress: 4.104,
  return_to_base: 2.616,
  flak_cleared: 3.02,
  fighter_down: 2.35,
  trucks_fleeing: 3.45,
  recon_smoke: 3.48,
  recon_flak: 4.01,
  wing_target: 2.63,
  wing_flak: 4.14,
  discover_train: 3.07,
  discover_fighter: 3.40,
  out_of_bounds: 4.656,
};

async function loadNodeModules(): Promise<{ fs: NodeFsSubset; cp: NodeChildProcessSubset | null }> {
  const fsSpec = 'node:fs';
  const fs = (await import(/* @vite-ignore */ fsSpec)) as NodeFsSubset;
  let cp: NodeChildProcessSubset | null = null;
  try {
    const cpSpec = 'node:child_process';
    cp = (await import(/* @vite-ignore */ cpSpec)) as NodeChildProcessSubset;
  } catch {
    cp = null;
  }
  return { fs, cp };
}

function measureDurationSec(cp: NodeChildProcessSubset | null, id: string, fallback: number): number {
  if (!cp) return fallback;
  try {
    const fileUrl = new URL(`../public/audio/radio/${id}.mp3`, import.meta.url);
    const out = cp.execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', fileUrl.pathname],
      { encoding: 'utf8' },
    );
    const value = Number.parseFloat(out.trim());
    return Number.isFinite(value) && value > 0 ? value : fallback;
  } catch {
    return fallback;
  }
}

function clip(id: string, durationSec: number, priority = false): RadioQueueClip {
  return { id, durationSec, priority };
}

it.each(['ready', 'delayed', 'replaced', 'missing'] as const)('handles cold Piave train audio when decode is %s', async (outcome) => {
  const sound = new SoundEngine();
  const buffer = { duration: MANIFEST_RADIO_DURATIONS.discover_train! };
  let decode!: (value: typeof buffer | null) => void;
  const loading = new Promise<typeof buffer | null>((resolve) => { decode = resolve; });
  const source = { start: vi.fn(), connect: vi.fn() };
  const ctx = {
    currentTime: 4, createBufferSource: () => source,
    createGain: () => ({ gain: { value: 1 }, connect: vi.fn() }),
    suspend: vi.fn(async () => undefined), resume: vi.fn(async () => undefined),
  };
  const chime = vi.fn();
  const load = vi.fn((id: string) => id === 'discover_train' ? loading : Promise.resolve(null));
  Object.assign(sound, { ctx, master: {}, loadRadioBuffer: load, playRadioChime: chime });
  const line = RADIO_LINES.discoverTrain;
  const cue = { ...line, remainingSec: line.durationSec };
  sound.syncRadio(cue);
  cue.remainingSec -= outcome === 'delayed' ? 1.2 : FIXED_DT;
  if (outcome === 'ready') sound.setPaused(true);
  if (outcome === 'replaced') {
    sound.syncRadio({ ...RADIO_LINES.returnToBase, remainingSec: RADIO_LINES.returnToBase.durationSec });
  }
  decode(outcome === 'missing' ? null : buffer);
  await loading;

  const calls = outcome === 'replaced' ? 2 : 1;
  expect(chime).toHaveBeenCalledTimes(calls);
  expect(load).toHaveBeenCalledTimes(calls);
  if (outcome === 'replaced') expect(load).toHaveBeenLastCalledWith('return_to_base', undefined);
  if (outcome === 'ready') {
    expect(ctx.suspend).toHaveBeenCalledOnce();
    expect(source.start).not.toHaveBeenCalled();
    sound.setPaused(false);
    sound.syncRadio(cue);
    expect(ctx.resume).toHaveBeenCalledOnce();
    expect(source.start).toHaveBeenCalledExactlyOnceWith(ctx.currentTime, 0);
  } else if (outcome === 'delayed') {
    expect(source.start).toHaveBeenCalledExactlyOnceWith(ctx.currentTime, 0);
    expect(cue.remainingSec).toBe(line.durationSec);
  } else {
    expect(source.start).not.toHaveBeenCalled();
  }
});

describe('Wave 9 radio VO and SFX assets', () => {
  it.each([false, true])('replaces only the suppression order when recon starts (busy %s)', busy => {
    const { flow } = createMissionSession(createInitialGameState());
    clearRadio(flow);
    if (busy) playRadio(flow, RADIO_LINES.targetRun);
    playRadio(flow, RADIO_LINES.suppress);
    useSpotterRadio(flow);
    if (busy) {
      expect(flow.radio).toMatchObject(RADIO_LINES.targetRun);
      expect(flow.queuedRadio).toEqual([RADIO_LINES.spotterRecon]);
      advancePiaveRadio(flow, RADIO_LINES.targetRun.durationSec);
    }
    const cue = flow.radio;
    expect(cue).toMatchObject(RADIO_LINES.spotterRecon);
    expect(flow.queuedRadio).toEqual([]);
    advancePiaveRadio(flow, 2.5);
    expect(flow.radio).toBe(cue);
    expect(cue?.remainingSec).toBeCloseTo(RADIO_LINES.spotterRecon.durationSec - 2.5);
  });

  it('fits the voiced Suffolk gate instruction into the clearance window', async () => {
    const { cp, fs } = await loadNodeModules();
    const { SUFFOLK_RADIO_LINES } = await import('../src/mission/suffolkConfig.ts');
    const line = SUFFOLK_RADIO_LINES.suf_clearance;
    const url = new URL('../public/audio/radio/suf_clearance.mp3', import.meta.url);
    expect(fs.statSync(url).size).toBe(23_449);
    expect(measureDurationSec(cp, line.id, 2.862)).toBeLessThanOrEqual(line.durationSec);
  });

  it('ships all 21 voiced radio MP3s matching every RADIO_LINES id and durationSec >= ffprobe', async () => {
    const { fs, cp } = await loadNodeModules();
    const lines = Object.values(RADIO_LINES);
    expect(lines).toHaveLength(21);
    expect(Object.keys(RADIO_AUDIO_MANIFEST)).toHaveLength(21);
    let totalBytes = 0;
    for (const line of lines) {
      expect(RADIO_AUDIO_MANIFEST[line.id]).toBe(`/audio/radio/${line.id}.mp3`);
      const fileUrl = new URL(`../public/audio/radio/${line.id}.mp3`, import.meta.url);
      expect(fs.existsSync(fileUrl)).toBe(true);
      const bytes = fs.statSync(fileUrl).size;
      expect(bytes).toBeGreaterThan(5_000);
      totalBytes += bytes;
      const fallback = MANIFEST_RADIO_DURATIONS[line.id];
      expect(fallback).toBeDefined();
      const actual = measureDurationSec(cp, line.id, fallback!);
      expect(line.durationSec).toBeGreaterThanOrEqual(actual);
      expect(line.durationSec).toBeLessThanOrEqual(actual + (line.id === 'return_to_base' ? 0.9 : 0.5));
    }
    expect(totalBytes).toBe(652_689);
    expect(new Set(Object.values(RADIO_AUDIO_MANIFEST)).size).toBe(21);
  });

  it('ships the 8 CC0 combat/spatial SFX MP3s under web/public/audio/sfx/ within the 350 KB budget', async () => {
    const { fs } = await loadNodeModules();
    const entries = Object.entries(SFX_AUDIO_MANIFEST);
    expect(entries).toHaveLength(8);
    let totalBytes = 0;
    for (const [, path] of entries) {
      expect(path.startsWith('/audio/sfx/')).toBe(true);
      expect(path.endsWith('.mp3')).toBe(true);
      const fileUrl = new URL(`../public/${path.replace(/^\/+/, '')}`, import.meta.url);
      expect(fs.existsSync(fileUrl)).toBe(true);
      const bytes = fs.statSync(fileUrl).size;
      expect(bytes).toBeGreaterThan(4_000);
      totalBytes += bytes;
    }
    expect(totalBytes).toBe(168_689);
    expect(totalBytes).toBeLessThanOrEqual(350_000);
    const files = fs.readdirSync(new URL('../public/audio/sfx/', import.meta.url)).filter((f) => f.endsWith('.mp3'));
    const wave9Sfx = [
      'bf109_engine.mp3',
      'bomb_whistle.mp3',
      'enemy_cannon.mp3',
      'explosion_heavy.mp3',
      'explosion_medium.mp3',
      'flak_burst.mp3',
      'gun_50cal_burst.mp3',
      'gun_50cal_shot.mp3',
    ];
    // Wave 19A stages 4 Sprint 2 SFX alongside the Wave 9/12 set without renaming either.
    for (const name of wave9Sfx) expect(files).toContain(name);
    for (const name of [
      'explosion_munitions_hangar.mp3',
      'nav_ring_pass.mp3',
      'oil_canopy_hit.mp3',
      'range_bullseye_hit.mp3',
    ]) {
      expect(files).toContain(name);
    }
  });

  it('never references pm_santa in radio/SFX assets, manifests or audio source', async () => {
    const { fs } = await loadNodeModules();
    const forbidden = /pm_santa/i;
    const radioDir = new URL('../public/audio/radio/', import.meta.url);
    const radioFiles = fs.readdirSync(radioDir).filter((name) => name !== 'segunda');
    const segundaFiles = fs.readdirSync(new URL('segunda/', radioDir));
    expect(radioFiles).toHaveLength(35);
    const mappedUrls = Object.values(SEGUNDA_RADIO).map(cue => cue.audio.url);
    expect(new Set(mappedUrls).size).toBe(16);
    expect(segundaFiles.map(name => `/audio/radio/segunda/${name}`)).toEqual(expect.arrayContaining(mappedUrls));
    const towerUrls = Object.values(SEGUNDA_RADIO).filter(cue => cue.speaker === 'Controle').map(cue => cue.audio.url);
    expect(towerUrls).toHaveLength(9);
    expect(new Set(towerUrls).size).toBe(9);
    const towerFiles = segundaFiles.filter(name =>
      (name.endsWith('-nicola-radio.mp3') && name !== 'controle-stop-nicola-radio.mp3') ||
      ['controle-hit.mp3', 'controle-stop-west.mp3', 'controle-stop-east.mp3',
        'controle-east-radio.mp3', 'controle-aligned-radio.mp3'].includes(name));
    expect(towerFiles.map(name => `/audio/radio/segunda/${name}`).sort()).toEqual(towerUrls.sort());
    for (const name of [...radioFiles, ...segundaFiles]) expect(name).not.toMatch(forbidden);
    for (const path of Object.values(RADIO_AUDIO_MANIFEST)) expect(path).not.toMatch(forbidden);
    for (const path of Object.values(SFX_AUDIO_MANIFEST)) expect(path).not.toMatch(forbidden);
    const srcDir = new URL('../src/audio/', import.meta.url);
    const srcFiles = fs.readdirSync(srcDir).filter((f) => f.endsWith('.ts'));
    expect(srcFiles.length).toBeGreaterThanOrEqual(3);
    for (const name of srcFiles) {
      const text = fs.readFileSync(new URL(name, srcDir), 'utf8');
      expect(text).not.toMatch(forbidden);
    }
  });

  it('resolves manifest paths against the Vite base URL', () => {
    const url = resolveAudioUrl(RADIO_AUDIO_MANIFEST.takeoff!);
    expect(url.endsWith('audio/radio/takeoff.mp3')).toBe(true);
    expect(resolveAudioUrl('audio/sfx/gun_50cal_shot.mp3').endsWith('audio/sfx/gun_50cal_shot.mp3')).toBe(true);
  });

  it('emits radio sim events carrying the flow radio serial', () => {
    const state = createInitialGameState();
    const session = createMissionSession(state);
    session.bootToMenu();
    session.newGame();
    session.launchMission();
    session.takeEvents();
    session.step(FIXED_DT, createFlightInput());
    const events = session.takeEvents();
    const radioEvents = events.filter((e) => e.type === 'radio');
    expect(radioEvents).toEqual([
      { type: 'radio', id: RADIO_LINES.takeoff.id, serial: session.flow.radioSerial },
    ]);
    // Re-stepping with the same active cue does not re-emit the radio event.
    session.step(FIXED_DT, createFlightInput());
    expect(session.takeEvents().filter((e) => e.type === 'radio')).toEqual([]);
  });
});

describe('Wave 9 RadioQueue coordinator', () => {
  it('plays non-priority lines FIFO without overlap and restores ducking afterwards', () => {
    const queue = new RadioQueue();
    expect(queue.duckTarget).toBe(1);
    expect(queue.submit(clip('takeoff', 2.0), 1)).toBe('started');
    expect(queue.submit(clip('form_up', 1.5), 2)).toBe('queued');
    expect(queue.submit(clip('navigate', 1.0), 3)).toBe('queued');
    expect(queue.activeId).toBe('takeoff');
    expect(queue.queuedIds).toEqual(['form_up', 'navigate']);
    expect(queue.duckTarget).toBe(RADIO_DUCK_FACTOR);

    let events = queue.drainEvents();
    expect(events).toEqual<RadioQueueEvent[]>([
      { type: 'play', id: 'takeoff', preempted: null },
      { type: 'duck', factor: RADIO_DUCK_FACTOR },
    ]);

    queue.tick(2.01);
    expect(queue.activeId).toBe('form_up');
    events = queue.drainEvents();
    expect(events).toEqual<RadioQueueEvent[]>([
      { type: 'stop', id: 'takeoff' },
      { type: 'play', id: 'form_up', preempted: null },
    ]);

    queue.tick(1.5);
    expect(queue.activeId).toBe('navigate');
    expect(queue.drainEvents().map((e) => e.type)).toEqual(['stop', 'play']);
    queue.tick(1.0);
    expect(queue.activeId).toBeNull();
    expect(queue.duckTarget).toBe(1);
    expect(queue.drainEvents()).toEqual<RadioQueueEvent[]>([
      { type: 'stop', id: 'navigate' },
      { type: 'duck', factor: 1 },
    ]);
  });

  it('preempts the active line and clears queued lines for priority traffic', () => {
    const queue = new RadioQueue();
    queue.submit(clip('navigate', 4.0), 1);
    queue.submit(clip('wing_target', 2.5), 2);
    queue.drainEvents();

    expect(queue.submit(clip('out_of_bounds', 6.0, true), 3)).toBe('preempted');
    expect(queue.activeId).toBe('out_of_bounds');
    expect(queue.queuedIds).toEqual([]);
    expect(queue.remainingSec).toBe(6.0);
    expect(queue.drainEvents()).toEqual<RadioQueueEvent[]>([
      { type: 'stop', id: 'navigate' },
      { type: 'play', id: 'out_of_bounds', preempted: 'navigate' },
    ]);
    // Duck target was already active, so no redundant duck event is emitted.
    expect(queue.duckTarget).toBe(RADIO_DUCK_FACTOR);
  });

  it('deduplicates serials, active ids and queued ids, and caps the queue depth', () => {
    const queue = new RadioQueue();
    expect(queue.submit(clip('takeoff', 3.0), 5)).toBe('started');
    expect(queue.submit(clip('takeoff', 3.0), 5)).toBe('ignored');
    expect(queue.submit(clip('takeoff', 3.0), 6)).toBe('ignored');
    expect(queue.submit(clip('navigate', 3.0), 4)).toBe('ignored');
    expect(queue.submit(clip('navigate', 3.0), 7)).toBe('queued');
    expect(queue.submit(clip('navigate', 3.0), 8)).toBe('ignored');
    for (let i = 0; i < 6; i += 1) {
      queue.submit(clip(`extra_${i}`, 1.0), 9 + i);
    }
    expect(queue.queuedIds).toEqual(['navigate', 'extra_0', 'extra_1', 'extra_2']);
    expect(queue.submit(clip('', 1.0), 20)).toBe('ignored');
    expect(queue.submit(clip('zero', 0), 21)).toBe('ignored');
  });

  it('freezes remaining time and restores ducking across pause, mute and resume', () => {
    const queue = new RadioQueue();
    queue.submit(clip('german_response', 8.0), 1);
    queue.drainEvents();
    queue.tick(2.0);
    expect(queue.remainingSec).toBeCloseTo(6.0, 6);

    queue.setPaused(true);
    expect(queue.isPaused).toBe(true);
    expect(queue.isDucking).toBe(false);
    expect(queue.duckTarget).toBe(1);
    expect(queue.drainEvents()).toEqual<RadioQueueEvent[]>([{ type: 'duck', factor: 1 }]);
    queue.tick(4.0);
    expect(queue.remainingSec).toBeCloseTo(6.0, 6);
    expect(queue.activeId).toBe('german_response');

    queue.setPaused(false);
    expect(queue.duckTarget).toBe(RADIO_DUCK_FACTOR);
    expect(queue.drainEvents()).toEqual<RadioQueueEvent[]>([{ type: 'duck', factor: RADIO_DUCK_FACTOR }]);

    queue.setMuted(true);
    expect(queue.isMuted).toBe(true);
    expect(queue.duckTarget).toBe(1);
    expect(queue.drainEvents()).toEqual<RadioQueueEvent[]>([{ type: 'duck', factor: 1 }]);
    queue.tick(1.0);
    expect(queue.remainingSec).toBeCloseTo(5.0, 6);
    expect(queue.activeId).toBe('german_response');

    queue.setMuted(false);
    expect(queue.duckTarget).toBe(RADIO_DUCK_FACTOR);
    queue.tick(5.0);
    expect(queue.activeId).toBeNull();
    expect(queue.drainEvents()).toEqual<RadioQueueEvent[]>([
      { type: 'duck', factor: RADIO_DUCK_FACTOR },
      { type: 'stop', id: 'german_response' },
      { type: 'duck', factor: 1 },
    ]);
  });

  it('advances on audio-ended notifications, ignores stale ids, and clears cleanly', () => {
    const queue = new RadioQueue();
    queue.submit(clip('attack', 3.0), 1);
    queue.submit(clip('first_hit', 3.0), 2);
    queue.drainEvents();
    queue.notifyEnded('wrong_id');
    expect(queue.activeId).toBe('attack');
    queue.notifyEnded('attack');
    expect(queue.activeId).toBe('first_hit');
    expect(queue.drainEvents()).toEqual<RadioQueueEvent[]>([
      { type: 'stop', id: 'attack' },
      { type: 'play', id: 'first_hit', preempted: null },
    ]);
    queue.submit(clip('fighter_down', 2.0), 3);
    queue.clear();
    expect(queue.activeId).toBeNull();
    expect(queue.queuedIds).toEqual([]);
    expect(queue.duckTarget).toBe(1);
    expect(queue.drainEvents()).toEqual<RadioQueueEvent[]>([
      { type: 'stop', id: 'first_hit' },
      { type: 'duck', factor: 1 },
    ]);
  });

  it('uses a -5 dB ducking factor and a 25 ms fade for radio stop/transition', () => {
    expect(RADIO_DUCK_FACTOR).toBeCloseTo(0.56, 5);
    const db = 20 * Math.log10(RADIO_DUCK_FACTOR);
    expect(db).toBeLessThanOrEqual(-4.5);
    expect(db).toBeGreaterThanOrEqual(-6.0);
    expect(RADIO_STOP_FADE_SEC).toBe(0.025);
  });
});
