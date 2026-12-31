import { BOMB_CONFIG, TARGETS_CONFIG, TRAIN_CONFIG, TRUCKS_CONFIG } from '../combat/config.ts';
import { hasLivePlayerProjectiles, inspectOrdnance, restoreLoadout, type OrdnanceStatus } from '../combat/ordnance.ts';
import { stepCombat } from '../combat/simulation.ts';
import type { SegundaDefenseId } from '../combat/segundaDefense.ts';
import {
  countDestroyedBoxcars,
  countDestroyedFlaks,
  countDestroyedPillars,
  countDestroyedTrucks,
  countEscapedTrucks,
  countKilledFighters,
  createCombatState,
  isBridgeDestroyed,
  isLocomotiveDestroyed,
  pushExplosion,
  resetCombatState,
  startTrucks,
  stepExplosions,
  type CombatState,
  type ExplosionKind,
} from '../combat/targets.ts';
import { getCombatTelemetry, type CombatTelemetry } from '../combat/telemetry.ts';
import { resetBombPool, resetBulletPool } from '../combat/weapons.ts';
import { stepWingmen, syncWingmenToCheckpoint } from '../combat/wingmen.ts';
import { samplePoValleyHeight } from '../world/poValleyHeight.ts';
import { WORLD_CONFIG } from '../core/config.ts';
import type { FlightInput } from '../core/input.ts';
import { distVec3 } from '../core/math.ts';
import { createRng, type Rng } from '../core/rng.ts';
import {
  snapshotPlayerPrevious,
  type CheckpointId,
  type GameState,
  type MissionState,
  type PlayerState,
  type Vec3,
} from '../core/state.ts';
import { FLIGHT_CONFIG } from '../flight/config.ts';
import { stepPlayerFlight } from '../flight/flightModel.ts';
import { PIAVE_FINAL_ENTRY_Z, PIAVE_RETURN } from './campaignRunways.ts';
import { stepRunwayReturn } from './runwayReturn.ts';
import { SaveManager } from '../save/saveManager.ts';
import { MemoryStorage, type StorageAdapter } from '../save/storage.ts';
import { parseSegundaRetry, type SaveProgressV1, type SaveSnapshotV1, type SegundaRetry } from '../save/saveSchema.ts';
import {
  advanceToSegunda,
  applySave,
  buildSnapshot,
  checkpointDeath,
  clearPendingCheckpoint,
  completeMission,
  consumePendingCheckpoint,
  getCurrentPilot,
  initObjectives,
  isCampaignOver,
  persistChapterBoundary,
  persistDeathState,
  persistSegundaProgress,
  persistMissionComplete,
  prepareDeathSnapshot,
  refreshSaveRuntime,
  reportObjective,
  restoreObjectives,
  saveCheckpoint,
  startCampaign,
  startMission,
  startNewGame,
} from './campaign.ts';
import {
  BANNER_OUT_OF_BOUNDS,
  OPERATIONS_BOUNDS,
  isOutsideOperationsArea,
  returnHeadingDeg,
} from './bounds.ts';
import {
  CAMPAIGN_ORDER,
  DEBRIEF_RESULT_TEXT,
  MISSION_ID_PIAVE,
  MISSION_ID_PROLOGUE,
  MISSION_ID_SEGUNDA,
  MISSION_ID_SUFFOLK,
  PIAVE_BRIDGE_OBJECTIVE,
  SEGUNDA_EXIT_OBJECTIVE,
  type ChapterId,
} from './catalog.ts';
import { getChapterCheckpointById } from './chapterCheckpoints.ts';
import type { SegundaTrainId } from '../combat/segundaTrain.ts';
import { SegundaSession, stopped, type SegundaLossCause } from './segundaSession.ts';
import { getChapter, setChapter } from './chapter.ts';
import { CheckpointRegistry, getPhaseRespawn, type CheckpointDef } from './checkpoints.ts';
import type { Sprint2SfxKey } from '../audio/sprint2AudioManifest.ts';
import { PrologueRuntime } from './prologueSession.ts';
import { SuffolkRuntime, suffolkPhaseFromState, type SuffolkDebriefView } from './suffolkSession.ts';
import {
  BANNER_MISSION_START,
  CHECKPOINT_NOTICE_SEC,
  MISSION_FLOW_CONFIG,
  RADIO_LINES,
  applyMissionState,
  clearBanner,
  clearPilotLost,
  clearRadio,
  createMissionFlowState,
  phaseOrdinal,
  playRadio,
  resetDiscovery,
  restoreDiscovery,
  showBanner,
  showPilotLost,
  stepMissionFlow,
  PIAVE_RADIO,
  type MissionFlowState,
} from './missionFlow.ts';
import {
  applyMissionProgress,
  captureMissionProgress,
  progressSignature,
} from './progress.ts';
import { computeMissionRating, type MissionRatingResult } from './rules.ts';
import { getStateLabel, isMissionState } from './states.ts';

export type SimEvent =
  | { type: 'sfx'; key: Sprint2SfxKey }
  | { type: 'radio_stop' }
  | { type: 'volley' }
  | { type: 'enemy_fire'; pos: Vec3; distance?: number }
  | { type: 'segunda_flak_fire'; source: SegundaDefenseId; pos: Vec3; distance: number }
  | { type: 'bomb_drop' }
  | { type: 'explosion'; kind: ExplosionKind; distance?: number; pos?: Vec3 }
  | { type: 'radio'; id: string; serial?: number }
  | { type: 'player_crash' }
  | { type: 'mission_complete'; chapter?: ChapterId }
  | { type: 'game_over' }
  | { type: 'ordnance_empty' }
  | { type: 'ui_confirm' };

export type CrashReason = 'ground' | 'damage' | 'qa' | 'boundary';

export interface CheckpointHudView {
  checkpointId: CheckpointId | '';
  displayName: string;
  deathsAtCheckpoint: number;
  maxDeathsAtCheckpoint: number;
  hasSave: boolean;
  revision: number;
}

export interface PiaveBriefing {
  intro: 'opening' | 'orders';
}

export interface DebriefSummary {
  outcome: 'debrief' | 'game_over';
  bridgeDestroyed: boolean;
  pillarsDestroyed?: number;
  pillarsTotal?: number;
  locomotiveDestroyed: boolean;
  boxcarsDestroyed: number;
  boxcarsTotal: number;
  flaksDestroyed: number;
  flaksTotal: number;
  trucksDestroyed: number;
  trucksTotal: number;
  trucksEscaped: number;
  fightersDestroyed: number;
  integrityPct: number;
  missionTimeSec: number;
  missionTimeText: string;
  resultText: string;
  pilotName: string;
  pilotsLost: number;
  score: number;
  campaignPoints?: { current: number; previous?: number };
  rating: MissionRatingResult;
  telemetry: CombatTelemetry;
  state: MissionState;
}

export interface SegundaDebriefView {
  outcome: 'complete' | 'escaped' | 'empty' | 'crashed';
  stopped: boolean;
  stops: number | null;
  integrityPct: number;
  discoveredAll?: boolean;
  lossCause?: SegundaLossCause;
  pilotLost?: boolean;
  retrySearch?: boolean;
  retryStops?: number;
  retryBraking?: boolean;
  wagonActive?: boolean;
}

const SEGUNDA_TAKEOFF = getChapterCheckpointById('segunda_takeoff')!;
const SEGUNDA_FINAL = getChapterCheckpointById('segunda_final')!;
const SEGUNDA_APPROACH = getChapterCheckpointById('segunda_approach')!;
const SEGUNDA_RETRY = getChapterCheckpointById('segunda_retry')!;
const SEGUNDA_DEBRIEF = getChapterCheckpointById('segunda_debrief')!;

export type SegundaLaunchStatus = 'idle' | 'loading' | 'ready' | 'unconfigured' | 'failed';

function canLaunchSegunda(status: SegundaLaunchStatus): boolean {
  return status === 'ready' || status === 'unconfigured';
}

export interface MissionSessionOptions {
  saveManager?: SaveManager;
  storage?: StorageAdapter;
  previewMissions?: boolean;
  getSegundaLaunchStatus?: () => SegundaLaunchStatus;
  onSegundaOutboundMemory?: (resume: (joinedCalled?: boolean) => void) => void;
}

interface ApplyCheckpointOptions {
  showBanner: boolean;
  clearRadio: boolean;
  restoreScore?: boolean;
}

const GROUND_Y = WORLD_CONFIG.runway.y;

function terrainGroundAt(x: number, z: number): number {
  return Math.max(GROUND_Y, samplePoValleyHeight(x, z));
}
const AIRBORNE_SPAWN_THROTTLE = 0.78;
const TAKEOFF_SPAWN_THROTTLE = 0;
const MAX_QUEUED_EVENTS = 128;

function copyVec(target: Vec3, src: Vec3): void {
  target.x = src.x;
  target.y = src.y;
  target.z = src.z;
}

function clearProjectiles(combat: CombatState): void {
  resetBulletPool(combat.playerBullets);
  resetBulletPool(combat.enemyBullets);
  resetBombPool(combat.bombs);
  for (const shell of combat.flakShells) shell.active = false;
  combat.fireCooldownSec = 0;
  combat.prevFire = false;
  combat.prevBomb = false;
  combat.lockedTargetId = '';
  combat.lockedTargetPos = null;
  combat.gunAim = null;
}

export class MissionSession {
  readonly state: GameState;
  readonly combat: CombatState;
  readonly flow: MissionFlowState;
  readonly save: SaveManager;
  readonly prologue = new PrologueRuntime();
  readonly suffolk = new SuffolkRuntime();
  readonly segunda: SegundaSession;
  private readonly previewMissions: boolean;
  private readonly getSegundaLaunchStatus?: () => SegundaLaunchStatus;
  private campaignBeforeReplay: { chapter: ChapterId; mission: GameState['mission']; fromPicker: boolean } | null = null;
  segundaDebrief: SegundaDebriefView | null = null;
  private segundaPilotLost = false;
  private segundaRetry: SegundaRetry | null = null;
  respawnTimerSec = 0;
  private pendingBoundaryAbort = false;
  private boundarySnapshot: SaveSnapshotV1 | null = null;
  private piaveCheckpoint: SaveSnapshotV1 | null = null;

