import { waitingForSpeech } from '../audio/radioQueue.ts';
import { SEGUNDA_RADIO, type SegundaRadioCue, type SegundaRadioKey } from '../audio/segundaAudio.ts';
import { WEAPONS_CONFIG } from '../combat/config.ts';
import { SEGUNDA_DEFENSE, SegundaDefenses, type SegundaDefenseId } from '../combat/segundaDefense.ts';
import { SegundaFormation } from '../combat/segundaFormation.ts';
import { SEGUNDA_RAIL, segundaCanalX } from '../combat/segundaRail.ts';
import {
  SEGUNDA_TRAIN,
  SEGUNDA_WEST_TRAIN,
  segundaCarHitCenter,
  sweepSegundaTrain,
  type SegundaCar,
  type SegundaTrainId,
} from '../combat/segundaTrain.ts';
import {
  advanceBullets,
  createBulletPool,
  defaultConvergencePoint,
  selectGunAim,
  playerForward,
  playerGunMuzzles,
  resetBulletPool,
  spawnPlayerVolley,
  type AimCandidate,
  type GunAim,
} from '../combat/weapons.ts';
import type { FlightInput } from '../core/input.ts';
import { addVec3, DEG_TO_RAD, lerp, RAD_TO_DEG, wrapDegrees } from '../core/math.ts';
import { createRng } from '../core/rng.ts';
import { snapshotPlayerPrevious, type GameState, type PlayerState, type Vec3 } from '../core/state.ts';
import { FLIGHT_CONFIG, hudSpeedMph } from '../flight/config.ts';
import { stepPlayerFlight, type FlightStepResult } from '../flight/flightModel.ts';
import { usableRounds } from '../combat/ordnance.ts';
import type { SegundaRetry } from '../save/saveSchema.ts';
import { MISSION_ID_SEGUNDA } from './catalog.ts';
import { alignedWithRunway, runwayReturnTask, stepRunwayReturn, type RunwayReturnPhase } from './runwayReturn.ts';
import { PISA_BASE, PISA_CIRCUIT, PISA_CLIMB_AGL, PISA_FINAL, PISA_RUNWAY, PISA_TAKEOFF, PISA_TOWER_Z } from './segundaRunway.ts';

export const SEGUNDA_CONFIG = {
  id: MISSION_ID_SEGUNDA,
  approach: { pos: { x: -125, y: 100, z: 1130 }, speed: 60, throttle: 0.86 },
  searchPos: { x: 115, y: 100, z: 1130 },
  retryPos: { x: -125, y: 100, z: 110 },
  crossingBypass: { southMargin: 400, turnBefore: 250 },
  exit: { x: 1250, z: -250, halfWidth: 450, minAgl: 75, recoveryDistance: 250 },
} as const;

export const SEGUNDA_COPY = {
  search: 'Siga a ferrovia',
  searchWest: 'Cruze o canal a oeste',
  searchNear: 'Mantenha a carga à vista',
  reacquire: 'Procure a fumaça de novo',
  intercept: 'Pare a locomotiva',
  recover: 'Volte pela curva',
  departure: 'Saia a leste a 75 m ou mais',
  escaped: 'O trem escapou.',
  empty: 'Munição insuficiente para parar os trens. Volte ao último checkpoint.',
} as const;

const TRAIN = SEGUNDA_TRAIN;
const GUNS = WEAPONS_CONFIG;
const GROUND_Y = SEGUNDA_RAIL.groundY;
export const SEGUNDA_LOOK_SEC = 0.65;
const MAX_LOOK_GAP_SEC = 0.1;
const LOSS_DELAY_SEC = 0.2;
const LOSS_HOLD_SEC = 1;
const SEARCH_HINT_SEC = 10;
const SEARCH_HINT_TAIL_SEC = 0.4;
const SEARCH_SECTORS = {
  opening: { x: -350, z: 100, halfWidth: 650, halfLength: 1150 },
  west: { x: -2800, z: -650, halfWidth: 600, halfLength: 850 },
} as const;
const WEST_RECOVERY_DEAD_BAND = Math.sin(2.5 * DEG_TO_RAD);

type SegundaResult = 'complete' | 'escaped' | 'empty' | 'crashed';
const PISA_RETURN = {
  runway: PISA_RUNWAY,
  endZ: PISA_RUNWAY.center.z + PISA_RUNWAY.length / 2,
  circuit: PISA_CIRCUIT,
};

type PisaPhase = 'takeoff' | 'climb' | 'memory' | 'inbound' | RunwayReturnPhase;
type SegundaPhase = 'search' | 'intercept' | 'braking' | 'departure' | PisaPhase | SegundaResult;
export type SegundaEntry = 'takeoff' | 'rail' | 'search' | 'final';
export type SegundaLossCause = 'ground' | 'flak' | 'other';

type SegundaEvent =
  | { type: 'formation'; cue: 'joined' | 'break' | 'rejoined' }
  | { type: 'volley' | 'crossing_fire' }
  | { type: 'flak_fire'; source: SegundaDefenseId; pos: Vec3 }
  | { type: 'engine_strike' | 'wagon_spark'; trainId: SegundaTrainId; carId: SegundaCar['id']; pos: Vec3 };

function spawnTrain(id: SegundaTrainId, identified = false) {
  const route = id === 'west' ? SEGUNDA_WEST_TRAIN : TRAIN;
  const startS: number = route.startS;
  const escapeS: number = route.escapeS;
  const engineHealth: number = TRAIN.engineHealth;
  const departed = id === 'opening';
  const speed: number = departed ? TRAIN.cruiseSpeed : 0;
  return {
    id,
    identified,
    searchHoldS: route.searchHoldS,
    escapeS,
    headS: startS,
    prevHeadS: startS,
    speed: speed,
    prevSpeed: speed,
    engineHealth: engineHealth,
    restTimeSec: 0,
    departed,
  };
}

