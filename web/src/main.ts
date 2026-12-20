import { SoundEngine } from './audio/soundEngine.ts';
import { FixedTimestepClock } from './core/clock.ts';
import {
  CONTROLLER_BRAND_STORAGE_KEY,
  GamepadUiTracker,
  INPUT_MODE_STORAGE_KEY,
  availableInputModes,
  getControlHints,
  nextInputMode,
  parseStoredControllerBrand,
  parseStoredInputMode,
  resolveInputMode,
  type ControllerBrand,
  type GamepadUiActions,
  type InputMode,
} from './core/input.ts';
import {
  RECON_VANTAGE_LOOK,
  RECON_VANTAGE_POS,
  MicroTipsController,
  SpotterReconController,
  type ActiveMicroTip,
  type TipStorageLike,
} from './core/spotterGuidance.ts';
import {
  buildWorldRenderState,
  createInitialGameState,
  type MissionState,
  type SimulationHooks,
} from './core/state.ts';
import { DEBUG_GATE } from './debug/gate.ts';
import type { DebugHandle } from './debug/install.ts';
import { createMissionSession } from './mission/session.ts';
import { BrowserInputSource } from './platform/browserInput.ts';
import { createBrowserStorageAdapter } from './platform/browserStorage.ts';
import { TouchControls, isTouchDevice } from './platform/touchControls.ts';
import { SaveManager } from './save/saveManager.ts';
import { AssetLoader } from './render/assetLoader.ts';
import { ChaseCameraController } from './render/camera.ts';
import {
  createGameRenderer,
  resolveRendererProfile,
  syncRendererViewport,
} from './render/renderer.ts';
import {
  createLiveTuningController,
  fetchRemoteLiveTuning,
  registerLiveTuningController,
} from './tuning/liveTuningController.ts';
import { HudShell } from './ui/hud.ts';
import { buildHudOverlay } from './ui/hudData.ts';
import { AppScreens, type InputModeUi, type ScreenCallbacks } from './ui/screens.ts';
import { PoValleyWorldScene } from './world/worldScene.ts';

