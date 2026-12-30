import { paintSurface } from '../render/assetRecovery.ts';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type Railway = 'piave' | 'segunda';
type Point = [number, number, number];
const { PI, cos } = Math;
const wood = 0,
  darkWood = 1,
  brick = 2,
  paint = 3,
  grille = 4,
  doors = 5,
  vents = 6;
const glass = 7,
  dust = 8,
  boards = 9,
  enamel = 10,
  paving = 11,
  steel = 12,
  rail = 13,
  boot = 14;

export function routeMaterial() {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.87, flatShading: true });
  material.color.setScalar(1 / 1.35);
  paintSurface(material, './assets/route.png', () => material.color.setScalar(1));
  return material;
}

export function routeBatch(
  geometry: THREE.BufferGeometry,
  poses: THREE.Matrix4[],
  material: THREE.MeshStandardMaterial,
) {
  const mesh = new THREE.InstancedMesh(geometry, material, poses.length);
  poses.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

export function paintRailHeads(g: THREE.BufferGeometry) {
  const count = g.getAttribute('position').count;
  const uv = new THREE.BufferAttribute(new Float32Array(count * 2), 2);
  const colors = new Float32Array(count * 3);
  const tint = new THREE.Color(0x3a3d40).multiplyScalar(1.35);
  const corners = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 0],
    [1, 1],
    [0, 1],
  ] as const;
  for (let i = 0; i < count; i++) {
    const [u, v] = corners[i % 6]!;
    atlasUV(uv, i, rail, u, v);
    tint.toArray(colors, i * 3);
  }
  g.setAttribute('uv', uv);
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function atlasUV(
  uv: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  i: number,
  tile: number,
  u: number,
  v: number,
) {
  uv.setXY(i, (128 * (tile % 4) + 4.5 + 119 * u) / 512, 1 - (64 * Math.floor(tile / 4) + 4.5 + 55 * (1 - v)) / 256);
}

function finish(g: THREE.BufferGeometry, color: number, tile: number, sides?: number, front?: number, rear?: number) {
  const uv = g.getAttribute('uv'),
    n = g.getAttribute('normal');
  const tint = new THREE.Color(color).multiplyScalar(tile === glass ? 1 : 1.35);
  const rgb = new Float32Array(uv.count * 3);
  for (let i = 0; i < uv.count; i++) {
    const face = Math.abs(n.getX(i)) > 0.99 ? (sides ?? tile)
      : n.getZ(i) < -0.99 ? (front ?? tile)
      : n.getZ(i) > 0.99 ? (rear ?? tile)
      : tile;
    let u = uv.getX(i),
      v = uv.getY(i);
    if (
      (face === wood || face === darkWood) &&
      g instanceof THREE.BoxGeometry &&
      g.parameters.height > g.parameters.width &&
      !n.getY(i)
    )
      [u, v] = [v, u];
    atlasUV(uv, i, face, u, v);
    tint.toArray(rgb, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
  return g;
}

function block(size: Point, at: Point, color: number, tile: number, sides?: number, front?: number) {
  return finish(new THREE.BoxGeometry(...size), color, tile, sides, front).translate(...at);
}

function drum(radius: number, length: number, color: number, count = 12) {
  return finish(new THREE.CylinderGeometry(radius, radius, length, count), color, steel).rotateZ(PI / 2);
}

function join(parts: THREE.BufferGeometry[]) {
  return mergeGeometries(parts.map(g => (g.index ? g.toNonIndexed() : g)))!;
}

export function railPost(line: Railway) {
  const slim = line === 'piave';
  const timber = slim ? 0x4e3a28 : 0x392d25;
  const w = slim ? 0.28 : 0.52,
    h = slim ? 6.6 : 9;
  const arm = slim ? 5.9 : 8.1;
  const parts = [
    block([w, h, w], [0, h / 2, 0], timber, wood),
    block(slim ? [1.9, 0.2, 0.2] : [4.6, 0.52, 0.46], [0, arm, 0], timber, darkWood),
  ];
  for (const sign of [-1, 1]) {
    const r = slim ? 0.08 : 0.24,
      height = slim ? 0.22 : 0.62;
    const profile = [
      [0.72, 0],
      [0.72, 0.32],
      [1, 0.36],
      [1, 0.54],
      [0.68, 0.59],
      [0.64, 0.86],
      [0.4, 1],
    ] as const;
    const cap = new THREE.LatheGeometry(
      profile.map(([x, y]) => new THREE.Vector2(x * r, y * height)),
      8,
    );
    const x = sign * (slim ? 0.72 : 1.8),
      y = slim ? 5.99 : 8.34;
    const porcelain = slim ? 0xd9d4c5 : 0xe7d9bb;
    parts.push(
      finish(new THREE.CircleGeometry(0.4 * r, 8).rotateX(-PI / 2), porcelain, paint).translate(x, y + height, 0),
    );
    parts.push(finish(cap, porcelain, paint).translate(x, y, 0));
  }
  return join(parts);
}

export function westernSignal() {
  return join([
    block([0.55, 10, 0.55], [0, 5, 0], 0xe9dcc1, wood),
    block([4.8, 1, 0.65], [0, 9, 0], 0xad3925, enamel),
    block([1.3, 1.9, 0.8], [0, 7, 0], 0x302b29, enamel),
  ]);
}

export function sleeper(line: Railway) {
  return line === 'piave'
    ? block([3.2, 0.04, 0.36], [0, 0, 0], 0x5c4332, darkWood)
    : block([3.1, 0.19, 0.34], [0, 0, 0], 0x503f31, wood);
}

type Quad = (a: Point, b: Point, c: Point, d: Point, color: number) => void;
type Section = (offset: number, height: number) => Point;

export function segundaRailSection(a: Section, b: Section, quad: Quad) {
  for (const u of [-0.86, 0.86]) {
    const l = u - 0.12,
      r = u + 0.12;
    quad(a(l, 0), b(l, 0), b(r, 0), a(r, 0), 0x423e39);
    quad(a(l, -0.1), b(l, -0.1), b(l, 0), a(l, 0), 0x583d2e);
    quad(a(r, 0), b(r, 0), b(r, -0.1), a(r, -0.1), 0x583d2e);
  }
}

function hoop(inner: number, outer: number, width: number, count: number, start: number, sweep: number, tint: number) {
  const points = [
    new THREE.Vector2(inner, -width / 2),
    new THREE.Vector2(outer, -width / 2),
    new THREE.Vector2(outer, width / 2),
    new THREE.Vector2(inner, width / 2),
    new THREE.Vector2(inner, -width / 2),
  ];
  return finish(new THREE.LatheGeometry(points, count, start, sweep), tint, steel).rotateZ(PI / 2);
}

export function sluice() {
  const y = 6.55;
  const parts = [
    block([15, 2.8, 1], [0, 1.6, 0], 0x392e27, boards),
    block([15, 0.7, 4], [0, 3.35, 0], 0xb38b66, paving),
    block([15, 0.55, 0.65], [0, 6.35, 0], 0x49382d, darkWood),
    drum(0.425, 3, 0x41332b).translate(7, y, 0),
    hoop(1.775 / cos(PI / 10), y - 4.15 - 0.071, 0.5, 10, PI / 10, 2 * PI, 0x392f28).translate(8, y, 0),
  ];
  for (let i = 0; i < 3; i++) {
    parts.push(
      block([0.34, 0.28, 4], [0, 0, 0], 0x392f28, steel)
        .rotateX((-i * PI) / 3)
        .translate(8, y, 0),
    );
  }
  for (const s of [-1, 1]) {
    parts.push(
      block([5, 3.8, 12], [s * 10, 1.9, 0], 0xa17b59, brick),
      block([5.4, 0.4, 12.4], [s * 10, 3.95, 0], 0xc39c73, paving),
      block([0.86, 3, 0.86], [s * 7, 5.15, 0], 0x46372c, wood),
    );
  }
  return join(parts);
}

function taper(g: THREE.BufferGeometry, top: number, depth: number, shift = 0) {
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) > 0) p.setXYZ(i, p.getX(i) * top, p.getY(i), p.getZ(i) * depth + shift);
  }
  g.computeVertexNormals();
  return g;
}