type Train = ReturnType<typeof spawnTrain>;
type TrainContact = NonNullable<ReturnType<typeof sweepSegundaTrain>> & { train: Train };

export function stopped(train: SegundaRetry['opening']): boolean {
  return train.engineHealth === 0 && train.speed === 0 && train.restTimeSec >= TRAIN.restBeforeClearanceSec;
}

function captureTrain(train: Train): SegundaRetry['opening'] {
  const pose = train.engineHealth === 0 ? train : spawnTrain(train.id);
  const { headS, speed, departed } = pose;
  const { engineHealth } = train;
  const restTimeSec = Math.min(train.restTimeSec, TRAIN.restBeforeClearanceSec);
  return { engineHealth, headS, speed, restTimeSec, departed, identified: train.identified };
}

function restoreTrain(train: Train, saved: SegundaRetry['opening']): void {
  train.identified = saved.identified ?? true;
  train.engineHealth = saved.engineHealth;
  if (saved.engineHealth > 0) return;
  Object.assign(train, saved, { prevHeadS: saved.headS, prevSpeed: saved.speed });
}

function compressionAt(train: Train, speed: number): number {
  return train.engineHealth === 0 && train.departed ? 1 - speed / TRAIN.cruiseSpeed : 0;
}

function crossesExit(player: PlayerState): boolean {
  const { x, z, minAgl, halfWidth } = SEGUNDA_CONFIG.exit;
  const from = player.prevPos;
  const to = player.pos;
  if (from.x >= x || to.x < x) return false;
  const t = (x - from.x) / (to.x - from.x);
  return Math.abs(lerp(from.z, to.z, t) - z) <= halfWidth &&
    lerp(from.y, to.y, t) - GROUND_Y - FLIGHT_CONFIG.wheelHeight >= minAgl;
}

export class SegundaSession {
  readonly formation = new SegundaFormation();
  atPisa = false;
  phase: SegundaPhase = 'intercept';
  fatalImpact: { cause: SegundaLossCause; pos: Vec3; velocity: Vec3 } | null = null;
  train = spawnTrain('opening');
  westTrain = spawnTrain('west');
  defenses?: SegundaDefenses;
  readonly bullets = createBulletPool(GUNS.bulletPoolSize);
  readonly events: SegundaEvent[] = [];
  radio: SegundaRadioCue | null = null;
  private readonly pendingRadio = new Set<SegundaRadioKey>();
  private confirmedStops = 0;
  private interrupted: SegundaRadioCue | null = null;
  stopDetailSec = 0;
  private crossingCalled = false;
  gunAim: GunAim | null = null;
  hitMarkerSec = 0;
  private rng = createRng(19441210);
  private fireCooldownSec = 0;
  private fireArmed = false;
  private returnWest = false;
  private westRecovering = false;
  revision = 0;
  private escortRollSec = -1;
  private memoryReady = false;
  private joinedCalled = false;
  private circuitLeg = 0;
  private finalCallPending = false;
  private memorySeen = false;
  private previousLookSec: number | null = null;
  private lookSec = 0;
  private searchSec = 0;
  private lossPendingSec = 0;
  private pendingFromLoss = false;
  private lostLookSec = 0;
  private failedLook = false;

  get brakingTrain(): SegundaTrainId | null {
    if (this.train.engineHealth === 0 && !stopped(this.train)) return 'opening';
    if (this.westTrain.engineHealth === 0 && !stopped(this.westTrain)) return 'west';
    return null;
  }

  get searchTarget(): SegundaTrainId | null {
    if (this.phase !== 'search' || this.atPisa || !this.defenses) return null;
    return stopped(this.train) ? 'west' : 'opening';
  }

  private searchApproach(player: PlayerState): number {
    const target = this.searchTarget;
    if (!target) return 0;
    const sector = SEARCH_SECTORS[target];
    const forward = playerForward(player);
    return (sector.x - player.pos.x) * forward.x + (sector.z - player.pos.z) * forward.z;
  }

  getSearchCue(player: PlayerState): { label: string; detail: string } | null {
    const target = this.searchTarget;
    if (!target) return null;
    if (this.lostLookSec > 0 || (this.lossPendingSec > 0 && this.pendingFromLoss)) {
      return { label: 'Perdeu de vista', detail: 'Procure a fumaça' };
    }
    if (this.previousLookSec !== null || this.lossPendingSec > 0) {
      return { label: 'Carga à vista', detail: 'Mantenha o olhar' };
    }
    const sector = SEARCH_SECTORS[target];
    const dx = sector.x - player.pos.x;
    const dz = sector.z - player.pos.z;
    if (Math.abs(dz) <= sector.halfLength) {
      if (target === 'west' && player.pos.x >= segundaCanalX(player.pos.z)) {
        return { label: SEGUNDA_COPY.searchWest, detail: '' };
      }
      if (Math.abs(dx) <= sector.halfWidth) {
        if (this.failedLook) return { label: SEGUNDA_COPY.reacquire, detail: '' };
        const label = target === 'opening' && player.pos.z > SEGUNDA_CONFIG.searchPos.z / 2
          ? SEGUNDA_COPY.search : SEGUNDA_COPY.searchNear;
        return { label, detail: '' };
      }
    }
    const bearing = (Math.round(Math.atan2(dx, -dz) * RAD_TO_DEG) + 360) % 360;
    const closing = this.searchApproach(player) > 0;
    const label = closing ? 'Siga até o setor' : 'Volte ao setor';
    return { label, detail: `Rumo ${String(bearing).padStart(3, '0')}°` };
  }

  clearLook(): void {
    this.lossPendingSec = this.lostLookSec = 0;
    this.failedLook = false;
    this.previousLookSec = null;
    this.lookSec = 0;
  }

