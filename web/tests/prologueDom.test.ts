// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installSuzzaraGym } from '../src/debug/suzzaraGym.ts';
import { GamepadUiTracker } from '../src/core/input.ts';
import { ramosCues } from '../src/ui/ramosFilm.ts';
import { createInitialGameState, type GameState } from '../src/core/state.ts';
import { setChapter } from '../src/mission/chapter.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { CUTSCENE_TAIL_SEC, PROLOGUE_BRIEFING_SLIDES, SUZZARA_MAP, SUZZARA_ORDERS } from '../src/ui/briefingScript.ts';
import { AppScreens, type ScreenCallbacks } from '../src/ui/screens.ts';

function makeCallbacks() {
  const played: string[] = [];
  const callbacks: ScreenCallbacks = {
    onContinue: vi.fn(),
    onNewGame: vi.fn(),
    onQuit: vi.fn(),
    onLaunch: vi.fn(),
    onBackToMenu: vi.fn(),
    onRetry: vi.fn(),
    onReorganize: vi.fn(),
    onFarewellBack: vi.fn(),
    onResume: vi.fn(),
    onRestartCheckpoint: vi.fn(),
    onToggleSound: vi.fn(),
    onToggleInvertPitch: vi.fn(),
    onPauseMenu: vi.fn(),
    onRewindCheckpoint: vi.fn(),
    onRestartMission: vi.fn(),
    onToggleInputMode: vi.fn(),
    onPlayBriefingAudio: vi.fn((url: string) => {
      played.push(url);
    }),
    onStopBriefingAudio: vi.fn(),
    onRetryBriefingAudio: vi.fn(),
    onGetBriefingAudioTime: vi.fn(() => null),
    onBriefingSlideChime: vi.fn(),
    onFlashbackComplete: vi.fn(),
  };
  return { callbacks, played };
}

afterEach(() => vi.unstubAllGlobals());

