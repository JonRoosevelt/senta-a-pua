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
import { SaveManager } from '../src/save/saveManager.ts';
import { MemoryStorage } from '../src/save/storage.ts';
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
    onPlayBriefingAudio: vi.fn(),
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
      'Retorno pelo portão de liberação e disciplina de formação',
    ],
    ...overrides,
  };
}

describe('Suffolk tutorial debrief screen (AppScreens DOM)', () => {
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

    screens.sync(state, null, false, null, null, { suffolkDebrief: sampleDebrief() });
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
  expect(overlay.waypoint?.label).toBe('APROXIMAÇÃO');
  screens.sync(state, null, true, null, null, { pauseDetails: { ...overlay, recentRadio: [] } });
  root.querySelector<HTMLButtonElement>('[data-action="pause-details"]')!.click();
  expect(root.querySelector('[data-role="pause-task"]')?.textContent).toBe('Dê meia-volta rumo à pista');
  expect(root.querySelector('[data-role="pause-instruction"]')?.textContent).toContain('arremeta com potência máxima');
  expect(root.querySelector('[data-role="pause-objectives"]')?.textContent).toContain('Pousar e parar na pista');
  root.querySelector<HTMLButtonElement>('[data-action="restart-checkpoint"]')!.click();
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