  observeCargo(id: SegundaTrainId, visible: boolean, simSec: number): void {
    if (id !== this.searchTarget) {
      this.clearLook();
      return;
    }
    if (!visible) {
      if (this.previousLookSec !== null) {
        this.pendingFromLoss = this.lostLookSec > 0;
        this.lossPendingSec = LOSS_DELAY_SEC;
      }
      this.previousLookSec = null;
      this.lookSec = 0;
      return;
    }
    const elapsed = this.previousLookSec === null ? 0 : simSec - this.previousLookSec;
    this.lossPendingSec = 0;
    this.previousLookSec = simSec;
    this.lookSec = elapsed >= 0 && elapsed <= MAX_LOOK_GAP_SEC + 1e-9 ? this.lookSec + elapsed : 0;
    if (this.lookSec + 1e-9 < SEGUNDA_LOOK_SEC) return;

    const train = id === 'west' ? this.westTrain : this.train;
    const route = id === 'west' ? SEGUNDA_WEST_TRAIN : TRAIN;
    train.identified = true;
    train.escapeS = train.headS + route.escapeS - route.startS;
    train.speed = TRAIN.cruiseSpeed;
    const hint = this.radio?.key === 'search_hint' && this.radio.remainingSec <= SEARCH_HINT_TAIL_SEC
      ? this.radio : null;
    const activeCall = this.radio?.key === 'joined'
      ? this.radio : null;
    this.clearCombat();
    this.radio = activeCall ?? hint;
    this.phase = 'intercept';
    this.pendingRadio.add(id === 'west' ? 'spot_west' : 'spot_opening');
  }

  constructor(private readonly onOutboundMemory?: (resume: (joinedCalled?: boolean) => void) => void) {}

  get requiredStops(): number {
    return Number(stopped(this.train)) + Number(stopped(this.westTrain));
  }

  get isRailFlight(): boolean {
    return !this.atPisa && (this.phase === 'search' || this.phase === 'intercept' ||
      this.phase === 'braking' || this.phase === 'departure');
  }

  get breakingEast(): boolean {
    return this.train.engineHealth === 0 && this.westTrain.engineHealth === 0 && this.requiredStops < 2;
  }

  get fireAvailable(): boolean {
    return this.isRailFlight && this.phase !== 'search';
  }

  needsPullUp(player: PlayerState): boolean {
    return (!player.isDead && !player.isOnGround && player.speed < FLIGHT_CONFIG.liftFullSpeed - 6) ||
      (this.phase === 'departure' && !this.returnWest && player.altitudeAgl < SEGUNDA_CONFIG.exit.minAgl);
  }

  clearRadio(): void {
    this.radio = null;
    this.pendingRadio.clear();
    this.interrupted = null;
  }

  get keepWestRecoveryPrompt(): boolean {
    return this.westRecovering;
  }

  getTrainRenderSample(alpha: number, trainId: SegundaTrainId = 'opening') {
    const t = Math.max(0, Math.min(1, alpha));
    const train = trainId === 'west' ? this.westTrain : this.train;
    const { prevHeadS, headS, prevSpeed, speed } = train;
    const renderSpeed = lerp(prevSpeed, speed, t);
    return { headS: lerp(prevHeadS, headS, t), speed: renderSpeed, compression: compressionAt(train, renderSpeed) };
  }

  getTrainAudioSample(alpha: number, id: SegundaTrainId) {
    const train = id === 'west' ? this.westTrain : this.train;
    const { headS, speed, compression } = this.getTrainRenderSample(alpha, id);
    return {
      pos: segundaCarHitCenter(TRAIN.cars[0], headS, compression, id),
      speed,
      powered: train.engineHealth > 0,
      braking: train.engineHealth === 0 || train.speed < train.prevSpeed,
    };
  }

  getPisaTask(player: PlayerState): string | null {
    if (this.phase === 'takeoff') {
      if (player.throttle < 0.85) return 'Aumente a potência e mantenha o rumo';
      return player.speed < FLIGHT_CONFIG.takeoffRotateSpeed ? 'Mantenha o rumo na pista' : 'Puxe para decolar';
    }
    if (this.phase === 'climb') return player.altitudeAgl < PISA_CLIMB_AGL
      ? 'Suba em frente até 80 m' : 'Nivele e mantenha a formação';
    if (this.phase === 'inbound') {
      if (this.needsPullUp(player)) return 'Puxe para cima';
      if (player.pos.z < PISA_RETURN.endZ || player.pos.x > PISA_BASE.x + 200) return 'Volte ao sul da pista';
      if (player.pos.x < PISA_BASE.x - 850) {
        const offset = Math.round(player.pos.z - PISA_TOWER_Z);
        const direction = offset < 0 ? 'à direita' : offset > 0 ? 'à esquerda' : 'à frente';
        return `Siga a leste. Torre vermelha ${direction}`;
      }
      if (player.pos.x < PISA_BASE.x - 200 && player.altitudeAgl > 75) return 'Pista à esquerda. Desça até 65 m';
      if (player.pos.x < PISA_BASE.x - 200) return Math.round(hudSpeedMph(player.speed)) > 300
        ? 'Reduza para 300 MPH' : 'Mantenha cerca de 300 MPH';
      return 'Vire à esquerda e alinhe';
    }
    if (this.phase === 'final' || this.phase === 'go_around' || this.phase === 'rollout') {
      return runwayReturnTask(PISA_RUNWAY, { phase: this.phase, circuitLeg: this.circuitLeg }, player);
    }
    return null;
  }

