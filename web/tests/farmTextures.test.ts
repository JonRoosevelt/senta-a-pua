import { readFileSync } from 'node:fs';
import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { afterEach, expect, it, vi } from 'vitest';
import { AssetLoader } from '../src/render/assetLoader.ts';

const ids = ['winter-outbuilding', 'winter-smoking-farmhouse', 'winter-farmhouse-lod'];

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function loadFarms(mobile: boolean) {
  const loader = new AssetLoader({ mobile });
  vi.spyOn(loader, 'loadManifest').mockResolvedValue(JSON.parse(readFileSync('public/assets/manifest.json', 'utf8')));
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(function (this: GLTFLoader, url) {
    return this.parseAsync(new Uint8Array(readFileSync('public/' + url)).buffer, T.LoaderUtils.extractUrlBase(url));
  });
  vi.stubGlobal('self', globalThis);
  const images = vi.spyOn(T.TextureLoader.prototype, 'load').mockImplementation((url, onLoad) => {
    const bytes = readFileSync('public/' + url);
    expect(bytes.readUInt32BE()).toBe(0x89504e47);
    const texture = new T.Texture();
    onLoad?.(texture);
    return texture;
  });
  return { loader, images };
}

it.each([true, false])('shares farm maps across a cold shed, batches and Gym clones (mobile %s)', async mobile => {
  const { loader, images } = loadFarms(mobile);
  const group = new T.Group();
  const batches = await Promise.all(ids.map(id => loader.loadInstancedAsset(id,
    [{ pos: { x: 0, y: 0, z: 0 }, rotY: 0 }], group, undefined, { localMaterial: true })));
  const paints = batches.map(batch => batch!.material as T.MeshStandardMaterial);
  const { object } = await loader.loadAssetOrProxy(ids[0]!, () => new T.Group());
  const original = (object.getObjectByProperty('isMesh', true) as T.Mesh).material as T.MeshStandardMaterial;
  expect(new Set([...paints, original]).size).toBe(4);
  expect(original.userData.sceneryMatteClamped).toBeUndefined();
  expect(images).toHaveBeenCalledTimes(3);
  expect(original.map!.colorSpace).toBe(T.SRGBColorSpace);
  expect(original.roughnessMap).toBe(original.metalnessMap);
  const dispose = vi.fn();
  for (const key of ['map', 'normalMap', 'roughnessMap'] as const) {
    const texture = original[key]!;
    for (const paint of paints) expect(paint[key]).toBe(texture);
    const mips = !mobile || key !== 'roughnessMap';
    expect(texture.generateMipmaps).toBe(mips);
    expect(texture.minFilter).toBe(mips ? T.LinearMipmapLinearFilter : T.LinearFilter);
    texture.addEventListener('dispose', dispose);
  }
  for (const paint of paints) paint.dispose();
  expect(dispose).not.toHaveBeenCalled();
  loader.dispose();
  await Promise.resolve();
  expect(dispose).toHaveBeenCalledTimes(3);
});

it('keeps the proxy on a failed farm image and retries only the missing map', async () => {
  const { loader, images } = loadFarms(true);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  images.mockImplementationOnce((_, _load, _progress, fail) => {
    fail?.(new Error('offline'));
    return new T.Texture();
  });
  const load = () => loader.loadAssetOrProxy(ids[0]!, () => new T.Group());
  expect((await load()).source).toBe('proxy');
  expect((await load()).source).toBe('glb');
  expect(images).toHaveBeenCalledTimes(4);
  loader.dispose();
});
