// Single tunable flight table. Every handling change belongs here, not in flightModel.ts.
export const FLIGHT_CONFIG = {
  // HUD speed scale: 65 m/s -> 480 MPH, 20 m/s -> ~148 MPH.
  hudMphScale: 480 / 65,

  gravity: 9.81,

  // Airspeed envelope (m/s)
  maxSpeed: 65, // full-throttle level top speed
  hardMaxSpeed: 82, // dive terminal cap
  minAirSpeed: 20, // stall onset
  liftFullSpeed: 31, // full lift restored here
  controlRefSpeed: 40, // full control authority at/above this airspeed
  minControlEffectiveness: 0.28,

  // Throttle lever (0..1)
  throttleRate: 0.65, // lever travel per second
  idleThrottle: 0.34, // below this no ground thrust (parked hold at spawn throttle 0.32)

  // Engine / drag (airborne)
  maxThrustAccel: 14.0, // m/s^2 at full throttle
  dragK: 14.0 / (65 * 65), // = maxThrustAccel / maxSpeed^2 so full throttle balances drag at maxSpeed
  climbEnergyFactor: 0.9, // gravity along flight path: climbing bleeds speed, diving gains it

  // Ground roll & takeoff
  groundThrustAccel: 6.2, // m/s^2 at full throttle on the runway
  groundDragK: 0.0006,
  rollingFriction: 1.5, // m/s^2 when the lever is at/below idleThrottle
  takeoffRotateSpeed: 35, // m/s: nose wheel rotation unlocks here
  takeoffClimbSpeed: 42, // m/s: liftoff speed when nose is up
  liftoffNoseUpMin: 0.05, // forward.y threshold (~2.9 deg nose up)
  groundPitchRate: 0.55, // rad/s while rotating on the ground
  maxGroundPitchDeg: 14, // rotation clamp before liftoff
  groundNoseRelaxRate: 0.6, // rad/s settle back to level below rotate speed
  wheelHeight: 1.5, // pivot-to-ground distance; spawn y = runway.y + wheelHeight = 1.6
  crashGraceSeconds: 2.5, // post-takeoff immunity before ground contact kills

  runway: {
    steerRateDeg: 24,
    fullSteeringSpeed: 12,
    maxTouchdownSpeed: 48,
    maxSinkSpeed: 4.5,
    maxBankDeg: 12,
    maxHeadingErrorDeg: 12,
    idleBrakeAccel: 3.2,
    landingMarginM: 40,
    assistFinalPitchDeg: -3,
    assistGoAroundThrottle: 0.65,
  },

  // Attitude control
  pitchSpeed: 1.25, // rad/s (positive = nose up)
  rollSpeed: 2.3, // rad/s (positive = roll right)
  yawSpeed: 0.7, // rad/s rudder axis (gamepad right stick)
  pitchDampingTau: 0.12, // s
  rollDampingTau: 0.12, // s
  bankTurnCoupling: 0.95, // rad/s yaw rate at 90 deg bank at turnRefSpeed
  turnRefSpeed: 45, // m/s reference for banked turn rate
  stallNoseDropRate: 0.9, // rad/s nose-down torque at zero lift
  stallSinkRate: 20, // m/s downward drift at zero lift

  // Mobile/touch assist (opt-in via FlightStepOptions.assist)
  assistRollLevelRate: 0.95, // rad/s max wings-level roll rate when stick is centered
  assistRollLevelGain: 2.6, // 1/s proportional bank -> roll rate
  assistPitchLevelGain: 1.4, // 1/s proportional pitch error -> pitch rate
  assistPitchLevelMaxRate: 0.42, // rad/s
  assistCruisePitchDeg: 2.5, // gentle climb target when stick is centered
  assistClimbPitchDeg: 6.0, // climb-out target below assistLowAltitudeM
  assistLowAltitudeM: 45,
  assistAutoTakeoffThrottle: 1.0,
  assistAutoTakeoffRate: 0.9, // lever travel/s on the ground during auto takeoff
  assistTakeoffRotatePitch: 0.55, // auto nose-up command once rotate speed is reached

  // Free look
  lookMaxDeg: 60,
  lookSpeedDegPerSec: 340, // ~ Godot LOOK_SPEED 6 rad/s

  // Propeller animation
  propIdleRadPerSec: 5.5,
  propDriveRadPerSec: 40,
  propAirspeedRadPerSec: 22,
} as const;

export function hudSpeedMph(speedMetersPerSecond: number): number {
  return Math.max(0, speedMetersPerSecond) * FLIGHT_CONFIG.hudMphScale;
}