  private rng: Rng;
  private rngSeed: number;
  private prevReset = false;
  private fireLatch = true;
  private bombLatch = true;
  private events: SimEvent[] = [];
  private checkpointHud: CheckpointHudView;
  private checkpointHudRevision = 0;
  private debrief: DebriefSummary | null = null;
  private lastVolleys = 0;
  private lastEnemyShots = 0;
  private lastBombs = 0;
  private lastExplosionId = 0;
  private lastRadioSerial = 0;
  private savedProgressSignature = '';
  private piaveFinalSaved = false;
  private piavePointAwardedThisRun: { before: number; after: number } | null = null;
  piaveSpawnRevision = 0;
  piaveRunwaySpawnRevision = 0;
  piaveBriefing: PiaveBriefing = { intro: 'orders' };

  constructor(state: GameState, options: MissionSessionOptions = {}) {
    this.state = state;
    this.previewMissions = options.previewMissions === true;
    this.getSegundaLaunchStatus = options.getSegundaLaunchStatus;
    this.segunda = new SegundaSession(options.onSegundaOutboundMemory);
    this.save =
      options.saveManager ?? new SaveManager(options.storage ?? new MemoryStorage());
    this.prologue.setSaveManager(this.save);
    this.suffolk.setSaveManager(this.save);
    this.combat = createCombatState();
    this.rngSeed = state.mission.rngSeed;
    this.rng = createRng(this.rngSeed);
    this.flow = createMissionFlowState(state.mission.state);
    this.checkpointHud = {
      checkpointId: '',
      displayName: '—',
      deathsAtCheckpoint: state.mission.deathsAtCheckpoint,
      maxDeathsAtCheckpoint: state.mission.maxDeathsAtCheckpoint,
      hasSave: false,
      revision: 0,
    };
  }

  // ----- events (audio/HUD feedback) -----

  suppressHeldInput(): void {
    this.fireLatch = false;
    this.bombLatch = false;
    this.segunda.suppressHeldInput();
  }

  private awardPiaveBridgeCredit(): boolean {
    const m = this.state.mission;
    const before = m.score;
    if (!reportObjective(this.state, 'bridge_pillar')) return false;
    if (m.campaignStarted && !this.isReplay) {
      this.piavePointAwardedThisRun = { before, after: m.score };
    }
    return true;
  }

  private captureProgress(): SaveProgressV1 {
    return captureMissionProgress(this.combat, this.flow.state);
  }

  private progressStateSignature(progress: SaveProgressV1): string {
    const credited = this.state.mission.objectives.completed.includes(PIAVE_BRIDGE_OBJECTIVE) ? 1 : 0;
    return `${progressSignature(progress)}|${credited}`;
  }

  private markProgressSaved(): void {
    this.savedProgressSignature = this.progressStateSignature(this.captureProgress());
  }

  private unwindPiaveBridgeCredit(
    hasCredit = this.state.mission.objectives.completed.includes(PIAVE_BRIDGE_OBJECTIVE),
  ): void {
    if (hasCredit) this.state.mission.score = Math.max(0, this.state.mission.score - 1);
    this.piavePointAwardedThisRun = null;
  }

  private canResumePiave(): boolean {
    return phaseOrdinal(this.flow.state) >= phaseOrdinal('GERMAN_RESPONSE') ||
      inspectOrdnance(this.combat, this.state.player, this.state.mission.touchAssist, false).winnable;
  }

  getOrdnanceStatus(): OrdnanceStatus {
    const status = inspectOrdnance(this.combat, this.state.player, this.state.mission.touchAssist);
    const chapter = getChapter(this.state);
    if (chapter === MISSION_ID_SUFFOLK || chapter === MISSION_ID_PROLOGUE) {
      const runtime = chapter === MISSION_ID_SUFFOLK ? this.suffolk : this.prologue;
      status.bombsRemaining = runtime.combat.bombsRemaining;
      status.winnable = runtime.hasEnoughOrdnance(this.state.player.ammo);
      status.shortage = chapter === MISSION_ID_SUFFOLK
        ? this.suffolk.phase === 'DIVE_BOMB' ? 'bullseye' : 'panels'
        : status.bombsRemaining === 0 ? 'hangar' : 'guns';
    }
    return status;
  }

  getTelemetry(): CombatTelemetry {
    return getCombatTelemetry(this.combat, this.state.player);
  }

  returnToCheckpointFromOutOfOrdnance(): boolean {
    const m = this.state.mission;
    if (m.screen !== 'out_of_ordnance') return false;
    this.suppressHeldInput();
    m.screen = 'mission';
    m.paused = false;
    if (getChapter(this.state) === MISSION_ID_PROLOGUE || this.isSuffolkChapter()) {
      return this.restartCheckpointFromPause();
    }
    const checkpoint = this.piaveCheckpoint;
    const def = checkpoint && CheckpointRegistry.getById(checkpoint.checkpoint_id);
    if (checkpoint && def?.enabled) {
      this.applyCheckpoint(def, prepareDeathSnapshot(checkpoint), {
        showBanner: true, clearRadio: true, restoreScore: true,
      });
      return true;
    }
    this.unwindPiaveBridgeCredit();
    initObjectives(this.state);
    this.launchFallbackTakeoffWithCheckpointBanner();
    return true;
  }

  restartMissionFromOutOfOrdnance(): boolean {
    if (this.state.mission.screen !== 'out_of_ordnance') return false;
    if (getChapter(this.state) === MISSION_ID_PROLOGUE) this.prologue.restoreApproachScore(this.state);
    clearPendingCheckpoint(this.state);
    this.launchMission();
    return true;
  }

  private emit(event: SimEvent): void {
    if (this.events.length < MAX_QUEUED_EVENTS) this.events.push(event);
  }

  takeEvents(): SimEvent[] {
    if (this.events.length === 0) return [];
    const out = this.events;
    this.events = [];
    return out;
  }

  // ----- screens & menu flow -----

  bootToMenu(): void {
    this.suppressHeldInput();
    this.state.mission.screen = 'menu';
    this.state.mission.paused = false;
    refreshSaveRuntime(this.state, this.save, !this.previewMissions);
  }

  /** Programmatic New Game defaults to Piave direct-run; the menu calls newCampaign() (Prologue). */
  newGame(chapter: ChapterId = MISSION_ID_PIAVE): void {
    this.campaignBeforeReplay = null;
    this.piavePointAwardedThisRun = null;
    this.suppressHeldInput();
    this.prologue.active = false;
    this.suffolk.active = false;
    this.piaveBriefing = { intro: 'orders' };
    startNewGame(this.state, this.save, chapter);
    clearPendingCheckpoint(this.state);
    this.state.mission.paused = false;
    this.state.mission.screen = 'briefing';
  }

  /** Player-facing NOVO JOGO: starts the campaign at the Prologue chapter. */
  newCampaign(): void {
    this.newGame(MISSION_ID_PROLOGUE);
  }

  get isReplay(): boolean {
    return this.campaignBeforeReplay !== null;
  }

  getSelectableChapters(): readonly ChapterId[] {
    return this.previewMissions ? CAMPAIGN_ORDER : this.save.getUnlockedChapters();
  }

  startChapterReplay(chapter: ChapterId): boolean {
    if (this.state.mission.screen !== 'menu' || !this.getSelectableChapters().includes(chapter)) return false;
    this.prepareChapterReplay(chapter, true);
    return true;
  }

  private prepareChapterReplay(chapter: ChapterId, fromPicker = false): void {
    const m = this.state.mission;
    this.piaveBriefing = { intro: 'orders' };
    this.campaignBeforeReplay ??= { chapter: getChapter(this.state), mission: { ...m }, fromPicker };
    this.suppressHeldInput();
    this.prologue.active = false;
    this.suffolk.active = false;
    this.debrief = null;
    this.segundaDebrief = null;
    this.pendingBoundaryAbort = false;
    this.boundarySnapshot = null;
    this.piaveCheckpoint = null;
    this.piavePointAwardedThisRun = null;
    this.respawnTimerSec = 0;
    startCampaign(this.state, chapter);
    m.campaignStarted = false;
    m.paused = false;
    m.screen = 'briefing';
    initObjectives(this.state);
  }

  private unlockAfterReplay(chapter: ChapterId): void {
    if (this.campaignBeforeReplay?.fromPicker && !this.previewMissions) this.save.unlockNextChapter(chapter);
  }

  continueFromMenu(): boolean {
    this.suppressHeldInput();
    this.prologue.active = false;
    this.suffolk.active = false;
    const snapshot = this.save.loadSave(true);
    if (!snapshot) {
      refreshSaveRuntime(this.state, this.save, !this.previewMissions);
      return false;
    }
    if (snapshot.campaign.completed === true) {
      if (snapshot.mission_id !== MISSION_ID_PIAVE || !advanceToSegunda(this.state, this.save, snapshot)) {
        return false;
      }
    } else if (!applySave(this.state, snapshot)) {
      refreshSaveRuntime(this.state, this.save, !this.previewMissions);
      return false;
    }
    this.campaignBeforeReplay = null;
    this.piavePointAwardedThisRun = null;
    refreshSaveRuntime(this.state, this.save, !this.previewMissions);
    this.state.mission.paused = false;
    this.piaveBriefing = { intro: snapshot.checkpoint_id === 'piave_briefing' ? 'opening' : 'orders' };
    if (snapshot.mission_id === MISSION_ID_SUFFOLK) this.state.save.lastWriteOk = null;
    if (snapshot.mission_id === MISSION_ID_SUFFOLK && snapshot.checkpoint_id === 'suffolk_takeoff' &&
        snapshot.progress?.phase === 'SUFFOLK_FINAL') {
      this.launchSuffolk();
      return true;
    }
    if (this.isSegundaChapter()) {
      if (snapshot.checkpoint_id === SEGUNDA_DEBRIEF.id) {
        consumePendingCheckpoint(this.state);
        this.segunda.start(this.state);
        this.showSegundaDebrief('complete', null, snapshot.player.health);
        return true;
      }
      const id = this.state.mission.pendingCheckpointId;
      this.setSegundaCheckpoint(getChapterCheckpointById(id) ?? SEGUNDA_TAKEOFF);
    }
    this.state.mission.screen = 'briefing';
    if (snapshot.mission_id === MISSION_ID_PIAVE && snapshot.progress?.phase === 'RETURN_TO_BASE' &&
        snapshot.campaign.completed !== true) this.launchMission();
    return true;
  }

