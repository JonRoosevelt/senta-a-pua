import * as THREE from 'three';
import { clamp } from '../core/math.ts';

export const VFX_CAPACITIES = {
  explosionPuffs: 256,
  flakFx: 160,
  aaTracers: 112,
  flakFlash: 32,
  fireCores: 48,
  smokePuffs: 224,
  emberSparks: 128,
  contrails: 96,
} as const;

export const FIREBALL_STOPS: ReadonlyArray<[number, number]> = [
  [0.0, 0xfff2b2],
  [0.24, 0xffb236],
  [0.58, 0xd94b1a],
  [1.0, 0x4c2d22],
];

export const OIL_SMOKE_STOPS: ReadonlyArray<[number, number]> = [
  [0.0, 0x262220],
  [0.35, 0x3b3633],
  [0.72, 0x56504b],
  [1.0, 0x726d68],
];

export const FLAK_INKBLOT_STOPS: ReadonlyArray<[number, number]> = [
  [0.0, 0x242629],
  [0.45, 0x2f3236],
  [1.0, 0x3a3d41],
];

export const LOCO_STEAM_STOPS: ReadonlyArray<[number, number]> = [
  [0.0, 0xd8d2c4],
  [0.52, 0xb4aea2],
  [1.0, 0x8c8880],
];

export const LOCO_COAL_STOPS: ReadonlyArray<[number, number]> = [
  [0.0, 0x262220],
  [0.5, 0x45403c],
  [1.0, 0x6a6560],
];

export const EMBER_STOPS: ReadonlyArray<[number, number]> = [
  [0.0, 0xfff2b2],
  [0.35, 0xffd27d],
  [0.75, 0xff6a1e],
  [1.0, 0xc83214],
];

export const FIRE_LAYER_COLORS = [0xd94b1a, 0xff9824, 0xfff2b2] as const;

export const FIREBALL_COLORS = FIREBALL_STOPS.map(([, hex]) => new THREE.Color(hex));
export const OIL_SMOKE_COLORS = OIL_SMOKE_STOPS.map(([, hex]) => new THREE.Color(hex));
export const FLAK_INKBLOT_COLORS = FLAK_INKBLOT_STOPS.map(([, hex]) => new THREE.Color(hex));
export const LOCO_STEAM_COLORS = LOCO_STEAM_STOPS.map(([, hex]) => new THREE.Color(hex));
export const LOCO_COAL_COLORS = LOCO_COAL_STOPS.map(([, hex]) => new THREE.Color(hex));
export const EMBER_COLORS = EMBER_STOPS.map(([, hex]) => new THREE.Color(hex));

export function sampleColorStops(
  colors: readonly THREE.Color[],
  stops: ReadonlyArray<[number, number]>,
  t: number,
  out: THREE.Color,
): THREE.Color {
  const clamped = clamp(t, 0, 1);
  for (let i = 0; i < stops.length - 1; i += 1) {
    const a = stops[i]!;
    const b = stops[i + 1]!;
    if (clamped <= b[0]) {
      const local = (clamped - a[0]) / Math.max(1e-6, b[0] - a[0]);
      return out.lerpColors(colors[i]!, colors[i + 1]!, local);
    }
  }
  return out.copy(colors[colors.length - 1]!);
}

