import type { ExplosionKind } from '../combat/targets.ts';
import type { FlightInput } from '../core/input.ts';
import { DEG_TO_RAD } from '../core/math.ts';
import { createRng, type Rng } from '../core/rng.ts';
import { snapshotPlayerPrevious, type GameState, type Vec3 } from '../core/state.ts';
import { FLIGHT_CONFIG } from '../flight/config.ts';
import { stepPlayerFlight } from '../flight/flightModel.ts';
import { getChapterCheckpointById } from './chapterCheckpoints.ts';
import { requiredHits, restoreLoadout, usableRounds } from '../combat/ordnance.ts';
import { BOMB_CONFIG } from '../combat/config.ts';
import type { SaveManager } from '../save/saveManager.ts';
import type { SaveProgressV1, SaveSnapshotV1 } from '../save/saveSchema.ts';
import {
  buildSnapshot,
  checkpointDeath,
  getCurrentPilot,
  initObjectives,
  isCampaignOver,
  persistDeathState,
  refreshSaveRuntime,
  reportObjective,
  restoreObjectives,
  saveCheckpoint,
  saveRecoveryText,
} from './campaign.ts';
import { MISSION_ID_SUFFOLK } from './catalog.ts';
import { SUFFOLK_FINAL_ENTRY_Z, SUFFOLK_RETURN } from './campaignRunways.ts';
import { stepRunwayReturn } from './runwayReturn.ts';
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
  bombQualified?: boolean;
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
  'Entrada na final após o último portão',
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
const LANDING_LESSON = 'Pouso alinhado, parada na pista e arremetida com potência';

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
    value === 'SUFFOLK_FINAL' ||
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
    case 'SUFFOLK_FINAL':
      return 'FINAL';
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

export class SuffolkRuntime {
  readonly combat: SuffolkCombatState = createSuffolkCombatState();
  readonly flow: SuffolkFlowState = createSuffolkFlowState();
  respawnTimerSec = 0;
  runwaySpawnRevision = 0;
  active = false;
  debrief: SuffolkDebriefView | null = null;

