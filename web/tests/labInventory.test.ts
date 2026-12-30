// @vitest-environment happy-dom
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as T from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { startLab } from '../src/debug/lab.ts';
import { AssetLoader } from '../src/render/assetLoader.ts';
import { pruneMarchTree } from '../src/world/prologueWorld.ts';

let scene: T.Scene, camera: T.PerspectiveCamera;
vi.mock('../src/render/renderer.ts', () => ({
  resolveRendererProfile: () => ({ mobile: true }),
  createGameRenderer: () => ({
    setSize() {},
    render(root: T.Scene, eye: T.PerspectiveCamera) {
      scene = root;
      camera = eye;
      scene.updateMatrixWorld();
      Reflect.apply(scene.onBeforeRender, scene, [{ shadowMap: { enabled: false } }, root, eye]);
    },
  }),
}));

const manifest = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8'));
const sources = new Map<string, string>();
const signature = (geometry: T.BufferGeometry) => {
  const pos = geometry.getAttribute('position');
  return createHash('sha256').update(pos.array).digest('hex');
};

function localDecoder() {
  // Run Three's actual worker body and the packaged WASM in happy-dom.
  const worker = DRACOLoader.prototype as DRACOLoader & { _loadLibrary(url: string): Promise<string | ArrayBuffer> };
  vi.spyOn(worker, '_loadLibrary').mockImplementation(async url => {
    const file = readFileSync('public/assets/draco/' + url);
    return url.endsWith('.js') ? file.toString() : new Uint8Array(file).buffer;
  });
  let source: Promise<string>;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
    source = (blob as Blob).text();
    return 'blob:draco';
  });
  vi.stubGlobal('Worker', class {
    onmessage!: (event: { data: unknown }) => void;
    private ready = source.then(code => runInNewContext('self = globalThis;\n' + code + '\nonmessage', {
      postMessage: (data: unknown) => this.onmessage({ data }), console, setTimeout, clearTimeout, TextDecoder,
    }));
    async postMessage(data: unknown) { (await this.ready)({ data }); }
  });
  const reader = new GLTFLoader().setDRACOLoader(new DRACOLoader().setWorkerLimit(1))
    .register(() => ({ name: 'geometry-only', loadTexture: async () => new T.Texture() }));
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async url => {
    const path = new URL(url, document.baseURI).pathname;
    const id = path.slice('/assets/'.length, -4);
    const gltf = await reader.parseAsync(new Uint8Array(readFileSync('public' + path)).buffer, '');
    gltf.scene.traverse(node => {
      if (!(node instanceof T.Mesh)) return;
      sources.set(signature(node.geometry), id);
      if (id === 'wave25/broadleaf' || id === 'wave25/poplar') {
        const sample = new T.InstancedMesh(node.geometry, node.material, 1);
        sample.name = 'grove-' + id.split('/')[1];
        pruneMarchTree(sample);
        sources.set(signature(sample.geometry), id);
      }
    });
    return gltf;
  });
}

let now = 0, tick: FrameRequestCallback;
function frame(seconds = 1 / 60) { tick(now += seconds * 1000); }
function menu(name: string) { return document.querySelector<HTMLSelectElement>(`[aria-label="${name}"]`)!; }
function select(name: string, value: string) {
  const el = menu(name);
  el.value = value;
  expect(el.value).toBe(value);
  el.dispatchEvent(new Event('change'));
  frame();
}
function reset() {
  document.querySelector<HTMLButtonElement>('[data-reset]')!.click();
  frame();
}
const mesh = (name: string) => scene.getObjectByName(name) as T.InstancedMesh;
const matrix = (node: T.InstancedMesh, index = 0) => {
  const m = new T.Matrix4();
  node.getMatrixAt(index, m);
  return m;
};
const pending: Promise<unknown>[] = [];
let delayBridge: Promise<void> | undefined;
let failGun = false;
async function settle(issues = '') {
  do {
    await Promise.all(pending.splice(0));
    await new Promise(resolve => setTimeout(resolve, 0));
  } while (pending.length);
  frame();
  expect(document.querySelector('[data-assets]')!.textContent).toBe(issues);
}

