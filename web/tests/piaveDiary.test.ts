// @vitest-environment happy-dom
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
import { AppScreens, type ScreenCallbacks } from '../src/ui/screens.ts';
import { landAtPiave } from './piaveLandingFixture.ts';

function mount(sound?: SoundEngine, gym = false) {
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
    stop.mockImplementation(() => sound.stopVoiceover());
  }
  const screens: AppScreens = new AppScreens(root, {
    onLaunch: () => session.launchMission(),
    onRetry: () => session.retryMissionFromDebrief(),
    onPiaveContinue: () => session.advanceFromPiaveDebrief(),
    onPiaveReturnEnd: () => sync(),
    onToggleSound: () => { muted = !muted; },
    onPlayBriefingAudio: play, onGetBriefingAudioTime: () => sound ? sound.getVoiceoverTimeSec() : time,
    onPauseBriefing: pause, onStopBriefingAudio: stop,
    onBackToMenu: vi.fn(), onContinue: vi.fn(), onNewGame: vi.fn(), onQuit: vi.fn(),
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

it('waits for both images and speech, then cuts on casei and leaves the print under late orders', async () => {
  const ui = mount();
  ui.sync();
  ui.click('toggle-sound');
  await ui.ready('print');
  ui.screens.tickBriefing(3);
  expect(ui.play).not.toHaveBeenCalled();
  ui.at('pending');
  await ui.ready('inah');
  expect(ui.play.mock.calls[0]![0]).toBe('/audio/piave/ramos-inah.mp3');
  expect(ui.cut.dataset.picture).toBe('print');
  expect(ui.caption.textContent).toBe('');
  ui.at(0.165);
  expect(ui.caption.getAttribute('aria-label')).toBe('Ramos');
  expect(ui.caption.textContent).toBe('Em 1941, casei com Maria Inah.');
  ui.click('piave-pause');
  ui.at(2.52);
  expect(ui.cut.dataset.picture).toBe('print');
  ui.click('piave-pause');
  expect(ui.pause.mock.calls).toEqual([[true], [false]]);
  ui.at(2.52);
  expect(ui.cut.dataset.picture).toBe('inah');
  ui.at(4.4);
  expect(ui.cut.dataset.picture).toBe('print');
  expect(ui.caption.textContent).toBe('');
  ui.play.mock.calls[0]![1]();
  ui.at(null);
  expect(ui.screens.piave.scene).toBe(0);
  expect(ui.cut.dataset.picture).toBe('print');
  await ui.ready('room');
  expect(ui.caption.textContent).toBe(BRIEFING_SLIDES[0]!.captions[0]!.text);
  expect(ui.caption.getAttribute('aria-label')).toBe('Comandante');
});

it('keeps Suffolk and resumed campaign handoffs quiet and skips the diary on retry', async () => {
  const ui = mount();
  ui.session.newGame('suffolk');
  ui.state.mission.screen = 'debrief';
  expect(ui.session.completeSuffolkDebrief()).toBe(true);
  expect(ui.session.piaveBriefing.intro).toBe('quiet');
  ui.session.returnToMenu();
  expect(ui.session.continueFromMenu()).toBe(true);
  ui.sync();
  await ui.ready('print', 'inah');
  ui.screens.tickBriefing(2.52);
  expect(ui.cut.dataset.picture).toBe('inah');
  expect(ui.caption.textContent).toBe('');
  expect(ui.play).not.toHaveBeenCalled();
  expect(ui.screens.piave.prop).toBe(1);
  ui.click('cutscene-skip');
  expect(ui.screens.piave.scene).toBe(0);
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
  ui.click('cutscene-skip');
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
  const ui = mount();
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
  ui.session.newGame();
  ui.sync();
  await ui.ready('print', 'inah');
  old[1]();
  old[2]();
  ui.at(0.5);
  expect(ui.screens.piave.scene).toBe('direct');
  expect(ui.caption.textContent).toContain('Maria Inah');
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

it('defaults to quiet without history and orders on a saved flight', () => {
  const { session, screens, state } = mount();
  screens.sync(state, null, false, null, null, {});
  expect(screens.piave.scene).toBe('quiet');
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

it('keeps captions on a failed picker voice and holds the last decoded picture through a failed chart', async () => {
  const ui = mount();
  ui.session.returnToMenu();
  ui.session.save.unlockNextChapter('prologue');
  ui.session.save.unlockNextChapter('suffolk');
  expect(ui.session.startChapterReplay('piave')).toBe(true);
  ui.sync();
  ui.image('inah').dispatchEvent(new Event('error'));
  await ui.ready('print', 'room');
  expect(ui.play.mock.calls[0]![0]).toBe('/audio/piave/ramos-inah.mp3');
  ui.play.mock.calls[0]![2]();
  ui.screens.tickBriefing(3);
  expect(ui.caption.textContent).toContain('Maria Inah');
  expect(ui.cut.dataset.picture).toBe('print');
  ui.click('cutscene-skip');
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
  const media = { currentTime: 0, src: '', play: vi.fn().mockResolvedValue(undefined), pause: vi.fn(),
    setAttribute: vi.fn(), onended: null as (() => void) | null };
  vi.stubGlobal('Audio', class { constructor() { return media; } });
  const sound = new SoundEngine();
  try {
    const ui = mount(sound);
    ui.sync();
    await ui.ready('print', 'inah', 'room');
    await Promise.resolve();
    expect(media.src).toBe('/audio/piave/ramos-inah.mp3');
    media.currentTime = 2.6;
    ui.screens.tickBriefing(0);
    expect(ui.caption.textContent).toContain('Maria Inah');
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
    expect(ui.stage.style.backgroundPosition).toBe('50% 25%');
    expect(ui.caption.textContent).toContain('Pilotos');
    expect(sound.getVoiceoverTimeSec()).toBeNull();
    ui.click('cutscene-skip');
    expect(ui.screens.piave.scene).toBeNull();
  } finally {
    sound.stopVoiceover();
    vi.unstubAllGlobals();
  }
});
