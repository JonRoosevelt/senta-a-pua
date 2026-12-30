// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { Group, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, Texture } from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { MEMORY_LINES, SEGUNDA_MEMORY_MASTERS } from '../src/audio/segundaAudio.ts';
import { SoundEngine } from '../src/audio/soundEngine.ts';
import { WEAPONS_CONFIG } from '../src/combat/config.ts';
import { spawnBullet } from '../src/combat/weapons.ts';
import { SEGUNDA_DEFENSE } from '../src/combat/segundaDefense.ts';
import { SEGUNDA_RAIL, SEGUNDA_WEST_RAIL, segundaCanalX } from '../src/combat/segundaRail.ts';
import { SEGUNDA_TRAIN, SEGUNDA_WEST_TRAIN } from '../src/combat/segundaTrain.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { CADET_FLIGHT } from '../src/mission/segundaMemoryFlight.ts';
import { SEGUNDA_CONFIG, SEGUNDA_LOOK_SEC, SegundaSession } from '../src/mission/segundaSession.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { BrowserInputSource } from '../src/platform/browserInput.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { MemoryStorage } from '../src/save/storage.ts';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { WING_DIP_SEC, SegundaMemoryView } from '../src/world/segundaMemoryView.ts';
import { SegundaMemory, type MemoryPlayback } from '../src/ui/segundaMemory.ts';
import { buildSegundaHudOverlay } from '../src/ui/segundaHud.ts';
import { confirmCargo, flyPisaDeparture } from './segundaFlightFixture.ts';

vi.mock('../src/world/segundaMemoryView.ts', () => ({
  WING_DIP_SEC: 3.1,
  SegundaMemoryView: class {
    render() {}
    dispose() {}
  },
}));

const approachSec = WING_DIP_SEC + MEMORY_LINES.wing[1] + MEMORY_LINES.field[1];
const boardingFirst = 'Ramos: Eu tinha onze anos.';
const boardingSecond = 'Ramos: Ia pro Colégio Militar, no Rio.';
const boardingThird = 'Ramos: Em Maceió, o Peixoto embarcou.';
const idle = createFlightInput();

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it('resumes once after an entry skip or failed scenery during the deck fade', async () => {
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined);
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue({ scene: new Group() } as GLTF);
  const memory = new SegundaMemory(document.body, { sample: () => idle }, vi.fn());
  const resume = vi.fn();
  const dispose = vi.spyOn(SegundaMemoryView.prototype, 'dispose');
  const render = vi.spyOn(SegundaMemoryView.prototype, 'render').mockReturnValue(false);
  await memory.prepare();
  expect(memory.start(new Scene(), resume)).toBe(true);
  expect(memory.entering).toBe(true);
  document.querySelector<HTMLButtonElement>('.segunda-memory-skip')!.click();
  expect(resume).toHaveBeenCalledExactlyOnceWith(false);
  expect(dispose).toHaveBeenCalledOnce();
  expect(render).not.toHaveBeenCalled();

  resume.mockClear();
  dispose.mockClear();
  expect(memory.start(new Scene(), resume)).toBe(true);
  for (let i = 0; i < (approachSec + 1) * 60 && !memory.onDeck; i++) memory.tick(FIXED_DT, 'touch', 'generic');
  expect(memory.onDeck).toBe(true);
  const panel = document.querySelector<HTMLElement>('.segunda-memory')!;
  Object.defineProperties(panel, { clientWidth: { value: 640 }, clientHeight: { value: 320 } });
  const renderer = {} as Parameters<SegundaMemory['render']>[0];
  memory.render(renderer);
  memory.render(renderer);
  expect(render).toHaveBeenCalledOnce();
  expect(render.mock.calls[0]![1].phase).toBe('approach');
  expect(memory.active).toBe(false);
  expect(resume).toHaveBeenCalledExactlyOnceWith(false);
  expect(dispose).toHaveBeenCalledOnce();
});

it.each(['play', 'skip', 'fail'] as const)('holds boarding captions during cold decode before %s', async outcome => {
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined);
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue({ scene: new Group() } as GLTF);
  const clip = SEGUNDA_MEMORY_MASTERS.boarding;
  const masters = { boarding: clip };
  const sound = new SoundEngine(masters);
  const start = vi.fn();
  const ctx = { currentTime: 9, state: 'running', createBufferSource: () => ({ start, connect: vi.fn() }) };
  let release!: (buffer: { duration: number } | null) => void;
  const pending = new Promise<{ duration: number } | null>(resolve => { release = resolve; });
  Object.assign(sound, { ctx, master: {}, loadRadioBuffer: () => pending });
  const memory = new SegundaMemory(document.body, { sample: () => idle }, vi.fn(), frame => sound.syncMemory(frame), masters);
  const advance = (seconds: number) => {
    for (let i = 0; i < seconds * 60; i++) memory.tick(FIXED_DT, 'touch', 'generic');
  };
  const caption = () => document.querySelector('.segunda-memory-caption')?.textContent;
  await memory.prepare();
  expect(memory.start(new Scene(), vi.fn())).toBe(true);
  advance(approachSec + 4);
  expect(memory.onDeck).toBe(true);
  expect(caption()).toBe('');
  if (outcome === 'skip') document.querySelector<HTMLButtonElement>('.segunda-memory-skip')!.click();
  release(outcome === 'fail' ? null : { duration: clip.durationSec });
  await pending;
  advance(0.1);
  if (outcome === 'play') expect(start).toHaveBeenCalledExactlyOnceWith(9, 0, clip.durationSec);
  else expect(start).not.toHaveBeenCalled();
  if (outcome === 'skip') {
    expect(memory.active).toBe(false);
    expect(caption()).toBe('');
    return;
  }
  expect(caption()).toBe(boardingFirst);
  advance(2.9);
  expect(caption()).toBe(boardingSecond);
  advance(2.4);
  expect(caption()).toBe(boardingThird);
  advance(2.9);
  expect(caption()).toBe(MEMORY_LINES.friendship[0]);
});

