import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

export function flightBlurStrength(speed: number, mobile: boolean): number {
  return THREE.MathUtils.smoothstep(speed, 40, 65) * (mobile ? 0.006 : 0.009);
}

export function createFlightBlur(renderer: THREE.WebGLRenderer, mobile: boolean) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const frame = { value: new THREE.FramebufferTexture(1, 1) };
  const strength = { value: 0 };
  const quad = new FullScreenQuad(new THREE.ShaderMaterial({
    uniforms: { frame, strength },
    depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D frame;
      uniform float strength;
      varying vec2 vUv;
      void main() {
        vec2 radial = vUv - 0.5;
        float edge = smoothstep(0.33, 0.5, abs(radial.x));
        if (edge == 0.0) discard;
        vec2 stepUv = radial * strength * edge;
        gl_FragColor = texture2D(frame, vUv) * 0.5
          + (texture2D(frame, vUv - stepUv) + texture2D(frame, vUv + stepUv)) * 0.25;
      }`,
  }));
  return (speed: number) => {
    strength.value = flightBlurStrength(speed, mobile);
    if (!strength.value || reduced.matches) return;
    const { width, height } = renderer.domElement;
    if (frame.value.image.width !== width || frame.value.image.height !== height) {
      frame.value.dispose();
      frame.value = new THREE.FramebufferTexture(width, height);
      frame.value.minFilter = frame.value.magFilter = THREE.LinearFilter;
    }
    renderer.copyFramebufferToTexture(frame.value);
    const { autoClear } = renderer;
    const { autoReset } = renderer.info;
    renderer.autoClear = renderer.info.autoReset = false;
    try {
      quad.render(renderer);
    } finally {
      renderer.autoClear = autoClear;
      renderer.info.autoReset = autoReset;
    }
  };
}
