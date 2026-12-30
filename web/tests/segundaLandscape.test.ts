import { Box3, BufferGeometry, Color, Frustum, type Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Raycaster, type ShaderMaterial, Texture, Vector3 } from 'three';
import { expect, it, vi } from 'vitest';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AssetLoader, type AssetManifest } from '../src/render/assetLoader.ts';
import { segundaCanalX } from '../src/combat/segundaRail.ts';
import { PISA_RUNWAY } from '../src/mission/segundaRunway.ts';
import { bakeWinterShadows, createWinterMask } from '../src/world/segundaShadows.ts';
import { winterFlock } from '../src/world/flock.ts';
import { createPisa } from '../src/world/segundaPisa.ts';
import { createSegundaLandscape, type UpdateBatch } from '../src/world/segundaLandscape.ts';
import { createSkyDome, updateSkyColors } from '../src/world/sky.ts';

it('restricts winter clouds to the upper sky in December and resets the uniform on exit', () => {
  const dome = createSkyDome(new Vector3(0, 1, 0));
  const sky = dome.material as ShaderMaterial;
  const palette = { zenith: 0, mid: 0, horizon: 0, sun: 0 };
  expect(sky.uniforms.uDecember!.value).toBe(false);
  updateSkyColors(dome, { ...palette, december: true });
  expect(sky.uniforms.uDecember!.value).toBe(true);
  expect(sky.fragmentShader).toMatch(/if \(uDecember && dir\.y > 0\.14 && dir\.y < 0\.34\)\s*\{[^}]*\bwinterClouds\(dir\)/);
  updateSkyColors(dome, palette);
  expect(sky.uniforms.uDecember!.value).toBe(false);
});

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
    const web = new Color(0x583d2e);
    const webTint = new Color(Math.fround(web.r), Math.fround(web.g), Math.fround(web.b));
    const tint = new Color();
    let railSides = 0;
    for (let i = 0; i < position!.count; i++) {
      minHeight = Math.min(minHeight, position!.getY(i));
      if (mesh === banks && tint.fromBufferAttribute(mesh.geometry.getAttribute('color'), i).equals(webTint)) {
        railSides++;
        if (normal!.getY(i) !== 0) throw new Error('Rail web is not vertical');
      } else minUp = Math.min(minUp, normal!.getY(i));
    }
    expect(minHeight).toBeCloseTo(mesh === water ? 0.24 : mesh === marsh ? 0.12 : 0);
    if (mesh === banks) expect(railSides).toBe(1990 * 4 * 6);
    expect(minUp).toBeGreaterThan(0.5);
  }
  const shore = marsh.geometry.getAttribute('position');
  const shallows = marsh.geometry.getAttribute('color');
  const rim: number[] = [];
  let blue = 0;
  for (let i = 0; i < shore.count; i++) {
    const z = shore.getZ(i);
    if (z >= 387 && z <= 390) {
      rim.push(shore.getX(i));
      expect(shallows.getX(i)).toBeGreaterThan(shallows.getZ(i));
    }
    if (z > 180 && z < 270 && shallows.getZ(i) > shallows.getX(i)) blue++;
  }
  expect(Math.max(...rim) - Math.min(...rim)).toBeGreaterThan(10);
  expect(blue).toBeGreaterThan(0);
  let drains = 0;
  let glints = 0;
  let slopedBanks = 0;
  let caps = 0;
  let courtLane = 0;
  let shoulders = 0;
  let stones = 0;
  const paths: number[] = [];
  const { position, color } = banks.geometry.attributes;
  const tint = new Color();
  const a = new Vector3();
  const b = new Vector3();
  const waterColor = water.geometry.getAttribute('color');
  expect(waterColor.count).toBe(water.geometry.getAttribute('position').count);
  expect(waterColor.count).toBeGreaterThan(0);
  expect(waterColor.getZ(0)).toBeLessThan(waterColor.getZ(2));
  const margins = new Set<string>();
  const courts = new Set<number>();
  let ballast = 0;
  let ditches = 0;
  let longest = 0;
  for (let i = 0; i < position!.count; i += 6) {
    const hex = tint.fromBufferAttribute(color!, i).getHex();
    if (hex === 0x524732) throw new Error('Opaque poplar shadow card');
    if (hex === 0x72653e) {
      const x = position!.getX(i);
      margins.add(x > 2400 ? 'return' : x < -550 ? 'east' : 'opening');
    }
    if (hex === 0xa98d66) courts.add(Math.sign(position!.getX(i)));
    if (hex === 0xa48d69) courtLane++;
    if (hex === 0x857150) {
      const width = (j: number, k: number) => Math.hypot(position!.getX(j) - position!.getX(k),
        position!.getZ(j) - position!.getZ(k));
      expect(width(i + 2, i + 5)).toBeLessThan(width(i, i + 1));
      expect(width(i + 2, i + 5)).toBeLessThan(0.25);
      shoulders++;
    }
    if (hex === 0x997d57) {
      paths.push(position!.getZ(i));
      expect(position!.getZ(i + 1)).toBe(-1349);
    }
    if (hex === 0x64777a) drains++;
    if (hex === 0x94a2a0) glints++;
    if (hex === 0x8e795b) stones++;
    if (hex === 0x645c3c) {
      for (const bank of [i - 6, i + 6]) {
        expect(tint.fromBufferAttribute(color!, bank).getHex()).toBe(tint.fromBufferAttribute(color!, bank - 30 + 1).getHex());
      }
      caps++;
    }
    if (hex === 0x514f32 || hex === 0x898052) {
      const x = position!.getX(i), z = position!.getZ(i);
      if (x < -565 || x > -170 || z < -1359 || z > -1340) {
        expect(Math.abs(position!.getY(i) - position!.getY(i + 5))).toBeGreaterThan(0.3);
      }
      slopedBanks++;
    }
    if (hex === 0x92816a) ballast++;
    if (hex === 0x777960) ditches++;
    else continue;
    a.fromBufferAttribute(position!, i);
    b.fromBufferAttribute(position!, i + 1);
    longest = Math.max(longest, a.distanceTo(b));
  }
  expect(margins).toEqual(new Set(['return', 'east', 'opening']));
  expect(courts).toEqual(new Set([-1, 1]));
  expect(courtLane).toBe(3);
  expect(shoulders).toBe(2);
  expect(stones).toBeGreaterThan(0);
  expect(paths).toHaveLength(13);
  expect(paths.filter(z => z > -1349)).toHaveLength(2);
  expect(paths.filter(z => z < -1405)).toHaveLength(2);
  expect(drains).toBeGreaterThan(0);
  expect(glints).toBeGreaterThan(0);
  expect(caps).toBeGreaterThan(0);
  expect(slopedBanks).toBe(2 * (drains + ditches + caps));
  expect(ballast).toBeGreaterThan(0);
  expect(ditches).toBeGreaterThan(0);
  expect(longest).toBeLessThan(400);
  const uv = fields.geometry.getAttribute('uv');
  const points = fields.geometry.getAttribute('position');
  const directions = new Set<boolean>();
  const contrast = new Set<number>();
  let maxScaleError = 0;
  for (let i = 0; i < uv.count; i += 6) {
    const origin = new Vector3().fromBufferAttribute(points, i);
    a.fromBufferAttribute(points, i + 1).sub(origin);
    b.fromBufferAttribute(points, i + 5).sub(origin);
    const du = uv.getX(i + 1) - uv.getX(i);
    const dv = uv.getX(i + 5) - uv.getX(i);
    const det = a.x * b.z - a.z * b.x;
    const dx = (du * b.z - dv * a.z) / det;
    const dz = (dv * a.x - du * b.x) / det;
    maxScaleError = Math.max(maxScaleError, Math.abs(1 - Math.hypot(dx, dz)));
    directions.add(Math.abs(dx) > Math.abs(dz));
    contrast.add(uv.getY(i));
  }
  expect(maxScaleError).toBeLessThan(0.001);
  expect(directions.size).toBe(2);
  expect(contrast.size).toBeGreaterThan(1);
});