it.each([0, 1])('holds the muted caption and quiet beat with %s extra seconds of speech', async extra => {
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined);
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue({ scene: new Group() } as GLTF);
  const masters = extra ? { boarding: { url: '/test/board.mp3', durationSec: MEMORY_LINES.boarding[1] + extra } } : undefined;
  const sound = new SoundEngine(masters);
  sound.toggleMute();
  let deckFrames = 0;
  const starts: number[] = [];
  let quietFrames = 0;
  let boardingSeconds = 0;
  const memory = new SegundaMemory(document.body, { sample: () => idle }, vi.fn(), frame => {
    if (frame?.phase === 'deck' && !frame.paused) {
      if (frame.cue === 'boarding') {
        boardingSeconds = frame.seconds;
        if (!frame.seconds) starts.push(deckFrames);
      }
      if (starts.length && !frame.cue) quietFrames++;
    }
    sound.syncMemory(frame);
  }, masters);
  const caption = () => document.querySelector('.segunda-memory-caption')?.textContent;
  const advance = (seconds: number) => {
    for (let i = 0; i < seconds * 60; i++) {
      memory.tick(FIXED_DT, 'touch', 'generic');
      if (memory.onDeck && !memory.paused) deckFrames++;
    }
  };
  await memory.prepare();
  expect(memory.start(new Scene(), vi.fn())).toBe(true);
  expect(memory.entering).toBe(true);
  advance(0.45);
  expect(Number(document.querySelector<HTMLElement>('.segunda-memory-veil')!.style.opacity)).toBeCloseTo(1);
  advance(approachSec + 0.6 - 0.45);
  expect(document.querySelector('.memory-place')?.textContent).toBe('Maceió · Brasil');
  expect(caption()).toBe('');
  const wake = document.querySelectorAll<HTMLImageElement>('.segunda-memory-plate')[1]!;
  expect(wake.src).toContain('wake.webp');
  expect(wake.alt).toContain('Ramos à esquerda e Peixoto à direita');
  expect(wake.hidden).toBe(true);
  expect(document.querySelector<HTMLImageElement>('.segunda-memory-plate')?.alt).toContain('oferece um lugar');
  expect(wake.style.opacity).toBe('0');
  advance(0.2);
  expect(caption()).toBe(boardingFirst);
  expect(document.querySelector('.segunda-memory-caption')?.getAttribute('aria-hidden')).toBe('true');
  const transcript = document.querySelector('.segunda-memory-transcript')!;
  const announcement = transcript.firstChild;
  expect(transcript.textContent).toBe(MEMORY_LINES.boarding[0]);
  memory.suspend(true);
  advance(2);
  expect(caption()).toBe(boardingFirst);
  memory.suspend(false);
  advance(1.8);
  expect(boardingSeconds).toBeCloseTo(1.9, 1);
  expect(caption()).toBe(boardingFirst);
  advance(0.5);
  expect(caption()).toBe(boardingSecond);
  expect(transcript.firstChild).toBe(announcement);
  advance(2.8);
  expect(caption()).toBe(boardingThird);
  expect(wake.hidden).toBe(true);
  advance(3.5 + extra);
  expect(caption()).toBe(MEMORY_LINES.friendship[0]);
  expect(wake.style.opacity).toBe('1');
  advance(2.3);
  expect(caption()).toBe('');
  expect(transcript.textContent).toBe('');
  expect(memory.onDeck).toBe(true);
  for (let frame = 0; frame < 150 && memory.onDeck; frame++) advance(FIXED_DT);
  expect(document.querySelector('.memory-place')?.textContent).toBe('Campo dos Afonsos · Rio de Janeiro');
  expect(caption()).toBe('');
  expect(starts).toEqual([42]);
  expect(quietFrames).toBe(CADET_FLIGHT.quietSec / FIXED_DT);
  expect(deckFrames).toBe(42 + Math.ceil((MEMORY_LINES.boarding[1] + extra) / FIXED_DT)
    + Math.ceil(MEMORY_LINES.friendship[1] / FIXED_DT) + quietFrames);
  expect(Number(wake.style.opacity)).toBeGreaterThan(0);
  expect(memory.power).toBeUndefined();
  expect(memory.speed).toBeUndefined();
  expect(document.querySelector('.segunda-memory .touch-controls')).toBeNull();
  expect(document.querySelector('.segunda-memory-hint')?.textContent).toBe('');
  advance(0.45 - FIXED_DT);
  expect(wake.hidden).toBe(false);
  advance(FIXED_DT);
  expect(wake.style.opacity).toBe('0');
  expect(wake.hidden).toBe(true);
  expect(memory.power).toBeUndefined();
  expect(document.querySelector('.segunda-memory .touch-controls')).toBeNull();
  memory.suspend(true);
  advance(2);
  memory.suspend(false);
  advance(CADET_FLIGHT.revealSec - FIXED_DT);
  expect(memory.power).toBeUndefined();
  expect(document.querySelector('.segunda-memory .touch-throttle')).toBeNull();
  advance(2 * FIXED_DT);
  expect(memory.power).toBe(CADET_FLIGHT.cruise);
  expect(document.querySelector('.segunda-memory .touch-throttle')).not.toBeNull();
  expect(document.querySelector('.segunda-memory-hint')?.textContent).toContain('Peixoto');
  memory.cancel();
});

