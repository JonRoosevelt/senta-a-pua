import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WORLD_CONFIG } from '../core/config.ts';
import { PALETTE } from '../render/palette.ts';

function hash2D(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function samplePoValleyHeight(x: number, z: number): number {
  // Keep the runway, airfield apron, and Piave riverbed corridor completely level.
  const dxRunway = Math.max(0, Math.abs(x) - 180);
  const dzRunway = z < -860 ? -860 - z : z > 240 ? z - 240 : 0;
  const distRunway = Math.hypot(dxRunway, dzRunway);
  const runwayMask = THREE.MathUtils.smoothstep(distRunway, 0, 320);

  const riverCenterZ = getPiaveCenterZ(x);
  const distRiver = Math.abs(z - riverCenterZ);
  const riverMask = THREE.MathUtils.smoothstep(distRiver, 130, 380);

  const valleyFlatMask = THREE.MathUtils.smoothstep(Math.abs(x), 380, 1600);
  const lowRoll =
    Math.sin(x * 0.0017 + 0.4) * Math.cos(z * 0.0014) * 14 +
    Math.sin((x + z) * 0.0031) * 6;
  const foothills =
    Math.max(0, Math.abs(x) - 1150) * 0.032 * (0.65 + 0.35 * Math.sin(z * 0.0023));
  const northernRise =
    Math.max(0, z - 3050) * 0.045 * (0.6 + 0.4 * Math.cos(x * 0.0019));

  return (lowRoll * valleyFlatMask + foothills + northernRise) * runwayMask * riverMask;
}

export function getPiaveCenterZ(x: number): number {
  return (
    WORLD_CONFIG.landmarks.piaveBridgePos.z +
    Math.sin((x - 80) * 0.00085) * 185 +
    Math.cos((x - 80) * 0.00032) * 75 -
    75
  );
}

export function createPoValleyTerrain(): THREE.Mesh {
  const size = 9600;
  const segments = 128;
  const indexed = new THREE.PlaneGeometry(size, size, segments, segments);
  indexed.rotateX(-Math.PI / 2);

  const posAttr = indexed.attributes.position;
  if (!posAttr) {
    throw new Error('Terrain geometry missing position attribute');
  }

  for (let i = 0; i < posAttr.count; i += 1) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i) + 1200;
    posAttr.setZ(i, z);
    // Gently depress the riverbed mesh beneath the water plane so banks hug gravel margins with zero z-fighting,
    // without changing samplePoValleyHeight (used by physics/railPath).
    const distRiver = Math.abs(z - getPiaveCenterZ(x));
    const bedCarve = (1 - THREE.MathUtils.smoothstep(distRiver, 118, 210)) * 1.45;
    posAttr.setY(i, samplePoValleyHeight(x, z) - bedCarve);
  }

  const geometry = indexed.toNonIndexed();
  indexed.dispose();
  geometry.computeVertexNormals();

  const nonIndexedPos = geometry.attributes.position;
  if (!nonIndexedPos) {
    throw new Error('Non-indexed terrain geometry missing position attribute');
  }

  const colors = new Float32Array(nonIndexedPos.count * 3);
  const cWheat = new THREE.Color(PALETTE.fieldWheat);
  const cOchre = new THREE.Color(PALETTE.fieldOchre);
  const cEarth = new THREE.Color(PALETTE.fieldEarth);
  const cOlive = new THREE.Color(PALETTE.fieldOlive);
  const cApron = new THREE.Color(PALETTE.airfieldApron);
  const tmp = new THREE.Color();

  for (let i = 0; i < nonIndexedPos.count; i += 3) {
    const cx =
      (nonIndexedPos.getX(i) + nonIndexedPos.getX(i + 1) + nonIndexedPos.getX(i + 2)) / 3;
    const cy =
      (nonIndexedPos.getY(i) + nonIndexedPos.getY(i + 1) + nonIndexedPos.getY(i + 2)) / 3;
    const cz =
      (nonIndexedPos.getZ(i) + nonIndexedPos.getZ(i + 1) + nonIndexedPos.getZ(i + 2)) / 3;

    const nearRunway = Math.abs(cx) < 130 && cz > -770 && cz < 160;
    if (nearRunway) {
      tmp.copy(cx > 14 && cz > -720 && cz < -320 ? cApron : cOlive).lerp(cOchre, 0.3);
    } else {
      const gx = Math.floor(cx / 210);
      const gz = Math.floor(cz / 270);
      const patch = hash2D(gx, gz);
      if (patch < 0.34) {
        tmp.copy(cWheat);
      } else if (patch < 0.58) {
        tmp.copy(cOchre);
      } else if (patch < 0.78) {
        tmp.copy(cEarth);
      } else {
        tmp.copy(cOlive);
      }
      const jitter = (hash2D(gx * 3 + 7, gz * 5 + 11) - 0.5) * 0.06;
      tmp.offsetHSL(0, 0, jitter);
      if (cy > 35) {
        tmp.lerp(cEarth, Math.min(0.42, (cy - 35) / 140));
      }
    }

    for (let k = 0; k < 3; k += 1) {
      const idx = (i + k) * 3;
      colors[idx] = tmp.r;
      colors[idx + 1] = tmp.g;
      colors[idx + 2] = tmp.b;
    }
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.92,
    metalness: 0.0,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}

