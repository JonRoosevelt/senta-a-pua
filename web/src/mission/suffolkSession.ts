import type { ExplosionKind } from '../combat/targets.ts';
import type { FlightInput } from '../core/input.ts';
import { createRng, type Rng } from '../core/rng.ts';
import { snapshotPlayerPrevious, type GameState, type Vec3 } from '../core/state.ts';
import { FLIGHT_CONFIG } from '../flight/config.ts';
import { stepPlayerFlight } from '../flight/flightModel.ts';
import { BOMB_CONFIG } from '../combat/config.ts';
import type { SaveManager } from '../save/saveManager.ts';
import type { SaveProgressV1, SaveSnapshotV1 } from '../save/saveSchema.ts';
import {
  checkpointDeath,
  getCurrentPilot,
  isCampaignOver,
  persistDeathState,
  refreshSaveRuntime,
  reportObjective,
  restoreObjectives,
  saveCheckpoint,
} from './campaign.ts';
import { MISSION_ID_SUFFOLK } from './catalog.ts';
import { setChapter } from './chapter.ts';
import { CHECKPOINT_NOTICE_SEC } from './missionFlow.ts';
import { getStateLabel, type MissionState } from './states.ts';
import {
  clearSuffolkProjectiles,
  countSuffolkPanelsDestroyed,
  createSuffolkCombatState,
  resetSuffolkCombatState,
  stepSuffolkCombat,
  suffolkGroundHeight,
  type SuffolkBullseyeImpact,
  type SuffolkCombatState,
} from './suffolkCombat.ts';
import {
  SUFFOLK_BANNERS,
  SUFFOLK_CONFIG,
  SUFFOLK_PHASE_ORDER,
  SUFFOLK_RADIO_LINES,
  SUFFOLK_STATE_BY_PHASE,
  suffolkPhaseSpawn,
  type SuffolkPhase,
} from './suffolkConfig.ts';
import {
  clearSuffolkRadio,
  createSuffolkFlowState,
  playSuffolkRadio,
  resetSuffolkFlowState,
  showSuffolkBanner,
  stepSuffolkFlow,
  suffolkPhaseOrdinal,
  suffolkRingState,
  type SuffolkFlowState,
} from './suffolkFlow.ts';

export interface SuffolkDebriefView {
  ringsPassed: number;
  ringsTotal: number;
  panelsDestroyed: number;
  panelsTotal: number;
  panelsRequired: number;
  bombDistanceM: number | null;
  bombDirect: boolean;
  clearancePassed: boolean;
  missionTimeSec: number;
  missionTimeText: string;
  score: number;
  pilotsLost: number;
  pilotName: string;
  learned: ReadonlyArray<string>;
}

export const SUFFOLK_LEARNED: ReadonlyArray<string> = [
  'Decolagem: potência progressiva, eixo na pista e rotação suave',
  'Curvas inclinadas com o nariz no horizonte e recuperação antes do próximo portão',
  'Rajadas curtas de .50 cal corrigindo pelo traçante',
  'Bomba de 500 lb no círculo quadriculado com recuperação acima da altitude mínima',
  'Retorno pelo portão de liberação e disciplina de formação',
];

export type SuffolkSimEvent =
  | { type: 'radio'; id: string; serial: number }
  | { type: 'radio_stop' }
  | { type: 'sfx'; key: 'navRingPass' | 'rangeBullseyeHit' }
  | { type: 'volley' }
  | { type: 'bomb_drop' }
  | { type: 'explosion'; kind: ExplosionKind; distance: number; pos: Vec3 }
  | { type: 'player_crash' }
  | { type: 'game_over' }
  | { type: 'mission_complete' }
  | { type: 'ui_confirm' };

export interface SuffolkStartOptions {
  snapshot?: SaveSnapshotV1 | null;
  restorePhase?: SuffolkPhase | null;
  writeSave?: boolean;
}

const STEP_GROUND_Y = SUFFOLK_CONFIG.groundY;

function copyVec(target: Vec3, src: Vec3): void {
  target.x = src.x;
  target.y = src.y;
  target.z = src.z;
}