it('clears keys and waits for pad release when the trainers take control', async () => {
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined);
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue({ scene: new Group() } as GLTF);
  const pad = { axes: [0, 0, 0, 0], buttons: Array.from({ length: 8 }, () => ({ pressed: false, value: 0 })) };
  const source = new BrowserInputSource(window, () => [pad]);
  const memory = new SegundaMemory(document.body, source, () => {
    source.clearHeldActions();
    source.waitForNeutralGamepad();
  });
  const tick = () => memory.tick(FIXED_DT, 'gamepad', 'generic');
  const end = vi.fn();
  try {
    await memory.prepare();
    expect(memory.start(new Scene(), end)).toBe(true);
    for (let i = 0; i < (approachSec + 1) / FIXED_DT && !memory.onDeck; i++) tick();
    expect(memory.onDeck).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft' }));
    pad.axes[0] = -1;
    pad.buttons[7]!.value = 1;
    for (let i = 0; i < 16 / FIXED_DT && memory.power === undefined; i++) tick();
    for (let i = 0; i < 30; i++) tick();
    expect(memory.power).toBe(CADET_FLIGHT.cruise);
    expect(document.querySelector('.segunda-memory-hint')?.textContent).toBe('Voe ao lado do Peixoto.');
    pad.axes[0] = pad.buttons[7]!.value = 0;
    tick();
    pad.buttons[7]!.value = 1;
    tick();
    expect(memory.power).toBeGreaterThan(CADET_FLIGHT.cruise);
    document.querySelector<HTMLButtonElement>('.segunda-memory-skip')!.click();
    expect(end).toHaveBeenCalledOnce();
  } finally {
    memory.cancel();
    source.dispose();
  }
});

