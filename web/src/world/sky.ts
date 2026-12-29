import * as THREE from 'three';
import { PALETTE } from '../render/palette.ts';
import { decemberHorizon, decemberRidges } from './segundaHorizon.ts';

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
      uSunDisc: { value: 0 },
      uDecember: { value: false },
      uRidges: decemberRidges,
      uMistWarmth: { value: 1 },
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
      uniform float uSunDisc;
      uniform bool uDecember;
      ${decemberHorizon}
      float winterWisp(vec2 delta, vec2 size, float slope) {
        vec2 p = vec2(delta.x, delta.y - slope * delta.x) / size;
        p.y *= clamp(1.0 - 0.65 * p.x, 0.55, 1.65);
        return 1.0 - smoothstep(0.0, 1.0, dot(p, p));
      }

      float winterClouds(vec3 dir) {
        // Intersect a horizontal layer so long strokes stay straight across a wide field of view.
        vec2 p = mat2(0.94, 0.34, -0.34, 0.94) * dir.xz / dir.y;
        float cover = winterWisp(p - vec2(2.4, 4.2), vec2(1.62, 0.22), -0.08);
        cover = max(cover, winterWisp(p - vec2(-0.55, 3.64), vec2(0.71, 0.085), 0.06));
        cover = max(cover, winterWisp(p - vec2(-2.7, 5.65), vec2(1.05, 0.15), 0.02));
        cover = max(cover, winterWisp(p - vec2(2.85, -4.0), vec2(1.26, 0.19), 0.13));
        cover = max(cover, winterWisp(p - vec2(-0.2, -5.4), vec2(1.8, 0.13), -0.06));
        cover = max(cover, winterWisp(p.yx - vec2(-0.6, -4.7), vec2(1.37, 0.16), -0.18));
        cover = max(cover, winterWisp(p - vec2(-3.65, 2.8), vec2(1.92, 0.32), 0.18));
        cover = max(cover, winterWisp(p - vec2(0.92, 4.53), vec2(2.3, 0.42), -0.07));
        cover = max(cover, winterWisp(p - vec2(0.35, -3.76), vec2(2.46, 0.35), 0.09));
        cover = max(cover, winterWisp(p.yx - vec2(1.2, 4.1), vec2(2.1, 0.29), 0.14));
        if (cover == 0.0) return 0.0;
        float grain = textureLod(uRidges, vec2(0.5 + dot(p, vec2(0.023, 0.032)), 0.5), 0.0).a;
        float streak = textureLod(uRidges, vec2(0.5 + dot(p, vec2(-0.012, 0.041)), 0.5), 0.0).a;
        return smoothstep(0.06, 1.0, cover * (0.25 + 0.62 * grain + 0.55 * streak));
      }
      uniform float uMistWarmth;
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
        vec3 warmMist = mix(uHorizonColor, uSunColor, 0.38 * uMistWarmth);
        vec3 mist = mix(uHorizonColor, warmMist, pow(sunAzimuth, 5.0) * smoothstep(0.0, 0.035, h));
        sky = mix(sky, mist, band * band * (3.0 - 2.0 * band));
        sky += uSunColor * pow(sunAzimuth, 8.0) * exp(-h * 26.0) * smoothstep(0.0, 0.02, h) * 0.12 * uMistWarmth;

        float sunDot = max(dot(dir, sunDir), 0.0);
        float sunGlow = pow(sunDot, 18.0) * 0.28 + pow(sunDot, 220.0) * 0.45;
        if (uDecember) sunGlow = 0.17 * pow(sunDot, 28.0) + 0.62 * pow(sunDot, 340.0);
        sky += uSunColor * (sunGlow + uSunDisc * smoothstep(0.99988, 0.99994, sunDot));

        gl_FragColor = vec4(sky, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        // Three applies terrain fog in output space, after tone mapping.
        if (uDecember && dir.y < 0.09) {
          vec3 haze = linearToOutputTexel(vec4(uHorizonColor, 1.0)).rgb;
          gl_FragColor.rgb = winterHorizon(dir, haze, gl_FragColor.rgb, sunDir);
        } else if (uDecember && dir.y > 0.14 && dir.y < 0.34) {
          float cloud = winterClouds(dir) * smoothstep(0.14, 0.17, h) * (1.0 - smoothstep(0.29, 0.34, h));
          vec3 ice = mix(vec3(0.85, 0.91, 0.98), vec3(1.0, 0.88, 0.73), sunAzimuth * sunAzimuth);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, ice, 0.39 * cloud);
        }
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

export interface SkyPaletteColors {
  zenith: number;
  mid: number;
  horizon: number;
  sun: number;
  sunDisc?: number;
  december?: boolean;
  mistWarmth?: number;
}

