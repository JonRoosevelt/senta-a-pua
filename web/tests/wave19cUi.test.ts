// @vitest-environment happy-dom
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { selectGunAim } from '../src/combat/weapons.ts';
import { availableInputModes, resolveInputMode } from '../src/core/input.ts';
import { buildWorldRenderState, createInitialGameState, type GameState } from '../src/core/state.ts';
import { setChapter } from '../src/mission/chapter.ts';
import { computeMissionRating } from '../src/mission/rules.ts';
import { createMissionSession } from '../src/mission/session.ts';
import type { DebriefSummary } from '../src/mission/session.ts';
import type { SuffolkDebriefView } from '../src/mission/suffolkSession.ts';
import { createMissionFlowState, playRadio, RADIO_LINES } from '../src/mission/missionFlow.ts';
import { createPrologueCombatState, flakCenter } from '../src/mission/prologueCombat.ts';
import { createPrologueFlowState } from '../src/mission/prologueFlow.ts';
import { createSuffolkCombatState } from '../src/mission/suffolkCombat.ts';
import { SUFFOLK_CONFIG } from '../src/mission/suffolkConfig.ts';
import { createSuffolkFlowState } from '../src/mission/suffolkFlow.ts';
import { buildPrologueHudOverlay } from '../src/ui/prologueHud.ts';
import { buildSuffolkHudOverlay } from '../src/ui/suffolkHud.ts';
import { HudShell } from '../src/ui/hud.ts';
import { buildHudOverlay } from '../src/ui/hudData.ts';
import { AppScreens, type ScreenCallbacks } from '../src/ui/screens.ts';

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

