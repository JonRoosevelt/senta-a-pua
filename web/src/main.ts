import { playHistoricalIntro } from './ui/historicalIntro.ts';
import { PROLOGUE_CONFIG } from './mission/prologueConfig.ts';
import { SoundEngine } from './audio/soundEngine.ts';
import { clearRadio } from './mission/missionFlow.ts';
import { SEGUNDA_TRAIN, segundaCarPoseAt } from './combat/segundaTrain.ts';
import { FixedTimestepClock } from './core/clock.ts';
import {
  CONTROLLER_BRAND_STORAGE_KEY,
  FLIGHT_SCHEME_STORAGE_KEY,
  GamepadUiTracker,
  INPUT_MODE_STORAGE_KEY,
  INVERT_PITCH_STORAGE_KEY,
  availableInputModes,
  isGamepadGameplayNeutral,
  nextInputMode,
  parseStoredControllerBrand,
  parseStoredInputMode,
  parseStoredInvertPitch,
  resolveFlightModeOnConnectionChange,
  resolveFlightScheme,
  resolveInputMode,
  type ControllerBrand,
  type FlightControlScheme,
  type GamepadUiActions,
  type InputMode,
} from './core/input.ts';
import {
  RECON_VANTAGE_LOOK,
  RECON_VANTAGE_POS,
  MicroTipsController,
  SpotterReconController,
  type TipStorageLike,
} from './core/spotterGuidance.ts';
import {
  buildWorldRenderState,
  createInitialGameState,
  type SimulationHooks,
} from './core/state.ts';
import { ADMIN_ENABLED, DEBUG_GATE, LAB_ACTIVE, PIAVE_GYM, PRIVATE_PREVIEW, SUFFOLK_GYM, SUZZARA_GYM } from './debug/gate.ts';
import type { DebugHandle } from './debug/install.ts';
import { FlightArrival } from './ui/flightArrival.ts';
import { getChapter } from './mission/chapter.ts';
import { createMissionSession, type MissionSession } from './mission/session.ts';
import { PROLOGUE_LAYOUT, SUFFOLK_LAYOUT } from './world/theatreHeights.ts';
import { CanopyOilVfx } from './world/canopyOilVfx.ts';
import type { TheatreId } from './world/theatreHeights.ts';
import { BrowserInputSource } from './platform/browserInput.ts';
import { mountGameSirUsb, type GameSirUsbHandle } from './platform/gameSirUsb.ts';
import { createBrowserStorageAdapter } from './platform/browserStorage.ts';
import { TouchControls, isTouchDevice } from './platform/touchControls.ts';
import { SaveManager } from './save/saveManager.ts';
import { sceneryFailures } from './render/assetRecovery.ts';
import { AssetLoader } from './render/assetLoader.ts';
import { createFlightBlur } from './render/flightBlur.ts';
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
import { bombReleaseActionable, buildHudOverlay, type HudOverlayData } from './ui/hudData.ts';
import { buildPrologueHudOverlay } from './ui/prologueHud.ts';
import { SegundaMemory } from './ui/segundaMemory.ts';
import { buildSegundaHudOverlay, tickStopDetail } from './ui/segundaHud.ts';
import { buildSuffolkHudOverlay } from './ui/suffolkHud.ts';
import { shouldResetCanopyOverlay } from './ui/canopyOverlayGuard.ts';
import { InputDeviceTracker, eventFiresTouch } from './ui/inputDeviceTracker.ts';
import { PIAVE_CLOSING } from './ui/piavePresentation.ts';
import { AppScreens, resolvePublicUrl, type InputModeUi, type ScreenCallbacks } from './ui/screens.ts';
import { advanceBuild } from './world/worldBuild.ts';
import { PoValleyWorldScene } from './world/worldScene.ts';
import { MemoryStorage } from './save/storage.ts';

