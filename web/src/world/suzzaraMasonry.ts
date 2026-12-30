import * as THREE from 'three';

export function suzzaraMasonry(H: number) {
  const parts: THREE.BufferGeometry[] = [];
  function box(w: number, h: number, d: number, x: number, y: number, z: number,
               hex: number, v0: number, v1: number, run = 4, road = false) {
    const source = new THREE.BoxGeometry(w, h, d);
    if (road) {
      const indices = Array.from(source.index!.array);
      const top = source.groups.find(group => group.materialIndex === 2)!;
      indices.splice(top.start, top.count);
      source.setIndex(indices);
    }
    const g = source.toNonIndexed();
    source.dispose();
    const p = g.getAttribute('position'), n = g.getAttribute('normal'), uv = g.getAttribute('uv');
    const color = new THREE.Color(hex);
    const rgb = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const top = n.getY(i) !== 0;
      const alongZ = n.getX(i) !== 0 || (top && d > w);
      const u = alongZ ? p.getZ(i) + z : p.getX(i) + x;
      const t = top ? (alongZ ? p.getX(i) / w : p.getZ(i) / d) : p.getY(i) / h;
      if (!run || (top && road)) uv.setXY(i, 21.5 / 256, 143.5 / 256);
      else uv.setXY(i, u / run, top ? 0.8125 + 0.09 * t : v0 + (v1 - v0) * (t + 0.5));
      color.toArray(rgb, i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    parts.push(g.translate(x, y, z));
  }
  for (const [w, d, x, z] of [
    [122, 1.6, -83, 1692], [122, 1.6, 83, 1692], [288, 1.6, 0, 2028],
    [1.6, 144, -144, 1764], [1.6, 166, -144, 1945], [1.6, 336, 144, 1860],
  ] as const) {
    box(w, 2.62, d, x, 1.31, z, 0xb29f80, 0.012, 0.742);
    box(w, 0.18, d, x, 2.71, z, 0xc3ac88, 0.755, 0.86, 6);
  }
  for (const [x, z] of [[-144,1692], [144,1692], [-144,2028], [144,2028], [-23,1692], [23,1692]] as const) {
    box(4.2, 4.4, 4.2, x, 2.2, z, 0x847154, 0.036, 0.988, 4.8);
    box(4.8, 0.5, 4.8, x, 4.5, z, 0xb29f80, 0.755, 0.86, 6);
  }
  box(32, 1.6, 16, 260, H + 0.35, 1280, 0xbba47b, 0.005, 0.486, 5, true);
  for (const side of [-1, 1]) {
    box(26, 0.83, 1.4, 260, H + 1.565, 1280 + side * 8, 0xe7d1a5, 0.755, 0.86, 6);
    box(11, 1.46, 0.5, 260, H + 0.50, 1280 + side * 8.15, 0x192329, 0, 0, 0);
    for (const x of [74, 112]) box(13, 1.1, 6, side * x, 0.55, 1871, 0x766751, 0, 0, 0);
  }
  const plane = new THREE.PlaneGeometry(32, 16, 1, 3);
  const road = plane.toNonIndexed();
  plane.dispose();
  const p = road.getAttribute('position'), uv = road.getAttribute('uv');
  const edge = new THREE.Color(0xb29b73), center = new THREE.Color(0xbba47b);
  const rgb = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const outer = Math.abs(y) === 8;
    p.setY(i, Math.sign(y) * (outer ? 8 : 6));
    uv.setXY(i, 21.5 / 256, 143.5 / 256);
    (outer ? edge : center).toArray(rgb, i * 3);
  }
  road.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
  parts.push(road.rotateX(-Math.PI / 2).translate(260, H + 1.15, 1280));
  return parts;
}
