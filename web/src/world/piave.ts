import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RAIL_POINTS } from '../combat/railPath.ts';
import { isBridgeDestroyed, type CombatState } from '../combat/targets.ts';
import { WORLD_CONFIG } from '../core/config.ts';
import type { AssetLoader } from '../render/assetLoader.ts';
import { getSunDirectionTuple, LIGHTING_CONFIG, PALETTE } from '../render/palette.ts';
import { DEFAULT_LIVE_TUNING } from '../tuning/tuningSchema.ts';
import { getPiaveCenterZ, samplePoValleyHeight, samplePoValleyVisualY } from './poValley.ts';
import { bridgeEndTilt, createEndlessRailway } from './railway.ts';
import { SHARED_VALLEY_MIST_UNIFORMS } from './valleyMist.ts';
import {
  FARM_PONDS,
  getCanaleEstWaypoints,
  getRoggiaOvestWaypoints,
  sampleTributarySpline,
} from './waterways.ts';

function disposeGroupResources(group: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  group.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      geometries.add(child.geometry);
      if (Array.isArray(child.material)) {
        for (const m of child.material) materials.add(m);
      } else {
        materials.add(child.material);
      }
    }
  });
  for (const g of geometries) g.dispose();
  for (const m of materials) m.dispose();
}

export function createPiaveRiverAndBridge(
  assetLoader?: AssetLoader,
  sunDir?: THREE.Vector3,
  onSpansLoaded?: (mesh: THREE.InstancedMesh, include: (index: number) => boolean) => void,
) {
  const group = new THREE.Group();

  const bridgePos = WORLD_CONFIG.landmarks.piaveBridgePos;
  const fogColorSrgb = new THREE.Color(PALETTE.horizonFog).convertLinearToSRGB();
  const valleyMistSrgb = new THREE.Color(PALETTE.valleyMist).convertLinearToSRGB();
  const [sunX, sunY, sunZ] = getSunDirectionTuple();
  const riverUniforms: RiverWaterUniforms = {
    uTime: { value: 0 },
    uSunDir: {
      value: (sunDir ? sunDir.clone() : new THREE.Vector3(sunX, sunY, sunZ)).normalize(),
    },
    uSkyZenith: { value: new THREE.Color(PALETTE.skyZenith) },
    uSkyHorizon: { value: new THREE.Color(PALETTE.horizonFog) },
    uSunColor: { value: new THREE.Color(PALETTE.sunColor) },
    uFogColor: { value: fogColorSrgb },
    uValleyMistColor: { value: valleyMistSrgb },
    uMistStrength: { value: DEFAULT_LIVE_TUNING.mistStrength },
    uMistCloseBase: SHARED_VALLEY_MIST_UNIFORMS.uMistCloseBase,
    uMistFarRamp: SHARED_VALLEY_MIST_UNIFORMS.uMistFarRamp,
    uMistHeightFalloff: SHARED_VALLEY_MIST_UNIFORMS.uMistHeightFalloff,
    uFogNear: { value: LIGHTING_CONFIG.fogNear },
    uFogFar: { value: LIGHTING_CONFIG.fogFar },
    uBridgeX: { value: bridgePos.x },
    uPierActive: { value: new THREE.Vector3(1, 1, 1) },
    uPierZ: { value: new THREE.Vector3(bridgePos.z - 80, bridgePos.z, bridgePos.z + 80) },
  };
  group.userData.riverUniforms = riverUniforms;

  group.add(createPiaveRiverRibbon(riverUniforms));
  let state = -1;
  let down = false;
  const tipped = new Map<number, THREE.Matrix4>();
  const railway = createEndlessRailway();
  const bridge = createPiaveRailwayBridge(tipped, assetLoader, mesh =>
    onSpansLoaded?.(mesh, index => !down || ((index === 0 || index === 3) && !tipped.has(index))));
  group.add(bridge, railway);

  return Object.assign(group, {
    syncBridge(combat: CombatState) {
      const mask = combat.pillars.reduce((bits, p) => p.destroyed ? bits | (1 << p.index) : bits, 0);
      if (mask === state) return down;
      state = mask;
      down = isBridgeDestroyed(combat);
      tipped.clear();
      for (const index of [0, 3]) {
        const tilt = bridgeEndTilt(bridgePos.z + (index === 0 ? -120 : 120), combat, down);
        if (!tilt) continue;
        tipped.set(index, new THREE.Matrix4().makeTranslation(0, 0, -bridgePos.z)
          .multiply(tilt).multiply(new THREE.Matrix4().makeTranslation(0, 0, bridgePos.z)));
      }
      railway.setBridgeDown(down, combat);
      bridge.setBridgeDown(down);
      for (const pier of combat.pillars) {
        riverUniforms.uPierActive.value.setComponent(pier.index, pier.destroyed ? 0 : 1);
      }
      return down;
    },
  });
}

export function updatePiaveWater(group: THREE.Group, simTimeSec: number): void {
  const uniforms = group.userData.riverUniforms as { uTime?: { value: number } } | undefined;
  if (uniforms?.uTime) {
    uniforms.uTime.value = simTimeSec;
  }
}

interface RiverWaterUniforms {
  uTime: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uSkyZenith: { value: THREE.Color };
  uSkyHorizon: { value: THREE.Color };
  uSunColor: { value: THREE.Color };
  uFogColor: { value: THREE.Color };
  uValleyMistColor: { value: THREE.Color };
  uMistStrength: { value: number };
  uMistCloseBase: { value: number };
  uMistHeightFalloff: { value: number };
  uMistFarRamp: { value: number };
  uFogNear: { value: number };
  uFogFar: { value: number };
  uBridgeX: { value: number };
  uPierActive: { value: THREE.Vector3 };
  uPierZ: { value: THREE.Vector3 };
}

