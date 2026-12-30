import { readFileSync } from 'node:fs';
import { Mesh, MeshStandardMaterial, Texture } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { expect, vi } from 'vitest';
import { AssetLoader } from '../src/render/assetLoader.ts';

function parseAircraft(url: string) {
  const bytes = readFileSync('public/' + url);
  const loader = new GLTFLoader().register(parser => ({
    name: 'embedded-png',
    async loadTexture(index) {
      const image = parser.json.images[parser.json.textures[index].source];
      const data = new DataView(await parser.loadBufferView(image.bufferView));
      expect(data.getUint32(0)).toBe(0x89504e47);
      const size = image.name === 'Livery' ? 1024 : 512;
      expect([data.getUint32(16), data.getUint32(20)]).toEqual([size, size]);
      return Object.assign(new Texture(), { name: image.name });
    },
  }));
  return loader.parseAsync(new Uint8Array(bytes).buffer, '');
}

export function fighterLoader() {
  const manifest = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8'));
  const loader = new AssetLoader({ mobile: true });
  vi.spyOn(loader, 'loadManifest').mockResolvedValue({ schema: manifest.schema, assets: { bf109: manifest.assets.bf109 } });
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(url => parseAircraft(url));
  return loader;
}

export async function loadTrainer() {
  const { scene } = await parseAircraft('assets/cadet_trainer.glb');
  const body = scene.getObjectByName('fuselage') as Mesh;
  const paint = body.material as MeshStandardMaterial;
  expect([paint.map?.name, paint.normalMap?.name, paint.roughnessMap?.name]).toEqual(['Livery', 'Weave', 'Finish']);
  expect(scene.getObjectByName('gear')).toBeUndefined();
  expect(scene.getObjectByName('propeller_blades')!.parent!.name).toBe('propeller');
  scene.name = 'cadet_trainer';
  return scene;
}
