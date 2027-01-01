// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { GamepadUiTracker } from '../src/core/input.ts';
import { campaignMusic } from '../src/audio/music.ts';
import { createInitialGameState, type GameState } from '../src/core/state.ts';
import { setChapter } from '../src/mission/chapter.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { CUTSCENE_TAIL_SEC, FLASHBACK_SLIDES, PROLOGUE_BRIEFING_SLIDES, SUZZARA_MAP, SUZZARA_ORDERS } from '../src/ui/briefingScript.ts';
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
  it.each([false, true])('holds pending speech and retries the current plate (flashback %s)', flashback => {
    const root = makeRoot();
    const { callbacks, played } = makeCallbacks();
    let time: number | null | 'pending' = 'pending';
    callbacks.onGetBriefingAudioTime = () => time;
    callbacks.onRetryBriefingAudio = vi.fn(playing => { time = 0; playing(); });
    const screens = new AppScreens(root, callbacks);
    screens.sync(flashback ? flashbackState() : briefingState('prologue'), null, false, null, null,
      { flashbackActive: flashback });
    const prefix = flashback ? 'fb' : 'cutscene';
    const prompt = root.querySelector<HTMLButtonElement>(`[data-role="${prefix}-audio-prompt"]`)!;
    const caption = root.querySelector(`[data-role="${prefix}-caption"]`)!;
    const first = (flashback ? FLASHBACK_SLIDES : PROLOGUE_BRIEFING_SLIDES)[0]!.captions[0]!.text;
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

  it.each([false, true])('selects narration retry with Up and keeps A and B available (diary %s)', diary => {
    const root = makeRoot();
    const { callbacks, played } = makeCallbacks();
    let time: number | null = null;
    callbacks.onGetBriefingAudioTime = () => time;
    callbacks.onRetryBriefingAudio = vi.fn(playing => { time = 0; playing(); });
    const screens = new AppScreens(root, callbacks);
    screens.sync(diary ? flashbackState() : briefingState('prologue'), null, false, null, null,
      { flashbackActive: diary });
    if (!diary) screens.handleGamepadConfirm();
    const prefix = diary ? 'fb' : 'cutscene';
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
    if (diary) expect(played.at(-1)).toContain('flashback_02.mp3');
    else expect(root.querySelector('[data-role="briefing-cutscene"]')?.getAttribute('data-slide')).toBe('2');
    screens.handleGamepadCancel();
    if (diary) expect(callbacks.onFlashbackComplete).toHaveBeenCalledOnce();
    else expect(root.querySelector<HTMLElement>('[data-role="briefing-card"]')!.hidden).toBe(false);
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
      let local = 0;
      for (const cue of slide.captions) {
        screens.tickBriefing(cue.startSec - local);
        local = cue.startSec;
        expect(briefingEl.querySelector('[data-role="cutscene-caption"]')!.textContent).toBe(cue.text);
      }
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
  it('plays Brazil from João Pessoa through Natal and switches back on departure', () => {
    const root = makeRoot();
    const screens = new AppScreens(root, makeCallbacks().callbacks);
    const state = flashbackState();
    const { mission } = state;
    screens.sync(state, null, false, null, null, { flashbackActive: true });
    const next = root.querySelector<HTMLButtonElement>('[data-role="fb-next"]')!;
    const tracks = FLASHBACK_SLIDES.map(() => {
      const track = campaignMusic(mission.screen, mission.state, false, undefined, screens.flashbackSlideId);
      next.click();
      return track;
    });
    expect(tracks).toEqual(['briefing', 'brazil', 'brazil', 'brazil', 'brazil', 'briefing']);
    expect(screens.flashbackSlideId).toBeUndefined();
  });

  it('renders 6 emblem-mapped slides, advances by click, and completes on the final CONTINUAR', () => {
    const root = makeRoot();
    const { callbacks, played } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = flashbackState();
    screens.sync(state, null, false, null, null, { flashbackActive: true });

    const fb = root.querySelector<HTMLElement>('[data-screen="flashback"]')!;
    expect(fb.classList.contains('is-visible')).toBe(true);
    expect(screens.isCutsceneActive()).toBe(true);
    expect(fb.querySelectorAll('[data-role="fb-dots"] .cutscene-dot')).toHaveLength(FLASHBACK_SLIDES.length);
    expect(fb.querySelector('[data-role="fb-chapter"]')!.textContent).toBe('A VIDA NUM INSTANTE · I');
    expect(fb.querySelector<HTMLImageElement>('.cutscene-plate.is-active')!.src).toMatch(
      /\/briefing\/sprint2\/flashback_01_blast\.webp$/,
    );
    expect(played[played.length - 1]).toMatch(/\/suzzara\/flashback_01\.mp3$/);
    const emblem = () => fb.querySelector<HTMLImageElement>('[data-role="fb-emblem"]')!.getAttribute('src') ?? '';
    const label = () => fb.querySelector('[data-role="fb-badge-label"]')!.textContent;
    const flag = () => fb.querySelector<HTMLImageElement>('[data-role="fb-flag"]')!;
    const nextBtn = fb.querySelector<HTMLButtonElement>('[data-role="fb-next"]')!;

    expect(emblem()).toMatch(/\/emblems\/emblem_senta_a_pua\.png$/);
    expect(label()).toBe('SENTA A PUA!');
    expect(flag().hidden).toBe(true);

    nextBtn.click();
    expect(fb.querySelector<HTMLImageElement>('.cutscene-plate.is-active')!.src).toMatch(
      /flashback_02_roots_inah\.webp$/,
    );
    expect(emblem()).toMatch(/\/emblems\/emblem_fab_roundel\.png$/);
    expect((flag() as HTMLImageElement).hidden).toBe(false);
    expect(flag().getAttribute('src')).toContain('/emblems/flag_brazil_1944.png');
    expect(played[played.length - 1]).toMatch(/flashback_02\.mp3$/);

    nextBtn.click();
    expect(emblem()).toMatch(/\/emblems\/emblem_exercito_brasileiro\.png$/);
    expect(label()).toBe('ESCOLA MILITAR DE REALENGO · 1937');
    expect(played[played.length - 1]).toMatch(/flashback_03\.mp3$/);

    nextBtn.click();
    expect(emblem()).toMatch(/\/emblems\/emblem_fab_roundel\.png$/);
    expect(label()).toBe('MARIA INAH');
    expect(played.at(-1)).toContain('/piave/ramos-inah.mp3');
    nextBtn.click();
    expect(label()).toBe('FORÇA AÉREA BRASILEIRA');

    nextBtn.click();
    expect(fb.querySelector<HTMLImageElement>('[data-role="fb-flag2"]')!.hidden).toBe(false);

    screens.tickBriefing(5.504);
    expect(fb.querySelector<HTMLImageElement>('.cutscene-plate.is-active')!.src).toContain('flashback_05');
    screens.tickBriefing(0.001);
    expect(fb.querySelector('[data-role="fb-chapter"]')!.textContent).toBe('Perdigão, Waldyr e Eustórgio');
    expect(played.at(-1)).toContain('flashback_05.mp3');
    expect(fb.querySelector<HTMLImageElement>('.cutscene-plate.is-active')!.src).toMatch(
      /flashback_06_suffolk\.webp$/,
    );
    expect(emblem()).toMatch(/\/emblems\/emblem_senta_a_pua\.png$/);
    expect(fb.querySelector<HTMLDivElement>('[data-role="fb-titlecard"]')!.hidden).toBe(false);
    expect(fb.querySelector('[data-role="fb-titlecard"]')!.textContent).toBe(
      'Suffolk · Agosto de 1944',
    );
    expect(fb.querySelector<HTMLElement>('[data-role="fb-stamp"]')!.hidden).toBe(true);
    expect(nextBtn.textContent).toBe('CONTINUAR');
    expect(callbacks.onFlashbackComplete).not.toHaveBeenCalled();

    nextBtn.click();
    expect(callbacks.onFlashbackComplete).toHaveBeenCalledTimes(1);
    // Destination is owned by the session callback; the UI must not fire it twice.
    nextBtn.click();
    expect(callbacks.onFlashbackComplete).toHaveBeenCalledTimes(1);
    root.remove();
  });

  it('shows one hit call, the metal cue, then Ramos and the horizon on his third caption', () => {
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
    const plate = root.querySelector<HTMLImageElement>('[data-screen="flashback"] .cutscene-plate.is-active')!;
    expect(caption.textContent).toBe('Ouvi um barulho de lata.');
    screens.tickBriefing(4.451);
    expect(plate.src).toContain('05-horizon.webp');
    expect(caption.textContent).toBe('Saí do outro lado.');
    screens.tickBriefing(13.7);
    expect(caption.textContent).toBe('Foi difícil, mas voltei.');
    screens.advanceFlashback();
    screens.advanceFlashback();
    screens.advanceFlashback();
    expect(root.querySelector('[data-role="fb-stamp"]')!.textContent).toBe('Casamento · 12 de janeiro de 1941');
    root.remove();
  });

  it.each(['next', 'skip'])('clears the previous voice on %s and leaves replay clean', action => {
    const root = makeRoot();
    const { callbacks, played } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = flashbackState();
    screens.sync(state, null, false, null, null, { flashbackActive: true });
    root.querySelector<HTMLButtonElement>(`[data-role="fb-${action}"]`)!.click();
    if (action === 'next') expect(played.at(-1)).toContain('flashback_02.mp3');
    else {
      expect(callbacks.onFlashbackComplete).toHaveBeenCalledOnce();
      expect(root.querySelector('[data-role="fb-caption"]')!.textContent).toBe('');
    }
    screens.sync(state, null, false, null, null);
    screens.sync(state, null, false, null, null, { flashbackActive: true, replay: true });
    expect(played.at(-1)).toContain('flashback_01.mp3');
    expect(root.querySelectorAll('[data-role="fb-dots"] .cutscene-dot')).toHaveLength(FLASHBACK_SLIDES.length);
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
    else for (const slide of FLASHBACK_SLIDES) screens.tickBriefing(slide.durationSec + 0.6);
    expect(callbacks.onFlashbackComplete).toHaveBeenCalledOnce();
    setChapter(state, 'suffolk');
    state.mission.screen = 'briefing';
    screens.sync(state, null);
    const cut = root.querySelector<HTMLElement>('[data-role="briefing-cutscene"]')!;
    expect(cut.querySelector('img[src*="suzzara-map"]')).toBeNull();
    expect(cut.dataset.target).toBe('');
    expect(cut.querySelector<HTMLImageElement>('.cutscene-plate.is-active')!.src).toContain('/suffolk/briefing.webp');
    const loading = cut.querySelector<HTMLElement>('.chapter-loading')!;
    expect(loading.classList.contains('is-apron')).toBe(exit === 'natural');
    if (exit === 'natural') expect(loading.style.background).toContain('flashback_06_suffolk');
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

  it('auto-advances slides on audio duration and completes after the final slide', () => {
    const root = makeRoot();
    const { callbacks } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = flashbackState();
    screens.sync(state, null, false, null, null, { flashbackActive: true });
    const fb = root.querySelector<HTMLElement>('[data-screen="flashback"]')!;

    expect(fb.querySelector('[data-role="flashback-cutscene"]')!.getAttribute('data-slide')).toBe('0');
    screens.tickBriefing(FLASHBACK_SLIDES[0]!.durationSec + 0.6);
    expect(fb.querySelector('[data-role="flashback-cutscene"]')!.getAttribute('data-slide')).toBe('1');

    for (let i = 0; i < FLASHBACK_SLIDES.length - 2; i += 1) {
      fb.querySelector<HTMLButtonElement>('[data-role="fb-next"]')!.click();
    }
    expect(fb.querySelector('[data-role="flashback-cutscene"]')!.getAttribute('data-slide')).toBe('5');
    expect(callbacks.onFlashbackComplete).not.toHaveBeenCalled();
    screens.tickBriefing(FLASHBACK_SLIDES.at(-1)!.durationSec);
    expect(fb.querySelector('[data-role="fb-caption"]')!.textContent).toBe('');
    expect(callbacks.onFlashbackComplete).not.toHaveBeenCalled();
    screens.tickBriefing(0.149);
    expect(callbacks.onFlashbackComplete).not.toHaveBeenCalled();
    screens.tickBriefing(0.002);
    expect(callbacks.onFlashbackComplete).toHaveBeenCalledTimes(1);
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
