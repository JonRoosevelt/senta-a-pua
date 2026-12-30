import { finishBuild } from './worldBuild.ts';
import { type SceneryGroup, shedSites } from './sceneryKit.ts';
import { paintVegetation, plantUV } from './vegetation.ts';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { crossingMaterial, timber } from './crossings.ts';

type Point = [number, number, number];
const { sin, cos, PI } = Math;
const tile = 192;

function batch(land = false) {
  const coords: number[] = [];
  const vertices: number[] = [];
  const colors: number[] = [];
  const color = new THREE.Color();
  function face(a: Point, b: Point, c: Point, tint: number, light = 1, tile = 15, second = false) {
    if (land) {
      if (tile === 15) coords.push(0.875, 0.875, 0.875, 0.875, 0.875, 0.875);
      else if (second) coords.push(...plantUV(tile, 0, 1), ...plantUV(tile, 1, 0), ...plantUV(tile, 0, 0));
      else coords.push(...plantUV(tile, 0, 1), ...plantUV(tile, 1, 1), ...plantUV(tile, 1, 0));
    }
    vertices.push(...a, ...b, ...c);
    color.setHex(tint).multiplyScalar(light);
    for (let i = 0; i < 3; i++) colors.push(color.r, color.g, color.b);
  }
  function quad(a: Point, b: Point, c: Point, d: Point, tint: number, light = 1, tile = 15) {
    face(a, b, c, tint, light, tile);
    face(a, c, d, tint, light, tile, true);
  }
  function* mesh(fog: boolean) {
    const position = new THREE.Float32BufferAttribute(vertices, 3);
    vertices.length = 0;
    yield;
    const color = new THREE.Float32BufferAttribute(colors, 3);
    colors.length = 0;
    if (land) yield;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', position);
    geometry.setAttribute('color', color);
    const result = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
        toneMapped: false,
        fog,
      }),
    );
    if (land) {
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(coords, 2));
      paintVegetation(result.material);
    }
    return result;
  }
  return { face, quad, mesh, vertices, colors };
}

function* skyline() {
  const sky = batch();
  const point = (angle: number, height: number, radius: number): Point => [
    radius * sin(angle),
    radius * height,
    -radius * cos(angle),
  ];
  const steps = 192;
  const glow = new THREE.Color(0xffedc6);
  const skyColor = (angle: number, y: number, tint: number) => {
    const radius = 2 - 2 * cos(angle + 0.6) + (y - 0.194) ** 2;
    return new THREE.Color(tint).lerp(glow, 0.9 * Math.exp(-radius * 145));
  };
  for (let i = 0; i < steps; i++) {
    if (i && i % 8 === 0) yield;
    const a = (i * 2 * PI) / steps;
    const b = ((i + 1) * 2 * PI) / steps;
    const bands = [
      [-0.3, 0xf8e3b8],
      [0.045, 0xffe6c6],
      [0.12, 0xc3d1ec],
      [0.16, 0xacc9f1],
      [0.19, 0x9ec2f5],
      [0.23, 0x90bafa],
      [0.3, 0x7baffb],
      [0.42, 0x659ffa],
      [2, 0x5388cb],
    ] as const;
    for (let j = 1; j < bands.length; j++) {
      const [y, low] = bands[j - 1]!;
      const [h, high] = bands[j]!;
      const start = sky.colors.length;
      sky.quad(point(a, y, 300), point(b, y, 300), point(b, h, 300), point(a, h, 300), low);
      const bl = skyColor(a, y, low),
        br = skyColor(b, y, low),
        tr = skyColor(b, h, high),
        tl = skyColor(a, h, high);
      [bl, br, tr, bl, tr, tl].forEach((c, n) => c.toArray(sky.colors, start + n * 3));
    }
    sky.face(point(a, 2, 300), point(b, 2, 300), [0, 600, 0], 0x5388cb);
    for (let layer = 0; layer < 3; layer++) {
      const peak = (t: number, x: number, w: number) => Math.exp(-(((t - x) / w) ** 2));
      const height = (t: number) => {
        t = Math.atan2(sin(t), cos(t));
        const ripple = 0.006 * sin(19 * t + layer) + 0.003 * sin(47 * t);
        if (!layer) return 0.049 + 0.016 * cos(8 * t) + ripple;
        const hills = 0.111 * peak(t, -0.67, 0.17) + 0.082 * peak(t, -0.39, 0.13) + 0.104 * peak(t, 0.84, 0.41);
        return (0.029 + hills + 0.07 * (1 - cos(t)) + ripple) * (layer === 1 ? 1 : 0.42) - 0.026;
      };
      const rows = [0xa1b8c5, 0x548999, 0x52806a];
      const base = [0xccd4ca, 0x79a390, 0x79974c];
      const edge = (t: number, row: number) => {
        const k = row + 0.065 * sin(PI * row) * sin(9 * t + layer * 3);
        return point(t + (0.075 + 0.048 * sin(t * 12)) * k, height(t) * (1 - k) - 0.068 * k, 250 - layer * 25);
      };
      for (let j = 0; j < 5; j++) {
        const k = j / 5,
          l = (j + 1) / 5;
        const tint = new THREE.Color(rows[layer]!).lerp(new THREE.Color(base[layer]!), k).getHex();
        sky.face(edge(a, k), edge(a, l), edge(b, l), tint, 0.96 + 0.11 * sin(i * 7 + j));
        sky.face(edge(a, k), edge(b, l), edge(b, k), tint, 1 + 0.09 * cos(i - j * 4));
      }
    }
  }
  const sun = new THREE.IcosahedronGeometry(5, 2);
  try {
    sun.translate(-137, 47, -200);
    const position = sun.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      sky.vertices.push(position.getX(i), position.getY(i), position.getZ(i));
      sky.colors.push(1, 0.95, 0.73);
    }
  } finally {
    sun.dispose();
  }
  return yield* sky.mesh(false);
}

