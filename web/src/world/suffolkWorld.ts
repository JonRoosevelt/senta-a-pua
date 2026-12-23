import { landscapeBatch } from './landscape.ts';
import * as THREE from 'three';
import { applyRunwayPaint, type MarkingRect } from './runwayPaint.ts';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { AssetLoader, InstancedAssetTransform } from '../render/assetLoader.ts';
import { createFlagpolesGroup, createSentaAPuaPlaque } from './airfieldFlags.ts';
import { SUFFOLK_LAYOUT, shoreX, sampleSuffolkHeight, THEATRE_ATMOSPHERE } from './theatreHeights.ts';
import { applyValleyMist, applyValleyMistToObject } from './valleyMist.ts';

const SUFFOLK_TERRAIN_SIZE = 7200;
const SUFFOLK_TERRAIN_SEGMENTS = 320;
const SUFFOLK_TERRAIN_STEP = SUFFOLK_TERRAIN_SIZE / SUFFOLK_TERRAIN_SEGMENTS;
const SUFFOLK_TERRAIN_Z_OFFSET = 1400;
const SUFFOLK_TERRAIN_HALF = SUFFOLK_TERRAIN_SIZE * 0.5;
const SUFFOLK_INLAND_COLUMNS = 22;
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

function gridVertexY(ix: number, iz: number): number {
  const vz = -SUFFOLK_TERRAIN_HALF + SUFFOLK_TERRAIN_Z_OFFSET + iz * SUFFOLK_TERRAIN_STEP;
  return sampleSuffolkHeight(terrainGridX(ix), vz);
}

export function sampleSuffolkVisualY(x: number, z: number): number {
  const dx = x + SUFFOLK_TERRAIN_HALF;
  const fx = dx / (dx < 0 ? SUFFOLK_INLAND_STEP : SUFFOLK_TERRAIN_STEP);
  const fz = (z + SUFFOLK_TERRAIN_HALF - SUFFOLK_TERRAIN_Z_OFFSET) / SUFFOLK_TERRAIN_STEP;
  if (fx < -SUFFOLK_INLAND_COLUMNS || fx >= SUFFOLK_TERRAIN_SEGMENTS || fz < 0 || fz >= SUFFOLK_TERRAIN_SEGMENTS) {
    return sampleSuffolkHeight(x, z);
  }
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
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

function createSuffolkTerrain(): THREE.Mesh {
  const columns = SUFFOLK_TERRAIN_SEGMENTS + SUFFOLK_INLAND_COLUMNS;
  const geo = new THREE.PlaneGeometry(
    1,
    SUFFOLK_TERRAIN_SIZE,
    columns,
    SUFFOLK_TERRAIN_SEGMENTS,
  );
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position!;
  const colors = new Float32Array(pos.count * 3);
  const cSand = new THREE.Color(0xe5c898);
  const cBeach = new THREE.Color(0xefe2bf);
  const cScrub = new THREE.Color(0x67944c);
  const cPineFloor = new THREE.Color(0x4c7a42);
  const cSeabed = new THREE.Color(0xe3cc9c);
  const cHedgerow = new THREE.Color(0x355c33);
  // Long Island late-summer farm parcels: meadow, pasture, pine edge, fallow, oats, dark woods.
  const fieldPalette = [
    new THREE.Color(0x6f9a4c),
    new THREE.Color(0x5c8a44),
    new THREE.Color(0x7fa957),
    new THREE.Color(0x4a7440),
    new THREE.Color(0x9ca866),
    new THREE.Color(0xb8a66b),
    new THREE.Color(0x42693b),
    new THREE.Color(0x648f49),
  ];
  const fieldCos = Math.cos(0.38);
  const fieldSin = Math.sin(0.38);
  const FIELD_CELL = 185;
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i += 1) {
    const x = terrainGridX(i % (columns + 1) - SUFFOLK_INLAND_COLUMNS);
    const z = pos.getZ(i) + SUFFOLK_TERRAIN_Z_OFFSET;
    pos.setX(i, x);
    pos.setZ(i, z);
    const y = sampleSuffolkHeight(x, z);
    pos.setY(i, y);

    const hash = Math.abs(Math.sin(x * 0.0137 + z * 0.0193) * 43758.5453) % 1;
    const inAirfield = Math.abs(x) <= 215 && z >= -890 && z <= 340;
    const inRange = x >= -255 && x <= 195 && z >= 2460 && z <= 3640;

    const inland = shoreX(z) - x;
    if (inland <= 0) {
      tmp.copy(cSeabed);
    } else if (inland <= 53 + hash * 14) {
      const t = 1 - THREE.MathUtils.smoothstep(inland, 5, 58);
      tmp.copy(cSand).lerp(cBeach, t);
    } else if (inAirfield || inRange) {
      tmp.copy(cSand).lerp(cScrub, inRange ? 0.18 + hash * 0.14 : 0.49 + hash * 0.38);
    } else {
      const u = x * fieldCos + z * fieldSin;
      const v = -x * fieldSin + z * fieldCos;
      const iu = Math.floor(u / FIELD_CELL);
      const iv = Math.floor(v / FIELD_CELL);
      const cellHash = Math.abs(Math.sin(iu * 127.1 + iv * 311.7) * 43758.5453) % 1;
      const fieldIdx = Math.floor(cellHash * fieldPalette.length) % fieldPalette.length;
      tmp.copy(fieldPalette[fieldIdx]!);
      tmp.lerp(cPineFloor, hash * 0.16);
      const fu = u / FIELD_CELL - iu;
      const fv = v / FIELD_CELL - iv;
      const edgeDist = Math.min(fu, 1 - fu, fv, 1 - fv) * FIELD_CELL;
      const hedgeMix = (1 - THREE.MathUtils.smoothstep(edgeDist, 4, 26)) * (0.35 + cellHash * 0.35);
      tmp.lerp(cHedgerow, hedgeMix);
      const woodland = THREE.MathUtils.smoothstep(-x, 1450, 2850);
      tmp.lerp(cHedgerow, woodland * (0.68 + cellHash * 0.24));
    }

    const jitter = 0.94 + hash * 0.12;
    colors[i * 3] = Math.min(1, tmp.r * jitter);
    colors[i * 3 + 1] = Math.min(1, tmp.g * jitter);
    colors[i * 3 + 2] = Math.min(1, tmp.b * jitter);
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
    flatShading: true,
  });
  applyValleyMist(mat);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'suffolk_coastal_terrain';
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}