export function isSuffolkPhaseState(value: unknown): value is MissionState {
  return (
    value === 'SUFFOLK_TAKEOFF' ||
    value === 'SUFFOLK_WAYPOINTS' ||
    value === 'SUFFOLK_GUNNERY' ||
    value === 'SUFFOLK_DIVE_BOMB' ||
    value === 'SUFFOLK_CLEARANCE' ||
    value === 'SUFFOLK_DEBRIEF'
  );
}

export function suffolkPhaseFromState(state: unknown): SuffolkPhase | null {
  if (!isSuffolkPhaseState(state)) return null;
  switch (state) {
    case 'SUFFOLK_TAKEOFF':
      return 'TAKEOFF';
    case 'SUFFOLK_WAYPOINTS':
      return 'WAYPOINTS';
    case 'SUFFOLK_GUNNERY':
      return 'GUNNERY';
    case 'SUFFOLK_DIVE_BOMB':
      return 'DIVE_BOMB';
    case 'SUFFOLK_CLEARANCE':
      return 'CLEARANCE';
    case 'SUFFOLK_DEBRIEF':
      return 'DEBRIEF';
    default:
      return null;
  }
}

function phaseProgress(phase: SuffolkPhase): SaveProgressV1 {
  return {
    phase: SUFFOLK_STATE_BY_PHASE[phase],
    destroyed: { pillars: [], flaks: [], train: [], trucks: [], fighter: false },
  };
}

/** Suffolk Field tutorial runtime: takeoff, coastal rings, gunnery, dive bomb, clearance, debrief. */
export class SuffolkRuntime {
  readonly combat: SuffolkCombatState = createSuffolkCombatState();
  readonly flow: SuffolkFlowState = createSuffolkFlowState();
  respawnTimerSec = 0;
  active = false;
  debrief: SuffolkDebriefView | null = null;

  private save: SaveManager | null = null;
  private rng: Rng = createRng(19440812);
  private fireLatch = true;
  private bombLatch = true;
  private prevReset = false;
  private events: SuffolkSimEvent[] = [];
  private lastRadioSerial = 0;
  private lastPanelsDestroyed = 0;
  private bombObjectiveReported = false;
  private dustPending: { x: number; z: number } | null = null;

  setSaveManager(save: SaveManager): void {
    this.save = save;
  }

  suppressHeldInput(): void {
    this.fireLatch = false;
    this.bombLatch = false;
  }

  get phase(): SuffolkPhase {
    return this.flow.phase;
  }

  getRingState(id: string): 'active' | 'passed' | 'upcoming' {
    return suffolkRingState(this.flow, id);
  }

  consumeBullseyeDust(): { x: number; z: number } | null {
    if (!this.dustPending) return null;
    const out = this.dustPending;
    this.dustPending = null;
    return out;
  }

  getDebrief(): SuffolkDebriefView | null {
    return this.debrief;
  }

  get panelsDestroyed(): number {
    return this.lastPanelsDestroyed;
  }

  private emit(event: SuffolkSimEvent): void {
    if (this.events.length < 128) this.events.push(event);
  }

  takeEvents(): SuffolkSimEvent[] {
    if (this.events.length === 0) return [];
    const out = this.events;
    this.events = [];
    return out;
  }

  private applyState(state: GameState, phase: SuffolkPhase): void {
    const next: MissionState = SUFFOLK_STATE_BY_PHASE[phase];
    state.mission.state = next;
    state.mission.stateLabel = getStateLabel(next);
  }

