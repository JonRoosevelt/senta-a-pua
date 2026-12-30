// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AssetLoader } from '../src/render/assetLoader.ts';
import { rushClump, winterCrown } from '../src/world/segundaWinter.ts';
import { fighterLoader, loadTrainer } from './trainer.ts';
import * as labSim from '../src/debug/labSim.ts';
import { startLab } from '../src/debug/lab.ts';

const render = vi.hoisted(() => vi.fn());
vi.mock('../src/render/renderer.ts', () => ({
  resolveRendererProfile: () => ({ mobile: true }),
  createGameRenderer: () => ({ setSize: vi.fn(), render }),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  render.mockClear();
  document.body.replaceChildren();
});

function setup() {
  const canvas = document.createElement('canvas');
  canvas.id = 'game-canvas';
  document.body.append(canvas);
  vi.stubGlobal('innerWidth', 640);
  vi.stubGlobal('innerHeight', 320);
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 320 } });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.id === 'lab-tools') return new DOMRect(44, 10, innerWidth - 88, 289);
    const width = this.textContent === 'Bf 109 · CHASE' ? 99 : this.textContent === 'P-47' ? 41 : 64;
    return new DOMRect(0, 0, this.hidden ? 0 : width, 23);
  });
  const frames = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  let now = performance.now();
  return () => frames.mock.calls.at(-1)![0]((now = Math.max(now + 1000 / 60, performance.now())));
}

const manifest = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8'));
function asset(id: string) {
  const file = readFileSync('public/' + manifest.assets[id].url);
  const glb = JSON.parse(file.toString('utf8', 20, 20 + file.readUInt32LE(12)));
  const bounds = new T.Box3();
  for (const mesh of glb.meshes) {
    for (const part of mesh.primitives) {
      const { min, max } = glb.accessors[part.attributes.POSITION];
      bounds.expandByPoint(new T.Vector3().fromArray(min));
      bounds.expandByPoint(new T.Vector3().fromArray(max));
    }
  }
  const size = bounds.getSize(new T.Vector3());
  const object = new T.Mesh(new T.BoxGeometry(size.x, size.y, size.z));
  object.name = id;
  return { object, source: 'glb' as const };
}