function mockDownload() {
  const fetch = vi.fn(async (_url: string, _options: RequestInit) =>
    new Response('film', { headers: { 'Content-Type': 'video/mp4' } }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

async function playDownload(retry: HTMLButtonElement) {
  retry.click();
  await vi.waitFor(() => expect(retry.textContent).toBe('REPRODUZIR'));
  retry.click();
}

function endFilm(video: HTMLVideoElement, position = 41.121, duration = 41.121) {
  Object.defineProperty(video, 'duration', { value: duration, configurable: true });
  video.currentTime = position;
  video.dispatchEvent(new Event('ended'));
}

function watchFilm(frame: HTMLElement) {
  const video = frame.querySelector('video')!;
  const request = vi.fn((_callback: () => void) => 7);
  const cancel = vi.fn();
  Object.defineProperties(video, {
    paused: { value: false, configurable: true },
    seeking: { value: false, configurable: true },
    requestVideoFrameCallback: { value: request, configurable: true },
    cancelVideoFrameCallback: { value: cancel },
  });
  return { video, request, cancel };
}

function makeRoot(): HTMLElement {
  const root = document.createElement('div');
  document.body.appendChild(root);
  return root;
}

function briefingState(chapter: 'prologue' | 'suffolk' | 'piave'): GameState {
  const state = createInitialGameState();
  state.mission.screen = 'briefing';
  setChapter(state, chapter);
  return state;
}

function flashbackState(): GameState {
  const state = createInitialGameState();
  state.mission.screen = 'mission';
  state.mission.state = 'FLASHBACK_LIFE';
  setChapter(state, 'prologue');
  return state;
}

describe('Sprint 2 UI: chapter briefings (briefingScript -> AppScreens DOM)', () => {
  it('holds pending speech and retries the current plate', () => {
    const root = makeRoot();
    const { callbacks, played } = makeCallbacks();
    let time: number | null | 'pending' = 'pending';
    callbacks.onGetBriefingAudioTime = () => time;
    callbacks.onRetryBriefingAudio = vi.fn(playing => { time = 0; playing(); });
    const screens = new AppScreens(root, callbacks);
    screens.sync(briefingState('prologue'), null);
    const prefix = 'cutscene';
    const prompt = root.querySelector<HTMLButtonElement>(`[data-role="${prefix}-audio-prompt"]`)!;
    const caption = root.querySelector(`[data-role="${prefix}-caption"]`)!;
    const first = PROLOGUE_BRIEFING_SLIDES[0]!.captions[0]!.text;
    expect(caption.textContent).toBe('');
    screens.tickBriefing(12);
    expect(played).toHaveLength(1);
    expect(caption.textContent).toBe('');
    time = null;
    vi.mocked(callbacks.onPlayBriefingAudio!).mock.calls[0]![2]();
    expect(prompt.hidden).toBe(false);
    screens.tickBriefing(1.2);
    prompt.click();
    screens.tickBriefing(0);
    expect(callbacks.onRetryBriefingAudio).toHaveBeenCalledOnce();
    expect(prompt.hidden).toBe(true);
    expect(caption.textContent).toBe(first);
    expect(callbacks.onLaunch).not.toHaveBeenCalled();
    root.remove();
  });

  it('selects narration retry with Up and keeps A and B available', () => {
    const root = makeRoot();
    const { callbacks, played } = makeCallbacks();
    let time: number | null = null;
    callbacks.onGetBriefingAudioTime = () => time;
    callbacks.onRetryBriefingAudio = vi.fn(playing => { time = 0; playing(); });
    const screens = new AppScreens(root, callbacks);
    screens.sync(briefingState('prologue'), null);
    screens.handleGamepadConfirm();
    const prefix = 'cutscene';
    const prompt = root.querySelector<HTMLButtonElement>(`[data-role="${prefix}-audio-prompt"]`)!;
    const caption = root.querySelector(`[data-role="${prefix}-caption"]`)!;
    const first = caption.textContent;
    const line = played.at(-1);
    vi.mocked(callbacks.onPlayBriefingAudio!).mock.calls.at(-1)![2]();
    screens.tickBriefing(3.2);
    screens.handleGamepadNav(-1);
    expect(prompt.classList.contains('is-gamepad-focus')).toBe(true);
    screens.handleGamepadConfirm();
    screens.tickBriefing(0);
    expect(callbacks.onRetryBriefingAudio).toHaveBeenCalledOnce();
    expect(played.at(-1)).toBe(line);
    expect(caption.textContent).toBe(first);
    expect(prompt.hidden).toBe(true);
    screens.handleGamepadConfirm();
    expect(root.querySelector('[data-role="briefing-cutscene"]')?.getAttribute('data-slide')).toBe('2');
    screens.handleGamepadCancel();
    expect(root.querySelector<HTMLElement>('[data-role="briefing-card"]')!.hidden).toBe(false);
    root.remove();
  });

  it.each(['prologue', 'segunda'] as const)('shows %s recovery before Skip and clears it on reselection', chapter => {
    const root = makeRoot();
    const { callbacks } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = briefingState('prologue');
    setChapter(state, chapter);
    const sync = (worldPreparation?: 'loading' | 'failed') =>
      screens.sync(state, null, false, null, null, { worldPreparation });
    sync('loading');
    expect(screens.isCutsceneActive()).toBe(true);
    const card = root.querySelector<HTMLElement>('[data-role="briefing-card"]')!;
    const status = card.querySelector<HTMLElement>('[data-role="segunda-launch-status"]')!;
    const launch = card.querySelector<HTMLButtonElement>('[data-action="launch"]')!;
    const replay = card.querySelector<HTMLButtonElement>('[data-action="replay-briefing"]')!;
    expect(status.closest('.illustrated-card-copy')).toBeNull();
    const stops = vi.mocked(callbacks.onStopBriefingAudio!).mock.calls.length;
    sync('failed');
    sync('failed');
    expect(callbacks.onStopBriefingAudio).toHaveBeenCalledTimes(stops + 1);
    expect(screens.isCutsceneActive()).toBe(false);
    expect(status.closest('[hidden]')).toBeNull();
    expect(status.textContent).toContain('Volte ao menu');
    expect(launch.disabled).toBe(true);
    expect(replay.disabled).toBe(true);
    card.querySelector<HTMLButtonElement>('[data-action="back"]')!.click();
    expect(callbacks.onBackToMenu).toHaveBeenCalledOnce();
    state.mission.screen = 'menu';
    sync();
    state.mission.screen = 'briefing';
    sync('loading');
    expect(screens.isCutsceneActive()).toBe(true);
    expect(status.textContent).toContain('Preparando');
    expect(launch.textContent).toBe('PREPARANDO…');
    expect(launch.disabled).toBe(true);
    expect(replay.disabled).toBe(false);
    sync();
    expect(status.hidden).toBe(true);
    expect(launch.textContent).toBe('INICIAR VOO');
    expect(launch.disabled).toBe(false);
    expect(callbacks.onLaunch).not.toHaveBeenCalled();
    root.remove();
  });

  it.each(['prologue', 'segunda'] as const)('keeps %s preparation independent of plates, skip and defense loading', chapter => {
    const root = makeRoot();
    const { callbacks } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = briefingState('prologue');
    setChapter(state, chapter);
    const sync = (worldPreparation?: 'loading' | 'failed', segundaLaunchStatus: 'loading' | 'failed' | 'ready' = 'ready') =>
      screens.sync(state, null, false, null, null, { worldPreparation, segundaLaunchStatus });
    sync('loading');
    root.querySelector('.cutscene-plate.is-active')!.dispatchEvent(new Event('error'));
    screens.skipCutscene();
    if (chapter === 'segunda') screens.skipCutscene();
    const card = root.querySelector<HTMLElement>('[data-role="briefing-card"]')!;
    const launch = card.querySelector<HTMLButtonElement>('[data-action="launch"]')!;
    expect(card.hidden).toBe(false);
    expect(launch.disabled).toBe(true);
    expect(card.textContent).toContain('Preparando o cenário');
    const stops = vi.mocked(callbacks.onStopBriefingAudio!).mock.calls.length;
    launch.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(callbacks.onStopBriefingAudio).toHaveBeenCalledTimes(stops);
    sync('failed');
    expect(launch.disabled).toBe(true);
    expect(card.textContent).toContain('Volte ao menu');
    expect(card.querySelector<HTMLButtonElement>('[data-action="back"]')!.disabled).toBe(false);
    if (chapter === 'segunda') {
      sync(undefined, 'loading');
      expect(launch.disabled).toBe(true);
      sync(undefined, 'failed');
      expect(launch.disabled).toBe(true);
      expect(card.textContent).toContain('Verifique a conexão');
      expect(card.querySelector<HTMLButtonElement>('[data-action="retry-assets"]')?.disabled).toBe(false);
    }
    sync();
    expect(callbacks.onLaunch).not.toHaveBeenCalled();
    expect(launch.disabled).toBe(false);
    launch.click();
    expect(callbacks.onLaunch).toHaveBeenCalledOnce();
    root.remove();
  });

  it.each(['prologue', 'segunda'] as const)('ignores a press that started before %s was ready', chapter => {
    const root = makeRoot();
    const { callbacks } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = briefingState('prologue');
    setChapter(state, chapter);
    screens.sync(state, null, false, null, null, { worldPreparation: 'loading' });
    screens.skipCutscene();
    if (chapter === 'segunda') screens.skipCutscene();
    const launch = root.querySelector<HTMLButtonElement>('[data-role="briefing-card"] [data-action="launch"]')!;
    const press = () => launch.dispatchEvent(new PointerEvent('pointerdown', { isPrimary: true, bubbles: true }));
    const release = () => launch.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true }));
    expect(launch.disabled).toBe(true);
    press();
    screens.sync(state, null, false, null, null);
    expect(launch.disabled).toBe(false);
    release();
    expect(callbacks.onLaunch).not.toHaveBeenCalled();
    press();
    release();
    expect(callbacks.onLaunch).toHaveBeenCalledOnce();
    root.remove();
  });

  it('plays Pisa and Ruth, then waits for a fresh launch after both spoken orders', () => {
    const root = makeRoot();
    const { callbacks, played } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = briefingState('prologue');
    screens.sync(state, null, false, null, null);

    const briefingEl = root.querySelector<HTMLElement>('[data-screen="briefing"]')!;
    expect(briefingEl.classList.contains('is-visible')).toBe(true);
    expect(briefingEl.querySelector('[data-role="cutscene-eyebrow"]')!.textContent).toBe(
      'PRÓLOGO · ROBERTO PESSOA RAMOS',
    );
    expect(briefingEl.querySelectorAll('.cutscene-dot')).toHaveLength(PROLOGUE_BRIEFING_SLIDES.length);
    expect(briefingEl.querySelector('[data-role="cutscene-eyebrow"]')!.previousElementSibling?.getAttribute('src')).toContain(
      '/emblems/flag_brazil_1944.png',
    );
    const activePlate = () =>
      briefingEl.querySelector<HTMLImageElement>('.cutscene-plate.is-active')!;
    expect(activePlate().src).toContain(PROLOGUE_BRIEFING_SLIDES[0]!.image);
    expect(played[played.length - 1]).toMatch(/\/audio\/suzzara\/intro_01\.mp3$/);
    expect(briefingEl.querySelector('[data-role="cutscene-caption"]')!.textContent?.length).toBeGreaterThan(0);

    // Sound toggle follows the real click -> callback path.
    briefingEl.querySelector<HTMLButtonElement>('[data-role="cutscene-sound"]')!.click();
    expect(callbacks.onToggleSound).toHaveBeenCalledTimes(1);
    screens.sync(state, null, true, null, null);
    expect(briefingEl.querySelector('[data-role="cutscene-sound"]')!.textContent).toBe('SOM: MUDO');

    let elapsed = 0;
    for (const slide of PROLOGUE_BRIEFING_SLIDES.slice(0, 2)) {
      expect(activePlate().src).toContain(slide.image);
      expect(played.at(-1)).toContain(slide.audio);
      const video = briefingEl.querySelector('video')!;
      let local = 0;
      for (const cue of slide.captions) {
        video.currentTime = cue.startSec;
        screens.tickBriefing(cue.startSec - local);
        local = cue.startSec;
        expect(briefingEl.querySelector('[data-role="cutscene-caption"]')!.textContent).toBe(cue.text);
      }
      video.currentTime = slide.durationSec;
      screens.tickBriefing(slide.durationSec - local);
      elapsed += slide.durationSec;
    }
    expect(elapsed).toBeCloseTo(9.22);
    expect(briefingEl.querySelector('[data-role="cutscene-caption"]')!.textContent).toBe('');
    screens.tickBriefing(CUTSCENE_TAIL_SEC);
    const map = activePlate();
    const cut = briefingEl.querySelector<HTMLElement>('[data-role="briefing-cutscene"]')!;
    const launchBtn = briefingEl.querySelector<HTMLButtonElement>('[data-role="cutscene-launch"]')!;
    expect(map.src).toContain(SUZZARA_MAP.image);
    screens.tickBriefing(8);
    expect(cut.dataset.target).toBe('');
    expect(cut.querySelector('[data-role="cutscene-caption"]')!.textContent).toBe('');
    expect(played).toHaveLength(2);
    map.dispatchEvent(new Event('load'));
    const first = PROLOGUE_BRIEFING_SLIDES[2]!;
    expect(played.at(-1)).toContain(first.audio);
    expect(cut.querySelector('[data-role="cutscene-caption"]')!.textContent).toBe(first.captions[0]!.text);
    expect(cut.dataset.target).toBe('yard');
    screens.tickBriefing(first.captions[1]!.startSec);
    expect(cut.dataset.target).toBe('guns');
    screens.tickBriefing(first.captions[2]!.startSec - first.captions[1]!.startSec);
    expect(cut.dataset.target).toBe('trucks');
    screens.tickBriefing(first.durationSec - first.captions[2]!.startSec);
    expect(activePlate()).toBe(map);
    expect(cut.dataset.target).toBe('roof');
    expect(played.at(-1)).toContain(PROLOGUE_BRIEFING_SLIDES[3]!.audio);
    expect(launchBtn.hidden).toBe(true);
    screens.advanceCutscene(true);
    expect(launchBtn.hidden).toBe(true);
    screens.tickBriefing(PROLOGUE_BRIEFING_SLIDES[3]!.durationSec);
    expect(launchBtn.hidden).toBe(false);
    screens.sync(state, null, false, null, null, { worldPreparation: 'loading' });
    const stops = vi.mocked(callbacks.onStopBriefingAudio!).mock.calls.length;
    screens.advanceCutscene(true);
    expect(callbacks.onStopBriefingAudio).toHaveBeenCalledTimes(stops);
    screens.sync(state, null, false, null, null);
    expect(callbacks.onLaunch).not.toHaveBeenCalled();
    launchBtn.click();
    expect(callbacks.onStopBriefingAudio).toHaveBeenCalled();
    expect(callbacks.onLaunch).toHaveBeenCalledTimes(1);
    root.remove();
  });

  it('tracks the commander through retry and waits for both media ends before launch', () => {
    const root = makeRoot();
    const { callbacks, played } = makeCallbacks();
    let time: number | 'pending' | null = 'pending';
    callbacks.onGetBriefingAudioTime = () => time;
    callbacks.onRetryBriefingAudio = playing => { time = 0; playing(); };
    const screens = new AppScreens(root, callbacks);
    screens.sync(briefingState('prologue'), null);
    screens.showBriefingSlide(1);
    const cut = root.querySelector<HTMLElement>('[data-role="briefing-cutscene"]')!;
    const caption = cut.querySelector('[data-role="cutscene-caption"]')!;
    const launch = cut.querySelector<HTMLButtonElement>('[data-role="cutscene-launch"]')!;
    const current = () => vi.mocked(callbacks.onPlayBriefingAudio!).mock.calls.at(-1)!;
    time = null;
    current()[1]();
    expect(caption.textContent).toBe('');
    screens.tickBriefing(CUTSCENE_TAIL_SEC / 2);
    expect(cut.dataset.slide).toBe('1');
    screens.tickBriefing(CUTSCENE_TAIL_SEC / 2);
    cut.querySelector('.cutscene-plate.is-active')!.dispatchEvent(new Event('load'));
    time = 'pending';
    screens.tickBriefing(20);
    expect(cut.dataset.target).toBe('yard');
    expect(caption.textContent).toBe('');
    const key = cut.querySelector('.cutscene-tactical-key')!;
    expect(key.textContent).toContain('2 canhões na entrada do pátio');
    expect(key.textContent).toContain('2 dos 3 caminhões');
    current()[2]();
    time = null;
    screens.tickBriefing(7);
    expect(cut.dataset.target).toBe('trucks');
    cut.querySelector<HTMLButtonElement>('[data-role="cutscene-audio-prompt"]')!.click();
    screens.tickBriefing(0);
    expect(cut.dataset.target).toBe('yard');
    time = 3.867;
    screens.tickBriefing(20);
    expect(cut.dataset.target).toBe('guns');
    time = 6.12;
    screens.tickBriefing(0);
    expect(cut.dataset.target).toBe('trucks');
    time = null;
    current()[1]();
    screens.tickBriefing(0);
    expect(played.at(-1)).toContain(PROLOGUE_BRIEFING_SLIDES[3]!.audio);
    expect(cut.dataset.target).toBe('roof');
    expect(key.textContent).toContain('Mire no centro do telhado, acima da entrada escura.');
    current()[2]();
    screens.tickBriefing(PROLOGUE_BRIEFING_SLIDES[3]!.durationSec);
    expect(launch.hidden).toBe(false);
    cut.querySelector<HTMLButtonElement>('[data-role="cutscene-audio-prompt"]')!.click();
    screens.tickBriefing(0);
    expect(launch.hidden).toBe(true);
    time = 4.8;
    screens.tickBriefing(20);
    expect(caption.textContent).toBe('Senta a Pua!');
    expect(launch.hidden).toBe(true);
    current()[1]();
    expect(launch.hidden).toBe(false);
    expect(callbacks.onLaunch).not.toHaveBeenCalled();
    root.remove();
  });

  it.each(['timed', 'skip', 'timeout'])('keeps written orders and launch after a failed map on %s route', route => {
    const root = makeRoot();
    const { callbacks } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    screens.sync(briefingState('prologue'), null);
    screens.showBriefingSlide(2);
    const cut = root.querySelector<HTMLElement>('[data-role="briefing-cutscene"]')!;
    const plate = cut.querySelector<HTMLImageElement>('.cutscene-plate.is-active')!;
    const card = root.querySelector<HTMLElement>('[data-role="briefing-card"]')!;
    const summary = card.querySelector<HTMLElement>('.suzzara-summary')!;
    if (route === 'skip') {
      const late = plate.onload!;
      screens.handleGamepadCancel();
      late.call(plate, new Event('load'));
      summary.querySelector('img')!.dispatchEvent(new Event('error'));
    } else if (route === 'timeout') screens.tickBriefing(16);
    else plate.dispatchEvent(new Event('error'));
    screens.tickBriefing(12);
    expect(cut.dataset.target).toBe('');
    expect(cut.hidden).toBe(true);
    expect(card.hidden).toBe(false);
    expect(summary.hidden).toBe(true);
    expect(card.querySelector('[data-role="card-lead"]')!.textContent).toBe(SUZZARA_ORDERS.join(' '));
    expect(callbacks.onLaunch).not.toHaveBeenCalled();
    screens.handleGamepadConfirm();
    expect(callbacks.onLaunch).toHaveBeenCalledOnce();
    root.remove();
  });

  it('skip lands on the Prologue briefing card with chapter copy and airborne launch', () => {
    const root = makeRoot();
    const { callbacks } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = briefingState('prologue');
    screens.sync(state, null, false, null, null);

    root.querySelector<HTMLButtonElement>('[data-action="cutscene-skip"]')!.click();
    const card = root.querySelector<HTMLElement>('[data-role="briefing-card"]')!;
    expect(card.hidden).toBe(false);
    expect(root.querySelector<HTMLElement>('[data-role="briefing-cutscene"]')!.hidden).toBe(true);
    expect(root.querySelector('[data-role="card-title"]')!.textContent).toBe('Prólogo: O Depósito de Suzzara');
    expect(root.querySelector('[data-role="card-eyebrow"]')!.textContent).toBe('SUZZARA · 54ª MISSÃO');
    expect(card.querySelector('[data-role="card-lead"]')!.textContent).toBe(SUZZARA_ORDERS.join(' '));
    const summary = card.querySelector<HTMLElement>('.suzzara-summary')!;
    const map = summary.querySelector('img')!;
    expect(map.src).toContain(SUZZARA_MAP.image);
    expect(summary.hidden).toBe(true);
    map.dispatchEvent(new Event('load'));
    expect(summary.hidden).toBe(false);
    expect(card.textContent).not.toMatch(/hangar|explosão|sudeste/i);
    expect(callbacks.onStopBriefingAudio).toHaveBeenCalled();
    expect(callbacks.onLaunch).not.toHaveBeenCalled();
    expect(card.textContent).not.toContain('Joel');
    card.querySelector<HTMLButtonElement>('[data-action="replay-briefing"]')!.click();
    expect(root.querySelector('[data-role="cutscene-caption"]')!.textContent).toBe('Sou Roberto Pessoa Ramos.');
    root.querySelector<HTMLButtonElement>('[data-action="cutscene-skip"]')!.click();

    card.querySelector<HTMLButtonElement>('[data-action="launch"]')!.click();
    expect(callbacks.onLaunch).toHaveBeenCalledTimes(1);
    root.remove();
  });

  it('switches slide sets between prologue, suffolk and the 4-slide Piave briefing', async () => {
    const root = makeRoot();
    const { callbacks, played } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = briefingState('prologue');
    screens.sync(state, null, false, null, null);
    const briefingEl = root.querySelector<HTMLElement>('[data-screen="briefing"]')!;
    expect(briefingEl.querySelector('[data-role="cutscene-eyebrow"]')!.textContent).toContain('PRÓLOGO');

    setChapter(state, 'suffolk');
    screens.sync(state, null, false, null, null);
    expect(briefingEl.querySelector('[data-role="cutscene-eyebrow"]')!.textContent).toBe(
      'TREINAMENTO · SUFFOLK FIELD',
    );
    expect(briefingEl.querySelectorAll('.cutscene-dot')).toHaveLength(3);
    expect(briefingEl.querySelector<HTMLImageElement>('.cutscene-plate.is-active')!.src).toMatch(
      /\/briefing\/suffolk\/briefing\.webp$/,
    );
    briefingEl.querySelector('.cutscene-plate.is-active')!.dispatchEvent(new Event('load'));
    await Promise.resolve();
    expect(played[played.length - 1]).toMatch(/\/audio\/briefing\/suffolk_brief_01\.mp3$/);

    setChapter(state, 'piave');
    screens.sync(state, null, false, null, null);
    expect(briefingEl.querySelector('[data-role="cutscene-eyebrow"]')!.textContent).toBe(
      'PONTE DO PIAVE · MISSÃO FICTÍCIA',
    );
    expect(briefingEl.querySelectorAll('.cutscene-dot')).toHaveLength(4);
    expect(screens.piave.scene).toBe(0);
    const room = briefingEl.querySelector<HTMLImageElement>('[data-frame="room"]')!;
    expect(room.src).toMatch(/\/briefing\/slide_01_briefing_room\.webp$/);
    room.dispatchEvent(new Event('load'));
    await Promise.resolve();
    screens.tickBriefing(0);
    expect(played[played.length - 1]).toMatch(/\/audio\/briefing\/slide_01\.mp3$/);
    // Skipping Piave restores the original ORDEM DE OPERAÇÃO card copy (not the prologue card).
    briefingEl.querySelector<HTMLButtonElement>('[data-action="cutscene-skip"]')!.click();
    expect(root.querySelector('[data-role="card-title"]')!.textContent).toBe('Ponte do Piave');
    expect(root.querySelector('[data-role="card-eyebrow"]')!.textContent).toBe('ORDEM DE OPERAÇÃO · MISSÃO FICTÍCIA');
    expect(root.querySelector('[data-role="card-lead"]')!.textContent).toContain('Vale do Pó');
    expect(root.querySelector('[data-role="card-chips"]')!.textContent).toContain('pilares da ponte');
    root.remove();
  });
});

