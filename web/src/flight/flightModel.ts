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
  wrapDegrees,
  type Quat,
} from '../core/math.ts';
import type { PlayerState, Vec3 } from '../core/state.ts';
import { FLIGHT_CONFIG } from './config.ts';

const FORWARD_LOCAL: Vec3 = { x: 0, y: 0, z: -1 };
const RIGHT_LOCAL: Vec3 = { x: 1, y: 0, z: 0 };
const UP_LOCAL: Vec3 = { x: 0, y: 1, z: 0 };

export interface FlightRunway {
  center: Readonly<Vec3>;
  headingDeg: number;
  length: number;
  width: number;
}

export interface FlightStepOptions {
  runway?: FlightRunway;
  groundY: number;
  groundHeightAt?: (x: number, z: number) => number;
  invincible?: boolean;
  assist?: boolean;
}

export interface FlightStepResult {
  crashed: boolean;
  liftedOff: boolean;
  stallAmount: number;
  runwayStatus?: 'touchdown' | 'rollout' | 'stopped';
}

function insideRunway(runway: FlightRunway, x: number, z: number): boolean {
  const dx = x - runway.center.x;
  const dz = z - runway.center.z;
  const yaw = runway.headingDeg * DEG_TO_RAD;
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  return Math.abs(dx * cos - dz * sin) <= runway.width * 0.5
    && Math.abs(dx * sin + dz * cos) <= runway.length * 0.5;
}

