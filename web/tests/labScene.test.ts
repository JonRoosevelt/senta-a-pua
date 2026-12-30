// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AssetLoader } from '../src/render/assetLoader.ts';
import { flakSite } from '../src/world/combatVisuals.ts';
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

function plantFile(url: string) {
  const name = url.split('/').pop();
  return new GLTFLoader().parseAsync(new Uint8Array(readFileSync('public/assets/wave25/' + name)).buffer, '');
}

function setup() {
  vi.spyOn(document, 'baseURI', 'get').mockReturnValue('https://gym.test/');
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(plantFile);
  vi.spyOn(T.TextureLoader.prototype, 'loadAsync').mockResolvedValue(new T.Texture());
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

it('keeps bare branches and missing labels through reset while a delayed Farm batch finishes', async () => {
  const frame = setup();
  vi.spyOn(document, 'baseURI', 'get').mockReturnValue('https://offline.test/');
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  let blocked = true;
  vi.mocked(GLTFLoader.prototype.loadAsync).mockImplementation(async url => {
    if (blocked && url.endsWith('poplar.glb')) throw new Error('offline');
    if (url.endsWith('broadleaf.glb')) await wait;
    return plantFile(url);
  });
  vi.spyOn(AssetLoader.prototype, 'loadAssetOrProxy').mockImplementation(async id => {
    if (blocked && id === 'winter-poplar') throw new Error('offline');
    return asset(id);
  });
  await startLab();
  frame();
  await vi.waitFor(() => expect(document.body.textContent).toContain('March · missing'));
  const scene: T.Scene = render.mock.calls[0]![0];
  const branches = scene.getObjectsByProperty('name', 'winter_branches');
  expect(branches).toHaveLength(3);
  expect(branches.every(node => node.visible)).toBe(true);
  expect(document.body.textContent).toContain('Poplars · missing');
  expect(document.body.textContent).toContain('Amber · missing');
  expect(scene.getObjectByName('grove-poplar')).toBeUndefined();
  expect(scene.getObjectByName('grove-broadleaf')).toBeUndefined();
  const focus = document.querySelector<HTMLSelectElement>('[aria-label="Focus"]')!;
  focus.value = 'Farm';
  focus.dispatchEvent(new Event('change'));
  const view = document.querySelector<HTMLSelectElement>('[aria-label="View"]')!;
  view.value = 'Seasons';
  view.dispatchEvent(new Event('change'));
  document.querySelector<HTMLButtonElement>('[data-reset]')!.click();
  release();
  await vi.waitFor(() => expect(scene.getObjectByName('grove-broadleaf')).toBeTruthy());
  frame();
  expect(view.value).toBe('Seasons');
  expect(scene.getObjectsByProperty('name', 'grove-broadleaf')).toHaveLength(1);
  expect(branches.every(node => node.visible)).toBe(true);
  blocked = false;
  const retry = document.querySelector<HTMLButtonElement>('[data-retry]')!;
  retry.click();
  retry.click();
  await vi.waitFor(() => expect(scene.getObjectsByProperty('name', 'grove-poplar')).toHaveLength(2));
  expect(branches.every(node => !node.visible)).toBe(true);
  expect(scene.getObjectsByProperty('name', 'grove-broadleaf')).toHaveLength(1);
  expect(document.body.textContent).not.toContain('Poplars · missing');
  expect(document.body.textContent).not.toContain('Amber · missing');
});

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
      expect(scene.getObjectsByProperty('name', 'winter_branches').every(tree => !tree.visible)).toBe(true);
      const groves = scene.getObjectsByProperty('isInstancedMesh', true)
        .filter(node => node.name.startsWith('grove-')) as T.InstancedMesh<T.BufferGeometry, T.MeshStandardMaterial>[];
      expect(new Set(groves.map(node => node.name))).toEqual(new Set(['poplar', 'broadleaf', 'dune-grass', 'low-shrub',
        'turf-revetment', 'coastal-canopy', 'coastal-pine-spread', 'coastal-pine-upright'].map(id => 'grove-' + id)));
      expect(GLTFLoader.prototype.loadAsync).toHaveBeenCalledTimes(8);
      const boxes: T.Box3[] = [];
      const pose = new T.Matrix4(), tint = new T.Color();
      for (const mesh of groves) {
        mesh.geometry.computeBoundingBox();
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, pose);
          const box = mesh.geometry.boundingBox!.clone().applyMatrix4(pose);
          expect(boxes.some(other => other.intersectsBox(box)), mesh.name).toBe(false);
          boxes.push(box);
        }
      }
      expect(boxes).toHaveLength(13);
      const poplars = groves.filter(g => g.name === 'grove-poplar');
      const march = poplars.find(g => !g.geometry.getAttribute('uv').normalized)!;
      const amber = poplars.find(g => g !== march)!;
      expect(march.material).toBe(amber.material);
      expect(march.geometry.getAttribute('position').count).toBeLessThan(amber.geometry.getAttribute('position').count);
      amber.getColorAt(0, tint);
      expect(tint.r).toBeGreaterThan(tint.g);
      const upright = groves.find(g => g.name === 'grove-coastal-pine-upright')!;
      upright.getColorAt(0, tint);
      expect(tint.r).toBe(tint.b);
      upright.getColorAt(1, tint);
      expect(tint.r).toBeLessThan(tint.b);
      for (const [row, captions] of Object.entries({
        Seasons: ['March', 'March forks', 'Amber'], Pines: ['Spread', 'Upright', 'Tall', 'Barrens'],
        Canopy: ['Canopy'], Cover: ['Inland', 'Ditch', 'Scrub', 'Dune', 'Clearing'],
        Fields: ['Stook', 'Hillside', 'Bed', 'Vines', 'Cypress', 'Orchard'],
        Banks: ['Turf', 'Bank', 'Verge'], Brazil: ['Crown', 'Palm'], Groves: ['Piave oak', 'Autumn poplar', 'Field row'],
      })) {
        view.value = row;
        view.dispatchEvent(new Event('change'));
        frame();
        expect(tags().sort(), row).toEqual(captions.sort());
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
  await vi.waitFor(() => {
    frame();
    expect(drum.userData.load).toBe('');
    expect(document.body.textContent).not.toContain('Smoke · loading');
  });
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

it('keeps the cleared Gym platform and smoke through late tower loading and reset', async () => {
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
  frame();
  expect(gun.position.y).toBeCloseTo(8.4, 5);
  expect(gun.visible).toBe(false);
  const tower = scene.children.find(g => g.position.x === gun.position.x && g.position.z === gun.position.z && !g.position.y)!;
  const casemate = scene.getObjectByName('piave-flak-casemate')!.parent!;
  const site = flakSite(range.state.combat.flaks[0]!.pos, 0);
  for (const [part, expected] of [[tower, site.tower], [casemate, site.casemate], [gun, site.gun]] as const) {
    part.updateMatrix();
    part.matrix.elements.forEach((value, i) => expect(value).toBeCloseTo(expected.elements[i]!, 6));
  }
  expect(tower.visible && casemate.visible).toBe(true);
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
  expect(gun.visible).toBe(false);
  range.reset();
  frame();
  expect(gun.visible).toBe(true);
  expect(smoke()).toHaveLength(0);
});

it('opens the shared field props on demand and keeps one mounted set through Reset', async () => {
  const frame = setup();
  vi.spyOn(AssetLoader.prototype, 'loadAssetOrProxy').mockImplementation(async id => asset(id));
  const images = vi.mocked(T.TextureLoader.prototype.loadAsync);
  await startLab();
  frame();
  const [scene, camera] = render.mock.calls[0]! as [T.Scene, T.PerspectiveCamera];
  const focus = document.querySelector<HTMLSelectElement>('[aria-label="Focus"]')!;
  const view = document.querySelector<HTMLSelectElement>('[aria-label="View"]')!;
  const select = (el: HTMLSelectElement, value: string) => {
    el.value = value;
    el.dispatchEvent(new Event('change'));
    frame();
  };
  expect(scene.getObjectByName('airfield_static_props')).toBeUndefined();
  select(focus, 'Field props');
  scene.updateMatrixWorld();
  const sock = scene.getObjectByName('airfield_windsock')!;
  const fixed = scene.getObjectByName('pisa_windsock') as T.Mesh;
  expect(fixed.position.toArray()).toEqual([-39, 9, 252]);
  expect(fixed.scale.x).toBe(1.6);
  expect(fixed.rotation.z).toBe(-0.22);
  expect(fixed.geometry.getAttribute('position').array)
    .toEqual((sock.children[0] as T.Mesh).geometry.getAttribute('position').array);
  const yaw = sock.rotation.y;
  expect(view.options.length).toBe(22);
  const apron = scene.getObjectByName('airfield_static_props') as T.Mesh;
  const vertices = apron.geometry.getAttribute('position');
  for (const [name, first, count] of [
    ['Canvas', 0, 60], ['Ridge', 60, 60], ['Small', 120, 60],
    ['Bags', 180, 672], ['Arc', 852, 672], ['Stones', 1584, 864],
  ] as const) {
    select(view, name);
    let extent = 0;
    for (let i = first; i < first + count; i++) {
      const v = new T.Vector3().fromBufferAttribute(vertices, i).applyMatrix4(apron.matrixWorld);
      if (v.y < -1e-6) continue;
      v.project(camera);
      extent = Math.max(extent, Math.abs(v.x), Math.abs(v.y));
    }
    expect(extent, name).toBeLessThan(0.8);
  }
  for (const [name, node] of [
    ['Piave', 'airfield_windsock'], ['Brazil', 'piave_airfield_flag_brazil'], ['Pisa', 'pisa_windsock'],
    ['Flags', 'suffolk_flag_usa'], ['Flags', 'suffolk_flag_brazil'], ['Sign', 'suffolk_senta_a_pua_billboard_emblem'],
    ['Face', 'gunnery_gun_3'], ['Braces', 'gunnery_gun_3'], ['Disc', 'suffolk_bullseye_disc'],
  ] as const) {
    select(view, name);
    const object = scene.getObjectByName(node)!;
    const point = new T.Box3().setFromObject(object).getCenter(new T.Vector3()).project(camera);
    expect(Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)), name).toBeLessThan(1);
  }
  expect(sock.rotation.y).not.toBe(yaw);
  expect(fixed.rotation.z).toBe(-0.22);
  select(view, 'Boards');
  const boards = scene.getObjectByName('suffolk_gunnery_targets')!;
  expect(boards.children).toHaveLength(6);
  for (const pivot of boards.children) {
    const point = pivot.getWorldPosition(new T.Vector3()).project(camera);
    expect(Math.abs(point.x)).toBeLessThan(1);
  }
  document.querySelector<HTMLButtonElement>('[data-reset]')!.click();
  frame();
  expect(view.value).toBe('Boards');
  select(focus, 'Airfield');
  expect(sock.parent!.visible).toBe(false);
  select(focus, 'Field props');
  expect(scene.getObjectsByProperty('name', 'airfield_static_props')).toHaveLength(1);
  expect(images.mock.calls.map(([url]) => url).filter(url => url.includes('emblems/')).sort()).toEqual([
    './emblems/emblem_senta_a_pua.png', './emblems/flag_brazil_1944.png', './emblems/flag_usa_1944.png',
  ]);
});

