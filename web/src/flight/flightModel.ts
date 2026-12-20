import type { FlightInput } from '../core/input.ts';
import {
  DEG_TO_RAD,
  RAD_TO_DEG,
  clamp,
  clamp01,
  damp,
  moveToward,
  quatFromAxisAngle,
  quatFromEulerYXZDeg,
  quatMul,
  quatNormalize,
  quatRotateVec,
  quatToEulerYXZDeg,
  smoothstep,
  type Quat,
} from '../core/math.ts';
import type { PlayerState, Vec3 } from '../core/state.ts';
import { FLIGHT_CONFIG } from './config.ts';

const FORWARD_LOCAL: Vec3 = { x: 0, y: 0, z: -1 };
const RIGHT_LOCAL: Vec3 = { x: 1, y: 0, z: 0 };
const UP_LOCAL: Vec3 = { x: 0, y: 1, z: 0 };

export interface FlightStepOptions {
  groundY: number;
  groundHeightAt?: (x: number, z: number) => number;
  invincible?: boolean;
  assist?: boolean;
}

export interface FlightStepResult {
  crashed: boolean;
  liftedOff: boolean;
  stallAmount: number;
}

function groundThrustFraction(throttle: number): number {
  const idle = FLIGHT_CONFIG.idleThrottle;
  return clamp01((throttle - idle) / (1 - idle));
}

export function computePropSpinRate(throttle: number, speed: number): number {
  const cfg = FLIGHT_CONFIG;
  const tEff = Math.pow(clamp01(throttle), 1.35);
  const speedNorm = clamp01(Math.max(0, speed) / cfg.hardMaxSpeed);
  return cfg.propIdleRadPerSec + cfg.propDriveRadPerSec * tEff + cfg.propAirspeedRadPerSec * speedNorm;
}

function advancePropeller(player: PlayerState, dt: number): void {
  if (player.isDead) return;
  player.propAngle += computePropSpinRate(player.throttle, player.speed) * dt;
}

function updateLook(player: PlayerState, input: FlightInput, dt: number): void {
  const target = clamp(input.lookYaw, -1, 1) * FLIGHT_CONFIG.lookMaxDeg;
  player.lookYawDeg = moveToward(player.lookYawDeg, target, FLIGHT_CONFIG.lookSpeedDegPerSec * dt);
}

function stepGroundRoll(
  player: PlayerState,
  input: FlightInput,
  dt: number,
  groundY: number,
  effThrottle: number,
  assist: boolean,
  groundHeightAt?: (x: number, z: number) => number,
): FlightStepResult {
  const cfg = FLIGHT_CONFIG;

  let accel = cfg.groundThrustAccel * effThrottle - cfg.groundDragK * player.speed * player.speed;
  if (effThrottle <= 0) accel -= cfg.rollingFriction;
  if (player.speed <= 0 && accel < 0) accel = 0;
  player.speed = clamp(player.speed + accel * dt, 0, cfg.maxSpeed);

  const canRotate = player.speed >= cfg.takeoffRotateSpeed;
  const pitchCmd = assist ? Math.max(clamp(input.pitch, -1, 1), cfg.assistTakeoffRotatePitch) : clamp(input.pitch, -1, 1);
  const targetPitchRate = canRotate ? pitchCmd * cfg.groundPitchRate : 0;
  player.pitchRate = damp(player.pitchRate, targetPitchRate, cfg.pitchDampingTau, dt);
  player.rollRate = 0;

  let pitchDeg = player.rotationDeg.x + player.pitchRate * RAD_TO_DEG * dt;
  pitchDeg = clamp(pitchDeg, 0, cfg.maxGroundPitchDeg);
  if (!canRotate && pitchDeg > 0) {
    pitchDeg = Math.max(0, pitchDeg - cfg.groundNoseRelaxRate * RAD_TO_DEG * dt);
  }
  player.rotationDeg.x = pitchDeg;
  player.rotationDeg.z = 0;

  const yawRad = player.rotationDeg.y * DEG_TO_RAD;
  const fwdX = -Math.sin(yawRad);
  const fwdZ = -Math.cos(yawRad);

  player.pos.x += fwdX * player.speed * dt;
  player.pos.z += fwdZ * player.speed * dt;
  const surfaceY = groundHeightAt
    ? Math.max(groundY, groundHeightAt(player.pos.x, player.pos.z))
    : groundY;
  player.pos.y = surfaceY + cfg.wheelHeight;

  player.velocity.x = fwdX * player.speed;
  player.velocity.y = 0;
  player.velocity.z = fwdZ * player.speed;

  let liftedOff = false;
  const noseUp = Math.sin(player.rotationDeg.x * DEG_TO_RAD);
  if (player.speed >= cfg.takeoffClimbSpeed && noseUp > cfg.liftoffNoseUpMin) {
    liftedOff = true;
    player.isOnGround = false;
    player.takeoffMode = false;
    player.crashGraceTimer = cfg.crashGraceSeconds;
    const q = quatFromEulerYXZDeg(player.rotationDeg.x, player.rotationDeg.y, 0);
    const fwd = quatRotateVec(q, FORWARD_LOCAL);
    player.velocity.x = fwd.x * player.speed;
    player.velocity.y = fwd.y * player.speed;
    player.velocity.z = fwd.z * player.speed;
  }

  player.altitudeY = player.pos.y;
  player.altitudeAgl = 0;
  advancePropeller(player, dt);
  return { crashed: false, liftedOff, stallAmount: 0 };
}

