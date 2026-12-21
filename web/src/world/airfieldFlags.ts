import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applyValleyMist } from './valleyMist.ts';

export const SHARED_FLAG_TIME = { value: 0 };

export type FlagKind = 'brazil_1944' | 'usa_1944';

export interface FlagpoleSpec {
  readonly x: number;
  readonly groundY: number;
  readonly z: number;
  readonly flag: FlagKind;
  readonly yaw?: number;
  readonly name?: string;
}

export interface PlaqueOptions {
  readonly x: number;
  readonly groundY: number;
  readonly z: number;
  readonly rotY?: number;
  readonly freestanding?: boolean;
  readonly centerY?: number;
  readonly name?: string;
}

const FLAG_TEXTURE_URLS: Readonly<Record<FlagKind, string>> = {
  brazil_1944: './emblems/flag_brazil_1944.png',
  usa_1944: './emblems/flag_usa_1944.png',
};

const EMBLEM_SENTA_A_PUA_URL = './emblems/emblem_senta_a_pua.png';

const textureCache = new Map<string, THREE.Texture>();

function createSolidFallbackTexture(hex: number): THREE.DataTexture {
  const c = new THREE.Color(hex);
  const data = new Uint8Array([
    Math.round(c.r * 255),
    Math.round(c.g * 255),
    Math.round(c.b * 255),
    255,
  ]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function loadEmblemTexture(url: string, fallbackHex: number): THREE.Texture {
  const cached = textureCache.get(url);
  if (cached) return cached;
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    const fallback = createSolidFallbackTexture(fallbackHex);
    textureCache.set(url, fallback);
    return fallback;
  }
  const loader = new THREE.TextureLoader();
  const tex = loader.load(url);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  textureCache.set(url, tex);
  return tex;
}

function normalizeColoredGeometry(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const out = geo.index ? geo.toNonIndexed() : geo.clone();
  geo.dispose();
  out.deleteAttribute('uv');
  if (!out.attributes.normal) {
    out.computeVertexNormals();
  }
  const count = out.attributes.position!.count;
  const col = new THREE.Color(hex);
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    arr[i * 3] = col.r;
    arr[i * 3 + 1] = col.g;
    arr[i * 3 + 2] = col.b;
  }
  out.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return out;
}

export function buildFlagpoleParts(
  x: number,
  groundY: number,
  z: number,
): THREE.BufferGeometry[] {
  const plinth = new THREE.CylinderGeometry(0.45, 0.55, 0.4, 8);
  plinth.translate(x, groundY + 0.2, z);

  const shaft = new THREE.CylinderGeometry(0.08, 0.14, 10.6, 8);
  shaft.translate(x, groundY + 5.5, z);

  const finial = new THREE.SphereGeometry(0.16, 8, 6);
  finial.translate(x, groundY + 10.92, z);

  return [
    normalizeColoredGeometry(plinth, 0x9a968e),
    normalizeColoredGeometry(shaft, 0xbfc4c9),
    normalizeColoredGeometry(finial, 0xd4a843),
  ];
}

