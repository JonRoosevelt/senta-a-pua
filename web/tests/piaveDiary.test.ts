// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { SoundEngine } from '../src/audio/soundEngine.ts';
import { damagePillar } from '../src/combat/targets.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { installPiaveGym } from '../src/debug/piaveGym.ts';
import { getChapter } from '../src/mission/chapter.ts';
import { applyMissionState, MISSION_FLOW_CONFIG } from '../src/mission/missionFlow.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { MemoryStorage } from '../src/save/storage.ts';
import { BRIEFING_SLIDES } from '../src/ui/briefingScript.ts';
import { PIAVE_CLOSING, PIAVE_OPENING } from '../src/ui/piavePresentation.ts';
import { AppScreens, type ScreenCallbacks } from '../src/ui/screens.ts';
import { landAtPiave } from './piaveLandingFixture.ts';

const portrait = 'Eu olhava pro retrato e quase ouvia a voz dela.';
const { captionStartSec, beachSec, printSec, durationSec, printHoldSec, dissolveSec, roomHoldSec } = PIAVE_OPENING;
const handoffSec = printHoldSec + dissolveSec + roomHoldSec;

function mount(sound?: SoundEngine, gym = false, preload = false) {
  const root = document.createElement('div');
  const state = createInitialGameState();
  const storage = new MemoryStorage();
  const session = createMissionSession(state, { storage });
  session.newGame();
  let muted = false;
  let time: number | 'pending' | null = null;
  const play = vi.fn<NonNullable<ScreenCallbacks['onPlayBriefingAudio']>>();
  const pause = vi.fn();
  const stop = vi.fn(() => { time = null; });
  if (sound) {
    play.mockImplementation((url, onEnded, onBlocked, onPlaying) =>
      sound.playVoiceover(url, { onEnded, onBlocked, onPlaying }));
    pause.mockImplementation((value: boolean) => sound.setPaused(value));
    stop.mockImplementation((keepUrl?: string) => sound.stopVoiceover(keepUrl));
  }
  const screens: AppScreens = new AppScreens(root, {
    onLaunch: () => session.launchMission(),
    onRetry: () => session.retryMissionFromDebrief(),
    onPiaveContinue: () => session.advanceFromPiaveDebrief(),
    onPiaveReturnEnd: () => sync(),
    onSuffolkContinue: () => session.completeSuffolkDebrief(),
    onToggleSound: () => { muted = sound?.toggleMute() ?? !muted; },
    onPreloadBriefingAudio: preload && sound ? url => sound.preloadVoiceover(url) : undefined,
    onPlayBriefingAudio: play, onGetBriefingAudioTime: () => sound ? sound.getVoiceoverTimeSec() : time,
    onPauseBriefing: pause, onStopBriefingAudio: stop,
    onRetryBriefingAudio: sound ? onPlaying => sound.retryVoiceover({ onPlaying }) : undefined,
    onBackToMenu: vi.fn(), onContinue: () => session.continueFromMenu(), onNewGame: vi.fn(), onQuit: vi.fn(),
    onReorganize: vi.fn(), onFarewellBack: vi.fn(), onResume: vi.fn(), onRestartCheckpoint: vi.fn(),
    onToggleInvertPitch: vi.fn(), onPauseMenu: vi.fn(), onRewindCheckpoint: vi.fn(),
    onRestartMission: vi.fn(), onToggleInputMode: vi.fn(),
  });
  const sync = (): void => screens.sync(state, session.getDebrief(), muted, null, null, {
    piaveBriefing: session.piaveBriefing,
    piaveReturn: session.takeEvents().some(e => e.type === 'mission_complete' && e.chapter === 'piave'),
    replay: session.isReplay || (gym && state.mission.screen === 'debrief'),
  });
  const cut = root.querySelector<HTMLElement>('[data-role="briefing-cutscene"]')!;
  const caption = cut.querySelector('.cutscene-caption')!;
  const stage = cut.querySelector<HTMLElement>('.piave-stage')!;
  const image = (name: string) => stage.querySelector<HTMLImageElement>(`[data-frame="${name}"]`)!;
  const ready = async (...names: string[]) => {
    for (const name of names) image(name).dispatchEvent(new Event('load'));
    await Promise.resolve();
    screens.tickBriefing(0);
  };
  const at = (t: number | 'pending' | null) => { time = t; screens.tickBriefing(0); };
  const click = (action: string) => {
    const button = [...root.querySelectorAll<HTMLButtonElement>(`[data-action="${action}"]`)]
      .find(b => !b.closest('[hidden]'));
    expect(button, action).toBeDefined();
    button!.click();
    sync();
  };
  return { root, state, storage, session, screens, play, pause, stop, sync, cut, caption, stage, image, ready, at, click };
}

function mountAfterSuffolk(sound?: SoundEngine) {
  const ui = mount(sound);
  ui.session.newGame('suffolk');
  ui.state.mission.screen = 'debrief';
  expect(ui.session.completeSuffolkDebrief()).toBe(true);
  return ui;
}

