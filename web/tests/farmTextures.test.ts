import { readFileSync } from 'node:fs';
import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { afterEach, expect, it, vi } from 'vitest';
import { createMunitionsHangar } from '../src/world/prologueWorld.ts';
import { createPisa } from '../src/world/segundaPisa.ts';
import { createAirfieldStructures } from '../src/world/airfieldProps.ts';
import { createSuffolkWorld } from '../src/world/suffolkWorld.ts';
import { AssetLoader } from '../src/render/assetLoader.ts';

const ids = ['winter-outbuilding', 'winter-smoking-farmhouse', 'winter-farmhouse-lod'];

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function sceneryLoader(mobile: boolean) {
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
  const { loader, images } = sceneryLoader(mobile);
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

it.each(['winter-outbuilding', 'tower'])('keeps the proxy on a failed %s image and retries only the missing map', async id => {
  const { loader, images } = sceneryLoader(true);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  images.mockImplementationOnce((_, _load, _progress, fail) => {
    fail?.(new Error('offline'));
    return new T.Texture();
  });
  const load = () => loader.loadAssetOrProxy(id, () => new T.Group());
  expect((await load()).source).toBe('proxy');
  expect((await load()).source).toBe('glb');
  expect(images).toHaveBeenCalledTimes(4);
  loader.dispose();
});

it('shares three mipmapped field maps across six models and confines target paint to Suzzara', async () => {
  const { loader, images } = sceneryLoader(true);
  const model = async (id: string) => (await loader.loadAssetOrProxy(id, () => { throw new Error(id); })).object;
  const piave = createAirfieldStructures(loader);
  const pisa = createPisa(loader);
  const target = createMunitionsHangar(0, 0, model);
  target.setDestroyed(true);
  const all = new T.Group().add(piave, pisa, target.intact, target.ruin);
  await vi.waitFor(() => {
    for (const id of ['tower', 'pisa_tower', 'hangar01', 'hangar02', 'pisa_hangars', 'bay', 'ruin']) {
      expect(all.getObjectByName(id), id).toBeDefined();
    }
  });
  const paint = (root: T.Object3D, name: string) => (root.getObjectByName(name) as T.Mesh).material as T.MeshStandardMaterial;
  const master = paint(piave, 'hangar01');
  expect(master.color.getHex()).toBe(0xffffff);
  expect(paint(target.intact, 'hangar01').color.getHex()).toBe(0x9ca981);
  expect(paint(target.intact, 'bay').color.getHex()).toBe(0xffffff);
  expect(images.mock.calls.map(([url]) => url).sort()).toEqual(['./assets/field-normal.png', './assets/field-orm.png', './assets/field-paint.png']);
  for (const key of ['map', 'normalMap', 'roughnessMap'] as const) {
    expect(master[key]).toMatchObject({ generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter });
    for (const id of ['tower', 'pisa_tower', 'hangar02', 'pisa_hangars', 'bay', 'ruin']) {
      expect(paint(all, id)[key]).toBe(master[key]);
    }
  }
  expect(pisa.getObjectByName('pisa_tower_fallback')!.visible).toBe(false);
  expect(pisa.getObjectByName('pisa_windsock')!.visible).toBe(true);
  expect(pisa.getObjectByName('pisa_landmarks')!.visible).toBe(true);
  const tower = new T.Box3().setFromObject(pisa.getObjectByName('pisa_tower')!);
  expect(tower.getCenter(new T.Vector3()).toArray()).toEqual([2740, 28, -390]);
  expect(tower.max.y).toBe(56);
  expect(target.intact.visible).toBe(false);
  expect(target.ruin.visible).toBe(true);
  expect(target.intact.children).toHaveLength(2);
  expect(target.ruin.children).toHaveLength(2);
  expect(target.ember.parent).toBe(target.ruin);
  expect(target.ember.geometry.parameters.radius).toBe(7.8);
  expect(target.ember.position.y).toBe(0.42);
  target.ruin.updateMatrixWorld();
  const ray = new T.Raycaster(new T.Vector3(0, 5, 0), new T.Vector3(0, -1, 0));
  expect(ray.intersectObject(target.ruin)[0]!.object).toBe(target.ember);
  expect(target.ruin.scale.toArray()).toEqual([1, 1, 1]);
  target.setDestroyed(false);
  expect(target.intact.visible).toBe(true);
  expect(target.ruin.visible).toBe(false);
  expect(target.intact.scale.toArray()).toEqual([1.76, 1.28, 1.6]);
  const size = new T.Box3().setFromObject(target.intact).getSize(new T.Vector3());
  expect(Math.hypot(size.x, size.z) / 2).toBeLessThan(22);
  loader.dispose();
});

it('keeps the Piave flag clear of the tower at full flutter', async () => {
  const { loader } = sceneryLoader(true);
  const piave = createAirfieldStructures(loader);
  await vi.waitFor(() => expect(piave.getObjectByName('tower')).toBeDefined());
  piave.updateMatrixWorld();
  const flag = new T.Box3().setFromObject(piave.getObjectByName('piave_airfield_flag_brazil')!);
  const tower = new T.Box3().setFromObject(piave.getObjectByName('tower')!);
  // CPU bounds omit the two flutter waves in the vertex shader.
  expect(flag.max.x + 0.16 + 0.04).toBeLessThan(tower.min.x);
  loader.dispose();
});

it.each(['tower', 'hangar02'])('retires only the loaded Suffolk proxy when %s fails', async failed => {
  const { loader } = sceneryLoader(false);
  const available = failed === 'tower' ? 'hangar02' : 'tower';
  const { assets } = (await loader.loadManifest())!;
  vi.mocked(loader.loadManifest).mockResolvedValue({ schema: 1, assets: { [available]: assets[available]! } });
  const { group } = createSuffolkWorld(loader);
  const proxy = (id: string) => group.getObjectByName(id === 'tower' ? 'suffolk_tower_fallback' : 'suffolk_hangars_fallback');
  await vi.waitFor(() => expect(proxy(available)).toBeUndefined());
  expect(proxy(failed)!.visible).toBe(true);
  expect(group.getObjectByName('suffolk_flag_brazil')!.visible).toBe(true);
  if (available === 'tower') expect(group.getObjectByName('tower')!.parent!.parent!.rotation.y).toBeCloseTo(Math.PI / 2);
  else expect((group.getObjectByName('suffolk_hangar02') as T.InstancedMesh).count).toBe(6);
  loader.dispose();
});

it('loads the train and bay while the ruin request is stalled', async () => {
  const { loader } = sceneryLoader(false);
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const load = vi.mocked(GLTFLoader.prototype.loadAsync);
  const parse = load.getMockImplementation()!;
  load.mockImplementation(async function (this: GLTFLoader, url) {
    if (url.endsWith('ruin.glb')) await hold;
    if (url.endsWith('segunda-engine.glb')) return { scene: new T.Group() } as Awaited<ReturnType<typeof parse>>;
    return parse.call(this, url);
  });
  const model = (id: string) => loader.loadAssetOrProxy(id, () => new T.Group());
  const pending = model('ruin');
  try {
    expect((await model('segunda-engine')).source).toBe('glb');
    expect((await model('bay')).source).toBe('glb');
  } finally {
    release();
  }
  expect((await pending).source).toBe('glb');
  loader.dispose();
});

it.each(['bay', 'hangar01'])('keeps the failed %s proxy through a hit and a late ruin after reset', async failed => {
  let arrive!: (mesh: T.Mesh) => void;
  const late = new Promise<T.Mesh>(resolve => { arrive = resolve; });
  const piece = new T.Group();
  const target = createMunitionsHangar(0, 0, async id => id === 'ruin' ? late : id === failed ? null : piece);
  const [hall, bay] = target.intact.children;
  target.setDestroyed(true);
  await Promise.resolve();
  expect(target.intact.children).toEqual([failed === 'bay' ? bay : hall, piece]);
  expect(target.intact.visible).toBe(false);
  expect(target.ruin.visible).toBe(true);
  target.setDestroyed(false);
  const ruin = new T.Mesh();
  arrive(ruin);
  await vi.waitFor(() => expect(ruin.parent).toBe(target.ruin));
  expect(target.ruin.children).toEqual([target.ember, ruin]);
  expect(target.ruin.visible).toBe(false);
  expect(target.intact.visible).toBe(true);
});