  private spawnPlayer(state: GameState, phase: SuffolkPhase, refillOrdnance: boolean): void {
    const player = state.player;
    const spawn = suffolkPhaseSpawn(phase);
    const pos = { x: spawn.x, y: spawn.y, z: spawn.z };
    copyVec(player.pos, pos);
    copyVec(player.prevPos, pos);
    const rot = { x: 0, y: SUFFOLK_CONFIG.spawnYawDeg, z: 0 };
    copyVec(player.rotationDeg, rot);
    copyVec(player.prevRotationDeg, rot);
    const yawRad = (rot.y * Math.PI) / 180;
    const fwdX = -Math.sin(yawRad);
    const fwdZ = -Math.cos(yawRad);
    player.speed = spawn.speed;
    player.throttle = spawn.airborne
      ? SUFFOLK_CONFIG.airborneSpawnThrottle
      : SUFFOLK_CONFIG.takeoffSpawnThrottle;
    player.velocity.x = spawn.airborne ? fwdX * spawn.speed : 0;
    player.velocity.y = 0;
    player.velocity.z = spawn.airborne ? fwdZ * spawn.speed : 0;
    player.altitudeY = pos.y;
    player.altitudeAgl = spawn.airborne
      ? Math.max(0, pos.y - FLIGHT_CONFIG.wheelHeight - suffolkGroundHeight(pos.x, pos.z))
      : 0;
    player.health = player.maxHealth;
    if (refillOrdnance) {
      player.ammo = player.maxAmmo;
      this.combat.bombsRemaining = BOMB_CONFIG.count;
    }
    player.isDead = false;
    player.isOnGround = !spawn.airborne;
    player.takeoffMode = !spawn.airborne;
    player.crashGraceTimer = spawn.airborne ? FLIGHT_CONFIG.crashGraceSeconds : 0;
    player.pitchRate = 0;
    player.rollRate = 0;
    player.lookYawDeg = 0;
    player.prevLookYawDeg = 0;
    player.propAngle = 0;
    player.prevPropAngle = 0;
  }

  private writeSave(state: GameState, phase: SuffolkPhase): boolean {
    if (!state.mission.campaignStarted || !this.save) return false;
    const ok = saveCheckpoint(state, this.save, 'suffolk_takeoff', phaseProgress(phase));
    state.mission.checkpointId = 'suffolk_takeoff';
    state.mission.checkpointLabel = 'Decolagem — Suffolk Field';
    return ok;
  }

  private flushRadioEvent(): void {
    if (this.flow.radioSerial > this.lastRadioSerial) {
      this.lastRadioSerial = this.flow.radioSerial;
      this.emit({ type: 'radio', id: this.flow.radio?.id ?? '', serial: this.flow.radioSerial });
    }
  }

  start(state: GameState, save: SaveManager, options: SuffolkStartOptions = {}): void {
    this.save = save;
    this.active = true;
    this.debrief = null;
    this.respawnTimerSec = 0;
    this.fireLatch = false;
    this.bombLatch = false;
    this.prevReset = false;
    this.lastRadioSerial = 0;
    this.lastPanelsDestroyed = 0;
    this.bombObjectiveReported = false;
    this.dustPending = null;
    this.rng = createRng(state.mission.rngSeed ^ 0x1944);
    resetSuffolkCombatState(this.combat);
    const snapshot = options.snapshot ?? null;
    if (snapshot) restoreObjectives(state, snapshot.objectives);
    const restorePhase = options.restorePhase ?? 'TAKEOFF';
    resetSuffolkFlowState(this.flow, restorePhase);
    setChapter(state, MISSION_ID_SUFFOLK);

    this.spawnPlayer(state, restorePhase, true);
    snapshotPlayerPrevious(state.player);
    const m = state.mission;
    m.checkpointId = 'suffolk_takeoff';
    m.checkpointLabel = 'Decolagem — Suffolk Field';
    m.paused = false;
    m.outOfBounds = false;
    m.outOfBoundsCountdownSec = 0;
    m.screen = 'mission';

    this.applyState(state, restorePhase);
    if (restorePhase === 'DEBRIEF') {
      this.debrief = this.buildDebrief(state);
      m.screen = 'debrief';
      this.flushRadioEvent();
      return;
    }
    const banner = SUFFOLK_BANNERS[restorePhase];
    if (banner && banner.text.length > 0) showSuffolkBanner(this.flow, banner.title, banner.text);
    const cue = restorePhase === 'TAKEOFF' ? 'suf_takeoff' : phaseCueId(restorePhase);
    if (cue && !this.flow.cuesPlayed[cue]) {
      playSuffolkRadio(this.flow, SUFFOLK_RADIO_LINES[cue]);
      this.flow.cuesPlayed[cue] = true;
    }
    this.flushRadioEvent();
    if (m.campaignStarted && options.writeSave !== false && !snapshot) {
      this.writeSave(state, restorePhase);
    }
  }