function buildRgbaTexture(size: number, data: Uint8ClampedArray): THREE.Texture {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const img = ctx.createImageData(size, size);
      img.data.set(data);
      ctx.putImageData(img, 0, 0);
      const tex = new THREE.CanvasTexture(canvas);
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
      return tex;
    }
  }
  const tex = new THREE.DataTexture(new Uint8Array(data.buffer), size, size, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

let cachedCloudTexture: THREE.Texture | null = null;
let cachedFlameTexture: THREE.Texture | null = null;

export function getSoftCloudTexture(): THREE.Texture {
  if (cachedCloudTexture) return cachedCloudTexture;
  const size = 128;
  const data = new Uint8ClampedArray(size * size * 4);
  const lobes: ReadonlyArray<[number, number, number, number]> = [
    [0.5, 0.5, 0.34, 1.0],
    [0.36, 0.44, 0.25, 0.88],
    [0.64, 0.46, 0.24, 0.86],
    [0.44, 0.63, 0.24, 0.84],
    [0.6, 0.62, 0.21, 0.8],
    [0.48, 0.34, 0.22, 0.78],
    [0.32, 0.57, 0.18, 0.68],
  ];

  for (let py = 0; py < size; py += 1) {
    const v = 1 - (py + 0.5) / size;
    for (let px = 0; px < size; px += 1) {
      const u = (px + 0.5) / size;
      let density = 0;
      let billow = 0;
      for (const [cx, cy, rad, weight] of lobes) {
        const dx = u - cx;
        const dy = v - cy;
        const dist = Math.hypot(dx, dy) / rad;
        if (dist < 1) {
          const s = 1 - dist * dist;
          const lobeVal = s * s * weight;
          density = Math.max(density, lobeVal);
          billow += lobeVal * (0.5 + 0.5 * (dy / rad));
        }
      }
      // Guarantee zero alpha near quad border so billboards never show square edges.
      const edgeR = Math.hypot(u - 0.5, v - 0.5) * 2;
      const edgeGuard = 1 - THREE.MathUtils.smoothstep(edgeR, 0.78, 0.99);
      const alpha = clamp(density * 1.12 * edgeGuard, 0, 1);
      const shade = clamp(0.68 + billow * 0.22, 0.55, 1.0);
      const idx = (py * size + px) * 4;
      const lum = Math.round(shade * 255);
      data[idx] = lum;
      data[idx + 1] = lum;
      data[idx + 2] = lum;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }

  cachedCloudTexture = buildRgbaTexture(size, data);
  return cachedCloudTexture;
}

export function getFlameTongueTexture(): THREE.Texture {
  if (cachedFlameTexture) return cachedFlameTexture;
  const size = 128;
  const data = new Uint8ClampedArray(size * size * 4);

  for (let py = 0; py < size; py += 1) {
    const v = 1 - (py + 0.5) / size;
    for (let px = 0; px < size; px += 1) {
      const u = (px + 0.5) / size;
      const x = (u - 0.5) * 2;

      const mainW = Math.max(0.06, (1 - v) * 0.58 * Math.pow(clamp(v * 3.8, 0, 1), 0.35));
      const wave = Math.sin(v * 9.5 + 0.5) * 0.08 * v;
      const dMain = Math.abs(x - wave) / mainW;
      const vMain = (1 - THREE.MathUtils.smoothstep(v, 0.72, 0.96)) * THREE.MathUtils.smoothstep(v, 0.02, 0.14);
      const mainBody = (1 - THREE.MathUtils.smoothstep(dMain, 0.25, 1.0)) * vMain;

      const leftW = Math.max(0.05, (0.76 - v) * 0.36);
      const dLeft = Math.abs(x + 0.22 - Math.sin(v * 11.0) * 0.05) / leftW;
      const leftTongue =
        (1 - THREE.MathUtils.smoothstep(dLeft, 0.2, 1.0)) *
        THREE.MathUtils.smoothstep(v, 0.08, 0.22) *
        (1 - THREE.MathUtils.smoothstep(v, 0.52, 0.76));

      const rightW = Math.max(0.05, (0.72 - v) * 0.34);
      const dRight = Math.abs(x - 0.24 + Math.cos(v * 10.5) * 0.05) / rightW;
      const rightTongue =
        (1 - THREE.MathUtils.smoothstep(dRight, 0.2, 1.0)) *
        THREE.MathUtils.smoothstep(v, 0.06, 0.2) *
        (1 - THREE.MathUtils.smoothstep(v, 0.48, 0.72));

      const outerHalo = clamp(Math.max(mainBody, leftTongue * 0.85, rightTongue * 0.82), 0, 1);
      const midTongue = clamp(
        Math.max(
          (1 - THREE.MathUtils.smoothstep(dMain, 0.08, 0.7)) * vMain,
          leftTongue * 0.55,
          rightTongue * 0.55,
        ),
        0,
        1,
      );
      const coreDist = Math.hypot((x - wave * 0.4) * 2.4, (v - 0.28) * 2.3);
      const innerCore = clamp(1 - THREE.MathUtils.smoothstep(coreDist, 0.18, 0.82), 0, 1);

      const idx = (py * size + px) * 4;
      data[idx] = Math.round(outerHalo * 255);
      data[idx + 1] = Math.round(midTongue * 255);
      data[idx + 2] = Math.round(innerCore * 255);
      data[idx + 3] = Math.round(clamp(outerHalo * 1.1, 0, 1) * 255);
    }
  }

  cachedFlameTexture = buildRgbaTexture(size, data);
  return cachedFlameTexture;
}

export function createSmokeBillboardGeometry(): THREE.BufferGeometry {
  return new THREE.PlaneGeometry(2.2, 2.2);
}

export function createFireCoreGeometry(): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(1.9, 2.4);
  geo.translate(0, 1.0, 0);
  return geo;
}

export function createEmberSparkGeometry(): THREE.BufferGeometry {
  const geo = new THREE.OctahedronGeometry(0.32, 0);
  geo.scale(0.65, 0.65, 2.6);
  return geo;
}

export function createEmberSparkMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    toneMapped: false,
    transparent: true,
    opacity: 0.96,
    depthWrite: false,
  });
}

