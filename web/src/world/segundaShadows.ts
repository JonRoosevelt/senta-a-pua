import * as THREE from 'three';
import { finishBuild } from './worldBuild.ts';
import { computeSunDirectionTuple } from '../render/palette.ts';
import { SHARED_HORIZON_SUN_DIR } from './poValley.ts';
import { THEATRE_ATMOSPHERE } from './theatreHeights.ts';

const winter = THEATRE_ATMOSPHERE.segunda;
const sun = new THREE.Vector3(...computeSunDirectionTuple(winter.sunElevationDeg, winter.sunAzimuthDeg));
const width = 3072, height = 2048, pitch = 3;
const uv = new THREE.Vector4(1 / (width * pitch), 1 / (height * pitch), 0.5, 0.5);

export function createWinterMask() {
  const pixels = new Uint8Array(width * height);
  const mask = new THREE.DataTexture(pixels, width, height, THREE.RedFormat);
  mask.generateMipmaps = true;
  mask.minFilter = THREE.LinearMipmapLinearFilter;
  mask.magFilter = THREE.LinearFilter;
  mask.anisotropy = 4;
  mask.needsUpdate = true;
  return mask;
}

export function bakeWinterShadows(mask: THREE.DataTexture, root: THREE.Group) {
  finishBuild(buildWinterShadows(mask, root));
}

interface WinterCaster {
  geometry: THREE.BufferGeometry;
  world: THREE.Matrix4;
  instances?: THREE.TypedArray;
}

export function buildWinterShadows(mask: THREE.DataTexture, root: THREE.Group) {
  // Culling can repack instances as soon as the loader returns, before the first bake slice.
  root.updateWorldMatrix(true, true);
  const casters: WinterCaster[] = [];
  for (const child of root.children) {
    child.traverseVisible(mesh => {
      if (!(mesh instanceof THREE.Mesh) || !mesh.castShadow) return;
      const instances = mesh instanceof THREE.InstancedMesh
        ? mesh.instanceMatrix.array.slice(0, mesh.count * 16) : undefined;
      casters.push({ geometry: mesh.geometry, world: mesh.matrixWorld.clone(), instances });
    });
  }
  return rasterizeWinterShadows(mask, casters);
}

function* rasterizeWinterShadows(mask: THREE.DataTexture, casters: WinterCaster[]) {
  // Keep the complete Pisa mask available even on a first upload or context restore mid-bake.
  const pixels = (mask.image.data as Uint8Array).slice();
  const local = new THREE.Matrix4();
  const projection = new THREE.Matrix4().set(
    1 / pitch, -sun.x / (sun.y * pitch), 0, width / 2,
    0, -sun.z / (sun.y * pitch), 1 / pitch, height / 2,
    0, 0, 0, 0,
    0, 0, 0, 1,
  );
  const a = new THREE.Vector2(), b = new THREE.Vector2(), c = new THREE.Vector2();
  const m = local.elements;
  function project(out: THREE.Vector2, vertices: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, i: number) {
    const x = vertices.getX(i), y = vertices.getY(i), z = vertices.getZ(i);
    out.set(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13]);
  }
  function fill(p: THREE.Vector2, q: THREE.Vector2, r: THREE.Vector2) {
    if (p.y > q.y) { const t = p; p = q; q = t; }
    if (q.y > r.y) { const t = q; q = r; r = t; }
    if (p.y > q.y) { const t = p; p = q; q = t; }
    for (let y = Math.max(1, Math.ceil(p.y - 0.5)); y + 0.5 < r.y && y < height - 1; y++) {
      const row = y + 0.5;
      const end = row < q.y ? p : r;
      const u = p.x + (r.x - p.x) * (row - p.y) / (r.y - p.y);
      const v = q.x + (end.x - q.x) * (row - q.y) / (end.y - q.y);
      const lo = Math.min(u, v), hi = Math.max(u, v);
      for (let x = Math.max(1, Math.floor(lo)); x < hi && x < width - 1; x++) {
        const i = y * width + x;
        const span = Math.min(hi, x + 1) - Math.max(lo, x);
        // Both faces of a closed roof contribute. A fine tessellation must not dilute its coverage.
        pixels[i] = Math.min(255, pixels[i]! + Math.round(158 * span));
      }
    }
  }
  let verticesSinceYield = 0;
  for (const { geometry, world, instances } of casters) {
    const boughs = geometry.userData.winterBoughs as THREE.BufferAttribute | undefined;
    const vertices = boughs ?? geometry.getAttribute('position');
    const indices = boughs ? undefined : geometry.index?.array;
    const count = indices?.length ?? vertices.count;
    for (let i = 0; i < (instances?.length ?? 16); i += 16) {
      if (verticesSinceYield >= 12288) {
        yield;
        verticesSinceYield = 0;
      }
      verticesSinceYield += count;
      if (instances) local.fromArray(instances, i);
      else local.identity();
      local.premultiply(world).premultiply(projection);
      for (let j = 0; j < count; j += 3) {
        project(a, vertices, indices?.[j] ?? j);
        project(b, vertices, indices?.[j + 1] ?? j + 1);
        project(c, vertices, indices?.[j + 2] ?? j + 2);
        fill(a, b, c);
      }
    }
  }
  mask.image.data = pixels;
  mask.needsUpdate = true;
}