  advanceFromPiaveDebrief(): boolean {
    const m = this.state.mission;
    if (this.isReplay || getChapter(this.state) !== MISSION_ID_PIAVE || m.screen !== 'debrief' ||
        m.state !== 'DEBRIEFING' || this.debrief?.outcome !== 'debrief' || isCampaignOver(this.state)) {
      return false;
    }
    if (!advanceToSegunda(this.state, this.save)) return false;
    this.setSegundaCheckpoint(SEGUNDA_TAKEOFF);
    m.screen = 'briefing';
    this.suppressHeldInput();
    return true;
  }

  returnToMenu(): void {
    this.suppressHeldInput();
    const m = this.state.mission;
    if (m.screen === 'briefing') clearPendingCheckpoint(this.state);
    if (this.isSegundaChapter()) this.combat.explosions.length = 0;
    if (getChapter(this.state) === MISSION_ID_PROLOGUE) this.prologue.active = false;
    if (getChapter(this.state) === MISSION_ID_SUFFOLK) this.suffolk.active = false;
    if (this.campaignBeforeReplay) {
      const { chapter, mission } = this.campaignBeforeReplay;
      const { invertPitch, simTimeMs, touchAssist } = m;
      setChapter(this.state, chapter);
      Object.assign(m, mission, { invertPitch, simTimeMs, touchAssist });
      this.campaignBeforeReplay = null;
    }
    m.paused = false;
    m.screen = 'menu';
    refreshSaveRuntime(this.state, this.save, !this.previewMissions);
  }

  // ----- pause menu -----

  private suppressPausedInput(): void {
    this.suppressHeldInput();
    this.prologue.suppressHeldInput();
    this.suffolk.suppressHeldInput();
    const defenses = this.isSegundaChapter() ? this.segunda.defenses : undefined;
    if (defenses) defenses.playerHit = null;
  }

  pause(): boolean {
    const m = this.state.mission;
    if (this.state.player.isDead) return false;
    if (m.screen !== 'mission' || m.paused) return false;
    if (this.isSegundaChapter() && (this.respawnTimerSec > 0 || this.segunda.phase === 'memory')) return false;
    if (this.prologue.isFlashbackActive()) return false;
    m.paused = true;
    this.suppressPausedInput();
    return true;
  }

  resume(): boolean {
    const m = this.state.mission;
    if (m.screen !== 'mission' || !m.paused) return false;
    m.paused = false;
    this.suppressPausedInput();
    return true;
  }

  togglePause(): boolean {
    const m = this.state.mission;
    if (this.state.player.isDead) return false;
    if (m.screen !== 'mission') return false;
    if (this.isSegundaChapter() && (this.respawnTimerSec > 0 || this.segunda.phase === 'memory')) return false;
    m.paused = !m.paused;
    this.suppressPausedInput();
    return m.paused;
  }

  /** Wall-clock mission timer driven by the render loop; frozen while paused. */
  tickMissionClock(frameMs: number): void {
    const m = this.state.mission;
    if (m.screen !== 'mission' || m.paused) return;
    if (this.isSegundaChapter() && (this.respawnTimerSec > 0 || this.segunda.phase === 'memory')) return;
    m.missionTimeMs += Math.max(0, frameMs);
  }

  /** Manual restart from the pause menu: never writes saves or counts a death. */
  restartCheckpointFromPause(): boolean {
    const m = this.state.mission;
    if (this.state.player.isDead) return false;
    if (m.screen !== 'mission') return false;
    if (this.isSegundaChapter()) return this.respawnTimerSec <= 0 && this.beginSegundaFlight(this.segundaRetry);
    m.paused = false;
    if (getChapter(this.state) === MISSION_ID_PROLOGUE) {
      this.prologue.restartApproach(this.state);
      this.suppressHeldInput();
      this.updateCheckpointHud({ id: 'prologue_approach', displayName: 'Aproximação — Suzzara' });
      return true;
    }
    if (getChapter(this.state) === MISSION_ID_SUFFOLK) {
      this.suffolk.restartCheckpointFromSaved(this.state);
      this.suppressHeldInput();
      this.updateCheckpointHud({ id: 'suffolk_takeoff', displayName: m.checkpointLabel });
      return true;
    }
    if (this.flow.state === 'RETURN_TO_BASE') {
      this.restartPiaveFinal();
      return true;
    }
    const checkpoint = this.isReplay ? this.piaveCheckpoint : m.campaignStarted ? this.save.loadSave(true) : null;
    if (checkpoint) {
      const def = CheckpointRegistry.getById(checkpoint.checkpoint_id);
      if (def && def.enabled) {
        this.applyCheckpoint(def, checkpoint, { showBanner: true, clearRadio: true });
        return true;
      }
    }
    const current = m.checkpointId ? CheckpointRegistry.getById(m.checkpointId) : null;
    const def = current && current.enabled ? current : CheckpointRegistry.getById('takeoff');
    if (!def) return false;
    this.applyCheckpoint(def, null, { showBanner: true, clearRadio: true });
    return true;
  }

  returnToMenuFromPause(): void {
    const m = this.state.mission;
    if (m.screen !== 'mission' || this.state.player.isDead) return;
    m.paused = false;
    this.returnToMenu();
  }

  organizeSquadronFromGameOver(): void {
    if (this.state.mission.screen === 'mission' && this.state.player.isDead) return;
    this.suppressHeldInput();
    const chapter = getChapter(this.state);
    if (this.isReplay) {
      this.prepareChapterReplay(chapter);
      return;
    }
    this.prologue.active = false;
    this.suffolk.active = false;
    this.piaveBriefing = { intro: 'orders' };
    startCampaign(this.state, chapter);
    refreshSaveRuntime(this.state, this.save, !this.previewMissions);
    this.state.mission.screen = 'briefing';
  }

  retryMissionFromDebrief(): void {
    if (this.state.mission.screen === 'mission' && this.state.player.isDead) return;
    this.suppressHeldInput();
    if (this.isSegundaChapter()) {
      if (this.state.mission.screen === 'debrief' && !isCampaignOver(this.state)) {
        if (this.segundaDebrief?.outcome === 'complete') {
          const status = this.segundaLaunchStatus;
          if (!canLaunchSegunda(status)) return;
          this.prepareChapterReplay(MISSION_ID_SEGUNDA);
          this.beginSegundaFlight(null, status, SEGUNDA_TAKEOFF);
        } else {
          this.beginSegundaFlight(this.segundaRetry);
        }
      }
      return;
    }
    this.prepareChapterReplay(getChapter(this.state));
  }

  restartSegundaFromDebrief(): boolean {
    const m = this.state.mission;
    if (!this.isSegundaChapter() || m.screen !== 'debrief' || !this.segundaRetry ||
        this.segundaDebrief?.outcome === 'complete') return false;
    if (!this.beginSegundaFlight(null, this.segundaLaunchStatus, SEGUNDA_TAKEOFF)) return false;
    m.deathsAtCheckpoint = 0;
    saveCheckpoint(this.state, this.save, SEGUNDA_TAKEOFF.id);
    this.updateCheckpointHud(SEGUNDA_TAKEOFF);
    return true;
  }

  isContinuousPiaveFlight(previousSpawn: number): boolean {
    const { mission, player } = this.state;
    return getChapter(this.state) === MISSION_ID_PIAVE && mission.screen === 'mission' &&
      !mission.paused && !player.isDead && !mission.reconActive && this.piaveSpawnRevision === previousSpawn;
  }

  isPrologueChapter(): boolean {
    return getChapter(this.state) === MISSION_ID_PROLOGUE;
  }

  isFlashbackActive(): boolean {
    return this.prologue.isFlashbackActive();
  }

  /** Leaves the Prologue flashback (natural end or skip) -> Suffolk briefing, saving the boundary once. */
  completePrologueFlashback(): boolean {
    const ok = this.prologue.completeFlashback(this.state);
    if (ok) {
      if (this.isReplay) {
        this.unlockAfterReplay(MISSION_ID_PROLOGUE);
        this.returnToMenu();
        return true;
      }
      this.suppressHeldInput();
      this.updateCheckpointHud({ id: 'suffolk_briefing', displayName: 'Briefing — Suffolk Field' });
      this.emit({ type: 'ui_confirm' });
    }
    return ok;
  }

  private launchPrologue(): void {
    const m = this.state.mission;
    const pendingSnapshot = consumePendingCheckpoint(this.state);
    m.screen = 'mission';
    m.paused = false;
    if (!pendingSnapshot) {
      startMission(this.state);
    }
    this.prologue.start(this.state, this.save, { snapshot: pendingSnapshot, writeSave: true });
    this.updateCheckpointHud({ id: 'prologue_approach', displayName: 'Aproximação — Suzzara' });
  }

  isSuffolkChapter(): boolean {
    return getChapter(this.state) === MISSION_ID_SUFFOLK;
  }

  getSuffolkDebrief(): SuffolkDebriefView | null {
    return this.suffolk.getDebrief();
  }

