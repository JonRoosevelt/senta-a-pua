import * as THREE from 'three';
import { PALETTE } from '../render/palette.ts';

export function createSkyDome(sunDirection: THREE.Vector3): THREE.Mesh {
  const geometry = new THREE.SphereGeometry(7800, 24, 16);

  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uZenithColor: { value: new THREE.Color(PALETTE.skyZenith) },
      uMidColor: { value: new THREE.Color(PALETTE.skyMid) },
      uHorizonColor: { value: new THREE.Color(PALETTE.horizonFog) },
      uSunColor: { value: new THREE.Color(PALETTE.sunColor) },
      uSunDir: { value: sunDirection.clone().normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenithColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      varying vec3 vWorldDir;

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 lowerBlend = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.24, h));
        vec3 sky = mix(lowerBlend, uZenithColor, smoothstep(0.18, 0.72, h));

        vec3 sunDir = normalize(uSunDir);
        float sunAzimuth = max(dot(normalize(dir.xz + vec2(1e-5)), normalize(sunDir.xz)), 0.0);

        // Low morning mist band: exactly uHorizonColor at h = 0 so fogged terrain melts into it,
        // warmed toward the sun azimuth.
        float band = 1.0 - smoothstep(0.0, 0.08, h);
        vec3 warmMist = mix(uHorizonColor, uSunColor, 0.38);
        vec3 mist = mix(uHorizonColor, warmMist, pow(sunAzimuth, 5.0) * smoothstep(0.0, 0.035, h));
        sky = mix(sky, mist, band * band * (3.0 - 2.0 * band));
        sky += uSunColor * pow(sunAzimuth, 8.0) * exp(-h * 26.0) * smoothstep(0.0, 0.02, h) * 0.12;

        float sunDot = max(dot(dir, sunDir), 0.0);
        float sunGlow = pow(sunDot, 18.0) * 0.28 + pow(sunDot, 220.0) * 0.45;
        sky += uSunColor * sunGlow;

        gl_FragColor = vec4(sky, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}

export function updateSkySunDirection(skyDome: THREE.Mesh, sunDir: THREE.Vector3): void {
  const mat = skyDome.material as THREE.ShaderMaterial;
  const uniform = mat.uniforms?.uSunDir as { value: THREE.Vector3 } | undefined;
  if (uniform) {
    uniform.value.copy(sunDir).normalize();
  }
}