it('fits both pictures without cropping and clears the Suffolk drawing on decode', async () => {
  const ui = mountAfterSuffolk();
  const style = document.createElement('style');
  style.textContent = readFileSync('src/ui/screens.css', 'utf8');
  ui.root.append(style);
  document.body.append(ui.root);
  try {
    ui.screens.piave.start('opening', '/briefing/suffolk/debrief.webp');
    expect(ui.stage.style.backgroundImage).toContain('suffolk/debrief.webp');
    await ui.ready('print', 'inah');
    expect(ui.stage.style.backgroundImage).toBe('');
    expect(getComputedStyle(ui.image('print')).objectFit).toBe('contain');
    ui.at(beachSec);
    expect(getComputedStyle(ui.image('inah')).objectFit).toBe('contain');
    expect(ui.stage.style.backgroundImage).toBe('');
    await ui.ready('room');
    ui.play.mock.calls[0]![1]();
    ui.at(null);
    const stamp = ui.cut.querySelector<HTMLElement>('.cutscene-stamp')!;
    expect(getComputedStyle(stamp).display).toBe('none');
    ui.screens.tickBriefing(printHoldSec + dissolveSec / 2);
    expect(Number(getComputedStyle(ui.image('room')).opacity)).toBeCloseTo(0.5);
    expect(Number(getComputedStyle(stamp).opacity)).toBeCloseTo(0.5);
  } finally {
    ui.root.remove();
  }
});

it('waits for both images and speech, cuts on ouvia and holds the print for late orders', async () => {
  const ui = mountAfterSuffolk();
  ui.sync();
  ui.click('toggle-sound');
  await ui.ready('print');
  ui.screens.tickBriefing(3);
  expect(ui.play).not.toHaveBeenCalled();
  ui.at('pending');
  await ui.ready('inah');
  expect(ui.play.mock.calls[0]![0]).toBe('/audio/piave/ramos-retrato.mp3');
  expect(ui.cut.dataset.picture).toBe('print');
  ui.at(captionStartSec - 0.001);
  expect(ui.caption.textContent).toBe('');
  ui.at(captionStartSec);
  expect(ui.caption.getAttribute('aria-label')).toBe('Ramos');
  expect(ui.caption.textContent).toBe(portrait);
  ui.click('piave-pause');
  ui.at(beachSec);
  expect(ui.cut.dataset.picture).toBe('print');
  ui.click('piave-pause');
  expect(ui.pause.mock.calls).toEqual([[true], [false]]);
  ui.at(beachSec - 0.001);
  expect(ui.cut.dataset.picture).toBe('print');
  ui.at(beachSec);
  expect(ui.cut.dataset.picture).toBe('inah');
  expect(ui.caption.textContent).toBe(portrait);
  ui.at(printSec - 0.001);
  expect(ui.caption.textContent).toBe(portrait);
  expect(ui.play).toHaveBeenCalledTimes(1);
  ui.at(printSec);
  expect(ui.cut.dataset.picture).toBe('print');
  expect(ui.caption.textContent).toBe('');
  ui.at((printSec + durationSec) / 2);
  expect(ui.screens.piave.prop).toBeCloseTo(0.5);
  ui.play.mock.calls[0]![1]();
  ui.at(null);
  ui.screens.tickBriefing(handoffSec);
  expect(ui.screens.piave.scene).toBe('opening');
  expect(ui.cut.dataset.picture).toBe('print');
  expect(ui.play).toHaveBeenCalledTimes(1);
  await ui.ready('room');
  ui.screens.tickBriefing(dissolveSec / 2);
  expect(Number(ui.cut.style.getPropertyValue('--room-opacity'))).toBeCloseTo(0.5);
  ui.screens.tickBriefing(dissolveSec / 2 + roomHoldSec);
  expect(ui.screens.piave.scene).toBe(0);
  expect(ui.caption.textContent).toBe(BRIEFING_SLIDES[0]!.captions[0]!.text);
  expect(ui.caption.getAttribute('aria-label')).toBe('Comandante');
});