it('keeps the church lane above both drain banks', () => {
  const banks = createSegundaLandscape().getObjectByName('segunda_banks_and_rail') as Mesh;
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0));
  for (const z of [-1353, -1349, -1346]) {
    for (let x = -368; x <= -352; x += 0.5) {
      ray.ray.origin.set(x, 2, z);
      const hit = ray.intersectObject(banks)[0]!;
      expect(hit.point.y).toBeCloseTo(0.14);
    }
  }
});

it('keeps the field ridge below Pisa paint across the west edge, center dash and east side', () => {
  const loader = new AssetLoader();
  vi.spyOn(loader, 'loadInstancedAsset').mockResolvedValue(null);
  const pisa = createPisa(loader);
  pisa.updateMatrixWorld();
  const pavement = pisa.getObjectByName('pisa_pavement') as Mesh;
  const banks = createSegundaLandscape().getObjectByName('segunda_banks_and_rail') as Mesh;
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0));
  for (const [x, z] of [[3482.1, -1560], [3500, -1725], [3511, -1835]] as const) {
    ray.ray.origin.set(x, 2, z);
    const surface = ray.intersectObject(pavement)[0]!;
    expect(ray.intersectObject(banks)[0]!.point.y).toBeLessThanOrEqual(surface.point.y + 1e-6);
  }
  ray.ray.origin.set(3480, 2, -1540);
  expect(ray.intersectObject(banks)[0]!.point.y).toBeGreaterThan(0.1);
  loader.dispose();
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
    const inbound = new Set<number>();
    let short = 0;
    let clearance = Infinity;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      const bounds = mesh.geometry.boundingBox!.clone().applyMatrix4(matrix);
      const side = Math.sign(matrix.elements[12]);
      banks.add(side);
      if (matrix.elements[14] > 1200) inbound.add(side);
      if (matrix.elements[14] > 440 && matrix.elements[14] < 640 && bounds.min.x > 36 && bounds.max.x < 130) short++;
      clearance = Math.min(clearance, side > 0 ? bounds.min.x : -bounds.max.x);
    }
    expect(banks.size).toBe(2);
    expect(inbound).toEqual(new Set([-1, 1]));
    expect(short).toBeGreaterThan(0);
    expect(clearance).toBeGreaterThan(PISA_RUNWAY.width / 2);
  }
  loader.dispose();
});

