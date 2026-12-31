// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FIXED_DT } from '../src/core/clock.ts';
import {
  FLIGHT_SCHEME_STORAGE_KEY,
  GAMEPAD_BINDINGS,
  GamepadUiTracker,
  INVERT_PITCH_STORAGE_KEY,
  createFlightInput,
  createGamepadTriggerState,
  detectControllerBrand,
  getControlBindings,
  getMenuPrompt,
  getOpeningPrompt,
  isStandardGamepadMapping,
  parseStoredInvertPitch,
  resolveFlightModeOnConnectionChange,
  resolveFlightScheme,
  sampleGamepad,
  type FlightControlScheme,
  type GamepadLike,
} from '../src/core/input.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { BrowserInputSource } from '../src/platform/browserInput.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import type { SaveSnapshotV1 } from '../src/save/saveSchema.ts';
import { MemoryStorage } from '../src/save/storage.ts';
import { stateIndex } from '../src/mission/states.ts';
import { bombReleaseCommand } from '../src/ui/hudData.ts';
import { InputDeviceTracker } from '../src/ui/inputDeviceTracker.ts';
import { AppScreens, type ScreenCallbacks } from '../src/ui/screens.ts';

function makePad(opts: {
  axes?: number[];
  pressed?: number[];
  values?: Record<number, number>;
  mapping?: string;
} = {}): GamepadLike {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  for (const idx of opts.pressed ?? []) {
    if (buttons[idx]) {
      buttons[idx]!.pressed = true;
      buttons[idx]!.value = 1;
    }
  }
  for (const [k, v] of Object.entries(opts.values ?? {})) {
    const idx = Number(k);
    if (buttons[idx]) {
      buttons[idx]!.pressed = v > 0.5;
      buttons[idx]!.value = v;
    }
  }
  const pad: GamepadLike = { axes: opts.axes ?? [0, 0, 0, 0], buttons };
  if (opts.mapping !== undefined) pad.mapping = opts.mapping;
  return pad;
}

function makeCallbacks(overrides: Partial<ScreenCallbacks> = {}): ScreenCallbacks {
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
    onApplyControls: vi.fn(),
    onRestoreDefaultControls: vi.fn(),
    onScreenTransition: vi.fn(),
    ...overrides,
  };
}

function validSave(): SaveSnapshotV1 {
  return {
    version: 1,
    mission_id: 'piave',
    checkpoint_id: 'target_run',
    state: stateIndex('TARGET_RUN'),
    player: { position: [80, 100, 1600], rotation: [0, 180, 0], speed: 60, health: 100 },
    objectives: { progress: {}, completed: [] },
    campaign: { mission_index: 0, pilot_index: 0, dead_pilots: [], score: 4 },
    deaths_at_checkpoint: 0,
    flags: {},
    saved_at: 1700000000,
  };
}

afterEach(() => {
  document.body.replaceChildren();
  document.body.className = '';
  vi.restoreAllMocks();
});

describe('brand, unknown standard pad, and unsupported mapping', () => {
  it('does not guess PlayStation from bare "Wireless Controller" and detects non-standard mapping', () => {
    expect(detectControllerBrand('Wireless Controller')).toBe('generic');
    expect(isStandardGamepadMapping(makePad({ mapping: 'standard' }))).toBe(true);
    expect(isStandardGamepadMapping(makePad())).toBe(true);
    expect(isStandardGamepadMapping(makePad({ mapping: '' }))).toBe(false);

    expect(getOpeningPrompt('gamepad', 'xbox')).toBe('Pressione A para iniciar');
    expect(getOpeningPrompt('gamepad', 'playstation')).toBe('Pressione ✕ para iniciar');
    expect(getOpeningPrompt('gamepad', 'generic')).toBe('Pressione Botão inferior para iniciar');
    expect(getOpeningPrompt('gamepad', 'generic', false)).toBe('Controle não reconhecido');
    expect(getOpeningPrompt('keyboard')).toBe('Pressione Enter para iniciar');
    expect(getOpeningPrompt('mouse')).toBe('Clique para iniciar');
    expect(getOpeningPrompt('touch')).toBe('Toque para iniciar');

    expect(getMenuPrompt('gamepad', 'xbox', { backLabel: 'Voltar' }).text).toBe('A Confirmar · B Voltar');
    expect(getMenuPrompt('gamepad', 'playstation', { backLabel: 'Voltar' }).text).toBe('✕ Confirmar · ○ Voltar');
    expect(getMenuPrompt('gamepad', 'generic', { backLabel: 'Voltar' }).accessibleText).toBe(
      'Botão inferior Confirmar · Botão direito Voltar',
    );
    expect(getMenuPrompt('keyboard', 'generic', { backLabel: 'Voltar' }).text).toBe('Enter Confirmar · Esc Voltar');
    expect(getMenuPrompt('gamepad', 'xbox', { backLabel: 'Voltar', recognizedMapping: false }).text).toBe(
      'Controle não reconhecido',
    );
  });
});

