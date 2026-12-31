// @vitest-environment happy-dom
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { buildWorldRenderState, createInitialGameState } from '../src/core/state.ts';
import { setChapter } from '../src/mission/chapter.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { createSuffolkCombatState } from '../src/mission/suffolkCombat.ts';
import { SUFFOLK_CONFIG, SUFFOLK_RADIO_LINES } from '../src/mission/suffolkConfig.ts';
import { createSuffolkFlowState, showSuffolkBanner } from '../src/mission/suffolkFlow.ts';
import type { SuffolkDebriefView } from '../src/mission/suffolkSession.ts';
import { TouchControls } from '../src/platform/touchControls.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { MemoryStorage } from '../src/save/storage.ts';
import { SUFFOLK_BRIEFING_SLIDES } from '../src/ui/briefingScript.ts';
import { HudShell } from '../src/ui/hud.ts';
import { AppScreens, type ScreenCallbacks } from '../src/ui/screens.ts';
import { buildSuffolkHudOverlay, getSuffolkHint } from '../src/ui/suffolkHud.ts';

function makeCallbacks() {
  const callbacks = {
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
    onPlayBriefingAudio: vi.fn<NonNullable<ScreenCallbacks['onPlayBriefingAudio']>>(),
    onStopBriefingAudio: vi.fn(),
    onRetryBriefingAudio: vi.fn(),
    onGetBriefingAudioTime: vi.fn(() => null),
    onBriefingSlideChime: vi.fn(),
    onFlashbackComplete: vi.fn(),
    onSuffolkContinue: vi.fn(),
  } satisfies ScreenCallbacks;
  return callbacks;
}

function sampleDebrief(overrides: Partial<SuffolkDebriefView> = {}): SuffolkDebriefView {
  return {
    ringsPassed: 4,
    ringsTotal: 4,
    panelsDestroyed: 3,
    panelsTotal: 6,
    panelsRequired: 3,
    bombDistanceM: 4.2,
    bombDirect: true,
    clearancePassed: true,
    missionTimeSec: 125,
    missionTimeText: '02:05',
    score: 5,
    pilotsLost: 0,
    pilotName: 'Ten. Rui Moreira Lima',
    learned: [
      'Decolagem: potência progressiva, eixo na pista e rotação suave',
      'Curvas inclinadas com o nariz no horizonte e recuperação antes do próximo portão',
      'Rajadas curtas de .50 cal corrigindo pelo traçante',
      'Bomba de 500 lb no círculo quadriculado com recuperação acima da altitude mínima',
      'Entrada na final após o último portão',
    ],
    ...overrides,
  };
}

