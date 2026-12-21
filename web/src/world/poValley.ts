import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LIVE_EVENTS_CONFIG, TARGETS_CONFIG } from '../combat/config.ts';
import { railXAtZ } from '../combat/railPath.ts';
import { WORLD_CONFIG } from '../core/config.ts';
import type { InstancedAssetTransform } from '../render/assetLoader.ts';
import { getSunDirectionTuple, PALETTE } from '../render/palette.ts';
import {
  distanceToCreeks,
  isNearSecondaryWater,
  sampleSecondaryWaterCarve,
} from './waterways.ts';
import { getPiaveCenterZ, samplePoValleyHeight } from './poValleyHeight.ts';
import {
  applyValleyMist,
  SHARED_VALLEY_MIST,
  SHARED_VALLEY_MIST_UNIFORMS,
} from './valleyMist.ts';

export { getPiaveCenterZ, samplePoValleyHeight } from './poValleyHeight.ts';

export interface WorldPropPlacements {
  house01: InstancedAssetTransform[];
  village_building: InstancedAssetTransform[];
  farmhouse: InstancedAssetTransform[];
  church: InstancedAssetTransform[];
  church01: InstancedAssetTransform[];
  ammo_depot: InstancedAssetTransform[];
  bunker: InstancedAssetTransform[];
  barrel01: InstancedAssetTransform[];
  boxes01: InstancedAssetTransform[];
  barricade01: InstancedAssetTransform[];
}

export function createEmptyWorldPropPlacements(): WorldPropPlacements {
  return {
    house01: [],
    village_building: [],
    farmhouse: [],
    church: [],
    church01: [],
    ammo_depot: [],
    bunker: [],
    barrel01: [],
    boxes01: [],
    barricade01: [],
  };
}

const TERRAIN_SIZE = 9600;
const TERRAIN_SEGMENTS = 128;
const TERRAIN_STEP = TERRAIN_SIZE / TERRAIN_SEGMENTS;
const TERRAIN_Z_OFFSET = 1200;
const TERRAIN_HALF = TERRAIN_SIZE * 0.5;

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function terrainGridVertexY(ix: number, iz: number, includeCarve: boolean): number {
  const vx = -TERRAIN_HALF + ix * TERRAIN_STEP;
  const vz = -TERRAIN_HALF + TERRAIN_Z_OFFSET + iz * TERRAIN_STEP;
  const h = samplePoValleyHeight(vx, vz);
  if (!includeCarve) return h;
  const distRiver = Math.abs(vz - getPiaveCenterZ(vx));
  const riverCarve = (1 - THREE.MathUtils.smoothstep(distRiver, 118, 210)) * 1.45;
  const secondaryCarve = sampleSecondaryWaterCarve(vx, vz, getPiaveCenterZ);
  return h - Math.max(riverCarve, secondaryCarve);
}

export function samplePoValleyVisualY(x: number, z: number, includeCarve = false): number {
  const fx = (x + TERRAIN_HALF) / TERRAIN_STEP;
  const fz = (z + TERRAIN_HALF - TERRAIN_Z_OFFSET) / TERRAIN_STEP;
  if (fx < 0 || fx >= TERRAIN_SEGMENTS || fz < 0 || fz >= TERRAIN_SEGMENTS) {
    return samplePoValleyHeight(x, z);
  }
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const u = fx - ix;
  const v = fz - iz;

  const hA = terrainGridVertexY(ix, iz, includeCarve);
  const hB = terrainGridVertexY(ix, iz + 1, includeCarve);
  const hC = terrainGridVertexY(ix + 1, iz + 1, includeCarve);
  const hD = terrainGridVertexY(ix + 1, iz, includeCarve);

  if (u + v <= 1) {
    return hA + u * (hD - hA) + v * (hB - hA);
  }
  return hC + (1 - u) * (hB - hC) + (1 - v) * (hD - hC);
}

export function sampleGroundedY(
  x: number,
  z: number,
  footprintRadius = 4.5,
  sink = 0.18,
): number {
  const c = samplePoValleyVisualY(x, z);
  const minCorner = Math.min(
    c,
    samplePoValleyVisualY(x - footprintRadius, z - footprintRadius),
    samplePoValleyVisualY(x + footprintRadius, z - footprintRadius),
    samplePoValleyVisualY(x - footprintRadius, z + footprintRadius),
    samplePoValleyVisualY(x + footprintRadius, z + footprintRadius),
  );
  return minCorner - sink;
}

export function createPoValleyTerrain(): THREE.Mesh {
  const geometry = new THREE.PlaneGeometry(
    TERRAIN_SIZE,
    TERRAIN_SIZE,
    TERRAIN_SEGMENTS,
    TERRAIN_SEGMENTS,
  );
  geometry.rotateX(-Math.PI / 2);

  const posAttr = geometry.attributes.position;
  if (!posAttr) {
    throw new Error('Terrain geometry missing position attribute');
  }

  for (let i = 0; i < posAttr.count; i += 1) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i) + TERRAIN_Z_OFFSET;
    posAttr.setZ(i, z);
    const distRiver = Math.abs(z - getPiaveCenterZ(x));
    const bedCarve = (1 - THREE.MathUtils.smoothstep(distRiver, 118, 210)) * 1.45;
    const secondaryCarve = sampleSecondaryWaterCarve(x, z, getPiaveCenterZ);
    posAttr.setY(i, samplePoValleyHeight(x, z) - Math.max(bedCarve, secondaryCarve));
  }

  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.94,
    metalness: 0.0,
  });

  const mistStrength = SHARED_VALLEY_MIST;
  const cWheat = new THREE.Color(PALETTE.fieldWheat);
  const cOchre = new THREE.Color(PALETTE.fieldOchre);
  const cEarth = new THREE.Color(PALETTE.fieldEarth);
  const cOlive = new THREE.Color(PALETTE.fieldOlive);
  const cMeadow = new THREE.Color(PALETTE.fieldMeadow);
  const cHedgerow = new THREE.Color(PALETTE.fieldHedgerow);
  const cValleyFloor = new THREE.Color(0x7a6a4e);
  const cSunlitRidge = new THREE.Color(0x8c7a58);
  const cWoodedHill = new THREE.Color(0x5b6b46);
  const cLimestone = new THREE.Color(0x9a9282);
  const cMistSrgb = new THREE.Color(PALETTE.valleyMist).convertLinearToSRGB();

  material.customProgramCacheKey = () => 'po-valley-veneto-relief-v17';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWheat = { value: cWheat };
    shader.uniforms.uOchre = { value: cOchre };
    shader.uniforms.uEarth = { value: cEarth };
    shader.uniforms.uOlive = { value: cOlive };
    shader.uniforms.uMeadow = { value: cMeadow };
    shader.uniforms.uHedgerow = { value: cHedgerow };
    shader.uniforms.uValleyFloor = { value: cValleyFloor };
    shader.uniforms.uSunlitRidge = { value: cSunlitRidge };
    shader.uniforms.uWoodedHill = { value: cWoodedHill };
    shader.uniforms.uLimestone = { value: cLimestone };
    shader.uniforms.uValleyMistColor = { value: cMistSrgb };
    shader.uniforms.uMistStrength = mistStrength;
    shader.uniforms.uMistCloseBase = SHARED_VALLEY_MIST_UNIFORMS.uMistCloseBase;
    shader.uniforms.uMistHeightFalloff = SHARED_VALLEY_MIST_UNIFORMS.uMistHeightFalloff;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPos;\nvarying vec3 vWorldNormal;')
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWorldNormal = normalize(mat3(modelMatrix) * normal);',
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uWheat;
uniform vec3 uOchre;
uniform vec3 uEarth;
uniform vec3 uOlive;
uniform vec3 uMeadow;
uniform vec3 uHedgerow;
uniform vec3 uValleyFloor;
uniform vec3 uSunlitRidge;
uniform vec3 uWoodedHill;
uniform vec3 uLimestone;
uniform vec3 uValleyMistColor;
uniform float uMistStrength;
uniform float uMistCloseBase;
uniform float uMistHeightFalloff;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

float pvHash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

float pvNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(pvHash(i), pvHash(i + vec2(1.0, 0.0)), u.x),
    mix(pvHash(i + vec2(0.0, 1.0)), pvHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

vec4 evalParcelScale(vec2 worldXZ, vec2 rotCS, vec2 scaleM, float seedOff) {
  vec2 rotP = vec2(
    worldXZ.x * rotCS.x - worldXZ.y * rotCS.y,
    worldXZ.x * rotCS.y + worldXZ.y * rotCS.x
  );
  vec2 warp = vec2(
    pvNoise(worldXZ * 0.0018 + vec2(11.3 + seedOff, 4.1)) - 0.5,
    pvNoise(worldXZ * 0.0018 + vec2(-7.2, 15.8 + seedOff)) - 0.5
  ) * mix(32.0, 105.0, smoothstep(300.0, 900.0, worldXZ.y));
  vec2 p = rotP + warp;
  vec2 cellUV = p / scaleM;
  vec2 cellId = floor(cellUV);
  vec2 f = fract(cellUV);
  float splitRoll = pvHash(cellId + vec2(seedOff, 19.7));
  float splitPos = 0.38 + pvHash(cellId + vec2(3.1, seedOff)) * 0.24;
  float subId = 0.0;
  float edgeDistM = min(
    min(f.x, 1.0 - f.x) * scaleM.x,
    min(f.y, 1.0 - f.y) * scaleM.y
  );
  if (splitRoll > 0.52) {
    float dSplit = abs(f.x - splitPos) * scaleM.x;
    edgeDistM = min(edgeDistM, dSplit);
    subId = step(splitPos, f.x) * 1.0 + 1.0;
  } else if (splitRoll < 0.34) {
    float dSplit = abs(f.y - splitPos) * scaleM.y;
    edgeDistM = min(edgeDistM, dSplit);
    subId = step(splitPos, f.y) * 2.0 + 4.0;
  }
  float parcelHash = pvHash(cellId * 1.7 + vec2(subId * 13.7 + seedOff, subId * 5.3));
  float furrowPick = pvHash(cellId * 2.3 + vec2(subId * 7.1, 29.3 + seedOff));
  float furrowCoord = mix(p.x, p.y, step(0.5, furrowPick));
  return vec4(parcelHash, edgeDistM, furrowCoord, furrowPick);
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec2 wxz = vWorldPos.xz;
float camDist = length(cameraPosition - vWorldPos);
float macroZone = pvNoise(wxz * 0.00135 + vec2(3.7, -1.9));
// Zone A: 110x220 m rotated +7 deg; Zone B: 180x135 m rotated -11 deg.
vec4 parcelA = evalParcelScale(wxz, vec2(0.99255, 0.12187), vec2(110.0, 220.0), 0.0);
vec4 parcelB = evalParcelScale(wxz, vec2(0.98163, -0.19081), vec2(180.0, 135.0), 47.0);
bool useB = macroZone > 0.5;
vec4 parcel = useB ? parcelB : parcelA;
float macroEdgeDist = abs(macroZone - 0.5) / max(0.0005, 0.00135);
float edgeDistM = min(parcel.y, macroEdgeDist * 0.65);

float pHash = parcel.x;
vec3 fieldCol = uWheat;
if (pHash < 0.25) {
  fieldCol = uWheat;
} else if (pHash < 0.46) {
  fieldCol = uOchre;
} else if (pHash < 0.62) {
  fieldCol = uEarth;
} else if (pHash < 0.82) {
  fieldCol = uOlive;
} else {
  fieldCol = uMeadow;
}

float soilPatch = (pvNoise(wxz * 0.0085 + vec2(parcel.w * 11.0, 2.3)) - 0.5) * 0.075;
float valleyGrade = smoothstep(300.0, 900.0, wxz.y);
vec3 crop = pHash < 0.62 ? uValleyFloor : uOlive;
fieldCol = mix(fieldCol, crop, valleyGrade * mix(0.58, 0.91, parcel.w));
float parcelTone = (parcel.w - 0.5) * mix(0.06, 0.28, valleyGrade);
float furrowFade = 1.0 - smoothstep(700.0, 1700.0, camDist);
float furrowAmp = (pHash < 0.62 ? 0.045 : 0.022) * furrowFade;
float furrow = sin(parcel.z * 0.72) * furrowAmp;
float microSoil = (pvNoise(wxz * 0.16) - 0.5) * 0.04 * furrowFade;
fieldCol *= (1.0 + soilPatch + parcelTone + furrow + microSoil);

float hedgeNoise = pvNoise(wxz * 0.045);
float hedgeHalfW = 1.85 + hedgeNoise * 0.90;
float pixelFootprintM = clamp(max(fwidth(wxz.x), fwidth(wxz.y)) * 1.15, 0.35, 6.0);
float hedgeMask = 1.0 - smoothstep(hedgeHalfW - pixelFootprintM, hedgeHalfW + pixelFootprintM, edgeDistM);
hedgeMask *= 1.0 - smoothstep(2400.0, 4600.0, camDist) * 0.45;
fieldCol = mix(fieldCol, uHedgerow, hedgeMask * 0.92);

// Keep airfield grass surround coherent around runway and apron.
float afDx = max(0.0, abs(wxz.x) - 115.0);
float afDz = wxz.y < -775.0 ? -775.0 - wxz.y : (wxz.y > 165.0 ? wxz.y - 165.0 : 0.0);
float airfieldMask = 1.0 - smoothstep(0.0, 95.0, length(vec2(afDx, afDz)));
vec3 airfieldGrass = mix(uOlive, uMeadow, 0.28 + soilPatch * 2.0) * (1.0 + microSoil);
fieldCol = mix(fieldCol, airfieldGrass, airfieldMask);

// Veneto late-autumn elevation & slope bands preserving organic field grain underneath.
// Use horizontal normal component (sin(theta)) so smooth 8-26 deg Veneto hills read clearly.
vec3 wn = normalize(vWorldNormal);
float slope = clamp(length(wn.xz) * 1.35, 0.0, 1.0);
float valleyFloorMask =
  (1.0 - smoothstep(8.0, 15.0, vWorldPos.y)) *
  (1.0 - smoothstep(0.08, 0.16, slope)) *
  (1.0 - airfieldMask);
float earthTier = step(0.25, pHash) * (1.0 - step(0.62, pHash));
fieldCol = mix(fieldCol, uValleyFloor * (1.0 + soilPatch + furrow), valleyFloorMask * earthTier * 0.35);

float ridgeMask =
  smoothstep(18.0, 48.0, vWorldPos.y) *
  (1.0 - smoothstep(65.0, 96.0, vWorldPos.y)) *
  (1.0 - smoothstep(0.14, 0.24, slope));
fieldCol = mix(fieldCol, uSunlitRidge * (1.0 + soilPatch * 1.2 + microSoil), ridgeMask * 0.55);

float woodElev =
  smoothstep(24.0, 42.0, vWorldPos.y) * (1.0 - smoothstep(92.0, 130.0, vWorldPos.y));
float woodSlope = smoothstep(0.12, 0.28, slope);
fieldCol = mix(fieldCol, uWoodedHill * (1.0 + soilPatch * 1.4), woodElev * woodSlope * 0.62);

float rockElev = smoothstep(42.0, 62.0, vWorldPos.y);
float rockSlope = smoothstep(0.22, 0.38, slope);
fieldCol = mix(fieldCol, uLimestone * (1.0 + microSoil * 1.5), rockElev * rockSlope * 0.72);

diffuseColor.rgb = fieldCol;`,
      )
      .replace(
        '#include <fog_fragment>',
        `float vMistDist = length(cameraPosition - vWorldPos);
float vMistRamp = smoothstep(50.0, 220.0, vMistDist) * uMistCloseBase
                + smoothstep(320.0, 2200.0, vMistDist) * 0.44;
float vMist = exp(-max(0.0, vWorldPos.y - 14.0) * uMistHeightFalloff)
            * vMistRamp * uMistStrength;
gl_FragColor.rgb = mix(gl_FragColor.rgb, uValleyMistColor, clamp(vMist, 0.0, 0.62));
#include <fog_fragment>`,
      );
  };

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'po_valley_terrain';
  mesh.userData.mistUniform = mistStrength;
  mesh.receiveShadow = true;
  return mesh;
}

const [HORIZON_SUN_X, HORIZON_SUN_Y, HORIZON_SUN_Z] = getSunDirectionTuple();
const HORIZON_SUN_DIR = new THREE.Vector3(HORIZON_SUN_X, HORIZON_SUN_Y, HORIZON_SUN_Z).normalize();

export const SHARED_HORIZON_SUN_DIR = { value: HORIZON_SUN_DIR.clone() };

function createHorizonHazeMaterial(
  cacheKey: string,
  warmHex: number,
  coolHex: number,
  snowBoost: number,
): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.95,
    metalness: 0.0,
  });
  material.fog = false;
  const warmSrgb = new THREE.Color(warmHex).convertLinearToSRGB();
  const coolSrgb = new THREE.Color(coolHex).convertLinearToSRGB();
  material.customProgramCacheKey = () => `${cacheKey}-v15`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uMistWarm = { value: warmSrgb };
    shader.uniforms.uMistCool = { value: coolSrgb };
    shader.uniforms.uSnowBoost = { value: snowBoost };
    shader.uniforms.uSunDir = SHARED_HORIZON_SUN_DIR;
    shader.uniforms.uMistStrength = SHARED_VALLEY_MIST;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vMountainY;\nvarying vec3 vMountainDir;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvMountainY = position.y;\nvMountainDir = normalize(position);',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uMistWarm;
uniform vec3 uMistCool;
uniform float uSnowBoost;
uniform vec3 uSunDir;
uniform float uMistStrength;
varying float vMountainY;
varying vec3 vMountainDir;`,
      )
      .replace(
        '#include <opaque_fragment>',
        `float snowLift = smoothstep(0.55, 0.80, diffuseColor.b) * uSnowBoost;
outgoingLight += diffuseColor.rgb * 0.28 * snowLift;
#include <opaque_fragment>`,
      )
      .replace(
        '#include <fog_fragment>',
        `float hLow = smoothstep(-20.0, 220.0, vMountainY);
float hHigh = smoothstep(220.0, 540.0, vMountainY);
float baseHaze = mix(mix(0.96, 0.40, hLow), 0.12, hHigh);
float hazeAmt = clamp(baseHaze * mix(0.50, 1.15, clamp(uMistStrength, 0.0, 2.0) * 0.5), 0.0, 0.98);
float sunBias = pow(max(dot(normalize(vMountainDir.xz + vec2(1e-5)), normalize(uSunDir.xz)), 0.0), 3.0);
vec3 hazeCol = mix(uMistWarm, uMistCool, smoothstep(140.0, 480.0, vMountainY) * (1.0 - sunBias * 0.35));
gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeCol, hazeAmt);`,
      );
  };
  return material;
}

