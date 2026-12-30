import * as THREE from 'three';

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const band = (x: number, width: number) => clamp(1 - Math.abs(x) / width);
const edge = (x: number, width: number, fade: number) => clamp((width + fade / 2 - Math.abs(x)) / fade);
const { abs, sin, floor, min } = Math;

export function apronMap() {
  const data = new Uint8Array(512 * 512 * 4);
  let seed = 1944;
  for (let j = 0; j < 512; j++)
    for (let i = 0; i < 512; i++) {
      const x = min(247, Math.max(8, i % 256)) - 8;
      const y = min(247, Math.max(8, j % 256)) - 8;
      const u = x / 239,
        v = y / 239;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const grain = seed / 4294967296 - 0.5;
      let light,
        dust = 0;
      if (j < 256) {
        const t = (v - 0.44) / 0.56;
        if (i < 256) {
          const d = abs(u - 0.5),
            k = d - 0.368 * t;
          light = 222 + 5 * sin(u * 18 + v) - 13 * d;
          if (t >= 0) {
            light +=
              15 * band(k - 0.052 * t, 0.082 * t + 0.004) -
              32 * band(k, 0.076 * t + 0.006) -
              17 * band(d - 0.19 * t, 0.054 * t + 0.005) -
              12 * band(d - 0.5 + 0.18 * t, 0.07);
            light -= 22 * band(t, 0.105);
          } else light += 13 * band(d + t * 0.92, 0.11) - 20 * band(d, 0.045);
          light += 29 * band(u - 0.491, 0.005) - 90 * edge(d, 0.0045, 0.003) - 22 * band(d, 0.023);
        } else {
          const s = 5.2 * u,
            p = s - floor(s),
            q = min(p, 1 - p);
          const a = floor(s) % 2 ? 1 - p : p;
          const b = t < 0 ? 1 + (t * 0.56) / 0.44 : t;
          light = (t < 0 ? 216 + 34 * (1 - b) ** 4 : 219) + 6 * sin(s * 3);
          light -= 18 * band(a - 0.82 * b, 0.25 * b + 0.025) + 12 * band(1 - a - 0.58 * b, 0.21 * b + 0.02);
          light += 9 * band(a - 0.98 * b, 0.14 * b + 0.025) - 14 * band(b - 0.09 * p * (1 - p), 0.06);
          light -= 43 * band(q, 0.021) + 19 * band(q - 0.022, 0.014);
          light += 17 * band(p - 0.041, 0.022);
          if (t >= 0)
            light -=
              (17 * band(p - 0.079, 0.027) + 12 * band(p - 0.91, 0.019) + 8 * band(p - 0.12, 0.012)) *
              clamp(1.4 - t * 1.7);
        }
        light -= 38 * band(t, 0.031);
        if (abs(t - 0.028) < 0.005 && x % 4 < 2) light += 28;
        if (t > 0.88) {
          light -= 49 * clamp((t - 0.907) * 53);
          dust = 17 * clamp((t - 0.9) * 10) * clamp(0.4 + grain * 1.9 + 0.3 * sin(47 * u));
        }
      } else if (i < 256) {
        const end = x >= 168;
        const f = end ? clamp((x - 176) / 63) : clamp(x / 159);
        const h = (1 - v) * 3;
        const row = min(2, floor(h)),
          joint = 0.5 + (row === 1 ? 0.28 / 1.8 : 0);
        const a = end ? 1 : abs(f - joint);
        const b = min(f, 1 - f),
          pinch = min(a, b);
        const r = h - row + 0.033 * sin(f * 12) * sin(f * Math.PI) - 0.055 * band(pinch, 0.072);
        const seam = min(abs(r), abs(1 - r));
        light = 222 + 8 * row + 6 * sin(14 * f + row) - 18 * (1 - r);
        light -= 61 * edge(seam, 0.047, 0.05) + 26 * band(seam, 0.19);
        light += 17 * band(r - 0.19, 0.135);
        light -=
          72 * band(a, 0.026) + 24 * band(pinch, 0.076) + 29 * band(pinch - 0.14 * seam, 0.027) * band(seam, 0.43);
        if (row === 2 && r > 0.58) light += 65 * band(1 - r, 0.12);
        if (row === 0) light -= 22 * band(h, 0.36);
        dust = 10 * clamp(r - 0.36);
      } else {
        const f = clamp(y / 159),
          d = min(u, 1 - u),
          e = min(f, 1 - f);
        light = 244 - 78 * band(u - 0.5, 0.022) - 17 * band(u - 0.5, 0.07) - 22 * band(e, 0.1);
        light -= 27 * band(d - 0.07 - e * 0.23, 0.025) * band(e, 0.31) + 30 * band(d, 0.07);
        light += 12 * band(d - 0.046, 0.025) - 38 * band(d - 0.025, 0.014);
        dust = 8 + grain * 7;
        if (x >= 184 && y >= 184) {
          light = 260;
          dust = 0;
        }
      }
      const offset = (j * 512 + i) * 4;
      light += grain * 5;
      data[offset] = Math.max(0, min(255, Math.round(light + dust)));
      data[offset + 1] = Math.max(0, min(255, Math.round(light + 0.35 * dust)));
      data[offset + 2] = Math.max(0, min(255, Math.round(light - 0.45 * dust)));
      data[offset + 3] = 255;
    }
  for (let y = 0; y < 512; y++)
    for (let x = 0; x < 512; x++) {
      const sx = (x & 256) + min(247, Math.max(8, x % 256)),
        sy = (y & 256) + min(247, Math.max(8, y % 256));
      if (x !== sx || y !== sy) data.copyWithin((y * 512 + x) * 4, (sy * 512 + sx) * 4, (sy * 512 + sx + 1) * 4);
    }
  const map = new THREE.DataTexture(data, 512, 512);
  map.colorSpace = THREE.SRGBColorSpace;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

type Tent = { w: number; h: number; d: number };
function uv(
  x: number,
  y: number,
  z: number,
  nx: number,
  ny: number,
  nz: number,
  tent?: Tent,
  mirror = false,
): [number, number] {
  const px = (a: number, b: number): [number, number] => [(a + 8.5) / 512, (b + 8.5) / 512];
  if (tent) {
    const { w, h, d } = tent;
    const v = y > h ? 0.44 * (1 - (y - h) / 1.8) : 1 - (0.56 * y) / h;
    if (abs(nz) > 0.9) return px(239 * (0.5 + x / (1.04 * w)), 239 * v);
    if (abs(ny) < 0.99) return px(256 + (239 * (z + d / 2 + (0.2 + (10 - d) / 2))) / 10.4, 239 * v);
  } else {
    const u = 0.5 + (mirror ? -x : x) / 1.8;
    if (ny > 0.99 && y < 0) return px(159 * u, 256 + (239 * (0.475 - y)) / 0.95);
    if (ny > 0.1) return px(256 + 239 * u, 256 + 159 * (0.5 + z / 0.85));
    if (abs(nz) > 0.9) return px(159 * u, 256 + (239 * (0.475 - y)) / 0.95);
    if (abs(nx) > 0.9) return px(176 + 63 * (0.5 + z / 0.85), 256 + (239 * (0.475 - y)) / 0.95);
  }
  return [neutral, neutral];
}
const neutral = 480 / 512;
export const tint = { wall: 0x707554, roof: 0x888862, bag: 0x797b57 };

export function mapCanvas(part: THREE.BufferGeometry, tent?: Tent, mirror = false) {
  const pos = part.getAttribute('position'),
    normal = part.getAttribute('normal');
  const coords = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
  for (let i = 0; i < pos.count; i++) {
    const [u, v] = uv(
      pos.getX(i),
      pos.getY(i),
      pos.getZ(i),
      normal.getX(i),
      normal.getY(i),
      normal.getZ(i),
      tent,
      mirror,
    );
    coords.setXY(i, u, v);
  }
  return part.setAttribute('uv', coords);
}
export function mapNeutral(part: THREE.BufferGeometry) {
  const coords = new Float32Array(part.getAttribute('position').count * 2).fill(neutral);
  part.setAttribute('uv', new THREE.BufferAttribute(coords, 2));
}