it('opens one Suzzara yard on its terrain and compares the mission trucks without smoke', async () => {
  const frame = setup();
  vi.spyOn(AssetLoader.prototype, 'loadInstancedAsset').mockResolvedValue(null);
  vi.spyOn(AssetLoader.prototype, 'loadAssetOrProxy').mockImplementation(async id => {
    const result = asset(id);
    if (id === 'piave-truck') result.object.material = new T.MeshStandardMaterial();
    return result;
  });
  await startLab();
  frame();
  const scene: T.Scene = render.mock.calls[0]![0];
  const select = (name: string, value: string) => {
    const el = document.querySelector<HTMLSelectElement>('[aria-label="' + name + '"]')!;
    el.value = value;
    el.dispatchEvent(new Event('change'));
    frame();
    scene.updateMatrixWorld();
  };
  expect(scene.getObjectByName('prologue_world')).toBeUndefined();
  select('Focus', 'Suzzara yard');
  select('View', 'Truck pair');
  const yard = scene.getObjectByName('prologue_world')!;
  const live = yard.getObjectByName('pro_truck_2_intact') as T.Mesh;
  const wreck = yard.getObjectByName('pro_truck_1_wrecked') as T.Mesh;
  expect(wreck.visible && live.visible).toBe(true);
  expect(wreck.getWorldPosition(new T.Vector3()).x).toBe(live.getWorldPosition(new T.Vector3()).x - 10);
  expect(yard.getObjectByName('prologue_blast_oil_smoke')?.visible).toBe(false);
  document.querySelector<HTMLButtonElement>('[data-reset]')!.click();
  frame();
  await vi.waitFor(() => expect(wreck.geometry).toBe(live.geometry));
  expect(wreck.scale.y).toBeCloseTo(live.scale.y * 0.62);
  expect(wreck.visible && live.visible).toBe(true);
  select('View', 'Crossing +Z');
  expect(wreck.visible).toBe(false);
  expect(yard.getObjectByName('pro_truck_1_intact')!.visible).toBe(true);
  const ray = new T.Raycaster(new T.Vector3(yard.position.x + 276, 30, 1288), new T.Vector3(0, -1, 0));
  expect(ray.intersectObject(yard.getObjectByName('prologue_plain_terrain')!)[0]!.point.y).toBeCloseTo(10.32605, 4);
  select('Focus', 'Airfield');
  expect(yard.visible).toBe(false);
  select('Focus', 'Suzzara yard');
  expect(yard.visible).toBe(true);
  expect(scene.getObjectsByProperty('name', 'prologue_compound_wall')).toHaveLength(1);
});

