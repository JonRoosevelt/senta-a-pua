import { readFileSync } from 'node:fs';
import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { expect, it, vi } from 'vitest';
import { sceneryYard, structureViews } from '../src/debug/sceneryYard.ts';
import { AssetLoader } from '../src/render/assetLoader.ts';
import { winterFlock } from '../src/world/flock.ts';
import { SceneryGroup } from '../src/world/sceneryKit.ts';
import { brazilLandscape } from '../src/world/segundaBrazil.ts';
import { createPisa } from '../src/world/segundaPisa.ts';

function mesh(root: T.Object3D, name: string) {
  return root.getObjectByName(name) as T.InstancedMesh<T.BufferGeometry, T.MeshStandardMaterial>;
}

function sites(row: T.InstancedMesh) {
  const matrix = new T.Matrix4();
  return Array.from({ length: row.count }, (_, i) => {
    row.getMatrixAt(i, matrix);
    return [matrix.elements[12], matrix.elements[14]];
  });
}

function material() {
  const paint = new T.MeshStandardMaterial({ map: new T.Texture(), normalMap: new T.Texture(), roughnessMap: new T.Texture() });
  return new T.Mesh(new T.BoxGeometry(), paint);
}

it('keeps Pisa staggered and swaps only complete farm maps, once per landscape', () => {
  const owner = new SceneryGroup();
  const loader = new AssetLoader();
  vi.spyOn(loader, 'loadInstancedAsset').mockResolvedValue(null);
  const pisa = createPisa(loader, [], owner);
  const source = material();
  const matte = source.material.roughnessMap;
  source.material.roughnessMap = null;
  owner.supply(source);
  const fallback = mesh(pisa, 'pisa_village');
  expect(fallback.visible).toBe(true);
  expect(fallback.count).toBe(14);
  expect(mesh(pisa, 'scenery_block')).toBeUndefined();
  source.material.roughnessMap = matte;
  owner.supply(source);
  owner.supply(material());
  expect(fallback.visible).toBe(false);
  expect(mesh(pisa, 'pisa_landmarks').visible).toBe(true);
  expect(mesh(pisa, 'pisa_tower_fallback').visible).toBe(true);
  const blocks = mesh(pisa, 'scenery_block');
  const tower = mesh(pisa, 'scenery_landmark');
  expect(pisa.getObjectsByProperty('name', blocks.name)).toHaveLength(1);
  expect(sites(blocks)).toEqual([[225, -418], [244, -375], [263, -398], [282, -391], [301, -413], [320, -418]]);
  expect(sites(tower)).toEqual([[258, -448]]);
  expect(tower.geometry.boundingBox!.max.y).toBe(26);
  expect(blocks.geometry.boundingBox!.getSize(new T.Vector3()).toArray()).toEqual([16, 7, 11]);
  expect(tower.material).toBe(blocks.material);
  expect(blocks.material.vertexColors).toBe(true);
  expect(source.material.vertexColors).toBe(false);
  for (const key of ['map', 'normalMap', 'roughnessMap'] as const) expect(blocks.material[key]).toBe(source.material[key]);
  expect(blocks.material.customProgramCacheKey()).toContain('december-horizon');
  owner.dispose();
  expect(blocks.parent).toBeNull();
  loader.dispose();
});

it('cancels the old memory, swaps nine tiles together and reuses the shed buffers on replay', () => {
  const owner = new SceneryGroup(), scene = new T.Scene();
  const first = brazilLandscape(scene, 14, owner);
  const old = scene.getObjectByName('brazil_creek_bridge')!.parent!;
  first.dispose();
  const second = brazilLandscape(scene, 14, owner);
  const land = scene.getObjectByName('brazil_creek_bridge')!.parent as T.Mesh;
  expect(land.geometry.drawRange.count).toBe(Infinity);
  const source = material();
  owner.supply(source);
  expect(old.getObjectByName('scenery_shed')).toBeUndefined();
  expect(land.geometry.drawRange.count).toBe(land.geometry.attributes.position!.count - 3 * 13 * 3);
  const rows = scene.getObjectsByProperty('name', 'scenery_shed') as T.InstancedMesh[];
  expect(rows).toHaveLength(9);
  const row = mesh(scene, 'scenery_shed');
  expect(row.material.map).toBe(source.material.map);
  expect(row.material.customProgramCacheKey()).not.toContain('december-horizon');
  const camera = new T.Camera();
  let previous = new Set<string>();
  for (const [x, z, overlap] of [[0, 0, 0], [1345, 0, 6], [1345, 1345, 6], [0, 0, 4]] as const) {
    camera.position.set(x, 0, z);
    second.move(camera);
    const cells = new Set(rows.map(r => r.parent!.position.toArray().join()));
    expect(cells.size).toBe(9);
    expect([...cells].filter(cell => previous.has(cell))).toHaveLength(overlap);
    previous = cells;
  }
  for (const r of rows) {
    expect(r.geometry).toBe(row.geometry);
    expect(r.material).toBe(row.material);
    expect(r.getWorldScale(new T.Vector3()).toArray()).toEqual([14, 14, 14]);
    expect(sites(r)).toEqual([[13, -77.5], [16, -77.5], [19, -77.5]]);
  }
  const disposed = vi.fn();
  rows.forEach(r => r.addEventListener('dispose', disposed));
  const release = vi.spyOn(row.geometry, 'dispose');
  const map = vi.spyOn(source.material.map!, 'dispose');
  second.dispose();
  expect(disposed).toHaveBeenCalledTimes(9);
  expect(release).not.toHaveBeenCalled();
  const third = brazilLandscape(scene, 14, owner);
  expect(mesh(scene, 'scenery_shed').geometry).toBe(row.geometry);
  third.dispose();
  owner.dispose();
  expect(release).toHaveBeenCalledOnce();
  expect(map).not.toHaveBeenCalled();
});

