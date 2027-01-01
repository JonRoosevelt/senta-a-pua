// @vitest-environment happy-dom
import { getBriefingSlides } from '../src/ui/briefingScript.ts';
import { describe, expect, it, vi } from 'vitest';
import { createInitialGameState, type GameState } from '../src/core/state.ts';
import { setChapter } from '../src/mission/chapter.ts';
import { computeMissionRating } from '../src/mission/rules.ts';
import type { DebriefSummary } from '../src/mission/session.ts';
import type { SuffolkDebriefView } from '../src/mission/suffolkSession.ts';
import { shouldResetCanopyOverlay } from '../src/ui/canopyOverlayGuard.ts';
import { AppScreens, type ScreenCallbacks } from '../src/ui/screens.ts';
import { CANOPY_OIL_DURATION_SEC, CanopyOilVfx } from '../src/world/canopyOilVfx.ts';

function makeCallbacks(): ScreenCallbacks {
  return {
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
    onPlayBriefingAudio: vi.fn(),
    onStopBriefingAudio: vi.fn(),
    onRetryBriefingAudio: vi.fn(),
    onGetBriefingAudioTime: vi.fn(() => null),
    onBriefingSlideChime: vi.fn(),
    onFlashbackComplete: vi.fn(),
    onSuffolkContinue: vi.fn(),
  };
}

function makeRoot(): HTMLElement {
  const root = document.createElement('div');
  document.body.appendChild(root);
  return root;
}

function sampleDebriefSummary(): DebriefSummary {
  const rating = computeMissionRating({
    outcome: 'debrief',
    bridgeDestroyed: true,
    flaksDestroyed: 1,
    locomotiveDestroyed: false,
    boxcarsDestroyed: 0,
    trucksDestroyed: 0,
    fightersDestroyed: 0,
    pilotsLost: 0,
    integrityPct: 92,
    roundsFired: 100,
    roundsHit: 30,
    bombsDropped: 1,
    bombsHit: 1,
  });
  return {
    outcome: 'debrief',
    bridgeDestroyed: true,
    locomotiveDestroyed: false,
    boxcarsDestroyed: 0,
    boxcarsTotal: 5,
    flaksDestroyed: 1,
    flaksTotal: 3,
    trucksDestroyed: 0,
    trucksTotal: 6,
    trucksEscaped: 0,
    fightersDestroyed: 0,
    integrityPct: 92,
    missionTimeSec: 180,
    missionTimeText: '03:00',
    resultText: 'A ferrovia foi inutilizada.',
    pilotName: 'Ten. Rui Moreira Lima',
    pilotsLost: 0,
    score: 5,
    rating,
    telemetry: {
      roundsFired: 100,
      roundsHit: 30,
      roundsHitPct: 30,
      bombsDropped: 1,
      bombsHit: 1,
      bombsHitPct: 100,
      minIntegrityPct: 92,
      damageTakenPct: 8,
    },
    state: 'DEBRIEFING',
  };
}

const SAMPLE_SUFFOLK_DEBRIEF: SuffolkDebriefView = {
  ringsPassed: 4,
  ringsTotal: 4,
  panelsDestroyed: 3,
  panelsTotal: 6,
  panelsRequired: 3,
  bombDistanceM: 5,
  bombDirect: true,
  clearancePassed: true,
  missionTimeSec: 120,
  missionTimeText: '02:00',
  score: 5,
  pilotsLost: 0,
  pilotName: 'Cap. Joel Miranda',
  learned: ['Decolagem', 'Portões', 'Tiro', 'Bomba', 'Liberação'],
};

