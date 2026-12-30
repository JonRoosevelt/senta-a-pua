import * as T from 'three';
import { updateAirfieldFlags } from '../world/airfieldFlags.ts';
import { addPiaveApron, updatePiaveWindsock } from '../world/airfieldProps.ts';
import { batch } from '../world/segundaLandscape.ts';
import { addPisaWindsock } from '../world/segundaPisa.ts';
import { addSuffolkInsignia, addSuffolkRange } from '../world/suffolkWorld.ts';
import { SUFFOLK_LAYOUT } from '../world/theatreHeights.ts';

const rangeZ = -2000;
const board = SUFFOLK_LAYOUT.gunneryTargets[2]!;
const gate = SUFFOLK_LAYOUT.navRings[0]!;
const clearance = SUFFOLK_LAYOUT.clearanceRing;
const disc = SUFFOLK_LAYOUT.bombBullseye;

export const fieldViews = {
  Apron: [37, 3, -641, -28, 16, -24],
  Canvas: [38, 1.7, -651, -6, 1.2, -12],
  Ridge: [53, 1.6, -641, 6, 2.4, 12],
  Small: [44, 1.6, -504, -6, 1.4, 11],
  Bags: [27, 0.4, -631, -8, 3.2, 7],
  Arc: [29, 0.4, -568, 4, 15, 4],
  Stones: [0, 0, -602, -22, 107, 0],
  Piave: [24, 4, -652, 0, 1, -14],
  Brazil: [27, 5.5, -626, 0, 1, 18],
  Pisa: [-37, 5, 252, 0, 1, -16],
  Flags: [-53, 5.5, -300, 17, 1, 13],
  Sign: [-74, 2.8, -375, 9, 0, 0],
  Back: [-74, 2.8, -375, -9, 0, 0],
  Boards: [0, 2, board.z + rangeZ, 0, 10, -108],
  Face: [board.x, board.y, board.z + rangeZ, 0, 0, -10],
  Braces: [board.x, 2, board.z + rangeZ, 9, 0.4, 4],
  Disc: [disc.x, 0, disc.z + rangeZ, 0, 124, -12],
  Hit: [board.x, 1, board.z + rangeZ, 5, 6, -9],
  Impact: [disc.x, 0, disc.z + rangeZ, 0, 40, -34],
  Clearance: [clearance.x, clearance.y, clearance.z + rangeZ, 0, 0, -60],
  Passed: [gate.x, gate.y, gate.z + rangeZ, 0, 0, -60],
  Gate: [gate.x, gate.y, gate.z + rangeZ, 0, 0, -60],
} as const;

export function fieldView(view: string) {
  return fieldViews[view as keyof typeof fieldViews] ?? fieldViews.Apron;
}

export function fieldProps(scene: T.Scene, x: number) {
  const group = new T.Group();
  group.position.x = x;
  const sock = addPiaveApron(group);
  const mast = batch(group, 'pisa_landmarks', new T.BoxGeometry());
  addPisaWindsock(group, mast);
  mast.finish();
  addSuffolkInsignia(group);
  const targets = new T.Group();
  targets.position.z = rangeZ;
  const range = addSuffolkRange(targets);
  group.add(targets);
  scene.add(group);

  let last = '', previous = 0;
  return (time: number, visible: boolean, view: string) => {
    group.visible = visible;
    if (!visible) last = '';
    if (!visible) return;
    updatePiaveWindsock(sock, time);
    updateAirfieldFlags(time);
    if (last !== view || time < previous) {
      range.resetRings();
      range.resetGunneryTargets();
      range.update(5, 0);
      if (view === 'Hit') range.setGunneryTargetDestroyed(board.id);
      if (view === 'Impact') range.triggerBullseyeDust();
      if (view === 'Passed') range.setRingState(gate.id, 'passed');
      if (view === 'Clearance') range.setRingState(clearance.id, 'active');
      last = view;
      previous = time;
    }
    range.update(time - previous, time);
    previous = time;
  };
}