it('fades irregular root shade at Pisa and both canal banks and tapers the runway grass', () => {
  const loader = new AssetLoader();
  vi.spyOn(loader, 'loadInstancedAsset').mockResolvedValue(null);
  const updates: UpdateBatch[] = [];
  const pisa = createPisa(loader, updates);
  const matrix = new Matrix4();
  for (const group of [pisa, createSegundaLandscape()]) {
    const roots = group.getObjectByName('winter_roots') as InstancedMesh;
    const pos = roots.geometry.getAttribute('position');
    const color = roots.geometry.getAttribute('color');
    const normal = roots.geometry.getAttribute('normal');
    expect(roots.material).toMatchObject({ transparent: true, depthWrite: false });
    expect(roots.castShadow).toBe(false);
    expect(color.getW(0)).toBeGreaterThan(0.5);
    const radii = new Set<number>();
    for (let i = 1; i < pos.count; i++) {
      expect(pos.getY(i)).toBe(0);
      expect(normal.getY(i)).toBeGreaterThan(0.5);
      expect(color.getW(i)).toBe(0);
      radii.add(Math.round(100 * Math.hypot(pos.getX(i), pos.getZ(i))));
    }
    expect(radii.size).toBeGreaterThan(3);
    const sides = new Set<number>();
    for (let i = 0; i < roots.count; i++) {
      roots.getMatrixAt(i, matrix);
      const { x, y, z } = new Vector3().setFromMatrixPosition(matrix);
      expect(y).toBeGreaterThan(0);
      sides.add(Math.sign(group === pisa ? x : x - segundaCanalX(z)));
    }
    expect(sides).toEqual(new Set([-1, 1]));
  }
  const grass = pisa.getObjectByName('pisa_grass') as InstancedMesh;
  const blades = grass.geometry.getAttribute('position');
  const tones = grass.geometry.getAttribute('color');
  for (let i = 0; i < blades.count; i += 9) {
    const foot = new Vector3().fromBufferAttribute(blades, i);
    expect(foot.y).toBe(0);
    expect(foot.distanceTo(new Vector3().fromBufferAttribute(blades, i + 1))).toBeLessThan(0.05);
    expect(blades.getY(i + 8)).toBeGreaterThan(blades.getY(i + 2));
    expect(tones.getX(i + 8)).toBeGreaterThan(tones.getX(i) * 2);
  }
  const view = new Frustum();
  view.planes.forEach(plane => plane.constant = 10000);
  view.planes[4]!.normal.set(0, 0, 1);
  const full = grass.count;
  updates.forEach(update => update(view, null, new Vector3(3500, 2, -1350)));
  expect(grass.count).toBeGreaterThan(0);
  expect(grass.count).toBeLessThan(full);
  expect(view.planes[4]!.constant).toBe(10000);
  loader.dispose();
});