  /** Suffolk debrief -> Piave briefing: writes the campaign boundary once (mission_id piave, piave_briefing). */
  completeSuffolkDebrief(): boolean {
    if (getChapter(this.state) !== MISSION_ID_SUFFOLK || this.state.mission.screen !== 'debrief') return false;
    if (this.isReplay) {
      this.returnToMenu();
      return true;
    }
    const m = this.state.mission;
    this.piaveBriefing = { intro: 'opening' };
    m.state = 'PIAVE_BRIEFING';
    m.stateLabel = getStateLabel('PIAVE_BRIEFING');
    m.checkpointId = 'piave_briefing';
    m.checkpointLabel = 'Briefing — Piave';
    this.suffolk.active = false;
    if (m.campaignStarted) {
      const ok = persistChapterBoundary(this.state, this.save, MISSION_ID_PIAVE, 'piave_briefing');
      if (!ok) setChapter(this.state, MISSION_ID_PIAVE);
      refreshSaveRuntime(this.state, this.save, !this.previewMissions);
    } else {
      setChapter(this.state, MISSION_ID_PIAVE);
    }
    m.screen = 'briefing';
    m.paused = false;
    this.emit({ type: 'ui_confirm' });
    return true;
  }

  isSegundaChapter(): boolean {
    return getChapter(this.state) === MISSION_ID_SEGUNDA;
  }

  private setSegundaCheckpoint(def: CheckpointDef): void {
    const m = this.state.mission;
    m.state = def.state;
    m.stateLabel = getStateLabel(def.state);
    m.checkpointId = def.id;
    m.checkpointLabel = def.displayName;
    this.updateCheckpointHud(def);
  }

  get segundaLaunchStatus(): SegundaLaunchStatus {
    return this.getSegundaLaunchStatus?.() ?? 'unconfigured';
  }

  beginSegundaFlight(
    retry: SegundaRetry | null,
    status = this.segundaLaunchStatus,
    def = getChapterCheckpointById(this.state.mission.checkpointId) ?? SEGUNDA_TAKEOFF,
    freshSortie = false,
    legacyApproach = false,
  ): boolean {
    if (!canLaunchSegunda(status)) return false;
    const m = this.state.mission;
    this.segundaRetry = retry;
    this.suppressHeldInput();
    this.debrief = null;
    this.segundaDebrief = null;
    this.segundaPilotLost = false;
    this.respawnTimerSec = 0;
    this.combat.explosions.length = 0;
    m.missionTimeMs = 0;
    m.screen = 'mission';
    m.paused = false;
    const entry = def.id === SEGUNDA_FINAL.id ? 'final' : def.id === SEGUNDA_TAKEOFF.id ? 'takeoff'
      : legacyApproach ? 'rail' : 'search';
    this.segunda.start(this.state, status === 'ready', retry, entry, freshSortie);
    if (retry && !this.segunda.hasEnoughAmmo(this.state.player.ammo)) {
      return this.beginSegundaFlight(null, status, SEGUNDA_TAKEOFF);
    }
    this.setSegundaCheckpoint(def);
    return true;
  }

  private launchSegunda(): void {
    const status = this.segundaLaunchStatus;
    if (!canLaunchSegunda(status)) return;
    const snapshot = consumePendingCheckpoint(this.state);
    if (!snapshot) startMission(this.state);
    const def = getChapterCheckpointById(snapshot?.checkpoint_id ?? '') ?? SEGUNDA_TAKEOFF;
    const atApproach = def.id === SEGUNDA_APPROACH.id;
    const retry = snapshot ? parseSegundaRetry(snapshot.flags.segunda_retry, atApproach) : null;
    this.beginSegundaFlight(retry, status, def, true, atApproach && !!snapshot && !retry);
    if (!snapshot && this.state.mission.campaignStarted) this.saveSegundaCheckpoint(def);
  }

  private showSegundaDebrief(outcome: SegundaDebriefView['outcome'], stops: number | null, health: number): void {
    const retry = this.segundaRetry;
    const retryStops = retry ? Number(stopped(retry.opening)) + Number(stopped(retry.west)) : 0;
    const next = retry && (stopped(retry.opening) ? retry.west : retry.opening);
    this.segundaDebrief = {
      outcome,
      stopped: outcome === 'complete',
      stops: this.segunda.train.identified || this.segunda.westTrain.identified ? stops : null,
      discoveredAll: this.segunda.westTrain.identified,
      integrityPct: Math.round(health / this.state.player.maxHealth * 100),
      lossCause: outcome === 'crashed' ? this.segunda.fatalImpact?.cause : undefined,
      pilotLost: outcome === 'crashed' && this.segundaPilotLost,
      retrySearch: next?.identified === false,
      retryStops,
      retryBraking: next?.engineHealth === 0 && !stopped(next),
      wagonActive: this.segunda.westTrain.identified && this.segunda.defenses?.wagon.disabled === false,
    };
    this.state.mission.screen = 'debrief';
    this.suppressHeldInput();
    if (outcome === 'complete') this.setSegundaCheckpoint(SEGUNDA_DEBRIEF);
  }

  private beginSegundaCrash(): void {
    const impact = this.segunda.fatalImpact;
    if (!impact) return;
    this.queuePlayerExplosion(impact.pos);
    this.respawnTimerSec = MISSION_FLOW_CONFIG.respawnDelaySec;
    this.segundaPilotLost = checkpointDeath(this.state);
    if (this.segunda.defenses && this.segundaRetry && this.segunda.hasEnoughAmmo(this.state.player.ammo)) {
      this.segundaRetry = this.segunda.captureRetry(this.state.player.ammo);
    }
    persistDeathState(this.state, this.save, this.segundaRetry);
    const def = getChapterCheckpointById(this.state.mission.checkpointId);
    if (def) this.updateCheckpointHud(def);
  }

  private finishSegundaCrash(): void {
    this.showSegundaDebrief('crashed', this.segunda.requiredStops, 0);
    if (isCampaignOver(this.state)) {
      this.state.mission.screen = 'game_over';
      this.emit({ type: 'game_over' });
    }
  }

  private saveSegundaCheckpoint(def: CheckpointDef): void {
    this.state.mission.deathsAtCheckpoint = 0;
    const flags = this.segundaRetry ? { segunda_retry: this.segundaRetry } : undefined;
    saveCheckpoint(this.state, this.save, def.id, null, { flags });
    this.setSegundaCheckpoint(def);
  }

  observeSegundaCargo(id: SegundaTrainId, visible: boolean): void {
    const m = this.state.mission;
    if (m.screen !== 'mission' || m.paused || !this.isSegundaChapter()) {
      this.segunda.clearLook();
      return;
    }
    const before = this.segunda.searchTarget;
    this.segunda.observeCargo(id, visible, m.simTimeMs / 1000);
    if (before && !this.segunda.searchTarget) this.storeSegundaProgress();
  }

  private storeSegundaProgress(): void {
    if (!this.segunda.hasEnoughAmmo(this.state.player.ammo)) return;
    this.segundaRetry = this.segunda.captureRetry(this.state.player.ammo);
    persistSegundaProgress(this.state, this.save, this.segundaRetry);
  }

  private stepSegunda(dt: number, input: FlightInput): void {
    const atPisa = this.segunda.atPisa;
    const priorStops = this.segunda.requiredStops;
    const mountDisabled = this.segunda.defenses?.wagon.disabled;
    const crossingDisabled = this.segunda.defenses?.crossing.disabled;
    const priorHealth = this.state.player.health;
    this.segunda.step(this.state, input, dt);
    if (atPisa !== this.segunda.atPisa) {
      if (this.segunda.atPisa) {
        this.segundaRetry = this.segunda.captureRetry(this.state.player.ammo);
        this.saveSegundaCheckpoint(SEGUNDA_FINAL);
      } else {
        this.suppressHeldInput();
        if (this.segunda.defenses) this.segundaRetry = this.segunda.captureRetry(this.state.player.ammo);
        this.saveSegundaCheckpoint(SEGUNDA_APPROACH);
      }
    }
    for (const event of this.segunda.events) {
      if (event.type === 'volley') this.emit({ type: 'volley' });
      if (event.type === 'flak_fire') {
        this.emit({
          type: 'segunda_flak_fire', source: event.source, pos: event.pos,
          distance: distVec3(this.state.player.pos, event.pos),
        });
      }
    }
    const stops = this.segunda.requiredStops;
    if (stops > 0 && this.state.mission.checkpointId === SEGUNDA_APPROACH.id && this.segunda.hasEnoughAmmo(this.state.player.ammo)) {
      this.segundaRetry = this.segunda.captureRetry(this.state.player.ammo);
      this.saveSegundaCheckpoint(SEGUNDA_RETRY);
    } else if (!this.segunda.atPisa && this.segunda.defenses &&
        (stops > priorStops || mountDisabled !== this.segunda.defenses.wagon.disabled ||
          crossingDisabled !== this.segunda.defenses.crossing.disabled)) {
      this.storeSegundaProgress();
    }
    const health = this.state.player.health;
    if (health > 0 && health < priorHealth) this.emit({ type: 'explosion', kind: 'flak_hit' });
    switch (this.segunda.phase) {
      case 'crashed':
        this.beginSegundaCrash();
        break;
      case 'escaped':
      case 'empty':
        this.showSegundaDebrief(this.segunda.phase, stops, health);
        break;
      case 'complete':
        reportObjective(this.state, SEGUNDA_EXIT_OBJECTIVE);
        saveCheckpoint(this.state, this.save, SEGUNDA_DEBRIEF.id);
        this.showSegundaDebrief('complete', stops, health);
        this.emit({ type: 'mission_complete', chapter: MISSION_ID_SEGUNDA });
        break;
    }
  }

