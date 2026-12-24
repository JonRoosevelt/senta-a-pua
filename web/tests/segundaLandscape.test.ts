import { Color, Frustum, type Group, InstancedMesh, Matrix4, Mesh, Vector3 } from 'three';
import { expect, it, vi } from 'vitest';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AssetLoader, type AssetManifest } from '../src/render/assetLoader.ts';
import { PISA_RUNWAY } from '../src/mission/segundaRunway.ts';
import { winterFlock } from '../src/world/segundaWinter.ts';
import { createPisa } from '../src/world/segundaPisa.ts';
import { createSegundaLandscape } from '../src/world/segundaLandscape.ts';

it('keeps winter fields, banks, canal and wetland surfaces above ground and facing up', () => {
  const landscape = createSegundaLandscape();
  const fields = landscape.getObjectByName('winter_fields') as Mesh;
  const banks = landscape.getObjectByName('segunda_banks_and_rail') as Mesh;
  const water = landscape.getObjectByName('winter_canal') as Mesh;
  const marsh = landscape.getObjectByName('winter_marsh') as Mesh;
  for (const mesh of [fields, banks, water, marsh]) {
    const { position, normal } = mesh.geometry.attributes;
    let minHeight = Infinity;
    let minUp = Infinity;
    for (let i = 0; i < position!.count; i++) {
      minHeight = Math.min(minHeight, position!.getY(i));
      minUp = Math.min(minUp, normal!.getY(i));
    }
    expect(minHeight).toBeCloseTo(mesh === water ? 0.24 : 0);
    expect(minUp).toBeGreaterThan(0.5);
  }
  const wet = marsh.geometry.getAttribute('position');
  let pools = 0;
  let drains = 0;
  for (let i = 0; i < wet.count; i += 6) {
    if (wet.getY(i) > 0) pools++;
    else drains++;
  }
  expect(pools).toBeGreaterThan(0);
  expect(drains).toBeGreaterThan(0);
  const { position, color } = banks.geometry.attributes;
  const tint = new Color();
  const a = new Vector3();
  const b = new Vector3();
  const waterColor = water.geometry.getAttribute('color');
  expect(waterColor.count).toBe(water.geometry.getAttribute('position').count);
  expect(waterColor.count).toBeGreaterThan(0);
  expect(waterColor.getZ(0)).toBeLessThan(waterColor.getZ(2));
  let ditches = 0;
  let longest = 0;
  for (let i = 0; i < position!.count; i += 6) {
    const hex = tint.fromBufferAttribute(color!, i).getHex();
    if (hex === 0x777960) ditches++;
    else continue;
    a.fromBufferAttribute(position!, i);
    b.fromBufferAttribute(position!, i + 1);
    longest = Math.max(longest, a.distanceTo(b));
  }
  expect(ditches).toBeGreaterThan(0);
  expect(longest).toBeLessThan(400);
  const uv = fields.geometry.getAttribute('uv');
  const directions = new Set<number>();
  for (let i = 1; i < uv.count; i += 6) directions.add(uv.getX(i));
  expect(directions.size).toBe(2);
});

it('leaves both Pisa approaches clear of crowns and water', () => {
  const loader = new AssetLoader();
  vi.spyOn(loader, 'loadInstancedAsset').mockResolvedValue(null);
  const pisa = createPisa(loader);
  const matrix = new Matrix4();
  for (const name of ['pisa_oaks', 'pisa_willows', 'pisa_grass', 'pisa_drains']) {
    const mesh = pisa.getObjectByName(name) as InstancedMesh;
    mesh.geometry.computeBoundingBox();
    const banks = new Set<number>();
    let clearance = Infinity;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      const bounds = mesh.geometry.boundingBox!.clone().applyMatrix4(matrix);
      const side = Math.sign(matrix.elements[12]);
      banks.add(side);
      clearance = Math.min(clearance, side > 0 ? bounds.min.x : -bounds.max.x);
    }
    expect(banks.size).toBe(2);
    expect(clearance).toBeGreaterThan(PISA_RUNWAY.width / 2);
  }
  loader.dispose();
});

it('plants both canal banks and keeps the pale lock house on the westbound crossing', () => {
  const landscape = createSegundaLandscape();
  const matrix = new Matrix4();
  const pos = new Vector3();
  for (const name of ['winter_pollards', 'winter_rushes']) {
    const mesh = landscape.getObjectByName(name) as InstancedMesh;
    const banks = new Set<number>();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      const { x, z } = pos.setFromMatrixPosition(matrix);
      const offset = x - (-1100 + 135 * Math.sin(z / 240) + 52 * Math.cos(z / 104));
      if (Math.abs(offset) < 31) banks.add(Math.sign(offset));
    }
    expect(banks).toEqual(new Set([-1, 1]));
  }
  const props = landscape.getObjectByName('winter_props') as InstancedMesh;
  const color = new Color();
  const lock = [];
  for (let i = 0; i < props.count; i++) {
    props.getColorAt(i, color);
    if (color.getHex() !== 0xfff2d3) continue;
    props.getMatrixAt(i, matrix);
    lock.push(pos.setFromMatrixPosition(matrix).toArray().map(Math.round));
  }
  expect(lock).toContainEqual([-1123, 5, -690]);
  const grove = landscape.getObjectByName('winter_pollards') as InstancedMesh;
  let woodlot = 0;
  for (let i = 0; i < grove.count; i++) {
    grove.getMatrixAt(i, matrix);
    const { x, z } = pos.setFromMatrixPosition(matrix);
    if (Math.abs(x + 2010) < 60 && Math.abs(z + 535) < 34) woodlot++;
  }
  expect(woodlot).toBeGreaterThan(15);
});

