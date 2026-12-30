import * as THREE from 'three';

type Surface = 'bank' | 'limestone' | 'dust' | 'timber';
const maps = new Map<Surface, Promise<THREE.Texture>>();

export function crossingMaterial(surface: Surface, color?: number) {
  const material = new THREE.MeshStandardMaterial({
    color: color ?? 0xffffff, vertexColors: color === undefined, flatShading: true, roughness: 0.92,
  });
  if (typeof document === 'undefined') return material;
  let request = maps.get(surface);
  if (!request) {
    request = new THREE.TextureLoader().loadAsync('./assets/' + surface + '.png').then(map => {
      map.colorSpace = THREE.SRGBColorSpace;
      if (surface !== 'timber') map.wrapS = THREE.RepeatWrapping;
      if (surface === 'bank') map.wrapT = THREE.RepeatWrapping;
      return map;
    });
    maps.set(surface, request);
    request.catch(() => maps.delete(surface));
  }
  void request.then(map => {
    material.color.setHex(0xffffff);
    material.vertexColors = false;
    material.map = map;
    material.needsUpdate = true;
  }, () => {});
  return material;
}

export function projectStone(geometry: THREE.BufferGeometry, start = 0, pier = false) {
  const p = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv') ?? new THREE.BufferAttribute(new Float32Array(p.count * 2), 2);
  for (let i = start; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const top = Math.abs(normal.getY(i)) > 0.7;
    const u = Math.abs(normal.getX(i)) > 0.7 ? z : x;
    if (pier) uv.setXY(i, 0.5 + u / 16, top ? 0.58 + z / 32 : Math.max(0.005, (y + 7.5) / 16));
    else uv.setXY(i, u / 8, (top ? z : y) / 8);
  }
  geometry.setAttribute('uv', uv);
}

export function timber(w: number, h: number, d: number, band: number, color: number) {
  const box = new THREE.BoxGeometry(w, h, d);
  const p = box.getAttribute('position'), uv = box.getAttribute('uv'), n = box.getAttribute('normal');
  const tint = new THREE.Color(color);
  const colors = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) / w + 0.5, y = p.getY(i) / h + 0.5, z = p.getZ(i) / d + 0.5;
    const side = n.getX(i) !== 0, top = n.getY(i) !== 0;
    const vertical = h > Math.max(w, d) && !top;
    const across = d > w && n.getZ(i) === 0;
    let s = side ? z : x, t = top ? z : y;
    if (vertical || (top && across)) [s, t] = [t, s];
    uv.setXY(i, (5 + 246 * s) / 256, 1 - (64 * band + 4 + 56 * t) / 256);
    tint.toArray(colors, i * 3);
  }
  box.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return box;
}