describe('Arcade vs Clássico flight preset sampler & combat bomb latch', () => {
  it('defaults to Clássico and preserves Classic triggers + D-pad throttle', () => {
    expect(FLIGHT_SCHEME_STORAGE_KEY).toBe('senta_pua_flight_scheme_v1');
    expect(resolveFlightScheme(null)).toBe('classic');
    expect(resolveFlightScheme('invalid')).toBe('classic');
    expect(resolveFlightScheme('arcade')).toBe('arcade');

    const triggers = createGamepadTriggerState();
    const out = createFlightInput();
    sampleGamepad(makePad({ values: { 7: 0.9, 6: 0.1 } }), out, 'classic', triggers);
    expect(out.throttleDelta).toBeCloseTo(0.8, 5);
    expect(out.fire).toBe(false);
    expect(out.bomb).toBe(false);

    const dpadOut = createFlightInput();
    sampleGamepad(makePad({ pressed: [12] }), dpadOut, 'classic', triggers);
    expect(dpadOut.throttleDelta).toBe(1);
  });

  it('implements Arcade RT gunfire, LT edge bomb with 0.60/0.25 hysteresis, Y/A or D-pad throttle, and removes legacy aliases', () => {
    const triggers = createGamepadTriggerState();

    // Legacy A/B/X must NOT fire or drop bombs in Arcade; A decreases throttle, Y increases throttle.
    const legacy = createFlightInput();
    sampleGamepad(makePad({ pressed: [0, 1, 2] }), legacy, 'arcade', triggers);
    expect(legacy.fire).toBe(false);
    expect(legacy.bomb).toBe(false);
    expect(legacy.throttleDelta).toBe(-1);

    const yUp = createFlightInput();
    sampleGamepad(makePad({ pressed: [3] }), yUp, 'arcade', triggers);
    expect(yUp.throttleDelta).toBe(1);

    const dpadDown = createFlightInput();
    sampleGamepad(makePad({ pressed: [13] }), dpadDown, 'arcade', triggers);
    expect(dpadDown.throttleDelta).toBe(-1);

    // Hold RT while steering and sweeping LT through 0.61 -> 0.50 -> 0.65 -> hold -> 0.20 -> 0.65 into real Piave combat.
    const state = createInitialGameState();
    const session = createMissionSession(state);
    session.newGame('piave');
    session.launchMission();
    state.mission.invincible = true;
    state.player.isOnGround = false;
    state.player.takeoffMode = false;
    state.player.pos.y = 140;
    state.player.altitudeY = 140;
    state.player.speed = 60;
    const initialThrottle = state.player.throttle;

    const stepArcade = (lt: number, rt: number, lx = 0.6) => {
      const frame = createFlightInput();
      sampleGamepad(makePad({ axes: [lx, 0, 0, 0], values: { 6: lt, 7: rt } }), frame, 'arcade', triggers);
      session.step(FIXED_DT, frame);
      return frame;
    };

    // One neutral frame after launch clears the launch hold latch.
    stepArcade(0, 0, 0);

    // Sweep LT 0.61 -> 1 bomb dropped, RT 0.8 -> gunfire active, throttle unchanged.
    const f1 = stepArcade(0.61, 0.8);
    expect(f1.fire).toBe(true);
    expect(f1.bomb).toBe(true);
    expect(f1.throttleDelta).toBe(0);
    expect(session.combat.stats.bombsDropped).toBe(1);
    expect(state.player.throttle).toBe(initialThrottle);

    // Dip to 0.50 and back to 0.65 and hold -> still latched, ZERO second bomb.
    expect(stepArcade(0.50, 0.8).bomb).toBe(true);
    expect(stepArcade(0.65, 0.8).bomb).toBe(true);
    expect(stepArcade(0.95, 0.8).bomb).toBe(true);
    expect(session.combat.stats.bombsDropped).toBe(1);

    // Release LT to 0.20 (<= 0.25) -> rearms without dropping.
    expect(stepArcade(0.20, 0.8).bomb).toBe(false);
    expect(session.combat.stats.bombsDropped).toBe(1);

    // Second squeeze -> drops second bomb.
    expect(stepArcade(0.65, 0.8).bomb).toBe(true);
    expect(session.combat.stats.bombsDropped).toBe(2);

    // Empty stores: pressing LT while bombsRemaining === 0 never queues a drop when bombs are refilled.
    expect(stepArcade(0.10, 0).bomb).toBe(false);
    expect(stepArcade(0.80, 0).bomb).toBe(true);
    session.combat.bombsRemaining = 1;
    expect(stepArcade(0.80, 0).bomb).toBe(true);
    expect(session.combat.stats.bombsDropped).toBe(2);
  });

  it('derives Arcade launch & in-flight bomb cues from single-source bindings', () => {
    expect(bombReleaseCommand('PILAR', 'gamepad', 'xbox', 'arcade')).toBe('PILAR · APERTE LT');
    expect(bombReleaseCommand('PILAR', 'gamepad', 'playstation', 'arcade')).toBe('PILAR · APERTE L2');
    expect(bombReleaseCommand('PILAR', 'gamepad', 'xbox', 'classic')).toBe('PILAR · PRESSIONE B');

    const arcadeXbox = getControlBindings({ mode: 'gamepad', brand: 'xbox', scheme: 'arcade' });
    expect(arcadeXbox.tokens.launchWeaponsHint).toBe('RT Metralhar · LT Soltar bomba');
    const arcadePs = getControlBindings({ mode: 'gamepad', brand: 'playstation', scheme: 'arcade' });
    expect(arcadePs.tokens.launchWeaponsHint).toBe('R2 Metralhar · L2 Soltar bomba');
  });
});