beforeAll(async () => {
  document.body.innerHTML = '<canvas id="game-canvas"></canvas>';
  vi.spyOn(document, 'baseURI', 'get').mockReturnValue('https://inventory.test/');
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => { tick = cb; return 1; });
  vi.spyOn(T.TextureLoader.prototype, 'loadAsync').mockResolvedValue(new T.Texture());
  vi.spyOn(AssetLoader.prototype, 'loadManifest').mockResolvedValue(manifest);
  const { loadAssetOrProxy, loadInstancedAsset } = AssetLoader.prototype;
  vi.spyOn(AssetLoader.prototype, 'loadAssetOrProxy').mockImplementation(function (this: AssetLoader, ...args) {
    const job = failGun && args[0] === 'segunda-light-gun'
      ? Promise.resolve({ object: args[1](), source: 'proxy' as const }) : loadAssetOrProxy.apply(this, args);
    pending.push(job);
    return job;
  });
  vi.spyOn(AssetLoader.prototype, 'loadInstancedAsset').mockImplementation(function (this: AssetLoader, ...args) {
    const job = delayBridge && args[0] === 'piave-railway-bridge'
      ? delayBridge.then(() => loadInstancedAsset.apply(this, args)) : loadInstancedAsset.apply(this, args);
    pending.push(job);
    return job;
  });
  localDecoder();
  resize(640, 320);
  await startLab();
  now = performance.now();
  await settle();
});

afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function resize(width: number, height: number) {
  vi.stubGlobal('innerWidth', width);
  vi.stubGlobal('innerHeight', height);
  Object.defineProperties(document.querySelector('canvas')!, {
    clientWidth: { value: width, configurable: true }, clientHeight: { value: height, configurable: true },
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.id === 'lab-tools') return new DOMRect(44, 10, width - 88, height - 22);
    return new DOMRect(0, 0, this.hidden ? 0 : 14 + (this.textContent?.length ?? 0) * 7, 23);
  });
  window.dispatchEvent(new Event('resize'));
}

const hashes = new WeakMap<T.BufferGeometry, string>();
function displayed() {
  const ids = new Set<string>();
  const projection = new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const local = new T.Matrix4(), point = new T.Vector3();
  scene.traverseVisible(node => {
    if (!(node instanceof T.Mesh) || !node.layers.test(camera.layers) || !node.material.visible || !node.material.opacity) return;
    const geo: T.BufferGeometry = node.geometry;
    const pos = geo.getAttribute('position');
    if (!pos?.count || !geo.drawRange.count) return;
    if (!hashes.has(geo)) hashes.set(geo, signature(geo));
    const id = sources.get(hashes.get(geo)!);
    if (!id || ids.has(id)) return;
    const instanced = node instanceof T.InstancedMesh;
    const end = Math.min(geo.index?.count ?? pos.count, geo.drawRange.start + geo.drawRange.count);
    if (!geo.boundingBox) geo.computeBoundingBox();
    for (let i = 0; i < (instanced ? node.count : 1); i++) {
      if (instanced) node.getMatrixAt(i, local);
      else local.identity();
      local.premultiply(node.matrixWorld);
      if (!local.determinant()) continue;
      local.premultiply(projection);
      if (!new T.Frustum().setFromProjectionMatrix(local).intersectsBox(geo.boundingBox!)) continue;
      for (let j = geo.drawRange.start; j + 2 < end; j += 3) {
        point.fromBufferAttribute(pos, geo.index?.getX(j) ?? j).applyMatrix4(local);
        if (Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)) < 1) {
          ids.add(id);
          break;
        }
      }
      if (ids.has(id)) break;
    }
  });
  return ids;
}

it('preserves collapse and disabled poses through a late bridge and failed gun retry', async () => {
  let release!: () => void;
  delayBridge = new Promise(resolve => { release = resolve; });
  select('Focus', 'Crossings');
  select('View', 'All down');
  expect(mesh('piave_proxy_spans').count).toBe(0);
  expect(displayed()).not.toContain('piave-railway-bridge');
  release();
  delayBridge = undefined;
  await settle();
  expect(mesh('piave_bridge_spans').count).toBe(0);
  expect(mesh('piave_sunken_spans').count).toBe(4);
  expect(displayed()).toContain('piave-railway-bridge');
  reset();
  expect(mesh('piave_bridge_spans').count).toBe(4);

  failGun = true;
  select('Focus', 'Winter rail');
  select('View', 'Wagon disabled');
  await settle('segunda-defenses · missing');
  expect(displayed()).not.toContain('segunda-light-gun');
  failGun = false;
  const retry = document.querySelector<HTMLButtonElement>('[data-retry]')!;
  retry.click();
  retry.click();
  await settle();
  const rear = mesh('segunda_west_wagon_3');
  expect(rear.getObjectsByProperty('name', 'GunYaw')).toHaveLength(1);
  expect(rear.getObjectByName('GunElevation')!.quaternion.equals(rear.getObjectByName('GunDisabledPose')!.quaternion)).toBe(true);
  expect(displayed()).toContain('segunda-light-gun');
  reset();
});

