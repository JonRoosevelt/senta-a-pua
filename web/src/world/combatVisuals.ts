import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  BOMB_CONFIG,
  EXPLOSION_VISUALS,
  TARGETS_CONFIG,
  TRAIN_CONFIG,
  TRUCKS_CONFIG,
  WEAPONS_CONFIG,
  WINGMEN_CONFIG,
} from '../combat/config.ts';
import { isTrainCarRenderedLive, isTrainWreckVisible, trainCars, type CombatState, type ExplosionEvent } from '../combat/targets.ts';
import type { BulletPool } from '../combat/weapons.ts';
import { WORLD_CONFIG } from '../core/config.ts';
import { clamp, lenVec3, lerp, quatFromEulerYXZDeg, quatSlerp, smoothstep } from '../core/math.ts';
import { createRng, randomInSphere } from '../core/rng.ts';
import type { WorldRenderState } from '../core/state.ts';
import { computePropSpinRate } from '../flight/flightModel.ts';
import type { SegundaSession } from '../mission/segundaSession.ts';
import type { AssetLoader } from '../render/assetLoader.ts';
import { PALETTE } from '../render/palette.ts';
import { createP47, poseP47 } from './p47.ts';
import { samplePoValleyVisualY } from './poValley.ts';
import { sampleTruckPose } from './poValleyHeight.ts';
import { carAnchor, piaveCarPose, RAIL_POINTS, tippedSpan } from '../combat/railPath.ts';
import {
  EMBER_COLORS,
  EMBER_STOPS,
  FIREBALL_COLORS,
  FIREBALL_STOPS,
  FIRE_LAYER_COLORS,
  FLAK_INKBLOT_COLORS,
  FLAK_INKBLOT_STOPS,
  LOCO_COAL_COLORS,
  LOCO_COAL_STOPS,
  LOCO_STEAM_COLORS,
  LOCO_STEAM_STOPS,
  OIL_SMOKE_COLORS,
  OIL_SMOKE_STOPS,
  VFX_CAPACITIES,
  createBallisticEmberPool,
  createEmberSparkGeometry,
  createEmberSparkMaterial,
  createExplosionBillboardMaterial,
  createExplosionResiduePool,
  createFireCoreGeometry,
  createFireCoreMaterial,
  createPropBlurMaterial,
  createSmokeBillboardGeometry,
  createSmokePlumeMaterial,
  sampleColorStops,
  type BallisticEmber,
  type ExplosionPlumeResidue,
} from './vfxLook.ts';

type FatalImpact = NonNullable<SegundaSession['fatalImpact']>;

interface PuffDesc {
  dx: number;
  dy: number;
  dz: number;
  scatter: number;
  size0: number;
  size1: number;
  delay: number;
  life: number;
  rise: number;
  hot: boolean;
}

interface FlakResidue {
  id: number;
  pos: { x: number; y: number; z: number };
  bornSimSec: number;
  seed: number;
  puffs: PuffDesc[];
  sparks: Array<{ dx: number; dy: number; dz: number; len: number }>;
}

interface ContrailSeg {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  bornSec: number;
}

const EXPLOSION_PUFF_CAPACITY = VFX_CAPACITIES.explosionPuffs;
const FLAK_FX_CAPACITY = VFX_CAPACITIES.flakFx;
const AA_TRACER_CAPACITY = VFX_CAPACITIES.aaTracers;
const FLAK_FLASH_CAPACITY = VFX_CAPACITIES.flakFlash;
const FIRE_CORE_CAPACITY = VFX_CAPACITIES.fireCores;
const SMOKE_PUFF_CAPACITY = VFX_CAPACITIES.smokePuffs;
const EMBER_SPARK_CAPACITY = VFX_CAPACITIES.emberSparks;
const BALLISTIC_EMBER_SLOTS = 80;
const EXPLOSION_RESIDUE_SLOTS = 8;
const EXPLOSION_RESIDUE_MAX_PUFFS = 16;
const TRAIN_HIDE_Z = 5800;
const FLAK_TOWER_DECK_Y = 8.4;
export const FLAK_PLANK_Y = 8.393;
export const CASEMATE_OFFSET = new THREE.Vector3(8.4, 0, 3.2);
const FLAK_MUZZLE = new THREE.Vector3(-2.428, 3.18, 0);
const flakSites = TARGETS_CONFIG.flakPositions.map(({ pos }, i) => {
  const tower = new THREE.Matrix4().makeRotationY(i === 0 ? 0.25 : -0.35).setPosition(pos.x, pos.y, pos.z);
  const casemate = tower.clone().multiply(new THREE.Matrix4().setPosition(CASEMATE_OFFSET));
  const proxy = tower.clone().setPosition(pos.x, pos.y + FLAK_PLANK_Y, pos.z);
  const gun = tower.clone().multiply(new THREE.Matrix4().makeRotationY(-Math.PI / 2))
    .scale(new THREE.Vector3(1.4, 1.4, 1.4)).setPosition(pos.x, pos.y + FLAK_TOWER_DECK_Y, pos.z);
  return { tower, casemate, proxy, gun };
});
const GERMAN_DEPOT_POS = { x: 560, y: 1.5, z: 2980 } as const;
const CONTRAIL_CAPACITY = VFX_CAPACITIES.contrails;
const CONTRAIL_LIFE_SEC = 0.75;
const FLAK_CLOUD_LIFE_SEC = 3.4;
const PILLAR_SMOKE_PUFFS = 12;
const PILLAR_SMOKE_PERIOD_SEC = 6.2;
const FLAK_SMOKE_PUFFS = 6;
const FLAK_SMOKE_PERIOD_SEC = 4.4;
const WIND_X = 3.2;
const WIND_Z = 1.4;

const ZERO_MATRIX = new THREE.Matrix4().makeScale(0, 0, 0);
const UNIT_Z = new THREE.Vector3(0, 0, 1);
const tmpObj = new THREE.Object3D();
const tmpQuat = new THREE.Quaternion();
const tmpColor = new THREE.Color();
const tmpDir = new THREE.Vector3();
const tmpVecA = new THREE.Vector3();
const tmpVecB = new THREE.Vector3();

function normalizeGeometry(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = geo.index ? geo.toNonIndexed() : geo.clone();
  out.deleteAttribute('uv');
  if (!out.attributes.normal) out.computeVertexNormals();
  return out;
}

function coloredPart(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const out = normalizeGeometry(geo);
  geo.dispose();
  const count = out.attributes.position!.count;
  const col = new THREE.Color(hex);
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    arr[i * 3] = col.r;
    arr[i * 3 + 1] = col.g;
    arr[i * 3 + 2] = col.b;
  }
  out.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return out;
}

function mergeColored(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Failed to merge combat visual geometry');
  return merged;
}

export function createBf109Proxy() {
  // Local forward = -Z, up = +Y (matches player aircraft convention).
  const body = 0x59614f;
  const belly = 0x9aa9b4;
  const yellow = 0xe0b020;
  const glass = 0x26323c;
  const black = 0x1b1c1d;
  const parts: THREE.BufferGeometry[] = [];

  const blades: THREE.BufferGeometry[] = [];
  const front = new THREE.CylinderGeometry(0.7, 0.62, 3.0, 7);
  front.rotateX(Math.PI / 2);
  front.translate(0, 0.05, -0.9);
  parts.push(coloredPart(front, body));

  const rear = new THREE.CylinderGeometry(0.62, 0.2, 3.8, 7);
  rear.rotateX(Math.PI / 2);
  rear.translate(0, 0.05, 2.5);
  parts.push(coloredPart(rear, body));

  const bellyBox = new THREE.BoxGeometry(1.0, 0.42, 3.4);
  bellyBox.translate(0, -0.5, -0.7);
  parts.push(coloredPart(bellyBox, belly));

  const cowl = new THREE.CylinderGeometry(0.62, 0.74, 0.95, 8);
  cowl.rotateX(Math.PI / 2);
  cowl.translate(0, 0.05, -2.45);
  parts.push(coloredPart(cowl, yellow));

  const spinner = new THREE.ConeGeometry(0.26, 0.62, 7);
  spinner.rotateX(-Math.PI / 2);
  spinner.translate(0, 0, 0.14);
  blades.push(coloredPart(spinner, yellow));

  for (const side of [-1, 1]) {
    const wing = new THREE.BoxGeometry(3.2, 0.16, 1.9);
    wing.rotateZ(side * 0.06);
    wing.translate(side * 2.35, -0.3, -0.95);
    parts.push(coloredPart(wing, body));

    const tip = new THREE.BoxGeometry(0.95, 0.13, 1.5);
    tip.rotateZ(side * 0.06);
    tip.translate(side * 4.3, -0.18, -0.8);
    parts.push(coloredPart(tip, body));

    const cross = new THREE.BoxGeometry(0.8, 0.04, 0.8);
    cross.translate(side * 3.55, -0.2, -0.9);
    parts.push(coloredPart(cross, black));

    const blade = new THREE.BoxGeometry(0.14, 2.9, 0.06);
    blade.rotateZ(side * 0.75);
    blades.push(coloredPart(blade, black));
  }

  const tailplane = new THREE.BoxGeometry(2.9, 0.12, 0.95);
  tailplane.translate(0, 0.26, 4.3);
  parts.push(coloredPart(tailplane, body));

  const fin = new THREE.BoxGeometry(0.15, 1.55, 1.05);
  fin.translate(0, 0.95, 4.25);
  parts.push(coloredPart(fin, body));

  const rudderTip = new THREE.BoxGeometry(0.16, 0.42, 0.72);
  rudderTip.translate(0, 1.72, 4.38);
  parts.push(coloredPart(rudderTip, yellow));

  const canopy = new THREE.SphereGeometry(0.5, 7, 5, 0, Math.PI * 2, 0, Math.PI * 0.55);
  canopy.scale(0.85, 0.95, 2.0);
  canopy.translate(0, 0.6, 0.35);
  parts.push(coloredPart(canopy, glass));

  const fairing = new THREE.BoxGeometry(0.5, 0.4, 1.9);
  fairing.translate(0, 0.55, 2.1);
  parts.push(coloredPart(fairing, body));

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true, flatShading: true, roughness: 0.82, metalness: 0.1,
  });
  const mesh = new THREE.Mesh(mergeColored(parts), material);
  const propeller = new THREE.Mesh(mergeColored(blades), material);
  propeller.name = 'propeller';
  propeller.position.set(0, 0.05, -3.36);
  mesh.add(propeller);
  return mesh;
}

export function createFlakGunGeometry(wrecked = false): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const steel = 0x565c50;
  const dark = 0x3c4139;

  const platform = new THREE.BoxGeometry(6.4, 0.8, 6.4);
  platform.translate(0, 0.4, 0);
  parts.push(coloredPart(platform, dark));

  const pedestal = new THREE.CylinderGeometry(1.4, 2.0, 1.7, 8);
  pedestal.translate(0, 1.65, 0);
  parts.push(coloredPart(pedestal, steel));

  const barrel = new THREE.CylinderGeometry(0.22, 0.34, 8.0, 6);
  if (wrecked) {
    barrel.rotateX(-1.32);
    barrel.translate(0, 1.3, -3.2);
    barrel.rotateY(-0.32);
  } else {
    barrel.rotateX(-0.95);
    barrel.translate(0, 4.6, -2.6);
  }
  parts.push(coloredPart(barrel, steel));

  for (const side of [-1, 1]) {
    const shield = new THREE.BoxGeometry(0.14, 2.3, 2.1);
    shield.translate(side * 1.65, 2.9, 0);
    parts.push(coloredPart(shield, steel));
  }

  return mergeColored(parts);
}

