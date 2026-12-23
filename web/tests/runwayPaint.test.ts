import { DataTexture, LinearMipmapLinearFilter, Mesh, MeshStandardMaterial } from 'three';
import { expect, it, vi } from 'vitest';
import { AssetLoader } from '../src/render/assetLoader.ts';
import { createRunwayGroup } from '../src/world/runway.ts';
import { createPisa } from '../src/world/segundaPisa.ts';
import { createSuffolkWorld } from '../src/world/suffolkWorld.ts';

it('filters runway lines on depth-tested pavement and keeps gaps between dashes', () => {
  const loader = new AssetLoader();
  vi.spyOn(loader, 'loadInstancedAsset').mockResolvedValue(null);
  const piave = createRunwayGroup();
  expect(piave.children).toHaveLength(2);
  const pisa = createPisa(loader);
  const suffolk = createSuffolkWorld().runwayMesh;
  for (const [mesh, width, length, edge, dash, gap, key, inset] of [
    [piave.children[0], 32, 800, 14.9, 32, 42, 4.8, 14],
    [pisa.getObjectByName('pisa_pavement'), 36, 800, 17.3, 40, 55, 2.7, 12],
    [suffolk, 40, 980, 18.1, 70, 92, 4.8, 20],
  ] as const) {
    const material = (mesh as Mesh).material as MeshStandardMaterial;
    expect(material.depthTest && material.depthWrite).toBe(true);
    expect(material.map).toBeInstanceOf(DataTexture);
    const mask = material.map as DataTexture;
    expect(mask.generateMipmaps).toBe(true);
    expect(mask.minFilter).toBe(LinearMipmapLinearFilter);
    expect(mask.anisotropy).toBeGreaterThan(1);
    const { data, width: cols, height: rows } = mask.image;
    const paint = (x: number, distance: number) =>
      (data as Uint8Array)[Math.floor((1 - distance / length) * rows) * cols + Math.floor((0.5 + x / width) * cols)];
    expect(paint(0, dash)).toBe(255);
    expect(paint(0, gap)).toBe(0);
    for (const side of [-1, 1]) {
      expect(paint(side * edge, length / 2)).toBe(255);
      expect(paint(side * key, inset)).toBe(255);
      expect(paint(side * key, length - inset)).toBe(255);
    }
  }
});