it('holds the print after Ramos, freezes the dissolve, then waits for the commander clock', async () => {
  const ui = mountAfterSuffolk();
  ui.sync();
  await ui.ready('print', 'inah', 'room');
  ui.click('toggle-sound');
  ui.at(printSec);
  ui.play.mock.calls[0]![1]();
  ui.at(null);
  const next = ui.cut.querySelector<HTMLButtonElement>('[data-action="cutscene-next"]')!;
  const opacity = () => Number(ui.cut.style.getPropertyValue('--room-opacity'));
  ui.screens.tickBriefing(printHoldSec);
  expect(ui.cut.dataset.picture).toBe('print');
  expect(ui.screens.piave.prop).toBe(0);
  expect(ui.image('room').hidden).toBe(true);
  ui.screens.tickBriefing(dissolveSec / 4);
  expect(ui.stage.style.backgroundImage).toContain('01-print.webp');
  expect(opacity()).toBeGreaterThan(0);
  expect(opacity()).toBeLessThan(0.25);
  ui.screens.tickBriefing(dissolveSec / 4);
  expect(opacity()).toBeCloseTo(0.5);
  ui.click('piave-pause');
  ui.screens.tickBriefing(2);
  expect(opacity()).toBeCloseTo(0.5);
  ui.screens.piave.suspend(true);
  ui.click('piave-pause');
  ui.screens.tickBriefing(2);
  expect(opacity()).toBeCloseTo(0.5);
  ui.screens.piave.suspend(false);
  ui.screens.tickBriefing(dissolveSec / 2);
  expect(opacity()).toBeCloseTo(1);
  expect(ui.cut.dataset.picture).toBe('room');
  ui.screens.tickBriefing(roomHoldSec - 0.001);
  expect(ui.cut.dataset.piave).toBe('opening');
  expect(next.hidden).toBe(true);
  expect(ui.caption.textContent).toBe('');
  expect(ui.play).toHaveBeenCalledTimes(1);
  ui.play.mockImplementationOnce(() => ui.at('pending'));
  ui.screens.tickBriefing(0.002);
  expect(ui.cut.dataset.piave).toBe('orders');
  expect(next.hidden).toBe(false);
  expect(ui.play.mock.calls.map(call => call[0])).toEqual([PIAVE_OPENING.audio, BRIEFING_SLIDES[0]!.audio]);
  ui.screens.tickBriefing(1);
  expect(ui.caption.textContent).toBe('');
  ui.at(0);
  expect(ui.caption.textContent).toBe(BRIEFING_SLIDES[0]!.captions[0]!.text);
});

it.each([
  ['keyboard', printHoldSec / 2],
  ['gamepad', printHoldSec + dissolveSec / 2],
  ['button', handoffSec - roomHoldSec / 2],
] as const)('skips the handoff once via %s', async (input, elapsed) => {
  const ui = mountAfterSuffolk();
  ui.sync();
  await ui.ready('print', 'inah', 'room');
  ui.screens.tickBriefing(durationSec + elapsed);
  expect(ui.screens.piave.scene).toBe('opening');
  if (input === 'keyboard') ui.screens.handleKeyboardConfirm();
  else if (input === 'gamepad') ui.screens.handleGamepadConfirm();
  else ui.click('cutscene-skip');
  expect(ui.screens.piave.scene).toBe(0);
  expect(ui.cut.dataset.picture).toBe('room');
  expect(ui.cut.style.getPropertyValue('--room-opacity')).toBe('');
  expect(ui.caption.textContent).toBe(BRIEFING_SLIDES[0]!.captions[0]!.text);
  ui.play.mock.calls[0]![1]();
  ui.screens.tickBriefing(handoffSec);
  expect(ui.play.mock.calls.map(call => call[0])).toEqual([PIAVE_OPENING.audio, BRIEFING_SLIDES[0]!.audio]);
  expect(ui.screens.piave.scene).toBe(0);
  ui.click('cutscene-skip');
  expect(ui.screens.piave.scene).toBeNull();
});

it('cuts at the midpoint with reduced motion and keeps the same order cue', async () => {
  const media = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
  try {
    const ui = mountAfterSuffolk();
    ui.sync();
    await ui.ready('print', 'inah', 'room');
    ui.screens.tickBriefing(durationSec);
    ui.screens.tickBriefing(printHoldSec + dissolveSec / 2 - 0.001);
    expect(ui.cut.dataset.picture).toBe('print');
    ui.screens.tickBriefing(0.001);
    expect(ui.cut.dataset.picture).toBe('room');
    expect(ui.cut.style.getPropertyValue('--room-opacity')).toBe('1');
    expect(ui.play).toHaveBeenCalledTimes(1);
    ui.screens.tickBriefing(dissolveSec / 2 + roomHoldSec);
    expect(ui.screens.piave.scene).toBe(0);
  } finally {
    media.mockRestore();
  }
});

it('keeps the decoded print and starts orders when the room times out', async () => {
  const ui = mountAfterSuffolk();
  ui.sync();
  await ui.ready('print', 'inah');
  ui.screens.tickBriefing(durationSec + printHoldSec);
  ui.screens.tickBriefing(15);
  expect(ui.cut.dataset.picture).toBe('print');
  expect(ui.image('room').hidden).toBe(true);
  expect(ui.caption.textContent).toBe(BRIEFING_SLIDES[0]!.captions[0]!.text);
});