describe('Sprint 2 UI: flashback cutscene "A Vida Num Instante" (happy-dom)', () => {
  it.each([[0, 0], [4.451, 4.451], [2, 41.121], [41.121, NaN]])('recovers from ended at %s with duration %s', (position, duration) => {
    const root = makeRoot();
    const { callbacks } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    screens.sync(flashbackState(), null, false, null, null, { flashbackActive: true });
    const frame = screens.campaignFrame!;
    endFilm(frame.querySelector('video')!, position, duration);
    screens.tickBriefing(60);
    expect(callbacks.onFlashbackComplete).not.toHaveBeenCalled();
    expect(frame.querySelector<HTMLButtonElement>('[data-action="campaign-retry"]')!.hidden).toBe(false);
    frame.querySelector<HTMLButtonElement>('[data-action="campaign-stills"]')!.click();
    screens.tickBriefing(Math.max(0, 4.601 - position));
    expect(frame.textContent).not.toContain('Saí do outro lado');
    if (position < 4.601) expect(frame.querySelector('[data-role="fb-caption"]')!.textContent).toBe('Nasci em João Pessoa.');
    screens.skipCutscene();
    root.remove();
  });

  it('never ticks or replays the old blast slide during film setup', () => {
    const root = makeRoot();
    const { callbacks, played } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    vi.mocked(callbacks.onStopBriefingAudio!).mockImplementationOnce(() => { throw new Error('interrupted'); });
    expect(() => screens.sync(flashbackState(), null, false, null, null, { flashbackActive: true })).toThrow('interrupted');
    screens.tickBriefing(4.5);
    expect(root.textContent).not.toContain('Saí do outro lado');
    screens.toggleCampaignPause();
    screens.campaignFrame!.querySelector<HTMLButtonElement>('[data-action="campaign-replay"]')!.click();
    screens.advanceFlashback();
    expect(played).toEqual([]);
    expect(callbacks.onFlashbackComplete).not.toHaveBeenCalled();
    root.remove();
  });

  it('offers recovery when play throws during setup', () => {
    const root = makeRoot();
    const { callbacks, played } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementationOnce(() => {
      throw new DOMException('Unsupported', 'NotSupportedError');
    });
    try {
      screens.sync(flashbackState(), null, false, null, null, { flashbackActive: true });
      expect(play).toHaveBeenCalledOnce();
      expect(played).toEqual([]);
      expect(screens.flashbackSlideId).toBe('ramos-v7');
      expect(screens.campaignFrame!.querySelector('video')).toBeNull();
      expect(callbacks.onFlashbackComplete).not.toHaveBeenCalled();
      screens.skipCutscene();
    } finally {
      play.mockRestore();
      root.remove();
    }
  });

  it('plays v7 on the Gym tap, reports the exit and can start again without a save', () => {
    const root = makeRoot();
    const { callbacks } = makeCallbacks();
    const state = createInitialGameState();
    const session = createMissionSession(state);
    session.bootToMenu();
    const screens = new AppScreens(root, callbacks);
    let muted = true;
    const snap = () => screens.sync(state, null, muted, null, null, { flashbackActive: session.isFlashbackActive() });
    callbacks.onLaunch = () => session.launchMission();
    callbacks.onFlashbackComplete = () => { session.returnToMenu(); snap(); };
    const gym = installSuzzaraGym(session, callbacks, vi.fn(), snap, () => { muted = false; });
    const button = document.querySelector<HTMLButtonElement>('#suzzara-gym [data-entry="film"]')!;
    const result = document.querySelector('#suzzara-gym output')!;
    button.click();
    const { video, request } = watchFilm(screens.campaignFrame!);
    expect(video.src).toContain('ramos-v7-mobile.mp4');
    expect(video.muted).toBe(false);
    expect(state.mission.campaignStarted).toBe(false);
    video.currentTime = 3;
    screens.tickBriefing(0.1);
    request.mock.calls[0]![0]();
    screens.campaignFrame!.querySelector<HTMLButtonElement>('[data-action="flashback-skip"]')!.click();
    expect(gym.choosing()).toBe(true);
    expect(result.textContent).toContain('Pular em 3,00 s');
    expect(result.textContent).toContain('Quadros confirmados: 1');
    expect(result.textContent).toContain('voz não verificada');
    button.click();
    endFilm(screens.campaignFrame!.querySelector('video')!);
    expect(gym.choosing()).toBe(true);
    expect(result.textContent).toContain('Fim do vídeo em 41,12 s');
    expect(result.textContent).not.toContain('Pular');
    document.querySelector('#suzzara-gym')!.remove();
    document.querySelector('#suzzara-tools')!.remove();
    root.remove();
  });

  it('holds Suffolk through the silent tail until ended without a second voice', () => {
    const root = makeRoot();
    const { callbacks, played } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    expect(root.querySelector('.ramos-stage')).toBeNull();
    screens.sync(flashbackState(), null, false, null, null, { flashbackActive: true });
    const video = root.querySelector<HTMLVideoElement>('.ramos-stage video')!;
    const caption = root.querySelector('[data-role="fb-caption"]')!;
    const title = root.querySelector<HTMLImageElement>('.ramos-picture img:last-of-type')!;
    const at = (time: number) => {
      video.currentTime = time;
      screens.tickBriefing(0.016);
      return caption.textContent;
    };
    expect(video.src).toContain('/suzzara/ramos-v7-mobile.mp4');
    expect(screens.flashbackSlideId).toBe('ramos-v7');
    expect(ramosCues).toHaveLength(12);
    for (const cue of ramosCues) {
      expect(at(cue.startSec)).toBe(cue.text);
      expect(at(cue.endSec - 0.001)).toBe(cue.text);
    }
    expect(at(4.451)).toBe('');
    expect(at(4.601)).toBe('Nasci em João Pessoa.');
    expect(at(6.673)).toContain('no Rio');
    expect(title.alt).toBe('Rio de Janeiro');
    at(32.491);
    expect(title.alt).toContain('Natal → Miami → Nova Iorque → Suffolk Field, Long Island');
    expect(at(37.996)).toContain('P-47');
    expect(title.alt).toContain('Agosto de 1944');
    expect(at(40.971)).toBe('');
    expect(at(41.120)).toBe('');
    expect(at(41.121)).toBe('');
    expect(title.alt).toContain('Suffolk');
    expect(played).toEqual([]);
    expect(callbacks.onFlashbackComplete).not.toHaveBeenCalled();
    endFilm(video);
    video.dispatchEvent(new Event('ended'));
    expect(callbacks.onFlashbackComplete).toHaveBeenCalledOnce();
    expect(video.hasAttribute('src')).toBe(false);
    root.remove();
  });

  it('recovers current MP4 after access and content failures without accepting stale events', async () => {
    const download = mockDownload()
      .mockResolvedValueOnce(new Response('', { status: 403 }))
      .mockResolvedValueOnce(new Response('login', { headers: { 'Content-Type': 'text/html' } }));
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const root = makeRoot();
    try {
      const { callbacks } = makeCallbacks();
      const screens = new AppScreens(root, callbacks);
      screens.sync(flashbackState(), null, false, null, null, { flashbackActive: true });
      const frame = screens.campaignFrame!;
      const video = frame.querySelector('video')!;
      const late = video.onerror!;
      const retry = frame.querySelector<HTMLButtonElement>('[data-action="campaign-retry"]')!;
      const status = frame.querySelector('.campaign-failure')!;
      expect(download).not.toHaveBeenCalled();
      video.dispatchEvent(new Event('error'));
      for (const reason of ['Acesso negado', 'Vídeo inválido']) {
        retry.click();
        await vi.waitFor(() => expect(status.textContent).toContain(reason));
        expect(frame.querySelector('video')).toBeNull();
      }
      await playDownload(retry);
      expect(download).toHaveBeenCalledTimes(3);
      expect(download).toHaveBeenCalledWith('/briefing/suzzara/ramos-v7-mobile.mp4', expect.objectContaining({
        credentials: 'same-origin', mode: 'same-origin', cache: 'reload',
      }));
      const fresh = frame.querySelector('video')!;
      const url = fresh.src;
      expect(url).toMatch(/^blob:/);
      late.call(video, new Event('error'));
      expect(frame.querySelector('video')).toBe(fresh);
      Object.defineProperty(fresh, 'error', { value: { code: 3 } });
      fresh.dispatchEvent(new Event('error'));
      expect(status.textContent).toContain('decodificar');
      expect(revoke).toHaveBeenCalledWith(url);
      screens.tickBriefing(60);
      expect(download).toHaveBeenCalledTimes(3);
      expect(callbacks.onFlashbackComplete).not.toHaveBeenCalled();
      screens.skipCutscene();
    } finally {
      revoke.mockRestore();
      root.remove();
    }
  });

  it.each(['before', 'during', 'ready'])('keeps film recovery after Photos (%s download)', async phase => {
    const download = mockDownload();
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async function (this: HTMLMediaElement) {
      if (!this.src.startsWith('blob:')) throw new DOMException('Unavailable', 'NotSupportedError');
    });
    const root = makeRoot();
    const screens = new AppScreens(root, makeCallbacks().callbacks);
    try {
      screens.sync(flashbackState(), null, false, null, null, { flashbackActive: true });
      const frame = screens.campaignFrame!;
      const retry = frame.querySelector<HTMLButtonElement>('[data-action="campaign-retry"]')!;
      await vi.waitFor(() => expect(retry.hidden).toBe(false));
      if (phase !== 'before') retry.click();
      if (phase === 'ready') await vi.waitFor(() => expect(retry.textContent).toBe('REPRODUZIR'));
      frame.querySelector<HTMLButtonElement>('[data-action="campaign-stills"]')!.click();
      frame.querySelector<HTMLButtonElement>('[data-action="flashback-next"]')!.click();
      if (phase === 'ready') retry.click();
      else await playDownload(retry);
      expect(download).toHaveBeenCalledTimes(phase === 'during' ? 2 : 1);
      const video = frame.querySelector('video')!;
      expect(video.src).toMatch(/^blob:/);
      expect(video.currentTime).toBeCloseTo(4.601, 3);
      expect(play).toHaveBeenCalledTimes(2);
    } finally {
      screens.skipCutscene();
      play.mockRestore();
      root.remove();
    }
  });

  it.each(['skip', 'stills'])('cancels a pending film download on %s', async action => {
    const download = mockDownload();
    const root = makeRoot();
    const screens = new AppScreens(root, makeCallbacks().callbacks);
    screens.sync(flashbackState(), null, false, null, null, { flashbackActive: true });
    const frame = screens.campaignFrame!;
    frame.querySelector('video')!.dispatchEvent(new Event('error'));
    const retry = frame.querySelector<HTMLButtonElement>('[data-action="campaign-retry"]')!;
    retry.click();
    retry.click();
    expect(download).toHaveBeenCalledOnce();
    if (action === 'skip') screens.skipCutscene();
    else frame.querySelector<HTMLButtonElement>('[data-action="campaign-stills"]')!.click();
    expect(download.mock.calls[0]![1].signal?.aborted).toBe(true);
    await Promise.resolve();
    expect(frame.querySelector('video')).toBeNull();
    expect(retry.textContent).toBe('TENTAR NOVAMENTE');
    root.remove();
  });

  it('offers the browser after two blocked plays without downloading or opening automatically', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const download = mockDownload();
    const root = makeRoot();
    const screens = new AppScreens(root, makeCallbacks().callbacks);
    try {
      screens.sync(flashbackState(), null, false, null, null, { flashbackActive: true });
      const frame = screens.campaignFrame!;
      const retry = frame.querySelector<HTMLButtonElement>('[data-action="campaign-retry"]')!;
      const browser = frame.querySelector<HTMLButtonElement>('[data-action="campaign-browser"]')!;
      await vi.waitFor(() => expect(retry.hidden).toBe(false));
      expect(browser.hidden).toBe(true);
      retry.click();
      expect(play).toHaveBeenCalledTimes(2);
      expect(frame.querySelector('video')!.muted).toBe(false);
      await vi.waitFor(() => expect(browser.hidden).toBe(false));
      expect(retry.hidden).toBe(true);
      expect(download).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
      browser.click();
      expect(open).toHaveBeenCalledWith('/briefing/suzzara/ramos-v7-mobile.mp4#t=0', '_blank', 'noopener');
    } finally {
      screens.skipCutscene();
      open.mockRestore();
      play.mockRestore();
      root.remove();
    }
  });

  it('retries blocked playback on tap, then holds the game when the downloaded passage fails', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError')).mockResolvedValue();
    const download = mockDownload();
    const root = makeRoot();
    try {
      const { callbacks, played } = makeCallbacks();
      const screens = new AppScreens(root, callbacks);
      screens.sync(flashbackState(), null, false, null, null, { flashbackActive: true });
      const frame = screens.campaignFrame!;
      const retry = frame.querySelector<HTMLButtonElement>('[data-action="campaign-retry"]')!;
      await vi.waitFor(() => expect(retry.hidden).toBe(false));
      screens.tickBriefing(60);
      expect(callbacks.onFlashbackComplete).not.toHaveBeenCalled();
      expect(play).toHaveBeenCalledOnce();
      screens.handleGamepadNav(-1);
      screens.handleGamepadConfirm();
      const video = frame.querySelector('video')!;
      expect(download).not.toHaveBeenCalled();
      expect(video.muted).toBe(false);
      expect(video.playsInline).toBe(true);
      expect(retry.hidden).toBe(true);
      video.currentTime = 12;
      screens.tickBriefing(0.1);
      video.dispatchEvent(new Event('error'));
      await playDownload(retry);
      expect(download).toHaveBeenCalledOnce();
      const fresh = frame.querySelector('video')!;
      expect(fresh).not.toBe(video);
      expect(fresh.currentTime).toBeCloseTo(10.651);
      expect(fresh.muted).toBe(false);
      fresh.currentTime = 12.5;
      screens.tickBriefing(0.1);
      fresh.dispatchEvent(new Event('error'));
      const browser = frame.querySelector<HTMLButtonElement>('[data-action="campaign-browser"]')!;
      expect(retry.hidden).toBe(true);
      expect(browser.hidden).toBe(false);
      expect(open).not.toHaveBeenCalled();
      browser.click();
      expect(open).toHaveBeenCalledWith('/briefing/suzzara/ramos-v7-mobile.mp4#t=12.5', '_blank', 'noopener');
      screens.tickBriefing(60);
      expect(callbacks.onFlashbackComplete).not.toHaveBeenCalled();
      expect(frame.querySelector('video')).toBeNull();
      for (const element of [video, fresh]) expect(element.hasAttribute('src')).toBe(false);
      frame.querySelector<HTMLButtonElement>('[data-action="campaign-replay"]')!.click();
      frame.querySelector<HTMLButtonElement>('[data-action="campaign-stills"]')!.click();
      screens.tickBriefing(1);
      browser.click();
      expect(open).toHaveBeenCalledTimes(2);
      expect(open).toHaveBeenLastCalledWith('/briefing/suzzara/ramos-v7-mobile.mp4#t=11.651', '_blank', 'noopener');
      screens.tickBriefing(60);
      expect(callbacks.onFlashbackComplete).not.toHaveBeenCalled();
      expect(download).toHaveBeenCalledOnce();
      expect(play).toHaveBeenCalledTimes(3);
      expect(played).toEqual([]);
      screens.skipCutscene();
      expect(callbacks.onFlashbackComplete).toHaveBeenCalledOnce();
    } finally {
      open.mockRestore();
      play.mockRestore();
      root.remove();
    }
  });

  it.each(['error', 'stall', 'blocked'])('restarts Livorno with one new narration after %s', async reason => {
    const download = mockDownload();
    const root = makeRoot();
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    try {
      const { callbacks, played } = makeCallbacks();
      const screens = new AppScreens(root, callbacks);
      screens.sync(briefingState('prologue'), null);
      if (reason === 'blocked') play.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));
      screens.showBriefingSlide(1);
      const frame = screens.campaignFrame!;
      const video = frame.querySelector('video')!;
      if (reason === 'error') video.dispatchEvent(new Event('error'));
      if (reason === 'stall') screens.tickBriefing(2);
      const retry = frame.querySelector<HTMLButtonElement>('[data-action="campaign-retry"]')!;
      await vi.waitFor(() => expect(retry.hidden).toBe(false));
      screens.tickBriefing(9);
      expect(frame.dataset.slideId).toBe('intro_05');
      if (reason === 'blocked') retry.click();
      else await playDownload(retry);
      expect(download).toHaveBeenCalledTimes(reason === 'blocked' ? 0 : 1);
      if (reason !== 'blocked') expect(download.mock.calls[0]![0]).toContain('/diary.mp4');
      const fresh = frame.querySelector('video')!;
      expect(fresh).not.toBe(video);
      expect(video.hasAttribute('src')).toBe(false);
      expect(fresh.muted).toBe(true);
      expect(fresh.playsInline).toBe(true);
      expect(played.slice(1)).toEqual([played[1], played[1]]);
      expect(played[1]).toContain('intro_05-ruth.mp3');
      expect(play.mock.instances.at(-1)).toBe(fresh);
      expect(frame.querySelector('.cutscene-caption')!.textContent).toContain('Livorno');
      screens.skipCutscene();
      expect(fresh.hasAttribute('src')).toBe(false);
    } finally {
      play.mockRestore();
      root.remove();
    }
  });

  it.each(['diary', 'film'])('opts into %s motion without changing reduced motion or doubling audio', scene => {
    const root = makeRoot();
    const media = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    try {
      const { callbacks, played } = makeCallbacks();
      const screens = new AppScreens(root, callbacks);
      if (scene === 'film') screens.sync(flashbackState(), null, false, null, null, { flashbackActive: true });
      else {
        screens.sync(briefingState('prologue'), null);
        screens.showBriefingSlide(1);
      }
      const frame = screens.campaignFrame!;
      const before = frame.querySelector('video');
      if (scene === 'film') expect(before?.muted).toBe(false);
      else expect(before).toBeNull();
      const animate = frame.querySelector<HTMLButtonElement>('[data-action="campaign-animate"]')!;
      expect(animate.hidden).toBe(false);
      animate.click();
      expect(animate.hidden).toBe(true);
      const video = frame.querySelector('video')!;
      if (scene === 'film') expect(video).toBe(before);
      Object.defineProperty(video, 'readyState', { value: 2 });
      screens.tickBriefing(0.1);
      expect(video.classList.contains('is-ready')).toBe(true);
      expect(played).toHaveLength(scene === 'film' ? 0 : 3);
      screens.skipCutscene();
      expect(video.hasAttribute('src')).toBe(false);
    } finally {
      media.mockRestore();
      root.remove();
    }
  });

  it('holds the taxi still in reduced motion and retries the final passage from the map', async () => {
    const download = mockDownload();
    const root = makeRoot();
    const media = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    try {
      const { callbacks } = makeCallbacks();
      const screens = new AppScreens(root, callbacks);
      screens.sync(flashbackState(), null, false, null, null, { flashbackActive: true });
      const frame = screens.campaignFrame!;
      const video = frame.querySelector('video')!;
      video.currentTime = 41.1;
      screens.tickBriefing(0.016);
      const still = frame.querySelector<HTMLImageElement>('.ramos-picture img')!;
      expect(still.src).toContain('taxi.jpg');
      video.dispatchEvent(new Event('error'));
      await playDownload(frame.querySelector<HTMLButtonElement>('[data-action="campaign-retry"]')!);
      expect(download).toHaveBeenCalledOnce();
      const retry = frame.querySelector('video')!;
      expect(retry.currentTime).toBe(32.491);
      expect(still.src).toContain('map.jpg');
      video.dispatchEvent(new Event('ended'));
      expect(callbacks.onFlashbackComplete).not.toHaveBeenCalled();
      endFilm(retry);
      expect(callbacks.onFlashbackComplete).toHaveBeenCalledOnce();
    } finally {
      media.mockRestore();
      root.remove();
    }
  });

  it('seeks six passages, reads in film order, pauses, mutes and replays the journey to Suffolk', () => {
    const root = makeRoot();
    const { callbacks } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = flashbackState();
    const sync = (mute: boolean) => screens.sync(state, null, mute, null, null, { flashbackActive: true });
    sync(false);
    const frame = screens.campaignFrame!;
    const video = frame.querySelector('video')!;
    const click = (action: string) => frame.querySelector<HTMLButtonElement>('[data-action="' + action + '"]')!.click();
    sync(true);
    expect(video.muted).toBe(true);
    sync(false);
    expect(video.muted).toBe(false);
    for (const start of [4.601, 10.651, 16.591, 21.641, 32.491]) {
      screens.handleGamepadConfirm();
      expect(video.currentTime).toBeCloseTo(start, 3);
    }
    expect(frame.querySelector('[data-role="fb-next"]')!.textContent).toBe('CONTINUAR');
    click('campaign-read');
    expect(screens.campaignPaused).toBe(true);
    expect(frame.querySelector('.campaign-reading')!.textContent).toMatch(/era o fim.*Nasci.*Suffolk.*voar o P-47\.$/);
    screens.suspendCampaign(true);
    screens.suspendCampaign(false);
    expect(video.paused).toBe(true);
    click('campaign-read');
    video.currentTime = 41.1;
    click('campaign-replay');
    expect(video.currentTime).toBeCloseTo(32.491, 3);
    click('flashback-next');
    click('flashback-next');
    expect(callbacks.onFlashbackComplete).toHaveBeenCalledOnce();
    root.remove();
  });

  it('shows one hit call, the metal cue, then Ramos before the memories', () => {
    const root = makeRoot();
    const { callbacks, played } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = flashbackState();
    state.mission.state = 'PROLOGUE_BLAST';
    const sync = (blastCue: 'hit' | 'metal') => screens.sync(state, null, true, null, null, { blastCue });
    const overlay = root.querySelector<HTMLElement>('.blast-caption')!;
    sync('hit');
    expect(overlay.querySelector('.cue-announcement')?.textContent).toBe('Líder: Impacto direto!');
    state.mission.paused = true;
    sync('hit');
    expect(overlay.hidden).toBe(true);
    state.mission.paused = false;
    sync('metal');
    expect(overlay.querySelector('.cue-announcement')?.textContent).toBe('[Estalo de metal]');
    expect(played).toHaveLength(0);
    state.mission.state = 'FLASHBACK_LIFE';
    screens.sync(state, null, true, null, null, { flashbackActive: true });
    expect(overlay.hidden).toBe(true);
    const caption = root.querySelector('[data-role="fb-caption"]')!;
    expect(caption.textContent).toBe('Ouvi um barulho de lata.');
    expect(root.querySelector<HTMLVideoElement>('.ramos-stage video')!.muted).toBe(true);
    expect(played).toEqual([]);
    root.remove();
  });

  it('offers retry when captions advance for ten seconds without another presented frame', async () => {
    const download = mockDownload();
    const root = makeRoot();
    const { callbacks } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    screens.sync(flashbackState(), null, false, null, null, { flashbackActive: true });
    const frame = screens.campaignFrame!;
    const retry = frame.querySelector<HTMLButtonElement>('[data-action="campaign-retry"]')!;
    const first = watchFilm(frame);
    first.video.currentTime = 1;
    screens.tickBriefing(1);
    first.request.mock.calls[0]![0]();
    first.video.currentTime = 10;
    screens.tickBriefing(9);
    expect(retry.hidden).toBe(true);
    first.video.currentTime = 11;
    screens.tickBriefing(1);
    expect(retry.hidden).toBe(false);
    expect(first.cancel).toHaveBeenCalledWith(7);
    expect(first.video.hasAttribute('src')).toBe(false);
    await playDownload(retry);
    expect(download).toHaveBeenCalledOnce();
    const fresh = watchFilm(frame);
    expect(fresh.video.currentTime).toBeCloseTo(10.651);
    expect(frame.querySelectorAll('video')).toHaveLength(1);
    fresh.video.currentTime = 19;
    screens.tickBriefing(9);
    expect(retry.hidden).toBe(true);
    first.request.mock.calls[1]![0]();
    fresh.video.currentTime = 20;
    screens.tickBriefing(1);
    expect(retry.hidden).toBe(true);
    expect(frame.querySelector<HTMLButtonElement>('[data-action="campaign-browser"]')!.hidden).toBe(false);
    expect(callbacks.onFlashbackComplete).not.toHaveBeenCalled();
    screens.skipCutscene();
    root.remove();
  });

  it.each([true, false])('recovers ten seconds after Next without clock progress (seeking at timeout: %s)', async seeking => {
    const download = mockDownload();
    const root = makeRoot();
    const { callbacks } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    screens.sync(flashbackState(), null, false, null, null, { flashbackActive: true });
    const frame = screens.campaignFrame!;
    const retry = frame.querySelector<HTMLButtonElement>('[data-action="campaign-retry"]')!;
    const photos = frame.querySelector<HTMLButtonElement>('[data-action="campaign-stills"]')!;
    const { video } = watchFilm(frame);
    frame.querySelector<HTMLButtonElement>('[data-action="flashback-next"]')!.click();
    expect(video.currentTime).toBeCloseTo(4.601, 3);
    Object.defineProperty(video, 'seeking', { value: true });
    screens.tickBriefing(9);
    expect(retry.hidden).toBe(true);
    Object.defineProperty(video, 'seeking', { value: seeking });
    screens.tickBriefing(1);
    expect(retry.hidden).toBe(false);
    expect(photos.hidden).toBe(false);
    expect(frame.querySelector('video')).toBeNull();
    screens.tickBriefing(10);
    await playDownload(retry);
    expect(download).toHaveBeenCalledOnce();
    expect(frame.querySelectorAll('video')).toHaveLength(1);
    const fresh = watchFilm(frame);
    expect(fresh.video.currentTime).toBeCloseTo(4.601, 3);
    Object.defineProperty(fresh.video, 'seeking', { value: true });
    screens.tickBriefing(0.1);
    Object.defineProperty(fresh.video, 'seeking', { value: false });
    fresh.video.currentTime += 0.1;
    screens.tickBriefing(0.1);
    fresh.request.mock.calls[0]![0]();
    screens.tickBriefing(9.9);
    expect(retry.hidden).toBe(true);
    expect(photos.hidden).toBe(true);
    expect(frame.querySelector('video')).toBe(fresh.video);
    screens.skipCutscene();
    root.remove();
  });

  it('counts only visible, active motion and cancels the last frame request on skip', () => {
    const root = makeRoot();
    const media = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    try {
      const { callbacks } = makeCallbacks();
      const screens = new AppScreens(root, callbacks);
      screens.sync(flashbackState(), null, false, null, null, { flashbackActive: true });
      const frame = screens.campaignFrame!;
      const { video, request, cancel } = watchFilm(frame);
      const advance = (dt: number) => {
        video.currentTime += dt;
        screens.tickBriefing(dt);
        expect(frame.querySelector('video')).toBe(video);
      };
      advance(10);
      frame.querySelector<HTMLButtonElement>('[data-action="campaign-animate"]')!.click();
      hidden.mockReturnValue(true);
      advance(10);
      hidden.mockReturnValue(false);
      for (const key of ['paused', 'seeking']) {
        Object.defineProperty(video, key, { value: true });
        advance(10);
        Object.defineProperty(video, key, { value: false });
      }
      expect(request).not.toHaveBeenCalled();
      Object.defineProperty(video, 'requestVideoFrameCallback', { value: undefined });
      advance(10);
      Object.defineProperty(video, 'requestVideoFrameCallback', { value: request });
      advance(1);
      screens.skipCutscene();
      expect(cancel).toHaveBeenCalledWith(7);
    } finally {
      hidden.mockRestore();
      media.mockRestore();
      root.remove();
    }
  });

  it.each(['error', 'stall'])('starts blind and holds Suffolk to 41.121 after media %s', reason => {
    const root = makeRoot();
    const { callbacks } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    screens.sync(flashbackState(), null, false, null, null, { flashbackActive: true });
    const frame = screens.campaignFrame!;
    const still = frame.querySelector<HTMLImageElement>('.ramos-picture img')!;
    const video = frame.querySelector('video')!;
    Object.defineProperty(video, 'readyState', { value: 1 });
    screens.tickBriefing(1);
    expect(video.classList.contains('is-ready')).toBe(false);
    expect(still.src).toContain('blind.jpg');
    if (reason === 'error') video.dispatchEvent(new Event('error'));
    else screens.tickBriefing(9);
    expect(frame.querySelector('video')).toBeNull();
    expect(still.src).toContain('return.jpg');
    screens.tickBriefing(60);
    expect(callbacks.onFlashbackComplete).not.toHaveBeenCalled();
    frame.querySelector<HTMLButtonElement>('[data-action="campaign-stills"]')!.click();
    screens.tickBriefing(2.502);
    expect(still.src).toContain('return.jpg');
    screens.tickBriefing(4.601 - 2.502);
    expect(still.src).toContain('beach.jpg');
    screens.tickBriefing(40.971 - 4.601);
    expect(still.src).toContain('taxi.jpg');
    screens.toggleCampaignPause();
    screens.tickBriefing(20);
    expect(callbacks.onFlashbackComplete).not.toHaveBeenCalled();
    screens.toggleCampaignPause();
    screens.tickBriefing(0.149);
    expect(still.src).toContain('taxi.jpg');
    expect(callbacks.onFlashbackComplete).not.toHaveBeenCalled();
    screens.tickBriefing(0.001);
    expect(callbacks.onFlashbackComplete).toHaveBeenCalledOnce();
    screens.tickBriefing(14);
    expect(callbacks.onFlashbackComplete).toHaveBeenCalledOnce();
    root.remove();
  });

  it.each([true, false])('warns during Suffolk slides and orders after a failed save (Continue available = %s)', previous => {
    const root = makeRoot();
    const { callbacks } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = flashbackState();
    callbacks.onFlashbackComplete = () => {
      setChapter(state, 'suffolk');
      state.mission.screen = 'briefing';
      state.mission.campaignStarted = true;
      state.save.lastWriteOk = false;
      state.save.continueVisible = previous;
      state.save.lastCheckpointId = previous ? 'prologue_approach' : '';
    };
    screens.sync(state, null, false, null, null, { flashbackActive: true });
    root.querySelector<HTMLButtonElement>('[data-role="fb-skip"]')!.click();
    screens.sync(state, null);
    const expected = previous ? /Continuar.*Suzzara/ : /começar de novo/;
    const warning = (part: string) => root.querySelector<HTMLElement>(`[data-role="${part}"] .briefing-save-warning`)!;
    expect(warning('briefing-cutscene').closest('[hidden]')).toBeNull();
    expect(warning('briefing-cutscene').textContent).toMatch(expected);
    root.querySelector<HTMLButtonElement>('[data-action="cutscene-skip"]')!.click();
    expect(warning('briefing-card').closest('[hidden]')).toBeNull();
    expect(warning('briefing-card').textContent).toMatch(expected);
    screens.sync(state, null, false, null, null, { replay: true });
    expect(warning('briefing-card').hidden).toBe(true);
    state.save.lastWriteOk = true;
    screens.sync(state, null);
    expect(warning('briefing-card').hidden).toBe(true);
    root.remove();
  });

  it('skip button fires onFlashbackComplete once and keeps the Suffolk destination', () => {
    const root = makeRoot();
    const { callbacks } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = flashbackState();
    screens.sync(state, null, false, null, null, { flashbackActive: true });
    const fb = root.querySelector<HTMLElement>('[data-screen="flashback"]')!;
    fb.querySelector<HTMLButtonElement>('[data-role="fb-skip"]')!.click();
    expect(callbacks.onFlashbackComplete).toHaveBeenCalledTimes(1);
    expect(callbacks.onStopBriefingAudio).toHaveBeenCalled();
    // Flashback never exposes a Piave/menu button.
    expect(fb.querySelector('[data-action="menu"]')).toBeNull();
    expect(fb.querySelector('[data-action="launch"]')).toBeNull();

    // Re-entering works and sound toggle routes through the callback.
    screens.sync(state, null, true, null, null, { flashbackActive: true });
    expect(fb.querySelector('[data-role="fb-sound"]')!.textContent).toBe('SOM: MUDO');
    fb.querySelector<HTMLButtonElement>('[data-role="fb-sound"]')!.click();
    expect(callbacks.onToggleSound).toHaveBeenCalledTimes(1);
    root.remove();
  });

  it.each(['skip', 'natural'])('clears the attack map on the %s cut to Suffolk', async exit => {
    const root = makeRoot();
    const { callbacks, played } = makeCallbacks();
    const tracker = new GamepadUiTracker();
    const pad = { axes: [0.155, 0], buttons: [{ pressed: true, value: 1 }, { pressed: true, value: 1 }] };
    callbacks.onFlashbackComplete = vi.fn(() => { tracker.sample(pad); });
    const screens = new AppScreens(root, callbacks);
    const state = briefingState('prologue');
    screens.sync(state, null);
    screens.showBriefingSlide(PROLOGUE_BRIEFING_SLIDES.length - 1);
    state.mission.screen = 'mission';
    screens.sync(state, null, false, null, null, { flashbackActive: true });
    if (exit === 'skip') screens.handleGamepadCancel();
    else endFilm(screens.campaignFrame!.querySelector('video')!);
    expect(callbacks.onFlashbackComplete).toHaveBeenCalledOnce();
    setChapter(state, 'suffolk');
    state.mission.screen = 'briefing';
    screens.sync(state, null);
    const cut = root.querySelector<HTMLElement>('[data-role="briefing-cutscene"]')!;
    expect(cut.querySelector('img[src*="suzzara-map"]')).toBeNull();
    expect(cut.dataset.target).toBe('');
    expect(cut.querySelector<HTMLImageElement>('.cutscene-plate.is-active')!.src).toContain('/suffolk/briefing.webp');
    const loading = cut.querySelector<HTMLElement>('.chapter-loading')!;
    expect(loading.classList.contains('is-apron')).toBe(false);
    screens.tickBriefing(1.6);
    expect(played.at(-1)).not.toContain('suffolk_brief_01.mp3');
    cut.querySelector('.cutscene-plate.is-active')!.dispatchEvent(new Event('load'));
    await Promise.resolve();
    expect(played.at(-1)).toContain('suffolk_brief_01.mp3');
    const sample = () => {
      const ui = tracker.sample(pad);
      if (ui.confirm) screens.handleGamepadConfirm();
      if (ui.cancel) screens.handleGamepadCancel();
    };
    sample();
    expect(cut.dataset.slide).toBe('0');
    expect(cut.hidden).toBe(false);
    pad.buttons[0] = { pressed: false, value: 0 };
    sample();
    pad.buttons[0] = { pressed: true, value: 1 };
    sample();
    sample();
    expect(cut.dataset.slide).toBe('1');
    pad.buttons[1] = { pressed: false, value: 0 };
    sample();
    pad.buttons[1] = { pressed: true, value: 1 };
    sample();
    expect(root.querySelector<HTMLElement>('[data-role="briefing-card"]')!.hidden).toBe(false);
    root.remove();
  });

  it('menu NOVO JOGO click still routes through onNewGame (campaign starts at Prologue in main)', () => {
    const root = makeRoot();
    const { callbacks } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = createInitialGameState();
    state.mission.screen = 'menu';
    screens.sync(state, null, false, null, null);
    root.querySelector<HTMLButtonElement>('[data-action="new-game"]')!.click();
    expect(callbacks.onNewGame).toHaveBeenCalledTimes(1);
    root.remove();
  });
});

