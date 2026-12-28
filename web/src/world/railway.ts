import * as THREE from 'three';
import { RAIL_PATH, RAIL_POINTS, railLength, railPoseAt, sAtZ } from '../combat/railPath.ts';
import { WORLD_CONFIG } from '../core/config.ts';
import { PALETTE } from '../render/palette.ts';
import { samplePoValleyHeight, samplePoValleyVisualY } from './poValley.ts';
import { applyValleyMistToObject } from './valleyMist.ts';

const BRIDGE_DECK_RAIL_Y = 15.16;
const RAIL_DECK_OFFSET = 16.4 - BRIDGE_DECK_RAIL_Y;
const ABUTMENT_SOUTH_Z = 2282;
const ABUTMENT_NORTH_Z = 2618;
const HERO_SLEEPER_HALF_Z = 950;
const BRIDGE_CENTER_Z = 2450;

function smoothstep01(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t * t * (3 - 2 * t);
}

// Reconciles physics car.pos.y (16.4 on bridge/causeways vs terrain+0.8 on plain) with
// the visual rail-top elevation (15.16 m flush on railway_bridge.glb deck; ground+0.8..1.1 off-bridge).
export function railSurfaceYAtZ(z: number, sampleY: number): number {
  let deckWeight = 0;
  if (z >= RAIL_POINTS.straightSouthZ && z <= RAIL_POINTS.straightNorthZ) {
    deckWeight = 1;
  } else if (z > 1900 && z < RAIL_POINTS.straightSouthZ) {
    deckWeight = smoothstep01((z - 1900) / (RAIL_POINTS.straightSouthZ - 1900));
  } else if (z > RAIL_POINTS.straightNorthZ && z < 3250) {
    deckWeight = 1 - smoothstep01((z - RAIL_POINTS.straightNorthZ) / (3250 - RAIL_POINTS.straightNorthZ));
  }
  return sampleY - deckWeight * RAIL_DECK_OFFSET;
}

export function railPitchAtS(s: number): number {
  const halfSpan = 4.0;
  const p0 = railPoseAt(Math.max(0, s - halfSpan));
  const p1 = railPoseAt(Math.min(railLength, s + halfSpan));
  const y0 = railSurfaceYAtZ(p0.z, p0.y);
  const y1 = railSurfaceYAtZ(p1.z, p1.y);
  const ds = Math.hypot(p1.x - p0.x, p1.z - p0.z);
  if (ds < 0.1) return 0;
  return -Math.atan2(y1 - y0, ds);
}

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
): void {
  const box = new THREE.BoxGeometry(w, h, d);
  const nonIdx = box.toNonIndexed();
  box.dispose();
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
  const abutmentH = BRIDGE_DECK_RAIL_Y - 0.15;
  for (const z of [ABUTMENT_SOUTH_Z, ABUTMENT_NORTH_Z]) {
    appendColoredBox(positions, colors, 19, abutmentH - 1, 18, bridgeX, (abutmentH - 1) / 2, z, 0, abutmentCol);
    appendColoredBox(positions, colors, 20, 1, 19, bridgeX, abutmentH - 0.5, z, 0, abutmentCol);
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
  for (const z of [bridgeGapStartZ, bridgeGapEndZ]) {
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
    flatShading: true,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'railway_steel_rails';
  mesh.frustumCulled = false;
  return { mesh, outsideCount };
}

function buildHeroSleepersMesh(): THREE.InstancedMesh {
  const sMin = sAtZ(BRIDGE_CENTER_Z - HERO_SLEEPER_HALF_Z);
  const sMax = sAtZ(BRIDGE_CENTER_Z + HERO_SLEEPER_HALF_Z);
  const poses: Array<{ x: number; y: number; z: number; yaw: number; pitch: number }> = [];

  for (let s = sMin; s <= sMax; s += 2.5) {
    const p = railPoseAt(s);
    if (p.z > ABUTMENT_SOUTH_Z && p.z < ABUTMENT_NORTH_Z) continue;
    poses.push({
      x: p.x,
      y: railSurfaceYAtZ(p.z, p.y) - 0.02,
      z: p.z,
      yaw: p.headingRad,
      pitch: railPitchAtS(s),
    });
  }

  const geo = new THREE.BoxGeometry(3.2, 0.16, 0.36);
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
  return mesh;
}

export function createEndlessRailway() {
  void RAIL_PATH;
  const group = new THREE.Group();
  group.name = 'endless_railway';
  group.add(buildEmbankmentAndPolesMesh());
  const { mesh, outsideCount } = buildSteelRailsMesh();
  group.add(mesh);
  group.add(buildHeroSleepersMesh());
  applyValleyMistToObject(group);
  return Object.assign(group, {
    setBridgeDown(down: boolean) {
      mesh.geometry.setDrawRange(0, down ? outsideCount : Infinity);
    },
  });
}