function creekBridge(x: number) {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 32; i++) {
    parts.push(timber(0.123, 0.07, 0.84, 0, 0x815134).translate(i * 0.125 - 1.9375, 0.155, 0));
  }
  for (const sign of [-1, 1]) {
    const z = sign * 0.42;
    parts.push(timber(4, 0.1, 0.055, 1, 0x513627).translate(0, 0.17, z));
    parts.push(timber(4, 0.05, 0.055, 1, 0x704428).translate(0, 0.415, z));
    for (let i = 0; i < 9; i++) {
      parts.push(timber(0.07, 0.39, 0.07, 1, 0x563925).translate(-2 + i * 0.5, 0.195, z));
    }
    parts.push(timber(0.024, 0.102, 0.84, 0, 0x815134).translate(sign * 2, 0.069, 0));
  }
  const geometry = mergeGeometries(parts)!;
  geometry.applyMatrix4(new THREE.Matrix4().makeShear(0, -0.24, 0, 0, 0, 0));
  const bridge = new THREE.Mesh(geometry, crossingMaterial('timber'));
  bridge.name = 'brazil_creek_bridge';
  bridge.position.set(x, 0, -24);
  return bridge;
}

function brazilTrees({ face, quad }: ReturnType<typeof batch>, random: () => number, crown = new THREE.IcosahedronGeometry(1)) {
  const points = crown.getAttribute('position');
  function tree(x: number, z: number, size: number, palm = false) {
    const h = size * (palm ? 1.65 : 0.68);
    quad([x - size * 0.06, 0, z], [x + size * 0.06, 0, z], [x + 0.035, h, z], [x - 0.035, h, z], 0x604733, 1, palm ? 8 : 0);
    const tint = random() < 0.5 ? 0x345d39 : 0x59842b;
    const sides = palm ? 10 : 8;
    const step = (2 * PI) / sides;
    const shadow = (t: number): Point => [
      x + size * (0.42 + 0.78 * cos(t) + 0.36 * sin(t)),
      0.014,
      z + size * (0.61 + 1.18 * sin(t)),
    ];
    for (let i = 0; i < sides; i++) {
      const a = i * step;
      face([x, 0.014, z], shadow(a + step), shadow(a), 0x526827);
      if (palm) {
        const tip = (t: number, r: number, y: number): Point => [x + cos(t) * size * r, y, z + sin(t) * size * r];
        const l = tip(a - 0.21, 0.34, h + 0.13),
          r = tip(a + 0.21, 0.34, h + 0.13);
        face([x, h, z], l, r, tint, 1.3, 1);
        face(l, tip(a, 0.73, h - 0.32), r, tint, 1, 1);
      }
    }
    if (palm) return;
    const p = (i: number): Point => [
      x + points.getX(i) * size * 0.72,
      h + points.getY(i) * size * 0.66,
      z + points.getZ(i) * size * 0.72,
    ];
    for (let i = 0; i < points.count; i += 3) {
      face(p(i), p(i + 1), p(i + 2), tint, 0.74 + 0.48 * points.getY(i) + 0.22 * random() - 0.23 * points.getX(i), 11);
    }
  }
  return { tree, crown };
}