  getGuidance(player: PlayerState) {
    if (this.phase === 'climb' && player.altitudeAgl >= PISA_CLIMB_AGL) return null;
    if (this.phase === 'takeoff' || this.phase === 'climb') {
      const { center, length } = PISA_RUNWAY;
      return { kind: 'pisa_runway' as const, pos: { x: center.x, y: PISA_CLIMB_AGL, z: center.z - length } };
    }
    if (this.phase === 'inbound') {
      const turn = Math.abs(player.pos.x - PISA_BASE.x) <= 200 && player.pos.z >= PISA_RETURN.endZ;
      return { kind: 'pisa_runway' as const, pos: turn ? PISA_RUNWAY.center : PISA_BASE };
    }
    if (this.phase === 'go_around') {
      return { kind: 'pisa_runway' as const, pos: PISA_CIRCUIT[this.circuitLeg]! };
    }
    if (this.phase === 'final') return { kind: 'pisa_runway' as const, pos: PISA_RUNWAY.center };
    if (this.phase === 'departure' || this.breakingEast) {
      const { x, z, minAgl, recoveryDistance } = SEGUNDA_CONFIG.exit;
      if (this.returnWest) {
        return { kind: 'regain_exit' as const, pos: { x: x - recoveryDistance, y: GROUND_Y + minAgl + 25, z } };
      }
      const { base, range } = SEGUNDA_DEFENSE.crossing;
      const { southMargin, turnBefore } = SEGUNDA_CONFIG.crossingBypass;
      const detour = !!this.defenses && !this.defenses.crossing.disabled && player.pos.x < base.x - turnBefore;
      const y = GROUND_Y + FLIGHT_CONFIG.wheelHeight + minAgl + 25;
      const pos = detour ? { x: base.x, y, z: base.z + range + southMargin } : { x, y, z };
      return { kind: 'departure', pos, detour } as const;
    }
    if (this.phase !== 'intercept' && this.phase !== 'braking') return null;
    const train = stopped(this.train) ? this.westTrain : this.train;
    const pos = segundaCarHitCenter(TRAIN.cars[0], train.headS, 0, train.id);
    if (train.engineHealth === 0) return { kind: 'braking', trainId: train.id, pos } as const;
    const forward = playerForward(player);
    const dx = pos.x - player.pos.x;
    const dz = pos.z - player.pos.z;
    const along = forward.x * dx + forward.z * dz;
    const behind = along < 0;
    const westRecovery = train.id === 'west' && (behind || (this.westRecovering &&
      along < WEST_RECOVERY_DEAD_BAND * Math.hypot(dx, dz) * Math.hypot(forward.x, forward.z)));
    return { kind: behind ? 'recover' as const : 'intercept' as const, trainId: train.id, pos, westRecovery };
  }

  hasEnoughAmmo(ammo: number): boolean {
    const hits = (hp: number) => Math.ceil(hp / GUNS.bulletDamage);
    const opening = hits(this.train.engineHealth);
    const west = hits(this.westTrain.engineHealth);
    // Search clears projectiles before the second engine becomes vulnerable.
    const volley = GUNS.gunMounts.length;
    const required = this.westTrain.identified ? opening + west : Math.ceil(opening / volley) * volley + west;
    return usableRounds(ammo) >= required;
  }

  captureRetry(ammo?: number): SegundaRetry {
    return {
      ...(ammo === undefined ? {} : { ammo }),
      opening: captureTrain(this.train),
      west: captureTrain(this.westTrain),
      wagonDisabled: this.defenses?.wagon.disabled === true,
      crossingDisabled: this.defenses?.crossing.disabled === true,
    };
  }

  start(state: GameState, defensesReady = false, retry: SegundaRetry | null = null, entry: SegundaEntry = 'rail',
    freshSortie = false): void {
    this.defenses = defensesReady ? new SegundaDefenses() : undefined;
    this.revision += 1;
    this.atPisa = entry !== 'rail' && entry !== 'search';
    this.phase = entry === 'search' ? 'search' : entry === 'rail' ? 'intercept' : entry;
    if (freshSortie) this.memorySeen = false;
    this.searchSec = 0;
    this.clearLook();
    this.escortRollSec = -1;
    this.memoryReady = false;
    this.joinedCalled = false;
    this.circuitLeg = 0;
    this.finalCallPending = false;
    this.fatalImpact = null;
    this.returnWest = false;
    this.westRecovering = false;
    this.train = spawnTrain('opening', entry === 'rail' || !this.defenses);
    this.westTrain = spawnTrain('west', entry === 'rail' || !this.defenses);
    if (retry) {
      restoreTrain(this.train, retry.opening);
      restoreTrain(this.westTrain, retry.west);
      if (retry.wagonDisabled) this.defenses?.damage('wagon', SEGUNDA_DEFENSE.health);
      if (retry.crossingDisabled) this.defenses?.damage('crossing', SEGUNDA_DEFENSE.health);
    }
    this.confirmedStops = this.requiredStops;
    this.stopDetailSec = 0;
    this.gunAim = null;
    this.hitMarkerSec = 0;
    this.events.length = 0;
    this.clearRadio();
    this.crossingCalled = false;
    this.rng = createRng(state.mission.rngSeed ^ 19441210);
    this.fireCooldownSec = 0;
    this.suppressHeldInput();
    resetBulletPool(this.bullets);

    state.player.health = state.player.maxHealth;
    state.player.ammo = retry?.ammo ?? state.player.maxAmmo;
    state.player.isDead = false;
    state.player.propAngle = 0;
    state.player.lookYawDeg = 0;
    if (entry === 'takeoff') {
      this.placePlayer(state.player, PISA_TAKEOFF, true);
      this.formation.stagePisa(false);
      this.call('runway');
    } else if (entry === 'final') {
      this.placePlayer(state.player, PISA_FINAL);
      this.formation.stagePisa(true);
      this.finalCallPending = true;
    } else {
      this.phase = this.railPhase();
      this.placePlayer(state.player, this.railSpawn());
      this.formation.reset(state, this.requiredStops);
    }
  }