it('plays Ramos once after Suffolk and once on Continue, then skips the diary on retry', async () => {
  const ui = mount();
  ui.session.newGame('suffolk');
  ui.state.mission.screen = 'debrief';
  ui.sync();
  ui.click('suffolk-continue');
  await ui.ready('print', 'inah');
  ui.at(captionStartSec);
  expect(ui.caption.textContent).toBe(portrait);
  expect(ui.play.mock.calls.map(call => call[0])).toEqual([PIAVE_OPENING.audio]);
  ui.session.returnToMenu();
  ui.sync();
  ui.click('continue');
  await ui.ready('print', 'inah');
  ui.at(beachSec);
  expect(ui.cut.dataset.picture).toBe('inah');
  expect(ui.caption.textContent).toBe(portrait);
  expect(ui.play.mock.calls.map(call => call[0])).toEqual([PIAVE_OPENING.audio, PIAVE_OPENING.audio]);
  expect(ui.screens.piave.prop).toBe(1);
  ui.click('cutscene-skip');
  expect(ui.screens.piave.scene).toBe(0);
  expect(ui.caption.textContent).toBe('');
  await ui.ready('room');
  ui.click('cutscene-skip');
  expect(ui.root.querySelector('[data-role="briefing-pause-hint"]')?.textContent).toContain('Destrua 2 dos 3 pilares e volte à pista.');
  ui.click('replay-briefing');
  expect(ui.screens.piave.scene).toBe(0);
  expect(ui.image('print')).toBeNull();
  ui.click('cutscene-skip');
  ui.click('launch');
  expect(ui.state.mission.screen).toBe('mission');
  ui.session.retryMissionFromDebrief();
  ui.sync();
  expect(ui.screens.piave.scene).toBe(0);
});

it('times all four orders, traces and the example pair to the muted voice clock', async () => {
  const ui = mount();
  ui.sync();
  ui.click('toggle-sound');
  await ui.ready('room');
  const end = () => { ui.play.mock.calls.at(-1)![1](); ui.at(null); };
  end();
  expect(ui.cut.dataset.picture).toBe('room');
  await ui.ready('chart');
  expect(ui.cut.dataset.picture).toBe('chart');
  ui.at(1.56);
  expect(ui.stage.style.getPropertyValue('--trace')).toBe('0.5');
  ui.at(3.12);
  expect(ui.stage.classList.contains('bend')).toBe(true);
  ui.at(8.01);
  expect(ui.stage.style.getPropertyValue('--trace')).toBe('1');
  end();
  expect(ui.stage.classList.contains('crossing')).toBe(true);
  ui.at(2.679);
  expect(ui.stage.classList.contains('pair')).toBe(false);
  ui.at(2.68);
  expect(ui.stage.classList.contains('pair')).toBe(true);
  expect(ui.stage.querySelectorAll('g.pair > circle')).toHaveLength(2);
  expect(ui.caption.textContent).toContain('Dois pilares');
  ui.screens.piave.suspend(true);
  ui.at(6.67);
  expect(ui.stage.classList.contains('pair')).toBe(true);
  ui.screens.piave.suspend(false);
  ui.at(6.67);
  expect(ui.stage.classList.contains('pair')).toBe(false);
  end();
  ui.at(5.67);
  expect(ui.stage.style.getPropertyValue('--trace')).toBe('0');
  ui.at(8.5);
  expect(ui.stage.style.getPropertyValue('--trace')).toBe('1');
  end();
  expect(ui.play.mock.calls.map(call => call[0])).toEqual(BRIEFING_SLIDES.map(s => s.audio));
  expect(ui.cut.querySelector<HTMLButtonElement>('[data-action="piave-pause"]')!.hidden).toBe(true);
  ui.screens.piave.togglePause();
  expect(ui.screens.piave.paused).toBe(false);
  expect(ui.cut.querySelector('.cutscene-pause-hint')?.textContent).toContain('Destrua 2 dos 3 pilares e volte à pista.');
  ui.click('launch');
  expect(ui.screens.piave.scene).toBeNull();
});

it('ignores a late decode, late speech and a paused presentation after restart', async () => {
  const ui = mountAfterSuffolk();
  ui.sync();
  let resolve!: () => void;
  vi.spyOn(ui.image('print'), 'decode').mockReturnValueOnce(new Promise<void>(done => { resolve = done; }));
  await ui.ready('print', 'inah', 'room');
  ui.click('cutscene-skip');
  resolve();
  await Promise.resolve();
  ui.screens.tickBriefing(1);
  expect(ui.cut.dataset.picture).toBe('room');
  const old = ui.play.mock.calls.at(-1)!;
  ui.click('piave-pause');
  ui.session.launchMission();
  ui.sync();
  expect(ui.pause).toHaveBeenLastCalledWith(false);
  expect(ui.screens.piave.scene).toBeNull();
  ui.session.newGame('suffolk');
  ui.state.mission.screen = 'debrief';
  expect(ui.session.completeSuffolkDebrief()).toBe(true);
  ui.sync();
  await ui.ready('print', 'inah');
  old[1]();
  old[2]();
  ui.at(captionStartSec);
  expect(ui.screens.piave.scene).toBe('opening');
  expect(ui.caption.textContent).toBe(portrait);
  ui.session.newGame();
  ui.sync();
  expect(ui.caption.textContent).toBe('');
  expect(ui.cut.dataset.picture).toBeUndefined();
});

