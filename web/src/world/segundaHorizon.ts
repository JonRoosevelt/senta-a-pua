import * as THREE from 'three';
import { applyValleyMist } from './valleyMist.ts';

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
  vec3 winterHorizon(vec3 dir, vec3 haze, vec3 sky) {
    float y = degrees(asin(dir.y)) + 2.0;
    if (y <= 0.0) return haze;
    float x = degrees(atan(dir.x, -dir.z));
    vec4 profile = textureLod(uRidges, vec2((x + 96.0625) / 192.0, 0.5), 0.0);
    vec3 depth = profile.rgb * (255.0 / 48.0) - y;
    vec3 cover = smoothstep(vec3(-0.09), vec3(0.09), depth);
    float left = textureLod(uRidges, vec2((x + 1.65 * y + 96.0) / 192.0, 0.5), 0.0).a;
    float right = textureLod(uRidges, vec2((x - 2.2 * y + 96.0) / 192.0, 0.5), 0.0).a;
    float face = mix(left, right, smoothstep(0.25, 0.75, profile.a));
    float snow = smoothstep(0.65, 0.81, face) * smoothstep(2.15, 2.8, y)
               * (1.0 - smoothstep(0.08, 0.85, depth.x));
    vec3 peak = vec3(0.53, 0.58, 0.68) + 0.055 * face;
    peak = mix(peak, vec3(0.91, 0.89, 0.86), 0.72 * snow);
    vec3 warm = haze + vec3(0.075, 0.06, 0.05);
    vec3 color = mix(warm, sky, smoothstep(2.2, 7.0, y));
    color = mix(color, mix(peak, warm, 0.45 * smoothstep(0.0, 2.0, depth.x)), cover.x);
    color = mix(color, vec3(0.565, 0.60, 0.68) + 0.028 * face, cover.y);
    color = mix(color, vec3(0.635, 0.65, 0.705), cover.z);
    return mix(haze, color, smoothstep(0.0, 1.36, y));
  }
`;

export function applyDecemberMist(material: THREE.MeshStandardMaterial) {
  applyValleyMist(material);
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key + '|december-horizon-v1';
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.uRidges = decemberRidges;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + decemberHorizon)
      .replace('#include <fog_fragment>', `
        #include <fog_fragment>
        #ifdef USE_FOG
          if (fogFactor > 0.6) {
            vec3 ray = normalize(vMistWorldPos - cameraPosition);
            vec3 distant = winterHorizon(ray, fogColor, fogColor);
            gl_FragColor.rgb += (distant - fogColor) * smoothstep(0.6, 1.0, fogFactor);
          }
        #endif
      `);
  };
}

export function shadeDecemberAsset(mesh: THREE.InstancedMesh) {
  if (!(mesh.material instanceof THREE.MeshStandardMaterial)) return;
  const local = mesh.material.clone();
  // Cloning preserves flags but drops the other chapter's shader hook.
  delete local.userData.valleyMistPatched;
  if (mesh.name.startsWith('winter_')) local.color.multiplyScalar(0.78);
  local.roughness = Math.max(0.82, local.roughness);
  local.metalness = Math.min(0.08, local.metalness);
  applyDecemberMist(local);
  mesh.material = local;
}