let cachedPropBlurTexture: THREE.DataTexture | null = null;

function getPropBlurTexture(): THREE.DataTexture {
  if (cachedPropBlurTexture) return cachedPropBlurTexture;
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const half = size * 0.5;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (x + 0.5 - half) / half;
      const dy = (y + 0.5 - half) / half;
      const r = Math.hypot(dx, dy);
      const idx = (y * size + x) * 4;
      if (r < 0.14 || r > 0.98) {
        data[idx + 3] = 0;
        continue;
      }
      const theta = Math.atan2(dy, dx);
      const innerFade = THREE.MathUtils.smoothstep(r, 0.14, 0.28);
      const outerFade = 1 - THREE.MathUtils.smoothstep(r, 0.92, 0.98);
      const streak = 0.52 + 0.48 * Math.pow(0.5 + 0.5 * Math.cos(theta * 4), 2);
      const tipRing =
        THREE.MathUtils.smoothstep(r, 0.85, 0.9) * (1 - THREE.MathUtils.smoothstep(r, 0.93, 0.97));
      const baseR = THREE.MathUtils.lerp(28, 224, tipRing * 0.78);
      const baseG = THREE.MathUtils.lerp(31, 176, tipRing * 0.78);
      const baseB = THREE.MathUtils.lerp(34, 32, tipRing * 0.78);
      const alpha = innerFade * outerFade * (0.48 * streak + 0.34 * tipRing);
      data[idx] = Math.round(baseR);
      data[idx + 1] = Math.round(baseG);
      data[idx + 2] = Math.round(baseB);
      data[idx + 3] = Math.round(THREE.MathUtils.clamp(alpha, 0, 1) * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  cachedPropBlurTexture = tex;
  return tex;
}

export function createPropBlurMaterial(initialOpacity = 0.42): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    map: getPropBlurTexture(),
    transparent: true,
    opacity: initialOpacity,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
}

