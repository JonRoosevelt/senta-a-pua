import * as THREE from 'three';
import { createRng } from '../core/rng.ts';

export function groundDetailMap(random: () => number): THREE.DataTexture {
  const size = 256;
  const pixels = new Uint8ClampedArray(size * size * 4).fill(128);
  function stroke(channel: number, x: number, z: number, angle: number, length: number, width: number, tone: number) {
    const dx = Math.cos(angle), dz = Math.sin(angle);
    for (let i = 0; i < length; i++) {
      const radius = width * Math.sin(Math.PI * (i + 0.5) / length);
      for (let j = -Math.floor(radius); j <= radius; j++) {
        const u = Math.round(x + dx * i - dz * j) & (size - 1);
        const v = Math.round(z + dz * i + dx * j) & (size - 1);
        const k = 4 * (v * size + u) + channel;
        pixels[k] = pixels[k]! + tone * (1 - Math.abs(j) / (radius + 1));
      }
    }
  }

  for (let i = 0; i < 4300; i++) {
    const x = random() * size, z = random() * size;
    const angle = random() * Math.PI * 2;
    const tone = (random() - 0.5) * 195;
    // R stores grass tufts, G gravel, B pine litter and A larger patches of wear.
    for (let blade = -1; blade <= 1; blade++) {
      stroke(0, x, z, 0.6 + angle * 0.12 + blade * 0.4, 2 + random() * 5, 0, tone);
    }
    stroke(1, x, z, angle, 1 + random() * 3, 1.6, tone);
    stroke(2, x, z, angle, 3 + random() * 9, 0, tone);
    if (i < 680) stroke(3, x, z, angle, 8 + random() * 36, 2 + random() * 8, tone * 0.64);
  }
  const map = new THREE.DataTexture(new Uint8Array(pixels.buffer), size, size);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}

let soilMap: THREE.DataTexture | undefined;

