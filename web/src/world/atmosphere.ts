import * as THREE from 'three';

export interface MistUniformRef {
  value: number;
}

export interface Atmosphere {
  group: THREE.Group;
  update(camera: THREE.Camera, simTimeSec: number, mobile: boolean): void;
  setEnabled(enabled: boolean): void;
  registerMistUniform(uniform: MistUniformRef): void;
}

export function createAtmosphere(_sunDirection: THREE.Vector3): Atmosphere {
  // Valley mist is blended directly in terrain and river shaders (0 floating strips, -2 DC).
  const group = new THREE.Group();
  group.name = 'atmosphere';
  const mistUniforms: MistUniformRef[] = [];
  let enabledState = true;

  return {
    group,
    update(_camera: THREE.Camera, _simTimeSec: number, _mobile: boolean): void {
      // No CPU-side geometry animation required for shader-integrated altitude mist.
    },
    setEnabled(enabled: boolean): void {
      enabledState = enabled;
      group.visible = enabled;
      const target = enabled ? 1.0 : 0.0;
      for (const u of mistUniforms) {
        u.value = target;
      }
    },
    registerMistUniform(uniform: MistUniformRef): void {
      uniform.value = enabledState ? 1.0 : 0.0;
      mistUniforms.push(uniform);
    },
  };
}
