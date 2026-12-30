import { samplePoValleyGrid, samplePoValleyHeight, sampleTruckPose } from '../world/poValleyHeight.ts';
import { FIXED_DT } from '../core/clock.ts';
import {
  distVec3,
  lenVec3,
  normalizeVec3,
  segmentSphereHit,
  subVec3,
  vec3,
} from '../core/math.ts';
import { randomInSphere, type Rng } from '../core/rng.ts';
import type { MissionState, PlayerState, Vec3 } from '../core/state.ts';
import {
  BOMB_CONFIG,
  ENEMY_CONFIG,
  EXPLOSION_VISUALS,
  FLAK_CONFIG,
  LIVE_EVENTS_CONFIG,
  TARGETS_CONFIG,
  TRAIN_CONFIG,
  TRUCKS_CONFIG,
  WEAPONS_CONFIG,
} from './config.ts';
import { carAnchor, piaveCarPose, railPose, RAIL_POINTS, railPoseAt, sAtZ, SOUTH_END } from './railPath.ts';
import { carContactT, deckContactT } from './piaveContact.ts';
import { createWingmen } from './wingmen.ts';
import {
  advanceBomb,
  advanceBullets,
  blastDamageAt,
  createBombPool,
  createBulletPool,
  resetBombPool,
  resetBulletPool,
  stepBombs,
  type AimCandidate,
  type GunAim,
  type BallisticImpact,
  type BombPool,
  type BombState,
  type BulletPool,
} from './weapons.ts';

export type EnemyAiPhase = 'CHASE' | 'EXTEND' | 'RETURN';

export type ExplosionKind =
  | 'bomb'
  | 'pillar'
  | 'flak'
  | 'flak_hit'
  | 'fighter'
  | 'player'
  | 'train'
  | 'truck';

export interface PillarTargetState {
  id: string;
  label: string;
  index: number;
  pos: Vec3;
  radius: number;
  health: number;
  maxHealth: number;
  destroyed: boolean;
  destroyedAtSec: number;
  destroyedBy: '' | 'gun' | 'bomb';
}

export interface FlakPositionState {
  id: string;
  label: string;
  index: number;
  pos: Vec3;
  health: number;
  maxHealth: number;
  destroyed: boolean;
  destroyedAtSec: number;
  hidden: boolean;
  revealed: boolean;
  revealedAtSec: number;
  fireTimer: number;
  shotsFired: number;
}

export interface FlakShellState {
  active: boolean;
  pos: Vec3;
  prevPos: Vec3;
  vel: Vec3;
  fuseRemaining: number;
  burstPos: Vec3;
  burstRadius: number;
  maxDamage: number;
  sourceIndex: number;
}

export interface EnemyFighterState {
  active: boolean;
  alive: boolean;
  pos: Vec3;
  prevPos: Vec3;
  rotationDeg: Vec3;
  prevRotationDeg: Vec3;
  velocity: Vec3;
  speed: number;
  health: number;
  maxHealth: number;
  aiState: EnemyAiPhase;
  stateTimer: number;
  fireTimer: number;
  spawnedAtSec: number;
}

export interface TrainCarState {
  id: string;
  kind: 'loco' | 'boxcar';
  index: number;
  pos: Vec3;
  prevPos: Vec3;
  s: number;
  prevS: number;
  headingRad: number;
  health: number;
  maxHealth: number;
  destroyed: boolean;
  destroyedAtSec: number;
  destroyedPos: Vec3 | null;
  lostInGap: boolean;
}

export interface TrainState {
  started: boolean;
  escaped: boolean;
  stopped: boolean;
  stopRequested: boolean;
  startedAtSec: number;
  headS: number;
  speed: number;
  headZ: number;
  loco: TrainCarState;
  boxcars: TrainCarState[];
}

export type WingmanPhase = 'GROUND' | 'TAKEOFF' | 'JOIN' | 'FORMATION' | 'COMBAT';

export interface WingmanState {
  id: 'wing2' | 'wing3' | 'wing4';
  bankOffsetDeg?: number;
  callsign: string;
  index: number;
  pos: Vec3;
  prevPos: Vec3;
  rotationDeg: Vec3;
  prevRotationDeg: Vec3;
  speed: number;
  phase: WingmanPhase;
  active: boolean;
  joined: boolean;
  weavePhase: number;
  slot: Vec3;
}

export interface SmokeColumnState {
  id: string;
  kind: 'depot' | 'beacon';
  label: string;
  pos: Vec3;
  active: boolean;
  startedAtSec: number;
}

export interface TruckState {
  id: string;
  index: number;
  pos: Vec3;
  prevPos: Vec3;
  headingRad: number;
  active: boolean;
  destroyed: boolean;
  escaped: boolean;
  travelled: number;
  health: number;
  maxHealth: number;
  destroyedAtSec: number;
}

export interface ExplosionEvent {
  id: number;
  kind: ExplosionKind;
  pos: Vec3;
  radius: number;
  ageSec: number;
  durationSec: number;
  seed: number;
}

export interface CombatStats {
  volleysFired: number;
  roundsFired: number;
  roundsHit: number;
  bombsDropped: number;
  bombsHit: number;
  enemyShotsFired: number;
  minIntegrityPct: number;
}

function createCombatStats(): CombatStats {
  return {
    volleysFired: 0,
    roundsFired: 0,
    roundsHit: 0,
    bombsDropped: 0,
    bombsHit: 0,
    enemyShotsFired: 0,
    minIntegrityPct: 100,
  };
}

export type BombPillarOutcome = 'destroyed' | 'partial' | 'secondary' | 'miss';

export function isNonLethalBombImpact(outcome: BombPillarOutcome): boolean {
  return outcome === 'miss' || outcome === 'partial' || outcome === 'secondary';
}

export interface BombImpactFeedback {
  outcome: BombPillarOutcome;
  timeSec: number;
  seq: number;
  phase?: MissionState;
  hudPhase?: MissionState;
}

export const FLAK_WARN_LEAD_SEC = 1.2;

export function isFlakWarningActive(
  combat: CombatState,
  player: Pick<PlayerState, 'pos' | 'isDead'>,
): boolean {
  if (player.isDead) return false;
  const maxSq = FLAK_CONFIG.hudWarningRange * FLAK_CONFIG.hudWarningRange;
  for (const shell of combat.flakShells) {
    if (!shell.active || shell.fuseRemaining > FLAK_WARN_LEAD_SEC) continue;
    const dx = shell.burstPos.x - player.pos.x;
    const dy = shell.burstPos.y - player.pos.y;
    const dz = shell.burstPos.z - player.pos.z;
    if (dx * dx + dy * dy + dz * dz <= maxSq) return true;
  }
  return false;
}

