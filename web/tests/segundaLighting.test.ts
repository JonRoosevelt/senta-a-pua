import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { buildWorldRenderState, createInitialGameState } from '../src/core/state.ts';
import { AssetLoader } from '../src/render/assetLoader.ts';
import { computeSunDirectionTuple } from '../src/render/palette.ts';
import { bakeWinterShadows, createWinterMask, winterGroundShadow } from '../src/world/segundaShadows.ts';
import { applyDecemberMist, shadeDecemberAsset } from '../src/world/segundaHorizon.ts';
import { preparePiaveBatch } from '../src/world/piaveStatic.ts';
import { THEATRE_ATMOSPHERE } from '../src/world/theatreHeights.ts';
import { PoValleyWorldScene } from '../src/world/worldScene.ts';

it('keeps unfinished briefings detached and reuses completed worlds after cached assets settle', async () => {
  const loader = new AssetLoader();
  vi.spyOn(loader, 'loadManifest').mockResolvedValue(null);
  const world = new PoValleyWorldScene(loader);
  const roots = () => world.scene.children.filter(node => ['prologue_world', 'segunda_world_root'].includes(node.name));
  expect(world.prepareTheatre('piave')).toBeNull();
  for (const chapter of ['prologue', 'segunda'] as const) {
    const cancelled = world.prepareTheatre(chapter)!;
    expect(cancelled.next().done).toBe(false);
    cancelled.return();
  }
  expect(roots()).toHaveLength(0);
  for (const [i, chapter] of (['segunda', 'prologue'] as const).entries()) {
    const build = world.prepareTheatre(chapter)!;
    let steps = 0;
    while (!build.next().done) {
      expect(roots()).toHaveLength(i);
      await Promise.resolve();
      steps++;
    }
    expect(steps).toBeGreaterThan(1);
    expect(roots()).toHaveLength(i + 1);
    expect(roots()[i]!.visible).toBe(false);
    expect(world.getTheatre()).toBe('piave');
    expect(world.prepareTheatre(chapter)).toBeNull();
    world.setTheatre(chapter);
    expect(roots()[i]!.visible).toBe(true);
    if (chapter === 'segunda') {
      const winter = world['segundaWorld']!;
      expect(winter['obstacles'].length).toBeGreaterThan(0);
      expect(winter.sceneryBatches.length).toBeGreaterThan(3);
      expect(winter.group.getObjectByName('winter_pollards')!.castShadow).toBe(true);
    }
    world.setTheatre('piave');
    expect(roots()[i]!.visible).toBe(false);
  }
  loader.dispose();
});

it('keeps the aircraft and the approach in a stable light grid and restores the Piave settings', () => {
  const loader = new AssetLoader();
  vi.spyOn(loader, 'loadManifest').mockResolvedValue(null);
  const world = new PoValleyWorldScene(loader, { shadowMapSize: 1024 });
  const frame = buildWorldRenderState(createInitialGameState(), 1);
  const camera = new THREE.PerspectiveCamera();
  const light = world['sunLight'];
  const { shadow } = light;
  const settings = () => [shadow.camera.right, shadow.camera.top, shadow.camera.far,
    shadow.camera.zoom, shadow.normalBias, shadow.bias, light.color.getHex(), light.intensity];
  const piave = settings();
  try {
    world.setTheatre('segunda');
    const sync = (y: number, z: number, yaw: number) => {
      frame.player.pos = { x: -388, y, z };
      frame.player.rotationDeg.y = yaw;
      world.syncFromState(frame, camera);
      light.updateMatrixWorld();
      shadow.updateMatrices(light);
      return shadow.getFrustum();
    };
    for (const [y, z] of [[12, -1530], [65, -1610]] as const) {
      const beam = sync(y, z, 180);
      expect(beam.containsPoint(new THREE.Vector3(-380, 0, -1350))).toBe(true);
      expect(beam.containsPoint(new THREE.Vector3(-380, 33, -1350))).toBe(true);
    }
    const church = new THREE.Vector3(-380, 0, -1350);
    expect(sync(100, -1820, 180).containsPoint(church)).toBe(false);
    const beforeBank = light.target.position.clone();
    frame.player.rotationDeg.z = 42;
    sync(100, -1820, 180);
    expect(light.target.position.distanceTo(beforeBank)).toBeLessThan(1e-6);
    for (const yaw of [0, 59, 90, 180, 239, 270]) {
      const beam = sync(120, -1820, yaw);
      const angle = THREE.MathUtils.degToRad(yaw);
      expect(beam.containsPoint(new THREE.Vector3(-388, 120, -1820))).toBe(true);
      expect(beam.containsPoint(new THREE.Vector3(-388 - 235 * Math.sin(angle), 0,
        -1820 - 235 * Math.cos(angle)))).toBe(true);
      for (const [axis, extent] of [[world['shadowRight'], shadow.camera.right], [world['shadowUp'], shadow.camera.top]] as const) {
        const cell = light.target.position.dot(axis) * shadow.mapSize.x / (2 * extent);
        expect(cell).toBeCloseTo(Math.round(cell), 6);
      }
    }
  } finally {
    world.setTheatre('piave');
    loader.dispose();
  }
  expect(settings()).toEqual(piave);
});