export function createBombGeometry(): THREE.BufferGeometry {
  // Long axis along +Z so orientation can map +Z onto velocity.
  const parts: THREE.BufferGeometry[] = [];
  const olive = 0x474b37;
  const band = 0xe0b020;
  const dark = 0x2a2c2e;

  const bodyGeo = new THREE.CylinderGeometry(0.36, 0.4, 1.9, 8);
  bodyGeo.rotateX(Math.PI / 2);
  bodyGeo.translate(0, 0, 0.15);
  parts.push(coloredPart(bodyGeo, olive));

  const nose = new THREE.ConeGeometry(0.36, 0.95, 8);
  nose.rotateX(Math.PI / 2);
  nose.translate(0, 0, 1.57);
  parts.push(coloredPart(nose, dark));

  const stripe = new THREE.CylinderGeometry(0.375, 0.385, 0.26, 8);
  stripe.rotateX(Math.PI / 2);
  stripe.translate(0, 0, 0.45);
  parts.push(coloredPart(stripe, band));

  for (let i = 0; i < 4; i += 1) {
    const fin = new THREE.BoxGeometry(0.07, 0.62, 0.72);
    fin.translate(0, 0.5, -0.85);
    fin.rotateZ((i * Math.PI) / 2);
    parts.push(coloredPart(fin, dark));
  }
  return mergeColored(parts);
}

const carForward = new THREE.Vector3(0, 0, 1);
const firstSpacing = TRAIN_CONFIG.firstBoxcarOffset - TRAIN_CONFIG.locoCenterOffset;

export class TrainDrawbars extends THREE.InstancedMesh {
  private previous = -1;
  private readonly rear = new THREE.Vector3();
  private readonly tip = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly delta = new THREE.Vector3();
  private readonly bar = new THREE.Object3D();

  constructor(capacity: number, material: THREE.Material) {
    const geometry = coloredPart(new THREE.BoxGeometry(), 0x3a3f44);
    const normal = geometry.getAttribute('normal');
    const color = geometry.getAttribute('color');
    const steel = new THREE.Color(0x858a8f);
    for (let i = 0; i < normal.count; i++) {
      if (normal.getY(i) > 0 || normal.getX(i) !== 0) color.setXYZ(i, steel.r, steel.g, steel.b);
    }
    super(geometry, material, capacity);
    this.addEventListener('dispose', () => geometry.dispose());
    this.name = 'train_drawbars';
    this.raycast = () => {};
    this.visible = false;
    this.count = 0;
    this.computeBoundingSphere();
  }

  begin(): void {
    this.count = 0;
    this.previous = -1;
  }

  place(root: THREE.Object3D, index: number, proxy: boolean,
    spacing = index === 1 ? firstSpacing : TRAIN_CONFIG.boxcarSpacing, coupled = true): void {
    const half = index === 0 ? TRAIN_CONFIG.locoVisualHalfLength : TRAIN_CONFIG.boxcarVisualHalfLength;
    const height = proxy ? (index === 0 ? 1.5 : 0.97) : 0.92;
    const seat = proxy ? (index === 0 ? 7.75 : 6.85) : half - 0.05;
    const { position, quaternion } = root;
    if (index > 0 && coupled && this.previous === index - 1) {
      const gap = spacing - half - (index === 1 ? TRAIN_CONFIG.locoVisualHalfLength : half);
      this.connect(root, gap, height, seat);
    }
    this.previous = index;
    this.forward.copy(carForward).applyQuaternion(quaternion);
    this.tip.set(0, 0.92, -half).applyQuaternion(quaternion).add(position);
    this.rear.set(0, height, -seat).applyQuaternion(quaternion).add(position);
  }

  private connect(root: THREE.Object3D, gap: number, height: number, seat: number): void {
    const { bar, delta, rear, tip, forward } = this;
    const { position, quaternion } = root;
    // Measure separation at the full-size shanks even while shorter proxies are on screen.
    delta.set(0, 0.92, TRAIN_CONFIG.boxcarVisualHalfLength).applyQuaternion(quaternion).add(position).sub(tip);
    if (delta.lengthSq() > (gap + 0.3) ** 2 || delta.dot(forward) >= 0 ||
        delta.dot(forward.copy(carForward).applyQuaternion(quaternion)) >= 0) return;
    bar.position.set(0, height, seat).applyQuaternion(quaternion).add(position);
    delta.subVectors(rear, bar.position);
    const length = delta.length();
    if (!length) return;
    bar.position.addScaledVector(delta, 0.5);
    bar.scale.set(0.2, 0.2, length);
    bar.quaternion.setFromUnitVectors(carForward, delta.divideScalar(length));
    bar.updateMatrix();
    this.setMatrixAt(this.count++, bar.matrix);
  }

  finish(): void {
    this.visible = this.count > 0;
    if (!this.visible) return;
    this.computeBoundingSphere();
    this.instanceMatrix.needsUpdate = true;
  }
}

export function createLocoGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const black = 0x1e2022;
  const steel = 0x3a3f44;
  const smoker = 0x2b2d2b;
  const headlamp = 0xe0b020;

  const chassis = new THREE.BoxGeometry(3.4, 0.9, 15.6);
  chassis.translate(0, -1.0, 0);
  parts.push(coloredPart(chassis, black));

  const boiler = new THREE.CylinderGeometry(1.35, 1.35, 8.6, 10);
  boiler.rotateX(Math.PI / 2);
  boiler.translate(0, 0.85, -2.8);
  parts.push(coloredPart(boiler, smoker));

  const smokebox = new THREE.CylinderGeometry(1.5, 1.5, 1.1, 10);
  smokebox.rotateX(Math.PI / 2);
  smokebox.translate(0, 0.85, -7.0);
  parts.push(coloredPart(smokebox, black));

  const chimney = new THREE.CylinderGeometry(0.42, 0.56, 1.7, 8);
  chimney.translate(0, 4.89 - 2.5 - 0.85, -7.15);
  parts.push(coloredPart(chimney, black));

  const dome = new THREE.SphereGeometry(0.7, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  dome.translate(0, 2.0, -1.2);
  parts.push(coloredPart(dome, steel));

  const cab = new THREE.BoxGeometry(3.6, 3.0, 4.4);
  cab.translate(0, 1.9, 4.6);
  parts.push(coloredPart(cab, smoker));

  const roof = new THREE.BoxGeometry(4.0, 0.35, 5.0);
  roof.translate(0, 3.55, 4.6);
  parts.push(coloredPart(roof, black));

  const lamp = new THREE.BoxGeometry(0.5, 0.5, 0.3);
  lamp.translate(0, 2.0, -7.6);
  parts.push(coloredPart(lamp, headlamp));

  for (const z of [-5.6, -2.2, 1.2, 4.6]) {
    for (const side of [-1, 1]) {
      const wheel = new THREE.CylinderGeometry(0.85, 0.85, 0.35, 12);
      wheel.rotateZ(Math.PI / 2);
      wheel.translate(side * 0.86, -1.65, z);
      parts.push(coloredPart(wheel, steel));
    }
  }
  return mergeColored(parts).rotateY(Math.PI).translate(0, 2.5, 0);
}

export function createBoxcarGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const body = 0x5b4a3a;
  const roof = 0x3d3329;
  const black = 0x1e2022;
  const steel = 0x34383c;
  const stencil = 0xd8cfb4;

  const chassis = new THREE.BoxGeometry(3.2, 0.55, 13.8);
  chassis.translate(0, -1.25, 0);
  parts.push(coloredPart(chassis, black));

  const shell = new THREE.BoxGeometry(3.3, 3.1, 13.4);
  shell.translate(0, 0.55, 0);
  parts.push(coloredPart(shell, body));

  const roofGeo = new THREE.CylinderGeometry(1.8, 1.8, 13.5, 8, 1, false, 0, Math.PI);
  roofGeo.rotateX(Math.PI / 2);
  roofGeo.rotateZ(Math.PI / 2);
  roofGeo.scale(1, 1, 0.55);
  roofGeo.translate(0, 2.1, 0);
  parts.push(coloredPart(roofGeo, roof));

  for (const side of [-1, 1]) {
    const door = new THREE.BoxGeometry(0.12, 2.3, 3.2);
    door.translate(side * 1.68, 0.5, 0);
    parts.push(coloredPart(door, stencil));
    for (const z of [-4.6, 4.6]) {
      const wheel = new THREE.CylinderGeometry(0.72, 0.72, 0.3, 12);
      wheel.rotateZ(Math.PI / 2);
      wheel.translate(side * 0.86, -1.5, z);
      parts.push(coloredPart(wheel, steel));
    }
  }
  return mergeColored(parts).translate(0, 2.22, 0);
}

export function createTruckGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const olive = 0x4f5540;
  const canvas = 0x6b6450;
  const black = 0x1d1f20;
  const glass = 0x2a3742;

  const cab = new THREE.BoxGeometry(2.3, 1.7, 2.0);
  cab.translate(0, 1.35, -2.4);
  parts.push(coloredPart(cab, olive));

  const hood = new THREE.BoxGeometry(2.0, 1.0, 1.2);
  hood.translate(0, 1.0, -3.8);
  parts.push(coloredPart(hood, olive));

  const windshield = new THREE.BoxGeometry(2.0, 0.55, 0.14);
  windshield.translate(0, 1.8, -3.42);
  parts.push(coloredPart(windshield, glass));

  const bed = new THREE.BoxGeometry(2.5, 0.35, 4.6);
  bed.translate(0, 1.0, 0.9);
  parts.push(coloredPart(bed, olive));

  const tarp = new THREE.BoxGeometry(2.4, 1.7, 4.3);
  tarp.translate(0, 1.95, 0.9);
  parts.push(coloredPart(tarp, canvas));

  for (const z of [-3.0, 0.3, 2.4]) {
    for (const side of [-1, 1]) {
      const wheel = new THREE.CylinderGeometry(0.58, 0.58, 0.36, 9);
      wheel.rotateZ(Math.PI / 2);
      wheel.translate(side * 1.2, 0.55, z);
      parts.push(coloredPart(wheel, black));
    }
  }
  return mergeColored(parts);
}

export function createFlakTowerGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const concrete = 0x78756e;
  const concreteLight = 0x8a867e;
  const timber = 0x4a3d31;
  const slit = 0x0d0e10;
  const sandbag = PALETTE.sandbag;

  // Lower battered concrete tower shaft (y = 0 .. 6.2 m)
  const lowerShaft = new THREE.CylinderGeometry(4.4, 5.4, 6.2, 4);
  lowerShaft.rotateY(Math.PI / 4);
  lowerShaft.translate(0, 3.1, 0);
  parts.push(coloredPart(lowerShaft, concrete));

  // Corner concrete buttresses on the tower base
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const btr = new THREE.BoxGeometry(1.3, 4.4, 1.3);
      btr.rotateZ(sx * 0.18);
      btr.rotateX(sz * -0.18);
      btr.translate(sx * 3.55, 2.1, sz * 3.55);
      parts.push(coloredPart(btr, concreteLight));
    }
  }

  // Recessed firing slits on the lower tower story
  const frontSlit = new THREE.BoxGeometry(3.4, 0.85, 0.5);
  frontSlit.translate(0, 3.6, -3.55);
  parts.push(coloredPart(frontSlit, slit));
  const sideSlitT = new THREE.BoxGeometry(0.5, 0.85, 3.4);
  sideSlitT.translate(3.55, 3.6, 0);
  parts.push(coloredPart(sideSlitT, slit));

  const upperStory = new THREE.BoxGeometry(7.2, 1.6, 7.2);
  upperStory.translate(0, 7.0, 0);
  parts.push(coloredPart(upperStory, concreteLight));

  const deckSlab = new THREE.BoxGeometry(8.4, 0.65, 8.4);
  deckSlab.translate(0, FLAK_PLANK_Y - 0.325, 0);
  parts.push(coloredPart(deckSlab, timber));

  // Timber & sandbag parapet ring around the elevated gun deck (y = 8.4 .. 9.6 m)
  const parapetSides: Array<[number, number, number, number]> = [
    [0, -4.0, 8.2, 0.65],
    [0, 4.0, 8.2, 0.65],
    [-4.0, 0, 0.65, 7.2],
    [4.0, 0, 0.65, 7.2],
  ];
  for (const [px, pz, pw, pd] of parapetSides) {
    const rail = new THREE.BoxGeometry(pw, 1.15, pd);
    rail.translate(px, 8.95, pz);
    parts.push(coloredPart(rail, sandbag));
  }

  return mergeColored(parts);
}