describe('Wave 19C identity emblems (happy-dom)', () => {
  it('places Senta a Pua, Brazil flag and FAB roundel on the main menu and keeps NOVO JOGO clickable', () => {
    const root = makeRoot();
    const callbacks = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = createInitialGameState();
    state.mission.screen = 'menu';
    screens.sync(state, null, false, null, null);
    const menu = root.querySelector<HTMLElement>('[data-screen="menu"]')!;
    expect(menu.classList.contains('is-visible')).toBe(true);
    const emblem = menu.querySelector<HTMLImageElement>('[data-role="menu-emblem"]')!;
    expect(emblem.getAttribute('src')).toContain('/emblems/emblem_senta_a_pua.png');
    expect(emblem.classList.contains('menu-emblem')).toBe(true);
    const flag = menu.querySelector<HTMLImageElement>('[data-role="menu-flag"]')!;
    expect(flag.getAttribute('src')).toContain('/emblems/flag_brazil_1944.png');
    const fab = menu.querySelector<HTMLImageElement>('[data-role="menu-fab"]')!;
    expect(fab.getAttribute('src')).toContain('/emblems/emblem_fab_roundel.png');
    const headingRow = menu.querySelector('.menu-header-row')!;
    expect(headingRow.contains(emblem)).toBe(true);
    expect(emblem.alt).toContain('Senta a Pua!');
    const taglineRow = menu.querySelector('.menu-tagline-row')!;
    expect(taglineRow.contains(flag)).toBe(true);
    expect(taglineRow.contains(fab)).toBe(true);
    expect(taglineRow.textContent).toContain('Campanha da Itália');
    expect(menu.querySelector('[data-action="continue"]')).not.toBeNull();
    menu.querySelector<HTMLButtonElement>('[data-action="new-game"]')!.click();
    expect(callbacks.onNewGame).toHaveBeenCalledTimes(1);
    root.remove();
  });

  it('keeps FAB roundel + Brazil flag in the briefing topbar and Senta a Pua on the briefing card header', () => {
    const root = makeRoot();
    const callbacks = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = createInitialGameState();
    state.mission.screen = 'briefing';
    setChapter(state, 'piave');
    screens.sync(state, null, false, null, null);
    const briefing = root.querySelector<HTMLElement>('[data-screen="briefing"]')!;
    const eyebrow = briefing.querySelector('[data-role="cutscene-eyebrow"]')!.parentElement!;
    const miniEmblem = eyebrow.querySelector<HTMLImageElement>('.cutscene-mini-emblem')!;
    const miniFlag = eyebrow.querySelector<HTMLImageElement>('.cutscene-mini-flag')!;
    expect(miniEmblem.getAttribute('src')).toContain('/emblems/emblem_fab_roundel.png');
    expect(miniFlag.getAttribute('src')).toContain('/emblems/flag_brazil_1944.png');
    expect(eyebrow.textContent).toContain('PONTE DO PIAVE · MISSÃO FICTÍCIA');
    // Topbar controls remain separate from the emblem cluster.
    expect(briefing.querySelector('[data-role="cutscene-sound"]')).not.toBeNull();
    expect(briefing.querySelector('[data-action="cutscene-skip"]')).not.toBeNull();
    const cardEmblem = briefing.querySelector<HTMLImageElement>('.briefing-card .briefing-card-emblem')!;
    expect(cardEmblem.getAttribute('src')).toContain('/emblems/emblem_senta_a_pua.png');
    root.remove();
  });

  it('maps the four Luz flashback beats: blast watermark, Realengo Army+Brazil, FAB roundel, Suffolk title card', () => {
    const root = makeRoot();
    const callbacks = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = createInitialGameState();
    state.mission.screen = 'mission';
    state.mission.state = 'FLASHBACK_LIFE';
    setChapter(state, 'prologue');
    screens.sync(state, null, false, null, null, { flashbackActive: true });
    const fb = root.querySelector<HTMLElement>('[data-screen="flashback"]')!;
    const emblem = () => fb.querySelector<HTMLImageElement>('[data-role="fb-emblem"]')!.getAttribute('src') ?? '';
    const flag = () => fb.querySelector<HTMLImageElement>('[data-role="fb-flag"]')!;
    const next = () => fb.querySelector<HTMLButtonElement>('[data-role="fb-next"]')!.click();
    const slide = () => fb.querySelector('[data-role="flashback-cutscene"]')!.getAttribute('data-slide');

    // Beat 1 — blast: Senta a Pua watermark pill.
    expect(slide()).toBe('0');
    expect(emblem()).toContain('/emblems/emblem_senta_a_pua.png');
    expect(fb.querySelector('[data-role="fb-badge-label"]')!.textContent).toBe('SENTA A PUA!');
    // Bottom subtitle zone present (safe-area container, separate from badges).
    expect(fb.querySelector('.cutscene-bottom [data-role="fb-caption"]')).not.toBeNull();

    // Beat 3 — Realengo: Exército Brasileiro 64 badge + Brazil flag pill.
    next();
    next();
    expect(slide()).toBe('2');
    expect(emblem()).toContain('/emblems/emblem_exercito_brasileiro.png');
    expect(flag().hidden).toBe(false);
    expect(flag().getAttribute('src')).toContain('/emblems/flag_brazil_1944.png');
    expect(fb.querySelector('[data-role="fb-badge-label"]')!.textContent).toBe('ESCOLA MILITAR DE REALENGO · 1937');

    next();
    expect(slide()).toBe('3');
    expect(fb.querySelector('[data-role="fb-badge-label"]')!.textContent).toBe('MARIA INAH');
    next();
    expect(emblem()).toContain('/emblems/emblem_fab_roundel.png');
    expect(fb.querySelector('[data-role="fb-badge-label"]')!.textContent).toBe('FORÇA AÉREA BRASILEIRA');

    next();
    screens.tickBriefing(5.505);
    expect(slide()).toBe('5');
    expect(emblem()).toContain('/emblems/emblem_senta_a_pua.png');
    expect(fb.querySelectorAll('[data-role="fb-titlecard"]:not([hidden])')).toHaveLength(1);
    expect(fb.querySelector<HTMLDivElement>('[data-role="fb-titlecard"]')!.hidden).toBe(false);
    expect(fb.querySelector('[data-role="fb-titlecard"]')!.textContent).toBe('Suffolk · Agosto de 1944');
    expect(fb.querySelector<HTMLImageElement>('[data-role="fb-flag"]')!.hidden).toBe(false);
    expect(fb.querySelector<HTMLImageElement>('[data-role="fb-flag2"]')!.hidden).toBe(false);
    root.remove();
  });

  it('matches the Luz Section 5 emblem size contract in CSS (72/54 menu, 24/28x18 topbar, 56 card, 64 flashback, 60 debrief, 20 HUD)', async () => {
    const fs = (await import(/* @vite-ignore */ 'node:fs')) as { readFileSync(p: string, enc: string): string };
    const path = (await import(/* @vite-ignore */ 'node:path')) as { resolve(...parts: string[]): string };
    const screensCss = fs.readFileSync(path.resolve(process.cwd(), 'src/ui/screens.css'), 'utf8');
    const hudCss = fs.readFileSync(path.resolve(process.cwd(), 'src/ui/hud.css'), 'utf8');
    const rule = (css: string, selector: string): string => {
      const idx = css.indexOf(`${selector} {`);
      expect(idx, selector).toBeGreaterThanOrEqual(0);
      return css.slice(idx, css.indexOf('}', idx));
    };
    const results = rule(screensCss, '.screen--suffolk-debrief.is-visible');
    expect(results).toContain('animation: none');
    expect(results).toMatch(/background: #[0-9a-f]{6};/i);
    expect(rule(screensCss, '.menu-emblem')).toContain('width: 72px');
    expect(rule(screensCss, '.menu-emblem')).toContain('height: 72px');
    expect(rule(screensCss, '.menu-flag')).toContain('width: 28px');
    expect(rule(screensCss, '.menu-flag')).toContain('height: 18px');
    expect(rule(screensCss, '.menu-fab')).toContain('width: 22px');
    expect(rule(screensCss, '.cutscene-mini-emblem')).toContain('width: 24px');
    expect(rule(screensCss, '.cutscene-mini-flag')).toContain('width: 28px');
    expect(rule(screensCss, '.briefing-card-emblem')).toContain('width: 56px');
    expect(rule(screensCss, '.flashback-badge-emblem')).toContain('width: 64px');
    expect(rule(screensCss, '.debrief-emblem')).toContain('width: 60px');
    expect(rule(screensCss, '.debrief-flag')).toContain('width: 20px');
    expect(rule(screensCss, '.pause-card')).toContain('overflow-y: auto');
    expect(rule(screensCss, '.pause-resume')).toContain('position: sticky');
    expect(rule(hudCss, '.hud-state-emblem')).toContain('width: 20px');
    expect(rule(hudCss, '.hud-state-emblem')).toContain('opacity: 0.85');
    // Mobile landscape rules keep the menu emblem 54px and keep the menu compact.
    const mobileStart = screensCss.lastIndexOf('@media (max-width: 900px), (max-height: 560px)');
    expect(mobileStart).toBeGreaterThan(-1);
    const tail = screensCss.slice(mobileStart);
    expect(tail).toContain('.menu-emblem');
    expect(tail).toContain('width: 54px');
  });

  it('renders the 20x20 FAB roundel beside the current flight task', () => {
    const root = makeRoot();
    const hud = new HudShell(root, {});
    const state = createInitialGameState();
    state.mission.screen = 'mission';
    state.mission.state = 'NAVIGATE';
    state.mission.stateLabel = 'Navegação';
    const session = createMissionSession(state);
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 12000);
    camera.position.set(0, 120, 1000);
    camera.lookAt(0, 100, 2450);
    camera.updateMatrixWorld();
    const overlay = buildHudOverlay(
      state,
      session.combat,
      createMissionFlowState('NAVIGATE'),
      camera,
      1280,
      720,
      0,
    );
    hud.update(buildWorldRenderState(state, 1), overlay);
    const head = root.querySelector('.hud-state-head')!;
    const emblem = head.querySelector<HTMLImageElement>('[data-role="hud-state-emblem"]')!;
    expect(emblem).not.toBeNull();
    expect(emblem.getAttribute('src')).toContain('/emblems/emblem_fab_roundel.png');
    expect(emblem.classList.contains('hud-state-emblem')).toBe(true);
    expect(head.querySelector('.hud-objective-label')!.textContent).toBe('Siga a curva dos trilhos até a ponte.');
    // Emblem lives in the top-left state badge, never inside touch controls.
    expect(root.querySelector('.touch-controls [data-role="hud-state-emblem"]')).toBeNull();
    root.remove();
  });

  it('places the Senta a Pua emblem and Brazil-flag pilot badge on Piave and Suffolk debriefs', () => {
    const root = makeRoot();
    const callbacks = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = createInitialGameState();
    state.mission.screen = 'debrief';
    state.mission.state = 'DEBRIEFING';
    setChapter(state, 'piave');
    screens.sync(state, sampleDebriefSummary(), false, null, null);
    const piaveDebrief = root.querySelector<HTMLElement>('[data-screen="debrief"]')!;
    expect(piaveDebrief.classList.contains('is-visible')).toBe(true);
    expect(root.querySelector<HTMLImageElement>('[data-role="debrief-emblem"]')!.getAttribute('src')).toContain(
      '/emblems/emblem_senta_a_pua.png',
    );
    expect(root.querySelector<HTMLImageElement>('[data-role="debrief-flag"]')!.getAttribute('src')).toContain(
      '/emblems/flag_brazil_1944.png',
    );
    const pilot = root.querySelector('[data-role="debrief-pilot"]')!;
    expect(pilot.textContent).toContain('Seu voo');
    expect(pilot.textContent).toContain('Pilotos restantes: 6/6');
    expect(root.querySelector('[data-role="debrief-title"]')!.textContent).toBe('MISSÃO CUMPRIDA!');

    // Suffolk tutorial debrief reuses the same 60px Senta a Pua stamp + Brazil flag pilot badge.
    state.mission.screen = 'debrief';
    state.mission.state = 'SUFFOLK_DEBRIEF';
    setChapter(state, 'suffolk');
    screens.sync(state, null, false, null, null, { suffolkDebrief: SAMPLE_SUFFOLK_DEBRIEF });
    const suffolkDebrief = root.querySelector<HTMLElement>('[data-screen="suffolk_debrief"]')!;
    expect(suffolkDebrief.classList.contains('is-visible')).toBe(true);
    expect(
      root.querySelector<HTMLImageElement>('[data-role="suffolk-debrief-emblem"]')!.getAttribute('src'),
    ).toContain('/emblems/emblem_senta_a_pua.png');
    expect(
      root.querySelector<HTMLImageElement>('[data-role="suffolk-debrief-flag"]')!.getAttribute('src'),
    ).toContain('/emblems/flag_brazil_1944.png');
    const suffolkPilot = root.querySelector('[data-role="suffolk-debrief-pilot"]')!;
    expect(suffolkPilot.textContent).toContain('Seu voo');
    expect(suffolkPilot.textContent).toContain('0 BAIXAS');
    root.remove();
  });

  it('replaces the on-screen Prologue Flak target with the lead circle', () => {
    const root = makeRoot();
    const hud = new HudShell(root, {});
    const state = createInitialGameState();
    state.mission.screen = 'mission';
    state.mission.state = 'PROLOGUE_SUPPRESS_FLAK';
    state.mission.stateLabel = 'Canhões';
    const p = state.player;
    p.isOnGround = false;
    p.takeoffMode = false;
    p.altitudeAgl = 160;
    p.pos.x = -20;
    p.pos.y = 160;
    p.pos.z = 1450;
    p.prevPos.x = -20;
    p.prevPos.y = 160;
    p.prevPos.z = 1450;
    p.rotationDeg.x = 0;
    p.rotationDeg.y = 180;
    p.rotationDeg.z = 0;
    p.speed = 62;
    p.velocity.x = 0;
    p.velocity.y = 0;
    p.velocity.z = 62;
    const combat = createPrologueCombatState();
    const flow = createPrologueFlowState();
    flow.phase = 'SUPPRESS_FLAK';
    const west = flakCenter(combat.flaks[0]!);
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 12000);
    camera.position.set(-20, 165, 1430);
    camera.lookAt(west.x, west.y, west.z);
    camera.updateMatrixWorld();
    const overlay = buildPrologueHudOverlay(state, combat, flow, camera, 1280, 720, 0, false);
    hud.update(buildWorldRenderState(state, 1), overlay);
    expect(root.querySelector<HTMLImageElement>('[data-role="hud-state-emblem"]')!.getAttribute('src')).toContain(
      '/emblems/emblem_fab_roundel.png',
    );
    const targetLabel = root.querySelector('.hud-target-label')!;
    expect(targetLabel.textContent).toMatch(/^CANHÃO · /);
    expect(root.querySelector('.hud-target')!.classList.contains('is-visible')).toBe(true);
    expect(root.querySelector('.hud-target')!.classList.contains('is-label-suppressed')).toBe(false);
    expect(root.querySelector('.hud-gun-sight.is-visible')).toBeNull();

    const dx = west.x - p.pos.x;
    const dy = west.y - p.pos.y;
    const dz = west.z - p.pos.z;
    p.rotationDeg.x = THREE.MathUtils.radToDeg(Math.atan2(dy, Math.hypot(dx, dz)));
    p.rotationDeg.y = THREE.MathUtils.radToDeg(Math.atan2(-dx, -dz));
    combat.gunAim = selectGunAim(p, [{ id: 'flak:pro_flak_w', pos: west }]);
    hud.update(buildWorldRenderState(state, 1), buildPrologueHudOverlay(state, combat, flow, camera, 1280, 720, 0, false));
    expect(root.querySelector('.hud-target.is-visible')).toBeNull();
    expect(root.querySelector('.hud-gun-sight.is-visible.is-aligned')?.textContent).toBe('CANHÃO');
    root.remove();
  });

  it('shows the bound pause hint at both Suffolk launch actions and recovers the exercise in pause', () => {
    const root = makeRoot();
    const callbacks = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = createInitialGameState();
    const touch = { mode: 'touch' as const, brand: 'generic' as const, connected: false, available: ['touch' as const] };
    const recovery = `Ao soltar a bomba, puxe para cima. Alcance pelo menos ${SUFFOLK_CONFIG.diveRecoverMinAltitudeAgl} m do solo.`;
    setChapter(state, 'suffolk');
    state.mission.screen = 'briefing';
    screens.sync(state, null, false, null, touch);
    const cutsceneHint = root.querySelector<HTMLElement>('[data-role="cutscene-pause-hint"]')!;
    const cutsceneLaunch = root.querySelector<HTMLButtonElement>('[data-role="cutscene-launch"]')!;
    expect(cutsceneHint.hidden).toBe(true);
    screens.showBriefingSlide(2);
    expect(cutsceneLaunch.hidden).toBe(true);
    vi.mocked(callbacks.onPlayBriefingAudio!).mock.calls.at(-1)![1]();
    expect(cutsceneLaunch.hidden).toBe(false);
    expect(cutsceneHint.hidden).toBe(false);
    expect(cutsceneHint.textContent).toBe('Pausa para ver objetivos e controles (II).');
    expect(root.querySelector('.cutscene-tactical-key')?.textContent).toContain(
      `Solte a bomba no quadriculado. Suba já a ${SUFFOLK_CONFIG.diveRecoverMinAltitudeAgl} m do solo.`,
    );
    cutsceneLaunch.click();
    root.querySelector<HTMLButtonElement>('[data-action="cutscene-skip"]')!.click();
    const card = root.querySelector<HTMLElement>('[data-role="briefing-card"]')!;
    expect(card.hidden).toBe(false);
    expect(card.querySelector('[data-role="briefing-pause-hint"]')?.textContent).toBe(cutsceneHint.textContent);
    card.querySelector<HTMLButtonElement>('[data-action="launch"]')!.click();
    expect(callbacks.onLaunch).toHaveBeenCalledTimes(2);

    state.mission.screen = 'mission';
    state.mission.paused = true;
    const flow = createSuffolkFlowState();
    flow.phase = 'DIVE_BOMB';
    const overlay = buildSuffolkHudOverlay(
      state, createSuffolkCombatState(), flow, new THREE.PerspectiveCamera(), 640, 320, 0,
    );
    expect(overlay.tip).toBeNull();
    screens.sync(state, null, false, null, touch, { pauseDetails: { ...overlay, recentRadio: [] } });
    expect(root.querySelector('[data-role="pause-rules-lines"]')?.textContent).toContain(recovery);
    root.querySelector<HTMLButtonElement>('[aria-controls="pause-controls"]')!.click();
    const settings = root.querySelector<HTMLElement>('[data-screen="settings"]')!;
    expect(settings.hidden).toBe(false);
    expect(settings.textContent).toContain('Ponha o losango no círculo');
    expect(settings.textContent).toContain('Pausar');
    expect(settings.textContent).toContain('II');
    root.remove();
  });

  it('updates briefing and pause bindings when a preferred Xbox pad reconnects', () => {
    const root = makeRoot();
    const screens = new AppScreens(root, makeCallbacks());
    const state = createInitialGameState();
    const available = availableInputModes({ keyboard: true, touch: false });
    const preferredMode = 'gamepad';
    const sync = (connected: boolean): void => {
      const mode = resolveInputMode({ stored: preferredMode, available, connected, touch: false });
      screens.sync(state, null, false, null, { mode, preferredMode, available, connected, brand: 'xbox' });
    };

    state.mission.screen = 'briefing';
    sync(false);
    expect(root.querySelector('[data-role="cutscene-pause-hint"]')?.textContent).toContain('(Esc)');
    sync(true);
    expect(root.querySelector('[data-role="cutscene-pause-hint"]')?.textContent).toContain('(MENU)');

    state.mission.screen = 'mission';
    state.mission.paused = true;
    sync(true);
    root.querySelector<HTMLButtonElement>('[aria-controls="pause-controls"]')!.click();
    const settings = root.querySelector<HTMLElement>('[data-screen="settings"]')!;
    expect(settings.hidden).toBe(false);
    expect(settings.textContent).toContain('MENU');
    sync(false);
    expect(settings.textContent).toContain('Controle desconectado');
    // Close settings back to pause root to verify single DOM focus on pause navigation.
    root.querySelector<HTMLButtonElement>('[data-action="settings-back"]')!.click();

    screens.handleGamepadNav(1);
    expect(root.querySelector('.is-gamepad-focus')).toBe(document.activeElement);
    const radioTab = root.querySelector<HTMLButtonElement>('[aria-controls="pause-radio"]')!;
    screens.onMenuDeviceChange('keyboard');
    radioTab.focus();
    expect(document.activeElement).toBe(radioTab);
    expect(root.querySelector('.is-gamepad-focus')).toBeNull();
    root.remove();
  });

  it('yields the task to an overlapping muted caption and restores the current task', () => {
    const root = makeRoot();
    const hud = new HudShell(root);
    const state = createInitialGameState();
    const flow = createMissionFlowState('ATTACK_TARGET');
    const session = createMissionSession(state);
    playRadio(flow, RADIO_LINES.wingFlak);
    playRadio(flow, RADIO_LINES.egress);
    const overlay = buildHudOverlay(state, session.combat, flow, new THREE.PerspectiveCamera(), 640, 320, 0, true);
    const task = root.querySelector<HTMLElement>('.hud-state')!;
    const radio = root.querySelector<HTMLElement>('.hud-radio')!;
    vi.spyOn(task, 'getBoundingClientRect').mockReturnValue(new DOMRect(14, 52, 248, 25));
    Object.defineProperties(radio, { clientHeight: { value: 44 }, scrollHeight: { value: 88 } });
    const radioBounds = vi.spyOn(radio, 'getBoundingClientRect').mockReturnValue(new DOMRect(179, 10, 282, 69));
    const renderState = buildWorldRenderState(state, 1);
    hud.update(renderState, overlay);

    expect(radio.querySelector('.hud-radio-tag')?.textContent).toBe('[Ala 3]');
    expect(radio.querySelector('.hud-radio-text')?.textContent).toBe(RADIO_LINES.wingFlak.text);
    expect(radio.classList.contains('is-visible')).toBe(true);
    expect(task.style.visibility).toBe('hidden');

    expect(radio.scrollTop).toBe(0);
    overlay.radio!.remainingSec = overlay.radio!.durationSec / 4;
    hud.update(renderState, overlay);
    expect(radio.scrollTop).toBe(44);

    const muteHint = root.querySelector('.hud-mute')!;
    expect(muteHint.classList.contains('is-visible')).toBe(true);
    hud.update(renderState, overlay, 'touch');
    expect(muteHint.classList.contains('is-visible')).toBe(false);
    expect(radio.classList.contains('is-visible')).toBe(true);
    expect(radio.querySelector('.hud-radio-text')?.textContent).toBe(RADIO_LINES.wingFlak.text);
    hud.update(renderState, overlay, 'keyboard');
    expect(muteHint.classList.contains('is-visible')).toBe(true);

    radioBounds.mockReturnValue(new DOMRect(274, 10, 282, 69));
    hud.update(renderState, overlay);
    expect(task.style.visibility).toBe('');
    expect(radio.classList.contains('is-visible')).toBe(true);

    radioBounds.mockReturnValue(new DOMRect(179, 10, 282, 69));
    overlay.task = { label: 'Rompa contato', detail: '' };
    hud.update(renderState, overlay);
    expect(task.style.visibility).toBe('hidden');
    overlay.radio = null;
    hud.update(renderState, overlay);
    expect(task.style.visibility).toBe('');
    expect(task.textContent).toContain('Rompa contato');
    root.remove();
  });

  it('shows chapter-specific pause rules copy for Prologue, Suffolk and Piave', () => {
    const root = makeRoot();
    const callbacks = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state: GameState = createInitialGameState();
    state.mission.screen = 'mission';
    state.mission.paused = true;

    setChapter(state, 'prologue');
    screens.sync(state, null, false, null, null);
    const pause = root.querySelector<HTMLElement>('[data-screen="pause"]')!;
    expect(pause.classList.contains('is-visible')).toBe(true);
    expect(root.querySelector('[data-role="pause-eyebrow"]')!.textContent).toBe('VOO SUSPENSO · PRÓLOGO');
    expect(root.querySelector('[data-role="pause-subtitle"]')!.textContent).toContain('Prólogo');
    expect(root.querySelector('[data-role="pause-rules-title"]')!.textContent).toBe('OBJETIVOS DO PRÓLOGO');
    const prologueLines = root.querySelector('[data-role="pause-rules-lines"]')!.textContent ?? '';
    expect(prologueLines).toContain('dois canhões');
    expect(prologueLines).toContain('caminhões');
    expect(prologueLines).toContain('depósito');

    // Switching chapter while paused updates the copy (chapter is part of the sync key).
    setChapter(state, 'suffolk');
    screens.sync(state, null, false, null, null);
    expect(root.querySelector('[data-role="pause-eyebrow"]')!.textContent).toBe('VOO SUSPENSO · TREINAMENTO');
    expect(root.querySelector('[data-role="pause-subtitle"]')!.textContent).toContain('Suffolk');
    expect(root.querySelector('[data-role="pause-rules-title"]')!.textContent).toBe('OBJETIVOS DO TREINAMENTO');
    const suffolkLines = root.querySelector('[data-role="pause-rules-lines"]')!.textContent ?? '';
    expect(suffolkLines).toContain('4 portões');
    expect(suffolkLines).toContain('3 dos 6 alvos');
    expect(suffolkLines).toContain(`${SUFFOLK_CONFIG.diveRecoverMinAltitudeAgl} m do solo`);

    setChapter(state, 'piave');
    screens.sync(state, null, false, null, null);
    expect(root.querySelector('[data-role="pause-eyebrow"]')!.textContent).toBe('VOO SUSPENSO · PIAVE');
    expect(root.querySelector('[data-role="pause-rules-title"]')!.textContent).toBe('REGRAS DA MISSÃO');
    const piaveLines = root.querySelector('[data-role="pause-rules-lines"]')!.textContent ?? '';
    expect(piaveLines).toContain('pilares + volta à base');
    expect(piaveLines).toContain('pilotos perdidos ou munição esgotada');
    root.remove();
  });
  it('refreshes the pause task and discovered targets on reopening and keeps resume first', () => {
    const root = makeRoot();
    const callbacks = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const state = createInitialGameState();
    const session = createMissionSession(state);
    state.mission.screen = 'mission';
    setChapter(state, 'piave');
    const flow = createMissionFlowState('TARGET_RUN');
    const camera = new THREE.PerspectiveCamera();
    const touch = { mode: 'touch', brand: 'generic', connected: false, available: ['touch'] } as const;
    const touchMode = { ...touch, available: [...touch.available] };
    const sync = () => {
      const overlay = buildHudOverlay(state, session.combat, flow, camera, 640, 320, 0);
      screens.sync(state, null, false, null, touchMode, {
        pauseDetails: { ...overlay, recentRadio: [{ speaker: 'Controle', text: 'Mantenha o rumo.' }] },
      });
    };
    state.mission.paused = true;
    sync();
    const resume = root.querySelector<HTMLButtonElement>('[data-action="resume"]')!;
    const controls = root.querySelector<HTMLButtonElement>('[aria-controls="pause-controls"]')!;
    const radio = root.querySelector<HTMLButtonElement>('[aria-controls="pause-radio"]')!;
    expect(document.activeElement).toBe(resume);
    screens.handleGamepadNav(1);
    expect(document.activeElement).toBe(root.querySelector('[aria-controls="pause-mission"]'));
    screens.handleGamepadNav(1);
    expect(document.activeElement).toBe(root.querySelector('[data-role="pause-task"]'));
    expect(root.querySelector('[data-role="pause-task"]')?.textContent).toBe('Localizar a ponte');
    expect(root.querySelector('[data-role="pause-targets"]')?.childElementCount).toBe(0);
    controls.click();
    const settingsScreen = root.querySelector<HTMLElement>('[data-screen="settings"]')!;
    expect(settingsScreen.hidden).toBe(false);
    expect(settingsScreen.textContent).toContain('Pausar');
    expect(settingsScreen.textContent).toContain('II');
    expect(screens.handleGamepadCancel()).toBe(true);
    expect(settingsScreen.hidden).toBe(true);
    expect(document.activeElement).toBe(controls);
    radio.focus();
    expect(screens.handleGamepadConfirm()).toBe(true);
    expect(root.querySelector('#pause-radio')?.textContent).toBe('Controle: Mantenha o rumo.');
    // Back closes deepest open panel (#pause-radio) first, then resumes from pause root.
    expect(screens.handleGamepadCancel()).toBe(true);
    expect(root.querySelector<HTMLElement>('#pause-radio')!.hidden).toBe(true);
    expect(callbacks.onResume).not.toHaveBeenCalled();
    expect(screens.handleGamepadCancel()).toBe(true);
    expect(callbacks.onResume).toHaveBeenCalledOnce();

    state.mission.paused = false;
    sync();
    flow.state = 'ATTACK_TARGET';
    flow.discovered.flak = true;
    flow.discovered.train = true;
    flow.discoveryAtSec.train = flow.missionElapsedSec;
    flow.discoverySeq.train = 1;
    state.mission.paused = true;
    sync();
    expect(document.activeElement).toBe(resume);
    expect(controls.getAttribute('aria-expanded')).toBe('false');
    expect(root.querySelector('[data-role="pause-task"]')?.textContent).toBe('Destruir pilares · 0/2');
    const targets = root.querySelector('[data-role="pause-targets"]')!;
    expect(targets.childElementCount).toBe(2);
    expect(targets.textContent).toContain('Baterias Flak');
    expect(targets.textContent).toContain('Trem de suprimentos');
    const flight = document.createElement('div');
    const hud = new HudShell(flight);
    const overlay = buildHudOverlay(state, session.combat, flow, camera, 640, 320, 0);
    expect(overlay.secondaryReveals.find(({ id }) => id === 'train')?.isNew).toBe(true);
    hud.update(buildWorldRenderState(state, 1), overlay);
    expect(flight.querySelector('.hud-state')?.textContent).toContain('Destruir pilares');
    expect(flight.querySelector('.hud-state')?.textContent).not.toContain('Trem de suprimentos');
    expect(screens.handleGamepadConfirm()).toBe(true);
    expect(callbacks.onResume).toHaveBeenCalledTimes(2);
    root.remove();

  });

});