it('keeps the span through both wing extrema, staggers the beat and resets the orbit', () => {
  const { mesh, fly } = winterFlock();
  const positions = mesh.geometry.getAttribute('position');
  const start = positions.array.slice();
  for (const [i, x] of [0, -4, 5, -9].entries()) {
    const tips = Array.from({ length: positions.count }, (_, j) => j).filter(j =>
      Math.abs(Math.abs(positions.getX(j) - x) - 1.4) < 0.00001 && Math.abs(positions.getZ(j) + 3.8 * i + 0.4) < 0.00001);
    expect(tips).toHaveLength(2);
    for (const phase of [0, Math.PI / 2, Math.PI * 1.5]) {
      const t = (phase + 2 * Math.PI - i * 1.7) / 17;
      fly(t);
      expect(Math.abs(positions.getX(tips[0]!) - positions.getX(tips[1]!))).toBeCloseTo(2.8);
      for (const j of tips) expect(positions.getY(j)).toBeCloseTo(0.5 * Math.sin(i + t * 2) + 0.83 * Math.sin(phase));
      expect(mesh.rotation.y).toBeCloseTo(Math.atan2(-30 * Math.sin(t * 0.21), 74 * Math.cos(t * 0.21)));
    }
  }
  fly(0);
  expect(positions.array).toEqual(start);
});

it('frames the loaded court, both towers, Pisa, Brazil and a moving flock in Gym', async () => {
  const loader = new AssetLoader();
  const manifest = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8'));
  const parser = new GLTFLoader().register(() => ({ name: 'stub', async loadTexture() { return new T.Texture(); } }));
  vi.spyOn(loader, 'loadManifest').mockResolvedValue(manifest);
  const models = new Map<string, Promise<T.Group>>();
  for (const id of ['winter-outbuilding', 'winter-farmhouse-lod', 'winter-poplar', 'seconda-church']) {
    const bytes = new Uint8Array(readFileSync('public/' + manifest.assets[id].url));
    models.set(id, parser.parseAsync(bytes.buffer, '').then(model => model.scene));
  }
  Object.assign(loader, { templateCache: models });
  const sample = sceneryYard(-350, loader);
  const { yard } = sample;
  expect(mesh(yard, 'court_walls').visible).toBe(true);
  await vi.waitFor(() => expect(mesh(yard, 'winter_church')).toBeDefined());
  expect(mesh(yard, 'winter_outbuilding').count).toBe(2);
  expect(mesh(yard, 'winter_farmhouse-lod').count).toBe(1);
  expect(mesh(yard, 'winter_poplar').count).toBe(5);
  expect(mesh(yard, 'court_walls').visible).toBe(false);
  expect(mesh(yard, 'flat_tower').visible).toBe(false);
  expect(mesh(yard, 'pisa_village').visible).toBe(false);
  const camera = new T.PerspectiveCamera(51, 16 / 9, 0.2, 2400);
  for (const [view, [x, y, z, dx, dy, dz]] of Object.entries(structureViews)) {
    if (view === 'Houses') continue;
    sample.update(view, 0);
    yard.updateMatrixWorld();
    camera.position.set(-350 + x + dx, y + dy, z + dz);
    camera.lookAt(-350 + x, y, z);
    camera.updateMatrixWorld();
    const seen: string[] = [];
    yard.traverseVisible(node => {
      if (!(node instanceof T.Mesh)) return;
      seen.push(node.name);
      const points = node.geometry.getAttribute('position');
      const matrix = new T.Matrix4(), p = new T.Vector3();
      let edge = 0;
      for (let i = 0; i < (node instanceof T.InstancedMesh ? node.count : 1); i++) {
        if (node instanceof T.InstancedMesh) node.getMatrixAt(i, matrix);
        for (let j = 0; j < points.count; j++) {
          p.fromBufferAttribute(points, j).applyMatrix4(matrix).applyMatrix4(node.matrixWorld).project(camera);
          edge = Math.max(edge, Math.abs(p.x), Math.abs(p.y));
        }
      }
      expect(edge, view + ' ' + node.name).toBeLessThan(1);
    });
    expect(seen.length).toBeGreaterThan(0);
  }
  const flock = mesh(yard, 'winter_geese');
  const start = flock.geometry.attributes.position!.array.slice();
  sample.update('Geese', 0.1);
  expect(flock.geometry.attributes.position!.array).not.toEqual(start);
  sample.update('Geese', 0);
  expect(flock.geometry.attributes.position!.array).toEqual(start);
  const release = vi.spyOn(flock.geometry, 'dispose');
  sample.dispose();
  expect(release).toHaveBeenCalledOnce();
  loader.dispose();
});