describe('Wave 20 QA-1 regression: canopy-oil overlay never covers flashback/briefing', () => {
  it('keeps the 2.15 s oil sequence over the in-flight blast, then clears it for FLASHBACK_LIFE and skip', () => {
    const overlay = new CanopyOilVfx(document.body);
    const rootEl = document.querySelector<HTMLElement>('.canopy-oil-overlay')!;
    expect(rootEl).not.toBeNull();

    // Blast in mission (in-flight): overlay runs, blackout approaches full at 2.15 s.
    overlay.trigger();
    overlay.update(1.0);
    expect(overlay.isActive()).toBe(true);
    expect(overlay.getSnapshot().blackoutOpacity).toBeGreaterThan(0.3);
    expect(rootEl.style.display).toBe('block');
    expect(
      shouldResetCanopyOverlay({ overlayActive: true, flashbackActive: false, screen: 'mission' }),
    ).toBe(false);
    overlay.update(CANOPY_OIL_DURATION_SEC);
    expect(overlay.isComplete()).toBe(true);
    expect(overlay.getSnapshot().blackoutOpacity).toBeGreaterThan(0.9);
    expect(rootEl.style.display).toBe('block');

    // Blast -> FLASHBACK_LIFE: the guard resets the overlay before the cutscene is shown.
    const state = createInitialGameState();
    state.mission.screen = 'mission';
    state.mission.state = 'FLASHBACK_LIFE';
    setChapter(state, 'prologue');
    const screens = new AppScreens(makeRoot(), makeCallbacks());
    screens.sync(state, null, false, null, null, { flashbackActive: true });
    const fbScreen = document.querySelector<HTMLElement>('[data-screen="flashback"]')!;
    expect(fbScreen.classList.contains('is-visible')).toBe(true);
    expect(
      shouldResetCanopyOverlay({ overlayActive: overlay.isActive(), flashbackActive: true, screen: 'mission' }),
    ).toBe(true);
    overlay.reset();
    expect(overlay.isActive()).toBe(false);
    expect(rootEl.style.display).toBe('none');
    expect(overlay.getSnapshot().blackoutOpacity).toBe(0);
    // Even if a frame update still arrives, the overlay stays hidden.
    overlay.update(0.5);
    expect(overlay.isActive()).toBe(false);
    expect(rootEl.style.display).toBe('none');
    const still = fbScreen.querySelector<HTMLImageElement>('.ramos-picture img')!;
    expect(still.src).toContain('blind.jpg');
    const video = fbScreen.querySelector('video')!;
    Object.defineProperty(video, 'readyState', { value: 2 });
    screens.tickBriefing(0.016);
    expect(video.classList.contains('is-ready')).toBe(true);
    video.dispatchEvent(new Event('error'));
    expect(still.src).toContain('return.jpg');

    // Skip/natural end -> Suffolk briefing: overlay remains hidden and the briefing guard holds.
    setChapter(state, 'suffolk');
    state.mission.screen = 'briefing';
    state.mission.state = 'SUFFOLK_BRIEFING';
    screens.sync(state, null, false, null, null, { flashbackActive: false });
    const briefing = document.querySelector<HTMLElement>('[data-screen="briefing"]')!;
    expect(briefing.classList.contains('is-visible')).toBe(true);
    expect(rootEl.style.display).toBe('none');
    expect(shouldResetCanopyOverlay({ overlayActive: false, flashbackActive: false, screen: 'briefing' })).toBe(false);
    // Defensive: an active overlay on any non-mission screen (briefing/pause) is reset.
    expect(shouldResetCanopyOverlay({ overlayActive: true, flashbackActive: false, screen: 'briefing' })).toBe(true);
    expect(
      shouldResetCanopyOverlay({ overlayActive: true, flashbackActive: false, screen: 'mission', paused: true }),
    ).toBe(true);
    overlay.dispose();
    rootEl.remove();
  });
});

describe('Wave 20 QA-3 regression: debrief subtitle matches the active chapter', () => {
  it('shows Piave Mission 1 copy on the Piave debrief (never Prologue)', () => {
    const root = makeRoot();
    const callbacks = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = createInitialGameState();
    state.mission.screen = 'debrief';
    state.mission.state = 'DEBRIEFING';
    setChapter(state, 'piave');
    screens.sync(state, sampleDebriefSummary(), false, null, null);
    const subtitle = root.querySelector('[data-screen="debrief"] [data-role="debrief-subtitle"]')!;
    expect(subtitle.textContent).toBe('Ponte do Piave · Piave, novembro de 1944 · Missão fictícia');
    expect(subtitle.textContent).not.toContain('Prólogo');
    expect(subtitle.textContent).not.toContain('Suzzara');
    root.remove();
  });

  it('uses each chapter mission def for every debrief-capable chapter (prologue/suffolk/piave)', () => {
    const root = makeRoot();
    const callbacks = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state: GameState = createInitialGameState();
    state.mission.screen = 'debrief';
    state.mission.state = 'DEBRIEFING';

    setChapter(state, 'prologue');
    screens.sync(state, sampleDebriefSummary(), false, null, null);
    expect(root.querySelector('[data-screen="debrief"] [data-role="debrief-subtitle"]')!.textContent).toBe(
      'Prólogo: O Depósito de Suzzara · 4 de março de 1945 · Suzzara',
    );

    setChapter(state, 'piave');
    screens.sync(state, sampleDebriefSummary(), false, null, null);
    expect(root.querySelector('[data-screen="debrief"] [data-role="debrief-subtitle"]')!.textContent).toBe(
      'Ponte do Piave · Piave, novembro de 1944 · Missão fictícia',
    );

    state.mission.state = 'SUFFOLK_DEBRIEF';
    setChapter(state, 'suffolk');
    screens.sync(state, null, false, null, null, { suffolkDebrief: SAMPLE_SUFFOLK_DEBRIEF });
    const suffolkSubtitle = root.querySelector(
      '[data-screen="suffolk_debrief"] [data-role="suffolk-debrief-subtitle"]',
    )!;
    expect(suffolkSubtitle.textContent).toBe('Suffolk County Army Air Field · Long Island · 1944');
    expect(suffolkSubtitle.textContent).not.toContain('Prólogo');
    expect(suffolkSubtitle.textContent).not.toContain('Suzzara');
    root.remove();
  });
});