function pushOutwardTri(
  positions: number[],
  colors: number[],
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
  insideRef: THREE.Vector3,
  pickColor: (avgY: number, ny: number, sunDot: number, out: THREE.Color) => void,
  tmpEdgeA: THREE.Vector3,
  tmpEdgeB: THREE.Vector3,
  tmpNormal: THREE.Vector3,
  tmpMid: THREE.Vector3,
  tmpCol: THREE.Color,
): void {
  let vB = b;
  let vC = c;
  tmpEdgeA.subVectors(vB, a);
  tmpEdgeB.subVectors(vC, a);
  tmpNormal.crossVectors(tmpEdgeA, tmpEdgeB);
  tmpMid.set((a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3, (a.z + b.z + c.z) / 3);
  const outDx = tmpMid.x - insideRef.x;
  const outDy = tmpMid.y - insideRef.y;
  const outDz = tmpMid.z - insideRef.z;
  if (tmpNormal.x * outDx + tmpNormal.y * outDy + tmpNormal.z * outDz < 0) {
    vB = c;
    vC = b;
    tmpNormal.negate();
  }
  tmpNormal.normalize();
  const sunDot = tmpNormal.dot(HORIZON_SUN_DIR);
  pickColor(tmpMid.y, tmpNormal.y, sunDot, tmpCol);
  positions.push(a.x, a.y, a.z, vB.x, vB.y, vB.z, vC.x, vC.y, vC.z);
  for (let k = 0; k < 3; k += 1) {
    colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
  }
}

interface FoothillMoundSpec {
  angle: number;
  radius: number;
  baseRadius: number;
  height: number;
  stretch: number;
  sides: number;
  seed: number;
}

function createFoothillsRingMesh(): THREE.Mesh {
  const positions: number[] = [];
  const colors: number[] = [];

  const lowCol = new THREE.Color(0x9a9078);
  const highCol = new THREE.Color(0x8a838c);
  const shadeCol = new THREE.Color(0x767079);
  const tmpEdgeA = new THREE.Vector3();
  const tmpEdgeB = new THREE.Vector3();
  const tmpNormal = new THREE.Vector3();
  const tmpMid = new THREE.Vector3();
  const tmpCol = new THREE.Color();

  // Broad, overlapping rolling foothill mounds framing the valley floor ahead of alpine massifs.
  const mounds: FoothillMoundSpec[] = [
    // Left of +Z takeoff corridor
    { angle: 0.34, radius: 4320, baseRadius: 740, height: 145, stretch: 1.55, sides: 7, seed: 101 },
    { angle: 0.56, radius: 4650, baseRadius: 860, height: 215, stretch: 1.65, sides: 8, seed: 102 },
    { angle: 0.84, radius: 4420, baseRadius: 780, height: 185, stretch: 1.5, sides: 7, seed: 103 },
    { angle: 1.12, radius: 4780, baseRadius: 820, height: 165, stretch: 1.6, sides: 7, seed: 104 },
    // Right of +Z takeoff corridor
    { angle: -0.32, radius: 4280, baseRadius: 720, height: 150, stretch: 1.55, sides: 7, seed: 105 },
    { angle: -0.56, radius: 4620, baseRadius: 880, height: 225, stretch: 1.7, sides: 8, seed: 106 },
    { angle: -0.82, radius: 4460, baseRadius: 800, height: 195, stretch: 1.5, sides: 7, seed: 107 },
    { angle: -1.1, radius: 4760, baseRadius: 820, height: 170, stretch: 1.6, sides: 7, seed: 108 },
    // West & East sweeping shoulders
    { angle: 1.44, radius: 4450, baseRadius: 840, height: 175, stretch: 1.6, sides: 7, seed: 109 },
    { angle: 1.78, radius: 4720, baseRadius: 900, height: 210, stretch: 1.55, sides: 8, seed: 110 },
    { angle: 2.12, radius: 4480, baseRadius: 800, height: 160, stretch: 1.5, sides: 7, seed: 111 },
    { angle: -1.42, radius: 4420, baseRadius: 850, height: 180, stretch: 1.6, sides: 7, seed: 112 },
    { angle: -1.76, radius: 4740, baseRadius: 920, height: 220, stretch: 1.6, sides: 8, seed: 113 },
    { angle: -2.1, radius: 4500, baseRadius: 820, height: 165, stretch: 1.5, sides: 7, seed: 114 },
    // Southern horizon foothills
    { angle: 2.48, radius: 4580, baseRadius: 860, height: 175, stretch: 1.65, sides: 7, seed: 115 },
    { angle: 2.86, radius: 4760, baseRadius: 880, height: 190, stretch: 1.6, sides: 7, seed: 116 },
    { angle: -2.46, radius: 4560, baseRadius: 850, height: 170, stretch: 1.6, sides: 7, seed: 117 },
    { angle: -2.84, radius: 4780, baseRadius: 900, height: 185, stretch: 1.65, sides: 7, seed: 118 },
    { angle: Math.PI, radius: 4920, baseRadius: 840, height: 140, stretch: 1.6, sides: 7, seed: 119 },
  ];

  for (const m of mounds) {
    const rand = seededRand(m.seed * 7919 + 31);
    const cx = Math.sin(m.angle) * m.radius;
    const cz = Math.cos(m.angle) * m.radius;
    const tangentX = Math.cos(m.angle);
    const tangentZ = -Math.sin(m.angle);
    const radialX = Math.sin(m.angle);
    const radialZ = Math.cos(m.angle);
    const insideRef = new THREE.Vector3(cx, -140, cz);

    const baseRing: THREE.Vector3[] = [];
    const midRing: THREE.Vector3[] = [];
    const rotOff = rand() * Math.PI * 2;
    const crestShift = (rand() - 0.5) * m.baseRadius * 0.28;

    for (let i = 0; i < m.sides; i += 1) {
      const a = (i / m.sides) * Math.PI * 2 + rotOff + (rand() - 0.5) * 0.22;
      const ca = Math.cos(a) * m.stretch;
      const sa = Math.sin(a) * 0.85;
      const rJitter = 0.82 + rand() * 0.36;
      const bx = cx + (tangentX * ca + radialX * sa) * m.baseRadius * rJitter;
      const bz = cz + (tangentZ * ca + radialZ * sa) * m.baseRadius * rJitter;
      baseRing.push(new THREE.Vector3(bx, -45, bz));

      const midFrac = 0.44 + rand() * 0.12;
      const mx = cx + tangentX * crestShift * 0.5 + (bx - cx) * midFrac;
      const mz = cz + tangentZ * crestShift * 0.5 + (bz - cz) * midFrac;
      const my = m.height * (0.56 + rand() * 0.16);
      midRing.push(new THREE.Vector3(mx, my, mz));
    }

    const ridgeSpan = m.baseRadius * 0.36;
    const ridgeA = new THREE.Vector3(
      cx + tangentX * (crestShift - ridgeSpan),
      m.height * (0.9 + rand() * 0.1),
      cz + tangentZ * (crestShift - ridgeSpan),
    );
    const ridgeB = new THREE.Vector3(
      cx + tangentX * (crestShift + ridgeSpan),
      m.height * (0.86 + rand() * 0.12),
      cz + tangentZ * (crestShift + ridgeSpan),
    );

    const pickColor = (avgY: number, _ny: number, sunDot: number, out: THREE.Color) => {
      const elevT = THREE.MathUtils.smoothstep(avgY, 35, 200);
      out.copy(lowCol).lerp(highCol, elevT);
      if (sunDot < -0.05) {
        out.lerp(shadeCol, THREE.MathUtils.clamp(-sunDot * 0.55, 0, 0.42));
      }
    };

    for (let i = 0; i < m.sides; i += 1) {
      const next = (i + 1) % m.sides;
      const b0 = baseRing[i]!;
      const b1 = baseRing[next]!;
      const m0 = midRing[i]!;
      const m1 = midRing[next]!;
      pushOutwardTri(positions, colors, b0, b1, m1, insideRef, pickColor, tmpEdgeA, tmpEdgeB, tmpNormal, tmpMid, tmpCol);
      pushOutwardTri(positions, colors, b0, m1, m0, insideRef, pickColor, tmpEdgeA, tmpEdgeB, tmpNormal, tmpMid, tmpCol);

      const d0A = m0.distanceToSquared(ridgeA);
      const d0B = m0.distanceToSquared(ridgeB);
      const d1A = m1.distanceToSquared(ridgeA);
      const d1B = m1.distanceToSquared(ridgeB);
      const tip0 = d0A <= d0B ? ridgeA : ridgeB;
      const tip1 = d1A <= d1B ? ridgeA : ridgeB;
      if (tip0 === tip1) {
        pushOutwardTri(positions, colors, m0, m1, tip0, insideRef, pickColor, tmpEdgeA, tmpEdgeB, tmpNormal, tmpMid, tmpCol);
      } else {
        pushOutwardTri(positions, colors, m0, m1, tip1, insideRef, pickColor, tmpEdgeA, tmpEdgeB, tmpNormal, tmpMid, tmpCol);
        pushOutwardTri(positions, colors, m0, tip1, tip0, insideRef, pickColor, tmpEdgeA, tmpEdgeB, tmpNormal, tmpMid, tmpCol);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();

  const material = createHorizonHazeMaterial(
    'dolomites-foothills-v13',
    PALETTE.horizonFog,
    PALETTE.dolomitesHighHaze,
    0.0,
  );
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'po_valley_foothills_ring';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  return mesh;
}

interface AlpinePeakSpec {
  angle: number;
  radius: number;
  baseRadius: number;
  height: number;
  sides: number;
  ridgeSpan: number;
  snowLine: number;
  seed: number;
}

function createAlpineMassifsMesh(): THREE.Mesh {
  const positions: number[] = [];
  const colors: number[] = [];

  const bodyColor = new THREE.Color(0x8e859e);
  const shadeColor = new THREE.Color(0x655f75);
  const screeColor = new THREE.Color(0xc4bed0);
  const snowLitColor = new THREE.Color(0xf2f1f6);
  const snowShadeColor = new THREE.Color(0xdad8e6);

  const tmpEdgeA = new THREE.Vector3();
  const tmpEdgeB = new THREE.Vector3();
  const tmpNormal = new THREE.Vector3();
  const tmpMid = new THREE.Vector3();
  const tmpCol = new THREE.Color();

  // Composed low-poly Dolomites peak clusters framing the open +Z takeoff pass and Piave horizon.
  const peaks: AlpinePeakSpec[] = [
    // Left of +Z runway heading (NW alpine massif, concept_01 left & wave7_02 left)
    { angle: 0.34, radius: 5520, baseRadius: 720, height: 590, sides: 6, ridgeSpan: 150, snowLine: 0.62, seed: 201 },
    { angle: 0.52, radius: 5860, baseRadius: 960, height: 820, sides: 7, ridgeSpan: 220, snowLine: 0.6, seed: 202 },
    { angle: 0.72, radius: 6220, baseRadius: 1060, height: 890, sides: 7, ridgeSpan: 240, snowLine: 0.59, seed: 203 },
    { angle: 0.92, radius: 5420, baseRadius: 700, height: 540, sides: 6, ridgeSpan: 140, snowLine: 0.64, seed: 204 },
    { angle: 1.08, radius: 5950, baseRadius: 780, height: 640, sides: 6, ridgeSpan: 165, snowLine: 0.62, seed: 205 },

    // Right of +Z runway heading (NE dramatic Dolomites group, concept_01 right & concept_02 right)
    { angle: -0.34, radius: 5420, baseRadius: 740, height: 610, sides: 6, ridgeSpan: 155, snowLine: 0.62, seed: 206 },
    { angle: -0.54, radius: 5760, baseRadius: 1080, height: 930, sides: 7, ridgeSpan: 230, snowLine: 0.58, seed: 207 },
    { angle: -0.76, radius: 6180, baseRadius: 1020, height: 860, sides: 7, ridgeSpan: 215, snowLine: 0.6, seed: 208 },
    { angle: -0.96, radius: 5480, baseRadius: 740, height: 560, sides: 6, ridgeSpan: 145, snowLine: 0.64, seed: 209 },
    { angle: -1.14, radius: 6020, baseRadius: 820, height: 680, sides: 6, ridgeSpan: 175, snowLine: 0.61, seed: 210 },

    // Far distant low peaks tucked behind the open +Z valley pass
    { angle: 0.11, radius: 6540, baseRadius: 640, height: 420, sides: 5, ridgeSpan: 110, snowLine: 0.68, seed: 211 },
    { angle: -0.14, radius: 6480, baseRadius: 620, height: 395, sides: 5, ridgeSpan: 105, snowLine: 0.68, seed: 212 },

    // Western alpine massif cluster
    { angle: 1.52, radius: 5520, baseRadius: 840, height: 690, sides: 6, ridgeSpan: 180, snowLine: 0.62, seed: 213 },
    { angle: 1.76, radius: 6120, baseRadius: 980, height: 810, sides: 7, ridgeSpan: 210, snowLine: 0.6, seed: 214 },
    { angle: 1.98, radius: 5380, baseRadius: 720, height: 540, sides: 6, ridgeSpan: 140, snowLine: 0.65, seed: 215 },

    // Eastern alpine massif cluster
    { angle: -1.5, radius: 5480, baseRadius: 860, height: 720, sides: 6, ridgeSpan: 185, snowLine: 0.61, seed: 216 },
    { angle: -1.76, radius: 6160, baseRadius: 1020, height: 840, sides: 7, ridgeSpan: 220, snowLine: 0.59, seed: 217 },
    { angle: -1.98, radius: 5440, baseRadius: 740, height: 560, sides: 6, ridgeSpan: 145, snowLine: 0.64, seed: 218 },

    // Southern distant range clusters
    { angle: 2.48, radius: 5680, baseRadius: 860, height: 650, sides: 6, ridgeSpan: 170, snowLine: 0.63, seed: 219 },
    { angle: 2.78, radius: 6180, baseRadius: 920, height: 730, sides: 7, ridgeSpan: 195, snowLine: 0.62, seed: 220 },
    { angle: -2.44, radius: 5640, baseRadius: 840, height: 640, sides: 6, ridgeSpan: 170, snowLine: 0.63, seed: 221 },
    { angle: -2.76, radius: 6200, baseRadius: 940, height: 750, sides: 7, ridgeSpan: 205, snowLine: 0.61, seed: 222 },
  ];

  for (const pk of peaks) {
    const rand = seededRand(pk.seed * 6151 + 17);
    const cx = Math.sin(pk.angle) * pk.radius;
    const cz = Math.cos(pk.angle) * pk.radius;
    const tangentX = Math.cos(pk.angle);
    const tangentZ = -Math.sin(pk.angle);
    const radialX = Math.sin(pk.angle);
    const radialZ = Math.cos(pk.angle);
    const insideRef = new THREE.Vector3(cx, -180, cz);

    const rotOff = rand() * Math.PI * 2;
    const stretch = 1.15 + rand() * 0.4;
    const peakShiftT = (rand() - 0.5) * pk.baseRadius * 0.22;
    const peakShiftR = (rand() - 0.5) * pk.baseRadius * 0.14;
    const summitCx = cx + tangentX * peakShiftT + radialX * peakShiftR;
    const summitCz = cz + tangentZ * peakShiftT + radialZ * peakShiftR;

    const baseRing: THREE.Vector3[] = [];
    const midRing: THREE.Vector3[] = [];
    const snowRing: THREE.Vector3[] = [];

    for (let i = 0; i < pk.sides; i += 1) {
      const a = (i / pk.sides) * Math.PI * 2 + rotOff + (rand() - 0.5) * (0.48 / pk.sides);
      const ca = Math.cos(a) * stretch;
      const sa = Math.sin(a) * 0.88;
      const rScale = 0.76 + rand() * 0.48;
      const bx = cx + (tangentX * ca + radialX * sa) * pk.baseRadius * rScale;
      const bz = cz + (tangentZ * ca + radialZ * sa) * pk.baseRadius * rScale;
      baseRing.push(new THREE.Vector3(bx, -55, bz));

      // Stepped asymmetric crag spurs at lower shoulder and snowline tiers.
      const midFrac = 0.54 + rand() * 0.16;
      const mx = summitCx + (bx - summitCx) * midFrac;
      const mz = summitCz + (bz - summitCz) * midFrac;
      const my = pk.height * (0.34 + rand() * 0.16);
      midRing.push(new THREE.Vector3(mx, my, mz));

      const snowFrac = 0.26 + rand() * 0.13;
      const sx = summitCx + (bx - summitCx) * snowFrac;
      const sz = summitCz + (bz - summitCz) * snowFrac;
      const sy = pk.height * THREE.MathUtils.clamp(pk.snowLine + (rand() - 0.5) * 0.14, 0.5, 0.76);
      snowRing.push(new THREE.Vector3(sx, sy, sz));
    }

    const tipA = new THREE.Vector3(
      summitCx - tangentX * pk.ridgeSpan * 0.55,
      pk.height,
      summitCz - tangentZ * pk.ridgeSpan * 0.55,
    );
    const tipB = new THREE.Vector3(
      summitCx + tangentX * pk.ridgeSpan * 0.55,
      pk.height * (0.86 + rand() * 0.1),
      summitCz + tangentZ * pk.ridgeSpan * 0.55,
    );

    const pickLowerRock = (_avgY: number, ny: number, sunDot: number, out: THREE.Color) => {
      const litT = THREE.MathUtils.smoothstep(sunDot, -0.35, 0.35);
      out.copy(shadeColor).lerp(bodyColor, litT * 0.85 + ny * 0.15);
    };

    const pickMidScree = (avgY: number, ny: number, sunDot: number, out: THREE.Color) => {
      const litT = THREE.MathUtils.smoothstep(sunDot, -0.3, 0.35);
      out.copy(shadeColor).lerp(bodyColor, litT);
      const screeT =
        THREE.MathUtils.smoothstep(avgY, pk.height * 0.42, pk.height * 0.66) *
        THREE.MathUtils.smoothstep(ny, 0.22, 0.48);
      out.lerp(screeColor, screeT * 0.85);
    };

    const pickSnowCap = (avgY: number, ny: number, sunDot: number, out: THREE.Color) => {
      if (avgY > pk.height * 0.62 && ny > 0.3) {
        out.copy(sunDot > -0.12 ? snowLitColor : snowShadeColor);
      } else if (ny > 0.24) {
        out.copy(screeColor).lerp(snowShadeColor, 0.45);
      } else {
        out.copy(sunDot > 0.05 ? bodyColor : shadeColor);
      }
    };

    for (let i = 0; i < pk.sides; i += 1) {
      const next = (i + 1) % pk.sides;
      const b0 = baseRing[i]!;
      const b1 = baseRing[next]!;
      const m0 = midRing[i]!;
      const m1 = midRing[next]!;
      const s0 = snowRing[i]!;
      const s1 = snowRing[next]!;

      // Tier 0: lower rock cliff base -> shoulder
      pushOutwardTri(positions, colors, b0, b1, m1, insideRef, pickLowerRock, tmpEdgeA, tmpEdgeB, tmpNormal, tmpMid, tmpCol);
      pushOutwardTri(positions, colors, b0, m1, m0, insideRef, pickLowerRock, tmpEdgeA, tmpEdgeB, tmpNormal, tmpMid, tmpCol);

      // Tier 1: upper limestone & scree shoulder -> snowline
      pushOutwardTri(positions, colors, m0, m1, s1, insideRef, pickMidScree, tmpEdgeA, tmpEdgeB, tmpNormal, tmpMid, tmpCol);
      pushOutwardTri(positions, colors, m0, s1, s0, insideRef, pickMidScree, tmpEdgeA, tmpEdgeB, tmpNormal, tmpMid, tmpCol);

      // Tier 2: crisp faceted alpine snow cap -> knife-edge summit ridge
      const d0A = s0.distanceToSquared(tipA);
      const d0B = s0.distanceToSquared(tipB);
      const d1A = s1.distanceToSquared(tipA);
      const d1B = s1.distanceToSquared(tipB);
      const t0 = d0A <= d0B ? tipA : tipB;
      const t1 = d1A <= d1B ? tipA : tipB;
      if (t0 === t1) {
        pushOutwardTri(positions, colors, s0, s1, t0, insideRef, pickSnowCap, tmpEdgeA, tmpEdgeB, tmpNormal, tmpMid, tmpCol);
      } else {
        pushOutwardTri(positions, colors, s0, s1, t1, insideRef, pickSnowCap, tmpEdgeA, tmpEdgeB, tmpNormal, tmpMid, tmpCol);
        pushOutwardTri(positions, colors, s0, t1, t0, insideRef, pickSnowCap, tmpEdgeA, tmpEdgeB, tmpNormal, tmpMid, tmpCol);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();

  const material = createHorizonHazeMaterial(
    'dolomites-massifs-v13',
    PALETTE.horizonFog,
    PALETTE.dolomitesHighHaze,
    1.0,
  );
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'dolomites_alpine_massifs';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  return mesh;
}

export function createDolomitesRing(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'dolomites_horizon_group';
  group.add(createFoothillsRingMesh());
  group.add(createAlpineMassifsMesh());
  return group;
}

export function createItalianVillages(placements?: WorldPropPlacements): THREE.Group {
  const group = new THREE.Group();
  group.name = 'italian_villages';
  const fallbackGroup = new THREE.Group();
  fallbackGroup.name = 'villages_procedural_fallback';
  const rand = seededRand(19441108);

  type VillageRole = 'church' | 'village_building' | 'house01';
  interface HouseSpec {
    x: number;
    z: number;
    w: number;
    h: number;
    d: number;
    ry: number;
    scale: number;
    role: VillageRole;
  }

  const houses: HouseSpec[] = [];
  const villages = [
    { cx: -165, cz: 2155, houses: 5, townBuildings: 2, spreadX: 112, spreadZ: 82 },
    { cx: 270, cz: 2745, houses: 5, townBuildings: 2, spreadX: 128, spreadZ: 92 },
    { cx: -210, cz: 940, houses: 4, townBuildings: 2, spreadX: 94, spreadZ: 82 },
    { cx: -360, cz: 2660, houses: 4, townBuildings: 2, spreadX: 98, spreadZ: 80 },
  ];

  const isSpotClear = (hx: number, hz: number, minGap: number): boolean => {
    if (Math.abs(hx - WORLD_CONFIG.landmarks.piaveBridgePos.x) < 48 && hz > 2020 && hz < 2880) {
      return false;
    }
    if (Math.abs(hz - getPiaveCenterZ(hx)) < 172) return false;
    if (Math.abs(hx - railXAtZ(hz)) < 32) return false;
    if (isNearSecondaryWater(hx, hz, getPiaveCenterZ, 10)) return false;
    for (const flak of TARGETS_CONFIG.flakPositions) {
      if (Math.hypot(hx - flak.pos.x, hz - flak.pos.z) < 34) return false;
    }
    for (const existing of houses) {
      if (Math.hypot(hx - existing.x, hz - existing.z) < minGap) return false;
    }
    return true;
  };

  for (const v of villages) {
    const churchRy = rand() * 0.6 - 0.3;
    const churchScale = 0.96 + rand() * 0.12;
    houses.push({
      x: v.cx,
      z: v.cz,
      w: 5.4,
      h: 17.5,
      d: 5.4,
      ry: churchRy,
      scale: churchScale,
      role: 'church',
    });

    const totalRing = v.townBuildings + v.houses;
    for (let i = 0; i < totalRing; i += 1) {
      const isTown = i < v.townBuildings;
      const role: VillageRole = isTown ? 'village_building' : 'house01';
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const angle = (i / totalRing) * Math.PI * 2 + (rand() - 0.5) * 0.72;
        const dist = isTown ? 5.5 + rand() * 6.5 : 8.5 + Math.sqrt(rand()) * 14;
        const hx = v.cx + Math.cos(angle) * dist * (v.spreadX / 24);
        const hz = v.cz + Math.sin(angle) * dist * (v.spreadZ / 24);
        if (!isSpotClear(hx, hz, isTown ? 17.5 : 15.5)) continue;
        const scale = isTown ? 0.9 + rand() * 0.2 : 0.88 + rand() * 0.28;
        houses.push({
          x: hx,
          z: hz,
          w: (isTown ? 9.8 : 10.0) * scale,
          h: (isTown ? 10.2 : 6.6) * scale,
          d: (isTown ? 10.6 : 7.2) * scale,
          ry: (Math.floor(rand() * 4) * Math.PI) / 2 + (rand() - 0.5) * 0.3,
          scale,
          role,
        });
        break;
      }
    }
  }

  if (placements) {
    for (const h of houses) {
      const radius = h.role === 'house01' ? 4.5 * h.scale : 5.2 * h.scale;
      const transform: InstancedAssetTransform = {
        pos: { x: h.x, y: sampleGroundedY(h.x, h.z, radius, 0.18), z: h.z },
        rotY: h.ry,
        scale: h.scale,
      };
      placements[h.role].push(transform);
    }
  }

  const wallGeo = new THREE.BoxGeometry(1, 1, 1);
  wallGeo.translate(0, 0.5, 0);
  const wallMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.0,
    flatShading: true,
  });
  const wallsMesh = new THREE.InstancedMesh(wallGeo, wallMat, houses.length);
  wallsMesh.castShadow = true;
  wallsMesh.receiveShadow = true;

  const roofGeo = new THREE.ConeGeometry(0.78, 1, 4);
  roofGeo.rotateY(Math.PI / 4);
  roofGeo.translate(0, 0.5, 0);
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.04,
    flatShading: true,
  });
  const roofsMesh = new THREE.InstancedMesh(roofGeo, roofMat, houses.length);
  roofsMesh.castShadow = true;
  roofsMesh.receiveShadow = true;

  const trimGeo = new THREE.BoxGeometry(1, 1, 1);
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0.02,
    flatShading: true,
  });
  const trimsMesh = new THREE.InstancedMesh(trimGeo, trimMat, houses.length * 2);

  const plasterColors = [
    new THREE.Color(PALETTE.villagePlasterA),
    new THREE.Color(PALETTE.villagePlasterB),
    new THREE.Color(PALETTE.villagePlasterC),
  ];
  const roofColors = [
    new THREE.Color(PALETTE.villageRoofA),
    new THREE.Color(PALETTE.villageRoofB),
  ];
  const shutterColor = new THREE.Color(PALETTE.villageTrim);
  const stoneBaseColor = new THREE.Color(PALETTE.villageStoneBase);

  const dummy = new THREE.Object3D();
  for (let i = 0; i < houses.length; i += 1) {
    const h = houses[i]!;
    const gy = samplePoValleyVisualY(h.x, h.z);

    dummy.position.set(h.x, gy - 0.35, h.z);
    dummy.rotation.set(0, h.ry, 0);
    dummy.scale.set(h.w, h.h + 0.35, h.d);
    dummy.updateMatrix();
    wallsMesh.setMatrixAt(i, dummy.matrix);
    wallsMesh.setColorAt(i, plasterColors[i % plasterColors.length]!);

    const roofH = h.role === 'church' ? 4.8 : 2.6 + (i % 3) * 0.45;
    dummy.position.set(h.x, gy + h.h, h.z);
    dummy.rotation.set(0, h.ry, 0);
    dummy.scale.set(h.w * 1.14, roofH, h.d * 1.14);
    dummy.updateMatrix();
    roofsMesh.setMatrixAt(i, dummy.matrix);
    roofsMesh.setColorAt(i, roofColors[i % roofColors.length]!);

    dummy.position.set(h.x, gy + h.h * 0.62, h.z);
    dummy.rotation.set(0, h.ry, 0);
    dummy.scale.set(h.w * 1.03, Math.min(1.25, h.h * 0.19), h.d * 0.52);
    dummy.updateMatrix();
    trimsMesh.setMatrixAt(i * 2, dummy.matrix);
    trimsMesh.setColorAt(i * 2, shutterColor);

    const baseH = Math.min(1.3, h.h * 0.22) + 0.45;
    dummy.position.set(h.x, gy + baseH * 0.5 - 0.45, h.z);
    dummy.rotation.set(0, h.ry, 0);
    dummy.scale.set(h.w * 1.04, baseH, h.d * 1.04);
    dummy.updateMatrix();
    trimsMesh.setMatrixAt(i * 2 + 1, dummy.matrix);
    trimsMesh.setColorAt(i * 2 + 1, stoneBaseColor);
  }

  wallsMesh.instanceMatrix.needsUpdate = true;
  if (wallsMesh.instanceColor) wallsMesh.instanceColor.needsUpdate = true;
  roofsMesh.instanceMatrix.needsUpdate = true;
  if (roofsMesh.instanceColor) roofsMesh.instanceColor.needsUpdate = true;
  trimsMesh.instanceMatrix.needsUpdate = true;
  if (trimsMesh.instanceColor) trimsMesh.instanceColor.needsUpdate = true;

  applyValleyMist(wallMat);
  applyValleyMist(roofMat);
  applyValleyMist(trimMat);
  fallbackGroup.add(wallsMesh, roofsMesh, trimsMesh);
  group.add(fallbackGroup);
  return group;
}

