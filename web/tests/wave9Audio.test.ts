import { describe, expect, it } from 'vitest';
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
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { RADIO_LINES } from '../src/mission/missionFlow.ts';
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
  takeoff: 8.31,
  form_up: 2.89,
  navigate: 3.54,
  target_run: 2.73,
  suppress: 3.79,
  attack: 2.69,
  first_hit: 3.37,
  german_response: 6.75,
  egress: 3.92,
  return_to_base: 3.24,
  flak_cleared: 3.02,
  fighter_down: 2.35,
  trucks_fleeing: 3.45,
  recon_smoke: 3.48,
  recon_flak: 4.01,
  wing_target: 2.63,
  wing_flak: 4.14,
  discover_train: 3.07,
  discover_fighter: 3.40,
  out_of_bounds: 4.55,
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

describe('Wave 9 radio VO and SFX assets', () => {
  it('ships all 20 voiced radio MP3s matching every RADIO_LINES id and durationSec >= ffprobe', async () => {
    const { fs, cp } = await loadNodeModules();
    const lines = Object.values(RADIO_LINES);
    expect(lines).toHaveLength(20);
    expect(Object.keys(RADIO_AUDIO_MANIFEST)).toHaveLength(20);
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
      expect(line.durationSec).toBeLessThanOrEqual(actual + 0.5);
    }
    expect(totalBytes).toBe(463_812);
    expect(new Set(Object.values(RADIO_AUDIO_MANIFEST)).size).toBe(20);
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
    const radioFiles = fs.readdirSync(new URL('../public/audio/radio/', import.meta.url));
    // 20 Wave 9 radio files + 12 Sprint 2 radio files (prologue/suffolk) staged in Wave 19A.
    expect(radioFiles.length).toBe(32);
    for (const name of radioFiles) expect(name).not.toMatch(forbidden);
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
