import { readFileSync } from 'node:fs';
import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { afterEach, expect, it, vi } from 'vitest';
import { landscapeBatch, type Species } from '../src/world/landscape.ts';
import { pruneMarchTree } from '../src/world/prologueWorld.ts';
import { shadeDecemberAsset } from '../src/world/segundaHorizon.ts';
import { shadeCoast, hayStook } from '../src/world/suffolkWorld.ts';
import { paintVegetation } from '../src/world/vegetation.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function parse(file: string) {
  const bytes = new Uint8Array(readFileSync('public/assets/' + file + '.glb'));
  return new GLTFLoader().parseAsync(bytes.buffer, '');
}

it('shares a retried atlas across December, March and the coast without editing cached models', async () => {
  vi.stubGlobal('document', { baseURI: 'https://test.invalid/' });
  const image = new T.Texture();
  let release!: (map: T.Texture) => void;
  const delayed = new Promise<T.Texture>(resolve => { release = resolve; });
  const requests = vi.spyOn(T.TextureLoader.prototype, 'loadAsync')
    .mockRejectedValueOnce(new Error('offline')).mockReturnValue(delayed);
  const fallback = new T.MeshStandardMaterial({ vertexColors: true });
  paintVegetation(fallback);
  const winter = (await parse('winter-poplar')).scene.children[0] as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
  expect(fallback.map).toBeNull();
  expect(fallback.vertexColors).toBe(true);
  const trees = new T.InstancedMesh(winter.geometry, winter.material, 1);
  trees.name = 'winter_poplar';
  shadeDecemberAsset(trees);
  const samples: Species[] = ['poplar', 'broadleaf', 'dune-grass', 'low-shrub', 'turf-revetment',
    'coastal-canopy', 'coastal-pine-spread', 'coastal-pine-upright'];
  const files = await Promise.all(samples.map(id => parse('wave25/' + id)));
  const load = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async url =>
    files[samples.findIndex(id => url.endsWith('/' + id + '.glb'))]!);
  const group = new T.Group();
  const batch = landscapeBatch(group, () => 0, mesh => {
    if (['grove-poplar', 'grove-broadleaf'].includes(mesh.name)) pruneMarchTree(mesh);
    else shadeCoast(mesh, 0);
  });
  samples.forEach((id, i) => batch.plant(id, i * 50, 0, 1, 0));
  batch.load();
  await Promise.all(load.mock.results.map(result => result.value));
  const plants = samples.map(id => group.getObjectByName('grove-' + id) as T.InstancedMesh<T.BufferGeometry, T.MeshStandardMaterial>);
  const mapped = [trees.material, ...plants.filter(p => p.name !== 'grove-coastal-canopy').map(p => p.material)];
  expect(mapped.every(m => !m.map && m.vertexColors)).toBe(true);
  expect(plants[2]!.material.side).toBe(T.DoubleSide);
  expect(plants[2]!.geometry.index).toBeTruthy();
  expect(trees.material.customProgramCacheKey()).toContain('december-horizon');
  const { straw } = hayStook();
  release(image);
  await vi.waitFor(() => expect(straw.map).toBe(image));
  expect(mapped.every(m => m.map === image && m.version > 0)).toBe(true);
  expect(plants[5]!.material.map).toBeNull();
  expect(plants[5]!.geometry.hasAttribute('uv')).toBe(false);
  expect(image).toMatchObject({ flipY: false, colorSpace: T.SRGBColorSpace, wrapS: T.ClampToEdgeWrapping,
    wrapT: T.ClampToEdgeWrapping, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter, magFilter: T.LinearFilter });
  expect(winter.material.map).toBeNull();
  const again = new T.Group();
  const autumn = landscapeBatch(again, () => 0);
  autumn.plant('poplar', 0, 0, 1, 0);
  autumn.plant('coastal-pine-spread', 50, 0, 1, 0);
  autumn.load();
  await Promise.resolve();
  for (const i of [0, 6]) {
    const raw = (files[i]!.scene.children[0] as T.Mesh).geometry;
    const fresh = (await parse('wave25/' + samples[i])).scene.children[0] as T.Mesh;
    expect(raw.getAttribute('color').array).toEqual(fresh.geometry.getAttribute('color').array);
    expect(raw.getAttribute('uv').array).toEqual(fresh.geometry.getAttribute('uv').array);
    expect(plants[i]!.geometry).not.toBe(raw);
    expect((again.getObjectByName(plants[i]!.name) as T.InstancedMesh).geometry).toBe(raw);
  }
  expect(load).toHaveBeenCalledTimes(samples.length);
  expect(requests.mock.calls.map(([url]) => url)).toEqual(['./assets/vegetation.png', './assets/vegetation.png']);
});

it('retries a missing plant and wraps one full binding around each stook face', async () => {
  vi.stubGlobal('document', { baseURI: 'https://retry.invalid/' });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(T.TextureLoader.prototype, 'loadAsync').mockResolvedValue(new T.Texture());
  const source = await parse('wave25/low-shrub');
  const load = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockRejectedValueOnce(new Error('offline')).mockResolvedValue(source);
  const group = new T.Group(), missing = vi.fn();
  const batch = landscapeBatch(group, () => 0, undefined, missing);
  batch.plant('low-shrub', 0, 0, 1, 0);
  batch.load();
  await vi.waitFor(() => expect(missing).toHaveBeenCalledWith('low-shrub'));
  expect(group.children).toHaveLength(0);
  batch.load();
  await vi.waitFor(() => expect(group.children).toHaveLength(1));
  expect(load).toHaveBeenCalledTimes(2);
  const uv = hayStook().sheaf.getAttribute('uv');
  for (let i = 0; i < 42; i += 6) {
    const u = Array.from({ length: 6 }, (_, j) => uv.getX(i + j));
    expect(Math.max(...u) - Math.min(...u)).toBeCloseTo(93 / 512);
    expect(u.every(x => x > 0.25 && x < 0.5)).toBe(true);
  }
});
