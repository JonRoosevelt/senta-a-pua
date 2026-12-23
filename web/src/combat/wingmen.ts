import { WORLD_CONFIG } from '../core/config.ts';
import {
  DEG_TO_RAD,
  RAD_TO_DEG,
  clamp,
  damp,
  quatFromEulerYXZDeg,
  quatRotateVec,
  wrapDegrees,
} from '../core/math.ts';
import type { GameState, MissionState, PlayerState, Vec3 } from '../core/state.ts';
import { WINGMEN_CONFIG } from './config.ts';
import type { WingmanPhase, WingmanState } from './targets.ts';

const GROUND_Y = WORLD_CONFIG.runway.y;
const TAKEOFF_YAW_DEG = 180;
const JOIN_CAP_SPEED = 130;
const FORMATION_CAP_SPEED = 120;

function isCombatState(missionState: MissionState): boolean {
  return WINGMEN_CONFIG.combatStates.includes(missionState as string);
}

export function createWingmen(defs = WINGMEN_CONFIG.defs): WingmanState[] {
  return defs.map((def, index) => ({
    id: def.id,
    callsign: def.callsign,
    index,
    pos: { x: def.runwayX, y: WINGMEN_CONFIG.wheelY, z: def.runwayZ },
    prevPos: { x: def.runwayX, y: WINGMEN_CONFIG.wheelY, z: def.runwayZ },
    rotationDeg: { x: 0, y: TAKEOFF_YAW_DEG, z: 0 },
    prevRotationDeg: { x: 0, y: TAKEOFF_YAW_DEG, z: 0 },
    speed: 0,
    phase: 'GROUND',
    active: false,
    joined: false,
    weavePhase: def.weavePhase,
    slot: { x: def.slot.x, y: def.slot.y, z: def.slot.z },
  }));
}

// World position of the wingman formation slot in the player's local frame (+x right, +y up, +z behind).
export function wingmanSlotTarget(
  player: PlayerState,
  slot: Vec3,
  weaveX = 0,
  weaveY = 0,
): Vec3 {
  const q = quatFromEulerYXZDeg(player.rotationDeg.x, player.rotationDeg.y, 0);
  const off = quatRotateVec(q, { x: slot.x + weaveX, y: slot.y + weaveY, z: slot.z });
  return { x: player.pos.x + off.x, y: player.pos.y + off.y, z: player.pos.z + off.z };
}

function snapToSlot(w: WingmanState, player: PlayerState, missionState: MissionState): void {
  const target = wingmanSlotTarget(player, w.slot);
  w.pos.x = target.x;
  w.pos.y = target.y;
  w.pos.z = target.z;
  w.prevPos.x = target.x;
  w.prevPos.y = target.y;
  w.prevPos.z = target.z;
  w.rotationDeg.x = player.rotationDeg.x * 0.85;
  w.rotationDeg.y = player.rotationDeg.y;
  w.rotationDeg.z = player.rotationDeg.z * 0.85;
  w.prevRotationDeg.x = w.rotationDeg.x;
  w.prevRotationDeg.y = w.rotationDeg.y;
  w.prevRotationDeg.z = w.rotationDeg.z;
  w.speed = player.speed;
  w.active = true;
  w.joined = true;
  w.phase = isCombatState(missionState) ? 'COMBAT' : 'FORMATION';
}

// Called when a checkpoint spawns the flight mid-mission: wingmen start already in formation.
export function syncWingmenToCheckpoint(
  wingmen: WingmanState[],
  state: GameState,
  missionState: MissionState,
): void {
  if (missionState === 'TAKEOFF') return;
  for (const w of wingmen) snapToSlot(w, state.player, missionState);
}

function beginTakeoff(w: WingmanState): void {
  const def = WINGMEN_CONFIG.defs[w.index];
  if (!def) return;
  w.phase = 'TAKEOFF';
  w.active = true;
  w.joined = false;
  w.speed = 0;
  w.pos.x = def.runwayX;
  w.pos.y = WINGMEN_CONFIG.wheelY;
  w.pos.z = def.runwayZ;
  w.rotationDeg.x = 0;
  w.rotationDeg.y = TAKEOFF_YAW_DEG;
  w.rotationDeg.z = 0;
}