describe('Suffolk spoken orders', () => {
  it.each(['ended', 'timed', 'skip', 'replay'])('returns from the stop reflection to results once (%s)', exit => {
    const root = document.createElement('div');
    const callbacks = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = createInitialGameState();
    setChapter(state, 'suffolk');
    state.mission.screen = 'debrief';
    const sync = () => screens.sync(state, null, false, null, null, {
      suffolkDebrief: sampleDebrief(), replay: exit === 'replay',
    });
    sync();
    expect(callbacks.onPlayBriefingAudio).not.toHaveBeenCalled();
    screens.show('flashback');
    sync();
    const [url, ended] = callbacks.onPlayBriefingAudio.mock.calls[0]!;
    expect(url).toContain('/suzzara/intro_02-suffolk.mp3');
    screens.tickBriefing(8.938);
    expect(root.querySelector('[data-role="fb-caption"]')!.textContent).toBe('E uma guerra inteira pela frente.');
    if (exit === 'skip' || exit === 'replay') screens.skipCutscene();
    else if (exit === 'ended') ended();
    else screens.tickBriefing(2.613);
    expect(screens.isCutsceneActive()).toBe(false);
    ended();
    sync();
    expect(root.querySelector<HTMLElement>('[data-screen="suffolk_debrief"]')!.hidden).toBe(false);
    expect(callbacks.onPlayBriefingAudio).toHaveBeenCalledOnce();
    expect(callbacks.onFlashbackComplete).not.toHaveBeenCalled();
    expect(callbacks.onSuffolkContinue).not.toHaveBeenCalled();
    const next = root.querySelector<HTMLButtonElement>('[data-role="suffolk-continue"]')!;
    expect(next.textContent).toContain(exit === 'replay' ? 'MENU' : 'PIAVE');
    next.click();
    expect(callbacks.onSuffolkContinue).toHaveBeenCalledOnce();
  });

  it('clears each order during its join and waits for launch after the chart', async () => {
    const root = document.createElement('div');
    const callbacks = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = createInitialGameState();
    setChapter(state, 'suffolk');
    state.mission.screen = 'briefing';
    screens.sync(state, null, true);
    root.querySelector('.cutscene-plate.is-active')!.dispatchEvent(new Event('load'));
    await Promise.resolve();
    const launch = root.querySelector<HTMLButtonElement>('[data-role="cutscene-launch"]')!;
    for (const [i, slide] of SUFFOLK_BRIEFING_SLIDES.entries()) {
      expect(launch.hidden).toBe(true);
      screens.tickBriefing(slide.durationSec);
      expect(root.querySelector('[data-role="cutscene-caption"]')!.textContent).toBe('');
      if (i < 2) {
        screens.tickBriefing(0.149);
        expect(callbacks.onPlayBriefingAudio).toHaveBeenCalledTimes(i + 1);
        screens.tickBriefing(0.002);
      }
    }
    expect(launch.hidden).toBe(false);
    expect(callbacks.onLaunch).not.toHaveBeenCalled();
    launch.click();
    expect(callbacks.onLaunch).toHaveBeenCalledOnce();
  });

  it('holds the first order through decode, ignores skipped work and retries from the start', async () => {
    const root = document.createElement('div');
    const callbacks = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = createInitialGameState();
    setChapter(state, 'suffolk');
    state.mission.screen = 'briefing';
    screens.sync(state, null);
    const plate = () => root.querySelector<HTMLImageElement>('.cutscene-plate.is-active')!;
    const loading = root.querySelector<HTMLElement>('.chapter-loading')!;
    const caption = root.querySelector('[data-role="cutscene-caption"]')!;
    let release!: () => void;
    vi.spyOn(plate(), 'decode').mockReturnValueOnce(new Promise<void>(resolve => { release = resolve; }));
    plate().dispatchEvent(new Event('load'));
    screens.tickBriefing(8);
    expect(loading.hidden).toBe(false);
    expect(caption.textContent).toBe('');
    screens.skipCutscene();
    root.querySelector<HTMLButtonElement>('[data-action="replay-briefing"]')!.click();
    release();
    await Promise.resolve();
    expect(callbacks.onPlayBriefingAudio).not.toHaveBeenCalled();
    expect(loading.hidden).toBe(false);
    plate().dispatchEvent(new Event('load'));
    await Promise.resolve();
    expect(loading.hidden).toBe(true);
    expect(caption.textContent).toMatch(/^Hoje você assume/);
    expect(callbacks.onPlayBriefingAudio).toHaveBeenCalledOnce();
    screens.advanceCutscene();
    screens.tickBriefing(4.349);
    expect(caption.textContent).toMatch(/^Após/);
    screens.tickBriefing(0.001);
    expect(caption.textContent).toMatch(/^Sinta/);
  });

  it('holds the last Suffolk drawing until Piave and keeps captions on image timeout', async () => {
    const root = document.createElement('div');
    const callbacks = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = createInitialGameState();
    setChapter(state, 'suffolk');
    state.mission.screen = 'briefing';
    screens.sync(state, null);
    screens.showBriefingSlide(1);
    screens.showBriefingSlide(2);
    state.mission.screen = 'debrief';
    screens.sync(state, null, false, null, null, { suffolkDebrief: sampleDebrief() });
    setChapter(state, 'piave');
    state.mission.screen = 'briefing';
    callbacks.onPlayBriefingAudio.mockClear();
    screens.sync(state, null, false, null, null, { piaveBriefing: { intro: 'opening' } });
    const cut = root.querySelector('[data-role="briefing-cutscene"]')!;
    expect(cut.querySelectorAll('.cutscene-plate[src]')).toHaveLength(0);
    expect(cut.querySelector<HTMLElement>('.piave-stage')!.style.backgroundImage).toContain('suffolk/debrief.webp');
    expect(cut.querySelector('.cutscene-tactical-key')!.textContent).toBe('');
    expect(cut.querySelector('.cutscene-caption')!.textContent).toBe('');
    screens.tickBriefing(15);
    expect(callbacks.onPlayBriefingAudio).toHaveBeenCalledOnce();
    expect(cut.querySelector('.cutscene-caption')!.textContent).toBe('Voei tranquilo.');
    screens.skipCutscene();
    screens.tickBriefing(15);
    expect(cut.querySelector('.cutscene-caption')!.textContent).toContain('Pilotos');
    expect(callbacks.onPlayBriefingAudio).toHaveBeenCalledTimes(2);
    screens.skipCutscene();
    expect(root.querySelector<HTMLElement>('[data-role="briefing-card"]')!.hidden).toBe(false);
  });

  it.each(['ready', 'late', 'reduced'])('checks the hand once on the opening phrase (%s)', async mode => {
    const root = document.createElement('div');
    const callbacks = makeCallbacks();
    let time: number | 'pending' = 'pending';
    const screens = new AppScreens(root, { ...callbacks, onGetBriefingAudioTime: () => time });
    const state = createInitialGameState();
    setChapter(state, 'suffolk');
    state.mission.screen = 'briefing';
    screens.sync(state, null, false, null, null);
    const hand = root.querySelector<HTMLImageElement>('.suffolk-hand')!;
    const master = root.querySelector<HTMLImageElement>('.cutscene-plate.is-active')!;
    master.dispatchEvent(new Event('load'));
    await Promise.resolve();
    Object.defineProperty(master, 'naturalWidth', { value: 1672 });
    Object.defineProperty(hand, 'naturalWidth', { value: 1672 });
    let ready = mode !== 'late';
    Object.defineProperty(hand, 'complete', { get: () => ready });
    const media = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: mode === 'reduced' } as MediaQueryList);
    try {
      const phrase = SUFFOLK_BRIEFING_SLIDES[0]!.captions[0]!;
      screens.tickBriefing(10);
      expect(hand.hidden).toBe(true);
      time = phrase.startSec;
      screens.tickBriefing(0.01);
      expect(root.querySelector('[data-role="cutscene-caption"]')?.textContent).toBe(phrase.text);
      expect(hand.hidden).toBe(mode !== 'ready');
      ready = true;
      time += 1;
      screens.tickBriefing(1);
      expect(hand.hidden).toBe(mode !== 'ready');
      root.querySelector<HTMLButtonElement>('[data-action="cutscene-next"]')!.click();
      expect(hand.hidden).toBe(true);
      expect(root.querySelector('.cutscene-plate.is-active')?.getAttribute('src')).toContain('/opening/suffolk.webp');
    } finally {
      media.mockRestore();
    }
  });

  it('keeps the route and recovery threshold in muted orders after skip', () => {
    const root = document.createElement('div');
    const screens = new AppScreens(root, makeCallbacks());
    const state = createInitialGameState();
    setChapter(state, 'suffolk');
    state.mission.screen = 'briefing';
    screens.sync(state, null, true, null, null);
    screens.showBriefingSlide(2);
    const route = root.querySelector<HTMLImageElement>('.cutscene-plate.is-active')!;
    expect(route.src).toContain('/suffolk/route.svg');
    expect(route.alt).toContain('mar à esquerda');
    root.querySelector<HTMLButtonElement>('[data-action="cutscene-skip"]')!.click();
    for (const selector of ['.cutscene-tactical-key', '[data-role="briefing-card"]']) {
      const orders = root.querySelector(selector)!.textContent!;
      expect(orders).toContain(`${SUFFOLK_CONFIG.ringsRequired} portões em ordem`);
      expect(orders).toContain(`${SUFFOLK_CONFIG.gunneryRequired} dos ${SUFFOLK_CONFIG.gunneryTargets.length} painéis`);
      expect(orders).toContain(`${SUFFOLK_CONFIG.diveRecoverMinAltitudeAgl} m do solo`);
      expect(orders).toContain('final direta. Pouse e pare na pista');
    }
  });
});