export function brazilTree(palm: boolean) {
  const land = batch(true);
  const { tree, crown } = brazilTrees(land, () => 0.4);
  tree(0, 0, 0.76, palm);
  crown.dispose();
  const mesh = finishBuild(land.mesh(true));
  mesh.scale.setScalar(14);
  return mesh;
}

export function shedProxies(land = batch()) {
  const { face, quad } = land;
  for (const [x] of shedSites) {
    const front = (d: number, h: number): Point => [x + d, h, -76];
    const back = (d: number, h: number): Point => [x + d, h, -79];
    quad(front(-1.3, 0), front(1.3, 0), front(1.3, 1), front(-1.3, 1), 0xffe3ab);
    face(front(-1.3, 1), front(1.3, 1), front(0, 1.6), 0xffe3ab);
    quad([x - 1, 0, -75.98], [x + 1, 0, -75.98], [x + 1, 0.85, -75.98], [x - 1, 0.85, -75.98], 0x4c3829);
    for (const d of [-1.3, 1.3]) {
      quad(front(d, 0), back(d, 0), back(d, 1), front(d, 1), 0xceaa78);
      quad(front(d, 1), front(0, 1.6), back(0, 1.6), back(d, 1), d < 0 ? 0xd28351 : 0xa45031);
    }
  }
  return land;
}

function* valley(crown: THREE.IcosahedronGeometry) {
  const land = batch(true);
  const { face, quad, mesh } = land;
  let seed = 41;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const creek = (z: number) => {
    const t = ((z + 37) * PI) / 32;
    return -8 - 5 * sin(t) + 1.8 * sin(2 * t) - 6 * ((1 + cos(((z + 54) * PI) / 32)) / 2) ** 6;
  };
  const { tree } = brazilTrees(land, random, crown);
  for (let z = -96; z < 96; z += 6) {
    if (z % 24 === 0) yield;
    for (let x = -96; x < 96; x += 8) {
      const corner = (u: number, v: number): Point => [
        u === 96 || u === -96 ? u : u + 2 * sin((v * PI) / 24),
        0,
        v === 96 || v === -96 ? v : v + 1.4 * cos((u * PI) / 16),
      ];
      const a = corner(x, z),
        b = corner(x, z + 6),
        c = corner(x + 8, z + 6),
        d = corner(x + 8, z);
      face(a, b, c, 0x799439, 0.8 + 0.28 * random());
      face(a, c, d, 0x799439, 0.8 + 0.28 * random());
    }
  }
  for (let z = -96; z < 96; z++) {
    if (z % 16 === 0) yield;
    const bank = (v: number, dx: number): Point => [creek(v) + dx, 0.03, v];
    const bands = [-1.52, -1.23, -0.92, 0.93, 1.14, 1.31];
    [0x526732, 0x457a72, 0x398d98, 0x70b6ae, 0xd3b067].forEach((color, i) => {
      const a = bands[i]!,
        b = bands[i + 1]!;
      quad(bank(z, a), bank(z + 1, a), bank(z + 1, b), bank(z, b), color, 0.96 + 0.08 * random());
    });
  }
  yield;
  const bridge = creek(-24);
  const roadZ = (d: number) => -24 - 0.24 * d - 0.025 * Math.max(0, d - 24, -48 - d) ** 2;
  for (const [a, b, y, color] of [
    [-60, -56, 0.018, 0xc79955],
    [-56, -52, 0.018, 0xc79955],
    [-52, -48, 0.018, 0xc79955],
    [-48, -2, 0.018, 0xc79955],
    [2, 24, 0.018, 0xc79955],
    [24, 28, 0.018, 0xc79955],
    [28, 32, 0.018, 0xc79955],
    [32, 36, 0.018, 0xc79955],
  ] as const) {
    const road = (d: number, w: number): Point => [bridge + d, y, roadZ(d) + w];
    if (a === -60) face(road(a, 0), road(b, 0.42), road(b, -0.42), color);
    else if (b === 36) face(road(a, -0.42), road(a, 0.42), road(b, 0), color);
    else quad(road(a, -0.42), road(a, 0.42), road(b, 0.42), road(b, -0.42), color);
  }
  quad([6, 0.01, -82], [6, 0.01, -58], [41, 0.01, -58], [41, 0.01, -82], 0xb8bc50);
  tree(22, -76, 1.3, true);
  tree(23.5, -77, 1.1, true);
  for (let i = 0; i < 455; i++) {
    if (i % 8 === 0) yield;
    const z = random() * 188 - 94,
      x = i < 65 ? creek(z) + (random() < 0.5 ? -1 : 1) * (2.8 + random() * 2) : random() * 188 - 94;
    if (
      Math.abs(x - creek(z)) < 2.8 ||
      Math.abs(z + 24 + 0.24 * (x - bridge)) < 2 ||
      (z < -52 && z > -82 && x > 5 && x < 43) ||
      (Math.abs(x) < 8 && z > -78 && z < 4)
    )
      continue;
    const size = 0.37 + random() * 0.75;
    for (let j = 0; j < 4; j++)
      tree(x + random() * 2 - 1, z + random() * 1.6 - 0.8, size * (0.6 + 0.5 * random()), j === 0 && i % 16 === 0);
  }
  for (const d of [-60, 36]) {
    const x = bridge + d;
    const z = roadZ(d);
    tree(x, z, 1.55);
    tree(x - 0.9, z + 0.48, 1.22);
    tree(x + 0.65, z + 0.86, 1.36);
    tree(x + 0.42, z - 0.76, 1.08);
  }
  yield;
  // The nine tiles share this draw range. Trim the proxy faces together when the maps arrive.
  const shedStart = land.vertices.length / 3;
  shedProxies(land);
  return { land: yield* mesh(true), bridge, shedStart };
}