it('projects decoded GLB geometry from every manifest and wave25 file in the Lab cameras', async () => {
  const expected = [...Object.keys(manifest.assets), ...readdirSync('public/assets/wave25')
    .filter(file => file.endsWith('.glb')).map(file => 'wave25/' + file.slice(0, -4))];
  const seen = new Set<string>();
  const required: Record<string, string[]> = {
    'Offset court': ['winter-outbuilding', 'winter-farmhouse-lod', 'winter-poplar'],
    'Sluice and keeper': ['segunda-house'],
    'Gun pit': ['flak88', 'suzzara-flak-pit'],
    'Gun wreck': ['suzzara-flak-wreck', 'suzzara-flak-pit'],
    'Piave intact': ['piave-railway-bridge'],
    'East firing': ['flak88', 'piave-flak-tower', 'piave-flak-casemate'],
    'Engine steam': ['segunda-engine'],
    'Winter hearth': ['winter-smoking-farmhouse'],
    'Wagon firing': ['segunda-light-gun', 'segunda-open-wagon'],
    'Crossing fire': ['segunda-light-gun'],
  };
  for (const focus of Array.from(menu('Focus').options, option => option.value)) {
    select('Focus', focus);
    const presets = Array.from(menu('View').options, option => option.value);
    for (const view of presets.length ? presets : ['']) {
      if (view) select('View', view);
      await settle();
      const visible = displayed();
      for (const id of required[view] ?? []) expect(visible, view).toContain(id);
      for (const id of visible) seen.add(id);
    }
    if (focus === 'Suzzara depot') {
      select('Depot state', 'Ruin');
      expect(displayed().has('ruin')).toBe(true);
      seen.add('ruin');
      reset();
    }
  }
  expect([...seen].sort()).toEqual(expected.sort());
});

