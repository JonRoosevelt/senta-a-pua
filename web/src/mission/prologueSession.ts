import { requiredHits, usableRounds } from '../combat/ordnance.ts';
import type { ExplosionKind } from '../combat/targets.ts';
import { snapshotPlayerPrevious, type GameState, type PlayerState, type Vec3 } from '../core/state.ts';
import type { FlightInput } from '../core/input.ts';
import { createRng, type Rng } from '../core/rng.ts';
import { FLIGHT_CONFIG } from '../flight/config.ts';
import { stepPlayerFlight } from '../flight/flightModel.ts';
import type { SaveManager } from '../save/saveManager.ts';
import type { SaveSnapshotV1 } from '../save/saveSchema.ts';
import {
  checkpointDeath,
  initObjectives,
  isCampaignOver,
  persistChapterBoundary,
  persistDeathState,
  refreshSaveRuntime,
  reportObjective,
  restoreObjectives,
  saveCheckpoint,
} from './campaign.ts';
import { MISSION_ID_PROLOGUE, MISSION_ID_SUFFOLK } from './catalog.ts';
import { setChapter } from './chapter.ts';
import {
  clearPrologueProjectiles,
  countPrologueFlaksDestroyed,
  countPrologueTrucksDestroyed,
  createPrologueCombatState,
  prologueGroundHeight,
  resetPrologueCombatState,
  stepPrologueCombat,
  type PrologueCombatState,
} from './prologueCombat.ts';
import {
  PROLOGUE_RADIO_LINES,
  PROLOGUE_BANNERS,
  PROLOGUE_CONFIG,
  PROLOGUE_STATE_BY_PHASE,
  type ProloguePhase,
} from './prologueConfig.ts';
import {
  playPrologueRadio,
  clearPrologueRadio,
  completePrologueFlashback,
  createPrologueFlowState,
  resetPrologueFlowState,
  showPrologueBanner,
  stepPrologueFlow,
  type PrologueFlowState,
} from './prologueFlow.ts';
import { getStateLabel, type MissionState } from './states.ts';

export type PrologueSimEvent =
  | { type: 'radio'; id: string; serial: number }
  | { type: 'radio_stop' }
  | { type: 'volley' }
  | { type: 'bomb_drop' }
  | { type: 'enemy_fire'; pos: Vec3; distance: number }
  | { type: 'explosion'; kind: ExplosionKind; distance: number; pos: Vec3 }
  | { type: 'player_crash' }
  | { type: 'game_over' }
  | { type: 'ui_confirm' };

export interface PrologueStartOptions {
  snapshot?: SaveSnapshotV1 | null;
  writeSave?: boolean;
}

const STEP_GROUND_Y = 0;