function finishFlight(ui: ReturnType<typeof mount>) {
  const { session, state } = ui;
  session.launchMission();
  ui.sync();
  for (const pillar of session.combat.pillars.slice(0, 2)) damagePillar(session.combat, pillar, pillar.maxHealth, 'bomb');
  applyMissionState(state, 'EGRESS');
  session.flow.state = 'EGRESS';
  Object.assign(state.player, { isOnGround: false, takeoffMode: false, speed: 60,
    pos: { x: 80, y: 120, z: MISSION_FLOW_CONFIG.egressExitZ }, rotationDeg: { x: 0, y: 0, z: 0 } });
  session.step(FIXED_DT, createFlightInput());
  ui.sync();
  expect(ui.screens.piave.scene).toBeNull();
  landAtPiave(session);
}

it('restores December with the surviving pilots and score during the closing memory', () => {
  const ui = mount();
  Object.assign(ui.state.mission, {
    score: 9, pilotIndex: 1, deadPilots: ['Ten. Rui Moreira Lima'], pilotsRemaining: 5, pilotsLostThisMission: 1,
  });
  finishFlight(ui);
  ui.sync();
  expect(ui.screens.piave.scene).toBe('return');
  const fresh = createMissionSession(createInitialGameState(), { storage: ui.storage });
  fresh.bootToMenu();
  expect(fresh.continueFromMenu()).toBe(true);
  expect(getChapter(fresh.state)).toBe('segunda');
  expect(fresh.state.mission).toMatchObject({
    screen: 'briefing', score: ui.state.mission.score, pilotIndex: 1,
    deadPilots: ['Ten. Rui Moreira Lima'], pilotsRemaining: 5,
  });
});

it('starts at orders without history and on a saved flight', () => {
  const { session, screens, state } = mount();
  screens.sync(state, null, false, null, null, {});
  expect(screens.piave.scene).toBe(0);
  session.launchMission();
  session.returnToMenu();
  screens.sync(state, null, false, null, null, {});
  expect(session.continueFromMenu()).toBe(true);
  expect(state.mission.pendingCheckpointId).toBe('takeoff');
  screens.sync(state, null, false, null, null, {});
  expect(screens.piave.scene).toBe(0);
});

it.each(['Space', 'Enter', 'NumpadEnter'])('blocks held %s on Continue after closing skip', code => {
  const ui = mount();
  finishFlight(ui);
  ui.sync();
  expect(ui.screens.piave.scene).toBe('return');
  expect(ui.screens.advanceCutscene(true)).toBe(true);
  const button = ui.root.querySelector<HTMLButtonElement>('[data-action="piave-continue"]')!;
  const keydown = (repeat: boolean) => button.dispatchEvent(new KeyboardEvent('keydown', {
    code, key: code === 'Space' ? ' ' : 'Enter', repeat, bubbles: true, cancelable: true,
  }));
  expect(keydown(true)).toBe(false);
  expect(getChapter(ui.state)).toBe('piave');
  expect(keydown(false)).toBe(true);
});

it.each(['replay', 'gym'])('omits December Continue after %s closing', mode => {
  const ui = mount(undefined, mode === 'gym');
  const { session } = ui;
  session.returnToMenu();
  if (mode === 'replay') {
    session.save.unlockNextChapter('prologue');
    session.save.unlockNextChapter('suffolk');
    expect(session.startChapterReplay('piave')).toBe(true);
    finishFlight(ui);
    expect(session.advanceFromPiaveDebrief()).toBe(false);
    expect(session.save.saveFileExists()).toBe(false);
  } else {
    installPiaveGym(session, { onLaunch: () => session.launchMission() }, vi.fn());
    document.querySelector<HTMLButtonElement>('#piave-gym [data-entry="stop"]')!.click();
    document.querySelector('#piave-gym')!.remove();
    document.querySelector('#piave-tools')!.remove();
    for (let t = 0; t < 20 && !session.getDebrief(); t += FIXED_DT) session.step(FIXED_DT, createFlightInput());
  }
  ui.sync();
  expect(ui.screens.piave.scene).toBe('return');
  ui.click('cutscene-skip');
  expect(ui.root.querySelector<HTMLElement>('[data-screen="debrief"]')!.hidden).toBe(false);
  expect(ui.root.querySelector('[data-action="piave-continue"]')).toBeNull();
  expect(getChapter(ui.state)).toBe('piave');
});

it.each(['skip', 'natural'])('saves on live stop and requires a separate Continue after %s', async mode => {
  const ui = mount();
  const { session, state } = ui;
  finishFlight(ui);
  expect(session.save.readStatus().completed).toBe(true);
  ui.sync();
  expect(ui.screens.piave.scene).toBe('return');
  ui.click('toggle-sound');
  await ui.ready('return');
  expect(ui.play.mock.calls.at(-1)![0]).toBe('/audio/piave/ramos-return.mp3');
  expect(ui.caption.textContent).toBe('Subi fazendo a curva.');
  ui.screens.tickBriefing(2.688);
  expect(ui.caption.textContent).toBe('Lá embaixo, vi as explosões.');
  if (mode === 'skip') ui.screens.handleGamepadConfirm();
  else {
    ui.screens.tickBriefing(5.103 - 2.688);
    expect(ui.caption.textContent).toBe('');
    ui.screens.tickBriefing(0.696);
    expect(ui.root.querySelector<HTMLElement>('[data-screen="debrief"]')!.hidden).toBe(true);
    ui.screens.tickBriefing(0.002);
  }
  expect(ui.root.querySelector<HTMLElement>('[data-screen="debrief"]')!.hidden).toBe(false);
  ui.sync();
  expect(getChapter(state)).toBe('piave');
  expect(ui.screens.piave.scene).toBeNull();
  expect(ui.root.querySelector<HTMLElement>('[data-screen="debrief"]')!.hidden).toBe(false);
  ui.click('piave-continue');
  expect(getChapter(state)).toBe('segunda');
});