  private railPhase(): 'departure' | 'search' | 'intercept' | 'braking' {
    if (this.requiredStops === 2) return 'departure';
    const target = stopped(this.train) ? this.westTrain : this.train;
    if (!target.identified) return 'search';
    return target.engineHealth === 0 ? 'braking' : 'intercept';
  }

  private railSpawn() {
    const { approach, searchPos, retryPos } = SEGUNDA_CONFIG;
    const pos = stopped(this.train) ? retryPos : this.train.identified ? approach.pos : searchPos;
    return { ...approach, pitch: 0, pos };
  }

  private placePlayer(player: PlayerState, spawn: typeof PISA_FINAL, isOnGround = false): void {
    const { pos, speed, throttle, pitch } = spawn;
    const pitchRad = pitch * DEG_TO_RAD;
    Object.assign(player, {
      pos: { ...pos },
      rotationDeg: { x: pitch, y: PISA_RUNWAY.headingDeg, z: 0 },
      velocity: { x: 0, y: Math.sin(pitchRad) * speed, z: -Math.cos(pitchRad) * speed },
      speed,
      throttle,
      altitudeY: pos.y,
      altitudeAgl: pos.y - (this.atPisa ? PISA_RUNWAY.center.y : GROUND_Y) - FLIGHT_CONFIG.wheelHeight,
      isOnGround,
      takeoffMode: isOnGround,
      crashGraceTimer: 0,
      pitchRate: 0,
      rollRate: 0,
      lookYawDeg: 0,
    });
    snapshotPlayerPrevious(player);
  }

  private enterRail(state: GameState): void {
    this.revision += 1;
    this.clearCombat();
    this.atPisa = false;
    this.phase = this.railPhase();
    this.placePlayer(state.player, this.railSpawn());
    this.formation.reset(state, this.requiredStops, this.joinedCalled);
  }

  suppressHeldInput(): void {
    this.fireArmed = false;
    this.gunAim = null;
    this.clearLook();
  }

  crash(state: GameState, cause: SegundaLossCause, pos = state.player.pos): void {
    if (this.fatalImpact) return;
    const { player } = state;
    this.fatalImpact = { cause, pos: { ...pos }, velocity: { ...player.velocity } };
    player.isDead = true;
    player.health = 0;
    player.velocity = { x: 0, y: 0, z: 0 };
    this.finish('crashed');
  }

  step(state: GameState, input: FlightInput, dt: number): void {
    this.events.length = 0;
    const { player, mission } = state;
    if (mission.paused) {
      this.suppressHeldInput();
      return;
    }
    if (this.phase === 'memory') {
      if (this.memoryReady) this.enterRail(state);
      return;
    }
    if (!this.atPisa && this.phase !== 'search' && this.phase !== 'intercept' && this.phase !== 'braking' && this.phase !== 'departure') return;
    if (this.phase === 'complete' || this.phase === 'crashed') return;
    const groundY = this.atPisa ? PISA_RUNWAY.center.y : GROUND_Y;
    snapshotPlayerPrevious(player);
    const effectiveInput = mission.invertPitch ? { ...input, pitch: -input.pitch } : input;
    const flight = stepPlayerFlight(player, effectiveInput, dt, {
      groundY,
      runway: this.atPisa && this.phase !== 'climb' && this.phase !== 'inbound' ? PISA_RUNWAY : undefined,
      invincible: mission.invincible,
      assist: mission.touchAssist,
    });

    if (flight.crashed) {
      this.crash(state, 'ground', { ...player.pos, y: groundY });
      return;
    }
    if (player.isDead) {
      this.crash(state, 'other');
      return;
    }

    if (this.atPisa) {
      this.stepPisa(state, flight, dt);
      return;
    }

    const departing = this.phase === 'departure';
    const westMayDepart = stopped(this.train);
    this.moveTrain(this.train, dt, true);
    this.moveTrain(this.westTrain, dt, westMayDepart);
    if (this.phase !== 'search') this.stepGuns(player, effectiveInput.fire, dt);
    const fatalHit = this.westTrain.identified ? this.defenses?.step(player, dt, this.westTrain.headS,
      compressionAt(this.westTrain, this.westTrain.speed), this.requiredStops === 2,
      (from, to, source, swept) => this.defenseObstruction(from, to, source, swept), mission.invincible,
      (source, pos) => this.events.push({ type: 'flak_fire', source, pos })) : null;
    if (fatalHit) {
      this.crash(state, 'flak', fatalHit);
      return;
    }

    if (this.hasEscaped(this.train) || this.hasEscaped(this.westTrain)) {
      this.finish('escaped');
    } else if (departing) {
      if (!player.isOnGround && crossesExit(player)) {
        const finishingCall = this.radio?.key === 'rejoined' ? this.radio : null;
        this.atPisa = true;
        this.phase = 'inbound';
        this.clearCombat();
        if (finishingCall) this.radio = finishingCall;
        else this.call('clearance');
        this.formation.stepPisa(0, dt, true);
      }
    } else if (this.requiredStops === 2) {
      this.phase = 'departure';
    } else if (!this.hasEnoughAmmo(player.ammo) &&
        !this.bullets.items.some(bullet => bullet.active) &&
        ![this.train, this.westTrain].some(train => train.engineHealth === 0 && !stopped(train))) {
      this.finish('empty');
    } else {
      const next = this.railPhase();
      if (next === 'search' && this.phase !== 'search') {
        this.clearCombat();
        this.searchSec = 0;
      }
      this.phase = next;
    }
    if (this.phase === 'search') {
      this.lostLookSec = Math.max(0, this.lostLookSec - dt);
      if (this.lossPendingSec > 0) {
        this.lossPendingSec -= dt;
        if (this.lossPendingSec <= 1e-9) {
          this.lossPendingSec = 0;
          this.lostLookSec = LOSS_HOLD_SEC;
          this.failedLook = true;
        }
      }
      if (this.searchSec < SEARCH_HINT_SEC && this.searchSec + dt >= SEARCH_HINT_SEC) {
        this.pendingRadio.add('search_hint');
      }
      this.searchSec += dt;
    }
    if (this.phase === 'search' || this.phase === 'intercept' || this.phase === 'braking' || this.phase === 'departure') {
      const cue = this.formation.step(state, this.requiredStops, dt);
      if (cue) this.events.push({ type: 'formation', cue });
      const crossing = this.defenses?.crossing;
      if (!crossing?.engaged) this.crossingCalled = false;
      else if (crossing.shotAge === 0 && !this.crossingCalled) {
        this.crossingCalled = true;
        this.events.push({ type: 'crossing_fire' });
      }
      this.stepRadio(player, dt);
    }
    const guidance = this.getGuidance(player);
    this.westRecovering = !!guidance && 'westRecovery' in guidance && guidance.westRecovery === true;
    if (this.phase === 'departure') {
      const exit = SEGUNDA_CONFIG.exit;
      if (player.pos.x >= exit.x) this.returnWest = true;
      else if (player.pos.x <= exit.x - exit.recoveryDistance) this.returnWest = false;
    }
  }