it.each(['skip', 'assisted right', 'fast left', 'Joel absent', 'failed decode', 'failed trainer'] as const)('uses the same search entry after memory %s', async mode => {
  const decode = vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined);
  if (mode === 'failed decode') decode.mockRejectedValueOnce(new Error('missing plate'));
  const load = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue({ scene: new Group() } as GLTF);
  if (mode === 'failed trainer') load.mockRejectedValueOnce(new Error('missing trainer'));
  const scene = new Scene();
  const dispose = vi.spyOn(SegundaMemoryView.prototype, 'dispose');
  const heard = new Set<string>();
  const phases = new Set<string>();
  const input = createFlightInput();
  let latest: MemoryPlayback | null = null;
  let sawTrainerFade = false;
  const playback = vi.fn((frame: MemoryPlayback | null) => {
    latest = frame;
    if (frame) phases.add(frame.phase);
    if (frame?.cue) heard.add(frame.cue);
    if (frame?.phase === 'closing' && !frame.cue) {
      const veil = document.querySelector<HTMLElement>('.segunda-memory-veil')!;
      sawTrainerFade ||= Number(veil.style.opacity) > 0;
    }
    if (frame?.cue === 'joel' || frame?.cue === 'italy') expect(frame.phase).toBe('italy');
  });
  const memory = new SegundaMemory(document.body, { sample: () => input }, vi.fn(), playback);
  const advance = (seconds: number) => {
    for (let i = 0; i < seconds * 60; i++) memory.tick(FIXED_DT, 'touch', 'generic');
  };
  const advanceToCueTime = (seconds: number) => {
    const remaining = seconds - playback.mock.lastCall![0]!.seconds;
    const frames = Math.round(remaining / FIXED_DT);
    for (let frame = 0; frame < frames; frame++) advance(FIXED_DT);
  };
  expect(memory.start(scene, vi.fn())).toBe(false);
  await memory.prepare();
  const resume = vi.fn((next: (joined?: boolean) => void, joined = false) => next(joined));
  const onOutbound = vi.fn((next: (joined?: boolean) => void) => {
    if (!memory.start(scene, joined => resume(next, joined), () => mode !== 'Joel absent')) resume(next);
  });
  const state = createInitialGameState();
  const session = createMissionSession(state, {
    onSegundaOutboundMemory: onOutbound, getSegundaLaunchStatus: () => 'ready',
  });
  const { segunda } = session;
  session.newGame('segunda');
  session.launchMission();
  flyPisaDeparture(session);
  expect(segunda.phase).toBe('memory');

  const { missionTimeMs, simTimeMs } = state.mission;
  if (memory.active) {
    const pos = { ...state.player.pos };
    const { ammo } = state.player;
    const caption = () => document.querySelector('.segunda-memory-caption')?.textContent;
    expect(caption()).toBe('');
    advance(WING_DIP_SEC);
    expect(caption()).toBe('Ramos: Quando o Joel baixou a asa,');
    expect(memory.power).toBeUndefined();
    memory.suspend(true);
    advance(10);
    expect(caption()).toBe('Ramos: Quando o Joel baixou a asa,');
    memory.suspend(false);
    session.tickMissionClock(500);
    session.step(FIXED_DT, { ...idle, fire: true, pitch: -1 });
    expect(state.player.pos).toEqual(pos);
    expect(state.player.ammo).toBe(ammo);
    if (mode === 'skip') document.querySelector<HTMLButtonElement>('.segunda-memory-skip')!.click();
    else {
      advance(3.2);
      expect(caption()).toBe('Ramos: Quando o Joel baixou a asa,');
      advance(FIXED_DT);
      expect(caption()).toBe('Ramos: por um instante eu tava voando com o Peixoto de novo.');
      advanceToCueTime(MEMORY_LINES.wing[1]);
      expect(caption()).toBe('Ramos: Parece que foi ontem.');
      advance(2.4);
      expect(caption()).toBe('Ramos: Nós dois, lá no Campo dos Afonsos.');
      expect(memory.onDeck).toBe(false);
      for (let frame = 0; frame < 19 * 60 && memory.power === undefined; frame++) advance(FIXED_DT);
      expect(memory.power).toBe(CADET_FLIGHT.cruise);
      expect(caption()).toBe('');
      if (mode === 'fast left') {
        input.roll = -1;
        advance(0.18);
        input.roll = 0;
      } else {
        advance(CADET_FLIGHT.assistSec + 0.1);
        const help = document.querySelector<HTMLButtonElement>('.segunda-memory-help')!;
        expect(help.hidden).toBe(false);
        help.click();
        advance(FIXED_DT);
      }
      expect(caption()).toBe(MEMORY_LINES.join[0]);
      for (let frame = 0; frame < 8 * 60 && caption() !== 'Ramos: Do meu lado.'; frame++) advance(FIXED_DT);
      expect(caption()).toBe('Ramos: Do meu lado.');
      advance(1.4);
      expect(caption()).toBe('Ramos: Do meu lado.');
      advance(0.05);
      expect(caption()).toBe('Ramos: Onde é que você acha?');
      advanceToCueTime(MEMORY_LINES.lead[1] - FIXED_DT);
      expect(latest).toMatchObject({ phase: 'alongside', cue: 'lead' });
      expect(caption()).toBe('Ramos: Onde é que você acha?');
      advance(FIXED_DT);
      expect(latest).toMatchObject({ phase: 'pass', cue: null });
      expect(caption()).toBe('');
      expect(document.querySelector('.segunda-memory-hint')?.textContent).toContain('Acelere');
      input.throttleDelta = 1;
      for (let frame = 0; frame < 6 * 60 && caption() !== MEMORY_LINES.reply[0]; frame++) advance(FIXED_DT);
      input.throttleDelta = 0;
      expect(caption()).toBe(MEMORY_LINES.reply[0]);
      expect(latest).toMatchObject({ phase: 'choose' });
      input.roll = 1;
      advance(MEMORY_LINES.reply[1] + 0.1);
      expect(document.querySelector('.segunda-memory-hint')?.textContent).toContain('Centralize');
      input.roll = 0;
      advance(FIXED_DT);
      expect(document.querySelector('.segunda-memory-hint')?.textContent).toContain('Escolha');
      if (mode === 'fast left') input.roll = -1;
      else {
        advance(CADET_FLIGHT.timeoutSec + 1);
        expect(latest).toMatchObject({ phase: 'choose' });
        const right = document.querySelector<HTMLButtonElement>('.segunda-memory-right')!;
        expect(right.hidden).toBe(false);
        right.focus();
        right.click();
      }
      for (let frame = 0; frame < 8 * 60 && !phases.has('closing'); frame++) advance(FIXED_DT);
      expect(latest).toMatchObject({ phase: 'closing', phaseSeconds: 0, cue: null });
      expect(document.querySelector('.segunda-memory-hint')?.textContent).toBe('');
      expect(memory.speed).toBeDefined();
      expect(document.body.classList.contains('touch-active')).toBe(false);
      memory.suspend(true);
      advance(5);
      expect(latest).toMatchObject({ phase: 'closing', cue: null, paused: true });
      memory.suspend(false);
      for (let frame = 0; frame < CADET_FLIGHT.closingSec / FIXED_DT; frame++) {
        advance(FIXED_DT);
        expect(latest).toMatchObject({ phase: 'closing', cue: null });
        expect(document.querySelector<HTMLElement>('.segunda-memory-veil')!.style.opacity).toBe('0');
        expect(caption()).toBe('');
      }
      expect(sawTrainerFade).toBe(false);
      for (let frame = 0; frame < 2 * 60 && !phases.has('italy'); frame++) advance(FIXED_DT);
      expect(sawTrainerFade).toBe(true);
      expect(document.querySelector('.memory-place')?.textContent).toBe('Itália · Dezembro de 1944');
      if (mode === 'Joel absent') {
        expect(latest).toMatchObject({ phase: 'italy', cue: null, phaseSeconds: 0 });
        expect(resume).not.toHaveBeenCalled();
      } else {
        expect(caption()).toBe(MEMORY_LINES.joel[0]);
        expect(latest).toMatchObject({ phase: 'italy', cue: 'joel', seconds: 0 });
        memory.suspend(true);
        advance(4);
        expect(latest).toMatchObject({ phase: 'italy', cue: 'joel', seconds: 0, paused: true });
        memory.suspend(false);
        advance(MEMORY_LINES.joel[1]);
        expect(caption()).toBe(MEMORY_LINES.italy[0]);
        advance(MEMORY_LINES.italy[1]);
      }
      expect(caption()).toBe('');
      for (let frame = 0; frame < 47; frame++) advance(FIXED_DT);
      expect(Number(document.querySelector<HTMLElement>('.segunda-memory-veil')!.style.opacity)).toBeGreaterThan(0.9);
      expect(resume).not.toHaveBeenCalled();
      advance(FIXED_DT);
      expect(resume).toHaveBeenCalledOnce();
      expect([...phases]).toEqual(['approach', 'deck', 'join', 'alongside', 'pass', 'choose', 'follow', 'closing', 'italy']);
      expect([...heard]).toEqual(Object.keys(MEMORY_LINES).filter(key =>
        mode !== 'Joel absent' || (key !== 'joel' && key !== 'italy')));
    }
    expect(dispose).toHaveBeenCalledOnce();
    expect(playback).toHaveBeenLastCalledWith(null);
    expect(document.querySelector('.segunda-memory .touch-controls')).toBeNull();
  } else {
    expect(mode.startsWith('failed')).toBe(true);
  }
  expect(state.mission).toMatchObject({ missionTimeMs, simTimeMs });
  session.step(FIXED_DT, { ...idle, fire: true });
  expect(memory.active).toBe(false);
  expect(state.player.pos).toEqual(SEGUNDA_CONFIG.searchPos);
  expect(state.player.prevPos).toEqual(state.player.pos);
  expect(segunda.searchTarget).toBe('opening');
  expect(segunda.train.headS).toBe(SEGUNDA_TRAIN.startS);
  if (heard.has('joel')) {
    for (let i = 0; i < 180; i++) {
      session.step(FIXED_DT, idle);
      expect(segunda.radio?.key).not.toBe('joined');
    }
  }
  session.restartCheckpointFromPause();
  expect(segunda.searchTarget).toBe('opening');
  expect(onOutbound).toHaveBeenCalledOnce();
  expect(resume).toHaveBeenCalledOnce();
  if (mode.startsWith('failed')) return;

  session.pause();
  const pausedPosition = { ...state.player.pos };
  const pausedClocks = { missionTimeMs: state.mission.missionTimeMs, simTimeMs: state.mission.simTimeMs };
  const stale = vi.fn();
  expect(memory.start(scene, stale)).toBe(true);
  memory.cancel();
  expect(stale).not.toHaveBeenCalled();
  expect(memory.start(scene, () => {})).toBe(true);
  memory.gamepad({ pause: true, cancel: false, confirm: false, navY: 0 });
  expect(memory.paused).toBe(true);
  memory.gamepad({ pause: false, cancel: false, confirm: true, navY: 0 });
  expect(memory.paused).toBe(false);
  session.tickMissionClock(500);
  session.step(FIXED_DT, { ...idle, fire: true, pitch: -1 });
  document.querySelector<HTMLButtonElement>('.segunda-memory-skip')!.click();
  expect(memory.active).toBe(false);
  expect(state.mission.paused).toBe(true);
  expect(state.mission).toMatchObject(pausedClocks);
  expect(state.player.pos).toEqual(pausedPosition);
  expect(segunda.searchTarget).toBe('opening');
});