function terrainY(options: FlightStepOptions, x: number, z: number): number {
  return Math.max(options.groundY, options.groundHeightAt?.(x, z) ?? options.groundY);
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
  options: FlightStepOptions,
): FlightStepResult {
  const cfg = FLIGHT_CONFIG;
  const { runway } = options;
  const rollout = Boolean(runway && !player.takeoffMode);
  const effThrottle = groundThrustFraction(player.throttle);

  let accel = cfg.groundThrustAccel * effThrottle - cfg.groundDragK * player.speed * player.speed;
  if (effThrottle <= 0) accel -= rollout ? cfg.runway.idleBrakeAccel : cfg.rollingFriction;
  if (player.speed <= 0 && accel < 0) accel = 0;
  player.speed = clamp(player.speed + accel * dt, 0, cfg.maxSpeed);

  const canRotate = !rollout && player.speed >= cfg.takeoffRotateSpeed;
  const manualPitch = clamp(input.pitch, -1, 1);
  const pitchCmd = options.assist && !runway
    ? Math.max(manualPitch, cfg.assistTakeoffRotatePitch)
    : manualPitch;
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

  if (runway) {
    const steer = clamp(input.yaw || input.roll, -1, 1);
    const authority = clamp01(player.speed / cfg.runway.fullSteeringSpeed);
    player.rotationDeg.y = wrapDegrees(player.rotationDeg.y - steer * authority * cfg.runway.steerRateDeg * dt);
  }
  const yawRad = player.rotationDeg.y * DEG_TO_RAD;
  const fwdX = -Math.sin(yawRad);
  const fwdZ = -Math.cos(yawRad);

  player.pos.x += fwdX * player.speed * dt;
  player.pos.z += fwdZ * player.speed * dt;
  const ground = terrainY(options, player.pos.x, player.pos.z);
  const stripY = runway && ground <= runway.center.y && insideRunway(runway, player.pos.x, player.pos.z)
    ? runway.center.y
    : undefined;
  const onStrip = stripY !== undefined;
  player.pos.y = (stripY ?? ground) + cfg.wheelHeight;

  player.velocity.x = fwdX * player.speed;
  player.velocity.y = 0;
  player.velocity.z = fwdZ * player.speed;

  let liftedOff = false;
  const noseUp = Math.sin(player.rotationDeg.x * DEG_TO_RAD);
  if ((!runway || onStrip) && !rollout && player.speed >= cfg.takeoffClimbSpeed && noseUp > cfg.liftoffNoseUpMin) {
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
  const result: FlightStepResult = { crashed: Boolean(runway && !onStrip && !options.invincible), liftedOff, stallAmount: 0 };
  if (rollout && onStrip) result.runwayStatus = player.speed === 0 ? 'stopped' : 'rollout';
  return result;
}

function stepAirborne(
  player: PlayerState,
  input: FlightInput,
  dt: number,
  options: FlightStepOptions,
): FlightStepResult {
  const cfg = FLIGHT_CONFIG;
  const { assist, runway } = options;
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
    let targetPitchDeg: number = player.altitudeAgl < cfg.assistLowAltitudeM
      ? cfg.assistClimbPitchDeg
      : cfg.assistCruisePitchDeg;
    if (runway && !player.takeoffMode && player.throttle < cfg.runway.assistGoAroundThrottle) {
      targetPitchDeg = cfg.runway.assistFinalPitchDeg;
    }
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

  const startY = player.pos.y;
  player.pos.x += player.velocity.x * dt;
  player.pos.y += player.velocity.y * dt;
  player.pos.z += player.velocity.z * dt;

  quatToEulerYXZDeg(q, player.rotationDeg);
  const ground = terrainY(options, player.pos.x, player.pos.z);
  let surfaceY = ground;
  let touchdown = false;
  if (runway && ground <= runway.center.y) {
    if (insideRunway(runway, player.pos.x, player.pos.z)) surfaceY = runway.center.y;

    // ponytail: A single wheel-plane point models contact. Sloped strips need separate gear contacts.
    const wheelY = runway.center.y + cfg.wheelHeight;
    if (player.velocity.y < 0 && startY >= wheelY && player.pos.y <= wheelY) {
      const secondsAfterContact = (player.pos.y - wheelY) / player.velocity.y;
      const x = player.pos.x - player.velocity.x * secondsAfterContact;
      const z = player.pos.z - player.velocity.z * secondsAfterContact;
      if (insideRunway(runway, x, z) && terrainY(options, x, z) <= runway.center.y) {
        surfaceY = runway.center.y;
        player.pos.x = x;
        player.pos.z = z;
        const limits = cfg.runway;
        touchdown = player.speed >= cfg.liftFullSpeed && player.speed <= limits.maxTouchdownSpeed
          && player.velocity.y >= -limits.maxSinkSpeed
          && Math.abs(player.rotationDeg.z) <= limits.maxBankDeg
          && Math.abs(wrapDegrees(player.rotationDeg.y - runway.headingDeg)) <= limits.maxHeadingErrorDeg;
      }
    }
  }
  const floorY = surfaceY + cfg.wheelHeight;
  let crashed = false;
  if (touchdown) {
    player.isOnGround = true;
    player.takeoffMode = false;
    player.crashGraceTimer = 0;
    player.speed = Math.hypot(player.velocity.x, player.velocity.z);
    player.velocity.y = 0;
    player.pos.y = floorY;
  } else if (player.pos.y <= floorY) {
    player.pos.y = floorY;
    if (options.invincible || player.crashGraceTimer > 0) {
      if (player.velocity.y < 0) player.velocity.y = 0;
    } else {
      crashed = true;
    }
  }

  if (player.crashGraceTimer > 0) {
    player.crashGraceTimer = Math.max(0, player.crashGraceTimer - dt);
  }

  player.altitudeY = player.pos.y;
  player.altitudeAgl = Math.max(0, player.pos.y - floorY);
  advancePropeller(player, dt);

  const result: FlightStepResult = { crashed, liftedOff: false, stallAmount };
  if (touchdown) result.runwayStatus = 'touchdown';
  return result;
}

// Pure fixed-step flight integrator. Caller snapshots prev fields before invoking.
export function stepPlayerFlight(
  player: PlayerState,
  input: FlightInput,
  dt: number,
  options: FlightStepOptions,
): FlightStepResult {
  const cfg = FLIGHT_CONFIG;

  const throttleIn = clamp(input.throttleDelta, -1, 1);
  if (throttleIn !== 0) {
    player.throttle = clamp(player.throttle + throttleIn * cfg.throttleRate * dt, 0, 1);
  }
  if (options.assist && !options.runway && player.isOnGround && throttleIn >= 0 && player.throttle < cfg.assistAutoTakeoffThrottle) {
    player.throttle = Math.min(
      cfg.assistAutoTakeoffThrottle,
      player.throttle + cfg.assistAutoTakeoffRate * dt,
    );
  }
  updateLook(player, input, dt);

  return player.isOnGround
    ? stepGroundRoll(player, input, dt, options)
    : stepAirborne(player, input, dt, options);
}