export function createWavingFlagMesh(spec: FlagpoleSpec): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(2.4, 1.5, 12, 6);
  geo.translate(1.2, 0, 0);

  const fallbackHex = spec.flag === 'brazil_1944' ? 0x1b7a3d : 0x243b6b;
  const map = loadEmblemTexture(FLAG_TEXTURE_URLS[spec.flag], fallbackHex);
  const mat = new THREE.MeshStandardMaterial({
    map,
    roughness: 0.88,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  const prevKey = mat.customProgramCacheKey;
  mat.customProgramCacheKey = () => {
    const base = typeof prevKey === 'function' ? prevKey.call(mat) : '';
    return `${base}|flag-flutter-v1`;
  };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = SHARED_FLAG_TIME;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
float flagWave = sin(uv.x * 7.5 - uTime * 5.2) * 0.16 * uv.x
               + sin(uv.x * 13.0 - uTime * 8.4 + uv.y * 2.0) * 0.04 * uv.x;
transformed.z += flagWave;`,
      );
  };
  applyValleyMist(mat);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = spec.name ?? `airfield_flag_${spec.flag}`;
  const yaw = spec.yaw ?? 0;
  mesh.rotation.y = yaw;
  mesh.position.set(
    spec.x + Math.cos(yaw) * 0.08,
    spec.groundY + 9.85,
    spec.z - Math.sin(yaw) * 0.08,
  );
  mesh.castShadow = true;
  mesh.receiveShadow = false;
  return mesh;
}

export function createFlagpolesGroup(
  specs: ReadonlyArray<FlagpoleSpec>,
  name = 'airfield_flagpoles',
): THREE.Group {
  const group = new THREE.Group();
  group.name = name;
  if (specs.length === 0) return group;

  const poleParts: THREE.BufferGeometry[] = [];
  for (const spec of specs) {
    poleParts.push(...buildFlagpoleParts(spec.x, spec.groundY, spec.z));
  }
  const mergedPoles = mergeGeometries(poleParts, false);
  for (const p of poleParts) p.dispose();
  if (!mergedPoles) {
    throw new Error('Failed to merge flagpole geometries');
  }
  const poleMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.55,
    metalness: 0.25,
    flatShading: true,
  });
  applyValleyMist(poleMat);
  const polesMesh = new THREE.Mesh(mergedPoles, poleMat);
  polesMesh.name = `${name}_poles`;
  polesMesh.castShadow = true;
  polesMesh.receiveShadow = true;
  group.add(polesMesh);

  for (const spec of specs) {
    group.add(createWavingFlagMesh(spec));
  }

  return group;
}

export function createSentaAPuaPlaque(options: PlaqueOptions): THREE.Group {
  const group = new THREE.Group();
  group.name = options.name ?? 'senta_a_pua_plaque';
  const freestanding = options.freestanding ?? true;
  const centerY = options.centerY ?? (freestanding ? 3.6 : 3.25);

  const frameParts: THREE.BufferGeometry[] = [];
  const backing = new THREE.BoxGeometry(3.44, 3.44, 0.1);
  backing.translate(0, centerY, 0);
  frameParts.push(normalizeColoredGeometry(backing, 0x3b3a36));

  const topTrim = new THREE.BoxGeometry(3.56, 0.14, 0.16);
  topTrim.translate(0, centerY + 1.72, 0.01);
  frameParts.push(normalizeColoredGeometry(topTrim, 0x5c4a38));

  const botTrim = new THREE.BoxGeometry(3.56, 0.14, 0.16);
  botTrim.translate(0, centerY - 1.72, 0.01);
  frameParts.push(normalizeColoredGeometry(botTrim, 0x5c4a38));

  if (freestanding) {
    const postH = centerY + 1.75;
    for (const px of [-1.42, 1.42]) {
      const post = new THREE.BoxGeometry(0.18, postH + 0.3, 0.18);
      post.translate(px, postH * 0.5 - 0.15, -0.06);
      frameParts.push(normalizeColoredGeometry(post, 0x4b3d30));
    }
    const basePlinth = new THREE.BoxGeometry(3.6, 0.28, 0.65);
    basePlinth.translate(0, 0.14, -0.04);
    frameParts.push(normalizeColoredGeometry(basePlinth, 0x8b867d));
  }

  const mergedFrame = mergeGeometries(frameParts, false);
  for (const p of frameParts) p.dispose();
  if (!mergedFrame) {
    throw new Error('Failed to merge Senta a Pua plaque frame');
  }
  const frameMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.05,
    flatShading: true,
  });
  applyValleyMist(frameMat);
  const frameMesh = new THREE.Mesh(mergedFrame, frameMat);
  frameMesh.name = `${group.name}_frame`;
  frameMesh.castShadow = true;
  frameMesh.receiveShadow = true;
  group.add(frameMesh);

  const emblemTex = loadEmblemTexture(EMBLEM_SENTA_A_PUA_URL, 0x1b5e20);
  const emblemMat = new THREE.MeshStandardMaterial({
    map: emblemTex,
    transparent: true,
    alphaTest: 0.15,
    roughness: 0.85,
    metalness: 0.0,
  });
  applyValleyMist(emblemMat);
  const faceGeo = new THREE.PlaneGeometry(3.2, 3.2);
  const faceMesh = new THREE.Mesh(faceGeo, emblemMat);
  faceMesh.name = `${group.name}_emblem`;
  faceMesh.position.set(0, centerY, 0.11);
  faceMesh.castShadow = false;
  faceMesh.receiveShadow = true;
  group.add(faceMesh);

  group.position.set(options.x, options.groundY, options.z);
  group.rotation.y = options.rotY ?? 0;
  return group;
}

export function updateAirfieldFlags(simTimeSec: number): void {
  SHARED_FLAG_TIME.value = simTimeSec;
}
