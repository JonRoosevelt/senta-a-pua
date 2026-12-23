import { DEG_TO_RAD } from '../core/math.ts';
import type { PlayerState } from '../core/state.ts';
import { FLIGHT_CONFIG } from '../flight/config.ts';
import type { FlightRunway } from '../flight/flightModel.ts';

export function needsRunwayGoAround(runway: FlightRunway, player: PlayerState): boolean {
  if (player.isOnGround) return false;
  const { groundDragK, wheelHeight, runway: limits } = FLIGHT_CONFIG;
  const yaw = runway.headingDeg * DEG_TO_RAD;
  const along = (player.pos.x - runway.center.x) * -Math.sin(yaw) +
    (player.pos.z - runway.center.z) * -Math.cos(yaw);
  const remaining = runway.length / 2 - along;
  const height = Math.max(0, player.pos.y - runway.center.y - wheelHeight);
  // Integrate the ground roll with both idle braking and quadratic drag.
  const roll = Math.log1p(groundDragK * player.speed ** 2 / limits.idleBrakeAccel) / (2 * groundDragK);
  const descent = player.speed * height / limits.maxSinkSpeed;
  return remaining <= descent + roll + limits.landingMarginM;
}
