import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createFlightInput } from '../src/core/input.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { computePropSpinRate, stepPlayerFlight } from '../src/flight/flightModel.ts';
import { createP47Proxy } from '../src/world/p47Proxy.ts';

interface NodeFsSubset {
  readFileSync(path: URL): Uint8Array;
}

interface GlbNode {
  name?: string;
  mesh?: number;
  translation?: [number, number, number];
  rotation?: [number, number, number, number];
  scale?: [number, number, number];
}

interface GlbJsonChunk {
  nodes?: GlbNode[];
  meshes?: Array<{
    name?: string;
    primitives?: Array<{ material?: number }>;
  }>;
  materials?: Array<{
    name?: string;
    emissiveTexture?: unknown;
  }>;
}

function parseGlbJson(bytes: Uint8Array): GlbJsonChunk {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) {
    throw new Error('Invalid GLB magic header');
  }
  const chunkLen = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a) {
    throw new Error('GLB chunk 0 is not JSON');
  }
  return JSON.parse(
    new TextDecoder('utf8').decode(bytes.subarray(20, 20 + chunkLen)),
  ) as GlbJsonChunk;
}

async function loadNodeFs(): Promise<NodeFsSubset> {
  const fsSpec = 'node:fs';
  return (await import(/* @vite-ignore */ fsSpec)) as unknown as NodeFsSubset;
}

describe('Wave 14 aircraft spinning propellers', () => {
  it('verifies shipped p47.glb and bf109.glb expose separate fuselage + propeller nodes with 1 shared matte material and 0 emissive textures', async () => {
    const fsMod = await loadNodeFs();
    const expectedShaftZ: Record<string, number> = {
      p47: 4.38,
      bf109: 3.81,
    };

    for (const key of ['p47', 'bf109'] as const) {
      const url = new URL(`../public/assets/${key}.glb`, import.meta.url);
      const gltf = parseGlbJson(fsMod.readFileSync(url));
      const nodes = gltf.nodes ?? [];
      const materials = gltf.materials ?? [];

      const fuselage = nodes.find((n) => n.name === 'fuselage');
      const propeller = nodes.find((n) => n.name === 'propeller');
      expect(fuselage, `${key} fuselage node`).toBeDefined();
      expect(fuselage?.mesh, `${key} fuselage mesh`).toBeTypeOf('number');
      expect(propeller, `${key} propeller node`).toBeDefined();
      expect(propeller?.mesh, `${key} propeller mesh`).toBeTypeOf('number');

      expect(materials.length, `${key} single shared material`).toBe(1);
      const emissiveCount = materials.filter((m) => m.emissiveTexture !== undefined).length;
      expect(emissiveCount, `${key} zero emissive textures`).toBe(0);

      expect(propeller?.translation, `${key} propeller pivot translation`).toBeDefined();
      expect(propeller!.translation![2]).toBeCloseTo(expectedShaftZ[key]!, 2);
      if (propeller?.rotation) {
        expect(propeller.rotation[0]).toBeCloseTo(0, 4);
        expect(propeller.rotation[1]).toBeCloseTo(0, 4);
        expect(propeller.rotation[2]).toBeCloseTo(0, 4);
        expect(propeller.rotation[3]).toBeCloseTo(1, 4);
      }
      if (propeller?.scale) {
        expect(propeller.scale[0]).toBeCloseTo(1, 4);
        expect(propeller.scale[1]).toBeCloseTo(1, 4);
        expect(propeller.scale[2]).toBeCloseTo(1, 4);
      }
    }
  });

  it('preserves propeller child node name and local pivot across clone(true) for local Z spin', () => {
    const template = createP47Proxy();
    const cloned = template.clone(true);
    const prop = cloned.getObjectByName('propeller');
    expect(prop).toBeInstanceOf(THREE.Object3D);
    const pivotBefore = prop!.position.clone();
    prop!.rotation.z = 1.25;
    cloned.updateMatrixWorld(true);
    expect(prop!.position.distanceTo(pivotBefore)).toBe(0);
    expect(prop!.rotation.z).toBeCloseTo(1.25, 6);
  });

  it('advances propAngle smoothly at idle, scales up strongly with throttle/airspeed, and stops on death', () => {
    const input = createFlightInput();
    const dt = 0.05;

    const idleState = createInitialGameState().player;
    idleState.isOnGround = true;
    idleState.throttle = 0.32;
    idleState.speed = 0;
    idleState.propAngle = 0;
    stepPlayerFlight(idleState, input, dt, { groundY: 0 });
    const idleDelta = idleState.propAngle;
    expect(idleDelta).toBeGreaterThan(0);

    const takeoffState = createInitialGameState().player;
    takeoffState.isOnGround = true;
    takeoffState.throttle = 1.0;
    takeoffState.speed = 25;
    takeoffState.propAngle = 0;
    stepPlayerFlight(takeoffState, input, dt, { groundY: 0 });
    const takeoffDelta = takeoffState.propAngle;
    expect(takeoffDelta).toBeGreaterThan(idleDelta * 3.0);

    const cruiseState = createInitialGameState().player;
    cruiseState.isOnGround = false;
    cruiseState.pos.y = 180;
    cruiseState.throttle = 1.0;
    cruiseState.speed = 65;
    cruiseState.propAngle = 0;
    stepPlayerFlight(cruiseState, input, dt, { groundY: 0 });
    const cruiseDelta = cruiseState.propAngle;
    expect(cruiseDelta).toBeGreaterThan(takeoffDelta);
    expect(cruiseDelta).toBeGreaterThan(idleDelta * 4.0);

    const diveRate = computePropSpinRate(1.0, 82);
    const cruiseRate = computePropSpinRate(1.0, 65);
    const idleRate = computePropSpinRate(0.32, 0);
    expect(diveRate).toBeGreaterThan(cruiseRate);
    expect(diveRate).toBeGreaterThan(idleRate * 4.5);

    const deadState = createInitialGameState().player;
    deadState.isOnGround = false;
    deadState.pos.y = 180;
    deadState.throttle = 1.0;
    deadState.speed = 60;
    deadState.isDead = true;
    deadState.propAngle = 2.5;
    stepPlayerFlight(deadState, input, dt, { groundY: 0 });
    expect(deadState.propAngle).toBe(2.5);
  });
});
