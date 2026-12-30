import { createHash } from 'node:crypto';
import * as T from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { addPiaveApron, updatePiaveWindsock } from '../src/world/airfieldProps.ts';
import { addSuffolkRange } from '../src/world/suffolkWorld.ts';
import { SUFFOLK_LAYOUT } from '../src/world/theatreHeights.ts';

afterEach(() => vi.unstubAllGlobals());

it('maps the closed tents and alternating stacks in one disposable apron batch', () => {
  const group = new T.Group();
  const sock = addPiaveApron(group);
  const mesh = group.getObjectByName('airfield_static_props') as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
  expect(mesh.geometry.groups).toHaveLength(0);
  expect(mesh.material).toMatchObject({ vertexColors: true, flatShading: true, roughness: 0.92, metalness: 0.02 });
  const map = mesh.material.map as T.DataTexture;
  expect(map).toMatchObject({
    colorSpace: T.SRGBColorSpace, flipY: false, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter,
    magFilter: T.LinearFilter, wrapS: T.ClampToEdgeWrapping, wrapT: T.ClampToEdgeWrapping,
  });
  expect(createHash('sha256').update(map.image.data as Uint8Array).digest('hex'))
    .toBe('e05c9be5dbf64059aebeb087cfa1b06b189415184310886da72f9d962f1224a9');
  const uv = mesh.geometry.getAttribute('uv');
  const pos = mesh.geometry.getAttribute('position');
  expect(uv.count).toBe(pos.count);
  const tents = 3 * 60, stack = 96;
  expect(uv.count).toBe(tents + 14 * stack + (20 + 8 * 36 + 144) * 3);
  for (let i = 0; i < 3; i++) {
    const roof = Array.from({ length: 60 }, (_, j) => pos.getY(i * 60 + j));
    expect(Math.max(...roof)).toBeCloseTo([4, 3.8, 3.7][i]!);
    expect(Math.min(...roof)).toBeCloseTo(0, 6);
  }
  for (let i = 0; i < 14; i++) {
    const start = tents + i * stack;
    const heights = Array.from({ length: stack }, (_, j) => pos.getY(start + j));
    expect(Math.min(...heights)).toBeCloseTo(0.005, 5);
    expect(Math.max(...heights)).toBeCloseTo(0.955, 5);
    const front = start + 24;
    expect(uv.getX(front)).toBeCloseTo((i % 7 % 2 ? 167.5 : 8.5) / 512);
    expect(uv.getY(front)).toBeCloseTo((264.5 + 239 * 0.49 / 0.95) / 512);
  }
  expect(uv.array.slice((tents + 14 * stack) * 2).every(v => v === 0.9375)).toBe(true);
  updatePiaveWindsock(sock, 1);
  expect(sock.position.toArray()).toEqual([22, 7.35, -652]);
  expect(sock.rotation.y).toBeCloseTo(0.4 + Math.sin(1.9) * 0.18);
  expect(sock.rotation.z).toBeCloseTo(-0.14 + Math.sin(4.3) * 0.08);
  const dispose = vi.spyOn(map, 'dispose');
  mesh.material.dispose();
  expect(dispose).toHaveBeenCalledOnce();
});

it('seats both braces behind the approach face and drops only the hit stand', () => {
  const group = new T.Group();
  const range = addSuffolkRange(group);
  const pivots = group.getObjectByName('suffolk_gunnery_targets')!.children;
  expect(pivots.map(p => p.position.toArray())).toEqual(SUFFOLK_LAYOUT.gunneryTargets.map(t => [t.x, 0, t.z]));
  const [legs, board] = pivots[0]!.children as T.Mesh[];
  const vertices = legs!.geometry.getAttribute('position');
  for (const pivot of pivots) {
    expect((pivot.children[0] as T.Mesh).geometry).toBe(legs!.geometry);
    expect((pivot.children[1] as T.Mesh).geometry).toBe(board!.geometry);
  }
  const paint = board!.material as T.MeshStandardMaterial;
  expect(paint.emissiveMap).toBe(paint.map);
  for (const side of [-1, 1]) {
    const tips = Array.from({ length: vertices.count }, (_, i) => new T.Vector3().fromBufferAttribute(vertices, i))
      .filter(v => v.x * side > 0 && v.y > 3 && v.y < 3.3);
    const depths = tips.map(v => board!.worldToLocal(legs!.localToWorld(v)).z);
    expect(Math.min(...depths) + 0.09).toBeCloseTo(0.08892, 4);
    expect(Math.max(...depths)).toBeGreaterThan(0.09);
  }
  range.setGunneryTargetDestroyed('gun_3');
  expect(pivots.map(p => p.rotation.x)).toEqual([0, 0, T.MathUtils.degToRad(78), 0, 0, 0]);
  expect(group.getObjectByName('suffolk_range_dust')!.visible).toBe(true);
  range.update(3, 3);
  range.resetGunneryTargets();
  expect(pivots.every(p => p.rotation.x === 0)).toBe(true);
  expect(group.getObjectByName('suffolk_range_dust')!.visible).toBe(false);
});

it('reverses all sixteen sectors across the three tracks and keeps circular board centers', () => {
  const paint: string[] = [];
  const arcs: number[] = [];
  const ctx = {
    fillStyle: '', clearRect() {}, beginPath() {}, closePath() {}, fillRect() {}, stroke() {},
    arc(_x: number, _y: number, radius: number) { arcs.push(radius * 38 / 256); },
    fill() { paint.push(this.fillStyle); },
    ellipse: vi.fn(),
  };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
  const { bullseyeMesh } = addSuffolkRange(new T.Group());
  expect(bullseyeMesh.position.toArray()).toEqual([0, 0.1, 3380]);
  for (let i = 0; i < 48; i++) {
    const row = Math.floor(i / 16);
    expect(paint[i]).toBe((row + i) % 2 ? '#C94A38' : '#F5F6F2');
    expect(arcs[2 * i]).toBeCloseTo(38 - row * 10);
    expect(arcs[2 * i + 1]).toBeCloseTo(28 - row * 10);
  }
  expect(arcs.slice(-2)).toEqual([8, 24]);
  expect(paint.slice(-2)).toEqual(['#C94A38', '#BC3026']);
  expect(ctx.ellipse).toHaveBeenCalledWith(128, 128, 48, 72, 0, 0, 2 * Math.PI);
});
