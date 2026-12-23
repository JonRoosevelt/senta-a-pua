import { WORLD_CONFIG } from '../core/config.ts';
import { FLIGHT_CONFIG } from '../flight/config.ts';
import type { FlightRunway } from '../flight/flightModel.ts';
import { SUFFOLK_LAYOUT } from '../world/theatreHeights.ts';

function returnRoute({ centerX: x, y, startZ, endZ, width }: typeof SUFFOLK_LAYOUT.runway | typeof WORLD_CONFIG.runway) {
  const runway: FlightRunway = {
    center: { x, y, z: (startZ + endZ) / 2 },
    headingDeg: 0,
    width,
    length: endZ - startZ,
  };
  return {
    runway,
    startZ,
    endZ,
    final: {
      pos: { x, y: y + FLIGHT_CONFIG.wheelHeight + 22, z: endZ + 300 },
      speed: 40,
      throttle: 0.35,
      pitch: FLIGHT_CONFIG.runway.assistFinalPitchDeg,
    },
    circuit: [
      { x, y: y + 80, z: startZ - 250 },
      { x: x - 700, y: y + 90, z: startZ - 250 },
      { x: x - 700, y: y + 90, z: endZ + 800 },
      { x, y: y + 75, z: endZ + 800 },
    ],
  } as const;
}

export const SUFFOLK_RETURN = returnRoute(SUFFOLK_LAYOUT.runway);
export const PIAVE_RETURN = returnRoute(WORLD_CONFIG.runway);
export const SUFFOLK_FINAL_ENTRY_Z = SUFFOLK_RETURN.final.pos.z + 200;
export const PIAVE_FINAL_ENTRY_Z = PIAVE_RETURN.final.pos.z + 200;