async function boot(): Promise<void> {
  const params = new URLSearchParams(location.search);
  if (LAB_ACTIVE && !SUZZARA_GYM && !SUFFOLK_GYM && !PIAVE_GYM) {
    return (await import('./debug/lab.ts')).startLab();
  }
  const suffolkExercise = SUFFOLK_GYM ? await import('./debug/suffolkGym.ts') : null;
  const suzzaraExercise = SUZZARA_GYM ? await import('./debug/suzzaraGym.ts') : null;
  const piaveExercise = PIAVE_GYM ? await import('./debug/piaveGym.ts') : null;
  const exercise = suffolkExercise || suzzaraExercise || piaveExercise;
  const gymModule = DEBUG_GATE && params.get('debug') === '1' && params.get('gym') === '1'
    ? await import('./debug/gym.ts') : null;
  const mixer = gymModule ? gymModule.createMixer() : undefined;
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const hudRoot = document.getElementById('hud-root');
  const screensRoot = document.getElementById('screens-root');
  const touchRoot = document.getElementById('touch-root') ?? document.body;
  if (!canvas || !hudRoot || !screensRoot) {
    throw new Error('Missing #game-canvas, #hud-root or #screens-root in index.html');
  }

  const rendererProfile = resolveRendererProfile();
  const renderer = createGameRenderer({ canvas, profile: rendererProfile });
  const flightBlur = createFlightBlur(renderer, rendererProfile.mobile);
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
  if (!suffolkExercise && !piaveExercise) void fetchRemoteLiveTuning('/api/tuning', 1800).then((remote) => {
    if (remote) tuningController.apply(remote);
  });
  const spotter = new SpotterReconController();
  const safeTipStorage: TipStorageLike | null = (() => {
    if (gymModule || exercise) return null;
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  })();
  const microTips = new MicroTipsController(safeTipStorage);
  let reconSavedInvincible: boolean | null = null;

  const endReconIfActive = (): void => {
    if (!spotter.isActive()) return;
    spotter.skip();
    state.mission.reconActive = false;
    if (reconSavedInvincible !== null) {
      state.mission.invincible = reconSavedInvincible;
      reconSavedInvincible = null;
    }
    session.suppressHeldInput();
    keyboard.waitForNeutralGamepad();
    gamepadUi.requireRelease();
    touch?.syncThrottle();
  };

  const hud = new HudShell(hudRoot, {
    onPause: () => handlePauseToggle(),
    onSkipRecon: () => {
      if (state.mission.paused) return;
      endReconIfActive();
      updateHud();
    },
  });
  const arrival = new FlightArrival(hudRoot, canvas);
  const sound = new SoundEngine(undefined, mixer?.connect);
  let contextLost = false;
  const awaitingFirstDraw = new Set<TheatreId>();
  let entry: {
    chapter: TheatreId;
    steps: Generator<void, void>;
    phase: 'building' | 'draw' | 'rendered' | 'failed';
  } | null = null;
  const canopyOil = new CanopyOilVfx(document.body);

  const state = createInitialGameState();
  const saveManager = new SaveManager(gymModule || exercise ? new MemoryStorage() : createBrowserStorageAdapter());
  const gamepadUi = new GamepadUiTracker();
  let waitForMemoryPad = false;
  let memoryRevision = -1;
  const session: MissionSession = createMissionSession(state, {
    saveManager,
    getSegundaLaunchStatus: () => {
      if (entry) return 'loading';
      if (world.getTheatre() !== 'segunda') world.setTheatre('segunda');
      const status = world.segundaDefenseStatus;
      if (status === 'unconfigured') return 'failed';
      return status === 'ready' && !world.segundaDefensesReady ? 'idle' : status;
    },
    onSegundaOutboundMemory: (resume) => {
      resetInputs();
      keyboard.waitForNeutralGamepad();
      buildWorldRenderState(state, 1, renderState, session.combat.shakeIntensity);
      syncAll(1, 0);
      if (memory.start(world.scene, resume, joelOnLeft)) memoryRevision = session.segunda.revision;
      else resume();
    },
    previewMissions: PRIVATE_PREVIEW,
  });
  session.bootToMenu();

  const hasTouch = isTouchDevice();
  let gameSir: GameSirUsbHandle | null = null;
  const keyboard = new BrowserInputSource(window, undefined, () => gameSir?.getGamepad() ?? null);
  const touch = hasTouch ? new TouchControls(touchRoot as HTMLElement, {
    getThrottle: () => state.player.throttle,
    getOnGround: () => state.player.isOnGround,
    allowTakeoffThrottlePreset: () => session.isPrologueChapter() ||
      (session.isSegundaChapter() && !session.segunda.atPisa),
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
  let flightScheme: FlightControlScheme = resolveFlightScheme(readStored(FLIGHT_SCHEME_STORAGE_KEY));
  state.mission.invertPitch = parseStoredInvertPitch(readStored(INVERT_PITCH_STORAGE_KEY));
  keyboard.setFlightScheme(flightScheme);
  let cachedBrand: ControllerBrand =
    parseStoredControllerBrand(readStored(CONTROLLER_BRAND_STORAGE_KEY)) ?? 'generic';
  let padInfo = keyboard.getGamepadInfo();
  let gamepadConnected = padInfo.connected;
  let liveBrand: ControllerBrand = padInfo.brand;
  let livePadId = padInfo.id;
  let recognizedMapping = padInfo.recognizedMapping;
  let disconnectPauseNotice = false;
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
  const resolveEffectiveMode = (): InputMode => resolveInputMode({
    stored: storedMode,
    available: availableModes,
    connected: gamepadConnected && recognizedMapping,
    touch: hasTouch,
  });
  let inputMode = resolveEffectiveMode();
  let activeFlightGamepad = inputMode === 'gamepad';
  const preferredInputMode = (): InputMode =>
    storedMode && availableModes.includes(storedMode) ? storedMode : inputMode;
  const activeBrand = (): ControllerBrand => (gamepadConnected ? liveBrand : cachedBrand);
  const deviceTracker = new InputDeviceTracker({
    initialDevice: hasTouch ? 'touch' : 'keyboard',
    onChange: (device) => {
      deviceTracker.syncBodyClasses(document.body);
      screens?.onMenuDeviceChange(device);
    },
  });
  deviceTracker.syncBodyClasses(document.body);
  const inputModeUi = (): InputModeUi => ({
    mode: inputMode,
    preferredMode: preferredInputMode(),
    brand: activeBrand(),
    connected: gamepadConnected,
    available: availableModes,
    scheme: flightScheme,
    recognizedMapping,
    menuDevice: deviceTracker.getDevice(),
    disconnectPauseNotice,
  });

  function applyModeVisuals(): void {
    state.mission.touchAssist = inputMode === 'touch';
    document.body.classList.toggle('gamepad-active', inputMode === 'gamepad');
  }

  const clock = new FixedTimestepClock();
  const renderState = buildWorldRenderState(state, 1);
  const camera = cameraController.camera;

  let syncedSegundaRevision = -1;
  const syncSegundaReset = (): boolean => {
    if (syncedSegundaRevision === session.segunda.revision) return false;
    syncedSegundaRevision = session.segunda.revision;
    sound.clearSegundaEffects();
    world.resetSegunda();
    touch?.clearHeldActions();
    keyboard.clearHeldActions();
    keyboard.waitForNeutralGamepad();
    touch?.syncThrottle();
    return true;
  };

  const syncChapterCombat = (alpha: number): void => {
    if (session.isSegundaChapter()) syncSegundaReset();
    world.syncCombat(session, renderState, alpha, camera);
  };

  const syncCameraTargets = (): void => {
    cameraController.depot = state.mission.screen === 'mission' && session.isPrologueChapter() && session.prologue.phase === 'HANGAR_ATTACK'
      ? session.prologue.combat.hangar.pos : null;
    const { segunda } = session;
    const braking = segunda.isRailFlight && !segunda.breakingEast ? segunda.brakingTrain : null;
    const target = braking ?? segunda.searchTarget;
    cameraController.railView = braking ? 'braking' : target;
    cameraController.railSubject = target ? segundaCarPoseAt(
      SEGUNDA_TRAIN.cars[braking ? 0 : 3], segunda.getTrainRenderSample(1, target).headS, 0, target,
    ) : null;
  };

  const syncAll = (alpha: number, frameDt: number): void => {
    world.syncFromState(renderState, camera, canopyOil.isActive());
    const camOverride = spotter.isActive()
      ? {
          pos: RECON_VANTAGE_POS,
          lookAt: RECON_VANTAGE_LOOK,
          blendAlpha: spotter.getBlendAlpha(),
        }
      : null;
    syncCameraTargets();
    cameraController.update(renderState.player, frameDt, renderState.shakeIntensity, camOverride);
    syncChapterCombat(alpha);
  };

  const resetPrologueWorldState = (): void => {
    world.resetPrologueBlast();
    const pw = world.getPrologueWorld();
    for (const flak of PROLOGUE_LAYOUT.flakPositions) pw.setTargetDestroyed(flak.id, false);
    for (const truck of PROLOGUE_LAYOUT.truckPositions) pw.setTargetDestroyed(truck.id, false);
  };

  const syncPrologueWorldTargets = (): void => {
    if (!session.isPrologueChapter() || state.mission.screen !== 'mission') return;
    const pw = world.getPrologueWorld();
    for (const id of session.prologue.destroyedTargetIds) pw.setTargetDestroyed(id, true);
  };

  let lastSuffolkSig = '';
  const resetSuffolkWorldState = (): void => {
    const sw = world.getSuffolkWorld();
    sw.resetRings();
    sw.resetGunneryTargets();
    lastSuffolkSig = '';
  };

  const syncSuffolkWorldBindings = (): void => {
    if (!session.isSuffolkChapter() || state.mission.screen === 'menu') return;
    const sw = world.getSuffolkWorld();
    const rt = session.suffolk;
    const ringIds = [...SUFFOLK_LAYOUT.navRings.map((r) => r.id), SUFFOLK_LAYOUT.clearanceRing.id];
    const ringSig = ringIds.map((id) => rt.getRingState(id)).join(',');
    const panelSig = rt.combat.panels.map((p) => (p.destroyed ? '1' : '0')).join('');
    const sig = `${rt.phase}|${ringSig}|${panelSig}`;
    if (sig !== lastSuffolkSig) {
      lastSuffolkSig = sig;
      for (const id of ringIds) sw.setRingState(id, rt.getRingState(id));
      for (const panel of rt.combat.panels) sw.setGunneryTargetDestroyed(panel.id, panel.destroyed);
    }
    const dust = rt.consumeBullseyeDust();
    if (dust) sw.triggerBullseyeDust(dust.x, dust.z);
  };

  const syncWorldTheatre = (): void => {
    cameraController.setSegundaFraming(state.mission.screen !== 'menu' && session.isSegundaChapter());
    if (state.mission.screen === 'menu') {
      if (!gymModule && world.getTheatre() === 'segunda') world.setTheatre('piave');
      return;
    }
    const theatre: TheatreId = getChapter(state);
    if (world.getTheatre() !== theatre) world.setTheatre(theatre);
  };

  const handlePrologueBlastCues = (): void => {
    if (!session.isPrologueChapter()) return;
    if (session.prologue.consumeBlastStart()) {
      world.triggerPrologueBlast(true);
      sound.playSfx('explosionMunitionsHangar');
      resetInputs();
    }
    if (session.prologue.consumeOilStrike()) {
      sound.playSfx('oilCanopyHit');
    }
  };

  let latestOverlay: ReturnType<typeof buildHudOverlay> | null = null;
  let radioChapter: ReturnType<typeof getChapter> | null = null;
  let lastRadio: typeof session.flow.radio | typeof session.prologue.flow.radio |
    typeof session.suffolk.flow.radio | typeof session.segunda.radio = null;
  let recentRadio: { speaker: string; text: string }[] = [];
  let radioSegundaRevision = -1;

  const updateHud = (realDtSec = 0): void => {
    latestOverlay = null;
    const onMission = state.mission.screen === 'mission';
    const reconActive = onMission && spotter.isActive();
    const prologueChapter = session.isPrologueChapter();
    const segundaChapter = session.isSegundaChapter();
    const hideBombs = segundaChapter || session.isSuffolkChapter() && session.suffolk.phase === 'FINAL';
    hudRoot.classList.toggle('hud-segunda', segundaChapter);
    hudRoot.classList.toggle('hud-no-bombs', hideBombs);
    touch?.setBombAvailable(!hideBombs);
    touch?.root.classList.toggle('fire-unavailable', segundaChapter && !session.segunda.fireAvailable);
    const flashbackActive = session.isFlashbackActive();
    const memoryActive = memory.active || segundaChapter && session.segunda.phase === 'memory';
    const prologueBlast = prologueChapter && session.prologue.isBlastPhase();
    hudRoot.style.display = onMission && !flashbackActive && !memoryActive && !prologueBlast ? '' : 'none';
    touch?.setVisible(
      inputMode === 'touch' &&
        onMission &&
        !state.mission.paused &&
        !reconActive &&
        !flashbackActive &&
        !memoryActive &&
        !(prologueChapter && session.prologue.isBlastPhase()),
    );
    const applyGuidance = (overlay: HudOverlayData, stats: {
      roundsFired: number;
      bombsDropped: number;
    }): void => {
      const paused = state.mission.paused;
      overlay.guidancePaused = paused;
      const bombReady = bombReleaseActionable(overlay);
      const lesson = microTips.update({
        missionState: overlay.state,
        isOnGround: state.player.isOnGround,
        altitudeAgl: state.player.altitudeAgl,
        speed: state.player.speed,
        aimLocked: overlay.aimLock !== null && !session.isSuffolkChapter(),
        bombOnTarget: false,
        roundsFired: stats.roundsFired,
        bombsDropped: stats.bombsDropped,
        isTouch: inputMode === 'touch',
        inputMode,
        controllerBrand: activeBrand(),
        flightScheme,
        lesson: overlay.lesson,
        paused,
        suppressed: reconActive || overlay.dead || overlay.stall || overlay.flakWarning ||
          overlay.outOfBounds || Boolean(overlay.tip || overlay.banner || bombReady),
      }, realDtSec);
      overlay.tip = paused ? null : overlay.tip ?? lesson;
    };
    if (!onMission) {
      microTips.dismissCurrent();
      touch?.setLockHighlights(false, false);
      return;
    }
    if (prologueChapter) {
      if (flashbackActive) {
        microTips.dismissCurrent();
        touch?.setLockHighlights(false, false);
        return;
      }
      const prologueOverlay = buildPrologueHudOverlay(
        state,
        session.prologue.combat,
        session.prologue.flow,
        camera,
        viewport.width,
        viewport.height,
        session.prologue.respawnTimerSec,
        sound.isMuted,
        { mode: inputMode, brand: activeBrand(), scheme: flightScheme },
      );
      latestOverlay = prologueOverlay;
      if (prologueBlast) {
        microTips.dismissCurrent();
        touch?.setLockHighlights(false, false);
        return;
      }
      applyGuidance(prologueOverlay, session.prologue.combat.stats);
      hud.update(renderState, prologueOverlay, inputMode, activeBrand());
      touch?.setHudLockHighlights(prologueOverlay);
      return;
    }
    if (session.isSuffolkChapter()) {
      const suffolkOverlay = buildSuffolkHudOverlay(
        state,
        session.suffolk.combat,
        session.suffolk.flow,
        camera,
        viewport.width,
        viewport.height,
        session.suffolk.respawnTimerSec,
        sound.isMuted,
        { mode: inputMode, brand: activeBrand(), scheme: flightScheme },
      );
      latestOverlay = suffolkOverlay;
      applyGuidance(suffolkOverlay, session.suffolk.combat.stats);
      hud.update(renderState, suffolkOverlay, inputMode, activeBrand());
      touch?.setHudLockHighlights(suffolkOverlay);
      return;
    }
    if (segundaChapter) {
      microTips.dismissCurrent();
      const overlay = buildSegundaHudOverlay(
        state, session.segunda, camera, viewport.width, viewport.height, sound.isMuted, inputMode, activeBrand(), flightScheme,
      );
      latestOverlay = overlay;
      hud.update(renderState, overlay, inputMode, activeBrand());
      if (hud.taskVisible && !memoryActive && onMission) tickStopDetail(session.segunda, overlay, realDtSec);
      touch?.setHudLockHighlights(overlay);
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
        mode: inputMode,
        brand: activeBrand(),
        scheme: flightScheme,
        reconActive,
        reconProgress: spotter.getProgress(),
        realDtSec,
      },
    );
    applyGuidance(overlay, session.combat.stats);
    latestOverlay = overlay;
    hud.update(renderState, overlay, inputMode, activeBrand());
    if (reconActive) touch?.setLockHighlights(false, false);
    else touch?.setHudLockHighlights(overlay);
  };

  const resetInputs = (keepFlight = false): void => {
    touch?.clearHeldActions(keepFlight);
    keyboard.clearHeldActions(keepFlight);
    session.segunda.suppressHeldInput();
  };

  const joelOnLeft = () => session.segunda.formation.joelOnLeft(state.player);
  const memory = new SegundaMemory(document.body, keyboard, () => {
    resetInputs();
    keyboard.waitForNeutralGamepad();
    waitForMemoryPad = true;
    touch?.setVisible(false);
    if (touch) touch.root.style.display = memory.active ? 'none' : '';
    screensRoot.style.visibility = memory.active ? 'hidden' : '';
    sound.setPaused(memory.active ? memory.paused : state.mission.paused);
  }, (frame) => {
    if (!frame && state.mission.paused) sound.setPaused(true);
    sound.syncMemory(frame);
  });

  let intro: ReturnType<typeof playHistoricalIntro> | null = null;
  let piaveReturnPreloaded = false;
  const syncScreens = (piaveReturn = false): void => {
    if (intro) return;
    const chapter = getChapter(state);
    const inPiaveReturn = chapter === 'piave' && state.mission.screen === 'mission' &&
      state.mission.state === 'RETURN_TO_BASE';
    if (inPiaveReturn && !piaveReturnPreloaded) {
      piaveReturnPreloaded = true;
      sound.preloadVoiceover(resolvePublicUrl(PIAVE_CLOSING.audio));
    } else if (!inPiaveReturn) {
      piaveReturnPreloaded = false;
    }
    if (chapter !== radioChapter || state.mission.screen === 'menu' ||
        (chapter === 'segunda' && radioSegundaRevision !== session.segunda.revision)) {
      if (chapter !== 'segunda') keyboard.waitForNeutralGamepad(false);
      radioChapter = chapter;
      radioSegundaRevision = session.segunda.revision;
      lastRadio = null;
      recentRadio = [];
    }
    if (memory.active && (chapter !== 'segunda' || state.mission.screen !== 'mission' ||
        memoryRevision !== session.segunda.revision)) memory.cancel();
    if (chapter !== 'segunda' || state.mission.screen !== 'mission' || memory.active ||
        state.player.isDead || !session.segunda.isRailFlight) sound.clearSegundaEffects();
    screensRoot.inert = memory.active;
    if (chapter !== 'segunda' || state.mission.screen !== 'mission') session.segunda.clearRadio();
    const radio = state.mission.screen !== 'mission' || session.isFlashbackActive() || memory.active ? null
      : chapter === 'prologue' ? session.prologue.flow.radio
      : chapter === 'suffolk' ? session.suffolk.flow.radio
      : chapter === 'segunda' ? session.segunda.radio : session.flow.radio;
    const flashback = session.isFlashbackActive();
    sound.syncRadio(radio);
    if (radio && !radio.waitSec && radio !== lastRadio) {
      recentRadio = [{ speaker: radio.speaker, text: radio.text }, ...recentRadio].slice(0, 4);
    }
    lastRadio = radio?.waitSec ? null : radio;
    const ordnance =
      state.mission.screen === 'out_of_ordnance' ? session.getOrdnanceStatus() : null;
    screens.sync(state, session.getDebrief(), sound.isMuted, ordnance, inputModeUi(), {
      piaveBriefing: session.piaveBriefing,
      piaveReturn,
      prologueMiss: chapter === 'prologue' ? session.prologue.combat.missReason : undefined,
      flashbackActive: flashback,
      blastCue: session.prologue.isBlastPhase()
        ? (radio?.waitSec ? 'pending' : radio ? 'hit' : 'metal') : undefined,
      suffolkDebrief: session.getSuffolkDebrief(),
      segundaDebrief: session.segundaDebrief,
      segundaMemoryReplay: chapter === 'segunda' && memory.ready && state.mission.checkpointId !== 'segunda_takeoff',
      worldPreparation: entry ? entry.phase === 'failed' ? 'failed' : 'loading' : undefined,
      segundaLaunchStatus: chapter === 'segunda' && (state.mission.screen === 'briefing' || state.mission.screen === 'debrief')
        ? session.segundaLaunchStatus : undefined,
      replay: session.isReplay || (!!(suffolkExercise || piaveExercise) && state.mission.screen === 'debrief'),
      pauseDetails: state.mission.paused && latestOverlay
        ? {
            task: latestOverlay.task,
            primaryObjectives: latestOverlay.primaryObjectives,
            secondaryReveals: latestOverlay.secondaryReveals,
            pauseInstruction: latestOverlay.pauseInstruction,
            recentRadio,
          }
        : undefined,
    });
    sound.syncMusic(document.hidden || contextLost || screens.isOpening() || screens.piave.scene !== null ? null : state.mission,
      chapter === 'segunda' && (session.segunda.phase === 'intercept' || session.segunda.phase === 'braking'));
    gameSir?.setVisible(
      !gamepadConnected &&
        !gym?.choosing &&
        !flashback &&
        !memory.active &&
        screens.isSettingsOpen(),
    );
  };

  let debugHandle: DebugHandle | null = null;
  let debugSelectorOpen: (() => boolean) | null = null;

  function applyPauseState(): void {
    resetInputs();
    sound.setPaused(state.mission.paused);
    updateHud();
    syncScreens();
  }

  function handlePauseToggle(): void {
    if (state.mission.screen !== 'mission') return;
    if (session.isFlashbackActive() || memory.active ||
        (session.isSegundaChapter() && session.segunda.phase === 'memory')) return;
    if (debugSelectorOpen?.() ?? false) return;
    if (state.mission.paused) {
      disconnectPauseNotice = false;
      session.resume();
      keyboard.waitForNeutralGamepad();
      gamepadUi.requireRelease();
      sound.unlock();
      applyPauseState();
      return;
    }
    session.pause();
    gamepadUi.requireRelease();
    applyPauseState();
  }

  let memoryPreparedAt = -1;
  const retryAssets = () => {
    world.retryAssets();
    if (session.isSegundaChapter() && state.mission.screen === 'mission') {
      memoryPreparedAt = session.segunda.revision;
      void memory.prepare();
    }
  };

  const snapView = (): void => {
    arrival.clear();
    microTips.dismissCurrent();
    syncWorldTheatre();
    if (state.mission.screen !== 'menu') retryAssets();
    buildWorldRenderState(state, 1, renderState, session.combat.shakeIntensity);
    syncCameraTargets();
    cameraController.snapToPlayer(renderState.player);
    if (session.isSuffolkChapter() || getChapter(state) === 'piave') touch?.syncThrottle();
    world.syncFromState(renderState, camera);
    syncChapterCombat(1);
    syncPrologueWorldTargets();
    syncSuffolkWorldBindings();
    syncScreens();
    updateHud();
  };

  function* prepareBriefing(build: Generator<void, void> | null) {
    // A selection can happen inside the gamepad frame. Give the briefing a paint before any work.
    yield;
    while (build && !advanceBuild(build)) yield;
    yield;
    if (session.isPrologueChapter()) resetPrologueWorldState();
    snapView();
    yield;
    const shaders = world.prepareShaders(renderer, camera);
    while (!advanceBuild(shaders)) yield;
    yield;
  }

  const enterChapter = (): void => {
    entry = null;
    const chapter = getChapter(state);
    const build = state.mission.screen === 'briefing' && !exercise && !gymModule
      ? world.prepareTheatre(chapter) : null;
    if (build) awaitingFirstDraw.add(chapter);
    if (state.mission.screen === 'briefing' && awaitingFirstDraw.has(chapter)) {
      entry = { chapter, steps: prepareBriefing(build), phase: 'building' };
      arrival.clear();
      microTips.dismissCurrent();
      resetInputs();
      syncScreens();
      updateHud();
      return;
    }
    if (session.isPrologueChapter()) resetPrologueWorldState();
    if (session.isSuffolkChapter()) resetSuffolkWorldState();
    snapView();
  };

  const screenCallbacks: ScreenCallbacks = {
    onRetryAssets: retryAssets,
    onStart: () => {
      sound.unlock();
      syncScreens();
    },
    onReviewSegundaMemory: () => {
      if (state.mission.paused && session.isSegundaChapter() && memory.start(world.scene, () => {
        resetInputs();
        keyboard.waitForNeutralGamepad();
        syncScreens();
        updateHud();
      }, joelOnLeft)) {
        memoryRevision = session.segunda.revision;
        resetInputs();
        syncScreens();
        updateHud();
      }
    },
    getSelectableChapters: () => session.getSelectableChapters(),
    onSelectChapter: (chapter) => {
      if (!session.startChapterReplay(chapter)) return;
      sound.unlock();
      sound.handleEvents([{ type: 'ui_confirm' }]);
      endReconIfActive();
      spotter.resetForNewRun();
      sound.setBlastMuffle(false);
      canopyOil.reset();
      resetInputs();
      enterChapter();
    },
    onContinue: () => {
      sound.unlock();
      sound.handleEvents([{ type: 'ui_confirm' }]);
      sound.setBlastMuffle(false);
      canopyOil.reset();
      session.continueFromMenu();
      enterChapter();
    },
    onNewGame: source => {
      if (intro) return;
      sound.unlock();
      sound.handleEvents([{ type: 'ui_confirm' }]);
      endReconIfActive();
      spotter.resetForNewRun();
      sound.setBlastMuffle(false);
      canopyOil.reset();
      session.newCampaign();
      if (source !== 'menu' || gymModule || exercise) return enterChapter();
      sound.stopMusic(0);
      gamepadUi.requireRelease();
      intro = playHistoricalIntro(resolvePublicUrl('/briefing/historical-intro.mp4'), sound.isMuted,
        () => sound.toggleMute(), () => {
          intro = null;
          resetInputs();
          keyboard.waitForNeutralGamepad();
          gamepadUi.requireRelease();
          enterChapter();
        });
    },
    onQuit: () => {
      // Farewell panel is local to AppScreens; nothing to reset.
    },
    onLaunch: () => {
      if (session.state.mission.screen !== 'briefing' || entry || contextLost || document.hidden) return;
      sound.unlock();
      sound.handleEvents([{ type: 'ui_confirm' }]);
      sound.setBlastMuffle(false);
      canopyOil.reset();
      if (piaveExercise) {
        endReconIfActive();
        spotter.resetForNewRun();
      }
      const pending = state.mission.pendingCheckpointId;
      session.launchMission();
      resetInputs();
      session.suppressHeldInput();
      keyboard.waitForNeutralGamepad();
      gamepadUi.requireRelease();
      if (session.isSuffolkChapter()) resetSuffolkWorldState();
      snapView();
      if (state.mission.screen === 'mission' && (!pending || pending.endsWith('_briefing'))) {
        arrival.start(getChapter(state));
      }
    },
    onBackToMenu: () => {
      if (entry?.chapter === world.getTheatre()) world.setTheatre('piave');
      entry = null;
      sound.stopVoiceover();
      sound.setBlastMuffle(false);
      canopyOil.reset();
      disconnectPauseNotice = false;
      session.returnToMenu();
      gamepadUi.requireRelease();
      snapView();
    },
    onRetry: () => {
      endReconIfActive();
      spotter.resetForNewRun();
      sound.setBlastMuffle(false);
      canopyOil.reset();
      disconnectPauseNotice = false;
      session.retryMissionFromDebrief();
      resetInputs();
      keyboard.waitForNeutralGamepad();
      gamepadUi.requireRelease();
      snapView();
    },
    onReorganize: () => {
      sound.setBlastMuffle(false);
      canopyOil.reset();
      disconnectPauseNotice = false;
      session.organizeSquadronFromGameOver();
      if (session.isPrologueChapter()) resetPrologueWorldState();
      if (session.isSuffolkChapter()) resetSuffolkWorldState();
      resetInputs();
      keyboard.waitForNeutralGamepad();
      gamepadUi.requireRelease();
      snapView();
    },
    onFarewellBack: () => {
      session.returnToMenu();
      gamepadUi.requireRelease();
      snapView();
    },
    onResume: () => {
      retryAssets();
      disconnectPauseNotice = false;
      session.resume();
      keyboard.waitForNeutralGamepad();
      gamepadUi.requireRelease();
      sound.unlock();
      applyPauseState();
    },
    onRestartCheckpoint: () => {
      disconnectPauseNotice = false;
      endReconIfActive();
      sound.setBlastMuffle(false);
      canopyOil.reset();
      session.restartCheckpointFromPause();
      if (session.isPrologueChapter()) resetPrologueWorldState();
      if (session.isSuffolkChapter()) {
        sound.syncRadio(session.suffolk.flow.radio);
        resetSuffolkWorldState();
      }
      keyboard.waitForNeutralGamepad();
      gamepadUi.requireRelease();
      applyPauseState();
      snapView();
    },
    onToggleSound: () => {
      sound.unlock();
      sound.toggleMute(!!screens.campaignFrame);
      syncScreens();
    },
    onToggleInvertPitch: () => {
      state.mission.invertPitch = !state.mission.invertPitch;
      writeStored(INVERT_PITCH_STORAGE_KEY, state.mission.invertPitch ? '1' : '0');
      syncScreens();
    },
    onPauseMenu: () => {
      disconnectPauseNotice = false;
      endReconIfActive();
      sound.setBlastMuffle(false);
      canopyOil.reset();
      session.returnToMenuFromPause();
      gamepadUi.requireRelease();
      applyPauseState();
      snapView();
    },
    onRewindCheckpoint: () => {
      sound.unlock();
      sound.handleEvents([{ type: 'ui_confirm' }]);
      session.returnToCheckpointFromOutOfOrdnance();
      resetInputs();
      keyboard.waitForNeutralGamepad();
      gamepadUi.requireRelease();
      snapView();
    },
    onToggleInputMode: () => {
      sound.unlock();
      sound.handleEvents([{ type: 'ui_confirm' }]);
      const next = nextInputMode(preferredInputMode(), availableModes);
      storedMode = next;
      inputMode = resolveEffectiveMode();
      writeStored(INPUT_MODE_STORAGE_KEY, next);
      applyModeVisuals();
      resetInputs();
      updateHud();
      syncScreens();
    },
    onApplyControls: ({ scheme, invertPitch, restoreDefaults }) => {
      sound.unlock();
      sound.handleEvents([{ type: 'ui_confirm' }]);
      flightScheme = scheme;
      state.mission.invertPitch = invertPitch;
      writeStored(FLIGHT_SCHEME_STORAGE_KEY, scheme);
      writeStored(INVERT_PITCH_STORAGE_KEY, invertPitch ? '1' : '0');
      if (restoreDefaults) {
        storedMode = null;
        try {
          window.localStorage?.removeItem(INPUT_MODE_STORAGE_KEY);
        } catch {
          // Ignore storage errors.
        }
        inputMode = resolveFlightModeOnConnectionChange({
          currentMode: inputMode,
          stored: storedMode,
          available: availableModes,
          connected: gamepadConnected && recognizedMapping,
          touch: hasTouch,
          inLiveFlight: state.mission.screen === 'mission',
        });
        applyModeVisuals();
      }
      keyboard.setFlightScheme(scheme);
      keyboard.waitForNeutralGamepad();
      gamepadUi.requireRelease();
      resetInputs();
      session.suppressHeldInput();
      session.prologue.suppressHeldInput();
      session.suffolk.suppressHeldInput();
      updateHud();
      syncScreens();
    },
    onRestoreDefaultControls: () => {
      sound.unlock();
      sound.handleEvents([{ type: 'ui_confirm' }]);
      flightScheme = 'classic';
      state.mission.invertPitch = false;
      storedMode = null;
      writeStored(FLIGHT_SCHEME_STORAGE_KEY, 'classic');
      writeStored(INVERT_PITCH_STORAGE_KEY, '0');
      try {
        window.localStorage?.removeItem(INPUT_MODE_STORAGE_KEY);
      } catch {
        // Ignore storage errors.
      }
      inputMode = resolveFlightModeOnConnectionChange({
        currentMode: inputMode,
        stored: storedMode,
        available: availableModes,
        connected: gamepadConnected && recognizedMapping,
        touch: hasTouch,
        inLiveFlight: state.mission.screen === 'mission',
      });
      applyModeVisuals();
      keyboard.setFlightScheme('classic');
      keyboard.waitForNeutralGamepad();
      gamepadUi.requireRelease();
      resetInputs();
      session.suppressHeldInput();
      session.prologue.suppressHeldInput();
      session.suffolk.suppressHeldInput();
      updateHud();
      syncScreens();
    },
    onScreenTransition: () => {
      gamepadUi.requireRelease();
    },
    onSettingsVisibilityChange: () => {
      syncScreens();
    },
    onRestartMission: () => {
      sound.unlock();
      sound.handleEvents([{ type: 'ui_confirm' }]);
      endReconIfActive();
      spotter.resetForNewRun();
      if (!session.restartSegundaFromDebrief()) session.restartMissionFromOutOfOrdnance();
      resetInputs();
      keyboard.waitForNeutralGamepad();
      gamepadUi.requireRelease();
      snapView();
    },
    onPiaveReturnEnd: () => syncScreens(),
    onVoiceCue: () => sound.syncVoiceCue(),
    onReplayBlast: () => {
      if (!session.prologue.replayBlast(state.player)) return;
      canopyOil.reset();
      sound.setBlastMuffle(false);
      world.resetPrologueBlast();
      cameraController.snapToPlayer(state.player);
      handlePrologueBlastCues();
      syncScreens();
    },
    onPauseBriefing: paused => sound.setPaused(paused || state.mission.paused),
    onPreloadBriefingAudio: url => sound.preloadVoiceover(url),
    onPlayBriefingAudio: (url, onEnded, onBlocked, onPlaying) => {
      sound.playVoiceover(url, { onEnded, onBlocked, onPlaying });
    },
    onStopBriefingAudio: keepPreloadUrl => {
      sound.stopVoiceover(keepPreloadUrl);
    },
    onRetryBriefingAudio: (onPlaying) => {
      sound.retryVoiceover({ onPlaying });
    },
    onGetBriefingAudioTime: () => sound.getVoiceoverTimeSec(),
    onBriefingSlideChime: () => sound.playBriefingChime(),
    onFlashbackComplete: () => {
      sound.stopVoiceover();
      sound.setBlastMuffle(false);
      canopyOil.reset();
      gamepadUi.sample(keyboard.getActiveGamepad());
      if (suzzaraExercise) session.returnToMenu();
      else session.completePrologueFlashback();
      resetInputs();
      snapView();
    },
    onPiaveContinue: () => {
      sound.unlock();
      if (piaveExercise) {
        session.returnToMenu();
        endReconIfActive();
        resetInputs();
        snapView();
      } else if (session.advanceFromPiaveDebrief()) {
        endReconIfActive();
        resetInputs();
        enterChapter();
      } else {
        syncScreens();
      }
    },
    onSuffolkContinue: () => {
      sound.stopVoiceover();
      if (suffolkExercise) session.returnToMenu();
      else session.completeSuffolkDebrief();
      resetInputs();
      snapView();
    },
  };
  const buildId = import.meta.env.DEV
    ? 'desenvolvimento'
    : new URL(import.meta.url).pathname.match(/\/index-([\w-]+)\.js$/)?.[1] ?? 'indisponível';
  const screens = new AppScreens(screensRoot, screenCallbacks, buildId);
  gameSir = mountGameSirUsb(window, {
    onStateChange: () => refreshGamepadState(),
    container: screens.getUsbControlsContainer(),
    initiallyVisible: false,
  });

  const chapterGym = suzzaraExercise?.installSuzzaraGym(session, screenCallbacks, resetPrologueWorldState, snapView, () => {
    if (sound.isMuted) sound.toggleMute();
  })
    ?? suffolkExercise?.installSuffolkGym(session, screenCallbacks, () => {
      resetInputs();
      resetSuffolkWorldState();
      snapView();
      keyboard.waitForNeutralGamepad();
    })
    ?? piaveExercise?.installPiaveGym(session, screenCallbacks, () => {
      endReconIfActive();
      spotter.resetForNewRun();
      sound.stopVoiceover();
      sound.syncRadio(null);
      resetInputs();
      snapView();
      keyboard.waitForNeutralGamepad();
    });
  const assetIssues = () => [...new Set([
    ...Array.from(assetLoader.failures.values(), entry => entry.id), ...sceneryFailures.values(), ...memory.failures,
    ...(world.failedPanorama ? [world.failedPanorama] : []),
  ])].join(', ');
  chapterGym?.bindAssets(retryAssets, assetIssues);
  gymModule?.bindVisibility(world.scene, camera);
  const gym = gymModule?.installGym(session, {
    retryAssets, issues: assetIssues,
    pause: open => {
      resetInputs();
      touch?.syncThrottle();
      keyboard.waitForNeutralGamepad();
      screens.suspendCampaign(open || document.hidden || contextLost);
      sound.setPaused(open || state.mission.paused || memory.paused || screens.campaignPaused);
    },
    snap: () => {
      memory.cancel();
      sound.stopVoiceover();
      sound.syncRadio(null);
      sound.syncMusic(null);
      sound.clearSegundaEffects(true);
      sound.unlock();
      endReconIfActive();
      clock.reset();
      applyModeVisuals();
      snapView();
    },
    mist: enabled => world.setAtmosphereEnabled(enabled),
    mix: mixer!.select,
  });

  const startRecon = (force = false): boolean => {
    if (!spotter.trigger(force)) return false;
    if (reconSavedInvincible === null) {
      reconSavedInvincible = state.mission.invincible;
    }
    // Suppress Flak/collision damage during the 2.5 s Spotter Recon cut-in.
    state.mission.invincible = true;
    state.mission.reconActive = true;
    clearRadio(session.flow);
    resetInputs();
    session.suppressHeldInput();
    return true;
  };

  const hooks: SimulationHooks = {
    onFixedUpdate: (_state, dt) => {
      if (memory.active) return;
      const segundaTick = session.isSegundaChapter() && state.mission.screen === 'mission' && !state.mission.paused;
      const leavingPisa = segundaTick && session.segunda.atPisa;
      const inMemory = session.segunda.phase === 'memory';
      if (segundaTick) {
        syncWorldTheatre();
        if (memoryPreparedAt !== session.segunda.revision) {
          memoryPreparedAt = session.segunda.revision;
          void memory.prepare();
        }
        void sound.prepareMemoryWake();
      }
      const previousSuffolkPhase = session.suffolk.phase;
      const suffolkSpawnRevision = session.suffolk.runwaySpawnRevision;
      const piaveSpawnRevision = session.piaveSpawnRevision;
      const piaveRunwaySpawnRevision = session.piaveRunwaySpawnRevision;
      const checkpoint = state.mission.checkpointId;
      const input = inputSource.sample(dt);
      const sources = keyboard.getLastSampleSources();
      const touchInteracting = Boolean(touch?.isInteracting());
      if (state.mission.screen === 'mission' && !state.mission.paused && !memory.active && !session.isFlashbackActive()) {
        let nextFlightMode: InputMode | null = null;
        if (touchInteracting && availableModes.includes('touch')) {
          nextFlightMode = 'touch';
          activeFlightGamepad = false;
        } else if (sources.gamepad && gamepadConnected && recognizedMapping) {
          nextFlightMode = 'gamepad';
          activeFlightGamepad = true;
        } else if (sources.keyboard && availableModes.includes('keyboard')) {
          nextFlightMode = 'keyboard';
          activeFlightGamepad = false;
        }
        if (nextFlightMode && nextFlightMode !== inputMode) {
          inputMode = nextFlightMode;
          applyModeVisuals();
        }
      }
      gym?.tick(input.fire);
      const call = session.prologue.flow.radio;
      if (call?.id === 'pro_hit_blind') call.playing = sound.tickBlastRadio(dt);
      session.step(dt, input, startRecon);
      if (suffolkSpawnRevision !== session.suffolk.runwaySpawnRevision ||
          piaveRunwaySpawnRevision !== session.piaveRunwaySpawnRevision) {
        resetInputs();
        if (previousSuffolkPhase === 'CLEARANCE' && session.suffolk.phase === 'FINAL') arrival.start(null);
        const pad = keyboard.getActiveGamepad();
        keyboard.waitForNeutralGamepad(!isGamepadGameplayNeutral(pad, flightScheme));
        touch?.syncThrottle();
        cameraController.snapToPlayer(state.player);
        lastObservedDead = state.player.isDead;
      } else if (piaveSpawnRevision !== session.piaveSpawnRevision) {
        resetInputs();
        touch?.syncThrottle();
      } else if (checkpoint !== state.mission.checkpointId && session.isContinuousPiaveFlight(piaveSpawnRevision)) {
        // Another fixed step can sample held fire before the next frame.
        resetInputs(true);
      }
      if (segundaTick) {
        if (leavingPisa && session.segunda.isRailFlight) arrival.start('rail');
        if (syncSegundaReset()) {
          syncCameraTargets();
          cameraController.snapToPlayer(state.player);
          resetInputs();
        } else if (!inMemory && session.segunda.phase !== 'memory') {
          world.stepSegunda(session.segunda, dt);
        }
      }
      const events = session.takeEvents();
      if (events.length > 0) sound.handleEvents(events);
      if (events.some(event => event.type === 'mission_complete' && event.chapter === 'suffolk')) {
        syncScreens();
        screens.show('flashback');
      }
      if (events.some(event => event.type === 'mission_complete' && event.chapter === 'piave')) {
        syncScreens(true);
      }
      if (events.some((event) => event.type === 'mission_complete' && event.chapter === 'segunda')) {
        syncScreens();
        screens.playSegundaDiary(state.mission.campaignStarted && !session.isReplay);
      }
    },
    onJumpToCheckpoint: (id: string) => {
      sound.stopVoiceover();
      endReconIfActive();
      const ok = session.jumpToCheckpoint(id);
      if (ok) {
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
      snapView();
    },
  };

  function refreshGamepadState(): void {
    const info = keyboard.getGamepadInfo();
    if (
      info.connected === gamepadConnected &&
      info.id === livePadId &&
      info.recognizedMapping === recognizedMapping &&
      (!info.connected || info.brand === liveBrand)
    ) {
      return;
    }
    const wasConnected = gamepadConnected;
    const wasActiveInFlight =
      wasConnected &&
      !info.connected &&
      (inputMode === 'gamepad' || activeFlightGamepad) &&
      state.mission.screen === 'mission' &&
      !state.mission.paused &&
      !memory.active &&
      !session.isFlashbackActive();

    gamepadConnected = info.connected;
    liveBrand = info.brand;
    livePadId = info.id;
    recognizedMapping = info.recognizedMapping;
    if (gamepadConnected) {
      cachedBrand = info.brand;
      writeStored(CONTROLLER_BRAND_STORAGE_KEY, cachedBrand);
      disconnectPauseNotice = false;
    } else {
      activeFlightGamepad = false;
    }
    const inLiveFlight =
      state.mission.screen === 'mission' &&
      !state.mission.paused &&
      !memory.active &&
      !session.isFlashbackActive();
    const nextMode = resolveFlightModeOnConnectionChange({
      currentMode: inputMode,
      stored: storedMode,
      available: availableModes,
      connected: gamepadConnected && recognizedMapping,
      touch: hasTouch,
      inLiveFlight,
    });
    if (nextMode !== inputMode) {
      inputMode = nextMode;
      applyModeVisuals();
    }
    resetInputs();
    session.suppressHeldInput();
    session.prologue.suppressHeldInput();
    session.suffolk.suppressHeldInput();
    if (gamepadConnected) {
      keyboard.waitForNeutralGamepad();
      gamepadUi.requireRelease();
      gamepadUi.sample(keyboard.getActiveGamepad());
    } else {
      gamepadUi.reset();
    }
    if (wasActiveInFlight) {
      disconnectPauseNotice = true;
      session.pause();
      sound.setPaused(true);
    }
    updateHud();
    syncScreens();
  }

  function handleGamepadUi(ui: GamepadUiActions): void {
    if (ui.anyFreshInput) {
      deviceTracker.onFreshGamepadInput();
    }
    if (intro) {
      if (ui.pause) intro.togglePause();
      else if (ui.confirm || ui.cancel) intro.finish();
      return;
    }
    if (memory.active) {
      memory.gamepad(ui);
      return;
    }
    if (debugSelectorOpen?.() ?? false) return;
    if (spotter.isActive() && !state.mission.paused && !ui.pause) {
      if (ui.cancel || ui.confirm) {
        endReconIfActive();
        updateHud();
      }
      return;
    }
    if (ui.pause) {
      if (screens.campaignFrame) screens.toggleCampaignPause();
      else if (screens.isSettingsOpen()) screens.handleGamepadCancel();
      else if (state.mission.screen === 'mission') {
        sound.unlock();
        handlePauseToggle();
      }
      return;
    }
    if (state.mission.screen === 'mission' && !state.mission.paused && !screens.campaignFrame) return;
    if (ui.navY !== 0 || (ui.navX ?? 0) !== 0) screens.handleGamepadNav(ui.navY, ui.navX ?? 0);
    if (ui.confirm) {
      sound.unlock();
      screens.handleGamepadConfirm();
    } else if (ui.cancel) {
      screens.handleGamepadCancel();
    }
  }

  window.addEventListener('gamepadconnected', () => refreshGamepadState());
  window.addEventListener('gamepaddisconnected', () => refreshGamepadState());
  window.addEventListener('blur', () => {
    resetInputs();
    gamepadUi.requireRelease();
    keyboard.waitForNeutralGamepad();
  });
  document.addEventListener('visibilitychange', () => {
    memory.suspend(document.hidden || contextLost || !!gym?.choosing);
    intro?.suspend(document.hidden || contextLost);
    screens.suspendCampaign(document.hidden || contextLost || !!gym?.choosing);
    if (document.visibilityState === 'hidden') {
      sound.syncMusic(null);
      resetInputs();
      gamepadUi.requireRelease();
      keyboard.waitForNeutralGamepad();
      sound.clearSegundaEffects();
    }
  });

  // Menu input device switching (strictly separated from flight mode and touchAssist).
  window.addEventListener('mousemove', (event) => {
    deviceTracker.onMouseMove(event.clientX, event.clientY, eventFiresTouch(event));
  }, { passive: true });
  window.addEventListener('mousedown', (event) => {
    deviceTracker.onMouseClickOrWheel(eventFiresTouch(event));
  }, { passive: true });
  window.addEventListener('wheel', (event) => {
    deviceTracker.onMouseClickOrWheel(eventFiresTouch(event));
  }, { passive: true });
  const restoreTouchFlightIfActive = (target: EventTarget | null): void => {
    if (!hasTouch || !availableModes.includes('touch') || inputMode === 'touch') return;
    if (
      state.mission.screen !== 'mission' ||
      state.mission.paused ||
      memory.active ||
      session.isFlashbackActive() ||
      spotter.isActive()
    ) {
      return;
    }
    if (target instanceof Element && target.closest('button, [data-action]')) return;
    inputMode = 'touch';
    activeFlightGamepad = false;
    applyModeVisuals();
    updateHud();
  };
  window.addEventListener('touchstart', (event) => {
    deviceTracker.onTouchDown();
    restoreTouchFlightIfActive(event.target);
    sound.unlock();
  }, { passive: true });
  window.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch') {
      deviceTracker.onTouchDown();
      restoreTouchFlightIfActive(event.target);
    } else if (event.pointerType === 'mouse') {
      deviceTracker.onMouseClickOrWheel(false);
    }
    sound.unlock();
  }, { passive: true });

  const preventSelection = (event: Event): void => {
    event.preventDefault();
  };
  document.addEventListener('selectstart', preventSelection);
  document.addEventListener('contextmenu', preventSelection);
  document.addEventListener('dragstart', preventSelection);
  document.addEventListener('gesturestart', preventSelection, { passive: false });

  // Audio unlock + mute toggle (M) + keyboard navigation detection.
  window.addEventListener('keydown', (event) => {
    sound.unlock();
    if (
      event.key === 'Tab' ||
      event.key === 'Enter' ||
      event.key === 'Escape' ||
      event.key === ' ' ||
      event.key.startsWith('Arrow')
    ) {
      deviceTracker.onKeyboardNav();
    }
    if (intro) return intro.key(event);
    if (screens.isOpening() && event.key === 'Enter') {
      event.preventDefault();
      if (!event.repeat) screens.handleKeyboardConfirm();
      return;
    }
    if (
      (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
      screens.hasActiveScreen() &&
      !(event.target instanceof Node && screensRoot.contains(event.target))
    ) {
      event.preventDefault();
      const deltaY = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
      const deltaX = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
      screens.handleKeyboardNav(deltaY, deltaX);
      return;
    }
    if (memory.active && event.code !== 'KeyM') {
      if (event.code === 'Space' || event.code === 'Escape' || event.code === 'KeyP') event.preventDefault();
      if (!event.repeat && (event.code === 'Escape' || event.code === 'KeyP')) {
        memory.gamepad({ cancel: event.code === 'Escape', pause: event.code === 'KeyP', navX: 0, navY: 0, confirm: false });
      }
      return;
    }
    if (screens.campaignFrame && (event.code === 'KeyP' || (session.prologue.isBlastPhase() && event.code === 'Escape'))) {
      event.preventDefault();
      if (!event.repeat) screens.toggleCampaignPause();
      return;
    }
    if (event.repeat && (event.key === 'Enter' || event.code === 'Space') &&
        (screens.isCutsceneActive() || state.mission.screen === 'briefing')) {
      event.preventDefault();
      return;
    }
    if (screens.isCutsceneActive() && !event.repeat) {
      if ((event.code === 'Space' || event.key === 'Enter') && !(event.target instanceof HTMLButtonElement)) {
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
    if (spotter.isActive() && !state.mission.paused && event.code === 'Space' && !event.repeat) {
      event.preventDefault();
      endReconIfActive();
      updateHud();
      return;
    }
    if ((event.code === 'Escape' || event.key === 'Escape') && !event.repeat) {
      if (event.defaultPrevented) return;
      if (screens.hasActiveScreen()) {
        screens.handleWindowEscape(event);
        return;
      }
      if (state.mission.paused) {
        event.preventDefault();
        screens.handleKeyboardCancel();
        return;
      }
      if (state.mission.screen === 'mission' && !(debugSelectorOpen?.() ?? false)) {
        event.preventDefault();
        handlePauseToggle();
      }
      return;
    }
    if (event.code === 'KeyM' && !event.repeat) {
      sound.toggleMute(!!screens.campaignFrame);
      syncScreens();
    }
  });

  applyModeVisuals();
  buildWorldRenderState(state, 1, renderState, session.combat.shakeIntensity);
  world.syncFromState(renderState, camera);
  cameraController.snapToPlayer(renderState.player);
  syncChapterCombat(1);
  syncScreens();
  updateHud();

  if (DEBUG_GATE && !chapterGym) {
    hooks.onTriggerRecon = () => {
      if (state.mission.screen !== 'mission' || session.isSegundaChapter()) return false;
      return startRecon(true);
    };
    hooks.onSkipCutscene = () => screens.skipCutscene();
    hooks.onShowSlide = (index: number) => screens.showBriefingSlide(index);
    void import('./debug/install.ts').then((mod) => {
      const handle = mod.installDebug({
        renderer,
        hideOverlay: !!gym,
        state,
        hooks,
        snapCamera: () => {
          buildWorldRenderState(state, 1, renderState, session.combat.shakeIntensity);
          cameraController.snapToPlayer(renderState.player);
          world.syncFromState(renderState, camera);
          syncChapterCombat(1);
        },
        getCheckpointHud: () => session.getCheckpointHud(),
        setAtmosphereEnabled: (enabled: boolean) => world.setAtmosphereEnabled(enabled),
        setTheatre: (theatre) => world.setTheatre(theatre),
        triggerPrologueBlast: () => world.triggerPrologueBlast(),
      });
      debugHandle = handle;
      debugSelectorOpen = () => gym?.choosing ?? handle.isSelectorOpen();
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

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    contextLost = true;
    if (entry?.phase === 'rendered') entry.phase = 'draw';
    sound.syncMusic(null);
    memory.suspend(true);
    intro?.suspend(true);
    screens.suspendCampaign(true);
    sound.clearSegundaEffects();
    session.segunda.clearLook();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    memory.suspend(document.hidden);
    intro?.suspend(document.hidden);
    screens.suspendCampaign(document.hidden || !!gym?.choosing);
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
  let lastPiaveSpawn = session.piaveSpawnRevision;

  const frame = (nowMs: number) => {
    const cpuStart = performance.now();
    const frameMs = Math.max(0, nowMs - lastRafTs);
    lastRafTs = nowMs;

    if (gym?.returnedToMenu()) return;
    if (chapterGym?.choosing()) {
      requestAnimationFrame(frame);
      return;
    }
    handleViewportChange(false);
    refreshGamepadState();
    const realDtSec = Math.min(frameMs / 1000, 0.1);
    const wasInMemory = memory.active;
    if (wasInMemory) {
      memory.suspend(document.hidden || contextLost || !!gym?.choosing);
      if (memory.paused) keyboard.sample(0);
      else memory.tick(realDtSec, inputMode, activeBrand(), state.mission.invertPitch, flightScheme);
    }
    const pad = keyboard.getActiveGamepad();
    if (screens.isSettingsOpen()) {
      screens.updateSettingsLiveGamepad(pad);
    }
    const uiActions = gamepadUi.sample(pad, realDtSec);
    if (waitForMemoryPad) {
      waitForMemoryPad = !!pad && (Boolean(pad.pendingInput) ||
        pad.buttons.some(button => button.pressed || button.value > 0.1) ||
        pad.axes.some(axis => Math.abs(axis) > 0.15));
    } else if (
      !gym?.choosing &&
      !document.hidden &&
      !contextLost &&
      (uiActions.pause || uiActions.confirm || uiActions.cancel || uiActions.navX !== 0 || uiActions.navY !== 0)
    ) {
      handleGamepadUi(uiActions);
    }

    if (intro) {
      intro.tick(nowMs);
      requestAnimationFrame(frame);
      return;
    }

    const checkpoint = state.mission.checkpointId;
    const segundaCheckpointHandled =
      (lastObservedCheckpoint === 'segunda_takeoff' && checkpoint === 'segunda_approach') ||
      (lastObservedCheckpoint === 'segunda_approach' && checkpoint === 'segunda_retry') ||
      (lastObservedCheckpoint === 'segunda_retry' && checkpoint === 'segunda_final');
    if (
      state.mission.screen !== lastObservedScreen ||
      state.mission.paused !== lastObservedPaused ||
      state.player.isDead !== lastObservedDead
    ) {
      lastObservedScreen = state.mission.screen;
      lastObservedPaused = state.mission.paused;
      lastObservedDead = state.player.isDead;
      resetInputs();
    } else if (checkpoint !== lastObservedCheckpoint && !segundaCheckpointHandled) {
      resetInputs(session.isContinuousPiaveFlight(lastPiaveSpawn));
    }
    lastObservedCheckpoint = checkpoint;
    lastPiaveSpawn = session.piaveSpawnRevision;

    if (entry && (state.mission.screen !== 'briefing' || entry.chapter !== getChapter(state))) entry = null;
    if (entry) {
      if (!contextLost && !document.hidden) {
        if (entry.phase === 'rendered') {
          awaitingFirstDraw.delete(entry.chapter);
          entry = null;
        } else if (entry.phase === 'building') {
          try {
            if (entry.steps.next().done) entry.phase = 'draw';
          } catch (error) {
            entry.phase = 'failed';
            console.error('Could not prepare the briefing scene', error);
          }
        }
      }
      if (entry && (entry.phase !== 'draw' || contextLost || document.hidden)) {
        syncScreens();
        screens.tickBriefing(realDtSec);
        requestAnimationFrame(frame);
        return;
      }
    }

    const paused = gym?.choosing ||
      (session.prologue.isBlastPhase() && screens.campaignPaused) ||
      (state.mission.screen === 'mission' && state.mission.paused) ||
      state.mission.screen === 'out_of_ordnance';
    let alpha = 1;
    let frameDt = 0;
    if (!wasInMemory && !paused && !(contextLost && session.isSegundaChapter() && session.segunda.defenses)) {
      if (state.mission.screen === 'mission' && spotter.isActive()) {
        spotter.step(realDtSec);
        if (!spotter.isActive() && reconSavedInvincible !== null) {
          state.mission.invincible = reconSavedInvincible;
          reconSavedInvincible = null;
          session.suppressHeldInput();
          touch?.syncThrottle();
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

    }

    if (state.mission.screen !== 'menu') handlePrologueBlastCues();
    if (
      session.isPrologueChapter() &&
      canopyOil.isActive() &&
      session.prologue.phase !== 'BLAST' &&
      session.prologue.phase !== 'FLASHBACK_LIFE' &&
      session.prologue.phase !== 'DONE'
    ) {
      // Restart checkpoint (R key / pause menu) during the blast sequence clears the VFX layers.
      canopyOil.reset();
      sound.setBlastMuffle(false);
      resetPrologueWorldState();
    }
    if (
      shouldResetCanopyOverlay({
        overlayActive: canopyOil.isActive(),
        flashbackActive: session.isFlashbackActive(),
        screen: state.mission.screen,
        paused: state.mission.paused,
      })
    ) {
      canopyOil.reset();
      if (!session.isFlashbackActive()) sound.setBlastMuffle(false);
    }
    if (!paused && state.mission.screen === 'mission' && session.prologue.isBlastPhase() && !session.prologue.flow.radio) {
      if (!canopyOil.isActive()) {
        canopyOil.trigger();
        sound.setBlastMuffle(true);
      }
      const { blastDurationSec, metalStrikeSec } = PROLOGUE_CONFIG;
      const elapsed = session.prologue.getBlastElapsedSec() - metalStrikeSec;
      canopyOil.seek(Math.max(0, elapsed) * blastDurationSec / (blastDurationSec - metalStrikeSec));
    }
    syncWorldTheatre();
    syncPrologueWorldTargets();
    syncSuffolkWorldBindings();

    if (!paused || !spotter.isActive()) {
      buildWorldRenderState(state, alpha, renderState, session.combat.shakeIntensity);
      syncAll(alpha, frameDt);
    }
    syncScreens();
    if (!gym?.choosing) screens.tickBriefing(realDtSec);
    updateHud(paused ? 0 : realDtSec);
    const betweenScenes = session.isSegundaChapter() && session.segunda.phase === 'memory';
    const liveFlight = state.mission.screen === 'mission' && !state.player.isDead && !memory.active && !betweenScenes &&
      !session.isFlashbackActive() && !session.prologue.isBlastPhase() && !spotter.isActive();
    if (!liveFlight) {
      arrival.clear();
      if (betweenScenes && !memory.active) canvas.style.opacity = '0';
    } else arrival.update(frameDt, paused || document.hidden || contextLost);
    sound.updateEngine({
      diaryProp: screens.piave.prop,
      throttle: memory.power ?? state.player.throttle,
      speed: memory.speed ?? state.player.speed,
      onGround: state.player.isOnGround,
      dead: state.player.isDead,
      running: memory.active ? !memory.paused
        : state.mission.screen === 'mission' && !paused && !session.isFlashbackActive(),
    });
    sound.updateSpatialEngines(
      state.player.pos,
      state.player.rotationDeg,
      state.player.velocity,
      session.isSegundaChapter() ? session.segunda.formation.wingmen : session.combat.wingmen,
      session.isSegundaChapter() ? null : session.combat.fighter,
      state.mission.screen === 'mission' && !paused && !state.player.isDead && !memory.active && !session.isFlashbackActive(),
    );
    if (!paused && !contextLost && !document.hidden && state.mission.screen === 'mission' && !state.player.isDead &&
        !memory.active && session.isSegundaChapter() && session.segunda.isRailFlight) {
      for (const id of ['opening', 'west'] as const) {
        sound.updateSegundaTrain(id, session.segunda.getTrainAudioSample(alpha, id));
      }
    }

    if (!contextLost && memory.active) {
      if (memory.entering) renderer.render(world.scene, camera);
      else memory.render(renderer);
    }
    if (!contextLost && !memory.active) {
      const flightCamera = canopyOil.isActive() ? cameraController.pilotView(renderState.player) : camera;
      const observer = gym?.camera(camera.aspect);
      try {
        renderer.render(world.scene, observer ?? flightCamera);
      } catch (error) {
        if (entry?.phase !== 'draw') throw error;
        entry.phase = 'failed';
        console.error('Could not draw the briefing scene', error);
        syncScreens();
      }
      if (entry?.phase === 'draw' && !document.hidden) entry.phase = 'rendered';
      if (liveFlight && !paused && !document.hidden && frameDt > 0 && state.mission.timeScale > 0) {
        flightBlur(renderState.player.speed);
      }
      const target = session.isSegundaChapter() && state.mission.screen === 'mission' ? session.segunda.searchTarget : null;
      if (target && !observer && !paused && !document.hidden && !state.player.isDead) {
        if (frameMs > 100) session.segunda.clearLook();
        const bounds = canvas.getBoundingClientRect();
        const nodes = [
          ...hudRoot.querySelectorAll<HTMLElement>('.flight-place:not([hidden]), .hud-radio.is-visible, .hud-state, .hud-pause, .hud-flight, .hud-ordinance, .hud-throttle, .hud-warning-item.is-visible'),
          ...(inputMode === 'touch' ? touchRoot.querySelectorAll<HTMLElement>('.touch-stick, .touch-throttle, .touch-btn:not([hidden])') : []),
        ];
        const masks = nodes.filter(node => getComputedStyle(node).visibility === 'visible')
          .map(node => node.getBoundingClientRect()).filter(rect => rect.width > 0 && rect.height > 0);
        const covered = (x: number, y: number) => {
          const px = bounds.left + x * bounds.width;
          const py = bounds.top + y * bounds.height;
          return masks.some(rect => px >= rect.left && px <= rect.right && py >= rect.top && py <= rect.bottom);
        };
        session.observeSegundaCargo(target,
          world.segundaCargoVisible(target, flightCamera, canvas.clientHeight, false, covered));
      } else {
        session.segunda.clearLook();
      }
    }

    const cpuMs = performance.now() - cpuStart;
    if (debugHandle) {
      debugHandle.onFrame(nowMs, frameMs, cpuMs);
    }

    requestAnimationFrame(frame);
  };

  const adminRoute = ADMIN_ENABLED && (
    window.location.pathname === '/admin' || window.location.pathname === '/admin/' ||
    params.get('admin') === '1');
  if (!gym && !chapterGym && adminRoute) void import('./ui/adminTuning.ts').then((mod) => mod.mountAdminTuning());

  requestAnimationFrame(frame);
}

boot();