it('keeps four geese low over the west marsh throughout the turn', () => {
  const { mesh, fly } = winterFlock();
  expect(mesh.geometry.getAttribute('position').count).toBe(4 * 9);
  for (let t = 0; t <= 30; t++) {
    fly(t);
    expect(mesh.position.y).toBeGreaterThanOrEqual(3);
    expect(mesh.position.y).toBeLessThanOrEqual(5);
    expect(mesh.position.x).toBeLessThan(-1090);
    expect(Math.abs(mesh.position.z - 270)).toBeLessThan(80);
  }
});

it('keeps cargo bounds and one visible model per winter site across close passes', async () => {
  const spec = 'node:fs';
  const fs = await import(/* @vite-ignore */ spec) as { readFileSync(path: URL): Uint8Array };
  const root = new URL('../public/', import.meta.url);
  const manifest: AssetManifest = JSON.parse(new TextDecoder().decode(fs.readFileSync(new URL('assets/manifest.json', root))));
  const loader = new AssetLoader();
  const gltf = new GLTFLoader();
  const cache = new Map<string, Promise<Group>>();
  for (const [id, entry] of Object.entries(manifest.assets)) {
    if (!id.startsWith('winter-')) continue;
    const bytes = fs.readFileSync(new URL(entry.url, root));
    cache.set(id, gltf.parseAsync(new Uint8Array(bytes).buffer, '').then(model => model.scene));
  }
  // The detailed assets need browser Draco workers and WebP decoding.
  cache.set('house01', cache.get('winter-house-lod')!);
  cache.set('farmhouse', cache.get('winter-farmhouse-lod')!);
  cache.set('church', cache.get('winter-church-lod')!);
  Object.assign(loader, { templateCache: cache });
  vi.spyOn(loader, 'loadManifest').mockResolvedValue(manifest);
  const ready = vi.fn<NonNullable<Parameters<typeof createSegundaLandscape>[1]>>();
  const group = createSegundaLandscape(loader, ready);
  await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce());
  const [updates, obstacles] = ready.mock.calls[0]!;
  const mesh = (name: string) => group.getObjectByName('winter_' + name) as InstancedMesh;
  for (const name of ['branches', 'sheds', 'hearth', 'hamlet']) {
    expect(mesh(name).visible).toBe(false);
    expect(obstacles).toContain(mesh(name));
  }
  expect(obstacles).not.toContain(mesh('poplar'));
  const all = new Frustum();
  all.planes.forEach(plane => plane.constant = 10000);
  const frame = (eye: Vector3) => updates.forEach(update => update(all, all, eye));
  frame(new Vector3(0, 1000, 0));
  expect(mesh('poplar').count).toBe(448);
  expect(mesh('poplar').castShadow).toBe(false);
  expect(mesh('poplar').receiveShadow).toBe(true);
  expect(mesh('outbuilding').count).toBe(36);
  expect(mesh('outbuilding').castShadow).toBe(true);
  const matrix = new Matrix4();
  mesh('smoking-farmhouse').getMatrixAt(0, matrix);
  expect(new Vector3(-6.3, 10, 0).applyMatrix4(matrix).toArray()).toEqual([-484.3, 10, 370]);
  expect(mesh('farmhouse-lod').count).toBe(19);
  expect(mesh('house-lod').count).toBe(46);
  const church = mesh('church');
  expect(obstacles).toContain(church);
  expect(church.castShadow).toBe(true);
  expect(mesh('towers').visible).toBe(false);
  expect(mesh('church-lod')).toBeUndefined();
  expect(church.count).toBe(2);
  const transforms = church.instanceMatrix.array.slice();
  for (const site of [new Vector3(-380, 0, -1350), new Vector3(525, 0, -638)]) {
    for (const distance of [301, 300, 299]) {
      frame(site.clone().setY(distance));
      expect(church.count).toBe(2);
      expect(church.instanceMatrix.array).toEqual(transforms);
    }
  }
  frame(new Vector3(525, 80, -638));
  expect(mesh('house01').count).toBeGreaterThan(0);
  expect(mesh('house01').count + mesh('house-lod').count).toBe(46);

  delete manifest.assets.church;
  delete manifest.assets['winter-house-lod'];
  delete manifest.assets['winter-poplar'];
  ready.mockClear();
  const partial = createSegundaLandscape(loader, ready);
  await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce());
  const towers = partial.getObjectByName('winter_towers')!;
  expect(towers.visible).toBe(true);
  expect(ready.mock.calls[0]![1]).toContain(towers);
  expect(partial.getObjectByName('winter_branches')!.visible).toBe(true);
  expect(partial.getObjectByName('winter_hamlet')!.visible).toBe(true);
  expect(partial.getObjectByName('winter_village')!.visible).toBe(false);
  expect(partial.getObjectByName('winter_house01')!.visible).toBe(true);
  loader.dispose();
});