it('projects only visible static casters in world space and blends distant shade into the live key', () => {
  const root = new THREE.Group();
  root.position.set(3500, 0, -1750);
  root.visible = false;
  const wall = new THREE.InstancedMesh(new THREE.BoxGeometry(12, 12, 12), new THREE.MeshStandardMaterial(), 1);
  wall.castShadow = true;
  wall.setMatrixAt(0, new THREE.Matrix4().makeTranslation(40, 6, 90));
  root.add(wall);
  const hidden = wall.clone();
  hidden.position.x = -150;
  hidden.visible = false;
  root.add(hidden);
  const mask = createWinterMask();
  bakeWinterShadows(mask, root);
  const material = new THREE.MeshStandardMaterial();
  applyDecemberMist(material);
  winterGroundShadow(material, mask);
  const shader = { ...THREE.ShaderLib.standard, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0];
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  expect(shader.vertexShader).toContain('instanceMatrix * mistWorld');
  expect(shader.fragmentShader).toContain('float winterLight =');
  expect(shader.fragmentShader).toContain('mix(1.0 - winterShade, winterLight, coverage)');
  expect(shader.fragmentShader).toContain('smoothstep(260.0, 410.0, distance(cameraPosition, vMistWorldPos))');
  expect(shader.uniforms.uWinterMask!.value).toBe(mask);
  const uv = shader.uniforms.uWinterUV!.value as THREE.Vector4;
  const { width, height, data } = mask.image;
  const at = (x: number, z: number) => (data as Uint8Array)[
    Math.floor((z * uv.y + uv.w) * height) * width + Math.floor((x * uv.x + uv.z) * width)
  ]!;
  const preset = THEATRE_ATMOSPHERE.segunda;
  const [x, y, z] = computeSunDirectionTuple(preset.sunElevationDeg, preset.sunAzimuthDeg);
  expect(at(3540, -1660)).toBeGreaterThan(0);
  expect(at(3540 - 9 * x / y, -1660 - 9 * z / y)).toBeGreaterThan(0);
  expect(at(3540 + 9 * x / y, -1660 + 9 * z / y)).toBe(0);
  expect(at(3390, -1660)).toBe(0);
});

it('retains the same solid shadow under finely tessellated masonry', () => {
  const root = new THREE.Group();
  for (const segments of [1, 32]) {
    const block = new THREE.Mesh(new THREE.BoxGeometry(15, 15, 15, segments, segments, segments));
    block.castShadow = true;
    block.position.set(segments === 1 ? 0 : 120, 7.5, 0);
    root.add(block);
  }
  const mask = createWinterMask();
  bakeWinterShadows(mask, root);
  const { width, height, data } = mask.image;
  const index = (height / 2 + 4) * width + width / 2 + 7;
  expect((data as Uint8Array)[index]).toBe(255);
  expect((data as Uint8Array)[index + 40]).toBe(255);
});