  crashPlayer(state: GameState): void {
    const player = state.player;
    const m = state.mission;
    if (player.isDead) return;
    player.health = 0;
    player.isDead = true;
    player.crashGraceTimer = 0;
    player.velocity.x = 0;
    player.velocity.y = 0;
    player.velocity.z = 0;
    player.pitchRate = 0;
    player.rollRate = 0;
    this.fireLatch = false;
    this.bombLatch = false;
    clearSuffolkProjectiles(this.combat);
    clearSuffolkRadio(this.flow);
    this.emit({ type: 'player_crash' });
    this.emit({ type: 'radio_stop' });
    checkpointDeath(state);
    if (m.campaignStarted && this.save) persistDeathState(state, this.save);
    this.respawnTimerSec = SUFFOLK_CONFIG.respawnDelaySec;
  }

  private savedPhase(_state: GameState): SuffolkPhase {
    const snapshot = this.save?.loadSave(true) ?? null;
    const p = snapshot?.progress?.phase;
    const phase = suffolkPhaseFromState(p);
    if (!phase) return 'TAKEOFF';
    // Debrief/game-over cannot respawn into the frozen debrief screen; clamp to clearance.
    if (suffolkPhaseOrdinal(phase) > suffolkPhaseOrdinal('CLEARANCE')) return 'CLEARANCE';
    return phase;
  }

  private finishDeathRespawn(state: GameState): void {
    this.respawnTimerSec = 0;
    this.fireLatch = false;
    this.bombLatch = false;
    const m = state.mission;
    if (isCampaignOver(state)) {
      m.paused = false;
      m.screen = 'game_over';
      if (this.save) refreshSaveRuntime(state, this.save);
      this.emit({ type: 'game_over' });
      return;
    }
    const snapshot = this.save?.loadSave(true) ?? null;
    if (snapshot && snapshot.mission_id === MISSION_ID_SUFFOLK && snapshot.checkpoint_id === 'suffolk_takeoff') {
      restoreObjectives(state, snapshot.objectives);
    }
    const phase = this.savedPhase(state);
    resetSuffolkCombatState(this.combat);
    resetSuffolkFlowState(this.flow, phase);
    this.dustPending = null;
    this.lastPanelsDestroyed = 0;
    this.bombObjectiveReported = false;
    this.spawnPlayer(state, phase, true);
    snapshotPlayerPrevious(state.player);
    this.applyState(state, phase);
    const banner = SUFFOLK_BANNERS[phase];
    showSuffolkBanner(this.flow, 'CHECKPOINT', banner.text);
    setChapter(state, MISSION_ID_SUFFOLK);
    m.checkpointId = 'suffolk_takeoff';
    m.checkpointLabel = 'Decolagem — Suffolk Field';
  }

  /** Pause-menu restart: back to the saved phase spawn with no death count and no save write. */
  restartCheckpointFromSaved(state: GameState): void {
    this.respawnTimerSec = 0;
    this.suppressHeldInput();
    const snapshot = this.save?.loadSave(true) ?? null;
    if (snapshot && snapshot.mission_id === MISSION_ID_SUFFOLK && snapshot.checkpoint_id === 'suffolk_takeoff') {
      restoreObjectives(state, snapshot.objectives);
    }
    const phase = this.savedPhase(state);
    resetSuffolkCombatState(this.combat);
    resetSuffolkFlowState(this.flow, phase);
    this.dustPending = null;
    this.lastPanelsDestroyed = 0;
    this.bombObjectiveReported = false;
    this.spawnPlayer(state, phase, true);
    snapshotPlayerPrevious(state.player);
    this.applyState(state, phase);
    const banner = SUFFOLK_BANNERS[phase];
    showSuffolkBanner(this.flow, 'CHECKPOINT', banner.text);
    this.lastRadioSerial = this.flow.radioSerial;
    this.flow.radio = null;
    this.flow.queuedRadio = [];
    setChapter(state, MISSION_ID_SUFFOLK);
    state.mission.checkpointId = 'suffolk_takeoff';
    state.mission.checkpointLabel = 'Decolagem — Suffolk Field';
  }