export interface CombatState {
  pillars: PillarTargetState[];
  flaks: FlakPositionState[];
  flakShells: FlakShellState[];
  fighter: EnemyFighterState;
  train: TrainState;
  trucks: TruckState[];
  wingmen: WingmanState[];
  smokeColumns: SmokeColumnState[];
  shakeIntensity: number;
  playerBullets: BulletPool;
  enemyBullets: BulletPool;
  bombs: BombPool;
  explosions: ExplosionEvent[];
  bombsRemaining: number;
  fireCooldownSec: number;
  prevFire: boolean;
  prevBomb: boolean;
  lockedTargetId: string;
  lockedTargetPos: Vec3 | null;
  gunAim: GunAim | null;
  hitMarkerSec: number;
  attackStarted: boolean;
  attackElapsedSec: number;
  strikeStarted: boolean;
  trucksStarted: boolean;
  timeSec: number;
  nextEventId: number;
  lastEnemyShotPos: Vec3;
  lastBombImpact: BombImpactFeedback | null;
  lastBombImpactSeq: number;
  pullUpWarningActive: boolean;
  gunRecoveryVisibleSec: number;
  gunRecoveryDismissed: boolean;
  stats: CombatStats;
}

export type DamageSource = 'gun' | 'bomb';

function createPillars(): PillarTargetState[] {
  const cfg = TARGETS_CONFIG;
  return cfg.pillarOffsetsZ.map((offsetZ, i) => ({
    id: cfg.pillarIds[i]!,
    label: cfg.pillarLabels[i]!,
    index: i,
    pos: { x: cfg.bridgePos.x, y: cfg.pillarCenterY, z: cfg.bridgePos.z + offsetZ },
    radius: cfg.pillarRadius,
    health: cfg.pillarHealth,
    maxHealth: cfg.pillarHealth,
    destroyed: false,
    destroyedAtSec: 0,
    destroyedBy: '' as const,
  }));
}

function createFlaks(): FlakPositionState[] {
  return TARGETS_CONFIG.flakPositions.map((def, i) => ({
    id: def.id,
    label: def.label,
    index: i,
    pos: { x: def.pos.x, y: def.pos.y, z: def.pos.z },
    health: FLAK_CONFIG.maxHealth,
    maxHealth: FLAK_CONFIG.maxHealth,
    destroyed: false,
    destroyedAtSec: 0,
    hidden: def.hidden,
    revealed: !def.hidden,
    revealedAtSec: 0,
    fireTimer: FLAK_CONFIG.firstShotDelaySec,
    shotsFired: 0,
  }));
}

function createFlakShells(): FlakShellState[] {
  const shells: FlakShellState[] = [];
  for (let i = 0; i < FLAK_CONFIG.shellPoolSize; i += 1) {
    shells.push({
      active: false,
      pos: vec3(),
      prevPos: vec3(),
      vel: vec3(),
      fuseRemaining: 0,
      burstPos: vec3(),
      burstRadius: FLAK_CONFIG.burstRadius,
      maxDamage: FLAK_CONFIG.maxDamage,
      sourceIndex: 0,
    });
  }
  return shells;
}

function createFighter(): EnemyFighterState {
  const p = ENEMY_CONFIG.spawnPos;
  return {
    active: false,
    alive: true,
    pos: { x: p.x, y: p.y, z: p.z },
    prevPos: { x: p.x, y: p.y, z: p.z },
    rotationDeg: vec3(0, 180, 0),
    prevRotationDeg: vec3(0, 180, 0),
    velocity: vec3(),
    speed: ENEMY_CONFIG.speed,
    health: ENEMY_CONFIG.maxHealth,
    maxHealth: ENEMY_CONFIG.maxHealth,
    aiState: 'CHASE',
    stateTimer: 0,
    fireTimer: 0,
    spawnedAtSec: 0,
  };
}

const GAP_START_S = sAtZ(RAIL_POINTS.bridgeGapStartZ);
const GAP_STOP_S = sAtZ(RAIL_POINTS.bridgeGapStartZ - TRAIN_CONFIG.gapStopMargin);
const SOUTH_HINGE_S = sAtZ(SOUTH_END.z);
const SOUTH_HINGE_STOP_S = sAtZ(SOUTH_END.z - TRAIN_CONFIG.gapStopMargin);
const GAP_CLEARANCE_EPS = 1e-3;

function makeTrainCar(id: string, kind: 'loco' | 'boxcar', index: number, health: number): TrainCarState {
  return {
    id,
    kind,
    index,
    pos: { x: TRAIN_CONFIG.trackX, y: TRAIN_CONFIG.y, z: 0 },
    prevPos: { x: TRAIN_CONFIG.trackX, y: TRAIN_CONFIG.y, z: 0 },
    s: 0,
    prevS: 0,
    headingRad: 0,
    health,
    maxHealth: health,
    destroyed: false,
    destroyedAtSec: 0,
    destroyedPos: null,
    lostInGap: false,
  };
}

function createTrain(): TrainState {
  const boxcars: TrainCarState[] = [];
  for (let i = 0; i < TRAIN_CONFIG.boxcarCount; i += 1) {
    boxcars.push(
      makeTrainCar(`boxcar_${i + 1}`, 'boxcar', i, TRAIN_CONFIG.boxcarHealth),
    );
  }
  const train: TrainState = {
    started: true,
    escaped: false,
    stopped: false,
    stopRequested: false,
    startedAtSec: 0,
    headS: sAtZ(TRAIN_CONFIG.startLocoZ) + TRAIN_CONFIG.locoCenterOffset,
    speed: TRAIN_CONFIG.speed,
    headZ: TRAIN_CONFIG.startLocoZ,
    loco: makeTrainCar('loco', 'loco', 0, TRAIN_CONFIG.locoHealth),
    boxcars,
  };
  layoutTrain(train, true);
  return train;
}

function snapCarPose(car: TrainCarState) {
  car.prevS = car.s;
  car.prevPos.x = car.pos.x;
  car.prevPos.y = car.pos.y;
  car.prevPos.z = car.pos.z;
}

function layoutTrain(train: TrainState, snapPrev = false): void {
  const cfg = TRAIN_CONFIG;
  const place = (car: TrainCarState, s: number): void => {
    if (car.destroyed || car.lostInGap) return;
    car.s = s;
    const pose = railPoseAt(s);
    car.pos.x = pose.x;
    car.pos.y = pose.y;
    car.pos.z = pose.z;
    car.headingRad = pose.headingRad;
    if (snapPrev) snapCarPose(car);
  };
  place(train.loco, train.headS - cfg.locoCenterOffset);
  for (let i = 0; i < train.boxcars.length; i += 1) {
    place(train.boxcars[i]!, train.headS - (cfg.firstBoxcarOffset + i * cfg.boxcarSpacing));
  }
  train.headZ = train.loco.pos.z;
}

export function trainCarHalfLength(car: Pick<TrainCarState, 'kind'>): number {
  return car.kind === 'loco'
    ? TRAIN_CONFIG.locoVisualHalfLength
    : TRAIN_CONFIG.boxcarVisualHalfLength;
}

export function isTrainCarOverBridgeGap(z: number, halfLength: number): boolean {
  return z + halfLength > RAIL_POINTS.bridgeGapStartZ && z - halfLength < RAIL_POINTS.bridgeGapEndZ;
}

interface SouthApproachLimit {
  frontS: number;
  limitS: number;
  stopS: number;
  onDroppedSouthSpan: boolean;
}