it('keeps the last miss in pause and beside the approach retry', () => {
  const root = makeRoot();
  const { callbacks } = makeCallbacks();
  const screens = new AppScreens(root, callbacks);
  const state = briefingState('prologue');
  const session = createMissionSession(state);
  const reason = 'Fora do eixo. Realinhe.';
  state.mission.screen = 'mission';
  state.mission.paused = true;
  screens.sync(state, null, true, null, null, {
    pauseDetails: { task: null, primaryObjectives: [], secondaryReveals: [], recentRadio: [], pauseInstruction: reason },
  });
  expect(root.querySelector('[data-role="pause-instruction"]')?.textContent).toBe(reason);
  state.mission.paused = false;
  state.mission.screen = 'out_of_ordnance';
  session.prologue.combat.bombsRemaining = 0;
  screens.sync(state, null, true, session.getOrdnanceStatus(), null, { prologueMiss: reason });
  expect(root.querySelector('[data-role="ordnance-text"]')?.textContent).toBe(`${reason} Sem bombas.`);
  const retry = root.querySelector<HTMLButtonElement>('[data-action="rewind-checkpoint"]')!;
  expect(retry.textContent).toBe('REFAZER APROXIMAÇÃO');
  retry.click();
  expect(callbacks.onRewindCheckpoint).toHaveBeenCalledOnce();
  root.remove();
});