function stepAirborne(
  player: PlayerState,
  input: FlightInput,
  dt: number,
  groundY: number,
  invincible: boolean,
  assist: boolean,
  groundHeightAt?: (x: number, z: number) => number,
): FlightStepResult {
  const cfg = FLIGHT_CONFIG;
  const speed0 = player.speed;

  const eff = clamp(speed0 / cfg.controlRefSpeed, cfg.minControlEffectiveness, 1);
  const lift = smoothstep(cfg.minAirSpeed, cfg.liftFullSpeed, speed0);
  const stallAmount = 1 - lift;

  let q: Quat = quatFromEulerYXZDeg(
    player.rotationDeg.x,
    player.rotationDeg.y,
    player.rotationDeg.z,
  );

  const right0 = quatRotateVec(q, RIGHT_LOCAL);
  const bankSin = clamp(-right0.y, -1, 1);
  const pitchCmd = clamp(input.pitch, -1, 1);
  const rollCmd = clamp(input.roll, -1, 1);
  const stickCentered = 0.06;

  let pitchTarget: number;
  let rollTarget: number;
  if (assist && Math.abs(rollCmd) < stickCentered) {
    const up = quatRotateVec(q, UP_LOCAL);
    const inverted = up.y < 0.05;
    const levelRate = inverted
      ? cfg.assistRollLevelRate
      : -bankSin * cfg.assistRollLevelGain;
    rollTarget = clamp(levelRate, -cfg.assistRollLevelRate, cfg.assistRollLevelRate) * eff;
  } else {
    rollTarget = rollCmd * cfg.rollSpeed * eff;
  }
  if (assist && Math.abs(pitchCmd) < stickCentered) {
    const targetPitchDeg =
      player.altitudeAgl < cfg.assistLowAltitudeM
        ? cfg.assistClimbPitchDeg
        : cfg.assistCruisePitchDeg;
    const errRad = (targetPitchDeg - player.rotationDeg.x) * DEG_TO_RAD;
    const levelRate = clamp(
      errRad * cfg.assistPitchLevelGain,
      -cfg.assistPitchLevelMaxRate,
      cfg.assistPitchLevelMaxRate,
    );
    pitchTarget = levelRate - stallAmount * cfg.stallNoseDropRate;
  } else {
    pitchTarget = pitchCmd * cfg.pitchSpeed * eff - stallAmount * cfg.stallNoseDropRate;
  }
  player.pitchRate = damp(player.pitchRate, pitchTarget, cfg.pitchDampingTau, dt);
  player.rollRate = damp(player.rollRate, rollTarget, cfg.rollDampingTau, dt);

  const speedFactor = clamp(
    cfg.turnRefSpeed / Math.max(speed0, cfg.minAirSpeed * 0.5),
    0.55,
    1.8,
  );
  const yawRightRate =
    cfg.bankTurnCoupling * bankSin * speedFactor * eff + clamp(input.yaw, -1, 1) * cfg.yawSpeed * eff;

  // Body-axis roll (about forward -Z) and pitch (about +X), world-up yaw for banked turns.
  q = quatMul(q, quatFromAxisAngle(0, 0, -1, player.rollRate * dt));
  q = quatMul(q, quatFromAxisAngle(1, 0, 0, player.pitchRate * dt));
  if (yawRightRate !== 0) {
    q = quatMul(quatFromAxisAngle(0, 1, 0, -yawRightRate * dt), q);
  }
  q = quatNormalize(q);

  const forward = quatRotateVec(q, FORWARD_LOCAL);

  const thrustFraction = clamp01(player.throttle);
  const dv =
    cfg.maxThrustAccel * thrustFraction * dt -
    cfg.dragK * speed0 * speed0 * dt -
    cfg.gravity * forward.y * cfg.climbEnergyFactor * dt;
  player.speed = clamp(speed0 + dv, 0, cfg.hardMaxSpeed);

  const sagY = -stallAmount * cfg.stallSinkRate;
  player.velocity.x = forward.x * player.speed;
  player.velocity.y = forward.y * player.speed + sagY;
  player.velocity.z = forward.z * player.speed;

  player.pos.x += player.velocity.x * dt;
  player.pos.y += player.velocity.y * dt;
  player.pos.z += player.velocity.z * dt;

  let crashed = false;
  const surfaceY = groundHeightAt
    ? Math.max(groundY, groundHeightAt(player.pos.x, player.pos.z))
    : groundY;
  const floorY = surfaceY + cfg.wheelHeight;
  if (player.pos.y <= floorY) {
    player.pos.y = floorY;
    if (invincible || player.crashGraceTimer > 0) {
      if (player.velocity.y < 0) player.velocity.y = 0;
    } else {
      crashed = true;
    }
  }

  if (player.crashGraceTimer > 0) {
    player.crashGraceTimer = Math.max(0, player.crashGraceTimer - dt);
  }

  quatToEulerYXZDeg(q, player.rotationDeg);
  player.altitudeY = player.pos.y;
  player.altitudeAgl = Math.max(0, player.pos.y - floorY);
  advancePropeller(player, dt);

  return { crashed, liftedOff: false, stallAmount };
}

// Pure fixed-step flight integrator. Caller snapshots prev fields before invoking.
export function stepPlayerFlight(
  player: PlayerState,
  input: FlightInput,
  dt: number,
  options: FlightStepOptions,
): FlightStepResult {
  const cfg = FLIGHT_CONFIG;

  const assist = Boolean(options.assist);
  const throttleIn = clamp(input.throttleDelta, -1, 1);
  if (throttleIn !== 0) {
    player.throttle = clamp(player.throttle + throttleIn * cfg.throttleRate * dt, 0, 1);
  }
  if (assist && player.isOnGround && throttleIn >= 0 && player.throttle < cfg.assistAutoTakeoffThrottle) {
    player.throttle = Math.min(
      cfg.assistAutoTakeoffThrottle,
      player.throttle + cfg.assistAutoTakeoffRate * dt,
    );
  }
  updateLook(player, input, dt);

  if (player.isOnGround) {
    return stepGroundRoll(
      player,
      input,
      dt,
      options.groundY,
      groundThrustFraction(player.throttle),
      assist,
      options.groundHeightAt,
    );
  }
  return stepAirborne(
    player,
    input,
    dt,
    options.groundY,
    Boolean(options.invincible),
    assist,
    options.groundHeightAt,
  );
}