function getSouthApproachLimit(combat: CombatState): SouthApproachLimit | null {
  const train = combat.train;
  if (train.escaped || !isBridgeDestroyed(combat)) return null;

  let frontS = -Infinity;
  for (const car of trainCars(train)) {
    if (car.destroyed || car.lostInGap) continue;
    const carFrontS = car.s + trainCarHalfLength(car);
    if (carFrontS <= GAP_START_S) frontS = Math.max(frontS, carFrontS);
  }
  if (frontS === -Infinity) return null;

  const southDropped = Boolean(combat.pillars[0]?.destroyed);
  if (southDropped && frontS <= SOUTH_HINGE_S) {
    return {
      frontS,
      limitS: SOUTH_HINGE_S,
      stopS: SOUTH_HINGE_STOP_S,
      onDroppedSouthSpan: false,
    };
  }
  return {
    frontS,
    limitS: GAP_START_S,
    stopS: GAP_STOP_S,
    onDroppedSouthSpan: southDropped,
  };
}

export function syncTrainBridgeGap(combat: CombatState): void {
  const train = combat.train;
  if (train.escaped || !isBridgeDestroyed(combat)) return;

  let newlyLostLive = false;
  let anyLiveRemaining = false;

  for (const car of trainCars(train)) {
    const z = car.destroyed && car.destroyedPos ? car.destroyedPos.z : car.pos.z;
    const half = trainCarHalfLength(car);
    if (!car.lostInGap && isTrainCarOverBridgeGap(z, half)) {
      car.lostInGap = true;
      snapCarPose(car);
      if (!car.destroyed) newlyLostLive = true;
      continue;
    }
    if (car.destroyed || car.lostInGap) continue;
    if (isTrainCarOverBridgeGap(car.prevPos.z, half)) {
      snapCarPose(car);
    }
    anyLiveRemaining = true;
  }

  if (newlyLostLive) train.stopRequested = true;

  if (!anyLiveRemaining) {
    train.stopRequested = true;
    train.speed = 0;
    train.stopped = true;
    return;
  }

  const southLimit = getSouthApproachLimit(combat);
  if (!southLimit) return;
  if (southLimit.onDroppedSouthSpan) {
    train.stopRequested = true;
    return;
  }
  if (train.speed > 0) {
    const baseDecel = TRAIN_CONFIG.speed / Math.max(0.05, TRAIN_CONFIG.brakeTimeSec);
    const brakeDist = (train.speed * train.speed) / (2 * baseDecel);
    if (southLimit.stopS - southLimit.frontS <= brakeDist) {
      train.stopRequested = true;
    }
  }
}

function createTrucks(): TruckState[] {
  const trucks: TruckState[] = [];
  for (let i = 0; i < TRUCKS_CONFIG.count; i += 1) {
    trucks.push({
      id: `truck_${i + 1}`,
      index: i,
      pos: { x: TRUCKS_CONFIG.spawn.x, y: TRUCKS_CONFIG.spawn.y, z: TRUCKS_CONFIG.spawn.z },
      prevPos: { x: TRUCKS_CONFIG.spawn.x, y: TRUCKS_CONFIG.spawn.y, z: TRUCKS_CONFIG.spawn.z },
      headingRad: 0,
      active: false,
      destroyed: false,
      escaped: false,
      travelled: 0,
      health: TRUCKS_CONFIG.maxHealth,
      maxHealth: TRUCKS_CONFIG.maxHealth,
      destroyedAtSec: 0,
    });
  }
  return trucks;
}

function createSmokeColumns(): SmokeColumnState[] {
  return LIVE_EVENTS_CONFIG.smokeColumns.map((def) => ({
    id: def.id,
    kind: def.kind,
    label: def.label,
    pos: { x: def.pos.x, y: def.pos.y, z: def.pos.z },
    active: false,
    startedAtSec: 0,
  }));
}

export function createCombatState(): CombatState {
  return {
    pillars: createPillars(),
    flaks: createFlaks(),
    flakShells: createFlakShells(),
    fighter: createFighter(),
    train: createTrain(),
    trucks: createTrucks(),
    wingmen: createWingmen(),
    smokeColumns: createSmokeColumns(),
    shakeIntensity: 0,
    playerBullets: createBulletPool(WEAPONS_CONFIG.bulletPoolSize),
    enemyBullets: createBulletPool(WEAPONS_CONFIG.enemyBulletPoolSize),
    bombs: createBombPool(BOMB_CONFIG.poolSize),
    explosions: [],
    bombsRemaining: BOMB_CONFIG.count,
    fireCooldownSec: 0,
    prevFire: false,
    prevBomb: false,
    lockedTargetId: '',
    lockedTargetPos: null,
    gunAim: null,
    hitMarkerSec: 0,
    attackStarted: false,
    attackElapsedSec: 0,
    strikeStarted: false,
    trucksStarted: false,
    timeSec: 0,
    nextEventId: 1,
    lastEnemyShotPos: { x: 0, y: 0, z: 0 },
    lastBombImpact: null,
    lastBombImpactSeq: 0,
    pullUpWarningActive: false,
    gunRecoveryVisibleSec: 0,
    gunRecoveryDismissed: false,
    stats: createCombatStats(),
  };
}

export function resetCombatState(combat: CombatState): void {
  combat.pillars = createPillars();
  combat.flaks = createFlaks();
  combat.flakShells = createFlakShells();
  combat.fighter = createFighter();
  combat.train = createTrain();
  combat.trucks = createTrucks();
  combat.wingmen = createWingmen();
  combat.smokeColumns = createSmokeColumns();
  combat.shakeIntensity = 0;
  resetBulletPool(combat.playerBullets);
  resetBulletPool(combat.enemyBullets);
  resetBombPool(combat.bombs);
  combat.explosions.length = 0;
  combat.bombsRemaining = BOMB_CONFIG.count;
  combat.fireCooldownSec = 0;
  combat.prevFire = false;
  combat.prevBomb = false;
  combat.lockedTargetId = '';
  combat.lockedTargetPos = null;
  combat.gunAim = null;
  combat.hitMarkerSec = 0;
  combat.attackStarted = false;
  combat.attackElapsedSec = 0;
  combat.strikeStarted = false;
  combat.trucksStarted = false;
  combat.timeSec = 0;
  combat.nextEventId = 1;
  combat.lastEnemyShotPos.x = 0;
  combat.lastEnemyShotPos.y = 0;
  combat.lastEnemyShotPos.z = 0;
  combat.lastBombImpact = null;
  combat.lastBombImpactSeq = 0;
  combat.pullUpWarningActive = false;
  combat.gunRecoveryVisibleSec = 0;
  combat.gunRecoveryDismissed = false;
  combat.stats = createCombatStats();
}

export function countDestroyedPillars(combat: CombatState): number {
  let n = 0;
  for (const p of combat.pillars) if (p.destroyed) n += 1;
  return n;
}

export function isBridgeDestroyed(combat: CombatState): boolean {
  return countDestroyedPillars(combat) >= TARGETS_CONFIG.bridgeDestroyThreshold;
}

export function countDestroyedFlaks(combat: CombatState): number {
  let n = 0;
  for (const f of combat.flaks) if (f.destroyed) n += 1;
  return n;
}