function createAtlanticOcean(): { mesh: THREE.Mesh; uTime: { value: number } } {
  const width = 4600;
  const length = 8400;
  const geo = new THREE.PlaneGeometry(width, length, 1, 1200);
  geo.rotateX(-Math.PI / 2);
  geo.translate(width * 0.5, 0.02, SUFFOLK_TERRAIN_Z_OFFSET);
  const pos = geo.attributes.position!;
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, pos.getX(i) + shoreX(pos.getZ(i)) - 16);
  }
  geo.computeVertexNormals();

  const uTime = { value: 0 };
  const preset = THEATRE_ATMOSPHERE.suffolk;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime,
      uShallowColor: { value: new THREE.Color(0x73c6c1) },
      uDeepColor: { value: new THREE.Color(0x08518c) },
      uSurfColor: { value: new THREE.Color(0xf5f6f2) },
      uFogColor: { value: new THREE.Color(preset.fogColor) },
      uFogNear: { value: preset.fogNear },
      uFogFar: { value: preset.fogFar },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying float vDepth;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vDepth = uv.x * ${width.toFixed(1)} - 16.0;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uShallowColor;
      uniform vec3 uDeepColor;
      uniform vec3 uSurfColor;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      varying vec3 vWorldPos;
      varying float vDepth;

      void main() {
        float z = vWorldPos.z;
        float d = vDepth;
        float swell = sin(z * 0.12 + uTime) + 0.55 * sin(z * 0.31 - uTime * 1.7);
        float shoal = d + 6.0 * swell + 12.0 * sin(z * 0.047 + d * 0.035);
        vec3 water = mix(uShallowColor, vec3(0.007,0.25,0.31), smoothstep(0.0, 62.0, shoal));
        water = mix(water, uDeepColor, smoothstep(35.0, 245.0, shoal));
        float ripple = sin(z * 1.7 + d * 0.41 + swell * 2.0 + uTime * 1.8)
                     * cos(d * 0.75 + z * 0.23 + sin(z * 0.41) - uTime);
        float crest = d + swell * 2.5 + ripple * 1.25;
        float wash = 1.0 - smoothstep(0.0, 4.5, abs(crest - 2.0));
        float breaker = 1.0 - smoothstep(0.4, 3.8, abs(crest - 17.0 + 4.0 * sin(z * 0.04 + uTime)));
        float outer = 1.0 - smoothstep(0.3, 3.0, abs(crest - 36.0 + 6.0 * sin(z * 0.06 + uTime * 0.75)));
        float foam = max(wash, max(breaker * smoothstep(-0.7, 0.4, sin(z * 0.093) + ripple),
                                   outer * smoothstep(0.0, 0.86, sin(z * 0.07 + 2.0) + ripple)));
        water += vec3(0.1, 0.17, 0.18) * smoothstep(0.78, 1.0, ripple) * (1.0 - smoothstep(200.0, 720.0, d));
        water = mix(water, uSurfColor, foam * 0.92);

        float dist = length(cameraPosition - vWorldPos);
        float fogFactor = clamp((dist - uFogNear) / max(1.0, uFogFar - uFogNear), 0.0, 1.0);
        water = mix(water, uFogColor, fogFactor);

        gl_FragColor = vec4(water, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'suffolk_atlantic_ocean';
  mesh.receiveShadow = true;
  return { mesh, uTime };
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
  applyRunwayPaint(mat, marking, width, startZ, endZ, markings);
  applyValleyMist(mat);

  const mesh = new THREE.Mesh(merged, mat);
  mesh.name = 'suffolk_usaaf_runway';
  mesh.receiveShadow = true;
  return mesh;
}

function createCheckeredBullseyeTexture(): THREE.Texture {
  const size = 512;
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const cx = size * 0.5;
      const cy = size * 0.5;
      const maxR = size * 0.49;
      ctx.clearRect(0, 0, size, size);

      // 4 concentric rings (center red core r=8/38, alternating 16 checkered sectors across 8..38 m).
      const rings = [8 / 38, 18 / 38, 28 / 38, 1.0];
      const sectors = 16;

      for (let rIdx = rings.length - 1; rIdx >= 1; rIdx -= 1) {
        const rOuter = rings[rIdx]! * maxR;
        const rInner = rings[rIdx - 1]! * maxR;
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
      ctx.arc(cx, cy, rings[0]! * maxR, 0, Math.PI * 2);
      ctx.fillStyle = '#C94A38';
      ctx.fill();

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
      ctx.fillStyle = '#E8DFC8';
      ctx.fillRect(0, 0, size, size);
      ctx.strokeStyle = '#3B342E';
      ctx.lineWidth = 8;
      ctx.strokeRect(6, 6, size - 12, size - 12);

      const cx = size * 0.5;
      const cy = size * 0.5;
      const circles: ReadonlyArray<[number, string]> = [
        [96, '#262422'],
        [72, '#E8DFC8'],
        [52, '#C94A38'],
        [28, '#E8DFC8'],
        [14, '#C94A38'],
      ];
      for (const [rad, fill] of circles) {
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();
      }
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

function createSuffolkPineBarrens(): {
  group: THREE.Group;
  counts: { westPineBarrens: number; northRangeWoods: number; coastalScrub: number; totalTrees: number };
} {
  const rand = seededRand(19440812);
  const transforms: Array<{ x: number; y: number; z: number; scale: number; rotY: number; shade: number }> = [];
  let westPineBarrens = 0;
  let northRangeWoods = 0;
  let coastalScrub = 0;

  const isClear = (x: number, z: number): boolean => {
    if (x > shoreX(z) - 65 || (z > 3650 && Math.abs(x) < 110)) return true;
    // Keep runway and west hangar apron clear.
    if (x > -195 && x < 75 && z > -800 && z < 320) return true;
    // Keep gunnery & bombing range floor clear.
    if (x > -260 && x < 210 && z > 2460 && z < 3650) return true;
    return false;
  };

  for (let attempt = 0; attempt < 6400 && transforms.length < 2020; attempt += 1) {
    const roll = rand();
    let x = 0;
    let z = 0;
    let zone: 'west' | 'north' | 'coast';

    if (roll < 0.42) {
      // Western Long Island pine barrens flanking airfield and approach.
      x = -1250 + rand() * 1060;
      z = -750 + rand() * 3400;
      zone = 'west';
    } else if (roll < 0.74) {
      // Coastal scrub & pine clusters between runway/approach and barrier beach.
      x = 75 + rand() * 245;
      z = -750 + rand() * 3250;
      zone = 'coast';
    } else {
      // Woods framing the northern gunnery/bombing range perimeter.
      const side = rand() < 0.5 ? -1 : 1;
      x = side < 0 ? -980 + rand() * 725 : 195 + rand() * 125;
      z = 2420 + rand() * 1650;
      zone = 'north';
    }

    x = Math.round(x / 96) * 96 + (rand() - 0.5) * 62 + Math.sin(z * 0.019) * 29;
    z = Math.round(z / 118) * 118 + (rand() - 0.5) * 88 + Math.sin(x * 0.035) * 23;
    if (isClear(x, z)) continue;
    const y = sampleSuffolkVisualY(x, z);
    if (y < 0.05) continue;

    transforms.push({
      x,
      y: y - 0.25,
      z,
      scale: zone === 'coast' ? 0.94 + rand() * 0.59 : 1 + rand() * 0.68,
      rotY: rand() * Math.PI * 2,
      shade: rand(),
    });
    if (zone === 'west') westPineBarrens += 1;
    else if (zone === 'coast') coastalScrub += 1;
    else northRangeWoods += 1;
  }

  const group = new THREE.Group();
  group.name = 'suffolk_pine_barrens';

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
  tier2.translate(0, 6.9, 0);
  const tier3 = new THREE.ConeGeometry(1.2, 3.2, 6);
  tier3.translate(0, 8.9, 0);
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

  const colors = [new THREE.Color(0x4c7a42), new THREE.Color(0x5d8d4a), new THREE.Color(0x3f6938)];
  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i += 1) {
    const t = transforms[i]!;
    dummy.position.set(t.x, t.y, t.z);
    dummy.rotation.set(0, t.rotY, 0);
    dummy.scale.set(t.scale, t.scale * (0.9 + t.shade * 0.25), t.scale);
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

const farmhouseCoords: ReadonlyArray<[number, number, number]> = [
  [-232, 640, 0.35],
  [-318, 1280, -0.42],
  [252, 760, 0.92],
  [146, 1460, -0.22],
  [-268, 1880, 0.6],
  [262, 2410, -0.58],
  [-430, 2580, 1.05],
  [228, 2960, 0.14],
];

function dressCoast(group: THREE.Group): void {
  const rand = seededRand(25195);
  const { plant, load } = landscapeBatch(group, sampleSuffolkVisualY);
  for (let i = 0; i < 112; i++) {
    const z = 380 + i * 18 + rand() * 18;
    const d = 14 + rand() * 23;
    for (let j = 0; j < 5; j++) {
      const along = z + j * 2.8;
      const x = shoreX(along) - d - rand() * 4;
      if (sampleSuffolkVisualY(x, along) > 0) plant('dune-grass', x, along, 1.35 + rand() * 1.4, Math.PI + rand() - 0.5, 1.8);
    }
  }
  for (let i = 0; i < 105; i++) {
    const z = 380 + i * 19 + rand() * 31;
    const d = 24 + rand() * 38;
    for (let j = 0; j < 4; j++) {
      const along = z + j * 3;
      plant('low-shrub', shoreX(along) - d - rand() * 4, along, 2 + rand() * 2.4, rand() * 6, 1.7);
    }
  }
  const stands: [number, number][] = [[104,-242],[110,-80],[134,10],[106,220],[-295,-480],[-252,-190],[-405,180],[-240,770],[-320,1160],[-287,2200],
    ...[550,940,1360,1860,2310,2150,1530,1970,790,1160].map((z): [number,number] => [shoreX(z) - 117, z]),
    [110, 1250], [68, 1545], [83, 1890], [-106, 1920], [-66, 1620], [-152, 1350], [140, 2120], [70, 2270]];
  for (const [cx,cz] of stands) {
    for (let i = 0; i < 15; i++) {
      const x = cx + Math.cos(i * 2.4) * Math.sqrt(i) * 7 + rand() * 4;
      const z = cz + Math.sin(i * 2.4) * Math.sqrt(i) * 8 + rand() * 4;
      if (x > shoreX(z) - 65) continue;
      plant(i % 2 ? 'coastal-pine-spread' : 'coastal-pine-upright', x, z, 1.04 + rand() * 0.54, 1.1 + rand());
    }
  }
  for (let i = 0; i < 1450; i++) {
    const z = -720 + rand() * 3110;
    const x = -490 + rand() * 810;
    if (x > shoreX(z) - 103 || (z < 380 && x > -235 && x < 195)) continue;
    if (Math.sin(x * 0.019 + z * 0.009) + Math.cos(z * 0.023) < -0.65) continue;
    if (farmhouseCoords.some(([fx,fz]) => Math.hypot(x - fx, z - fz) < 52)) continue;
    plant('coastal-canopy', x, z, 1.12 + rand() * 1.05, rand() * Math.PI);
  }
  for (let i = 0; i < 220; i++) {
    const z = 440 + rand() * 1880;
    const x = shoreX(z) - 84 - rand() * 62;
    if (farmhouseCoords.some(([fx,fz]) => Math.hypot(x - fx, z - fz) < 44)) continue;
    plant('coastal-canopy', x, z, 0.98 + rand() * 0.7, Math.PI / 2 + rand() - 0.5);
  }
  for (let i = 0; i < 90; i++) {
    const z = -350 + rand() * 620;
    plant('low-shrub', 55 + rand() * 28, z, 1 + rand() * 1.45, rand() * 3, 1.7);
  }
  load();
}

export function createSuffolkWorld(assetLoader?: AssetLoader): SuffolkWorld {
  const group = new THREE.Group();
  group.name = 'suffolk_world';

  const terrainMesh = createSuffolkTerrain();
  group.add(terrainMesh);

  const ocean = createAtlanticOcean();
  group.add(ocean.mesh);

  const runwayMesh = createSuffolkRunway();
  group.add(runwayMesh);

  const foliage = createSuffolkPineBarrens();
  group.add(foliage.group);
  if (assetLoader) dressCoast(group);

  // Checkered bombing bullseye at SUFFOLK_LAYOUT.bombBullseye.
  const bullseye = createBombingBullseye();
  group.add(bullseye.group);

  // Twin waving US (left) and 1944 Brazil (right) flagpoles flanking the USAAF tower + Senta a Pua! apron billboard.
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

  // Freestanding apron signboard beside hangar02 row so it never blocks hangar02's 5.75 m doorway.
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

  // 8 Long Island farmsteads framing the coastal rings corridor (house01 10.0 x 7.25 m, scale 1.35).
  const FARMHOUSE_SCALE = 1.35;
  const farmhouseTransforms: InstancedAssetTransform[] = farmhouseCoords.map(([x, z, rotY]) => ({
    pos: { x, y: sampleSlopedFoundationY(x, z, 5.0 * FARMHOUSE_SCALE, 3.63 * FARMHOUSE_SCALE), z },
    rotY,
    scale: FARMHOUSE_SCALE,
  }));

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

  // Instant procedural fallback for hangars & tower until GLBs load.
  const fbParts: THREE.BufferGeometry[] = [];
  for (const h of hangar2Transforms) {
    const scale = typeof h.scale === 'number' ? h.scale : 1;
    pushColoredBox(fbParts, 18 * scale, 5.4 * scale, 9.6 * scale, h.pos.x, 2.7 * scale, h.pos.z, 0x878379, h.rotY);
  }
  pushColoredBox(fbParts, 6.2, 14.8, 6.2, towerX, 7.4, towerZ, 0x9c988e);
  const fbMerged = mergeGeometries(fbParts, false);
  for (const p of fbParts) p.dispose();
  const airfieldFallback = fbMerged
    ? new THREE.Mesh(
        fbMerged,
        new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.9,
          metalness: 0.04,
          flatShading: true,
        }),
      )
    : null;
  if (airfieldFallback) {
    applyValleyMist(airfieldFallback.material);
    airfieldFallback.name = 'suffolk_airfield_fallback';
    airfieldFallback.castShadow = true;
    airfieldFallback.receiveShadow = true;
    group.add(airfieldFallback);
  }

  const instancedRoot = new THREE.Group();
  instancedRoot.name = 'suffolk_instanced_scenery';
  group.add(instancedRoot);

  const farmFallbackParts: THREE.BufferGeometry[] = [];
  for (const f of farmhouseCoords) {
    const fy = sampleSlopedFoundationY(f[0], f[1], 5.0 * FARMHOUSE_SCALE, 3.63 * FARMHOUSE_SCALE);
    pushColoredBox(farmFallbackParts, 13.0, 4.6, 9.2, f[0], fy + 2.3, f[1], 0x9a8e78, f[2]);
    pushColoredBox(farmFallbackParts, 13.8, 2.2, 9.8, f[0], fy + 5.6, f[1], 0x6f5a47, f[2]);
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
    const farmLoad = assetLoader.loadInstancedAsset(
      'house01',
      farmhouseTransforms,
      instancedRoot,
      undefined,
      {
        name: 'suffolk_farmhouses',
        castShadow: true,
        receiveShadow: true,
        frustumCulled: false,
        matteClamp: true,
        onLoaded: (m) => applyValleyMist(m.material),
      },
    );
    if (farmFallback) {
      void farmLoad.then((loaded) => {
        if (!loaded || !farmFallback) return;
        farmFallback.visible = false;
        farmFallback.parent?.remove(farmFallback);
        farmFallback.geometry.dispose();
        (farmFallback.material as THREE.Material).dispose();
        farmFallback = null;
      });
    }
    const hLoad = assetLoader.loadInstancedAsset('hangar02', hangar2Transforms, instancedRoot, undefined, {
      name: 'suffolk_hangar02',
      castShadow: true,
      receiveShadow: true,
      frustumCulled: false,
      matteClamp: true,
      onLoaded: (m) => applyValleyMist(m.material),
    });
    const tLoad = assetLoader.loadAssetOrProxy('tower', () => new THREE.Group()).then((loaded) => {
      if (loaded.source !== 'glb') return null;
      loaded.object.position.set(towerX, 0.027, towerZ);
      loaded.object.rotation.y = Math.PI / 2;
      applyValleyMistToObject(loaded.object);
      instancedRoot.add(loaded.object);
      return loaded.object;
    });
    void assetLoader.loadInstancedAsset('barrel01', barrelTransforms, instancedRoot, undefined, {
      name: 'suffolk_barrel01',
      castShadow: true,
      receiveShadow: true,
      frustumCulled: false,
      matteClamp: true,
      onLoaded: (m) => applyValleyMist(m.material),
    });
    void assetLoader.loadInstancedAsset('boxes01', boxesTransforms, instancedRoot, undefined, {
      name: 'suffolk_boxes01',
      castShadow: true,
      receiveShadow: true,
      frustumCulled: false,
      matteClamp: true,
      onLoaded: (m) => applyValleyMist(m.material),
    });
    if (airfieldFallback) {
      void Promise.all([hLoad, tLoad]).then(([hRes, tRes]) => {
        if (hRes && tRes) {
          airfieldFallback.visible = false;
          airfieldFallback.parent?.remove(airfieldFallback);
          airfieldFallback.geometry.dispose();
          (airfieldFallback.material as THREE.Material).dispose();
        }
      });
    }
  }

  // 6 painted canvas gunnery target panels (6 x 4 m, pitched 12 deg backward, shared CanvasTexture).
  const gunneryGroup = new THREE.Group();
  gunneryGroup.name = 'suffolk_gunnery_targets';
  const panelTex = createGunneryPanelTexture();
  const panelFaceMat = new THREE.MeshStandardMaterial({
    map: panelTex,
    roughness: 0.9,
    metalness: 0.0,
  });
  applyValleyMist(panelFaceMat);
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x6b533b,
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
    brace.rotateX(0.55);
    brace.translate(lx, 1.5, 1.15);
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

  const ecologicalCounts: SuffolkEcologicalCounts = {
    ...foliage.counts,
    coastalFarmhouses: farmhouseTransforms.length,
    gunneryPanels: SUFFOLK_LAYOUT.gunneryTargets.length,
    navRings: allRings.length,
  };
  group.userData.ecologicalCounts = ecologicalCounts;

  return {
    group,
    terrainMesh,
    oceanMesh: ocean.mesh,
    runwayMesh,
    bullseyeMesh: bullseye.discMesh,
    ecologicalCounts,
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
      ocean.uTime.value = simTimeSec;
      syncRingInstances(dtSec, simTimeSec);
      syncDust(dtSec);
    },
  };
}
