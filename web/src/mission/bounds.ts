import { WORLD_CONFIG } from '../core/config.ts';

export interface OperationsArea {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  maxAlt: number;
  countdownSec: number;
}

export interface BoundsPos {
  x: number;
  y: number;
  z: number;
}

export const OPERATIONS_BOUNDS: OperationsArea = WORLD_CONFIG.operationsArea;

export const OPERATIONS_CENTER = {
  x: (OPERATIONS_BOUNDS.minX + OPERATIONS_BOUNDS.maxX) / 2,
  z: (OPERATIONS_BOUNDS.minZ + OPERATIONS_BOUNDS.maxZ) / 2,
} as const;

export const OUT_OF_BOUNDS_RADIO_TEXT =
  'Atenção Senta a Pua! Fora da área de operações — retorne imediatamente!';

export const BANNER_OUT_OF_BOUNDS = {
  title: 'FORA DA ÁREA',
  text: 'RETORNANDO AO CHECKPOINT',
} as const;

export function isOutsideOperationsArea(pos: BoundsPos): boolean {
  const area = OPERATIONS_BOUNDS;
  return (
    pos.x < area.minX ||
    pos.x > area.maxX ||
    pos.z < area.minZ ||
    pos.z > area.maxZ ||
    pos.y > area.maxAlt
  );
}

export function bearingDegTo(
  from: { x: number; z: number },
  to: { x: number; z: number },
): number {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  if (Math.hypot(dx, dz) < 1e-6) return 0;
  return ((Math.atan2(dx, dz) * 180) / Math.PI + 360) % 360;
}

export function returnHeadingDeg(pos: { x: number; z: number }): number {
  return bearingDegTo(pos, OPERATIONS_CENTER);
}