  private launchSuffolk(): void {
    const m = this.state.mission;
    const pendingSnapshot = consumePendingCheckpoint(this.state);
    const isFlightRestore =
      pendingSnapshot !== null &&
      pendingSnapshot.mission_id === MISSION_ID_SUFFOLK &&
      pendingSnapshot.checkpoint_id === 'suffolk_takeoff';
    const restorePhase = isFlightRestore
      ? suffolkPhaseFromState(pendingSnapshot?.progress?.phase) ?? 'TAKEOFF'
      : null;
    if (m.screen === 'out_of_ordnance') this.suffolk.resetTraining(this.state);
    else if (!isFlightRestore) startMission(this.state);
    m.screen = 'mission';
    m.paused = false;
    this.suffolk.start(this.state, this.save, {
      snapshot: isFlightRestore ? pendingSnapshot : null,
      restorePhase,
      writeSave: true,
    });
    this.updateCheckpointHud({ id: 'suffolk_takeoff', displayName: m.checkpointLabel });
  }

  launchMission(): void {
    if (this.state.mission.screen === 'mission' && this.state.player.isDead) return;
    const m = this.state.mission;
    const chapter = getChapter(this.state);
    if (chapter === MISSION_ID_SEGUNDA) {
      if (m.screen === 'briefing') this.launchSegunda();
      return;
    }
    this.suppressHeldInput();
    m.paused = false;
    if (chapter === MISSION_ID_PROLOGUE) {
      this.launchPrologue();
      return;
    }
    if (chapter === MISSION_ID_SUFFOLK) {
      this.launchSuffolk();
      return;
    }
    const pendingId = m.pendingCheckpointId;
    const pendingSnapshot = consumePendingCheckpoint(this.state);
    if (pendingId || pendingSnapshot) {
      const def = CheckpointRegistry.getById(pendingId);
      if (def && def.enabled && pendingSnapshot) {
        m.screen = 'mission';
        this.piaveCheckpoint = pendingSnapshot;
        this.applyCheckpoint(def, pendingSnapshot, { showBanner: true, clearRadio: true });
      } else if (pendingId === 'piave_briefing') {
        // Campaign handoff save from Suffolk: Piave briefing launch starts a clean takeoff.
        this.cleanStartFromTakeoff();
      } else {
        this.launchFallbackTakeoffWithCheckpointBanner();
      }
      return;
    }
    this.cleanStartFromTakeoff();
  }

  // QA direct runs can read the saved checkpoint on death, but cannot write it.
  beginDirectMission(): void {
    const m = this.state.mission;
    this.suppressHeldInput();
    this.prologue.active = false;
    this.suffolk.active = false;
    setChapter(this.state, MISSION_ID_PIAVE);
    m.campaignStarted = false;
    m.pilotIndex = 0;
    m.pilotsRemaining = WORLD_CONFIG.mission.totalPilots;
    m.deadPilots = [];
    m.pilotsLostThisMission = 0;
    m.missionIndex = 0;
    m.score = 0;
    m.deathsAtCheckpoint = 0;
    m.deathsTotal = 0;
    clearPendingCheckpoint(this.state);
    initObjectives(this.state);
    this.cleanStartFromTakeoff();
  }

  private launchFallbackTakeoffWithCheckpointBanner(): void {
    const def = CheckpointRegistry.getById('takeoff')!;
    this.state.mission.screen = 'mission';
    this.applyCheckpoint(def, null, { showBanner: true, clearRadio: true });
  }

  private cleanStartFromTakeoff(): void {
    const m = this.state.mission;
    this.piaveCheckpoint = null;
    this.unwindPiaveBridgeCredit();
    startMission(this.state);
    const def = CheckpointRegistry.getById('takeoff')!;
    this.applyCheckpoint(def, null, { showBanner: false, clearRadio: true });
    m.screen = 'mission';
    showBanner(this.flow, BANNER_MISSION_START.title, BANNER_MISSION_START.text);
    playRadio(this.flow, PIAVE_RADIO.runway);
    if (m.campaignStarted || this.isReplay) {
      this.persistCheckpoint('takeoff');
    }
    this.updateCheckpointHud(def);
  }

  private writeProgressCheckpoint(def: CheckpointDef, progress: SaveProgressV1, preserveDeaths = false): boolean {
    const flags = { loadout: { ammo: this.state.player.ammo, bombs: this.combat.bombsRemaining,
      health: this.combat.pillars.map(p => p.health) } };
    this.piaveCheckpoint = buildSnapshot(this.state, def, this.save.nowSeconds(), progress);
    this.piaveCheckpoint.flags = flags;
    const ok = !this.isReplay && saveCheckpoint(this.state, this.save, def.id, progress, { preserveDeaths, flags });
    const label = progress.phase === def.state ? def.displayName : getStateLabel(progress.phase);
    this.state.mission.checkpointId = def.id;
    this.state.mission.checkpointLabel = label;
    this.updateCheckpointHud({ ...def, displayName: label });
    if (ok) this.emit({ type: 'ui_confirm' });
    return ok;
  }

  private persistCheckpoint(id: CheckpointId): boolean {
    const progress = this.captureProgress();
    this.savedProgressSignature = this.progressStateSignature(progress);
    if (!this.canResumePiave()) {
      return false;
    }
    const def = CheckpointRegistry.getById(id);
    if (!def) return false;
    if (this.isReplay) this.state.mission.deathsAtCheckpoint = 0;
    return this.writeProgressCheckpoint(def, progress);
  }

  /** Milestone autosave: keeps the last savable checkpoint id and records the live phase + targets. */
  private persistProgress(): boolean {
    const m = this.state.mission;
    const progress = this.captureProgress();
    this.savedProgressSignature = this.progressStateSignature(progress);
    if (!m.campaignStarted && !this.isReplay) return false;
    if (!this.canResumePiave()) {
      return false;
    }
    const current = m.checkpointId ? CheckpointRegistry.getById(m.checkpointId) : null;
    const def =
      current && current.enabled && current.savable ? current : CheckpointRegistry.getById('takeoff');
    if (!def) return false;
    return this.writeProgressCheckpoint(def, progress, def.id === m.checkpointId);
  }

  private maybeAutosaveProgress(): void {
    const m = this.state.mission;
    if ((!m.campaignStarted && !this.isReplay) || m.screen !== 'mission' || this.state.player.isDead) return;
    const progress = this.captureProgress();
    if (this.progressStateSignature(progress) === this.savedProgressSignature) return;
    this.persistProgress();
  }

  private updateCheckpointHud(def: Pick<CheckpointDef, 'id' | 'displayName'> | null): void {
    this.checkpointHudRevision += 1;
    const m = this.state.mission;
    this.checkpointHud = {
      checkpointId: def ? def.id : '',
      displayName: def ? def.displayName : '—',
      deathsAtCheckpoint: m.deathsAtCheckpoint,
      maxDeathsAtCheckpoint: m.maxDeathsAtCheckpoint,
      hasSave: this.state.save.continueVisible,
      revision: this.checkpointHudRevision,
    };
  }

  getCheckpointHud(): CheckpointHudView {
    return { ...this.checkpointHud };
  }

  getDebrief(): DebriefSummary | null {
    return this.debrief;
  }

  // ----- checkpoint apply / spawn -----

  private applyPlayerSpawnAt(
    player: PlayerState,
    def: CheckpointDef,
    pos: Vec3,
    rot: Vec3,
    speed: number,
    health: number,
    airborne: boolean = def.spawnAirborne,
  ): void {
    this.piaveSpawnRevision += 1;
    copyVec(player.pos, pos);
    copyVec(player.prevPos, pos);
    copyVec(player.rotationDeg, rot);
    copyVec(player.prevRotationDeg, rot);

    const yawRad = (rot.y * Math.PI) / 180;
    const fwdX = -Math.sin(yawRad);
    const fwdZ = -Math.cos(yawRad);
    player.speed = speed;
    player.velocity.x = airborne ? fwdX * speed : 0;
    player.velocity.y = 0;
    player.velocity.z = airborne ? fwdZ * speed : 0;

    player.throttle = airborne ? AIRBORNE_SPAWN_THROTTLE : TAKEOFF_SPAWN_THROTTLE;
    player.altitudeY = pos.y;
    player.altitudeAgl = airborne
      ? Math.max(0, pos.y - FLIGHT_CONFIG.wheelHeight - terrainGroundAt(pos.x, pos.z))
      : 0;
    player.health = Math.max(1, Math.min(player.maxHealth, health));
    player.ammo = player.maxAmmo;
    player.isDead = false;
    player.isOnGround = !airborne;
    player.takeoffMode = !airborne;
    player.crashGraceTimer = airborne ? FLIGHT_CONFIG.crashGraceSeconds : 0;
    player.pitchRate = 0;
    player.rollRate = 0;
    player.lookYawDeg = 0;
    player.prevLookYawDeg = 0;
    player.propAngle = 0;
    player.prevPropAngle = 0;
  }

