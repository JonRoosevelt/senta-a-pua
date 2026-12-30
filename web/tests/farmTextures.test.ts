import { readFileSync } from 'node:fs';
import * as T from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { afterEach, expect, it, vi } from 'vitest';
import { createMissionSession } from '../src/mission/session.ts';
import { PoValleyWorldScene } from '../src/world/worldScene.ts';
import { createPiaveRiverAndBridge } from '../src/world/piave.ts';
import { SegundaSession } from '../src/mission/segundaSession.ts';
import { shadeDecemberAsset } from '../src/world/segundaHorizon.ts';
import { bakeWinterShadows, createWinterMask } from '../src/world/segundaShadows.ts';
import { buildSegundaEnvironment } from '../src/world/segundaWorld.ts';
import { finishBuild } from '../src/world/worldBuild.ts';
import { createSegundaLandscape } from '../src/world/segundaLandscape.ts';
import { createCombatState, resetCombatState } from '../src/combat/targets.ts';
import { buildWorldRenderState, createInitialGameState } from '../src/core/state.ts';
import { CombatVisuals } from '../src/world/combatVisuals.ts';
import { PROLOGUE_LAYOUT } from '../src/world/theatreHeights.ts';
import { createPrologueWorld, createMunitionsHangar } from '../src/world/prologueWorld.ts';
import { createP47 } from '../src/world/p47.ts';
import { createPisa } from '../src/world/segundaPisa.ts';
import { createAirfieldStructures } from '../src/world/airfieldProps.ts';
import { createSuffolkWorld } from '../src/world/suffolkWorld.ts';
import { AssetLoader } from '../src/render/assetLoader.ts';

