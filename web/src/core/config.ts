import type { Vec3 } from './state.ts';

export const WORLD_CONFIG = {
  runway: {
    y: 0.1,
    centerX: 0,
    startZ: -700,
    endZ: 100,
    length: 800,
    width: 32,
  },
  spawn: {
    takeoffPos: { x: 0, y: 1.6, z: -690 } as Vec3,
    takeoffRotationDeg: { x: 0, y: 180, z: 0 } as Vec3,
    wheelHeight: 1.5,
  },
  landmarks: {
    formationPoint: { x: 0, y: 80, z: 975.778 } as Vec3,
    formationRadius: 200,
    ipPoint: { x: 0, y: 80, z: 3500 } as Vec3,
    piaveBridgePos: { x: 80, y: 0, z: 2450 } as Vec3,
  },
  mission: {
    maxDeathsAtCheckpoint: 3,
    totalPilots: 6,
    maxHealth: 100,
    maxAmmo: 720,
  },
  operationsArea: {
    minX: -1750,
    maxX: 1750,
    minZ: -1350,
    maxZ: 3950,
    maxAlt: 1100,
    countdownSec: 10.0,
  },
  storageKey: 'senta_a_pua_save.v1',
} as const;