export function createDolomitesRing(): THREE.Mesh {
  const ringSegments = 96;
  const radialSteps = 3;
  // Centered around local origin so worldScene can horizon-lock with 0.90x camera parallax,
  // keeping peaks >= 5 km away from every point in the playable corridor.
  const innerRadius = 5100;
  const peakRadius = 5950;
  const outerRadius = 6950;

  const positions: number[] = [];
  const colors: number[] = [];
  const haze: number[] = [];

  // Deep lower-slope mist (80% at base) melts foothills seamlessly into Po Valley morning fog
  // while purple-slate facets and snow caps stay crisp above the haze.
  const hazeAt = (y: number): number =>
    THREE.MathUtils.lerp(0.8, 0.12, THREE.MathUtils.smoothstep(y, -35, 460));

  const bodyColor = new THREE.Color(PALETTE.dolomitesBody);
  const snowColor = new THREE.Color(PALETTE.dolomitesSnow);
  const shadeColor = new THREE.Color(PALETTE.dolomitesShade);
  const triColor = new THREE.Color();

  const rings: Array<{ r: number; y: number }[]> = [];

  for (let s = 0; s <= ringSegments; s += 1) {
    const angle = (s / ringSegments) * Math.PI * 2;
    const dirX = Math.sin(angle);
    const dirZ = Math.cos(angle);
    // Gentle valley notch down the +Z runway corridor while keeping faceted peaks visible.
    const runwayCorridor = Math.exp(-Math.pow(dirX / 0.24, 2)) * (dirZ > 0 ? 1 : 0);
    const corridorDrop = 1 - runwayCorridor * 0.35;

    const ridgeNoise =
      Math.abs(Math.sin(angle * 7.0 + 0.35)) * 0.55 +
      Math.abs(Math.cos(angle * 13.0 - 0.8)) * 0.35 +
      Math.abs(Math.sin(angle * 23.0 + 1.4)) * 0.2;
    const northBoost = 0.65 + 0.55 * Math.max(0, dirZ * 0.6 + 0.4);
    const peakHeight = (355 + ridgeNoise * 820) * northBoost * corridorDrop;
    const shoulderHeight = peakHeight * 0.42;

    rings.push([
      { r: innerRadius, y: -35 },
      { r: innerRadius + 480, y: shoulderHeight },
      { r: peakRadius + Math.sin(angle * 11) * 240, y: peakHeight },
      { r: outerRadius, y: -55 },
    ]);
  }

  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    const avgY = (a.y + b.y + c.y) / 3;
    const maxY = Math.max(a.y, b.y, c.y);

    if (avgY > 440 || (maxY > 560 && avgY > 350)) {
      triColor.copy(snowColor);
    } else if (avgY > 280) {
      triColor.copy(bodyColor).lerp(snowColor, 0.25);
    } else {
      triColor.copy(avgY < 160 ? shadeColor : bodyColor);
    }

    for (let k = 0; k < 3; k += 1) {
      colors.push(triColor.r, triColor.g, triColor.b);
    }
    haze.push(hazeAt(a.y), hazeAt(b.y), hazeAt(c.y));
  };

  const toVec = (segIdx: number, ringIdx: number): THREE.Vector3 => {
    const angle = (segIdx / ringSegments) * Math.PI * 2;
    const pt = rings[segIdx]?.[ringIdx];
    const r = pt?.r ?? innerRadius;
    const y = pt?.y ?? 0;
    return new THREE.Vector3(Math.sin(angle) * r, y, Math.cos(angle) * r);
  };

  for (let s = 0; s < ringSegments; s += 1) {
    for (let r = 0; r < radialSteps; r += 1) {
      const p00 = toVec(s, r);
      const p10 = toVec(s + 1, r);
      const p01 = toVec(s, r + 1);
      const p11 = toVec(s + 1, r + 1);
      pushTri(p00, p01, p11);
      pushTri(p00, p11, p10);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('haze', new THREE.Float32BufferAttribute(haze, 1));
  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.94,
    metalness: 0.0,
  });
  // Linear scene fog would flatten the 3-5 km peaks into beige silhouettes.
  material.fog = false;
  const mistSrgb = new THREE.Color(PALETTE.horizonFog).convertLinearToSRGB();
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uMistColor = { value: mistSrgb };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float haze;\nvarying float vHaze;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHaze = haze;');
    // Mixed after colour-space conversion, like three's fog chunk, so it matches fogged terrain.
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uMistColor;\nvarying float vHaze;')
      .replace(
        '#include <fog_fragment>',
        'gl_FragColor.rgb = mix(gl_FragColor.rgb, uMistColor, vHaze);',
      );
  };

  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  return mesh;
}