it('plays the first order as soon as the room loads on direct launch and replay', async () => {
  const ui = mount();
  for (const replay of [false, true]) {
    if (replay) {
      ui.session.returnToMenu();
      ui.sync();
      ui.session.save.unlockNextChapter('prologue');
      ui.session.save.unlockNextChapter('suffolk');
      expect(ui.session.startChapterReplay('piave')).toBe(true);
      ui.play.mockClear();
    }
    ui.sync();
    expect(ui.screens.piave.scene).toBe(0);
    expect(ui.image('print')).toBeNull();
    expect(ui.image('inah')).toBeNull();
    await ui.ready('room');
    expect(ui.cut.dataset.picture).toBe('room');
    expect(ui.play.mock.calls.map(call => call[0])).toEqual([BRIEFING_SLIDES[0]!.audio]);
  }
});

it('keeps captions on failed campaign voice and holds the last decoded picture through a failed chart', async () => {
  const ui = mountAfterSuffolk();
  ui.sync();
  ui.image('inah').dispatchEvent(new Event('error'));
  await ui.ready('print', 'room');
  expect(ui.play.mock.calls[0]![0]).toBe(PIAVE_OPENING.audio);
  ui.play.mock.calls[0]![2]();
  ui.screens.tickBriefing(beachSec);
  expect(ui.caption.textContent).toBe(portrait);
  expect(ui.cut.dataset.picture).toBe('print');
  ui.screens.tickBriefing(durationSec - beachSec - 0.001);
  expect(ui.screens.piave.scene).toBe('opening');
  ui.screens.tickBriefing(0.002);
  expect(ui.screens.piave.scene).toBe('opening');
  ui.screens.tickBriefing(handoffSec);
  expect(ui.cut.dataset.picture).toBe('room');
  expect(ui.play.mock.calls[1]![0]).toBe(BRIEFING_SLIDES[0]!.audio);
  ui.image('chart').dispatchEvent(new Event('error'));
  ui.click('cutscene-next');
  expect(ui.cut.dataset.picture).toBe('room');
  expect(ui.caption.textContent).toBe(BRIEFING_SLIDES[1]!.captions[0]!.text);
  ui.session.returnToMenu();
  ui.sync();
  expect(ui.screens.piave.scene).toBeNull();
  expect(ui.caption.textContent).toBe('');
});

it('stops real SoundEngine narration on skip and falls back to timed orders when playback fails', async () => {
  const media = { currentTime: 0, src: '', muted: false, play: vi.fn().mockResolvedValue(undefined), pause: vi.fn(),
    setAttribute: vi.fn(), onended: null as (() => void) | null };
  vi.stubGlobal('Audio', class { constructor() { return media; } });
  const sound = new SoundEngine();
  try {
    const ui = mountAfterSuffolk(sound);
    ui.sync();
    await ui.ready('print', 'inah', 'room');
    await Promise.resolve();
    expect(media.src).toBe(PIAVE_OPENING.audio);
    ui.click('toggle-sound');
    expect(media.muted).toBe(true);
    media.currentTime = beachSec;
    ui.screens.tickBriefing(0);
    expect(ui.caption.textContent).toBe(portrait);
    expect(ui.cut.dataset.picture).toBe('inah');
    ui.click('toggle-sound');
    expect(media.muted).toBe(false);
    expect(ui.screens.piave.prop).toBe(1);
    const late = media.onended!;
    ui.click('piave-pause');
    expect(sound.isPaused).toBe(true);
    ui.click('piave-pause');
    expect(sound.isPaused).toBe(false);
    media.play.mockRejectedValueOnce(new Error('blocked'));
    ui.click('cutscene-skip');
    await Promise.resolve();
    late();
    ui.screens.tickBriefing(0.5);
    expect(media.pause).toHaveBeenCalled();
    expect(media.src).toBe(BRIEFING_SLIDES[0]!.audio);
    expect(ui.stage.style.backgroundImage).toContain('02-inah.webp');
    expect(ui.stage.style.backgroundPosition).toBe('');
    expect(ui.stage.style.backgroundSize).toBe('');
    expect(ui.caption.textContent).toContain('Pilotos');
    expect(sound.getVoiceoverTimeSec()).toBeNull();
    ui.click('cutscene-skip');
    expect(ui.screens.piave.scene).toBeNull();
  } finally {
    sound.stopVoiceover();
    vi.unstubAllGlobals();
  }
});

