import * as T from 'three';
import type { AssetLoader } from '../render/assetLoader.ts';
import { createPrologueWorld } from '../world/prologueWorld.ts';
import { PROLOGUE_LAYOUT, samplePrologueHeight } from '../world/theatreHeights.ts';

const deck = samplePrologueHeight(260, 1280) + 1.15;
const gun = PROLOGUE_LAYOUT.flakPositions[0]!;
const depot = PROLOGUE_LAYOUT.munitionsHangarPos;
const pit = [gun.x, 2, gun.z, 10, 7, 14] as const;
const [west, east] = PROLOGUE_LAYOUT.truckPositions;

export const yardViews = {
  Entry: [0, 2.4, 1692, 0, 6, -45],
  Exit: [0, 2.4, 1692, 0, 6, 45],
  Post: [23, 2.4, 1692, -7, 1, -8],
  Perimeter: [0, 0, 1860, 0, 480, -20],
  Pads: [93, 1, 1871, 0, 14, -38],
  'Truck pair': [east.x - 5, 1.4, east.z, 0, 6, 17],
  'Crossing −Z': [260, deck, 1280, 0, 2, -35],
  'Crossing +Z': [260, deck, 1280, 0, 2, 35],
  'Gun pit': pit, 'Gun wreck': pit,
  'Depot yard': [depot.x, 7, depot.z, 22, 18, -56],
  'Depot blast': [depot.x, 30, depot.z, 86, 62, -158],
  Downhill: [265.5, deck - 0.6, 1288.4, 7, 0.25, 4],
  Shoulders: [260, deck, 1280, 0, 31, -6],
} as const;

export function yardView(view: string) {
  return yardViews[view as keyof typeof yardViews] ?? yardViews.Entry;
}

export function suzzaraYard(scene: T.Scene, x: number, loader: AssetLoader, light: T.DirectionalLight) {
  const yard = createPrologueWorld(loader);
  yard.group.position.x = x;
  scene.add(yard.group);
  const comparison = new T.Group();
  comparison.add(yard.group.getObjectByName(west.id + '_wrecked')!);
  comparison.position.set(east.x - 10 - west.x, 0, east.z - west.z);
  yard.group.add(comparison);

  const projection = new T.Matrix4();
  const view = new T.Frustum();
  scene.onBeforeRender = (renderer, _scene, camera) => {
    if (!yard.group.visible) return;
    view.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const shadows = renderer.shadowMap.enabled && light.castShadow;
    if (shadows) light.shadow.updateMatrices(light);
    for (const update of yard.sceneryBatches) update(view, shadows ? light.shadow.getFrustum() : null);
  };
  let previous = 0;
  return (visible: boolean, preset: string, time: number) => {
    yard.group.visible = visible;
    const blast = visible && preset === 'Depot blast';
    if (yard.isBlastTriggered() && (!blast || time < previous)) yard.resetBlast();
    if (blast && !yard.isBlastTriggered()) yard.triggerMunitionsHangarBlast();
    if (blast) yard.update(Math.max(0, time - previous), time);
    previous = time;
    yard.setTargetDestroyed(gun.id, visible && preset === 'Gun wreck');
    const compare = visible && preset === 'Truck pair';
    if (yard.isTargetDestroyed(west.id) !== compare) yard.setTargetDestroyed(west.id, compare);
  };
}