  /** R key: back to the current phase spawn without touching panels, rings or objectives. */
  restartPhaseSpawn(state: GameState): void {
    this.spawnPlayer(state, this.flow.phase, true);
    clearSuffolkProjectiles(this.combat);
    snapshotPlayerPrevious(state.player);
    this.respawnTimerSec = 0;
    this.fireLatch = false;
    this.bombLatch = false;
  }

  private buildDebrief(state: GameState): SuffolkDebriefView {
    const sec = this.flow.elapsedSec;
    const mm = Math.floor(sec / 60);
    const ss = Math.floor(sec % 60);
    const impact: SuffolkBullseyeImpact | null = this.flow.bombDrop?.impact ?? this.combat.lastBullseyeImpact;
    return {
      ringsPassed: Math.min(SUFFOLK_CONFIG.ringsRequired, this.flow.nextRingIndex),
      ringsTotal: SUFFOLK_CONFIG.ringsRequired,
      panelsDestroyed: countSuffolkPanelsDestroyed(this.combat),
      panelsTotal: SUFFOLK_CONFIG.gunneryTargets.length,
      panelsRequired: SUFFOLK_CONFIG.gunneryRequired,
      bombDistanceM: impact ? Math.round(impact.distance * 10) / 10 : null,
      bombDirect: Boolean(impact && impact.direct),
      clearancePassed: this.flow.clearancePassed,
      missionTimeSec: sec,
      missionTimeText: `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`,
      score: state.mission.score,
      pilotsLost: state.mission.pilotsLostThisMission,
      pilotName: getCurrentPilot(state),
      learned: SUFFOLK_LEARNED,
    };
  }

  private drainCombatEvents(state: GameState, phase: SuffolkPhase): SuffolkBullseyeImpact | null {
    const playerPos = state.player.pos;
    let stepImpact: SuffolkBullseyeImpact | null = null;
    for (const ev of this.combat.events) {
      if (ev.type === 'volley') this.emit({ type: 'volley' });
      else if (ev.type === 'bomb_drop') this.emit({ type: 'bomb_drop' });
      else if (ev.type === 'panel_destroyed') {
        reportObjective(state, 'suffolk_gunnery');
      } else if (ev.type === 'explosion') {
        const distance = Math.hypot(ev.pos.x - playerPos.x, ev.pos.y - playerPos.y, ev.pos.z - playerPos.z);
        this.emit({ type: 'explosion', kind: ev.kind, distance, pos: { ...ev.pos } });
      } else if (ev.type === 'bullseye_impact') {
        stepImpact = ev.impact;
        this.dustPending = { x: ev.impact.x, z: ev.impact.z };
        if (ev.impact.withinOuter) this.emit({ type: 'sfx', key: 'rangeBullseyeHit' });
        if (phase === 'DIVE_BOMB' && !ev.impact.withinInner) {
          const liveBomb = this.combat.bombs.items.some((b) => b.active);
          if (!liveBomb && this.combat.bombsRemaining === 0) {
            this.combat.bombsRemaining = SUFFOLK_CONFIG.missResupplyBombs;
            showSuffolkBanner(this.flow, 'BOMBA FORA DO ALVO', 'Nova bomba de 500 lb disponível');
          }
        }
      }
    }
    this.combat.events.length = 0;
    return stepImpact;
  }

