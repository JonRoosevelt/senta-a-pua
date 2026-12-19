import * as THREE from 'three';
import { WORLD_CONFIG } from '../core/config.ts';
import { LIGHTING_CONFIG, PALETTE } from '../render/palette.ts';
import { getPiaveCenterZ, samplePoValleyHeight } from './poValley.ts';

export interface Atmosphere {
  group: THREE.Group;
  update(camera: THREE.Camera, simTimeSec: number, mobile: boolean): void;
  setEnabled(enabled: boolean): void;
}

const RIVER_WATER_Y = 0.35;
const SHEET_SEGS_X = 48;
const SHEET_SEGS_V = 4;
const SHEET_X_MIN = -2600;
const SHEET_X_MAX = 2600;
const MOBILE_SHEETS = 2;
const DESKTOP_BANKS = 32;
const MOBILE_BANKS = 16;

// Desktop draws all three layers; mobile draws the first two via drawRange, so order matters.
const SHEET_LAYERS = [
  { width: 420, height: 5.0, zOffset: 0, peakAlpha: 0.26, seed: 0.0, flow: 2.2 },
  { width: 300, height: 8.5, zOffset: 26, peakAlpha: 0.2, seed: 37.3, flow: 3.1 },
  { width: 260, height: 10.0, zOffset: -34, peakAlpha: 0.14, seed: 71.9, flow: 1.4 },
] as const;

const NOISE_GLSL = /* glsl */ `
  float mistHash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float mistNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = mistHash(i);
    float b = mistHash(i + vec2(1.0, 0.0));
    float c = mistHash(i + vec2(0.0, 1.0));
    float d = mistHash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }
  float mistFbm(vec2 p, float octaves) {
    float sum = 0.0;
    float amp = 0.5;
    float norm = 0.0;
    for (int i = 0; i < 3; i++) {
      if (float(i) >= octaves) break;
      sum += amp * mistNoise(p);
      norm += amp;
      p = p * 2.03 + vec2(17.1, 9.2);
      amp *= 0.5;
    }
    return sum / norm;
  }
`;

function srgbColor(hex: number): THREE.Color {
  return new THREE.Color(hex).convertLinearToSRGB();
}

function sharedUniforms(sunDir: THREE.Vector3) {
  return {
    uTime: { value: 0 },
    uOctaves: { value: 3 },
    uSunDir: { value: sunDir.clone().normalize() },
    uCoolMist: { value: new THREE.Color(0xc9d6dc) },
    uWarmMist: { value: new THREE.Color(0xf2e4c8) },
    uFogColor: { value: srgbColor(PALETTE.horizonFog) },
    uFogNear: { value: LIGHTING_CONFIG.fogNear },
    uFogFar: { value: LIGHTING_CONFIG.fogFar },
    uBridge: {
      value: new THREE.Vector2(
        WORLD_CONFIG.landmarks.piaveBridgePos.x,
        WORLD_CONFIG.landmarks.piaveBridgePos.z,
      ),
    },
  };
}

type SharedUniforms = ReturnType<typeof sharedUniforms>;

