// @vitest-environment happy-dom
import { Group, PerspectiveCamera, Scene } from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { MEMORY_LINES, SEGUNDA_MEMORY_MASTERS } from '../src/audio/segundaAudio.ts';
import { SoundEngine } from '../src/audio/soundEngine.ts';
import { WEAPONS_CONFIG } from '../src/combat/config.ts';
import { spawnBullet } from '../src/combat/weapons.ts';
import { SEGUNDA_DEFENSE } from '../src/combat/segundaDefense.ts';
import { SEGUNDA_RAIL, SEGUNDA_WEST_RAIL } from '../src/combat/segundaRail.ts';
import { SEGUNDA_TRAIN, SEGUNDA_WEST_TRAIN } from '../src/combat/segundaTrain.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { SEGUNDA_CONFIG, SegundaSession } from '../src/mission/segundaSession.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { MemoryStorage } from '../src/save/storage.ts';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { APPROACH_SECONDS, SegundaMemoryView } from '../src/world/segundaMemoryView.ts';
import { SegundaMemory, type MemoryPlayback } from '../src/ui/segundaMemory.ts';
import { buildSegundaHudOverlay } from '../src/ui/segundaHud.ts';
import { confirmCargo, flyPisaDeparture } from './segundaFlightFixture.ts';

vi.mock('../src/world/segundaMemoryView.ts', () => ({
  APPROACH_SECONDS: 4,
  SegundaMemoryView: class {
    dispose() {}
  },
}));

const boardingFirst = 'Ramos: Em Maceió, o Peixoto embarcou no mesmo navio.';
const boardingSecond = 'Ramos: Foi ali que começou nossa amizade.';
const idle = createFlightInput();

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it.each(['play', 'skip', 'fail'] as const)('holds both boarding captions during cold decode before %s', async outcome => {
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
  advance(APPROACH_SECONDS + 4);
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
  expect(caption()).toBe('');
});

it.each([0, 1])('holds the muted caption and quiet beat with %s extra seconds of speech', async extra => {
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined);
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue({ scene: new Group() } as GLTF);
  const masters = extra ? { boarding: { url: '/test/board.mp3', durationSec: 5.3 + extra } } : undefined;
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
  advance(APPROACH_SECONDS + 0.6 - 0.45);
  expect(document.querySelector('.memory-place')?.textContent).toBe('Maceió · Brasil');
  expect(caption()).toBe('');
  const wake = document.querySelectorAll<HTMLImageElement>('.segunda-memory-plate')[1]!;
  expect(wake.src).toContain('wake.webp');
  expect(wake.style.opacity).toBe('0');
  advance(0.2);
  expect(caption()).toBe(boardingFirst);
  expect(document.querySelector('.segunda-memory-caption')?.getAttribute('aria-hidden')).toBe('true');
  const transcript = document.querySelector('.segunda-memory-transcript')!;
  const announcement = transcript.firstChild;
  expect(transcript.textContent).toBe('Em Maceió, o Peixoto embarcou no mesmo navio. Foi ali que começou nossa amizade.');
  memory.suspend(true);
  advance(2);
  expect(caption()).toBe(boardingFirst);
  memory.suspend(false);
  advance(2.7);
  expect(boardingSeconds).toBeCloseTo(2.8, 1);
  expect(caption()).toBe(boardingFirst);
  advance(0.2);
  expect(boardingSeconds).toBeCloseTo(3, 1);
  expect(caption()).toBe(boardingSecond);
  expect(transcript.firstChild).toBe(announcement);
  advance(0.1);
  expect(wake.style.opacity).toBe('1');
  advance(2.1 + extra);
  expect(caption()).toBe(boardingSecond);
  advance(0.2);
  expect(caption()).toBe('');
  expect(transcript.textContent).toBe('');
  advance(1.8);
  expect(caption()).toBe('');
  expect(memory.onDeck).toBe(true);
  advance(0.2);
  expect(document.querySelector('.memory-place')?.textContent).toBe('Campo dos Afonsos · Rio de Janeiro');
  expect(caption()).toBe(MEMORY_LINES.join[0]);
  expect(starts).toEqual([42]);
  expect(quietFrames).toBe(120);
  expect(deckFrames).toBe(480 + extra * 60);
  memory.cancel();
});