it('keeps the parked car through convoy damage and reuses the rail samples and keeper after reset', async () => {
  const frame = setup();
  vi.spyOn(AssetLoader.prototype, 'loadAssetOrProxy').mockImplementation(async id => asset(id));
  const load = vi.spyOn(AssetLoader.prototype, 'loadInstancedAsset').mockResolvedValue(null);
  await startLab();
  frame();
  const scene: T.Scene = render.mock.calls[0]![0];
  const camera: T.PerspectiveCamera = render.mock.calls[0]![1];
  function select(label: string, value: string) {
    const menu = document.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`)!;
    menu.value = value;
    menu.dispatchEvent(new Event('change'));
    frame();
  }
  select('Focus', 'Convoy');
  select('View', 'Staff car');
  const car = scene.getObjectByName('lab_staff_car')!;
  expect(car.position.toArray()).toEqual([0, 0.02, -38.5]);
  expect(car.rotation.y).toBeCloseTo(Math.PI / 2);
  for (const action of ['blast', 'reset']) {
    document.querySelector<HTMLButtonElement>(`[data-${action}]`)!.click();
    frame();
    expect(car.position.toArray()).toEqual([0, 0.02, -38.5]);
    expect(car.visible).toBe(true);
  }
  select('Focus', 'Rail yard');
  expect(scene.getObjectByName('keeper_display')).toBeUndefined();
  select('View', 'Piave track');
  for (const name of ['piave_sample', 'segunda_sample']) {
    const track = scene.getObjectByName(name)!;
    expect(track.rotation.y).toBeCloseTo(Math.PI / 2);
    expect(new T.Box3().setFromObject(track).getSize(new T.Vector3()).x).toBeCloseTo(15);
  }
  select('View', 'Bend pair');
  const pair = scene.getObjectByName('segunda_sample')!.children[1] as T.InstancedMesh;
  expect(pair.count).toBe(2);
  expect(pair.instanceMatrix.array[16 + 12]! - pair.instanceMatrix.array[12]!).toBe(15);
  select('View', 'Sluice and keeper');
  const lock = scene.getObjectByName('keeper_display')!;
  expect(camera.position.x).toBeGreaterThan(lock.getWorldPosition(new T.Vector3()).x);
  expect(lock.getObjectByName('keeper_proxy')!.visible).toBe(true);
  const calls = load.mock.calls.filter(([id]) => id === 'segunda-house');
  expect(calls).toHaveLength(1);
  expect(calls[0]![1]).toEqual([{ pos: { x: -36, y: 0.18, z: 0 }, rotY: 1.5 * Math.PI,
    scale: { x: 2.1, y: 2, z: 16 / 7.25 } }]);
  select('View', 'Stock');
  expect(lock.parent!.visible).toBe(false);
  select('View', 'Wheel');
  document.querySelector<HTMLButtonElement>('[data-reset]')!.click();
  frame();
  expect(lock.parent!.visible).toBe(true);
  expect(scene.getObjectsByProperty('name', 'keeper_display')).toHaveLength(1);
});

it('reconnects a trainer after the 30 second startup limit without issuing another request', async () => {
  const frame = setup();
  const trainer = await loadTrainer();
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const requests = vi.spyOn(AssetLoader.prototype, 'loadAssetOrProxy').mockImplementation(async id => {
    if (id !== 'cadet_trainer') return asset(id);
    await hold;
    return { source: 'glb', object: trainer };
  });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const opening = startLab();
    await vi.advanceTimersByTimeAsync(30001);
    await opening;
  } finally {
    vi.useRealTimers();
  }
  frame();
  const scene: T.Scene = render.mock.calls[0]![0];
  expect(document.querySelector('footer b')?.textContent).toBe('Missing cadet_trainer');
  const aircraft = document.querySelector<HTMLSelectElement>('[aria-label="Aircraft"]')!;
  aircraft.selectedIndex = 2;
  aircraft.dispatchEvent(new Event('change'));
  const fly = document.querySelector<HTMLButtonElement>('[data-fly]')!;
  expect(fly.disabled).toBe(true);
  document.querySelector<HTMLButtonElement>('[data-reset]')!.click();
  release();
  await vi.waitFor(() => expect(scene.children.filter(g => g.children[0]?.name === 'cadet_trainer')).toHaveLength(2));
  frame();
  expect(requests.mock.calls.filter(([id]) => id === 'cadet_trainer')).toHaveLength(1);
  expect(fly.disabled).toBe(false);
  expect(document.body.textContent).not.toContain('Cadet · missing');
  expect(document.body.textContent).toContain('Cadet · fixed');
});

it('repairs only failed Lab slots without resetting damage or the selected depot state', async () => {
  const frame = setup();
  const world = labSim.createLab();
  const range = world.find(e => e.name === 'Gunnery')!;
  range.rate = 0;
  range.state.combat.flaks[0]!.destroyed = true;
  vi.spyOn(labSim, 'createLab').mockReturnValue(world);
  let blocked = true;
  const requests = vi.spyOn(AssetLoader.prototype, 'loadAssetOrProxy').mockImplementation(async id => {
    if (blocked && ['flak88', 'ruin', 'p47', 'barrel01'].includes(id)) throw new Error('offline');
    return asset(id);
  });
  await startLab();
  const depot = document.querySelector<HTMLSelectElement>('[aria-label="Depot state"]')!;
  depot.value = 'Ruin';
  await vi.waitFor(() => expect(document.body.textContent).toContain('Flak 88 · proxy'));
  frame();
  const scene: T.Scene = render.mock.calls[0]![0];
  const gun = scene.children.find(g => g.position.x === range.x + 32 && g.position.y > 8)!;
  const details = document.querySelector('[data-assets]')!;
  expect(details.textContent).toContain('barrel01');
  expect(document.body.textContent).toContain('Ruin · proxy');
  expect(scene.getObjectsByProperty('name', 'p47_proxy')).toHaveLength(12);
  requests.mockClear();
  blocked = false;
  const retry = document.querySelector<HTMLButtonElement>('[data-retry]')!;
  retry.click();
  retry.click();
  await vi.waitFor(() => expect(gun.children.map(n => n.name)).toEqual(['flak88']));
  frame();
  expect(gun.visible).toBe(false);
  expect(depot.value).toBe('Ruin');
  expect(document.body.textContent).not.toContain('Ruin · proxy');
  expect(scene.getObjectsByProperty('name', 'p47_proxy')).toHaveLength(0);
  expect(scene.getObjectsByProperty('name', 'p47')).toHaveLength(12);
  expect(details.textContent).toBe('');
  expect(requests.mock.calls.map(([id]) => id).sort()).toEqual(['barrel01', 'barrel01', 'flak88', 'flak88', 'p47', 'ruin']);
});

it('waits for complete groups and recovers missing effects, partial sites and empty model roots', async () => {
  const frame = setup();
  const world = labSim.createLab();
  world.find(e => e.name === 'Effects')!.rate = 0;
  vi.spyOn(labSim, 'createLab').mockReturnValue(world);
  let unblock!: () => void;
  const held = new Promise<void>(resolve => { unblock = resolve; });
  let blocked = true, shed = 0;
  vi.spyOn(AssetLoader.prototype, 'loadAssetOrProxy').mockImplementation(async id => {
    if (blocked && id === 'bay') await held;
    if (blocked && id === 'boxes01') return { source: 'glb', object: new T.Group() };
    if (blocked && (['barrel01', 'hangar01', 'piave-flak-tower'].includes(id) ||
      (id === 'winter-outbuilding' && ++shed === 2))) throw new Error('offline');
    return asset(id);
  });
  await startLab();
  frame();
  const labels = () => [...document.querySelectorAll('.lab-tag')].map(tag => tag.textContent);
  await vi.waitFor(() => {
    frame();
    expect(labels()).toEqual(expect.arrayContaining(['Bay · loading', 'Sheds · partial', 'Flak · partial',
      'Fire · missing', 'Smoke · missing']));
  });
  const particles = (render.mock.calls[0]![0] as T.Scene).children.find(
    g => g instanceof T.InstancedMesh && g.instanceMatrix.count === 1600) as T.InstancedMesh;
  const effects = () => Array.from({ length: particles.count }, (_, i) => {
    const m = new T.Matrix4();
    particles.getMatrixAt(i, m);
    return new T.Vector3().setFromMatrixPosition(m);
  }).filter(p => p.x > 57 && p.x < 70 && Math.abs(p.z + 16) < 1 && p.y === 1);
  expect(effects()).toHaveLength(0);
  unblock();
  await vi.waitFor(() => {
    frame();
    expect(labels()).toContain('Bay · partial');
  });
  blocked = false;
  document.querySelector<HTMLButtonElement>('[data-retry]')!.click();
  await vi.waitFor(() => {
    frame();
    expect(labels()).toEqual(expect.arrayContaining(['Bay', 'Sheds', 'Flak', 'Fire', 'Smoke']));
    expect(effects()).toHaveLength(2);
    expect(document.querySelector('[data-assets]')!.textContent).toBe('');
  });
});