interface RoadPathSpec {
  readonly halfWidth: number;
  readonly centerHex: number;
  readonly shoulderHex: number;
  readonly isStrip?: boolean;
  readonly points: ReadonlyArray<readonly [number, number]>;
}

const DIRT_PRIMARY_CENTER = 0x8a6e4e;
const DIRT_PRIMARY_SHOULDER = 0xae9470;
const DIRT_SECONDARY_CENTER = 0x866b4c;
const DIRT_SECONDARY_SHOULDER = 0xa08a66;

const VENETO_ROAD_PATHS: ReadonlyArray<RoadPathSpec> = [
  // Primary country dirt roads (13.6 m incl. dusty verges)
  {
    halfWidth: 6.8,
    centerHex: DIRT_PRIMARY_CENTER,
    shoulderHex: DIRT_PRIMARY_SHOULDER,
    points: [
      [75, -620],
      [105, -420],
      [94, -140],
      [82, 165],
      [-35, 240],
      [-150, 560],
      [-210, 940],
      [-235, 1340],
      [-215, 1740],
      [-165, 2155],
      [15, 2120],
      [62, 2070],
    ],
  },
  {
    halfWidth: 6.8,
    centerHex: DIRT_PRIMARY_CENTER,
    shoulderHex: DIRT_PRIMARY_SHOULDER,
    points: [
      [-84, -600],
      [-105, -280],
      [-115, 165],
      [-115, 360],
      [-255, 620],
      [-340, 710],
      [-390, 1240],
      [-355, 1690],
      [-455, 2020],
      [-165, 2155],
    ],
  },
  {
    halfWidth: 6.5,
    centerHex: DIRT_PRIMARY_CENTER,
    shoulderHex: DIRT_PRIMARY_SHOULDER,
    points: [
      [94, -140],
      [175, 190],
      [245, 460],
      [210, 890],
      [310, 1360],
      [330, 1950],
      [210, 2165],
      [102, 2068],
    ],
  },
  {
    halfWidth: 6.8,
    centerHex: DIRT_PRIMARY_CENTER,
    shoulderHex: DIRT_PRIMARY_SHOULDER,
    points: [
      [-165, 2155],
      [-440, 2110],
      [-780, 2065],
      [-1160, 1980],
    ],
  },
  {
    halfWidth: 6.8,
    centerHex: DIRT_PRIMARY_CENTER,
    shoulderHex: DIRT_PRIMARY_SHOULDER,
    points: [
      [98, 2816],
      [165, 2785],
      [270, 2745],
      [480, 2790],
      [760, 2860],
      [1120, 2940],
    ],
  },
  {
    halfWidth: 6.8,
    centerHex: DIRT_PRIMARY_CENTER,
    shoulderHex: DIRT_PRIMARY_SHOULDER,
    points: [
      [62, 2816],
      [-110, 2730],
      [-360, 2660],
      [-680, 2710],
    ],
  },
  // Secondary farm dirt tracks & military spurs (9.2 m incl. dusty shoulders)
  {
    halfWidth: 4.6,
    centerHex: DIRT_SECONDARY_CENTER,
    shoulderHex: DIRT_SECONDARY_SHOULDER,
    points: [
      [-150, 560],
      [45, 515],
      [245, 460],
    ],
  },
  {
    halfWidth: 4.6,
    centerHex: DIRT_SECONDARY_CENTER,
    shoulderHex: DIRT_SECONDARY_SHOULDER,
    points: [
      [-210, 940],
      [10, 910],
      [210, 890],
    ],
  },
  {
    halfWidth: 4.6,
    centerHex: DIRT_SECONDARY_CENTER,
    shoulderHex: DIRT_SECONDARY_SHOULDER,
    points: [
      [-215, 1740],
      [40, 1735],
      [265, 1730],
      [330, 1950],
    ],
  },
  {
    halfWidth: 4.6,
    centerHex: DIRT_SECONDARY_CENTER,
    shoulderHex: DIRT_SECONDARY_SHOULDER,
    points: [
      [-340, 710],
      [-455, 640],
    ],
  },
  {
    halfWidth: 4.6,
    centerHex: DIRT_SECONDARY_CENTER,
    shoulderHex: DIRT_SECONDARY_SHOULDER,
    points: [
      [310, 1360],
      [425, 1380],
    ],
  },
  {
    halfWidth: 4.6,
    centerHex: DIRT_SECONDARY_CENTER,
    shoulderHex: DIRT_SECONDARY_SHOULDER,
    points: [
      [-360, 2660],
      [-455, 2815],
    ],
  },
  {
    halfWidth: 4.6,
    centerHex: DIRT_SECONDARY_CENTER,
    shoulderHex: DIRT_SECONDARY_SHOULDER,
    points: [
      [-235, 1340],
      [-230, 1620],
      [-215, 1740],
    ],
  },
  {
    halfWidth: 4.6,
    centerHex: DIRT_SECONDARY_CENTER,
    shoulderHex: DIRT_SECONDARY_SHOULDER,
    points: [
      [-165, 2155],
      [-45, 2195],
      [-34, 2198],
    ],
  },
  {
    halfWidth: 4.6,
    centerHex: DIRT_SECONDARY_CENTER,
    shoulderHex: DIRT_SECONDARY_SHOULDER,
    points: [
      [270, 2745],
      [238, 2712],
    ],
  },
  {
    halfWidth: 4.6,
    centerHex: DIRT_SECONDARY_CENTER,
    shoulderHex: DIRT_SECONDARY_SHOULDER,
    points: [
      [210, 2165],
      [292, 2182],
    ],
  },
  {
    halfWidth: 4.6,
    centerHex: DIRT_SECONDARY_CENTER,
    shoulderHex: DIRT_SECONDARY_SHOULDER,
    points: [
      [480, 2790],
      [560, 2960],
    ],
  },
  // Compacted dirt forward German scramble strip merged into road network (+0 DC).
  {
    halfWidth: 13.0,
    centerHex: 0x8c7250,
    shoulderHex: 0xa8906b,
    isStrip: true,
    points: [
      [585 + Math.sin(-0.22) * -160, 3015 + Math.cos(-0.22) * -160],
      [585 + Math.sin(-0.22) * 160, 3015 + Math.cos(-0.22) * 160],
    ],
  },
];

