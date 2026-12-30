import { readFileSync } from 'node:fs';
import * as T from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { segundaRailPoseAt } from '../src/combat/segundaRail.ts';
import { createCountryside } from '../src/world/countryside.ts';
import { createPiaveRiverAndBridge } from '../src/world/piave.ts';
import { convoyZAtX } from '../src/world/poValley.ts';
import { brazilLandscape } from '../src/world/segundaBrazil.ts';
import { createSegundaLandscape } from '../src/world/segundaLandscape.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function hit(mesh: T.Object3D, x: number, z: number) {
  return new T.Raycaster(new T.Vector3(x, 50, z), new T.Vector3(0, -1, 0)).intersectObject(mesh)[0];
}

it('leaves open seams above the piers and projects wet limestone independently of the banks', () => {
  const river = createPiaveRiverAndBridge();
  river.updateMatrixWorld();
  const proxy = river.getObjectByName('piave_proxy_spans') as T.InstancedMesh;
  const piers = river.getObjectByName('piave_bridge_piers') as T.InstancedMesh;
  for (const z of [2330, 2410, 2490, 2570]) {
    expect(hit(proxy, 80, z + 5)!.point.y).toBeCloseTo(15.08);
    expect(hit(proxy, 86.12, z)!.point.y).toBeCloseTo(27.4);
    for (const side of [-1, 1]) {
      expect(hit(proxy, 86.12, z + side * 35)!.point.y).toBeGreaterThan(19);
      expect(hit(proxy, 86.12, z + side * 39.9)!.point.y).toBeCloseTo(15);
    }
  }
  for (const [i, z] of [2370, 2450, 2530].entries()) {
    const cap = hit(piers, 80, z)!;
    expect(cap.instanceId).toBe(i);
    expect(cap.point.y).toBeCloseTo(13.6);
    expect(cap.uv!.y).toBeCloseTo(0.58);
  }
  const pos = piers.geometry.getAttribute('position'), uv = piers.geometry.getAttribute('uv');
  const normal = piers.geometry.getAttribute('normal');
  for (let i = 0; i < pos.count; i++) {
    if (Math.abs(normal.getY(i)) > 0.7) continue;
    const u = Math.abs(normal.getX(i)) > 0.7 ? pos.getZ(i) : pos.getX(i);
    expect(uv.getX(i)).toBeCloseTo(0.5 + u / 16);
    expect(uv.getY(i)).toBeCloseTo(Math.max(0.005, (pos.getY(i) + 7.5) / 16));
  }
});

it('carries both tire paths across the flared approaches, shares maps and retries a failed stone map', async () => {
  vi.stubGlobal('document', {});
  const load = vi.spyOn(T.TextureLoader.prototype, 'loadAsync').mockRejectedValueOnce(new Error('offline'))
    .mockImplementation(async url => {
      expect(readFileSync('public/' + url).readUInt32BE()).toBe(0x89504e47);
      return new T.Texture();
    });
  const river = createPiaveRiverAndBridge();
  const limestone = (river.getObjectByName('piave_bridge_piers') as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>).material;
  await vi.waitFor(() => expect(limestone.map).toBeTruthy());
  const road = createCountryside().getObjectByName('countryside_road_props') as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial[]>;
  const fill = river.getObjectByName('railway_embankment') as typeof road;
  const italy = createSegundaLandscape();
  const ramps = italy.getObjectByName('segunda_crossing_ramps') as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
  const boards = italy.getObjectByName('segunda_crossing_boards') as typeof ramps;
  const brazil = new T.Scene();
  const memory = brazilLandscape(brazil, 14);
  const creek = brazil.getObjectByName('brazil_creek_bridge') as typeof ramps;
  await vi.waitFor(() => expect(road.material[1]!.map).toBeTruthy());
  expect(fill.material[1]!.map).toBeNull();
  expect(fill.material[1]!.vertexColors).toBe(true);
  const retry = createPiaveRiverAndBridge().getObjectByName('railway_embankment') as typeof fill;
  await vi.waitFor(() => expect(retry.material[1]!.map).toBeTruthy());
  expect(retry.material[1]!.map).toBe(road.material[2]!.map);
  expect(road.material[0]!.map).toBeNull();
  expect(road.material[1]!.map).toBe(ramps.material.map);
  expect(boards.material.map).toBe(creek.material.map);
  expect(load.mock.calls.filter(([url]) => url.endsWith('vegetation.png'))).toHaveLength(1);
  expect(load.mock.calls.filter(([url]) => url.endsWith('route.png'))).toHaveLength(1);
  expect(load).toHaveBeenCalledTimes(7);
  const pollard = italy.getObjectByName('winter_pollards') as T.InstancedMesh<T.BufferGeometry, T.MeshStandardMaterial>;
  expect(pollard.material.map).toBeTruthy();
  expect(pollard.material.map).toBe((creek.parent as T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>).material.map);
  expect(limestone.map).not.toBe(retry.material[1]!.map);
  for (const paint of [limestone, road.material[1]!, road.material[2]!, boards.material]) {
    expect(paint.color.getHex()).toBe(0xffffff);
    expect(paint.vertexColors).toBe(false);
    expect(paint.map).toMatchObject({ flipY: true, colorSpace: T.SRGBColorSpace, generateMipmaps: true,
      wrapS: paint === boards.material ? T.ClampToEdgeWrapping : T.RepeatWrapping,
      wrapT: paint === road.material[2] ? T.RepeatWrapping : T.ClampToEdgeWrapping });
  }
  for (const x of [-440, -385, -375, -345, -343, -270]) for (const dz of [-3, 3]) {
    const point = hit(road, x, convoyZAtX(x) + dz)!;
    expect(point.face!.materialIndex).toBe(1);
    expect(point.uv!.x).toBeCloseTo((x + 364) / 20);
    expect(point.uv!.y).toBeCloseTo(0.5 + dz / 18);
  }
  memory.dispose();
});