export function countKilledFighters(combat: CombatState): number {
  return combat.fighter.active && !combat.fighter.alive ? 1 : 0;
}

export function trainCarCenter(combat: CombatState, car: TrainCarState, height = 2.4): Vec3 {
  return carAnchor(piaveCarPose(car, combat, isBridgeDestroyed(combat)), height);
}

export function trainCars(train: TrainState): TrainCarState[] {
  return [train.loco, ...train.boxcars];
}

export function isTrainCarTargetable(train: TrainState, car: TrainCarState): boolean {
  return !train.escaped && !car.destroyed && !car.lostInGap;
}

export function isTrainCarRenderedLive(train: TrainState, car: TrainCarState): boolean {
  return train.started && !car.destroyed && !car.lostInGap;
}

export function isTrainWreckVisible(train: TrainState, car: TrainCarState): boolean {
  return train.started && car.destroyed && car.destroyedPos !== null && !car.lostInGap;
}

export function isLocomotiveDestroyed(combat: CombatState): boolean {
  return combat.train.loco.destroyed;
}

export function countDestroyedBoxcars(combat: CombatState): number {
  let n = 0;
  for (const car of combat.train.boxcars) if (car.destroyed) n += 1;
  return n;
}

export function countDestroyedTrucks(combat: CombatState): number {
  let n = 0;
  for (const truck of combat.trucks) if (truck.destroyed) n += 1;
  return n;
}

export function countEscapedTrucks(combat: CombatState): number {
  let n = 0;
  for (const truck of combat.trucks) if (truck.escaped) n += 1;
  return n;
}

export function pushExplosion(combat: CombatState, kind: ExplosionKind, pos: Vec3): ExplosionEvent {
  const visual = EXPLOSION_VISUALS[kind]!;
  const id = combat.nextEventId;
  combat.nextEventId += 1;
  const event: ExplosionEvent = {
    id,
    kind,
    pos: { x: pos.x, y: pos.y, z: pos.z },
    radius: visual.radius,
    ageSec: 0,
    durationSec: visual.durationSec,
    seed: id * 7919 + 104729,
  };
  combat.explosions.push(event);
  return event;
}

export function stepExplosions(combat: CombatState, dt: number): void {
  let write = 0;
  for (let i = 0; i < combat.explosions.length; i += 1) {
    const e = combat.explosions[i]!;
    e.ageSec += dt;
    if (e.ageSec < e.durationSec) {
      combat.explosions[write] = e;
      write += 1;
    }
  }
  combat.explosions.length = write;
}

export function revealFlak(combat: CombatState, flak: FlakPositionState): void {
  if (!flak.hidden || flak.revealed) return;
  flak.hidden = false;
  flak.revealed = true;
  flak.revealedAtSec = combat.timeSec;
  flak.fireTimer = FLAK_CONFIG.firstShotDelaySec;
}

export function damagePillar(
  combat: CombatState,
  pillar: PillarTargetState,
  amount: number,
  source: DamageSource,
): boolean {
  if (pillar.destroyed || amount <= 0) return false;
  combat.strikeStarted = true;
  pillar.health = Math.max(0, pillar.health - amount);
  if (pillar.health > 0) return false;
  pillar.destroyed = true;
  pillar.destroyedAtSec = combat.timeSec;
  pillar.destroyedBy = source;
  pushExplosion(combat, 'pillar', pillar.pos);
  if (isBridgeDestroyed(combat)) {
    syncTrainBridgeGap(combat);
  }
  return true;
}

export function damageFlak(combat: CombatState, flak: FlakPositionState, amount: number): boolean {
  if (flak.destroyed || flak.hidden || amount <= 0) return false;
  combat.strikeStarted = true;
  flak.health = Math.max(0, flak.health - amount);
  if (flak.health > 0) return false;
  flak.destroyed = true;
  flak.destroyedAtSec = combat.timeSec;
  pushExplosion(combat, 'flak_hit', {
    x: flak.pos.x,
    y: flak.pos.y + FLAK_CONFIG.hitOffsetY,
    z: flak.pos.z,
  });
  return true;
}

export function damageFighter(combat: CombatState, amount: number): boolean {
  const f = combat.fighter;
  if (!f.active || !f.alive || amount <= 0) return false;
  combat.strikeStarted = true;
  f.health = Math.max(0, f.health - amount);
  if (f.health > 0) return false;
  f.alive = false;
  pushExplosion(combat, 'fighter', f.pos);
  return true;
}

export function damageTrainCar(
  combat: CombatState,
  car: TrainCarState,
  amount: number,
  source: DamageSource,
): boolean {
  if (!isTrainCarTargetable(combat.train, car) || amount <= 0) return false;
  combat.strikeStarted = true;
  car.health = Math.max(0, car.health - amount);
  if (car.health > 0) return false;
  car.destroyed = true;
  car.destroyedAtSec = combat.timeSec;
  car.destroyedPos = { x: car.pos.x, y: car.pos.y, z: car.pos.z };
  if (car.kind === 'loco') combat.train.stopRequested = true;
  void source;
  pushExplosion(combat, 'train', trainCarCenter(combat, car));
  return true;
}

export function damageTruck(
  combat: CombatState,
  truck: TruckState,
  amount: number,
  _source: DamageSource = 'gun',
): boolean {
  if (!truck.active || truck.destroyed || amount <= 0) return false;
  combat.strikeStarted = true;
  truck.health = Math.max(0, truck.health - amount);
  if (truck.health > 0) return false;
  truck.destroyed = true;
  truck.active = false;
  truck.destroyedAtSec = combat.timeSec;
  pushExplosion(combat, 'truck', {
    x: truck.pos.x,
    y: truck.pos.y + TRUCKS_CONFIG.hitOffsetY,
    z: truck.pos.z,
  });
  return true;
}

