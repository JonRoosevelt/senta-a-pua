import * as THREE from 'three';

export interface MarkingRect {
  x: number;
  z: number;
  w: number;
  l: number;
}

// Filter paint and asphalt together so subpixel lines never compete for depth.
export function applyRunwayPaint(
  material: THREE.MeshStandardMaterial, color: number, width: number,
  startZ: number, endZ: number, markings: MarkingRect[],
): void {
  const cols = 256;
  const rows = 2048;
  const pixels = new Uint8Array(cols * rows);
  const u = (x: number) => Math.round((x / width + 0.5) * cols);
  const v = (z: number) => Math.round((endZ - z) / (endZ - startZ) * rows);
  for (const { x, z, w, l } of markings) {
    const left = u(x - w / 2);
    const right = u(x + w / 2);
    const bottom = v(z - l / 2);
    for (let row = v(z + l / 2); row < bottom; row++) {
      pixels.fill(255, row * cols + left, row * cols + right);
    }
  }
  const mask = new THREE.DataTexture(pixels, cols, rows, THREE.RedFormat);
  mask.generateMipmaps = true;
  mask.minFilter = THREE.LinearMipmapLinearFilter;
  mask.magFilter = THREE.LinearFilter;
  mask.anisotropy = 16;
  mask.needsUpdate = true;
  material.map = mask;
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key + '|runway-paint-v1';
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.uRunwayPaint = { value: new THREE.Color(color) };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRunwayPaint;')
      .replace('#include <map_fragment>', '')
      .replace('#include <roughnessmap_fragment>', `
        diffuseColor.rgb = mix(diffuseColor.rgb, uRunwayPaint, texture2D(map, vMapUv).r);
        #include <roughnessmap_fragment>`);
  };
}