function dampAngleDeg(current: number, target: number, tau: number, dt: number): number {
  const delta = wrapDegrees(target - current);
  return wrapDegrees(current + damp(0, delta, tau, dt));
}

function stepTakeoff(w: WingmanState, player: PlayerState, dt: number): void {
  const cfg = WINGMEN_CONFIG;
  w.speed = clamp(w.speed + cfg.takeoffAccel * dt, 0, cfg.takeoffSpeed);
  w.pos.z += w.speed * dt;
  let pitchDeg = 0;
  if (w.speed >= cfg.takeoffClimbSpeed) {
    w.pos.y = Math.min(cfg.joinAltitude, w.pos.y + cfg.takeoffClimbRate * dt);
    pitchDeg = 11;
  }
  const floor = GROUND_Y + cfg.wheelY;
  w.pos.y = Math.max(floor, w.pos.y);
  w.rotationDeg.x = damp(w.rotationDeg.x, pitchDeg, 0.25, dt);
  w.rotationDeg.y = TAKEOFF_YAW_DEG;
  w.rotationDeg.z = damp(w.rotationDeg.z, 0, 0.3, dt);
  const reachedJoinAltitude = w.pos.y >= cfg.joinAltitude - 2;
  const caughtUp = w.pos.z >= player.pos.z - 180;
  if (reachedJoinAltitude || caughtUp || w.pos.z > 950) {
    w.phase = 'JOIN';
  }
}

function stepAirborne(
  w: WingmanState,
  player: PlayerState,
  missionState: MissionState,
  dt: number,
  groundHeightAt?: (x: number, z: number) => number,
): void {
  const cfg = WINGMEN_CONFIG;

  if (w.phase === 'COMBAT' && !isCombatState(missionState)) {
    w.phase = 'FORMATION';
    w.joined = true;
  } else if (w.phase === 'FORMATION' && isCombatState(missionState)) {
    w.phase = 'COMBAT';
  }

  let weaveX = 0;
  let weaveY = 0;
  let weaveBankDeg = 0;
  const def = cfg.defs[w.index];
  if (w.phase === 'COMBAT' && def) {
    w.weavePhase += def.weaveFreq * dt;
    weaveX = Math.sin(w.weavePhase) * def.weaveAmp;
    weaveY = Math.cos(w.weavePhase * 0.8) * def.weaveAmp * 0.35;
    weaveBankDeg = -Math.cos(w.weavePhase) * 15;
  }
  const target = wingmanSlotTarget(player, w.slot, weaveX, weaveY);
  const dx = target.x - w.pos.x;
  const dy = target.y - w.pos.y;
  const dz = target.z - w.pos.z;
  const dist = Math.hypot(dx, dy, dz);

  if (dist > cfg.snapDistance) {
    const savedPhase = w.phase;
    snapToSlot(w, player, missionState);
    if (savedPhase === 'JOIN') w.phase = isCombatState(missionState) ? 'COMBAT' : 'FORMATION';
    return;
  }

  const gain = w.phase === 'JOIN' ? cfg.joinGain : w.phase === 'COMBAT' ? cfg.combatGain : cfg.formationGain;
  const k = 1 - Math.exp(-gain * dt);
  let mx = dx * k;
  let my = dy * k;
  let mz = dz * k;
  const maxSpeed = w.phase === 'JOIN' ? JOIN_CAP_SPEED : FORMATION_CAP_SPEED;
  const moveMag = Math.hypot(mx, my, mz);
  const maxStep = maxSpeed * dt;
  if (moveMag > maxStep && moveMag > 1e-9) {
    const s = maxStep / moveMag;
    mx *= s;
    my *= s;
    mz *= s;
  }
  w.pos.x += mx;
  w.pos.y += my;
  w.pos.z += mz;

  const surfaceY = groundHeightAt ? Math.max(GROUND_Y, groundHeightAt(w.pos.x, w.pos.z)) : GROUND_Y;
  const floorY = surfaceY + cfg.groundClearance;
  if (w.pos.y < floorY) w.pos.y = floorY;

  const vx = mx / dt;
  const vy = my / dt;
  const vz = mz / dt;
  const hSpeed = Math.hypot(vx, vz);
  const targetYaw = hSpeed > 2 ? Math.atan2(-vx, -vz) * RAD_TO_DEG : player.rotationDeg.y;
  const targetPitch =
    player.rotationDeg.x * 0.8 + (Math.abs(vy) > 0.5 ? Math.atan2(vy, Math.max(hSpeed, 1)) * RAD_TO_DEG * 0.6 : 0);
  const targetRoll = clamp(player.rotationDeg.z * 0.75 + weaveBankDeg + (w.bankOffsetDeg ?? 0), -45, 45);
  w.rotationDeg.x = dampAngleDeg(w.rotationDeg.x, clamp(targetPitch, -40, 40), 0.22, dt);
  w.rotationDeg.y = dampAngleDeg(w.rotationDeg.y, targetYaw, 0.18, dt);
  w.rotationDeg.z = dampAngleDeg(w.rotationDeg.z, targetRoll, 0.2, dt);
  w.speed = clamp(Math.hypot(vx, vy, vz), 0, 140);

  if (w.phase === 'JOIN' && dist <= cfg.joinRadius) {
    w.joined = true;
    w.phase = isCombatState(missionState) ? 'COMBAT' : 'FORMATION';
  }
}

