import * as THREE from 'three';

type Point = [number, number, number];
type Rect = [number, number, number, number];
const plaster: Rect = [24, 702, 1000, 345],
  tile: Rect = [24, 302, 984, 18];
const chip: Rect = [652, 952, 756, 925],
  stone: Rect = [782, 993, 882, 762],
  cream: Rect = [402, 995, 494, 758];
const shutter: Rect = [17, 997, 110, 755],
  wood: Rect = [915, 995, 1005, 755];
function surface(wear?: number[]) {
  let section = 0;
  let joint: ((p: Point) => Point) | undefined;
  const positions: number[] = [],
    uv: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  function face(points: Point[], rect: Rect, tint = 0xffffff, base = 0xcbb189, light = 1) {
    const [l, b, r, t] = rect;
    const c = new THREE.Color(tint),
      k = new THREE.Color(base);
    const start = positions.length / 3;
    points.forEach((p, i) => {
      positions.push(...(joint ? joint(p) : p));
      colors.push((light * c.r) / k.r, (light * c.g) / k.g, (light * c.b) / k.b);
      uv.push(
        (i === 2 && points.length === 3 ? (l + r) / 2 : i === 1 || i === 2 ? r : l) / 1024,
        (i < 2 ? b : t) / 1024,
      );
      if (i >= 2) indices.push(start, start + i - 1, start + i);
    });
  }
  function slab(
    w: number,
    y: number,
    h: number,
    d: number,
    rect: Rect,
    color: number,
    base: number,
    top = rect,
    x = 0,
    z = 0,
  ) {
    const a = x - w / 2,
      b = x + w / 2,
      l = z - d / 2,
      r = z + d / 2,
      u = y + h;
    const ring: Point[] = [
      [a, y, r],
      [b, y, r],
      [b, y, l],
      [a, y, l],
    ];
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % 4]!;
      face([p, q, [q[0], u, q[2]], [p[0], u, p[2]]], rect, color, base, 0.85);
    });
    face(
      ring.map(([x, , z]) => [x, u, z]),
      top,
      color,
      base,
    );
    if (y > 0) face(ring.reverse(), rect, color, base, 0.47);
  }
  function masonry(w: number, h: number, d: number, color: number, x = 0, z = 0) {
    for (const side of [-1, 1])
      for (const turn of [false, true]) {
        const length = turn ? d : w;
        const pt = (a: number, y: number): Point =>
          turn ? [x + (side * w) / 2, y, z - side * a] : [x + side * a, y, z + (side * d) / 2];
        const sections = Math.ceil(length / 10);
        for (let i = 0; i < sections; i++) {
          const a = length * (i / sections - 0.5),
            b = a + length / sections;
          const foot = Math.min(0.57, h * 0.28);
          const l = pt(a, foot),
            r = pt(b, foot);
          const width = wear ? (length < 2 ? 0 : wear[section++]!) : 0.38;
          if (!width) {
            face([pt(a, 0), pt(b, 0), r, l], [24, 702, 997, 639], color);
          } else {
            const end = a + (b - a) * width;
            const patch = pt(a + (b - a) * (width - 0.07), foot);
            const notch = pt(end, foot * 0.63);
            face([pt(a, 0), pt(end, 0), notch, l], chip, 0xb48261, 0xa85e42);
            face([notch, patch, l], chip, 0xb48261, 0xa85e42);
            face([pt(end, 0), pt(b, 0), r, notch], [340, 702, 997, 639], color);
            face([notch, r, patch], [340, 690, 997, 639], color);
          }
          const rim = Math.min(h * 0.07, 0.38);
          const rows = Math.ceil((h - foot - rim) / 8);
          const span = Math.min(965, Math.round((300 * (b - a) * rows) / (h - foot - rim)));

          for (let j = 0; j < rows; j++) {
            const y = foot + ((h - foot - rim) * j) / rows,
              u = foot + ((h - foot - rim) * (j + 1)) / rows;
            const left = 24 + ((193 * j + 137 * i) % (975 - span));
            face([pt(a, y), pt(b, y), pt(b, u), pt(a, u)], [left, j === 0 ? 688 : 611, left + span, 345], color);
          }
          face(
            [pt(a, h - rim), pt(b, h - rim), pt(b, h), pt(a, h)],
            [24, 417, 24 + span, 391],
            color,
            0xcbb189,
            0.67,
          );
        }
      }
  }
  function finish() {
    const g = new THREE.BufferGeometry();
    g.setIndex(indices);
    for (const [key, data, size] of [
      ['position', positions, 3],
      ['uv', uv, 2],
      ['color', colors, 3],
    ] as const)
      g.setAttribute(key, new THREE.Float32BufferAttribute(data, size));
    g.computeVertexNormals();
    g.computeBoundingBox();
    return g;
  }
  return {
    face,
    slab,
    masonry,
    finish,
    miter(fn: (p: Point) => Point) {
      joint = fn;
    },
  };
}
function tower(hamlet: boolean) {
  const { masonry, slab, face, finish } = surface();
  if (hamlet) {
    masonry(8, 31.5, 8, 0xb39b7c);
    for (const s of [-1, 1]) {
      const p = (a: number, y: number): Point => [s * 4.1, y, -s * a];
      face([p(-2, 25.5), p(2, 25.5), p(2, 30.5), p(-2, 30.5)], wood, 0x56473d, 0x60422e);
      slab(0.32, 25.28, 0.22, 4.42, stone, 0xd2bd9e, 0xa28a69, stone, s * 4);
    }
    slab(9, 31.15, 0.35, 9, stone, 0x99765c, 0xa28a69);
    slab(10, 31.5, 1, 10, cream, 0xd2bd9e, 0xdfc196);
    slab(8, 32.5, 3, 8, [25, 290, 650, 54], 0x89563f, 0x9c5c44, tile);
  } else {
    masonry(6, 24, 6, 0xc3a475);
    slab(7, 24, 2, 7, stone, 0x784735, 0xa28a69);
  }
  return finish();
}
function block() {
  const { masonry, slab, face, finish } = surface([0.24, 0, 0.14, 0, 0.18, 0]);
  masonry(15, 6, 10, 0xb59b75);
  slab(16, 6, 1, 11, [24, 296, 984, 254], 0x874e37, 0x9c5c44, tile);
  for (const s of [-1, 1])
    for (const x of [-4.5, 0, 4.5, 8]) {
      const p = (a: number, y: number): Point => (x === 8 ? [7.56 * s, y, -s * a] : [x + s * a, y, 5.06 * s]);
      face([p(-0.48, 2.4), p(0.48, 2.4), p(0.48, 4.45), p(-0.48, 4.45)], shutter, 0x514b38, 0x697042);
      face([p(-0.57, 2.23), p(0.57, 2.23), p(0.57, 2.4), p(-0.57, 2.4)], cream, 0xd4bb94, 0xdfc196);
    }
  return finish();
}
function walls(enclosure: boolean) {
  // Fractions follow masonry face order, skipping narrow end caps.
  const { masonry, slab, finish, miter } = surface(
    enclosure
      ? [0, 0.19, 0, 0.12, 0.27, 0, 0, 0.15, 0, 0.21, 0.13, 0,
         0.16, 0, 0.23, 0, 0, 0.11, 0, 0.18, 0.14, 0, 0, 0.25]
      : [0.23, 0, 0.15, 0, 0.17, 0],
  );
  function wall(x: number, z: number, w: number, h: number, d: number, color: number) {
    masonry(w < 2 ? w - 0.08 : w, h - 0.18, d < 2 ? d - 0.08 : d, color, x, z);
    slab(w, h - 0.18, 0.18, d, stone, 0xd7ba8f, 0xa28a69, stone, x, z);
  }
  if (enclosure)
    for (const s of [-1, 1]) {
      miter(([x, y, z]) => [x, y, z === 19 ? Math.abs(x) - 5 : z]);
      wall(s * 24, 0, 1, 3, 38, 0xc2a17a);
      miter(([x, y, z]) => [Math.abs(x) === 24 ? s * (z + 5) : x, y, z]);
      wall(s * 15, 19, 18, 3, 1, 0xba9367);
    }
  else wall(12, 18, 22, 1.8, 0.65, 0xbfa37d);
  return finish();
}
function shed() {
  const { face, finish } = surface();
  for (const s of [-1, 1]) {
    const p = (x: number, y: number): Point => [s * x, y, s * 1.5];
    const front = (a: number, y: number, b: number, u: number) =>
      face(
        [p(a, y), p(b, y), p(b, u), p(a, u)],
        [512 + 360 * a, 700 - 350 * y, 512 + 360 * b, 700 - 350 * u],
        0xffe3ab,
      );
    if (s < 0) front(-1.3, 0, 1.3, 1);
    else {
      front(-1.3, 0, -1, 1);
      front(1, 0, 1.3, 1);
      front(-1, 0.85, 1, 1);
    }
    face([p(-1.3, 1), p(1.3, 1), p(0, 1.6)], [24, 569, 1000, 351], 0xffe3ab);
    face([p(1.3, 0), [s * 1.3, 0, -1.5 * s], [s * 1.3, 1, -1.5 * s], p(1.3, 1)], plaster, 0xceaa78);
    face(
      [p(1.3, 1), [1.3 * s, 1, -1.5 * s], [0, 1.6, -1.5 * s], p(0, 1.6)],
      [24, 302, 624, 18],
      s < 0 ? 0xd28351 : 0xa45031,
      0x9c5c44,
    );
  }
  const a: Point = [-1, 0, 1.52],
    b: Point = [1, 0, 1.52],
    c: Point = [1, 0.85, 1.52],
    d: Point = [-1, 0.85, 1.52];
  for (const [u, v] of [
    [a, b],
    [b, c],
    [c, d],
    [d, a],
  ] as const)
    face([u, v, [v[0], v[1], 1.5], [u[0], u[1], 1.5]], stone, 0x76513a, 0xa28a69);
  const e: Point = [-0.9, 0.12, 1.52],
    f: Point = [0.9, 0.12, 1.52],
    g: Point = [0.9, 0.8, 1.52],
    h: Point = [-0.9, 0.8, 1.52];
  for (const [points, tint] of [
    [[a, b, f, e], 0x846444],
    [[b, c, g, f], 0x39281d],
    [[c, d, h, g], 0x302319],
    [[d, a, e, h], 0x694831],
    [[e, f, g, h], 0x4c3829],
  ] as const)
    face([...points], stone, tint, 0xa28a69);
  return finish();
}
export function scenery(veneto: THREE.MeshStandardMaterial) {
  const material = veneto.clone();
  material.vertexColors = true;
  const geometry = {
    low: walls(false),
    enclosure: walls(true),
    tower: tower(true),
    block: block(),
    landmark: tower(false),
    shed: shed(),
  };
  function batch(kind: keyof typeof geometry, sites: readonly (readonly [number, number])[]) {
    const mesh = new THREE.InstancedMesh(geometry[kind], material, sites.length);
    const matrix = new THREE.Matrix4();
    sites.forEach(([x, z], i) => mesh.setMatrixAt(i, matrix.makeTranslation(x, 0, z)));
    mesh.name = 'scenery_' + kind;
    return mesh;
  }
  return {
    geometry,
    material,
    batch,
    dispose() {
      for (const g of Object.values(geometry)) g.dispose();
      material.dispose();
    },
  };
}
