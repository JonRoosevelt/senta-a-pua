import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applyGroundDetail } from './groundDetail.ts';
import { LIVE_EVENTS_CONFIG, TARGETS_CONFIG, TRUCKS_CONFIG } from '../combat/config.ts';
import { railXAtZ } from '../combat/railPath.ts';
import { WORLD_CONFIG } from '../core/config.ts';
import { setAssetMatrices, type InstancedAssetTransform } from '../render/assetLoader.ts';
import { getSunDirectionTuple, PALETTE } from '../render/palette.ts';
import {
  distanceToCreeks,
  isNearSecondaryWater,
  sampleSecondaryWaterCarve,
} from './waterways.ts';
import { getPiaveCenterZ, samplePoValleyGrid, samplePoValleyHeight, terrainX, terrainZ } from './poValleyHeight.ts';
import {
  applyValleyMist,
  SHARED_VALLEY_MIST,
  SHARED_VALLEY_MIST_UNIFORMS,
} from './valleyMist.ts';

export { getPiaveCenterZ, samplePoValleyHeight } from './poValleyHeight.ts';

export interface WorldPropPlacements {
  'piave-truck': InstancedAssetTransform[];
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

export const ITALIAN_BUILDINGS = {
  house01: 'segunda-house',
  village_building: 'segunda-house',
  farmhouse: 'winter-farmhouse-lod',
  church: 'seconda-church',
  church01: 'seconda-church',
} as const;

export const PIAVE_BUILDING_FIT = {
  church01: [11.65 / 9.68, 15 / 17.99, 9.27 / 12.27],
  village_building: [9.78 / 10, 10.729 / 7, 11 / 7.25],
} as const;

export function addCereaFallback(parent: THREE.Group, sites: InstancedAssetTransform[], name: string) {
  const geometry = new THREE.BoxGeometry(10, 5, 7.25, 1, 1, 2).translate(0, 2.5, 0);
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const colors: number[] = [];
  const wall = new THREE.Color(0xc7af88), roof = new THREE.Color(0x92533e);
  for (let i = 0; i < position.count; i++) {
    if (position.getY(i) > 0 && position.getZ(i) === 0) position.setY(i, 7);
    (normal.getY(i) > 0 ? roof : wall).toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true });
  applyValleyMist(material);
  const mesh = new THREE.InstancedMesh(geometry, material, sites.length);
  mesh.name = name + '_fallback';
  mesh.castShadow = mesh.receiveShadow = true;
  setAssetMatrices(mesh, sites);
  parent.add(mesh);
  return mesh;
}

export function piaveScenery(key: keyof WorldPropPlacements, placements: WorldPropPlacements) {
  const buildings: Partial<Record<keyof WorldPropPlacements, string>> = ITALIAN_BUILDINGS;
  const id = buildings[key] ?? key;
  const sites = placements[key];
  if (key !== 'church01' && key !== 'village_building') return { id, sites };

  // Match the former XYZ envelopes without changing the yard and foliage footprints.
  const fit = PIAVE_BUILDING_FIT[key];
  const fitted = sites.map(({ pos, rotY, scale = 1 }) => {
    const { x, y, z } = typeof scale === 'number' ? { x: scale, y: scale, z: scale } : scale;
    return { pos, rotY, scale: { x: x * fit[0], y: y * fit[1], z: z * fit[2] } };
  });
  return { id, sites: fitted };
}

