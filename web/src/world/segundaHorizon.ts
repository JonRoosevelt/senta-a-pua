import { paintVegetation } from './vegetation.ts';
import * as THREE from 'three';
import { SHARED_HORIZON_SUN_DIR } from './poValley.ts';
import { applyValleyMist } from './valleyMist.ts';
import { winterSceneryShadow } from './segundaShadows.ts';

function decemberSkyline() {
  const data = new Uint8Array(1536 * 4);
  function ridge(channel: number, points: [number, number][]) {
    for (let i = 1; i < points.length; i++) {
      const [a, start] = points[i - 1]!;
      const [b, end] = points[i]!;
      for (let x = a; x < b; x += 0.125) {
        const height = THREE.MathUtils.lerp(start, end, (x - a) / (b - a));
        const detail = 0.054 * Math.sin(x * 2.3 + channel) + 0.042 * Math.sin(x * 5.1) + 0.03 * Math.sin(x * 11);
        data[(x + 96) * 32 + channel] = Math.round(Math.max(0, height + detail) * 48);
      }
    }
  }
  // Elevations in degrees above the mist floor, two degrees below eye level on approach.
  ridge(0, [
    [-65, 0], [-54, 1.1], [-47, 1.9], [-43, 2.3], [-40, 2.8], [-38, 2.95],
    [-36, 3.5], [-35.5, 3.91], [-34, 3.72], [-32.625, 4.22], [-31, 3.86], [-30, 3.81],
    [-27, 3.45], [-25, 3.65], [-22, 3.24], [-20, 3.1], [-17, 2.74], [-14, 2.9],
    [-10, 2.38], [-5, 2.89], [1, 2.65], [5, 2.6], [9, 2.91], [13, 2.6],
    [17, 2], [21, 2.12], [25, 2.25], [29, 1.76], [33, 2.21], [37, 1.77], [43, 1.9], [51, 0],
  ]);
  ridge(0, [[54, 0], [59, 1.2], [61, 1], [64, 1.75], [66, 1.9], [70, 0.8], [73, 1.25], [78, 0]]);
  ridge(1, [
    [-56, 0], [-42, 1.75], [-37, 1.26], [-32, 1.5], [-28, 1.37], [-24, 2.16], [-21, 2.34],
    [-17, 1.57], [-12, 1.94], [-8, 1.76], [-2, 1.05], [5, 1.76], [12, 1.38],
    [17, 1.59], [22, 1.3], [26, 1.53], [31, 1.12], [38, 1.38], [47, 0],
  ]);
  ridge(2, [
    [-50, 0], [-38, 1.1], [-33, 0.72], [-25, 1.54], [-20, 1.3], [-16, 1.65],
    [-10, 0.96], [-6, 1.13], [1, 0.57], [8, 1.28], [15, 0.85], [23, 1.12], [39, 0],
  ]);
  for (let i = 0; i < 1536; i++) {
    const x = i / 8;
    data[4 * i + 3] = 128 + 58 * Math.sin(x * 1.7 + Math.sin(x)) + 37 * Math.sin(x * 3.7) + 29 * Math.sin(x * 7.3);
  }
  const map = new THREE.DataTexture(data, 1536, 1);
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

export const decemberRidges = { value: decemberSkyline() };

// Both sides of the far clip plane must resolve to the same output-space color.
export const decemberHorizon = /* glsl */ `
  uniform sampler2D uRidges;
  vec3 winterHorizon(vec3 dir, vec3 haze, vec3 sky, vec3 sun) {
    float y = degrees(asin(clamp(dir.y, -1.0, 1.0))) + 2.0;
    if (y <= 0.0) return haze;
    float x = degrees(atan(dir.x, -dir.z));
    vec4 profile = textureLod(uRidges, vec2((x + 96.0625) / 192.0, 0.5), 0.0);
    vec3 depth = profile.rgb * (255.0 / 48.0) - y / 1.38;
    vec3 cover = smoothstep(vec3(-0.09), vec3(0.09), depth);
    float left = textureLod(uRidges, vec2((x + 1.65 * y + 96.0) / 192.0, 0.5), 0.0).a;
    float right = textureLod(uRidges, vec2((x - 2.2 * y + 96.0) / 192.0, 0.5), 0.0).a;
    float face = mix(left, right, smoothstep(0.25, 0.75, profile.a));
    float snow = smoothstep(0.65, 0.81, face) * smoothstep(2.15, 2.8, y)
               * (1.0 - smoothstep(0.08, 0.85, depth.x));
    float facing = pow(max(0.0, dot(dir.xz, normalize(sun.xz + vec2(0.00001)))), 4.0);
    vec3 peak = vec3(0.38, 0.49, 0.625) + vec3(0.14, 0.12, 0.10) * face;
    peak = mix(peak, vec3(0.91, 0.89, 0.86), 0.72 * snow);
    vec3 warm = haze + vec3(0.05, 0.025, 0.0) + vec3(0.13, 0.061, 0.008) * facing;
    vec3 color = mix(warm, sky, smoothstep(2.2, 7.0, y));
    color = mix(color, mix(peak, warm, 0.45 * smoothstep(0.0, 2.0, depth.x)), cover.x);
    color = mix(color, vec3(0.34, 0.45, 0.565) + 0.055 * face, cover.y);
    color = mix(color, vec3(0.29, 0.405, 0.51), cover.z);
    return mix(haze, color, smoothstep(0.0, 1.22, y) * mix(0.66, 1.0, smoothstep(1.0, 5.2, y)));
  }
`;

export function applyDecemberMist(material: THREE.MeshStandardMaterial) {
  applyValleyMist(material);
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key + '|december-horizon-v3';
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.uRidges = decemberRidges;
    shader.uniforms.uDecemberSun = SHARED_HORIZON_SUN_DIR;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uDecemberSun;\n' + decemberHorizon)
      .replace('#include <fog_fragment>', `
        #ifdef USE_FOG
          float plainMist = smoothstep(220.0, 1450.0, vMistDist) * uMistStrength
            * exp(-max(vMistWorldPos.y, 0.0) * uMistHeightFalloff);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uValleyMistColor, 0.24 * plainMist);
        #endif
        #include <fog_fragment>
        #ifdef USE_FOG
          if (fogFactor > 0.6) {
            vec3 ray = normalize(vMistWorldPos - cameraPosition);
            vec3 distant = winterHorizon(ray, fogColor, fogColor, uDecemberSun);
            gl_FragColor.rgb += (distant - fogColor) * smoothstep(0.6, 1.0, fogFactor);
          }
        #endif
      `);
  };
}

