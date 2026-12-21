import { describe, expect, it } from 'vitest';
import { RadioSerialGate } from '../src/audio/radioSerialGate.ts';
import { RadioQueue, type RadioQueueClip } from '../src/audio/radioQueue.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { damagePrologueFlak, damagePrologueHangar, damagePrologueTruck } from '../src/mission/prologueCombat.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { MemoryStorage } from '../src/save/storage.ts';

const FIXED_NOW = 1_700_000_000;

function clip(id: string, durationSec: number, priority = false): RadioQueueClip {
  return { id, durationSec, priority };
}

function teleport(
  state: ReturnType<typeof createInitialGameState>,
  x: number,
  y: number,
  z: number,
): void {
  const p = state.player;
  p.pos.x = x;
  p.pos.y = y;
  p.pos.z = z;
  p.prevPos.x = x;
  p.prevPos.y = y;
  p.prevPos.z = z;
  p.altitudeY = y;
  p.rotationDeg.x = 0;
  p.rotationDeg.y = 180;
  p.rotationDeg.z = 0;
  p.isOnGround = false;
  p.takeoffMode = false;
  p.crashGraceTimer = 5;
  p.speed = 62;
  p.throttle = 0.8;
}

// Mirrors SoundEngine.submitRadio + radio_stop handling over a real RadioQueue.
function submitViaSoundEnginePath(
  queue: RadioQueue,
  gate: RadioSerialGate,
  id: string,
  serial: number,
  durationSec: number,
): string {
  gate.prepare(queue, serial);
  const result = queue.submit(clip(id, durationSec), serial);
  return result;
}