function winterLights(blend: string) {
  return THREE.ShaderChunk.lights_fragment_begin.replace(
    'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap',
    'float winterLight = ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap',
  ).replace('vDirectionalShadowCoord[ i ] ) : 1.0;', 'vDirectionalShadowCoord[ i ] ) : 1.0;' + blend);
}

export function winterGroundShadow(material: THREE.MeshStandardMaterial, mask: THREE.DataTexture) {
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key + '|winter-shadow-v2';
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.uWinterMask = { value: mask };
    shader.uniforms.uWinterUV = { value: uv };
    shader.uniforms.uBakedSun = { value: sun };
    shader.uniforms.uLiveSun = SHARED_HORIZON_SUN_DIR;
    const lights = winterLights(`
      vec3 winterEdge = 0.5 - abs(vDirectionalShadowCoord[ i ].xyz - 0.5);
      float coverage = smoothstep(0.0, 0.12, min(winterEdge.x, winterEdge.y))
                     * smoothstep(0.06, 0.18, winterEdge.z);
      coverage *= 1.0 - smoothstep(260.0, 410.0, distance(cameraPosition, vMistWorldPos)) * sunMatch;
      winterSunlight = mix(1.0 - winterShade, winterLight, coverage);
      directLight.color *= winterSunlight;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `
        #include <common>
        uniform sampler2D uWinterMask;
        uniform vec4 uWinterUV;
        uniform vec3 uBakedSun, uLiveSun;
      `)
      .replace('#include <lights_fragment_begin>', `
        #define WINTER_GROUND
        float winterSunlight = 1.0;
        #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
          vec2 shadeUV = vMistWorldPos.xz * uWinterUV.xy + uWinterUV.zw;
          float sunMatch = smoothstep(0.998, 0.9999, dot(uBakedSun, uLiveSun));
          float winterShade = texture2D(uWinterMask, shadeUV).r * 0.96 * sunMatch;
        #endif
        ${lights}
      `);
  };
}

function bakeBuildingDepth(mesh: THREE.InstancedMesh, doubleSided: boolean) {
  const size = 160;
  const pixels = new Uint8Array(size * size * mesh.count);
  const texture = new THREE.DataArrayTexture(pixels, size, size, mesh.count);
  texture.format = THREE.RedFormat;
  texture.source.dataReady = false;
  texture.needsUpdate = true;

  const geometry = mesh.geometry;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const center = geometry.boundingBox!.getCenter(new THREE.Vector3());
  const right = new THREE.Vector3().crossVectors(THREE.Object3D.DEFAULT_UP, sun).normalize();
  const up = new THREE.Vector3().crossVectors(sun, right);
  const basis = new THREE.Matrix4().makeBasis(right, up, sun).transpose();
  const matrix = new THREE.Matrix4();
  const box = new THREE.Box3();
  const extent = new THREE.Vector3();
  const span = new THREE.Vector3();
  mesh.updateWorldMatrix(true, false);
  const world = mesh.matrixWorld.clone();
  const instances = mesh.instanceMatrix.array.slice(0, mesh.count * 16);
  function orient(i: number) {
    matrix.fromArray(instances, 16 * i);
    matrix.premultiply(world).setPosition(0, 0, 0).premultiply(basis);
  }
  for (let i = 0; i < mesh.count; i++) {
    orient(i);
    box.copy(geometry.boundingBox!).applyMatrix4(matrix);
    extent.max(box.getSize(span));
  }
  basis.premultiply(new THREE.Matrix4().makeScale(0.96 / extent.x, 0.96 / extent.y, 0.96 / extent.z));

  const vertices = geometry.getAttribute('position');
  const indices = geometry.index?.array;
  const count = indices?.length ?? vertices.count;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  function project(p: THREE.Vector3, j: number) {
    p.fromBufferAttribute(vertices, indices?.[j] ?? j).sub(center).applyMatrix4(matrix).addScalar(0.5);
    p.x = p.x * size - 0.5;
    p.y = p.y * size - 0.5;
  }
  const layerSize = size * size;
  function* rasterize() {
    const bakedOffsets = new Map<string, number>();
    for (let i = 0; i < texture.image.depth; i++) {
      orient(i);
      // orient removes translation. Identical projections still need separate layers for batch packing.
      const key = matrix.elements.join(',');
      const offset = i * layerSize;
      const source = bakedOffsets.get(key);
      if (source !== undefined) {
        pixels.copyWithin(offset, source, source + layerSize);
        continue;
      }
      bakedOffsets.set(key, offset);
      for (let j = 0; j < count; j += 3) {
        if (j % 1536 === 0) yield;
        project(a, j);
        project(b, j + 1);
        project(c, j + 2);
        b.sub(a);
        c.sub(a);
        const area = b.x * c.y - b.y * c.x;
        // Three renders the back faces of single-sided casters into the sun map.
        if (area === 0 || (!doubleSided && area > 0)) continue;
        const x0 = Math.ceil(a.x + Math.min(0, b.x, c.x)), x1 = a.x + Math.max(0, b.x, c.x);
        if (x0 > x1) continue;
        const y0 = Math.ceil(a.y + Math.min(0, b.y, c.y)), y1 = a.y + Math.max(0, b.y, c.y);
        for (let y = y0; y <= y1; y++) {
          const row = offset + y * size;
          const dy = y - a.y;
          const dyCx = dy * c.x, dyBx = dy * b.x;
          for (let x = x0; x <= x1; x++) {
            const dx = x - a.x;
            const u = (dx * c.y - dyCx) / area;
            if (u < 0) continue;
            const v = (dyBx - dx * b.y) / area;
            if (v < 0 || u + v > 1) continue;
            const k = row + x;
            pixels[k] = Math.max(pixels[k]!, Math.round(255 * (a.z + u * b.z + v * c.z)));
          }
        }
      }
    }
    texture.source.dataReady = true;
    texture.needsUpdate = true;
  }
  return { rasterize, texture, center, basis: new THREE.Matrix3().setFromMatrix4(basis),
    layers: Int32Array.from({ length: mesh.count }, (_, i) => i) };
}

const sampleBuildingDepth = /* glsl */ `
  varying vec4 vWinterDepth;
  uniform highp sampler2DArray uWinterDepth;
  uniform vec3 uBakedSun;
  float buildingShade() {
    vec2 p = vWinterDepth.xy * vec2(textureSize(uWinterDepth, 0).xy) - 0.5;
    ivec3 cell = ivec3(floor(p), round(vWinterDepth.w));
    vec4 depths = vec4(
      texelFetch(uWinterDepth, cell, 0).r,
      texelFetch(uWinterDepth, cell + ivec3(1, 0, 0), 0).r,
      texelFetch(uWinterDepth, cell + ivec3(0, 1, 0), 0).r,
      texelFetch(uWinterDepth, cell + ivec3(1, 1, 0), 0).r);
    vec4 shade = smoothstep(vec4(0.002), vec4(0.008), depths - vWinterDepth.z);
    vec2 f = fract(p);
    return mix(mix(shade.x, shade.y, f.x), mix(shade.z, shade.w, f.x), f.y)
         * smoothstep(0.998, 0.9999, dot(uBakedSun, uDecemberSun));
  }
`;

export function winterSceneryShadow(material: THREE.MeshStandardMaterial, building?: THREE.InstancedMesh,
  schedule: (work: Generator<void, void>) => void = finishBuild) {
  const bake = building && bakeBuildingDepth(building, material.side === THREE.DoubleSide);
  if (bake) {
    schedule(bake.rasterize());
    material.addEventListener('dispose', () => bake.texture.dispose());
  }
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key + '|winter-scenery-v1-' + (bake?.layers.length ?? 0);
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    if (bake) {
      shader.uniforms.uWinterDepth = { value: bake.texture };
      shader.uniforms.uWinterCenter = { value: bake.center };
      shader.uniforms.uWinterBasis = { value: bake.basis };
      shader.uniforms.uWinterLayer = { value: bake.layers };
      shader.uniforms.uBakedSun = { value: sun };
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `
        #include <common>
        uniform vec3 uWinterCenter;
        uniform mat3 uWinterBasis;
        uniform int uWinterLayer[${bake.layers.length}];
        varying vec4 vWinterDepth;
      `).replace('#include <shadowmap_vertex>', `
        #include <shadowmap_vertex>
        #if defined(USE_INSTANCING) && defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
          vec3 local = mat3(modelMatrix) * mat3(instanceMatrix) * (transformed - uWinterCenter);
          local += shadowWorldNormal * directionalLightShadows[0].shadowNormalBias;
          vWinterDepth = vec4(uWinterBasis * local + 0.5, float(uWinterLayer[gl_InstanceID]));
        #endif
      `);
      shader.fragmentShader = shader.fragmentShader.replace('#include <lights_pars_begin>', `
        #include <lights_pars_begin>
        #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
        ${sampleBuildingDepth}
        #endif
      `);
    }
    const lights = winterLights(`
      vec3 margin = 0.5 - abs(vDirectionalShadowCoord[ i ].xyz - 0.5);
      float live = smoothstep(0.025, 0.24, min(margin.x, margin.y))
                 * smoothstep(0.06, 0.20, margin.z)
                 * (1.0 - smoothstep(145.0, 340.0, distance(cameraPosition, vMistWorldPos)));
      float distant = 1.0;
      ${bake ? 'if (receiveShadow && live < 1.0) distant -= directionalLightShadow.shadowIntensity * buildingShade();' : ''}
      directLight.color *= mix(distant, winterLight, live);`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_begin>', lights);
  };
  material.needsUpdate = true;
  return bake?.layers;
}