export function createFlakCasemateGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const body = new THREE.BoxGeometry(5.2, 2.7, 4.4);
  body.translate(0, 1.35, 0);
  parts.push(coloredPart(body, 0x78756e));
  const roof = new THREE.BoxGeometry(6.0, 0.75, 5.2);
  roof.translate(0, 3.0, 0);
  parts.push(coloredPart(roof, 0x8a867e));
  const slitGeo = new THREE.BoxGeometry(2.8, 0.65, 0.4);
  slitGeo.translate(0, 1.65, -2.15);
  parts.push(coloredPart(slitGeo, 0x0d0e10));

  return mergeColored(parts);
}

function buildPuffDescs(event: ExplosionEvent): PuffDesc[] {
  const visual = EXPLOSION_VISUALS[event.kind]!;
  const rng = createRng(event.seed);
  const puffs: PuffDesc[] = [];
  const isFlak = event.kind === 'flak';
  for (let i = 0; i < visual.puffs; i += 1) {
    const dir = randomInSphere(rng, 1);
    const radial = isFlak
      ? rng.range(0.14, 0.36) * event.radius
      : rng.range(0.4, 0.95) * event.radius;
    const sizeJitter = rng.range(0.75, 1.25);
    puffs.push({
      dx: dir.x * radial,
      dy: (isFlak ? dir.y : Math.max(-0.35, dir.y)) * radial,
      dz: dir.z * radial,
      scatter: rng.range(0.08, 0.24),
      size0: (isFlak ? 1.45 : event.radius * 0.16) * sizeJitter,
      size1: (isFlak ? 2.8 : event.radius * 0.36) * sizeJitter,
      delay: rng.range(0, event.durationSec * 0.14),
      life: event.durationSec * rng.range(0.65, 0.94),
      rise: isFlak ? rng.range(1.2, 3.0) : event.radius * rng.range(0.25, 0.7),
      hot: !isFlak || i === 0,
    });
  }
  return puffs;
}

export class CombatVisuals {
  private readonly playerTracers: THREE.InstancedMesh;
  private readonly enemyTracers: THREE.InstancedMesh;
  private readonly bombs: THREE.InstancedMesh;
  private readonly explosionPuffs: THREE.InstancedMesh;
  private readonly flakFx: THREE.InstancedMesh;
  private readonly aaTracers: THREE.InstancedMesh;
  private readonly flakFlash: THREE.InstancedMesh;
  private readonly fireCores: THREE.InstancedMesh;
  private readonly smokePuffs: THREE.InstancedMesh;
  private readonly emberSparks: THREE.InstancedMesh;
  private readonly piaveEntitiesGroup = new THREE.Group();
  private readonly flakGuns: THREE.InstancedMesh;
  private readonly flakTowers: THREE.InstancedMesh;
  private readonly flakCasemates: THREE.InstancedMesh;
  private readonly trainLoco: THREE.InstancedMesh;
  private readonly trainBoxcars: THREE.InstancedMesh;
  private readonly drawbars: TrainDrawbars;
  private readonly trucks: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private vehicleLoader?: AssetLoader;
  private readonly bf109: THREE.Group;
  private readonly bf109ProxyMesh: THREE.Mesh;
  private bf109PropNode: THREE.Object3D | null = null;
  private bf109PropAngle = 0;
  private readonly wingmenGroups: THREE.Group[] = [];
  private readonly wingmenPropAngles: number[] = [];
  private readonly wingPropBlurs: THREE.InstancedMesh;
  private readonly contrails: THREE.InstancedMesh;
  private readonly contrailSegs: ContrailSeg[] = [];
  private readonly prevWingTips = new Map<string, { lx: number; ly: number; lz: number; rx: number; ry: number; rz: number; valid: boolean }>();
  private flakGunLoaded = false;
  private stack: THREE.Object3D | null = null;
  private readonly chimney = new THREE.Vector3();
  private locoGlbNode: THREE.Group | null = null;
  private boxcarModelMatrix: THREE.Matrix4 | null = null;
  private readonly piers: THREE.InstancedMesh | null;
  private readonly pierBaseMatrices: THREE.Matrix4[] = [];
  private readonly pillarHidden: boolean[] = [false, false, false];
  private readonly flakHidden = TARGETS_CONFIG.flakPositions.map(def => def.hidden);
  private readonly flakSiteHidden = TARGETS_CONFIG.flakPositions.map(def => def.hidden);
  private readonly burstPuffs = new Map<number, PuffDesc[]>();
  private readonly liveExplosionIds = new Set<number>();
  private readonly seenExplosionIds = new Set<number>();
  private readonly explosionResidues: ExplosionPlumeResidue[] = createExplosionResiduePool(
    EXPLOSION_RESIDUE_SLOTS,
    EXPLOSION_RESIDUE_MAX_PUFFS,
  );
  private explosionResidueCursor = 0;
  private readonly ballisticEmbers: BallisticEmber[] =
    createBallisticEmberPool(BALLISTIC_EMBER_SLOTS);
  private ballisticEmberCursor = 0;
  private lastSimTimeSec = -1;
  private readonly flakResidues: FlakResidue[] = [];
  private readonly seenFlakIds = new Set<number>();
  private readonly shellBornAt = new WeakMap<object, number>();
  private readonly tracerLength: number;