  private applyCheckpoint(
    def: CheckpointDef,
    snapshot: SaveSnapshotV1 | null,
    options: ApplyCheckpointOptions,
  ): void {
    const state = this.state;
    const player = state.player;
    const m = state.mission;

    resetCombatState(this.combat);
    this.clearOutOfBounds();
    this.rngSeed = m.rngSeed;
    this.rng = createRng(this.rngSeed);
    this.lastVolleys = 0;
    this.lastEnemyShots = 0;
    this.lastBombs = 0;
    this.lastExplosionId = this.combat.nextEventId;

    const progress = snapshot?.progress ?? null;
    const phase: MissionState =
      snapshot && progress && isMissionState(progress.phase) ? progress.phase : def.state;
    const advancedPhase = snapshot !== null && phase !== def.state;
    const phasePose = advancedPhase ? getPhaseRespawn(phase) : null;

    let pos: Vec3 = def.spawnPosition;
    let rot: Vec3 = def.spawnRotationDeg;
    let speed = def.spawnSpeed;
    let health = player.maxHealth;
    if (snapshot) {
      const p = snapshot.player;
      if (phasePose) {
        pos = phasePose.position;
        rot = phasePose.rotationDeg;
        speed = phasePose.speed;
        health = p.health > 0 ? p.health : player.maxHealth;
      } else {
        pos = { x: p.position[0], y: p.position[1], z: p.position[2] };
        rot = { x: p.rotation[0], y: p.rotation[1], z: p.rotation[2] };
        speed = p.speed;
        health = p.health;
      }
    }
    const airborne = phasePose ? phasePose.airborne : def.spawnAirborne;
    this.applyPlayerSpawnAt(player, def, pos, rot, speed, health, airborne);
    this.piaveFinalSaved = phase === 'RETURN_TO_BASE' && snapshot !== null;
    if (phase === 'RETURN_TO_BASE') this.configurePiaveFinal();
    snapshotPlayerPrevious(player);

    const hadBridgeCredit = m.objectives.completed.includes(PIAVE_BRIDGE_OBJECTIVE);
    let scoreHasBridgeCredit = hadBridgeCredit;
    if (def.restoreFlags.objectives && snapshot) {
      restoreObjectives(state, snapshot.objectives);
      const snapshotHasBridgeCredit = m.objectives.completed.includes(PIAVE_BRIDGE_OBJECTIVE);
      if (this.isReplay || options.restoreScore || hadBridgeCredit !== snapshotHasBridgeCredit) {
        m.score = snapshot.campaign.score;
        scoreHasBridgeCredit = snapshotHasBridgeCredit;
      }
      if (!snapshotHasBridgeCredit) this.piavePointAwardedThisRun = null;
    }
    if (progress) applyMissionProgress(this.combat, progress, phase);
    restoreLoadout(snapshot?.flags.loadout, player, this.combat, this.combat.pillars, TARGETS_CONFIG.pillarHealth);

    clearBanner(this.flow);
    if (options.clearRadio) clearRadio(this.flow);
    this.flow.state = phase;
    this.flow.stateTimerSec = 0;
    this.flow.missionElapsedSec = 0;
    const ord = phaseOrdinal(phase);
    this.flow.firstHitCuePlayed = countDestroyedPillars(this.combat) >= 1;
    this.flow.flakCuePlayed = countDestroyedFlaks(this.combat) >= MISSION_FLOW_CONFIG.flakTotal;
    this.flow.fighterAnnounced = this.combat.fighter.active;
    this.flow.fighterCuePlayed = Boolean(progress?.destroyed.fighter);
    this.flow.trucksCuePlayed = this.combat.trucksStarted;
    this.flow.reconSmokeCuePlayed = ord > phaseOrdinal('NAVIGATE');
    this.flow.reconFlakCuePlayed = ord > phaseOrdinal('TARGET_RUN');
    restoreDiscovery(this.flow, this.combat, phase);
    this.flow.wingFlakCuePlayed = this.flow.discovered.flak;
    applyMissionState(state, phase);
    if (phase === 'RETURN_TO_BASE') this.clearPiaveReturnThreats();
    else syncWingmenToCheckpoint(this.combat.wingmen, state, phase);

    const label = phase === def.state ? def.displayName : getStateLabel(phase);
    m.checkpointId = def.id;
    m.checkpointLabel = label;
    m.paused = false;
    this.respawnTimerSec = 0;
    this.debrief = null;
    if (options.showBanner) {
      showBanner(this.flow, 'CHECKPOINT', label);
    }
    this.suppressHeldInput();
    if (snapshot && !this.canResumePiave()) {
      this.piaveCheckpoint = null;
      this.unwindPiaveBridgeCredit(scoreHasBridgeCredit);
      initObjectives(state);
      this.launchFallbackTakeoffWithCheckpointBanner();
      return;
    }
    this.markProgressSaved();
    this.updateCheckpointHud({ ...def, displayName: label });
  }

  private configurePiaveFinal(): void {
    const player = this.state.player;
    player.throttle = PIAVE_RETURN.final.throttle;
    player.crashGraceTimer = 0;
    player.velocity.y = Math.sin(PIAVE_RETURN.final.pitch * Math.PI / 180) * player.speed;
    player.velocity.z = -Math.cos(PIAVE_RETURN.final.pitch * Math.PI / 180) * player.speed;
    this.flow.runwayReturn = { phase: 'final', circuitLeg: 0 };
    for (const wingman of this.combat.wingmen) wingman.active = false;
    this.piaveRunwaySpawnRevision += 1;
  }

  private clearPiaveReturnThreats(): void {
    clearProjectiles(this.combat);
    this.combat.attackStarted = false;
    this.combat.shakeIntensity = 0;
    this.combat.hitMarkerSec = 0;
    this.combat.lastBombImpact = null;
    this.combat.pullUpWarningActive = false;
    this.combat.gunRecoveryDismissed = true;
    if (this.combat.fighter.alive) this.combat.fighter.active = false;
  }

  private restartPiaveFinal(): void {
    const m = this.state.mission;
    const def = CheckpointRegistry.getById(m.checkpointId) ?? CheckpointRegistry.getById('takeoff')!;
    const pose = getPhaseRespawn('RETURN_TO_BASE');
    const player = this.state.player;
    this.applyPlayerSpawnAt(player, def, pose.position, pose.rotationDeg, pose.speed, player.maxHealth, pose.airborne);
    this.configurePiaveFinal();
    this.clearPiaveReturnThreats();
    this.combat.bombsRemaining = BOMB_CONFIG.count;
    restoreLoadout(this.piaveCheckpoint?.flags.loadout, player, this.combat, this.combat.pillars, TARGETS_CONFIG.pillarHealth);
    this.combat.explosions.length = 0;
    this.clearOutOfBounds();
    clearRadio(this.flow);
    this.suppressHeldInput();
    this.respawnTimerSec = 0;
    m.paused = false;
    this.updateCheckpointHud({ id: def.id, displayName: getStateLabel('RETURN_TO_BASE') });
  }

  private clearOutOfBounds(): void {
    const m = this.state.mission;
    m.outOfBounds = false;
    m.outOfBoundsCountdownSec = OPERATIONS_BOUNDS.countdownSec;
    m.returnHeadingDeg = 0;
    if (this.flow.radio?.id === RADIO_LINES.outOfBounds.id) clearRadio(this.flow);
  }

  private updateOutOfBounds(dt: number): boolean {
    const m = this.state.mission;
    const player = this.state.player;
    if (m.screen !== 'mission' || player.isDead || player.isOnGround || m.paused || m.reconActive) {
      if (m.outOfBounds && (player.isOnGround || m.reconActive || player.isDead)) {
        this.clearOutOfBounds();
      }
      return false;
    }
    if (!isOutsideOperationsArea(player.pos)) {
      if (m.outOfBounds) this.clearOutOfBounds();
      return false;
    }
    m.returnHeadingDeg = returnHeadingDeg(player.pos);
    if (!m.outOfBounds) {
      m.outOfBounds = true;
      m.outOfBoundsCountdownSec = OPERATIONS_BOUNDS.countdownSec;
      playRadio(this.flow, RADIO_LINES.outOfBounds);
    }
    m.outOfBoundsCountdownSec = Math.max(0, m.outOfBoundsCountdownSec - dt);
    if (m.outOfBoundsCountdownSec <= 0) {
      this.triggerBoundaryAbort();
      return true;
    }
    return false;
  }

  private triggerBoundaryAbort(): void {
    const state = this.state;
    const m = state.mission;
    this.clearOutOfBounds();
    const current = m.checkpointId ? CheckpointRegistry.getById(m.checkpointId) : null;
    const def = current && current.enabled ? current : CheckpointRegistry.getById('takeoff')!;
    this.boundarySnapshot = buildSnapshot(
      state,
      def,
      this.save.nowSeconds(),
      this.captureProgress(),
    );
    this.pendingBoundaryAbort = true;
    this.crashPlayer('boundary');
  }

  private buildDebrief(outcome: 'debrief' | 'game_over'): DebriefSummary {
    const player = this.state.player;
    const m = this.state.mission;
    const sec = this.flow.missionElapsedSec;
    const mm = Math.floor(sec / 60);
    const ss = Math.floor(sec % 60);
    const bridgeDestroyed = isBridgeDestroyed(this.combat);
    const pillarsDestroyed = countDestroyedPillars(this.combat);
    const pillarsTotal = TARGETS_CONFIG.pillarOffsetsZ.length;
    const locomotiveDestroyed = isLocomotiveDestroyed(this.combat);
    const boxcarsDestroyed = countDestroyedBoxcars(this.combat);
    const flaksDestroyed = countDestroyedFlaks(this.combat);
    const trucksDestroyed = countDestroyedTrucks(this.combat);
    const fightersDestroyed = countKilledFighters(this.combat);
    const integrityPct = Math.round((player.health / player.maxHealth) * 100);
    const telemetry = getCombatTelemetry(this.combat, player);
    const campaignPoints = m.campaignStarted && !this.isReplay
      ? (this.piavePointAwardedThisRun && this.piavePointAwardedThisRun.after === m.score
        ? { current: m.score, previous: this.piavePointAwardedThisRun.before }
        : { current: m.score })
      : undefined;
    const rating = computeMissionRating({
      outcome,
      bridgeDestroyed,
      flaksDestroyed,
      locomotiveDestroyed,
      boxcarsDestroyed,
      trucksDestroyed,
      fightersDestroyed,
      pilotsLost: m.pilotsLostThisMission,
      integrityPct,
      minIntegrityPct: telemetry.minIntegrityPct,
      roundsFired: telemetry.roundsFired,
      roundsHit: telemetry.roundsHit,
      bombsDropped: telemetry.bombsDropped,
      bombsHit: telemetry.bombsHit,
    });
    return {
      outcome,
      bridgeDestroyed,
      pillarsDestroyed,
      pillarsTotal,
      locomotiveDestroyed,
      boxcarsDestroyed,
      boxcarsTotal: TRAIN_CONFIG.boxcarCount,
      flaksDestroyed,
      flaksTotal: TARGETS_CONFIG.flakPositions.length,
      trucksDestroyed,
      trucksTotal: TRUCKS_CONFIG.count,
      trucksEscaped: countEscapedTrucks(this.combat),
      fightersDestroyed,
      integrityPct,
      missionTimeSec: sec,
      missionTimeText: `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`,
      resultText: DEBRIEF_RESULT_TEXT,
      pilotName: getCurrentPilot(this.state),
      pilotsLost: m.pilotsLostThisMission,
      score: m.score,
      campaignPoints,
      rating,
      telemetry,
      state: m.state,
    };
  }