it('gives live sector bearings after misses on either side while keeping unrecognized engines unmarked', () => {
  const state = createInitialGameState();
  const session = new SegundaSession();
  session.start(state, true, null, 'search');
  const camera = new PerspectiveCamera();
  const flyAt = (x: number, z: number) => {
    Object.assign(state.player.pos, { x, z });
    const overlay = buildSegundaHudOverlay(state, session, camera, 640, 320, true, 'touch', 'generic');
    expect(overlay).toMatchObject({ waypoint: null, aimLock: null, gunSight: null });
    expect(overlay.task?.detail).not.toContain('/2');
    return overlay;
  };
  expect(flyAt(850, 100).task).toEqual({ label: 'Volte ao setor', detail: 'Rumo 270°' });
  expect(flyAt(-350, -1250).task?.detail).toBe('Rumo 180°');
  expect(flyAt(-450, 200).task?.label).toBe('Mantenha a carga à vista');
  expect(flyAt(850, 100).task?.detail).toBe('Rumo 270°');

  Object.assign(session.train, {
    identified: true, engineHealth: 0, speed: 0, restTimeSec: SEGUNDA_TRAIN.restBeforeClearanceSec,
  });
  session.start(state, true, session.captureRetry(), 'search');
  expect(state.player.pos).toEqual(SEGUNDA_CONFIG.retryPos);
  expect(state.player.rotationDeg.y).toBe(0);
  expect(flyAt(state.player.pos.x, state.player.pos.z).task?.label).toBe('Cruze o canal a oeste');
  for (const altitude of [60, 100]) {
    state.player.altitudeAgl = altitude;
    state.player.rotationDeg.y = 90;
    const bank = segundaCanalX(-555);
    expect(flyAt(bank + 1, -555).task?.label).toBe('Cruze o canal a oeste');
    expect(flyAt(bank - 1, -555).task?.label).toBe('Siga até o setor');
    expect(flyAt(-1800, -650).task).toEqual({ label: 'Siga até o setor', detail: 'Rumo 270°' });
    state.player.rotationDeg.y = -90;
    expect(flyAt(-1800, -650).task?.label).toBe('Volte ao setor');
  }
  state.player.rotationDeg.y = 0;
  expect(flyAt(-2800, -650).task?.label).toBe('Mantenha a carga à vista');
  expect(flyAt(-3800, -650).task?.detail).toBe('Rumo 090°');
  expect(flyAt(-2800, -1650).task?.detail).toBe('Rumo 180°');
  for (let frame = 0; frame < 11 / FIXED_DT; frame++) {
    session.step(state, idle, FIXED_DT);
    expect(session.radio?.key).not.toBe('search_hint');
  }
  expect(flyAt(-2800, -500).replaceTaskWithRadio).toBe(true);
  session.step(state, idle, FIXED_DT);
  expect(session.radio?.key).not.toBe('search_hint');
  let time = 12;
  const observe = (visible: boolean, frames: number) => {
    for (let frame = 0; frame < frames; frame++) {
      session.step(state, idle, FIXED_DT);
      time += FIXED_DT;
      session.observeCargo('west', visible, time);
    }
    return flyAt(-2800, -650).task?.label;
  };
  const delayFrames = Math.round(0.2 / FIXED_DT);
  const holdFrames = Math.round(1 / FIXED_DT);
  const lookFrames = Math.round(SEGUNDA_LOOK_SEC / FIXED_DT);
  for (let flicker = 0; flicker < 3; flicker++) {
    expect(observe(true, lookFrames - 1)).toBe('Carga à vista');
    expect(observe(false, 1)).toBe('Carga à vista');
  }
  expect(observe(false, delayFrames - 1)).toBe('Carga à vista');
  expect(session.radio?.key).not.toBe('search_hint');
  expect(observe(false, 1)).toBe('Perdeu de vista');
  expect(observe(false, holdFrames - 1)).toBe('Perdeu de vista');
  expect(observe(false, 1)).toBe('Procure a fumaça de novo');
  const searchCall = session.radio;
  expect(searchCall).toMatchObject({ key: 'search_hint', captionOnly: false });
  flyAt(-3800, -650);
  session.step(state, idle, FIXED_DT);
  expect(session.radio).toBe(searchCall);
  expect(flyAt(-2800, -650).replaceTaskWithRadio).toBe(true);

  expect(observe(true, 1)).toBe('Carga à vista');
  expect(observe(false, delayFrames + 1)).toBe('Perdeu de vista');
  session.clearLook();
  expect(flyAt(-2800, -650).task?.label).toBe('Mantenha a carga à vista');
  expect(observe(true, 1)).toBe('Carga à vista');
  expect(observe(false, delayFrames + 1)).toBe('Perdeu de vista');
  expect(observe(true, lookFrames)).toBe('Perdeu de vista');
  expect(session.searchTarget).toBe('west');
  session.observeCargo('west', true, time + FIXED_DT);
  expect(session.getSearchCue(state.player)).toBeNull();
  expect(session.getGuidance(state.player)).toMatchObject({ trainId: 'west' });
});