function createMistSheets(uniforms: SharedUniforms): THREE.Mesh {
  const vertsPerLayer = (SHEET_SEGS_X + 1) * (SHEET_SEGS_V + 1);
  const indicesPerLayer = SHEET_SEGS_X * SHEET_SEGS_V * 6;
  const layerCount = SHEET_LAYERS.length;
  const positions = new Float32Array(vertsPerLayer * layerCount * 3);
  const uvs = new Float32Array(vertsPerLayer * layerCount * 2);
  const sheet = new Float32Array(vertsPerLayer * layerCount * 3);
  const indices: number[] = [];

  SHEET_LAYERS.forEach((layer, l) => {
    const base = l * vertsPerLayer;
    for (let i = 0; i <= SHEET_SEGS_X; i += 1) {
      const u = i / SHEET_SEGS_X;
      const x = SHEET_X_MIN + (SHEET_X_MAX - SHEET_X_MIN) * u;
      const centerZ = getPiaveCenterZ(x) + layer.zOffset;
      const y = RIVER_WATER_Y + layer.height + Math.sin(x * 0.0041 + l * 1.7) * 1.1;
      for (let j = 0; j <= SHEET_SEGS_V; j += 1) {
        const v = j / SHEET_SEGS_V;
        const k = base + i * (SHEET_SEGS_V + 1) + j;
        positions[k * 3] = x;
        positions[k * 3 + 1] = y;
        positions[k * 3 + 2] = centerZ + (v - 0.5) * layer.width;
        uvs[k * 2] = u;
        uvs[k * 2 + 1] = v;
        sheet[k * 3] = layer.peakAlpha;
        sheet[k * 3 + 1] = layer.seed;
        sheet[k * 3 + 2] = layer.flow;
      }
    }
    for (let i = 0; i < SHEET_SEGS_X; i += 1) {
      for (let j = 0; j < SHEET_SEGS_V; j += 1) {
        const a = base + i * (SHEET_SEGS_V + 1) + j;
        const b = a + SHEET_SEGS_V + 1;
        indices.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('aSheet', new THREE.BufferAttribute(sheet, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  geometry.userData.indicesPerLayer = indicesPerLayer;

  const material = new THREE.ShaderMaterial({
    name: 'piave_mist_sheets',
    transparent: true,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide,
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec3 aSheet;
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec3 vSheet;
      varying float vFogDepth;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vec4 mv = viewMatrix * world;
        vUv = uv;
        vWorld = world.xyz;
        vSheet = aSheet;
        vFogDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOctaves;
      uniform vec3 uSunDir;
      uniform vec3 uCoolMist;
      uniform vec3 uWarmMist;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform vec2 uBridge;
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec3 vSheet;
      varying float vFogDepth;
      ${NOISE_GLSL}
      void main() {
        float peakAlpha = vSheet.x;
        float seed = vSheet.y;
        float flow = vSheet.z;

        vec2 p = vWorld.xz * 0.0042 + vec2(uTime * flow * 0.0042 + seed, seed * 0.37);
        float n = mistFbm(p, uOctaves);
        float swell = mistNoise(vWorld.xz * 0.0011 - vec2(uTime * 0.0009, seed));
        float density = smoothstep(0.3, 0.8, n * 0.8 + swell * 0.35 - 0.04);

        float across = smoothstep(0.0, 0.3, vUv.y) * smoothstep(1.0, 0.7, vUv.y);
        float along = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x);
        // Thin the mist over the bridge piers so the bomb targets stay readable.
        float bridgeClear = mix(0.45, 1.0, smoothstep(50.0, 170.0, abs(vWorld.x - uBridge.x)));

        vec3 toFrag = vWorld - cameraPosition;
        float dist = length(toFrag);
        vec3 viewDir = toFrag / max(dist, 0.001);
        float nearFade = smoothstep(18.0, 120.0, dist);
        float grazing = mix(1.0, 1.3, 1.0 - abs(viewDir.y));

        float alpha = peakAlpha * density * across * along * bridgeClear * nearFade * grazing;
        if (alpha < 0.002) discard;

        float forward = pow(max(dot(viewDir, normalize(uSunDir)), 0.0), 3.0);
        float warm = clamp(0.3 + forward * 0.55 + (n - 0.5) * 0.5, 0.0, 1.0);
        gl_FragColor = vec4(mix(uCoolMist, uWarmMist, warm), alpha);

        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, smoothstep(uFogNear, uFogFar, vFogDepth));
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'atmosphere_piave_mist';
  mesh.renderOrder = 2;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}

interface BankSpot {
  x: number;
  y: number;
  z: number;
  scale: number;
  alpha: number;
  ground: number;
}

function distToBridgeDeck(x: number, z: number): number {
  const { x: bx, z: bz } = WORLD_CONFIG.landmarks.piaveBridgePos;
  const dz = Math.max(0, Math.abs(z - bz) - 170);
  return Math.hypot(x - bx, dz);
}

function placeMistBanks(): BankSpot[] {
  let s = 0x5eed1944;
  const rand = (min: number, max: number): number => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return min + (s / 4294967296) * (max - min);
  };

  const river: BankSpot[] = [];
  for (let guard = 0; river.length < 18 && guard < 400; guard += 1) {
    const x = rand(-900, 900);
    const z = THREE.MathUtils.clamp(getPiaveCenterZ(x) + rand(-240, 240), 2200, 2950);
    const scale = rand(140, 320);
    if (distToBridgeDeck(x, z) < 120 + scale * 0.35) continue;
    const ground = Math.max(RIVER_WATER_Y, samplePoValleyHeight(x, z));
    river.push({ x, y: ground + rand(6, 18), z, scale, alpha: rand(0.06, 0.16), ground });
  }

  const approach: BankSpot[] = [];
  for (let guard = 0; approach.length < 14 && guard < 400; guard += 1) {
    const x = rand(-500, 500);
    // Keep the centre lane down the runway heading and along the x = 80 railway clear.
    if (Math.abs(x) < 130 || Math.abs(x - 80) < 120) continue;
    const z = rand(700, 2000);
    const ground = samplePoValleyHeight(x, z);
    approach.push({
      x,
      y: ground + rand(8, 16),
      z,
      scale: rand(140, 280),
      alpha: rand(0.06, 0.14),
      ground,
    });
  }

  // Interleave so the mobile prefix (first MOBILE_BANKS) still covers both zones.
  const out: BankSpot[] = [];
  for (let i = 0; i < Math.max(river.length, approach.length); i += 1) {
    if (river[i]) out.push(river[i]!);
    if (approach[i]) out.push(approach[i]!);
  }
  return out.slice(0, DESKTOP_BANKS);
}

function createMistBanks(uniforms: SharedUniforms): THREE.InstancedMesh {
  const spots = placeMistBanks();
  const geometry = new THREE.PlaneGeometry(1, 1);
  const params = new Float32Array(spots.length * 3);
  spots.forEach((spot, i) => {
    params[i * 3] = (i * 0.618034) % 1;
    params[i * 3 + 1] = spot.alpha;
    params[i * 3 + 2] = spot.ground;
  });
  geometry.setAttribute('aBank', new THREE.InstancedBufferAttribute(params, 3));

  const material = new THREE.ShaderMaterial({
    name: 'valley_mist_banks',
    transparent: true,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide,
    uniforms,
    vertexShader: /* glsl */ `
      uniform float uTime;
      attribute vec3 aBank;
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec3 vBank;
      varying float vFogDepth;
      varying float vLife;
      varying float vNear;
      void main() {
        float scale = length(instanceMatrix[0].xyz);
        vec3 center = instanceMatrix[3].xyz;

        // Each bank drifts 240 m along +X/+Z and fades out before it wraps.
        float phase = fract(uTime / 160.0 + aBank.x);
        center += vec3(0.8, 0.0, 0.6) * (phase - 0.5) * 240.0;
        vLife = sin(phase * 3.14159265);

        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 world = center + camRight * position.x * scale + camUp * position.y * scale * 0.42;

        vNear = smoothstep(scale * 0.3, scale * 0.95, distance(cameraPosition, center));
        vec4 mv = viewMatrix * vec4(world, 1.0);
        vUv = uv;
        vWorld = world;
        vBank = aBank;
        vFogDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOctaves;
      uniform vec3 uSunDir;
      uniform vec3 uCoolMist;
      uniform vec3 uWarmMist;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform vec2 uBridge;
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec3 vBank;
      varying float vFogDepth;
      varying float vLife;
      varying float vNear;
      ${NOISE_GLSL}
      void main() {
        vec2 c = (vUv - 0.5) * 2.0;
        float r = length(c * vec2(1.0, 1.15));
        float body = 1.0 - smoothstep(0.25, 1.0, r);
        float n = mistFbm(vUv * 3.2 + vec2(vBank.x * 41.0 + uTime * 0.012, vBank.x * 17.0), uOctaves);
        float density = body * mix(0.5, 1.0, smoothstep(0.25, 0.75, n));

        float groundFade = smoothstep(vBank.z - 1.0, vBank.z + 8.0, vWorld.y);
        float bz = max(0.0, abs(vWorld.z - uBridge.y) - 170.0);
        float bridgeClear = mix(0.15, 1.0, smoothstep(40.0, 180.0, length(vec2(vWorld.x - uBridge.x, bz))));
        float runwayClear = smoothstep(380.0, 620.0, vWorld.z);

        vec3 toFrag = vWorld - cameraPosition;
        float dist = length(toFrag);
        float nearFade = smoothstep(25.0, 150.0, dist) * vNear;

        float alpha = vBank.y * density * groundFade * bridgeClear * runwayClear * nearFade * vLife;
        if (alpha < 0.002) discard;

        vec3 viewDir = toFrag / max(dist, 0.001);
        float forward = pow(max(dot(viewDir, normalize(uSunDir)), 0.0), 3.0);
        float warm = clamp(0.35 + forward * 0.5 + (n - 0.5) * 0.4, 0.0, 1.0);
        gl_FragColor = vec4(mix(uCoolMist, uWarmMist, warm), alpha);

        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, smoothstep(uFogNear, uFogFar, vFogDepth));
      }
    `,
  });

  const mesh = new THREE.InstancedMesh(geometry, material, spots.length);
  const m = new THREE.Matrix4();
  spots.forEach((spot, i) => {
    m.makeScale(spot.scale, spot.scale, spot.scale).setPosition(spot.x, spot.y, spot.z);
    mesh.setMatrixAt(i, m);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.name = 'atmosphere_mist_banks';
  // Quads are expanded and drifted in the vertex shader, so CPU bounds would be wrong.
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}

export function createAtmosphere(sunDirection: THREE.Vector3): Atmosphere {
  const uniforms = sharedUniforms(sunDirection);
  const group = new THREE.Group();
  group.name = 'atmosphere';

  const sheets = createMistSheets(uniforms);
  const banks = createMistBanks(uniforms);
  const indicesPerLayer = sheets.geometry.userData.indicesPerLayer as number;
  const desktopBankCount = banks.count;
  group.add(sheets, banks);

  let lastMobile: boolean | null = null;

  return {
    group,
    update(_camera: THREE.Camera, simTimeSec: number, mobile: boolean): void {
      uniforms.uTime.value = simTimeSec;
      if (mobile === lastMobile) return;
      lastMobile = mobile;
      uniforms.uOctaves.value = mobile ? 2 : 3;
      sheets.geometry.setDrawRange(
        0,
        mobile ? indicesPerLayer * MOBILE_SHEETS : indicesPerLayer * SHEET_LAYERS.length,
      );
      banks.count = mobile ? Math.min(MOBILE_BANKS, desktopBankCount) : desktopBankCount;
    },
    setEnabled(enabled: boolean): void {
      group.visible = enabled;
    },
  };
}
