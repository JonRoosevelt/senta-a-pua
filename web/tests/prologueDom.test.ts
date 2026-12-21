// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createInitialGameState, type GameState } from '../src/core/state.ts';
import { setChapter } from '../src/mission/chapter.ts';
import { FLASHBACK_SLIDES } from '../src/ui/briefingScript.ts';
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
  it('renders the Prologue 3-slide briefing with emblems, advances, and launches from the card', () => {
    const root = makeRoot();
    const { callbacks, played } = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = briefingState('prologue');
    screens.sync(state, null, false, null, null);

    const briefingEl = root.querySelector<HTMLElement>('[data-screen="briefing"]')!;
    expect(briefingEl.classList.contains('is-visible')).toBe(true);
    expect(briefingEl.querySelector('[data-role="cutscene-eyebrow"]')!.textContent).toBe(
      'PRÓLOGO · O DEPÓSITO DE SUZZARA',
    );
    expect(briefingEl.querySelectorAll('.cutscene-dot')).toHaveLength(3);
    expect(briefingEl.querySelector('[data-role="cutscene-eyebrow"]')!.previousElementSibling?.getAttribute('src')).toContain(
      '/emblems/flag_brazil_1944.png',
    );
    const activePlate = () =>
      briefingEl.querySelector<HTMLImageElement>('.cutscene-plate.is-active')!;
    expect(activePlate().src).toMatch(/\/briefing\/sprint2\/prologue_brief_01\.webp$/);
    expect(played[played.length - 1]).toMatch(/\/audio\/briefing\/prologue_brief_01\.mp3$/);
    expect(briefingEl.querySelector('[data-role="cutscene-caption"]')!.textContent?.length).toBeGreaterThan(0);

    // Sound toggle follows the real click -> callback path.
    briefingEl.querySelector<HTMLButtonElement>('[data-role="cutscene-sound"]')!.click();
    expect(callbacks.onToggleSound).toHaveBeenCalledTimes(1);
    screens.sync(state, null, true, null, null);
    expect(briefingEl.querySelector('[data-role="cutscene-sound"]')!.textContent).toBe('SOM: MUDO');

    // Next advances slide 0 -> 1 -> 2 and relaunches audio.
    briefingEl.querySelector<HTMLButtonElement>('[data-role="cutscene-next"]')!.click();
    expect(activePlate().src).toMatch(/prologue_brief_02\.webp$/);
    expect(played[played.length - 1]).toMatch(/prologue_brief_02\.mp3$/);
    briefingEl.querySelector<HTMLButtonElement>('[data-role="cutscene-next"]')!.click();
    expect(activePlate().src).toMatch(/prologue_brief_03\.webp$/);
    expect(played[played.length - 1]).toMatch(/prologue_brief_03\.mp3$/);

    // Last slide shows DECOLAR; next reveals the SENTA A PUA hero stamp, then launch fires onLaunch.
    const launchBtn = briefingEl.querySelector<HTMLButtonElement>('[data-role="cutscene-launch"]')!;
    expect(launchBtn.hidden).toBe(false);
    expect(briefingEl.querySelector<HTMLElement>('[data-role="cutscene-stamp"]')!.hidden).toBe(true);
    briefingEl.querySelector<HTMLButtonElement>('[data-role="cutscene-next"]')!.click();
    expect(briefingEl.querySelector<HTMLElement>('[data-role="cutscene-stamp"]')!.hidden).toBe(false);
    expect(briefingEl.querySelector('[data-role="cutscene-stamp"]')!.textContent).toBe('SENTA A PUA!');
    launchBtn.click();
    expect(callbacks.onStopBriefingAudio).toHaveBeenCalled();
    expect(callbacks.onLaunch).toHaveBeenCalledTimes(1);
    root.remove();
  });

  it('skip lands on the Prologue briefing card with chapter copy and DECOLAR card action', () => {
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
    expect(root.querySelector('[data-role="card-eyebrow"]')!.textContent).toBe('ORDEM DE OPERAÇÃO · PRÓLOGO');
    expect(root.querySelector('[data-role="card-lead"]')!.textContent).toContain('Suzzara');
    expect(root.querySelector('[data-role="card-chips"]')!.textContent).toContain('Hangar fortificado');

    card.querySelector<HTMLButtonElement>('[data-action="launch"]')!.click();
    expect(callbacks.onLaunch).toHaveBeenCalledTimes(1);
    root.remove();
  });

  it('switches slide sets between prologue, suffolk and the untouched 4-slide Piave briefing', () => {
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
      /\/briefing\/sprint2\/suffolk_brief_01\.webp$/,
    );
    expect(played[played.length - 1]).toMatch(/\/audio\/briefing\/suffolk_brief_01\.mp3$/);

    setChapter(state, 'piave');
    screens.sync(state, null, false, null, null);
    expect(briefingEl.querySelector('[data-role="cutscene-eyebrow"]')!.textContent).toBe(
      'MISSÃO 01 · PONTE DO PIAVE',
    );
    expect(briefingEl.querySelectorAll('.cutscene-dot')).toHaveLength(4);
    expect(briefingEl.querySelector<HTMLImageElement>('.cutscene-plate.is-active')!.src).toMatch(
      /\/briefing\/slide_01_briefing_room\.webp$/,
    );
    expect(played[played.length - 1]).toMatch(/\/audio\/briefing\/slide_01\.mp3$/);
    // Skipping Piave restores the original ORDEM DE OPERAÇÃO card copy (not the prologue card).
    briefingEl.querySelector<HTMLButtonElement>('[data-action="cutscene-skip"]')!.click();
    expect(root.querySelector('[data-role="card-title"]')!.textContent).toBe('Missão 1: Batismo de Fogo');
    expect(root.querySelector('[data-role="card-eyebrow"]')!.textContent).toBe('ORDEM DE OPERAÇÃO · MISSÃO 01');
    expect(root.querySelector('[data-role="card-lead"]')!.textContent).toContain('Vale do Pó');
    expect(root.querySelector('[data-role="card-chips"]')!.textContent).toContain('pilares da ponte');
    root.remove();
  });
});

