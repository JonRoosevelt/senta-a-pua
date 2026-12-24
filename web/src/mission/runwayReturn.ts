import { wrapDegrees } from '../core/math.ts';
import type { PlayerState, Vec3 } from '../core/state.ts';
import { FLIGHT_CONFIG } from '../flight/config.ts';
import type { FlightRunway, FlightStepResult } from '../flight/flightModel.ts';
import { needsRunwayGoAround } from './runwayLanding.ts';

export type RunwayReturnPhase = 'final' | 'go_around' | 'rollout';
interface ReturnRoute {
  runway: FlightRunway;
  endZ: number;
  circuit: readonly Vec3[];
}
interface ReturnProgress {
  phase: RunwayReturnPhase;
  circuitLeg: number;
}

export function stepRunwayReturn(
  route: ReturnRoute,
  progress: ReturnProgress,
  player: PlayerState,
  flight: FlightStepResult,
): RunwayReturnPhase | 'complete' {
  const { phase, circuitLeg } = progress;
  const { runway, endZ, circuit } = route;
  const limits = FLIGHT_CONFIG.runway;
  if (flight.runwayStatus === 'touchdown') return 'rollout';
  if (phase === 'rollout' && flight.runwayStatus === 'stopped') return 'complete';
  if (phase === 'final') {
    const unsafeOverStrip = player.pos.z < endZ - 100 &&
      (player.altitudeAgl > 22 || Math.abs(player.pos.x - runway.center.x) > runway.width / 2 ||
        player.speed > limits.maxTouchdownSpeed);
    if (unsafeOverStrip || needsRunwayGoAround(runway, player) ||
        (player.throttle >= limits.assistGoAroundThrottle && player.velocity.y > 2)) {
      progress.circuitLeg = 0;
      return 'go_around';
    }
  } else if (phase === 'go_around') {
    const target = circuit[circuitLeg]!;
    const reached = circuitLeg === 0
      ? player.pos.z <= target.z && player.altitudeAgl >= 60
      : Math.hypot(player.pos.x - target.x, player.pos.z - target.z) <= 165;
    if (reached && circuitLeg < circuit.length - 1) progress.circuitLeg += 1;
    else if (reached && player.throttle < limits.assistGoAroundThrottle &&
        Math.abs(wrapDegrees(player.rotationDeg.y - runway.headingDeg)) < 30) return 'final';
  }
  return phase;
}

export function runwayReturnTask(runway: FlightRunway, { phase, circuitLeg }: ReturnProgress, player: PlayerState): string {
  if (phase === 'rollout') return 'Manete no mínimo. Mantenha o rumo';
  if (phase === 'go_around') {
    return [
      'Potência máxima. Suba em frente',
      'Vire à esquerda após a pista',
      'Siga pela esquerda até passar a cabeceira',
      'Vire à esquerda e reduza para alinhar com a pista',
    ][circuitLeg]!;
  }
  if (needsRunwayGoAround(runway, player)) return 'Potência máxima. Suba em frente';
  const limits = FLIGHT_CONFIG.runway;
  if (player.speed > limits.maxTouchdownSpeed) return 'Reduza a potência';
  if (player.speed < FLIGHT_CONFIG.liftFullSpeed + 2) return 'Aumente um pouco a potência';
  if (!alignedWithRunway(runway, player)) {
    return 'Nivele as asas e alinhe com a pista';
  }
  if (player.altitudeAgl < 5) return 'Levante o nariz suavemente para tocar';
  return 'Desça de leve. Mantenha cerca de 300 MPH';
}

export function alignedWithRunway(runway: FlightRunway, player: PlayerState): boolean {
  const limits = FLIGHT_CONFIG.runway;
  return Math.abs(player.rotationDeg.z) <= limits.maxBankDeg && Math.abs(player.pos.x - runway.center.x) <= 8 &&
    Math.abs(wrapDegrees(player.rotationDeg.y - runway.headingDeg)) <= limits.maxHeadingErrorDeg;
}