  // ----- fixed-step simulation -----

  step(dt: number, input: FlightInput, startSpotterRecon?: () => boolean): void {
    const state = this.state;
    const player = state.player;
    const m = state.mission;

    if (m.paused || m.screen === 'out_of_ordnance' || (this.isSegundaChapter() && m.screen !== 'mission')) return;
    if (this.isSegundaChapter() && this.segunda.phase === 'memory') {
      this.stepSegunda(dt, input);
      return;
    }
    snapshotPlayerPrevious(player);
    m.simTimeMs += dt * 1000;
    if (m.rngSeed !== this.rngSeed) {
      this.rngSeed = m.rngSeed;
      this.rng = createRng(this.rngSeed);
    }

    const resetPressed = input.reset && !this.prevReset;
    this.prevReset = input.reset;
    if (m.screen !== 'mission') return;

    if (this.isSegundaChapter()) {
      if (this.respawnTimerSec > 0) {
        stepExplosions(this.combat, dt);
        this.respawnTimerSec = Math.max(0, this.respawnTimerSec - dt);
        if (this.respawnTimerSec === 0) this.finishSegundaCrash();
      } else if (resetPressed) this.beginSegundaFlight(this.segundaRetry);
      else this.stepSegunda(dt, input);
      return;
    }

    if (getChapter(this.state) === MISSION_ID_PROLOGUE) {
      this.prologue.step(this.state, input, dt);
      this.checkTrainingOrdnance(this.prologue);
      for (const ev of this.prologue.takeEvents()) {
        this.events.length < MAX_QUEUED_EVENTS ? this.events.push(ev) : undefined;
      }
      return;
    }
    if (getChapter(this.state) === MISSION_ID_SUFFOLK) {
      const previousLabel = m.checkpointLabel;
      const previousDeaths = m.deathsAtCheckpoint;
      this.suffolk.step(this.state, input, dt);
      this.checkTrainingOrdnance(this.suffolk);
      if (m.checkpointLabel !== previousLabel || m.deathsAtCheckpoint !== previousDeaths) {
        this.updateCheckpointHud({ id: 'suffolk_takeoff', displayName: m.checkpointLabel });
      }
      for (const ev of this.suffolk.takeEvents()) {
        if (ev.type === 'mission_complete') this.unlockAfterReplay(MISSION_ID_SUFFOLK);
        this.emit(ev.type === 'mission_complete' ? { ...ev, chapter: MISSION_ID_SUFFOLK } : ev);
      }
      return;
    }

    if (player.isDead) {
      stepExplosions(this.combat, dt);
      stepMissionFlow(this.flow, state, this.combat, dt);
      stepWingmen(this.combat.wingmen, state, this.flow.state, dt, samplePoValleyHeight);
      if (this.respawnTimerSec > 0) {
        this.respawnTimerSec = Math.max(0, this.respawnTimerSec - dt);
        if (this.respawnTimerSec <= 0) this.finishDeathRespawn();
      }
      return;
    }

    const returning = this.flow.state === 'RETURN_TO_BASE';
    if (resetPressed) {
      this.resetAircraftToPhaseSpawn();
      if (returning) return;
    }

    if (!input.fire) this.fireLatch = true;
    if (!input.bomb) this.bombLatch = true;
    const fire = input.fire && this.fireLatch;
    const bomb = input.bomb && this.bombLatch;
    const gatedInput: FlightInput =
      fire === input.fire && bomb === input.bomb ? input : { ...input, fire, bomb };
    const effectiveInput: FlightInput = m.invertPitch
      ? { ...gatedInput, pitch: gatedInput.pitch === 0 ? 0 : -gatedInput.pitch }
      : gatedInput;
    const homeLeg = returning && this.flow.runwayReturn.phase === 'final' && player.pos.z > PIAVE_FINAL_ENTRY_Z;
    const result = stepPlayerFlight(player, effectiveInput, dt, {
      runway: (returning && !homeLeg) || (this.flow.state === 'TAKEOFF' && player.isOnGround)
        ? PIAVE_RETURN.runway : undefined,
      groundY: GROUND_Y,
      groundHeightAt: samplePoValleyHeight,
      invincible: m.invincible,
      assist: m.touchAssist,
    });
    if (result.crashed) this.crashPlayer('ground');
    if (player.isDead) return;
    if (this.updateOutOfBounds(dt)) return;

    if (returning) {
      stepWingmen(this.combat.wingmen, state, this.flow.state, dt, samplePoValleyHeight);
      const next = homeLeg ? 'final' : stepRunwayReturn(PIAVE_RETURN, this.flow.runwayReturn, player, result);
      if (next !== 'complete') this.flow.runwayReturn.phase = next;
      stepExplosions(this.combat, dt);
      const flowResult = stepMissionFlow(this.flow, state, this.combat, dt, next === 'complete');
      if (flowResult.transition === 'DEBRIEFING') this.finishMission();
      this.collectStepEvents(this.combat.nextEventId);
      return;
    }

    if (this.flow.state === 'GERMAN_RESPONSE' && !this.combat.attackStarted) {
      this.combat.attackStarted = true;
      this.combat.attackElapsedSec = 0;
    }

    const eventIdBefore = this.combat.nextEventId;
    stepCombat(
      state,
      this.combat,
      effectiveInput,
      dt,
      this.rng,
      GROUND_Y,
      {
        onPlayerDamage: (amount) => this.applyPlayerDamage(amount),
      },
      m.touchAssist,
      samplePoValleyHeight,
    );
    if (this.combat.strikeStarted && !this.combat.trucksStarted) {
      startTrucks(this.combat, samplePoValleyHeight);
    }

    if (!player.isDead && isBridgeDestroyed(this.combat)) {
      this.awardPiaveBridgeCredit();
    }

    const flowResult = stepMissionFlow(this.flow, state, this.combat, dt);
    if (flowResult.transition && flowResult.previous) {
      this.onFlowTransition(flowResult.transition);
    }
    stepWingmen(this.combat.wingmen, state, this.flow.state, dt, samplePoValleyHeight);
    if (flowResult.transition !== 'RETURN_TO_BASE') {
      this.maybeAutosaveProgress();
      this.checkOrdnanceDepleted();
    }
    if (flowResult.transition === 'SUPPRESS_DEFENSES' && m.screen === 'mission' &&
        !player.isDead) startSpotterRecon?.();
    this.collectStepEvents(eventIdBefore);
  }

  private checkTrainingOrdnance(runtime: PrologueRuntime | SuffolkRuntime): void {
    const { mission, player } = this.state;
    const { playerBullets, bombs } = runtime.combat;
    if (mission.screen === 'mission' && !player.isDead && !runtime.hasEnoughOrdnance(player.ammo) &&
        !playerBullets.items.some(b => b.active) && !bombs.items.some(b => b.active)) this.failOrdnance();
  }

  private checkOrdnanceDepleted(): void {
    const m = this.state.mission;
    const player = this.state.player;
    if (m.screen !== 'mission' || player.isDead) return;
    if (hasLivePlayerProjectiles(this.combat) || this.canResumePiave()) return;
    this.failOrdnance();
  }

  private failOrdnance(): void {
    const m = this.state.mission;
    this.suppressHeldInput();
    m.paused = false;
    m.screen = 'out_of_ordnance';
    this.respawnTimerSec = 0;
    this.emit({ type: 'ordnance_empty' });
  }

  private onFlowTransition(next: MissionState): void {
    const m = this.state.mission;
    this.combat.lastBombImpact = null;
    if (this.combat.gunRecoveryVisibleSec > 0) this.combat.gunRecoveryDismissed = true;
    if (phaseOrdinal(next) >= phaseOrdinal('GERMAN_RESPONSE')) {
      this.combat.pullUpWarningActive = false;
      this.combat.gunRecoveryDismissed = true;
    }
    if (next === 'RETURN_TO_BASE') {
      this.flow.runwayReturn = { phase: 'final', circuitLeg: 0 };
      this.clearPiaveReturnThreats();
      this.state.player.crashGraceTimer = 0;
      m.deathsAtCheckpoint = 0;
      m.checkpointLabel = getStateLabel(next);
      this.piaveFinalSaved = this.persistProgress();
      if (!m.campaignStarted) {
        this.updateCheckpointHud({ id: m.checkpointId || 'takeoff', displayName: m.checkpointLabel });
      }
      return;
    }
    const def = CheckpointRegistry.getEnabledByState(next);
    if (def && def.savable && (m.campaignStarted || this.isReplay)) {
      if (this.persistCheckpoint(def.id)) showBanner(this.flow, 'Checkpoint', '', CHECKPOINT_NOTICE_SEC);
    } else if (m.campaignStarted || this.isReplay) {
      this.persistProgress();
    }
  }

  private finishMission(): void {
    const m = this.state.mission;
    if (isBridgeDestroyed(this.combat)) this.awardPiaveBridgeCredit();
    completeMission(this.state);
    clearRadio(this.flow);
    this.debrief = this.buildDebrief('debrief');
    m.paused = false;
    m.screen = 'debrief';
    this.suppressHeldInput();
    this.emit({ type: 'mission_complete', chapter: MISSION_ID_PIAVE });
    this.unlockAfterReplay(MISSION_ID_PIAVE);
    if (m.campaignStarted) {
      persistMissionComplete(this.state, this.save, this.captureProgress());
      this.updateCheckpointHud(CheckpointRegistry.getById(m.checkpointId));
    }
  }

