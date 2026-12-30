import { FLIGHT_CONFIG } from '../flight/config.ts';
import type { FlightRunway } from '../flight/flightModel.ts';

export const PISA_RUNWAY: FlightRunway = {
  center: { x: 3500, y: 0, z: -1750 },
  headingDeg: 0,
  length: 800,
  width: 36,
};

const { x, z } = PISA_RUNWAY.center;
export const PISA_BASE = { x, y: 65, z: z + 1500 };
export const PISA_TOWER_Z = PISA_BASE.z - 140;

export const PISA_TAKEOFF = {
  pos: { x, y: PISA_RUNWAY.center.y + FLIGHT_CONFIG.wheelHeight, z: z + PISA_RUNWAY.length / 2 - 30 },
  speed: 0,
  throttle: 0,
  pitch: 0,
};

export const PISA_FINAL = {
  pos: { x, y: PISA_TAKEOFF.pos.y + 22, z: z + PISA_RUNWAY.length / 2 + 300 },
  speed: 40,
  throttle: 0.35,
  pitch: -3,
};

export const PISA_CLIMB_AGL = 80;
export const PISA_CIRCUIT = [
  { x, y: 80, z: z - 650 },
  { x: x - 700, y: 90, z: z - 650 },
  { x: x - 700, y: 90, z: z + 1200 },
  { x, y: 75, z: z + 1200 },
] as const;
