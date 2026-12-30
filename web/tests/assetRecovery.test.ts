import { readFileSync } from 'node:fs';
import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { afterEach, expect, it, vi } from 'vitest';
import { AssetLoader, type AssetManifest } from '../src/render/assetLoader.ts';
import { paintedScene, sceneryFailures } from '../src/render/assetRecovery.ts';
import { createSentaAPuaPlaque, createWavingFlagMesh } from '../src/world/airfieldFlags.ts';
import { crossingMaterial } from '../src/world/crossings.ts';
import { routeMaterial } from '../src/world/routeProps.ts';
import { paintVegetation } from '../src/world/vegetation.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('rejects every missing declared embedded slot and accepts untextured materials', async () => {
  const manifest: AssetManifest = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8'));
  const loader = new GLTFLoader().register(() => ({ name: 'embedded', loadTexture: async () => new T.Texture() }));
  for (const [id, { url }] of Object.entries(manifest.assets)) {
    const bytes = readFileSync('public/' + url);
    const json = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
    if (json.images?.some((image: { uri?: string }) => image.uri)) continue;
    const gltf = await loader.parseAsync(new Uint8Array(bytes).buffer, '');
    const scene = paintedScene(gltf);
    const seen = new Set<T.MeshStandardMaterial>();
    scene.traverse(node => {
      if (!(node instanceof T.Mesh) || seen.has(node.material)) return;
      const paint = node.material as T.MeshStandardMaterial;
      seen.add(paint);
      for (const key of ['map', 'roughnessMap', 'metalnessMap', 'normalMap'] as const) {
        const texture = paint[key];
        if (!texture) continue;
        paint[key] = null;
        expect(() => paintedScene(gltf), id + ' ' + paint.name + ' ' + key).toThrow('Missing texture');
        paint[key] = texture;
      }
    });
    expect(seen.size, id).toBeGreaterThan(0);
  }
});

it('keeps solid flags through decode failure and repaints surviving surfaces once on retry', async () => {
  vi.stubGlobal('document', {});
  vi.stubGlobal('Image', class {});
  const loader = new AssetLoader();
  let blocked = true;
  const images = vi.spyOn(T.TextureLoader.prototype, 'loadAsync').mockImplementation(async url => {
    if (blocked && url.startsWith('./assets/')) throw new Error('offline');
    const map = new T.Texture();
    if (url.includes('brazil')) map.image = { decode: async () => { if (blocked) throw new Error('decode'); } };
    return map;
  });
  const flag = (kind: 'usa_1944' | 'brazil_1944') =>
    createWavingFlagMesh({ x: 0, groundY: 0, z: 0, flag: kind }).material as T.MeshStandardMaterial;
  const a = flag('brazil_1944'), b = flag('brazil_1944'), usa = flag('usa_1944');
  const plaque = createSentaAPuaPlaque({ x: 0, groundY: 0, z: 0 });
  const emblem = (plaque.getObjectByName('senta_a_pua_plaque_emblem') as T.Mesh).material as T.MeshStandardMaterial;
  const road = routeMaterial(), bank = crossingMaterial('bank'), leaf = new T.MeshBasicMaterial();
  paintVegetation(leaf);
  const discarded = crossingMaterial('dust');
  discarded.dispose();
  await vi.waitFor(() => expect(sceneryFailures.size).toBe(5));
  expect(usa.map && emblem.map).toBeTruthy();
  expect(a.color.getHex()).toBe(0x1b7a3d);
  expect([a, b, road, bank, leaf].every(m => !m.map)).toBe(true);
  images.mockClear();
  blocked = false;
  loader.retryFailed();
  loader.retryFailed();
  await vi.waitFor(() => expect([a, b, road, bank, leaf].every(m => m.map)).toBe(true));
  expect(a.map).toBe(b.map);
  expect(a.color.getHex()).toBe(0xffffff);
  expect(a.map).toMatchObject({ anisotropy: 4, colorSpace: T.SRGBColorSpace });
  expect(discarded.map).toBeNull();
  expect(images.mock.calls.map(([url]) => url).sort()).toEqual([
    './assets/bank.png', './assets/route.png', './assets/vegetation.png', './emblems/flag_brazil_1944.png',
  ]);
  loader.dispose();
});
