import * as THREE from 'three';
import { WORLD_CONFIG } from '../core/config.ts';
import { PALETTE } from '../render/palette.ts';

function buildShouldersAndApronGeometry(
  width: number,
  startZ: number,
  endZ: number,
  y: number,
): THREE.BufferGeometry {
  const halfW = width * 0.5;
  const dirCol = new THREE.Color(PALETTE.airfieldApron);
  const grassCol = new THREE.Color(PALETTE.fieldOlive);

  const positions: number[] = [];
  const colors: number[] = [];

  const pushStripQuad = (
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    c0: THREE.Color,
    c1: THREE.Color,
  ) => {
    positions.push(
      x0, y, z0,
      x0, y, z1,
      x1, y, z1,
      x0, y, z0,
      x1, y, z1,
      x1, y, z0,
    );
    colors.push(
      c0.r, c0.g, c0.b,
      c0.r, c0.g, c0.b,
      c1.r, c1.g, c1.b,
      c0.r, c0.g, c0.b,
      c1.r, c1.g, c1.b,
      c1.r, c1.g, c1.b,
    );
  };

  // Sandy-ochre shoulders running both sides of tarmac with outer skirt blending into grass.
  const zMin = startZ - 24;
  const zMax = endZ + 24;
  pushStripQuad(-halfW - 14, -halfW + 0.5, zMin, zMax, dirCol, dirCol);
  pushStripQuad(-halfW - 28, -halfW - 14, zMin, zMax, grassCol, dirCol);

  pushStripQuad(halfW - 0.5, halfW + 14, zMin, zMax, dirCol, dirCol);
  pushStripQuad(halfW + 14, halfW + 28, zMin, zMax, dirCol, grassCol);

  // Widened hangar/tower apron pad on +X side with feathered outer perimeter.
  const apronZ0 = startZ + 12;
  const apronZ1 = startZ + 336;
  const apronInnerX = halfW + 13;
  const apronOuterX = halfW + 68;
  const apronSkirtX = halfW + 84;
  pushStripQuad(apronInnerX, apronOuterX, apronZ0, apronZ1, dirCol, dirCol);
  pushStripQuad(apronOuterX, apronSkirtX, apronZ0, apronZ1, dirCol, grassCol);
  pushStripQuad(apronInnerX, apronOuterX, apronZ0 - 18, apronZ0, grassCol, dirCol);
  pushStripQuad(apronInnerX, apronOuterX, apronZ1, apronZ1 + 18, dirCol, grassCol);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

const TARMAC_OUTER_HEX = 0x7a7e82;
const TARMAC_WEAR_HEX = 0x666a6f;
const RUNWAY_MARKING_HEX = 0xd6d0be;

export function createRunwayGroup(): THREE.Group {
  const group = new THREE.Group();
  const { y, startZ, endZ, length, width } = WORLD_CONFIG.runway;
  const midZ = (startZ + endZ) * 0.5;

  const asphaltGeo = new THREE.PlaneGeometry(width, length, 8, 1);
  asphaltGeo.rotateX(-Math.PI / 2);
  const asphaltMat = new THREE.MeshStandardMaterial({
    color: TARMAC_OUTER_HEX,
    roughness: 0.9,
    metalness: 0.0,
  });
  // Compensate for NeutralToneMapping + 26 deg sun foreshortening so rendered tarmac lands ~#52565A-#62666A.
  const outerCol = new THREE.Color(TARMAC_OUTER_HEX);
  const wearCol = new THREE.Color(TARMAC_WEAR_HEX);
  asphaltMat.customProgramCacheKey = () => 'runway-tarmac-v7b';
  asphaltMat.onBeforeCompile = (shader) => {
    shader.uniforms.uOuterTarmac = { value: outerCol };
    shader.uniforms.uWearTarmac = { value: wearCol };
    shader.uniforms.uHalfWidth = { value: width * 0.5 };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRunwayWorld;')
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvRunwayWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uOuterTarmac;
uniform vec3 uWearTarmac;
uniform float uHalfWidth;
varying vec3 vRunwayWorld;
float rwHash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}
float rwNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(rwHash(i), rwHash(i + vec2(1.0, 0.0)), u.x),
    mix(rwHash(i + vec2(0.0, 1.0)), rwHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float rwAbsX = abs(vRunwayWorld.x);
float rwCenterWear = 1.0 - smoothstep(1.8, uHalfWidth * 0.72, rwAbsX);
float rwTireTrack = exp(-pow((rwAbsX - 3.4) / 1.4, 2.0)) * 0.52;
float rwWearMask = clamp(rwCenterWear * 0.62 + rwTireTrack, 0.0, 1.0);
float rwCamDist = length(cameraPosition - vRunwayWorld);
float rwGrainFade = 1.0 - smoothstep(160.0, 680.0, rwCamDist);
float rwPatch = (rwNoise(vec2(vRunwayWorld.x * 0.14, vRunwayWorld.z * 0.022)) - 0.5) * 0.09;
float rwStreak = (rwNoise(vec2(vRunwayWorld.x * 0.55, vRunwayWorld.z * 0.045)) - 0.5) * 0.065;
float rwGrain = (rwNoise(vRunwayWorld.xz * 1.6) - 0.5) * 0.05 * rwGrainFade;
vec3 rwCol = mix(uOuterTarmac, uWearTarmac, rwWearMask);
diffuseColor.rgb = max(uWearTarmac * 0.92, rwCol * (1.0 + rwPatch + rwStreak + rwGrain));`,
      );
  };
  const asphaltMesh = new THREE.Mesh(asphaltGeo, asphaltMat);
  asphaltMesh.position.set(0, y, midZ);
  asphaltMesh.receiveShadow = true;
  group.add(asphaltMesh);

  const apronGeo = buildShouldersAndApronGeometry(width, startZ, endZ, y - 0.015);
  const apronMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.96,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const apronMesh = new THREE.Mesh(apronGeo, apronMat);
  apronMesh.receiveShadow = true;
  group.add(apronMesh);

  interface MarkingRect {
    x: number;
    z: number;
    w: number;
    l: number;
  }

  const markings: MarkingRect[] = [];

  // Solid outer muted off-white edge lines
  markings.push({ x: -(width * 0.5 - 1.1), z: midZ, w: 0.55, l: length - 8 });
  markings.push({ x: width * 0.5 - 1.1, z: midZ, w: 0.55, l: length - 8 });

  // Four modest threshold ticks per end
  const barOffsets = [-9.2, -4.8, 4.8, 9.2];
  for (const bx of barOffsets) {
    markings.push({ x: bx, z: startZ + 14, w: 0.95, l: 9.0 });
    markings.push({ x: bx, z: endZ - 14, w: 0.95, l: 9.0 });
  }

  // Twin aiming blocks
  markings.push({ x: -7.5, z: startZ + 78, w: 2.6, l: 14.0 });
  markings.push({ x: 7.5, z: startZ + 78, w: 2.6, l: 14.0 });
  markings.push({ x: -7.5, z: endZ - 78, w: 2.6, l: 14.0 });
  markings.push({ x: 7.5, z: endZ - 78, w: 2.6, l: 14.0 });

  // Dashed center line
  for (let dz = startZ + 32; dz <= endZ - 32; dz += 20) {
    markings.push({ x: 0, z: dz, w: 0.7, l: 10.0 });
  }

  const unitQuad = new THREE.PlaneGeometry(1, 1);
  unitQuad.rotateX(-Math.PI / 2);
  const markingMat = new THREE.MeshStandardMaterial({
    color: RUNWAY_MARKING_HEX,
    roughness: 0.9,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const markingsInstanced = new THREE.InstancedMesh(unitQuad, markingMat, markings.length);
  markingsInstanced.receiveShadow = true;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < markings.length; i += 1) {
    const m = markings[i]!;
    dummy.position.set(m.x, y + 0.03, m.z);
    dummy.scale.set(m.w, 1, m.l);
    dummy.updateMatrix();
    markingsInstanced.setMatrixAt(i, dummy.matrix);
  }
  markingsInstanced.instanceMatrix.needsUpdate = true;
  group.add(markingsInstanced);

  return group;
}