function createMockWebAudio(durationSec: number) {
  const sources: Array<{
    buffer: { duration: number } | null;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    connect: ReturnType<typeof vi.fn>;
    onended: (() => void) | null;
  }> = [];
  const gains: Array<{ gain: { value: number; setTargetAtTime: ReturnType<typeof vi.fn> }; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = [];
  const master = {
    gain: { value: 0.6, setTargetAtTime: vi.fn((v: number) => { master.gain.value = v; }) },
    connect: vi.fn(),
    disconnect: vi.fn(),
  };
  const ctx = {
    state: 'running' as AudioContextState,
    currentTime: 10,
    createBufferSource: vi.fn(() => {
      const src = {
        buffer: null as { duration: number } | null,
        start: vi.fn(),
        stop: vi.fn(),
        disconnect: vi.fn(),
        connect: vi.fn(),
        onended: null as (() => void) | null,
      };
      sources.push(src);
      return src;
    }),
    createGain: vi.fn(() => {
      const node = {
        gain: { value: 1, setTargetAtTime: vi.fn((v: number) => { node.gain.value = v; }) },
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      gains.push(node);
      return node;
    }),
    decodeAudioData: vi.fn(async () => ({ duration: durationSec })),
    suspend: vi.fn(async () => { ctx.state = 'suspended'; }),
    resume: vi.fn(async () => { ctx.state = 'running'; }),
  };
  return { ctx, master, sources, gains };
}

it('plays Ramos return voice via unlocked WebAudio even when HTMLAudioElement autoplay rejects, syncs captions, pause, mute and debrief', async () => {
  const { ctx, master, sources, gains } = createMockWebAudio(PIAVE_CLOSING.durationSec);
  const htmlPlay = vi.fn().mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
  const audioCtor = vi.fn();
  vi.stubGlobal('Audio', class {
    src = '';
    preload = '';
    muted = false;
    volume = 1;
    currentTime = 0;
    play = htmlPlay;
    pause = vi.fn();
    setAttribute = vi.fn();
    getAttribute(name: string) { return name === 'src' ? this.src : null; }
    constructor() { audioCtor(); }
  });
  const fetchMock = vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(16) }));
  vi.stubGlobal('fetch', fetchMock);
  const sound = new SoundEngine();
  Object.assign(sound, { ctx, output: master, master });
  const voiceBuffers = (sound as unknown as { voiceBuffers: Map<string, unknown> }).voiceBuffers;
  try {
    const ui = mount(sound, false, true);
    // Simulate RETURN_TO_BASE preload before touchdown; PiavePresentation.start('return') must reuse it.
    sound.preloadVoiceover(PIAVE_CLOSING.audio);
    await vi.waitFor(() => expect(ctx.decodeAudioData).toHaveBeenCalledOnce());
    finishFlight(ui);
    ui.sync();
    expect(ui.screens.piave.scene).toBe('return');
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith(PIAVE_CLOSING.audio, undefined);
    expect(audioCtor).not.toHaveBeenCalled();
    await ui.ready('return');
    expect(htmlPlay).not.toHaveBeenCalled();
    expect(audioCtor).not.toHaveBeenCalled();
    expect(sources).toHaveLength(1);
    expect(sources[0]!.start).toHaveBeenCalledWith(10, 0);
    expect(gains[0]!.gain.value).toBeCloseTo(0.96 / 0.6, 5);
    expect(sound.isVoiceoverBlocked).toBe(false);
    expect(ui.cut.querySelector<HTMLButtonElement>('[data-role="cutscene-audio-prompt"]')!.hidden).toBe(true);
    expect(ui.caption.textContent).toBe('Subi fazendo a curva.');

    ctx.currentTime = 10 + PIAVE_CLOSING.secondCaptionSec - 0.01;
    ui.screens.tickBriefing(0.016);
    expect(ui.caption.textContent).toBe('Subi fazendo a curva.');

    ctx.currentTime = 10 + PIAVE_CLOSING.secondCaptionSec;
    ui.screens.tickBriefing(0.016);
    expect(ui.caption.textContent).toBe('Lá embaixo, vi as explosões.');

    ui.click('piave-pause');
    expect(sound.isPaused).toBe(true);
    expect(sources[0]!.stop).toHaveBeenCalledOnce();
    const pausedOffset = sound.getVoiceoverTimeSec();
    expect(pausedOffset).toBeCloseTo(PIAVE_CLOSING.secondCaptionSec, 5);
    ctx.currentTime = 15;
    ui.screens.tickBriefing(1);
    expect(ui.caption.textContent).toBe('Lá embaixo, vi as explosões.');

    ui.click('piave-pause');
    await vi.waitFor(() => expect(sources).toHaveLength(2));
    expect(sources[1]!.start).toHaveBeenCalledWith(15, pausedOffset);

    ui.click('toggle-sound');
    expect(sound.isMuted).toBe(true);
    expect(master.gain.setTargetAtTime).toHaveBeenCalledWith(0, 15, 0.03);
    ctx.currentTime = 15 + (PIAVE_CLOSING.captionEndSec - PIAVE_CLOSING.secondCaptionSec);
    ui.screens.tickBriefing(0.016);
    expect(ui.caption.textContent).toBe('');
    expect(ui.root.querySelector<HTMLElement>('[data-screen="debrief"]')!.hidden).toBe(true);

    ui.click('toggle-sound');
    expect(sound.isMuted).toBe(false);
    ctx.currentTime = 15 + (PIAVE_CLOSING.durationSec - PIAVE_CLOSING.secondCaptionSec);
    ui.screens.tickBriefing(0.016);
    expect(ui.root.querySelector<HTMLElement>('[data-screen="debrief"]')!.hidden).toBe(true);

    sources[1]!.onended!();
    expect(voiceBuffers.size).toBe(0);
    ui.screens.tickBriefing(0.016);
    expect(ui.screens.piave.scene).toBeNull();
    expect(ui.root.querySelector<HTMLElement>('[data-screen="debrief"]')!.hidden).toBe(false);
    ui.click('piave-continue');
    expect(getChapter(ui.state)).toBe('segunda');
  } finally {
    sound.dispose();
    vi.unstubAllGlobals();
  }
});

