import { SceneryGroup } from './sceneryKit.ts';
import * as THREE from 'three';
import { computePropSpinRate } from '../flight/flightModel.ts';
import { SEGUNDA_CONFIG } from '../mission/segundaSession.ts';
import { ChaseCameraController } from '../render/camera.ts';
import type { SegundaMemoryFlight } from '../mission/segundaMemoryFlight.ts';
import { type brazilLandscape, buildBrazilLandscape } from './segundaBrazil.ts';
import { advanceBuild, finishBuild } from './worldBuild.ts';

export const WING_DIP_SEC = 3.1;
export interface MemoryFrame {
  width: number;
  height: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const radians = THREE.MathUtils.degToRad;
const pitch = radians(28);
const span = 12.43;
const italySpeed = 38;

function framePair(camera: THREE.PerspectiveCamera, frame: MemoryFrame,
  gap: number, lead: number, unit: number) {
  const { width, height, left, right, top, bottom } = frame;
  const distance = 9 + Math.abs(gap);
  const halfDepth = Math.abs(lead) / 2 + 0.55;
  const nearest = distance - halfDepth * Math.cos(pitch) - 0.4 * Math.sin(pitch);
  const pixels = Math.min((width - left - right) / (Math.abs(gap) + 1.12),
    (height - top - bottom) / (2 * (halfDepth * Math.sin(pitch) + 0.4)));
  camera.zoom = 2 * nearest * pixels * Math.tan(radians(camera.fov / 2)) / height;
  camera.setViewOffset(width, height, (right - left) / 2, (bottom - top) / 2, width, height);
  camera.position.set(0, Math.sin(pitch), Math.cos(pitch)).multiplyScalar(distance * unit);
  camera.rotation.set(-pitch, 0, 0);
}

export class SegundaMemoryView {
  private readonly chase = new ChaseCameraController(1);
  private readonly lastChase = new THREE.Vector3();
  private readonly stopped = new THREE.Vector3();
  private readonly focus = new THREE.Vector3();
  private readonly chaseRotation = new THREE.Quaternion();
  private lastFlightTime = 0;
  private lastItalyTime = 0;
  private lastItalyPhase?: 'approach' | 'italy';
  private leadView = 0;
  private followBack = 0;
  private readonly trainerCorners: THREE.Vector3[] = [];
  private readonly camera = new THREE.PerspectiveCamera(42, 1, 0.1, 9500);
  private readonly brazil = new THREE.Scene();
  private ground?: ReturnType<typeof brazilLandscape>;
  private shadersQueued = false;
  private readonly preparation: Generator<void, void>;
  private readonly cadets = new THREE.Group();
  private readonly italy = new THREE.Group();
  private readonly player: THREE.Object3D;
  private readonly escorts: THREE.Object3D[];
  private readonly sortie: THREE.Scene;
  private readonly origin = new THREE.Vector3();
  private readonly heading: number;
  private readonly startGap: number;
  private readonly startTrail: number;

  constructor(sortie: THREE.Scene, trainer: THREE.Object3D) {
    const player = sortie.getObjectByName('player_aircraft');
    const root = sortie.getObjectByName('segunda_world_root');
    const escorts = root?.children.filter(
      node => node.getObjectByName('propeller')) ?? [];
    const joel = escorts[0];
    if (!player?.getObjectByName('fuselage') || !joel?.getObjectByName('fuselage') ||
      !trainer.getObjectByName('propeller')) throw new Error('Memory aircraft unavailable');
    this.preparation = this.prepareGround(root?.children.find(node => node instanceof SceneryGroup));
    this.sortie = sortie;
    this.player = player;
    this.escorts = escorts;
    this.origin.copy(player.position);
    this.heading = new THREE.Euler().setFromQuaternion(player.quaternion, 'YXZ').y;
    const delta = joel.position.clone().sub(this.origin).applyAxisAngle(THREE.Object3D.DEFAULT_UP, -this.heading);
    this.startGap = THREE.MathUtils.clamp(-delta.x / span, 2, 4);
    this.startTrail = THREE.MathUtils.clamp(delta.z / span, 1.6, 3);
    for (const original of [player, joel]) {
      const plane = original.clone();
      plane.getObjectByName('player_prop_blur')?.removeFromParent();
      const gear = plane.getObjectByName('gear');
      if (gear) gear.visible = false;
      this.italy.add(plane);
    }
    const bounds = new THREE.Box3().setFromObject(trainer);
    if (!bounds.isEmpty()) {
      const { min, max } = bounds;
      for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) {
        this.trainerCorners.push(new THREE.Vector3(x, y, z));
      }
    }
    this.cadets.add(trainer.clone(), trainer.clone());
    this.brazil.background = new THREE.Color(0xf8e3b8);
    this.brazil.fog = new THREE.Fog(0x91aa87, 420, 2058);
    const sun = new THREE.DirectionalLight(0xffe6bd, 2.4);
    sun.position.set(-5, 6, 2);
    this.brazil.add(this.cadets, new THREE.HemisphereLight(0xfff5dc, 0x9ca87c, 1.7), sun);
  }