it('waits for the trainer and renders four aircraft together before revealing the line', async () => {
  const frame = setup();
  let ready!: () => void;
  const trainer = new Promise<void>((resolve) => {
    ready = resolve;
  });
  vi.spyOn(AssetLoader.prototype, 'loadAssetOrProxy').mockImplementation(async (id) => {
    if (id === 'cadet_trainer') {
      await trainer;
      return { object: await loadTrainer(), source: 'glb' };
    }
    return asset(id);
  });
  const start = startLab();
  await Promise.resolve();
  expect(document.querySelector('#lab-loading')).toBeTruthy();
  expect(document.querySelector('#lab-tools')).toBeNull();
  expect(render).not.toHaveBeenCalled();
  ready();
  await start;
  expect(document.querySelector('#lab-loading')).toBeTruthy();
  frame();
  expect(document.querySelector('#lab-loading')).toBeNull();
  const scene: T.Scene = render.mock.calls[0]![0];
  const sleepers = scene.getObjectByName('convoy_sleepers') as T.InstancedMesh;
  const timber = new T.Box3().setFromObject(sleepers);
  expect(timber.min.y).toBeCloseTo(0.08, 4);
  expect(timber.max.y).toBeCloseTo(0.12, 4);
  for (const side of [-1, 1]) {
    const rail = scene.children.find(node => node.position.z === sleepers.position.z + side * 0.88)!;
    const steel = new T.Box3().setFromObject(rail);
    expect(steel.min.y).toBeCloseTo(timber.max.y, 4);
    expect(steel.max.y).toBeCloseTo(0.16, 4);
    expect(steel.max.z - steel.min.z).toBeCloseTo(0.28, 4);
  }
  const line = scene.children.filter(node => node instanceof T.Group && Math.abs(node.position.x) < 30 &&
    ['p47', 'bf109', 'cadet_trainer'].includes(node.children[0]?.name ?? ''));
  expect(line.map((node) => node.children[0]?.name)).toEqual(['p47', 'bf109', 'cadet_trainer', 'p47']);
  const tags = () => Array.from(document.querySelectorAll('.lab-tag:not([hidden])'), (el) => el.textContent);
  expect(tags()).toHaveLength(4);
  expect(tags()).toContain('Cadet · fixed');
  expect(tags()).toContain('Bf 109 · down');
  const parked = line[2]!;
  expect(parked.children).toHaveLength(1);
  expect(new T.Box3().setFromObject(parked, true).min.y).toBeCloseTo(0);
  expect(parked.position.y).toBe(1.537);
  expect(T.MathUtils.radToDeg(parked.rotation.x)).toBeCloseTo(12.084, 4);
  expect(parked.children[0]!.scale.toArray()).toEqual([11, 11, 11]);
  const body = parked.getObjectByName('fuselage') as T.Mesh;
  const vertices = body.geometry.getAttribute('position');
  const point = new T.Vector3();
  const bottoms = [Infinity, Infinity, Infinity];
  for (let i = 0; i < vertices.count; i++) {
    point.fromBufferAttribute(vertices, i);
    const wheel = point.z > 0.36 ? 2 : point.x < 0 ? 0 : 1;
    bottoms[wheel] = Math.min(bottoms[wheel]!, point.applyMatrix4(body.matrixWorld).y);
  }
  for (const y of bottoms) expect(Math.abs(y)).toBeLessThan(0.001);
  const flying = scene.children.find(node => node.position.x === 670 && node.getObjectByName('propeller'))!;
  expect(flying.rotation.x).toBeLessThan(0);
  frame();
  expect(parked.getObjectByName('propeller')!.rotation.z).not.toBe(flying.getObjectByName('propeller')!.rotation.z);
  const stripes = scene.children.filter((node): node is T.Mesh => node instanceof T.Mesh &&
    (node.scale.x === 0.4 || node.scale.x === 0.5) && node.scale.y === 0.021);
  expect(stripes).toHaveLength(54);
  for (const stripe of stripes) {
    expect(stripe.material).toMatchObject({ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  }
  const takeoff = scene.children.find(node => node.children[0]?.name === 'p47' && node.position.x === 270)!;
  expect(takeoff.position.y - 1.5).toBeCloseTo(stripes[0]!.scale.y, 5);
  const focus = document.querySelector<HTMLSelectElement>('[aria-label="Focus"]')!;
  await vi.waitFor(() => expect(document.body.textContent).not.toContain('…'));
  const counts = {
    Structures: 4,
    Houses: 2,
    Airfield: 3,
    'Pisa tower': 1,
    'Suzzara depot': 1,
    Village: 3,
    Farm: 6,
    Defenses: 6,
    'Rail yard': 4,
    Supplies: 4,
  };
  for (const [name, count] of Object.entries(counts)) {
    focus.value = name;
    focus.dispatchEvent(new Event('change'));
    frame();
    expect(tags(), name).toHaveLength(count);
    const view = document.querySelector<HTMLSelectElement>('[aria-label="View"]')!;
    const depot = document.querySelector<HTMLSelectElement>('[aria-label="Depot state"]')!;
    const camera: T.PerspectiveCamera = render.mock.calls.at(-1)![1];
    if (name === 'Structures') {
      expect(tags()).toEqual(['Cerea · full', 'Cerea · LOD', 'Winter farm', 'Piave farm']);
    }
    if (name === 'Defenses') {
      expect(tags()).toEqual(['Ammo depot', 'Bunker', 'Flak 88', 'Wreck', 'Light gun', 'Suzzara pit']);
      for (const [id, dx] of [['flak88', 10], ['suzzara-flak-wreck', 16], ['segunda-light-gun', 22]] as const) {
        const slot = scene.children.find(g => g.position.x === camera.position.x + dx && g.position.z === 0)!;
        expect(slot.children).toHaveLength(1);
        expect(slot.children[0]!.name).toBe(id);
        expect(slot.children[0]!.scale.toArray()).toEqual([1, 1, 1]);
        expect(slot.children[0]!.rotation.y).toBe(id === 'segunda-light-gun' ? Math.PI / 2 : 0);
      }
    }
    if (name === 'Rail yard') {
      expect(tags()).toEqual(['Rail bridge', 'Engine', 'Boxcar', 'Open wagon']);
      const bridge = scene.getObjectByName('piave-railway-bridge')!;
      expect(bridge.parent!.position.toArray()).toEqual([camera.position.x, 0, -13]);
      expect(bridge.scale.toArray()).toEqual([1, 1, 1]);
      expect(bridge.rotation.y).toBe(0);
      expect(new T.Box3().setFromObject(bridge).min.y).toBeCloseTo(0);
    }
    if (name === 'Supplies') {
      expect(tags()).toEqual(['Barrel', 'Stack', 'Barricade', 'Single crate']);
      const crate = scene.getObjectByName('crate')!;
      expect(crate.scale.toArray()).toEqual([1, 1, 1]);
      expect(new T.Box3().setFromObject(crate).min.y).toBeCloseTo(0);
    }
    if (name === 'Houses') {
      const pair = scene.children.filter(g => Math.abs(g.position.x - camera.position.x) === 7);
      expect(pair.map(g => g.children[0]?.name)).toEqual(['segunda-house', 'suffolk-house']);
      for (const g of pair) {
        expect(g.position.z).toBe(0);
        expect(g.children[0]!.scale.toArray()).toEqual([1, 1, 1]);
        expect(g.children[0]!.rotation.y).toBe(0);
      }
      expect(depot.hidden).toBe(true);
      expect(view.hidden).toBe(false);
      for (const angle of ['+Z', '−Z', 'Top']) {
        view.value = angle;
        view.dispatchEvent(new Event('change'));
        frame();
        expect(tags()).toEqual(['Cerea', 'Suffolk']);
        if (angle === 'Top') expect(camera.getWorldDirection(new T.Vector3()).y).toBeLessThan(-0.99);
        else expect(Math.sign(camera.position.z)).toBe(angle === '+Z' ? 1 : -1);
      }
    }
    if (name === 'Pisa tower') {
      const tower = scene.getObjectByName('pisa-tower')!;
      expect(tags()).toEqual(['Pisa tower']);
      expect(new T.Box3().setFromObject(tower).max.y).toBe(56);
      view.value = 'West';
      view.dispatchEvent(new Event('change'));
      frame();
      expect(camera.position.x).toBeLessThan(tower.parent!.position.x);
      expect(camera.position.z).toBe(tower.parent!.position.z);
      expect(tags()).toEqual(['Pisa tower']);
    }
    if (name === 'Suzzara depot') {
      const bay = scene.getObjectByName('bay')!.parent!;
      const ruin = scene.getObjectByName('ruin')!.parent!;
      expect(bay.children.map(node => node.name).sort()).toEqual(['bay', 'hangar01']);
      expect(ruin.children).toHaveLength(2);
      const ember = ruin.children.find(node => node instanceof T.Mesh && node.geometry instanceof T.CircleGeometry)!;
      for (const angle of ['+Z', '−Z', 'Top']) {
        view.value = angle;
        view.dispatchEvent(new Event('change'));
        frame();
        const eye = camera.position.clone();
        for (const state of ['Ruin', 'Embers', 'Smoke', 'Both', 'Intact']) {
          depot.value = state;
          frame();
          expect(camera.position).toEqual(eye);
          expect(bay.visible).toBe(state === 'Intact');
          expect(ruin.visible).toBe(!bay.visible);
          expect(ember.visible).toBe(state === 'Embers' || state === 'Both');
        }
      }
      depot.value = 'Both';
      document.querySelector<HTMLButtonElement>('[data-reset]')!.click();
      frame();
      expect(bay.visible).toBe(true);
    }
    if (name === 'Farm') {
      expect(tags()).toEqual(['Winter farm', 'Sheds', 'Poplars', 'Oak', 'Willow', 'Rushes']);
      const bounds = [new T.Box3().setFromObject(scene.getObjectByName('winter-poplar')!)];
      for (const [tag, geometry, scale] of [
        ['Oak', winterCrown(true), [12, 12, 12]],
        ['Willow', winterCrown(false), [11, 14, 11]],
        ['Rushes', rushClump(), [4, 3, 5]],
      ] as const) {
        const plant = scene.getObjectByName(tag) as T.Mesh;
        expect(plant.geometry.getAttribute('position').array).toEqual(geometry.getAttribute('position').array);
        expect(plant.scale.toArray()).toEqual(scale);
        const box = new T.Box3().setFromObject(plant);
        expect(Math.abs(box.min.y)).toBeLessThan(0.1);
        expect(bounds.some((other) => box.intersectsBox(other))).toBe(false);
        bounds.push(box);
      }
    }
  }
  for (const name of ['Pursuit', 'Intercept', 'Evasion']) {
    focus.value = name;
    focus.dispatchEvent(new Event('change'));
    document.querySelector<HTMLButtonElement>('[data-reset]')!.click();
    const panel = document.querySelector('#lab-tools')!.getBoundingClientRect();
    for (let i = 0; i < 5; i++) {
      frame();
      expect(tags(), name).toEqual(['P-47', 'Bf 109 · CHASE']);
      for (const tag of document.querySelectorAll<HTMLElement>('.lab-tag:not([hidden])')) {
        const x = parseFloat(tag.style.transform.slice('translate('.length));
        const half = tag.getBoundingClientRect().width / 2;
        expect(x - half, name).toBeGreaterThanOrEqual(panel.left);
        expect(x + half, name).toBeLessThanOrEqual(panel.right);
      }
    }
  }
});

it('parks the Bf 109 on three wheels and cycles only its own gear while the other fighters fly', async () => {
  const frame = setup();
  const loader = fighterLoader();
  const model = await loader.loadAssetOrProxy('bf109', () => new T.Group());
  expect(model.source).toBe('glb');
  const world = labSim.createLab();
  vi.spyOn(labSim, 'createLab').mockReturnValue(world);
  vi.spyOn(AssetLoader.prototype, 'loadAssetOrProxy').mockImplementation(async id => {
    if (id === 'bf109') return model;
    const result = asset(id);
    if (id === 'cadet_trainer') result.object.add(Object.assign(new T.Group(), { name: 'gear' }));
    return result;
  });
  await startLab();
  frame();
  const scene: T.Scene = render.mock.calls[0]![0];
  const fighters = scene.children.filter(g => g.getObjectByName('bf109'));
  expect(fighters).toHaveLength(5);
  const parked = fighters[0]!, pursuit = fighters[1]!;
  const gear = parked.getObjectByName('gear') as T.Mesh;
  expect(new T.Box3().setFromObject(parked, true).min.y).toBeCloseTo(0, 5);
  expect(parked.children).toHaveLength(1);
  expect(parked.getObjectsByProperty('name', 'gear')).toHaveLength(1);
  expect(gear.visible).toBe(true);
  expect(parked.position.y).toBe(1.23425);
  expect(T.MathUtils.radToDeg(parked.rotation.x)).toBeCloseTo(11.04547, 5);
  const vertices = gear.geometry.getAttribute('position');
  const point = new T.Vector3();
  const bottoms = [Infinity, Infinity, Infinity];
  for (let i = 0; i < vertices.count; i++) {
    point.fromBufferAttribute(vertices, i);
    const wheel = point.z < -3 ? 2 : point.x < 0 ? 0 : 1;
    bottoms[wheel] = Math.min(bottoms[wheel]!, point.applyMatrix4(gear.matrixWorld).y);
  }
  for (const y of bottoms) expect(Math.abs(y)).toBeLessThan(0.00001);
  const rotor = parked.getObjectByName('propeller_blades') as T.Mesh;
  const m = rotor.matrixWorld.elements;
  const blades = rotor.geometry.getAttribute('position');
  let clearance = Infinity;
  for (let i = 0; i < blades.count; i++) {
    point.fromBufferAttribute(blades, i);
    clearance = Math.min(clearance, m[13] + m[9] * point.z - Math.hypot(m[1], m[5]) * Math.hypot(point.x, point.y));
  }
  expect(clearance).toBeGreaterThan(0.824);
  const chase = world.find(e => e.name === 'Pursuit')!;
  const enemy = chase.state.planes[1]!.p;
  for (const mode of ['CHASE', 'EXTEND', 'RETURN'] as const) {
    chase.state.combat.fighter.aiState = mode;
    frame();
    expect(pursuit.getObjectByName('propeller')!.rotation.z).toBeCloseTo(enemy.propAngle, 8);
    expect(pursuit.rotation.x).toBeCloseTo(T.MathUtils.degToRad(enemy.rotationDeg.x), 8);
    expect(pursuit.position.y).toBe(enemy.pos.y);
  }
  const states = new Set<boolean>();
  for (let i = 0; i < 145; i++) {
    frame();
    states.add(gear.visible);
    expect(document.body.textContent).toContain(gear.visible ? 'Bf 109 · down' : 'Bf 109 · up');
    for (const plane of fighters.slice(1)) expect(plane.getObjectByName('gear')!.visible).toBe(false);
  }
  expect(states.size).toBe(2);
  for (const plane of scene.getObjectsByProperty('name', 'cadet_trainer')) {
    expect(plane.getObjectByName('gear')!.visible).toBe(true);
  }
  document.querySelector<HTMLSelectElement>('[aria-label="Aircraft"]')!.selectedIndex = 1;
  const fly = document.querySelector<HTMLButtonElement>('[data-fly]')!;
  fly.click();
  frame();
  frame();
  expect(gear.visible).toBe(true);
  fly.click();
  frame();
  expect(parked.position.y).toBe(1.23425);
  loader.dispose();
});

it.each(['p47', 'bf109', 'cadet_trainer'])('warns when %s fails without substituting a different aircraft', async failed => {
  const frame = setup();
  vi.spyOn(AssetLoader.prototype, 'loadAssetOrProxy').mockImplementation(async (id) => {
    if (id === failed) throw new Error('unavailable');
    return asset(id);
  });
  await startLab();
  frame();
  expect(document.querySelector('#lab-loading')).toBeNull();
  expect(document.querySelector('footer b')?.textContent).toBe('Missing ' + failed);
  const scene: T.Scene = render.mock.calls[0]![0];
  const planes = scene.getObjectsByProperty('name', 'p47_proxy');
  expect(planes).toHaveLength(failed === 'p47' ? 12 : 0);
  for (const plane of planes) {
    expect(plane.parent!.children).toHaveLength(1);
    expect(plane.getObjectsByProperty('name', 'gear')).toHaveLength(1);
    expect(plane.getObjectByName('gear')!.visible).toBe(plane.parent!.position.y < 8);
  }
});

it('marks a missing Suffolk house without showing another Cerea', async () => {
  const frame = setup();
  vi.spyOn(AssetLoader.prototype, 'loadAssetOrProxy').mockImplementation(async id => {
    if (id === 'suffolk-house') throw new Error('offline');
    return asset(id);
  });
  await startLab();
  await vi.waitFor(() => expect(document.body.textContent).toContain('Suffolk · missing'));
  const focus = document.querySelector<HTMLSelectElement>('[aria-label="Focus"]')!;
  focus.value = 'Houses';
  focus.dispatchEvent(new Event('change'));
  frame();
  expect(document.querySelector('footer b')?.textContent).toBe('Missing suffolk-house');
  const scene: T.Scene = render.mock.calls[0]![0];
  const camera: T.Camera = render.mock.calls[0]![1];
  expect(scene.children.find(g => g.position.x === camera.position.x + 7)!.children).toHaveLength(0);
});

it('starts the Effects fire on the steel axis, excluding the ground patch', async () => {
  const frame = setup();
  const world = labSim.createLab();
  const effects = world.find(e => e.name === 'Effects')!;
  effects.rate = 0;
  vi.spyOn(labSim, 'createLab').mockReturnValue(world);
  const bytes = readFileSync('public/' + manifest.assets.barrel01.url);
  const gltf = new GLTFLoader().register(() => ({
    name: 'geometry-only', loadTexture: async () => new T.Texture(),
  }));
  const { scene: barrel } = await gltf.parseAsync(new Uint8Array(bytes).buffer, '');
  const vertices = (barrel.getObjectByProperty('isMesh', true) as T.Mesh).geometry.getAttribute('position');
  const steel = new T.Box3();
  for (let i = 0; i < vertices.count; i++) {
    if (vertices.getY(i) > 0.05) steel.expandByPoint(new T.Vector3().fromBufferAttribute(vertices, i));
  }
  vi.spyOn(AssetLoader.prototype, 'loadAssetOrProxy').mockImplementation(async id =>
    id === 'barrel01' ? { object: barrel.clone(), source: 'glb' } : asset(id));
  await startLab();
  frame();
  const scene: T.Scene = render.mock.calls[0]![0];
  const drum = scene.children.find(g => g.position.x === effects.x - 8 && g.position.z === effects.z)!;
  const axis = steel.getCenter(new T.Vector3()).add(drum.position);
  const particles = scene.children.find(g => g instanceof T.InstancedMesh && g.geometry instanceof T.IcosahedronGeometry) as T.InstancedMesh;
  const matrix = new T.Matrix4();
  const starts = Array.from({ length: particles.count }, (_, i) => {
    particles.getMatrixAt(i, matrix);
    return new T.Vector3().setFromMatrixPosition(matrix);
  }).filter(p => p.y === 1 && p.z < 0);
  expect(starts.some(p => Math.hypot(p.x - axis.x, p.z - axis.z) < 0.001)).toBe(true);
  expect(starts.some(p => p.x === effects.x && p.z === effects.z)).toBe(true);
});

it('links only the moving Gym convoy and drops both drawbars around a wreck', async () => {
  const frame = setup();
  const world = labSim.createLab();
  const convoy = world.find(e => e.name === 'Convoy')!;
  convoy.rate = 0;
  vi.spyOn(labSim, 'createLab').mockReturnValue(world);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(AssetLoader.prototype, 'loadAssetOrProxy').mockImplementation(async id => {
    if (id === 'segunda-boxcar') await pending;
    return asset(id);
  });
  await startLab();
  frame();
  const scene: T.Scene = render.mock.calls[0]![0];
  const batches = scene.getObjectsByProperty('name', 'train_drawbars');
  expect(batches).toHaveLength(1);
  const bars = batches[0] as T.InstancedMesh<T.BufferGeometry, T.MeshStandardMaterial>;
  expect(bars.material.vertexColors).toBe(true);
  const normal = bars.geometry.getAttribute('normal');
  const color = bars.geometry.getAttribute('color');
  for (let i = 0; i < normal.count; i++) {
    const dark = normal.getZ(i) !== 0 || normal.getY(i) < 0;
    expect(new T.Color().fromBufferAttribute(color, i).getHex()).toBe(dark ? 0x3a3f44 : 0x858a8f);
  }
  const check = () => {
    expect(bars.count).toBe(2);
    const train = convoy.state.combat.train;
    for (const [i, car] of train.boxcars.entries()) {
      const m = new T.Matrix4();
      bars.getMatrixAt(i, m);
      const front = new T.Vector3(6.95, 0.92, 0).add(car.pos);
      expect(front.distanceTo(new T.Vector3(0, 0, -0.5).applyMatrix4(m))).toBeLessThan(0.001);
    }
  };
  check();
  release();
  await vi.waitFor(() => expect(scene.getObjectsByProperty('name', 'segunda-boxcar')).toHaveLength(3));
  frame();
  check();
  convoy.state.combat.train.boxcars[0]!.destroyed = true;
  frame();
  expect(bars.count).toBe(0);
  expect(bars.visible).toBe(false);
  convoy.reset();
  convoy.destroy();
  frame();
  expect(bars.count).toBe(1);
  convoy.reset();
  frame();
  check();
  const disposeGeometry = vi.spyOn(bars.geometry, 'dispose');
  const disposePaint = vi.spyOn(bars.material, 'dispose');
  bars.dispose();
  expect(disposeGeometry).toHaveBeenCalledOnce();
  expect(disposePaint).not.toHaveBeenCalled();
});

it('keeps the Gym range tilt and smoke through late tower loading and reset', async () => {
  const frame = setup();
  const world = labSim.createLab();
  const range = world.find(e => e.name === 'Gunnery')!;
  range.rate = 0;
  range.state.combat.flaks[0]!.destroyed = true;
  vi.spyOn(labSim, 'createLab').mockReturnValue(world);
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(AssetLoader.prototype, 'loadAssetOrProxy').mockImplementation(async id => {
    if (id === 'piave-flak-tower') await wait;
    return asset(id);
  });
  await startLab();
  frame();
  const scene: T.Scene = render.mock.calls[0]![0];
  const gun = scene.children.find(g => g.position.x === range.x + 32 && g.position.y > 8)!;
  await vi.waitFor(() => {
    expect(gun.children.map(g => g.name)).toEqual(['flak88']);
    expect(scene.getObjectByName('piave-flak-casemate')).toBeDefined();
  });
  expect(gun.position.y).toBeCloseTo(8.398, 5);
  expect(gun.rotation.z).toBe(1.2);
  const tower = scene.children.find(g => g.position.x === gun.position.x && g.position.z === gun.position.z && !g.position.y)!;
  const casemate = scene.getObjectByName('piave-flak-casemate')!.parent!;
  expect(casemate.position.clone().sub(tower.position).toArray().map(n => +n.toFixed(2))).toEqual([8.4, 0, 3.2]);
  const particles = scene.children.find(g => g instanceof T.InstancedMesh && g.instanceMatrix.count === 1600) as T.InstancedMesh;
  const smoke = () => Array.from({ length: particles.count }, (_, i) => {
    const m = new T.Matrix4();
    particles.getMatrixAt(i, m);
    return new T.Vector3().setFromMatrixPosition(m);
  }).filter(p => p.distanceTo(gun.position) < 0.001);
  expect(smoke()).toHaveLength(1);
  release();
  await vi.waitFor(() => expect(tower.children.map(g => g.name)).toEqual(['piave-flak-tower']));
  frame();
  expect(gun.rotation.z).toBe(1.2);
  range.reset();
  frame();
  expect(gun.rotation.z).toBe(0);
  expect(smoke()).toHaveLength(0);
});
