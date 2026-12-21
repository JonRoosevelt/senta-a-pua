import * as THREE from 'three';
import type { InterpolatedPlayerRender, Vec3 } from '../core/state.ts';
import { DEFAULT_LIVE_TUNING } from '../tuning/tuningSchema.ts';

export interface CameraOverride {
  pos: Vec3;
  lookAt: Vec3;
  blendAlpha: number;
}

const BASE_VFOV_DEG = DEFAULT_LIVE_TUNING.cameraFov;
const ULTRAWIDE_ASPECT_THRESHOLD = 1.85;
const MAX_ULTRAWIDE_HFOV_RAD = THREE.MathUtils.degToRad(90);

export class ChaseCameraController {
  readonly camera: THREE.PerspectiveCamera;
  private readonly pilotCamera = new THREE.PerspectiveCamera();

  private readonly followDistance = 12.2;
  private readonly followHeight = 4.0;
  private readonly lookAheadDistance = 26;
  private readonly lookAheadHeight = 2.7;
  private readonly targetPos = new THREE.Vector3();
  private readonly lookPos = new THREE.Vector3();
  private readonly overridePos = new THREE.Vector3();
  private readonly overrideLook = new THREE.Vector3();
  private readonly blendedLook = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly quat = new THREE.Quaternion();
  private initialized = false;
  private shakeTime = 0;
  private baseVfovDeg = BASE_VFOV_DEG;
  private lastWidth = 1;
  private lastHeight = 1;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(BASE_VFOV_DEG, aspect, 0.4, 9500);
    this.updateProjection(Math.max(1, aspect), 1);
  }

  pilotView(player: InterpolatedPlayerRender): THREE.PerspectiveCamera {
    const eye = this.pilotCamera;
    eye.copy(this.camera, false);
    eye.position.set(player.pos.x, player.pos.y + 0.9, player.pos.z);
    eye.quaternion.copy(this.quat);
    return eye;
  }

  getBaseFov(): number {
    return this.baseVfovDeg;
  }

  setBaseFov(fovDeg: number): void {
    const clamped = Math.min(80, Math.max(45, fovDeg));
    if (Math.abs(clamped - this.baseVfovDeg) <= 1e-4) return;
    this.baseVfovDeg = clamped;
    this.updateProjection(this.lastWidth, this.lastHeight);
  }

  private computeTargetFov(): number {
    const aspect = Math.max(0.4, this.lastWidth / this.lastHeight);
    // On ultra-wide mobile landscape (e.g. 2.16:1 iPhone), bound horizontal FOV to 90 deg
    // so perspective distortion does not stretch the P-47 wings horizontally.
    let targetFov = this.baseVfovDeg;
    if (aspect > ULTRAWIDE_ASPECT_THRESHOLD) {
      const clampedVfov = THREE.MathUtils.radToDeg(
        2 * Math.atan(Math.tan(MAX_ULTRAWIDE_HFOV_RAD / 2) / aspect),
      );
      targetFov = Math.max(44, Math.min(this.baseVfovDeg, clampedVfov));
    }
    return targetFov;
  }

  private restoreBaseFov(): void {
    const targetFov = this.computeTargetFov();
    if (Math.abs(this.camera.fov - targetFov) > 1e-3) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }
  }

  updateProjection(width: number, height: number): void {
    this.lastWidth = Math.max(1, width);
    this.lastHeight = Math.max(1, height);
    const aspect = Math.max(0.4, this.lastWidth / this.lastHeight);
    const targetFov = this.computeTargetFov();

    if (
      Math.abs(this.camera.aspect - aspect) > 1e-4 ||
      Math.abs(this.camera.fov - targetFov) > 1e-3
    ) {
      this.camera.aspect = aspect;
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }
  }

  snapToPlayer(player: InterpolatedPlayerRender): void {
    this.restoreBaseFov();
    this.computeTargets(player);
    this.camera.position.copy(this.targetPos);
    this.camera.lookAt(this.lookPos);
    this.shakeTime = 0;
    this.initialized = true;
  }

  update(
    player: InterpolatedPlayerRender,
    frameDt: number,
    shakeIntensity = 0,
    override?: CameraOverride | null,
  ): void {
    this.restoreBaseFov();
    this.computeTargets(player);

    if (!this.initialized) {
      this.camera.position.copy(this.targetPos);
      this.camera.lookAt(this.lookPos);
      this.initialized = true;
      return;
    }

    const alpha = 1 - Math.exp(-8 * Math.min(frameDt, 0.1));
    this.camera.position.lerp(this.targetPos, alpha);

    if (override && override.blendAlpha > 0.001) {
      const k = Math.max(0, Math.min(1, override.blendAlpha));
      this.overridePos.set(override.pos.x, override.pos.y, override.pos.z);
      this.overrideLook.set(override.lookAt.x, override.lookAt.y, override.lookAt.z);
      this.camera.position.lerp(this.overridePos, k);
      this.blendedLook.copy(this.lookPos).lerp(this.overrideLook, k);
      this.camera.lookAt(this.blendedLook);
      return;
    }

    this.camera.lookAt(this.lookPos);
    this.applyShake(shakeIntensity, frameDt);
  }

  private applyShake(intensity: number, frameDt: number): void {
    const amp = Math.max(0, Math.min(1, intensity));
    if (amp <= 0.001) return;
    this.shakeTime += Math.min(frameDt, 0.1);
    const t = this.shakeTime;
    this.camera.position.x += Math.sin(t * 53.1) * 0.32 * amp;
    this.camera.position.y += Math.sin(t * 61.7 + 1.3) * 0.26 * amp;
    this.camera.rotateZ(Math.sin(t * 47.3) * 0.011 * amp);
  }

  private computeTargets(player: InterpolatedPlayerRender): void {
    // Free look: positive lookYawDeg peeks right, which is a negative Euler Y offset.
    const lookOffsetRad = THREE.MathUtils.degToRad(player.lookYawDeg);
    this.euler.set(
      THREE.MathUtils.degToRad(player.rotationDeg.x),
      THREE.MathUtils.degToRad(player.rotationDeg.y) - lookOffsetRad,
      THREE.MathUtils.degToRad(player.rotationDeg.z),
      'YXZ',
    );
    this.quat.setFromEuler(this.euler);
    // Local -Z is aircraft forward to match Godot basis convention and J8 invariant.
    this.forward.set(0, 0, -1).applyQuaternion(this.quat).normalize();

    this.targetPos
      .set(player.pos.x, player.pos.y, player.pos.z)
      .addScaledVector(this.forward, -this.followDistance)
      .addScaledVector(this.up, this.followHeight);

    this.lookPos
      .set(player.pos.x, player.pos.y, player.pos.z)
      .addScaledVector(this.forward, this.lookAheadDistance)
      .addScaledVector(this.up, this.lookAheadHeight);
  }
}