  private stepPisa(state: GameState, flight: FlightStepResult, dt: number): void {
    const { player } = state;
    if (this.radio) {
      if (!waitingForSpeech(this.radio, dt)) this.radio.remainingSec -= dt;
      if (this.radio.remainingSec <= 0) {
        if (this.radio.key === 'rejoined') this.call('clearance');
        else this.radio = null;
      }
    }
    if (this.phase === 'takeoff' || this.phase === 'climb') {
      if (this.escortRollSec >= 0 || player.throttle >= 0.35) {
        this.escortRollSec = Math.max(0, this.escortRollSec) + dt;
        this.formation.stepPisa(this.escortRollSec, dt, false);
      }
      if (flight.liftedOff) this.phase = 'climb';
      if (this.phase === 'climb' && player.altitudeAgl >= PISA_CLIMB_AGL &&
          player.speed >= FLIGHT_CONFIG.takeoffClimbSpeed && player.velocity.y >= 0 &&
          player.pos.z < PISA_RUNWAY.center.z - PISA_RUNWAY.length / 2 && this.formation.wingmen.every(w => w.phase === 'FORMATION')) {
        this.clearRadio();
        if (!this.onOutboundMemory || this.memorySeen) {
          this.enterRail(state);
          return;
        }
        this.memorySeen = true;
        this.phase = 'memory';
        const revision = this.revision;
        this.onOutboundMemory((joinedCalled = false) => {
          if (revision !== this.revision || this.phase !== 'memory' || this.memoryReady) return;
          this.joinedCalled = joinedCalled;
          this.memoryReady = true;
        });
      }
      return;
    }

    this.formation.stepPisa(0, dt, true);
    if (this.phase === 'inbound') {
      const { center, headingDeg } = PISA_RUNWAY;
      if (Math.abs(player.pos.x - center.x) <= 120 &&
          player.pos.z >= PISA_RETURN.endZ && player.pos.z <= PISA_BASE.z + 250 &&
          Math.abs(wrapDegrees(player.rotationDeg.y - headingDeg)) <= 25) {
        this.phase = 'final';
        this.finalCallPending = true;
      }
      return;
    }
    const previous = this.phase;
    if (previous !== 'final' && previous !== 'go_around' && previous !== 'rollout') return;
    const progress = { phase: previous, circuitLeg: this.circuitLeg };
    const next = stepRunwayReturn(PISA_RETURN, progress, player, flight);
    this.circuitLeg = progress.circuitLeg;
    if (next === 'complete') {
      this.finish('complete');
      return;
    }
    this.phase = next;
    if (next === 'rollout' && previous !== 'rollout' &&
        this.radio?.key !== 'clearance' && this.radio?.key !== 'final') this.clearRadio();
    if (next === 'go_around' && previous === 'final') this.call('go_around');
    if (next === 'final') {
      if (previous === 'go_around') {
        this.finalCallPending = true;
        this.clearRadio();
      }
      const mph = Math.round(hudSpeedMph(player.speed));
      const aligned = mph >= 290 && mph <= 300 && !player.isOnGround && player.altitudeAgl >= 5 &&
        alignedWithRunway(PISA_RUNWAY, player);
      if (this.radio?.key === 'final' && this.radio.waitSec && mph <= 300) {
        this.finalCallPending = true;
        this.clearRadio();
      }
      if (this.radio?.key === 'aligned' && !aligned) {
        this.finalCallPending = mph > 300 || !!this.radio.waitSec;
        this.clearRadio();
      }
      if (this.finalCallPending && !this.radio && (mph > 300 || aligned)) {
        this.finalCallPending = false;
        this.call(mph > 300 ? 'final' : 'aligned');
      }
    }
  }

  private call(key: SegundaRadioKey): void {
    const cue = SEGUNDA_RADIO[key];
    this.radio = { ...cue, key, captionOnly: false, remainingSec: cue.durationSec };
  }