describe('Sprint 2 UI: flashback cutscene "A Vida Num Instante" (happy-dom)', () => {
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
    expect(played[played.length - 1]).toMatch(/\/flashback\/flashback_01\.mp3$/);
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
    expect(label()).toBe('ESCOLA MILITAR DO REALENGO · 1937');
    expect(played[played.length - 1]).toMatch(/flashback_03\.mp3$/);

    nextBtn.click();
    expect(emblem()).toMatch(/\/emblems\/emblem_fab_roundel\.png$/);
    expect(label()).toBe('FORÇA AÉREA BRASILEIRA');

    nextBtn.click();
    expect(fb.querySelector<HTMLImageElement>('[data-role="fb-flag2"]')!.hidden).toBe(false);

    nextBtn.click();
    expect(fb.querySelector<HTMLImageElement>('.cutscene-plate.is-active')!.src).toMatch(
      /flashback_06_suffolk\.webp$/,
    );
    expect(emblem()).toMatch(/\/emblems\/emblem_senta_a_pua\.png$/);
    expect(fb.querySelector<HTMLDivElement>('[data-role="fb-titlecard"]')!.hidden).toBe(false);
    expect(fb.querySelector('[data-role="fb-titlecard"]')!.textContent).toBe(
      'SUFFOLK COUNTY ARMY AIR FIELD · 1944',
    );
    expect(fb.querySelector('[data-role="fb-stamp"]')!.hidden).toBe(true);
    expect(nextBtn.textContent).toBe('CONTINUAR');
    expect(callbacks.onFlashbackComplete).not.toHaveBeenCalled();

    nextBtn.click();
    expect(callbacks.onFlashbackComplete).toHaveBeenCalledTimes(1);
    // Destination is owned by the session callback; the UI must not fire it twice.
    nextBtn.click();
    expect(callbacks.onFlashbackComplete).toHaveBeenCalledTimes(1);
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
    screens.tickBriefing(FLASHBACK_SLIDES[5]!.durationSec + 0.6);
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