export function staffCar() {
  const body = 0x3d4347,
    trim = 0x827667;
  const parts = [
    block([1.64, 0.85, 2.1], [0, 0.85, 0.3], body, paint, doors),
    taper(block([1.18, 0.81, 1.47], [0, 0, 0], body, paint, vents, grille), 0.83, 1).translate(0, 0.83, -1.485),
    // Match cabin Z after Float32 rounding at both heights.
    taper(finish(new THREE.BoxGeometry(1.54, 0.69, 0.85), body, paint, undefined, undefined, boot), 0.86, 0.88, -0.051).translate(0, 0.77, 1.7749999),
    taper(finish(new THREE.BoxGeometry(1.65, 0.51, 2.1, 4, 1, 4), 0x5a5a55, glass), 0.88, 0.82, 0.065).translate(
      0,
      1.53,
      0.3,
    ),
    taper(block([1.5, 0.125, 1.8], [0, 0, 0], 0x2b2f32, paint), 0.91, 0.9).translate(0, 1.8475, 0.365),
    block([1.85, 0.12, 0.13], [0, 0.43, -2.185], trim, steel),
    block([1.85, 0.12, 0.13], [0, 0.43, 2.185], trim, steel),
  ];
  for (const z of [-1.45, 1.45]) parts.push(drum(0.09, 1.82, 0x292620, 8).translate(0, 0.42, z));
  for (const s of [-1, 1]) {
    parts.push(
      block([0.24, 0.095, 1.98], [0.89 * s, 0.4, 0], 0x83705b, dust),
      drum(0.15, 0.22, trim)
        .rotateY(PI / 2)
        .translate(0.64 * s, 0.93, -1.81),
      drum(0.112, 0.025, 0xd3be95)
        .rotateY(PI / 2)
        .translate(0.64 * s, 0.93, -1.925),
    );
    for (const z of [-1.45, 1.45]) {
      parts.push(
        finish(
          new THREE.LatheGeometry(
            [
              new THREE.Vector2(0.25, -0.17),
              new THREE.Vector2(0.385, -0.17),
              new THREE.Vector2(0.42, -0.13),
              new THREE.Vector2(0.42, 0.13),
              new THREE.Vector2(0.385, 0.17),
              new THREE.Vector2(0.25, 0.17),
            ],
            16,
          ),
          0x1a1c1e,
          steel,
        )
          .rotateZ(PI / 2)
          .translate(s * 0.9, 0.42, z),
        drum(0.278, 0.32, 0x62594d).translate(s * 0.9, 0.42, z),
        drum(0.153, 0.06, trim).translate(s * 1.04, 0.42, z),
        hoop(0.445, 0.53, 0.48, 10, 0, PI, body).translate(s * 0.83, 0.42, z),
      );
      for (const end of [-1, 1]) {
        parts.push(block([0.48, 0.085, 0.085], [s * 0.83, 0.3775, z + end * 0.4875], body, paint));
      }
    }
  }
  return join(parts);
}