it('keeps west loss visible when another gap spans expiry until qualification, return or reset', () => {
  const state = createInitialGameState();
  const session = new SegundaSession();
  session.start(state, true, null, 'search');
  Object.assign(session.train, {
    identified: true, engineHealth: 0, speed: 0, restTimeSec: SEGUNDA_TRAIN.restBeforeClearanceSec,
  });
  session.start(state, true, session.captureRetry(), 'search');
  const tick = (sec: number) => Math.round(sec / FIXED_DT);
  const delay = tick(0.2);
  const hold = tick(1);
  const firstExpiry = tick(80.25);
  const overlap = firstExpiry - tick(80.117);
  let frame = firstExpiry - hold - delay - 1;
  const observe = (visible: boolean) => {
    session.step(state, idle, FIXED_DT);
    session.observeCargo('west', visible, frame++ * FIXED_DT);
    return session.getSearchCue(state.player)?.label;
  };
  const lost = 'Perdeu de vista';
  const contact = 'Carga à vista';
  expect(observe(true)).toBe(contact);
  while (frame < firstExpiry - hold) expect(observe(false)).toBe(contact);
  expect(observe(false)).toBe(lost);

  const crossExpiry = () => {
    const gapStart = frame - 1 + hold - overlap;
    while (frame < gapStart - 1) expect(observe(false)).toBe(lost);
    expect(observe(true)).toBe(lost);
    while (frame <= gapStart + overlap) expect(observe(false)).toBe(lost);
  };
  for (let repeat = 0; repeat < 2; repeat++) {
    crossExpiry();
    for (let i = overlap + 1; i <= delay; i++) expect(observe(false)).toBe(lost);
  }
  crossExpiry();
  expect(observe(true)).toBe(contact);
  expect(observe(false)).toBe(contact);
  for (let i = 0; i < delay; i++) observe(false);
  expect(observe(true)).toBe(lost);
  expect(observe(false)).toBe(lost);
  session.clearLook();
  expect(observe(true)).toBe(contact);
  expect(observe(false)).toBe(contact);
});

