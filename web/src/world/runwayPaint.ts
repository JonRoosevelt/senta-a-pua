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
  pavement?: (pixels: Uint8Array, cols: number, rows: number) => void,
): void {
  const cols = 256;
  const rows = 2048;
  const channels = pavement ? 2 : 1;
  const pixels = new Uint8Array(cols * rows * channels);
  pavement?.(pixels, cols, rows);
  const u = (x: number) => Math.round((x / width + 0.5) * cols);
  const v = (z: number) => Math.round((endZ - z) / (endZ - startZ) * rows);
  for (const { x, z, w, l } of markings) {
    const left = u(x - w / 2);
    const right = u(x + w / 2);
    const bottom = v(z - l / 2);
    for (let row = v(z + l / 2); row < bottom; row++) {
      for (let col = left; col < right; col++) pixels[(row * cols + col) * channels] = 255;
    }
  }
  const mask = new THREE.DataTexture(pixels, cols, rows, pavement ? THREE.RGFormat : THREE.RedFormat);
  mask.generateMipmaps = true;
  mask.minFilter = THREE.LinearMipmapLinearFilter;
  mask.magFilter = THREE.LinearFilter;
  mask.anisotropy = 16;
  mask.needsUpdate = true;
  material.map = mask;
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key + (pavement ? '|runway-concrete-v1' : '|runway-paint-v1');
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.uRunwayPaint = { value: new THREE.Color(color) };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRunwayPaint;')
      .replace('#include <map_fragment>', '')
      .replace('#include <roughnessmap_fragment>', `
        vec2 runway = texture2D(map, vMapUv).rg;
        ${pavement ? 'diffuseColor.rgb *= runway.g * (255.0 / 128.0);' : ''}
        diffuseColor.rgb = mix(diffuseColor.rgb, uRunwayPaint, runway.r);
        #include <roughnessmap_fragment>`);
  };
}