export function distanceToDirtRoads(x: number, z: number): number {
  let best = Infinity;
  for (const road of VENETO_ROAD_PATHS) {
    const pts = road.points;
    for (let i = 0; i < pts.length - 1; i += 1) {
      const [ax, az] = pts[i]!;
      const [bx, bz] = pts[i + 1]!;
      const dx = bx - ax;
      const dz = bz - az;
      const lenSq = dx * dx + dz * dz;
      const t = lenSq > 0 ? THREE.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / lenSq, 0, 1) : 0;
      const dist = Math.hypot(x - (ax + dx * t), z - (az + dz * t)) - road.halfWidth;
      if (dist < best) best = dist;
    }
  }
  return best;
}

function sampleRoadY(x: number, z: number): number {
  const base = Math.max(samplePoValleyVisualY(x, z), samplePoValleyHeight(x, z));
  let lift = 0.22;
  // Level-crossing grade over plain railway (z < 1900) so track and road never clip.
  if (z < 1900) {
    const railDist = Math.abs(x - railXAtZ(z));
    if (railDist < 10) {
      lift += (1 - THREE.MathUtils.smoothstep(railDist, 3, 10)) * 0.28;
    }
  }
  const creekDist = distanceToCreeks(x, z, getPiaveCenterZ);
  if (creekDist < 16) {
    lift += (1 - THREE.MathUtils.smoothstep(creekDist, 5, 16)) * 0.32;
  }
  return base + lift;
}

