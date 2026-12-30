import { paintVegetation, plantTile, plantUV } from './vegetation.ts';
import { SUFFOLK_CONFIG } from '../mission/suffolkConfig.ts';
import { SimplexNoise } from 'three/examples/jsm/math/SimplexNoise.js';
import { preparePiaveBatch } from './piaveStatic.ts';
import { groundDetailMap } from './groundDetail.ts';
import { landscapeBatch } from './landscape.ts';
import * as THREE from 'three';
import { applyRunwayPaint, type MarkingRect } from './runwayPaint.ts';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { retireFallbackObject, type AssetLoader, type InstancedAssetTransform } from '../render/assetLoader.ts';
import { createFlagpolesGroup, createSentaAPuaPlaque } from './airfieldFlags.ts';
import {
  SUFFOLK_LAYOUT, shoreX, sampleSuffolkHeight, suffolkRangeEdge, suffolkFarmhouses, suffolkFarmDistance,
} from './theatreHeights.ts';
import { applyValleyMist, applyValleyMistToObject } from './valleyMist.ts';

const SUFFOLK_TERRAIN_SIZE = 7200;
const SUFFOLK_TERRAIN_SEGMENTS = 320;
const SUFFOLK_TERRAIN_STEP = SUFFOLK_TERRAIN_SIZE / SUFFOLK_TERRAIN_SEGMENTS;
const SUFFOLK_TERRAIN_Z_OFFSET = 2300;
const SUFFOLK_TERRAIN_HALF = SUFFOLK_TERRAIN_SIZE * 0.5;
const SUFFOLK_COAST_COLUMNS = 182; // X 495, beyond the easternmost beach.
const SUFFOLK_FAR_ROWS = 84;
const SUFFOLK_FAR_STEP = 120;
const SUFFOLK_HALF_LENGTH = SUFFOLK_TERRAIN_HALF + SUFFOLK_FAR_ROWS * SUFFOLK_FAR_STEP;
const SUFFOLK_INLAND_COLUMNS = 30;
const SUFFOLK_INLAND_STEP = 300;

export type NavRingState = 'active' | 'passed' | 'upcoming';

export interface SuffolkEcologicalCounts {
  westPineBarrens: number;
  northRangeWoods: number;
  coastalScrub: number;
  totalTrees: number;
  coastalFarmhouses: number;
  gunneryPanels: number;
  navRings: number;
}

