import * as THREE from 'three';

export function winterFlock() {
  const geometry = new THREE.BufferGeometry();
  const xyz: number[] = [],
    colors: number[] = [],
    weights: number[] = [],
    indices: number[] = [];
  const ivory = new THREE.Color(0xe9dfca),
    shade = new THREE.Color(0xb9a58c),
    eye = new THREE.Color(0x392c22),
    bill = new THREE.Color(0xb67735);
  function vertex(x: number, y: number, z: number, c: THREE.Color, weight = 0) {
    xyz.push(x, y, z);
    colors.push(c.r, c.g, c.b);
    return weights.push(weight) - 1;
  }
  function join(a: number[], b: number[], reverse = false) {
    a.forEach((v, i) => {
      const j = (i + 1) % a.length;
      const strip = [v, a[j]!, b[j]!, v, b[j]!, b[i]!];
      indices.push(...(reverse ? strip.reverse() : strip));
    });
  }
  for (let i = 0; i < 4; i++) {
    const x = [0, -4, 5, -9][i]!,
      z = -3.8 * i;
    let last: number[] = [];
    for (const [depth, y, width, height] of [
      [-0.6, 0.035, 0.065, 0.016],
      [-0.35, 0, 0.165, 0.11],
      [-0.08, 0, 0.22, 0.175],
      [0.18, 0.025, 0.165, 0.134],
      [0.34, 0.075, 0.075, 0.058],
      [0.68, 0.084, 0.048, 0.045],
      [0.77, 0.095, 0.082, 0.075],
      [0.85, 0.092, 0.068, 0.056],
      [0.885, 0.084, 0.055, 0.034],
      [1, 0.075, 0.015, 0.009],
    ] as const) {
      const ring = Array.from({ length: 6 }, (_, k) => {
        const angle = (k * Math.PI) / 3;
        return vertex(
          x + width * Math.cos(angle),
          y + height * Math.sin(angle),
          z + depth,
          depth > 0.85 ? bill : k > 3 ? shade : ivory,
        );
      });
      if (last.length) join(last, ring);
      if (!last.length || depth === 1)
        for (let k = 1; k < 5; k++)
          indices.push(ring[0]!, ring[depth === 1 ? k : k + 1]!, ring[depth === 1 ? k + 1 : k]!);
      last = ring;
    }
    for (const s of [-1, 1]) {
      const e = vertex(x + s * 0.083, 0.119, z + 0.77, eye);
      vertex(x + s * 0.083, 0.103, z + 0.753, eye);
      vertex(x + s * 0.083, 0.088, z + 0.77, eye);
      vertex(x + s * 0.083, 0.103, z + 0.787, eye);
      indices.push(...(s > 0 ? [e, e + 2, e + 1, e, e + 3, e + 2] : [e, e + 1, e + 2, e, e + 2, e + 3]));
      let root: number[] = [];
      for (const [span, front, back, arch, thickness, w] of [
        [0.06, 0.35, -0.35, 0.025, 0.041, 0],
        [0.61, 0.26, -0.32, 0.08, 0.048, 0.43],
        [1.04, 0.085, -0.37, 0.062, 0.032, 0.76],
        [1.4, -0.31, -0.4, 0, 0.008, 1],
      ] as const) {
        const section = [
          vertex(x + s * span, arch, z + front, ivory, w),
          vertex(x + s * span, arch + thickness, z + front * 0.65 + back * 0.35, ivory, w),
          vertex(x + s * span, arch, z + back, ivory, w),
          vertex(x + s * span, arch - thickness, z + front * 0.65 + back * 0.35, shade, w),
        ];
        if (root.length) join(root, section, s > 0);
        if (span === 1.4) {
          const [a, b, c, d] = section as [number, number, number, number];
          indices.push(...(s > 0 ? [a, c, b, a, d, c] : [a, b, c, a, c, d]));
        }
        root = section;
      }
    }
  }
  const positions = new THREE.Float32BufferAttribute(xyz, 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', positions);
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 22);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true }));
  mesh.name = 'winter_geese';
  function pose(time: number) {
    const count = weights.length / 4;
    for (let i = 0; i < 4; i++) {
      const bob = 0.5 * Math.sin(i + time * 2),
        flap = 0.83 * Math.sin(time * 17 + i * 1.7);
      for (let j = i * count; j < (i + 1) * count; j++)
        positions.setY(j, xyz[j * 3 + 1]! + bob + weights[j]! * flap);
    }
    positions.needsUpdate = true;
  }
  function fly(time: number) {
    const turn = time * 0.21;
    mesh.position.set(-1133 + 30 * Math.cos(turn), 4 + Math.sin(turn), 270 + 74 * Math.sin(turn));
    mesh.rotation.y = Math.atan2(-30 * Math.sin(turn), 74 * Math.cos(turn));
    pose(time);
  }
  fly(0);
  return { mesh, fly, pose };
}
