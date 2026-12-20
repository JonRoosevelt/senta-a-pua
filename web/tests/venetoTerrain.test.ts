import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { TARGETS_CONFIG } from '../src/combat/config.ts';
import { railXAtZ, railYAtZ } from '../src/combat/railPath.ts';
import { WORLD_CONFIG } from '../src/core/config.ts';
import { createAutumnFoliage } from '../src/world/airfieldProps.ts';
import { createCountryside } from '../src/world/countryside.ts';
import { createPiaveRiverAndBridge } from '../src/world/piave.ts';
import {
  createPoValleyTerrain,
  createWindingRoads,
  getPiaveCenterZ,
  samplePoValleyHeight,
  samplePoValleyVisualY,
} from '../src/world/poValley.ts';
import {
  FARM_PONDS,
  getCanaleEstWaypoints,
  getRoggiaOvestWaypoints,
  sampleTributarySpline,
} from '../src/world/waterways.ts';

describe('Wave 10 Veneto terrain relief, clearance & draw-call budgets', () => {
  it('keeps runway, airfield apron, bridge piers, and Piave channel strictly flat', () => {
    for (let x = -200; x <= 200; x += 40) {
      for (let z = -860; z <= 250; z += 110) {
        expect(samplePoValleyHeight(x, z)).toBe(0);
      }
    }

    const bx = WORLD_CONFIG.landmarks.piaveBridgePos.x;
    const bz = WORLD_CONFIG.landmarks.piaveBridgePos.z;
    for (const pierOff of TARGETS_CONFIG.pillarOffsetsZ) {
      expect(samplePoValleyHeight(bx, bz + pierOff)).toBe(0);
    }

    for (let x = -1750; x <= 1750; x += 250) {
      const rz = getPiaveCenterZ(x);
      expect(samplePoValleyHeight(x, rz)).toBe(0);
      expect(samplePoValleyHeight(x, rz - 140)).toBe(0);
      expect(samplePoValleyHeight(x, rz + 140)).toBe(0);
    }

    for (let x = bx - 85; x <= bx + 85; x += 40) {
      for (let z = 1960; z <= 2940; z += 140) {
        expect(samplePoValleyHeight(x, z)).toBe(0);
      }
    }
  });

  it('keeps railway corridor clear of buried tracks and aligned with railPath.ts', () => {
    for (let z = -1350; z <= 3950; z += 50) {
      const rx = railXAtZ(z);
      const ry = railYAtZ(z, rx);
      const ground = samplePoValleyHeight(rx, z);
      expect(ground).toBeLessThan(ry);
      if (z < 1900 || z > 3250) {
        expect(Math.abs(ground - (ry - (z < 1900 ? 0.8 : 1.1)))).toBeLessThan(1.5);
      }
    }
  });

  it('keeps Flak pads, scramble strip pad, and central low-pass corridor unobstructed', () => {
    for (const flak of TARGETS_CONFIG.flakPositions) {
      expect(Math.abs(samplePoValleyHeight(flak.pos.x, flak.pos.z))).toBeLessThan(0.25);
    }

    expect(Math.abs(samplePoValleyHeight(585, 3015))).toBeLessThan(0.25);
    expect(Math.abs(samplePoValleyHeight(560, 2980))).toBeLessThan(0.25);

    for (let x = -260; x <= 360; x += 40) {
      for (let z = 250; z <= 2000; z += 100) {
        expect(samplePoValleyHeight(x, z)).toBeLessThanOrEqual(14);
      }
    }
  });

  it('exhibits pronounced Montello, East Spur, Conegliano, and Southern Fold hill relief', () => {
    let montelloMax = 0;
    for (let x = -1700; x <= -550; x += 100) {
      for (let z = 700; z <= 2100; z += 100) {
        montelloMax = Math.max(montelloMax, samplePoValleyHeight(x, z));
      }
    }
    expect(montelloMax).toBeGreaterThanOrEqual(55);
    expect(montelloMax).toBeLessThanOrEqual(100);

    const eastSouthSpur = samplePoValleyHeight(1150, 820);
    const eastSaddle = samplePoValleyHeight(1150, 1250);
    const eastNorthSpur = samplePoValleyHeight(1220, 1740);
    expect(eastSouthSpur).toBeGreaterThanOrEqual(40);
    expect(eastNorthSpur).toBeGreaterThanOrEqual(40);
    expect(eastSaddle).toBeLessThan(eastSouthSpur - 20);
    expect(eastSaddle).toBeLessThan(eastNorthSpur - 20);

    const coneglianoWest = samplePoValleyHeight(-950, 3650);
    const coneglianoEast = samplePoValleyHeight(920, 3580);
    const coneglianoPass = samplePoValleyHeight(80, 3450);
    expect(coneglianoWest).toBeGreaterThanOrEqual(75);
    expect(coneglianoEast).toBeGreaterThanOrEqual(75);
    expect(coneglianoWest).toBeLessThanOrEqual(125);
    expect(coneglianoPass).toBeLessThan(coneglianoWest - 40);

    let southFoldMax = 0;
    for (let x = 550; x <= 1450; x += 150) {
      for (let z = -1250; z <= -550; z += 150) {
        southFoldMax = Math.max(southFoldMax, samplePoValleyHeight(x, z));
      }
    }
    expect(southFoldMax).toBeGreaterThanOrEqual(10);
    expect(southFoldMax).toBeLessThanOrEqual(28);
  });

  it('matches actual terrain mesh vertices in samplePoValleyVisualY', () => {
    const terrain = createPoValleyTerrain();
    const pos = terrain.geometry.attributes.position!;
    const checkPoints: Array<[number, number]> = [
      [-1200, 1350],
      [1125, 825],
      [-900, 3600],
      [0, -300],
    ];
    for (const [cx, cz] of checkPoints) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < pos.count; i += 1) {
        const d = Math.hypot(pos.getX(i) - cx, pos.getZ(i) - cz);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      const vx = pos.getX(bestIdx);
      const vy = pos.getY(bestIdx);
      const vz = pos.getZ(bestIdx);
      expect(Math.abs(samplePoValleyVisualY(vx, vz, true) - vy)).toBeLessThan(0.01);
    }
    terrain.geometry.dispose();
  });

  it('keeps secondary water clear of bridge piers and merges into the single river mesh (+0 DC)', () => {
    const bx = WORLD_CONFIG.landmarks.piaveBridgePos.x;
    const bz = WORLD_CONFIG.landmarks.piaveBridgePos.z;

    const roggia = sampleTributarySpline(getRoggiaOvestWaypoints(getPiaveCenterZ), 8);
    const canale = sampleTributarySpline(getCanaleEstWaypoints(getPiaveCenterZ), 8);
    for (const s of [...roggia, ...canale]) {
      expect(Math.hypot(s.x - bx, s.z - bz)).toBeGreaterThan(300);
      for (const flak of TARGETS_CONFIG.flakPositions) {
        expect(Math.hypot(s.x - flak.pos.x, s.z - flak.pos.z)).toBeGreaterThan(200);
      }
    }
    for (const pond of FARM_PONDS) {
      expect(Math.hypot(pond.cx - bx, pond.cz - bz)).toBeGreaterThan(450);
    }

    const piaveGroup = createPiaveRiverAndBridge();
    const waterMeshes = piaveGroup.children.filter((c) => c.name === 'piave_river_ribbon');
    expect(waterMeshes.length).toBe(1);
    const ribbon = waterMeshes[0] as THREE.Mesh;
    expect(ribbon.geometry.attributes.position!.count).toBeGreaterThan(10000);
  });

  it('keeps expanded dual-tier road network clear of runway tarmac and open Piave channel (+0 DC)', () => {
    const roads = createWindingRoads();
    expect(roads.geometry.attributes.color).toBeDefined();
    const pos = roads.geometry.attributes.position!;
    expect(pos.count).toBeGreaterThan(1000);

    for (let i = 0; i < pos.count; i += 1) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const inRunway = Math.abs(x) < 42 && z > -760 && z < 140;
      expect(inRunway).toBe(false);
      expect(Math.abs(z - getPiaveCenterZ(x))).toBeGreaterThan(150);
    }
    roads.geometry.dispose();
  });

  it('preserves foliage draw-call budgets (+0 DC) with selective cypress ratio', () => {
    const foliage = createAutumnFoliage();
    const instanced = foliage.children.filter((c) => c instanceof THREE.InstancedMesh);
    expect(instanced.length).toBe(3);

    const trunks = instanced[0] as THREE.InstancedMesh;
    const cypress = instanced[2] as THREE.InstancedMesh;
    expect(cypress.count).toBeGreaterThan(20);
    expect(cypress.count / trunks.count).toBeLessThan(0.28);

    const countryside = createCountryside();
    const countryMeshes = countryside.children.filter((c) => c instanceof THREE.Mesh);
    expect(countryMeshes.length).toBe(3);
  });
});
