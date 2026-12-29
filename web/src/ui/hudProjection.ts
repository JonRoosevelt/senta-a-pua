import * as THREE from 'three';
import { playerForward, type GunAim } from '../combat/weapons.ts';
import type { PlayerState, Vec3 } from '../core/state.ts';

const MARKER_MARGIN_X_PX = 128;
const MARKER_MARGIN_Y_PX = 84;
export const HUD_EDGE_PADDING_PX = 24;
const GUN_SIGHT_MARGIN_X_PX = 48;
const GUN_SIGHT_MARGIN_BOTTOM_PX = 36;

const camSpace = new THREE.Vector3();
const projected = new THREE.Vector3();
const camForward = new THREE.Vector3();
const gunPoint = new THREE.Vector3();
const nosePoint = new THREE.Vector3();

export interface HudProjectedPoint {
  x: number;
  y: number;
  onScreen: boolean;
  angleRad: number;
}

export interface HudGunSight extends GunAim, HudProjectedPoint {
  label: string;
}

export function projectGunSight(
  aim: GunAim | null,
  label: (id: string) => string,
  player: PlayerState,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
): HudGunSight | null {
  if (!aim) return null;
  const world = projectHudPoint(aim.pos, camera, width, height, HUD_EDGE_PADDING_PX, HUD_EDGE_PADDING_PX);
  if (!world.onScreen) return { ...aim, ...world, label: label(aim.id) };

  const forward = playerForward(player);
  gunPoint.set(aim.pos.x, aim.pos.y, aim.pos.z);
  const depth = (aim.pos.x - player.pos.x) * forward.x +
    (aim.pos.y - player.pos.y) * forward.y + (aim.pos.z - player.pos.z) * forward.z;
  // Compare sight lines at target depth so chase offset and shake cannot move the fixed boresight.
  nosePoint.set(
    player.pos.x + forward.x * depth,
    player.pos.y + forward.y * depth,
    player.pos.z + forward.z * depth,
  ).project(camera);
  gunPoint.project(camera);
  const offsetX = (gunPoint.x - nosePoint.x) * width * 0.5;
  const offsetY = (nosePoint.y - gunPoint.y) * height * 0.5;
  const x = width * 0.5 + offsetX;
  const y = height * 0.5 + offsetY;
  return {
    ...aim,
    x,
    y,
    onScreen: depth > 0 && Math.abs(nosePoint.x) <= 1 && Math.abs(nosePoint.y) <= 1 &&
      nosePoint.z >= -1 && nosePoint.z <= 1 &&
      x >= GUN_SIGHT_MARGIN_X_PX && x <= width - GUN_SIGHT_MARGIN_X_PX &&
      y >= HUD_EDGE_PADDING_PX && y <= height - GUN_SIGHT_MARGIN_BOTTOM_PX,
    angleRad: Math.atan2(offsetX, -offsetY),
    label: label(aim.id),
  };
}

export function projectHudDirection(direction: Vec3, camera: THREE.PerspectiveCamera): number {
  camera.updateMatrixWorld();
  camSpace.set(direction.x, direction.y, direction.z).transformDirection(camera.matrixWorldInverse);
  if (Math.hypot(camSpace.x, camSpace.y) < 1e-3) return camSpace.z > 0 ? Math.PI : 0;
  return Math.atan2(camSpace.x, camSpace.y);
}

/** Projects a world point onto the screen, clamping off-screen markers to the HUD safe edge. */
export function projectHudPoint(
  pos: Vec3,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  marginX: number = MARKER_MARGIN_X_PX,
  marginY: number = MARKER_MARGIN_Y_PX,
  rearDirection: 'side' | 'projected' = 'side',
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
    if (rearDirection === 'projected') {
      // Camera-space direction keeps the bearing continuous as projection depth changes sign.
      dirX = camSpace.x * camera.projectionMatrix.elements[0]! * width;
      dirY = -camSpace.y * camera.projectionMatrix.elements[5]! * height;
    } else {
      dirX = camSpace.x >= 0 ? 1 : -1;
      dirY = 0.45;
    }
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