export function createItalianVillages(): THREE.Group {
  // 3 riverside/valley villages (~58 terracotta houses + 3 bell towers) in 3 InstancedMeshes (+3 DC).
  const group = new THREE.Group();
  const rand = seededRand(19441108);

  interface HouseSpec {
    x: number;
    z: number;
    w: number;
    h: number;
    d: number;
    ry: number;
    isTower: boolean;
  }

  const houses: HouseSpec[] = [];
  const villages = [
    { cx: -165, cz: 2155, count: 20, spreadX: 115, spreadZ: 85 }, // Piave south-west bank
    { cx: 270, cz: 2745, count: 22, spreadX: 135, spreadZ: 95 },  // Piave north-east bank
    { cx: -210, cz: 940, count: 16, spreadX: 95, spreadZ: 85 },   // Mid-valley hamlet
  ];

  for (const v of villages) {
    // Church bell tower centerpiece per village
    houses.push({
      x: v.cx,
      z: v.cz,
      w: 5.4,
      h: 17.5,
      d: 5.4,
      ry: rand() * 0.4,
      isTower: true,
    });

    for (let i = 0; i < v.count; i += 1) {
      const angle = (i / v.count) * Math.PI * 2 + (rand() - 0.5) * 0.5;
      const dist = 16 + Math.sqrt(rand()) * 1.0;
      const hx = v.cx + Math.cos(angle) * dist * (v.spreadX / 24);
      const hz = v.cz + Math.sin(angle) * dist * (v.spreadZ / 24);
      // Keep clear of bridge track (x = 80), Flak sites, and Piave water channel
      if (Math.abs(hx - WORLD_CONFIG.landmarks.piaveBridgePos.x) < 42 && hz > 2020 && hz < 2880) continue;
      if (Math.abs(hz - getPiaveCenterZ(hx)) < 168) continue;
      houses.push({
        x: hx,
        z: hz,
        w: 7 + rand() * 5.5,
        h: 5.2 + rand() * 4.2,
        d: 6.5 + rand() * 4.5,
        ry: (Math.floor(rand() * 4) * Math.PI) / 2 + (rand() - 0.5) * 0.25,
        isTower: false,
      });
    }
  }

  const wallGeo = new THREE.BoxGeometry(1, 1, 1);
  wallGeo.translate(0, 0.5, 0);
  const wallMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.0,
    flatShading: true,
  });
  const wallsMesh = new THREE.InstancedMesh(wallGeo, wallMat, houses.length);
  wallsMesh.castShadow = true;
  wallsMesh.receiveShadow = true;

  // Pitched prism roof (4-sided cone rotated 45 deg forms a clean hipped Italian roof)
  const roofGeo = new THREE.ConeGeometry(0.78, 1, 4);
  roofGeo.rotateY(Math.PI / 4);
  roofGeo.translate(0, 0.5, 0);
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.04,
    flatShading: true,
  });
  const roofsMesh = new THREE.InstancedMesh(roofGeo, roofMat, houses.length);
  roofsMesh.castShadow = true;
  roofsMesh.receiveShadow = true;

  // Olive-green shutters + pale stone foundation plinths (2 instances per house, vertex-colored via setColorAt)
  const trimGeo = new THREE.BoxGeometry(1, 1, 1);
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0.02,
    flatShading: true,
  });
  const trimsMesh = new THREE.InstancedMesh(trimGeo, trimMat, houses.length * 2);

  const plasterColors = [
    new THREE.Color(PALETTE.villagePlasterA),
    new THREE.Color(PALETTE.villagePlasterB),
    new THREE.Color(PALETTE.villagePlasterC),
  ];
  const roofColors = [
    new THREE.Color(PALETTE.villageRoofA),
    new THREE.Color(PALETTE.villageRoofB),
  ];
  const shutterColor = new THREE.Color(PALETTE.villageTrim);
  const stoneBaseColor = new THREE.Color(PALETTE.villageStoneBase);

  const dummy = new THREE.Object3D();
  for (let i = 0; i < houses.length; i += 1) {
    const h = houses[i]!;
    const gy = samplePoValleyHeight(h.x, h.z);

    dummy.position.set(h.x, gy, h.z);
    dummy.rotation.set(0, h.ry, 0);
    dummy.scale.set(h.w, h.h, h.d);
    dummy.updateMatrix();
    wallsMesh.setMatrixAt(i, dummy.matrix);
    wallsMesh.setColorAt(i, plasterColors[i % plasterColors.length]!);

    const roofH = h.isTower ? 4.8 : 2.6 + (i % 3) * 0.45;
    dummy.position.set(h.x, gy + h.h, h.z);
    dummy.rotation.set(0, h.ry, 0);
    dummy.scale.set(h.w * 1.14, roofH, h.d * 1.14);
    dummy.updateMatrix();
    roofsMesh.setMatrixAt(i, dummy.matrix);
    roofsMesh.setColorAt(i, roofColors[i % roofColors.length]!);

    // Olive-green Mediterranean shutters band
    dummy.position.set(h.x, gy + h.h * 0.62, h.z);
    dummy.rotation.set(0, h.ry, 0);
    dummy.scale.set(h.w * 1.03, Math.min(1.25, h.h * 0.19), h.d * 0.52);
    dummy.updateMatrix();
    trimsMesh.setMatrixAt(i * 2, dummy.matrix);
    trimsMesh.setColorAt(i * 2, shutterColor);

    // Pale stone foundation plinth
    const baseH = Math.min(1.3, h.h * 0.22);
    dummy.position.set(h.x, gy + baseH * 0.5, h.z);
    dummy.rotation.set(0, h.ry, 0);
    dummy.scale.set(h.w * 1.04, baseH, h.d * 1.04);
    dummy.updateMatrix();
    trimsMesh.setMatrixAt(i * 2 + 1, dummy.matrix);
    trimsMesh.setColorAt(i * 2 + 1, stoneBaseColor);
  }

  wallsMesh.instanceMatrix.needsUpdate = true;
  if (wallsMesh.instanceColor) wallsMesh.instanceColor.needsUpdate = true;
  roofsMesh.instanceMatrix.needsUpdate = true;
  if (roofsMesh.instanceColor) roofsMesh.instanceColor.needsUpdate = true;
  trimsMesh.instanceMatrix.needsUpdate = true;
  if (trimsMesh.instanceColor) trimsMesh.instanceColor.needsUpdate = true;

  group.add(wallsMesh, roofsMesh, trimsMesh);
  return group;
}