export function brazilLandscape(scene: THREE.Scene, scale = 1, landscape?: SceneryGroup) {
  return finishBuild(buildBrazilLandscape(scene, scale, landscape));
}

export function* buildBrazilLandscape(scene: THREE.Scene, scale = 1, landscape?: SceneryGroup) {
  const sky = yield* skyline();
  const width = tile * scale;
  const tiles: (typeof sky)[] = [];
  let land: typeof sky | undefined;
  let crossing: ReturnType<typeof creekBridge> | undefined;
  let crown: THREE.IcosahedronGeometry | undefined;
  let attached = false;
  const sheds: THREE.InstancedMesh[] = [];
  let cancel: (() => void) | undefined;
  function dispose() {
    cancel?.();
    for (const row of sheds) row.dispose();
    scene.remove(sky, ...tiles);
    for (const part of [sky, land, crossing]) {
      part?.geometry.dispose();
      part?.material.dispose();
    }
  }
  try {
    sky.geometry.computeBoundingSphere();
    yield;
    crown = new THREE.IcosahedronGeometry(1);
    const terrain = yield* valley(crown);
    land = terrain.land;
    yield;
    land.geometry.computeBoundingSphere();
    yield;
    crossing = creekBridge(terrain.bridge);
    land.add(crossing);
    sky.scale.setScalar(scale);
    land.scale.setScalar(scale);
    for (let i = 0; i < 9; i++) tiles.push(land.clone());
    scene.add(sky, ...tiles);
    cancel = landscape?.whenReady(kit => {
      terrain.land.geometry.setDrawRange(0, terrain.shedStart);
      for (const tile of tiles) {
        const row = kit.batch('shed', shedSites);
        tile.add(row);
        sheds.push(row);
      }
    });
    attached = true;
  } finally {
    crown?.dispose();
    if (!attached) dispose();
  }
  return {
    move(camera: THREE.Camera) {
      sky.position.copy(camera.position);
      for (const [i, part] of tiles.entries()) {
        part.position.set(
          (Math.round(camera.position.x / width) + (i % 3) - 1) * width,
          0,
          (Math.round(camera.position.z / width) + Math.floor(i / 3) - 1) * width,
        );
      }
    },
    dispose,
  };
}
