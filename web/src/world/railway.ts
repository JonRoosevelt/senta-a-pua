import * as THREE from 'three';
import { SOUTH_END, NORTH_END, HINGE_Y, tippedSpan, railSurfaceYAtZ, railPitchAtS, RAIL_PATH, RAIL_POINTS, railLength, railPoseAt, sAtZ } from '../combat/railPath.ts';
import type { CombatState } from '../combat/targets.ts';
import { WORLD_CONFIG } from '../core/config.ts';
import { PALETTE } from '../render/palette.ts';
import { samplePoValleyHeight, samplePoValleyVisualY } from './poValley.ts';
import { applyValleyMistToObject } from './valleyMist.ts';

const ABUTMENT_SOUTH_Z = SOUTH_END.z;
const ABUTMENT_NORTH_Z = NORTH_END.z;
const HERO_SLEEPER_HALF_Z = 950;
const BRIDGE_CENTER_Z = 2450;

function tipFromBank({ z, pitch }: typeof SOUTH_END) {
  return new THREE.Matrix4().makeTranslation(0, HINGE_Y, z)
    .multiply(new THREE.Matrix4().makeRotationX(pitch))
    .multiply(new THREE.Matrix4().makeTranslation(0, -HINGE_Y, -z));
}

const southTilt = tipFromBank(SOUTH_END);
const northTilt = tipFromBank(NORTH_END);

export function bridgeEndTilt(z: number, combat: CombatState, down: boolean) {
  const span = tippedSpan(z, combat, down);
  if (span) return span === SOUTH_END ? southTilt : northTilt;
}

export { railPitchAtS, railSurfaceYAtZ };

interface TrackNode {
  x: number;
  y: number;
  z: number;
  ux: number;
  uz: number;
  groundY: number;
}

function sampleTrackNodes(sStart: number, sEnd: number): TrackNode[] {
  const nodes: TrackNode[] = [];
  let s = sStart;
  while (s <= sEnd) {
    const pose = railPoseAt(s);
    const y = railSurfaceYAtZ(pose.z, pose.y);
    nodes.push({
      x: pose.x,
      y,
      z: pose.z,
      ux: Math.cos(pose.headingRad),
      uz: -Math.sin(pose.headingRad),
      groundY: samplePoValleyHeight(pose.x, pose.z),
    });
    if (s >= sEnd) break;
    const onCurveOrRamp =
      (pose.z >= 1120 && pose.z <= 2000) || (pose.z >= 2900 && pose.z <= 3280);
    const step = onCurveOrRamp ? 12 : 30;
    s = Math.min(sEnd, s + step);
  }
  return nodes;
}

function pushQuad(
  positions: number[],
  colors: number[],
  ax: number,
  ay: number,
  az: number,
  a1x: number,
  a1y: number,
  a1z: number,
  b1x: number,
  b1y: number,
  b1z: number,
  bx: number,
  by: number,
  bz: number,
  col: THREE.Color,
): void {
  positions.push(
    ax, ay, az,
    a1x, a1y, a1z,
    b1x, b1y, b1z,
    ax, ay, az,
    b1x, b1y, b1z,
    bx, by, bz,
  );
  for (let i = 0; i < 6; i += 1) {
    colors.push(col.r, col.g, col.b);
  }
}

function appendColoredBox(
  positions: number[],
  colors: number[],
  w: number,
  h: number,
  d: number,
  cx: number,
  cy: number,
  cz: number,
  yawRad: number,
  col: THREE.Color,
  baseWidth = w,
): void {
  const box = new THREE.BoxGeometry(w, h, d);
  const nonIdx = box.toNonIndexed();
  box.dispose();
  if (baseWidth !== w) {
    const vertices = nonIdx.getAttribute('position');
    for (let i = 0; i < vertices.count; i++) {
      if (vertices.getY(i) < 0) vertices.setX(i, vertices.getX(i) * baseWidth / w);
    }
  }
  const mat = new THREE.Matrix4().compose(
    new THREE.Vector3(cx, cy, cz),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad),
    new THREE.Vector3(1, 1, 1),
  );
  nonIdx.applyMatrix4(mat);
  const posAttr = nonIdx.attributes.position!;
  for (let i = 0; i < posAttr.count; i += 1) {
    positions.push(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
    colors.push(col.r, col.g, col.b);
  }
  nonIdx.dispose();
}