describe('Suffolk tutorial debrief screen (AppScreens DOM)', () => {
  it.each([
    ['SUFFOLK_FINAL', 'Pouso em Suffolk'],
    ['SUFFOLK_DEBRIEF', 'Resultados de Suffolk'],
    ['SUFFOLK_DIVE_BOMB', 'Bombardeio'],
  ] as const)('names the stored phase %s after a failed handoff', (phase, destination) => {
    const root = document.createElement('div');
    const state = createInitialGameState();
    setChapter(state, 'suffolk');
    state.mission.screen = 'debrief';
    state.mission.campaignStarted = true;
    Object.assign(state.save, { lastWriteOk: phase === 'SUFFOLK_DEBRIEF', continueVisible: true,
      lastCheckpointId: 'suffolk_takeoff', lastCheckpointState: phase });
    const screens = new AppScreens(root, { ...makeCallbacks(), onSuffolkContinue: () => {
      setChapter(state, 'piave');
      state.mission.screen = 'briefing';
      state.save.lastWriteOk = false;
    } });
    screens.sync(state, null, false, null, null, { suffolkDebrief: sampleDebrief() });
    const alert = root.querySelector<HTMLElement>('[data-screen="suffolk_debrief"] [role="alert"]')!;
    expect(alert.hidden).toBe(phase === 'SUFFOLK_DEBRIEF');
    if (!alert.hidden) expect(alert.textContent).toContain(destination);
    expect(root.textContent).not.toContain('Pontuação segura');
    root.querySelector<HTMLButtonElement>('[data-action="suffolk-continue"]')!.click();
    screens.sync(state, null, false, null, null, { piaveBriefing: { intro: 'opening' } });
    const warning = root.querySelector<HTMLElement>('[data-role="briefing-cutscene"] .briefing-save-warning')!;
    expect(warning.closest('[hidden]')).toBeNull();
    expect(warning.textContent).toContain(destination);
    root.querySelector<HTMLButtonElement>('[data-action="cutscene-skip"]')!.click();
    expect(screens.piave.scene).toBe(0);
    screens.skipCutscene();
    const orders = root.querySelector<HTMLElement>('[data-role="briefing-card"] .briefing-save-warning')!;
    expect(orders.closest('[hidden]')).toBeNull();
    expect(orders.textContent).toContain(destination);
    screens.sync(state, null, false, null, null, { replay: true });
    expect(orders.hidden).toBe(true);
    state.save.lastWriteOk = true;
    screens.sync(state, null);
    expect(orders.hidden).toBe(true);
  });

  it('shows learned controls + safe score and routes CONTINUAR PARA O PIAVE through the callback', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const callbacks = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = createInitialGameState();
    state.mission.screen = 'debrief';
    state.mission.state = 'SUFFOLK_DEBRIEF';
    state.mission.stateLabel = 'Debriefing Suffolk';
    setChapter(state, 'suffolk');

    const pencil = root.querySelector<HTMLImageElement>('.suffolk-pencil')!;
    expect(pencil.hasAttribute('src')).toBe(false);
    screens.sync(state, null, false, null, null, { suffolkDebrief: sampleDebrief() });
    expect(pencil.src).toContain('/suffolk/debrief.webp');
    expect(pencil.hidden).toBe(false);
    const el = root.querySelector<HTMLElement>('[data-screen="suffolk_debrief"]')!;
    expect(el.classList.contains('is-visible')).toBe(true);
    expect(root.querySelector<HTMLElement>('[data-screen="debrief"]')!.classList.contains('is-visible')).toBe(false);
    expect(root.querySelector('[data-role="suffix-debrief-title"]')!.textContent).toBe(
      'TREINAMENTO CONCLUÍDO!',
    );
    const table = root.querySelector('[data-role="suffolk-debrief-table"]')!;
    expect(table.textContent).toContain('Portões costeiros');
    expect(table.textContent).toContain('4/4');
    expect(table.textContent).toContain('Alvos na faixa de tiro');
    expect(table.textContent).toContain('3/6 (mín. 3)');
    expect(table.textContent).toContain('NA MOSCA');
    expect(table.textContent).toContain('02:05');
    expect(table.textContent).toContain('5 pts');
    const learned = root.querySelector('[data-role="suffolk-debrief-learned"]')!;
    expect(learned.querySelectorAll('.tutorial-learned-row')).toHaveLength(5);
    expect(learned.textContent).toContain('Decolagem');
    expect(root.querySelector('[data-role="suffolk-debrief-next"]')!.textContent).toContain('Piave');

    const btn = root.querySelector<HTMLButtonElement>('[data-action="suffolk-continue"]')!;
    btn.click();
    expect(callbacks.onSuffolkContinue).toHaveBeenCalledTimes(1);

    screens.sync(state, null, false, null, null, { replay: true, suffolkDebrief: sampleDebrief() });
    expect(btn.textContent).toBe('MENU PRINCIPAL');
    expect(root.querySelector<HTMLElement>('[data-role="suffolk-debrief-next"]')!.hidden).toBe(true);

    // Piave debriefs still use the original debrief screen.
    setChapter(state, 'piave');
    state.mission.state = 'DEBRIEFING';
    screens.sync(state, null, false, null, null, { suffolkDebrief: null });
    expect(root.querySelector<HTMLElement>('[data-screen="debrief"]')!.classList.contains('is-visible')).toBe(true);
    expect(el.classList.contains('is-visible')).toBe(false);
    root.remove();
  });
});