const ids = ['winter-outbuilding', 'winter-smoking-farmhouse', 'winter-farmhouse-lod'];

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function sceneryLoader(mobile: boolean, only?: string[]) {
  const loader = new AssetLoader({ mobile });
  const manifest = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8'));
  if (only) manifest.assets = Object.fromEntries(only.map(id => [id, manifest.assets[id]]));
  vi.spyOn(loader, 'loadManifest').mockResolvedValue(manifest);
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

it.each([...ids, 'tower'])('keeps the proxy on a failed %s image and retries only the missing map', async id => {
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

it('launches Segunda with both gun mounts while the Piave farm image is still pending', async () => {
  const { loader, images } = sceneryLoader(true, [...ids, 'segunda-open-wagon', 'segunda-light-gun']);
  const image = images.getMockImplementation()!;
  let release!: () => void;
  images.mockImplementation((url, ready, progress, fail) => {
    const texture = new T.Texture();
    if (url.startsWith('blob:')) ready?.(texture);
    else if (url.endsWith('winter-farm-clay.png')) release = () => image(url, ready, progress, fail);
    else return image(url, ready, progress, fail);
    return texture;
  });
  const world = new PoValleyWorldScene(loader);
  await vi.waitFor(() => expect(release).toBeDefined());
  world.setTheatre('segunda');
  const session = createMissionSession(createInitialGameState(), {
    getSegundaLaunchStatus: () => world.segundaDefenseStatus,
  });
  session.newGame('segunda');
  try {
    expect(world.segundaDefenseStatus).toBe('loading');
    session.launchMission();
    expect(session.state.mission.screen).toBe('briefing');
    await vi.waitFor(() => expect(world.segundaDefenseStatus).toBe('ready'));
    expect(world.segundaDefensesReady).toBe(true);
    session.launchMission();
    expect(session.state.mission.screen).toBe('mission');
    expect(session.segunda.defenses?.wagon.disabled).toBe(false);
    expect(session.segunda.defenses?.crossing.disabled).toBe(false);
    for (const id of ids) expect(world.scene.getObjectByName(id.replace('winter-', 'winter_'))).toBeUndefined();
  } finally {
    release();
    await vi.waitFor(() => {
      for (const id of ids) expect(world.scene.getObjectByName(id.replace('winter-', 'winter_'))).toBeDefined();
    });
    loader.dispose();
  }
  expect(images.mock.calls.filter(([url]) => url.includes('winter-farm-'))).toHaveLength(3);
  expect(world.segundaDefensesReady).toBe(true);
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

const houses = ['segunda-house', 'segunda-house-lod'];
const maps = ['cerea-lime.png', 'cerea-matte.png', 'cerea-relief.png'];
const batches = ['scenery_house01', 'scenery_village_building', 'prologue_house01'];

it.each([true, false])('shares Cerea maps across chapters and Gym with separate paint (mobile %s)', async mobile => {
  const { loader, images } = sceneryLoader(mobile, houses);
  const world = new PoValleyWorldScene(loader);
  world.getPrologueWorld();
  const ready = vi.fn();
  const winter = createSegundaLandscape(loader, ready);
  const proxies = batches.map(name => world.scene.getObjectByName(name + '_fallback') as T.InstancedMesh);
  expect(proxies.map(mesh => mesh.count)).toEqual([28, 2, 20]);
  const gym = await Promise.all(houses.map(id => loader.loadAssetOrProxy(id, () => { throw new Error(id); })));
  await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce());
  const valley = batches.map((name, i) => {
    const mesh = world.scene.getObjectByName(name) as T.InstancedMesh;
    expect(proxies[i]!.parent).toBeNull();
    expect(mesh.instanceMatrix.array).toEqual(proxies[i]!.instanceMatrix.array);
    const paint = mesh.material as T.MeshStandardMaterial;
    expect(paint.customProgramCacheKey()).toContain('valley-mist');
    expect(paint.customProgramCacheKey()).not.toContain('winter');
    return paint;
  });
  const originals = gym.map(({ object }) =>
    (object.getObjectByProperty('isMesh', true) as T.Mesh).material as T.MeshStandardMaterial);
  const december = houses.map(id => (winter.getObjectByName('winter_' + id) as T.InstancedMesh).material as T.MeshStandardMaterial);
  const paints = [...valley, ...originals, ...december];
  expect(new Set(paints).size).toBe(paints.length);
  expect(images.mock.calls.map(([url]) => url).sort()).toEqual(maps.map(uri => './assets/' + uri));
  for (const paint of paints) {
    expect(paint.color.r).toBeCloseTo(december.includes(paint) ? 0.81 : 1);
    expect(paint.metalness).toBe(0);
    expect(paint.metalnessMap).toBe(paint.roughnessMap);
    for (const slot of ['map', 'normalMap', 'roughnessMap'] as const) {
      expect(paint[slot]).toBe(originals[0]![slot]);
      expect(paint[slot]).toMatchObject({
        colorSpace: slot === 'map' ? T.SRGBColorSpace : T.NoColorSpace,
        generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter,
      });
    }
  }
  loader.dispose();
});

it.each(maps)('rejects both Cerea templates on a failed %s and retries only that image', async missing => {
  const { loader, images } = sceneryLoader(true);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const loadImage = images.getMockImplementation()!;
  images.mockImplementation((url, onLoad, progress, fail) => {
    if (!url.endsWith(missing)) return loadImage(url, onLoad, progress, fail);
    fail?.(new Error('offline'));
    return new T.Texture();
  });
  const load = () => Promise.all(houses.map(id => loader.loadAssetOrProxy(id, () => new T.Group())));
  expect((await load()).map(model => model.source)).toEqual(['proxy', 'proxy']);
  images.mockImplementation(loadImage);
  expect((await load()).map(model => model.source)).toEqual(['glb', 'glb']);
  expect(images).toHaveBeenCalledTimes(4);
  expect(images.mock.calls.filter(([url]) => url.endsWith(missing))).toHaveLength(2);
  loader.dispose();
});

it.each(houses)('keeps one roof per site while %s stalls and preserves cargo bounds', async held => {
  const { loader } = sceneryLoader(false, houses);
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const load = vi.mocked(GLTFLoader.prototype.loadAsync);
  const parse = load.getMockImplementation()!;
  load.mockImplementation(async function (this: GLTFLoader, url) {
    if (url.endsWith(held + '.glb')) await hold;
    return parse.call(this, url);
  });
  const ready = vi.fn<NonNullable<Parameters<typeof createSegundaLandscape>[1]>>();
  const group = createSegundaLandscape(loader, ready);
  const mesh = (name: string) => group.getObjectByName('winter_' + name) as T.InstancedMesh;
  const nearFirst = held.endsWith('-lod');
  try {
    await vi.waitFor(() => expect(mesh(nearFirst ? 'segunda-house' : 'segunda-house-lod')).toBeDefined());
    expect(ready).not.toHaveBeenCalled();
    expect(mesh('village').visible).toBe(nearFirst);
    expect(mesh('hamlet').visible).toBe(nearFirst);
    if (nearFirst) expect(mesh('segunda-house').visible).toBe(false);
    else expect(mesh('segunda-house-lod')).toMatchObject({ visible: true, count: 63 });
  } finally {
    release();
  }
  await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce());
  const [updates, obstacles] = ready.mock.calls[0]!;
  expect(obstacles).toContain(mesh('segunda-house'));
  expect(obstacles).not.toContain(mesh('segunda-house-lod'));
  const all = new T.Frustum();
  all.planes.forEach(plane => plane.constant = 10000);
  updates.forEach(update => update(all, null, new T.Vector3(0, 1000, 0)));
  expect(mesh('segunda-house').count).toBe(13);
  expect(mesh('segunda-house-lod').count).toBe(50);
  loader.dispose();
});

it('finishes late winter shadows across visible draws with the original cargo and caster matrices', async () => {
  const { loader } = sceneryLoader(true, houses);
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const load = vi.mocked(GLTFLoader.prototype.loadAsync);
  const parse = load.getMockImplementation()!;
  load.mockImplementation(async function (this: GLTFLoader, url) {
    if (url.endsWith('segunda-house-lod.glb')) await hold;
    return parse.call(this, url);
  });
  const world = new PoValleyWorldScene(loader);
  world.setTheatre('segunda');
  const winter = world['segundaWorld']!;
  const session = new SegundaSession();
  session.start(createInitialGameState(), true);
  const camera = new T.PerspectiveCamera(50, 2, 0.1, 1);
  const draw = () => Reflect.apply(world.scene.onBeforeRender, world.scene, [
    { shadowMap: { enabled: false } }, world.scene, camera,
  ]);
  const mesh = (name: string) => winter.group.getObjectByName('winter_' + name) as T.InstancedMesh;
  function uniforms(node: T.Mesh) {
    const material = node.material as T.MeshStandardMaterial;
    const shader = { ...T.ShaderLib.standard, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0];
    material.onBeforeCompile(shader, {} as T.WebGLRenderer);
    return shader.uniforms;
  }
  winter.sync(session, 1, camera.position);
  const mask = uniforms(mesh('fields')).uWinterMask!.value as T.DataTexture;
  const pisa = mask.image.data as Uint8Array;
  const version = mask.version;
  const batches = winter.sceneryBatches.length;
  await vi.waitFor(() => expect(mesh('segunda-house')).toBeDefined());
  expect(mesh('village').visible).toBe(true);
  draw();
  release();
  await vi.waitFor(() => expect(winter.sceneryBatches.length).toBeGreaterThan(batches));
  const near = mesh('segunda-house');
  const far = mesh('segunda-house-lod');
  expect(mesh('village').visible).toBe(false);
  expect(far.visible).toBe(true);
  expect(mask.version).toBe(version);
  const matrix = new T.Matrix4();
  near.getMatrixAt(0, matrix);
  const box = near.geometry.boundingBox!.clone().applyMatrix4(matrix);
  expect(winter['obstacles'].some(candidate => candidate.equals(box))).toBe(true);
  const reference = createWinterMask();
  (reference.image.data as Uint8Array).set(pisa);
  bakeWinterShadows(reference, winter['landscape']);
  const full = far.clone(false);
  shadeDecemberAsset(full);
  const expected = uniforms(full).uWinterDepth!.value as T.DataArrayTexture;
  const depth = uniforms(far).uWinterDepth!.value as T.DataArrayTexture;
  expect(depth.source.dataReady).toBe(false);

  let tick = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => tick += 2);
  draw();
  expect(far.count).toBe(0);
  expect(tick).toBeGreaterThan(0);
  vi.stubGlobal('document', { hidden: true });
  clock.mockClear();
  draw();
  expect(clock).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  world.setTheatre('piave');
  draw();
  world.setTheatre('segunda');
  expect(world['segundaWorld']).toBe(winter);
  clock.mockClear();
  draw();
  expect(clock).not.toHaveBeenCalled();
  clock.mockRestore();
  winter.sync(session, 1, camera.position);
  for (let i = 0; i < 500 && mask.version === version; i++) {
    expect(mask.image.data).toBe(pisa);
    draw();
  }
  expect(mask.version).toBe(version + 1);
  expect(depth.source.dataReady).toBe(true);
  expect(Buffer.from(depth.image.data as Uint8Array).equals(expected.image.data as Uint8Array)).toBe(true);
  expect(Buffer.from(mask.image.data as Uint8Array).equals(reference.image.data as Uint8Array)).toBe(true);
  expect(winter['obstacles'].some(candidate => candidate.equals(box))).toBe(true);
  loader.dispose();
});

it('culls a retried winter outbuilding on turn-away without changing cargo sight boxes', async () => {
  const { loader } = sceneryLoader(true, ['winter-outbuilding']);
  const load = vi.mocked(GLTFLoader.prototype.loadAsync);
  load.mockRejectedValueOnce(new Error('offline'));
  const { landscape, pisa, obstacles, updates } = finishBuild(buildSegundaEnvironment(loader));
  const initial = updates.length;
  await vi.waitFor(() => expect(updates.length).toBeGreaterThan(initial));
  const mesh = (name: string) => landscape.getObjectByName('winter_' + name) as T.InstancedMesh;
  expect(load).toHaveBeenCalledOnce();
  expect(mesh('outbuilding')).toBeUndefined();
  expect(mesh('sheds').visible).toBe(true);
  for (const name of ['sheds', 'masonry', 'route_sight']) {
    const proxy = mesh(name);
    const matrix = new T.Matrix4();
    proxy.getMatrixAt(0, matrix);
    const box = proxy.geometry.boundingBox!.clone().applyMatrix4(matrix);
    expect(obstacles.some(candidate => candidate.equals(box))).toBe(true);
  }
  const sight = obstacles.map(box => box.clone());
  loader.retryFailed();
  await vi.waitFor(() => expect(mesh('outbuilding')).toBeDefined());
  expect(load).toHaveBeenCalledTimes(2);
  expect(mesh('sheds').visible).toBe(false);
  expect(mesh('masonry').visible).toBe(false);
  expect(pisa.getObjectByName('pisa_village')!.visible).toBe(false);

  const camera = new T.OrthographicCamera(-5000, 5000, 5000, -5000, 1, 10000);
  camera.position.y = 5000;
  function draw(pitch: number) {
    camera.rotation.x = pitch;
    camera.updateMatrixWorld();
    const view = new T.Frustum().setFromProjectionMatrix(
      new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const update of updates) update(view, null, camera.position);
  }
  draw(-Math.PI / 2);
  const count = mesh('outbuilding').count;
  expect(count).toBeGreaterThan(0);
  draw(Math.PI / 2);
  expect(mesh('outbuilding').count).toBe(0);
  draw(-Math.PI / 2);
  expect(mesh('outbuilding').count).toBe(count);
  expect(obstacles.length).toBe(sight.length);
  expect(obstacles.every((box, i) => box.equals(sight[i]!))).toBe(true);
  landscape.dispose();
  loader.dispose();
});

it('keeps all Italian house proxies and cargo obstacles when a shared map is missing', async () => {
  const { loader, images } = sceneryLoader(true, houses);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  images.mockImplementationOnce((_, _load, _progress, fail) => {
    fail?.(new Error('offline'));
    return new T.Texture();
  });
  const world = new PoValleyWorldScene(loader);
  world.getPrologueWorld();
  const ready = vi.fn<NonNullable<Parameters<typeof createSegundaLandscape>[1]>>();
  const winter = createSegundaLandscape(loader, ready);
  await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce());
  for (const name of batches) {
    expect(world.scene.getObjectByName(name)).toBeUndefined();
    expect(world.scene.getObjectByName(name + '_fallback')!.visible).toBe(true);
  }
  for (const name of ['winter_village', 'winter_hamlet']) {
    const proxy = winter.getObjectByName(name)!;
    expect(proxy.visible).toBe(true);
    expect(ready.mock.calls[0]![1]).toContain(proxy);
  }
  expect(images).toHaveBeenCalledTimes(3);
  world.retryAssets();
  world.retryAssets();
  await vi.waitFor(() => {
    for (const id of houses) expect(winter.getObjectsByProperty('name', 'winter_' + id)).toHaveLength(1);
    for (const name of batches) expect(world.scene.getObjectsByProperty('name', name)).toHaveLength(1);
  });
  const all = new T.Frustum();
  all.planes.forEach(plane => plane.constant = 10000);
  for (const update of ready.mock.calls[0]![0]) update(all, null, new T.Vector3(0, 1000, 0));
  const counts = houses.map(id => (winter.getObjectByName('winter_' + id) as T.InstancedMesh).count);
  expect(counts.reduce((sum, count) => sum + count)).toBe(63);
  expect(images).toHaveBeenCalledTimes(4);
  loader.dispose();
});

it.each(houses)('retries %s independently after a failed GLB request', async id => {
  const { loader } = sceneryLoader(true);
  vi.mocked(GLTFLoader.prototype.loadAsync).mockRejectedValueOnce(new Error('offline'));
  const load = (key: string) => loader.loadAssetOrProxy(key, () => new T.Group());
  expect((await load(id)).source).toBe('proxy');
  expect((await load(houses.find(key => key !== id)!)).source).toBe('glb');
  expect((await load(id)).source).toBe('glb');
  loader.dispose();
});

const stores = ['ammo_depot', 'bunker', 'boxes01', 'barrel01', 'barricade01', 'crate'];

function atlasLoader(mobile: boolean, models = stores) {
  // Node has no Draco worker. Keep the GLB parser and material requests real.
  vi.spyOn(DRACOLoader.prototype, 'preload').mockReturnThis();
  const decoder = DRACOLoader.prototype as DRACOLoader & { decodeGeometry(): Promise<T.BufferGeometry> };
  vi.spyOn(decoder, 'decodeGeometry').mockImplementation(async () => new T.BoxGeometry());
  return sceneryLoader(mobile, models);
}

it.each([true, false])('shares six mipmapped store maps across missions and Gym (mobile %s)', async mobile => {
  const { loader, images } = atlasLoader(mobile);
  const world = new PoValleyWorldScene(loader);
  world.getPrologueWorld();
  world.getSuffolkWorld();
  const gym = await Promise.all(stores.map(id => loader.loadAssetOrProxy(id, () => { throw new Error(id); })));
  const textures = new Map<string, T.Texture>();
  const counts = [[5, 5, 12, 12, 8, 0], [3, 3, 10, 12, 7, 12], [0, 0, 10, 10, 0, 0]];
  for (const [i, id] of stores.entries()) {
    const mesh = gym[i]!.object.getObjectByProperty('isMesh', true) as T.Mesh;
    const paint = mesh.material as T.MeshStandardMaterial;
    const family = id === 'ammo_depot' || id === 'bunker' ? 'defense' : 'stores';
    for (const [slot, map] of [['map', 'paint'], ['normalMap', 'normal'], ['roughnessMap', 'orm']] as const) {
      const url = `./assets/${family}-${map}.png`;
      const texture = paint[slot]!;
      if (!textures.has(url)) textures.set(url, texture);
      expect(texture).toBe(textures.get(url));
      expect(texture).toMatchObject({
        colorSpace: slot === 'map' ? T.SRGBColorSpace : T.NoColorSpace,
        generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter,
      });
    }
    for (const [j, prefix] of ['scenery_', 'prologue_', 'suffolk_'].entries()) {
      const batch = world.scene.getObjectByName(prefix + id) as T.InstancedMesh;
      expect(batch?.count ?? 0, prefix + id).toBe(counts[j]![i]);
      if (batch) {
        expect(batch.geometry).toBe(mesh.geometry);
        expect((batch.material as T.MeshStandardMaterial).map).toBe(paint.map);
      }
    }
  }
  expect(images.mock.calls.map(([url]) => url).sort()).toEqual([...textures.keys()].sort());
  const crates = world.scene.getObjectByName('prologue_crate') as T.InstancedMesh;
  const wall = world.scene.getObjectByName('prologue_compound_wall')!;
  const ray = new T.Raycaster(new T.Vector3(), new T.Vector3(0, -1, 0));
  const transform = new T.Matrix4();
  crates.geometry.computeBoundingBox();
  let index = 0;
  for (const side of [-1, 1]) for (const pad of [74, 112]) {
    for (const [i, height] of [1.5, 2.8, 1.5].entries()) {
      const x = side * (pad - 4 + 3.1 * i);
      ray.ray.origin.set(x, 10, 1871);
      expect(ray.intersectObject(wall)[0]!.point.y).toBeCloseTo(1.1);
      crates.getMatrixAt(index++, transform);
      const bounds = crates.geometry.boundingBox!.clone().applyMatrix4(transform);
      expect(bounds.min.y).toBeCloseTo(1.1);
      expect(bounds.max.y).toBeCloseTo(1.1 + height);
      expect(bounds.min.x).toBeCloseTo(x - 1.4);
      expect(bounds.max.x).toBeCloseTo(x + 1.4);
      expect(bounds.min.z).toBeCloseTo(1869.4);
      expect(bounds.max.z).toBeCloseTo(1872.6);
    }
  }
  loader.dispose();
});

it.each(['defense', 'stores'])('retries only the failed %s map without losing the other atlas', async failed => {
  const { loader, images } = atlasLoader(true);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const load = images.getMockImplementation()!;
  const missing = failed + '-normal.png';
  images.mockImplementation((url, ready, progress, fail) => {
    if (!url.endsWith(missing)) return load(url, ready, progress, fail);
    fail?.(new Error('offline'));
    return new T.Texture();
  });
  const request = (id: string) => loader.loadAssetOrProxy(id, () => new T.Group());
  const id = failed === 'defense' ? 'bunker' : 'crate';
  expect((await request(id)).source).toBe('proxy');
  expect((await request(id === 'crate' ? 'bunker' : 'crate')).source).toBe('glb');
  images.mockImplementation(load);
  expect((await request(id)).source).toBe('glb');
  expect(images).toHaveBeenCalledTimes(7);
  expect(images.mock.calls.filter(([url]) => url.endsWith(missing))).toHaveLength(2);
  loader.dispose();
});

it.each([
  ...[false, true].flatMap(reverse => [
    { reverse, failed: ['ammo_depot', 'barrel01'] },
    { reverse, failed: ['bunker', 'boxes01', 'barricade01', 'crate'] },
  ]),
  { reverse: false, failed: stores },
  { reverse: true, failed: [] },
])('retires only successful Piave and Suzzara families through reset, reverse=$reverse failed=$failed', async ({ reverse, failed }) => {
  const { loader } = atlasLoader(false);
  const release = new Map<string, () => void>();
  const load = vi.mocked(GLTFLoader.prototype.loadAsync);
  const parse = load.getMockImplementation()!;
  load.mockImplementation(async function (this: GLTFLoader, url) {
    const id = url.split('/').pop()!.replace('.glb', '');
    await new Promise<void>(resolve => release.set(id, resolve));
    if (failed.includes(id)) throw new Error('offline');
    return parse.call(this, url);
  });
  const calls = vi.spyOn(loader, 'loadInstancedAsset');
  const world = new PoValleyWorldScene(loader);
  world.setTheatre('prologue');
  const yard = world.getPrologueWorld();
  const proxies = world.scene.getObjectsByProperty('isInstancedMesh', true)
    .filter(node => stores.some(id => node.name.endsWith('_' + id + '_fallback'))) as T.InstancedMesh[];
  expect(proxies).toHaveLength(11);
  await vi.waitFor(() => expect([...release.keys()]).toEqual(stores));
  const loaded = new Set<string>();
  yard.triggerMunitionsHangarBlast();
  const order = reverse ? [...stores].reverse() : stores;
  for (const id of order) {
    release.get(id)!();
    await Promise.all(calls.mock.calls.flatMap(([key], i) => key === id ? [calls.mock.results[i]!.value] : []));
    if (!failed.includes(id)) loaded.add(id);
    for (const proxy of proxies) {
      const name = proxy.name.replace(/_fallback$/, '');
      const batch = world.scene.getObjectByName(name) as T.InstancedMesh;
      const ready = [...loaded].some(key => name.endsWith('_' + key));
      expect(proxy.visible, name).toBe(!ready);
      expect(proxy.parent === null, name).toBe(ready);
      expect(!!batch, name).toBe(ready);
      if (ready) expect(batch.instanceMatrix.array).toEqual(proxy.instanceMatrix.array);
    }
    expect(yard.isBlastTriggered()).toBe(id === order[0]);
    if (id === order[0]) {
      world.resetPrologueBlast();
      world.setTheatre('piave');
    }
  }
  world.setTheatre('prologue');
  expect(yard.group.getObjectByName('prologue_munitions_hangar')!.visible).toBe(true);
  loader.dispose();
});

it.each([['bunker', 'defense'], ['flak88', 'flak'], ['piave-railway-bridge', 'bridge']])('dispatches trains past a stalled %s atlas before queued stores', async (held, atlas) => {
  const { loader, images } = atlasLoader(true, [...stores, held]);
  const { assets } = (await loader.loadManifest())!;
  const trains = ['segunda-engine', 'segunda-boxcar'];
  for (const id of trains) assets[id] = { url: id };
  const load = vi.mocked(GLTFLoader.prototype.loadAsync);
  const parse = load.getMockImplementation()!;
  load.mockImplementation(async function (this: GLTFLoader, url) {
    if (trains.includes(url)) return { scene: new T.Group() } as Awaited<ReturnType<typeof parse>>;
    return parse.call(this, url);
  });
  const image = images.getMockImplementation()!;
  let release!: () => void;
  images.mockImplementation((url, ready, progress, fail) => {
    if (!url.endsWith(atlas + '-paint.png')) return image(url, ready, progress, fail);
    release = () => image(url, ready, progress, fail);
    return new T.Texture();
  });
  const request = (id: string) => loader.loadAssetOrProxy(id, () => { throw new Error(id); });
  const first = request(held);
  await vi.waitFor(() => expect(release).toBeDefined());
  try {
    await Promise.all(['segunda-engine', 'crate', 'barrel01', 'segunda-boxcar'].map(request));
    expect(load.mock.calls.map(([url]) => url)).toEqual([
      './assets/' + held + '.glb', 'segunda-engine', 'segunda-boxcar', './assets/barrel01.glb', './assets/crate.glb',
    ]);
  } finally {
    release();
    await first;
    loader.dispose();
  }
});

const flak = ['flak88', 'suzzara-flak-wreck', 'suzzara-flak-pit', 'piave-flak-tower', 'piave-flak-casemate'];

it.each([true, false])('shares the flak atlas with mipmaps and retries only a missing image (mobile %s)', async mobile => {
  const { loader, images } = atlasLoader(mobile, flak);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  images.mockImplementationOnce((_, _load, _progress, fail) => {
    fail?.(new Error('offline'));
    return new T.Texture();
  });
  const request = (id: string) => loader.loadAssetOrProxy(id, () => new T.Group());
  expect((await request('flak88')).source).toBe('proxy');
  const results = await Promise.all(flak.map(request));
  expect(images).toHaveBeenCalledTimes(4);
  const materials = results.map(({ object, source }) => {
    expect(source).toBe('glb');
    const mesh = object.getObjectByProperty('isMesh', true) as T.Mesh;
    object.updateMatrixWorld(true);
    expect(mesh.matrixWorld.equals(new T.Matrix4())).toBe(true);
    return mesh.material as T.MeshStandardMaterial;
  });
  for (const key of ['map', 'roughnessMap', 'normalMap'] as const) {
    const texture = materials[0]![key]!;
    expect(texture.colorSpace).toBe(key === 'map' ? T.SRGBColorSpace : T.NoColorSpace);
    expect(texture.generateMipmaps).toBe(true);
    expect(texture.minFilter).toBe(T.LinearMipmapLinearFilter);
    for (const material of materials) expect(material[key]).toBe(texture);
  }
  loader.dispose();
});

it.each([
  { reverse: false, failed: ['flak88', 'piave-flak-casemate'] },
  { reverse: true, failed: ['suzzara-flak-wreck', 'suzzara-flak-pit', 'piave-flak-tower'] },
  { reverse: true, failed: [] as string[] },
])('keeps kills and east reveal independent of late flak assets, failed=$failed', async ({ reverse, failed }) => {
  const { loader } = atlasLoader(false, flak);
  const release = new Map<string, () => void>();
  const load = vi.mocked(GLTFLoader.prototype.loadAsync);
  const parse = load.getMockImplementation()!;
  load.mockImplementation(async function (this: GLTFLoader, url) {
    const id = url.split('/').pop()!.replace('.glb', '');
    await new Promise<void>(resolve => release.set(id, resolve));
    if (failed.includes(id)) throw new Error('offline');
    return parse.call(this, url);
  });
  const scene = new T.Scene();
  const visuals = new CombatVisuals(scene, loader);
  const yard = createPrologueWorld(loader);
  const combat = createCombatState();
  const frame = buildWorldRenderState(createInitialGameState(), 1);
  const camera = new T.PerspectiveCamera();
  const sync = () => visuals.sync(combat, frame, 1, camera);
  const matrix = (batch: T.InstancedMesh, i: number) => {
    const m = new T.Matrix4();
    batch.getMatrixAt(i, m);
    return m;
  };
  const proxy = (id: string) => scene.getObjectByName(id + '_fallback') as T.InstancedMesh;
  const gun = proxy('flak88'), tower = proxy('piave-flak-tower'), casemate = proxy('piave-flak-casemate');
  const flash = scene.getObjectByName('flak_flash') as T.InstancedMesh;
  const shell = combat.flakShells[0]!;
  shell.active = true;
  shell.sourceIndex = 1;
  combat.flaks[0]!.destroyed = true;
  const west = PROLOGUE_LAYOUT.flakPositions[0]!;
  yard.setTargetDestroyed(west.id);
  sync();
  const initial = new T.Vector3().setFromMatrixPosition(matrix(flash, 0));
  expect(initial.y).toBeCloseTo(11.5);
  const pit = yard.group.getObjectByName('prologue_suzzara-flak-pit_fallback') as T.InstancedMesh;
  await vi.waitFor(() => expect(release.size).toBe(flak.length));
  for (const id of reverse ? [...flak].reverse() : flak) {
    release.get(id)!();
    const result = await loader.loadAssetOrProxy(id, () => new T.Group());
    expect(result.source).toBe(failed.includes(id) ? 'proxy' : 'glb');
    expect(matrix(gun, 0).determinant()).toBe(0);
    for (const batch of [tower, casemate]) expect(matrix(batch, 0).determinant()).toBeCloseTo(1);
    for (const batch of [gun, tower, casemate]) expect(matrix(batch, 2).determinant()).toBe(0);
    expect(yard.group.getObjectByName(west.id + '_intact')!.visible).toBe(false);
    expect(yard.group.getObjectByName(west.id + '_wrecked')!.visible).toBe(true);
  }
  for (const [batch, id] of [[gun, 'flak88'], [tower, 'piave-flak-tower'], [casemate, 'piave-flak-casemate']] as const) {
    expect(batch.name).toBe(id + (failed.includes(id) ? '_fallback' : ''));
  }
  const rings = yard.group.getObjectByName('prologue_suzzara-flak-pit') as T.InstancedMesh;
  expect(!!pit.parent).toBe(failed.includes('suzzara-flak-pit'));
  if (!pit.parent) expect(rings.instanceMatrix.array).toEqual(pit.instanceMatrix.array);
  for (const [i, { id, x, z }] of PROLOGUE_LAYOUT.flakPositions.entries()) {
    const live = yard.group.getObjectByName(id + '_intact')!;
    const wreck = yard.group.getObjectByName(id + '_wrecked')!;
    const mount = wreck.children.find(g => g.name !== 'pit_scorch')!;
    expect(matrix(pit, i).equals(new T.Matrix4().makeTranslation(x, 0, z))).toBe(true);
    expect(live.position.toArray()).toEqual([x, 0.01, z]);
    expect(live.scale.x).toBe(2.1);
    expect(mount.position).toEqual(live.position);
    expect(mount.rotation.y).toBe(live.rotation.y);
    expect(wreck.getObjectByName('pit_scorch')!.visible).toBe(true);
    for (const [slot, key] of [[live, 'flak88'], [mount, 'suzzara-flak-wreck']] as const) {
      expect(slot.children).toHaveLength(1);
      expect(slot.children[0] instanceof T.Mesh).toBe(failed.includes(key));
    }
  }
  combat.flaks[2]!.hidden = false;
  sync();
  const muzzle = new T.Vector3(-2.428, 3.18, 0).applyMatrix4(matrix(gun, 1));
  const expected = failed.includes('flak88') ? initial : muzzle;
  expect(new T.Vector3().setFromMatrixPosition(matrix(flash, 0)).distanceTo(expected)).toBeLessThan(0.001);
  frame.simTimeSec += 0.12;
  sync();
  for (const i of [1, 2]) {
    const relative = matrix(tower, i).invert().multiply(matrix(casemate, i));
    expect(new T.Vector3().setFromMatrixPosition(relative).distanceTo(new T.Vector3(8.4, 0, 3.2))).toBeLessThan(0.001);
    expect(matrix(gun, i).determinant()).toBeCloseTo(failed.includes('flak88') ? 1 : 1.4 ** 3);
  }
  const fading = new T.Vector3().setFromMatrixPosition(matrix(flash, 0));
  expect(flash.count).toBe(1);
  expect(fading.distanceTo(expected)).toBeLessThan(0.001);
  frame.simTimeSec += 0.021;
  sync();
  expect(flash.count).toBe(0);
  load.mockImplementation(parse);
  loader.retryFailed();
  loader.retryFailed();
  await vi.waitFor(() => {
    expect([gun.name, tower.name, casemate.name]).toEqual(['flak88', 'piave-flak-tower', 'piave-flak-casemate']);
    expect(yard.group.getObjectsByProperty('name', 'prologue_suzzara-flak-pit')).toHaveLength(1);
    expect(yard.group.getObjectByName(west.id + '_wrecked')!.getObjectByName('suzzara-flak-wreck')).toBeDefined();
  });
  expect(matrix(gun, 0).determinant()).toBe(0);
  expect(yard.group.getObjectByName(west.id + '_intact')!.visible).toBe(false);
  expect(yard.group.getObjectByName(west.id + '_wrecked')!.visible).toBe(true);
  expect(load).toHaveBeenCalledTimes(flak.length + failed.length);
  resetCombatState(combat);
  yard.resetBlast();
  sync();
  expect(matrix(gun, 0).determinant()).toBeGreaterThan(0);
  for (const batch of [gun, tower, casemate]) expect(matrix(batch, 2).determinant()).toBe(0);
  expect(yard.group.getObjectByName(west.id + '_wrecked')!.visible).toBe(false);
  loader.dispose();
});

it.each([true, false])('keeps damaged spans aligned through a failed map, retry and late swap, mobile %s', async mobile => {
  const id = 'piave-railway-bridge';
  const { loader, images } = atlasLoader(mobile, [id]);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const image = images.getMockImplementation()!;
  let release!: () => void;
  images.mockImplementationOnce((_, _load, _progress, fail) => {
    fail?.(new Error('offline'));
    return new T.Texture();
  });
  const failed = createPiaveRiverAndBridge(loader);
  const gym = () => loader.loadAssetOrProxy(id, () => new T.Group());
  expect((await gym()).source).toBe('proxy');
  images.mockImplementationOnce((url, ready, progress, fail) => {
    release = () => image(url, ready, progress, fail);
    return new T.Texture();
  });
  const scenes = Array.from({ length: 8 }, () => createPiaveRiverAndBridge(loader));
  await vi.waitFor(() => expect(release).toBeDefined());
  const combat = createCombatState();
  const color = new T.Color();
  const matrix = new T.Matrix4();
  const check = (scene: typeof failed, mask: number, loaded: boolean) => {
    combat.pillars.forEach(p => { p.destroyed = !!(mask & 1 << p.index); });
    const down = [3, 5, 6, 7].includes(mask);
    expect(scene.syncBridge(combat)).toBe(down);
    const spans = scene.getObjectByName(loaded ? 'piave_bridge_spans' : 'piave_proxy_spans') as T.InstancedMesh;
    const wrecks = scene.getObjectByName('piave_sunken_spans') as T.InstancedMesh;
    expect(scene.getObjectByName(loaded ? 'piave_proxy_spans' : 'piave_bridge_spans')).toBeUndefined();
    expect(wrecks.geometry).toBe(spans.geometry);
    expect(wrecks.material).toBe(spans.material);
    expect(wrecks.visible).toBe(down);
    const tipped = down ? [-1, 1].filter(side => mask & (side < 0 ? 1 : 4)) : [];
    expect(spans.count).toBe(down ? 2 - tipped.length : 4);
    expect(wrecks.count).toBe(2 + tipped.length);
    for (const [i, side] of tipped.entries()) {
      wrecks.getMatrixAt(i + 2, matrix);
      const deck = (x: number) => new T.Vector3(x / 2.02, 15.08 / 1.78, 0).applyMatrix4(matrix);
      expect(deck(-40 * side).y).toBeCloseTo(15.08);
      expect(deck(40 * side).y).toBeCloseTo(15.08 - 80 * Math.sin(0.235));
    }
    if (loaded) for (const batch of [spans, wrecks]) for (let i = 0; i < batch.count; i++) {
      batch.getColorAt(i, color);
      expect(color.toArray()).toEqual(Array.from(new Float32Array([0.69, 0.88, 1.2])));
    }
    return spans;
  };
  scenes.forEach((scene, mask) => {
    check(failed, mask, false);
    check(scene, mask, false);
  });
  release();
  const model = await gym();
  expect(model.source).toBe('glb');
  const native = model.object.getObjectByProperty('isMesh', true) as T.Mesh;
  const paint = native.material as T.MeshStandardMaterial;
  expect(paint.color.getHex()).toBe(0xffffff);
  expect(paint.userData.valleyMistPatched).toBeUndefined();
  expect(images).toHaveBeenCalledTimes(4);
  for (const [i, map] of [paint.map, paint.normalMap, paint.roughnessMap].entries()) {
    expect(map!.colorSpace).toBe(i ? T.NoColorSpace : T.SRGBColorSpace);
    expect(map!.generateMipmaps).toBe(true);
    expect(map!.minFilter).toBe(T.LinearMipmapLinearFilter);
  }
  scenes.forEach((scene, mask) => {
    const spans = check(scene, mask, true);
    expect(spans.geometry).toBe(native.geometry);
    expect((spans.material as T.MeshStandardMaterial).map).toBe(paint.map);
    check(scene, 0, true);
    check(failed, mask, false);
    check(failed, 0, false);
  });
  check(failed, 7, false);
  loader.retryFailed();
  loader.retryFailed();
  await vi.waitFor(() => expect(failed.getObjectByName('piave_bridge_spans')).toBeDefined());
  expect(failed.getObjectsByProperty('name', 'piave_bridge_spans')).toHaveLength(1);
  expect((failed.getObjectByName('piave_sunken_spans') as T.InstancedMesh).count).toBe(4);
  check(failed, 7, true);
  expect(images).toHaveBeenCalledTimes(4);
  loader.dispose();
});

it('recovers both mounted P-47s after a bad manifest and a swallowed embedded image error', async () => {
  const { loader, images } = sceneryLoader(false);
  vi.mocked(loader.loadManifest).mockRestore();
  const manifest = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8'));
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ assets: [] })).mockResolvedValue(Response.json(manifest));
  vi.stubGlobal('fetch', fetch);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  let blocked = true;
  images.mockImplementation((url, ready, _, fail) => {
    expect(url.startsWith('blob:')).toBe(true);
    const texture = new T.Texture();
    if (blocked) fail?.(new Error('decode'));
    else ready?.(texture);
    return texture;
  });
  const planes = [createP47(loader), createP47(loader)];
  await vi.waitFor(() => expect(loader.failures.size).toBe(2));
  expect(fetch).toHaveBeenCalledOnce();
  expect(images).not.toHaveBeenCalled();
  loader.retryFailed();
  await vi.waitFor(() => expect(loader.failures.size).toBe(2));
  expect(images).toHaveBeenCalled();
  expect(planes.every(p => p.getObjectByName('p47_proxy'))).toBe(true);
  blocked = false;
  loader.retryFailed();
  loader.retryFailed();
  await vi.waitFor(() => expect(planes.every(p => !p.getObjectByName('p47_proxy'))).toBe(true));
  for (const plane of planes) {
    expect(plane.children).toHaveLength(1);
    expect(plane.getObjectByName('p47_proxy')).toBeUndefined();
    const paint = (plane.getObjectByName('fuselage') as T.Mesh).material as T.MeshStandardMaterial;
    expect(paint.map && paint.roughnessMap && paint.metalnessMap).toBeTruthy();
    expect(paint.normalMap).toBeNull();
  }
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(GLTFLoader.prototype.loadAsync).toHaveBeenCalledTimes(2);
  loader.dispose();
});