export function applyGroundDetail(material: THREE.MeshStandardMaterial, surface: 'soil' | 'valley' | 'road' | 'ballast' | 'furrows') {
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key + '|soil-v1-' + surface;
  if (surface === 'road' || surface === 'furrows') material.defines = { ...material.defines, USE_UV: '' };
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    soilMap ??= groundDetailMap(createRng(194411).next);
    shader.uniforms.uSoilMap = { value: soilMap };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uSoilMap;')
      .replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        vec3 soilPos = ${surface === 'valley' ? 'vWorldPos' : 'vMistWorldPos'};
        float soilDist = length(cameraPosition - soilPos);
        vec4 clods = texture2D(uSoilMap, mat2(0.8, 0.6, -0.6, 0.8) * soilPos.xz / 147.0) - 0.5;
        vec4 grain = texture2D(uSoilMap, (soilPos.xz + clods.aa * 1.6) / 32.0) - 0.5;
        float wear = clods.a + grain.a * 0.54;
        float grit = ${surface === 'road' || surface === 'ballast' ? 'grain.g' : 'mix(grain.r, grain.g, 0.46)'};
        float closeUp = 1.0 - smoothstep(85.0, 430.0, soilDist);
        float patches = 1.0 - smoothstep(320.0, 960.0, soilDist);
        ${surface === 'valley' ? 'patches *= 0.36; closeUp *= 0.32;' : ''}
        diffuseColor.rgb *= 1.0 + patches * wear * vec3(0.54, 0.43, 0.29)
          + closeUp * (grit * 0.94 + clods.r * 0.29 + grain.a * 0.34);
        ${surface === 'furrows' ? `
          float rowFade = (1.0 - smoothstep(0.9, 3.2, fwidth(vUv.x))) * patches;
          float rows = sin(vUv.x * 1.05 + clods.a * 0.64);
          diffuseColor.rgb *= 0.85 + rowFade * vUv.y * (0.25 - rows * rows - 0.55 * rows);
        ` : ''}
        ${surface === 'road' ? `
          float across = abs(vUv.x + clods.a * 0.07);
          float shoulder = smoothstep(0.61, 0.99, across + wear * 0.35);
          float rut = 1.0 - smoothstep(0.04, 0.14, abs(across - 0.24));
          diffuseColor.rgb *= 1.0 - shoulder * vec3(0.38, 0.29, 0.44) - rut * 0.21 * closeUp;
        ` : ''}
      `);
  };
}

export function treeFloor(
  trees: THREE.InstancedMesh,
  height: (x: number, z: number) => number,
  season: 'coast' | 'autumn' | 'winter',
  mist: (material: THREE.MeshStandardMaterial) => void,
) {
  const rng = createRng(194412 + trees.count);
  const matrix = new THREE.Matrix4();
  const point = new THREE.Vector3();
  const vertices = trees.geometry.getAttribute('position');
  const feet = new Map<string, THREE.Vector3>();
  for (let i = 0; i < vertices.count; i++) {
    if (vertices.getY(i) !== 0) continue;
    point.fromBufferAttribute(vertices, i);
    feet.set(point.x + ',' + point.z, point.clone());
  }
  const coast = season === 'coast', winter = season === 'winter';
  const litter: number[] = [], shade: number[] = [], blades: number[] = [], colors: number[] = [];
  const tip = new THREE.Color();
  for (let i = 0; i < trees.count; i++) {
    trees.getMatrixAt(i, matrix);
    const x = matrix.elements[12], z = matrix.elements[14], scale = matrix.elements[5];
    // Set the lowest support against the downhill face without tilting the crown.
    let sink = 0;
    for (const foot of feet.values()) {
      point.copy(foot).applyMatrix4(matrix);
      sink = Math.max(sink, point.y - height(point.x, point.z) + 0.015);
    }
    matrix.elements[13] -= sink;
    trees.setMatrixAt(i, matrix);

    const phase = rng.range(0, Math.PI * 2);
    const radius = scale * rng.range(2.4, coast ? 5.6 : 3.9);
    const y = height(x, z) + (winter ? 0.085 : 0.045);
    const rim = Array.from({ length: 8 }, (_, j) => {
      const angle = phase + j * Math.PI / 4;
      const r = radius * rng.range(0.55, 1.32);
      const px = x + Math.cos(angle) * r, pz = z + Math.sin(angle) * r;
      return [px, height(px, pz) + 0.04, pz];
    });
    rim.forEach((v, j) => {
      litter.push(x, y, z, ...rim[(j + 1) % rim.length]!, ...v);
      shade.push(0.025, 0.016, 0.006, rng.range(0.68, 0.94), 0.13, 0.08, 0.024, 0, 0.13, 0.09, 0.035, 0);
    });

    if (rng.next() > (coast ? 0.78 : winter ? 0.28 : 0.55)) continue;
    const golden = coast && rng.next() < 0.54;
    const count = coast ? rng.int(6, 15) : rng.int(2, 6);
    const distance = golden ? 6.5 : 2.4;
    const cx = x + Math.cos(phase) * distance, cz = z + Math.sin(phase) * distance;
    for (let j = 0; j < count; j++) {
      const along = golden ? (Math.floor(j / 4) - 1) * 5 : 0;
      const tx = cx + rng.range(-2.2, 2.2) + Math.sin(phase) * along;
      const tz = cz + rng.range(-1.5, 1.5) - Math.cos(phase) * along;
      const h = rng.range(0.38, golden ? 2.15 : winter ? 0.74 : 1.15);
      tip.setHex(golden ? 0xffcf63 : winter ? 0xab8149 : coast ? 0x97a53b : 0xb9a246).multiplyScalar(rng.range(0.6, 1.2));
      for (let k = 0; k < 6; k++) {
        const a = k * 2.4;
        const dx = Math.cos(a) * h, dz = Math.sin(a) * h;
        const bx = tx + dx * 0.22, bz = tz + dz * 0.22;
        const by = Math.min(height(bx - dz * 0.12, bz + dx * 0.12), height(bx + dz * 0.12, bz - dx * 0.12));
        blades.push(bx - dz * 0.12, by - 0.05, bz + dx * 0.12,
          bx + dz * 0.12, by - 0.05, bz - dx * 0.12,
          bx + dx * 0.38, by + h * rng.range(0.55, 1), bz + dz * 0.38);
        colors.push(0.054, 0.053, 0.009, 0.054, 0.053, 0.009, tip.r, tip.g, tip.b);
      }
    }
  }
  const group = new THREE.Group();
  for (const grass of [false, true]) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(grass ? blades : litter, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(grass ? colors : shade, grass ? 3 : 4));
    geometry.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 1, transparent: !grass, depthWrite: grass,
      side: grass ? THREE.DoubleSide : THREE.FrontSide,
    });
    mist(material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = trees.name + (grass ? '-grass' : '-litter');
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}
