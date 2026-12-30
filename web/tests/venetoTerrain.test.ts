import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { TARGETS_CONFIG } from '../src/combat/config.ts';
import { railXAtZ, railYAtZ, SOUTH_GRADE_Z } from '../src/combat/railPath.ts';
import { WORLD_CONFIG } from '../src/core/config.ts';
import { createAutumnFoliage } from '../src/world/airfieldProps.ts';
import { createCountryside } from '../src/world/countryside.ts';
import { createPiaveRiverAndBridge } from '../src/world/piave.ts';
import { createEndlessRailway, railSurfaceYAtZ } from '../src/world/railway.ts';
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
      if (z < SOUTH_GRADE_Z || z > 3250) {
        expect(Math.abs(ground - (ry - (z < SOUTH_GRADE_Z ? 0.8 : 1.1)))).toBeLessThan(1.5);
      }
    }
  });

  it('keeps the farm crossing level and eases the bend before the causeway', () => {
    const surface = (z: number) => railSurfaceYAtZ(z, railYAtZ(z, railXAtZ(z)));
    expect(railXAtZ(1736)).toBeCloseTo(-15.577, 3);
    expect(surface(1736)).toBeCloseTo(0.8, 5);
    expect(surface(1867)).toBeCloseTo(7.98, 5);
    expect(railXAtZ(1974)).toBe(80);
    expect(surface(1974)).toBeCloseTo(15.16, 5);
    for (let z = 1760; z <= 1974; z++) {
      const rise = surface(z) - surface(z - 1);
      expect(rise).toBeGreaterThanOrEqual(0);
      expect(rise).toBeLessThan(0.135);
      const turn = railXAtZ(z + 1) - 2 * railXAtZ(z) + railXAtZ(z - 1);
      const slope = (railXAtZ(z + 1) - railXAtZ(z - 1)) / 2;
      expect(Math.abs(turn) / (1 + slope * slope) ** 1.5).toBeLessThan(0.0051);
    }
  });

  it('grades both farm approaches above ballast and below the exposed rail heads', () => {
    const road = createWindingRoads();
    const railway = createEndlessRailway();
    const fill = railway.getObjectByName('railway_embankment')!;
    const rails = railway.getObjectByName('railway_steel_rails')!;
    const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
    for (const lane of [-3, 0, 3]) for (const side of [-1, 1]) {
      let previous = 0.75;
      let steel = 0;
      for (let i = 0; i <= 80; i++) {
        const x = railXAtZ(1736.09 + lane) + side * i * 0.25;
        const z = 1735 + (40 - x) / 51 + lane;
        ray.ray.origin.set(x, 5, z);
        const y = ray.intersectObject(road)[0]!.point.y;
        expect(Math.abs(y - previous)).toBeLessThan(0.04);
        expect(y).toBeGreaterThan(ray.intersectObject(fill)[0]?.point.y ?? 0);
        const head = ray.intersectObject(rails)[0];
        if (head) {
          steel++;
          expect(head.point.y - y).toBeCloseTo(0.05, 3);
        }
        previous = y;
      }
      expect(steel).toBeGreaterThan(0);
      expect(previous).toBeLessThan(0.6);
    }
  });

  it('exposes both rails through the cutting and grades both banks below the track', () => {
    const terrain = createPoValleyTerrain();
    const railway = createEndlessRailway();
    const fill = railway.getObjectByName('railway_embankment') as THREE.Mesh;
    const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
    const height = (mesh: THREE.Mesh, x: number, z: number) => {
      ray.ray.origin.set(x, 100, z);
      return ray.intersectObject(mesh)[0]!.point.y;
    };
    for (let z = 900; z <= 1974; z += 2) {
      const x = railXAtZ(z);
      const y = railSurfaceYAtZ(z, railYAtZ(z, x));
      for (const offset of [-1, 1]) {
        const ground = samplePoValleyVisualY(x + offset, z, true);
        expect(ground, `Track at ${x + offset}, ${z}`).toBeLessThan(y - 0.08);
        if (z % 100 === 0) expect(height(terrain, x + offset, z)).toBeCloseTo(ground, 4);
      }
    }
    const x = WORLD_CONFIG.landmarks.piaveBridgePos.x;
    for (const z of [2100, 2220, 2680, 2800]) {
      for (const sign of [-1, 1]) {
        const shoulder = height(fill, x + 4 * sign, z);
        const slope = height(fill, x + 18 * sign, z);
        expect(slope).toBeGreaterThan(2);
        expect(slope).toBeLessThan(shoulder - 4);
      }
    }
    for (const z of [2282, 2618]) {
      expect(height(fill, x, z)).toBeLessThan(railSurfaceYAtZ(z, railYAtZ(z, x)));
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
    const index = terrain.geometry.index!;
    const face = new THREE.Triangle();
    const normal = new THREE.Vector3();
    let minY = 1;
    for (let i = 0; i < index.count; i += 3) {
      face.setFromAttributeAndIndices(pos, index.getX(i), index.getX(i + 1), index.getX(i + 2));
      minY = Math.min(minY, face.getNormal(normal).y);
    }
    expect(minY).toBeGreaterThan(0.5);
    let maxError = 0;
    for (let i = 0; i < pos.count; i++) {
      const y = samplePoValleyVisualY(pos.getX(i), pos.getZ(i), true);
      maxError = Math.max(maxError, Math.abs(y - pos.getY(i)));
    }
    expect(maxError).toBeLessThan(0.01);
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

  it('shares one extra poplar batch across village roads and the Piave banks', async () => {
    const spec = 'node:fs';
    const fs = await import(/* @vite-ignore */ spec) as { readFileSync(path: URL): Uint8Array };
    const bytes = fs.readFileSync(new URL('../public/assets/wave25/poplar.glb', import.meta.url));
    const asset = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '');
    const load = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(asset);
    vi.stubGlobal('document', { baseURI: 'https://example.test/' });
    let foliage: THREE.Group;
    try {
      foliage = createAutumnFoliage();
      await Promise.resolve();
      expect(load).toHaveBeenCalledExactlyOnceWith('https://example.test/assets/wave25/poplar.glb');
    } finally {
      vi.unstubAllGlobals();
      load.mockRestore();
    }
    const instanced = foliage.children.filter((c) => c instanceof THREE.InstancedMesh);
    expect(instanced.length).toBe(4);
    const poplars = foliage.getObjectByName('grove-poplar') as THREE.InstancedMesh;
    expect(poplars.count).toBe(58);
    expect(poplars.geometry).toBe((asset.scene.children[0] as THREE.Mesh).geometry);
    expect(poplars.geometry.getAttribute('uv').normalized).toBe(true);
    expect(poplars.castShadow).toBe(true);
    expect(poplars.receiveShadow).toBe(true);

    const litter = foliage.getObjectByName('grove-poplar-litter') as THREE.Mesh;
    const grass = foliage.getObjectByName('grove-poplar-grass') as THREE.Mesh;
    expect(grass.geometry.getAttribute('position').count).toBeGreaterThan(0);
    const rim = litter.geometry.getAttribute('position');
    const normals = litter.geometry.getAttribute('normal');
    expect(rim.count).toBeGreaterThan(0);
    for (let i = 0; i < rim.count; i++) {
      expect(normals.getY(i)).toBeGreaterThan(0.5);
      expect(rim.getY(i)).toBeGreaterThan(samplePoValleyVisualY(rim.getX(i), rim.getZ(i), true));
    }
    const trunks = instanced[0] as THREE.InstancedMesh;
    const cypress = instanced[2] as THREE.InstancedMesh;
    expect(cypress.count).toBeGreaterThan(20);
    expect(cypress.count / trunks.count).toBeLessThan(0.28);
    const matrix = new THREE.Matrix4();
    const trees = Array.from({ length: trunks.count }, (_, i) => {
      trunks.getMatrixAt(i, matrix);
      return new THREE.Vector3().setFromMatrixPosition(matrix);
    });
    const avenue = Array.from({ length: poplars.count }, (_, i) => {
      poplars.getMatrixAt(i, matrix);
      const root = new THREE.Vector3().setFromMatrixPosition(matrix);
      const positions = poplars.geometry.getAttribute('position');
      for (let j = 0; j < positions.count; j++) {
        if (positions.getY(j) !== 0) continue;
        const foot = new THREE.Vector3().fromBufferAttribute(positions, j).applyMatrix4(matrix);
        expect(foot.y).toBeLessThan(samplePoValleyVisualY(foot.x, foot.z, true));
      }
      return root;
    });
    expect(avenue.some(p => Math.abs(p.x) < 500 && Math.abs(p.z - getPiaveCenterZ(p.x)) < 225)).toBe(true);
    const villageEntry = ({ x, z }: THREE.Vector3) => x > -225 && x < -195 && z >= 780 && z <= 890;
    expect(avenue.filter(villageEntry).length).toBeGreaterThan(5);
    expect(trees.some(villageEntry)).toBe(false);
    trees.push(...avenue);
    for (const [x0, x1, z0, z1] of [
      [-225, -170, 590, 890], [-215, -185, 990, 1310], [-210, -160, 1800, 2090],
      [295, 470, 2730, 2780], [-330, -150, 2680, 2740],
    ] as const) {
      const row = trees.filter(({ x, z }) => x >= x0 && x <= x1 && z >= z0 && z <= z1);
      expect(row.length, `Village road near ${x0}, ${z0}`).toBeGreaterThan(5);
    }

    for (const side of [-1, 1]) {
      const outer = trees.filter(({ x, z }) => side * x > 1800 && z > 1700 && z < 2250);
      expect(outer.length).toBeGreaterThan(10);
      for (const { x, y, z } of outer) {
        expect(y).toBeCloseTo(samplePoValleyVisualY(x, z, true), 3);
        expect(Math.abs(z - getPiaveCenterZ(x))).toBeGreaterThan(144);
      }
    }

    const countryside = createCountryside();
    const countryMeshes = countryside.children.filter((c) => c instanceof THREE.Mesh);
    expect(countryMeshes.map(mesh => mesh.name)).toEqual(['countryside_flora_vineyards', 'countryside_road_props', 'piave_staff_cars']);
  });
});
