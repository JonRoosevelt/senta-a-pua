import * as T from 'three';
import { plantAutumnTrees, tintAvenue } from '../world/airfieldProps.ts';
import { hillsidePine, kitchenBed, mergeStaticMesh, vinePanel } from '../world/countryside.ts';
import { landscapeBatch, type Species } from '../world/landscape.ts';
import { createFieldBanks, fieldBanks, fieldRowTree, pruneMarchTree } from '../world/prologueWorld.ts';
import { brazilTree } from '../world/segundaBrazil.ts';
import { vergeGrass } from '../world/segundaWinter.ts';
import { barrensPine, hayStook, shadeCoast } from '../world/suffolkWorld.ts';
import { paintVegetation } from '../world/vegetation.ts';

export const farmViews = {
  Winter: [0, 6, 53],
  Seasons: [150, 6, 27],
  Pines: [300, 14, 52],
  Canopy: [450, 4, 33],
  Cover: [600, 1, 13],
  Fields: [750, 5, 33],
  Banks: [900, 2, 28],
  Brazil: [1050, 10, 40],
  Groves: [1200, 5, 31],
} as const;

export function farmView(view: string) {
  return farmViews[view as keyof typeof farmViews] ?? farmViews.Winter;
}

export function farmPlants(scene: T.Scene, x: number, label: (name: string, point: T.Vector3) => HTMLElement) {
  const group = new T.Group();
  scene.add(group);
  const flat = () => 0;
  const { Seasons, Pines, Canopy, Cover, Fields, Banks, Brazil, Groves } = farmViews;
  type Sample = [Species, string, number, number, number, number?];
  function row(samples: Sample[], finish: (mesh: T.InstancedMesh) => void) {
    const tags = samples.map(([, title, dx, z]) => {
      const point = new T.Vector3(x + dx, 1, z);
      return { point, el: label(title + ' …', point) };
    });
    function update(species: string, mesh?: T.InstancedMesh) {
      let instance = 0;
      samples.forEach(([id, title], i) => {
        if (species !== id) return;
        const { point, el } = tags[i]!;
        el.textContent = title + (mesh ? '' : ' · missing');
        if (!mesh) return;
        const m = new T.Matrix4();
        mesh.getMatrixAt(instance++, m);
        mesh.geometry.computeBoundingBox();
        point.y = mesh.geometry.boundingBox!.clone().applyMatrix4(m).max.y + 0.6;
      });
    }
    const batch = landscapeBatch(group, flat, mesh => {
      finish(mesh);
      update(mesh.name.slice('grove-'.length), mesh);
    }, id => update(id));
    for (const [id, , dx, z, scale, width] of samples) batch.plant(id, x + dx, z, scale, 0, width);
    batch.load();
  }
  row([
    ['poplar', 'March', -13, Seasons[0], 1],
    ['broadleaf', 'March forks', 0, Seasons[0], 1],
    ['low-shrub', 'Inland', -8, Cover[0], 1],
    ['dune-grass', 'Ditch', -4, Cover[0], 1.6],
    ['turf-revetment', 'Turf', -12, Banks[0], 1],
  ], mesh => {
    if (mesh.castShadow) pruneMarchTree(mesh);
  });
  row([['poplar', 'Amber', 13, Seasons[0], 1]], mesh => tintAvenue(mesh, () => 0.84));
  row([
    ['coastal-pine-spread', 'Spread', -25, Pines[0], 1],
    ['coastal-pine-upright', 'Upright', -10, Pines[0], 1],
    ['coastal-pine-upright', 'Tall', 7, Pines[0], 2.26],
    ['coastal-canopy', 'Canopy', 0, Canopy[0], 1],
    ['low-shrub', 'Scrub', 0, Cover[0], 1],
    ['dune-grass', 'Dune', 4, Cover[0], 1.6],
    ['dune-grass', 'Clearing', 8, Cover[0], 3, 1.2],
  ], mesh => shadeCoast(mesh, 1, () => -0.08));

  function place(object: T.Object3D, name: string, dx: number, z: number) {
    object.name = name;
    object.position.set(x + dx, 0, z);
    group.add(object);
    label(name, new T.Vector3(x + dx, new T.Box3().setFromObject(object).max.y + 0.6, z));
  }
  const { trunkGeo, trunkMat, crownGeo, crownMat } = barrensPine();
  const pine = new T.Group();
  crownMat.color.setHex(0x416638);
  pine.add(new T.Mesh(trunkGeo, trunkMat), new T.Mesh(crownGeo, crownMat));
  place(pine, 'Barrens', 24, Pines[0]);
  const { sheaf, straw } = hayStook();
  place(new T.Mesh(sheaf, straw), 'Stook', -20, Fields[0]);
  const hillside: T.BufferGeometry[] = [], bed: T.BufferGeometry[] = [], vines: T.BufferGeometry[] = [];
  hillsidePine(hillside, 0, 0, 0, 1, () => 0.4);
  kitchenBed(bed, 0, 0, 0, 0);
  for (const dx of [-2.3, 2.3]) for (const z of [-4, 0, 4]) vinePanel(vines, dx, 0, z, 4, 0, 0x6a6f3b);
  place(mergeStaticMesh(hillside, 'Hillside', false), 'Hillside', -12, Fields[0]);
  place(mergeStaticMesh(bed, 'Bed', false), 'Bed', 20, Fields[0]);
  place(mergeStaticMesh(vines, 'Vines', false), 'Vines', 10, Fields[0]);
  plantAutumnTrees(group, [
    { x: x - 5, z: Fields[0], scale: 0.76, kind: 'cypress' },
    { x: x + 1, z: Fields[0], scale: 0.52, kind: 'fruit' },
    { x: x - 14, z: Groves[0], scale: 0.83, kind: 'oak' },
    { x, z: Groves[0], scale: 0.88, kind: 'poplar' },
  ], () => 0.42, flat);
  label('Cypress', new T.Vector3(x - 5, 11.4, Fields[0]));
  label('Orchard', new T.Vector3(x + 1, 5, Fields[0]));
  label('Piave oak', new T.Vector3(x - 14, 7.5, Groves[0]));
  label('Autumn poplar', new T.Vector3(x, 12, Groves[0]));
  place(fieldRowTree(1), 'Field row', 14, Groves[0]);
  const bank = createFieldBanks([fieldBanks[0]!.slice(10, 15)], flat);
  bank.geometry.center();
  bank.geometry.computeBoundingBox();
  bank.geometry.translate(0, -bank.geometry.boundingBox!.min.y, 0);
  place(bank, 'Bank', 7, Banks[0]);
  const fan = new T.Mesh(vergeGrass(), new T.MeshStandardMaterial({ color: 0xb68a4b, vertexColors: true, side: T.DoubleSide }));
  paintVegetation(fan.material);
  place(fan, 'Verge', 20, Banks[0]);
  place(brazilTree(false), 'Crown', -12, Brazil[0]);
  place(brazilTree(true), 'Palm', 12, Brazil[0]);
}
