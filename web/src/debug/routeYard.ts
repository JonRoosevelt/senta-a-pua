import * as T from 'three';
import type { AssetLoader, InstancedAssetTransform } from '../render/assetLoader.ts';
import { applyValleyMist } from '../world/valleyMist.ts';
import { applyGroundDetail } from '../world/groundDetail.ts';
import { piaveBallast, piaveRailHeads } from '../world/railway.ts';
import { railPost, routeBatch, routeMaterial, sleeper, sluice, westernSignal } from '../world/routeProps.ts';
import { addWinterHouse, batch, keeper, segundaTrack } from '../world/segundaLandscape.ts';
import { shadeDecemberAsset } from '../world/segundaHorizon.ts';

export const railViews = {
  Stock: [0, 9, 0, 0, 31, 53.94],
  'Piave track': [-30, 2.3, -110, 12, 8, 20],
  'Bend pair': [0, 3.7, -110, 12, 8, 21],
  Signal: [32, 5, -110, 4, 2, 14],
  'Sluice and keeper': [-15, 5, -215, 30, 19, 42],
  Wheel: [8, 6.55, -215, 8, 0.5, 2],
} as const;

export function railView(view: string) {
  return railViews[view as keyof typeof railViews] ?? railViews.Stock;
}

export function routeYard(x: number, loader: AssetLoader) {
  const yard = new T.Group();
  yard.position.x = x;
  const paint = routeMaterial();
  const at = (x: number, y: number, z: number) => new T.Matrix4().makeTranslation(x, y, z);
  for (const line of ['piave', 'segunda'] as const) {
    const slim = line === 'piave';
    const track = new T.Group();
    track.name = line + '_sample';
    track.position.set(slim ? -30 : 0, 0, -110);
    track.rotation.y = Math.PI / 2;
    yard.add(track);
    const ties = Array.from({ length: slim ? 6 : 13 }, (_, i) =>
      at(0, slim ? 0.74 : 0.73, (i - (slim ? 2.5 : 6)) * (slim ? 2.5 : 1.2)));
    const sleepers = routeBatch(sleeper(line), ties, slim ? routeMaterial() : paint);
    if (slim) sleepers.material.roughness = 0.94;
    const offsets = slim ? [7.2 + 1.8 * 0.8] : [-7.5, 7.5];
    track.add(sleepers, routeBatch(railPost(line), offsets.map(u => at(u, 0, 0)), paint));
    const nodes = [-7.5, 7.5].map(z => ({ x: 0, y: 0.8, z, ux: 1, uz: 0, groundY: 0 }));
    const { positions, colors }: { positions: number[]; colors: number[] } =
      slim ? piaveBallast([nodes], () => 0) : { positions: [], colors: [] };
    if (slim) {
      const heads = piaveRailHeads(nodes).mesh;
      heads.frustumCulled = true;
      track.add(heads);
    } else {
      const section = (z: number) => (u: number, h: number): [number, number, number] => [u, 0.9 + h, z];
      segundaTrack(section(-7.5), section(7.5), (a, b, c, d, color) => {
        const rgb = new T.Color(color);
        for (const v of [a, b, c, a, c, d]) {
          positions.push(...v);
          colors.push(rgb.r, rgb.g, rgb.b);
        }
      });
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    const bed = new T.Mesh(geometry, new T.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
    applyValleyMist(bed.material);
    applyGroundDetail(bed.material, 'ballast');
    bed.receiveShadow = true;
    track.add(bed);
  }
  yard.add(routeBatch(westernSignal(), [at(32, 0, -110)], paint));
  const lock = new T.Group();
  lock.name = 'keeper_display';
  lock.position.z = -215;
  lock.add(routeBatch(sluice(), [at(0, 0, 0)], paint));
  const court = batch(lock, 'keeper_yard', new T.BoxGeometry());
  court.add(keeper.offset + 1.5, 0.08, 0, 31, 0.16, 32, 0xa58460);
  court.add(keeper.offset, 0.095, 0.5, 20, 0.19, 26, 0x796346);
  court.finish(false);
  const fallback = batch(lock, 'keeper_proxy', new T.BoxGeometry());
  const sites: InstancedAssetTransform[] = [];
  addWinterHouse({ fallback, sites }, 'house01', keeper.offset, 0, keeper.width, keeper.height, keeper.depth,
    keeper.wall, 0x94563e, true);
  void loader.loadInstancedAsset('segunda-house', sites, lock, fallback.finish(), {
    name: 'winter_segunda-house', matteClamp: false, frustumCulled: true, onLoaded: shadeDecemberAsset,
  });
  yard.add(lock);
  return yard;
}