it('repairs December defenses on reset with one wagon and three cargo guns', async () => {
  const { loader, images } = sceneryLoader(false, ['segunda-open-wagon', 'segunda-light-gun']);
  images.mockImplementation((_, ready) => {
    const texture = new T.Texture();
    ready?.(texture);
    return texture;
  });
  const load = vi.mocked(GLTFLoader.prototype.loadAsync);
  const parse = load.getMockImplementation()!;
  let blocked = true;
  load.mockImplementation(async function (this: GLTFLoader, url) {
    if (blocked && url.endsWith('light-gun.glb')) throw new Error('offline');
    return parse.call(this, url);
  });
  const world = new PoValleyWorldScene(loader);
  world.setTheatre('segunda');
  await vi.waitFor(() => expect(world.segundaDefenseStatus).toBe('failed'));
  blocked = false;
  world.resetSegunda();
  world.retryAssets();
  expect(world.segundaDefenseStatus).toBe('loading');
  await vi.waitFor(() => expect(world.segundaDefenseStatus).toBe('ready'));
  world.resetSegunda();
  expect(world.scene.getObjectsByProperty('name', 'GunSocket')).toHaveLength(2);
  for (const z of [-4, 0, 4]) expect(world.scene.getObjectsByProperty('name', 'segunda_cargo_' + z)).toHaveLength(1);
  expect(load.mock.calls.map(([url]) => url.split('/').pop())).toEqual([
    'segunda-open-wagon.glb', 'segunda-light-gun.glb', 'segunda-light-gun.glb',
  ]);
  loader.dispose();
});