it.each(['skip', 'assisted right', 'fast left', 'failed decode', 'failed trainer'] as const)('uses the same search entry after memory %s', async mode => {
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
  expect(memory.start(scene, vi.fn())).toBe(false);
  await memory.prepare();
  const resume = vi.fn((next: () => void) => next());
  const onOutbound = vi.fn((next: () => void) => { if (!memory.start(scene, () => resume(next))) resume(next); });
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
    advance(4.9);
    expect(caption()).toBe(boardingFirst);
    expect(document.querySelector<HTMLImageElement>('.segunda-memory-plate')?.src).toContain('boarding.webp');
    memory.suspend(true);
    advance(10);
    expect(caption()).toBe(boardingFirst);
    memory.suspend(false);
    session.tickMissionClock(500);
    session.step(FIXED_DT, { ...idle, fire: true, pitch: -1 });
    expect(state.player.pos).toEqual(pos);
    expect(state.player.ammo).toBe(ammo);
    if (mode === 'skip') document.querySelector<HTMLButtonElement>('.segunda-memory-skip')!.click();
    else {
      advance(2.5);
      expect(caption()).toBe(boardingFirst);
      advance(3);
      expect(caption()).toBe('');
      expect(memory.onDeck).toBe(true);
      if (mode === 'fast left') {
        advance(2);
        input.roll = -1;
        advance(0.18);
        input.roll = 0;
        advance(2.82);
        expect(phases.has('alongside')).toBe(true);
        expect(document.querySelector('.segunda-memory-heading')?.textContent).toContain('Voo e falas imaginados');
        expect(caption()).toBe('');
      } else {
        advance(14);
        const help = document.querySelector<HTMLButtonElement>('.segunda-memory-help')!;
        expect(help.hidden).toBe(false);
        help.click();
        advance(3);
      }
      for (let frame = 0; frame < 3 * 60 && caption() !== MEMORY_LINES.lead[0]; frame++) advance(FIXED_DT);
      expect(caption()).toBe(MEMORY_LINES.lead[0]);
      let leadSeconds = 0;
      while (caption() === MEMORY_LINES.lead[0] && leadSeconds < 3) {
        advance(FIXED_DT);
        leadSeconds += FIXED_DT;
      }
      const gap = leadSeconds - SEGUNDA_MEMORY_MASTERS.lead.durationSec;
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThan(0.08);
      expect(caption()).toBe(MEMORY_LINES.reply[0]);
      advance(4);
      expect(document.querySelector('.segunda-memory-hint')?.textContent).toContain('Acelere');
      input.throttleDelta = 1;
      advance(4);
      input.throttleDelta = 0;
      expect(document.querySelector('.segunda-memory-hint')?.textContent).toContain('Escolha');
      input.roll = mode === 'fast left' ? -1 : 1;
      for (let frame = 0; frame < 8 * 60 && caption() !== MEMORY_LINES.laugh[0]; frame++) advance(FIXED_DT);
      expect(latest).toMatchObject({ phase: 'closing', cue: 'laugh' });
      expect(document.querySelector('.segunda-memory-hint')?.textContent).toBe('');
      expect(memory.speed).toBeDefined();
      expect(document.body.classList.contains('touch-active')).toBe(false);
      memory.suspend(true);
      advance(5);
      expect(latest).toMatchObject({ phase: 'closing', cue: 'laugh', paused: true });
      memory.suspend(false);
      advance(MEMORY_LINES.laugh[1] + 0.6);
      expect(caption()).toBe('');
      expect(sawTrainerFade).toBe(false);
      for (let frame = 0; frame < 16 * 60 && caption() !== MEMORY_LINES.joel[0]; frame++) advance(FIXED_DT);
      expect(sawTrainerFade).toBe(true);
      expect(document.querySelector('.memory-place')?.textContent).toBe('Itália · Dezembro de 1944');
      expect(caption()).toBe(MEMORY_LINES.joel[0]);
      expect(latest).toMatchObject({ phase: 'italy', cue: 'joel', seconds: 0 });
      memory.suspend(true);
      advance(4);
      expect(latest).toMatchObject({ phase: 'italy', cue: 'joel', seconds: 0, paused: true });
      memory.suspend(false);
      advance(MEMORY_LINES.joel[1]);
      expect(caption()).toBe(MEMORY_LINES.italy[0]);
      advance(MEMORY_LINES.italy[1]);
      expect(caption()).toBe('');
      for (let frame = 0; frame < 47; frame++) advance(FIXED_DT);
      expect(Number(document.querySelector<HTMLElement>('.segunda-memory-veil')!.style.opacity)).toBeGreaterThan(0.9);
      expect(resume).not.toHaveBeenCalled();
      advance(FIXED_DT);
      expect(resume).toHaveBeenCalledOnce();
      expect([...phases]).toEqual(['approach', 'deck', 'join', 'alongside', 'pass', 'choose', 'follow', 'closing', 'italy']);
      expect([...heard]).toEqual(Object.keys(MEMORY_LINES));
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
  expect(flyAt(-1800, -650).task?.detail).toBe('Rumo 270°');
  expect(flyAt(-2800, -650).task?.label).toBe('Mantenha a carga à vista');
  expect(flyAt(-3800, -650).task?.detail).toBe('Rumo 090°');
  expect(flyAt(-2800, -1650).task?.detail).toBe('Rumo 180°');
  for (let frame = 0; frame < 11 / FIXED_DT; frame++) {
    session.step(state, idle, FIXED_DT);
    expect(session.radio?.key).not.toBe('search_hint');
  }
  expect(flyAt(-2800, -650).replaceTaskWithRadio).toBe(true);
  session.step(state, idle, FIXED_DT);
  const searchCall = session.radio;
  expect(searchCall).toMatchObject({ key: 'search_hint', captionOnly: false });
  flyAt(-3800, -650);
  session.step(state, idle, FIXED_DT);
  expect(session.radio).toBe(searchCall);
  expect(flyAt(-2800, -650).replaceTaskWithRadio).toBe(true);

  for (let frame = 0; frame <= 14; frame++) session.observeCargo('west', true, frame * 0.05);
  expect(session.getGuidance(state.player)).toMatchObject({ trainId: 'west' });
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
    waypoint: null, gunSight: null, task: { label: 'Volte ao setor', detail: expect.stringMatching(/^Rumo \d{3}°$/) },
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
