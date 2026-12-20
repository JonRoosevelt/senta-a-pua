import { WORLD_CONFIG } from './config.ts';
import { getStateLabel, type CheckpointId, type MissionState } from '../mission/states.ts';
import type { SaveSnapshotV1 } from '../save/saveSchema.ts';

export type { CheckpointId, MissionState };
export { getStateLabel };

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type Screen =
  | 'boot'
  | 'menu'
  | 'briefing'
  | 'mission'
  | 'out_of_ordnance'
  | 'debrief'
  | 'game_over'
  | 'victory';

export type SaveStatus = 'none' | 'valid' | 'invalid';

export interface PlayerState {
  pos: Vec3;
  prevPos: Vec3;
  rotationDeg: Vec3;
  prevRotationDeg: Vec3;
  velocity: Vec3;
  speed: number;
  throttle: number;
  altitudeY: number;
  altitudeAgl: number;
  health: number;
  maxHealth: number;
  ammo: number;
  maxAmmo: number;
  isOnGround: boolean;
  takeoffMode: boolean;
  isDead: boolean;
  propAngle: number;
  prevPropAngle: number;
  lookYawDeg: number;
  prevLookYawDeg: number;
  crashGraceTimer: number;
  pitchRate: number;
  rollRate: number;
}

export interface MissionRuntimeState {
  screen: Screen;
  paused: boolean;
  state: MissionState;
  stateLabel: string;
  checkpointId: CheckpointId | '';
  checkpointLabel: string;
  deathsAtCheckpoint: number;
  maxDeathsAtCheckpoint: number;
  deathsTotal: number;
  pilotIndex: number;
  pilotsRemaining: number;
  pilotsLostThisMission: number;
  deadPilots: string[];
  score: number;
  missionIndex: number;
  campaignStarted: boolean;
  hasPendingRestore: boolean;
  pendingCheckpointId: string;
  pendingSnapshot: SaveSnapshotV1 | null;
  objectives: {
    progress: Record<string, number>;
    completed: string[];
  };
  missionTimeMs: number;
  simTimeMs: number;
  timeScale: number;
  invincible: boolean;
  rngSeed: number;
  touchAssist: boolean;
  invertPitch: boolean;
  outOfBounds: boolean;
  outOfBoundsCountdownSec: number;
  returnHeadingDeg: number;
  reconActive: boolean;
}

export interface SaveRuntimeState {
  status: SaveStatus;
  fileExists: boolean;
  lastCheckpointId: CheckpointId | '';
  lastCheckpointState: MissionState | '';
  continueVisible: boolean;
  invalidSaveNotice: boolean;
  completedNotice: boolean;
  lastWriteOk: boolean | null;
  lastWriteAt: number | null;
  writeCount: number;
  savedAt: number | null;
  schemaVersion: number | null;
  storage: 'localStorage' | 'unavailable';
}

export interface InterpolatedPlayerRender {
  pos: Vec3;
  rotationDeg: Vec3;
  propAngle: number;
  speed: number;
  throttle: number;
  altitudeAgl: number;
  health: number;
  maxHealth: number;
  ammo: number;
  maxAmmo: number;
  isDead: boolean;
  lookYawDeg: number;
}

export interface WorldRenderState {
  player: InterpolatedPlayerRender;
  screen: Screen;
  missionState: MissionState;
  simTimeSec: number;
  shakeIntensity: number;
}

export interface GameState {
  player: PlayerState;
  mission: MissionRuntimeState;
  save: SaveRuntimeState;
}

export interface SimulationHooks {
  onFixedUpdate?: (state: GameState, dt: number) => void;
  onJumpToCheckpoint?: (id: string) => boolean;
  onKillPlayer?: () => void;
  onDirectRun?: () => void;
  onTriggerRecon?: () => boolean;
  onSkipCutscene?: () => boolean;
  onShowSlide?: (index: number) => boolean;
}

function cloneVec3(v: Vec3): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