describe('2D GamepadUiTracker hysteresis, priority, repeat timing, and release boundaries', () => {
  it('emits exactly three moves at 0, 400, and 580 ms over 600 ms hold', () => {
    const tracker = new GamepadUiTracker();
    const down = makePad({ pressed: [13] });
    const movesAtMs: number[] = [];
    for (let ms = 0; ms <= 600; ms += 20) {
      const ui = tracker.sample(down, ms === 0 ? 0 : 0.02);
      if (ui.navY === 1) movesAtMs.push(ms);
    }
    expect(movesAtMs).toEqual([0, 400, 580]);
  });

  it('applies stick 0.55 engage / 0.35 rearm hysteresis, dominant axis, D-pad override, and opposing cancel', () => {
    const tracker = new GamepadUiTracker();
    // Drift below 0.55 does not engage.
    expect(tracker.sample(makePad({ axes: [0.2, 0.2, 0, 0] }), 0.016)).toMatchObject({ navX: 0, navY: 0 });
    // Engage right at 0.60, stay latched at 0.40 (above 0.35), rearm at 0.30 (below 0.35).
    expect(tracker.sample(makePad({ axes: [0.6, 0.1, 0, 0] }), 0.016).navX).toBe(1);
    expect(tracker.sample(makePad({ axes: [0.4, 0, 0, 0] }), 0.016).navX).toBe(0);
    expect(tracker.sample(makePad({ axes: [0.3, 0, 0, 0] }), 0.016).navX).toBe(0);
    expect(tracker.sample(makePad({ axes: [0.6, 0, 0, 0] }), 0.016).navX).toBe(1);
    tracker.sample(makePad(), 0.016);

    // Opposing D-pad cancels to 0.
    expect(tracker.sample(makePad({ pressed: [12, 13] }), 0.016)).toMatchObject({ navX: 0, navY: 0 });
    // Combined D-pad down + stick down emits ONE step (no double step).
    expect(tracker.sample(makePad({ pressed: [13], axes: [0, 0.9, 0, 0] }), 0.016)).toMatchObject({
      navX: 0,
      navY: 1,
    });
    // D-pad up overrides stick down.
    expect(tracker.sample(makePad({ pressed: [12], axes: [0, 0.9, 0, 0] }), 0.016)).toMatchObject({
      navX: 0,
      navY: -1,
    });
  });

  it('requires release across screen transitions after requireRelease()', () => {
    const tracker = new GamepadUiTracker();
    const confirmHeld = makePad({ pressed: [0] });
    expect(tracker.sample(confirmHeld, 0.016).confirm).toBe(true);
    tracker.requireRelease();
    for (let i = 0; i < 10; i += 1) {
      expect(tracker.sample(confirmHeld, 0.016).confirm).toBe(false);
    }
    tracker.sample(makePad(), 0.016);
    expect(tracker.sample(confirmHeld, 0.016).confirm).toBe(true);
  });
});

describe('InputDeviceTracker (meaningful mouse/pad/keyboard/touch switching)', () => {
  it('ignores 2 px jitter and synthetic touch mouse events, restores mouse on >= 4 px within 100 ms', () => {
    let nowMs = 1000;
    const tracker = new InputDeviceTracker({ initialDevice: 'gamepad', now: () => nowMs });
    tracker.syncBodyClasses(document.body);
    expect(document.body.classList.contains('input-gamepad-nav')).toBe(true);

    // 2 px jitter stays in gamepad mode.
    expect(tracker.onMouseMove(100, 100)).toBe(false);
    nowMs += 20;
    expect(tracker.onMouseMove(102, 100)).toBe(false);
    expect(tracker.getDevice()).toBe('gamepad');

    // 6 px move within 50 ms switches to mouse.
    nowMs += 30;
    expect(tracker.onMouseMove(108, 100)).toBe(true);
    expect(tracker.getDevice()).toBe('mouse');
    tracker.syncBodyClasses(document.body);
    expect(document.body.classList.contains('input-gamepad-nav')).toBe(false);

    // Touch down suppresses synthetic mouse events immediately afterward.
    nowMs += 50;
    expect(tracker.onTouchDown()).toBe(true);
    expect(tracker.getDevice()).toBe('touch');
    nowMs += 40;
    expect(tracker.onMouseMove(200, 200)).toBe(false);
    expect(tracker.onMouseClickOrWheel(false)).toBe(false);
    expect(tracker.getDevice()).toBe('touch');
  });
});