  constructor(scene: THREE.Scene, assetLoader?: AssetLoader, sunDir?: THREE.Vector3) {
    this.tracerLength = Math.max(4, WEAPONS_CONFIG.bulletSpeed * 0.016);

    const tracerGeo = new THREE.BoxGeometry(1, 1, 1);
    const playerTracerMat = new THREE.MeshBasicMaterial({
      color: 0xffd24a,
      toneMapped: false,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.playerTracers = new THREE.InstancedMesh(
      tracerGeo,
      playerTracerMat,
      WEAPONS_CONFIG.bulletPoolSize,
    );
    this.playerTracers.renderOrder = 5;
    this.addPool('player_tracers', this.playerTracers);

    const enemyTracerMat = new THREE.MeshBasicMaterial({
      color: 0xff5a2a,
      toneMapped: false,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.enemyTracers = new THREE.InstancedMesh(
      tracerGeo,
      enemyTracerMat,
      WEAPONS_CONFIG.enemyBulletPoolSize,
    );
    this.enemyTracers.renderOrder = 5;
    this.addPool('enemy_tracers', this.enemyTracers);

    const bombMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.78,
      metalness: 0.12,
    });
    this.bombs = new THREE.InstancedMesh(createBombGeometry(), bombMat, BOMB_CONFIG.poolSize);
    this.addPool('bombs', this.bombs);

    const billboardGeo = createSmokeBillboardGeometry();
    const puffMat = createExplosionBillboardMaterial(sunDir);
    this.explosionPuffs = new THREE.InstancedMesh(billboardGeo, puffMat, EXPLOSION_PUFF_CAPACITY);
    this.explosionPuffs.renderOrder = 4;
    this.addPool('explosion_puffs', this.explosionPuffs);

    const flakPuffMat = createSmokePlumeMaterial(sunDir, true);
    this.flakFx = new THREE.InstancedMesh(billboardGeo, flakPuffMat, FLAK_FX_CAPACITY);
    this.flakFx.renderOrder = 3;
    this.addPool('flak_fx', this.flakFx);

    // Rising ground-to-air AA tracer streaks + radial burst shrapnel needles (replaces warnRings).
    const aaTracerMat = new THREE.MeshBasicMaterial({
      toneMapped: false,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
    });
    this.aaTracers = new THREE.InstancedMesh(tracerGeo, aaTracerMat, AA_TRACER_CAPACITY);
    this.aaTracers.renderOrder = 5;
    this.addPool('aa_tracers', this.aaTracers);

    // Spiky white-orange detonation flash cores + Flak battery muzzle flashes.
    const flashGeo = new THREE.OctahedronGeometry(1, 0);
    const flashMat = new THREE.MeshBasicMaterial({
      toneMapped: false,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
    });
    this.flakFlash = new THREE.InstancedMesh(flashGeo, flashMat, FLAK_FLASH_CAPACITY);
    this.flakFlash.renderOrder = 6;
    this.addPool('flak_flash', this.flakFlash);

    const fireCoreGeo = createFireCoreGeometry();
    const fireCoreMat = createFireCoreMaterial();
    this.fireCores = new THREE.InstancedMesh(fireCoreGeo, fireCoreMat, FIRE_CORE_CAPACITY);
    this.fireCores.renderOrder = 4;
    this.addPool('fire_cores', this.fireCores);

    this.smokePuffs = new THREE.InstancedMesh(
      billboardGeo,
      createSmokePlumeMaterial(sunDir, false),
      SMOKE_PUFF_CAPACITY,
    );
    this.smokePuffs.renderOrder = 3;
    this.addPool('smoke_puffs', this.smokePuffs);

    this.emberSparks = new THREE.InstancedMesh(
      createEmberSparkGeometry(),
      createEmberSparkMaterial(),
      EMBER_SPARK_CAPACITY,
    );
    this.emberSparks.renderOrder = 5;
    this.addPool('ember_sparks', this.emberSparks);

    this.piaveEntitiesGroup.name = 'piave_combat_entities';
    scene.add(this.piaveEntitiesGroup, this.playerTracers, this.explosionPuffs, this.smokePuffs, this.emberSparks);

    const gunMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.86,
      metalness: 0.1,
    });
    const flakBatch = (id: string, geometry: THREE.BufferGeometry) => {
      const batch = new THREE.InstancedMesh(geometry, gunMat, flakSites.length);
      batch.name = id + '_fallback';
      batch.frustumCulled = false;
      this.piaveEntitiesGroup.add(batch);
      void assetLoader?.loadAssetOrProxy(id, () => new THREE.Group()).then(loaded => {
        if (loaded.source !== 'glb') return;
        const mesh = loaded.object.getObjectByProperty('isMesh', true);
        if (!(mesh instanceof THREE.Mesh)) return;
        batch.geometry.dispose();
        batch.geometry = mesh.geometry;
        batch.material = mesh.material;
        batch.name = id;
        batch.castShadow = batch.receiveShadow = true;
        if (id === 'flak88') {
          this.flakGunLoaded = true;
          flakSites.forEach((_, i) => this.placeFlak(i));
        }
      });
      return batch;
    };
    this.flakGuns = flakBatch('flak88', createFlakGunGeometry());
    this.flakTowers = flakBatch('piave-flak-tower', createFlakTowerGeometry());
    this.flakCasemates = flakBatch('piave-flak-casemate', createFlakCasemateGeometry());
    flakSites.forEach((_, i) => this.placeFlak(i));

    this.trainLoco = new THREE.InstancedMesh(createLocoGeometry(), gunMat, 1);
    this.trainLoco.name = 'train_loco_proxy';
    this.trainLoco.castShadow = this.trainLoco.receiveShadow = true;
    this.trainLoco.frustumCulled = false;
    this.zeroAll(this.trainLoco);
    this.piaveEntitiesGroup.add(this.trainLoco);

    this.trainBoxcars = new THREE.InstancedMesh(
      createBoxcarGeometry(),
      gunMat,
      TRAIN_CONFIG.boxcarCount,
    );
    this.trainBoxcars.castShadow = this.trainBoxcars.receiveShadow = true;
    this.addPool('train_boxcars', this.trainBoxcars, true);
    this.drawbars = new TrainDrawbars(TRAIN_CONFIG.boxcarCount, gunMat);
    this.piaveEntitiesGroup.add(this.drawbars);

    this.vehicleLoader = assetLoader;
    this.trucks = new THREE.InstancedMesh(
      mergeColored([
        coloredPart(new THREE.BoxGeometry(2.4, 1.3, 7.6).translate(0, 0.65, -0.6), 0x58564d),
        coloredPart(new THREE.BoxGeometry(2.4, 1, 1.6).translate(0, 1.8, -2.35), 0x41494b),
        coloredPart(new THREE.BoxGeometry(2.6, 1.5, 4.6).translate(0, 2.05, 0.9), 0xb89868),
      ]),
      new THREE.MeshStandardMaterial({ vertexColors: true }),
      TRUCKS_CONFIG.count,
    );
    this.addPool('trucks', this.trucks, true);

    // Wingmen (Ala 2 & Ala 3) reuse the cached p47.glb template (zero extra texture VRAM).
    for (let i = 0; i < WINGMEN_CONFIG.defs.length; i += 1) {
      const group = createP47(assetLoader);
      group.visible = false;
      this.piaveEntitiesGroup.add(group);
      this.wingmenGroups.push(group);
      this.wingmenPropAngles.push(i * 1.7);
    }

    const propDiscGeo = new THREE.CircleGeometry(1.64, 24);
    const propDiscMat = createPropBlurMaterial(0.46);
    this.wingPropBlurs = new THREE.InstancedMesh(
      propDiscGeo,
      propDiscMat,
      WINGMEN_CONFIG.defs.length,
    );
    this.wingPropBlurs.renderOrder = 3;
    this.addPool('wing_prop_blurs', this.wingPropBlurs);

    const contrailMat = new THREE.MeshBasicMaterial({
      color: 0xe8eef5,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    this.contrails = new THREE.InstancedMesh(tracerGeo, contrailMat, CONTRAIL_CAPACITY);
    this.contrails.renderOrder = 4;
    this.addPool('contrails', this.contrails);

    this.bf109ProxyMesh = createBf109Proxy();
    this.bf109PropNode = this.bf109ProxyMesh.getObjectByName('propeller')!;
    this.bf109ProxyMesh.frustumCulled = false;
    this.bf109 = new THREE.Group();
    this.bf109.visible = false;
    this.bf109.add(this.bf109ProxyMesh);
    this.piaveEntitiesGroup.add(this.bf109);

    const pierObj = scene.getObjectByName('piave_bridge_piers');
    this.piers = pierObj instanceof THREE.InstancedMesh ? pierObj : null;
    if (this.piers) {
      for (let i = 0; i < 3; i += 1) {
        const m = new THREE.Matrix4();
        this.piers.getMatrixAt(i, m);
        this.pierBaseMatrices.push(m);
      }
    }
  }

  private loadFighter(assetLoader: AssetLoader): void {
    void assetLoader
      .loadAssetOrProxy('bf109', () => new THREE.Group())
      .then((loaded) => {
        if (loaded.source !== 'glb') return;
        this.bf109.remove(this.bf109ProxyMesh);
        this.bf109ProxyMesh.geometry.dispose();
        if (this.bf109PropNode instanceof THREE.Mesh) this.bf109PropNode.geometry.dispose();
        (this.bf109ProxyMesh.material as THREE.Material).dispose();
        loaded.object.traverse((child) => {
          if (child instanceof THREE.Mesh) child.frustumCulled = false;
        });
        const gear = loaded.object.getObjectByName('gear');
        if (gear) gear.visible = false;
        this.bf109.add(loaded.object);
        this.bf109PropNode = loaded.object.getObjectByName('propeller') ?? null;
        if (this.bf109PropNode) this.bf109PropNode.rotation.z = this.bf109PropAngle;
      });
  }

  private placeFlak(i: number): void {
    const site = flakSites[i]!;
    const gun = this.flakGunLoaded ? site.gun : site.proxy;
    this.flakGuns.setMatrixAt(i, this.flakHidden[i] ? ZERO_MATRIX : gun);
    this.flakTowers.setMatrixAt(i, this.flakSiteHidden[i] ? ZERO_MATRIX : site.tower);
    this.flakCasemates.setMatrixAt(i, this.flakSiteHidden[i] ? ZERO_MATRIX : site.casemate);
    this.flakGuns.instanceMatrix.needsUpdate = true;
    this.flakTowers.instanceMatrix.needsUpdate = true;
    this.flakCasemates.instanceMatrix.needsUpdate = true;
  }

  private loadTrain(assetLoader: AssetLoader): void {
    void assetLoader
      .loadAssetOrProxy('segunda-engine', () => new THREE.Group())
      .then((loaded) => {
        if (loaded.source !== 'glb') return;
        const wrapper = new THREE.Group();
        wrapper.visible = false;
        wrapper.rotation.order = 'YXZ';
        const stack = loaded.object.getObjectByName('StackLip');
        if (!stack || !loaded.object.getObjectByProperty('isMesh', true)) return;
        this.stack = stack;
        wrapper.add(loaded.object);
        this.piaveEntitiesGroup.add(wrapper);
        this.locoGlbNode = wrapper;
        this.piaveEntitiesGroup.remove(this.trainLoco);
        this.trainLoco.geometry.dispose();
      });

    void assetLoader
      .loadAssetOrProxy('segunda-boxcar', () => new THREE.Group())
      .then((loaded) => {
        if (loaded.source !== 'glb') return;
        const model = loaded.object;
        const meshes = model.getObjectsByProperty('isMesh', true);
        const mesh = meshes[0];
        if (meshes.length !== 1 || !(mesh instanceof THREE.Mesh)) return;

        model.updateMatrixWorld(true);
        this.boxcarModelMatrix = mesh.matrixWorld;

        const batch = this.trainBoxcars;
        this.submitPool(batch, 0);
        batch.geometry.dispose();
        batch.geometry = mesh.geometry;
        batch.material = mesh.material;
        batch.castShadow = mesh.castShadow;
        batch.receiveShadow = mesh.receiveShadow;
      });
  }

  setPiaveEntitiesVisible(visible: boolean): void {
    if (this.piaveEntitiesGroup.visible !== visible) this.resetTransientVfx();
    else this.submitPool(this.playerTracers, 0);
    this.piaveEntitiesGroup.visible = visible;
  }

  private addPool(name: string, mesh: THREE.InstancedMesh, frustumCulled = false): void {
    mesh.name = name;
    mesh.frustumCulled = frustumCulled;
    this.submitPool(mesh, 0);
    this.piaveEntitiesGroup.add(mesh);
  }

  private submitPool(mesh: THREE.InstancedMesh, count: number): void {
    mesh.count = count;
    mesh.visible = count > 0;
    if (!mesh.visible) return;
    if (mesh.frustumCulled) mesh.computeBoundingSphere();
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  private zeroAll(mesh: THREE.InstancedMesh): void {
    for (let i = 0; i < mesh.count; i += 1) {
      mesh.setMatrixAt(i, ZERO_MATRIX);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  setPropBlurOpacity(maxOpacity: number): void {
    const mat = this.wingPropBlurs.material as THREE.MeshBasicMaterial;
    mat.opacity = clamp(maxOpacity * 0.82, 0, 0.9);
    mat.visible = maxOpacity > 0.005;
  }

  sync(
    combat: CombatState,
    renderState: WorldRenderState,
    alpha: number,
    camera: THREE.PerspectiveCamera,
    bridgeDown = false,
  ): void {
    const simTimeSec = renderState.simTimeSec;
    if (this.lastSimTimeSec >= 0 && simTimeSec < this.lastSimTimeSec - 0.5) {
      this.resetTransientVfx();
    }
    const propDt =
      this.lastSimTimeSec >= 0 ? Math.min(0.1, Math.max(0, simTimeSec - this.lastSimTimeSec)) : 0;
    this.lastSimTimeSec = simTimeSec;
    this.syncPlayerTracers(combat.playerBullets, renderState);
    this.writeTracerPool(this.enemyTracers, combat.enemyBullets.items);
    this.syncBombs(combat);
    this.syncExplosions(combat, simTimeSec);
    this.syncFlakFx(combat, simTimeSec, camera);
    const steaming = this.syncTrain(combat, alpha, bridgeDown);
    this.syncSmoke(combat, simTimeSec, bridgeDown, steaming);
    if (this.vehicleLoader && renderState.screen === 'mission') {
      this.loadTrain(this.vehicleLoader);
      void this.loadTruck(this.vehicleLoader);
      this.loadFighter(this.vehicleLoader);
      this.vehicleLoader = undefined;
    }
    this.syncTrucks(combat, alpha);
    this.syncFighter(combat, alpha, propDt);
    this.syncWingmen(combat, alpha, propDt);
    this.syncContrails(combat, renderState, simTimeSec);
    this.syncDestroyedTargets(combat);
  }

  private syncTrain(combat: CombatState, alpha: number, bridgeDown: boolean): boolean {
    const train = combat.train;
    const loco = train.loco;
    const pose = piaveCarPose(loco, combat, bridgeDown, alpha);
    const locoVisible = isTrainCarRenderedLive(train, loco) && pose.z < TRAIN_HIDE_Z;
    if (this.locoGlbNode) {
      this.locoGlbNode.visible = locoVisible;
      if (locoVisible) {
        this.locoGlbNode.position.copy(pose);
        this.locoGlbNode.rotation.set(pose.pitchRad, pose.headingRad, 0, 'YXZ');
      }
    } else {
      if (locoVisible) {
        tmpObj.position.copy(pose);
        tmpObj.rotation.set(pose.pitchRad, pose.headingRad, 0, 'YXZ');
        tmpObj.scale.set(1, 1, 1);
        tmpObj.updateMatrix();
        this.chimney.set(0, 4.89, 7.15).applyMatrix4(tmpObj.matrix);
        this.trainLoco.setMatrixAt(0, tmpObj.matrix);
      } else {
        this.trainLoco.setMatrixAt(0, ZERO_MATRIX);
      }
      this.trainLoco.instanceMatrix.needsUpdate = true;
    }

    this.drawbars.begin();
    if (locoVisible) this.drawbars.place(this.locoGlbNode ?? tmpObj, 0, !this.locoGlbNode);
    const model = this.boxcarModelMatrix;
    let count = 0;
    for (let i = 0; i < this.trainBoxcars.instanceMatrix.count; i += 1) {
      const car = train.boxcars[i];
      if (!car || !isTrainCarRenderedLive(train, car)) continue;
      const carPose = piaveCarPose(car, combat, bridgeDown, alpha);
      if (carPose.z >= TRAIN_HIDE_Z) continue;
      tmpObj.position.copy(carPose);
      tmpObj.rotation.set(carPose.pitchRad, carPose.headingRad, 0, 'YXZ');
      tmpObj.scale.set(1, 1, 1);
      tmpObj.updateMatrix();
      const lead = i === 0 ? loco : train.boxcars[i - 1];
      const spacing = i === 0 ? firstSpacing : TRAIN_CONFIG.boxcarSpacing;
      let coupled = !!lead && Math.abs(lerp(lead.prevS - car.prevS, lead.s - car.s, alpha) - spacing) < 1e-5;
      if (bridgeDown && lead && coupled) {
        const a = lerp(lead.prevPos.z, lead.pos.z, alpha);
        const b = lerp(car.prevPos.z, car.pos.z, alpha);
        coupled = (a <= RAIL_POINTS.bridgeGapStartZ || b >= RAIL_POINTS.bridgeGapEndZ) &&
          tippedSpan(a, combat, true) === tippedSpan(b, combat, true);
      }
      this.drawbars.place(tmpObj, i + 1, !model, spacing, coupled);
      if (model) tmpObj.matrix.multiply(model);
      this.trainBoxcars.setMatrixAt(count++, tmpObj.matrix);
    }
    tmpObj.rotation.order = 'XYZ';
    this.submitPool(this.trainBoxcars, count);
    this.drawbars.finish();
    return locoVisible;
  }

  private async loadTruck(loader: AssetLoader): Promise<void> {
    const loaded = await loader.loadAssetOrProxy('piave-truck', () => new THREE.Group());
    if (loaded.source !== 'glb') return;
    const mesh = loaded.object.getObjectByProperty('isMesh', true);
    if (!(mesh instanceof THREE.Mesh) || !(mesh.material instanceof THREE.MeshStandardMaterial)) return;
    const batch = this.trucks;
    batch.geometry.dispose();
    batch.material.dispose();
    batch.geometry = mesh.geometry;
    batch.material = mesh.material;
    batch.castShadow = mesh.castShadow;
    batch.receiveShadow = mesh.receiveShadow;
    if (batch.count) batch.computeBoundingSphere();
  }

  private syncTrucks(combat: CombatState, alpha: number): void {
    let cursor = 0;
    for (let i = 0; i < this.trucks.instanceMatrix.count; i += 1) {
      const truck = combat.trucks[i];
      if (!combat.trucksStarted || !truck || !truck.active || truck.destroyed) continue;
      const tx = lerp(truck.prevPos.x, truck.pos.x, alpha);
      const tz = lerp(truck.prevPos.z, truck.pos.z, alpha);
      const { y, pitch, roll } = sampleTruckPose(tx, tz);
      tmpObj.position.set(tx, y, tz);
      tmpObj.rotation.set(pitch, truck.headingRad, roll, 'YXZ');
      // The GLB spans local Z −4.4 to +3.2 m. Center the footprint on the hit sphere.
      tmpObj.translateZ(0.6);
      tmpObj.scale.set(1, 1, 1);
      tmpObj.updateMatrix();
      this.trucks.setMatrixAt(cursor++, tmpObj.matrix);
    }
    tmpObj.rotation.order = 'XYZ';
    this.submitPool(this.trucks, cursor);
  }

  syncPlayerTracers(pool: BulletPool, frame: WorldRenderState): void {
    if (frame.screen !== 'mission' || frame.player.isDead) {
      this.submitPool(this.playerTracers, 0);
      return;
    }
    this.writeTracerPool(this.playerTracers, pool.items);
  }

  private writeTracerPool(
    mesh: THREE.InstancedMesh,
    bullets: ReadonlyArray<{ active: boolean; pos: { x: number; y: number; z: number }; vel: { x: number; y: number; z: number } }>,
  ): void {
    const len = this.tracerLength;
    let cursor = 0;
    for (let i = 0; i < mesh.instanceMatrix.count; i += 1) {
      const b = bullets[i];
      if (!b || !b.active) continue;
      tmpDir.set(b.vel.x, b.vel.y, b.vel.z);
      if (tmpDir.lengthSq() < 1e-6) continue;
      tmpDir.normalize();
      tmpQuat.setFromUnitVectors(UNIT_Z, tmpDir);
      tmpObj.position.set(b.pos.x, b.pos.y, b.pos.z);
      tmpObj.quaternion.copy(tmpQuat);
      tmpObj.scale.set(0.17, 0.17, len);
      tmpObj.updateMatrix();
      mesh.setMatrixAt(cursor++, tmpObj.matrix);
    }
    this.submitPool(mesh, cursor);
  }

  private syncBombs(combat: CombatState): void {
    const items = combat.bombs.items;
    let cursor = 0;
    for (let i = 0; i < this.bombs.instanceMatrix.count; i += 1) {
      const b = items[i];
      if (!b || !b.active) continue;
      tmpDir.set(b.vel.x, b.vel.y, b.vel.z);
      if (tmpDir.lengthSq() < 1e-6) tmpDir.set(0, -1, 0);
      tmpDir.normalize();
      tmpQuat.setFromUnitVectors(UNIT_Z, tmpDir);
      tmpObj.position.set(b.pos.x, b.pos.y, b.pos.z);
      tmpObj.quaternion.copy(tmpQuat);
      tmpObj.scale.set(1.35, 1.35, 1.35);
      tmpObj.updateMatrix();
      this.bombs.setMatrixAt(cursor++, tmpObj.matrix);
    }
    this.submitPool(this.bombs, cursor);
  }

  syncFatalImpact(combat: CombatState, simTimeSec: number, impact: FatalImpact): void {
    this.syncExplosions(combat, simTimeSec, impact);
    this.syncResidues(simTimeSec, 0, 0, impact);
  }

  resetTransientVfx(): void {
    this.submitPool(this.playerTracers, 0);
    this.submitPool(this.explosionPuffs, 0);
    this.submitPool(this.smokePuffs, 0);
    this.submitPool(this.emberSparks, 0);
    this.seenExplosionIds.clear();
    this.seenFlakIds.clear();
    this.burstPuffs.clear();
    this.flakResidues.length = 0;
    this.contrailSegs.length = 0;
    this.prevWingTips.clear();
    for (const r of this.explosionResidues) r.active = false;
    for (const e of this.ballisticEmbers) e.active = false;
  }

  private spawnEmberBurst(
    x: number,
    y: number,
    z: number,
    count: number,
    speedMin: number,
    speedMax: number,
    bornSec: number,
    seed: number,
    upBias: number,
    impact?: FatalImpact,
  ): void {
    const rng = createRng(seed);
    for (let i = 0; i < count; i += 1) {
      const slot = this.ballisticEmbers[this.ballisticEmberCursor]!;
      this.ballisticEmberCursor = (this.ballisticEmberCursor + 1) % this.ballisticEmbers.length;
      const d = randomInSphere(rng, 1);
      const speed = rng.range(speedMin, speedMax);
      slot.active = true;
      slot.bornSec = bornSec;
      slot.lifeSec = rng.range(0.6, 1.4);
      slot.x = x + d.x * 1.4;
      slot.y = y + Math.max(0, d.y) * 1.4;
      slot.z = z + d.z * 1.4;
      slot.vx = d.x * speed;
      slot.vy = (Math.abs(d.y) * 0.7 + upBias) * speed;
      slot.vz = d.z * speed;
      if (impact) {
        slot.vx += impact.velocity.x * 0.4;
        slot.vz += impact.velocity.z * 0.4;
        if (impact.cause === 'flak') slot.vy = d.y * speed + impact.velocity.y * 0.4;
      }
      slot.size = rng.range(0.85, 1.85);
      slot.gravity = rng.range(16, 24);
    }
  }

  private captureExplosionPlume(event: ExplosionEvent, simTimeSec: number): void {
    const slot = this.explosionResidues[this.explosionResidueCursor]!;
    this.explosionResidueCursor = (this.explosionResidueCursor + 1) % this.explosionResidues.length;
    const rng = createRng(event.seed ^ 0x2e91);
    const visual = EXPLOSION_VISUALS[event.kind];
    const puffCount = clamp(visual ? visual.puffs : 12, 8, EXPLOSION_RESIDUE_MAX_PUFFS);
    slot.active = true;
    slot.id = event.id;
    slot.x = event.pos.x;
    slot.y = event.pos.y;
    slot.z = event.pos.z;
    slot.bornSec = simTimeSec - event.ageSec;
    slot.puffCount = puffCount;
    let maxLife = 0;
    const radiusScale = Math.max(0.6, event.radius / 34);
    for (let i = 0; i < puffCount; i += 1) {
      const p = slot.puffs[i]!;
      const d = randomInSphere(rng, 1);
      p.ox = d.x * event.radius * rng.range(0.08, 0.28);
      p.oy = Math.max(0, d.y) * event.radius * rng.range(0.04, 0.22);
      p.oz = d.z * event.radius * rng.range(0.08, 0.28);
      p.riseSpeed = rng.range(14, 24);
      p.size0 = rng.range(2.8, 4.5) * radiusScale;
      p.size1 = rng.range(11.0, 15.5) * radiusScale;
      p.delaySec = rng.range(0.08, 0.34);
      p.lifeSec = rng.range(6.0, 9.0);
      p.curlAmp = rng.range(1.6, 4.2);
      p.phase = rng.range(0, Math.PI * 2);
      const end = p.delaySec + p.lifeSec;
      if (end > maxLife) maxLife = end;
    }
    slot.maxLifeSec = maxLife;
  }

  private syncExplosions(combat: CombatState, simTimeSec: number, impact?: FatalImpact): void {
    this.liveExplosionIds.clear();
    let cursor = 0;
    const capacity = this.explosionPuffs.instanceMatrix.count;

    for (const event of combat.explosions) {
      if (impact && event.kind !== 'player') continue;
      this.liveExplosionIds.add(event.id);
      if (event.kind === 'flak') continue;
      if (!this.seenExplosionIds.has(event.id)) {
        this.seenExplosionIds.add(event.id);
        this.captureExplosionPlume(event, simTimeSec);
        this.spawnEmberBurst(
          event.pos.x,
          event.pos.y + 1.2,
          event.pos.z,
          event.kind === 'truck' ? 10 : 16,
          16,
          40,
          simTimeSec - event.ageSec,
          event.seed ^ 0x9b31,
          0.55,
          impact,
        );
      }

      // Phase 1 hot flash core (0.00 - 0.35 s).
      if (event.ageSec < 0.35 && cursor < capacity) {
        const ft = Math.max(impact ? 0.16 : 0, event.ageSec / 0.35);
        const flashScale =
          event.radius * 0.26 * (ft < 0.16 ? ft / 0.16 : 1 - (ft - 0.16) / 0.84);
        if (flashScale > 0.2) {
          tmpObj.position.set(event.pos.x, event.pos.y + (impact ? 0 : 1.5), event.pos.z);
          tmpObj.rotation.set(0, 0, event.seed * 0.7 + ft * 2.5);
          tmpObj.scale.set(flashScale, flashScale, clamp(1 - ft * 0.65, 0.15, 0.96));
          tmpObj.updateMatrix();
          this.explosionPuffs.setMatrixAt(cursor, tmpObj.matrix);
          sampleColorStops(FIREBALL_COLORS, FIREBALL_STOPS, ft * 0.65, tmpColor);
          this.explosionPuffs.setColorAt(cursor, tmpColor);
          cursor += 1;
        }
      }

      let puffs = this.burstPuffs.get(event.id);
      if (!puffs) {
        puffs = buildPuffDescs(event);
        this.burstPuffs.set(event.id, puffs);
      }
      for (const puff of puffs) {
        if (cursor >= capacity) break;
        const age = event.ageSec - puff.delay;
        if (age <= 0 || age >= puff.life) continue;
        const t = age / puff.life;
        const easeOut = 1 - (1 - t) * (1 - t);
        const envelope = Math.min(1, t / 0.06) * (1 - smoothstep(0.62, 1, t));
        const size = lerp(puff.size0, puff.size1, easeOut) * (0.45 + 0.55 * envelope);
        const x = event.pos.x + puff.dx * (puff.scatter + 0.62 * easeOut);
        const y = event.pos.y + puff.dy * (puff.scatter + 0.62 * easeOut) + puff.rise * t;
        const z = event.pos.z + puff.dz * (puff.scatter + 0.62 * easeOut);
        tmpObj.position.set(x, impact?.cause === 'ground' ? event.pos.y + Math.max(0, y - event.pos.y) * 0.55 : y, z);
        tmpObj.rotation.set(0, 0, t * 1.4 + event.seed + puff.dx * 0.1);
        tmpObj.scale.set(Math.max(0.01, size), Math.max(0.01, size), clamp(envelope * 0.92, 0.02, 0.94));
        tmpObj.updateMatrix();
        this.explosionPuffs.setMatrixAt(cursor, tmpObj.matrix);
        sampleColorStops(FIREBALL_COLORS, FIREBALL_STOPS, t, tmpColor);
        this.explosionPuffs.setColorAt(cursor, tmpColor);
        cursor += 1;
      }
    }
    this.submitPool(this.explosionPuffs, cursor);

    for (const id of this.burstPuffs.keys()) {
      if (!this.liveExplosionIds.has(id)) this.burstPuffs.delete(id);
    }
  }

  private syncFlakFx(
    combat: CombatState,
    simTimeSec: number,
    camera: THREE.PerspectiveCamera,
  ): void {
    let tracerCursor = 0;
    let flashCursor = 0;
    let puffCursor = 0;
    const tracerCap = this.aaTracers.instanceMatrix.count;
    const flashCap = this.flakFlash.instanceMatrix.count;
    const puffCap = this.flakFx.instanceMatrix.count;

    // Stage 0: Ground Flak battery muzzle flash + rising orange-red AA tracer streaks.
    for (const shell of combat.flakShells) {
      if (!shell.active) {
        this.shellBornAt.delete(shell);
        continue;
      }
      let born = this.shellBornAt.get(shell);
      if (born === undefined) {
        born = simTimeSec;
        this.shellBornAt.set(shell, born);
      }
      const flightAge = Math.max(0, simTimeSec - born);

      // Brief ground muzzle flash at elevated Flak tower gun deck when a round leaves the gun.
      const srcFlak = combat.flaks[shell.sourceIndex];
      if (srcFlak && !srcFlak.destroyed && flightAge < 0.14 && flashCursor < flashCap) {
        const k = 1 - flightAge / 0.14;
        if (this.flakGunLoaded) {
          tmpObj.position.copy(FLAK_MUZZLE).applyMatrix4(flakSites[shell.sourceIndex]!.gun);
        } else {
          tmpObj.position.set(srcFlak.pos.x, srcFlak.pos.y + FLAK_TOWER_DECK_Y + 3, srcFlak.pos.z);
        }
        tmpObj.rotation.set(flightAge * 14, flightAge * 19, 0);
        tmpObj.scale.setScalar(0.6 + 2.4 * k);
        tmpObj.updateMatrix();
        this.flakFlash.setMatrixAt(flashCursor, tmpObj.matrix);
        this.flakFlash.setColorAt(flashCursor, tmpColor.setHex(k > 0.5 ? 0xfff8d8 : 0xff9b26));
        flashCursor += 1;
      }

      // Staggered rising AA tracer pair stretched along shell velocity vector.
      tmpDir.set(shell.vel.x, shell.vel.y, shell.vel.z);
      if (tmpDir.lengthSq() > 1e-4) {
        tmpDir.normalize();
        tmpQuat.setFromUnitVectors(UNIT_Z, tmpDir);

        if (tracerCursor < tracerCap) {
          tmpObj.position.set(shell.pos.x, shell.pos.y, shell.pos.z);
          tmpObj.quaternion.copy(tmpQuat);
          tmpObj.scale.set(0.24, 0.24, 18);
          tmpObj.updateMatrix();
          this.aaTracers.setMatrixAt(tracerCursor, tmpObj.matrix);
          this.aaTracers.setColorAt(tracerCursor, tmpColor.setHex(0xffcc55));
          tracerCursor += 1;
        }
        if (tracerCursor < tracerCap) {
          tmpObj.position.set(
            shell.pos.x - tmpDir.x * 24,
            shell.pos.y - tmpDir.y * 24,
            shell.pos.z - tmpDir.z * 24,
          );
          tmpObj.quaternion.copy(tmpQuat);
          tmpObj.scale.set(0.18, 0.18, 15);
          tmpObj.updateMatrix();
          this.aaTracers.setMatrixAt(tracerCursor, tmpObj.matrix);
          this.aaTracers.setColorAt(tracerCursor, tmpColor.setHex(0xff5e2b));
          tracerCursor += 1;
        }
      }
    }

    // Capture new flak bursts into a 3.4 s lingering visual residue list (no combat state mutation).
    for (const event of combat.explosions) {
      if (event.kind !== 'flak' || this.seenFlakIds.has(event.id)) continue;
      this.seenFlakIds.add(event.id);
      this.spawnEmberBurst(
        event.pos.x,
        event.pos.y,
        event.pos.z,
        5,
        14,
        30,
        simTimeSec - event.ageSec,
        event.seed ^ 0x3c17,
        0.1,
      );
      const puffs = buildPuffDescs(event);
      const rng = createRng(event.seed ^ 0x51a7);
      const sparks: Array<{ dx: number; dy: number; dz: number; len: number }> = [];
      for (let s = 0; s < 6; s += 1) {
        const d = randomInSphere(rng, 1);
        sparks.push({ dx: d.x, dy: d.y, dz: d.z, len: rng.range(4.5, 9.5) });
      }
      this.flakResidues.push({
        id: event.id,
        pos: { x: event.pos.x, y: event.pos.y, z: event.pos.z },
        bornSimSec: simTimeSec - event.ageSec,
        seed: event.seed,
        puffs,
        sparks,
      });
      if (this.flakResidues.length > 16) {
        this.flakResidues.shift();
      }
    }

    // Prune expired residues (also clears on checkpoint reset when simTimeSec jumps backwards).
    let writeIdx = 0;
    for (let i = 0; i < this.flakResidues.length; i += 1) {
      const res = this.flakResidues[i]!;
      const age = simTimeSec - res.bornSimSec;
      if (age >= 0 && age < FLAK_CLOUD_LIFE_SEC) {
        this.flakResidues[writeIdx] = res;
        writeIdx += 1;
      }
    }
    this.flakResidues.length = writeIdx;

    // Stage 1 (flash core + spark needles) & Stage 2-3 (lingering jagged charcoal inkblots).
    for (const res of this.flakResidues) {
      const age = simTimeSec - res.bornSimSec;

      // Spiky dual-octahedron flash star (0.00 - 0.16 s), tightly capped & distance-faded near lens.
      if (age < 0.16) {
        const pop = age < 0.045 ? age / 0.045 : Math.max(0, 1 - (age - 0.045) / 0.115);
        const distFlash = Math.hypot(
          res.pos.x - camera.position.x,
          res.pos.y - camera.position.y,
          res.pos.z - camera.position.z,
        );
        const flashGuard = smoothstep(22, 55, distFlash);
        const flashRadius = Math.min(5.2, lerp(1.1, 4.9, pop)) * flashGuard;
        if (flashRadius > 0.1) {
          for (let pair = 0; pair < 2 && flashCursor < flashCap; pair += 1) {
            tmpObj.position.set(res.pos.x, res.pos.y, res.pos.z);
            tmpObj.rotation.set(
              res.seed + pair * 0.85,
              res.seed * 0.7 + pair * 1.1,
              pair * 0.65,
            );
            tmpObj.scale.set(
              flashRadius * (pair === 0 ? 0.95 : 0.7),
              flashRadius * (pair === 0 ? 1.12 : 0.88),
              flashRadius * (pair === 0 ? 0.82 : 1.05),
            );
            tmpObj.updateMatrix();
            this.flakFlash.setMatrixAt(flashCursor, tmpObj.matrix);
            this.flakFlash.setColorAt(
              flashCursor,
              tmpColor.setHex(pair === 0 && age < 0.06 ? 0xfff8d8 : 0xff9b26),
            );
            flashCursor += 1;
          }
        }
      }

      // Shrapnel spark needles flying radially outward (0.00 - 0.22 s)
      if (age < 0.22) {
        const st = age / 0.22;
        const travel = 4 + 20 * st;
        for (const sp of res.sparks) {
          if (tracerCursor >= tracerCap) break;
          tmpDir.set(sp.dx, sp.dy, sp.dz).normalize();
          tmpQuat.setFromUnitVectors(UNIT_Z, tmpDir);
          tmpObj.position.set(
            res.pos.x + tmpDir.x * travel,
            res.pos.y + tmpDir.y * travel,
            res.pos.z + tmpDir.z * travel,
          );
          tmpObj.quaternion.copy(tmpQuat);
          tmpObj.scale.set(0.14, 0.14, sp.len * (1 - st * 0.55));
          tmpObj.updateMatrix();
          this.aaTracers.setMatrixAt(tracerCursor, tmpObj.matrix);
          this.aaTracers.setColorAt(
            tracerCursor,
            tmpColor.setHex(st < 0.4 ? 0xffd27d : 0xff7722),
          );
          tracerCursor += 1;
        }
      }

      // Lingering jagged charcoal-black smoke inkblots (0.04 - 3.40 s) with downwind shear
      for (const puff of res.puffs) {
        if (puffCursor >= puffCap) break;
        const pAge = age - puff.delay * 0.4;
        if (pAge <= 0.03 || pAge >= FLAK_CLOUD_LIFE_SEC) continue;
        const t = pAge / FLAK_CLOUD_LIFE_SEC;
        const expand = 1 - Math.pow(1 - Math.min(1, pAge / 0.35), 2);
        const fade = t < 0.6 ? 1 : lerp(1, 0.14, (t - 0.6) / 0.4);
        const shear = pAge * 1.8;
        const px = res.pos.x + puff.dx * (puff.scatter + 0.55 * expand) + WIND_X * 0.35 * shear;
        const py = res.pos.y + puff.dy * (puff.scatter + 0.55 * expand) + puff.rise * t;
        const pz = res.pos.z + puff.dz * (puff.scatter + 0.55 * expand) + WIND_Z * 0.35 * shear;

        const distToCam = Math.hypot(
          px - camera.position.x,
          py - camera.position.y,
          pz - camera.position.z,
        );
        const camGuard = smoothstep(18, 42, distToCam);
        const size = lerp(puff.size0, puff.size1, expand) * (0.55 + 0.45 * fade) * camGuard;
        const alphaVal = clamp(fade * camGuard * 0.92, 0.0, 0.92);
        if (size <= 0.08 || alphaVal <= 0.01) continue;

        tmpObj.position.set(px, py, pz);
        tmpObj.rotation.set(0, 0, t * 0.9 + res.seed * 0.37 + puff.dx * 0.15);
        tmpObj.scale.set(size, size, alphaVal);
        tmpObj.updateMatrix();
        this.flakFx.setMatrixAt(puffCursor, tmpObj.matrix);
        sampleColorStops(FLAK_INKBLOT_COLORS, FLAK_INKBLOT_STOPS, t, tmpColor);
        this.flakFx.setColorAt(puffCursor, tmpColor);
        puffCursor += 1;
      }
    }

    this.submitPool(this.aaTracers, tracerCursor);
    this.submitPool(this.flakFlash, flashCursor);
    this.submitPool(this.flakFx, puffCursor);
  }

  private syncSmoke(combat: CombatState, simTimeSec: number, bridgeDown: boolean, steaming: boolean): void {
    let cursor = 0;
    const capacity = this.smokePuffs.instanceMatrix.count;
    let fireCursor = 0;
    const fireCap = this.fireCores.instanceMatrix.count;
    let emberCursor = 0;
    const emberCap = this.emberSparks.instanceMatrix.count;

    // 3-layer flickering flame tongues (#E2531D outer -> #FF9B26 mid -> #FFF0A8 core) + rising embers.
    const writeFireCore = (
      x: number,
      y: number,
      z: number,
      baseScale: number,
      phaseOffset: number,
    ): void => {
      for (let layer = 0; layer < 3 && fireCursor < fireCap; layer += 1) {
        // 8..12 Hz flame flicker (in radians/sec) with layered soft billboard tongues.
        const freqRad = (8.5 + layer * 1.7) * Math.PI * 2;
        const flicker = 0.84 + 0.16 * Math.sin(simTimeSec * freqRad + phaseOffset + layer * 1.9);
        const s = baseScale * (layer === 0 ? 1.15 : layer === 1 ? 0.86 : 0.56) * flicker;
        const swayX = Math.sin(simTimeSec * 6.2 + phaseOffset + layer * 1.3) * baseScale * 0.16;
        const swayZ = Math.cos(simTimeSec * 5.4 + phaseOffset + layer * 1.1) * baseScale * 0.16;
        const leanAngle = Math.sin(simTimeSec * 8.4 + phaseOffset + layer) * 0.55;
        const alphaVal = layer === 0 ? 0.88 : layer === 1 ? 0.92 : 0.96;
        tmpObj.position.set(x + swayX, y + layer * baseScale * 0.18, z + swayZ);
        tmpObj.rotation.set(0, 0, leanAngle);
        tmpObj.scale.set(s * 0.95, s * (1.28 - layer * 0.14), alphaVal);
        tmpObj.updateMatrix();
        this.fireCores.setMatrixAt(fireCursor, tmpObj.matrix);
        this.fireCores.setColorAt(fireCursor, tmpColor.setHex(FIRE_LAYER_COLORS[layer]!));
        fireCursor += 1;
      }

      const ambientCount = 4;
      const period = 1.6;
      for (let e = 0; e < ambientCount && emberCursor < emberCap; e += 1) {
        const phase = ((simTimeSec / period + phaseOffset * 0.13 + e / ambientCount) % 1 + 1) % 1;
        const angle = phase * 5.2 + phaseOffset + e * 1.57;
        const spiralR = baseScale * (0.45 + phase * 1.1);
        const ex = x + Math.cos(angle) * spiralR + WIND_X * phase * 1.4;
        const ey = y + 1.0 + phase * (baseScale * 7.5 + 14);
        const ez = z + Math.sin(angle) * spiralR + WIND_Z * phase * 1.4;
        const scale = (1 - phase) * (0.85 + baseScale * 0.18);
        if (scale <= 0.05) continue;
        tmpObj.position.set(ex, ey, ez);
        tmpObj.rotation.set(0.3, angle, 0.2);
        tmpObj.scale.set(scale, scale, scale * 1.2);
        tmpObj.updateMatrix();
        this.emberSparks.setMatrixAt(emberCursor, tmpObj.matrix);
        sampleColorStops(EMBER_COLORS, EMBER_STOPS, phase, tmpColor);
        this.emberSparks.setColorAt(emberCursor, tmpColor);
        emberCursor += 1;
      }
    };

    const writeColumn = (
      baseX: number,
      baseY: number,
      baseZ: number,
      ageSec: number,
      puffCount: number,
      periodSec: number,
      rise: number,
      size0: number,
      size1: number,
    ): void => {
      const clock = Math.max(0, simTimeSec - ageSec);
      for (let i = 0; i < puffCount; i += 1) {
        if (cursor >= capacity) return;
        const phase = ((clock / periodSec + i / puffCount) % 1 + 1) % 1;
        const envelope = smoothstep(0, 0.08, phase) * (1 - smoothstep(0.76, 1, phase));
        const size = lerp(size0, size1, phase) * (0.45 + 0.55 * smoothstep(0, 0.12, phase));
        const alphaVal = clamp(envelope * 0.86, 0.0, 0.86);
        if (size <= 0.05 || alphaVal <= 0.01) continue;
        const drift = phase * periodSec * 0.48;
        const curlAngle = phase * 6.283 + i * 1.3;
        const curlAmp = 3.4 * phase;
        tmpObj.position.set(
          baseX + WIND_X * drift + Math.sin(curlAngle) * curlAmp,
          baseY + phase * rise,
          baseZ + WIND_Z * drift + Math.cos(curlAngle) * curlAmp,
        );
        tmpObj.rotation.set(0, 0, phase * 1.6 + i * 1.17);
        tmpObj.scale.set(size, size, alphaVal);
        tmpObj.updateMatrix();
        this.smokePuffs.setMatrixAt(cursor, tmpObj.matrix);
        sampleColorStops(OIL_SMOKE_COLORS, OIL_SMOKE_STOPS, phase, tmpColor);
        this.smokePuffs.setColorAt(cursor, tmpColor);
        cursor += 1;
      }
    };

    for (const pillar of combat.pillars) {
      if (!pillar.destroyed || (bridgeDown && pillar.index === 1)) continue;
      const side = pillar.index - 1;
      const x = pillar.pos.x + (bridgeDown ? side * 6 : 0);
      const z = pillar.pos.z - (bridgeDown ? side * 24 : 0);
      writeFireCore(x, bridgeDown ? 1.2 : pillar.pos.y + 6.5, z, 5.4, pillar.index * 2.1);
      writeColumn(
        x,
        bridgeDown ? 2 : pillar.pos.y + 8,
        z,
        pillar.destroyedAtSec,
        bridgeDown ? PILLAR_SMOKE_PUFFS * 2 : PILLAR_SMOKE_PUFFS,
        PILLAR_SMOKE_PERIOD_SEC,
        bridgeDown ? 105 : 215,
        bridgeDown ? 10 : 6,
        bridgeDown ? 29 : 38,
      );
      if (bridgeDown) break;
    }
    for (const flak of combat.flaks) {
      if (!flak.destroyed) continue;
      writeFireCore(flak.pos.x, flak.pos.y + FLAK_TOWER_DECK_Y + 1.2, flak.pos.z, 3.2, flak.index * 3.3);
      writeColumn(
        flak.pos.x,
        flak.pos.y + FLAK_TOWER_DECK_Y + 1.5,
        flak.pos.z,
        flak.destroyedAtSec,
        FLAK_SMOKE_PUFFS,
        FLAK_SMOKE_PERIOD_SEC,
        88,
        3.0,
        16.0,
      );
    }
    if (combat.trucksStarted) {
      for (const truck of combat.trucks) {
        if (!truck.destroyed) continue;
        writeColumn(
          truck.pos.x,
          truck.pos.y + 1.5,
          truck.pos.z,
          truck.destroyedAtSec,
          5,
          3.8,
          48,
          2.2,
          10.5,
        );
      }
    }
    for (let i = 0; i < combat.smokeColumns.length; i += 1) {
      const col = combat.smokeColumns[i]!;
      if (!col.active) continue;
      const isDepot = col.kind === 'depot';
      const colBaseY = Math.max(col.pos.y, samplePoValleyVisualY(col.pos.x, col.pos.z));
      if (isDepot) {
        writeFireCore(col.pos.x, colBaseY + 2.2, col.pos.z, 4.6, i * 1.9);
      }
      writeColumn(
        col.pos.x,
        colBaseY + (isDepot ? 4 : 3),
        col.pos.z,
        col.startedAtSec,
        isDepot ? 10 : 6,
        isDepot ? 6.0 : 4.5,
        isDepot ? 205 : 115,
        isDepot ? 5.5 : 3.0,
        isDepot ? 36.0 : 18.0,
      );
    }

    const germanDepotY = samplePoValleyVisualY(GERMAN_DEPOT_POS.x, GERMAN_DEPOT_POS.z) + 1.5;
    writeFireCore(GERMAN_DEPOT_POS.x, germanDepotY + 1.8, GERMAN_DEPOT_POS.z, 4.0, 7.1);
    writeColumn(
      GERMAN_DEPOT_POS.x,
      germanDepotY + 3,
      GERMAN_DEPOT_POS.z,
      0,
      8,
      5.6,
      180,
      4.5,
      28,
    );

    // Live steam/coal locomotive plume emitted at chimney and trailing behind along -heading.
    if (steaming) {
      const loco = combat.train.loco;
      const fwdX = Math.sin(loco.headingRad);
      const fwdZ = Math.cos(loco.headingRad);
      const rightX = Math.cos(loco.headingRad);
      const rightZ = -Math.sin(loco.headingRad);
      this.stack?.getWorldPosition(this.chimney);
      const { x: chimX, y: baseY, z: chimZ } = this.chimney;
      const locoPuffs = 14;
      const periodSec = 4.8;
      const trailSpeed = combat.train.stopped ? 0 : combat.train.speed;
      const rise = combat.train.stopped ? 78 : 64;
      const clock = Math.max(0, simTimeSec - combat.train.startedAtSec);
      for (let i = 0; i < locoPuffs; i += 1) {
        if (cursor >= capacity) break;
        const phase = ((clock / periodSec + i / locoPuffs) % 1 + 1) % 1;
        const envelope = smoothstep(0, 0.07, phase) * (1 - smoothstep(0.76, 1, phase));
        const size = lerp(2.1, 12.0, phase) * (0.45 + 0.55 * smoothstep(0, 0.1, phase));
        const alphaVal = clamp(envelope * 0.76, 0.0, 0.76);
        if (size <= 0.05 || alphaVal <= 0.01) continue;
        const age = phase * periodSec;
        const trail = trailSpeed * age * 0.78;
        const windDrift = age * 0.36;
        const lateralCurl = Math.sin(phase * 6.283 + i * 1.1) * 1.8 * phase;
        tmpObj.position.set(
          chimX - fwdX * trail + WIND_X * windDrift + rightX * lateralCurl,
          baseY + phase * rise,
          chimZ - fwdZ * trail + WIND_Z * windDrift + rightZ * lateralCurl,
        );
        tmpObj.rotation.set(0, 0, phase * 1.8 + i * 0.93);
        tmpObj.scale.set(size, size, alphaVal);
        tmpObj.updateMatrix();
        this.smokePuffs.setMatrixAt(cursor, tmpObj.matrix);
        if (i % 3 === 0) {
          sampleColorStops(LOCO_COAL_COLORS, LOCO_COAL_STOPS, phase, tmpColor);
        } else {
          sampleColorStops(LOCO_STEAM_COLORS, LOCO_STEAM_STOPS, phase, tmpColor);
        }
        this.smokePuffs.setColorAt(cursor, tmpColor);
        cursor += 1;
      }
    }

    if (combat.train.started) {
      for (const car of trainCars(combat.train)) {
        if (!isTrainWreckVisible(combat.train, car) || !car.destroyedPos) continue;
        const { x, y, z } = carAnchor(piaveCarPose(car, combat, bridgeDown));
        writeFireCore(x, y - 0.2, z, 3.6, car.index * 2.7);
        writeColumn(
          x,
          y,
          z,
          car.destroyedAtSec,
          6,
          4.0,
          82,
          3.2,
          17,
        );
      }
    }

    this.submitPool(this.fireCores, fireCursor);
    this.syncResidues(simTimeSec, cursor, emberCursor);
  }

  private syncResidues(simTimeSec: number, cursor: number, emberCursor: number, impact?: FatalImpact): void {
    const capacity = this.smokePuffs.instanceMatrix.count;
    const emberCap = this.emberSparks.instanceMatrix.count;
    // Phase 2-3 lingering buoyant dark oil plumes from recent explosions (6-9 s).
    for (let r = 0; r < this.explosionResidues.length; r += 1) {
      const res = this.explosionResidues[r]!;
      if (!res.active) continue;
      const elapsed = simTimeSec - res.bornSec;
      if (elapsed < 0 || elapsed >= res.maxLifeSec) {
        res.active = false;
        continue;
      }
      for (let i = 0; i < res.puffCount && cursor < capacity; i += 1) {
        const p = res.puffs[i]!;
        const pAge = elapsed - p.delaySec;
        if (pAge <= 0 || pAge >= p.lifeSec) continue;
        const t = pAge / p.lifeSec;
        const envelope = smoothstep(0, 0.08, t) * (1 - smoothstep(0.72, 1, t));
        const size = lerp(p.size0, p.size1, t) * (0.5 + 0.5 * smoothstep(0, 0.12, t));
        const alphaVal = clamp(envelope * 0.84, 0.0, 0.84);
        if (size <= 0.1 || alphaVal <= 0.01) continue;
        const curlAngle = t * 5.0 + p.phase;
        tmpObj.position.set(
          res.x + p.ox + WIND_X * pAge * 0.42 + Math.sin(curlAngle) * p.curlAmp * t,
          res.y + p.oy + p.riseSpeed * pAge * (1 - 0.25 * t),
          res.z + p.oz + WIND_Z * pAge * 0.42 + Math.cos(curlAngle) * p.curlAmp * t,
        );
        if (impact?.cause === 'flak') {
          tmpObj.position.addScaledVector(tmpVecA.copy(impact.velocity), Math.min(pAge, 0.6) * 0.5);
          tmpObj.position.y -= p.riseSpeed * pAge * 0.8;
        }
        tmpObj.rotation.set(0, 0, t * 1.5 + p.phase);
        tmpObj.scale.set(size, size, alphaVal);
        tmpObj.updateMatrix();
        this.smokePuffs.setMatrixAt(cursor, tmpObj.matrix);
        sampleColorStops(OIL_SMOKE_COLORS, OIL_SMOKE_STOPS, t, tmpColor);
        this.smokePuffs.setColorAt(cursor, tmpColor);
        cursor += 1;
      }
    }

    // Ballistic ember sparks from explosions & Flak bursts.
    for (let i = 0; i < this.ballisticEmbers.length && emberCursor < emberCap; i += 1) {
      const e = this.ballisticEmbers[i]!;
      if (!e.active) continue;
      const age = simTimeSec - e.bornSec;
      if (age < 0 || age >= e.lifeSec) {
        e.active = false;
        continue;
      }
      const t = age / e.lifeSec;
      const px = e.x + e.vx * age;
      const py = e.y + e.vy * age - 0.5 * e.gravity * age * age;
      const pz = e.z + e.vz * age;
      if (py < 0.1) {
        e.active = false;
        continue;
      }
      tmpDir.set(e.vx, e.vy - e.gravity * age, e.vz);
      if (tmpDir.lengthSq() > 1e-4) {
        tmpDir.normalize();
        tmpQuat.setFromUnitVectors(UNIT_Z, tmpDir);
        tmpObj.quaternion.copy(tmpQuat);
      }
      const scale = e.size * (1 - t * 0.72);
      tmpObj.position.set(px, py, pz);
      tmpObj.scale.set(scale, scale, scale * 1.4);
      tmpObj.updateMatrix();
      this.emberSparks.setMatrixAt(emberCursor, tmpObj.matrix);
      sampleColorStops(EMBER_COLORS, EMBER_STOPS, t, tmpColor);
      this.emberSparks.setColorAt(emberCursor, tmpColor);
      emberCursor += 1;
    }

    this.submitPool(this.smokePuffs, cursor);
    this.submitPool(this.emberSparks, emberCursor);
  }

  private syncFighter(combat: CombatState, alpha: number, propDt: number): void {
    const f = combat.fighter;
    if (!f.active || !f.alive) {
      this.bf109.visible = false;
      return;
    }
    this.bf109.visible = true;
    this.bf109.position.set(
      lerp(f.prevPos.x, f.pos.x, alpha),
      lerp(f.prevPos.y, f.pos.y, alpha),
      lerp(f.prevPos.z, f.pos.z, alpha),
    );
    const qa = quatFromEulerYXZDeg(f.prevRotationDeg.x, f.prevRotationDeg.y, f.prevRotationDeg.z);
    const qb = quatFromEulerYXZDeg(f.rotationDeg.x, f.rotationDeg.y, f.rotationDeg.z);
    const q = quatSlerp(qa, qb, alpha);
    tmpQuat.set(q.x, q.y, q.z, q.w);
    this.bf109.quaternion.copy(tmpQuat);

    if (propDt > 0) {
      const spinRate = computePropSpinRate(0.92, lenVec3(f.velocity));
      this.bf109PropAngle = (this.bf109PropAngle + spinRate * propDt) % (Math.PI * 2);
    }
    if (this.bf109PropNode) {
      this.bf109PropNode.rotation.z = this.bf109PropAngle;
    }
  }

  private syncWingmen(combat: CombatState, alpha: number, propDt: number): void {
    let cursor = 0;
    for (let i = 0; i < this.wingmenGroups.length; i += 1) {
      const w = combat.wingmen[i];
      const group = this.wingmenGroups[i]!;
      if (!w || !w.active) {
        group.visible = false;
        continue;
      }
      group.visible = true;
      const wx = lerp(w.prevPos.x, w.pos.x, alpha);
      const wy = lerp(w.prevPos.y, w.pos.y, alpha);
      const wz = lerp(w.prevPos.z, w.pos.z, alpha);
      group.position.set(wx, wy, wz);

      const qa = quatFromEulerYXZDeg(w.prevRotationDeg.x, w.prevRotationDeg.y, w.prevRotationDeg.z);
      const qb = quatFromEulerYXZDeg(w.rotationDeg.x, w.rotationDeg.y, w.rotationDeg.z);
      const q = quatSlerp(qa, qb, alpha);
      group.quaternion.set(q.x, q.y, q.z, q.w);
      const departing = w.phase === 'GROUND' || w.phase === 'TAKEOFF';
      if (departing) {
        // Wingmen add the runway elevation to a wheel height that already includes it.
        const lift = wy - WORLD_CONFIG.runway.y - WINGMEN_CONFIG.wheelY;
        const offset = WORLD_CONFIG.runway.y * (1 - THREE.MathUtils.smoothstep(lift, 0, 2));
        group.position.y = Math.max(WINGMEN_CONFIG.wheelY, wy - offset);
      }
      poseP47(group, departing ? group.position.y - WORLD_CONFIG.runway.y : Infinity);

      const inferredThrottle = clamp((w.speed - 20) / 45, 0.35, 1.0);
      const spinRate = computePropSpinRate(inferredThrottle, w.speed);
      const nextAngle =
        ((this.wingmenPropAngles[i] ?? 0) + spinRate * propDt) % (Math.PI * 2);
      this.wingmenPropAngles[i] = nextAngle;
      const propNode = group.getObjectByName('propeller');
      if (propNode) {
        propNode.rotation.z = nextAngle;
      }

      if (spinRate > 19) {
        tmpObj.position.set(-0.0016, -0.0134, -4.55).applyQuaternion(group.quaternion).add(group.position);
        tmpObj.quaternion.copy(group.quaternion);
        tmpObj.rotateZ(nextAngle * 0.72 + i * 1.7);
        tmpObj.scale.set(1, 1, 1);
        tmpObj.updateMatrix();
        this.wingPropBlurs.setMatrixAt(cursor++, tmpObj.matrix);
      }
    }
    this.submitPool(this.wingPropBlurs, cursor);
  }

  private syncContrails(
    combat: CombatState,
    renderState: WorldRenderState,
    simTimeSec: number,
  ): void {
    const recordAircraft = (
      key: string,
      pos: { x: number; y: number; z: number },
      rotDeg: { x: number; y: number; z: number },
      emit: boolean,
    ): void => {
      let prev = this.prevWingTips.get(key);
      if (!prev) {
        prev = { lx: 0, ly: 0, lz: 0, rx: 0, ry: 0, rz: 0, valid: false };
        this.prevWingTips.set(key, prev);
      }
      if (!emit) {
        prev.valid = false;
        return;
      }
      const q = quatFromEulerYXZDeg(rotDeg.x, rotDeg.y, rotDeg.z);
      tmpQuat.set(q.x, q.y, q.z, q.w);
      tmpVecA.set(-6.1, 0.05, -0.6).applyQuaternion(tmpQuat);
      tmpVecB.set(6.1, 0.05, -0.6).applyQuaternion(tmpQuat);
      const lx = pos.x + tmpVecA.x;
      const ly = pos.y + tmpVecA.y;
      const lz = pos.z + tmpVecA.z;
      const rx = pos.x + tmpVecB.x;
      const ry = pos.y + tmpVecB.y;
      const rz = pos.z + tmpVecB.z;

      if (prev.valid) {
        const distL = Math.hypot(lx - prev.lx, ly - prev.ly, lz - prev.lz);
        if (distL > 1.2 && distL < 45) {
          this.contrailSegs.push({
            ax: prev.lx, ay: prev.ly, az: prev.lz,
            bx: lx, by: ly, bz: lz,
            bornSec: simTimeSec,
          });
          this.contrailSegs.push({
            ax: prev.rx, ay: prev.ry, az: prev.rz,
            bx: rx, by: ry, bz: rz,
            bornSec: simTimeSec,
          });
          prev.lx = lx; prev.ly = ly; prev.lz = lz;
          prev.rx = rx; prev.ry = ry; prev.rz = rz;
        } else if (distL >= 45) {
          prev.lx = lx; prev.ly = ly; prev.lz = lz;
          prev.rx = rx; prev.ry = ry; prev.rz = rz;
        }
      } else {
        prev.lx = lx; prev.ly = ly; prev.lz = lz;
        prev.rx = rx; prev.ry = ry; prev.rz = rz;
        prev.valid = true;
      }
    };

    const p = renderState.player;
    // 260 mph in HUD scale corresponds to ~36 m/s; also trigger on hard banks (> 22 deg).
    const playerTrail = !p.isDead && p.altitudeAgl > 6 && (p.speed >= 36 || Math.abs(p.rotationDeg.z) > 22);
    recordAircraft('player', p.pos, p.rotationDeg, playerTrail);

    for (const w of combat.wingmen) {
      const wingTrail = w.active && w.phase !== 'GROUND' && w.speed >= 36;
      recordAircraft(w.id, w.pos, w.rotationDeg, wingTrail);
    }

    // Prune expired contrail segments and keep bounded to pool capacity.
    let write = 0;
    for (let i = 0; i < this.contrailSegs.length; i += 1) {
      const seg = this.contrailSegs[i]!;
      const age = simTimeSec - seg.bornSec;
      if (age >= 0 && age < CONTRAIL_LIFE_SEC) {
        this.contrailSegs[write] = seg;
        write += 1;
      }
    }
    this.contrailSegs.length = write;
    if (this.contrailSegs.length > CONTRAIL_CAPACITY) {
      this.contrailSegs.splice(0, this.contrailSegs.length - CONTRAIL_CAPACITY);
    }

    let cursor = 0;
    for (const seg of this.contrailSegs) {
      const t = clamp((simTimeSec - seg.bornSec) / CONTRAIL_LIFE_SEC, 0, 1);
      tmpDir.set(seg.bx - seg.ax, seg.by - seg.ay, seg.bz - seg.az);
      const len = tmpDir.length();
      if (len < 0.05) continue;
      tmpDir.divideScalar(len);
      tmpQuat.setFromUnitVectors(UNIT_Z, tmpDir);
      const thickness = lerp(0.18, 0.03, t);
      tmpObj.position.set(
        (seg.ax + seg.bx) * 0.5,
        (seg.ay + seg.by) * 0.5,
        (seg.az + seg.bz) * 0.5,
      );
      tmpObj.quaternion.copy(tmpQuat);
      tmpObj.scale.set(thickness, thickness, len * 1.08);
      tmpObj.updateMatrix();
      this.contrails.setMatrixAt(cursor++, tmpObj.matrix);
    }
    this.submitPool(this.contrails, cursor);
  }

  private syncDestroyedTargets(combat: CombatState): void {
    let piersDirty = false;
    if (this.piers) {
      for (let i = 0; i < combat.pillars.length && i < this.pillarHidden.length; i += 1) {
        const destroyed = combat.pillars[i]!.destroyed;
        if (destroyed !== this.pillarHidden[i]) {
          this.pillarHidden[i] = destroyed;
          this.piers.setMatrixAt(i, destroyed ? ZERO_MATRIX : this.pierBaseMatrices[i]!);
          piersDirty = true;
        }
      }
      if (piersDirty) this.piers.instanceMatrix.needsUpdate = true;
    }

    for (let i = 0; i < combat.flaks.length; i += 1) {
      const flak = combat.flaks[i]!;
      const hide = flak.destroyed || flak.hidden;
      if (hide === this.flakHidden[i] && flak.hidden === this.flakSiteHidden[i]) continue;
      this.flakHidden[i] = hide;
      this.flakSiteHidden[i] = flak.hidden;
      this.placeFlak(i);
    }
  }
}