it('plants both canal banks and keeps the gate and wheel beside the lock house', () => {
  const landscape = createSegundaLandscape();
  const matrix = new Matrix4();
  const pos = new Vector3();
  for (const name of ['winter_pollards', 'winter_rushes']) {
    const mesh = landscape.getObjectByName(name) as InstancedMesh;
    const banks = new Set<number>();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      const { x, z } = pos.setFromMatrixPosition(matrix);
      const offset = x - segundaCanalX(z);
      if (Math.abs(offset) < 31) banks.add(Math.sign(offset));
    }
    expect(banks).toEqual(new Set([-1, 1]));
  }
  const rushes = landscape.getObjectByName('winter_rushes') as InstancedMesh;
  const a = new Vector3(), b = new Vector3();
  const stems = rushes.geometry.getAttribute('position');
  const tones = rushes.geometry.getAttribute('color');
  for (let i = 0; i < stems.count; i += 3) {
    expect(stems.getY(i)).toBe(0);
    expect(stems.getY(i + 2)).toBeGreaterThan(0);
    expect(tones.getX(i + 2)).toBeGreaterThan(tones.getX(i) * 2);
    a.fromBufferAttribute(stems, i);
    b.fromBufferAttribute(stems, i + 1);
    expect(a.distanceTo(b)).toBeLessThan(0.15);
  }
  const props = landscape.getObjectByName('winter_route_sight') as InstancedMesh;
  const lockX = segundaCanalX(-690);
  const walls = landscape.getObjectByName('winter_village') as InstancedMesh;
  const scale = new Vector3();
  let footprint = false;
  for (let i = 0; i < walls.count; i++) {
    walls.getMatrixAt(i, matrix);
    pos.setFromMatrixPosition(matrix);
    if (Math.abs(pos.x - (lockX - 36)) > 0.01 || pos.z !== -690) continue;
    scale.setFromMatrixScale(matrix);
    if (scale.x === 21 && scale.z === 16 && Math.abs(matrix.elements[0]) < 0.01) footprint = true;
  }
  expect(footprint).toBe(true);
  let gate = false, wheel = false;
  for (let i = 0; i < props.count; i++) {
    props.getMatrixAt(i, matrix);
    pos.setFromMatrixPosition(matrix);
    scale.setFromMatrixScale(matrix);
    if (Math.abs(pos.x - lockX) < 0.1 && pos.z === -690 && pos.y < 2 && scale.x >= 15) gate = true;
    if (Math.abs(pos.x - lockX - 8) < 0.1 && Math.abs(pos.z + 690) < 3 && pos.y > 8) wheel = true;
  }
  expect(gate && wheel).toBe(true);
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
  const positions = mesh.geometry.getAttribute('position');
  expect(positions.count % 4).toBe(0);
  expect(mesh.geometry.index).not.toBeNull();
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
  const cache = new Map<string, Promise<Group>>();
  // Node has no image decoder. Check the PNGs before substituting textures.
  const gltf = new GLTFLoader().register(parser => ({
    name: 'embedded-png',
    async loadTexture(index) {
      const image = parser.json.images[parser.json.textures[index].source];
      expect(image.mimeType).toBe('image/png');
      const data = image.uri ? new Uint8Array(fs.readFileSync(new URL('assets/' + image.uri, root))).buffer
        : await parser.loadBufferView(image.bufferView);
      expect(new DataView(data).getUint32(0)).toBe(0x89504e47);
      return new Texture();
    },
  }));
  for (const [id, entry] of Object.entries(manifest.assets)) {
    if (!id.startsWith('winter-')) continue;
    const bytes = fs.readFileSync(new URL(entry.url, root));
    cache.set(id, gltf.parseAsync(new Uint8Array(bytes).buffer, '').then(model => model.scene));
  }
  for (const id of ['seconda-church', 'segunda-house', 'segunda-house-lod']) {
    const entry = manifest.assets[id]!;
    expect(entry).toEqual({ url: './assets/' + id + '.glb' });
    const bytes = fs.readFileSync(new URL(entry.url, root));
    const model = await gltf.parseAsync(new Uint8Array(bytes).buffer, '');
    expect(model.parser.json.meshes).toHaveLength(1);
    expect(model.parser.json.meshes[0].primitives).toHaveLength(1);
    expect(model.parser.json.materials).toHaveLength(1);
    cache.set(id, Promise.resolve(model.scene));
  }
  Object.assign(loader, { templateCache: cache });
  vi.spyOn(loader, 'loadManifest').mockResolvedValue(manifest);
  const ready = vi.fn<NonNullable<Parameters<typeof createSegundaLandscape>[1]>>();
  const group = createSegundaLandscape(loader, ready);
  expect(group.getObjectByName('winter_branches')!.visible).toBe(true);
  await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce());
  const [updates, obstacles] = ready.mock.calls[0]!;
  const mesh = (name: string) => group.getObjectByName('winter_' + name) as InstancedMesh;
  for (const name of ['branches', 'sheds', 'hearth', 'hamlet']) {
    expect(mesh(name).visible).toBe(false);
    expect(obstacles).toContain(mesh(name));
  }
  expect(obstacles).toContain(mesh('route_sight'));
  expect(obstacles).toContain(mesh('masonry'));
  expect(mesh('masonry')).toMatchObject({ visible: false, count: 51 });
  const walls = group.getObjectByName('scenery_low') as InstancedMesh;
  const enclosures = group.getObjectByName('scenery_enclosure') as InstancedMesh;
  const towers = group.getObjectByName('scenery_tower') as InstancedMesh;
  expect([walls.count, enclosures.count, towers.count]).toEqual([19, 5, 3]);
  for (const batch of [walls, enclosures, towers]) {
    expect(obstacles).not.toContain(batch);
    expect(batch.material).toBe(walls.material);
  }
  expect(towers.geometry.boundingBox!.max.y).toBe(35.5);
  const passage = (x: number) => new Raycaster(new Vector3(-845 + x, 1, 237), new Vector3(0, 0, -1), 0, 7)
    .intersectObjects([walls, enclosures], false).length === 0;
  expect([-6.1, -5.9, 0.9, 1.1, 5.9, 6.1].map(passage)).toEqual([false, true, true, false, false, false]);
  for (const name of ['poplar', 'rail_posts', 'sleepers', 'sluice', 'signal']) expect(obstacles).not.toContain(mesh(name));
  const trees = mesh('poplar');
  expect(trees.count).toBe(518);
  expect(mesh('branches').count).toBe(trees.count * 9);
  const template = (await cache.get('winter-poplar')!).children[0] as Mesh<BufferGeometry, MeshStandardMaterial>;
  expect(trees.material).not.toBe(template.material);
  expect(template.material.map).toBeNull();
  expect((trees.material as MeshStandardMaterial).color.r).toBeCloseTo(template.material.color.r * 0.81);
  const supports = trees.geometry.getAttribute('position');
  const foot = new Vector3(), pose = new Matrix4();
  let highest = -Infinity;
  for (let i = 0; i < trees.count; i++) {
    trees.getMatrixAt(i, pose);
    for (let j = 0; j < supports.count; j++) if (supports.getY(j) === 0) {
      highest = Math.max(highest, foot.fromBufferAttribute(supports, j).applyMatrix4(pose).y);
    }
  }
  expect(Number.isFinite(highest)).toBe(true);
  expect(highest).toBeLessThanOrEqual(-0.0149);
  expect(mesh('church').visible).toBe(true);
  const houses = mesh('segunda-house');
  const distant = mesh('segunda-house-lod');
  expect(distant.visible).toBe(true);
  expect(houses.visible).toBe(false);
  const houseCount = distant.count;
  expect(houses.count).toBe(19);
  expect(houseCount).toBe(houses.count + 44);
  expect(obstacles).toContain(houses);
  expect(obstacles).not.toContain(distant);
  for (const batch of [houses, distant]) {
    const material = batch.material as MeshStandardMaterial;
    expect(material.transparent).toBe(false);
    expect(material.color.r).toBeCloseTo(0.81);
    expect(material.customProgramCacheKey()).toContain('winter-masonry');
    expect(material.vertexColors).toBe(false);
    expect(batch.geometry.hasAttribute('color')).toBe(false);
    expect(batch.castShadow && batch.receiveShadow).toBe(true);
    batch.geometry.computeBoundingBox();
    expect(batch.geometry.boundingBox!.min.toArray()).toEqual([-5, 0, -3.625]);
    expect(batch.geometry.boundingBox!.max.toArray()).toEqual([5, 7, 3.625]);
  }
  for (const batch of [houses, distant, mesh('farmhouse-lod'), mesh('outbuilding'), mesh('smoking-farmhouse')]) {
    const paint = batch.material as MeshStandardMaterial;
    const textures = [paint.map, paint.normalMap, paint.roughnessMap];
    expect(textures.every(texture => texture instanceof Texture), batch.name).toBe(true);
    expect(new Set(textures).size).toBe(3);
    expect(batch.geometry.hasAttribute('uv')).toBe(true);
    expect(paint.transparent).toBe(false);
  }
  expect(distant.geometry.index!.count).toBeLessThan(houses.geometry.index!.count);
  expect(distant.instanceMatrix.array.slice(0, houses.count * 16)).toEqual(houses.instanceMatrix.array);
  const matrix = new Matrix4();
  const positions = (batch: InstancedMesh) => Array.from({ length: batch.count }, (_, i) => {
    batch.getMatrixAt(i, matrix);
    return new Vector3().setFromMatrixPosition(matrix);
  });
  const villageSites = (batch: InstancedMesh) => positions(batch).filter(
    ({ x, z }) => Math.abs(x + 380) < 200 && Math.abs(z + 1350) < 100);
  const terrain = group.getObjectByName('segunda_banks_and_rail') as Mesh;
  const ground = terrain.geometry.getAttribute('position');
  expect(terrain.geometry.index).toBeNull();
  const yard = new Mesh(new BufferGeometry().setAttribute('position', ground), terrain.material);
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0));
  const farms = mesh('farmhouse-lod');
  expect(obstacles).toContain(farms);
  expect(mesh('farms').visible).toBe(false);
  expect(farms.count).toBe(20);
  for (const batch of [houses, farms]) {
    const vertices = batch.geometry.getAttribute('position');
    const base = new Map<string, Vector3>();
    for (let i = 0; i < vertices.count; i++) {
      if (vertices.getY(i) !== 0) continue;
      const point = new Vector3().fromBufferAttribute(vertices, i);
      base.set(point.toArray().join(','), point);
    }
    expect(base.size).toBeGreaterThan(0);
    for (let i = 0; i < batch.count; i++) {
      batch.getMatrixAt(i, matrix);
      // Vertical rays can only hit triangles that overlap this footprint in XZ.
      const { min, max } = new Box3().setFromPoints([...base.values()]).applyMatrix4(matrix);
      const indices: number[] = [];
      for (let j = 0; j < ground.count; j += 3) {
        const x = ground.getX(j), x1 = ground.getX(j + 1), x2 = ground.getX(j + 2);
        if (Math.max(x, x1, x2) < min.x || Math.min(x, x1, x2) > max.x) continue;
        const z = ground.getZ(j), z1 = ground.getZ(j + 1), z2 = ground.getZ(j + 2);
        if (Math.max(z, z1, z2) >= min.z && Math.min(z, z1, z2) <= max.z) indices.push(j, j + 1, j + 2);
      }
      yard.geometry.setIndex(indices);
      for (const point of base.values()) {
        ray.ray.origin.copy(point).applyMatrix4(matrix).setY(1);
        expect(ray.intersectObject(yard)[0]?.point.y).toBeCloseTo(0.19);
      }
    }
  }
  const sites = positions(houses);
  const hamlets = positions(distant).slice(houses.count);
  expect(hamlets.every(pos => pos.y === 0)).toBe(true);
  expect(sites.every(pos => Math.abs(pos.y - 0.18) < 0.001)).toBe(true);
  const houseTriangles = (houses.geometry.index!.count * houses.count + distant.geometry.index!.count * hamlets.length) / 3;
  expect(houseTriangles * 2).toBeLessThanOrEqual(42_000);
  const village = villageSites(houses);
  expect(village).toHaveLength(13);
  expect(villageSites(distant)).toEqual(village);
  const mask = createWinterMask();
  bakeWinterShadows(mask, group);
  const { data, width, height } = mask.image;
  for (const [x, z] of [[-380, -1350], [-436, -1326], [-320, -1325]] as const) {
    let darkest = 0;
    for (let j = 0; j < 3; j++) {
      for (let i = 0; i < 3; i++) {
        const u = Math.floor((x + 12) / 3) + width / 2 + i;
        const v = Math.floor((z + 6) / 3) + height / 2 + j;
        darkest = Math.max(darkest, (data as Uint8Array)[v * width + u]!);
      }
    }
    expect(darkest).toBeGreaterThan(220);
  }
  const all = new Frustum();
  all.planes.forEach(plane => plane.constant = 10000);
  const outside = all.clone();
  outside.planes[0]!.constant = -10000;
  updates.forEach(update => update(outside, all, new Vector3(-388, 106, -1835)));
  for (const name of ['church', 'segunda-house', 'segunda-house-lod', 'farmhouse-lod']) {
    const caster = mesh(name);
    expect(caster.count).toBe(0);
    expect(caster.visible && caster.castShadow).toBe(true);
    Reflect.apply(caster.onBeforeShadow, caster, []);
    expect(caster.count).toBeGreaterThan(0);
    Reflect.apply(caster.onAfterShadow, caster, []);
    expect(caster.count).toBe(0);
  }
  const frame = (eye: Vector3) => updates.forEach(update => update(all, all, eye));
  frame(new Vector3(0, 1000, 0));
  const poplars = mesh('poplar');
  expect(poplars.count).toBe(476 + 6 * 7);
  const flanks = new Set<number>();
  const villageBanks = new Set<number>();
  const trunk = new Matrix4();
  for (let i = 0; i < poplars.count; i++) {
    poplars.getMatrixAt(i, trunk);
    const { x, y, z } = new Vector3().setFromMatrixPosition(trunk);
    if (Math.abs(x - 56) < 6 && Math.abs(z + 7) < 16 && trunk.elements[5] > 1.5) flanks.add(1);
    if (Math.abs(x + 275) < 13 && Math.abs(z - 246) < 5 && trunk.elements[5] > 1.5) flanks.add(-1);
    if (z < -1440 || z > -1350 || x < -570 || x > -185) continue;
    expect(y).toBeCloseTo(-0.09);
    villageBanks.add(Math.sign(x + 380));
  }
  expect(flanks).toEqual(new Set([-1, 1]));
  expect(villageBanks).toEqual(new Set([-1, 1]));
  expect(mesh('poplar').castShadow).toBe(true);
  expect(mesh('props').castShadow).toBe(true);
  updates.forEach(update => update(all, null, new Vector3(525, 80, -638)));
  expect(mesh('poplar').castShadow).toBe(false);
  expect(mesh('props').castShadow).toBe(false);
  frame(new Vector3(0, 1000, 0));
  expect(mesh('poplar').receiveShadow).toBe(true);
  expect(mesh('outbuilding').count).toBe(38);
  expect(mesh('outbuilding').castShadow).toBe(true);
  expect(mesh('smoking-farmhouse').count).toBe(1);
  mesh('smoking-farmhouse').getMatrixAt(0, matrix);
  expect(new Vector3(-6.3, 10, 0).applyMatrix4(matrix).toArray()).toEqual([-484.3, 10, 370]);
  expect(mesh('farmhouse-lod').count).toBe(20);
  expect(houses.count).toBe(village.length);
  for (const [x, z] of [[-694, -390], [-286, -929], [331, -319], [3315, -387], [3600, -68], [3952, -452]] as const) {
    const nearby = (batch: InstancedMesh) => {
      let count = 0;
      for (let i = 0; i < batch.count; i++) {
        batch.getMatrixAt(i, matrix);
        if (Math.abs(matrix.elements[12] - x) < 44 && Math.abs(matrix.elements[14] - z) < 32) count++;
      }
      return count;
    };
    expect(nearby(mesh('segunda-house-lod'))).toBe(2);
    expect(nearby(poplars)).toBeGreaterThanOrEqual(7);
  }
  for (const z of [-4000, -2038, -1931.52, -1929.62, -1927.71, -1835, -1779, -1629, -1519, -1350, -2038]) {
    frame(new Vector3(-380, 52, z));
    expect(houses.visible).toBe(true);
    expect(villageSites(houses)).toEqual(village);
    expect(villageSites(distant)).toHaveLength(0);
    expect(houses.count + distant.count).toBe(houseCount);
    expect(mesh('farmhouse-lod').count).toBe(20);
  }
  for (const [x, z] of [[485, -654], [460, -642], [555, -651], [585, -663], [-302, 243],
    [segundaCanalX(-690) - 36, -690]] as const) {
    const site = new Vector3(x, 0.18, z);
    expect(sites.some(pos => pos.distanceTo(site) < 0.001)).toBe(true);
    for (const distance of [301, 300, 299, 300, 301]) {
      frame(site.clone().add(new Vector3(0, distance, 0)));
      const near = positions(houses);
      const far = positions(distant);
      expect(near.some(pos => pos.distanceTo(site) < 0.001)).toBe(distance < 300);
      expect(far.some(pos => pos.distanceTo(site) < 0.001)).toBe(distance >= 300);
      expect(far.slice(-44)).toEqual(hamlets);
      expect(villageSites(houses)).toEqual(village);
      expect(near.length + far.length).toBe(houseCount);
    }
  }
  const farm = new Vector3(-553, 0.18, -470);
  for (const distance of [301, 299]) {
    frame(farm.clone().add(new Vector3(distance, 0, 0)));
    const batch = mesh('farmhouse-lod');
    expect(positions(batch).some(pos => pos.distanceTo(farm) < 0.01)).toBe(true);
  }
  const church = mesh('church');
  expect(obstacles).toContain(church);
  expect(church.castShadow).toBe(true);
  expect(church.frustumCulled).toBe(true);
  const material = church.material as MeshStandardMaterial;
  expect(material.transparent).toBe(false);
  expect(material.color.r).toBeCloseTo(0.81);
  expect(material.roughness).toBeGreaterThanOrEqual(0.82);
  const maps = [material.map, material.normalMap, material.roughnessMap];
  expect(maps.every(map => map instanceof Texture)).toBe(true);
  expect(new Set(maps).size).toBe(3);
  expect(church.geometry.hasAttribute('uv')).toBe(true);
  expect(church.geometry.index!.count / 3).toBe(7860);
  church.geometry.computeBoundingBox();
  const bounds = church.geometry.boundingBox!;
  expect(bounds.min.distanceTo(new Vector3(-4.84, 0, -6.135))).toBeLessThan(0.001);
  expect(bounds.max.distanceTo(new Vector3(4.84, 17.99, 6.135))).toBeLessThan(0.001);
  expect(mesh('towers').visible).toBe(false);
  expect(mesh('church-lod')).toBeUndefined();
  expect(church.count).toBe(2);
  const transforms = church.instanceMatrix.array.slice();
  for (const [index, site, scale, yaw] of [
    [0, new Vector3(-380, 0, -1350), 1.8, Math.PI],
    [1, new Vector3(525, 0, -638), 2, 0],
  ] as const) {
    church.getMatrixAt(index, matrix);
    const expected = new Matrix4().makeRotationY(yaw).scale(new Vector3().setScalar(scale)).setPosition(site);
    expected.elements.forEach((value, i) => expect(matrix.elements[i]).toBeCloseTo(value, 5));
    for (const distance of [301, 300, 299]) {
      frame(site.clone().setY(distance));
      expect(church.count).toBe(2);
      expect(church.instanceMatrix.array).toEqual(transforms);
    }
  }
  frame(new Vector3(525, 80, -638));
  expect(houses.count).toBeGreaterThan(village.length);
  expect(houses.count + distant.count).toBe(houseCount);

  const nearEntry = manifest.assets['segunda-house']!;
  delete manifest.assets['segunda-house'];
  ready.mockClear();
  const farOnly = createSegundaLandscape(loader, ready);
  await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce());
  const villageProxy = farOnly.getObjectByName('winter_village')!;
  expect(ready.mock.calls[0]![1]).toContain(villageProxy);
  expect(villageProxy.visible).toBe(false);
  expect(farOnly.getObjectByName('winter_hamlet')!.visible).toBe(false);
  expect((farOnly.getObjectByName('winter_segunda-house-lod') as InstancedMesh).count).toBe(houseCount);
  manifest.assets['segunda-house'] = nearEntry;
  delete manifest.assets['seconda-church'];
  delete manifest.assets['segunda-house-lod'];
  delete manifest.assets['winter-poplar'];
  delete manifest.assets['winter-farmhouse-lod'];
  ready.mockClear();
  const partial = createSegundaLandscape(loader, ready);
  await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce());
  const churchProxy = partial.getObjectByName('winter_towers')!;
  expect(partial.getObjectByName('scenery_tower')).toMatchObject({ count: 3, visible: true });
  const farmProxy = partial.getObjectByName('winter_farms')!;
  expect(farmProxy.visible).toBe(true);
  expect(ready.mock.calls[0]![1]).toContain(farmProxy);
  expect(churchProxy.visible).toBe(true);
  expect(ready.mock.calls[0]![1]).toContain(churchProxy);
  expect(partial.getObjectByName('winter_branches')!.visible).toBe(true);
  expect(partial.getObjectByName('winter_hamlet')!.visible).toBe(true);
  expect(partial.getObjectByName('winter_village')!.visible).toBe(false);
  expect(partial.getObjectByName('winter_segunda-house')!.visible).toBe(true);
  loader.dispose();
});