it('requires a new continuous cargo look after occlusion, a time gap, or a pause', () => {
  const state = createInitialGameState();
  const session = new SegundaSession();
  session.start(state, true, null, 'search');
  const sample = (start: number, end: number) => {
    for (let t = start; t <= end; t += 0.05) session.observeCargo('opening', true, t);
  };
  sample(0, 0.45);
  session.observeCargo('opening', false, 0.45);
  sample(0.5, 0.9);
  session.observeCargo('west', true, 0.9);
  sample(1, 1.35);
  sample(1.7, 2.0);
  state.mission.paused = true;
  session.step(state, idle, FIXED_DT);
  state.mission.paused = false;
  sample(2.05, 2.45);
  expect(session.searchTarget).toBe('opening');
  sample(2.46, 2.8);
  expect(session.searchTarget).toBeNull();
  expect(session.train.identified).toBe(true);
  expect(session.westTrain.identified).toBe(false);
});

it('holds late traffic within the sector, gives each sighting a full attack, and retains discovery on retry', () => {
  const save = new SaveManager(new MemoryStorage());
  const getSegundaLaunchStatus = () => 'ready' as const;
  const state = createInitialGameState();
  const session = createMissionSession(state, { getSegundaLaunchStatus, saveManager: save });
  session.newGame('segunda');
  session.launchMission();
  flyPisaDeparture(session);
  const { segunda } = session;
  const { train, westTrain } = segunda;
  const camera = new PerspectiveCamera();
  const hud = () => buildSegundaHudOverlay(state, segunda, camera, 640, 320, true, 'touch', 'generic');
  expect(hud()).toMatchObject({ waypoint: null, gunSight: null, task: { label: 'Siga a ferrovia', detail: '' } });

  const waitAtSearchLimit = (target: typeof train, route: typeof SEGUNDA_TRAIN | typeof SEGUNDA_WEST_TRAIN) => {
    target.headS = route.searchHoldS - 10;
    for (let frame = 0; frame < 5 / FIXED_DT; frame++) session.step(FIXED_DT, { ...idle, fire: true });
    expect(target.headS).toBeCloseTo(route.searchHoldS, 5);
    expect(target.engineHealth).toBe(SEGUNDA_TRAIN.engineHealth);
    expect(state.player.ammo).toBe(state.player.maxAmmo);
    expect(segunda.getGuidance(state.player)).toBeNull();
    expect(segunda.defenses?.warning).toBe(false);
    expect(segunda.defenses?.bullets.items.some(round => round.active)).toBe(false);
    expect(session.segundaDebrief).toBeNull();
  };
  waitAtSearchLimit(train, SEGUNDA_TRAIN);
  const shiftedOpeningEscape = train.headS + SEGUNDA_TRAIN.escapeS - SEGUNDA_TRAIN.startS;
  confirmCargo(session, 'opening');
  expect(train.escapeS).toBeCloseTo(shiftedOpeningEscape, 5);
  const brakeDistance = SEGUNDA_TRAIN.cruiseSpeed * SEGUNDA_TRAIN.brakeTimeSec / 2;
  expect(train.escapeS + brakeDistance + SEGUNDA_TRAIN.cars[0].halfLength).toBeLessThan(SEGUNDA_RAIL.length);
  session.step(FIXED_DT, { ...idle, fire: true });
  expect(state.player.ammo).toBe(state.player.maxAmmo);
  expect(hud().task?.detail).not.toContain('/2');
  const unseenMount = segunda.defenses!.baseAt('wagon', westTrain.headS, 0).pos;
  spawnBullet(segunda.bullets, { ...unseenMount, y: unseenMount.y + 5 }, { x: 0, y: -WEAPONS_CONFIG.bulletSpeed, z: 0 },
    WEAPONS_CONFIG.bulletTtlSec, SEGUNDA_DEFENSE.health);
  session.step(FIXED_DT, idle);
  expect(segunda.defenses?.wagon.health).toBe(SEGUNDA_DEFENSE.health);
  expect(segunda.hitMarkerSec).toBe(0);

  Object.assign(train, { engineHealth: 0, speed: 0, restTimeSec: SEGUNDA_TRAIN.restBeforeClearanceSec - FIXED_DT / 2 });
  session.step(FIXED_DT, idle);
  session.step(FIXED_DT, idle);
  expect(segunda.searchTarget).toBe('west');
  expect(westTrain.headS).toBeGreaterThan(SEGUNDA_WEST_TRAIN.startS);
  expect(hud()).toMatchObject({
    waypoint: null, gunSight: null, task: { label: 'Siga até o setor', detail: expect.stringMatching(/^Rumo \d{3}°$/) },
  });
  waitAtSearchLimit(westTrain, SEGUNDA_WEST_TRAIN);
  const shiftedWestEscape = westTrain.headS + SEGUNDA_WEST_TRAIN.escapeS - SEGUNDA_WEST_TRAIN.startS;
  confirmCargo(session, 'west');
  expect(westTrain.escapeS).toBeCloseTo(shiftedWestEscape, 5);
  expect(westTrain.escapeS + brakeDistance + SEGUNDA_TRAIN.cars[0].halfLength).toBeLessThan(SEGUNDA_WEST_RAIL.endS);
  expect(hud().task?.detail).toBe('Trem parado');

  const mount = segunda.defenses!.baseAt('wagon', westTrain.headS, 0).pos;
  spawnBullet(segunda.bullets, { ...mount, y: mount.y + 5 }, { x: 0, y: -WEAPONS_CONFIG.bulletSpeed, z: 0 },
    WEAPONS_CONFIG.bulletTtlSec, SEGUNDA_DEFENSE.health);
  session.step(FIXED_DT, idle);
  expect(segunda.defenses!.wagon.disabled).toBe(true);
  session.restartCheckpointFromPause();
  expect(segunda.phase).toBe('intercept');
  expect(segunda.requiredStops).toBe(1);
  expect(segunda.westTrain.escapeS).toBe(SEGUNDA_WEST_TRAIN.escapeS);
  const restored = createMissionSession(createInitialGameState(), { getSegundaLaunchStatus, saveManager: save });
  restored.bootToMenu();
  expect(restored.continueFromMenu()).toBe(true);
  restored.launchMission();
  expect(restored.segunda.westTrain.identified).toBe(true);
  expect(restored.segunda.searchTarget).toBeNull();
  expect(restored.segunda.requiredStops).toBe(1);
  expect(restored.segunda.defenses?.wagon.disabled).toBe(true);
});

