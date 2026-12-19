import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WORLD_CONFIG } from '../core/config.ts';
import type { AssetLoader } from '../render/assetLoader.ts';
import { PALETTE } from '../render/palette.ts';
import { getPiaveCenterZ } from './poValley.ts';
import { createEndlessRailway } from './railway.ts';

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
): THREE.Group {
  const group = new THREE.Group();

  const riverUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: (sunDir ? sunDir.clone() : new THREE.Vector3(-0.76, 0.34, -0.54)).normalize() },
    uWaterHighlight: { value: new THREE.Color(0x9bc0be) },
    uSunGlint: { value: new THREE.Color(PALETTE.sunColor) },
  };
  group.userData.riverUniforms = riverUniforms;

  group.add(createPiaveRiverRibbon(riverUniforms));
  group.add(createPiaveRailwayBridge(assetLoader));
  group.add(createEndlessRailway());

  return group;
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
  uWaterHighlight: { value: THREE.Color };
  uSunGlint: { value: THREE.Color };
}

function createPiaveRiverRibbon(riverUniforms: RiverWaterUniforms): THREE.Mesh {
  const lengthSegments = 56;
  const xMin = -3200;
  const xMax = 3200;
  const halfWater = 105;
  const halfBank = 152;
  const offsets = [-halfBank, -halfWater, halfWater, halfBank];

  const positions: number[] = [];
  const colors: number[] = [];
  const waterMask: number[] = [];

  const waterColor = new THREE.Color(PALETTE.piaveRiver);
  const bankColor = new THREE.Color(PALETTE.riverGravel);

  const pushTri = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    col: THREE.Color,
    isWater: number,
  ) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    for (let k = 0; k < 3; k += 1) {
      colors.push(col.r, col.g, col.b);
      waterMask.push(isWater);
    }
  };

  for (let i = 0; i < lengthSegments; i += 1) {
    const t0 = i / lengthSegments;
    const t1 = (i + 1) / lengthSegments;
    const x0 = THREE.MathUtils.lerp(xMin, xMax, t0);
    const x1 = THREE.MathUtils.lerp(xMin, xMax, t1);
    const z0 = getPiaveCenterZ(x0);
    const z1 = getPiaveCenterZ(x1);

    for (let band = 0; band < 3; band += 1) {
      const oA = offsets[band]!;
      const oB = offsets[band + 1]!;
      const isWater = band === 1;
      const yA = isWater ? 0.35 : band === 0 ? 0.25 : 0.35;
      const yB = isWater ? 0.35 : band === 2 ? 0.25 : 0.35;
      const col = isWater ? waterColor : bankColor;
      const mask = isWater ? 1 : 0;

      const p00 = new THREE.Vector3(x0, yA, z0 + oA);
      const p10 = new THREE.Vector3(x1, yA, z1 + oA);
      const p01 = new THREE.Vector3(x0, yB, z0 + oB);
      const p11 = new THREE.Vector3(x1, yB, z1 + oB);

      pushTri(p00, p01, p11, col, mask);
      pushTri(p00, p11, p10, col, mask);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('aWater', new THREE.Float32BufferAttribute(waterMask, 1));
  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.44,
    metalness: 0.12,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = riverUniforms.uTime;
    shader.uniforms.uSunDir = riverUniforms.uSunDir;
    shader.uniforms.uWaterHighlight = riverUniforms.uWaterHighlight;
    shader.uniforms.uSunGlint = riverUniforms.uSunGlint;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float aWater;\nvarying float vWater;\nvarying vec3 vWorldPos;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvWater = aWater;\nvWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uWaterHighlight;
uniform vec3 uSunGlint;
varying float vWater;
varying vec3 vWorldPos;`,
      )
      .replace(
        '#include <tonemapping_fragment>',
        `if (vWater > 0.5) {
  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  float w1 = sin(vWorldPos.x * 0.048 - uTime * 1.15 + vWorldPos.z * 0.032);
  float w2 = sin(vWorldPos.z * 0.082 + uTime * 0.85 - vWorldPos.x * 0.019);
  float ripple = (w1 * 0.6 + w2 * 0.4) * 0.5 + 0.5;
  vec3 rNorm = normalize(vec3((w1 - 0.3) * 0.14, 1.0, (w2 - 0.3) * 0.14));
  float fresnel = pow(1.0 - max(viewDir.y, 0.0), 3.0);
  float spec = pow(max(dot(reflect(-normalize(uSunDir), rNorm), viewDir), 0.0), 18.0);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, uWaterHighlight, (0.14 + ripple * 0.16 + fresnel * 0.28) * vWater);
  gl_FragColor.rgb += uSunGlint * (spec * 0.42 + fresnel * ripple * 0.08) * vWater;
}
#include <tonemapping_fragment>`,
      );
  };

  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}

