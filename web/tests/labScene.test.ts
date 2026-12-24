// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as T from 'three';
import { AssetLoader } from '../src/render/assetLoader.ts';
import { rushClump, winterCrown } from '../src/world/segundaWinter.ts';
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
    if (id === 'cadet_trainer') await trainer;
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
  const line = scene.children.filter((node) => node instanceof T.Group && node.position.y === 2);
  expect(line.map((node) => node.children[0]?.name)).toEqual(['p47', 'bf109', 'cadet_trainer', 'p47']);
  const tags = () => Array.from(document.querySelectorAll('.lab-tag:not([hidden])'), (el) => el.textContent);
  expect(tags()).toHaveLength(4);
  expect(tags().some((t) => t?.startsWith('Bf 109 ·'))).toBe(true);
  const focus = document.querySelector<HTMLSelectElement>('[aria-label="Focus"]')!;
  await vi.waitFor(() => expect(document.body.textContent).not.toContain('…'));
  const counts = {
    Structures: 4,
    Airfield: 3,
    Village: 3,
    Farm: 6,
    Defenses: 4,
    'Rail yard': 4,
    Supplies: 3,
  };
  for (const [name, count] of Object.entries(counts)) {
    focus.value = name;
    focus.dispatchEvent(new Event('change'));
    frame();
    expect(tags(), name).toHaveLength(count);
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

it('shows a proxy and a warning when an aircraft fails', async () => {
  const frame = setup();
  vi.spyOn(AssetLoader.prototype, 'loadAssetOrProxy').mockImplementation(async (id) => {
    if (id === 'bf109') throw new Error('unavailable');
    return asset(id);
  });
  await startLab();
  frame();
  expect(document.querySelector('#lab-loading')).toBeNull();
  expect(document.querySelector('footer b')?.textContent).toBe('Missing bf109');
  expect(render.mock.calls[0]![0].getObjectByName('p47_proxy')).toBeTruthy();
});