describe('Real DOM interaction: unified focus, dialogs, Missions, shared Settings/Controles, live highlight', () => {
  it('handles opening held confirm, Missions skip locked + return focus, overwrite cancel, and hover->pad handoff', () => {
    const storage = new MemoryStorage();
    const save = new SaveManager(storage);
    storage.setItem(save.key, JSON.stringify(validSave()));

    const state = createInitialGameState();
    const session = createMissionSession(state, { saveManager: save });
    session.bootToMenu();
    const savedBefore = storage.dump();

    const root = document.createElement('div');
    document.body.append(root);
    const tracker = new GamepadUiTracker();
    const callbacks = makeCallbacks({
      onStart: () => {},
      getSelectableChapters: () => session.getSelectableChapters(),
      onNewGame: vi.fn(() => session.newCampaign()),
      onScreenTransition: () => tracker.requireRelease(),
    });
    const screens = new AppScreens(root, callbacks);
    const sync = () => screens.sync(state, null, false, null, {
      mode: 'gamepad',
      brand: 'xbox',
      connected: true,
      available: ['keyboard', 'gamepad'],
      scheme: 'classic',
      menuDevice: 'gamepad',
    });
    sync();

    // Pad is neutral on opening screen, then player presses and holds confirm (A).
    tracker.sample(makePad(), 0.016);
    const aHeld = makePad({ pressed: [0] });
    const ui1 = tracker.sample(aHeld, 0.016);
    expect(ui1.confirm).toBe(true);
    expect(screens.handleGamepadConfirm()).toBe(true);
    sync();
    expect(screens.isOpening()).toBe(false);
    expect(document.activeElement).toBe(root.querySelector('[data-action="continue"]'));
    expect(callbacks.onContinue).not.toHaveBeenCalled();

    // Continued hold on A does not fire confirm until released.
    expect(tracker.sample(aHeld, 0.016).confirm).toBe(false);
    tracker.sample(makePad(), 0.016);

    // Vertical main menu ignores horizontal nav and stops at edges (no wrap).
    screens.handleGamepadNav(0, 1);
    expect(document.activeElement).toBe(root.querySelector('[data-action="continue"]'));
    screens.handleGamepadNav(-1, 0);
    expect(document.activeElement).toBe(root.querySelector('[data-action="continue"]'));

    // Back at root does nothing.
    expect(screens.handleGamepadCancel()).toBe(false);

    // Navigate down to MISSÕES, confirm -> focuses first playable chapter, skips locked, Back returns to MISSÕES.
    screens.handleGamepadNav(1); // new-game
    screens.handleGamepadNav(1); // open-missions
    expect(document.activeElement).toBe(root.querySelector('[data-action="open-missions"]'));
    screens.handleGamepadConfirm();
    expect(document.activeElement).toBe(root.querySelector('[data-chapter="prologue"]'));
    expect(screens.handleGamepadCancel()).toBe(true);
    expect(document.activeElement).toBe(root.querySelector('[data-action="open-missions"]'));

    // Navigate up to NOVO JOGO, confirm -> opens overwrite dialog with CANCELAR focused; cancel preserves save!
    screens.handleGamepadNav(-1);
    expect(document.activeElement).toBe(root.querySelector('[data-action="new-game"]'));
    screens.handleGamepadConfirm();
    expect(screens.isConfirmDialogOpen()).toBe(true);
    expect(root.querySelector('[data-role="confirm-title"]')?.textContent).toBe('Substituir o progresso salvo?');
    expect(document.activeElement).toBe(root.querySelector('[data-action="confirm-cancel"]'));
    expect(screens.handleGamepadCancel()).toBe(true);
    expect(screens.isConfirmDialogOpen()).toBe(false);
    expect(document.activeElement).toBe(root.querySelector('[data-action="new-game"]'));
    expect(callbacks.onNewGame).not.toHaveBeenCalled();
    expect(storage.dump()).toEqual(savedBefore);

    // Lost focus safety: if focus is cleared, first confirm only restores focus instead of activating item 0.
    (document.activeElement as HTMLElement).blur();
    expect(screens.handleGamepadConfirm()).toBe(false);
    expect(document.activeElement).toBe(root.querySelector('[data-action="continue"]'));
    expect(callbacks.onContinue).not.toHaveBeenCalled();
  });

  it('opens shared Configurações from Main Menu & Pause, previews/discards/applies Arcade, restores defaults, and highlights live pad input', () => {
    const state = createInitialGameState();
    const session = createMissionSession(state);
    session.bootToMenu();

    let appliedScheme: FlightControlScheme = 'classic';
    const root = document.createElement('div');
    document.body.append(root);
    let sync: (connected?: boolean) => void = () => {};
    let currentConnected = false;
    const callbacks = makeCallbacks({
      onApplyControls: vi.fn(({ scheme, invertPitch }) => {
        appliedScheme = scheme;
        state.mission.invertPitch = invertPitch;
      }),
      onRestoreDefaultControls: vi.fn(() => {
        appliedScheme = 'classic';
        state.mission.invertPitch = false;
      }),
      onSettingsVisibilityChange: () => sync(currentConnected),
    });
    const screens = new AppScreens(root, callbacks);
    sync = (connected = false) => {
      currentConnected = connected;
      screens.sync(state, null, false, null, {
        mode: connected ? 'gamepad' : 'keyboard',
        brand: 'xbox',
        connected,
        available: ['keyboard', 'gamepad'],
        scheme: appliedScheme,
        menuDevice: connected ? 'gamepad' : 'keyboard',
        disconnectPauseNotice: !connected && state.mission.paused,
      });
    };
    sync(false);

    // Open Configurações from Main Menu.
    const settingsBtn = root.querySelector<HTMLButtonElement>('[data-action="open-settings"]')!;
    settingsBtn.click();
    expect(screens.isSettingsOpen()).toBe(true);
    const settingsScreen = root.querySelector<HTMLElement>('[data-screen="settings"]')!;
    expect(settingsScreen.textContent).toContain('Entrada em uso:');
    expect(settingsScreen.textContent).toContain('Teclado e mouse');

    // Inspect offline pad: shows Controle desconectado without switching active flight input.
    root.querySelector<HTMLButtonElement>('[data-inspect="gamepad"]')!.click();
    expect(settingsScreen.textContent).toContain('Controle desconectado');
    expect(settingsScreen.textContent).toContain('Menus');
    expect(settingsScreen.textContent).toContain('Voo');
    expect(settingsScreen.textContent).toContain('Arfagem');
    expect(settingsScreen.textContent).toContain('Soltar bomba');
    expect(settingsScreen.textContent).toContain('Analógico esquerdo');
    expect(root.querySelector('[data-role="settings-active-mode"]')?.textContent).toBe('Teclado e mouse');

    // Preview Arcade + Invert Pitch, then Voltar discards preview!
    root.querySelector<HTMLButtonElement>('[data-scheme="arcade"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-action="settings-invert"]')!.click();
    expect(root.querySelector('[data-callout="rt-text"]')?.textContent).toBe('RT: Metralhar');
    expect(root.querySelector('[data-callout="lt-text"]')?.textContent).toBe('LT: Soltar bomba');
    expect(root.querySelector('[data-callout="ls-text"]')?.textContent).toContain('↑ sobe');
    expect(root.querySelector<HTMLElement>('[data-role="settings-preview-banner"]')!.hidden).toBe(false);

    root.querySelector<HTMLButtonElement>('[data-action="settings-back"]')!.click();
    expect(screens.isSettingsOpen()).toBe(false);
    expect(callbacks.onApplyControls).not.toHaveBeenCalled();
    expect(appliedScheme).toBe('classic');
    expect(document.activeElement).toBe(settingsBtn);

    // Re-open, select Arcade, highlight live pad input without changing screen, then Aplicar!
    settingsBtn.click();
    sync(true);
    root.querySelector<HTMLButtonElement>('[data-inspect="gamepad"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-scheme="arcade"]')!.click();
    screens.updateSettingsLiveGamepad(makePad({ values: { 7: 0.9 } }));
    expect(root.querySelector('[data-control-id="rt"]')?.classList.contains('is-live-active')).toBe(true);
    expect(root.querySelector('[data-binding-id="fire"]')?.classList.contains('is-live-active')).toBe(true);
    expect(screens.isSettingsOpen()).toBe(true);

    root.querySelector<HTMLButtonElement>('[data-action="settings-apply"]')!.click();
    expect(callbacks.onApplyControls).toHaveBeenCalledWith({
      scheme: 'arcade',
      invertPitch: false,
      restoreDefaults: false,
    });
    expect(appliedScheme).toBe('arcade');

    // Restore defaults previews defaults without overwriting until Aplicar; Voltar discards it.
    root.querySelector<HTMLButtonElement>('[data-action="settings-restore-defaults"]')!.click();
    expect(appliedScheme).toBe('arcade');
    expect(root.querySelector<HTMLElement>('[data-role="settings-preview-banner"]')!.hidden).toBe(false);
    expect(root.querySelector<HTMLButtonElement>('[data-scheme="classic"]')!.getAttribute('aria-pressed')).toBe('true');

    root.querySelector<HTMLButtonElement>('[data-action="settings-back"]')!.click();
    expect(screens.isSettingsOpen()).toBe(false);
    expect(appliedScheme).toBe('arcade');

    // Re-open, click Restore defaults, then Aplicar commits defaults transactionally.
    settingsBtn.click();
    expect(root.querySelector<HTMLButtonElement>('[data-scheme="arcade"]')!.getAttribute('aria-pressed')).toBe('true');
    root.querySelector<HTMLButtonElement>('[data-action="settings-restore-defaults"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-action="settings-apply"]')!.click();
    expect(callbacks.onApplyControls).toHaveBeenLastCalledWith({
      scheme: 'classic',
      invertPitch: false,
      restoreDefaults: true,
    });
    expect(appliedScheme).toBe('classic');

    // Close via Escape and verify no recursion / opener focused.
    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(screens.isSettingsOpen()).toBe(false);
    expect(root.querySelector<HTMLElement>('[data-screen="menu"]')!.hidden).toBe(false);
    expect(document.activeElement).toBe(settingsBtn);

    // Enter flight, pause with disconnect notice, open shared Controles from Pause, close via VOLTAR and pad cancel.
    session.newCampaign();
    session.launchMission();
    session.pause();
    sync(false);
    expect(root.querySelector<HTMLElement>('[data-role="pause-disconnect-notice"]')!.hidden).toBe(false);
    expect(document.activeElement).toBe(root.querySelector('[data-action="resume"]'));

    const pauseControlsBtn = root.querySelector<HTMLButtonElement>('[data-action="open-pause-controls"]')!;
    pauseControlsBtn.click();
    expect(screens.isSettingsOpen()).toBe(true);
    expect(state.mission.paused).toBe(true);
    root.querySelector<HTMLButtonElement>('[data-action="settings-back"]')!.click();
    expect(screens.isSettingsOpen()).toBe(false);
    expect(root.querySelector<HTMLElement>('[data-screen="pause"]')!.hidden).toBe(false);
    expect(document.activeElement).toBe(pauseControlsBtn);

    pauseControlsBtn.click();
    expect(screens.handleGamepadCancel()).toBe(true);
    expect(screens.isSettingsOpen()).toBe(false);
    expect(state.mission.paused).toBe(true);
    expect(document.activeElement).toBe(pauseControlsBtn);
  });

  it('regresses Bruno F2, F3, F6, F7, F8, F9: intent-driven touch, 12 SVG callouts, Segunda/Generic labels, Arrow/Escape nav, hover handoff, and punctuation', () => {
    // F2: neutral gamepad connection never steals touch or active flight mode; disconnect still falls back.
    expect(
      resolveFlightModeOnConnectionChange({
        currentMode: 'touch',
        stored: null,
        available: ['touch', 'gamepad'],
        connected: true,
        touch: true,
        inLiveFlight: true,
      }),
    ).toBe('touch');
    expect(
      resolveFlightModeOnConnectionChange({
        currentMode: 'touch',
        stored: null,
        available: ['touch', 'gamepad'],
        connected: true,
        touch: true,
        inLiveFlight: false,
      }),
    ).toBe('touch');
    expect(
      resolveFlightModeOnConnectionChange({
        currentMode: 'keyboard',
        stored: null,
        available: ['keyboard', 'gamepad'],
        connected: true,
        touch: false,
        inLiveFlight: true,
      }),
    ).toBe('keyboard');
    expect(
      resolveFlightModeOnConnectionChange({
        currentMode: 'gamepad',
        stored: null,
        available: ['touch', 'gamepad'],
        connected: false,
        touch: true,
        inLiveFlight: true,
      }),
    ).toBe('touch');

    // F8: invertPitch storage key + parser.
    expect(INVERT_PITCH_STORAGE_KEY).toBe('senta_pua_invert_pitch_v1');
    expect(parseStoredInvertPitch('1')).toBe(true);
    expect(parseStoredInvertPitch('true')).toBe(true);
    expect(parseStoredInvertPitch('0')).toBe(false);
    expect(parseStoredInvertPitch(null)).toBe(false);

    // F3: all 12 diagram callouts exist, Segunda omits bomb from both list and diagram, Generic cap labels are unique.
    const state = createInitialGameState();
    const session = createMissionSession(state, { previewMissions: true });
    session.bootToMenu();
    const root = document.createElement('div');
    document.body.append(root);
    const callbacks = makeCallbacks();
    const screens = new AppScreens(root, callbacks);
    const syncState = (opts: {
      brand?: 'xbox' | 'playstation' | 'generic';
      scheme?: FlightControlScheme;
      menuDevice?: 'mouse' | 'keyboard' | 'gamepad';
    } = {}) => {
      screens.sync(state, null, false, null, {
        mode: 'gamepad',
        brand: opts.brand ?? 'generic',
        connected: true,
        available: ['keyboard', 'gamepad'],
        scheme: opts.scheme ?? 'arcade',
        menuDevice: opts.menuDevice ?? 'keyboard',
      });
    };
    syncState({ brand: 'generic', scheme: 'arcade' });

    // Open Settings and check all 12 SVG callouts + zero duplicate Generic key caps.
    root.querySelector<HTMLButtonElement>('[data-action="open-settings"]')!.click();
    const calloutNames = [
      'lt-text', 'lb-text', 'rt-text', 'rb-text',
      'ls-text', 'dpad-text', 'rs-text', 'menu-text',
      'north-text', 'east-text', 'south-text', 'west-text',
    ];
    for (const name of calloutNames) {
      const text = root.querySelector(`[data-callout="${name}"]`)?.textContent?.trim() ?? '';
      expect(text.length, `callout ${name}`).toBeGreaterThan(0);
    }
    const genericCaps = Array.from(
      root.querySelectorAll('.controller-diagram .pad-part text'),
    ).map((el) => el.textContent?.trim() ?? '');
    expect(new Set(genericCaps).size).toBe(genericCaps.length);
    root.querySelector<HTMLButtonElement>('[data-action="settings-back"]')!.click();

    // Segunda Arcade: bomb absent from both bindings list and diagram LT callout.
    expect(session.startChapterReplay('segunda')).toBe(true);
    session.launchMission();
    session.pause();
    syncState({ brand: 'xbox', scheme: 'arcade' });
    root.querySelector<HTMLButtonElement>('[data-action="open-pause-controls"]')!.click();
    expect(root.querySelector('[data-binding-id="bomb"]')).toBeNull();
    expect(root.querySelector('[data-callout="lt-text"]')?.textContent).toBe('LT: —');
    root.querySelector<HTMLButtonElement>('[data-action="settings-back"]')!.click();

    // F7: Keyboard Escape on Pause closes open #pause-radio first instead of resuming flight.
    const radioHeader = root.querySelector<HTMLButtonElement>('[aria-controls="pause-radio"]')!;
    const radioPanel = root.querySelector<HTMLElement>('#pause-radio')!;
    radioHeader.click();
    expect(radioPanel.hidden).toBe(false);
    let winEscSaw = false;
    const onWinKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') winEscSaw = true;
    };
    window.addEventListener('keydown', onWinKey);
    const escEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    radioHeader.dispatchEvent(escEvent);
    window.removeEventListener('keydown', onWinKey);
    expect(escEvent.defaultPrevented).toBe(true);
    expect(winEscSaw).toBe(true);
    expect(radioPanel.hidden).toBe(true);
    expect(callbacks.onResume).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(radioHeader);
    expect(root.querySelector('[data-role="pause-prompt"]')?.textContent).toBe('Enter Confirmar · Esc Voltar');
    expect(radioHeader.classList.contains('is-gamepad-focus')).toBe(false);

    // Second Escape on Pause (no open radio) resumes flight.
    radioHeader.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(callbacks.onResume).toHaveBeenCalledOnce();

    // F9 punctuation: pre-launch Arcade hint separates weapons hint from pause hint with a period.
    session.newGame('piave');
    syncState({ brand: 'xbox', scheme: 'arcade' });
    expect(root.querySelector('[data-role="briefing-pause-hint"]')?.textContent).toBe(
      'RT Metralhar · LT Soltar bomba. Destrua 2 dos 3 pilares e volte à pista. Pilotos: 6/6. Quedas neste checkpoint: 0/3. Pausa para ver objetivos e controles (MENU).',
    );

    // F6 + F7: Arrow keys navigate Main Menu; Escape on Farewell stays in keyboard mode with Enter Confirmar.
    session.bootToMenu();
    syncState({ brand: 'generic', scheme: 'classic', menuDevice: 'mouse' });
    const newGameBtn = root.querySelector<HTMLButtonElement>('[data-action="new-game"]')!;
    newGameBtn.focus();
    newGameBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(root.querySelector('[data-action="open-missions"]'));
    expect(document.activeElement?.classList.contains('is-gamepad-focus')).toBe(false);
    expect(root.querySelector('[data-role="menu-prompt"]')?.textContent).toBe('Enter Confirmar');

    // Click SAIR DO JOGO (mouse), then press Escape -> returns to Menu in keyboard mode with Enter Confirmar.
    screens.onMenuDeviceChange('mouse');
    root.querySelector<HTMLButtonElement>('[data-action="quit"]')!.click();
    const farewellEsc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    root.querySelector<HTMLElement>('[data-screen="farewell"]')!.dispatchEvent(farewellEsc);
    expect(farewellEsc.defaultPrevented).toBe(true);
    expect(root.querySelector<HTMLElement>('[data-screen="menu"]')!.hidden).toBe(false);
    expect(root.querySelector('[data-role="menu-prompt"]')?.textContent).toBe('Enter Confirmar');
    expect(document.activeElement?.classList.contains('is-gamepad-focus')).toBe(false);

    // F9 hover-to-pad first step: pointer hovers quit while in gamepad mode, mouse activates, then pad Up lands on open-settings.
    screens.onMenuDeviceChange('gamepad');
    const quitBtn = root.querySelector<HTMLButtonElement>('[data-action="quit"]')!;
    quitBtn.dispatchEvent(new PointerEvent('pointerover', { pointerType: 'mouse', bubbles: true }));
    screens.onMenuDeviceChange('mouse');
    screens.handleGamepadNav(-1);
    expect(document.activeElement).toBe(root.querySelector('[data-action="open-settings"]'));
  });

  it('regresses Bruno R1 & R2: blurred-backdrop Escape in Missões/Farewell without double routing, and Main Menu Settings bombs after Segunda', () => {
    const state = createInitialGameState();
    const session = createMissionSession(state, { previewMissions: true });
    session.bootToMenu();

    const root = document.createElement('div');
    document.body.append(root);
    const onFarewellBack = vi.fn();
    const onResume = vi.fn();
    const callbacks = makeCallbacks({ onFarewellBack, onResume });
    const screens = new AppScreens(root, callbacks);
    const syncState = (opts: {
      brand?: 'xbox' | 'playstation' | 'generic';
      scheme?: FlightControlScheme;
      menuDevice?: 'mouse' | 'keyboard' | 'gamepad';
    } = {}) => {
      screens.sync(state, null, false, null, {
        mode: 'gamepad',
        brand: opts.brand ?? 'xbox',
        connected: true,
        available: ['keyboard', 'gamepad'],
        scheme: opts.scheme ?? 'arcade',
        menuDevice: opts.menuDevice ?? 'mouse',
      });
    };
    syncState();

    const onWindowKeydown = (ev: KeyboardEvent): void => {
      if ((ev.code === 'Escape' || ev.key === 'Escape') && !ev.repeat) {
        if (ev.defaultPrevented) return;
        if (screens.hasActiveScreen()) {
          screens.handleWindowEscape(ev);
        }
      }
    };
    window.addEventListener('keydown', onWindowKeydown);
    try {
      // R1a: Missões -> inactive backdrop click blurs focus to document.body -> Escape closes once and restores focus cleanly.
      root.querySelector<HTMLButtonElement>('[data-action="open-missions"]')!.click();
      expect(root.querySelector<HTMLElement>('[data-screen="missions"]')!.hidden).toBe(false);
      const missionsBackdrop = root.querySelector<HTMLElement>('[data-screen="missions"]')!;
      missionsBackdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      (document.activeElement as HTMLElement | null)?.blur();
      expect(document.activeElement).toBe(document.body);

      const missionsEsc = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
      document.body.dispatchEvent(missionsEsc);
      expect(missionsEsc.defaultPrevented).toBe(true);
      expect(root.querySelector<HTMLElement>('[data-screen="missions"]')!.hidden).toBe(true);
      expect(root.querySelector<HTMLElement>('[data-screen="menu"]')!.hidden).toBe(false);
      expect(document.activeElement).toBe(root.querySelector('[data-action="open-missions"]'));
      expect(document.activeElement?.closest('[hidden]')).toBeNull();
      expect(root.querySelectorAll('.is-gamepad-focus').length).toBe(0);
      expect(root.querySelector('[data-role="menu-prompt"]')?.textContent).toBe('Enter Confirmar');

      // R1b: Farewell -> inactive backdrop click blurs focus to document.body -> Escape closes once (no double routing) and focuses quit.
      root.querySelector<HTMLButtonElement>('[data-action="quit"]')!.click();
      expect(root.querySelector<HTMLElement>('[data-screen="farewell"]')!.hidden).toBe(false);
      const farewellBackdrop = root.querySelector<HTMLElement>('[data-screen="farewell"]')!;
      farewellBackdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      (document.activeElement as HTMLElement | null)?.blur();
      expect(document.activeElement).toBe(document.body);

      const farewellEsc = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
      document.body.dispatchEvent(farewellEsc);
      expect(farewellEsc.defaultPrevented).toBe(true);
      expect(onFarewellBack).toHaveBeenCalledTimes(1);
      expect(root.querySelector<HTMLElement>('[data-screen="farewell"]')!.hidden).toBe(true);
      expect(root.querySelector<HTMLElement>('[data-screen="menu"]')!.hidden).toBe(false);
      expect(document.activeElement).toBe(root.querySelector('[data-action="quit"]'));
      expect(document.activeElement?.closest('[hidden]')).toBeNull();
      expect(root.querySelectorAll('.is-gamepad-focus').length).toBe(0);
      expect(root.querySelector('[data-role="menu-prompt"]')?.textContent).toBe('Enter Confirmar');

      // R1c: Focused Escape inside Farewell still routes only once (root handles; window ignores).
      root.querySelector<HTMLButtonElement>('[data-action="quit"]')!.click();
      const farewellBtn = root.querySelector<HTMLButtonElement>('[data-action="farewell-back"]')!;
      farewellBtn.focus();
      const focusedEsc = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
      farewellBtn.dispatchEvent(focusedEsc);
      expect(focusedEsc.defaultPrevented).toBe(true);
      expect(onFarewellBack).toHaveBeenCalledTimes(2);
      expect(document.activeElement).toBe(root.querySelector('[data-action="quit"]'));

      // R2: Real Segunda campaign save -> Continue -> Pause > Controles hides bombs,
      // then returning to Main Menu still shows full bomb bindings in global Configurações.
      const r2Storage = new MemoryStorage();
      const r2Save = new SaveManager(r2Storage);
      r2Storage.setItem(
        r2Save.key,
        JSON.stringify({
          version: 1,
          mission_id: 'segunda',
          checkpoint_id: 'segunda_takeoff',
          state: 28,
          player: { position: [0, 2, 0], rotation: [0, 0, 0], speed: 0, health: 100 },
          objectives: { progress: {}, completed: [] },
          campaign: { mission_index: 0, pilot_index: 0, dead_pilots: [], score: 12 },
          deaths_at_checkpoint: 0,
          flags: {},
          saved_at: 1700000000,
        }),
      );
      const r2Session = createMissionSession(state, { saveManager: r2Save });
      r2Session.bootToMenu();
      expect(r2Session.continueFromMenu()).toBe(true);
      r2Session.launchMission();
      r2Session.pause();
      syncState({ brand: 'xbox', scheme: 'arcade' });

      // Blurred-backdrop Escape on Pause with #pause-radio open collapses radio once without resuming flight.
      const radioHeader = root.querySelector<HTMLButtonElement>('[aria-controls="pause-radio"]')!;
      const radioPanel = root.querySelector<HTMLElement>('#pause-radio')!;
      radioHeader.click();
      expect(radioPanel.hidden).toBe(false);
      (document.activeElement as HTMLElement | null)?.blur();
      expect(document.activeElement).toBe(document.body);
      const pauseEsc1 = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
      document.body.dispatchEvent(pauseEsc1);
      expect(pauseEsc1.defaultPrevented).toBe(true);
      expect(radioPanel.hidden).toBe(true);
      expect(onResume).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(radioHeader);

      root.querySelector<HTMLButtonElement>('[data-action="open-pause-controls"]')!.click();
      expect(root.querySelector('[data-binding-id="bomb"]')).toBeNull();
      expect(root.querySelector('[data-callout="lt-text"]')?.textContent).toBe('LT: —');
      expect(root.querySelector('[data-callout="east-text"]')?.textContent).toBe('B: Voltar (menus)');
      expect(root.querySelector('[data-callout="west-text"]')?.textContent).toBe('X: —');
      root.querySelector<HTMLButtonElement>('[data-action="settings-back"]')!.click();

      // Return to Main Menu from Segunda campaign -> chapter remains 'segunda', global Configurações still shows bombs.
      r2Session.returnToMenu();
      syncState({ brand: 'xbox', scheme: 'arcade' });

      root.querySelector<HTMLButtonElement>('[data-action="open-settings"]')!.click();
      root.querySelector<HTMLButtonElement>('[data-inspect="gamepad"]')!.click();
      root.querySelector<HTMLButtonElement>('[data-scheme="arcade"]')!.click();
      expect(root.querySelector('[data-binding-id="bomb"]')).not.toBeNull();
      expect(root.querySelector('[data-callout="lt-text"]')?.textContent).toBe('LT: Soltar bomba');

      root.querySelector<HTMLButtonElement>('[data-scheme="classic"]')!.click();
      expect(root.querySelector('[data-binding-id="bomb"]')).not.toBeNull();
      expect(root.querySelector('[data-callout="east-text"]')?.textContent).toBe('B: Soltar bomba / Voltar');
      expect(root.querySelector('[data-callout="west-text"]')?.textContent).toBe('X: Soltar bomba');

      root.querySelector<HTMLButtonElement>('[data-inspect="keyboard"]')!.click();
      expect(root.querySelector('[data-binding-id="bomb"]')).not.toBeNull();
    } finally {
      window.removeEventListener('keydown', onWindowKeydown);
    }
  });

  it('requires neutral gamepad on BrowserInputSource scheme change and ignores non-standard mapping', () => {
    const pad = makePad({ values: { 7: 0.9 } });
    const source = new BrowserInputSource(new EventTarget() as Window, () => [pad]);
    try {
      expect(source.sample(1 / 60).throttleDelta).toBeCloseTo(0.9, 5);
      source.setFlightScheme('arcade');
      // Still holding RT at 0.9: blocked until released below 0.25.
      expect(source.sample(1 / 60).fire).toBe(false);
      pad.buttons[7]!.pressed = false;
      pad.buttons[7]!.value = 0.2;
      expect(source.sample(1 / 60).fire).toBe(false);
      // Fresh pull >= 0.60 fires!
      pad.buttons[7]!.pressed = true;
      pad.buttons[7]!.value = 0.8;
      expect(source.sample(1 / 60).fire).toBe(true);
    } finally {
      source.dispose();
    }

    const weirdPad = makePad({ pressed: [0], mapping: '' });
    const source2 = new BrowserInputSource(new EventTarget() as Window, () => [weirdPad]);
    try {
      expect(source2.getGamepadInfo().recognizedMapping).toBe(false);
      expect(source2.sample(1 / 60).fire).toBe(false);
      const ui = new GamepadUiTracker();
      expect(ui.sample(weirdPad, 0.016).confirm).toBe(false);
    } finally {
      source2.dispose();
    }
  });
});

export const __TEST_CONSTANTS_USED = GAMEPAD_BINDINGS.arcadeTriggerPress;