function copyVec(target: Vec3, src: Vec3): void {
  target.x = src.x;
  target.y = src.y;
  target.z = src.z;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** Prologue chapter runtime: flight + combat + flow for "O Depósito de Suzzara". */
export class PrologueRuntime {
  readonly combat: PrologueCombatState = createPrologueCombatState();
  readonly flow: PrologueFlowState = createPrologueFlowState();
  respawnTimerSec = 0;
  active = false;

  private save: SaveManager | null = null;
  private rng: Rng = createRng(19450304);
  private fireLatch = true;
  private bombLatch = true;
  private prevReset = false;
  private events: PrologueSimEvent[] = [];
  private approachScore = 0;
  private lastRadioSerial = 0;
  private lastFlakDestroyed = 0;
  private lastTrucksDestroyed = 0;
  private lastHangarDestroyed = false;
  private blastPlayer: PlayerState | null = null;
  private blastStartPending = false;
  private oilStrikePending = false;
  private oilStrikeFired = false;
  private destroyedIds = new Set<string>();

  setSaveManager(save: SaveManager): void {
    this.save = save;
  }

  suppressHeldInput(): void {
    this.fireLatch = false;
    this.bombLatch = false;
  }

  hasEnoughOrdnance(ammo: number): boolean {
    const { flaks, trucks, hangar, bombsRemaining } = this.combat;
    if (hangar.destroyed || this.phase === 'BLAST' || this.phase === 'FLASHBACK_LIFE' || this.phase === 'DONE') return true;
    if (!bombsRemaining) return false;
    if (this.phase === 'HANGAR_ATTACK') return true;
    const flakHits = this.phase === 'DISABLE_SUPPORT' ? 0 : requiredHits(flaks, PROLOGUE_CONFIG.flakRequired);
    return usableRounds(ammo) >= flakHits + requiredHits(trucks, PROLOGUE_CONFIG.trucksRequired);
  }

  get phase(): ProloguePhase {
    return this.flow.phase;
  }

  get destroyedTargetIds(): ReadonlySet<string> {
    return this.destroyedIds;
  }

  isFlashbackActive(): boolean {
    return this.active && this.flow.phase === 'FLASHBACK_LIFE';
  }

  isBlastPhase(): boolean {
    return this.active && this.flow.phase === 'BLAST';
  }

  replayBlast(player: PlayerState): boolean {
    if (!this.isBlastPhase() || !this.blastPlayer) return false;
    Object.assign(player, structuredClone(this.blastPlayer));
    this.flow.blastTimerSec = this.flow.stateTimerSec = 0;
    clearPrologueRadio(this.flow);
    playPrologueRadio(this.flow, PROLOGUE_RADIO_LINES.pro_hit_blind);
    this.flushRadioEvent();
    this.startBlastEffects();
    return true;
  }

  private startBlastEffects(): void {
    this.blastStartPending = true;
    this.oilStrikePending = false;
    this.oilStrikeFired = false;
  }

  getBlastElapsedSec(): number {
    return this.flow.blastTimerSec;
  }

  /** One-shot: true on the first poll after entering BLAST. */
  consumeBlastStart(): boolean {
    if (!this.blastStartPending) return false;
    this.blastStartPending = false;
    return true;
  }

  consumeOilStrike(): boolean {
    if (!this.oilStrikePending) return false;
    this.oilStrikePending = false;
    return true;
  }

  private emit(event: PrologueSimEvent): void {
    if (this.events.length < 128) this.events.push(event);
  }

  takeEvents(): PrologueSimEvent[] {
    if (this.events.length === 0) return [];
    const out = this.events;
    this.events = [];
    return out;
  }

  private applyState(state: GameState, phase: ProloguePhase): void {
    const next: MissionState = PROLOGUE_STATE_BY_PHASE[phase];
    state.mission.state = next;
    state.mission.stateLabel = getStateLabel(next);
  }

  private spawnAtApproach(player: PlayerState): void {
    const cfg = PROLOGUE_CONFIG;
    const pos = { ...cfg.airStart };
    copyVec(player.pos, pos);
    copyVec(player.prevPos, pos);
    const rot = { x: cfg.airStartPitchDeg, y: cfg.airStartYawDeg, z: 0 };
    copyVec(player.rotationDeg, rot);
    copyVec(player.prevRotationDeg, rot);

    const yawRad = (rot.y * Math.PI) / 180;
    const fwdX = -Math.sin(yawRad);
    const fwdZ = -Math.cos(yawRad);
    player.speed = cfg.airStartSpeed;
    player.throttle = cfg.airStartThrottle;
    player.velocity.x = fwdX * cfg.airStartSpeed;
    player.velocity.y = 0;
    player.velocity.z = fwdZ * cfg.airStartSpeed;
    player.altitudeY = pos.y;
    player.altitudeAgl = Math.max(0, pos.y - FLIGHT_CONFIG.wheelHeight - prologueGroundHeight(pos.x, pos.z));
    player.health = player.maxHealth;
    player.ammo = player.maxAmmo;
    player.isDead = false;
    player.isOnGround = false;
    player.takeoffMode = false;
    player.crashGraceTimer = FLIGHT_CONFIG.crashGraceSeconds;
    player.pitchRate = 0;
    player.rollRate = 0;
    player.lookYawDeg = 0;
    player.prevLookYawDeg = 0;
    player.propAngle = 0;
    player.prevPropAngle = 0;
  }

  /** Starts (or restarts) the prologue flight from the approach checkpoint. */
  start(state: GameState, save: SaveManager, options: PrologueStartOptions = {}): void {
    this.save = save;
    this.active = true;
    this.respawnTimerSec = 0;
    this.fireLatch = false;
    this.bombLatch = false;
    this.prevReset = false;
    this.lastRadioSerial = 0;
    this.lastFlakDestroyed = 0;
    this.lastTrucksDestroyed = 0;
    this.lastHangarDestroyed = false;
    this.blastStartPending = false;
    this.oilStrikePending = false;
    this.oilStrikeFired = false;
    this.destroyedIds = new Set<string>();
    this.rng = createRng(state.mission.rngSeed ^ 0x1951);
    resetPrologueFlowState(this.flow);
    resetPrologueCombatState(this.combat);
    setChapter(state, MISSION_ID_PROLOGUE);

    this.approachScore = state.mission.score;
    const snapshot = options.snapshot ?? null;
    if (snapshot) restoreObjectives(state, snapshot.objectives);

    this.spawnAtApproach(state.player);
    snapshotPlayerPrevious(state.player);

    const m = state.mission;
    m.checkpointId = 'prologue_approach';
    m.checkpointLabel = 'Aproximação — Suzzara';
    m.paused = false;
    m.outOfBounds = false;
    m.outOfBoundsCountdownSec = 0;

    this.applyState(state, 'APPROACH');
    const banner = PROLOGUE_BANNERS.APPROACH;
    showPrologueBanner(this.flow, banner.title, banner.text);
    this.flushRadioEvent();

    if (m.campaignStarted && options.writeSave !== false && !snapshot) {
      saveCheckpoint(state, save, 'prologue_approach', null);
    }
  }

  private flushRadioEvent(): void {
    if (this.flow.radioSerial > this.lastRadioSerial) {
      this.lastRadioSerial = this.flow.radioSerial;
      this.emit({ type: 'radio', id: this.flow.radio?.id ?? '', serial: this.flow.radioSerial });
    }
  }

  private applyDamage(state: GameState, amount: number): void {
    const player = state.player;
    if (player.isDead || state.mission.invincible || !(amount > 0)) return;
    player.health = Math.max(0, player.health - amount);
    if (player.health <= 0) this.crashPlayer(state);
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
    clearPrologueProjectiles(this.combat);
    clearPrologueRadio(this.flow);
    this.emit({ type: 'player_crash' });
    this.emit({ type: 'radio_stop' });
    checkpointDeath(state);
    if (m.campaignStarted && this.save) persistDeathState(state, this.save);
    this.respawnTimerSec = PROLOGUE_CONFIG.respawnDelaySec;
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
    // Death/retry in the prologue always returns to the prologue approach checkpoint.
    const snapshot = m.campaignStarted ? this.save?.loadSave(true) ?? null : null;
    resetPrologueCombatState(this.combat);
    resetPrologueFlowState(this.flow);
    this.destroyedIds = new Set<string>();
    this.lastFlakDestroyed = 0;
    this.lastTrucksDestroyed = 0;
    this.lastHangarDestroyed = false;
    this.lastRadioSerial = this.flow.radioSerial;
    if (snapshot && snapshot.mission_id === MISSION_ID_PROLOGUE && snapshot.checkpoint_id === 'prologue_approach') {
      restoreObjectives(state, snapshot.objectives);
    }
    this.spawnAtApproach(state.player);
    snapshotPlayerPrevious(state.player);
    this.applyState(state, 'APPROACH');
    const banner = PROLOGUE_BANNERS.APPROACH;
    showPrologueBanner(this.flow, 'CHECKPOINT', banner.text);
    setChapter(state, MISSION_ID_PROLOGUE);
    m.checkpointId = 'prologue_approach';
    m.checkpointLabel = 'Aproximação — Suzzara';
  }

  /** Pause-menu restart: back to approach with no death count and no save write. */
  restartApproach(state: GameState): void {
    if (state.player.isDead) return;
    this.respawnTimerSec = 0;
    this.suppressHeldInput();
    resetPrologueCombatState(this.combat);
    resetPrologueFlowState(this.flow);
    this.destroyedIds = new Set<string>();
    this.lastFlakDestroyed = 0;
    this.lastTrucksDestroyed = 0;
    this.lastHangarDestroyed = false;
    this.blastStartPending = false;
    this.oilStrikePending = false;
    this.oilStrikeFired = false;
    this.lastRadioSerial = 0;
    this.spawnAtApproach(state.player);
    snapshotPlayerPrevious(state.player);
    this.applyState(state, 'APPROACH');
    const banner = PROLOGUE_BANNERS.APPROACH;
    showPrologueBanner(this.flow, 'CHECKPOINT', banner.text);
    initObjectives(state);
    this.restoreApproachScore(state);
    this.flushRadioEvent();
  }

  restoreApproachScore(state: GameState): void {
    state.mission.score = this.approachScore;
  }

  private recordDestroyed(combat: PrologueCombatState, state: GameState): void {
    for (const flak of combat.flaks) {
      if (flak.destroyed && !this.destroyedIds.has(flak.id)) {
        this.destroyedIds.add(flak.id);
      }
    }
    for (const truck of combat.trucks) {
      if (truck.destroyed && !this.destroyedIds.has(truck.id)) {
        this.destroyedIds.add(truck.id);
      }
    }
    if (combat.hangar.destroyed) this.destroyedIds.add(combat.hangar.id);
    const flakCount = countPrologueFlaksDestroyed(combat);
    while (this.lastFlakDestroyed < flakCount) {
      this.lastFlakDestroyed += 1;
      reportObjective(state, 'prologue_flak');
    }
    const truckCount = countPrologueTrucksDestroyed(combat);
    while (this.lastTrucksDestroyed < truckCount) {
      this.lastTrucksDestroyed += 1;
      reportObjective(state, 'prologue_trucks');
    }
    if (combat.hangar.destroyed && !this.lastHangarDestroyed) {
      this.lastHangarDestroyed = true;
      reportObjective(state, 'prologue_hangar');
    }
  }

  private drainCombatEvents(combat: PrologueCombatState, state: GameState): void {
    const playerPos = state.player.pos;
    for (const ev of combat.events) {
      if (ev.type === 'volley') this.emit({ type: 'volley' });
      else if (ev.type === 'bomb_drop') this.emit({ type: 'bomb_drop' });
      else if (ev.type === 'flak_shot') {
        const distance = Math.hypot(ev.pos.x - playerPos.x, ev.pos.y - playerPos.y, ev.pos.z - playerPos.z);
        this.emit({ type: 'enemy_fire', pos: ev.pos, distance });
      } else if (ev.type === 'explosion') {
        const distance = Math.hypot(ev.pos.x - playerPos.x, ev.pos.y - playerPos.y, ev.pos.z - playerPos.z);
        this.emit({ type: 'explosion', kind: ev.kind, distance, pos: ev.pos });
      }
    }
    combat.events.length = 0;
  }

  step(state: GameState, input: FlightInput, dt: number): void {
    if (!this.active) return;
    const player = state.player;
    const m = state.mission;
    if (m.paused) return;

    snapshotPlayerPrevious(player);

    if (player.isDead) {
      this.prevReset = input.reset;
      if (this.respawnTimerSec > 0) {
        this.respawnTimerSec = Math.max(0, this.respawnTimerSec - dt);
        if (this.respawnTimerSec <= 0) this.finishDeathRespawn(state);
      }
      return;
    }

    if (this.flow.phase === 'FLASHBACK_LIFE' || this.flow.phase === 'DONE') {
      return;
    }

    if (this.flow.phase === 'BLAST') {
      // Scripted forward trajectory: control inputs ignored while the canopy goes dark.
      const scripted: FlightInput = {
        pitch: clamp(-player.rotationDeg.x * 0.06, -0.5, 0.5),
        roll: clamp(-player.rotationDeg.z * 0.08, -0.6, 0.6),
        yaw: 0,
        throttleDelta: 0,
        fire: false,
        bomb: false,
        lookYaw: 0,
        reset: false,
      };
      stepPlayerFlight(player, scripted, dt, {
        groundY: STEP_GROUND_Y,
        groundHeightAt: prologueGroundHeight,
        invincible: true,
        assist: false,
      });
      const result = stepPrologueFlow(
        this.flow,
        {
          playerX: player.pos.x,
          playerZ: player.pos.z,
          flakDestroyed: countPrologueFlaksDestroyed(this.combat),
          trucksDestroyed: countPrologueTrucksDestroyed(this.combat),
          hangarDestroyed: this.combat.hangar.destroyed,
          playerDead: false,
        },
        dt,
      );
      if (
        !this.oilStrikeFired &&
        this.flow.phase === 'BLAST' &&
        !this.flow.radio
      ) {
        this.oilStrikeFired = true;
        this.oilStrikePending = true;
      }
      if (result.transition === 'FLASHBACK_LIFE') {
        this.applyState(state, 'FLASHBACK_LIFE');
        this.oilStrikePending = false;
        this.oilStrikeFired = false;
        this.emit({ type: 'radio_stop' });
      }
      return;
    }

    if (this.respawnTimerSec > 0) {
      this.respawnTimerSec = Math.max(0, this.respawnTimerSec - dt);
      if (this.respawnTimerSec <= 0) this.finishDeathRespawn(state);
      return;
    }

    const resetPressed = input.reset && !this.prevReset;
    this.prevReset = input.reset;
    if (resetPressed) this.restartApproach(state);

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
      groundHeightAt: prologueGroundHeight,
      invincible: m.invincible,
      assist: m.touchAssist,
    });
    if (result.crashed) {
      this.crashPlayer(state);
      return;
    }

    stepPrologueCombat(
      state,
      this.combat,
      effectiveInput,
      dt,
      this.rng,
      { onPlayerDamage: (amount) => this.applyDamage(state, amount) },
      m.touchAssist,
      this.flow.phase,
    );
    if (player.isDead) {
      this.drainCombatEvents(this.combat, state);
      return;
    }
    this.recordDestroyed(this.combat, state);
    this.drainCombatEvents(this.combat, state);

    const flowResult = stepPrologueFlow(
      this.flow,
      {
        playerX: player.pos.x,
        playerZ: player.pos.z,
        flakDestroyed: countPrologueFlaksDestroyed(this.combat),
        trucksDestroyed: countPrologueTrucksDestroyed(this.combat),
        hangarDestroyed: this.combat.hangar.destroyed,
        playerDead: false,
      },
      dt,
    );
    if (flowResult.transition) {
      if (flowResult.transition === 'SUPPRESS_FLAK') reportObjective(state, 'prologue_approach');
      if (flowResult.transition === 'HANGAR_ATTACK') this.combat.notice = null;
      if (flowResult.transition === 'BLAST') {
        clearPrologueProjectiles(this.combat);
        this.fireLatch = false;
        this.bombLatch = false;
        this.blastPlayer = structuredClone(player);
        this.startBlastEffects();
      }
      this.applyState(state, this.flow.phase);
    }
    this.flushRadioEvent();
  }

  /** Called by UI when the flashback finishes naturally or is skipped. Saves the chapter boundary once. */
  completeFlashback(state: GameState): boolean {
    if (!this.isFlashbackActive()) return false;
    completePrologueFlashback(this.flow);
    this.active = false;
    this.fireLatch = false;
    this.bombLatch = false;
    this.blastStartPending = false;
    this.oilStrikePending = false;
    this.oilStrikeFired = false;
    this.applyState(state, 'DONE');
    const m = state.mission;
    m.checkpointId = 'suffolk_briefing';
    m.checkpointLabel = 'Briefing — Suffolk Field';
    m.paused = false;
    if (m.campaignStarted && this.save) {
      const ok = persistChapterBoundary(state, this.save, MISSION_ID_SUFFOLK, 'suffolk_briefing');
      if (!ok) setChapter(state, MISSION_ID_SUFFOLK);
      refreshSaveRuntime(state, this.save);
    } else {
      setChapter(state, MISSION_ID_SUFFOLK);
    }
    m.screen = 'briefing';
    return true;
  }
}