it('stops WebAudio Ramos return voice cleanly on skip and keeps debrief navigation working', async () => {
  const { ctx, master, sources } = createMockWebAudio(PIAVE_CLOSING.durationSec);
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(16) })));
  const sound = new SoundEngine();
  Object.assign(sound, { ctx, output: master, master });
  const voiceBuffers = (sound as unknown as { voiceBuffers: Map<string, unknown> }).voiceBuffers;
  try {
    const ui = mount(sound, false, true);
    finishFlight(ui);
    ui.sync();
    await vi.waitFor(() => expect(ctx.decodeAudioData).toHaveBeenCalledOnce());
    await ui.ready('return');
    expect(sources).toHaveLength(1);
    ui.click('cutscene-skip');
    expect(sources[0]!.stop).toHaveBeenCalledOnce();
    expect(sound.getVoiceoverTimeSec()).toBeNull();
    expect(voiceBuffers.size).toBe(0);
    expect(ui.screens.piave.scene).toBeNull();
    expect(ui.root.querySelector<HTMLElement>('[data-screen="debrief"]')!.hidden).toBe(false);
    ui.click('piave-continue');
    expect(getChapter(ui.state)).toBe('segunda');
  } finally {
    sound.dispose();
    vi.unstubAllGlobals();
  }
});

it('reveals audio retry prompt and recovers Ramos return voice when autoplay blocks without unlocked WebAudio', async () => {
  const mediaList: Array<{
    src: string;
    currentTime: number;
    muted: boolean;
    volume: number;
    play: ReturnType<typeof vi.fn>;
    pause: ReturnType<typeof vi.fn>;
    setAttribute: ReturnType<typeof vi.fn>;
    onended: (() => void) | null;
    onerror: (() => void) | null;
  }> = [];
  const playMock = vi.fn()
    .mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'))
    .mockResolvedValue(undefined);
  vi.stubGlobal('Audio', class {
    src = '';
    currentTime = 0;
    muted = false;
    volume = 1;
    play = playMock;
    pause = vi.fn();
    setAttribute = vi.fn();
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() { mediaList.push(this); }
  });
  const sound = new SoundEngine();
  try {
    const ui = mount(sound);
    finishFlight(ui);
    ui.sync();
    await ui.ready('return');
    await Promise.resolve();
    const retryBtn = ui.cut.querySelector<HTMLButtonElement>('[data-role="cutscene-audio-prompt"]')!;
    expect(sound.isVoiceoverBlocked).toBe(true);
    expect(retryBtn.hidden).toBe(false);
    ui.screens.tickBriefing(PIAVE_CLOSING.secondCaptionSec);
    expect(ui.caption.textContent).toBe('Lá embaixo, vi as explosões.');

    retryBtn.click();
    await Promise.resolve();
    expect(playMock).toHaveBeenCalledTimes(2);
    expect(sound.isVoiceoverBlocked).toBe(false);
    expect(retryBtn.hidden).toBe(true);
    mediaList[1]!.currentTime = 0.5;
    ui.screens.tickBriefing(0.016);
    expect(ui.caption.textContent).toBe('Subi fazendo a curva.');
    mediaList[1]!.currentTime = PIAVE_CLOSING.secondCaptionSec;
    ui.screens.tickBriefing(0.016);
    expect(ui.caption.textContent).toBe('Lá embaixo, vi as explosões.');
    mediaList[1]!.onended!();
    ui.screens.tickBriefing(0.016);
    expect(ui.root.querySelector<HTMLElement>('[data-screen="debrief"]')!.hidden).toBe(false);
  } finally {
    sound.stopVoiceover();
    vi.unstubAllGlobals();
  }
});