it.each(['trainer', 'boarding', 'wake'])('retries only the failed Brazil memory resource (%s)', async failure => {
  const bytes = new Uint8Array(readFileSync('public/assets/cadet_trainer.glb')).buffer;
  let blocked = true;
  const load = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async () => {
    const model = await new GLTFLoader().register(() => ({
      name: 'memory-test', loadTexture: async () => new Texture(),
    })).parseAsync(bytes, '');
    if (blocked && failure === 'trainer') {
      const body = model.scene.getObjectByName('fuselage') as Mesh;
      (body.material as MeshStandardMaterial).normalMap = null;
    }
    return model;
  });
  const decode = vi.spyOn(HTMLImageElement.prototype, 'decode').mockImplementation(async function (this: HTMLImageElement) {
    if (blocked && this.src.endsWith(failure + '.webp')) throw new Error('decode');
  });
  const memory = new SegundaMemory(document.body, { sample: () => idle }, vi.fn());
  await Promise.all([memory.prepare(), memory.prepare()]);
  expect(memory.ready).toBe(false);
  expect([...memory.failures]).toEqual([failure === 'trainer' ? 'cadet_trainer' : failure + '.webp']);
  expect(memory.start(new Scene(), vi.fn())).toBe(false);
  blocked = false;
  await Promise.all([memory.prepare(), memory.prepare()]);
  expect(memory.ready).toBe(true);
  expect(memory.failures.size).toBe(0);
  expect(memory.start(new Scene(), vi.fn())).toBe(true);
  expect(document.querySelectorAll('.segunda-memory-plate')).toHaveLength(2);
  expect(load).toHaveBeenCalledTimes(failure === 'trainer' ? 2 : 1);
  expect(decode).toHaveBeenCalledTimes(failure === 'trainer' ? 2 : 3);
  memory.cancel();
});

it('retries a rejected trainer while the wake plate is still decoding', async () => {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const decode = vi.spyOn(HTMLImageElement.prototype, 'decode').mockImplementation(async function (this: HTMLImageElement) {
    if (this.src.endsWith('wake.webp')) await wait;
  });
  const load = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ scene: new Group() } as GLTF);
  const memory = new SegundaMemory(document.body, { sample: () => idle }, vi.fn());
  const first = memory.prepare();
  await vi.waitFor(() => expect(memory.failures.has('cadet_trainer')).toBe(true));
  const retry = memory.prepare();
  expect(load).toHaveBeenCalledTimes(2);
  expect(decode).toHaveBeenCalledTimes(2);
  expect(memory.ready).toBe(false);
  release();
  await Promise.all([first, retry]);
  expect(memory.ready).toBe(true);
  expect(memory.failures.size).toBe(0);
});