it('reuses depth for translated copies while keeping separate layers for every site', () => {
  const geometry = new THREE.BoxGeometry(18, 8, 10).translate(0, 4, 0);
  geometry.computeBoundingBox();
  const reads = vi.spyOn(geometry.getAttribute('position'), 'getX');
  const houses = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial(), 4);
  houses.name = 'winter_segunda-house';
  houses.setMatrixAt(0, new THREE.Matrix4().makeTranslation(-100, 0, 0));
  houses.setMatrixAt(1, new THREE.Matrix4().makeRotationY(Math.PI / 2));
  houses.setMatrixAt(2, new THREE.Matrix4().makeScale(1, 0.5, 1));
  houses.setMatrixAt(3, new THREE.Matrix4().makeTranslation(100, 5, 20));
  const layers = shadeDecemberAsset(houses)!;
  expect(Array.from(layers)).toEqual([0, 1, 2, 3]);
  expect(reads.mock.calls.length).toBeLessThanOrEqual(3 * geometry.index!.count);
  const material = houses.material;
  const shader = { ...THREE.ShaderLib.standard, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0];
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  const texture = shader.uniforms.uWinterDepth!.value as THREE.DataArrayTexture;
  const { width, height, depth, data } = texture.image;
  expect(depth).toBe(4);
  const size = width * height;
  const pixels = data as Uint8Array;
  const first = pixels.subarray(0, size);
  expect(first.some(v => v > 0)).toBe(true);
  const matchesFirst = (layer: number) => first.every((v, i) => v === pixels[layer * size + i]);
  expect(matchesFirst(1)).toBe(false);
  expect(matchesFirst(2)).toBe(false);
  expect(matchesFirst(3)).toBe(true);
  material.dispose();
});

it('keeps baked building depth with its original site through sun, camera and shadows-off packing', () => {
  const shared = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide });
  const key = shared.customProgramCacheKey();
  const houses = new THREE.InstancedMesh(new THREE.BoxGeometry(18, 8, 10).translate(0, 4, 0), shared, 2);
  houses.name = 'winter_segunda-house';
  houses.receiveShadow = houses.castShadow = true;
  houses.setMatrixAt(0, new THREE.Matrix4().makeTranslation(-100, 0, 0));
  houses.setMatrixAt(1, new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(100, 0, 0));
  const layers = shadeDecemberAsset(houses)!;
  const update = preparePiaveBatch(houses, undefined, layers);
  const material = houses.material;
  expect(material).not.toBe(shared);
  expect(shared.customProgramCacheKey()).toBe(key);
  const shader = { ...THREE.ShaderLib.standard, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0];
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  expect(shader.uniforms.uWinterLayer!.value).toBe(layers);
  expect(shader.uniforms.uWinterCenter!.value).toEqual(new THREE.Vector3(0, 4, 0));
  const texture = shader.uniforms.uWinterDepth!.value as THREE.DataArrayTexture;
  const { width, height, depth, data } = texture.image;
  expect(depth).toBe(2);
  const middle = (height / 2) * width + width / 2;
  const pixels = data as Uint8Array;
  expect(pixels[middle]!).toBeGreaterThan(pixels[middle + width * height]!);
  expect(pixels[middle + width * height]!).toBeGreaterThan(128);
  expect(pixels[0]).toBe(0);
  const all = new THREE.Frustum();
  all.planes.forEach(plane => plane.constant = 10000);
  const right = all.clone();
  right.planes[0]!.setComponents(1, 0, 0, 0);
  update(all, right);
  expect(Array.from(layers)).toEqual([1, 0]);
  expect(houses.instanceMatrix.array[12]).toBe(100);
  update(all, null);
  expect(houses.castShadow).toBe(false);
  expect(Array.from(layers)).toEqual([0, 1]);
  update(right, right);
  expect(houses.count).toBe(1);
  expect(layers[0]).toBe(1);
  update(all, all);
  expect(Array.from(layers)).toEqual([0, 1]);
  expect(shader.vertexShader).toContain('uWinterLayer[gl_InstanceID]');
  expect(shader.vertexShader).toContain('defined(USE_INSTANCING) && defined(USE_SHADOWMAP)');
  expect(shader.fragmentShader).toContain('min(margin.x, margin.y)');
  expect(shader.fragmentShader).toContain('smoothstep(0.06, 0.20, margin.z)');
  expect(shader.fragmentShader).toContain('receiveShadow && live < 1.0');
  expect(shader.fragmentShader).toContain('mix(distant, winterLight, live)');
  expect(shader.fragmentShader).not.toContain('uWinterMask');
  const dispose = vi.spyOn(texture, 'dispose');
  material.dispose();
  expect(dispose).toHaveBeenCalledOnce();
});