export function stepTrain(combat: CombatState, dt: number): void {
  const train = combat.train;
  if (train.escaped) return;
  for (const car of trainCars(train)) {
    if (car.destroyed && car.destroyedPos) {
      car.pos.x = car.destroyedPos.x;
      car.pos.y = car.destroyedPos.y;
      car.pos.z = car.destroyedPos.z;
    }
    snapCarPose(car);
  }

  const bridgeDown = isBridgeDestroyed(combat);
  if (bridgeDown) syncTrainBridgeGap(combat);

  const southLimit = bridgeDown ? getSouthApproachLimit(combat) : null;

  if (train.stopRequested && train.speed > 0) {
    const baseDecel = TRAIN_CONFIG.speed / Math.max(0.05, TRAIN_CONFIG.brakeTimeSec);
    let decel = baseDecel;
    if (southLimit) {
      const distToCut = Math.max(0, southLimit.limitS - GAP_CLEARANCE_EPS - southLimit.frontS);
      if (distToCut <= 0) {
        train.speed = 0;
      } else {
        // A committed engine needs room to roll its tender past the crest before it settles.
        const toClear = SOUTH_HINGE_S + TRAIN_CONFIG.locoCenterOffset - train.loco.s;
        if (southLimit.onDroppedSouthSpan && !train.loco.destroyed && !train.loco.lostInGap && toClear > 0) {
          const run = TRAIN_CONFIG.locoVisualHalfLength + TRAIN_CONFIG.locoCenterOffset;
          const minDecel = TRAIN_CONFIG.speed ** 2 / (2 * run);
          decel = Math.min(decel, Math.max(minDecel, train.speed ** 2 / (2 * toClear)));
        }
        const neededDecel = (train.speed * train.speed) / (2 * distToCut);
        if (neededDecel > decel) decel = neededDecel;
      }
    }
    if (train.speed > 0) {
      train.speed = Math.max(0, train.speed - decel * dt);
      if (train.speed < 1e-6) train.speed = 0;
    }
  }

  if (train.speed <= 0) {
    train.speed = 0;
    train.stopped = train.stopRequested;
    layoutTrain(train);
    return;
  }

  let stepS = train.speed * dt;
  if (southLimit) {
    const maxStep = Math.max(0, southLimit.limitS - GAP_CLEARANCE_EPS - southLimit.frontS);
    if (stepS >= maxStep) {
      stepS = maxStep;
      train.speed = 0;
      train.stopRequested = true;
      train.stopped = true;
    }
  }
  train.headS += stepS;
  layoutTrain(train);
  if (bridgeDown) syncTrainBridgeGap(combat);
  if (train.loco.pos.z >= TRAIN_CONFIG.escapeZ) {
    train.escaped = true;
  }
}

export function activateSmokeColumn(combat: CombatState, id: string): boolean {
  const column = combat.smokeColumns.find((c) => c.id === id);
  if (!column || column.active) return false;
  column.active = true;
  column.startedAtSec = combat.timeSec;
  return true;
}

export function addShake(combat: CombatState, intensity: number): void {
  if (!(intensity > 0)) return;
  combat.shakeIntensity = Math.min(1, Math.max(combat.shakeIntensity, intensity));
}

export function flakBarrageInterval(
  timeSec: number,
  flakIndex: number,
  cfg: Pick<
    typeof FLAK_CONFIG,
    | 'barrageFastIntervalSec'
    | 'barrageSlowIntervalSec'
    | 'barrageCycleSec'
    | 'barrageWindowSec'
    | 'barrageStaggerSec'
  > = FLAK_CONFIG,
): number {
  const cycle = cfg.barrageCycleSec;
  const shifted = timeSec + flakIndex * cfg.barrageStaggerSec;
  const phase = ((shifted % cycle) + cycle) % cycle;
  return phase < cfg.barrageWindowSec ? cfg.barrageFastIntervalSec : cfg.barrageSlowIntervalSec;
}

type GroundHeight = (x: number, z: number) => number;

function truckGround(ground?: GroundHeight) {
  if (!ground) return undefined;
  if (ground === samplePoValleyHeight) return (x: number, z: number) => sampleTruckPose(x, z).y;
  return (x: number, z: number) => Math.max(TRUCKS_CONFIG.spawn.y, ground(x, z));
}

function projectileGround(combat: CombatState, ground?: GroundHeight) {
  if (ground !== samplePoValleyHeight) return ground;
  // Cover the last bullet step before contact without changing the rest of the valley.
  const range = TRUCKS_CONFIG.hitRadius + WEAPONS_CONFIG.bulletRadius + WEAPONS_CONFIG.bulletSpeed * FIXED_DT;
  return (x: number, z: number) => {
    for (const truck of combat.trucks) {
      if (!truck.active || truck.destroyed) continue;
      if ((truck.pos.x - x) ** 2 + (truck.pos.z - z) ** 2 <= range ** 2) return samplePoValleyGrid(x, z);
    }
    return ground(x, z);
  };
}

export function startTrucks(
  combat: CombatState,
  groundHeightAt?: (x: number, z: number) => number,
): boolean {
  if (combat.trucksStarted) return false;
  combat.trucksStarted = true;
  const cfg = TRUCKS_CONFIG;
  const ground = truckGround(groundHeightAt);
  const dir = normalizeVec3(cfg.fleeDir);
  const perp = { x: -dir.z, y: 0, z: dir.x };
  const headingRad = Math.atan2(-dir.x, -dir.z);
  for (const truck of combat.trucks) {
    const back = -truck.index * cfg.spacing;
    const lateral = ((truck.index % 3) - 1) * cfg.lateralJitter;
    truck.pos.x = cfg.spawn.x + dir.x * back + perp.x * lateral;
    truck.pos.z = cfg.spawn.z + dir.z * back + perp.z * lateral;
    truck.pos.y = ground?.(truck.pos.x, truck.pos.z) ?? cfg.spawn.y;
    truck.prevPos.x = truck.pos.x;
    truck.prevPos.y = truck.pos.y;
    truck.prevPos.z = truck.pos.z;
    truck.headingRad = headingRad;
    truck.active = true;
    truck.destroyed = false;
    truck.escaped = false;
    truck.travelled = 0;
    truck.health = truck.maxHealth;
  }
  return true;
}

export function stepTrucks(
  combat: CombatState,
  dt: number,
  groundHeightAt?: (x: number, z: number) => number,
): void {
  if (!combat.trucksStarted) return;
  const cfg = TRUCKS_CONFIG;
  const ground = truckGround(groundHeightAt);
  const dir = normalizeVec3(cfg.fleeDir);
  for (const truck of combat.trucks) {
    if (!truck.active || truck.destroyed || truck.escaped) continue;
    truck.prevPos.x = truck.pos.x;
    truck.prevPos.y = truck.pos.y;
    truck.prevPos.z = truck.pos.z;
    const step = cfg.speed * dt;
    truck.pos.x += dir.x * step;
    truck.pos.z += dir.z * step;
    if (ground) truck.pos.y = ground(truck.pos.x, truck.pos.z);
    truck.travelled += step;
    truck.headingRad = Math.atan2(-dir.x, -dir.z);
    if (truck.travelled >= cfg.escapeDistance) {
      truck.active = false;
      truck.escaped = true;
    }
  }
}

export function truckVelocity(): Vec3 {
  const dir = normalizeVec3(TRUCKS_CONFIG.fleeDir);
  return { x: dir.x * TRUCKS_CONFIG.speed, y: 0, z: dir.z * TRUCKS_CONFIG.speed };
}

function blastDamageForTarget(
  center: Vec3, target: Vec3, radius: number, maxDamage: number, minRatio: number, touchMargin: number,
): number {
  const distance = distVec3(center, target);
  if (distance < radius) return blastDamageAt(distance, radius, maxDamage, minRatio);
  return distance < radius + touchMargin ? maxDamage * minRatio : 0;
}

