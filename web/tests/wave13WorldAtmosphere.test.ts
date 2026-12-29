import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { getSunDirectionTuple, LIGHTING_CONFIG, PALETTE } from '../src/render/palette.ts';
import { createAirfieldStructures, createAutumnFoliage } from '../src/world/airfieldProps.ts';
import { createAtmosphere } from '../src/world/atmosphere.ts';
import { createCountryside } from '../src/world/countryside.ts';
import { createPiaveRiverAndBridge } from '../src/world/piave.ts';
import {
  convoyZAtX,
  createEmptyWorldPropPlacements,
  createGermanScrambleStrip,
  createItalianVillages,
  createWindingRoads,
  getPiaveCenterZ,
  samplePoValleyHeight,
  samplePoValleyVisualY,
} from '../src/world/poValley.ts';
import { applyValleyMist, SHARED_VALLEY_MIST } from '../src/world/valleyMist.ts';
import {
  getCanaleEstWaypoints,
  getRoggiaOvestWaypoints,
  sampleSecondaryWaterCarve,
  sampleTributarySpline,
} from '../src/world/waterways.ts';

describe('Wave 13 atmosphere, grounds, lowland streams & tree proportions', () => {
  it('uses synced 12 Nov 1944 08:30 CET solar angles and tightened Po Valley morning fog', () => {
    expect(LIGHTING_CONFIG.sunElevationDeg).toBe(11.5);
    expect(LIGHTING_CONFIG.sunAzimuthDeg).toBe(130.5);
    expect(LIGHTING_CONFIG.sunIntensity).toBe(3.6);
    expect(LIGHTING_CONFIG.hemiIntensity).toBe(1.15);
    expect(LIGHTING_CONFIG.rimIntensity).toBe(0.8);
    expect(LIGHTING_CONFIG.shadowFrustumHalf).toBe(115);

    const [sx, sy, sz] = getSunDirectionTuple();
    expect(sx).toBeCloseTo(0.745, 2);
    expect(sy).toBeCloseTo(0.199, 2);
    expect(sz).toBeCloseTo(-0.636, 2);

    expect(PALETTE.sunColor).toBe(0xffe0a8);
    expect(PALETTE.ambientSky).toBe(0x7b8fa6);
    expect(PALETTE.horizonFog).toBe(0xe5dbc6);
    expect(PALETTE.valleyMist).toBe(0xece3ce);
    expect(LIGHTING_CONFIG.fogNear).toBe(280);
    expect(LIGHTING_CONFIG.fogFar).toBe(3100);

    const mat = new THREE.MeshStandardMaterial();
    applyValleyMist(mat);
    expect(mat.customProgramCacheKey()).toContain('valley-mist-v15');
    const atmo = createAtmosphere(new THREE.Vector3(sx, sy, sz));
    atmo.registerMistUniform(SHARED_VALLEY_MIST);
    atmo.setEnabled(false);
    expect(SHARED_VALLEY_MIST.value).toBe(0);
    atmo.setEnabled(true);
    expect(SHARED_VALLEY_MIST.value).toBe(1);
    mat.dispose();
  });

  it('routes Roggia Ovest and Canale Est strictly in the lowland plain with sunken water below rims', () => {
    const roggiaWps = getRoggiaOvestWaypoints(getPiaveCenterZ);
    const canaleWps = getCanaleEstWaypoints(getPiaveCenterZ);
    expect(roggiaWps.length).toBe(14);
    expect(canaleWps.length).toBe(12);

    const roggia = sampleTributarySpline(roggiaWps, 6);
    const canale = sampleTributarySpline(canaleWps, 6);
    for (const s of [...roggia, ...canale]) {
      expect(samplePoValleyHeight(s.x, s.z)).toBeLessThanOrEqual(4.0);
    }

    const midRoggia = roggia[Math.floor(roggia.length / 2)]!;
    const midCanale = canale[Math.floor(canale.length / 2)]!;
    expect(sampleSecondaryWaterCarve(midRoggia.x, midRoggia.z, getPiaveCenterZ)).toBeGreaterThanOrEqual(1.5);
    expect(sampleSecondaryWaterCarve(midCanale.x, midCanale.z, getPiaveCenterZ)).toBeGreaterThanOrEqual(1.5);

    const piave = createPiaveRiverAndBridge();
    const ribbon = piave.getObjectByName('piave_river_ribbon') as THREE.Mesh;
    const pos = ribbon.geometry.attributes.position!;
    const rData = ribbon.geometry.attributes.aRiverData!;
    let checkedCreekWater = 0;
    let belowRimCount = 0;
    for (let i = 0; i < pos.count; i += 1) {
      if (rData.getW(i) === 2 && rData.getX(i) > 0.9) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const uncarvedY = samplePoValleyVisualY(x, z, false);
        const carvedY = samplePoValleyVisualY(x, z, true);
        if (uncarvedY > 0.9) {
          checkedCreekWater += 1;
          if (y < uncarvedY - 0.1) belowRimCount += 1;
          expect(y).toBeGreaterThan(carvedY);
        }
      }
    }
    expect(checkedCreekWater).toBeGreaterThan(100);
    expect(belowRimCount / checkedCreekWater).toBeGreaterThan(0.95);
    ribbon.geometry.dispose();
  });

  it('merges organic building yards and crooked viottoli into veneto_road_network with 0 vertices below terrain', () => {
    const placements = createEmptyWorldPropPlacements();
    createItalianVillages(placements);
    createGermanScrambleStrip(placements);
    createAirfieldStructures(undefined, placements);
    createCountryside(placements);

    const baseRoads = createWindingRoads();
    const fullRoads = createWindingRoads(placements);
    const baseCount = baseRoads.geometry.attributes.position!.count;
    const fullPos = fullRoads.geometry.attributes.position!;
    const fullNorm = fullRoads.geometry.attributes.normal!;
    expect(fullPos.count).toBeGreaterThan(baseCount + 3000);
    expect(fullRoads.userData.yardCount as number).toBeGreaterThanOrEqual(35);
    expect(fullRoads.userData.viottoliCount as number).toBeGreaterThanOrEqual(25);

    for (let i = 0; i < fullPos.count; i += 1) {
      const x = fullPos.getX(i);
      const y = fullPos.getY(i);
      const z = fullPos.getZ(i);
      const atConvoy = x > -515 && x < 0 && Math.abs(z - convoyZAtX(x)) < 22;
      const bank = x > -650 && x < -230 && z > (x < -285 ? 1600 : 1750) && z < 2140;
      const clearance = atConvoy ? 0.014 : bank ? 0.079 : 0.15;
      expect(y).toBeGreaterThanOrEqual(samplePoValleyVisualY(x, z, bank) + clearance);
      expect(fullNorm.getY(i)).toBeGreaterThan(0.5);
      const inRunway = Math.abs(x) < 42 && z > -760 && z < 140;
      expect(inRunway).toBe(false);
      expect(Math.abs(z - getPiaveCenterZ(x))).toBeGreaterThan(150);
    }
    baseRoads.geometry.dispose();
    fullRoads.geometry.dispose();
  });

  it('calibrates cypress/poplar/oak/fruit tree heights and stays within draw-call and triangle budgets', () => {
    const placements = createEmptyWorldPropPlacements();
    createItalianVillages(placements);
    createGermanScrambleStrip(placements);
    createAirfieldStructures(undefined, placements);
    const countryside = createCountryside(placements);
    const foliage = createAutumnFoliage(placements);

    const instanced = foliage.children.filter((c) => c instanceof THREE.InstancedMesh) as THREE.InstancedMesh[];
    expect(instanced.length).toBe(3);
    const [trunks, crowns, cypress] = instanced as [
      THREE.InstancedMesh,
      THREE.InstancedMesh,
      THREE.InstancedMesh,
    ];

    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    let maxCypressH = 0;
    let minCypressH = Infinity;
    for (let i = 0; i < cypress.count; i += 1) {
      cypress.getMatrixAt(i, m);
      m.decompose(pos, quat, scl);
      const h = 14.35 * scl.y - 0.3;
      if (h > maxCypressH) maxCypressH = h;
      if (h < minCypressH) minCypressH = h;
    }
    expect(minCypressH).toBeGreaterThanOrEqual(9.0);
    expect(maxCypressH).toBeLessThanOrEqual(12.4);

    const triOf = (g: THREE.BufferGeometry) =>
      g.index ? g.index.count / 3 : g.attributes.position!.count / 3;
    const foliageTris =
      trunks.count * triOf(trunks.geometry) +
      crowns.count * triOf(crowns.geometry) +
      cypress.count * triOf(cypress.geometry);
    const floraMesh = countryside.getObjectByName('countryside_flora_vineyards') as THREE.Mesh;
    const floraTris = triOf(floraMesh.geometry);

    expect(foliageTris + floraTris).toBeLessThan(340000);
  });
});