describe('Wave 20 QA-2 regression: radio serials across chapter streams', () => {
  it('RadioQueue rejects a restarted serial until resetSerial opens a new window', () => {
    const queue = new RadioQueue();
    for (let s = 1; s <= 6; s += 1) queue.submit(clip(`pro_${s}`, 1.0), s);
    queue.tick(10);
    queue.clear();
    // Root cause: lastSerial survives clear(), so a new chapter stream at serial 1 is dropped.
    expect(queue.submit(clip('suf_takeoff', 8.272), 1)).toBe('ignored');
    queue.resetSerial();
    expect(queue.submit(clip('suf_takeoff', 8.272), 1)).toBe('started');
    expect(queue.activeId).toBe('suf_takeoff');
  });

  it('RadioSerialGate reopens the serial window when a chapter flow restarts at serial 1', () => {
    const queue = new RadioQueue();
    const gate = new RadioSerialGate();
    // Prologue stream 1..6 ends with radio_stop (clear + gate reset + queue resetSerial).
    for (let s = 1; s <= 6; s += 1) {
      expect(submitViaSoundEnginePath(queue, gate, `pro_${s}`, s, 1.0)).not.toBe('ignored');
      queue.tick(1.5);
    }
    queue.clear();
    gate.reset();
    queue.resetSerial();
    queue.drainEvents();

    // Suffolk stream 1..6 starts and plays in order as the tutorial beats advance in time.
    const suffolkIds = ['suf_takeoff', 'suf_rings', 'suf_gunnery', 'suf_bombing', 'suf_clearance', 'suf_wingman'];
    const played: string[] = [];
    for (let i = 0; i < suffolkIds.length; i += 1) {
      const res = submitViaSoundEnginePath(queue, gate, suffolkIds[i]!, i + 1, 6.0);
      expect(res, suffolkIds[i]).not.toBe('ignored');
      for (const ev of queue.drainEvents()) if (ev.type === 'play') played.push(ev.id);
      // Previous line finished before the next tutorial beat fires.
      queue.tick(6.5);
      for (const ev of queue.drainEvents()) if (ev.type === 'play') played.push(ev.id);
    }
    expect(played).toEqual(suffolkIds);

    // Piave flow restarts at serial 1: the gate notices the backwards serial and accepts it.
    const takeoff = submitViaSoundEnginePath(queue, gate, 'takeoff', 1, 8.56);
    expect(takeoff).toBe('started');
    expect(queue.activeId).toBe('takeoff');
  });

  it('reproduces the real Prologue -> Suffolk -> Piave serial sequence with zero ignored lines', () => {
    const state = createInitialGameState();
    const mgr = new SaveManager(new MemoryStorage(), { now: () => FIXED_NOW });
    const session = createMissionSession(state, { saveManager: mgr });
    session.bootToMenu();
    const radioEvents: Array<{ id: string; serial: number }> = [];
    const collect = (): void => {
      for (const ev of session.takeEvents()) {
        if (ev.type === 'radio') radioEvents.push({ id: ev.id, serial: ev.serial ?? 0 });
      }
    };

    // --- Prologue: launch, clear the 3 beats so serials climb like the QA run ---
    session.newCampaign();
    session.launchMission();
    state.mission.invincible = true;
    const stepPrologue = (sec: number, z = 800): void => {
      const n = Math.round(sec / FIXED_DT);
      for (let i = 0; i < n; i += 1) {
        teleport(state, 0, 160, z);
        session.step(FIXED_DT, createFlightInput());
        collect();
      }
    };
    stepPrologue(0.1);
    expect(session.prologue.phase).toBe('SUPPRESS_FLAK');
    // Let the recorded lines play out like a real 20 s attack run so serials climb to 6.
    stepPrologue(5.5);
    stepPrologue(4.0);
    for (const f of session.prologue.combat.flaks) damagePrologueFlak(session.prologue.combat, f, 999);
    stepPrologue(0.05);
    expect(session.prologue.phase).toBe('DISABLE_SUPPORT');
    stepPrologue(4.8);
    for (const t of session.prologue.combat.trucks) damagePrologueTruck(session.prologue.combat, t, 999);
    stepPrologue(0.05);
    expect(session.prologue.phase).toBe('HANGAR_ATTACK');
    stepPrologue(5.6);
    damagePrologueHangar(session.prologue.combat, 999);
    stepPrologue(0.05);
    expect(session.prologue.phase).toBe('BLAST');
    stepPrologue(2.6, 1500);
    expect(session.prologue.isFlashbackActive()).toBe(true);
    const prologueRadios = radioEvents.filter((e) => e.id.startsWith('pro_'));
    expect(prologueRadios.map((e) => e.id)).toEqual(
      expect.arrayContaining(['pro_contact', 'pro_flak', 'pro_trucks', 'pro_hangar_attack', 'pro_hit_blind']),
    );
    expect(Math.max(...prologueRadios.map((e) => e.serial))).toBe(6);

    // --- Suffolk: flashback ends -> Suffolk briefing -> launch -> takeoff radio ---
    session.completePrologueFlashback();
    session.launchMission();
    stepPrologue(0.1, -420);
    const allAfterPrologue = radioEvents.slice(prologueRadios.length);
    const suffixRadios = allAfterPrologue.filter((e) => e.id.startsWith('suf_'));
    expect(suffixRadios[0]).toMatchObject({ id: 'suf_takeoff', serial: 1 });

    // --- Piave: new Mission 1 launch starts its flow at serial 1 again ---
    session.newGame();
    session.launchMission();
    stepPrologue(0.1, -690);
    const piaveRadios = radioEvents.filter((e) => e.id === 'takeoff');
    expect(piaveRadios[0]).toMatchObject({ id: 'takeoff', serial: 1 });

    // Feed the emitted events, in order, through the SoundEngine radio path (gate + queue).
    const queue = new RadioQueue();
    const gate = new RadioSerialGate();
    const started: string[] = [];
    const ignored: string[] = [];
    for (const ev of radioEvents) {
      const res = submitViaSoundEnginePath(queue, gate, ev.id, ev.serial, 6.0);
      if (res === 'ignored') ignored.push(`${ev.id}#${ev.serial}`);
      for (const out of queue.drainEvents()) {
        if (out.type === 'play') started.push(out.id);
      }
      // Advance the virtual clock so queued lines eventually play.
      for (let k = 0; k < 8; k += 1) {
        queue.tick(7.0);
        for (const out of queue.drainEvents()) {
          if (out.type === 'play') started.push(out.id);
        }
      }
    }
    expect(ignored).toEqual([]);
    expect(started).toContain('pro_contact');
    expect(started).toContain('suf_takeoff');
    expect(started).toContain('takeoff');
  });
});