function createProxyBridgeSpans(deckY: number, deckWidth: number, spanLength: number): THREE.Group {
  const spansGroup = new THREE.Group();

  const deckGeo = new THREE.BoxGeometry(deckWidth, 2.2, spanLength);
  const ironMat = new THREE.MeshStandardMaterial({
    color: PALETTE.ironBridge,
    roughness: 0.72,
    metalness: 0.32,
    flatShading: true,
  });
  const deck = new THREE.Mesh(deckGeo, ironMat);
  deck.position.set(0, deckY, 0);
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
  const spanStarts = [-160, -80, 0, 80];
  const halfW = deckWidth * 0.5 - 0.6;
  const maxArchH = 18;

  for (const sStart of spanStarts) {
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

  return spansGroup;
}

function createPiaveRailwayBridge(assetLoader?: AssetLoader): THREE.Group {
  const bridge = new THREE.Group();
  const { x: bx, z: bz } = WORLD_CONFIG.landmarks.piaveBridgePos;
  bridge.position.set(bx, 0, bz);
  const spanLength = 340;
  const deckY = 14;
  const deckWidth = 14;

  // Stout tapered pale-stone piers (#ABA38F) with stepped footing & cap matching concept art,
  // aligned with TARGETS_CONFIG.pillarOffsetsZ so CombatVisuals hides each pier on destruction.
  const pierParts: THREE.BufferGeometry[] = [];
  const footing = new THREE.BoxGeometry(17.5, 2.4, 20.5);
  footing.translate(0, -(deckY + 2) * 0.5 + 1.2, 0);
  pierParts.push(footing.toNonIndexed());
  footing.dispose();
  const shaft = new THREE.CylinderGeometry(8.2, 9.6, deckY - 1.2, 4);
  shaft.rotateY(Math.PI / 4);
  shaft.scale(1.12, 1, 1.32);
  shaft.translate(0, 0.2, 0);
  pierParts.push(shaft.toNonIndexed());
  shaft.dispose();
  const cap = new THREE.BoxGeometry(16.4, 2.0, 19.2);
  cap.translate(0, (deckY + 2) * 0.5 - 1.0, 0);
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

  bridge.add(createRiverAbutments(deckY));

  const proxySpans = createProxyBridgeSpans(deckY, deckWidth, spanLength);
  bridge.add(proxySpans);

  if (assetLoader) {
    void assetLoader
      .loadAssetOrProxy('railway_bridge', () => new THREE.Group())
      .then((loaded) => {
        if (loaded.source !== 'glb') return;
        bridge.remove(proxySpans);
        disposeGroupResources(proxySpans);

        // railway_bridge.glb is 40.01 m along X with deck at y ≈ 8.5 m and base at y = 0.
        // Scale Y by 1.78 so the deck lands at y = 15.1 m (matching TARGETS_CONFIG.deckHitY
        // and TRAIN_CONFIG.y = 16.4), width 2.35 -> 18.3 m (matching deckHalfWidth = 9),
        // and tile 4 rotated 80.8 m spans meeting on the 3 destructible piers.
        const spanCentersZ = [-120, -40, 40, 120];
        for (let i = 0; i < spanCentersZ.length; i += 1) {
          const spanObj = i === 0 ? loaded.object : loaded.object.clone(true);
          spanObj.position.set(0, 0, spanCentersZ[i]!);
          spanObj.rotation.set(0, Math.PI / 2, 0);
          spanObj.scale.set(2.02, 1.78, 2.35);
          spanObj.traverse((child) => {
            if (child instanceof THREE.Mesh) {
              child.frustumCulled = false;
            }
          });
          bridge.add(spanObj);
        }
      });
  }

  return bridge;
}

function createRiverAbutments(deckY: number): THREE.InstancedMesh {
  const abutmentGeo = new THREE.BoxGeometry(24, deckY + 1.4, 24);
  const abutmentMat = new THREE.MeshStandardMaterial({
    color: PALETTE.bridgePier,
    roughness: 0.92,
    metalness: 0.0,
    flatShading: true,
  });
  const abutments = new THREE.InstancedMesh(abutmentGeo, abutmentMat, 2);
  abutments.frustumCulled = false;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 2; i += 1) {
    dummy.position.set(0, (deckY + 1.4) * 0.5, i === 0 ? -168 : 168);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    abutments.setMatrixAt(i, dummy.matrix);
  }
  abutments.instanceMatrix.needsUpdate = true;
  return abutments;
}