  private *prepareGround(landscape?: SceneryGroup) {
    this.ground = yield* buildBrazilLandscape(this.brazil, 14, landscape);
  }

  render(renderer: THREE.WebGLRenderer, flight: Pick<SegundaMemoryFlight, 'phase' | 'planes' | 'paused'>,
    frame: MemoryFrame, phaseSeconds: number, elapsedSeconds: number) {
    const { phase, planes } = flight;
    if (phase === 'finished' || phase === 'cancelled') return;
    if (!flight.paused && phase !== 'italy' && !this.shadersQueued) {
      try {
        if (!this.ground) {
          if (phase === 'approach' || phase === 'deck') advanceBuild(this.preparation, 1);
          else finishBuild(this.preparation);
        } else if (phase === 'deck') {
          // Avoid compileAsync polling disposed materials if the player skips the flashback.
          renderer.compile(this.brazil, this.chase.camera);
          this.shadersQueued = true;
        }
      } catch (error) {
        console.error('Could not prepare Brazil scenery', error);
        return false;
      }
    }
    if (phase === 'deck') return;
    if (phase === 'approach' || phase === 'italy') {
      const returning = phase === 'italy';
      const duration = returning ? 1.4 : 2.6;
      const t = THREE.MathUtils.smoothstep(phaseSeconds, 0, duration);
      const startGap = returning ? 1.6 : this.startGap;
      const startTrail = returning ? 0.3 : this.startTrail;
      const previous = phase === this.lastItalyPhase ? this.lastItalyTime : 0;
      const dt = phaseSeconds - previous;
      if (dt > 0) {
        const closing = (t - THREE.MathUtils.smoothstep(previous, 0, duration)) * span / dt;
        const joelSpeed = Math.hypot((startGap - 1.6) * closing, italySpeed + startTrail * closing);
        for (const plane of this.italy.children) {
          const speed = plane === this.italy.children[0] ? italySpeed : joelSpeed;
          const prop = plane.getObjectByName('propeller');
          if (prop) prop.rotation.z += computePropSpinRate(SEGUNDA_CONFIG.approach.throttle, speed) * dt;
        }
      }
      this.lastItalyTime = phaseSeconds;
      this.lastItalyPhase = phase;
      const dip = Math.sin(Math.PI * THREE.MathUtils.smoothstep(phaseSeconds, WING_DIP_SEC, WING_DIP_SEC + 0.9));
      const gap = THREE.MathUtils.lerp(startGap, 1.6, t);
      const lead = startTrail * (1 - t);
      this.italy.position.set(0, 0, -phaseSeconds * italySpeed).applyAxisAngle(THREE.Object3D.DEFAULT_UP, this.heading)
        .add(this.origin);
      this.italy.rotation.y = this.heading;
      this.place(this.italy, frame, gap, lead, span,
        returning ? -planes.ramos.rotationDeg.z * (1 - t) : 0, returning ? -planes.peixoto.rotationDeg.z * (1 - t) : -14 * dip);
      const originals = [this.player, ...this.escorts];
      const visibility = originals.map(node => node.visible);
      originals.forEach(node => { node.visible = false; });
      this.sortie.add(this.italy);
      try {
        renderer.render(this.sortie, this.camera);
      } finally {
        this.italy.removeFromParent();
        originals.forEach((node, i) => { node.visible = visibility[i]!; });
      }
      return;
    }
    if (!this.ground) return;
    const { ramos, peixoto } = planes;
    for (const [index, pose] of [ramos, peixoto].entries()) {
      const trainer = this.cadets.children[index]!;
      trainer.position.copy(pose.pos);
      trainer.scale.setScalar(8);
      const { x, y, z } = pose.rotationDeg;
      trainer.rotation.set(radians(x), radians(y), radians(z), 'YXZ');
      trainer.getObjectByName('propeller')!.rotation.z = pose.propAngle;
    }
    this.chase.updateProjection(frame.width, frame.height);
    const dt = elapsedSeconds - this.lastFlightTime;
    this.chase.update(ramos, dt);
    this.lastFlightTime = elapsedSeconds;
    const camera = this.chase.camera;
    const showLead = phase === 'pass' || phase === 'choose';
    this.leadView = THREE.MathUtils.damp(this.leadView, showLead ? 1 : 0, 5, dt);
    if (this.leadView > 0.001) {
      camera.translateX(-4 * this.leadView);
      camera.translateZ(4 * this.leadView);
    }
    if (phase === 'follow') {
      camera.updateMatrixWorld();
      const projection = camera.projectionMatrix.elements;
      let back = 0;
      for (const trainer of this.cadets.children) {
        trainer.updateMatrix();
        // Fit the rotated trainer bounds inside 90% of the frustum, including the nearer tail.
        for (const corner of this.trainerCorners) {
          const point = this.focus.copy(corner).applyMatrix4(trainer.matrix).applyMatrix4(camera.matrixWorldInverse);
          back = Math.max(back, point.z + Math.max(
            Math.abs(point.x) * projection[0]!, Math.abs(point.y) * projection[5]!,
          ) / 0.9);
        }
      }
      this.followBack = Math.max(back, THREE.MathUtils.damp(this.followBack, back, 5, dt));
    }
    if (phase === 'follow' || phase === 'closing') camera.translateZ(this.followBack);
    if (phase === 'closing') {
      const brake = THREE.MathUtils.smoothstep(phaseSeconds, 0, 1.6);
      this.stopped.addScaledVector(this.focus.subVectors(camera.position, this.lastChase), 1 - brake);
      this.lastChase.copy(camera.position);
      camera.position.copy(this.stopped);
      this.chaseRotation.copy(camera.quaternion);
      // Keep Ramos in frame while a distant wingman catches up.
      this.focus.subVectors(peixoto.pos, ramos.pos).multiplyScalar(0.5).clampLength(0, 10).add(ramos.pos);
      camera.lookAt(this.focus);
      camera.quaternion.slerp(this.chaseRotation, 1 - THREE.MathUtils.smoothstep(phaseSeconds, 0, 1));
    } else {
      this.lastChase.copy(camera.position);
      this.stopped.copy(camera.position);
    }
    this.ground.move(camera);
    renderer.render(this.brazil, this.chase.camera);
  }

  private place(pair: THREE.Group, frame: MemoryFrame, gap: number, lead: number, unit: number,
    rightBank: number, leftBank: number) {
    const right = pair.children[0]!;
    const left = pair.children[1]!;
    right.visible = left.visible = true;
    right.position.set(0, 0, 0);
    left.position.set(-gap * unit, 0, lead * unit);
    right.rotation.set(0, 0, -radians(rightBank));
    left.rotation.set(0, 0, -radians(leftBank));
    framePair(this.camera, frame, gap, lead, unit);
    this.camera.position.addScaledVector(left.position, 0.5);
    this.camera.position.applyQuaternion(pair.quaternion).add(pair.position);
    this.camera.quaternion.premultiply(pair.quaternion);
  }

  dispose() {
    this.preparation.return();
    this.ground?.dispose();
    this.ground = undefined;
  }
}