export function updateSkyColors(skyDome: THREE.Mesh, colors: SkyPaletteColors): void {
  const mat = skyDome.material as THREE.ShaderMaterial;
  const u = mat.uniforms as
    | {
        uZenithColor?: { value: THREE.Color };
        uMidColor?: { value: THREE.Color };
        uHorizonColor?: { value: THREE.Color };
        uSunColor?: { value: THREE.Color };
        uDecember?: { value: boolean };
        uSunDisc?: { value: number };
        uMistWarmth?: { value: number };
      }
    | undefined;
  if (!u) return;
  u.uZenithColor?.value.setHex(colors.zenith);
  u.uMidColor?.value.setHex(colors.mid);
  u.uHorizonColor?.value.setHex(colors.horizon);
  u.uSunColor?.value.setHex(colors.sun);
  if (u.uMistWarmth) u.uMistWarmth.value = colors.mistWarmth ?? 1;
  if (u.uDecember) u.uDecember.value = colors.december ?? false;
  if (u.uSunDisc) u.uSunDisc.value = colors.sunDisc ?? 0;
}

export function createPaintedSky(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    uniforms: {
      panorama: { value: null },
      piave: { value: false },
      horizonDrop: { value: 0 },
      afternoon: { value: false },
      azimuth: { value: 0 },
      pole: { value: new THREE.Color() },
      haze: { value: new THREE.Color() },
    },
    vertexShader: `
      varying vec3 direction;
      void main() {
        direction = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D panorama;
      uniform bool piave;
      uniform float horizonDrop;
      uniform bool afternoon;
      uniform float azimuth;
      uniform vec3 pole;
      uniform vec3 haze;
      varying vec3 direction;

      float relief(float x) {
        vec2 samples = fract(sin(floor(x) + vec2(0.0, 1.0)) * 4375.5);
        return mix(samples.x, samples.y, smoothstep(0.0, 1.0, fract(x))) - 0.5;
      }

      void main() {
        vec3 dir = normalize(direction);
        float longitude = abs(dir.y) > 0.99999 ? 0.0 : atan(dir.x, dir.z);
        // Bring the flanking summits into the approach view while keeping both headings fixed.
        if (piave) longitude += 0.44 * sin(longitude) + 0.21 * sin(2.0 * longitude);
        float u = 0.5 + (azimuth - longitude) / 6.2831853;
        float height = dir.y + (piave ? horizonDrop + 0.019 : 0.0);
        if (afternoon) height += horizonDrop;
        float v = asin(clamp(height, 0.0, 1.0)) / 1.5707963;
        if (piave) {
          float approach = smoothstep(-0.5, 0.75, dir.z);
          float bearing = fract(u + 0.5) - 0.5;
          float hills = 5.7 + 1.9 * relief(27.0 * bearing) + 0.7 * relief(83.0 * bearing);
          float scale = mix(hills, 3.35, approach);
          v = scale * v / (1.0 + (scale - 1.0) * v);
        }
        if (afternoon) {
          u += 0.09 * sin(-longitude) - 0.143;
          float flank = smoothstep(0.06, 0.5, abs(dir.x));
          float base = mix(0.084, 0.098, flank);
          v = base + (1.0 - base) * 2.8 * v / (1.0 + 1.8 * v);
        }
        // Longitude jumps by a full turn at -Z. Wrap its derivatives before mip selection.
        vec2 uvSky = vec2(u, v);
        vec2 dx = dFdx(uvSky);
        vec2 dy = dFdy(uvSky);
        dx.x -= floor(dx.x + 0.5);
        dy.x -= floor(dy.x + 0.5);
        vec3 color = textureGrad(panorama, uvSky, dx, dy).rgb;
        if (piave) {
          float mist = mix(0.34, 0.14, smoothstep(-0.6, 0.7, dir.z));
          color = mix(haze, color, smoothstep(0.0, mist, v));
        }
        if (afternoon) {
          float cloud = smoothstep(0.13, 0.49, color.r);
          float highlight = smoothstep(0.49, 0.93, color.r);
          vec3 blue = color * vec3(0.11, 0.4, 0.8);
          vec3 shade = color * vec3(0.59, 0.54, 0.84);
          color = mix(blue, mix(shade, color * vec3(1.22, 0.98, 0.78), highlight), cloud);
          color = mix(haze, color, smoothstep(0.0, 0.013, height));
        }
        color = mix(color, pole, smoothstep(0.97778, 1.0, v));
        gl_FragColor = vec4(mix(haze, color, smoothstep(-0.06, 0.0, height)), 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}