const SMOKE_BILLBOARD_VERT = /* glsl */ `
#include <fog_pars_vertex>
uniform vec3 uSunDir;
varying vec2 vUv;
varying vec3 vInstColor;
varying float vAlpha;
varying vec2 vSunProj;

void main() {
  #ifdef USE_INSTANCING
    vec3 instCenter = instanceMatrix[3].xyz;
    float sx = length(instanceMatrix[0].xyz);
    float sy = length(instanceMatrix[1].xyz);
    float alpha = clamp(length(instanceMatrix[2].xyz), 0.0, 1.0);
    if (sx < 0.0001 || sy < 0.0001 || alpha < 0.001) {
      vUv = uv;
      vInstColor = vec3(1.0);
      vAlpha = 0.0;
      vSunProj = vec2(0.0, 1.0);
      #ifdef USE_FOG
        vFogDepth = 0.0;
      #endif
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float roll = atan(instanceMatrix[0].y, instanceMatrix[0].x);
  #else
    vec3 instCenter = vec3(0.0);
    float sx = 1.0;
    float sy = 1.0;
    float alpha = 1.0;
    float roll = 0.0;
  #endif

  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float c = cos(roll);
  float s = sin(roll);
  vec2 rotPos = vec2(
    position.x * c - position.y * s,
    position.x * s + position.y * c
  );
  vec3 worldPos = instCenter + camRight * (rotPos.x * sx) + camUp * (rotPos.y * sy);
  vec4 mvPosition = viewMatrix * vec4(worldPos, 1.0);
  vUv = uv;
  #ifdef USE_INSTANCING_COLOR
    vInstColor = instanceColor;
  #else
    vInstColor = vec3(1.0);
  #endif
  vAlpha = alpha;
  vec3 sunN = normalize(uSunDir);
  vSunProj = vec2(dot(sunN, camRight), dot(sunN, camUp));
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

export function createSmokePlumeMaterial(
  sunDir?: THREE.Vector3,
  isFlak = false,
): THREE.ShaderMaterial {
  const dir = (sunDir ? sunDir.clone() : new THREE.Vector3(-0.67, 0.44, -0.6)).normalize();
  return new THREE.ShaderMaterial({
    name: isFlak ? 'flak_cloud_billboard' : 'smoke_plume_billboard',
    transparent: true,
    depthWrite: false,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uMap: { value: getSoftCloudTexture() },
        uSunDir: { value: dir },
        uFlakMode: { value: isFlak ? 1.0 : 0.0 },
      },
    ]),
    vertexShader: SMOKE_BILLBOARD_VERT,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform sampler2D uMap;
      uniform float uFlakMode;
      varying vec2 vUv;
      varying vec3 vInstColor;
      varying float vAlpha;
      varying vec2 vSunProj;

      void main() {
        vec4 tex = texture2D(uMap, vUv);
        float alpha = tex.a * vAlpha;
        if (alpha < 0.01) discard;

        vec2 centered = (vUv - 0.5) * 2.0;
        float sunTerm = clamp(dot(centered, vSunProj) * 0.5 + 0.5, 0.0, 1.0);
        float topLit = clamp(vUv.y * 0.62 + sunTerm * 0.38, 0.0, 1.0);
        float shade = mix(0.76, 1.22, topLit) * mix(0.86, 1.08, tex.r);
        vec3 col = vInstColor * shade * mix(1.0, 0.9, uFlakMode);
        col += vec3(0.038, 0.034, 0.028) * smoothstep(0.55, 1.0, topLit) * (1.0 - uFlakMode);

        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
}

export function createExplosionBillboardMaterial(sunDir?: THREE.Vector3): THREE.ShaderMaterial {
  const dir = (sunDir ? sunDir.clone() : new THREE.Vector3(-0.67, 0.44, -0.6)).normalize();
  return new THREE.ShaderMaterial({
    name: 'explosion_fireball_billboard',
    transparent: true,
    depthWrite: false,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uMap: { value: getSoftCloudTexture() },
        uSunDir: { value: dir },
      },
    ]),
    vertexShader: SMOKE_BILLBOARD_VERT,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying vec3 vInstColor;
      varying float vAlpha;

      void main() {
        vec4 tex = texture2D(uMap, vUv);
        float alpha = tex.a * vAlpha;
        if (alpha < 0.01) discard;

        float coreGlow = smoothstep(0.25, 0.95, tex.a);
        vec3 col = vInstColor * mix(0.88, 1.35, coreGlow);
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
}

export function createFireCoreMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'flame_core_billboard',
    transparent: true,
    depthWrite: false,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uFlameMap: { value: getFlameTongueTexture() },
        uOuterColor: { value: new THREE.Color(0xd94b1a) },
        uMidColor: { value: new THREE.Color(0xff9824) },
        uCoreColor: { value: new THREE.Color(0xfff2b2) },
      },
    ]),
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec2 vUv;
      varying vec3 vInstColor;
      varying float vAlpha;

      void main() {
        #ifdef USE_INSTANCING
          vec3 instCenter = instanceMatrix[3].xyz;
          float sx = length(instanceMatrix[0].xyz);
          float sy = length(instanceMatrix[1].xyz);
          float alpha = clamp(length(instanceMatrix[2].xyz), 0.0, 1.0);
          if (sx < 0.0001 || sy < 0.0001 || alpha < 0.001) {
            vUv = uv;
            vInstColor = vec3(1.0);
            vAlpha = 0.0;
            #ifdef USE_FOG
              vFogDepth = 0.0;
            #endif
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float sway = atan(instanceMatrix[0].y, instanceMatrix[0].x) * 0.25;
        #else
          vec3 instCenter = vec3(0.0);
          float sx = 1.0;
          float sy = 1.0;
          float alpha = 1.0;
          float sway = 0.0;
        #endif

        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 toCam = normalize(cameraPosition - instCenter);
        // Upright flame axis blends gently toward camera up so flames stay readable in steep dives.
        vec3 billUp = normalize(mix(vec3(0.0, 1.0, 0.0), camUp, 0.42));
        vec3 rawRight = cross(billUp, toCam);
        vec3 billRight = length(rawRight) > 0.001 ? normalize(rawRight) : camRight;

        float lean = sin(sway) * position.y * 0.22;
        vec3 worldPos = instCenter + billRight * ((position.x + lean) * sx) + billUp * (position.y * sy);
        vec4 mvPosition = viewMatrix * vec4(worldPos, 1.0);
        vUv = uv;
        #ifdef USE_INSTANCING_COLOR
          vInstColor = instanceColor;
        #else
          vInstColor = vec3(1.0);
        #endif
        vAlpha = alpha;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform sampler2D uFlameMap;
      uniform vec3 uOuterColor;
      uniform vec3 uMidColor;
      uniform vec3 uCoreColor;
      varying vec2 vUv;
      varying vec3 vInstColor;
      varying float vAlpha;

      void main() {
        vec4 tex = texture2D(uFlameMap, vUv);
        float alpha = tex.a * vAlpha;
        if (alpha < 0.015) discard;

        vec3 flameCol = mix(uOuterColor, uMidColor, smoothstep(0.12, 0.78, tex.g));
        flameCol = mix(flameCol, uCoreColor, smoothstep(0.18, 0.85, tex.b));
        // Modulate slightly by layer instanceColor while preserving bright hot core.
        flameCol = mix(flameCol * vInstColor * 1.35, uCoreColor * 1.15, tex.b * 0.75);

        gl_FragColor = vec4(flameCol, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
}

export interface BallisticEmber {
  active: boolean;
  bornSec: number;
  lifeSec: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  gravity: number;
}

export interface PlumePuffSeed {
  ox: number;
  oy: number;
  oz: number;
  riseSpeed: number;
  size0: number;
  size1: number;
  lifeSec: number;
  delaySec: number;
  curlAmp: number;
  phase: number;
}

export interface ExplosionPlumeResidue {
  active: boolean;
  id: number;
  x: number;
  y: number;
  z: number;
  bornSec: number;
  maxLifeSec: number;
  puffCount: number;
  puffs: PlumePuffSeed[];
}

export function createBallisticEmberPool(capacity: number): BallisticEmber[] {
  const pool: BallisticEmber[] = [];
  for (let i = 0; i < capacity; i += 1) {
    pool.push({
      active: false,
      bornSec: 0,
      lifeSec: 1,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      size: 1,
      gravity: 18,
    });
  }
  return pool;
}

export function createExplosionResiduePool(
  slotCount: number,
  maxPuffsPerSlot: number,
): ExplosionPlumeResidue[] {
  const pool: ExplosionPlumeResidue[] = [];
  for (let i = 0; i < slotCount; i += 1) {
    const puffs: PlumePuffSeed[] = [];
    for (let j = 0; j < maxPuffsPerSlot; j += 1) {
      puffs.push({
        ox: 0,
        oy: 0,
        oz: 0,
        riseSpeed: 18,
        size0: 3,
        size1: 12,
        lifeSec: 7,
        delaySec: 0,
        curlAmp: 2.5,
        phase: 0,
      });
    }
    pool.push({
      active: false,
      id: -1,
      x: 0,
      y: 0,
      z: 0,
      bornSec: 0,
      maxLifeSec: 8,
      puffCount: 0,
      puffs,
    });
  }
  return pool;
}