  private stepRadio(player: PlayerState, dt: number): void {
    const stops = this.requiredStops;
    if (stops > this.confirmedStops) {
      this.confirmedStops = stops;
      this.stopDetailSec = 2;
      this.pendingRadio.add(stops === 1 ? 'stop' : 'stop_east');
    }
    const wingmen = this.formation.wingmen;
    const inFormation = wingmen.every(wingman => wingman.joined);
    const crossing = this.defenses?.crossing;
    const eastOfCanal = player.pos.x >= segundaCanalX(player.pos.z);
    const needsHint = this.pendingRadio.has('search_hint') &&
      this.getSearchCue(player)?.label === (this.failedLook ? SEGUNDA_COPY.reacquire : SEGUNDA_COPY.searchNear) &&
      (this.failedLook || this.searchApproach(player) < 0);
    const valid: Partial<Record<SegundaRadioKey, boolean>> = {
      joined: (this.phase === 'search' || !this.defenses) && stops === 0 && inFormation && this.formation.joelOnLeft(player),
      search_hint: this.phase === 'search',
      spot_opening: stops === 0 && this.train.engineHealth > 0,
      spot_west: stops === 1 && this.westTrain.engineHealth > 0,
      hit: this.brakingTrain !== null && !this.breakingEast,
      east: this.breakingEast,
      stop: stops === 1 && eastOfCanal,
      stop_east: stops === 2 && player.pos.x < SEGUNDA_CONFIG.exit.x && !this.returnWest,
      break: stops === 1 && stopped(this.train) && this.searchTarget === 'west' && !this.westTrain.identified && eastOfCanal,
      crossing: !!crossing?.engaged && !crossing.disabled,
      rejoined: stops === 2 && inFormation,
    };

    for (const event of this.events) {
      if (event.type === 'crossing_fire' && this.radio?.key !== 'crossing') this.pendingRadio.add('crossing');
      if (event.type !== 'formation') continue;
      this.pendingRadio.add(event.cue);
    }
    for (const key of this.pendingRadio) {
      if (!valid[key]) this.pendingRadio.delete(key);
    }

    if (this.pendingRadio.has('east') || this.radio?.key === 'east' && valid.east) {
      this.pendingRadio.delete('crossing');
    }
    const pullUp = this.needsPullUp(player);
    const urgent = this.pendingRadio.has('crossing') || pullUp;
    const result = (key: SegundaRadioKey) => key === 'stop' || key === 'stop_east' || key === 'hit' || key === 'east';
    if (this.radio) {
      if (!waitingForSpeech(this.radio, dt)) this.radio.remainingSec -= dt;
      const key = this.radio.key;
      if (urgent && result(key) && valid[key] && this.radio.remainingSec > 0) {
        this.interrupted = this.radio;
        this.pendingRadio.add(key);
      }
      if (this.radio.remainingSec <= 0 ||
          (result(key) && !valid[key]) ||
          (key === 'joined' && !this.formation.joelOnLeft(player)) ||
          ((key === 'spot_opening' || key === 'spot_west' || key === 'break') && !valid[key]) ||
          (this.radio.key === 'search_hint' && this.phase !== 'search' && !valid.spot_opening && !valid.spot_west) ||
          (this.radio.key === 'crossing' && crossing?.disabled) ||
          (pullUp && this.radio.key !== 'crossing')) this.radio = null;
    }

    const order = [...this.pendingRadio].find(result);
    const key = this.pendingRadio.has('east') && !pullUp ? 'east'
      : this.pendingRadio.has('crossing') ? 'crossing'
      : pullUp || this.radio?.key === 'crossing' ? undefined
      : order ?? (!this.radio && !this.defenses?.warning
        ? [...this.pendingRadio].find(key => key !== 'search_hint' || needsHint) : undefined);
    if (!key) return;
    this.pendingRadio.delete(key);
    if (this.interrupted?.key === key) {
      this.radio = this.interrupted;
      this.radio.waitSec = undefined;
      this.radio.audio = { ...this.radio.audio, offsetSec: this.radio.durationSec - this.radio.remainingSec };
    } else this.call(key);
    if (result(key)) this.interrupted = null;
  }

  private finish(phase: SegundaResult): void {
    this.phase = phase;
    this.clearCombat();
  }

  private clearCombat(): void {
    this.westRecovering = false;
    this.clearRadio();
    this.hitMarkerSec = 0;
    resetBulletPool(this.bullets);
    this.defenses?.clearFire();
    this.suppressHeldInput();
    for (const train of [this.train, this.westTrain]) {
      train.prevHeadS = train.headS;
      train.prevSpeed = train.speed;
    }
  }

  private hasEscaped(train: Train): boolean {
    return train.identified && train.engineHealth > 0 && train.headS >= train.escapeS;
  }

  private moveTrain(train: Train, dt: number, mayDepart: boolean): void {
    if (!train.departed && mayDepart && train.engineHealth > 0) {
      train.departed = true;
      train.speed = TRAIN.cruiseSpeed;
    }
    const { speed, headS } = train;
    train.prevHeadS = headS;
    train.prevSpeed = speed;
    if (train.engineHealth === 0) {
      const deceleration = TRAIN.cruiseSpeed / TRAIN.brakeTimeSec;
      const movingFor = Math.min(dt, speed / deceleration);
      train.speed = Math.max(0, speed - deceleration * dt);
      train.headS += (speed + train.speed) * movingFor / 2;
      if (!stopped(train)) train.restTimeSec += dt - movingFor;
    } else if (train.departed && !train.identified) {
      const remaining = Math.max(0, train.searchHoldS - headS);
      train.speed = Math.min(TRAIN.cruiseSpeed, Math.sqrt(8 * remaining));
      train.headS += Math.min(remaining, train.speed * dt);
      if (train.headS >= train.searchHoldS) train.speed = 0;
    } else if (train.departed) {
      train.headS += speed * dt;
    }
  }

  private sweepCars(from: Vec3, to: Vec3, swept: boolean, pad: number): TrainContact | null {
    let nearest: TrainContact | null = null;
    for (const train of [this.train, this.westTrain]) {
      const start = swept ? train.prevHeadS : train.headS;
      if (train.engineHealth > 0 && start >= train.escapeS) continue;
      const hit = sweepSegundaTrain(from, to, start, train.headS,
        compressionAt(train, swept ? train.prevSpeed : train.speed), compressionAt(train, train.speed),
        train.id, !!this.defenses, pad);
      if (!hit || hit.pos.y <= GROUND_Y || (nearest && nearest.t <= hit.t)) continue;
      if (train.engineHealth > 0 && lerp(start, train.headS, hit.t) >= train.escapeS) continue;
      nearest = { ...hit, train };
    }
    return nearest;
  }

