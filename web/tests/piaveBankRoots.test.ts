import * as THREE from 'three';
import { expect, it } from 'vitest';
import { createAirfieldStructures, createAutumnFoliage } from '../src/world/airfieldProps.ts';
import { createCountryside } from '../src/world/countryside.ts';
import { createPiaveRiverAndBridge } from '../src/world/piave.ts';
import {
  createEmptyWorldPropPlacements,
  createGermanScrambleStrip,
  createItalianVillages,
  createWindingRoads,
  samplePoValleyVisualY,
} from '../src/world/poValley.ts';

it('lowers measured Piave berm floaters and their crowns while preserving grounded trees', () => {
  const placements = createEmptyWorldPropPlacements();
  createItalianVillages(placements);
  createGermanScrambleStrip(placements);
  createAirfieldStructures(undefined, placements);
  createCountryside(placements);
  const roads = createWindingRoads(placements);
  const ribbon = createPiaveRiverAndBridge().getObjectByName('piave_river_ribbon')!;
  const before = createAutumnFoliage(placements);
  const after = createAutumnFoliage(placements, [roads, ribbon]);
  const [oldTrunks, oldCrowns] = before.children as [THREE.InstancedMesh, THREE.InstancedMesh];
  const [trunks, crowns] = after.children as [THREE.InstancedMesh, THREE.InstancedMesh];
  const oldMatrix = new THREE.Matrix4();
  const matrix = new THREE.Matrix4();
  const findInstance = (mesh: THREE.InstancedMesh, x: number, z: number) => {
    for (let i = 0; i < mesh.count; i += 1) {
      mesh.getMatrixAt(i, matrix);
      if (Math.hypot(matrix.elements[12] - x, matrix.elements[14] - z) < 0.002) return i;
    }
    throw new Error(`Missing tree instance at ${x}, ${z}`);
  };

  trunks.geometry.computeBoundingBox();
  const trunkBase = trunks.geometry.boundingBox!.min.y;
  for (const [x, z, gap] of [
    [247.060, 2662.657, 0.373],
    [5.254, 2616.239, 0.115],
    [25.788, 2625.365, 0.099],
    [208.901, 2288.871, 0.412],
  ] as const) {
    const trunk = findInstance(oldTrunks, x, z);
    oldTrunks.getMatrixAt(trunk, oldMatrix);
    trunks.getMatrixAt(trunk, matrix);
    const carvedY = samplePoValleyVisualY(oldMatrix.elements[12], oldMatrix.elements[14], true);
    expect(oldMatrix.elements[13] + trunkBase * oldMatrix.elements[5] - carvedY).toBeCloseTo(gap, 2);
    expect(matrix.elements[13]).toBeCloseTo(carvedY, 5);
    const drop = oldMatrix.elements[13] - matrix.elements[13];
    oldMatrix.elements[13] = matrix.elements[13];
    expect(matrix.elements).toEqual(oldMatrix.elements);
    const crown = findInstance(oldCrowns, x, z);
    oldCrowns.getMatrixAt(crown, oldMatrix);
    crowns.getMatrixAt(crown, matrix);
    expect(oldMatrix.elements[13] - matrix.elements[13]).toBeCloseTo(drop, 5);
  }

  for (const [x, z] of [[176.420, 2290.291], [34, -656]] as const) {
    const trunk = findInstance(oldTrunks, x, z);
    oldTrunks.getMatrixAt(trunk, oldMatrix);
    trunks.getMatrixAt(trunk, matrix);
    expect(matrix.elements).toEqual(oldMatrix.elements);
  }
});