describe('Suffolk tutorial HUD DOM (HudShell)', () => {
  it.each([[640, 320], [844, 390]])('keeps return bearings clear of the controls at %i × %i', (width, height) => {
    const root = document.createElement('div');
    const controls = document.createElement('div');
    controls.className = 'touch-controls';
    controls.innerHTML = '<div class="touch-stick"></div><div class="touch-throttle"></div>';
    document.body.append(root, controls);
    document.body.classList.add('is-touch', 'touch-active');
    try {
      const state = createInitialGameState();
      const flow = createSuffolkFlowState();
      flow.phase = 'WAYPOINTS';
      const overlay = buildSuffolkHudOverlay(state, createSuffolkCombatState(), flow,
        new THREE.PerspectiveCamera(), width, height, 0);
      const hud = new HudShell(root);
      const bearing = root.querySelector<HTMLElement>('.hud-waypoint')!;
      vi.spyOn(controls.children[0]!, 'getBoundingClientRect').mockReturnValue(new DOMRect(44, height - 145, 124, 124));
      vi.spyOn(controls.children[1]!, 'getBoundingClientRect').mockReturnValue(new DOMRect(width - 206, height - 145, 64, 124));
      const marker = overlay.waypoint!;
      marker.onScreen = false;
      marker.y = height - 84;
      for (const [x, expected] of [[150, 188], [width - 164, width - 226], [width / 2, width / 2]] as const) {
        marker.x = x;
        hud.update(buildWorldRenderState(state, 1), overlay);
        expect(bearing.style.transform).toBe(`translate3d(${expected}px, ${marker.y}px, 0)`);
      }
      overlay.state = 'SUFFOLK_FINAL';
      overlay.radio = { speaker: 'Torre Suffolk', text: 'Alinhe', remainingSec: 2, durationSec: 3 };
      const caption = new DOMRect(176, height - 102, 244, 39);
      vi.spyOn(root.querySelector('.hud-radio')!, 'getBoundingClientRect').mockReturnValue(caption);
      marker.x = 150;
      hud.update(buildWorldRenderState(state, 1), overlay);
      expect(bearing.style.transform).toBe(`translate3d(188px, ${caption.top - 16}px, 0)`);
      expect(bearing.classList.contains('is-visible')).toBe(true);
      marker.onScreen = true;
      marker.x = 188;
      hud.update(buildWorldRenderState(state, 1), overlay);
      expect(bearing.style.transform).toBe(`translate3d(188px, ${marker.y}px, 0)`);
    } finally {
      document.body.classList.remove('is-touch', 'touch-active');
      root.remove();
      controls.remove();
    }
  });

  it('hides an obstructed impact cue and restores its exact position when the controls clear it', () => {
    const root = document.createElement('div');
    const controls = document.createElement('div');
    controls.className = 'touch-controls';
    const stick = document.createElement('div');
    stick.className = 'touch-stick';
    const throttle = document.createElement('div');
    throttle.className = 'touch-throttle';
    controls.append(stick, throttle);
    document.body.append(root, controls);
    document.body.classList.add('is-touch', 'touch-active');
    try {
      const state = createInitialGameState();
      const flow = createSuffolkFlowState();
      flow.phase = 'DIVE_BOMB';
      const overlay = buildSuffolkHudOverlay(
        state, createSuffolkCombatState(), flow, new THREE.PerspectiveCamera(), 640, 320, 0,
      );
      overlay.bombSight = {
        x: 445, y: 210, onScreen: true, angleRad: 0, onTarget: true, released: false,
        releaseCommand: 'CÍRCULO · TOQUE BOMBA', timeSec: 4, showImpactDiamond: true,
      };
      const render = buildWorldRenderState(state, 1);
      const hud = new HudShell(root);
      const sight = root.querySelector<HTMLElement>('.hud-bombsight')!;
      const ring = root.querySelector<HTMLElement>('.hud-bombsight-ring')!;
      const label = root.querySelector<HTMLElement>('.hud-bombsight-label')!;
      vi.spyOn(stick, 'getBoundingClientRect').mockReturnValue(new DOMRect(22, 178, 124, 124));
      const throttleBounds = vi.spyOn(throttle, 'getBoundingClientRect');
      throttleBounds.mockReturnValue(new DOMRect(460, 174, 64, 124));
      const ringBounds = vi.spyOn(ring, 'getBoundingClientRect');
      const labelBounds = vi.spyOn(label, 'getBoundingClientRect');
      ringBounds.mockReturnValue(new DOMRect(435, 200, 20, 20));
      labelBounds.mockReturnValue(new DOMRect(393, 180, 104, 14));

      hud.update(render, overlay);
      expect(ring.classList.contains('is-under-chrome')).toBe(false);
      expect(label.classList.contains('is-under-chrome')).toBe(true);

      throttleBounds.mockReturnValue(new DOMRect(434, 174, 64, 124));
      hud.update(render, overlay);
      expect(ring.classList.contains('is-under-chrome')).toBe(true);
      expect(label.classList.contains('is-under-chrome')).toBe(true);
      expect(root.querySelector('.hud-tip.is-visible')?.textContent).toBe('CÍRCULO · TOQUE BOMBA');

      overlay.bombSight.x = 128;
      ringBounds.mockReturnValue(new DOMRect(118, 200, 20, 20));
      labelBounds.mockReturnValue(new DOMRect(76, 180, 104, 14));
      hud.update(render, overlay);
      expect(ring.classList.contains('is-under-chrome')).toBe(true);
      expect(label.classList.contains('is-under-chrome')).toBe(true);

      overlay.bombSight.x = 320;
      ringBounds.mockReturnValue(new DOMRect(310, 200, 20, 20));
      labelBounds.mockReturnValue(new DOMRect(268, 180, 104, 14));
      hud.update(render, overlay);
      expect(ring.classList.contains('is-under-chrome')).toBe(false);
      expect(label.classList.contains('is-under-chrome')).toBe(false);
      expect(root.querySelector('.hud-tip.is-visible')).toBeNull();
      expect(sight.style.transform).toBe('translate3d(320px, 210px, 0)');

      expect(label.style.translate).toContain('safe-area-inset-left');
      vi.spyOn(root.querySelector('.hud-flight')!, 'getBoundingClientRect')
        .mockReturnValue(new DOMRect(223, 264, 194, 35));
      ringBounds.mockReturnValue(new DOMRect(310, 200, 20, 20));
      labelBounds.mockReturnValue(new DOMRect(268, 263, 104, 14));
      hud.update(render, overlay);
      expect(ring.classList.contains('is-under-chrome')).toBe(false);
      expect(root.querySelector('.hud-tip.is-visible')?.textContent).toBe('CÍRCULO · TOQUE BOMBA');

      overlay.bombSight.onScreen = false;
      hud.update(render, overlay);
      expect(ring.classList.contains('is-under-chrome')).toBe(true);
      expect(label.classList.contains('is-under-chrome')).toBe(true);

      overlay.bombSight.showImpactDiamond = false;
      hud.update(render, overlay);
      expect(ring.classList.contains('is-under-chrome')).toBe(false);
      expect(label.classList.contains('is-under-chrome')).toBe(false);
    } finally {
      document.body.classList.remove('is-touch', 'touch-active');
      root.remove();
      controls.remove();
    }
  });

  it('shows only the current tutorial task and keeps the control tip and radio caption', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const hud = new HudShell(root, {});
    const state = createInitialGameState();
    state.mission.state = 'SUFFOLK_TAKEOFF';
    state.mission.stateLabel = 'Decolagem Suffolk';
    setChapter(state, 'suffolk');
    const combat = createSuffolkCombatState();
    const flow = createSuffolkFlowState();
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 6000);
    camera.position.set(0, 3, -430);
    camera.lookAt(0, 3, 100);
    camera.updateMatrixWorld();

    // Runway takeoff pose.
    const p = state.player;
    p.pos.x = SUFFOLK_CONFIG.takeoffSpawn.x;
    p.pos.y = SUFFOLK_CONFIG.takeoffSpawn.y;
    p.pos.z = SUFFOLK_CONFIG.takeoffSpawn.z;
    p.prevPos.x = p.pos.x;
    p.prevPos.y = p.pos.y;
    p.prevPos.z = p.pos.z;
    p.isOnGround = true;
    p.speed = 0;
    p.throttle = SUFFOLK_CONFIG.takeoffSpawnThrottle;
    state.mission.stateLabel = 'Decolagem Suffolk';

    const render = buildWorldRenderState(state, 1);
    const takeoffOverlay = buildSuffolkHudOverlay(state, combat, flow, camera, 1280, 720, 0, false, {
      mode: 'keyboard',
    });
    hud.update(render, { ...takeoffOverlay, tip: takeoffOverlay.lesson ?? null });
    const labels = Array.from(root.querySelectorAll('.hud-objective-label')).map((n) => n.textContent);
    expect(labels).toEqual(['Decolar']);
    expect(root.querySelector('.hud-hint')).toBeNull();
    const tip = root.querySelector<HTMLElement>('.hud-tip')!;
    expect(tip.classList.contains('is-visible')).toBe(true);
    expect(tip.textContent).toBe(getSuffolkHint('TAKEOFF', 'keyboard'));
    expect(tip.textContent).toContain('Shift/F');
    // Objective row keeps copy-only labels; control hints live in the tip line.
    expect(root.querySelector('.hud-objective.is-active .hud-objective-detail')!.textContent).toBe('');
    expect(root.querySelector('.hud-objective.is-active .hud-objective-label')!.textContent).toBe(
      'Decolar',
    );

    // GUNNERY phase: row counters update, radio caption and touch tip render.
    flow.phase = 'GUNNERY';
    flow.nextRingIndex = 4;
    flow.radio = { ...SUFFOLK_RADIO_LINES.suf_gunnery, remainingSec: 6 };
    showSuffolkBanner(flow, 'OBJETIVO', 'Rajadas curtas nos alvos de madeira (0/3)');
    combat.panels[0]!.destroyed = true;
    state.mission.state = 'SUFFOLK_GUNNERY';
    state.mission.stateLabel = 'Faixa de Tiro';
    p.isOnGround = false;
    p.speed = SUFFOLK_CONFIG.airborneSpawnSpeed;
    p.pos.y = 125;
    p.pos.z = 2350;
    p.prevPos.y = p.pos.y;
    p.prevPos.z = p.pos.z;
    const gunOverlay = buildSuffolkHudOverlay(state, combat, flow, camera, 1280, 720, 0, false, {
      mode: 'touch',
    });
    hud.update(buildWorldRenderState(state, 1), { ...gunOverlay, tip: gunOverlay.lesson ?? null });
    const rows = Array.from(root.querySelectorAll('.hud-objective'));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.querySelector('.hud-objective-label')!.textContent).toBe('Destruir alvos');
    expect(rows[0]!.querySelector('.hud-objective-detail')!.textContent).toBe('1/3');
    expect(gunOverlay.primaryObjectives[1]!.done).toBe(true);
    expect(root.querySelector('.hud-radio-text')!.textContent).toBe(
      'Excelente controle! Faixa de tiro liberada. Mire nos alvos de madeira e dispare rajadas curtas de metralhadora.',
    );
    const touchTip = root.querySelector<HTMLElement>('.hud-tip')!;
    expect(touchTip.textContent).toContain('FOGO');
    expect(touchTip.textContent).toBe(getSuffolkHint('GUNNERY', 'touch'));
    expect(root.querySelector('.hud-banner.is-visible')).toBeNull();
    root.remove();
  });
});

