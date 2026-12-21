import { BOMB_CONFIG, TARGETS_CONFIG, TRAIN_CONFIG, TRUCKS_CONFIG } from '../combat/config.ts';
import { hasLivePlayerProjectiles, inspectOrdnance, isMissionWinnable, type OrdnanceStatus } from '../combat/ordnance.ts';
import { stepCombat } from '../combat/simulation.ts';
import {
  countDestroyedBoxcars,
  countDestroyedFlaks,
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
import { SaveManager } from '../save/saveManager.ts';
import { MemoryStorage, type StorageAdapter } from '../save/storage.ts';
import type { SaveProgressV1, SaveSnapshotV1 } from '../save/saveSchema.ts';
import {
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
import { DEBRIEF_RESULT_TEXT, MISSION_ID_PIAVE, MISSION_ID_PROLOGUE, MISSION_ID_SUFFOLK, type ChapterId } from './catalog.ts';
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
  | { type: 'bomb_drop' }
  | { type: 'explosion'; kind: ExplosionKind; distance?: number; pos?: Vec3 }
  | { type: 'radio'; id: string; serial?: number }
  | { type: 'player_crash' }
  | { type: 'mission_complete' }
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

export interface DebriefSummary {
  outcome: 'debrief' | 'game_over';
  bridgeDestroyed: boolean;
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
  rating: MissionRatingResult;
  telemetry: CombatTelemetry;
  state: MissionState;
}

export interface MissionSessionOptions {
  saveManager?: SaveManager;
  storage?: StorageAdapter;
}

interface ApplyCheckpointOptions {
  showBanner: boolean;
  clearRadio: boolean;
}

const GROUND_Y = WORLD_CONFIG.runway.y;

function terrainGroundAt(x: number, z: number): number {
  return Math.max(GROUND_Y, samplePoValleyHeight(x, z));
}
const AIRBORNE_SPAWN_THROTTLE = 0.78;
const TAKEOFF_SPAWN_THROTTLE = 0.32;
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
}

export class MissionSession {
  readonly state: GameState;
  readonly combat: CombatState;
  readonly flow: MissionFlowState;
  readonly save: SaveManager;
  readonly prologue = new PrologueRuntime();
  readonly suffolk = new SuffolkRuntime();
  respawnTimerSec = 0;
  private pendingBoundaryAbort = false;
  private boundarySnapshot: SaveSnapshotV1 | null = null;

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

  constructor(state: GameState, options: MissionSessionOptions = {}) {
    this.state = state;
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

  private suppressHeldInput(): void {
    this.fireLatch = false;
    this.bombLatch = false;
  }

  private captureProgress(): SaveProgressV1 {
    return captureMissionProgress(this.combat, this.flow.state);
  }

  private markProgressSaved(): void {
    this.savedProgressSignature = progressSignature(this.captureProgress());
  }

  private ensureWinnableAfterRestore(): void {
    if (isMissionWinnable(this.combat, this.state.player)) return;
    this.state.player.ammo = this.state.player.maxAmmo;
    this.combat.bombsRemaining = BOMB_CONFIG.count;
  }

  getOrdnanceStatus(): OrdnanceStatus {
    return inspectOrdnance(this.combat, this.state.player);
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
    if (m.campaignStarted) {
      const snapshot = this.save.loadSave(true);
      if (snapshot) {
        const def = CheckpointRegistry.getById(snapshot.checkpoint_id);
        if (def && def.enabled) {
          this.applyCheckpoint(def, prepareDeathSnapshot(snapshot), {
            showBanner: true,
            clearRadio: true,
          });
          this.ensureWinnableAfterRestore();
          if (isMissionWinnable(this.combat, this.state.player)) return true;
        }
      }
    }
    const current = m.checkpointId ? CheckpointRegistry.getById(m.checkpointId) : null;
    const def = current && current.enabled ? current : CheckpointRegistry.getById('takeoff');
    if (!def) return false;
    this.applyCheckpoint(def, null, { showBanner: true, clearRadio: true });
    this.ensureWinnableAfterRestore();
    return true;
  }

  restartMissionFromOutOfOrdnance(): boolean {
    const m = this.state.mission;
    if (m.screen !== 'out_of_ordnance') return false;
    this.suppressHeldInput();
    m.screen = 'mission';
    if (m.campaignStarted) {
      startCampaign(this.state);
      clearPendingCheckpoint(this.state);
      refreshSaveRuntime(this.state, this.save);
      this.launchMission();
    } else {
      this.beginDirectMission();
    }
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
    refreshSaveRuntime(this.state, this.save);
  }

  /** Programmatic New Game defaults to Piave direct-run; the menu calls newCampaign() (Prologue). */
  newGame(chapter: ChapterId = MISSION_ID_PIAVE): void {
    this.suppressHeldInput();
    this.prologue.active = false;
    this.suffolk.active = false;
    startNewGame(this.state, this.save, chapter);
    clearPendingCheckpoint(this.state);
    this.state.mission.paused = false;
    this.state.mission.screen = 'briefing';
  }

  /** Player-facing NOVO JOGO: starts the campaign at the Prologue chapter. */
  newCampaign(): void {
    this.newGame(MISSION_ID_PROLOGUE);
  }

  continueFromMenu(): boolean {
    this.suppressHeldInput();
    this.prologue.active = false;
    this.suffolk.active = false;
    const snapshot = this.save.loadSave(true);
    if (!snapshot || snapshot.campaign.completed === true) {
      refreshSaveRuntime(this.state, this.save);
      return false;
    }
    if (!applySave(this.state, snapshot)) {
      refreshSaveRuntime(this.state, this.save);
      return false;
    }
    refreshSaveRuntime(this.state, this.save);
    this.state.mission.paused = false;
    this.state.mission.screen = 'briefing';
    return true;
  }

  returnToMenu(): void {
    this.suppressHeldInput();
    const m = this.state.mission;
    if (m.screen === 'briefing') clearPendingCheckpoint(this.state);
    if (getChapter(this.state) === MISSION_ID_PROLOGUE) this.prologue.active = false;
    if (getChapter(this.state) === MISSION_ID_SUFFOLK) this.suffolk.active = false;
    m.paused = false;
    m.screen = 'menu';
    refreshSaveRuntime(this.state, this.save);
  }

  // ----- pause menu -----

  private suppressPausedInput(): void {
    this.suppressHeldInput();
    this.prologue.suppressHeldInput();
    this.suffolk.suppressHeldInput();
  }

  pause(): boolean {
    const m = this.state.mission;
    if (m.screen !== 'mission' || m.paused) return false;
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
    if (m.screen !== 'mission') return false;
    m.paused = !m.paused;
    this.suppressPausedInput();
    return m.paused;
  }

  /** Wall-clock mission timer driven by the render loop; frozen while paused. */
  tickMissionClock(frameMs: number): void {
    const m = this.state.mission;
    if (m.screen !== 'mission' || m.paused) return;
    m.missionTimeMs += Math.max(0, frameMs);
  }

  /** Manual restart from the pause menu: never writes saves or counts a death. */
  restartCheckpointFromPause(): boolean {
    const m = this.state.mission;
    if (m.screen !== 'mission') return false;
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
      this.updateCheckpointHud({ id: 'suffolk_takeoff', displayName: 'Decolagem — Suffolk Field' });
      return true;
    }
    if (m.campaignStarted) {
      const snapshot = this.save.loadSave(true);
      if (snapshot) {
        const def = CheckpointRegistry.getById(snapshot.checkpoint_id);
        if (def && def.enabled) {
          this.applyCheckpoint(def, snapshot, { showBanner: true, clearRadio: true });
          return true;
        }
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
    if (m.screen !== 'mission') return;
    m.paused = false;
    this.returnToMenu();
  }

  organizeSquadronFromGameOver(): void {
    this.suppressHeldInput();
    const chapter = getChapter(this.state);
    this.prologue.active = false;
    this.suffolk.active = false;
    startCampaign(
      this.state,
      chapter === MISSION_ID_PROLOGUE
        ? MISSION_ID_PROLOGUE
        : chapter === MISSION_ID_SUFFOLK
          ? MISSION_ID_SUFFOLK
          : MISSION_ID_PIAVE,
    );
    refreshSaveRuntime(this.state, this.save);
    this.state.mission.screen = 'briefing';
  }

  retryMissionFromDebrief(): void {
    this.suppressHeldInput();
    startCampaign(this.state);
    refreshSaveRuntime(this.state, this.save);
    this.state.mission.screen = 'briefing';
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
    const m = this.state.mission;
    m.state = 'PIAVE_BRIEFING';
    m.stateLabel = getStateLabel('PIAVE_BRIEFING');
    m.checkpointId = 'piave_briefing';
    m.checkpointLabel = 'Briefing — Piave';
    this.suffolk.active = false;
    if (m.campaignStarted) {
      const ok = persistChapterBoundary(this.state, this.save, MISSION_ID_PIAVE, 'piave_briefing');
      if (!ok) setChapter(this.state, MISSION_ID_PIAVE);
      refreshSaveRuntime(this.state, this.save);
    } else {
      setChapter(this.state, MISSION_ID_PIAVE);
    }
    m.screen = 'briefing';
    m.paused = false;
    this.emit({ type: 'ui_confirm' });
    return true;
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
    if (!isFlightRestore) startMission(this.state);
    m.screen = 'mission';
    m.paused = false;
    this.suffolk.start(this.state, this.save, {
      snapshot: isFlightRestore ? pendingSnapshot : null,
      restorePhase,
      writeSave: true,
    });
    this.updateCheckpointHud({ id: 'suffolk_takeoff', displayName: 'Decolagem — Suffolk Field' });
  }

  launchMission(): void {
    const m = this.state.mission;
    this.suppressHeldInput();
    m.paused = false;
    const chapter = getChapter(this.state);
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

  // QA/debug direct run: never touches save storage, campaignStarted stays false.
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
    startMission(this.state);
    const def = CheckpointRegistry.getById('takeoff')!;
    this.applyCheckpoint(def, null, { showBanner: false, clearRadio: true });
    m.screen = 'mission';
    showBanner(this.flow, BANNER_MISSION_START.title, BANNER_MISSION_START.text);
    playRadio(this.flow, RADIO_LINES.takeoff);
    if (m.campaignStarted) {
      this.persistCheckpoint('takeoff');
    }
    this.updateCheckpointHud(def);
  }

  private writeProgressCheckpoint(def: CheckpointDef, progress: SaveProgressV1): boolean {
    const ok = saveCheckpoint(this.state, this.save, def.id, progress);
    const label = progress.phase === def.state ? def.displayName : getStateLabel(progress.phase);
    this.state.mission.checkpointId = def.id;
    this.state.mission.checkpointLabel = label;
    this.updateCheckpointHud({ ...def, displayName: label });
    if (ok) this.emit({ type: 'ui_confirm' });
    return ok;
  }

  /** Autosave wrapper: campaign.start.deaths = 0 is applied inside saveCheckpoint. */
  private persistCheckpoint(id: CheckpointId): boolean {
    const progress = this.captureProgress();
    this.savedProgressSignature = progressSignature(progress);
    if (!isBridgeDestroyed(this.combat) && !isMissionWinnable(this.combat, this.state.player)) {
      return false;
    }
    const def = CheckpointRegistry.getById(id);
    if (!def) return false;
    return this.writeProgressCheckpoint(def, progress);
  }

  /** Milestone autosave: keeps the last savable checkpoint id and records the live phase + targets. */
  private persistProgress(): boolean {
    const m = this.state.mission;
    const progress = this.captureProgress();
    this.savedProgressSignature = progressSignature(progress);
    if (!m.campaignStarted) return false;
    if (!isBridgeDestroyed(this.combat) && !isMissionWinnable(this.combat, this.state.player)) {
      return false;
    }
    const current = m.checkpointId ? CheckpointRegistry.getById(m.checkpointId) : null;
    const def =
      current && current.enabled && current.savable ? current : CheckpointRegistry.getById('takeoff');
    if (!def) return false;
    return this.writeProgressCheckpoint(def, progress);
  }

  private maybeAutosaveProgress(): void {
    const m = this.state.mission;
    if (!m.campaignStarted || m.screen !== 'mission' || this.state.player.isDead) return;
    const progress = this.captureProgress();
    if (progressSignature(progress) === this.savedProgressSignature) return;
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
    snapshotPlayerPrevious(player);

    if (def.restoreFlags.objectives && snapshot) {
      restoreObjectives(state, snapshot.objectives);
    }
    if (progress) applyMissionProgress(this.combat, progress, phase);

    clearBanner(this.flow);
    if (options.clearRadio) clearRadio(this.flow);
    this.flow.state = phase;
    this.flow.stateTimerSec = 0;
    this.flow.missionElapsedSec = 0;
    const ord = phaseOrdinal(phase);
    this.flow.firstHitCuePlayed =
      this.combat.pillars.some((p) => p.health < p.maxHealth) ||
      this.combat.train.started && this.combat.train.loco.health < this.combat.train.loco.maxHealth ||
      (progress?.destroyed.train.length ?? 0) > 0;
    this.flow.flakCuePlayed = countDestroyedFlaks(this.combat) >= MISSION_FLOW_CONFIG.flakTotal;
    this.flow.fighterCuePlayed = Boolean(progress?.destroyed.fighter);
    this.flow.trucksCuePlayed = this.combat.trucksStarted;
    this.flow.reconSmokeCuePlayed = ord > phaseOrdinal('NAVIGATE');
    this.flow.reconFlakCuePlayed = ord > phaseOrdinal('TARGET_RUN');
    this.flow.wingTargetCuePlayed = ord > phaseOrdinal('TARGET_RUN');
    restoreDiscovery(this.flow, this.combat, phase);
    this.flow.wingFlakCuePlayed = this.flow.discovered.flak;
    applyMissionState(state, phase);
    syncWingmenToCheckpoint(this.combat.wingmen, state, phase);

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
    this.ensureWinnableAfterRestore();
    this.markProgressSaved();
    this.updateCheckpointHud({ ...def, displayName: label });
  }

  private clearOutOfBounds(): void {
    const m = this.state.mission;
    m.outOfBounds = false;
    m.outOfBoundsCountdownSec = OPERATIONS_BOUNDS.countdownSec;
    m.returnHeadingDeg = 0;
    const queuedWarning = this.flow.queuedRadio.findIndex(({ id }) => id === RADIO_LINES.outOfBounds.id);
    if (queuedWarning >= 0) this.flow.queuedRadio.splice(queuedWarning, 1);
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
    const locomotiveDestroyed = isLocomotiveDestroyed(this.combat);
    const boxcarsDestroyed = countDestroyedBoxcars(this.combat);
    const flaksDestroyed = countDestroyedFlaks(this.combat);
    const trucksDestroyed = countDestroyedTrucks(this.combat);
    const fightersDestroyed = countKilledFighters(this.combat);
    const integrityPct = Math.round((player.health / player.maxHealth) * 100);
    const telemetry = getCombatTelemetry(this.combat, player);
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
      rating,
      telemetry,
      state: m.state,
    };
  }

  // ----- fixed-step simulation -----

  step(dt: number, input: FlightInput): void {
    const state = this.state;
    const player = state.player;
    const m = state.mission;

    if (m.paused || m.screen === 'out_of_ordnance') return;
    snapshotPlayerPrevious(player);
    m.simTimeMs += dt * 1000;
    if (m.rngSeed !== this.rngSeed) {
      this.rngSeed = m.rngSeed;
      this.rng = createRng(this.rngSeed);
    }

    const resetPressed = input.reset && !this.prevReset;
    this.prevReset = input.reset;
    if (m.screen !== 'mission') return;

    if (getChapter(this.state) === MISSION_ID_PROLOGUE) {
      this.prologue.step(this.state, input, dt);
      for (const ev of this.prologue.takeEvents()) {
        this.events.length < MAX_QUEUED_EVENTS ? this.events.push(ev) : undefined;
      }
      return;
    }
    if (getChapter(this.state) === MISSION_ID_SUFFOLK) {
      this.suffolk.step(this.state, input, dt);
      for (const ev of this.suffolk.takeEvents()) {
        this.events.length < MAX_QUEUED_EVENTS ? this.events.push(ev) : undefined;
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

    if (resetPressed) this.resetAircraftToPhaseSpawn();

    if (!input.fire) this.fireLatch = true;
    if (!input.bomb) this.bombLatch = true;
    const fire = input.fire && this.fireLatch;
    const bomb = input.bomb && this.bombLatch;
    const gatedInput: FlightInput =
      fire === input.fire && bomb === input.bomb ? input : { ...input, fire, bomb };
    const effectiveInput: FlightInput = m.invertPitch
      ? { ...gatedInput, pitch: gatedInput.pitch === 0 ? 0 : -gatedInput.pitch }
      : gatedInput;
    const result = stepPlayerFlight(player, effectiveInput, dt, {
      groundY: GROUND_Y,
      groundHeightAt: samplePoValleyHeight,
      invincible: m.invincible,
      assist: m.touchAssist,
    });
    if (result.crashed) this.crashPlayer('ground');
    if (player.isDead) return;
    if (this.updateOutOfBounds(dt)) return;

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

    if (!player.isDead) {
      const north = this.combat.pillars.find((p) => p.id === 'pillar_north');
      if (north && north.destroyed) reportObjective(state, 'bridge_pillar');
    }

    const flowResult = stepMissionFlow(this.flow, state, this.combat, dt);
    if (flowResult.transition && flowResult.previous) {
      this.onFlowTransition(flowResult.transition);
    }
    stepWingmen(this.combat.wingmen, state, this.flow.state, dt, samplePoValleyHeight);

    this.maybeAutosaveProgress();
    this.checkOrdnanceDepleted();
    this.collectStepEvents(eventIdBefore);
  }

  private checkOrdnanceDepleted(): void {
    const m = this.state.mission;
    const player = this.state.player;
    if (m.screen !== 'mission' || player.isDead) return;
    if (isBridgeDestroyed(this.combat)) return;
    if (hasLivePlayerProjectiles(this.combat)) return;
    if (isMissionWinnable(this.combat, player)) return;
    this.suppressHeldInput();
    m.paused = false;
    m.screen = 'out_of_ordnance';
    this.respawnTimerSec = 0;
    this.emit({ type: 'ordnance_empty' });
  }

  private onFlowTransition(next: MissionState): void {
    const m = this.state.mission;
    const def = CheckpointRegistry.getEnabledByState(next);
    if (def && def.savable && m.campaignStarted) {
      if (this.persistCheckpoint(def.id) && this.flow.banner?.title !== 'MISSÃO CUMPRIDA') {
        showBanner(this.flow, 'Checkpoint', '', CHECKPOINT_NOTICE_SEC);
      }
    } else if (next !== 'DEBRIEFING' && m.campaignStarted) {
      this.persistProgress();
    }
    if (next === 'DEBRIEFING') this.finishMission();
  }

  private finishMission(): void {
    const m = this.state.mission;
    completeMission(this.state);
    this.debrief = this.buildDebrief('debrief');
    m.paused = false;
    m.screen = 'debrief';
    this.suppressHeldInput();
    this.emit({ type: 'mission_complete' });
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
      this.emit({ type: 'radio', id: this.flow.radio?.id ?? '', serial: this.flow.radioSerial });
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

  crashPlayer(_reason: CrashReason): void {
    const state = this.state;
    const player = state.player;
    const m = state.mission;
    if (player.isDead) return;

    player.health = 0;
    player.isDead = true;
    this.combat.stats.minIntegrityPct = 0;
    player.crashGraceTimer = 0;
    player.velocity.x = 0;
    player.velocity.y = 0;
    player.velocity.z = 0;
    player.pitchRate = 0;
    player.rollRate = 0;
    this.suppressHeldInput();
    this.clearOutOfBounds();
    if (_reason !== 'boundary') {
      this.pendingBoundaryAbort = false;
      this.boundarySnapshot = null;
    }

    this.lastExplosionId = Math.max(this.lastExplosionId, this.combat.nextEventId);
    pushExplosion(this.combat, 'player', player.pos);
    clearRadio(this.flow);
    this.emit({ type: 'player_crash' });

    const pilotLost = checkpointDeath(state);
    if (pilotLost) {
      const name = state.mission.deadPilots[state.mission.deadPilots.length - 1] ?? '';
      showPilotLost(this.flow, name);
    }
    if (m.campaignStarted) persistDeathState(state, this.save);
    this.respawnTimerSec = MISSION_FLOW_CONFIG.respawnDelaySec;
    this.updateCheckpointHud(CheckpointRegistry.getById(m.checkpointId));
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
      refreshSaveRuntime(state, this.save);
      this.updateCheckpointHud(CheckpointRegistry.getById(m.checkpointId));
      this.emit({ type: 'game_over' });
      return;
    }
    const boundarySnap = this.boundarySnapshot;
    this.boundarySnapshot = null;
    const wasBoundary = this.pendingBoundaryAbort;
    this.pendingBoundaryAbort = false;
    const snapshot = boundarySnap ?? this.save.loadSave(true);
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
    snapshotPlayerPrevious(player);
    this.respawnTimerSec = 0;
    this.suppressHeldInput();
  }

  // F9 selector / __qa.jumpToCheckpoint: in-memory only. Never writes save, never touches
  // deaths, campaign, pending restore, or mission objectives; radio queue stays as-is.
  jumpToCheckpoint(id: string): boolean {
    const m = this.state.mission;
    if (m.screen !== 'mission') return false;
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

    this.flow.state = def.state;
    this.flow.stateTimerSec = 0;
    this.flow.missionElapsedSec = 0;
    this.flow.firstHitCuePlayed = false;
    this.flow.flakCuePlayed = false;
    this.flow.fighterCuePlayed = false;
    this.flow.trucksCuePlayed = false;
    this.flow.reconSmokeCuePlayed = false;
    this.flow.reconFlakCuePlayed = false;
    this.flow.wingTargetCuePlayed = false;
    this.flow.wingFlakCuePlayed = false;
    resetDiscovery(this.flow);
    clearPilotLost(this.flow);
    applyMissionState(this.state, def.state);
    syncWingmenToCheckpoint(this.combat.wingmen, this.state, def.state);
    m.checkpointId = def.id;
    m.checkpointLabel = def.displayName;
    showBanner(this.flow, 'CHECKPOINT', def.displayName);
    this.suppressHeldInput();
    this.ensureWinnableAfterRestore();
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
