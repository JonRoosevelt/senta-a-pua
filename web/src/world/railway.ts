import * as THREE from 'three';
import { RAIL_PATH, RAIL_POINTS, railLength, railPoseAt, sAtZ } from '../combat/railPath.ts';
import { WORLD_CONFIG } from '../core/config.ts';
import { PALETTE } from '../render/palette.ts';
import { samplePoValleyHeight } from './poValley.ts';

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

  const slopeEarth = new THREE.Color(0x7c7054);
  const slopeCauseway = new THREE.Color(0x888172);
  const ballastCol = new THREE.Color(0x5b564e);
  const poleWood = new THREE.Color(0x4e3a28);
  const insulatorCol = new THREE.Color(0xd9d4c5);

  const sSouthEnd = sAtZ(ABUTMENT_SOUTH_Z);
  const sNorthStart = sAtZ(ABUTMENT_NORTH_Z);
  const segments: TrackNode[][] = [
    sampleTrackNodes(0, sSouthEnd),
    sampleTrackNodes(sNorthStart, railLength),
  ];

  const profilePoint = (
    node: TrackNode,
    idx: number,
  ): [number, number, number] => {
    const heightAboveGround = Math.max(0, node.y - node.groundY);
    const toeHalfW = 4.6 + heightAboveGround * 0.7;
    if (idx === 0) {
      const px = node.x - node.ux * toeHalfW;
      const pz = node.z - node.uz * toeHalfW;
      return [px, samplePoValleyHeight(px, pz) - 3.5, pz];
    }
    if (idx === 1) {
      return [node.x - node.ux * 4.0, node.y - 0.55, node.z - node.uz * 4.0];
    }
    if (idx === 2) {
      return [node.x - node.ux * 2.5, node.y - 0.08, node.z - node.uz * 2.5];
    }
    if (idx === 3) {
      return [node.x + node.ux * 2.5, node.y - 0.08, node.z + node.uz * 2.5];
    }
    if (idx === 4) {
      return [node.x + node.ux * 4.0, node.y - 0.55, node.z + node.uz * 4.0];
    }
    const px = node.x + node.ux * toeHalfW;
    const pz = node.z + node.uz * toeHalfW;
    return [px, samplePoValleyHeight(px, pz) - 3.5, pz];
  };

  for (const nodes of segments) {
    for (let i = 0; i < nodes.length - 1; i += 1) {
      const n0 = nodes[i]!;
      const n1 = nodes[i + 1]!;
      const midZ = (n0.z + n1.z) * 0.5;
      const isCauseway = midZ > 1920 && midZ < 3220;
      const sideCol = isCauseway ? slopeCauseway : slopeEarth;

      for (let band = 0; band < 5; band += 1) {
        const [a0x, a0y, a0z] = profilePoint(n0, band);
        const [b0x, b0y, b0z] = profilePoint(n0, band + 1);
        const [a1x, a1y, a1z] = profilePoint(n1, band);
        const [b1x, b1y, b1z] = profilePoint(n1, band + 1);
        const col = band === 0 || band === 4 ? sideCol : ballastCol;
        pushQuad(
          positions,
          colors,
          a0x, a0y, a0z,
          a1x, a1y, a1z,
          b1x, b1y, b1z,
          b0x, b0y, b0z,
          col,
        );
      }
    }
  }

  // Merge telegraph poles along the visible rail corridor (+0 DC).
  const sPoleMin = sAtZ(-1400);
  const sPoleMax = sAtZ(4400);
  for (let s = sPoleMin; s <= sPoleMax; s += 56) {
    const pose = railPoseAt(s);
    if (pose.z > 2245 && pose.z < 2655) continue;
    const railY = railSurfaceYAtZ(pose.z, pose.y);
    const centerGround = samplePoValleyHeight(pose.x, pose.z);
    const sideOffset = 7.2 + Math.max(0, railY - centerGround) * 0.65;
    const px = pose.x + Math.cos(pose.headingRad) * sideOffset;
    const pz = pose.z - Math.sin(pose.headingRad) * sideOffset;
    const py = samplePoValleyHeight(px, pz);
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
  const abutmentH = 16.0 + 1.4;
  appendColoredBox(positions, colors, 24, abutmentH, 24, bridgeX, abutmentH * 0.5, ABUTMENT_SOUTH_Z, 0, abutmentCol);
  appendColoredBox(positions, colors, 24, abutmentH, 24, bridgeX, abutmentH * 0.5, ABUTMENT_NORTH_Z, 0, abutmentCol);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.93,
    metalness: 0.02,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'railway_embankment';
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

function buildSteelRailsMesh(): THREE.Mesh {
  const positions: number[] = [];
  const dummyColors: number[] = [];
  const unusedCol = new THREE.Color(0xffffff);
  const nodes = sampleTrackNodes(0, railLength);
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
        positions,
        dummyColors,
        n0.x + n0.ux * oL, y0, n0.z + n0.uz * oL,
        n1.x + n1.ux * oL, y1, n1.z + n1.uz * oL,
        n1.x + n1.ux * oR, y1, n1.z + n1.uz * oR,
        n0.x + n0.ux * oR, y0, n0.z + n0.uz * oR,
        unusedCol,
      );
    }
  }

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
  return mesh;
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

export function createEndlessRailway(): THREE.Group {
  void RAIL_PATH;
  const group = new THREE.Group();
  group.name = 'endless_railway';
  group.add(buildEmbankmentAndPolesMesh());
  group.add(buildSteelRailsMesh());
  group.add(buildHeroSleepersMesh());
  return group;
}
