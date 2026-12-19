import * as THREE from 'three';
import { WORLD_CONFIG } from '../core/config.ts';
import { PALETTE } from '../render/palette.ts';

export function createRunwayGroup(): THREE.Group {
  const group = new THREE.Group();
  const { y, startZ, endZ, length, width } = WORLD_CONFIG.runway;
  const midZ = (startZ + endZ) * 0.5;

  const asphaltGeo = new THREE.PlaneGeometry(width, length, 1, 1);
  asphaltGeo.rotateX(-Math.PI / 2);
  const asphaltMat = new THREE.MeshStandardMaterial({
    color: PALETTE.runwayAsphalt,
    roughness: 0.92,
    metalness: 0.02,
    flatShading: true,
  });
  const asphaltMesh = new THREE.Mesh(asphaltGeo, asphaltMat);
  asphaltMesh.position.set(0, y, midZ);
  asphaltMesh.receiveShadow = true;
  group.add(asphaltMesh);

  // Airfield taxiway/apron pad on the +X (left of takeoff heading) hangar side.
  const apronGeo = new THREE.PlaneGeometry(68, 280);
  apronGeo.rotateX(-Math.PI / 2);
  const apronMat = new THREE.MeshStandardMaterial({
    color: PALETTE.airfieldApron,
    roughness: 0.95,
    metalness: 0.0,
    flatShading: true,
  });
  const apronMesh = new THREE.Mesh(apronGeo, apronMat);
  apronMesh.position.set(width * 0.5 + 34, y - 0.02, startZ + 175);
  apronMesh.receiveShadow = true;
  group.add(apronMesh);

  // Pack white edge/threshold/dash markings + inner warm yellow side stripes into 1 InstancedMesh.
  interface MarkingRect {
    x: number;
    z: number;
    w: number;
    l: number;
    yellow?: boolean;
  }

  const markings: MarkingRect[] = [];

  // Solid outer cream edge lines
  markings.push({ x: -(width * 0.5 - 1.1), z: midZ, w: 0.65, l: length - 8 });
  markings.push({ x: width * 0.5 - 1.1, z: midZ, w: 0.65, l: length - 8 });

  // Warm yellow inner longitudinal side stripes (#C89232, matches airfield_base_asset_sheet.png)
  markings.push({ x: -(width * 0.5 - 3.6), z: midZ, w: 0.55, l: length - 56, yellow: true });
  markings.push({ x: width * 0.5 - 3.6, z: midZ, w: 0.55, l: length - 56, yellow: true });

  // Threshold piano-key bars at both ends
  const barOffsets = [-11.5, -8.5, -5.5, -2.5, 2.5, 5.5, 8.5, 11.5];
  for (const bx of barOffsets) {
    markings.push({ x: bx, z: startZ + 18, w: 1.4, l: 16 });
    markings.push({ x: bx, z: endZ - 18, w: 1.4, l: 16 });
  }

  // Aiming point blocks matching concept_01_takeoff_runway.png
  markings.push({ x: -7.5, z: startZ + 78, w: 3.4, l: 18 });
  markings.push({ x: 7.5, z: startZ + 78, w: 3.4, l: 18 });
  markings.push({ x: -7.5, z: endZ - 78, w: 3.4, l: 18 });
  markings.push({ x: 7.5, z: endZ - 78, w: 3.4, l: 18 });

  // Dashed center line
  for (let dz = startZ + 40; dz <= endZ - 40; dz += 20) {
    markings.push({ x: 0, z: dz, w: 0.85, l: 10.5 });
  }

  const unitQuad = new THREE.PlaneGeometry(1, 1);
  unitQuad.rotateX(-Math.PI / 2);
  const markingMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const markingsInstanced = new THREE.InstancedMesh(unitQuad, markingMat, markings.length);
  markingsInstanced.receiveShadow = true;

  const creamColor = new THREE.Color(PALETTE.runwayMarking);
  const yellowColor = new THREE.Color(0xc89232);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < markings.length; i += 1) {
    const m = markings[i]!;
    dummy.position.set(m.x, y + 0.03, m.z);
    dummy.scale.set(m.w, 1, m.l);
    dummy.updateMatrix();
    markingsInstanced.setMatrixAt(i, dummy.matrix);
    markingsInstanced.setColorAt(i, m.yellow ? yellowColor : creamColor);
  }
  markingsInstanced.instanceMatrix.needsUpdate = true;
  if (markingsInstanced.instanceColor) markingsInstanced.instanceColor.needsUpdate = true;
  group.add(markingsInstanced);

  return group;
}