  step(state: GameState, input: FlightInput, dt: number): void {
    if (!this.active) return;
    const player = state.player;
    const m = state.mission;
    snapshotPlayerPrevious(player);

    if (player.isDead) {
      if (this.respawnTimerSec > 0) {
        this.respawnTimerSec = Math.max(0, this.respawnTimerSec - dt);
        if (this.respawnTimerSec <= 0) this.finishDeathRespawn(state);
      }
      return;
    }

    if (this.flow.phase === 'DEBRIEF' || this.flow.phase === 'DONE') return;

    if (this.respawnTimerSec > 0) {
      this.respawnTimerSec = Math.max(0, this.respawnTimerSec - dt);
      if (this.respawnTimerSec <= 0) this.finishDeathRespawn(state);
      return;
    }

    const resetPressed = input.reset && !this.prevReset;
    this.prevReset = input.reset;
    if (resetPressed) this.restartPhaseSpawn(state);

    if (!input.fire) this.fireLatch = true;
    if (!input.bomb) this.bombLatch = true;
    const fire = input.fire && this.fireLatch;
    const bomb = input.bomb && this.bombLatch;
    const gated: FlightInput =
      fire === input.fire && bomb === input.bomb ? input : { ...input, fire, bomb };
    const effectiveInput: FlightInput = m.invertPitch
      ? { ...gated, pitch: gated.pitch === 0 ? 0 : -gated.pitch }
      : gated;

    const result = stepPlayerFlight(player, effectiveInput, dt, {
      groundY: STEP_GROUND_Y,
      groundHeightAt: suffolkGroundHeight,
      invincible: m.invincible,
      assist: m.touchAssist,
    });
    if (result.crashed) {
      this.crashPlayer(state);
      return;
    }

    const allowOrdnance = this.flow.phase !== 'TAKEOFF';
    stepSuffolkCombat(
      state,
      this.combat,
      effectiveInput,
      dt,
      this.rng,
      m.touchAssist,
      allowOrdnance,
    );
    const stepImpact = this.drainCombatEvents(state, this.flow.phase);

    const panelsDestroyed = countSuffolkPanelsDestroyed(this.combat);
    this.lastPanelsDestroyed = panelsDestroyed;
    const flowResult = stepSuffolkFlow(
      this.flow,
      {
        playerX: player.pos.x,
        playerY: player.pos.y,
        playerZ: player.pos.z,
        altitudeAgl: player.altitudeAgl,
        onGround: player.isOnGround,
        panelsDestroyed,
        bullseyeImpact: stepImpact,
      },
      dt,
    );

    if (flowResult.ringPassed) {
      this.emit({ type: 'sfx', key: 'navRingPass' });
      if (flowResult.ringPassed === SUFFOLK_CONFIG.clearanceRing.id) {
        reportObjective(state, 'suffolk_clearance');
      } else {
        reportObjective(state, 'suffolk_rings');
      }
    }

    if (flowResult.transition) {
      const next = flowResult.transition;
      if (next === 'WAYPOINTS') reportObjective(state, 'suffolk_takeoff');
      if (next === 'DIVE_BOMB' && this.combat.bombsRemaining === 0 && !this.combat.bombs.items.some((b) => b.active)) {
        // Tutorial safety: never enter the bombing pass without a bomb (e.g. early drops).
        this.combat.bombsRemaining = BOMB_CONFIG.count;
        showSuffolkBanner(this.flow, 'BOMBARDEO', '2 bombas de 500 lb disponíveis');
      }
      if (next === 'CLEARANCE' && !this.bombObjectiveReported) {
        this.bombObjectiveReported = true;
        reportObjective(state, 'suffolk_bomb');
      }
      this.applyState(state, next);
      if (next === 'DEBRIEF') {
        this.debrief = this.buildDebrief(state);
        clearSuffolkRadio(this.flow);
        m.screen = 'debrief';
        m.paused = false;
        this.fireLatch = false;
        this.bombLatch = false;
        clearSuffolkProjectiles(this.combat);
        this.emit({ type: 'mission_complete' });
      }
      if (m.campaignStarted && this.writeSave(state, next) && next !== 'DEBRIEF' &&
        this.flow.banner?.title !== 'BOMBARDEO') {
        showSuffolkBanner(this.flow, 'Checkpoint', '', CHECKPOINT_NOTICE_SEC);
      }
    }

    this.flushRadioEvent();
  }
}

function phaseCueId(phase: SuffolkPhase): keyof typeof SUFFOLK_RADIO_LINES | null {
  switch (phase) {
    case 'TAKEOFF':
      return 'suf_takeoff';
    case 'WAYPOINTS':
      return 'suf_rings';
    case 'GUNNERY':
      return 'suf_gunnery';
    case 'DIVE_BOMB':
      return 'suf_bombing';
    case 'CLEARANCE':
      return 'suf_clearance';
    default:
      return null;
  }
}

export function isSuffolkPhase(value: unknown): value is SuffolkPhase {
  return typeof value === 'string' && (SUFFOLK_PHASE_ORDER as ReadonlyArray<string>).includes(value);
}