export function createEmptyWorldPropPlacements(): WorldPropPlacements {
  return {
    'piave-truck': [],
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

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function carvedVertexY(vx: number, vz: number): number {
  const h = samplePoValleyHeight(vx, vz);
  const distRiver = Math.abs(vz - getPiaveCenterZ(vx));
  const riverCarve = (1 - THREE.MathUtils.smoothstep(distRiver, 118, 210)) * 1.45;
  const secondaryCarve = sampleSecondaryWaterCarve(vx, vz, getPiaveCenterZ);
  return h - Math.max(riverCarve, secondaryCarve);
}

export function samplePoValleyVisualY(x: number, z: number, includeCarve = false): number {
  return samplePoValleyGrid(x, z, includeCarve ? carvedVertexY : samplePoValleyHeight);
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
  const geometry = new THREE.PlaneGeometry(1, 1, terrainX.length - 1, terrainZ.length - 1);
  const posAttr = geometry.getAttribute('position');
  for (let i = 0; i < posAttr.count; i += 1) {
    const ix = i % terrainX.length;
    const iz = Math.floor(i / terrainX.length);
    posAttr.setXYZ(i, terrainX[ix]!, carvedVertexY(terrainX[ix]!, terrainZ[iz]!), terrainZ[iz]!);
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

  // Keep depth writes and opaque ordering while distant fog reveals the painted sky.
  material.blending = THREE.CustomBlending;
  material.blendSrcAlpha = THREE.OneFactor;
  material.customProgramCacheKey = () => 'po-valley-veneto-relief-v24';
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
    Object.assign(shader.uniforms, SHARED_VALLEY_MIST_UNIFORMS);

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPos;\nvarying vec3 vWorldNormal;')
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvec4 localPos = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\nlocalPos = instanceMatrix * localPos;\n#endif\nvWorldPos = (modelMatrix * localPos).xyz;\nvWorldNormal = normalize(mat3(modelMatrix) * normal);',
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
float valleyShadowFade(vec4 coord) {
  vec3 uv = coord.xyz / coord.w;
  vec3 edge = min(uv, 1.0 - uv);
  return smoothstep(0.0, 0.12, min(edge.x, min(edge.y, edge.z)));
}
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
uniform float uMistFarRamp;
uniform float uMistBaseY;
uniform float uMistCap;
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
  cellUV.x += pvHash(vec2(floor(cellUV.y), seedOff + 3.4));
  vec2 cellId = floor(cellUV);
  vec2 f = fract(cellUV);
  float splitRoll = pvHash(cellId + vec2(seedOff, 19.7));
  float splitPos = 0.26 + pvHash(cellId + vec2(3.1, seedOff)) * 0.48;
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
float outerFarm = smoothstep(650.0, 1150.0, abs(wxz.x))
                * smoothstep(900.0, 1550.0, wxz.y) * (1.0 - smoothstep(2250.0, 2750.0, wxz.y));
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

float sward = pvNoise(wxz * 0.0085 + vec2(5.3, 2.3));
float soilPatch = (sward - 0.5) * 0.21;
float valleyGrade = smoothstep(300.0, 900.0, wxz.y);
vec3 crop = pHash < 0.62 ? uValleyFloor : uOlive;
float stubble = (1.0 - step(0.46, pHash)) * (1.0 - smoothstep(350.0, 1000.0, camDist));
fieldCol = mix(fieldCol, crop, valleyGrade * mix(0.24, 0.62, parcel.w) * (1.0 - 0.55 * stubble));
float parcelTone = (parcel.w - 0.5) * (mix(0.06, 0.28, valleyGrade) + outerFarm * 0.32);
float furrowFade = 1.0 - smoothstep(700.0, 1700.0, camDist);
float furrowAmp = (pHash < 0.62 ? 0.048 : 0.0) * furrowFade;
float furrow = sin(parcel.z * mix(0.51, 0.84, parcel.w)) * furrowAmp
             * (1.0 - smoothstep(1.0, 4.0, fwidth(parcel.z)));
float microSoil = (pvNoise(wxz * 0.16) - 0.5) * 0.04 * furrowFade;
fieldCol *= (1.0 + soilPatch + parcelTone + furrow + microSoil);

float hedgeNoise = pvNoise(wxz * 0.045);
float hedgeHalfW = 1.65 + hedgeNoise * 0.65;
float pixelFootprintM = clamp(max(fwidth(wxz.x), fwidth(wxz.y)) * 1.15, 0.35, 6.0);
float hedgeMask = 1.0 - smoothstep(hedgeHalfW - pixelFootprintM, hedgeHalfW + pixelFootprintM, edgeDistM);
hedgeMask *= 1.0 - smoothstep(2400.0, 4600.0, camDist) * 0.45;

float grove = pvNoise(wxz * vec2(0.0037, 0.0051) + vec2(13.7, 5.2));
float clearing = smoothstep(0.40, 0.70, grove * 0.63 + sward * 0.28 + hedgeNoise * 0.09);
vec3 grass = mix(uWoodedHill, uMeadow, sward) * (0.74 + soilPatch + microSoil);
fieldCol = mix(fieldCol, grass, clearing * (0.65 - 0.24 * stubble));

fieldCol = mix(fieldCol, uHedgerow, hedgeMask * mix(0.36, 0.71, sward));
float afDx = max(0.0, abs(wxz.x) - 48.0);
float afDz = wxz.y < -775.0 ? -775.0 - wxz.y : (wxz.y > 165.0 ? wxz.y - 165.0 : 0.0);
float airfieldMask = 1.0 - smoothstep(0.0, 95.0, length(vec2(afDx, afDz)));
vec3 airfieldGrass = mix(uMeadow, uOchre, 0.48 + soilPatch * 3.0) * (0.92 + parcelTone + furrow);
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
fieldCol = mix(fieldCol, uValleyFloor * (1.0 + soilPatch + furrow + microSoil), valleyFloorMask * earthTier * (0.35 - stubble * 0.22));

float ridgeMask =
  smoothstep(18.0, 48.0, vWorldPos.y) *
  (1.0 - smoothstep(65.0, 96.0, vWorldPos.y)) *
  (1.0 - smoothstep(0.14, 0.24, slope));
fieldCol = mix(fieldCol, uSunlitRidge * (1.0 + soilPatch * 1.2 + microSoil), ridgeMask * 0.55);

float woodElev =
  smoothstep(24.0, 42.0, vWorldPos.y) * (1.0 - smoothstep(92.0, 130.0, vWorldPos.y));
float woodSlope = smoothstep(0.12, 0.28, slope);
fieldCol = mix(fieldCol, uWoodedHill * (1.0 + soilPatch * 1.4), woodElev * max(woodSlope, clearing) * 0.86);

float rockElev = smoothstep(42.0, 62.0, vWorldPos.y);
float rockSlope = smoothstep(0.22, 0.38, slope);
fieldCol = mix(fieldCol, uLimestone * (1.0 + microSoil * 1.5), rockElev * rockSlope * 0.72);

diffuseColor.rgb = mix(fieldCol, mix(grass, crop, pHash) * (1.0 + parcelTone + soilPatch + furrow),
                       outerFarm * (0.32 + sward * 0.34) * (1.0 - hedgeMask));`,
      )
      .replace(
        '#include <lights_fragment_begin>',
        THREE.ShaderChunk.lights_fragment_begin.replace(
          'directionalLightShadow.shadowIntensity,',
          'directionalLightShadow.shadowIntensity * valleyShadowFade(vDirectionalShadowCoord[ i ]),',
        ),
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
// The low winter sun puts the entire river-facing slope below the diffuse cutoff.
normal = normalize(mix(normal, viewMatrix[1].xyz, outerFarm * (0.54 + 0.24 * sward)));`,
      )
      .replace(
        '#include <fog_fragment>',
        `float vMistDist = length(cameraPosition - vWorldPos);
float vMistRamp = smoothstep(50.0, 220.0, vMistDist) * uMistCloseBase
                + smoothstep(320.0, 2200.0, vMistDist) * uMistFarRamp;
float vMist = exp(-max(0.0, vWorldPos.y - uMistBaseY) * uMistHeightFalloff)
            * vMistRamp * uMistStrength;
gl_FragColor.rgb = mix(gl_FragColor.rgb, uValleyMistColor, clamp(vMist, 0.0, uMistCap));
#include <fog_fragment>
#ifdef USE_FOG
  gl_FragColor.a = 1.0 - smoothstep(0.66, 1.0, fogFactor);
#endif`,
      );
  };

  applyGroundDetail(material, 'valley');
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = -9;
  mesh.name = 'po_valley_terrain';
  mesh.userData.mistUniform = mistStrength;
  mesh.receiveShadow = true;
  return mesh;
}

const [HORIZON_SUN_X, HORIZON_SUN_Y, HORIZON_SUN_Z] = getSunDirectionTuple();
const HORIZON_SUN_DIR = new THREE.Vector3(HORIZON_SUN_X, HORIZON_SUN_Y, HORIZON_SUN_Z).normalize();

export const SHARED_HORIZON_SUN_DIR = { value: HORIZON_SUN_DIR.clone() };

export function createItalianVillages(placements: WorldPropPlacements): void {
  const rand = seededRand(19441108);

  type VillageRole = 'church' | 'village_building' | 'house01';
  interface HouseSpec {
    x: number;
    z: number;
    ry: number;
    scale: number;
    role: VillageRole;
  }

  const houses: HouseSpec[] = [];
  const villages = [
    { cx: -165, cz: 2155, churchX: -184, churchZ: 2172, houses: 5, townBuildings: 2, spreadX: 112, spreadZ: 82 },
    { cx: 270, cz: 2745, churchX: 266, churchZ: 2721, houses: 5, townBuildings: 2, spreadX: 128, spreadZ: 92 },
    { cx: -210, cz: 940, churchX: -230, churchZ: 951, houses: 4, townBuildings: 2, spreadX: 94, spreadZ: 82 },
    { cx: -360, cz: 2660, churchX: -380, churchZ: 2641, houses: 4, townBuildings: 2, spreadX: 98, spreadZ: 80 },
  ];

  const isSpotClear = (hx: number, hz: number, minGap: number): boolean => {
    if (Math.abs(hx - WORLD_CONFIG.landmarks.piaveBridgePos.x) < 48 && hz > 2020 && hz < 2880) {
      return false;
    }
    if (Math.abs(hz - getPiaveCenterZ(hx)) < 172) return false;
    if (Math.hypot(hx + 120, hz - 2135) < 26) return false;
    if (distanceToSeedRoads(hx, hz) < 8 || Math.abs(hx - railXAtZ(hz)) < 32) return false;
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
      x: v.churchX,
      z: v.churchZ,
      ry: churchRy,
      scale: churchScale,
      role: v.cz > WORLD_CONFIG.landmarks.piaveBridgePos.z ? 'village_building' : 'church',
    });

    const totalRing = v.townBuildings + v.houses;
    for (let i = 0; i < totalRing; i += 1) {
      const isTown = i < v.townBuildings;
      for (let attempt = 0; attempt < 36; attempt += 1) {
        const angle = attempt < 8 ? (i / totalRing) * Math.PI * 2 + (rand() - 0.5) * 0.72 : rand() * Math.PI * 2;
        const dist = isTown ? 5.5 + rand() * 6.5 : 7.5 + Math.sqrt(rand()) * 8;
        const hx = v.cx + Math.cos(angle) * dist * (v.spreadX / 24);
        const hz = v.cz + Math.sin(angle) * dist * (v.spreadZ / 24);
        if (!isSpotClear(hx, hz, isTown ? 17.5 : 15.5)) continue;
        const scale = isTown ? 0.9 + rand() * 0.2 : 0.88 + rand() * 0.28;
        houses.push({
          x: hx,
          z: hz,
          ry: (Math.floor(rand() * 4) * Math.PI) / 2 + (rand() - 0.5) * 0.3,
          scale,
          role: 'house01',
        });
        break;
      }
    }
  }

  for (const h of houses) {
    const radius = h.role === 'house01' ? 4.5 * h.scale : 5.2 * h.scale;
    placements[h.role].push({
      pos: { x: h.x, y: sampleGroundedY(h.x, h.z, radius, 0.18), z: h.z },
      rotY: h.ry,
      scale: h.scale,
    });
  }
}