it('drops held stick and throttle pointers at the runway revision and accepts fresh braking', () => {
  const state = createInitialGameState();
  const session = createMissionSession(state);
  session.newGame('suffolk');
  session.launchMission();
  session.suffolk.flow.phase = 'CLEARANCE';
  const gate = SUFFOLK_CONFIG.clearanceRing;
  state.player.pos = { x: gate.x, y: gate.y, z: gate.z };
  state.player.isOnGround = false;
  state.player.takeoffMode = false;
  state.player.speed = 55;
  const touch = new TouchControls(document.createElement('div'), {
    getThrottle: () => state.player.throttle,
    base: { sample: createFlightInput },
  });
  try {
    touch.setVisible(true);
    const stick = touch.root.querySelector<HTMLElement>('.touch-stick')!;
    const lever = touch.root.querySelector<HTMLElement>('.touch-throttle')!;
    vi.spyOn(lever, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 20, 100));
    stick.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, clientX: 100 }));
    lever.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2, clientY: 0 }));
    const held = touch.sample(FIXED_DT);
    expect(held).toMatchObject({ roll: 1, throttleDelta: 1 });
    const revision = session.suffolk.runwaySpawnRevision;
    session.step(FIXED_DT, held);
    expect(session.suffolk.runwaySpawnRevision).toBe(revision + 1);
    touch.clearHeldActions();
    touch.syncThrottle();
    stick.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 100 }));
    lever.dispatchEvent(new PointerEvent('pointermove', { pointerId: 2, clientY: 0 }));
    expect(touch.sample(FIXED_DT)).toEqual(createFlightInput());
    lever.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 3, clientY: 100 }));
    expect(touch.sample(FIXED_DT).throttleDelta).toBe(-1);
  } finally {
    touch.dispose();
  }
});