export interface SuffolkWorld {
  readonly group: THREE.Group;
  readonly sceneryBatches: ReturnType<typeof preparePiaveBatch>[];
  readonly terrainMesh: THREE.Mesh;
  readonly oceanMesh: THREE.Mesh;
  readonly runwayMesh: THREE.Mesh;
  readonly bullseyeMesh: THREE.Mesh;
  readonly ecologicalCounts: SuffolkEcologicalCounts;
  setRingState(id: string, state: NavRingState): boolean;
  getRingState(id: string): NavRingState | null;
  resetRings(): void;
  setGunneryTargetDestroyed(id: string, destroyed?: boolean): boolean;
  isGunneryTargetDestroyed(id: string): boolean;
  resetGunneryTargets(): void;
  triggerBullseyeDust(x?: number, z?: number): void;
  update(dtSec: number, simTimeSec: number): void;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function terrainGridX(ix: number): number {
  return -SUFFOLK_TERRAIN_HALF + ix * (ix < 0 ? SUFFOLK_INLAND_STEP : SUFFOLK_TERRAIN_STEP);
}

function terrainGridZ(iz: number): number {
  const core = THREE.MathUtils.clamp(iz, 0, SUFFOLK_TERRAIN_SEGMENTS);
  return SUFFOLK_TERRAIN_Z_OFFSET - SUFFOLK_TERRAIN_HALF
    + core * SUFFOLK_TERRAIN_STEP + (iz - core) * SUFFOLK_FAR_STEP;
}

function gridVertexY(ix: number, iz: number): number {
  return sampleSuffolkHeight(terrainGridX(ix), terrainGridZ(iz));
}

export function sampleSuffolkVisualY(x: number, z: number): number {
  const dx = x + SUFFOLK_TERRAIN_HALF;
  const fx = dx / (dx < 0 ? SUFFOLK_INLAND_STEP : SUFFOLK_TERRAIN_STEP);
  const dz = z - terrainGridZ(0);
  const core = THREE.MathUtils.clamp(dz, 0, SUFFOLK_TERRAIN_SIZE);
  const fz = core / SUFFOLK_TERRAIN_STEP + (dz - core) / SUFFOLK_FAR_STEP;
  const lastRow = SUFFOLK_TERRAIN_SEGMENTS + SUFFOLK_FAR_ROWS;
  if (fx < -SUFFOLK_INLAND_COLUMNS || fx > SUFFOLK_COAST_COLUMNS || fz < -SUFFOLK_FAR_ROWS || fz > lastRow) {
    return sampleSuffolkHeight(x, z);
  }
  const ix = Math.min(Math.floor(fx), SUFFOLK_COAST_COLUMNS - 1);
  const iz = Math.min(Math.floor(fz), lastRow - 1);
  const u = fx - ix;
  const v = fz - iz;

  const hA = gridVertexY(ix, iz);
  const hB = gridVertexY(ix, iz + 1);
  const hC = gridVertexY(ix + 1, iz + 1);
  const hD = gridVertexY(ix + 1, iz);

  if (u + v <= 1) {
    return hA + u * (hD - hA) + v * (hB - hA);
  }
  return hC + (1 - u) * (hB - hC) + (1 - v) * (hD - hC);
}

function sampleSlopedFoundationY(
  x: number,
  z: number,
  halfW: number,
  halfD: number,
): number {
  const minCorner = Math.min(
    sampleSuffolkVisualY(x, z),
    sampleSuffolkVisualY(x - halfW, z - halfD),
    sampleSuffolkVisualY(x + halfW, z - halfD),
    sampleSuffolkVisualY(x - halfW, z + halfD),
    sampleSuffolkVisualY(x + halfW, z + halfD),
  );
  return minCorner - 0.08;
}

function colorGeo(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const out = geo.index ? geo.toNonIndexed() : geo.clone();
  geo.dispose();
  out.deleteAttribute('uv');
  if (!out.attributes.normal) {
    out.computeVertexNormals();
  }
  const count = out.attributes.position!.count;
  const c = new THREE.Color(hex);
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  out.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return out;
}

function pushColoredBox(
  target: THREE.BufferGeometry[],
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  hex: number,
  ry = 0,
): void {
  const box = new THREE.BoxGeometry(w, h, d);
  if (ry !== 0) box.rotateY(ry);
  box.translate(x, y, z);
  target.push(colorGeo(box, hex));
}

const woodlandOrigin = new THREE.Vector2(-768, 384);
const woodlandStep = 2;
const meadow = new SimplexNoise({ random: seededRand(1944) });

function pineCover(x: number, z: number, y: number): number {
  const canopy = meadow.noise(x / 590, z / 590)
    + 0.53 * meadow.noise(z / 246, x / 246)
    + 0.22 * meadow.noise(x / 105, z / 105);
  return THREE.MathUtils.smoothstep(canopy + Math.min(y / 48, 0.46), -0.57, 0.82);
}

function createSuffolkTerrain(woodland: THREE.DataTexture): THREE.Mesh {
  const columns = SUFFOLK_COAST_COLUMNS + SUFFOLK_INLAND_COLUMNS;
  const rows = SUFFOLK_TERRAIN_SEGMENTS + 2 * SUFFOLK_FAR_ROWS;
  const geo = new THREE.PlaneGeometry(1, 1, columns, rows);
  const pos = geo.attributes.position!;
  const colors = new Float32Array(pos.count * 3);
  const cSand = new THREE.Color(0xe5c898);
  const cBeach = new THREE.Color(0xffe6b9);
  const cStraw = new THREE.Color(0xc7aa60);
  const terrainMix = geo.getAttribute('uv');
  const rowZ = SUFFOLK_CONFIG.gunneryTargets[0]!.z;
  const cScrub = new THREE.Color(0x67944c);
  const cPineFloor = new THREE.Color(0x294729);
  const cSeabed = new THREE.Color(0xe3cc9c);
  const cMeadow = new THREE.Color(0x96a64e);
  const cHeather = new THREE.Color(0x536e32);
  const cOchre = new THREE.Color(0xb28e55);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i += 1) {
    const x = terrainGridX(i % (columns + 1) - SUFFOLK_INLAND_COLUMNS);
    const z = terrainGridZ(Math.floor(i / (columns + 1)) - SUFFOLK_FAR_ROWS);
    pos.setX(i, x);
    pos.setZ(i, z);
    const y = sampleSuffolkHeight(x, z);
    pos.setY(i, y);

    const inland = shoreX(z) - x;
    const edge = suffolkRangeEdge(x, z);
    const straw = 0.5 + 0.32 * meadow.noise(x / 320 + 17, z / 320)
      + 0.18 * meadow.noise(z / 130, x / 130 + y / 30);
    const distant = THREE.MathUtils.smoothstep(Math.max(Math.abs(z - SUFFOLK_TERRAIN_Z_OFFSET) - 2550, -x), 480, 1950);
    const dry = THREE.MathUtils.lerp(straw, 0.42, distant);
    const cover = THREE.MathUtils.lerp(pineCover(x, z, y), 0.63 + 0.13 * meadow.noise(x / 1550, z / 1550), distant);
    const apron = Math.hypot(x / 232, (z + 260) / 760);
    tmp.copy(cScrub).lerp(cMeadow, dry).lerp(cStraw, dry * dry * 0.68);
    tmp.lerp(cHeather, cover).lerp(cPineFloor, cover * cover * 0.94);
    tmp.lerp(cStraw, (1 - THREE.MathUtils.smoothstep(apron, 0.72, 1.22)) * (0.46 + dry * 0.36));

    const farmDistance = suffolkFarmDistance(x, z);
    tmp.lerp(cStraw, 0.86 * (1 - THREE.MathUtils.smoothstep(farmDistance, 26, 66 + dry * 33)));

    if (edge < 56) {
      tmp.lerp(cStraw, 1 - THREE.MathUtils.smoothstep(edge, 0, 56));
      tmp.lerp(cOchre, THREE.MathUtils.smoothstep(y, 0, 6) * (1 - THREE.MathUtils.smoothstep(edge, 0, 28)));
      tmp.lerp(cSand, (1 - THREE.MathUtils.smoothstep(edge, -62, 4)) * (0.68 + dry * 0.32));
    }
    tmp.lerp(cStraw, 1 - THREE.MathUtils.smoothstep(inland, 52, 94 + dry * 48));
    tmp.lerp(cSand, 1 - THREE.MathUtils.smoothstep(inland, 26, 54 + dry * 33));
    tmp.lerp(cBeach, 1 - THREE.MathUtils.smoothstep(inland, 5, 37));
    tmp.lerp(cSeabed, 1 - THREE.MathUtils.smoothstep(inland, -18, 0));
    const soil = 1 - THREE.MathUtils.smoothstep(Math.min(edge, inland - 76), -36, 6);
    const forest = cover * THREE.MathUtils.smoothstep(farmDistance, 42, 105)
      * THREE.MathUtils.smoothstep(apron, 0.78, 1.25);
    terrainMix.setXY(i, forest, soil);
    tmp.toArray(colors, i * 3);
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
  });
  mat.map = groundDetailMap(seededRand(194408));
  applyValleyMist(mat);
  const compile = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey();
  mat.addEventListener('dispose', () => woodland.dispose());
  mat.customProgramCacheKey = () => key + '|suffolk-ground-v3';
  mat.onBeforeCompile = (shader, renderer) => {
    compile.call(mat, shader, renderer);
    shader.uniforms.uWoodland = { value: woodland };
    shader.uniforms.uWoodlandOrigin = { value: woodlandOrigin };
    shader.uniforms.uTargetRow = { value: rowZ };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTargetRow; uniform sampler2D uWoodland; uniform vec2 uWoodlandOrigin;')
      .replace('#include <map_fragment>', '')
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        vec2 ground = vMistWorldPos.xz;
        float reach = length(cameraPosition - vMistWorldPos);
        vec4 field = texture2D(map, mat2(0.8, 0.6, -0.6, 0.8) * ground / 147.0) - 0.5;
        vec4 grain = texture2D(map, (ground + field.aa * 1.6) / 32.0) - 0.5;
        float soil = vMapUv.y;
        float needles = vMapUv.x * (1.0 - soil);
        float fine = mix(mix(grain.r, grain.b, needles), grain.g, soil);
        float wear = field.a + grain.a * 0.54;
        float closeUp = 1.0 - smoothstep(85.0, 430.0, reach);
        float patches = 1.0 - smoothstep(320.0, 960.0, reach);
        float across = abs(ground.x);
        float along = ground.y - uTargetRow;
        float strip = max(across - 97.0, abs(along - 49.0) - 40.0);
        float gravel = 1.0 - smoothstep(-6.0, 6.0, strip + wear * 19.0);
        float shoulder = 1.0 - smoothstep(1.0, 17.0, abs(across - 107.0 + field.a * 15.0));
        shoulder *= 1.0 - smoothstep(240.0, 355.0, abs(along - 90.0));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.39, 0.38, 0.32), gravel * 0.84);
        diffuseColor.rgb *= 1.0 - shoulder * clamp(0.12 + wear * 0.41, 0.0, 0.26);
        vec3 tint = mix(vec3(0.68, 0.42, 0.14), vec3(0.26, 0.32, 0.39), soil);
        tint += needles * vec3(0.35, 0.06, -0.08);
        vec2 groveUv = (ground - uWoodlandOrigin + 6.0 * grain.ra + 8.0 * field.ba)
          / (vec2(textureSize(uWoodland, 0)) * ${woodlandStep.toFixed(1)});
        float grove = texture2D(uWoodland, groveUv).r;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.013, 0.034, 0.008), smoothstep(0.46, 0.72, grove));
        diffuseColor.rgb *= 1.0 + patches * wear * tint
          + closeUp * (fine * 0.86 + field.r * 0.27 + grain.a * 0.28);
      `);
  };

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'suffolk_coastal_terrain';
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}

function createAtlanticOcean(): { mesh: THREE.Mesh; uTime: { value: number } } {
  const width = 12600;
  const length = 2 * SUFFOLK_HALF_LENGTH;
  const geo = new THREE.PlaneGeometry(width, length, 1, Math.ceil(length / 7));
  geo.rotateX(-Math.PI / 2);
  geo.translate(width * 0.5, 0.02, SUFFOLK_TERRAIN_Z_OFFSET);
  const pos = geo.attributes.position!;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    // Coarse terrain chords can cut inland across a bend in the surf.
    const overlap = Math.abs(z - SUFFOLK_TERRAIN_Z_OFFSET) > SUFFOLK_TERRAIN_HALF ? 136 : 40;
    pos.setX(i, pos.getX(i) + shoreX(z) - overlap);
    geo.attributes.uv!.setX(i, (i % 2) * width - overlap);
  }
  geo.computeVertexNormals();

  const uTime = { value: 0 };
  const mat = new THREE.ShaderMaterial({
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uTime,
      uShallowColor: { value: new THREE.Color(0x48c5be) },
      uDeepColor: { value: new THREE.Color(0x07548b) },
      uSurfColor: { value: new THREE.Color(0xf5f6f2) },
    },
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec3 vWorldPos;
      varying float vDepth;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vDepth = uv.x;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uShallowColor;
      uniform vec3 uDeepColor;
      uniform vec3 uSurfColor;
      #include <fog_pars_fragment>
      varying vec3 vWorldPos;
      varying float vDepth;

      void main() {
        float z = vWorldPos.z;
        float d = vDepth;
        float swell = sin(z * 0.12 + uTime) + 0.55 * sin(z * 0.31 - uTime * 1.7);
        float bar = sin(z * 0.016 + sin(z * 0.041)) + 0.45 * cos(z * 0.029 + d * 0.054);
        float shoal = d + 24.0 * bar + 6.0 * swell + 12.0 * sin(z * 0.047 + d * 0.035);
        vec3 water = mix(uShallowColor, vec3(0.002,0.337,0.397), smoothstep(0.0, 62.0, shoal));
        water = mix(water, uDeepColor, smoothstep(46.0, 209.0, shoal));
        float ripple = sin(z * 1.7 + d * 0.41 + swell * 2.0 + uTime * 1.8)
                     * cos(d * 0.75 + z * 0.23 + sin(z * 0.41) - uTime);
        ripple *= 1.0 - smoothstep(0.8, 3.0, fwidth(d) + fwidth(z));
        float crest = d + swell * 2.5 + ripple * 1.25;
        float wash = (1.0 - smoothstep(0.5, 6.0, abs(crest - 3.0)))
                   * smoothstep(-1.3, 0.2, swell + ripple);
        float breaker = 1.0 - smoothstep(0.6, 5.3, abs(crest - 17.0 + 4.0 * sin(z * 0.04 + uTime)));
        float outer = 1.0 - smoothstep(0.45, 4.5, abs(crest - 36.0 + 6.0 * sin(z * 0.06 + uTime * 0.75)));
        float sandbar = (1.0 - smoothstep(0.5, 6.5, abs(crest - 69.0 + bar * 13.0)))
                   * smoothstep(0.32, 1.14, bar + ripple * 0.5);
        float foam = max(max(wash, sandbar), max(breaker * smoothstep(-0.7, 0.4, sin(z * 0.093) + ripple),
                                   outer * smoothstep(0.0, 0.86, sin(z * 0.07 + 2.0) + ripple)));
        water += vec3(0.1, 0.17, 0.18) * smoothstep(0.78, 1.0, ripple) * (1.0 - smoothstep(200.0, 720.0, d));
        water = mix(water, uSurfColor, foam * 0.92);

        gl_FragColor = vec4(water, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'suffolk_atlantic_ocean';
  mesh.receiveShadow = true;
  return { mesh, uTime };
}

function suffolkConcrete(pixels: Uint8Array, cols: number, rows: number): void {
  const random = seededRand(19440905);
  const { width, startZ, endZ } = SUFFOLK_LAYOUT.runway;
  const slabWidth = cols / 8;
  const slabLength = Math.round(rows * 10 / (endZ - startZ));
  for (let top = 0; top < rows; top += slabLength) {
    for (let left = 0; left < cols; left += slabWidth) {
      const tone = 130 + (random() - 0.5) * 24;
      const corner = random() * 0.9;
      const flip = random() < 0.5;
      for (let j = 0; j < slabLength && top + j < rows; j++) {
        const row = top + j;
        const wear = 17 + 12 * meadow.noise(row / 110, left);
        for (let i = 0; i < slabWidth; i++) {
          const x = ((left + i + 0.5) / cols - 0.5) * width;
          const track = Math.max(0, 1 - Math.abs(Math.abs(x) - 2.4) / 0.85);
          const facet = (flip ? i : slabWidth - i) / slabWidth + j / slabLength < corner ? 6 : 0;
          const joint = i === 0 ? 14 : j === 0 ? 9 : 0;
          pixels[(row * cols + left + i) * 2 + 1] = Math.round(tone + facet - joint - wear * track);
        }
      }
    }
  }
  pixels[1] = 128; // Apron UVs share the unpainted corner.
}

function createSuffolkRunway(): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  const concrete = 0x9aa0a6;
  const concreteApron = 0x8d9399;
  const marking = 0xf5f6f2;

  const pushFlatQuad = (
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    y: number,
    hex: number,
  ) => {
    const geo = new THREE.PlaneGeometry(x1 - x0, z1 - z0, 1, 1);
    geo.rotateX(-Math.PI / 2);
    geo.translate((x0 + x1) * 0.5, y, (z0 + z1) * 0.5);
    parts.push(colorGeo(geo, hex));
  };

  const { centerX, width, startZ, endZ, y } = SUFFOLK_LAYOUT.runway;
  pushFlatQuad(centerX - width / 2, centerX + width / 2, startZ, endZ, y, concrete);
  // Secondary crosswind training strip & west hangar apron.
  pushFlatQuad(-148, -20, -530, -270, 0.07, concreteApron);
  pushFlatQuad(-124, -38, -270, -68, 0.07, concreteApron);
  pushFlatQuad(-38, -20, -270, -140, 0.07, concreteApron);
  for (const z of [-224, -160, -96]) {
    pushFlatQuad(-80, -45, z, z + 0.55, 0.1, 0xe7bd5d);
    for (const side of [-1, 1]) {
      pushFlatQuad(-81, -61, z + side * 16, z + side * 16 + 0.55, 0.1, marking);
    }
  }
  pushFlatQuad(-45, -44.4, -270, -96, 0.1, 0xe7bd5d);

  for (const z of [-480, -412, -344]) {
    pushFlatQuad(-98, -42, z - 0.3, z + 0.3, 0.1, 0xe7bd5d);
    for (const side of [-1, 1]) {
      pushFlatQuad(-96, -79, z + side * 11, z + side * 11 + 0.45, 0.1, marking);
    }
  }
  pushFlatQuad(-42, -41.4, -497, -302, 0.1, 0xe7bd5d);

  const markings: MarkingRect[] = [];
  for (const tz of [-700, 240]) {
    for (let k = -3; k <= 3; k += 1) {
      if (k === 0) continue;
      const kx = k * 4.8;
      markings.push({ x: kx, z: tz, w: 2.2, l: 24 });
    }
  }
  // Runway centerline dashes.
  for (let z = -660; z <= 200; z += 44) {
    markings.push({ x: 0, z: z + 10, w: 1.4, l: 20 });
  }
  for (const x of [-18.1, 18.1]) markings.push({ x, z: -230, w: 1, l: 968 });

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error('Failed to merge Suffolk runway geometry');
  }
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  // Only the first quad is the runway. Apron UVs stay on an unpainted corner.
  const pos = merged.getAttribute('position');
  const uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
  for (let i = 0; i < 6; i++) {
    uv.setXY(i, (pos.getX(i) - centerX) / width + 0.5, (endZ - pos.getZ(i)) / (endZ - startZ));
  }
  merged.setAttribute('uv', uv);
  applyRunwayPaint(mat, marking, width, startZ, endZ, markings, suffolkConcrete);
  applyValleyMist(mat);

  const mesh = new THREE.Mesh(merged, mat);
  mesh.name = 'suffolk_usaaf_runway';
  mesh.receiveShadow = true;
  return mesh;
}

export function createCheckeredBullseyeTexture(): THREE.Texture {
  const size = 512;
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const cx = size * 0.5;
      const cy = size * 0.5;
      const maxR = size * 0.5;
      const { bullseyeOuterRadius, bullseyeQualifyRadius } = SUFFOLK_CONFIG;
      ctx.clearRect(0, 0, size, size);

      const rings = [8, 18, 28, bullseyeOuterRadius];
      const pixelsPerMeter = maxR / bullseyeOuterRadius;
      const sectors = 16;

      for (let rIdx = rings.length - 1; rIdx >= 1; rIdx -= 1) {
        const rOuter = rings[rIdx]! * pixelsPerMeter;
        const rInner = rings[rIdx - 1]! * pixelsPerMeter;
        for (let s = 0; s < sectors; s += 1) {
          const a0 = (s / sectors) * Math.PI * 2;
          const a1 = ((s + 1) / sectors) * Math.PI * 2;
          ctx.beginPath();
          ctx.arc(cx, cy, rOuter, a0, a1);
          ctx.arc(cx, cy, rInner, a1, a0, true);
          ctx.closePath();
          ctx.fillStyle = (s + rIdx) % 2 === 0 ? '#C94A38' : '#F5F6F2';
          ctx.fill();
        }
      }

      ctx.beginPath();
      ctx.arc(cx, cy, rings[0]! * pixelsPerMeter, 0, Math.PI * 2);
      ctx.fillStyle = '#C94A38';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx, cy, bullseyeQualifyRadius * pixelsPerMeter, 0, Math.PI * 2);
      ctx.strokeStyle = '#30251E';
      ctx.lineWidth = 1.6 * pixelsPerMeter;
      ctx.stroke();

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      return tex;
    }
  }

  const data = new Uint8Array([201, 74, 56, 255, 245, 246, 242, 255, 245, 246, 242, 255, 201, 74, 56, 255]);
  const tex = new THREE.DataTexture(data, 2, 2, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createGunneryPanelTexture(): THREE.Texture {
  const size = 256;
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#30251E';
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#FFF0CF';
      ctx.fillRect(26, 34, size - 52, size - 68);
      ctx.beginPath();
      ctx.ellipse(size / 2, size / 2, 48, 72, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#BC3026';
      ctx.fill();
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      return tex;
    }
  }
  const data = new Uint8Array([232, 223, 200, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBombingBullseye(): { group: THREE.Group; discMesh: THREE.Mesh } {
  const group = new THREE.Group();
  group.name = 'suffolk_bombing_bullseye';
  const { x, z, outerRadius } = SUFFOLK_LAYOUT.bombBullseye;
  const groundY = sampleSuffolkVisualY(x, z);

  const discGeo = new THREE.CircleGeometry(outerRadius, 32);
  discGeo.rotateX(-Math.PI / 2);
  discGeo.computeVertexNormals();
  const discMat = new THREE.MeshStandardMaterial({
    map: createCheckeredBullseyeTexture(),
    roughness: 0.9,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  applyValleyMist(discMat);
  const discMesh = new THREE.Mesh(discGeo, discMat);
  discMesh.name = 'suffolk_bullseye_disc';
  discMesh.position.set(x, groundY + 0.1, z);
  discMesh.receiveShadow = true;
  group.add(discMesh);

  const bermGeo = new THREE.TorusGeometry(outerRadius + 0.6, 0.75, 6, 32);
  bermGeo.rotateX(Math.PI / 2);
  bermGeo.scale(1, 0.55, 1);
  const bermMat = new THREE.MeshStandardMaterial({
    color: 0xc9b487,
    roughness: 0.95,
    metalness: 0.0,
    flatShading: true,
  });
  applyValleyMist(bermMat);
  const bermMesh = new THREE.Mesh(bermGeo, bermMat);
  bermMesh.name = 'suffolk_bullseye_berm';
  bermMesh.position.set(x, groundY + 0.16, z);
  bermMesh.receiveShadow = true;
  group.add(bermMesh);

  return { group, discMesh };
}

export function barrensPine() {
  const trunkGeo = new THREE.CylinderGeometry(0.24, 0.38, 2.9, 5);
  trunkGeo.translate(0, 1.45, 0);
  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0x624933,
    roughness: 0.94,
    metalness: 0.0,
    flatShading: true,
  });
  applyValleyMist(trunkMat);

  const tier1 = new THREE.ConeGeometry(2.6, 4.8, 6);
  tier1.translate(0, 4.6, 0);
  const tier2 = new THREE.ConeGeometry(1.9, 4.0, 6);
  tier2.translate(0.19, 6.9, -0.13);
  const tier3 = new THREE.ConeGeometry(1.2, 3.2, 6);
  tier3.translate(-0.1, 8.9, 0.16);
  const crownGeo = mergeGeometries([tier1, tier2, tier3], false);
  tier1.dispose();
  tier2.dispose();
  tier3.dispose();
  if (!crownGeo) throw new Error('Failed to merge Suffolk pine crown geometry');
  const crownMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.0,
    flatShading: true,
  });
  applyValleyMist(crownMat);

  plantTile(trunkGeo, 0);
  plantTile(crownGeo, 1);
  paintVegetation(trunkMat);
  paintVegetation(crownMat);
  return { trunkGeo, trunkMat, crownGeo, crownMat };
}

function createSuffolkPineBarrens(): {
  group: THREE.Group;
  counts: { westPineBarrens: number; northRangeWoods: number; coastalScrub: number; totalTrees: number };
} {
  const rand = seededRand(19440812);
  const transforms: Array<{ x: number; y: number; z: number; scale: number; rotY: number; shade: number }> = [];
  let westPineBarrens = 0;
  let northRangeWoods = 0;
  let coastalScrub = 0;

  for (let attempt = 0; attempt < 11000 && transforms.length < 1460; attempt++) {
    const roll = rand();
    const zone = roll < 0.26 ? 'west' : roll < 0.41 ? 'coast' : 'north';
    const z = zone === 'north' ? 2230 + rand() * 4350
      : zone === 'coast' ? 3960 + rand() * 1850 : -750 + rand() * 3150;
    const x = zone === 'west' ? -990 + rand() * 820
      : zone === 'coast' ? 76 + rand() * 236
      : rand() < 0.38 ? 125 + rand() * 192 : -680 + rand() * 570;
    if (z < 3920 && x > -460) continue;
    if (x > shoreX(z) - 78 || suffolkRangeEdge(x, z) < 21) continue;
    if (z > 3650 && Math.abs(x) < 110 + 55 * (1 + Math.sin(z * 0.008 + x * 0.005))) continue;
    if (suffolkFarmDistance(x, z) < 105) continue;
    const y = sampleSuffolkVisualY(x, z);
    if (y < 0.05 || rand() > 0.06 + 0.94 * pineCover(x, z, y) ** 2) continue;

    transforms.push({
      x,
      y: y - 0.25,
      z,
      scale: zone === 'coast' ? 0.78 + rand() * 0.55 : 1 + rand() * 0.68,
      rotY: rand() * Math.PI * 2,
      shade: rand(),
    });
    if (zone === 'west') westPineBarrens += 1;
    else if (zone === 'coast') coastalScrub += 1;
    else northRangeWoods += 1;
  }

  const group = new THREE.Group();
  group.name = 'suffolk_pine_barrens';

  const { trunkGeo, trunkMat, crownGeo, crownMat } = barrensPine();
  const count = transforms.length;
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
  trunks.name = 'suffolk_pine_trunks';
  trunks.castShadow = true;
  trunks.receiveShadow = true;
  trunks.frustumCulled = false;

  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, count);
  crowns.name = 'suffolk_pine_crowns';
  crowns.castShadow = true;
  crowns.receiveShadow = true;
  crowns.frustumCulled = false;

  const colors = [new THREE.Color(0x416638), new THREE.Color(0x63833c), new THREE.Color(0x274324)];
  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i += 1) {
    const t = transforms[i]!;
    dummy.position.set(t.x, t.y, t.z);
    dummy.rotation.set(0, t.rotY, 0);
    dummy.scale.set(t.scale * 1.35, t.scale * (0.9 + t.shade * 0.25), t.scale * 1.35);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
    crowns.setMatrixAt(i, dummy.matrix);
    crowns.setColorAt(i, colors[i % colors.length]!);
  }
  trunks.instanceMatrix.needsUpdate = true;
  crowns.instanceMatrix.needsUpdate = true;
  if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;

  group.add(trunks, crowns);
  return {
    group,
    counts: {
      westPineBarrens,
      northRangeWoods,
      coastalScrub,
      totalTrees: count,
    },
  };
}

export function hayStook() {
  const sheaf = new THREE.CylinderGeometry(0.35, 1.65, 3.6, 7).toNonIndexed();
  const uv = sheaf.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    const s = i < 42 ? Math.round(uv.getX(i) * 7) - Math.floor(i / 6) : 0.5;
    uv.setXY(i, ...plantUV(i < 42 ? 5 : 4, s, 1 - uv.getY(i)));
  }
  sheaf.translate(0, 1.25, 0);
  const straw = new THREE.MeshStandardMaterial({ color: 0xc7994f, flatShading: true });
  applyValleyMist(straw);
  paintVegetation(straw);
  return { sheaf, straw };
}

function createHayStooks(): THREE.InstancedMesh {
  const { sheaf, straw } = hayStook();
  const stooks = new THREE.InstancedMesh(sheaf, straw, suffolkFarmhouses.length * 7);
  stooks.name = 'suffolk_hay_stooks';
  stooks.receiveShadow = true;
  const dummy = new THREE.Object3D();
  const rand = seededRand(1944);
  let index = 0;
  for (const [fx, fz, yaw] of suffolkFarmhouses) {
    for (let i = -3; i <= 3; i++) {
      const along = i * 7 + rand() * 2;
      const across = 19 + 0.015 * along * along;
      const x = fx + across * Math.cos(yaw) - along * Math.sin(yaw);
      const z = fz + across * Math.sin(yaw) + along * Math.cos(yaw);
      dummy.position.set(x, sampleSuffolkVisualY(x, z), z);
      dummy.rotation.y = rand() * Math.PI;
      dummy.scale.setScalar(0.78 + rand() * 0.32);
      dummy.updateMatrix();
      stooks.setMatrixAt(index++, dummy.matrix);
    }
  }
  return stooks;
}

export function fitsSuffolkCanopy(x: number, z: number, scale: number): boolean {
  // The GLB half-extents are 19.18 by 6.70 m. The diagonal covers every yaw.
  const radius = 20.4 * scale;
  if (z - radius < 440 || (z + radius > 3650 && Math.abs(x) < 110 + radius)) return false;
  if (x > shoreX(z) - 36 - 1.5 * radius || suffolkRangeEdge(x, z) < 76 + 1.5 * radius) return false;
  if (suffolkFarmhouses.some(([fx, fz]) => Math.hypot(x - fx, z - fz) < (fx > 0 ? 50 : 108) + radius)) return false;
  // Beyond takeoff, the lowest gate sits 120 m up. Low woodland can pass beneath the flight path.
  if (z - radius > 680) return true;
  let previous: { x: number; z: number } = { x: 0, z: SUFFOLK_LAYOUT.runway.endZ };
  for (const ring of SUFFOLK_LAYOUT.navRings) {
    const dx = ring.x - previous.x, dz = ring.z - previous.z;
    const t = THREE.MathUtils.clamp(((x - previous.x) * dx + (z - previous.z) * dz) / (dx * dx + dz * dz), 0, 1);
    if (Math.hypot(x - previous.x - dx * t, z - previous.z - dz * t) < 114 + radius) return false;
    previous = ring;
  }
  return true;
}

export function shadeCoast(mesh: THREE.InstancedMesh, clearingTufts: number, foundation = sampleSlopedFoundationY) {
  if (mesh.name === 'grove-dune-grass' || mesh.name === 'grove-coastal-pine-upright') {
    const grass = mesh.name === 'grove-dune-grass';
    const dune = new THREE.Color(2.4, 1.94, 1.05);
    const straw = new THREE.Color(12, 10.2, 7.6);
    const pine = new THREE.Color(0.42, 0.56, 0.74);
    const tint = new THREE.Color();
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      const scale = matrix.elements[5];
      if (!grass && scale < 1.7) continue;
      mesh.getColorAt(i, tint);
      // Clearing grass is planted last in the shared batch, before culling reorders instances.
      const clearing = grass && i >= mesh.count - clearingTufts;
      if (clearing) {
        const radius = scale * 0.56;
        matrix.elements[13] = foundation(matrix.elements[12], matrix.elements[14], radius, radius);
        mesh.setMatrixAt(i, matrix);
      }
      mesh.setColorAt(i, tint.multiply(clearing ? straw : grass ? dune : pine));
    }
  }
  if (mesh.name.startsWith('grove-coastal-')) {
    mesh.geometry = mesh.geometry.clone();
    const colors = mesh.geometry.getAttribute('color');
    const normals = mesh.geometry.getAttribute('normal');
    for (let i = 0; i < colors.count; i++) {
      const light = THREE.MathUtils.smoothstep(normals.getY(i), -0.3, 0.85);
      colors.setXYZ(i, colors.getX(i) * (0.56 + light * 0.84),
        colors.getY(i) * (0.61 + light * 0.85), colors.getZ(i) * 0.54);
    }
  }
}

function dressCoast(
  group: THREE.Group,
  woodland: THREE.DataTexture,
  register: (mesh: THREE.InstancedMesh, clearingTufts: number) => void,
): void {
  const rand = seededRand(25195);
  let clearingTufts = 0;
  const { plant, load } = landscapeBatch(group, sampleSuffolkVisualY, mesh => register(mesh, clearingTufts));
  const edges: [number, number][] = [[-138, 792], [-221, 898], [-62, 917], [5, 1082], [115, 1665], [62, 1818]];
  const meadowStands: [number, number][] = [[187, 854], [4, 978]];
  const grassEdges = [...meadowStands, ...edges];
  for (let i = 0; i < 112; i++) {
    const stand = i < 40 ? grassEdges[i % grassEdges.length] : undefined;
    const z = stand ? stand[1] - 18 - rand() * 30 : 380 + rand() * 5040;
    const offset = stand ? rand() * 46 - 31 : -29 - rand() * 46;
    for (let j = 0; j < 5; j++) {
      const along = z + j * (stand ? 1.4 : 2.8);
      const x = (stand ? stand[0] + j * 3 : shoreX(along)) + offset - rand() * 4;
      if (sampleSuffolkVisualY(x, along) > 0) plant('dune-grass', x, along, 1.65 + rand() * 1.65, Math.PI + rand() - 0.5, 1.8);
    }
  }
  for (let i = 0; i < 105; i++) {
    const z = 380 + rand() * 4460;
    const d = 48 + rand() * 51;
    for (let j = 0; j < 4; j++) {
      const along = z + j * 3;
      plant('low-shrub', shoreX(along) - d - rand() * 4, along, 2 + rand() * 2.4, rand() * 6, 1.7);
    }
  }
  const stands: [number, number][] = [[104,-242],[110,-80],[134,10],[106,220],[-295,-480],[-252,-190],[-405,180],[-240,770],[-320,1160],[-287,2200],
    ...[550,940,1360,1860,2310,2150,1530,1970,790,1160].map((z): [number,number] => [shoreX(z) - 117, z]),
    ...meadowStands, ...edges];
  const pines: [number, number][] = [];
  function pine(x: number, z: number, height = 0.84) {
    const tall = height > 2;
    if (x > shoreX(z) - 65 || suffolkFarmDistance(x, z) < 44 || suffolkRangeEdge(x, z) < 32) return;
    // ponytail: under 1,500 candidates at load time. Use spatial cells for larger plantings.
    if (pines.some(([px, pz]) => (px - x) ** 2 + (pz - z) ** 2 < (tall ? 169 : 100))) return;
    pines.push([x, z]);
    plant(!tall && rand() < (height > 1 ? 0.18 : 0.47) ? 'coastal-pine-spread' : 'coastal-pine-upright',
      x, z, height + rand() * 0.83, rand() * Math.PI * 2, tall ? 0.81 + rand() * 0.55 : 0.88 + rand() * 0.32);
  }
  for (const [cx, cz] of stands) {
    for (let i = 0; i < 13; i++) {
      pine(cx + (rand() - 0.5) * 70, cz + (rand() - 0.5) * 84);
    }
  }
  for (const [fx, fz] of suffolkFarmhouses) {
    for (const side of [-1, 1]) {
      for (let i = 0; i < 14; i++) {
        pine(fx + side * (29 + rand() * 50), fz - 80 + rand() * 128);
      }
    }
  }
  for (let i = 0; i < 25; i++) {
    const z = 2350 + rand() * 1400;
    const x = (rand() < 0.5 ? -1 : 1) * (188 + rand() * 88);
    for (let j = 0; j < 5; j++) pine(x + rand() * 32 - 16, z + rand() * 40);
  }
  for (let i = 0; i < 14; i++) {
    const z = 395 + rand() * 1870;
    const x = rand() * 643 - 390;
    if (Math.abs(x) < 90 || pineCover(x, z, sampleSuffolkVisualY(x, z)) < 0.36) continue;
    for (let j = 0; j < 7; j++) pine(x + rand() * 54 - 27, z + rand() * 66);
  }
  const scrub = seededRand(19440824);
  for (const [x, z] of pines) {
    if (scrub() > 0.21) continue;
    const angle = scrub() * Math.PI * 2;
    const cx = x + Math.cos(angle) * 4, cz = z + Math.sin(angle) * 4;
    for (let i = -1; i <= 1; i++) {
      const px = cx + Math.sin(angle) * i * 2.5, pz = cz - Math.cos(angle) * i * 2.5;
      if (suffolkFarmDistance(px, pz) < 42 || suffolkRangeEdge(px, pz) < 32) continue;
      plant('low-shrub', px, pz, 1.15 + scrub() * 1.75, angle + scrub(), 1.4);
    }
  }
  const { width, height } = woodland.image;
  const data = woodland.image.data as Uint8Array;
  let canopies = 0;
  function canopy(x: number, z: number, scale: number, yaw: number) {
    plant('coastal-canopy', x, z, scale, yaw);
    canopies++;
    const u = (x - woodlandOrigin.x) / woodlandStep, v = (z - woodlandOrigin.y) / woodlandStep;
    const reach = Math.ceil(17 * scale);
    const c = Math.cos(yaw), s = Math.sin(yaw);
    for (let j = Math.max(1, Math.floor(v - reach)); j <= Math.min(height - 2, v + reach); j++) {
      for (let i = Math.max(1, Math.floor(u - reach)); i <= Math.min(width - 2, u + reach); i++) {
        const dx = i + 0.5 - u, dz = j + 0.5 - v;
        const d = Math.hypot((dx * c - dz * s) / 17, (dx * s + dz * c) / 13.5);
        const k = j * width + i;
        data[k] = Math.max(data[k]!, 255 * (1 - d / scale));
      }
    }
  }
  const belt = seededRand(194411);
  const fringe = seededRand(194415);
  for (let z = 740; z < 2240; z += 60 + belt() * 37) {
    const slope = belt() * 0.62 - 0.31;
    for (let x = 10 + belt() * 60; x < 385; x += 22 + belt() * 8) {
      const along = z + slope * (x - 190) + 22 * meadow.noise(x / 160, z / 230);
      if (meadow.noise(x / 110, along / 150) < -0.56) continue;
      for (let row = 0; row < 2; row++) {
        const px = x + row * 12 + belt() * 7, pz = along + row * 13 + belt() * 8;
        const scale = 0.85 + belt() * 0.42;
        if (!fitsSuffolkCanopy(px, pz, scale)) continue;
        canopy(px, pz, scale, -slope + belt() - 0.5);
        if (belt() < 0.17) pine(px - 6, pz + 4, 1.56);
        if (!row && fringe() < 0.37) pine(px + 5, pz - 9, 1.69);
        if (!row && fringe() < 0.18) {
          for (let i = -3; i <= 3; i++) {
            plant('dune-grass', px + i * 4, pz - 18 + i * slope * 4 + fringe() * 4,
              2.8 + fringe() * 1.8, -slope + fringe() * 0.5, 1.8);
          }
        }
      }
    }
  }
  for (let z = 800; z < 2260; z += 65 + belt() * 55) {
    for (let i = 0; i < 13; i++) {
      const x = -270 + i * 23 + belt() * 14;
      const along = z + 54 * meadow.noise(x / 155, z / 210) + belt() * 30;
      if (meadow.noise(x / 95, along / 140) < -0.42) continue;
      const scale = 1 + belt() * 0.33;
      if (fitsSuffolkCanopy(x, along, scale)) canopy(x, along, scale, belt() * 2 - 1);
    }
  }
  const edge = seededRand(194409);
  const pockets: [number, number][] = [...edges, [146, 1612], [12, 1550], [32, 1720], [-73, 1820]];
  for (const [cx, cz] of pockets) {
    for (let i = 0; i < 21; i++) {
      const along = (edge() + edge() - 1) * 86;
      const x = cx + along;
      const z = cz + along * 0.48 + (edge() - 0.5) * 68;
      const scale = 0.74 + edge() * 0.48;
      if (!fitsSuffolkCanopy(x, z, scale)) continue;
      canopy(x, z, scale, edge() * Math.PI);
    }
  }
  const canopyLimit = 1210;
  for (let attempt = 0; attempt < 1800 && canopies < canopyLimit; attempt++) {
    const cz = 420 + rand() * 5700;
    const cx = -530 + rand() * 844;
    if (pineCover(cx, cz, sampleSuffolkVisualY(cx, cz)) < 0.62) continue;
    const yaw = rand() * Math.PI;
    for (let i = 0; i < 10 && canopies < canopyLimit; i++) {
      const along = rand() * 155 - 77;
      const x = cx + Math.cos(yaw) * along + rand() * 38 - 19;
      const z = cz + Math.sin(yaw) * along + rand() * 38 - 19;
      const scale = z < 3850 ? 0.87 + rand() * 0.48 : 1.32 + rand() * 1.08;
      if (!fitsSuffolkCanopy(x, z, scale)) continue;
      canopy(x, z, scale, rand() * Math.PI);
    }
  }
  const clearings: [number, number, number][] = [
    [-122, 896, 0.36], [76, 1040, -0.24], [-87, 1160, 0.24], [134, 1330, -0.41],
    [62, 1508, 0.15], [38, 1640, -0.18], [138, 1747, 0.16], [-43, 1758, -0.24],
    [-89, 1900, 0.35], [6, 1862, -0.23], [-106, 1985, 0.08], [-26, 2050, -0.32],
    [85, 2115, 0.26], [-128, 2180, 0.33],
  ];
  const tuft = seededRand(194416);
  for (const [cx, cz, slope] of clearings) {
    for (const offset of [-21, 8, 25]) {
      pine(cx + offset, cz + 12 + offset * slope + fringe() * 9, 2.26);
    }
    for (let i = -10; i <= 10; i++) {
      if (fringe() < 0.12) continue;
      const x = cx + i * 3, z = cz + i * slope * 3 + 3 * Math.sin(i * 0.51);
      for (let row = 0; row < 2; row++) {
        const px = x + fringe() * 3, pz = z + row * 6 + fringe() * 3;
        const scale = (2.9 + fringe() * 0.35) * (1 - 0.0015 * i * i);
        const yaw = -slope + fringe() - 0.5;
        for (let j = -3; j < 3; j++) {
          plant('dune-grass', px + tuft() * 4 - 2, pz + j * 1.25 + tuft() * 1.8,
            scale * (0.9 + tuft() * 0.1), yaw + tuft() * 1.6 - 0.8, 1.2);
          clearingTufts++;
        }
      }
    }
  }
  for (let i = 0; i < 90; i++) {
    const z = -350 + rand() * 620;
    plant('low-shrub', 55 + rand() * 28, z, 1 + rand() * 1.45, rand() * 3, 1.7);
  }
  load();
}

export function addSuffolkInsignia(group: THREE.Group) {
  const towerX = -62;
  const towerZ = -300;
  group.add(
    createFlagpolesGroup(
      [
        { x: towerX + 8, groundY: 0, z: towerZ - 4.5, flag: 'usa_1944', yaw: 0.25, name: 'suffolk_flag_usa' },
        { x: towerX + 8, groundY: 0, z: towerZ + 4.5, flag: 'brazil_1944', yaw: 0.25, name: 'suffolk_flag_brazil' },
      ],
      'suffolk_twin_flagpoles',
    ),
  );

  group.add(
    createSentaAPuaPlaque({
      x: -74,
      groundY: 0,
      z: -375,
      rotY: Math.PI / 2,
      freestanding: true,
      centerY: 3.6,
      name: 'suffolk_senta_a_pua_billboard',
    }),
  );
  return { towerX, towerZ };
}

export function createSuffolkWorld(assetLoader?: AssetLoader): SuffolkWorld {
  const group = new THREE.Group();
  group.name = 'suffolk_world';

  const woodland = new THREE.DataTexture(new Uint8Array(640 * 1024), 640, 1024, THREE.RedFormat);
  woodland.magFilter = woodland.minFilter = THREE.LinearFilter;
  woodland.needsUpdate = true;
  const terrainMesh = createSuffolkTerrain(woodland);
  group.add(terrainMesh);

  const ocean = createAtlanticOcean();
  group.add(ocean.mesh);

  const runwayMesh = createSuffolkRunway();
  group.add(runwayMesh);

  const foliage = createSuffolkPineBarrens();
  group.add(foliage.group, createHayStooks());
  const sceneryBatches: SuffolkWorld['sceneryBatches'] = [];
  const register = (mesh: THREE.InstancedMesh, clearingTufts = 0) => {
    shadeCoast(mesh, clearingTufts);
    const update = preparePiaveBatch(mesh, 75);
    if (mesh.name === 'grove-low-shrub' || mesh.name === 'grove-dune-grass') {
      const close = new THREE.Frustum();
      sceneryBatches.push(view => {
        close.copy(view);
        // Three r174 stores the far and near planes at 4 and 5. Small tufts cover a few pixels beyond 1 km.
        close.planes[4]!.constant = Math.min(view.planes[4]!.constant, 1050 - view.planes[5]!.constant);
        update(close, null);
      });
    } else {
      sceneryBatches.push(mesh.castShadow ? update : view => update(view, null));
    }
  };
  for (const mesh of foliage.group.children) {
    if (mesh instanceof THREE.InstancedMesh) register(mesh);
  }
  if (assetLoader) dressCoast(group, woodland, register);

  const { towerX, towerZ } = addSuffolkInsignia(group);

  const farmhouseTransforms: InstancedAssetTransform[] = suffolkFarmhouses.map(([x, z, rotY]) => {
    const scale = 1.35;
    const c = Math.cos(rotY) * scale, s = Math.sin(rotY) * scale;
    let y = sampleSuffolkVisualY(x, z);
    // Floor rectangles in GLB space, including both steps beyond the stone plinth.
    for (const [halfWidth, back, front] of [[4.76, -3.36, 2.88], [0.8, 2.88, 3.26], [0.95, 3.26, 3.625]] as const) {
      for (const dx of [-halfWidth, halfWidth]) {
        for (const dz of [back, front]) {
          y = Math.min(y, sampleSuffolkVisualY(x + dx * c + dz * s, z - dx * s + dz * c));
        }
      }
    }
    return { pos: { x, y: y - 0.08, z }, rotY, scale };
  });

  // Airfield GLBs: 6 hangar02 (minY = 0), 1 tower (minY = -0.027 -> y = +0.027), 10 barrel01, 10 boxes01.
  const hangar2Transforms: InstancedAssetTransform[] = [
    ...[-224, -160, -96].map(z => ({ pos: { x: -92, y: 0, z }, rotY: Math.PI / 2, scale: 2 })),
    { pos: { x: -108, y: 0, z: -480 }, rotY: Math.PI / 2 },
    { pos: { x: -108, y: 0, z: -412 }, rotY: Math.PI / 2 },
    { pos: { x: -108, y: 0, z: -344 }, rotY: Math.PI / 2 },
  ];
  const barrelTransforms: InstancedAssetTransform[] = [
    { pos: { x: -76, y: 0, z: -242 }, rotY: 0.3 },
    { pos: { x: -73, y: 0, z: -241 }, rotY: -0.5 },
    { pos: { x: -86, y: 0, z: -494 }, rotY: 0.2 },
    { pos: { x: -84, y: 0, z: -490 }, rotY: 0.9 },
    { pos: { x: -86, y: 0, z: -426 }, rotY: -0.3 },
    { pos: { x: -83, y: 0, z: -422 }, rotY: 1.1 },
    { pos: { x: -85, y: 0, z: -358 }, rotY: 0.4 },
    { pos: { x: -82, y: 0, z: -355 }, rotY: -0.6 },
    { pos: { x: -66, y: 0, z: -316 }, rotY: 0.8 },
    { pos: { x: -64, y: 0, z: -312 }, rotY: -0.1 },
  ];
  const boxesTransforms: InstancedAssetTransform[] = [
    { pos: { x: -70, y: 0, z: -205 }, rotY: 0.2, scale: 1.5 },
    { pos: { x: -75, y: 0, z: -204 }, rotY: -0.1 },
    { pos: { x: -90, y: 0, z: -466 }, rotY: 0.1 },
    { pos: { x: -88, y: 0, z: -462 }, rotY: -0.25 },
    { pos: { x: -90, y: 0, z: -398 }, rotY: 0.3 },
    { pos: { x: -88, y: 0, z: -394 }, rotY: 0.05 },
    { pos: { x: -90, y: 0, z: -330 }, rotY: -0.2 },
    { pos: { x: -87, y: 0, z: -326 }, rotY: 0.4 },
    { pos: { x: -70, y: 0, z: -286 }, rotY: 0.15 },
    { pos: { x: -68, y: 0, z: -282 }, rotY: -0.35 },
  ];

  const towerFallback = new THREE.Mesh(
    new THREE.BoxGeometry(6.2, 14.8, 6.2),
    new THREE.MeshStandardMaterial({ color: 0x9c988e, roughness: 0.9, metalness: 0.04 }),
  );
  towerFallback.name = 'suffolk_tower_fallback';
  towerFallback.position.set(towerX, 7.4, towerZ);
  const fbParts: THREE.BufferGeometry[] = [];
  for (const h of hangar2Transforms) {
    const scale = typeof h.scale === 'number' ? h.scale : 1;
    pushColoredBox(fbParts, 18 * scale, 5.4 * scale, 9.6 * scale, h.pos.x, 2.7 * scale, h.pos.z, 0x878379, h.rotY);
  }
  const hangarFallback = new THREE.Mesh(
    mergeGeometries(fbParts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.04, flatShading: true }),
  );
  for (const p of fbParts) p.dispose();
  hangarFallback.name = 'suffolk_hangars_fallback';
  for (const proxy of [hangarFallback, towerFallback]) {
    applyValleyMist(proxy.material);
    proxy.castShadow = proxy.receiveShadow = true;
    group.add(proxy);
  }

  const instancedRoot = new THREE.Group();
  instancedRoot.name = 'suffolk_instanced_scenery';
  group.add(instancedRoot);

  const farmFallbackParts: THREE.BufferGeometry[] = [];
  for (const { pos: { x, y, z }, rotY } of farmhouseTransforms) {
    pushColoredBox(farmFallbackParts, 13.0, 4.6, 9.2, x, y + 2.3, z, 0x9a8e78, rotY);
    pushColoredBox(farmFallbackParts, 13.8, 2.2, 9.8, x, y + 5.6, z, 0x6f5a47, rotY);
  }
  const farmFallbackMerged = mergeGeometries(farmFallbackParts, false);
  for (const p of farmFallbackParts) p.dispose();
  let farmFallback: THREE.Mesh | null = null;
  if (farmFallbackMerged) {
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.02,
      flatShading: true,
    });
    applyValleyMist(mat);
    farmFallback = new THREE.Mesh(farmFallbackMerged, mat);
    farmFallback.name = 'suffolk_farmhouse_fallback';
    farmFallback.castShadow = true;
    farmFallback.receiveShadow = true;
    group.add(farmFallback);
  }

  if (assetLoader) {
    const onLoaded = (mesh: THREE.InstancedMesh) => {
      applyValleyMist(mesh.material);
      register(mesh);
    };
    void assetLoader.loadInstancedAsset(
      'suffolk-house',
      farmhouseTransforms,
      instancedRoot,
      farmFallback ?? undefined,
      {
        name: 'suffolk_farmhouses',
        localMaterial: true,
        castShadow: true,
        receiveShadow: true,
        frustumCulled: true,
        matteClamp: true,
        onLoaded(mesh) {
          retireFallbackObject(farmFallback);
          farmFallback = null;
          onLoaded(mesh);
        },
      },
    );
    void assetLoader.loadInstancedAsset('hangar02', hangar2Transforms, instancedRoot, hangarFallback, {
      name: 'suffolk_hangar02',
      castShadow: true,
      receiveShadow: true,
      frustumCulled: true,
      matteClamp: true,
      onLoaded(mesh) {
        retireFallbackObject(hangarFallback);
        onLoaded(mesh);
      },
    });
    assetLoader.placeModel('tower', object => {
      retireFallbackObject(towerFallback);
      object.position.set(towerX, 0.027, towerZ);
      object.rotation.y = Math.PI / 2;
      applyValleyMistToObject(object);
      instancedRoot.add(object);
    });
    void assetLoader.loadInstancedAsset('barrel01', barrelTransforms, instancedRoot, undefined, {
      name: 'suffolk_barrel01',
      castShadow: true,
      receiveShadow: true,
      frustumCulled: true,
      matteClamp: true,
      onLoaded,
    });
    void assetLoader.loadInstancedAsset('boxes01', boxesTransforms, instancedRoot, undefined, {
      name: 'suffolk_boxes01',
      castShadow: true,
      receiveShadow: true,
      frustumCulled: true,
      matteClamp: true,
      onLoaded,
    });
  }

  const range = addSuffolkRange(group);
  const ecologicalCounts: SuffolkEcologicalCounts = {
    ...foliage.counts,
    coastalFarmhouses: farmhouseTransforms.length,
    gunneryPanels: SUFFOLK_LAYOUT.gunneryTargets.length,
    navRings: SUFFOLK_LAYOUT.navRings.length + 1,
  };
  group.userData.ecologicalCounts = ecologicalCounts;

  return {
    group,
    sceneryBatches,
    terrainMesh,
    oceanMesh: ocean.mesh,
    runwayMesh,
    ecologicalCounts,
    ...range,
    update(dtSec, simTimeSec) {
      ocean.uTime.value = simTimeSec;
      range.update(dtSec, simTimeSec);
    },
  };
}

export function addSuffolkRange(group: THREE.Group) {
  const bullseye = createBombingBullseye();
  group.add(bullseye.group);

  const gunneryGroup = new THREE.Group();
  gunneryGroup.name = 'suffolk_gunnery_targets';
  const panelTex = createGunneryPanelTexture();
  const panelFaceMat = new THREE.MeshStandardMaterial({
    map: panelTex,
    emissiveMap: panelTex,
    emissive: 0x888888,
    roughness: 0.9,
    metalness: 0.0,
  });
  applyValleyMist(panelFaceMat);
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x30251e,
    roughness: 0.94,
    metalness: 0.0,
    flatShading: true,
  });
  applyValleyMist(frameMat);

  const boardGeo = new THREE.BoxGeometry(6.0, 4.0, 0.18);
  const legParts: THREE.BufferGeometry[] = [];
  for (const lx of [-2.3, 2.3]) {
    const frontLeg = new THREE.BoxGeometry(0.22, 4.4, 0.22);
    frontLeg.rotateX(-0.21);
    frontLeg.translate(lx, 1.9, 0.15);
    legParts.push(frontLeg);
    const brace = new THREE.BoxGeometry(0.22, 3.8, 0.22);
    brace.rotateX(-0.55);
    brace.translate(lx, 1.5, 0.945);
    legParts.push(brace);
  }
  const legGeo = mergeGeometries(legParts, false);
  for (const p of legParts) p.dispose();
  if (!legGeo) throw new Error('Failed to merge gunnery A-frame legs');

  const gunneryPivots = new Map<string, { pivot: THREE.Group; x: number; z: number }>();
  const destroyedGunnery = new Set<string>();

  for (const target of SUFFOLK_LAYOUT.gunneryTargets) {
    const gy = sampleSuffolkVisualY(target.x, target.z);
    const pivot = new THREE.Group();
    pivot.name = `gunnery_${target.id}`;
    pivot.position.set(target.x, gy, target.z);

    const legs = new THREE.Mesh(legGeo, frameMat);
    legs.castShadow = true;
    legs.receiveShadow = true;
    pivot.add(legs);

    const board = new THREE.Mesh(boardGeo, panelFaceMat);
    board.position.set(0, target.y, 0);
    board.rotation.x = THREE.MathUtils.degToRad(-12);
    board.castShadow = true;
    board.receiveShadow = true;
    pivot.add(board);

    gunneryGroup.add(pivot);
    gunneryPivots.set(target.id, { pivot, x: target.x, z: target.z });
  }
  group.add(gunneryGroup);

  // 4+1 golden 12-sided aerial navigation rings (r = 16 m, 1 InstancedMesh DC).
  const allRings = [...SUFFOLK_LAYOUT.navRings, SUFFOLK_LAYOUT.clearanceRing];
  const ringGeo = new THREE.TorusGeometry(16.0, 1.55, 8, 12);
  const ringMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0x000000,
    roughness: 0.34,
    metalness: 0.08,
    flatShading: true,
  });
  const ringEmissiveBoost = { value: 0.72 };
  ringMat.customProgramCacheKey = () => 'suffolk-nav-rings-v1';
  ringMat.onBeforeCompile = (shader) => {
    shader.uniforms.uRingEmissiveBoost = ringEmissiveBoost;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uRingEmissiveBoost;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
#if defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )
  totalEmissiveRadiance += vColor.rgb * uRingEmissiveBoost;
#endif`,
      );
  };
  applyValleyMist(ringMat);

  const ringMesh = new THREE.InstancedMesh(ringGeo, ringMat, allRings.length);
  ringMesh.name = 'suffolk_nav_rings';
  ringMesh.castShadow = false;
  ringMesh.receiveShadow = false;
  ringMesh.frustumCulled = false;
  group.add(ringMesh);

  interface RingRuntime {
    id: string;
    x: number;
    y: number;
    z: number;
    yaw: number;
    state: NavRingState;
    flashTimer: number;
  }

  const ringStates: RingRuntime[] = allRings.map((r, i) => ({
    id: r.id,
    x: r.x,
    y: r.y,
    z: r.z,
    yaw: r.yaw,
    state: i === 0 ? 'active' : 'upcoming',
    flashTimer: 0,
  }));
  const ringIndexById = new Map(ringStates.map((r, idx) => [r.id, idx]));

  const colActive = new THREE.Color(0xffcf3a);
  const colUpcoming = new THREE.Color(0xd9ad35);
  const colPassed = new THREE.Color(0x76c893);
  const colFlash = new THREE.Color(0xffffff);
  const ringColorTmp = new THREE.Color();
  const ringDummy = new THREE.Object3D();

  const syncRingInstances = (dtSec: number, simTimeSec: number): void => {
    for (let i = 0; i < ringStates.length; i += 1) {
      const r = ringStates[i]!;
      if (r.flashTimer > 0) {
        r.flashTimer = Math.max(0, r.flashTimer - dtSec);
      }
      let scale = 1.0;
      if (r.flashTimer > 0) {
        const flashT = r.flashTimer / 0.35;
        scale = 1.0 + (1.0 - flashT) * 0.18;
        ringColorTmp.lerpColors(colPassed, colFlash, flashT);
      } else if (r.state === 'active') {
        scale = 1.0 + Math.sin(simTimeSec * 3.4) * 0.035;
        ringColorTmp.copy(colActive);
      } else if (r.state === 'passed') {
        scale = 0.001;
        ringColorTmp.copy(colPassed);
      } else {
        scale = 0.94;
        ringColorTmp.copy(colUpcoming);
      }

      ringDummy.position.set(r.x, r.y, r.z);
      ringDummy.rotation.set(0, r.yaw, 0);
      ringDummy.scale.setScalar(scale);
      ringDummy.updateMatrix();
      ringMesh.setMatrixAt(i, ringDummy.matrix);
      ringMesh.setColorAt(i, ringColorTmp);
    }
    ringMesh.instanceMatrix.needsUpdate = true;
    if (ringMesh.instanceColor) ringMesh.instanceColor.needsUpdate = true;
  };
  syncRingInstances(0, 0);

  // Clean sand dust puff pool for bullseye bomb impact & gunnery hits (1 DC).
  const DUST_COUNT = 16;
  const dustGeo = new THREE.DodecahedronGeometry(1.0, 1);
  const dustMat = new THREE.MeshStandardMaterial({
    color: 0xd6c198,
    roughness: 0.96,
    metalness: 0.0,
    flatShading: true,
    transparent: true,
    opacity: 0.85,
  });
  applyValleyMist(dustMat);
  const dustMesh = new THREE.InstancedMesh(dustGeo, dustMat, DUST_COUNT);
  dustMesh.name = 'suffolk_range_dust';
  dustMesh.frustumCulled = false;
  dustMesh.visible = false;
  group.add(dustMesh);

  interface DustPuff {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    age: number;
    life: number;
    scale: number;
  }
  const dustPuffs: DustPuff[] = [];

  const spawnDustBurst = (cx: number, cz: number, radiusScale = 1): void => {
    const gy = sampleSuffolkVisualY(cx, cz);
    const r = seededRand(Math.floor(cx * 31 + cz * 17) ^ 0x51a7);
    dustPuffs.length = 0;
    for (let i = 0; i < DUST_COUNT; i += 1) {
      const a = (i / DUST_COUNT) * Math.PI * 2 + r() * 0.4;
      const spd = (4 + r() * 12) * radiusScale;
      dustPuffs.push({
        x: cx + Math.cos(a) * 2 * radiusScale,
        y: gy + 1.2,
        z: cz + Math.sin(a) * 2 * radiusScale,
        vx: Math.cos(a) * spd,
        vy: (6 + r() * 10) * radiusScale,
        vz: Math.sin(a) * spd,
        age: 0,
        life: 1.4 + r() * 0.9,
        scale: (2.8 + r() * 3.2) * radiusScale,
      });
    }
    dustMesh.visible = true;
  };

  const syncDust = (dtSec: number): void => {
    if (!dustMesh.visible || dustPuffs.length === 0) return;
    let alive = 0;
    for (let i = 0; i < dustPuffs.length; i += 1) {
      const p = dustPuffs[i]!;
      p.age += dtSec;
      const t = p.age / p.life;
      if (t >= 1) {
        ringDummy.scale.setScalar(0.0001);
        ringDummy.position.set(p.x, -100, p.z);
        ringDummy.updateMatrix();
        dustMesh.setMatrixAt(i, ringDummy.matrix);
        continue;
      }
      alive += 1;
      const s = p.scale * (0.45 + t * 1.45) * (1 - t * 0.65);
      ringDummy.position.set(
        p.x + p.vx * p.age * 0.65,
        p.y + p.vy * p.age * 0.55,
        p.z + p.vz * p.age * 0.65,
      );
      ringDummy.rotation.set(t * 1.1, t * 0.8, 0);
      ringDummy.scale.setScalar(Math.max(0.01, s));
      ringDummy.updateMatrix();
      dustMesh.setMatrixAt(i, ringDummy.matrix);
    }
    dustMesh.instanceMatrix.needsUpdate = true;
    if (alive === 0) {
      dustMesh.visible = false;
    }
  };

  const setRingState = (id: string, state: NavRingState): boolean => {
    const idx = ringIndexById.get(id);
    if (idx === undefined) return false;
    const ring = ringStates[idx]!;
    if (state === 'passed' && ring.state !== 'passed') {
      ring.flashTimer = 0.35;
    } else if (state !== 'passed') {
      ring.flashTimer = 0;
    }
    ring.state = state;
    syncRingInstances(0, 0);
    return true;
  };

  const getRingState = (id: string): NavRingState | null => {
    const idx = ringIndexById.get(id);
    return idx === undefined ? null : ringStates[idx]!.state;
  };

  const resetRings = (): void => {
    ringStates.forEach((r, idx) => {
      r.state = idx === 0 ? 'active' : 'upcoming';
      r.flashTimer = 0;
    });
    syncRingInstances(0, 0);
  };

  const setGunneryTargetDestroyed = (id: string, destroyed = true): boolean => {
    const entry = gunneryPivots.get(id);
    if (!entry) return false;
    if (destroyed) {
      destroyedGunnery.add(id);
      entry.pivot.rotation.x = THREE.MathUtils.degToRad(78);
      spawnDustBurst(entry.x, entry.z, 0.55);
    } else {
      destroyedGunnery.delete(id);
      entry.pivot.rotation.x = 0;
    }
    return true;
  };

  const resetGunneryTargets = (): void => {
    destroyedGunnery.clear();
    for (const [, entry] of gunneryPivots) {
      entry.pivot.rotation.x = 0;
    }
  };

  return {
    bullseyeMesh: bullseye.discMesh,
    setRingState,
    getRingState,
    resetRings,
    setGunneryTargetDestroyed,
    isGunneryTargetDestroyed: (id: string) => destroyedGunnery.has(id),
    resetGunneryTargets,
    triggerBullseyeDust(x = SUFFOLK_LAYOUT.bombBullseye.x, z = SUFFOLK_LAYOUT.bombBullseye.z): void {
      spawnDustBurst(x, z, 1.35);
    },
    update(dtSec: number, simTimeSec: number): void {
      syncRingInstances(dtSec, simTimeSec);
      syncDust(dtSec);
    },
  };
}