it('keeps 32 sheared Brazil boards, closed ends and nine posts per side on all nine tiles', () => {
  const scene = new T.Scene();
  const memory = brazilLandscape(scene, 14);
  const camera = new T.Camera();
  const tiles = scene.getObjectsByProperty('name', 'brazil_creek_bridge') as T.Mesh[];
  expect(tiles).toHaveLength(9);
  expect(new Set(tiles.map(tile => tile.geometry)).size).toBe(1);
  expect(new Set(tiles.map(tile => tile.material)).size).toBe(1);
  const bridge = tiles[0]!;
  const surface = (x: number, z: number) => hit(bridge, x, z - x * 0.24);
  for (let i = 0; i < 32; i++) {
    const x = i * 0.125 - 1.9375;
    const board = surface(x, 0.38)!;
    expect(board.point.y).toBeCloseTo(0.19);
    expect(board.face!.normal.y).toBeGreaterThan(0.5);
    expect(board.uv!.x).toBeGreaterThan(0.9);
    if (i) expect(surface(x - 0.0625, 0)).toBeUndefined();
  }
  for (const side of [-1, 1]) {
    const post = (x: number) => new T.Raycaster(new T.Vector3(x, 0.3, 1 - 0.24 * x), new T.Vector3(0, 0, -1))
      .intersectObject(bridge).filter(h => Math.sign(h.point.z + 0.24 * x) === side);
    for (let i = 0; i < 9; i++) {
      expect(post(i * 0.5 - 2)).toHaveLength(1);
      if (i) expect(post(i * 0.5 - 2.25)).toHaveLength(0);
    }
    expect(surface(1.7, side * 0.42)!.point.y).toBeCloseTo(0.44);
    const under = new T.Raycaster(new T.Vector3(2 * side, -1, -0.48 * side), new T.Vector3(0, 1, 0));
    expect(under.intersectObject(bridge)[0]!.point.y).toBeCloseTo(0.018);
  }
  for (const x of [1343, 1345]) {
    camera.position.x = x;
    memory.move(camera);
    scene.updateMatrixWorld();
    expect(new Set(tiles.map(tile => tile.getWorldPosition(new T.Vector3()).toArray().join())).size).toBe(9);
    expect(bridge.parent!.scale.x).toBe(14);
  }
  memory.dispose();
});

it('leaves both flange gaps, all board seams and both sloped ramps clear on the Segunda line', () => {
  const group = createSegundaLandscape();
  const boards = group.getObjectByName('segunda_crossing_boards') as T.Mesh;
  const ramps = group.getObjectByName('segunda_crossing_ramps') as T.Mesh;
  const pose = segundaRailPoseAt(1150);
  for (const mesh of [boards, ramps]) {
    expect(mesh.position.toArray()).toEqual([pose.x, 0, pose.z]);
    expect(mesh.rotation.y).toBe(Math.PI - pose.headingRad);
  }
  for (const x of [-1.56, 0, 1.56]) for (let i = 0; i < 10; i++) {
    const z = i * 0.6 - 2.7;
    const board = hit(boards, x, z)!;
    expect(board.point.y).toBeCloseTo(pose.y - 0.03);
    expect(board.face!.normal.y).toBeGreaterThan(0.5);
    expect(Math.floor(4 * (1 - board.uv!.y))).toBe(3 - i % 2);
    expect(hit(boards, x, z + 0.3)).toBeUndefined();
    expect(hit(boards, x, z + 0.289)).toBeDefined();
  }
  for (const side of [-1, 1]) {
    for (const gap of [0.66, 0.86, 1.05]) expect(hit(boards, side * gap, 0.3)).toBeUndefined();
    for (const z of [-2.99, 2.99]) {
      expect(hit(ramps, side * 2.061, z)!.point.y).toBeCloseTo(pose.y - 0.03);
      expect(hit(ramps, side * 11.999, z)!.point.y).toBeCloseTo(0.28);
      expect(hit(ramps, side * 7, z)!.face!.normal.y).toBeGreaterThan(0.5);
      expect(hit(ramps, side * 7, z)!.uv!.y).toBeCloseTo(0.5 + z / 6);
    }
  }
});
