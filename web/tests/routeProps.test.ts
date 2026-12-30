import { readFileSync } from 'node:fs';
import * as T from 'three';
import { expect, it, vi } from 'vitest';
import { segundaCanalX, segundaWestRailPoseAt } from '../src/combat/segundaRail.ts';
import { AssetLoader } from '../src/render/assetLoader.ts';
import { createCountryside } from '../src/world/countryside.ts';
import { preparePiaveBatch } from '../src/world/piaveStatic.ts';
import { samplePoValleyVisualY } from '../src/world/poValley.ts';
import { createEndlessRailway } from '../src/world/railway.ts';
import { railPost, routeMaterial, sleeper, sluice, staffCar, westernSignal } from '../src/world/routeProps.ts';
import { SegundaWorld } from '../src/world/segundaWorld.ts';

it('shares a delayed retry and keeps vertex tints before and after the atlas arrives', async () => {
  vi.stubGlobal('document', {});
  let finish!: (texture: T.Texture) => void;
  const load = vi.spyOn(T.TextureLoader.prototype, 'loadAsync').mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  try {
    const failed = routeMaterial();
    await Promise.resolve();
    const a = routeMaterial(), b = routeMaterial();
    expect(load).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenLastCalledWith('./assets/route.png');
    const file = readFileSync('public/assets/route.png');
    expect([file.readUInt32BE(16), file.readUInt32BE(20)]).toEqual([512, 256]);
    for (const mat of [failed, a, b]) {
      expect(mat.vertexColors).toBe(true);
      expect(mat.color.r).toBeCloseTo(1 / 1.35);
      expect(mat.map).toBeNull();
    }
    const map = new T.Texture();
    finish(map);
    await Promise.resolve();
    const warm = routeMaterial();
    await Promise.resolve();
    expect(load).toHaveBeenCalledTimes(2);
    expect(failed.map).toBeNull();
    for (const mat of [a, b, warm]) {
      expect(mat.map).toBe(map);
      expect(mat.vertexColors).toBe(true);
      expect(mat.color.r).toBe(1);
    }
    expect(map).toMatchObject({ flipY: true, colorSpace: T.SRGBColorSpace, generateMipmaps: true });
  } finally {
    load.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('keeps every triangle inside one padded tile and reserves tile 14 for the rear lid', () => {
  const rail = createEndlessRailway().getObjectByName('railway_steel_rails') as T.Mesh;
  const car = staffCar();
  for (const geo of [car, railPost('piave'), railPost('segunda'), westernSignal(), sluice(),
    sleeper('piave').toNonIndexed(), sleeper('segunda').toNonIndexed(), rail.geometry]) {
    const uv = geo.getAttribute('uv');
    const pos = geo.getAttribute('position');
    expect(uv.count).toBe(pos.count);
    expect(geo.getAttribute('color').count).toBe(pos.count);
    let rear = 0;
    for (let i = 0; i < uv.count; i += 3) {
      const col = Math.floor(uv.getX(i) * 4), row = Math.floor((1 - uv.getY(i)) * 4);
      if (row === 3 && col === 2) rear++;
      for (let j = i; j < i + 3; j++) {
        const u = uv.getX(j) * 512 - col * 128, v = (1 - uv.getY(j)) * 256 - row * 64;
        if (!(u >= 4.5 && u <= 123.5 && v >= 4.5 && v <= 59.5)) throw new Error('UV outside tile');
        if (geo === rail.geometry) {
          const k = j % 6;
          if (col !== 1 || row !== 3 || u !== ([1, 2, 4].includes(k) ? 123.5 : 4.5) ||
            v !== ([2, 4, 5].includes(k) ? 4.5 : 59.5)) throw new Error('Rail corner order');
        }
      }
    }
    expect(rear).toBe(geo === car ? 2 : 0);
  }
});

it('keeps parked cars and Piave posts grounded and culls them independently of bridge ties', () => {
  const { cars } = createCountryside();
  const railway = createEndlessRailway();
  const { posts } = railway;
  const ties = railway.getObjectByName('railway_sleepers') as T.InstancedMesh;
  const matrix = new T.Matrix4();
  expect(ties.count).toBe(842);
  expect(posts.count).toBe(104);
  expect(cars.count).toBe(2);
  for (const [i, x, z, yaw] of [[0, -58, 2175, 0.85], [1, 262, 2728, -0.55]] as const) {
    cars.getMatrixAt(i, matrix);
    expect(matrix.elements).toEqual(new T.Matrix4().makeRotationY(yaw)
      .setPosition(x, samplePoValleyVisualY(x, z), z).elements.map(Math.fround));
  }
  for (let i = 0; i < posts.count; i++) {
    posts.getMatrixAt(i, matrix);
    const { x, y, z } = new T.Vector3().setFromMatrixPosition(matrix);
    expect(z <= 2245 || z >= 2655).toBe(true);
    expect(y).toBeCloseTo(samplePoValleyVisualY(x, z, true), 3);
  }
  const all = new T.Frustum();
  all.planes.forEach(p => p.constant = 10000);
  const south = all.clone();
  south.planes[0]!.setComponents(0, 0, -1, 2450);
  for (const mesh of [cars, posts]) {
    const count = mesh.count, update = preparePiaveBatch(mesh);
    update(south, null);
    expect(mesh.count).toBeGreaterThan(0);
    expect(mesh.count).toBeLessThan(count);
    update(all, all);
    expect(mesh.count).toBe(count);
    expect(ties.count).toBe(842);
  }
});

it('uses only part bounds for Segunda sight before and after loading and shadow culling', async () => {
  const loader = new AssetLoader();
  vi.spyOn(loader, 'loadManifest').mockResolvedValue(null);
  const world = new SegundaWorld(loader, new T.Vector3(1, 1, 1).normalize());
  const landscape = world['landscape'];
  const get = (name: string) => landscape.getObjectByName('winter_' + name) as T.InstancedMesh;
  const posts = get('rail_posts'), ties = get('sleepers'), signal = get('signal'), gate = get('sluice');
  const proxies = get('route_sight');
  expect(proxies.parent).toBe(landscape);
  expect(proxies.visible).toBe(false);
  expect(proxies.count).toBe(68 * 4 + 3 + 23);
  for (const mesh of [posts, ties, signal, gate]) {
    expect(mesh).toBeInstanceOf(T.InstancedMesh);
    expect(mesh.parent).not.toBe(landscape);
    expect(mesh.castShadow).toBe(false);
  }
  expect(posts.count).toBe(68);
  expect(ties.count).toBe(4168);
  const pose = new T.Matrix4();
  const xs: number[] = [];
  for (let i = 0; i < posts.count; i++) {
    posts.getMatrixAt(i, pose);
    if (pose.elements[14] === -1150) xs.push(pose.elements[12]);
  }
  expect(xs.sort((a, b) => a - b)).toEqual([-2807.5, -2792.5]);
  signal.getMatrixAt(0, pose);
  const { x, z, headingRad } = segundaWestRailPoseAt(1400);
  expect(pose.elements).toEqual(new T.Matrix4().makeRotationY(headingRad)
    .setPosition(x - 6 * Math.cos(headingRad), 0, z + 6 * Math.sin(headingRad)).elements.map(Math.fround));
  const sx = pose.elements[12], sz = pose.elements[14];
  const lockX = segundaCanalX(-690);
  gate.getMatrixAt(0, pose);
  expect(pose.elements.slice(12, 15)).toEqual([Math.fround(lockX), 0, -690]);
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    const ray = new T.Raycaster(new T.Vector3(lockX + 9, 6.55 + Math.sin(a), -690 + Math.cos(a)),
      new T.Vector3(-1, 0, 0), 0, 1.4);
    expect(ray.intersectObject(gate).length > 0).toBe(i % 2 === 0);
  }
  const check = () => {
    const blocked = (x: number, y: number, z: number, across = false) => {
      const ray = new T.Ray(new T.Vector3(x, y, z), across ? new T.Vector3(-1, 0, 0) : new T.Vector3(0, 0, 1));
      return world['obstacles'].some(box => {
        const hit = ray.intersectBox(box, new T.Vector3());
        return hit && hit.distanceTo(ray.origin) < 4;
      });
    };
    expect(blocked(-2807.5, 4, -1152)).toBe(true);
    expect(blocked(-2806, 4, -1152)).toBe(false);
    expect(blocked(-2806, 8.1, -1152)).toBe(true);
    expect(blocked(sx, 4, sz - 2)).toBe(true);
    expect(blocked(sx + 1.5, 4, sz - 2)).toBe(false);
    expect(blocked(sx + 1.5, 9, sz - 2)).toBe(true);
    expect(blocked(lockX, 2, -692)).toBe(true);
    expect(blocked(lockX, 5, -692)).toBe(false);
    for (let i = 1; i < 12; i += 2) {
      const a = i * Math.PI / 6;
      expect(blocked(lockX + 9, 6.55 + Math.sin(a), -690 + Math.cos(a), true)).toBe(true);
    }
    expect(blocked(lockX + 10, 9.2, -690, true)).toBe(false);
  };
  check();
  await vi.waitFor(() => expect(posts.castShadow).toBe(true));
  check();
  const all = new T.Frustum();
  all.planes.forEach(p => p.constant = 10000);
  const outside = all.clone();
  outside.planes[0]!.constant = -10000;
  for (const update of world.sceneryBatches) update(outside, all, new T.Vector3());
  for (const mesh of [posts, ties]) {
    expect(mesh.count).toBe(0);
    Reflect.apply(mesh.onBeforeShadow, mesh, []);
    expect(mesh.count).toBe(mesh.instanceMatrix.count);
    Reflect.apply(mesh.onAfterShadow, mesh, []);
    expect(mesh.count).toBe(0);
  }
  check();
  loader.dispose();
});