export function createWindingRoads(): THREE.Mesh {
  // Single merged dirt/stone road ribbon connecting airfield -> valley hamlet -> Piave banks (+1 DC).
  const paths: Array<Array<[number, number]>> = [
    [
      [75, -590],
      [115, -420],
      [90, -140],
      [-45, 220],
      [-160, 560],
      [-210, 940],
      [-235, 1340],
      [-215, 1740],
      [-165, 2140],
      [15, 2120],
      [80, 2060],
    ],
    [
      [-165, 2140],
      [-440, 2110],
      [-760, 2060],
    ],
    [
      [80, 2820],
      [165, 2785],
      [270, 2745],
      [480, 2790],
      [760, 2860],
    ],
  ];

  const positions: number[] = [];
  const halfWidth = 5.5;

  for (const pts of paths) {
    for (let i = 0; i < pts.length - 1; i += 1) {
      const [x0, z0] = pts[i]!;
      const [x1, z1] = pts[i + 1]!;
      const subSteps = 4;
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz) || 1;
      const nx = (-dz / len) * halfWidth;
      const nz = (dx / len) * halfWidth;

      for (let s = 0; s < subSteps; s += 1) {
        const t0 = s / subSteps;
        const t1 = (s + 1) / subSteps;
        const ax = THREE.MathUtils.lerp(x0, x1, t0);
        const az = THREE.MathUtils.lerp(z0, z1, t0);
        const bx = THREE.MathUtils.lerp(x0, x1, t1);
        const bz = THREE.MathUtils.lerp(z0, z1, t1);

        const yAL = samplePoValleyHeight(ax - nx, az - nz) + 0.14;
        const yAR = samplePoValleyHeight(ax + nx, az + nz) + 0.14;
        const yBL = samplePoValleyHeight(bx - nx, bz - nz) + 0.14;
        const yBR = samplePoValleyHeight(bx + nx, bz + nz) + 0.14;

        positions.push(
          ax - nx, yAL, az - nz,
          bx - nx, yBL, bz - nz,
          bx + nx, yBR, bz + nz,
          ax - nx, yAL, az - nz,
          bx + nx, yBR, bz + nz,
          ax + nx, yAR, az + nz,
        );
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({
    color: PALETTE.roadDirt,
    roughness: 0.95,
    metalness: 0.0,
    flatShading: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}

export function createGermanScrambleStrip(): THREE.Mesh {
  // Forward enemy dirt airstrip + dark timber huts + depot crates north-east of Piave (Panel 6, +1 DC).
  const parts: THREE.BufferGeometry[] = [];
  const pushColored = (geo: THREE.BufferGeometry, hex: number) => {
    const out = geo.index ? geo.toNonIndexed() : geo.clone();
    geo.dispose();
    out.deleteAttribute('uv');
    out.computeVertexNormals();
    const count = out.attributes.position!.count;
    const col = new THREE.Color(hex);
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      arr[i * 3] = col.r;
      arr[i * 3 + 1] = col.g;
      arr[i * 3 + 2] = col.b;
    }
    out.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    parts.push(out);
  };

  const cx = 585;
  const cz = 3015;
  const gy = samplePoValleyHeight(cx, cz);

  // Compacted dirt scramble strip + dusty shoulders
  const strip = new THREE.BoxGeometry(26, 0.28, 320);
  strip.rotateY(-0.22);
  strip.translate(cx, gy + 0.14, cz);
  pushColored(strip, 0x8d7652);

  // Two dark German timber dispersal huts + burning supply depot stack beside the strip
  const huts: Array<[number, number, number, number, number]> = [
    [cx - 32, cz - 40, 14, 5.2, 20],
    [cx - 28, cz + 25, 12, 4.6, 17],
  ];
  for (const [hx, hz, w, h, d] of huts) {
    const hy = samplePoValleyHeight(hx, hz);
    const wall = new THREE.BoxGeometry(w, h, d);
    wall.translate(hx, hy + h * 0.5, hz);
    pushColored(wall, 0x4a4138);
    const roof = new THREE.ConeGeometry(Math.max(w, d) * 0.72, 2.8, 4);
    roof.rotateY(Math.PI / 4);
    roof.translate(hx, hy + h + 1.4, hz);
    pushColored(roof, 0x353b40);
  }

  // Supply depot crates + parked trucks near the burning depot (560, 2980)
  const depotX = 560;
  const depotZ = 2980;
  const dy = samplePoValleyHeight(depotX, depotZ);
  for (const [ox, oz] of [
    [-4, -3],
    [0, 0],
    [4, 2],
    [-2, 5],
  ] as const) {
    const box = new THREE.BoxGeometry(3.2, 2.4, 3.2);
    box.translate(depotX + ox, dy + 1.2, depotZ + oz);
    pushColored(box, 0x5c4a38);
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error('Failed to merge German scramble strip geometry');
  }

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.02,
    flatShading: true,
  });
  const mesh = new THREE.Mesh(merged, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