it('opens the landing instructions and retries final through the pause screen', () => {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const state = createInitialGameState();
  const storage = new MemoryStorage();
  const session = createMissionSession(state, { saveManager: new SaveManager(storage) });
  session.newGame('suffolk');
  session.launchMission();
  session.suffolk.flow.phase = 'CLEARANCE';
  const cue = SUFFOLK_RADIO_LINES.suf_clearance;
  session.suffolk.flow.radio = { ...cue, remainingSec: cue.durationSec };
  const ring = SUFFOLK_CONFIG.clearanceRing;
  state.player.pos = { x: ring.x, y: ring.y, z: ring.z };
  state.player.isOnGround = false;
  session.step(FIXED_DT, createFlightInput());
  expect(session.suffolk.phase).toBe('FINAL');
  expect(session.suffolk.flow.radio).toMatchObject(SUFFOLK_RADIO_LINES.suf_final);
  for (let frame = 0; frame < 12; frame++) session.step(FIXED_DT, createFlightInput());
  expect(session.pause()).toBe(true);
  state.player.pos.x = 12;

  const callbacks = makeCallbacks();
  callbacks.onRestartCheckpoint.mockImplementation(() => { session.restartCheckpointFromPause(); });
  const screens = new AppScreens(root, callbacks);
  const overlay = buildSuffolkHudOverlay(state, session.suffolk.combat, session.suffolk.flow,
    new THREE.PerspectiveCamera(), 640, 320, 0, true, { mode: 'touch' });
  expect(overlay.radio).toMatchObject({ speaker: 'Torre Suffolk', text: SUFFOLK_RADIO_LINES.suf_final.text });
  expect(overlay.waypoint?.label).toBe('PISTA');
  screens.sync(state, null, true, null, null, { pauseDetails: { ...overlay, recentRadio: [] } });
  root.querySelector<HTMLButtonElement>('[data-action="pause-details"]')!.click();
  expect(root.querySelector('[data-role="pause-task"]')?.textContent).toBe('Nivele as asas e alinhe com a pista');
  expect(root.querySelector('[data-role="pause-instruction"]')?.textContent).toContain('arraste a manete');
  expect(root.querySelector('[data-role="pause-instruction"]')?.textContent).toContain('arremeta com potência máxima');
  expect(root.querySelector('[data-role="pause-objectives"]')?.textContent).toContain('Pousar e parar na pista');
  root.querySelector<HTMLButtonElement>('[data-action="restart-checkpoint"]')!.click();
  expect(document.activeElement).toBe(root.querySelector('[data-action="confirm-cancel"]'));
  root.querySelector<HTMLButtonElement>('[data-action="confirm-accept"]')!.click();
  expect(session.suffolk.phase).toBe('FINAL');
  expect(state.player.pos.x).toBe(0);
  expect(state.mission.paused).toBe(false);
  expect(state.mission.deathsAtCheckpoint).toBe(0);
  root.remove();
});