export function applyBlastDamage(
  combat: CombatState,
  center: Vec3,
  radius: number,
  maxDamage: number,
  minRatio: number,
  source: DamageSource,
  touchMargin = 0,
  apply = true,
): boolean {
  let anyHit = false;
  const damageAt = (target: Vec3) => blastDamageForTarget(center, target, radius, maxDamage, minRatio, touchMargin);
  for (const pillar of combat.pillars) {
    if (pillar.destroyed) continue;
    const dmg = damageAt(pillar.pos);
    if (dmg > 0) {
      if (!apply) return true;
      damagePillar(combat, pillar, dmg, source);
      anyHit = true;
    }
  }
  for (const flak of combat.flaks) {
    if (flak.destroyed || (flak.hidden && (
      apply || source !== 'bomb' || flak.revealed || distVec3(center, flak.pos) > FLAK_CONFIG.revealStrikeRange
    ))) continue;
    const center2 = {
      x: flak.pos.x,
      y: flak.pos.y + FLAK_CONFIG.hitOffsetY,
      z: flak.pos.z,
    };
    const dmg = damageAt(center2);
    if (dmg > 0) {
      if (!apply) return true;
      damageFlak(combat, flak, dmg);
      anyHit = true;
    }
  }
  if (!combat.train.escaped) {
    for (const car of trainCars(combat.train)) {
      if (!isTrainCarTargetable(combat.train, car)) continue;
      const dmg = damageAt(trainCarCenter(combat, car));
      if (dmg > 0) {
        if (!apply) return true;
        damageTrainCar(combat, car, dmg, source);
        anyHit = true;
      }
    }
  }
  if (combat.trucksStarted) {
    for (const truck of combat.trucks) {
      if (!truck.active || truck.destroyed) continue;
      const center2 = {
        x: truck.pos.x,
        y: truck.pos.y + TRUCKS_CONFIG.hitOffsetY,
        z: truck.pos.z,
      };
      const dmg = damageAt(center2);
      if (dmg > 0) {
        if (!apply) return true;
        damageTruck(combat, truck, dmg, source);
        anyHit = true;
      }
    }
  }
  return anyHit;
}

export function getAimCandidates(
  combat: CombatState,
  out: AimCandidate[],
  groundHeightAt?: GroundHeight,
): AimCandidate[] {
  out.length = 0;
  for (const pillar of combat.pillars) {
    if (!pillar.destroyed) out.push({ id: `pillar:${pillar.id}`, pos: pillar.pos });
  }
  for (const flak of combat.flaks) {
    if (!flak.destroyed && !flak.hidden) {
      out.push({
        id: `flak:${flak.id}`,
        pos: { x: flak.pos.x, y: flak.pos.y + FLAK_CONFIG.hitOffsetY, z: flak.pos.z },
      });
    }
  }
  if (!combat.train.escaped) {
    const bridgeDown = isBridgeDestroyed(combat);
    const southLimit = getSouthApproachLimit(combat);
    const southHeadroomS = southLimit
      ? Math.max(0, southLimit.limitS - GAP_CLEARANCE_EPS - southLimit.frontS)
      : Infinity;
    for (const car of trainCars(combat.train)) {
      if (!isTrainCarTargetable(combat.train, car)) continue;
      const half = trainCarHalfLength(car);
      const maxS = southLimit && car.s + half <= GAP_START_S
        ? car.s + southHeadroomS
        : Infinity;
      out.push({
        id: `train:${car.id}`,
        pos: trainCarCenter(combat, car),
        positionAt: (timeSec) => {
          const s = Math.min(car.s + combat.train.speed * timeSec, maxS);
          const p = railPoseAt(s);
          return carAnchor(railPose(p, s, p.headingRad, combat, bridgeDown, car.kind));
        },
      });
    }
  }
  if (combat.trucksStarted) {
    const vel = truckVelocity();
    const ground = truckGround(groundHeightAt);
    for (const truck of combat.trucks) {
      if (!truck.active || truck.destroyed) continue;
      const center = {
        x: truck.pos.x,
        y: truck.pos.y + TRUCKS_CONFIG.hitOffsetY,
        z: truck.pos.z,
      };
      out.push({
        id: `truck:${truck.id}`,
        pos: center,
        positionAt: (timeSec) => {
          const x = center.x + vel.x * timeSec;
          const z = center.z + vel.z * timeSec;
          return { x, y: ground ? ground(x, z) + TRUCKS_CONFIG.hitOffsetY : center.y, z };
        },
      });
    }
  }
  const f = combat.fighter;
  if (f.active && f.alive) {
    out.push({
      id: 'fighter',
      pos: f.pos,
      positionAt: (timeSec) => ({
        x: f.pos.x + f.velocity.x * timeSec,
        y: f.pos.y + f.velocity.y * timeSec,
        z: f.pos.z + f.velocity.z * timeSec,
      }),
    });
  }
  return out;
}

export function stepPlayerBullets(
  combat: CombatState,
  dt: number,
  groundY: number,
  groundHeightAt?: (x: number, z: number) => number,
): number {
  const cfg = WEAPONS_CONFIG;
  const bulletPad = cfg.bulletRadius;
  const cars = trainCars(combat.train);
  let down = isBridgeDestroyed(combat);
  let hits = 0;

  advanceBullets(combat.playerBullets, dt, groundY, (b, p0, p1) => {
    let bestT = 2;
    let kind = 0;
    let index = -1;

    for (let i = 0; i < combat.pillars.length; i += 1) {
      const pillar = combat.pillars[i]!;
      if (pillar.destroyed) continue;
      const h = segmentSphereHit(p0, p1, pillar.pos, pillar.radius + bulletPad);
      if (h.hit && h.t < bestT) {
        bestT = h.t;
        kind = 1;
        index = i;
      }
    }
    for (let i = 0; i < combat.flaks.length; i += 1) {
      const flak = combat.flaks[i]!;
      if (flak.destroyed || flak.hidden) continue;
      const c = { x: flak.pos.x, y: flak.pos.y + FLAK_CONFIG.hitOffsetY, z: flak.pos.z };
      const h = segmentSphereHit(p0, p1, c, FLAK_CONFIG.hitRadius + bulletPad);
      if (h.hit && h.t < bestT) {
        bestT = h.t;
        kind = 2;
        index = i;
      }
    }
    const f = combat.fighter;
    if (f.active && f.alive) {
      const h = segmentSphereHit(p0, p1, f.pos, ENEMY_CONFIG.hitRadius + bulletPad);
      if (h.hit && h.t < bestT) {
        bestT = h.t;
        kind = 3;
        index = 0;
      }
    }
    if (!combat.train.escaped) {
      for (const car of cars) {
        if (!isTrainCarTargetable(combat.train, car)) continue;
        const t = carContactT(combat, down, car, p0, p1);
        if (t < bestT) {
          bestT = t;
          kind = car.kind === 'loco' ? 4 : 5;
          index = car.index;
        }
      }
    }
    if (combat.trucksStarted) {
      for (let i = 0; i < combat.trucks.length; i += 1) {
        const truck = combat.trucks[i]!;
        if (!truck.active || truck.destroyed) continue;
        const c = { x: truck.pos.x, y: truck.pos.y + TRUCKS_CONFIG.hitOffsetY, z: truck.pos.z };
        const h = segmentSphereHit(p0, p1, c, TRUCKS_CONFIG.hitRadius + bulletPad);
        if (h.hit && h.t < bestT) {
          bestT = h.t;
          kind = 6;
          index = i;
        }
      }
    }

    if (kind === 0) return false;
    hits += 1;
    switch (kind) {
      case 1:
        damagePillar(combat, combat.pillars[index]!, b.damage, 'gun');
        down = isBridgeDestroyed(combat);
        break;
      case 2:
        damageFlak(combat, combat.flaks[index]!, b.damage);
        break;
      case 3:
        damageFighter(combat, b.damage);
        break;
      case 4:
        damageTrainCar(combat, combat.train.loco, b.damage, 'gun');
        break;
      case 5:
        damageTrainCar(combat, combat.train.boxcars[index]!, b.damage, 'gun');
        break;
      case 6:
        damageTruck(combat, combat.trucks[index]!, b.damage, 'gun');
        break;
    }
    return true;
  }, projectileGround(combat, groundHeightAt));

  if (hits > 0) {
    combat.stats.roundsHit += hits;
    combat.hitMarkerSec = cfg.hitMarkerSec;
  }
  return hits;
}