function isRoadPointSafe(x: number, z: number): boolean {
  if (Math.abs(x) < 44 && z > -760 && z < 140) return false;
  if (Math.abs(z - getPiaveCenterZ(x)) <= 152) return false;
  return true;
}

function findNearestTier1Point(x: number, z: number): { x: number; z: number; dist: number } | null {
  let bestDist = Infinity;
  let bestX = 0;
  let bestZ = 0;
  for (const road of VENETO_ROAD_PATHS) {
    if (road.isStrip || road.halfWidth < 6.0) continue;
    const pts = road.points;
    for (let i = 0; i < pts.length - 1; i += 1) {
      const [ax, az] = pts[i]!;
      const [bx, bz] = pts[i + 1]!;
      const dx = bx - ax;
      const dz = bz - az;
      const lenSq = dx * dx + dz * dz;
      const t = lenSq > 0 ? THREE.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / lenSq, 0, 1) : 0;
      const px = ax + dx * t;
      const pz = az + dz * t;
      const d = Math.hypot(x - px, z - pz);
      if (d < bestDist) {
        bestDist = d;
        bestX = px;
        bestZ = pz;
      }
    }
  }
  return bestDist < Infinity ? { x: bestX, z: bestZ, dist: bestDist } : null;
}

export function createWindingRoads(placements?: WorldPropPlacements): THREE.Mesh {
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const centerCol = new THREE.Color();
  const shoulderCol = new THREE.Color();

  const pushTriVert = (
    x: number,
    y: number,
    z: number,
    col: THREE.Color,
    u: number,
    v: number,
  ) => {
    positions.push(x, y, z);
    colors.push(col.r, col.g, col.b);
    uvs.push(u, v);
  };

  // Guarantee upward +Y winding on every road, driveway, and yard triangle so flatShading never flips dark or back-face culls.
  const pushUpwardTri = (
    ax: number, ay: number, az: number, aCol: THREE.Color, aU: number, aV: number,
    bx: number, by: number, bz: number, bCol: THREE.Color, bU: number, bV: number,
    cx: number, cy: number, cz: number, cCol: THREE.Color, cU: number, cV: number,
  ) => {
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    if (ny >= 0) {
      pushTriVert(ax, ay, az, aCol, aU, aV);
      pushTriVert(bx, by, bz, bCol, bU, bV);
      pushTriVert(cx, cy, cz, cCol, cU, cV);
    } else {
      pushTriVert(ax, ay, az, aCol, aU, aV);
      pushTriVert(cx, cy, cz, cCol, cU, cV);
      pushTriVert(bx, by, bz, bCol, bU, bV);
    }
  };

  const emitRibbon = (
    pts: ReadonlyArray<readonly [number, number]>,
    halfWidthAt: (t: number, idx: number) => number,
    cHex: number,
    sHex: number,
    uvScaleU: number,
    stepLen = 12,
  ) => {
    centerCol.setHex(cHex);
    shoulderCol.setHex(sHex);
    const dense: Array<{ x: number; z: number; dist: number; frac: number }> = [];
    let totalLen = 0;
    for (let i = 0; i < pts.length - 1; i += 1) {
      const [x0, z0] = pts[i]!;
      const [x1, z1] = pts[i + 1]!;
      totalLen += Math.hypot(x1 - x0, z1 - z0);
    }
    if (totalLen < 1) return;

    let accumDist = 0;
    for (let i = 0; i < pts.length - 1; i += 1) {
      const [x0, z0] = pts[i]!;
      const [x1, z1] = pts[i + 1]!;
      const segLen = Math.hypot(x1 - x0, z1 - z0);
      const steps = Math.max(2, Math.ceil(segLen / stepLen));
      const start = i === 0 ? 0 : 1;
      for (let s = start; s <= steps; s += 1) {
        const t = s / steps;
        const d = accumDist + segLen * t;
        dense.push({
          x: THREE.MathUtils.lerp(x0, x1, t),
          z: THREE.MathUtils.lerp(z0, z1, t),
          dist: d,
          frac: d / totalLen,
        });
      }
      accumDist += segLen;
    }

    const uOffsets = [-1.0, -0.7, 0.7, 1.0] as const;
    const ringX: number[][] = [];
    const ringZ: number[][] = [];
    const ringY: number[][] = [];

    for (let i = 0; i < dense.length; i += 1) {
      const prev = dense[Math.max(0, i - 1)]!;
      const next = dense[Math.min(dense.length - 1, i + 1)]!;
      const dx = next.x - prev.x;
      const dz = next.z - prev.z;
      const len = Math.hypot(dx, dz) || 1;
      const hw = halfWidthAt(dense[i]!.frac, i);
      const nx = (-dz / len) * hw;
      const nz = (dx / len) * hw;
      const p = dense[i]!;
      const rowX: number[] = [];
      const rowZ: number[] = [];
      const rowY: number[] = [];
      for (const u of uOffsets) {
        const vx = p.x + nx * u;
        const vz = p.z + nz * u;
        rowX.push(vx);
        rowZ.push(vz);
        rowY.push(sampleRoadY(vx, vz));
      }
      ringX.push(rowX);
      ringZ.push(rowZ);
      ringY.push(rowY);
    }

    for (let i = 0; i < dense.length - 1; i += 1) {
      const v0 = dense[i]!.dist;
      const v1 = dense[i + 1]!.dist;
      for (let b = 0; b < 3; b += 1) {
        const colL = b === 0 ? shoulderCol : centerCol;
        const colR = b === 2 ? shoulderCol : centerCol;
        const uL = uOffsets[b]! * uvScaleU;
        const uR = uOffsets[b + 1]! * uvScaleU;

        const ax0 = ringX[i]![b]!;
        const ay0 = ringY[i]![b]!;
        const az0 = ringZ[i]![b]!;
        const ax1 = ringX[i]![b + 1]!;
        const ay1 = ringY[i]![b + 1]!;
        const az1 = ringZ[i]![b + 1]!;
        const bx0 = ringX[i + 1]![b]!;
        const by0 = ringY[i + 1]![b]!;
        const bz0 = ringZ[i + 1]![b]!;
        const bx1 = ringX[i + 1]![b + 1]!;
        const by1 = ringY[i + 1]![b + 1]!;
        const bz1 = ringZ[i + 1]![b + 1]!;

        pushUpwardTri(
          ax0, ay0, az0, colL, uL, v0,
          bx0, by0, bz0, colL, uL, v1,
          bx1, by1, bz1, colR, uR, v1,
        );
        pushUpwardTri(
          ax0, ay0, az0, colL, uL, v0,
          bx1, by1, bz1, colR, uR, v1,
          ax1, ay1, az1, colR, uR, v0,
        );
      }
    }
  };

  for (const road of VENETO_ROAD_PATHS) {
    emitRibbon(
      road.points,
      () => road.halfWidth,
      road.centerHex,
      road.shoulderHex,
      road.isStrip ? 0.0 : 1.0,
      12,
    );
  }

  let yardCount = 0;
  let viottoliCount = 0;

  // Pillar 1 (soft 16-sided warm beaten-earth aprons blending into grass) & Pillar 2 (crooked viottoli).
  if (placements) {
    const yardSpecs: Array<{
      x: number;
      z: number;
      rx: number;
      rz: number;
      rotY: number;
      innerHex: number;
      connect: boolean;
      seed: number;
    }> = [];

    const pushRole = (
      list: ReadonlyArray<InstancedAssetTransform>,
      baseRx: number,
      baseRz: number,
      innerHex: number,
      connect: boolean,
      seedBase: number,
    ) => {
      for (let i = 0; i < list.length; i += 1) {
        const t = list[i]!;
        const s = typeof t.scale === 'number' ? t.scale : (t.scale?.x ?? 1);
        yardSpecs.push({
          x: t.pos.x,
          z: t.pos.z,
          rx: baseRx * s,
          rz: baseRz * s,
          rotY: t.rotY,
          innerHex,
          connect,
          seed: seedBase + i * 131,
        });
      }
    };

    pushRole(placements.house01, 5.2, 4.2, 0x9a805c, true, 1000);
    pushRole(placements.village_building, 5.5, 5.6, 0x9a805c, true, 2000);
    pushRole(placements.farmhouse, 7.2, 5.2, 0x9a805c, true, 3000);
    pushRole(placements.church, 5.8, 6.8, 0xaba18e, true, 4000);
    pushRole(placements.church01, 6.2, 5.4, 0xaba18e, true, 5000);
    pushRole(placements.ammo_depot, 7.0, 6.0, 0x8e7655, true, 6000);

    const innerCol = new THREE.Color();
    const outerCol = new THREE.Color(0x7b7348);
    const sides = 16;

    for (const ySpec of yardSpecs) {
      if (!isRoadPointSafe(ySpec.x, ySpec.z)) continue;
      const rand = seededRand(ySpec.seed);
      innerCol.setHex(ySpec.innerHex);
      const cos = Math.cos(ySpec.rotY);
      const sin = Math.sin(ySpec.rotY);
      const phaseA = rand() * Math.PI * 2;
      const phaseB = rand() * Math.PI * 2;

      const innerRing: Array<[number, number, number]> = [];
      const outerRing: Array<[number, number, number]> = [];
      let allSafe = true;
      for (let s = 0; s < sides; s += 1) {
        const a = (s / sides) * Math.PI * 2;
        const organic = 1 + Math.sin(a * 2 + phaseA) * 0.14 + Math.cos(a * 3 + phaseB) * 0.09;
        const innerPad = 2.8 + rand() * 0.8;
        const outerPad = 6.2 + rand() * 2.4;
        const ilx = Math.cos(a) * (ySpec.rx + innerPad) * (0.94 + organic * 0.08);
        const ilz = Math.sin(a) * (ySpec.rz + innerPad) * (0.94 + organic * 0.08);
        const olx = Math.cos(a) * (ySpec.rx + outerPad) * organic;
        const olz = Math.sin(a) * (ySpec.rz + outerPad) * organic;

        const ix = ySpec.x + ilx * cos + ilz * sin;
        const iz = ySpec.z - ilx * sin + ilz * cos;
        const ox = ySpec.x + olx * cos + olz * sin;
        const oz = ySpec.z - olx * sin + olz * cos;
        if (!isRoadPointSafe(ix, iz) || !isRoadPointSafe(ox, oz)) {
          allSafe = false;
          break;
        }
        innerRing.push([ix, sampleRoadY(ix, iz), iz]);
        outerRing.push([ox, sampleRoadY(ox, oz) - 0.02, oz]);
      }

      if (allSafe) {
        yardCount += 1;
        const cy = sampleRoadY(ySpec.x, ySpec.z);
        for (let s = 0; s < sides; s += 1) {
          const next = (s + 1) % sides;
          const i0 = innerRing[s]!;
          const i1 = innerRing[next]!;
          const o0 = outerRing[s]!;
          const o1 = outerRing[next]!;

          pushUpwardTri(
            ySpec.x, cy, ySpec.z, innerCol, 0, 0,
            i0[0], i0[1], i0[2], innerCol, 0, 0,
            i1[0], i1[1], i1[2], innerCol, 0, 0,
          );
          pushUpwardTri(
            i0[0], i0[1], i0[2], innerCol, 0, 0,
            i1[0], i1[1], i1[2], innerCol, 0, 0,
            o1[0], o1[1], o1[2], outerCol, 0, 0,
          );
          pushUpwardTri(
            i0[0], i0[1], i0[2], innerCol, 0, 0,
            o1[0], o1[1], o1[2], outerCol, 0, 0,
            o0[0], o0[1], o0[2], outerCol, 0, 0,
          );
        }
      }

      if (!ySpec.connect) continue;
      const nearest = findNearestTier1Point(ySpec.x, ySpec.z);
      if (!nearest || nearest.dist < 8 || nearest.dist > 360) continue;

      const dx = ySpec.x - nearest.x;
      const dz = ySpec.z - nearest.z;
      const dist = nearest.dist;
      const px = -dz / dist;
      const pz = dx / dist;
      const bends = dist > 70 ? 3 : 2;
      const ctrl: Array<readonly [number, number]> = [[nearest.x, nearest.z]];
      const sign0 = rand() < 0.5 ? -1 : 1;
      for (let b = 1; b <= bends; b += 1) {
        const frac = b / (bends + 1);
        const amp = Math.min(9.0, Math.max(3.5, dist * 0.15)) * (0.75 + rand() * 0.45);
        const side = b % 2 === 1 ? sign0 : -sign0;
        ctrl.push([
          nearest.x + dx * frac + px * amp * side,
          nearest.z + dz * frac + pz * amp * side,
        ]);
      }
      ctrl.push([ySpec.x, ySpec.z]);

      const curvePts = new THREE.CatmullRomCurve3(
        ctrl.map(([cx, cz]) => new THREE.Vector3(cx, 0, cz)),
        false,
        'centripetal',
        0.5,
      );
      const samplesCount = Math.max(6, Math.ceil(dist / 9));
      const sampled: Array<readonly [number, number]> = [];
      let pathClear = true;
      for (let k = 0; k <= samplesCount; k += 1) {
        const p = curvePts.getPoint(k / samplesCount);
        if (
          !isRoadPointSafe(p.x, p.z) ||
          distanceToCreeks(p.x, p.z, getPiaveCenterZ) < 12 ||
          (p.z >= 1900 && Math.abs(p.x - railXAtZ(p.z)) < 24)
        ) {
          pathClear = false;
          break;
        }
        sampled.push([p.x, p.z]);
      }
      if (!pathClear) continue;

      viottoliCount += 1;
      const baseHw = 2.55 + rand() * 0.55;
      const jitterPhase = rand() * Math.PI * 2;
      emitRibbon(
        sampled,
        (frac) => {
          const taper = THREE.MathUtils.lerp(1.0, 0.85, frac);
          const jitter = 1 + Math.sin(frac * 11 + jitterPhase) * 0.11;
          return baseHw * taper * jitter;
        },
        DIRT_SECONDARY_CENTER,
        DIRT_SECONDARY_SHOULDER,
        0.78,
        9,
      );
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.96,
    metalness: 0.0,
    flatShading: true,
    polygonOffset: true,
    polygonOffsetFactor: -1.5,
    polygonOffsetUnits: -1.5,
  });
  material.customProgramCacheKey = () => 'veneto-dirt-road-v12';
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRoadUv;\nvarying vec3 vRoadWorld;')
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvRoadUv = uv;\nvRoadWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec2 vRoadUv;
varying vec3 vRoadWorld;
float rdHash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}
float rdNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(rdHash(i), rdHash(i + vec2(1.0, 0.0)), u.x),
    mix(rdHash(i + vec2(0.0, 1.0)), rdHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float absU = abs(vRoadUv.x);
float rutWobble = (rdNoise(vec2(vRoadUv.y * 0.035, 1.7)) - 0.5) * 0.08;
float rutMask = exp(-pow((absU - (0.34 + rutWobble)) / 0.13, 2.0)) * step(0.01, absU);
float crownLift = (1.0 - smoothstep(0.0, 0.18, absU)) * 0.08 * step(0.01, absU);
float dirtPatch = (rdNoise(vRoadWorld.xz * 0.045) - 0.5) * 0.14;
float camDist = length(cameraPosition - vRoadWorld);
float grain = (rdNoise(vRoadWorld.xz * 0.42) - 0.5) * 0.08 * (1.0 - smoothstep(250.0, 1100.0, camDist));
diffuseColor.rgb *= (1.0 - rutMask * 0.22 + crownLift + dirtPatch + grain);`,
      );
  };
  applyValleyMist(material);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'veneto_road_network';
  mesh.userData.yardCount = yardCount;
  mesh.userData.viottoliCount = viottoliCount;
  mesh.receiveShadow = true;
  return mesh;
}

export function createGermanScrambleStrip(placements?: WorldPropPlacements): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  const pushColored = (geo: THREE.BufferGeometry, hex: number) => {
    const out = geo.index ? geo.toNonIndexed() : geo.clone();
    geo.dispose();
    out.deleteAttribute('uv');
    out.computeVertexNormals();
    const count = out.attributes.position!.count;
    const col = new THREE.Color(hex);
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      arr[i * 3] = col.r;
      arr[i * 3 + 1] = col.g;
      arr[i * 3 + 2] = col.b;
    }
    out.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    parts.push(out);
  };

  const cx = 585;
  const cz = 3015;

  const huts: Array<[number, number, number, number, number]> = [
    [cx - 35, cz - 53, 14, 5.2, 20],
    [cx - 27, cz + 27, 12, 4.6, 17],
  ];
  for (const [hx, hz, w, h, d] of huts) {
    const hy = samplePoValleyVisualY(hx, hz);
    const wall = new THREE.BoxGeometry(w, h, d);
    wall.translate(hx, hy + h * 0.5, hz);
    pushColored(wall, 0x4a4138);
    const roof = new THREE.ConeGeometry(Math.max(w, d) * 0.72, 2.8, 4);
    roof.rotateY(Math.PI / 4);
    roof.translate(hx, hy + h + 1.4, hz);
    pushColored(roof, 0x353b40);
  }

  const depotX = 560;
  const depotZ = 2980;
  const dy = samplePoValleyVisualY(depotX, depotZ);
  for (const [ox, oz] of [
    [-4, -3],
    [0, 0],
    [4, 2],
    [-2, 5],
  ] as const) {
    const box = new THREE.BoxGeometry(3.2, 2.4, 3.2);
    box.translate(depotX + ox, dy + 1.2, depotZ + oz);
    pushColored(box, 0x5c4a38);
  }

  if (placements) {
    for (const col of LIVE_EVENTS_CONFIG.smokeColumns) {
      if (col.kind !== 'depot') continue;
      const rotY = col.id === 'depot_south' ? 0.35 : -0.45;
      placements.ammo_depot.push({
        pos: { x: col.pos.x, y: sampleGroundedY(col.pos.x, col.pos.z, 5.5, 0.2), z: col.pos.z },
        rotY,
        scale: 1.06,
      });
      const bx = col.pos.x + (col.id === 'depot_south' ? 8.5 : -8.5);
      const bz = col.pos.z + 6.0;
      placements.barrel01.push({
        pos: { x: bx, y: sampleGroundedY(bx, bz, 1.0, 0.04), z: bz },
        rotY: rotY + 0.5,
        scale: 1.05,
      });
    }

    const scrambleDepots: Array<[number, number, number, number]> = [
      [550, 2962, -0.22, 1.12],
      [558, 3042, -0.22 + Math.PI, 1.04],
      [562, 2992, 0.45, 0.96],
    ];
    for (const [dx, dz, rotY, sc] of scrambleDepots) {
      placements.ammo_depot.push({
        pos: { x: dx, y: sampleGroundedY(dx, dz, 5.5, 0.2), z: dz },
        rotY,
        scale: sc,
      });
    }

    const scrambleBoxes: Array<[number, number, number]> = [
      [556, 2978, 0.25],
      [563, 2976, -0.35],
      [559, 2985, 0.85],
    ];
    for (const [bx, bz, rotY] of scrambleBoxes) {
      placements.boxes01.push({
        pos: { x: bx, y: sampleGroundedY(bx, bz, 1.2, 0.04), z: bz },
        rotY,
        scale: 1.1,
      });
    }
    placements.barrel01.push({
      pos: { x: 566, y: sampleGroundedY(566, 2983, 1.0, 0.04), z: 2983 },
      rotY: 0.4,
      scale: 1.05,
    });

    // Flank concrete bunkers offset >= 20 m from Flak 88 towers (tower deck y = 8.4 untouched).
    const flakBunkerSpecs: Array<[number, number, number, number]> = [
      [-35, 2204, 0.25, 1.05],
      [240, 2688, -0.45, 1.05],
      [335, 2192, 0.65, 1.0],
    ];
    for (const [kx, kz, rotY, sc] of flakBunkerSpecs) {
      placements.bunker.push({
        pos: { x: kx, y: sampleGroundedY(kx, kz, 4.2, 0.18), z: kz },
        rotY,
        scale: sc,
      });
    }

    const roadBarricades: Array<[number, number, number]> = [
      [38, 2095, 0.4],
      [-30, 2194, 0.2],
      [132, 2800, -0.35],
      [236, 2714, -0.5],
    ];
    for (const [bx, bz, rotY] of roadBarricades) {
      placements.barricade01.push({
        pos: { x: bx, y: sampleGroundedY(bx, bz, 1.4, 0.04), z: bz },
        rotY,
        scale: 1.1,
      });
    }
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error('Failed to merge German scramble strip geometry');
  }

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.02,
    flatShading: true,
  });
  applyValleyMist(mat);
  const mesh = new THREE.Mesh(merged, mat);
  mesh.name = 'scramble_procedural_fallback';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