  private collectStepEvents(eventIdBefore: number): void {
    const stats = this.combat.stats;
    if (stats.volleysFired > this.lastVolleys) {
      const fired = Math.min(3, stats.volleysFired - this.lastVolleys);
      for (let i = 0; i < fired; i += 1) this.emit({ type: 'volley' });
      this.lastVolleys = stats.volleysFired;
    }
    if (stats.bombsDropped > this.lastBombs) {
      this.emit({ type: 'bomb_drop' });
      this.lastBombs = stats.bombsDropped;
    }
    const playerPos = this.state.player.pos;
    if (stats.enemyShotsFired > this.lastEnemyShots) {
      const fired = Math.min(3, stats.enemyShotsFired - this.lastEnemyShots);
      const shot = this.combat.lastEnemyShotPos;
      const distance = Math.hypot(shot.x - playerPos.x, shot.y - playerPos.y, shot.z - playerPos.z);
      for (let i = 0; i < fired; i += 1) {
        this.emit({ type: 'enemy_fire', pos: { x: shot.x, y: shot.y, z: shot.z }, distance });
      }
      this.lastEnemyShots = stats.enemyShotsFired;
    }
    for (const e of this.combat.explosions) {
      if (e.id >= eventIdBefore && e.id > this.lastExplosionId) {
        this.lastExplosionId = e.id;
        const distance = Math.hypot(e.pos.x - playerPos.x, e.pos.y - playerPos.y, e.pos.z - playerPos.z);
        this.emit({
          type: 'explosion',
          kind: e.kind,
          distance,
          pos: { x: e.pos.x, y: e.pos.y, z: e.pos.z },
        });
      }
    }
    if (this.flow.radioSerial > this.lastRadioSerial) {
      this.lastRadioSerial = this.flow.radioSerial;
      if (this.flow.radio) this.emit({ type: 'radio', id: this.flow.radio.id, serial: this.flow.radioSerial });
    }
  }

  // ----- damage / death / restore -----

  applyPlayerDamage(amount: number): void {
    const state = this.state;
    const player = state.player;
    if (player.isDead || state.mission.invincible || !(amount > 0)) return;
    player.health = Math.max(0, player.health - amount);
    const integrityPct = (player.health / Math.max(1, player.maxHealth)) * 100;
    this.combat.stats.minIntegrityPct = Math.min(this.combat.stats.minIntegrityPct, integrityPct);
    if (player.health <= 0) this.crashPlayer('damage');
  }

  private queuePlayerExplosion(pos: Vec3): void {
    this.lastExplosionId = Math.max(this.lastExplosionId, this.combat.nextEventId);
    pushExplosion(this.combat, 'player', pos);
    this.emit({ type: 'player_crash' });
  }

  crashPlayer(reason: CrashReason): void {
    const state = this.state;
    const player = state.player;
    const m = state.mission;
    if (player.isDead) return;

    if (this.isSegundaChapter()) {
      if (m.screen === 'mission') {
        this.segunda.crash(state, reason === 'ground' ? 'ground' : 'other');
        this.beginSegundaCrash();
      }
      return;
    }

    player.health = 0;
    player.isDead = true;
    m.paused = false;
    this.combat.stats.minIntegrityPct = 0;
    player.crashGraceTimer = 0;
    player.velocity.x = 0;
    player.velocity.y = 0;
    player.velocity.z = 0;
    player.pitchRate = 0;
    player.rollRate = 0;
    this.suppressHeldInput();
    this.clearOutOfBounds();
    if (reason !== 'boundary') {
      this.pendingBoundaryAbort = false;
      this.boundarySnapshot = null;
    }

    clearRadio(this.flow);
    this.queuePlayerExplosion(player.pos);

    const pilotLost = checkpointDeath(state);
    if (pilotLost) {
      const name = state.mission.deadPilots[state.mission.deadPilots.length - 1] ?? '';
      showPilotLost(this.flow, name);
    }
    if (m.campaignStarted && (this.flow.state !== 'RETURN_TO_BASE' || this.piaveFinalSaved)) {
      persistDeathState(state, this.save);
    }
    this.respawnTimerSec = MISSION_FLOW_CONFIG.respawnDelaySec;
    this.updateCheckpointHud(m.checkpointId ? { id: m.checkpointId, displayName: m.checkpointLabel } : null);
  }

  private finishDeathRespawn(): void {
    this.respawnTimerSec = 0;
    this.suppressHeldInput();
    const state = this.state;
    const m = state.mission;
    if (isCampaignOver(state)) {
      this.pendingBoundaryAbort = false;
      this.boundarySnapshot = null;
      this.debrief = this.buildDebrief('game_over');
      m.paused = false;
      m.screen = 'game_over';
      this.suppressHeldInput();
      refreshSaveRuntime(state, this.save, !this.previewMissions);
      this.updateCheckpointHud(CheckpointRegistry.getById(m.checkpointId));
      this.emit({ type: 'game_over' });
      return;
    }
    const boundarySnap = this.boundarySnapshot;
    this.boundarySnapshot = null;
    const wasBoundary = this.pendingBoundaryAbort;
    this.pendingBoundaryAbort = false;
    if (this.flow.state === 'RETURN_TO_BASE') {
      this.restartPiaveFinal();
      if (wasBoundary) showBanner(this.flow, BANNER_OUT_OF_BOUNDS.title, BANNER_OUT_OF_BOUNDS.text);
      return;
    }
    const snapshot = boundarySnap ?? (this.isReplay ? this.piaveCheckpoint : this.save.loadSave(true));
    if (snapshot) {
      const def = CheckpointRegistry.getById(snapshot.checkpoint_id);
      if (def && def.enabled) {
        this.applyCheckpoint(def, prepareDeathSnapshot(snapshot), {
          showBanner: true,
          clearRadio: true,
        });
        if (wasBoundary) {
          showBanner(this.flow, BANNER_OUT_OF_BOUNDS.title, BANNER_OUT_OF_BOUNDS.text);
        }
        return;
      }
    }
    this.cleanStartFromTakeoff();
    if (wasBoundary) {
      showBanner(this.flow, BANNER_OUT_OF_BOUNDS.title, BANNER_OUT_OF_BOUNDS.text);
    }
  }

  // QA __qa.killPlayer() entry point: always routes through the real crash path.
  killPlayer(): void {
    if (this.state.player.isDead) return;
    if (this.state.mission.screen !== 'mission') return;
    if (getChapter(this.state) === MISSION_ID_PROLOGUE) {
      this.prologue.crashPlayer(this.state);
      return;
    }
    if (getChapter(this.state) === MISSION_ID_SUFFOLK) {
      this.suffolk.crashPlayer(this.state);
      return;
    }
    this.crashPlayer('qa');
  }

  // R key: back to the last checkpoint spawn without touching objectives or state.
  resetAircraftToPhaseSpawn(): void {
    if (this.state.mission.screen !== 'mission' || this.state.player.isDead) return;
    if (this.isSegundaChapter()) {
      if (this.state.mission.screen === 'mission' && this.respawnTimerSec <= 0) {
        this.beginSegundaFlight(this.segundaRetry);
      }
      return;
    }
    if (this.flow.state === 'RETURN_TO_BASE') {
      this.restartPiaveFinal();
      return;
    }
    const m = this.state.mission;
    const def = CheckpointRegistry.getById(m.checkpointId || 'takeoff') ?? CheckpointRegistry.getById('takeoff')!;
    const player = this.state.player;
    const phase = this.flow.state;
    if (phase !== def.state) {
      const pose = getPhaseRespawn(phase);
      this.applyPlayerSpawnAt(
        player,
        def,
        pose.position,
        pose.rotationDeg,
        pose.speed,
        player.maxHealth,
        pose.airborne,
      );
    } else {
      this.applyPlayerSpawnAt(
        player,
        def,
        def.spawnPosition,
        def.spawnRotationDeg,
        def.spawnSpeed,
        player.maxHealth,
      );
    }
    clearProjectiles(this.combat);
    clearRadio(this.flow);
    snapshotPlayerPrevious(player);
    this.respawnTimerSec = 0;
    this.suppressHeldInput();
  }

  // F9 selector / __qa.jumpToCheckpoint: in-memory only. Never writes save, never touches
  // deaths, campaign, pending restore, or mission objectives.
  jumpToCheckpoint(id: string): boolean {
    const m = this.state.mission;
    if (m.screen !== 'mission' || this.state.player.isDead || this.isSegundaChapter()) return false;
    const def = CheckpointRegistry.getById(id);
    if (!def || !def.enabled) return false;

    resetCombatState(this.combat);
    this.clearOutOfBounds();
    this.rngSeed = m.rngSeed;
    this.rng = createRng(this.rngSeed);
    this.lastVolleys = 0;
    this.lastEnemyShots = 0;
    this.lastBombs = 0;
    this.lastExplosionId = this.combat.nextEventId;

    const player = this.state.player;
    this.applyPlayerSpawnAt(
      player,
      def,
      def.spawnPosition,
      def.spawnRotationDeg,
      def.spawnSpeed,
      player.maxHealth,
    );
    snapshotPlayerPrevious(player);
    this.respawnTimerSec = 0;

    clearRadio(this.flow);
    this.flow.state = def.state;
    this.flow.stateTimerSec = 0;
    this.flow.missionElapsedSec = 0;
    this.flow.firstHitCuePlayed = false;
    this.flow.flakCuePlayed = false;
    this.flow.fighterAnnounced = false;
    this.flow.fighterCuePlayed = false;
    this.flow.trucksCuePlayed = false;
    this.flow.reconSmokeCuePlayed = false;
    this.flow.reconFlakCuePlayed = false;
    this.flow.wingFlakCuePlayed = false;
    resetDiscovery(this.flow);
    clearPilotLost(this.flow);
    applyMissionState(this.state, def.state);
    syncWingmenToCheckpoint(this.combat.wingmen, this.state, def.state);
    m.checkpointId = def.id;
    m.checkpointLabel = def.displayName;
    showBanner(this.flow, 'CHECKPOINT', def.displayName);
    this.suppressHeldInput();
    this.markProgressSaved();
    this.updateCheckpointHud(def);
    return true;
  }
}

export function createMissionSession(
  state: GameState,
  options: MissionSessionOptions = {},
): MissionSession {
  return new MissionSession(state, options);
}
