import * as THREE from 'three';
import { PALETTE } from '../render/palette.ts';
import { DEFAULT_LIVE_TUNING } from '../tuning/tuningSchema.ts';

export const SHARED_VALLEY_MIST = { value: DEFAULT_LIVE_TUNING.mistStrength };

const valleyMistColorSrgb = new THREE.Color(PALETTE.valleyMist).convertLinearToSRGB();

export const SHARED_VALLEY_MIST_UNIFORMS = {
  uMistStrength: SHARED_VALLEY_MIST,
  uMistCloseBase: { value: DEFAULT_LIVE_TUNING.mistCloseBase },
  uMistFarRamp: { value: 0.44 },
  uMistHeightFalloff: { value: DEFAULT_LIVE_TUNING.mistHeightFalloff },
  uMistBaseY: { value: 14.0 },
  uMistCap: { value: 0.62 },
  uValleyMistColor: { value: valleyMistColorSrgb },
};

export interface ValleyMistParams {
  colorHex: number;
  strength: number;
  closeBase: number;
  farRamp: number;
  heightFalloff: number;
  baseY: number;
  cap: number;
}

export function setValleyMistUniforms(params: ValleyMistParams): void {
  SHARED_VALLEY_MIST_UNIFORMS.uValleyMistColor.value.setHex(params.colorHex).convertLinearToSRGB();
  SHARED_VALLEY_MIST.value = params.strength;
  SHARED_VALLEY_MIST_UNIFORMS.uMistCloseBase.value = params.closeBase;
  SHARED_VALLEY_MIST_UNIFORMS.uMistFarRamp.value = params.farRamp;
  SHARED_VALLEY_MIST_UNIFORMS.uMistHeightFalloff.value = params.heightFalloff;
  SHARED_VALLEY_MIST_UNIFORMS.uMistBaseY.value = params.baseY;
  SHARED_VALLEY_MIST_UNIFORMS.uMistCap.value = params.cap;
}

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
      return `${base}|valley-mist-v15-t2`;
    };
    mat.onBeforeCompile = (shader, renderer) => {
      if (typeof prevCompile === 'function') {
        prevCompile.call(mat, shader, renderer);
      }
      shader.uniforms.uValleyMistColor = SHARED_VALLEY_MIST_UNIFORMS.uValleyMistColor;
      shader.uniforms.uMistStrength = mistUniform;
      shader.uniforms.uMistCloseBase = SHARED_VALLEY_MIST_UNIFORMS.uMistCloseBase;
      shader.uniforms.uMistFarRamp = SHARED_VALLEY_MIST_UNIFORMS.uMistFarRamp;
      shader.uniforms.uMistHeightFalloff = SHARED_VALLEY_MIST_UNIFORMS.uMistHeightFalloff;
      shader.uniforms.uMistBaseY = SHARED_VALLEY_MIST_UNIFORMS.uMistBaseY;
      shader.uniforms.uMistCap = SHARED_VALLEY_MIST_UNIFORMS.uMistCap;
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
uniform float uMistCloseBase;
uniform float uMistFarRamp;
uniform float uMistHeightFalloff;
uniform float uMistBaseY;
uniform float uMistCap;
varying vec3 vMistWorldPos;`,
        )
        .replace(
          '#include <fog_fragment>',
          `float vMistDist = length(cameraPosition - vMistWorldPos);
float vMistRamp = smoothstep(50.0, 220.0, vMistDist) * uMistCloseBase
                + smoothstep(320.0, 2200.0, vMistDist) * uMistFarRamp;
float vMist = exp(-max(0.0, vMistWorldPos.y - uMistBaseY) * uMistHeightFalloff)
            * vMistRamp * uMistStrength;
gl_FragColor.rgb = mix(gl_FragColor.rgb, uValleyMistColor, clamp(vMist, 0.0, uMistCap));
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
