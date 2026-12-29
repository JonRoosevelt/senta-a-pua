import * as THREE from 'three';
import { createRng } from '../core/rng.ts';
import { SHARED_HORIZON_SUN_DIR } from './poValley.ts';

export function winterCrown(spreading: boolean) {
  const colors: number[] = [];
  const rng = createRng(spreading ? 391 : 727);
  const vertices: number[] = [];
  const boughs: number[] = [];
  function limb(a: THREE.Vector3, b: THREE.Vector3, base: number, tip: number) {
    // At 3 m per texel, crossed tapers carry the trunk and main forks without rasterizing every twig.
    if (base >= 0.009) {
      const r = base * 2.4;
      boughs.push(a.x - r, a.y, a.z, a.x + r, a.y, a.z, b.x, b.y, b.z,
        a.x, a.y, a.z - r, a.x, a.y, a.z + r, b.x, b.y, b.z);
    }
    const axis = b.clone().sub(a).normalize();
    const radial = new THREE.Vector3(axis.y, -axis.x, 0).normalize();
    const ring = (p: THREE.Vector3, r: number) => p.clone().addScaledVector(radial, r).toArray();
    for (let i = 0; i < 3; i++) {
      const lo = ring(a, base);
      const hi = ring(b, tip);
      radial.applyAxisAngle(axis, Math.PI * 2 / 3);
      vertices.push(...lo, ...ring(a, base), ...hi, ...hi, ...ring(a, base), ...ring(b, tip));
    }
  }
  const stem = (y: number) => new THREE.Vector3(y * 0.06, y, -y * 0.04);
  limb(stem(0), stem(0.94), 0.032, 0.003);
  const leaves = new THREE.TetrahedronGeometry(1).getAttribute('position');
  const autumn = createRng(spreading ? 252 : 709);
  const point = new THREE.Vector3();
  for (let i = 0; i < 10; i++) {
    const angle = 2.4 * i + rng.range(-0.45, 0.45);
    const y = (spreading ? 0.19 : 0.29) + i * 0.058;
    const reach = (spreading ? 0.46 : 0.24) * rng.range(0.68, 1.12) * Math.sqrt(1 - y);
    const branch = (origin: THREE.Vector3, yaw: number, length: number, rise: number) =>
      origin.clone().add(new THREE.Vector3(Math.cos(yaw) * length, rise, Math.sin(yaw) * length));
    const bend = branch(stem(y), angle, reach * 0.54, rng.range(0.06, 0.15));
    limb(stem(y), bend, 0.016, 0.009);
    for (const side of [-1, 1]) {
      const yaw = angle + side * rng.range(0.2, 1.05);
      const tip = branch(bend, yaw, reach * 0.6, rng.range(0.09, 0.23));
      limb(bend, tip, 0.009, 0.001);
      const twig = bend.clone().lerp(tip, rng.range(0.25, 0.72));
      limb(twig, branch(twig, yaw + side * 1.5, 0.09, rng.range(0.02, 0.12)), 0.005, 0.001);
      if (side > 0 || i % 3 === 0) {
        const fork = tip.clone().lerp(bend, 0.24);
        limb(fork, branch(fork, yaw - side, 0.075, 0.083), 0.004, 0.0007);
      }
      if (rng.next() < 0.43) {
        while (colors.length < vertices.length) colors.push(1, 1, 1);
        const size = rng.range(0.026, 0.062);
        for (const lobe of [0, 1]) {
          const center = tip.clone().lerp(bend, lobe * autumn.range(0.12, 0.32));
          const turn = new THREE.Euler(autumn.range(-1, 1), yaw, autumn.range(-1.3, 1.3));
          const radius = size * (lobe ? 0.68 : 1);
          const shade = autumn.range(0.66, 1.18);
          for (let j = 0; j < leaves.count; j++) {
            point.fromBufferAttribute(leaves, j).multiplyScalar(radius);
            point.x *= 1.5;
            point.y *= 0.65;
            point.applyEuler(turn).add(center);
            vertices.push(point.x, point.y, point.z);
            colors.push(2.85 * shade, 1.88 * shade, 0.9 * shade);
          }
        }
      }
    }
  }
  while (colors.length < vertices.length) colors.push(1, 1, 1);
  const geometry = new THREE.BufferGeometry();
  geometry.userData.winterBoughs = new THREE.Float32BufferAttribute(boughs, 3);
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export function vergeGrass() {
  const rng = createRng(1209);
  const vertices: number[] = [], colors: number[] = [];
  for (let i = 0; i < 16; i++) {
    const angle = i * 2.4;
    const dx = Math.cos(angle), dz = Math.sin(angle);
    const r = rng.range(0.04, 0.35), w = rng.range(0.009, 0.022);
    const h = rng.range(0.42, 1.06) - r * 0.3;
    const blade = (spread: number, y: number, edge: number) => {
      vertices.push(dx * spread - dz * w * edge + y * y * 0.09, h * y, dz * spread + dx * w * edge);
      colors.push(0.24 + y, 0.29 + y, 0.22 + y * 0.84);
    };
    blade(r, 0, -1); blade(r, 0, 1); blade(r * 1.1, 0.56, 0.62);
    blade(r, 0, -1); blade(r * 1.1, 0.56, 0.62); blade(r * 1.1, 0.56, -0.62);
    blade(r * 1.1, 0.56, -0.62); blade(r * 1.1, 0.56, 0.62); blade(r * 1.48, 1, 0);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export function rushClump() {
  const vertices: number[] = [];
  for (let i = 0; i < 9; i++) {
    const x = Math.sin(i * 2.4) * 0.42;
    const z = Math.cos(i * 2.4) * 0.42;
    vertices.push(x - z * 0.36, 0, z + x * 0.36, x + z * 0.36, 0, z - x * 0.36,
      x * 1.34, 0.68 + (i % 4) * 0.12, z * 1.34);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export function winterWater(material: THREE.MeshStandardMaterial) {
  material.roughness = 0.29;
  material.metalness = 0.08;
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key + '|winter-water-v3';
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.uWinterSun = SHARED_HORIZON_SUN_DIR;
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `
      #include <common>
      uniform vec3 uWinterSun;
      float waveHash(vec2 q) {
        vec3 h = fract(q.xyx * vec3(0.1031, 0.1030, 0.0973));
        h += dot(h, h.yzx + 33.33);
        return fract((h.x + h.y) * h.z);
      }
      float swell(vec2 p) {
        vec2 i = floor(p), f = smoothstep(0.0, 1.0, fract(p));
        return mix(mix(waveHash(i), waveHash(i + vec2(1,0)), f.x),
                   mix(waveHash(i + vec2(0,1)), waveHash(i + 1.0), f.x), f.y) - 0.5;
      }
    `).replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      vec2 p = vMistWorldPos.xz;
      float wind = swell(p * 0.085);
      vec2 chop = vec2(swell(p * vec2(0.74, 0.69) + wind), swell(p * vec2(0.42, 1.12) - wind));
      chop *= 1.0 - smoothstep(0.45, 3.0, length(fwidth(p)));
      vec3 slope = normalize(vec3(chop.x * 0.35 + wind * 0.08, 1.0, chop.y * 0.32 + wind * 0.1));
      normal = mat3(viewMatrix) * slope;
    `).replace('#include <opaque_fragment>', `
      #ifdef USE_FOG
        vec3 ray = normalize(vMistWorldPos - cameraPosition);
        vec3 mirror = reflect(ray, slope);
        vec3 sky = mix(pow(fogColor, vec3(2.2)), vec3(0.14, 0.32, 0.58), smoothstep(0.0, 0.58, mirror.y));
        float glare = max(dot(mirror, uWinterSun), 0.0);
        float shade = smoothstep(0.038, 0.14, diffuseColor.b);
        #ifdef WINTER_GROUND
          glare *= 0.75 + 0.25 * winterSunlight;
          sky *= mix(vec3(0.46, 0.57, 0.72), vec3(1.0), winterSunlight);
        #endif
        float fresnel = pow(1.0 - clamp(dot(-ray, slope), 0.0, 1.0), 3.0);
        outgoingLight = mix(outgoingLight, sky, shade * (0.32 + 0.57 * fresnel));
        outgoingLight += vec3(1.0, 0.77, 0.43) * shade * (0.29 * pow(glare, 16.0) + 1.65 * pow(glare, 145.0));
      #endif
      #include <opaque_fragment>
    `);
  };
}

export function winterFlock() {
  const geometry = new THREE.BufferGeometry();
  const vertices = new THREE.BufferAttribute(new Float32Array(4 * 3 * 9), 3);
  geometry.setAttribute('position', vertices);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0xe9dfca, side: THREE.DoubleSide }));
  mesh.name = 'winter_geese';
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 22);
  function fly(time: number) {
    const turn = time * 0.21;
    mesh.position.set(-1133 + 30 * Math.cos(turn), 4 + Math.sin(turn), 270 + 74 * Math.sin(turn));
    mesh.rotation.y = Math.atan2(-30 * Math.sin(turn), 74 * Math.cos(turn));
    for (let i = 0; i < 4; i++) {
      const x = [0, -4, 5, -9][i]!;
      const z = -i * 3.8;
      const y = Math.sin(i + time * 2) * 0.5;
      const flap = Math.sin(time * 17 + i * 1.7) * 0.83;
      vertices.set([x - 0.22, y, z - 0.6, x, y, z + 1, x + 0.22, y, z - 0.6], i * 27);
      for (const side of [-1, 1]) {
        vertices.set([x, y, z + 0.35, x + side * 1.4, y + flap, z - 0.4, x, y, z - 0.35],
          i * 27 + (side < 0 ? 9 : 18));
      }
    }
    vertices.needsUpdate = true;
    geometry.computeVertexNormals();
  }
  fly(0);
  return { mesh, fly };
}