function riverWidthScale(x: number): number {
  const bridgePin = THREE.MathUtils.smoothstep(Math.abs(x - 80), 110, 340);
  const wave =
    Math.sin(x * 0.0021 + 0.7) * 0.16 +
    Math.cos(x * 0.0053 - 1.2) * 0.09 +
    Math.sin(x * 0.0091 + 2.3) * 0.05;
  return 1 + wave * bridgePin;
}

function createPiaveRiverRibbon(riverUniforms: RiverWaterUniforms): THREE.Mesh {
  const lengthSegments = 112;
  const xMin = -3400;
  const xMax = 3400;
  const waterY = 0.28;

  // 9 cross-river stations: outer grassy/gravel bank -> dry Dolomite shingle -> wet shore -> deep alpine channel.
  const crossProfile: ReadonlyArray<{
    offset: number;
    yOffset: number;
    water: number;
    depth: number;
    bankBlend: number;
    pinToTerrain: boolean;
  }> = [
    { offset: -176, yOffset: -0.22, water: 0.0, depth: 0.0, bankBlend: 1.0, pinToTerrain: true },
    { offset: -146, yOffset: 0.56, water: 0.0, depth: 0.0, bankBlend: 0.12, pinToTerrain: false },
    { offset: -116, yOffset: 0.34, water: 0.18, depth: 0.0, bankBlend: 0.0, pinToTerrain: false },
    { offset: -94, yOffset: waterY, water: 1.0, depth: 0.15, bankBlend: 0.0, pinToTerrain: false },
    { offset: 0, yOffset: waterY, water: 1.0, depth: 1.0, bankBlend: 0.0, pinToTerrain: false },
    { offset: 94, yOffset: waterY, water: 1.0, depth: 0.15, bankBlend: 0.0, pinToTerrain: false },
    { offset: 116, yOffset: 0.34, water: 0.18, depth: 0.0, bankBlend: 0.0, pinToTerrain: false },
    { offset: 146, yOffset: 0.56, water: 0.0, depth: 0.0, bankBlend: 0.12, pinToTerrain: false },
    { offset: 176, yOffset: -0.22, water: 0.0, depth: 0.0, bankBlend: 1.0, pinToTerrain: true },
  ];

  const positions: number[] = [];
  const riverData: number[] = [];

  const pushVert = (
    x: number,
    y: number,
    z: number,
    water: number,
    depth: number,
    bankBlend: number,
    island: number,
  ) => {
    positions.push(x, y, z);
    riverData.push(water, depth, bankBlend, island);
  };

  interface StationVert {
    x: number;
    y: number;
    z: number;
    water: number;
    depth: number;
    bankBlend: number;
  }

  const sampleStation = (x: number, idx: number): StationVert => {
    const p = crossProfile[idx]!;
    const wScale = riverWidthScale(x);
    const centerZ = getPiaveCenterZ(x);
    const z = centerZ + p.offset * wScale;
    const y = p.pinToTerrain ? samplePoValleyHeight(x, z) + p.yOffset : p.yOffset;
    return { x, y, z, water: p.water, depth: p.depth, bankBlend: p.bankBlend };
  };

  for (let i = 0; i < lengthSegments; i += 1) {
    const x0 = THREE.MathUtils.lerp(xMin, xMax, i / lengthSegments);
    const x1 = THREE.MathUtils.lerp(xMin, xMax, (i + 1) / lengthSegments);

    for (let c = 0; c < crossProfile.length - 1; c += 1) {
      const a0 = sampleStation(x0, c);
      const b0 = sampleStation(x0, c + 1);
      const a1 = sampleStation(x1, c);
      const b1 = sampleStation(x1, c + 1);

      pushVert(a0.x, a0.y, a0.z, a0.water, a0.depth, a0.bankBlend, 0);
      pushVert(b0.x, b0.y, b0.z, b0.water, b0.depth, b0.bankBlend, 0);
      pushVert(b1.x, b1.y, b1.z, b1.water, b1.depth, b1.bankBlend, 0);

      pushVert(a0.x, a0.y, a0.z, a0.water, a0.depth, a0.bankBlend, 0);
      pushVert(b1.x, b1.y, b1.z, b1.water, b1.depth, b1.bankBlend, 0);
      pushVert(a1.x, a1.y, a1.z, a1.water, a1.depth, a1.bankBlend, 0);
    }
  }

  // Merge 4 braided Dolomite gravel bars/islands right into the river mesh (+0 DC),
  // clear of the bridge piers at x = 80.
  const gravelBars: ReadonlyArray<{
    cx: number;
    zOff: number;
    rx: number;
    rz: number;
    height: number;
  }> = [
    { cx: -510, zOff: -24, rx: 112, rz: 20, height: 0.92 },
    { cx: -195, zOff: 30, rx: 76, rz: 16, height: 0.82 },
    { cx: 345, zOff: -26, rx: 88, rz: 18, height: 0.88 },
    { cx: 810, zOff: 20, rx: 120, rz: 22, height: 0.95 },
  ];

  const barRingSteps = 14;
  for (const bar of gravelBars) {
    const centerZ = getPiaveCenterZ(bar.cx) + bar.zOff;
    const rings = [
      { r: 0.0, y: bar.height, water: 0.0 },
      { r: 0.62, y: waterY + 0.36, water: 0.0 },
      { r: 1.0, y: waterY + 0.02, water: 0.42 },
      { r: 1.24, y: waterY - 0.14, water: 1.0 },
    ];
    const barPt = (ri: number, si: number): { x: number; y: number; z: number; water: number } => {
      const ring = rings[ri]!;
      const a = (si / barRingSteps) * Math.PI * 2;
      const wobble = 1 + Math.sin(a * 3 + bar.cx * 0.02) * 0.14 + Math.cos(a * 5) * 0.07;
      const x = bar.cx + Math.cos(a) * bar.rx * ring.r * wobble;
      const z = getPiaveCenterZ(x) + bar.zOff + Math.sin(a) * bar.rz * ring.r * wobble;
      return { x, y: ring.y, z, water: ring.water };
    };

    const apex = { x: bar.cx, y: bar.height, z: centerZ, water: 0.0 };
    for (let s = 0; s < barRingSteps; s += 1) {
      const p1 = barPt(1, s);
      const p2 = barPt(1, (s + 1) % barRingSteps);
      pushVert(apex.x, apex.y, apex.z, apex.water, 0, 0, 1);
      pushVert(p2.x, p2.y, p2.z, p2.water, 0, 0, 1);
      pushVert(p1.x, p1.y, p1.z, p1.water, 0, 0, 1);

      for (let ri = 1; ri < rings.length - 1; ri += 1) {
        const q00 = barPt(ri, s);
        const q01 = barPt(ri, (s + 1) % barRingSteps);
        const q10 = barPt(ri + 1, s);
        const q11 = barPt(ri + 1, (s + 1) % barRingSteps);
        pushVert(q00.x, q00.y, q00.z, q00.water, 0, 0, 1);
        pushVert(q01.x, q01.y, q01.z, q01.water, 0, 0, 1);
        pushVert(q11.x, q11.y, q11.z, q11.water, 0, 0, 1);

        pushVert(q00.x, q00.y, q00.z, q00.water, 0, 0, 1);
        pushVert(q11.x, q11.y, q11.z, q11.water, 0, 0, 1);
        pushVert(q10.x, q10.y, q10.z, q10.water, 0, 0, 1);
      }
    }
  }

  // Merge Roggia Ovest + Canale Est tributaries directly into piave_river_ribbon (+0 DC, 0 textures).
  const tributaries = [
    sampleTributarySpline(getRoggiaOvestWaypoints(getPiaveCenterZ), 18),
    sampleTributarySpline(getCanaleEstWaypoints(getPiaveCenterZ), 18),
  ];
  const creekProfile: ReadonlyArray<{
    sideFrac: number;
    skirtSide: number;
    water: number;
    depth: number;
    bankBlend: number;
    yBias: number;
    pinSkirt: boolean;
  }> = [
    { sideFrac: -1.0, skirtSide: -1.25, water: 0.0, depth: 0.0, bankBlend: 1.0, yBias: -0.34, pinSkirt: true },
    { sideFrac: -1.02, skirtSide: 0.0, water: 0.16, depth: 0.02, bankBlend: 0.42, yBias: 0.0, pinSkirt: false },
    { sideFrac: -0.62, skirtSide: 0.0, water: 1.0, depth: 0.34, bankBlend: 0.0, yBias: 0.0, pinSkirt: false },
    { sideFrac: 0.0, skirtSide: 0.0, water: 1.0, depth: 0.56, bankBlend: 0.0, yBias: 0.0, pinSkirt: false },
    { sideFrac: 0.62, skirtSide: 0.0, water: 1.0, depth: 0.34, bankBlend: 0.0, yBias: 0.0, pinSkirt: false },
    { sideFrac: 1.02, skirtSide: 0.0, water: 0.16, depth: 0.02, bankBlend: 0.42, yBias: 0.0, pinSkirt: false },
    { sideFrac: 1.0, skirtSide: 1.25, water: 0.0, depth: 0.0, bankBlend: 1.0, yBias: -0.34, pinSkirt: true },
  ];

  for (const samples of tributaries) {
    const sampleCreekVert = (si: number, ci: number): StationVert => {
      const s = samples[si]!;
      const p = creekProfile[ci]!;
      const source = THREE.MathUtils.smoothstep(s.t, 0, 0.06);
      const offset = (p.sideFrac * s.halfWidth + p.skirtSide * s.skirt) * (0.12 + 0.88 * source);
      const vx = s.x + s.nx * offset;
      const vz = s.z + s.nz * offset;
      const carvedTerrainY = samplePoValleyVisualY(vx, vz, true);
      if (p.pinSkirt) {
        return {
          x: vx,
          y: carvedTerrainY + p.yBias,
          z: vz,
          water: p.water,
          depth: p.depth,
          bankBlend: p.bankBlend,
        };
      }
      const rimOff = s.halfWidth + 24;
      const uncarvedRimY = Math.min(
        samplePoValleyVisualY(s.x, s.z, false),
        samplePoValleyVisualY(s.x - s.nx * rimOff, s.z - s.nz * rimOff, false),
        samplePoValleyVisualY(s.x + s.nx * rimOff, s.z + s.nz * rimOff, false),
      );
      const centerCarvedY = samplePoValleyVisualY(s.x, s.z, true);
      const sunkenSurface = Math.max(
        Math.max(carvedTerrainY, centerCarvedY) + 0.14,
        uncarvedRimY - 0.58,
      );
      const confluence = THREE.MathUtils.smoothstep(s.t, 0.8, 1.0);
      const y = THREE.MathUtils.lerp(sunkenSurface, waterY, confluence) + p.yBias;
      return {
        x: vx, y: y - 0.48 * (1 - source), z: vz,
        water: p.water * source, depth: p.depth * source, bankBlend: 1 - (1 - p.bankBlend) * source,
      };
    };

    for (let i = 0; i < samples.length - 1; i += 1) {
      for (let c = 0; c < creekProfile.length - 1; c += 1) {
        const a0 = sampleCreekVert(i, c);
        const b0 = sampleCreekVert(i, c + 1);
        const a1 = sampleCreekVert(i + 1, c);
        const b1 = sampleCreekVert(i + 1, c + 1);

        pushVert(a0.x, a0.y, a0.z, a0.water, a0.depth, a0.bankBlend, 2);
        pushVert(b0.x, b0.y, b0.z, b0.water, b0.depth, b0.bankBlend, 2);
        pushVert(b1.x, b1.y, b1.z, b1.water, b1.depth, b1.bankBlend, 2);

        pushVert(a0.x, a0.y, a0.z, a0.water, a0.depth, a0.bankBlend, 2);
        pushVert(b1.x, b1.y, b1.z, b1.water, b1.depth, b1.bankBlend, 2);
        pushVert(a1.x, a1.y, a1.z, a1.water, a1.depth, a1.bankBlend, 2);
      }
    }
  }

  // Merge 3 rural farm ponds directly into piave_river_ribbon (+0 DC, 0 textures).
  const pondRingSteps = 16;
  const pondRings = [
    { r: 0.0, water: 1.0, depth: 0.48, bankBlend: 0.0, yBias: 0.0, pinSkirt: false },
    { r: 0.62, water: 1.0, depth: 0.36, bankBlend: 0.0, yBias: 0.0, pinSkirt: false },
    { r: 0.92, water: 1.0, depth: 0.16, bankBlend: 0.0, yBias: 0.0, pinSkirt: false },
    { r: 1.08, water: 0.22, depth: 0.0, bankBlend: 0.22, yBias: 0.04, pinSkirt: false },
    { r: 1.34, water: 0.0, depth: 0.0, bankBlend: 1.0, yBias: -0.4, pinSkirt: true },
  ] as const;

  for (const pond of FARM_PONDS) {
    const cos = Math.cos(pond.ry);
    const sin = Math.sin(pond.ry);
    let maxCarvedY = samplePoValleyVisualY(pond.cx, pond.cz, true);
    for (let s = 0; s < pondRingSteps; s += 1) {
      const a = (s / pondRingSteps) * Math.PI * 2;
      const lx = Math.cos(a) * pond.rx * 1.05;
      const lz = Math.sin(a) * pond.rz * 1.05;
      const px = pond.cx + lx * cos - lz * sin;
      const pz = pond.cz + lx * sin + lz * cos;
      const ty = samplePoValleyVisualY(px, pz, true);
      if (ty > maxCarvedY) maxCarvedY = ty;
    }
    const uncarvedPondRim = samplePoValleyVisualY(pond.cx, pond.cz, false);
    const pondWaterY = Math.max(maxCarvedY + 0.14, uncarvedPondRim - 0.58);

    const pondPt = (ri: number, si: number): StationVert => {
      const ring = pondRings[ri]!;
      const a = (si / pondRingSteps) * Math.PI * 2;
      const wobble = 1 + Math.sin(a * 3 + pond.cx * 0.015) * 0.08 + Math.cos(a * 5) * 0.04;
      const lx = Math.cos(a) * pond.rx * ring.r * wobble;
      const lz = Math.sin(a) * pond.rz * ring.r * wobble;
      const x = pond.cx + lx * cos - lz * sin;
      const z = pond.cz + lx * sin + lz * cos;
      const y = ring.pinSkirt
        ? samplePoValleyVisualY(x, z, true) + ring.yBias
        : pondWaterY + ring.yBias;
      return { x, y, z, water: ring.water, depth: ring.depth, bankBlend: ring.bankBlend };
    };

    const centerV = { x: pond.cx, y: pondWaterY, z: pond.cz, water: 1.0, depth: 0.48, bankBlend: 0.0 };
    for (let s = 0; s < pondRingSteps; s += 1) {
      const p1 = pondPt(1, s);
      const p2 = pondPt(1, (s + 1) % pondRingSteps);
      pushVert(centerV.x, centerV.y, centerV.z, centerV.water, centerV.depth, centerV.bankBlend, 3);
      pushVert(p2.x, p2.y, p2.z, p2.water, p2.depth, p2.bankBlend, 3);
      pushVert(p1.x, p1.y, p1.z, p1.water, p1.depth, p1.bankBlend, 3);

      for (let ri = 1; ri < pondRings.length - 1; ri += 1) {
        const q00 = pondPt(ri, s);
        const q01 = pondPt(ri, (s + 1) % pondRingSteps);
        const q10 = pondPt(ri + 1, s);
        const q11 = pondPt(ri + 1, (s + 1) % pondRingSteps);

        pushVert(q00.x, q00.y, q00.z, q00.water, q00.depth, q00.bankBlend, 3);
        pushVert(q01.x, q01.y, q01.z, q01.water, q01.depth, q01.bankBlend, 3);
        pushVert(q11.x, q11.y, q11.z, q11.water, q11.depth, q11.bankBlend, 3);

        pushVert(q00.x, q00.y, q00.z, q00.water, q00.depth, q00.bankBlend, 3);
        pushVert(q11.x, q11.y, q11.z, q11.water, q11.depth, q11.bankBlend, 3);
        pushVert(q10.x, q10.y, q10.z, q10.water, q10.depth, q10.bankBlend, 3);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aRiverData', new THREE.Float32BufferAttribute(riverData, 4));
  geometry.computeVertexNormals();

  const material = new THREE.ShaderMaterial({
    name: 'piave_alpine_river',
    fog: false,
    lights: true,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights), ...riverUniforms },
    vertexShader: /* glsl */ `
      #include <common>
      #include <shadowmap_pars_vertex>

      attribute vec4 aRiverData;
      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying vec4 vRiverData;
      varying float vFogDepth;

      void main() {
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vec4 mv = viewMatrix * worldPosition;
        vWorldPos = worldPosition.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vRiverData = aRiverData;
        vFogDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
        vec3 transformedNormal = normalMatrix * normal;
        #include <shadowmap_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <packing>
      #include <shadowmap_pars_fragment>
      uniform bool receiveShadow;
      #include <shadowmask_pars_fragment>

      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSkyZenith;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform vec3 uValleyMistColor;
      uniform float uMistStrength;
      uniform float uMistCloseBase;
      uniform float uMistHeightFalloff;
      uniform float uMistFarRamp;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform float uBridgeX;
      uniform vec3 uPierZ;
      uniform vec3 uPierActive;

      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying vec4 vRiverData;
      varying float vFogDepth;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.5);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float fbm2(vec2 p) {
        return vnoise(p) * 0.65 + vnoise(p * 2.13 + vec2(11.7, 5.3)) * 0.35;
      }

      float pierWake(vec2 xz, float pierZ, float flowT) {
        float dx = xz.x - uBridgeX;
        float dz = xz.y - pierZ;
        float collar = 1.0 - smoothstep(7.5, 16.0, length(vec2(dx * 0.85, dz)));
        float wakeLen = smoothstep(-6.0, 8.0, dx) * (1.0 - smoothstep(32.0, 125.0, dx));
        float halfSpread = 7.5 + max(0.0, dx) * 0.16;
        float arm = exp(-pow((abs(dz) - halfSpread) / (3.2 + max(0.0, dx) * 0.045), 2.0));
        float tail = exp(-pow(dz / (5.5 + max(0.0, dx) * 0.08), 2.0)) * 0.48;
        float n = fbm2(vec2(xz.x * 0.085 - flowT * 1.9, xz.y * 0.12));
        return clamp((collar * 0.85 + wakeLen * (arm + tail)) * smoothstep(0.32, 0.78, n), 0.0, 1.0);
      }

      void main() {
        vec3 sunDir = normalize(uSunDir);
        vec3 toCam = cameraPosition - vWorldPos;
        float camDist = length(toCam);
        vec3 viewDir = toCam / max(camDist, 0.001);

        float isSecondary = step(1.5, vRiverData.w);
        float isPond = step(2.5, vRiverData.w);
        float flowSpeed = mix(1.0, mix(0.35, 0.18, isPond), isSecondary);

        // Organic shoreline & gravel-bar edge perturbation (strong irregular bank breakup on creeks).
        float edgeScale = mix(0.017, 0.065, isSecondary);
        float edgeAmp = mix(1.0, 0.92, isSecondary);
        float edgeNoise = ((fbm2(vWorldPos.xz * edgeScale) - 0.5) * 0.32 +
                          (vnoise(vWorldPos.xz * 0.085) - 0.5) * 0.16) * edgeAmp;
        float waterEdge = vRiverData.x + edgeNoise * (1.0 - abs(vRiverData.x * 2.0 - 1.0) * 0.55);
        float waterMask = smoothstep(0.32, 0.62, waterEdge);

        // Dual-layer scrolling alpine current waves + capillary wind ripples (distance-attenuated against aliasing).
        float detailFade = 1.0 - smoothstep(450.0, 2600.0, camDist);
        float waveScale = mix(1.0, 1.45, isSecondary);
        vec2 flowA = vWorldPos.xz * vec2(0.036, 0.052) * waveScale + vec2(-uTime * 0.55, uTime * 0.14) * flowSpeed;
        vec2 flowB = vWorldPos.xz * vec2(0.082, 0.095) * waveScale + vec2(-uTime * 1.05, -uTime * 0.26) * flowSpeed;
        vec2 capUV = vWorldPos.xz * 0.21 + vec2(-uTime * 1.45, uTime * 0.62) * flowSpeed;

        float h0 = fbm2(flowA) * 0.62 + vnoise(flowB) * 0.38;
        float hx = fbm2(flowA + vec2(0.09, 0.0)) * 0.62 + vnoise(flowB + vec2(0.14, 0.0)) * 0.38;
        float hz = fbm2(flowA + vec2(0.0, 0.09)) * 0.62 + vnoise(flowB + vec2(0.0, 0.14)) * 0.38;
        float capX = (vnoise(capUV + vec2(0.2, 0.0)) - vnoise(capUV)) * 0.45 * detailFade;
        float capZ = (vnoise(capUV + vec2(0.0, 0.2)) - vnoise(capUV)) * 0.45 * detailFade;

        float bridgeDist = abs(vWorldPos.x - uBridgeX);
        float shelter = (1.0 - isSecondary) * (1.0 - smoothstep(90.0, 420.0, bridgeDist));
        float ripple = mix(0.38 - 0.18 * shelter, 1.0, isSecondary);
        float waveStrength = mix(1.55, mix(1.48, 0.92, isPond), isSecondary);
        vec3 waveN = normalize(vec3(
          ((h0 - hx) * waveStrength + capX) * ripple,
          1.0,
          ((h0 - hz) * waveStrength + capZ) * ripple
        ));

        // Alpine Piave depth gradient vs deep blue-teal secondary streams/ponds (#1F4459 -> #346670).
        float depthNoise = (fbm2(vWorldPos.xz * 0.011) - 0.5) * 0.24 * mix(1.0, 0.45, isSecondary);
        float depth = clamp(vRiverData.y * 0.92 + depthNoise, 0.0, 1.0);
        vec3 deepAlpine = vec3(0.027, 0.093, 0.138);
        vec3 midAlpine = vec3(0.043, 0.126, 0.148);
        vec3 shallowJade = vec3(0.074, 0.171, 0.156);
        vec3 piaveWater = mix(shallowJade, mix(midAlpine, deepAlpine, smoothstep(0.35, 0.95, depth)), smoothstep(0.16, 0.65, depth));
        vec3 secDeep = vec3(0.015, 0.044, 0.056);
        vec3 secShallow = vec3(0.030, 0.068, 0.062);
        vec3 secWater = mix(secShallow, secDeep, smoothstep(0.08, 0.52, depth));
        vec3 waterBase = mix(piaveWater, secWater, isSecondary);
        vec2 facet = vWorldPos.xz * vec2(0.032, 0.085);
        facet.x += facet.y * 0.38;
        float plane = hash21(floor(facet) + step(fract(facet).x, fract(facet).y) * 0.5);
        waterBase *= 0.87 + h0 * 0.12 + plane * 0.16;

        // True Schlick Fresnel sky reflection (warm golden horizon -> alpine morning zenith).
        float NdotV = max(dot(waveN, viewDir), 0.0);
        float fresnel = 0.04 + 0.96 * pow(1.0 - NdotV, 4.0);
        vec3 refl = reflect(-viewDir, waveN);
        float reflH = clamp(refl.y, 0.0, 1.0);
        vec3 skyRefl = mix(uSkyHorizon * 0.95, uSkyZenith, smoothstep(0.0, 0.48, reflH));
        float sunReflGlow = pow(max(dot(refl, sunDir), 0.0), 8.0);
        skyRefl += uSunColor * sunReflGlow * 0.36;

        float fresnelBoost = mix(0.16 - 0.08 * shelter, 0.34, isSecondary);
        vec3 waterCol = mix(waterBase, skyRefl, clamp(fresnel * fresnelBoost, 0.02, 0.34));

        // Dual-lobe animated morning sun specular sparkle path across wave normals.
        vec3 halfVec = normalize(sunDir + viewDir);
        float NdotH = max(dot(waveN, halfVec), 0.0);
        float specBroad = pow(NdotH, 38.0) * 0.46;
        float specSparkle = pow(NdotH, 240.0) * (1.35 + detailFade * 0.75);
        waterCol += uSunColor * (specBroad + specSparkle) * mix(0.07 - 0.04 * shelter, 0.45, isSecondary);

        // Animated whitewater foam: downstream V-wakes strictly on main Piave bridge span + shoreline lapping.
        float bridgeWakeZone = (1.0 - isSecondary) * (1.0 - step(180.0, bridgeDist));
        float wake = max(
          uPierActive.x * pierWake(vWorldPos.xz, uPierZ.x, uTime),
          max(uPierActive.y * pierWake(vWorldPos.xz, uPierZ.y, uTime), uPierActive.z * pierWake(vWorldPos.xz, uPierZ.z, uTime))
        ) * bridgeWakeZone;
        float lapWave = sin(uTime * 2.2 * flowSpeed + vWorldPos.x * 0.04 + edgeNoise * 12.0) * 0.5 + 0.5;
        float shoreFoamBand = smoothstep(0.38, 0.52, waterEdge) * (1.0 - smoothstep(0.54, 0.74, waterEdge));
        float foamTex = fbm2(vWorldPos.xz * 0.14 + vec2(-uTime * 0.7 * flowSpeed, 0.0));
        float shoreFoam = shoreFoamBand * smoothstep(0.38, 0.76, foamTex + lapWave * 0.25) * 0.62;
        shoreFoam *= mix(0.55, mix(0.32, 0.06, isPond), isSecondary);
        float foam = clamp(wake * 0.46 + shoreFoam, 0.0, 0.95);
        vec3 foamCol = vec3(0.84, 0.86, 0.84);
        waterCol = mix(waterCol, foamCol, foam);

        // Dolomite shingle/gravel banks (Piave) vs wet earth -> grassy verge (#6A6459 -> #5B6B46) on creeks/ponds.
        vec2 gravel = vWorldPos.xz * 0.27;
        float pebble = mix(hash21(floor(gravel) + step(fract(gravel).x, fract(gravel).y) * 0.5),
                           vnoise(vWorldPos.xz * 0.048), smoothstep(80.0, 440.0, camDist));
        vec3 wetShingle = vec3(0.288, 0.254, 0.206);
        vec3 wetMudBank = vec3(0.076, 0.061, 0.039);
        vec3 dryGravelA = vec3(0.515, 0.474, 0.405);
        vec3 dryGravelB = vec3(0.410, 0.382, 0.318);
        vec3 grassBank = mix(vec3(0.156, 0.198, 0.068), vec3(0.109, 0.130, 0.044), isSecondary);
        vec3 dryShingle = mix(dryGravelB, dryGravelA, smoothstep(0.25, 0.78, pebble));
        float wetMask = smoothstep(0.14, 0.42, waterEdge);
        vec3 piaveBank = mix(dryShingle, wetShingle, smoothstep(0.08, 0.36, waterEdge));
        vec3 secBank = mix(grassBank * 0.85, wetMudBank, clamp(wetMask + (1.0 - vRiverData.z) * 0.45, 0.0, 1.0));
        vec3 bankAlbedo = mix(piaveBank, secBank, isSecondary);
        bankAlbedo = mix(bankAlbedo, grassBank, smoothstep(0.16, 0.84, vRiverData.z + edgeNoise * 0.35 * isSecondary));

        float NdotL = max(dot(normalize(vNormal), sunDir), 0.0);
        float bankSun = 1.0;
        #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
          vec3 uv = vDirectionalShadowCoord[0].xyz / vDirectionalShadowCoord[0].w;
          vec3 edge = min(uv, 1.0 - uv);
          if (isSecondary == 0.0) bankSun = mix(1.0, getShadowMask(), smoothstep(0.0, 0.12, min(edge.x, min(edge.y, edge.z))));
        #endif
        vec3 pierEdge = max(abs(vWorldPos.z - uPierZ) - 10.25, vec3(bridgeDist - 8.75));
        float contact = dot(uPierActive, 1.0 - smoothstep(0.0, 7.0, pierEdge));
        waterCol *= mix(0.46, 1.0, bankSun) * (1.0 - 0.28 * contact);
        vec3 bankLit = bankAlbedo * (0.48 + NdotL * 0.92 * uSunColor * bankSun);
        float wetSpec = pow(max(dot(normalize(vNormal), halfVec), 0.0), 24.0) * wetMask * mix(0.18, 0.06, isSecondary);
        bankLit += uSunColor * wetSpec * bankSun;

        vec3 finalLinear = mix(bankLit, waterCol, waterMask);
        gl_FragColor = vec4(finalLinear, 1.0);

        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        float vMistRamp = smoothstep(50.0, 220.0, camDist) * uMistCloseBase
                        + smoothstep(320.0, 2200.0, camDist) * uMistFarRamp;
        float vMist = exp(-max(0.0, vWorldPos.y - 14.0) * uMistHeightFalloff)
                    * vMistRamp * uMistStrength;
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uValleyMistColor, clamp(vMist, 0.0, 0.62));
        float fogFactor = smoothstep(uFogNear, uFogFar, vFogDepth);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, fogFactor);
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'piave_river_ribbon';
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  return mesh;
}

function createProxyBridgeSpans(deckY: number, deckWidth: number, spanLength: number) {
  const spansGroup = new THREE.Group();

  const deckGeo = new THREE.BoxGeometry(deckWidth, 1.48, 1);
  const ironMat = new THREE.MeshStandardMaterial({
    color: PALETTE.ironBridge,
    roughness: 0.72,
    metalness: 0.32,
    flatShading: true,
  });
  const deck = new THREE.InstancedMesh(deckGeo, ironMat, 3);
  const gap = RAIL_POINTS.bridgeGapEndZ - RAIL_POINTS.bridgeGapStartZ;
  const end = (spanLength - gap) / 2;
  for (const [i, side] of [-1, 1, 0].entries()) {
    deck.setMatrixAt(i, new THREE.Matrix4().makeScale(1, 1, side ? end : gap)
      .setPosition(0, 14.34, side * (gap + end) / 2));
  }
  const levelDeck = deck.instanceMatrix.array.slice();
  deck.computeBoundingSphere();
  spansGroup.add(deck);

  const beamTransforms: THREE.Matrix4[] = [];
  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  const addBeam = (
    ax: number,
    ay: number,
    az: number,
    bx2: number,
    by2: number,
    bz2: number,
    thickness: number,
  ) => {
    pA.set(ax, ay, az);
    pB.set(bx2, by2, bz2);
    mid.addVectors(pA, pB).multiplyScalar(0.5);
    dir.subVectors(pB, pA);
    const len = dir.length();
    if (len < 0.01) return;
    quat.setFromUnitVectors(up, dir.normalize());
    scale.set(thickness, len, thickness);
    beamTransforms.push(new THREE.Matrix4().compose(mid, quat, scale));
  };

  const bays = 6;
  const spanStarts = [-160, 80, -80, 0];
  let endBeams = 0;
  const halfW = deckWidth * 0.5 - 0.6;
  const maxArchH = 18;

  for (const sStart of spanStarts) {
    if (sStart === -80) endBeams = beamTransforms.length;
    const spanLen = 80;
    const archY = (i: number) => {
      const t = i / bays;
      return deckY + 1 + Math.sin(t * Math.PI) * maxArchH;
    };

    for (const side of [-halfW, halfW]) {
      for (let i = 0; i < bays; i += 1) {
        const z0 = sStart + (i / bays) * spanLen;
        const z1 = sStart + ((i + 1) / bays) * spanLen;
        const y0 = archY(i);
        const y1 = archY(i + 1);

        addBeam(side, y0, z0, side, y1, z1, 1.0);
        if (i > 0) {
          addBeam(side, deckY + 1, z0, side, y0, z0, 0.75);
        }
        addBeam(side, deckY + 1, z0, side, y1, z1, 0.65);
      }
    }

    for (let i = 1; i < bays; i += 1) {
      const z0 = sStart + (i / bays) * spanLen;
      const y0 = archY(i);
      addBeam(-halfW, y0, z0, halfW, y0, z0, 0.75);
    }
  }

  const unitBeam = new THREE.BoxGeometry(1, 1, 1);
  const trussInstanced = new THREE.InstancedMesh(unitBeam, ironMat, beamTransforms.length);
  for (let i = 0; i < beamTransforms.length; i += 1) {
    trussInstanced.setMatrixAt(i, beamTransforms[i]!);
  }
  trussInstanced.instanceMatrix.needsUpdate = true;
  spansGroup.add(trussInstanced);

  trussInstanced.computeBoundingSphere();
  return Object.assign(spansGroup, {
    setBridgeDown(down: boolean, tipped: ReadonlyMap<number, THREE.Matrix4>) {
      const matrix = new THREE.Matrix4();
      for (let i = 0; i < 2; i++) {
        const tilt = tipped.get(i * 3);
        matrix.fromArray(levelDeck, i * 16);
        deck.setMatrixAt(i, tilt ? matrix.premultiply(tilt) : matrix);
        for (let j = i * endBeams / 2; j < (i + 1) * endBeams / 2; j++) {
          matrix.copy(beamTransforms[j]!);
          trussInstanced.setMatrixAt(j, tilt ? matrix.premultiply(tilt) : matrix);
        }
      }
      deck.instanceMatrix.needsUpdate = trussInstanced.instanceMatrix.needsUpdate = true;
      deck.count = down ? 2 : 3;
      trussInstanced.count = down ? endBeams : beamTransforms.length;
    },
  });
}

function createPiaveRailwayBridge(
  tipped: ReadonlyMap<number, THREE.Matrix4>,
  assetLoader?: AssetLoader,
  onSpansLoaded?: (mesh: THREE.InstancedMesh) => void,
) {
  const bridge = new THREE.Group();
  const { x: bx, z: bz } = WORLD_CONFIG.landmarks.piaveBridgePos;
  bridge.position.set(bx, 0, bz);
  const spanLength = 320;
  const deckY = 14;
  const deckWidth = 14;

  // Stout tapered pale-stone piers (#ABA38F) with stepped footing & cap matching concept art,
  // aligned with TARGETS_CONFIG.pillarOffsetsZ so CombatVisuals hides each pier on destruction.
  const pierParts: THREE.BufferGeometry[] = [];
  const footing = new THREE.BoxGeometry(17.5, 2.4, 20.5);
  footing.translate(0, -(deckY + 2) * 0.5 + 1.2, 0);
  pierParts.push(footing.toNonIndexed());
  footing.dispose();
  const shaft = new THREE.CylinderGeometry(8.2, 9.6, 11.8, 4);
  shaft.rotateY(Math.PI / 4);
  shaft.scale(1.12, 1, 1.32);
  shaft.translate(0, -0.3, 0);
  pierParts.push(shaft.toNonIndexed());
  shaft.dispose();
  const cap = new THREE.BoxGeometry(14, 1, 16);
  cap.translate(0, 6.1, 0);
  pierParts.push(cap.toNonIndexed());
  cap.dispose();
  for (const part of pierParts) {
    part.deleteAttribute('uv');
    part.computeVertexNormals();
  }
  const pierGeo = mergeGeometries(pierParts, false) ?? new THREE.BoxGeometry(15, deckY + 2, 18);
  for (const part of pierParts) part.dispose();
  const pierMat = new THREE.MeshStandardMaterial({
    color: PALETTE.bridgePier,
    roughness: 0.92,
    metalness: 0.0,
    flatShading: true,
  });
  const pierZs = [-80, 0, 80];
  const piers = new THREE.InstancedMesh(pierGeo, pierMat, pierZs.length);
  piers.name = 'piave_bridge_piers';
  piers.castShadow = true;
  piers.receiveShadow = true;
  piers.frustumCulled = false;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < pierZs.length; i += 1) {
    dummy.position.set(0, (deckY + 2) * 0.5 - 1, pierZs[i]!);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    piers.setMatrixAt(i, dummy.matrix);
  }
  piers.instanceMatrix.needsUpdate = true;
  bridge.add(piers);

  const proxySpans = createProxyBridgeSpans(deckY, deckWidth, spanLength);
  bridge.add(proxySpans);

  let wreckage: THREE.InstancedMesh | undefined;
  let broken = false;
  const ends = new Map<number, THREE.Matrix4>();
  function syncWreckage() {
    if (!wreckage) return;
    wreckage.visible = broken;
    wreckage.count = 2;
    for (const [index, tilt] of tipped) {
      wreckage.setMatrixAt(wreckage.count++, new THREE.Matrix4().multiplyMatrices(tilt, ends.get(index)!));
    }
    wreckage.instanceMatrix.needsUpdate = true;
    wreckage.computeBoundingSphere();
  }
  if (assetLoader) {
    const spanTransforms = [-120, -40, 40, 120].map((z) => ({
      pos: { x: 0, y: 0, z },
      rotY: Math.PI / 2,
      scale: { x: 2.02, y: 1.78, z: 2.35 },
    }));
    void assetLoader.loadInstancedAsset(
      'piave-railway-bridge',
      spanTransforms,
      bridge,
      proxySpans,
      {
        name: 'piave_bridge_spans',
        matteClamp: false,
        frustumCulled: true,
        onLoaded: (mesh) => {
          // Offset the warm base map (mean sRGB #5d554b) without tinting the shared material.
          const ironTint = new THREE.Color(0.69, 0.88, 1.2);
          for (let i = 0; i < mesh.count; i++) mesh.setColorAt(i, ironTint);
          for (const index of [0, 3]) {
            const matrix = new THREE.Matrix4();
            mesh.getMatrixAt(index, matrix);
            ends.set(index, matrix);
          }
          wreckage = new THREE.InstancedMesh(mesh.geometry, mesh.material, 4);
          wreckage.name = 'piave_sunken_spans';
          wreckage.setColorAt(2, ironTint);
          wreckage.setColorAt(3, ironTint);
          wreckage.castShadow = true;
          wreckage.receiveShadow = true;
          for (const [i, side] of [-1, 1].entries()) {
            // Sink the inner ends, keeping the channel and surviving pier clear.
            dummy.rotation.set(-side * 0.31, Math.PI / 2 + side * 0.16, 0, 'XYZ');
            dummy.scale.set(1.48, 1.78, 2.35);
            dummy.position.set(6 * side + 3, -25.6, 36 * side);
            dummy.updateMatrix();
            wreckage.setMatrixAt(i, dummy.matrix);
            wreckage.setColorAt(i, ironTint);
          }
          syncWreckage();
          bridge.add(wreckage);
          onSpansLoaded?.(mesh);
          bridge.remove(proxySpans);
          disposeGroupResources(proxySpans);
        },
      },
    );
  }

  return Object.assign(bridge, {
    setBridgeDown(down: boolean) {
      broken = down;
      syncWreckage();
      if (proxySpans.parent) proxySpans.setBridgeDown(down, tipped);
    },
  });
}