interface RoadPathSpec {
  readonly halfWidth: number;
  readonly centerHex: number;
  readonly shoulderHex: number;
  readonly isStrip?: boolean;
  readonly seedPoints?: ReadonlyArray<readonly [number, number]>;
  readonly points: ReadonlyArray<readonly [number, number]>;
}

const DIRT_PRIMARY_CENTER = 0x8a6e4e;
const DIRT_PRIMARY_SHOULDER = 0xae9470;
const DIRT_SECONDARY_CENTER = 0x866b4c;
const DIRT_SECONDARY_SHOULDER = 0xa08a66;

export const ROGGIA_WEST = [-460, convoyZAtX(-460)] as const;
export const ROGGIA_EAST = [-262, convoyZAtX(-262)] as const;
const villageSlope = (-165 + 215) / (2155 - 1740);
const villageTurn = [-165 - (2155 - 2134) * villageSlope - 6.8 * Math.hypot(1, villageSlope), 2134] as const;
const farmRoad = [
  [-84, -600], [-105, -280], [-115, 165], [-115, 360], [-255, 620], [-340, 710], [-390, 1240],
] as const;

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
      ...farmRoad,
      [-360, 1610],
      [-311, 1710],
      [-304, 1760],
      [-268, 1818],
      [-264, 1840],
      [-277, 1880],
      [-277, 1910],
      [-240, 1980],
      [-240, ROGGIA_EAST[1] - 6.8],
    ],
    seedPoints: [...farmRoad, [-355, 1690], [-455, 2020], [-165, 2155]],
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
      ROGGIA_EAST,
      [-216, ROGGIA_EAST[1]],
      villageTurn,
    ],
    seedPoints: [],
  },
  {
    halfWidth: 6.8,
    centerHex: DIRT_PRIMARY_CENTER,
    shoulderHex: DIRT_PRIMARY_SHOULDER,
    seedPoints: [[-165, 2155], [-440, 2110], [-780, 2065], [-1160, 1980]],
    points: [
      ROGGIA_WEST,
      [-490, ROGGIA_WEST[1]],
      [-546, 2096],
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
    centerHex: 0xc3a475,
    shoulderHex: 0x967547,
    isStrip: true,
    points: [
      [585 + Math.sin(-0.22) * -160, 3015 + Math.cos(-0.22) * -160],
      [585 + Math.sin(-0.22) * 160, 3015 + Math.cos(-0.22) * 160],
    ],
  },
];