it('shows Suffolk shortages before gunnery and rewinds without losing a pilot', () => {
  const root = document.createElement('div');
  const state = createInitialGameState();
  const session = createMissionSession(state);
  session.newGame('suffolk');
  session.launchMission();
  state.player.ammo = 8;
  session.suffolk.combat.bombsRemaining = 0;
  session.step(FIXED_DT, createFlightInput());
  const screens = new AppScreens(root, {
    ...makeCallbacks(),
    onRewindCheckpoint: () => session.returnToCheckpointFromOutOfOrdnance(),
  });
  screens.sync(state, null, false, session.getOrdnanceStatus());
  const card = root.querySelector<HTMLElement>('[data-screen="out_of_ordnance"]')!;
  expect(card.classList.contains('is-visible')).toBe(true);
  expect(card.textContent).toContain('Painéis');
  expect(card.textContent).not.toContain('ponte');
  card.querySelector<HTMLButtonElement>('[data-action="rewind-checkpoint"]')!.click();
  screens.sync(state, null);
  expect(card.classList.contains('is-visible')).toBe(false);
  expect(state.mission).toMatchObject({ screen: 'mission', pilotIndex: 0, deathsAtCheckpoint: 0 });
  expect(state.player.ammo).toBe(state.player.maxAmmo);
});