export function shadeDecemberAsset(mesh: THREE.Mesh, schedule?: (work: Generator<void, void>) => void) {
  if (!(mesh.material instanceof THREE.MeshStandardMaterial)) return;
  const local = mesh.material.clone();
  // Cloning preserves flags but drops the other chapter's shader hook.
  delete local.userData.valleyMistPatched;
  if (mesh.name.startsWith('winter_')) local.color.multiplyScalar(0.81);
  if (mesh.name === 'winter_poplar') paintVegetation(local);
  local.roughness = Math.max(0.82, local.roughness);
  local.metalness = Math.min(0.08, local.metalness);
  applyDecemberMist(local);
  const distant = mesh.name === 'winter_farmhouse-lod';
  const compile = local.onBeforeCompile;
  const key = local.customProgramCacheKey();
  local.customProgramCacheKey = () => key + '|winter-masonry-v4-' + distant;
  local.onBeforeCompile = (shader, renderer) => {
    compile.call(local, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <metalnessmap_fragment>', `
      #include <metalnessmap_fragment>
      metalnessFactor = min(metalnessFactor, 0.08);
      roughnessFactor = max(roughnessFactor, 0.82);
      diffuseColor.rgb *= mix(vec3(0.50, 0.51, 0.54), vec3(1.0), smoothstep(0.15, 2.1, vMistWorldPos.y));
    `);
    if (distant) shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      float plaster = smoothstep(0.10, 0.19, diffuseColor.g);
      diffuseColor.rgb *= mix(vec3(0.84, 0.69, 0.68), vec3(1.11, 1.22, 1.36), plaster);
    `);
  };
  mesh.material = local;
  return winterSceneryShadow(local, mesh.name !== 'winter_poplar' && mesh instanceof THREE.InstancedMesh ? mesh : undefined, schedule);
}