describe('Wave 20 QA-4 regression: briefing slide-1 progress dot is active', () => {
  function assertDots(screens: AppScreens, root: HTMLElement, chapter: 'prologue' | 'suffolk' | 'piave'): void {
    const state = createInitialGameState();
    state.mission.screen = 'briefing';
    setChapter(state, chapter);
    screens.sync(state, null, false, null, null);
    const briefing = root.querySelector<HTMLElement>('[data-screen="briefing"]')!;
    const count = getBriefingSlides(chapter).length;
    const dots = () => Array.from(briefing.querySelectorAll<HTMLElement>('[data-role="cutscene-dots"] .cutscene-dot'));
    expect(dots()).toHaveLength(count);
    // Slide 1: dot 0 active, none done, exactly one active dot.
    expect(dots().filter((d) => d.classList.contains('is-active'))).toHaveLength(1);
    expect(dots()[0]!.classList.contains('is-active')).toBe(true);
    expect(dots().filter((d) => d.classList.contains('is-done'))).toHaveLength(0);
    // Slide 2: dot 0 done, dot 1 active.
    briefing.querySelector<HTMLButtonElement>('[data-role="cutscene-next"]')!.click();
    expect(dots()[0]!.classList.contains('is-done')).toBe(true);
    expect(dots()[1]!.classList.contains('is-active')).toBe(true);
    expect(dots().filter((d) => d.classList.contains('is-active'))).toHaveLength(1);
  }

  it('marks the first dot active on slide 1 for Prologue, Suffolk and Piave briefings', () => {
    for (const chapter of ['prologue', 'suffolk', 'piave'] as const) {
      const root = makeRoot();
      const screens = new AppScreens(root, makeCallbacks());
      assertDots(screens, root, chapter);
      root.remove();
    }
  });

  it('re-applies active dot 0 after switching chapters while briefing stays open', () => {
    const root = makeRoot();
    const screens = new AppScreens(root, makeCallbacks());
    const state = createInitialGameState();
    state.mission.screen = 'briefing';
    setChapter(state, 'prologue');
    screens.sync(state, null, false, null, null);
    const briefing = root.querySelector<HTMLElement>('[data-screen="briefing"]')!;
    // Move to slide 3 so a stale dot index would be visible after the chapter switch.
    briefing.querySelector<HTMLButtonElement>('[data-role="cutscene-next"]')!.click();
    briefing.querySelector<HTMLButtonElement>('[data-role="cutscene-next"]')!.click();
    expect(briefing.querySelector('[data-role="cutscene-eyebrow"]')!.textContent).toBe('SUZZARA · 54ª MISSÃO');

    setChapter(state, 'suffolk');
    screens.sync(state, null, false, null, null);
    const dots = Array.from(briefing.querySelectorAll<HTMLElement>('[data-role="cutscene-dots"] .cutscene-dot'));
    expect(dots).toHaveLength(3);
    expect(dots.filter((d) => d.classList.contains('is-active'))).toHaveLength(1);
    expect(dots[0]!.classList.contains('is-active')).toBe(true);
    expect(briefing.querySelector('[data-role="cutscene-eyebrow"]')!.textContent).toBe(
      'TREINAMENTO · SUFFOLK FIELD',
    );

    setChapter(state, 'piave');
    screens.sync(state, null, false, null, null);
    const piaveDots = Array.from(briefing.querySelectorAll<HTMLElement>('[data-role="cutscene-dots"] .cutscene-dot'));
    expect(piaveDots).toHaveLength(4);
    expect(piaveDots.filter((d) => d.classList.contains('is-active'))).toHaveLength(1);
    expect(piaveDots[0]!.classList.contains('is-active')).toBe(true);
    root.remove();
  });
});