export function stepEnemyBullets(
  combat: CombatState,
  dt: number,
  groundY: number,
  playerPos: Vec3,
  playerAlive: boolean,
  onPlayerDamage: (amount: number, source: 'fighter') => void,
  groundHeightAt?: (x: number, z: number) => number,
): void {
  const cfg = WEAPONS_CONFIG;
  advanceBullets(combat.enemyBullets, dt, groundY, (b, p0, p1) => {
    if (!playerAlive) return false;
    const h = segmentSphereHit(p0, p1, playerPos, cfg.playerHitRadius + cfg.enemyBulletRadius);
    if (!h.hit) return false;
    onPlayerDamage(b.damage, 'fighter');
    return true;
  }, groundHeightAt);
}

function detonateBomb(combat: CombatState, pos: Vec3, touchMargin: number, playerPos?: Vec3): void {
  const cfg = BOMB_CONFIG;
  pushExplosion(combat, 'bomb', pos);
  const bridge = TARGETS_CONFIG.bridgePos;
  const dx = pos.x - bridge.x;
  const dz = pos.z - bridge.z;
  if (Math.sqrt(dx * dx + dz * dz) <= TRUCKS_CONFIG.triggerRadius) {
    combat.strikeStarted = true;
  }
  if (playerPos) {
    const dPlayer = distVec3(playerPos, pos);
    if (dPlayer < cfg.shakeRange) {
      addShake(combat, cfg.shakeMax * (1 - dPlayer / cfg.shakeRange));
    }
  }
  for (const flak of combat.flaks) {
    if (!flak.hidden) continue;
    if (distVec3(pos, flak.pos) <= FLAK_CONFIG.revealStrikeRange) revealFlak(combat, flak);
  }
  const pillarsDestroyedBefore = countDestroyedPillars(combat);
  let pillarsHealthBefore = 0;
  for (const pillar of combat.pillars) pillarsHealthBefore += pillar.health;
  const anyTargetHit = applyBlastDamage(
    combat,
    pos,
    cfg.blastRadius,
    cfg.maxDamage,
    cfg.minDamageRatio,
    'bomb',
    touchMargin,
  );
  if (anyTargetHit) {
    combat.stats.bombsHit += 1;
  }
  const pillarsDestroyedAfter = countDestroyedPillars(combat);
  let pillarsHealthAfter = 0;
  for (const pillar of combat.pillars) pillarsHealthAfter += pillar.health;
  const outcome: BombPillarOutcome =
    pillarsDestroyedAfter > pillarsDestroyedBefore
      ? 'destroyed'
      : pillarsHealthAfter < pillarsHealthBefore
        ? 'partial'
        : anyTargetHit
          ? 'secondary'
          : 'miss';
  combat.lastBombImpactSeq += 1;
  combat.lastBombImpact = { outcome, timeSec: combat.timeSec, seq: combat.lastBombImpactSeq };
}

function bombContact(
  combat: CombatState,
  bomb: BombState,
  groundY: number,
  groundHeightAt?: (x: number, z: number) => number,
): { pos: Vec3; t: number } | null {
  const cfg = BOMB_CONFIG;
  const p0 = bomb.prevPos;
  const p1 = bomb.pos;
  const floorAt = (p: Vec3): number => Math.max(groundY, groundHeightAt?.(p.x, p.z) ?? groundY) + 0.2;
  const groundHere = floorAt(p1);
  const down = isBridgeDestroyed(combat);

  let bestT = 2;
  for (const pillar of combat.pillars) {
    if (pillar.destroyed) continue;
    const h = segmentSphereHit(p0, p1, pillar.pos, pillar.radius + cfg.radius);
    if (h.hit && h.t < bestT) bestT = h.t;
  }
  for (const flak of combat.flaks) {
    if (flak.destroyed || flak.hidden) continue;
    const c = { x: flak.pos.x, y: flak.pos.y + FLAK_CONFIG.hitOffsetY, z: flak.pos.z };
    const h = segmentSphereHit(p0, p1, c, FLAK_CONFIG.hitRadius + cfg.radius);
    if (h.hit && h.t < bestT) bestT = h.t;
  }
  if (!combat.train.escaped) {
    for (const car of trainCars(combat.train)) {
      if (!isTrainCarTargetable(combat.train, car)) continue;
      bestT = Math.min(bestT, carContactT(combat, down, car, p0, p1, true));
    }
  }
  if (combat.trucksStarted) {
    for (const truck of combat.trucks) {
      if (!truck.active || truck.destroyed) continue;
      const c = { x: truck.pos.x, y: truck.pos.y + TRUCKS_CONFIG.hitOffsetY, z: truck.pos.z };
      const h = segmentSphereHit(p0, p1, c, TRUCKS_CONFIG.hitRadius + cfg.radius);
      if (h.hit && h.t < bestT) bestT = h.t;
    }
  }

  bestT = Math.min(bestT, deckContactT(combat, down, p0, p1));
  if (p1.y <= groundHere) {
    const clearance = Math.max(0, p0.y - floorAt(p0));
    const below = groundHere - p1.y;
    bestT = Math.min(bestT, clearance + below > 0 ? clearance / (clearance + below) : 0);
  }
  if (bestT <= 1) {
    return {
      t: bestT,
      pos: {
        x: p0.x + (p1.x - p0.x) * bestT,
        y: p0.y + (p1.y - p0.y) * bestT,
        z: p0.z + (p1.z - p0.z) * bestT,
      },
    };
  }
  return bomb.ttl <= 0
    ? { t: 1, pos: { x: p1.x, y: Math.max(p1.y, groundHere), z: p1.z } }
    : null;
}

export type PiavePillarImpact = 'lethal' | 'partial' | 'none';