function stepDeparture(
  w: WingmanState,
  player: PlayerState,
  dt: number,
  groundHeightAt?: (x: number, z: number) => number,
): void {
  if (!w.active) return;
  const cfg = WINGMEN_CONFIG.departure;
  const turn = wrapDegrees(cfg.headingDeg - w.rotationDeg.y);
  w.rotationDeg.y = dampAngleDeg(w.rotationDeg.y, cfg.headingDeg, 2, dt);
  w.rotationDeg.z = damp(w.rotationDeg.z, clamp(turn * 0.4, -35, 35), 0.5, dt);
  w.speed = damp(w.speed, cfg.speed, 1, dt);
  w.rotationDeg.x = damp(w.rotationDeg.x, Math.atan2(cfg.climbRate, w.speed) * RAD_TO_DEG, 0.5, dt);
  const heading = w.rotationDeg.y * DEG_TO_RAD;
  w.pos.x -= Math.sin(heading) * w.speed * dt;
  w.pos.z -= Math.cos(heading) * w.speed * dt;
  const surfaceY = Math.max(GROUND_Y, groundHeightAt?.(w.pos.x, w.pos.z) ?? GROUND_Y);
  w.pos.y = Math.max(w.pos.y + cfg.climbRate * dt, surfaceY + WINGMEN_CONFIG.groundClearance);
  if (Math.hypot(w.pos.x - player.pos.x, w.pos.z - player.pos.z) >= cfg.retireDistance) w.active = false;
}

export function stepWingmen(
  wingmen: WingmanState[],
  state: GameState,
  missionState: MissionState,
  dt: number,
  groundHeightAt?: (x: number, z: number) => number,
): void {
  const cfg = WINGMEN_CONFIG;
  const player = state.player;
  for (const w of wingmen) {
    w.prevPos.x = w.pos.x;
    w.prevPos.y = w.pos.y;
    w.prevPos.z = w.pos.z;
    w.prevRotationDeg.x = w.rotationDeg.x;
    w.prevRotationDeg.y = w.rotationDeg.y;
    w.prevRotationDeg.z = w.rotationDeg.z;

    if (missionState === 'RETURN_TO_BASE') {
      stepDeparture(w, player, dt, groundHeightAt);
      continue;
    }

    switch (w.phase) {
      case 'GROUND': {
        const startingFromRunway =
          missionState === 'FORM_UP' && !player.isOnGround && player.pos.z < cfg.snapDelayZ;
        if (startingFromRunway) {
          beginTakeoff(w);
          stepTakeoff(w, player, dt);
        } else if (missionState !== 'TAKEOFF' && !player.isOnGround) {
          snapToSlot(w, player, missionState);
        }
        break;
      }
      case 'TAKEOFF':
        stepTakeoff(w, player, dt);
        break;
      case 'JOIN':
      case 'FORMATION':
      case 'COMBAT':
        stepAirborne(w, player, missionState, dt, groundHeightAt);
        break;
      default:
        break;
    }
  }
}

export function wingmanPhaseActive(phase: WingmanPhase): boolean {
  return phase !== 'GROUND';
}