// Keep the original rejection sequence for seeded scenery outside the rerouted roads.
export function distanceToSeedRoads(x: number, z: number): number {
  return distanceToDirtRoads(x, z, true);
}

export function distanceToDirtRoads(x: number, z: number, seeded = false): number {
  let best = !seeded && x >= ROGGIA_WEST[0] && x <= ROGGIA_EAST[0]
    ? Math.abs(z - convoyZAtX(x)) - 9 : Infinity;
  for (const road of VENETO_ROAD_PATHS) {
    const pts = seeded ? road.seedPoints ?? road.points : road.points;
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

export function convoyZAtX(x: number): number {
  const { spawn, fleeDir } = TRUCKS_CONFIG;
  return spawn.z + (x - spawn.x) * fleeDir.z / fleeDir.x;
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
      // Cut the last row along the receiving shoulder and match the full width of each earthwork.
      const abutment = i === 0 && (pts[0] === ROGGIA_WEST || pts[0] === ROGGIA_EAST);
      const junction = i === dense.length - 1 && pts.at(-1) === villageTurn;
      const hw = abutment ? 9 : halfWidthAt(dense[i]!.frac, i);
      const nx = junction ? hw * villageSlope : (-dz / len) * hw;
      const nz = junction ? hw : (dx / len) * hw;
      const p = dense[i]!;
      const rowX: number[] = [];
      const rowZ: number[] = [];
      const rowY: number[] = [];
      for (const u of uOffsets) {
        const vx = p.x + nx * u;
        const vz = p.z + nz * u;
        rowX.push(vx);
        rowZ.push(vz);
        // Keep the crossing tracks flush with the convoy without lowering nearby farmyards.
        const crossing = vx > -515 && vx < 0 && Math.abs(vz - convoyZAtX(vx)) < 22;
        const bank = vx > -650 && vx < -230 && vz > (vx < -285 ? 1600 : 1750) && vz < 2140;
        if (crossing) rowY.push(samplePoValleyVisualY(vx, vz) + (abutment ? 0.015 : 0.02));
        else if (bank) rowY.push(samplePoValleyVisualY(vx, vz, true) + 0.08);
        else rowY.push(sampleRoadY(vx, vz));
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
        const amp = Math.min(5.0, dist * 0.055) * (0.75 + rand() * 0.45);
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

      // Start perpendicular to the shoulder so neither driveway cuts across the road.
      if (ySpec.x === -455 && ySpec.z === 2020) {
        sampled[0] = [-473, ROGGIA_WEST[1] - 6.8];
        sampled[1] = [-473, 2068];
      } else if (ySpec.x === -355 && ySpec.z === 1690) {
        sampled[0] = [nearest.x + 6.8 * dx / dist, nearest.z + 6.8 * dz / dist];
        sampled[1] = [nearest.x + 9 * dx / dist, nearest.z + 9 * dz / dist];
      }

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