it.each([[640, 320], [844, 390]])('keeps Wreck clear of its projected silhouette at %i × %i', (width, height) => {
  resize(width!, height!);
  select('Focus', 'Defenses');
  const tag = Array.from(document.querySelectorAll<HTMLElement>('.lab-tag:not([hidden])')).find(el => el.textContent === 'Wreck')!;
  const y = Number(tag.style.transform.match(/px,([\d.]+)px/)![1]);
  const wreck = scene.getObjectsByProperty('isMesh', true).find(node => {
    const geo = (node as T.Mesh).geometry;
    return geo.getAttribute('position') && sources.get(signature(geo)) === 'suzzara-flak-wreck';
  })!;
  const bounds = new T.Box3().setFromObject(wreck).applyMatrix4(
    new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  expect(y + 12 < (1 - bounds.max.y) * height! / 2 || y - 12 > (1 - bounds.min.y) * height! / 2).toBe(true);
});

it('removes destroyed convoy vehicles and restores them on reset', () => {
  select('Focus', 'Convoy');
  reset();
  expect(displayed()).toContain('piave-truck');
  expect(displayed()).toContain('segunda-engine');
  document.querySelector<HTMLButtonElement>('[data-blast]')!.click();
  frame();
  expect(displayed()).not.toContain('piave-truck');
  expect(displayed()).not.toContain('segunda-engine');
  expect(displayed()).toContain('segunda-boxcar');
  expect(mesh('lab_staff_car').visible).toBe(true);
  reset();
  expect(displayed()).toContain('piave-truck');
  expect(displayed()).toContain('segunda-engine');
});

it('cuts all eight pier combinations, restores the train and clears only the revealed gun', async () => {
  select('Focus', 'Crossings');
  await settle();
  const piers = mesh('piave_bridge_piers');
  const spans = mesh('piave_bridge_spans');
  const fallen = mesh('piave_sunken_spans');
  const water = scene.children.find(child => child.userData.riverUniforms)!.userData.riverUniforms;
  for (const [mask, view] of ['Piave intact', 'South down', 'Center down', 'South + center',
    'North down', 'Both ends', 'Center + north', 'All down'].entries()) {
    select('View', view);
    const standing = [0, 1, 2].map(i => Number(!(mask & (1 << i))));
    expect(water.uPierActive.value.toArray()).toEqual(standing);
    expect(standing.map((_, i) => matrix(piers, i).determinant())).toEqual(standing);
    const down = standing.filter(Boolean).length < 2;
    expect(fallen.visible).toBe(down);
    expect(spans.count).toBe(down ? standing[0]! + standing[2]! : 4);
    if (down) expect(fallen.count).toBe(4 - spans.count);
  }
  reset();
  expect(spans.count).toBe(4);
  expect(fallen.visible).toBe(false);
  select('View', 'Train pass');
  const stack = mesh('StackLip');
  const start = stack.getWorldPosition(new T.Vector3());
  frame(0.1);
  expect(stack.getWorldPosition(new T.Vector3()).z).toBeGreaterThan(start.z);
  expect(water.uTime.value).toBeGreaterThan(0);
  select('View', 'Engine hit');
  expect(displayed().has('segunda-engine')).toBe(false);
  reset();
  expect(stack.parent).toBeTruthy();
  select('View', 'East hidden');
  const site = () => ['flak88', 'piave-flak-tower', 'piave-flak-casemate'].map(id => !!matrix(mesh(id), 2).determinant());
  expect(site()).toEqual([false, false, false]);
  select('View', 'East firing');
  expect(site()).toEqual([true, true, true]);
  let flash = false;
  for (let i = 0; i < 50; i++) {
    frame(0.1);
    flash ||= mesh('flak_flash').visible;
  }
  expect(flash).toBe(true);
  select('View', 'East hit');
  expect(site()).toEqual([false, true, true]);
  reset();
  expect(site()).toEqual([false, false, false]);
  select('View', 'Roggia');
  expect(mesh('countryside_road_props').geometry.groups).toHaveLength(3);
  select('View', 'Brazil creek');
  const bridges = scene.getObjectsByProperty('name', 'brazil_creek_bridge');
  expect(bridges.some(b => Math.abs(b.getWorldPosition(new T.Vector3()).project(camera).x) < 0.1)).toBe(true);
});

it('fits cargo, animates live mounts and muzzle flashes, then restores both disabled poses', async () => {
  select('Focus', 'Winter rail');
  await settle();
  const rack = mesh('segunda_wagon_3').getObjectByName('GunSocket')!;
  expect(rack.getObjectsByProperty('name', 'TransportChocks')).toHaveLength(3);
  expect(displayed()).toContain('segunda-open-wagon');
  expect(displayed()).toContain('segunda-light-gun');
  for (const [working, disabled] of [['Wagon firing', 'Wagon disabled'], ['Crossing fire', 'Crossing disabled']] as const) {
    select('View', working);
    const root = working === 'Wagon firing' ? mesh('segunda_west_wagon_3').getObjectByName('GunSocket')!
      : mesh('segunda_railway').children.find(child => child.getObjectByName('GunYaw') && !child.getObjectByName('GunSocket'))!;
    expect(root.getObjectByName('TransportChocks')).toBeUndefined();
    const yaw = root.getObjectByName('GunYaw')!;
    const barrel = root.getObjectByName('GunElevation')!;
    const rest = root.getObjectByName('GunDisabledPose')!;
    const flash = root.getObjectByName('GunMuzzle')!.children[0]!;
    const angle = yaw.rotation.y;
    let fired = false;
    for (let i = 0; i < 20; i++) {
      frame(0.1);
      fired ||= flash.visible;
    }
    expect(fired).toBe(true);
    expect(yaw.rotation.y).not.toBe(angle);
    expect(barrel.rotation.x).toBeLessThan(0);
    select('View', disabled);
    expect(barrel.quaternion.equals(rest.quaternion)).toBe(true);
    expect(flash.visible).toBe(false);
    reset();
    expect(menu('View').value).toBe(working);
    expect(barrel.quaternion.equals(rest.quaternion)).toBe(false);
  }
  select('View', 'Wagon spark');
  const contact = mesh('segunda_wagon_3').children[0]!;
  expect(contact.visible).toBe(true);
  for (let i = 0; i < 5; i++) frame(0.1);
  expect(contact.visible).toBe(false);
  reset();
  expect(menu('View').value).toBe('Cargo');
  select('View', 'Engine disabled');
  const smoke = new T.Color(), steam = new T.Color();
  mesh('segunda_plume').getColorAt(0, smoke);
  expect(mesh('segunda_loco').children[0]!.visible).toBe(true);
  reset();
  expect(menu('View').value).toBe('Engine steam');
  expect(mesh('segunda_loco').children[0]!.visible).toBe(false);
  mesh('segunda_plume').getColorAt(0, steam);
  expect(steam.r).toBeGreaterThan(smoke.r);
  select('View', 'Level crossing');
  for (const name of ['segunda_crossing_boards', 'segunda_crossing_ramps']) {
    expect(mesh(name).position.clone().project(camera).length()).toBeLessThan(1.01);
  }
  select('View', 'Flock flight');
  const geese = mesh('winter_geese');
  const origin = geese.position.clone();
  frame(0.1);
  expect(geese.position.distanceTo(origin)).toBeGreaterThan(1);
  reset();
  expect(geese.position).toEqual(origin);
});

it('frames real bank trees, cobbles, reeds, alders, roots and hedges', async () => {
  select('Focus', 'Crossings');
  select('View', 'Piave bank');
  await settle();
  const flora = mesh('countryside_flora_vineyards');
  const pos = flora.geometry.getAttribute('position'), colors = flora.geometry.getAttribute('color');
  const point = new T.Vector3(), color = new T.Color();
  function centered() {
    point.project(camera);
    return Math.max(Math.abs(point.x), Math.abs(point.y)) < 0.75 && Math.abs(point.z) < 1;
  }
  for (const [view, palette] of [
    ['Piave bank', [0x5c4028]], ['Cobbles', [0x7c786e, 0x8d887d, 0x6b685f]], ['Cobbles', [0x596b3a]],
    ['Pond alders', [0x465832, 0x556436, 0x3f502d]], ['Field hedge', [0x4d5932]],
  ] as const) {
    select('View', view);
    const wanted = new Set<number>(palette);
    let count = 0;
    for (let i = 0; i < pos.count; i++) {
      if (!wanted.has(color.fromBufferAttribute(colors, i).getHex())) continue;
      point.fromBufferAttribute(pos, i).applyMatrix4(flora.matrixWorld);
      if (centered()) count++;
    }
    expect(flora.visible && count >= 3, view).toBe(true);
  }
  select('Focus', 'Winter rail');
  await settle();
  for (const [view, id] of [
    ['Winter bank', 'winter_roots'], ['Winter bank', 'winter_alders'], ['Winter hedge', 'winter_hedges'],
    ['Marsh reeds', 'winter_rushes'], ['Box reeds', 'winter_props'],
  ] as const) {
    select('View', view);
    const batch = mesh(id);
    let count = 0;
    for (let i = 0; i < batch.count; i++) {
      point.setFromMatrixPosition(matrix(batch, i)).applyMatrix4(batch.matrixWorld);
      if (id === 'winter_rushes' && Math.abs(point.y - 0.08) > 0.001) continue;
      if (id === 'winter_props') {
        batch.getColorAt(i, color);
        if (![0xa78a59, 0x857044].includes(color.getHex())) continue;
      }
      if (centered()) count++;
    }
    expect(batch.visible && count > 0, id).toBe(true);
  }
});

it('plays the Suzzara blast and pit swap, Suffolk hits, gate flash and clearance', async () => {
  select('Focus', 'Suzzara yard');
  await settle();
  select('View', 'Gun wreck');
  expect(mesh('pro_flak_w_intact').visible).toBe(false);
  expect(displayed()).toContain('suzzara-flak-wreck');
  expect(displayed()).toContain('suzzara-flak-pit');
  reset();
  expect(mesh('pro_flak_w_intact').visible).toBe(true);
  select('View', 'Depot blast');
  expect(mesh('prologue_blast_fireballs').visible).toBe(true);
  expect(displayed()).toContain('ruin');
  reset();
  expect(mesh('prologue_blast_fireballs').visible).toBe(false);
  select('Focus', 'Field props');
  select('View', 'Hit');
  expect(mesh('gunnery_gun_3').rotation.x).toBeCloseTo(T.MathUtils.degToRad(78));
  expect(mesh('suffolk_range_dust').visible).toBe(true);
  reset();
  expect(mesh('gunnery_gun_3').rotation.x).toBe(0);
  expect(mesh('suffolk_range_dust').visible).toBe(false);
  select('View', 'Impact');
  expect(mesh('suffolk_range_dust').visible).toBe(true);
  select('View', 'Passed');
  const rings = mesh('suffolk_nav_rings');
  frame(0.1);
  expect(matrix(rings).getMaxScaleOnAxis()).toBeGreaterThan(1);
  for (let i = 0; i < 4; i++) frame(0.1);
  expect(matrix(rings).getMaxScaleOnAxis()).toBeLessThan(0.01);
  reset();
  expect(matrix(rings).getMaxScaleOnAxis()).toBeGreaterThan(0.9);
  select('View', 'Clearance');
  const before = matrix(rings, 4);
  frame(0.1);
  expect(matrix(rings, 4)).not.toEqual(before);
});
