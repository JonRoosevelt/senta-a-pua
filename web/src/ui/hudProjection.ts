import * as THREE from 'three';
import type { Vec3 } from '../core/state.ts';

const MARKER_MARGIN_X_PX = 128;
const MARKER_MARGIN_Y_PX = 84;
export const HUD_EDGE_PADDING_PX = 24;

const camSpace = new THREE.Vector3();
const projected = new THREE.Vector3();
const camForward = new THREE.Vector3();

export interface HudProjectedPoint {
  x: number;
  y: number;
  onScreen: boolean;
  angleRad: number;
}

/** Projects a world point onto the screen, clamping off-screen markers to the HUD safe edge. */
export function projectHudPoint(
  pos: Vec3,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  marginX: number = MARKER_MARGIN_X_PX,
  marginY: number = MARKER_MARGIN_Y_PX,
): HudProjectedPoint {
  camera.updateMatrixWorld();
  camera.getWorldDirection(camForward);
  const dot =
    (pos.x - camera.position.x) * camForward.x +
    (pos.y - camera.position.y) * camForward.y +
    (pos.z - camera.position.z) * camForward.z;
  const inFront = dot > 0;
  camSpace.set(pos.x, pos.y, pos.z).applyMatrix4(camera.matrixWorldInverse);
  projected.set(pos.x, pos.y, pos.z).project(camera);
  const cx = width * 0.5;
  const cy = height * 0.5;
  const halfW = Math.max(1, cx - marginX);
  const halfH = Math.max(1, cy - marginY);
  let sx = (projected.x * 0.5 + 0.5) * width;
  let sy = (-projected.y * 0.5 + 0.5) * height;
  let dirX = sx - cx;
  let dirY = sy - cy;
  let onScreen = inFront && Math.abs(dirX) <= halfW && Math.abs(dirY) <= halfH;
  if (!inFront) {
    dirX = camSpace.x >= 0 ? 1 : -1;
    dirY = 0.45;
    onScreen = false;
  }
  if (!onScreen) {
    if (Math.abs(dirX) < 1e-3 && Math.abs(dirY) < 1e-3) dirY = 1;
    const t = Math.min(
      Math.abs(dirX) > 1e-6 ? halfW / Math.abs(dirX) : Number.POSITIVE_INFINITY,
      Math.abs(dirY) > 1e-6 ? halfH / Math.abs(dirY) : Number.POSITIVE_INFINITY,
    );
    sx = cx + dirX * t;
    sy = cy + dirY * t;
  }
  const angleRad = Math.atan2(dirX, -dirY);
  sx = Math.max(HUD_EDGE_PADDING_PX, Math.min(width - HUD_EDGE_PADDING_PX, sx));
  sy = Math.max(HUD_EDGE_PADDING_PX, Math.min(height - HUD_EDGE_PADDING_PX, sy));
  return { x: sx, y: sy, onScreen, angleRad };
}