  private save: SaveManager | null = null;
  private checkpoint: SaveSnapshotV1 | null = null;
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
    state.mission.checkpointLabel = phase === 'FINAL' || phase === 'DEBRIEF'
      ? 'Pouso — Suffolk Field' : 'Decolagem — Suffolk Field';
  }

  private spawnPlayer(state: GameState, phase: SuffolkPhase): void {
    const player = state.player;
    player.health = player.maxHealth;
    player.ammo = player.maxAmmo;
    this.combat.bombsRemaining = BOMB_CONFIG.count;
    player.isDead = false;
    player.propAngle = 0;
    this.positionPlayer(state, phase);
  }

  private positionPlayer(state: GameState, phase: SuffolkPhase): void {
    const player = state.player;
    const spawn = suffolkPhaseSpawn(phase);
    const pos = { x: spawn.x, y: spawn.y, z: spawn.z };
    copyVec(player.pos, pos);
    const final = phase === 'FINAL' ? SUFFOLK_RETURN.final : null;
    const rot = final
      ? { x: final.pitch, y: SUFFOLK_RETURN.runway.headingDeg, z: 0 }
      : { x: 0, y: SUFFOLK_CONFIG.spawnYawDeg, z: 0 };
    copyVec(player.rotationDeg, rot);
    const yawRad = rot.y * DEG_TO_RAD;
    const pitchRad = rot.x * DEG_TO_RAD;
    const fwdX = -Math.sin(yawRad);
    const fwdZ = -Math.cos(yawRad);
    player.speed = spawn.speed;
    player.throttle = final?.throttle ?? (spawn.airborne
      ? SUFFOLK_CONFIG.airborneSpawnThrottle
      : SUFFOLK_CONFIG.takeoffSpawnThrottle);
    const horizontalSpeed = spawn.speed * Math.cos(pitchRad);
    player.velocity.x = fwdX * horizontalSpeed;
    player.velocity.y = spawn.speed * Math.sin(pitchRad);
    player.velocity.z = fwdZ * horizontalSpeed;
    player.altitudeY = pos.y;
    player.altitudeAgl = spawn.airborne
      ? Math.max(0, pos.y - FLIGHT_CONFIG.wheelHeight - Math.max(STEP_GROUND_Y, suffolkGroundHeight(pos.x, pos.z)))
      : 0;
    player.isOnGround = !spawn.airborne;
    player.takeoffMode = !spawn.airborne;
    player.crashGraceTimer = spawn.airborne && !final ? FLIGHT_CONFIG.crashGraceSeconds : 0;
    player.pitchRate = 0;
    player.rollRate = 0;
    player.lookYawDeg = 0;
    snapshotPlayerPrevious(player);
    if (final) this.flow.landing = { phase: 'final', circuitLeg: 0 };
    if (final || phase === 'TAKEOFF') this.runwaySpawnRevision += 1;
  }

  hasEnoughOrdnance(ammo: number): boolean {
    if (this.phase === 'DIVE_BOMB') return !!this.flow.bombDrop || this.combat.bombsRemaining > 0;
    if (this.phase !== 'TAKEOFF' && this.phase !== 'WAYPOINTS' && this.phase !== 'GUNNERY') return true;
    // A blast on the middle of three adjacent panels clears all three. Dive entry resupplies bombs.
    return this.combat.bombsRemaining > 0 ||
      usableRounds(ammo) >= requiredHits(this.combat.panels, SUFFOLK_CONFIG.gunneryRequired);
  }

  private writeSave(state: GameState, phase: SuffolkPhase): boolean {
    if (!this.save || !this.hasEnoughOrdnance(state.player.ammo)) return false;
    const progress = phaseProgress(phase);
    const flags = { loadout: { ammo: state.player.ammo, bombs: this.combat.bombsRemaining,
      health: this.combat.panels.map(p => p.health) } };
    this.checkpoint = buildSnapshot(state, getChapterCheckpointById('suffolk_takeoff')!, this.save.nowSeconds(), progress);
    this.checkpoint.flags = flags;
    const saved = saveCheckpoint(state, this.save, 'suffolk_takeoff', progress, { flags });
    if (!saved && state.mission.campaignStarted && phase !== 'DEBRIEF') {
      showSuffolkBanner(this.flow, 'FALHA AO SALVAR', saveRecoveryText(state.save));
    }
    return saved;
  }

  private restoreWeapons(state: GameState, snapshot: SaveSnapshotV1 | null): void {
    restoreLoadout(snapshot?.flags.loadout, state.player, this.combat, this.combat.panels, SUFFOLK_CONFIG.gunneryPanelHealth);
    this.lastPanelsDestroyed = countSuffolkPanelsDestroyed(this.combat);
    this.flow.panelsDestroyed = this.lastPanelsDestroyed;
  }

  private flushRadioEvent(): void {
    if (this.flow.radioSerial > this.lastRadioSerial) {
      this.lastRadioSerial = this.flow.radioSerial;
      this.emit({ type: 'radio', id: this.flow.radio?.id ?? '', serial: this.flow.radioSerial });
    }
  }

  resetTraining(state: GameState): void {
    const m = state.mission;
    // Each completed objective contributes one point, including in v1 saves.
    m.score = Math.max(0, m.score - m.objectives.completed.length);
    m.deathsAtCheckpoint = 0;
    initObjectives(state);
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
    this.checkpoint = snapshot;
    if (snapshot) restoreObjectives(state, snapshot.objectives);
    const restorePhase = options.restorePhase ?? 'TAKEOFF';
    resetSuffolkFlowState(this.flow, restorePhase);
    setChapter(state, MISSION_ID_SUFFOLK);

    this.spawnPlayer(state, restorePhase);
    this.restoreWeapons(state, snapshot);
    if (snapshot && !this.hasEnoughOrdnance(state.player.ammo)) {
      this.resetTraining(state);
      this.start(state, save, { writeSave: false });
      return;
    }
    snapshotPlayerPrevious(state.player);
    const m = state.mission;
    m.checkpointId = 'suffolk_takeoff';
    m.paused = false;
    m.outOfBounds = false;
    m.outOfBoundsCountdownSec = 0;
    m.screen = 'mission';

    this.applyState(state, restorePhase);
    if (restorePhase === 'DEBRIEF') {
      const landed = snapshot?.player.speed === 0 &&
        snapshot.player.position[1] === STEP_GROUND_Y + FLIGHT_CONFIG.wheelHeight;
      if (!landed) m.checkpointLabel = 'Decolagem — Suffolk Field';
      this.debrief = this.buildDebrief(state, landed);
      m.screen = 'debrief';
      this.flushRadioEvent();
      return;
    }
    const banner = SUFFOLK_BANNERS[restorePhase];
    if (banner && banner.text.length > 0) showSuffolkBanner(this.flow, banner.title, banner.text);
    this.playPhaseCue();
    if (options.writeSave !== false && !snapshot) {
      this.writeSave(state, restorePhase);
    }
  }

  private playPhaseCue(): void {
    const cue = phaseCueId(this.flow.phase);
    if (cue && !this.flow.radio) {
      playSuffolkRadio(this.flow, SUFFOLK_RADIO_LINES[cue]);
      this.flow.cuesPlayed[cue] = true;
    }
    this.flushRadioEvent();
  }

  crashPlayer(state: GameState): void {
    const player = state.player;
    const m = state.mission;
    if (player.isDead) return;
    player.health = 0;
    player.isDead = true;
    m.paused = false;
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
    if (m.campaignStarted && this.save) {
      persistDeathState(state, this.save);
    }
    this.respawnTimerSec = SUFFOLK_CONFIG.respawnDelaySec;
  }

  private restoreCheckpoint(state: GameState): void {
    this.respawnTimerSec = 0;
    this.suppressHeldInput();
    clearSuffolkRadio(this.flow);
    if (this.flow.phase === 'FINAL') {
      this.restorePhaseSpawn(state);
    } else {
      const snapshot = this.checkpoint;
      if (snapshot) {
        restoreObjectives(state, snapshot.objectives);
        state.mission.score = snapshot.campaign.score;
      } else initObjectives(state);
      const saved = suffolkPhaseFromState(snapshot?.progress?.phase);
      const phase = saved === 'DEBRIEF' ? 'CLEARANCE' : saved ?? 'TAKEOFF';
      resetSuffolkCombatState(this.combat);
      const serial = this.flow.radioSerial;
      resetSuffolkFlowState(this.flow, phase);
      this.flow.radioSerial = serial;
      this.lastPanelsDestroyed = 0;
      this.bombObjectiveReported = false;
      this.spawnPlayer(state, phase);
      this.restoreWeapons(state, snapshot);
      this.applyState(state, phase);
    }
    this.dustPending = null;
    snapshotPlayerPrevious(state.player);
    showSuffolkBanner(this.flow, 'CHECKPOINT', SUFFOLK_BANNERS[this.flow.phase].text);
  }

  private finishDeathRespawn(state: GameState): void {
    this.respawnTimerSec = 0;
    if (isCampaignOver(state)) {
      state.mission.paused = false;
      state.mission.screen = 'game_over';
      if (state.mission.campaignStarted && this.save) refreshSaveRuntime(state, this.save);
      this.emit({ type: 'game_over' });
      return;
    }
    this.restoreCheckpoint(state);
    this.lastRadioSerial = this.flow.radioSerial;
  }

  restartCheckpointFromSaved(state: GameState): void {
    if (state.player.isDead) return;
    this.restoreCheckpoint(state);
    this.playPhaseCue();
  }

  restartPhaseSpawn(state: GameState): void {
    if (!state.player.isDead) this.restorePhaseSpawn(state);
  }

  private restorePhaseSpawn(state: GameState): void {
    this.spawnPlayer(state, this.flow.phase);
    if (this.phase === 'FINAL') this.restoreWeapons(state, this.checkpoint);
    clearSuffolkProjectiles(this.combat);
    if (this.flow.phase === 'FINAL') {
      clearSuffolkRadio(this.flow);
      playSuffolkRadio(this.flow, SUFFOLK_RADIO_LINES.suf_final);
    }
    snapshotPlayerPrevious(state.player);
    this.respawnTimerSec = 0;
    this.fireLatch = false;
    this.bombLatch = false;
  }

  private buildDebrief(state: GameState, landed: boolean): SuffolkDebriefView {
    const sec = this.flow.elapsedSec;
    const mm = Math.floor(sec / 60);
    const ss = Math.floor(sec % 60);
    const impact: SuffolkBullseyeImpact | null = this.flow.bombDrop?.impact ?? this.combat.lastBullseyeImpact;
    return {
      ringsPassed: Math.min(SUFFOLK_CONFIG.ringsRequired, this.flow.nextRingIndex),
      ringsTotal: SUFFOLK_CONFIG.ringsRequired,
      panelsDestroyed: Math.max(countSuffolkPanelsDestroyed(this.combat), state.mission.objectives.progress.suffolk_gunnery ?? 0),
      panelsTotal: SUFFOLK_CONFIG.gunneryTargets.length,
      panelsRequired: SUFFOLK_CONFIG.gunneryRequired,
      bombDistanceM: impact ? Math.round(impact.distance * 10) / 10 : null,
      bombDirect: Boolean(impact && impact.direct),
      bombQualified: state.mission.objectives.completed.includes('suffolk_bomb'),
      clearancePassed: this.flow.clearancePassed,
      missionTimeSec: sec,
      missionTimeText: `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`,
      score: state.mission.score,
      pilotsLost: state.mission.pilotsLostThisMission,
      pilotName: getCurrentPilot(state),
      learned: landed ? [...SUFFOLK_LEARNED, LANDING_LESSON] : SUFFOLK_LEARNED,
    };
  }

  private drainCombatEvents(state: GameState): SuffolkBullseyeImpact | null {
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
      this.prevReset = input.reset;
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
    if (resetPressed) {
      this.restartPhaseSpawn(state);
      if (this.flow.phase === 'FINAL' || this.flow.phase === 'TAKEOFF') return;
    }

    if (!input.fire) this.fireLatch = true;
    if (!input.bomb) this.bombLatch = true;
    const fire = input.fire && this.fireLatch;
    const bomb = input.bomb && this.bombLatch;
    const gated: FlightInput =
      fire === input.fire && bomb === input.bomb ? input : { ...input, fire, bomb };
    const effectiveInput: FlightInput = m.invertPitch
      ? { ...gated, pitch: gated.pitch === 0 ? 0 : -gated.pitch }
      : gated;

    const onFinal = this.flow.phase === 'FINAL';
    const homeLeg = onFinal && this.flow.landing.phase === 'final' && player.pos.z > SUFFOLK_FINAL_ENTRY_Z;
    const result = stepPlayerFlight(player, effectiveInput, dt, {
      runway: (onFinal && !homeLeg) || (this.flow.phase === 'TAKEOFF' && player.takeoffMode) ? SUFFOLK_RETURN.runway : undefined,
      groundY: STEP_GROUND_Y,
      groundHeightAt: suffolkGroundHeight,
      invincible: m.invincible,
      assist: m.touchAssist,
    });
    if (result.crashed) {
      this.crashPlayer(state);
      return;
    }

    let stepImpact: SuffolkBullseyeImpact | null = null;
    let landingComplete = false;
    if (onFinal) {
      const landing = this.flow.landing;
      const next = homeLeg ? 'final' : stepRunwayReturn(SUFFOLK_RETURN, landing, player, result);
      if (next !== landing.phase) {
        clearSuffolkRadio(this.flow);
        if (next === 'go_around' || next === 'final') {
          const cue = next === 'go_around' ? 'suf_go_around' : 'suf_final';
          playSuffolkRadio(this.flow, SUFFOLK_RADIO_LINES[cue]);
          this.flow.cuesPlayed[cue] = true;
        }
      }
      if (next === 'complete') landingComplete = true;
      else landing.phase = next;
    } else {
      stepSuffolkCombat(state, this.combat, effectiveInput, dt, this.rng, this.flow.phase !== 'TAKEOFF');
      stepImpact = this.drainCombatEvents(state);
    }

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
        landingComplete,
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
      if (next === 'FINAL') {
        m.deathsAtCheckpoint = 0;
        clearSuffolkProjectiles(this.combat);
        this.suppressHeldInput();
        this.positionPlayer(state, next);
      }
      if (next === 'DEBRIEF') {
        this.debrief = this.buildDebrief(state, true);
        clearSuffolkRadio(this.flow);
        m.screen = 'debrief';
        m.paused = false;
        this.fireLatch = false;
        this.bombLatch = false;
        clearSuffolkProjectiles(this.combat);
        this.emit({ type: 'mission_complete' });
      }
      const saved = this.writeSave(state, next);
      if (saved && next !== 'DEBRIEF' && this.flow.banner?.title !== 'BOMBARDEO') {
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
    case 'FINAL':
      return 'suf_final';
    default:
      return null;
  }
}

export function isSuffolkPhase(value: unknown): value is SuffolkPhase {
  return typeof value === 'string' && (SUFFOLK_PHASE_ORDER as ReadonlyArray<string>).includes(value);
}
