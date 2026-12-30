import * as T from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { crossingMaterial } from '../src/world/crossings.ts';
import { createPrologueWorld } from '../src/world/prologueWorld.ts';
import { samplePrologueHeight } from '../src/world/theatreHeights.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function wall() {
  const { group } = createPrologueWorld();
  return group.getObjectByName('prologue_compound_wall') as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
}

it('keeps the gate open and seats both dark lips and parapets in one masonry batch', () => {
  const mesh = wall();
  const g = mesh.geometry;
  expect(mesh.castShadow && mesh.receiveShadow).toBe(true);
  expect(g.groups).toHaveLength(0);
  expect(g.index).toBeNull();
  const p = g.getAttribute('position'), color = g.getAttribute('color'), uv = g.getAttribute('uv');
  expect(p.count).toBe(400 * 3);
  const ray = new T.Raycaster(new T.Vector3(), new T.Vector3(0, 0, 1), 0, 240);
  for (const sign of [-1, 1]) for (const [y, gap] of [[2, 41.8], [3, 41.8], [4.6, 41.2]] as const) {
    ray.ray.origin.set(sign * (gap / 2 - 0.01), y, 1650);
    expect(ray.intersectObject(mesh)).toHaveLength(0);
    ray.ray.origin.x += sign * 0.02;
    expect(ray.intersectObject(mesh).length).toBeGreaterThan(0);
  }
  const deck = samplePrologueHeight(260, 1280) + 1.15;
  const lips = [Infinity, Infinity], rails = new Set<number>();
  let wallEdge = Infinity;
  let roadArea = 0, triangles = 0;
  const point = (i: number) => new T.Vector3().fromBufferAttribute(p, i);
  for (let i = 0; i < p.count; i++) {
    const { x, y, z } = point(i);
    const tint = new T.Color().fromBufferAttribute(color, i).getHex();
    if (tint === 0xb29f80 && y < 1 && z < 1693) wallEdge = Math.min(wallEdge, Math.abs(x));
    if (tint === 0xe7d1a5) rails.add(y);
    if (tint === 0x192329 && y < deck) {
      const side = z < 1280 ? 0 : 1;
      lips[side] = Math.min(lips[side]!, samplePrologueHeight(x, z) - y);
    }
    if (x < 240 || tint === 0xe7d1a5) continue;
    if (tint !== 0x192329 && y < deck - 0.01) {
      expect(samplePrologueHeight(x, z) - y).toBeGreaterThan(0.06);
    }
    const road = g.getAttribute('normal').getY(i) > 0.5 && tint !== 0x192329;
    if (road || tint === 0x192329) {
      expect([uv.getX(i), uv.getY(i)]).toEqual([21.5 / 256, 143.5 / 256]);
    }
    if (!road) continue;
    expect(y).toBeCloseTo(deck, 5);
    expect(y).toBeGreaterThan(samplePrologueHeight(x, z));
    expect(tint).toBe(Math.abs(z - 1280) === 8 ? 0xb29b73 : 0xbba47b);
    if (i % 3 === 0) {
      const tri = new T.Triangle(point(i), point(i + 1), point(i + 2));
      expect(tri.getNormal(new T.Vector3()).y).toBeGreaterThan(0.5);
      roadArea += tri.getArea();
      triangles++;
    }
  }
  expect(wallEdge * 2).toBe(44);
  expect(triangles).toBe(6);
  expect(roadArea).toBe(512);
  expect(Math.min(...rails)).toBeCloseTo(deck, 5);
  expect(Math.max(...rails)).toBeCloseTo(deck + 0.83, 5);
  expect(lips[0]).toBeCloseTo(0.148438, 4);
  expect(lips[1]).toBeCloseTo(0.067264, 4);
});

it('keeps tint through failed, delayed and cached limestone, leaving Piave white on load', async () => {
  vi.stubGlobal('document', { baseURI: 'https://test.invalid/', createElement: () => ({ getContext: () => null }) });
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockReturnValue(new Promise(() => {}));
  let finish!: (t: T.Texture) => void;
  const delayed = new Promise<T.Texture>(resolve => { finish = resolve; });
  let offline = true;
  const requests = vi.spyOn(T.TextureLoader.prototype, 'loadAsync').mockImplementation(url => {
    if (!url.endsWith('limestone.png')) return Promise.resolve(new T.Texture());
    return offline ? Promise.reject(new Error('offline')) : delayed;
  });
  const failed = wall().material;
  await new Promise(resolve => setTimeout(resolve, 0));
  offline = false;
  const pending = wall().material;
  const pier = crossingMaterial('limestone', 0x909090);
  for (const mat of [failed, pending]) {
    expect(mat.map).toBeNull();
    expect(mat.vertexColors).toBe(true);
    expect(mat.color.getHex()).toBe(0xffffff);
  }
  const texture = new T.Texture();
  const dispose = vi.spyOn(texture, 'dispose');
  const version = pending.version;
  finish(texture);
  await vi.waitFor(() => expect(pending.map).toBe(texture));
  expect(pending.version).toBeGreaterThan(version);
  expect(failed.map).toBeNull();
  expect(pier.map).toBe(texture);
  expect(pier.vertexColors).toBe(false);
  expect(pier.color.getHex()).toBe(0xffffff);
  expect(texture).toMatchObject({ flipY: true, colorSpace: T.SRGBColorSpace,
    wrapS: T.RepeatWrapping, wrapT: T.ClampToEdgeWrapping });
  pending.dispose();
  const warm = wall().material;
  await Promise.resolve();
  expect(dispose).not.toHaveBeenCalled();
  expect(requests.mock.calls.filter(([url]) => url.endsWith('limestone.png'))).toHaveLength(2);
  for (const mat of [pending, warm]) {
    expect(mat.map).toBe(texture);
    expect(mat).toMatchObject({ vertexColors: true, flatShading: true, roughness: 0.92, metalness: 0.04 });
    expect(mat.userData.valleyMistPatched).toBe(true);
    expect(mat.color.clone().multiply(new T.Color(0xaba38f)).multiply(new T.Color(0x192329)).getHex()).toBe(0x192329);
  }
});
