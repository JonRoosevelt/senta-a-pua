import * as THREE from 'three';
import { PALETTE } from '../render/palette.ts';

export const SHARED_VALLEY_MIST = { value: 1.0 };

const valleyMistColorSrgb = new THREE.Color(PALETTE.valleyMist).convertLinearToSRGB();

export function applyValleyMist(
  material: THREE.Material | THREE.Material[],
  mistUniform: { value: number } = SHARED_VALLEY_MIST,
): void {
  const list = Array.isArray(material) ? material : [material];
  for (const mat of list) {
    if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
    if (mat.userData.valleyMistPatched) continue;
    mat.userData.valleyMistPatched = true;

    const prevCompile = mat.onBeforeCompile;
    const prevKeyFn = mat.customProgramCacheKey;
    mat.customProgramCacheKey = () => {
      const base = typeof prevKeyFn === 'function' ? prevKeyFn.call(mat) : '';
      return `${base}|valley-mist-v13`;
    };
    mat.onBeforeCompile = (shader, renderer) => {
      if (typeof prevCompile === 'function') {
        prevCompile.call(mat, shader, renderer);
      }
      shader.uniforms.uValleyMistColor = { value: valleyMistColorSrgb };
      shader.uniforms.uMistStrength = mistUniform;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vMistWorldPos;')
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
vec4 mistWorld = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  mistWorld = instanceMatrix * mistWorld;
#endif
vMistWorldPos = (modelMatrix * mistWorld).xyz;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform vec3 uValleyMistColor;
uniform float uMistStrength;
varying vec3 vMistWorldPos;`,
        )
        .replace(
          '#include <fog_fragment>',
          `float vMistDist = length(cameraPosition - vMistWorldPos);
float vMistRamp = smoothstep(35.0, 140.0, vMistDist) * 0.18
                + smoothstep(110.0, 1050.0, vMistDist) * 0.76;
float vMist = exp(-max(0.0, vMistWorldPos.y - 18.0) * 0.0085)
            * vMistRamp * uMistStrength;
gl_FragColor.rgb = mix(gl_FragColor.rgb, uValleyMistColor, clamp(vMist, 0.0, 0.92));
#include <fog_fragment>`,
        );
    };
    mat.needsUpdate = true;
  }
}

export function applyValleyMistToObject(
  root: THREE.Object3D,
  mistUniform: { value: number } = SHARED_VALLEY_MIST,
): void {
  root.traverse((child) => {
    if (child instanceof THREE.Mesh && child.material) {
      applyValleyMist(child.material, mistUniform);
    }
  });
}
