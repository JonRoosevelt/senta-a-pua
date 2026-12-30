import { finishBuild } from '../world/worldBuild.ts';
import * as T from 'three';
import type { AssetLoader, InstancedAssetTransform } from '../render/assetLoader.ts';
import { winterFlock } from '../world/flock.ts';
import { SceneryGroup, shedSites } from '../world/sceneryKit.ts';
import { shedProxies } from '../world/segundaBrazil.ts';
import { shadeDecemberAsset } from '../world/segundaHorizon.ts';
import { addWinterHouse, batch, courtEnclosure, courtWall, hamletTower, poplarBranches } from '../world/segundaLandscape.ts';
import { pisaVillage } from '../world/segundaPisa.ts';

export const structureViews = {
  Houses: [0, 6, 0, 0, 25.5, 44.37],
  'Offset court': [-4, 5, 450, 0, 26, 68],
  'Court plan': [-4, 0, 450, 0, 61, 0.1],
  'Hamlet towers': [0, 17, 450, 15, 6, 56],
  'Tower slot': [-14, 18, 450, -49, 5, 0],
  'Pisa village': [0, 11, 450, 7, 8, 41],
  'Brazil sheds': [0, 10, 450, 0, 26, 116],
  'Geese': [0, 5, 450, 4, 6, 16],
} as const;

export function structureView(view: string) {
  return structureViews[view as keyof typeof structureViews] ?? structureViews.Houses;
}

export function sceneryYard(x: number, loader: AssetLoader) {
  const yard = new SceneryGroup();
  yard.position.set(x, 0, 450);
  const court = new T.Group(), towers = new T.Group(), pisa = new T.Group(), brazil = new T.Group();
  const flock = winterFlock();
  flock.mesh.position.set(2, 5, 5.2);
  yard.add(court, towers, pisa, brazil, flock.mesh);
  const proxy = (parent: T.Group, name: string) => batch(parent, name, new T.BoxGeometry());
  const paving = proxy(court, 'court_yard');
  paving.add(0, 0.07, 0.5, 52, 0.14, 41, 0xb3986d);
  paving.add(-1.5, 0.08, -0.5, 35, 0.16, 7, 0x9a7f57);
  paving.add(-9, 0.085, 2, 4, 0.17, 18, 0xa48960);
  paving.add(-8, 0.095, -9.5, 25, 0.19, 15, 0x796346);
  paving.add(16, 0.095, 1.5, 16, 0.19, 14, 0x796346);
  paving.add(-15, 0.095, 13.5, 18, 0.19, 13, 0x796346);
  paving.finish(false);
  const walls = proxy(court, 'court_walls');
  courtWall(walls.add, 0, 0);
  courtEnclosure(walls.add, 0, 0);
  const tower = proxy(towers, 'flat_tower');
  hamletTower(tower.add, -14, 0);
  const rows = finishBuild(shedProxies().mesh(true));
  brazil.scale.setScalar(14);
  brazil.position.set(-16 * 14, 0, 77.5 * 14);
  brazil.add(rows);
  const fallback = [walls.finish(), tower.finish(), rows];
  pisaVillage(pisa, [[-7, 0]], [10, -5], yard);
  yard.whenReady(() => {
    for (const node of fallback) node.visible = false;
    yard.place(court, 'low', [[0, 0]]);
    yard.place(court, 'enclosure', [[0, 0]]);
    yard.place(towers, 'tower', [[-14, 0]]);
    yard.place(brazil, 'shed', shedSites);
  });

  const requests = new AbortController();
  const owned = new Set<T.BufferGeometry>();
  yard.traverse(node => { if (node instanceof T.Mesh) owned.add(node.geometry); });
  function load(id: string, parent: T.Group, sites: InstancedAssetTransform[], fallback: T.InstancedMesh) {
    owned.add(fallback.geometry);
    void loader.loadInstancedAsset(id, sites, parent, fallback, {
      name: id === 'seconda-church' ? 'winter_church' : id.replace('winter-', 'winter_'),
      signal: requests.signal, matteClamp: false, frustumCulled: true,
      onLoaded(mesh) {
        if (yard.disposed) {
          mesh.removeFromParent();
          mesh.dispose();
          return;
        }
        if (id === 'winter-outbuilding' || id === 'winter-farmhouse-lod') yard.supply(mesh);
        shadeDecemberAsset(mesh);
      },
    });
  }
  const house = { fallback: proxy(court, 'farm_proxy'), sites: [] as InstancedAssetTransform[] };
  const shed = { fallback: proxy(court, 'shed_proxy'), sites: [] as InstancedAssetTransform[] };
  addWinterHouse(house, 'farmhouse', -8, -10, 21, 7, 10, 0xbaa282, 0x94563e, false);
  addWinterHouse(shed, 'shed', 16, 1, 12, 4, 9, 0xb98466, 0x9e694e, false);
  addWinterHouse(shed, 'shed', -15, 13, 14, 4, 8, 0xc3a17a, 0x94563e, false);
  load('winter-farmhouse-lod', court, house.sites, house.fallback.finish());
  load('winter-outbuilding', court, shed.sites, shed.fallback.finish());
  const trees = proxy(court, 'poplar_proxy');
  load('winter-poplar', court, Array.from({ length: 5 }, (_, i) => {
    const z = -20 + 8 * i;
    poplarBranches(trees.add, -32, z, 14);
    return { pos: { x: -32, y: -0.09, z }, rotY: i };
  }), trees.finish());
  const church = proxy(towers, 'church_proxy');
  church.add(14, 15, 0, 8, 30, 8, 0xc69e76);
  load('seconda-church', towers, [{ pos: { x: 14, y: 0, z: 0 }, rotY: 0, scale: 2 }], church.finish());
  return {
    yard,
    update(view: string, time: number) {
      court.visible = view === 'Offset court' || view === 'Court plan';
      towers.visible = view === 'Hamlet towers' || view === 'Tower slot';
      pisa.visible = view === 'Pisa village';
      brazil.visible = view === 'Brazil sheds';
      flock.mesh.visible = view === 'Geese';
      if (flock.mesh.visible) flock.pose(time);
    },
    dispose() {
      if (yard.disposed) return;
      requests.abort();
      yard.removeFromParent();
      yard.dispose();
      yard.traverse(node => {
        if (!(node instanceof T.Mesh)) return;
        if (node instanceof T.InstancedMesh) node.dispose();
        node.material.dispose();
      });
      for (const geometry of owned) geometry.dispose();
    },
  };
}