export function createInitialGameState(): GameState {
  const spawnPos = cloneVec3(WORLD_CONFIG.spawn.takeoffPos);
  const spawnRot = cloneVec3(WORLD_CONFIG.spawn.takeoffRotationDeg);

  return {
    player: {
      pos: spawnPos,
      prevPos: cloneVec3(spawnPos),
      rotationDeg: spawnRot,
      prevRotationDeg: cloneVec3(spawnRot),
      velocity: { x: 0, y: 0, z: 0 },
      speed: 0,
      throttle: 0.32,
      altitudeY: spawnPos.y,
      altitudeAgl: Math.max(0, spawnPos.y - WORLD_CONFIG.runway.y - WORLD_CONFIG.spawn.wheelHeight),
      health: WORLD_CONFIG.mission.maxHealth,
      maxHealth: WORLD_CONFIG.mission.maxHealth,
      ammo: WORLD_CONFIG.mission.maxAmmo,
      maxAmmo: WORLD_CONFIG.mission.maxAmmo,
      isOnGround: true,
      takeoffMode: true,
      isDead: false,
      propAngle: 0,
      prevPropAngle: 0,
      lookYawDeg: 0,
      prevLookYawDeg: 0,
      crashGraceTimer: 0,
      pitchRate: 0,
      rollRate: 0,
    },
    mission: {
      screen: 'menu',
      paused: false,
      state: 'TAKEOFF',
      stateLabel: getStateLabel('TAKEOFF'),
      checkpointId: '',
      checkpointLabel: '',
      deathsAtCheckpoint: 0,
      maxDeathsAtCheckpoint: WORLD_CONFIG.mission.maxDeathsAtCheckpoint,
      deathsTotal: 0,
      pilotIndex: 0,
      pilotsRemaining: WORLD_CONFIG.mission.totalPilots,
      pilotsLostThisMission: 0,
      deadPilots: [],
      score: 0,
      missionIndex: 0,
      campaignStarted: false,
      hasPendingRestore: false,
      pendingCheckpointId: '',
      pendingSnapshot: null,
      objectives: { progress: {}, completed: [] },
      missionTimeMs: 0,
      simTimeMs: 0,
      timeScale: 1,
      invincible: false,
      rngSeed: 19441106,
      touchAssist: false,
      invertPitch: false,
      outOfBounds: false,
      outOfBoundsCountdownSec: WORLD_CONFIG.operationsArea.countdownSec,
      returnHeadingDeg: 0,
      reconActive: false,
    },
    save: {
      status: 'none',
      fileExists: false,
      lastCheckpointId: '',
      lastCheckpointState: '',
      continueVisible: false,
      invalidSaveNotice: false,
      completedNotice: false,
      lastWriteOk: null,
      lastWriteAt: null,
      writeCount: 0,
      savedAt: null,
      schemaVersion: null,
      storage: 'localStorage',
    },
  };
}

export function snapshotPlayerPrevious(player: PlayerState): void {
  player.prevPos.x = player.pos.x;
  player.prevPos.y = player.pos.y;
  player.prevPos.z = player.pos.z;
  player.prevRotationDeg.x = player.rotationDeg.x;
  player.prevRotationDeg.y = player.rotationDeg.y;
  player.prevRotationDeg.z = player.rotationDeg.z;
  player.prevPropAngle = player.propAngle;
  player.prevLookYawDeg = player.lookYawDeg;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngleDeg(a: number, b: number, t: number): number {
  let delta = ((b - a + 540) % 360) - 180;
  if (delta < -180) delta += 360;
  return a + delta * t;
}

export function buildWorldRenderState(
  state: GameState,
  alpha: number,
  out?: WorldRenderState,
  shakeIntensity = 0,
): WorldRenderState {
  const t = Math.max(0, Math.min(1, alpha));
  const p = state.player;
  const target: WorldRenderState = out ?? {
    player: {
      pos: { x: 0, y: 0, z: 0 },
      rotationDeg: { x: 0, y: 0, z: 0 },
      propAngle: 0,
      speed: 0,
      throttle: 0,
      altitudeAgl: 0,
      health: p.maxHealth,
      maxHealth: p.maxHealth,
      ammo: p.maxAmmo,
      maxAmmo: p.maxAmmo,
      isDead: false,
      lookYawDeg: 0,
    },
    screen: state.mission.screen,
    missionState: state.mission.state,
    simTimeSec: 0,
    shakeIntensity: 0,
  };

  target.player.pos.x = lerp(p.prevPos.x, p.pos.x, t);
  target.player.pos.y = lerp(p.prevPos.y, p.pos.y, t);
  target.player.pos.z = lerp(p.prevPos.z, p.pos.z, t);
  target.player.rotationDeg.x = lerpAngleDeg(p.prevRotationDeg.x, p.rotationDeg.x, t);
  target.player.rotationDeg.y = lerpAngleDeg(p.prevRotationDeg.y, p.rotationDeg.y, t);
  target.player.rotationDeg.z = lerpAngleDeg(p.prevRotationDeg.z, p.rotationDeg.z, t);
  target.player.propAngle = lerp(p.prevPropAngle, p.propAngle, t);
  target.player.speed = p.speed;
  target.player.throttle = p.throttle;
  target.player.altitudeAgl = p.altitudeAgl;
  target.player.health = p.health;
  target.player.maxHealth = p.maxHealth;
  target.player.ammo = p.ammo;
  target.player.maxAmmo = p.maxAmmo;
  target.player.isDead = p.isDead;
  target.player.lookYawDeg = lerp(p.prevLookYawDeg, p.lookYawDeg, t);
  target.screen = state.mission.screen;
  target.missionState = state.mission.state;
  target.simTimeSec = state.mission.simTimeMs / 1000;
  target.shakeIntensity = Number.isFinite(shakeIntensity)
    ? Math.max(0, Math.min(1, shakeIntensity))
    : 0;

  return target;
}

export function stepIdleBootstrap(state: GameState, dt: number): void {
  snapshotPlayerPrevious(state.player);
  // Idle propeller rotation (~18 rad/s at idle throttle) until Caio's flight model plugs in.
  const rpmRadPerSec = 14 + state.player.throttle * 42;
  state.player.propAngle += rpmRadPerSec * dt;
  state.mission.simTimeMs += dt * 1000;
}