function boot(): void {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const hudRoot = document.getElementById('hud-root');
  const screensRoot = document.getElementById('screens-root');
  const touchRoot = document.getElementById('touch-root') ?? document.body;
  if (!canvas || !hudRoot || !screensRoot) {
    throw new Error('Missing #game-canvas, #hud-root or #screens-root in index.html');
  }

  const rendererProfile = resolveRendererProfile();
  const renderer = createGameRenderer({ canvas, profile: rendererProfile });
  const cameraController = new ChaseCameraController(
    Math.max(1, canvas.clientWidth || window.innerWidth) /
      Math.max(1, canvas.clientHeight || window.innerHeight),
  );
  let viewport = syncRendererViewport(
    renderer,
    cameraController,
    canvas,
    rendererProfile.maxPixelRatio,
    true,
  );
  const assetLoader = new AssetLoader({ mobile: rendererProfile.mobile });
  const world = new PoValleyWorldScene(assetLoader, {
    shadowMapSize: rendererProfile.shadowMapSize,
    mobile: rendererProfile.mobile,
  });
  const tuningController = createLiveTuningController((next) => {
    world.applyLiveTuning(next);
    cameraController.setBaseFov(next.cameraFov);
    renderer.toneMappingExposure = next.exposure;
  });
  registerLiveTuningController(tuningController);
  void fetchRemoteLiveTuning('/api/tuning', 1800).then((remote) => {
    if (remote) tuningController.apply(remote);
  });
  const spotter = new SpotterReconController();
  const safeTipStorage: TipStorageLike | null = (() => {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  })();
  const microTips = new MicroTipsController(safeTipStorage);
  let activeTip: ActiveMicroTip | null = null;
  let prevFlowState: MissionState = 'TAKEOFF';
  let reconSavedInvincible: boolean | null = null;

  const endReconIfActive = (): void => {
    if (!spotter.isActive()) return;
    spotter.skip();
    state.mission.reconActive = false;
    if (reconSavedInvincible !== null) {
      state.mission.invincible = reconSavedInvincible;
      reconSavedInvincible = null;
    }
  };

  const hud = new HudShell(hudRoot, {
    onPause: () => handlePauseToggle(),
    onSkipRecon: () => {
      endReconIfActive();
      updateHud();
    },
  });
  const sound = new SoundEngine();

  const state = createInitialGameState();
  const saveManager = new SaveManager(createBrowserStorageAdapter());
  const session = createMissionSession(state, { saveManager });
  session.bootToMenu();

  const hasTouch = isTouchDevice();
  const keyboard = new BrowserInputSource(window);
  const touch = hasTouch ? new TouchControls(touchRoot as HTMLElement, {
    getThrottle: () => state.player.throttle,
    getOnGround: () => state.player.isOnGround,
    base: keyboard,
  }) : null;
  if (touch) document.body.classList.add('is-touch');
  const inputSource = touch ?? keyboard;

  const readStored = (key: string): string | null => {
    try {
      return safeTipStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  };
  const writeStored = (key: string, value: string): void => {
    try {
      safeTipStorage?.setItem(key, value);
    } catch {
      // Ignore storage quota/privacy denial.
    }
  };
  let storedMode = parseStoredInputMode(readStored(INPUT_MODE_STORAGE_KEY));
  let cachedBrand: ControllerBrand =
    parseStoredControllerBrand(readStored(CONTROLLER_BRAND_STORAGE_KEY)) ?? 'generic';
  let padInfo = keyboard.getGamepadInfo();
  let gamepadConnected = padInfo.connected;
  let liveBrand: ControllerBrand = padInfo.brand;
  let livePadId = padInfo.id;
  if (gamepadConnected) {
    cachedBrand = padInfo.brand;
    writeStored(CONTROLLER_BRAND_STORAGE_KEY, cachedBrand);
  }
  const hasFinePointer = (() => {
    try {
      return window.matchMedia('(pointer: fine)').matches;
    } catch {
      return !hasTouch;
    }
  })();
  const hasKeyboard = !hasTouch || hasFinePointer;
  const availableModes = availableInputModes({ keyboard: hasKeyboard, touch: hasTouch });
  let inputMode: InputMode = resolveInputMode({
    stored: storedMode,
    available: availableModes,
    connected: gamepadConnected,
    touch: hasTouch,
  });
  const activeBrand = (): ControllerBrand => (gamepadConnected ? liveBrand : cachedBrand);
  const inputModeUi = (): InputModeUi => ({
    mode: inputMode,
    brand: activeBrand(),
    connected: gamepadConnected,
    available: availableModes,
  });

  function applyModeVisuals(): void {
    state.mission.touchAssist = inputMode === 'touch';
    document.body.classList.toggle('gamepad-active', inputMode === 'gamepad');
  }

  const clock = new FixedTimestepClock();
  const renderState = buildWorldRenderState(state, 1);
  const camera = cameraController.camera;

  const syncAll = (alpha: number, frameDt: number): void => {
    world.syncFromState(renderState, camera);
    const camOverride = spotter.isActive()
      ? {
          pos: RECON_VANTAGE_POS,
          lookAt: RECON_VANTAGE_LOOK,
          blendAlpha: spotter.getBlendAlpha(),
        }
      : null;
    cameraController.update(renderState.player, frameDt, renderState.shakeIntensity, camOverride);
    world.syncCombat(session.combat, renderState, alpha, camera);
  };

  const updateHud = (realDtSec = 0): void => {
    const onMission = state.mission.screen === 'mission';
    const reconActive = onMission && spotter.isActive();
    hudRoot.style.display = onMission ? '' : 'none';
    touch?.setVisible(
      inputMode === 'touch' && onMission && !state.mission.paused && !reconActive,
    );
    if (!onMission) {
      touch?.setLockHighlights(false, false);
      return;
    }
    const overlay = buildHudOverlay(
      state,
      session.combat,
      session.flow,
      camera,
      viewport.width,
      viewport.height,
      session.respawnTimerSec,
      sound.isMuted,
      {
        reconActive,
        reconProgress: spotter.getProgress(),
        tip: activeTip,
        controlsHint: getControlHints(inputMode, activeBrand()).footer,
      },
    );
    activeTip = microTips.update(
      {
        missionState: session.flow.state,
        isOnGround: state.player.isOnGround,
        altitudeAgl: state.player.altitudeAgl,
        speed: state.player.speed,
        aimLocked: overlay.aimLock !== null,
        bombOnTarget: Boolean(overlay.bombSight?.onTarget),
        roundsFired: session.combat.stats.roundsFired,
        bombsDropped: session.combat.stats.bombsDropped,
        isTouch: inputMode === 'touch',
        inputMode,
        controllerBrand: activeBrand(),
        suppressed: state.mission.paused || reconActive || state.player.isDead,
      },
      realDtSec,
    );
    overlay.tip = activeTip;
    hud.update(renderState, overlay);
    touch?.setLockHighlights(
      !reconActive && overlay.aimLock !== null,
      !reconActive && Boolean(overlay.bombSight?.onTarget),
    );
  };

  const resetInputs = (): void => {
    touch?.clearHeldActions();
    keyboard.clearHeldActions();
  };

  const syncScreens = (): void => {
    const ordnance =
      state.mission.screen === 'out_of_ordnance' ? session.getOrdnanceStatus() : null;
    screens.sync(state, session.getDebrief(), sound.isMuted, ordnance, inputModeUi());
  };

  let debugHandle: DebugHandle | null = null;
  let debugSelectorOpen: (() => boolean) | null = null;

  function applyPauseState(): void {
    resetInputs();
    sound.setPaused(state.mission.paused);
    syncScreens();
    updateHud();
  }

  function handlePauseToggle(): void {
    if (state.mission.screen !== 'mission') return;
    if (debugSelectorOpen?.() ?? false) return;
    if (state.mission.paused) {
      session.resume();
      sound.unlock();
      applyPauseState();
      return;
    }
    session.pause();
    applyPauseState();
  }

  const snapView = (): void => {
    buildWorldRenderState(state, 1, renderState, session.combat.shakeIntensity);
    cameraController.snapToPlayer(renderState.player);
    world.syncFromState(renderState, camera);
    world.syncCombat(session.combat, renderState, 1, camera);
    syncScreens();
    updateHud();
  };

  const screenCallbacks: ScreenCallbacks = {
    onContinue: () => {
      sound.unlock();
      sound.handleEvents([{ type: 'ui_confirm' }]);
      session.continueFromMenu();
      snapView();
    },
    onNewGame: () => {
      sound.unlock();
      sound.handleEvents([{ type: 'ui_confirm' }]);
      endReconIfActive();
      spotter.resetForNewRun();
      session.newGame();
      prevFlowState = session.flow.state;
      snapView();
    },
    onQuit: () => {
      // Farewell panel is local to AppScreens; nothing to reset.
    },
    onLaunch: () => {
      sound.unlock();
      sound.handleEvents([{ type: 'ui_confirm' }]);
      session.launchMission();
      snapView();
    },
    onBackToMenu: () => {
      session.returnToMenu();
      snapView();
    },
    onRetry: () => {
      endReconIfActive();
      spotter.resetForNewRun();
      session.retryMissionFromDebrief();
      prevFlowState = session.flow.state;
      snapView();
    },
    onReorganize: () => {
      session.organizeSquadronFromGameOver();
      snapView();
    },
    onFarewellBack: () => {
      session.returnToMenu();
      snapView();
    },
    onResume: () => {
      session.resume();
      sound.unlock();
      applyPauseState();
    },
    onRestartCheckpoint: () => {
      session.restartCheckpointFromPause();
      applyPauseState();
      snapView();
    },
    onToggleSound: () => {
      sound.unlock();
      sound.toggleMute();
      syncScreens();
    },
    onToggleInvertPitch: () => {
      state.mission.invertPitch = !state.mission.invertPitch;
      syncScreens();
    },
    onPauseMenu: () => {
      session.returnToMenuFromPause();
      applyPauseState();
      snapView();
    },
    onRewindCheckpoint: () => {
      sound.unlock();
      sound.handleEvents([{ type: 'ui_confirm' }]);
      session.returnToCheckpointFromOutOfOrdnance();
      resetInputs();
      snapView();
    },
    onToggleInputMode: () => {
      sound.unlock();
      sound.handleEvents([{ type: 'ui_confirm' }]);
      const next = nextInputMode(inputMode, availableModes);
      inputMode = next;
      storedMode = next;
      writeStored(INPUT_MODE_STORAGE_KEY, next);
      applyModeVisuals();
      resetInputs();
      updateHud();
      syncScreens();
    },
    onRestartMission: () => {
      sound.unlock();
      sound.handleEvents([{ type: 'ui_confirm' }]);
      endReconIfActive();
      spotter.resetForNewRun();
      session.restartMissionFromOutOfOrdnance();
      prevFlowState = session.flow.state;
      resetInputs();
      snapView();
    },
    onPlayBriefingAudio: (url, onEnded, onBlocked, onPlaying) => {
      sound.playVoiceover(url, { onEnded, onBlocked, onPlaying });
    },
    onStopBriefingAudio: () => {
      sound.stopVoiceover();
    },
    onRetryBriefingAudio: (onPlaying) => {
      sound.retryVoiceover({ onPlaying });
    },
    onGetBriefingAudioTime: () => sound.getVoiceoverTimeSec(),
    onBriefingSlideChime: () => sound.playBriefingChime(),
  };
  const screens = new AppScreens(screensRoot, screenCallbacks);

  const startRecon = (force = false): boolean => {
    if (!spotter.trigger(force)) return false;
    if (reconSavedInvincible === null) {
      reconSavedInvincible = state.mission.invincible;
    }
    // Suppress Flak/collision damage during the 2.5 s Spotter Recon cut-in.
    state.mission.invincible = true;
    state.mission.reconActive = true;
    resetInputs();
    return true;
  };

  const hooks: SimulationHooks = {
    onFixedUpdate: (_state, dt) => {
      session.step(dt, inputSource.sample(dt));
      const events = session.takeEvents();
      if (events.length > 0) sound.handleEvents(events);
    },
    onJumpToCheckpoint: (id: string) => {
      sound.stopVoiceover();
      endReconIfActive();
      const ok = session.jumpToCheckpoint(id);
      if (ok) {
        prevFlowState = session.flow.state;
        resetInputs();
        snapView();
      }
      return ok;
    },
    onKillPlayer: () => {
      session.killPlayer();
    },
    onDirectRun: () => {
      sound.stopVoiceover();
      endReconIfActive();
      spotter.resetForNewRun();
      session.beginDirectMission();
      prevFlowState = session.flow.state;
      snapView();
    },
  };

  function refreshGamepadState(): void {
    const info = keyboard.getGamepadInfo();
    if (
      info.connected === gamepadConnected &&
      info.id === livePadId &&
      (!info.connected || info.brand === liveBrand)
    ) {
      return;
    }
    const wasConnected = gamepadConnected;
    gamepadConnected = info.connected;
    liveBrand = info.brand;
    livePadId = info.id;
    if (gamepadConnected) {
      cachedBrand = info.brand;
      writeStored(CONTROLLER_BRAND_STORAGE_KEY, cachedBrand);
      if (!wasConnected && (storedMode === null || storedMode === 'gamepad')) {
        inputMode = 'gamepad';
        storedMode = 'gamepad';
        writeStored(INPUT_MODE_STORAGE_KEY, 'gamepad');
        applyModeVisuals();
        resetInputs();
      }
    }
    syncScreens();
    updateHud();
  }

  const gamepadUi = new GamepadUiTracker();
  function handleGamepadUi(ui: GamepadUiActions): void {
    if (debugSelectorOpen?.() ?? false) return;
    if (spotter.isActive()) {
      if (ui.cancel || ui.confirm) {
        endReconIfActive();
        updateHud();
      }
      return;
    }
    if (ui.pause) {
      if (state.mission.screen === 'mission') {
        sound.unlock();
        handlePauseToggle();
      }
      return;
    }
    if (state.mission.screen === 'mission' && !state.mission.paused) return;
    if (ui.navY !== 0) screens.handleGamepadNav(ui.navY);
    if (ui.confirm) {
      sound.unlock();
      screens.handleGamepadConfirm();
    } else if (ui.cancel) {
      screens.handleGamepadCancel();
    }
  }

  window.addEventListener('gamepadconnected', () => refreshGamepadState());
  window.addEventListener('gamepaddisconnected', () => refreshGamepadState());
  window.addEventListener('blur', () => resetInputs());
  window.addEventListener('pointercancel', () => resetInputs());
  window.addEventListener('touchcancel', () => resetInputs());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') resetInputs();
  });

  const preventSelection = (event: Event): void => {
    event.preventDefault();
  };
  document.addEventListener('selectstart', preventSelection);
  document.addEventListener('contextmenu', preventSelection);
  document.addEventListener('dragstart', preventSelection);
  document.addEventListener('gesturestart', preventSelection, { passive: false });

  // Audio unlock + mute toggle (M).
  window.addEventListener('pointerdown', () => sound.unlock(), { passive: true });
  window.addEventListener('touchstart', () => sound.unlock(), { passive: true });
  window.addEventListener('keydown', (event) => {
    sound.unlock();
    if (screens.isCutsceneActive() && !event.repeat) {
      if (event.code === 'Space' || event.code === 'Enter') {
        event.preventDefault();
        screens.advanceCutscene(true);
        return;
      }
      if (event.code === 'Escape') {
        event.preventDefault();
        screens.skipCutscene();
        return;
      }
    }
    if (spotter.isActive() && (event.code === 'Space' || event.code === 'Escape') && !event.repeat) {
      event.preventDefault();
      endReconIfActive();
      updateHud();
      return;
    }
    if (event.code === 'Escape' && !event.repeat) {
      if (state.mission.screen === 'mission' && !(debugSelectorOpen?.() ?? false)) {
        event.preventDefault();
        handlePauseToggle();
      }
      return;
    }
    if (event.code === 'KeyM' && !event.repeat) {
      sound.toggleMute();
      syncScreens();
    }
  });

  applyModeVisuals();
  buildWorldRenderState(state, 1, renderState, session.combat.shakeIntensity);
  world.syncFromState(renderState, camera);
  cameraController.snapToPlayer(renderState.player);
  world.syncCombat(session.combat, renderState, 1, camera);
  syncScreens();
  updateHud();

  if (DEBUG_GATE) {
    hooks.onTriggerRecon = () => {
      if (state.mission.screen !== 'mission') return false;
      return startRecon(true);
    };
    hooks.onSkipCutscene = () => screens.skipCutscene();
    hooks.onShowSlide = (index: number) => screens.showBriefingSlide(index);
    void import('./debug/install.ts').then((mod) => {
      const handle = mod.installDebug({
        renderer,
        state,
        hooks,
        snapCamera: () => {
          buildWorldRenderState(state, 1, renderState, session.combat.shakeIntensity);
          cameraController.snapToPlayer(renderState.player);
          world.syncFromState(renderState, camera);
          world.syncCombat(session.combat, renderState, 1, camera);
        },
        getCheckpointHud: () => session.getCheckpointHud(),
        setAtmosphereEnabled: (enabled: boolean) => world.setAtmosphereEnabled(enabled),
      });
      debugHandle = handle;
      debugSelectorOpen = () => handle.isSelectorOpen();
    });
  }

  const handleViewportChange = (force = false): void => {
    viewport = syncRendererViewport(
      renderer,
      cameraController,
      canvas,
      rendererProfile.maxPixelRatio,
      force,
    );
  };

  let contextLost = false;
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    contextLost = true;
  });
  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    handleViewportChange(true);
  });

  window.addEventListener('resize', () => handleViewportChange(false));
  window.addEventListener('orientationchange', () => {
    handleViewportChange(true);
    // iOS Safari frequently commits final landscape layout dimensions one frame after orientationchange.
    requestAnimationFrame(() => handleViewportChange(true));
  });
  window.visualViewport?.addEventListener('resize', () => handleViewportChange(false));

  let lastRafTs = performance.now();
  let lastObservedScreen = state.mission.screen;
  let lastObservedPaused = state.mission.paused;
  let lastObservedDead = state.player.isDead;
  let lastObservedCheckpoint = state.mission.checkpointId;

  const frame = (nowMs: number) => {
    const cpuStart = performance.now();
    const frameMs = Math.max(0, nowMs - lastRafTs);
    lastRafTs = nowMs;

    handleViewportChange(false);
    refreshGamepadState();
    const realDtSec = Math.min(frameMs / 1000, 0.1);
    const uiActions = gamepadUi.sample(keyboard.getActiveGamepad(), realDtSec);
    if (uiActions.pause || uiActions.confirm || uiActions.cancel || uiActions.navY !== 0) {
      handleGamepadUi(uiActions);
    }

    if (
      state.mission.screen !== lastObservedScreen ||
      state.mission.paused !== lastObservedPaused ||
      state.player.isDead !== lastObservedDead ||
      state.mission.checkpointId !== lastObservedCheckpoint
    ) {
      lastObservedScreen = state.mission.screen;
      lastObservedPaused = state.mission.paused;
      lastObservedDead = state.player.isDead;
      lastObservedCheckpoint = state.mission.checkpointId;
      resetInputs();
    }

    const paused =
      (state.mission.screen === 'mission' && state.mission.paused) ||
      state.mission.screen === 'out_of_ordnance';
    let alpha = 1;
    let frameDt = 0;
    if (!paused) {
      if (state.mission.screen === 'mission' && spotter.isActive()) {
        spotter.step(realDtSec);
        if (!spotter.isActive() && reconSavedInvincible !== null) {
          state.mission.invincible = reconSavedInvincible;
          reconSavedInvincible = null;
        }
      }
      state.mission.reconActive = state.mission.screen === 'mission' && spotter.isActive();
      const effectiveTimeScale = spotter.getEffectiveTimeScale(state.mission.timeScale);
      session.tickMissionClock(frameMs * effectiveTimeScale);
      const stepResult = clock.step(
        frameMs / 1000,
        (dt) => {
          hooks.onFixedUpdate?.(state, dt);
        },
        effectiveTimeScale,
      );
      alpha = stepResult.alpha;
      frameDt = stepResult.clampedDt;

      // Trigger Spotter Recon once per run on natural entry into SUPPRESS_DEFENSES.
      if (state.mission.screen === 'mission') {
        const curFlowState = session.flow.state;
        if (curFlowState === 'SUPPRESS_DEFENSES' && prevFlowState !== 'SUPPRESS_DEFENSES') {
          startRecon(false);
        }
        prevFlowState = curFlowState;
      }
    }

    buildWorldRenderState(state, alpha, renderState, session.combat.shakeIntensity);
    syncAll(alpha, frameDt);
    syncScreens();
    screens.tickBriefing(realDtSec);
    updateHud(paused ? 0 : realDtSec);
    sound.updateEngine({
      throttle: state.player.throttle,
      speed: state.player.speed,
      onGround: state.player.isOnGround,
      dead: state.player.isDead,
      running: state.mission.screen === 'mission' && !paused,
    });
    sound.updateSpatialEngines(
      state.player.pos,
      state.player.rotationDeg,
      state.player.velocity,
      session.combat.wingmen,
      session.combat.fighter,
      state.mission.screen === 'mission' && !paused && !state.player.isDead,
    );

    if (!contextLost) {
      renderer.render(world.scene, camera);
    }

    const cpuMs = performance.now() - cpuStart;
    if (debugHandle) {
      debugHandle.onFrame(nowMs, frameMs, cpuMs);
    }

    requestAnimationFrame(frame);
  };

  const adminRoute =
    window.location.pathname === '/admin' || window.location.pathname === '/admin/' ||
    new URLSearchParams(window.location.search).get('admin') === '1';
  if (adminRoute) void import('./ui/adminTuning.ts').then((mod) => mod.mountAdminTuning());

  requestAnimationFrame(frame);
}

boot();