export function predictPiaveBombImpact(
  combat: CombatState,
  release: { pos: Vec3; vel: Vec3 },
  touchAssist: boolean,
  groundY: number,
  groundHeightAt?: (x: number, z: number) => number,
  ttl: number = BOMB_CONFIG.ttlSec,
): (BallisticImpact & { onTarget: boolean; pillarImpact: PiavePillarImpact }) | null {
  const bomb: BombState = {
    active: true, pos: { ...release.pos }, prevPos: { ...release.pos }, vel: { ...release.vel },
    ttl, touchAssist,
  };
  // Only moving targets need copies. Prediction assumes no future shots or damage.
  const projected = { ...combat, train: structuredClone(combat.train), trucks: structuredClone(combat.trucks) };
  const ground = projectileGround(projected, groundHeightAt);
  for (let elapsed = 0; bomb.ttl > 0; elapsed += FIXED_DT) {
    stepTrain(projected, FIXED_DT);
    if (projected.strikeStarted && !projected.trucksStarted) startTrucks(projected, groundHeightAt);
    stepTrucks(projected, FIXED_DT, groundHeightAt);
    advanceBomb(bomb, FIXED_DT);
    const contact = bombContact(projected, bomb, groundY, ground);
    if (!contact) continue;
    const cfg = BOMB_CONFIG;
    const margin = touchAssist ? cfg.touchHitMargin : 0;
    let pillarImpact: PiavePillarImpact = 'none';
    for (const pillar of projected.pillars) {
      if (pillar.destroyed) continue;
      const damage = blastDamageForTarget(
        contact.pos, pillar.pos, cfg.blastRadius, cfg.maxDamage, cfg.minDamageRatio, margin,
      );
      if (damage <= 0) continue;
      if (damage >= pillar.health) {
        pillarImpact = 'lethal';
        break;
      }
      pillarImpact = 'partial';
    }
    return {
      pos: contact.pos,
      timeSec: elapsed + contact.t * FIXED_DT,
      pillarImpact,
      onTarget: pillarImpact !== 'none' || applyBlastDamage(
        projected, contact.pos, cfg.blastRadius, cfg.maxDamage, cfg.minDamageRatio, 'bomb', margin, false,
      ),
    };
  }
  return null;
}

export function stepBombsAndBlasts(
  combat: CombatState,
  dt: number,
  groundY: number,
  playerPos?: Vec3,
  groundHeightAt?: (x: number, z: number) => number,
): void {
  const ground = projectileGround(combat, groundHeightAt);
  stepBombs(combat.bombs, dt, groundY, (bomb) => {
    const contact = bombContact(combat, bomb, groundY, ground);
    if (!contact) return false;
    detonateBomb(combat, contact.pos, bomb.touchAssist ? BOMB_CONFIG.touchHitMargin : 0, playerPos);
    return true;
  }, ground);
}

function fireFlakShell(
  combat: CombatState,
  sourceIndex: number,
  player: PlayerState,
  rng: Rng,
  groundY: number,
  groundHeightAt?: (x: number, z: number) => number,
): void {
  const cfg = FLAK_CONFIG;
  const flak = combat.flaks[sourceIndex]!;
  const muzzle: Vec3 = { x: flak.pos.x, y: flak.pos.y + cfg.hitOffsetY, z: flak.pos.z };
  const tof = distVec3(muzzle, player.pos) / cfg.shellSpeed;
  const leadTime = tof * cfg.leadFactor;
  const offset = randomInSphere(rng, cfg.spreadMeters);
  const burstX = player.pos.x + player.velocity.x * leadTime + offset.x;
  const burstZ = player.pos.z + player.velocity.z * leadTime + offset.z;
  const surfaceY = groundHeightAt
    ? Math.max(groundY, groundHeightAt(burstX, burstZ))
    : groundY;
  const burstPos: Vec3 = {
    x: burstX,
    y: Math.max(
      surfaceY + cfg.minBurstHeight,
      player.pos.y + player.velocity.y * leadTime + offset.y,
    ),
    z: burstZ,
  };
  const toBurst = subVec3(burstPos, muzzle);
  const fuse = Math.max(0.5, lenVec3(toBurst) / cfg.shellSpeed);
  const dir = normalizeVec3(toBurst);

  let slot: FlakShellState | null = null;
  for (const s of combat.flakShells) {
    if (!s.active) {
      slot = s;
      break;
    }
  }
  if (!slot) slot = combat.flakShells[sourceIndex % combat.flakShells.length]!;
  slot.active = true;
  slot.pos.x = muzzle.x;
  slot.pos.y = muzzle.y;
  slot.pos.z = muzzle.z;
  slot.prevPos.x = muzzle.x;
  slot.prevPos.y = muzzle.y;
  slot.prevPos.z = muzzle.z;
  slot.vel.x = dir.x * cfg.shellSpeed;
  slot.vel.y = dir.y * cfg.shellSpeed;
  slot.vel.z = dir.z * cfg.shellSpeed;
  slot.fuseRemaining = fuse;
  slot.burstPos.x = burstPos.x;
  slot.burstPos.y = burstPos.y;
  slot.burstPos.z = burstPos.z;
  slot.burstRadius = cfg.burstRadius;
  slot.maxDamage = cfg.maxDamage;
  slot.sourceIndex = sourceIndex;
}

export function stepFlak(
  combat: CombatState,
  player: PlayerState,
  dt: number,
  rng: Rng,
  groundY: number,
  onPlayerDamage: (amount: number, source: 'flak') => void,
  groundHeightAt?: (x: number, z: number) => number,
): void {
  const cfg = FLAK_CONFIG;
  const canEngage = !player.isDead && !player.isOnGround;

  for (const flak of combat.flaks) {
    if (flak.destroyed) continue;
    const distToPlayer = distVec3(flak.pos, player.pos);
    if (flak.hidden) {
      if (!canEngage) continue;
      if (distToPlayer <= cfg.revealRange || (combat.strikeStarted && distToPlayer <= cfg.detectRange)) {
        revealFlak(combat, flak);
      } else {
        continue;
      }
    }
    if (!canEngage || distToPlayer > cfg.detectRange) {
      flak.fireTimer = cfg.firstShotDelaySec;
      continue;
    }
    flak.fireTimer -= dt;
    if (flak.fireTimer > 0) continue;
    flak.fireTimer = flakBarrageInterval(combat.timeSec, flak.index, cfg);
    flak.shotsFired += 1;
    fireFlakShell(combat, flak.index, player, rng, groundY, groundHeightAt);
  }

  for (const shell of combat.flakShells) {
    if (!shell.active) continue;
    shell.prevPos.x = shell.pos.x;
    shell.prevPos.y = shell.pos.y;
    shell.prevPos.z = shell.pos.z;
    shell.pos.x += shell.vel.x * dt;
    shell.pos.y += shell.vel.y * dt;
    shell.pos.z += shell.vel.z * dt;
    shell.fuseRemaining -= dt;
    if (shell.fuseRemaining > 0) continue;

    shell.active = false;
    shell.pos.x = shell.burstPos.x;
    shell.pos.y = shell.burstPos.y;
    shell.pos.z = shell.burstPos.z;
    pushExplosion(combat, 'flak', shell.burstPos);
    if (!player.isDead) {
      const d = distVec3(player.pos, shell.burstPos);
      if (d < cfg.shakeRange) {
        addShake(combat, cfg.shakeMax * (1 - d / cfg.shakeRange));
      }
      if (d < shell.burstRadius) {
        const dmg = blastDamageAt(d, shell.burstRadius, shell.maxDamage, cfg.minDamageRatio);
        if (dmg > 0) onPlayerDamage(dmg, 'flak');
      }
    }
  }
}