function buildEmbankmentAndPolesMesh(): THREE.Mesh {
  const positions: number[] = [];
  const colors: number[] = [];

  const grass = new THREE.Color(PALETTE.fieldOlive);
  const clay = new THREE.Color(0xaa915f);
  const ballastCol = new THREE.Color(0x5b564e);
  const poleWood = new THREE.Color(0x4e3a28);
  const insulatorCol = new THREE.Color(0xd9d4c5);

  const sSouthEnd = sAtZ(ABUTMENT_SOUTH_Z);
  const sNorthStart = sAtZ(ABUTMENT_NORTH_Z);
  const segments: TrackNode[][] = [
    sampleTrackNodes(0, sSouthEnd),
    sampleTrackNodes(sNorthStart, railLength),
  ];

  function profile(node: TrackNode) {
    const { x, y, z, ux, uz, groundY } = node;
    const rise = Math.max(0, y - groundY);
    const setback = Math.max(0, ABUTMENT_SOUTH_Z - z, z - ABUTMENT_NORTH_Z);
    const row = [];
    for (const side of [-1, 1]) {
      const width = Math.min(9 + setback * 0.4, 5 + rise * (1.65 + 0.14 * Math.sin(z * 0.042 + side)));
      const tx = x + side * ux * width;
      const tz = z + side * uz * width;
      const toe = samplePoValleyVisualY(tx, tz, true) - 0.35;
      const turf = grass.clone().lerp(clay, 0.33 + 0.3 * Math.sin(z * 0.034 + side));
      const shoulder = clay.clone().lerp(grass, 0.25 + 0.24 * Math.sin(z * 0.061 - side));
      const bank = [
        { x: tx, y: toe, z: tz, color: turf },
        { x: x + side * ux * 4, y: y - 0.55, z: z + side * uz * 4, color: shoulder },
        { x: x + side * ux * 2.5, y: y - 0.08, z: z + side * uz * 2.5, color: ballastCol },
      ];
      row.push(...(side < 0 ? bank : bank.reverse()));
    }
    return row;
  }

  for (const nodes of segments) {
    const rows = nodes.map(profile);
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1]!;
      const b = rows[i]!;
      for (let band = 0; band < 5; band++) {
        const slope = band === 0 || band === 4;
        for (const v of [a[band]!, b[band]!, b[band + 1]!, a[band]!, b[band + 1]!, a[band + 1]!]) {
          positions.push(v.x, v.y, v.z);
          const col = slope ? v.color : ballastCol;
          colors.push(col.r, col.g, col.b);
        }
      }
    }
  }
  const bankVertices = positions.length / 3;

  // Merge telegraph poles along the visible rail corridor (+0 DC).
  const sPoleMin = sAtZ(-1400);
  const sPoleMax = sAtZ(4400);
  for (let s = sPoleMin; s <= sPoleMax; s += 56) {
    const pose = railPoseAt(s);
    if (pose.z > 2245 && pose.z < 2655) continue;
    const railY = railSurfaceYAtZ(pose.z, pose.y);
    const centerGround = samplePoValleyHeight(pose.x, pose.z);
    const sideOffset = 7.2 + Math.max(0, railY - centerGround) * 1.8;
    const px = pose.x + Math.cos(pose.headingRad) * sideOffset;
    const pz = pose.z - Math.sin(pose.headingRad) * sideOffset;
    const py = samplePoValleyVisualY(px, pz, true);
    appendColoredBox(positions, colors, 0.28, 6.6, 0.28, px, py + 3.3, pz, pose.headingRad, poleWood);
    appendColoredBox(positions, colors, 1.9, 0.2, 0.2, px, py + 5.9, pz, pose.headingRad, poleWood);
    const ux = Math.cos(pose.headingRad) * 0.72;
    const uz = -Math.sin(pose.headingRad) * 0.72;
    appendColoredBox(positions, colors, 0.16, 0.22, 0.16, px + ux, py + 6.1, pz + uz, pose.headingRad, insulatorCol);
    appendColoredBox(positions, colors, 0.16, 0.22, 0.16, px - ux, py + 6.1, pz - uz, pose.headingRad, insulatorCol);
  }

  // Merge both stone Piave river abutments into railway_embankment (-1 DC).
  const abutmentCol = new THREE.Color(PALETTE.bridgePier);
  const bridgeX = WORLD_CONFIG.landmarks.piaveBridgePos.x;
  for (const z of [ABUTMENT_SOUTH_Z, ABUTMENT_NORTH_Z]) {
    const towardBank = Math.sign(z - BRIDGE_CENTER_Z);
    appendColoredBox(positions, colors, 13, 13.6, 12, bridgeX, 5.8, z + towardBank * 2, 0, abutmentCol, 18);
    appendColoredBox(positions, colors, 14, 1, 13, bridgeX, 13.1, z + towardBank * 2, 0, abutmentCol);
    appendColoredBox(positions, colors, 5, 1.48, 2, bridgeX, 14.34, z + towardBank, 0, ballastCol, 10);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  // Soften the turf normals toward the valley floor under the low morning sun.
  const normals = geo.getAttribute('normal');
  const normal = new THREE.Vector3();
  for (let i = 0; i < bankVertices; i++) {
    normal.fromBufferAttribute(normals, i);
    normal.y += 5;
    normal.normalize();
    normals.setXYZ(i, normal.x, normal.y, normal.z);
  }

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.93,
    metalness: 0.02,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'railway_embankment';
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

function buildSteelRailsMesh() {
  const positions: number[] = [];
  const dummyColors: number[] = [];
  const unusedCol = new THREE.Color(0xffffff);
  const nodes = sampleTrackNodes(0, railLength);
  const { bridgeGapStartZ, bridgeGapEndZ } = RAIL_POINTS;
  for (const z of [ABUTMENT_SOUTH_Z, bridgeGapStartZ, bridgeGapEndZ, ABUTMENT_NORTH_Z]) {
    const i = nodes.findIndex(node => node.z >= z);
    const s = sAtZ(z);
    if (nodes[i]!.z !== z) nodes.splice(i, 0, ...sampleTrackNodes(s, s));
  }
  const middle: number[] = [];
  const railOffsets = [-0.88, 0.88];
  const halfRailW = 0.14;

  for (const offset of railOffsets) {
    const oL = offset - halfRailW;
    const oR = offset + halfRailW;
    for (let i = 0; i < nodes.length - 1; i += 1) {
      const n0 = nodes[i]!;
      const n1 = nodes[i + 1]!;
      const y0 = n0.y + 0.13;
      const y1 = n1.y + 0.13;
      pushQuad(
        n0.z >= bridgeGapStartZ && n1.z <= bridgeGapEndZ ? middle : positions,
        dummyColors,
        n0.x + n0.ux * oL, y0, n0.z + n0.uz * oL,
        n1.x + n1.ux * oL, y1, n1.z + n1.uz * oL,
        n1.x + n1.ux * oR, y1, n1.z + n1.uz * oR,
        n0.x + n0.ux * oR, y0, n0.z + n0.uz * oR,
        unusedCol,
      );
    }
  }

  const outsideCount = positions.length / 3;
  positions.push(...middle);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    color: 0x3a3d40,
    roughness: 0.48,
    metalness: 0.52,
    // The rail strips sit flush with the sleeper tops.
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    flatShading: true,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'railway_steel_rails';
  mesh.frustumCulled = false;
  return { mesh, outsideCount };
}

function buildHeroSleepersMesh() {
  const sMin = sAtZ(BRIDGE_CENTER_Z - HERO_SLEEPER_HALF_Z);
  const sMax = sAtZ(BRIDGE_CENTER_Z + HERO_SLEEPER_HALF_Z);
  const poses: Array<{ x: number; y: number; z: number; yaw: number; pitch: number }> = [];

  const middle: typeof poses = [];
  for (let s = sMin; s <= sMax; s += 2.5) {
    const p = railPoseAt(s);
    const inGap = p.z > RAIL_POINTS.bridgeGapStartZ && p.z < RAIL_POINTS.bridgeGapEndZ;
    (inGap ? middle : poses).push({
      x: p.x,
      y: railSurfaceYAtZ(p.z, p.y) + 0.025,
      z: p.z,
      yaw: p.headingRad,
      pitch: railPitchAtS(s),
    });
  }

  const outsideCount = poses.length;
  poses.push(...middle);
  const geo = new THREE.BoxGeometry(3.2, 0.21, 0.36);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x5c4332,
    roughness: 0.94,
    metalness: 0.0,
    flatShading: true,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, poses.length));
  mesh.name = 'railway_sleepers';
  mesh.frustumCulled = false;

  const dummy = new THREE.Object3D();
  dummy.rotation.order = 'YXZ';
  for (let i = 0; i < poses.length; i += 1) {
    const p = poses[i]!;
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(p.pitch, p.yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  return { mesh, outsideCount };
}

export function createEndlessRailway() {
  void RAIL_PATH;
  const group = new THREE.Group();
  group.name = 'endless_railway';
  group.add(buildEmbankmentAndPolesMesh());
  const { mesh, outsideCount } = buildSteelRailsMesh();
  group.add(mesh);
  const sleepers = buildHeroSleepersMesh();
  group.add(sleepers.mesh);
  applyValleyMistToObject(group);
  const position = mesh.geometry.getAttribute('position');
  const level = position.clone();
  const ties = sleepers.mesh.instanceMatrix.array.slice();
  const point = new THREE.Vector3();
  const matrix = new THREE.Matrix4();
  return Object.assign(group, {
    setBridgeDown(down: boolean, combat: CombatState) {
      for (let i = 0; i < outsideCount; i++) {
        const z = level.getZ(i);
        if (z < ABUTMENT_SOUTH_Z || z > ABUTMENT_NORTH_Z) continue;
        point.fromBufferAttribute(level, i);
        const tilt = bridgeEndTilt(z, combat, down);
        if (tilt) point.applyMatrix4(tilt);
        position.setXYZ(i, point.x, point.y, point.z);
      }
      position.needsUpdate = true;
      for (let i = 0; i < sleepers.outsideCount; i++) {
        const z = ties[i * 16 + 14]!;
        if (z < ABUTMENT_SOUTH_Z || z > ABUTMENT_NORTH_Z) continue;
        matrix.fromArray(ties, i * 16);
        const tilt = bridgeEndTilt(z, combat, down);
        if (tilt) matrix.premultiply(tilt);
        sleepers.mesh.setMatrixAt(i, matrix);
      }
      sleepers.mesh.instanceMatrix.needsUpdate = true;
      sleepers.mesh.count = down ? sleepers.outsideCount : sleepers.mesh.instanceMatrix.count;
      mesh.geometry.setDrawRange(0, down ? outsideCount : Infinity);
    },
  });
}