  private sweepMounts(from: Vec3, to: Vec3, swept: boolean, pad: number, source?: SegundaDefenseId) {
    const west = this.westTrain;
    return this.defenses?.sweepMounts(from, to, swept ? west.prevHeadS : west.headS, west.headS,
      compressionAt(west, swept ? west.prevSpeed : west.speed), compressionAt(west, west.speed), pad, source);
  }

  private defenseObstruction(from: Vec3, to: Vec3, source: SegundaDefenseId | undefined, swept: boolean): number {
    const pad = GUNS.enemyBulletRadius;
    return Math.min(this.sweepCars(from, to, swept, pad)?.t ?? Infinity,
      this.sweepMounts(from, to, swept, pad, source)?.t ?? Infinity);
  }

  private clearPlayerShot(from: Vec3, to: Vec3, id: string): boolean {
    const car = this.sweepCars(from, to, false, GUNS.bulletRadius);
    const mount = this.sweepMounts(from, to, false, GUNS.bulletRadius);
    if (mount && (!car || mount.t < car.t)) return id === `${mount.id}_gun`;
    return !car || id === (car.train.id === 'opening' ? car.car.id : `west_${car.car.id}`);
  }

  private stepGuns(player: PlayerState, fire: boolean, dt: number): void {
    if (!fire) this.fireArmed = true;
    this.fireCooldownSec = Math.max(0, this.fireCooldownSec - dt);
    this.hitMarkerSec = Math.max(0, this.hitMarkerSec - dt);
    const trains = [this.train, this.westTrain];
    const candidates: AimCandidate[] = [];
    if (!player.isOnGround) {
      for (const train of trains) {
        if (!train.identified || train.engineHealth === 0 || this.hasEscaped(train)) continue;
        const openRear = !!this.defenses;
        const compression = compressionAt(train, train.speed);
        for (const car of TRAIN.cars) {
          if (openRear && car.id === 'wagon_3') continue;
          candidates.push({
            id: train.id === 'opening' ? car.id : `west_${car.id}`,
            pos: segundaCarHitCenter(car, train.headS, compression, train.id),
            positionAt: (timeSec) => segundaCarHitCenter(car, train.headS + train.speed * timeSec, compression, train.id),
          });
        }
      }
    }
    const defenses = this.defenses;
    if (defenses && !player.isOnGround) {
      const west = this.westTrain;
      const compression = compressionAt(west, west.speed);
      for (const id of ['wagon', 'crossing'] as const) {
        if (defenses[id].disabled || (id === 'wagon' ? !west.identified : this.requiredStops !== 2)) continue;
        const centerAt = (timeSec: number) => addVec3(
          defenses.baseAt(id, west.headS + west.speed * timeSec, compression).pos, SEGUNDA_DEFENSE.mountHitCenter,
        );
        candidates.push({ id: `${id}_gun`, pos: centerAt(0), positionAt: centerAt });
      }
    }
    let muzzles: Vec3[] | undefined;
    this.gunAim = selectGunAim(player, candidates, this.gunAim?.aligned ? this.gunAim.id : undefined,
      defenses ? (id, aim) => {
        if (TRAIN.cars.some(car => car.id === id)) return true;
        muzzles ??= playerGunMuzzles(player);
        return muzzles.every(from => this.clearPlayerShot(from, aim, id));
      } : undefined);
    if (fire && this.fireArmed && !player.isOnGround &&
        this.fireCooldownSec === 0 && player.ammo >= GUNS.roundsPerVolley) {
      const aim = this.gunAim?.aligned ? this.gunAim.pos : defaultConvergencePoint(player);
      spawnPlayerVolley(this.bullets, player, aim, this.rng);
      player.ammo -= GUNS.roundsPerVolley;
      this.fireCooldownSec = GUNS.volleyIntervalSec;
      this.events.push({ type: 'volley' });
    }

    advanceBullets(this.bullets, dt, GROUND_Y, (bullet, from, to) => {
      const nearest = this.sweepCars(from, to, true, GUNS.bulletRadius);
      const mount = this.sweepMounts(from, to, true, GUNS.bulletRadius);
      if (defenses && mount && (!nearest || mount.t < nearest.t)) {
        if (bullet.ttl + dt * (1 - mount.t) < 0) return false;
        if (mount.id === 'wagon' ? !this.westTrain.identified : this.requiredStops !== 2) return true;
        if (!defenses[mount.id].disabled) this.hitMarkerSec = GUNS.hitMarkerSec;
        defenses.damage(mount.id, bullet.damage);
        if (defenses[mount.id].disabled && this.gunAim?.id === `${mount.id}_gun`) this.gunAim = null;
        return true;
      }
      if (!nearest || bullet.ttl + dt * (1 - nearest.t) < 0) return false;

      const { train, car, pos } = nearest;
      if (!train.identified) return true;
      if (car.kind === 'engine') {
        if (train.engineHealth > 0) {
          this.hitMarkerSec = GUNS.hitMarkerSec;
          if (train.engineHealth <= bullet.damage) {
            const other = train === this.train ? this.westTrain : this.train;
            this.pendingRadio.add(other.engineHealth === 0 ? 'east' : 'hit');
          }
        }
        train.engineHealth = Math.max(0, train.engineHealth - bullet.damage);
        this.events.push({ type: 'engine_strike', trainId: train.id, carId: car.id, pos });
        const aimId = train.id === 'opening' ? car.id : `west_${car.id}`;
        if (train.engineHealth === 0 && this.gunAim?.id === aimId) this.gunAim = null;
      } else {
        this.events.push({ type: 'wagon_spark', trainId: train.id, carId: car.id, pos });
      }
      return true;
    });
  }
}
