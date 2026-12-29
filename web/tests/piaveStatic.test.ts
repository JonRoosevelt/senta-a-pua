import * as THREE from 'three';
import { expect, it } from 'vitest';
import { preparePiaveBatch } from '../src/world/piaveStatic.ts';

function frustum(x: number, halfWidth = 2) {
  const camera = new THREE.OrthographicCamera(-halfWidth, halfWidth, 2, -2, 1, 20);
  camera.position.set(x, 0, 10);
  camera.updateMatrixWorld();
  return new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
  );
}

it('keeps off-camera Piave casters and restores scene counts, transforms and tints', () => {
  const parent = new THREE.Group();
  parent.position.x = 100;
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 3);
  parent.add(mesh);
  for (let i = 0; i < 3; i++) {
    mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i * 10, 0, 0));
    mesh.setColorAt(i, new THREE.Color(i / 2, 0, 0));
  }
  const update = preparePiaveBatch(mesh);
  const bounds = mesh.boundingSphere!.clone();
  const read = () => Array.from({ length: mesh.count }, (_, i) => {
    const matrix = new THREE.Matrix4();
    const color = new THREE.Color();
    mesh.getMatrixAt(i, matrix);
    mesh.getColorAt(i, color);
    return [matrix.elements[12], color.r];
  });
  const shadow = () => {
    (mesh.onBeforeShadow as () => void)();
    const result = read();
    (mesh.onAfterShadow as () => void)();
    return result;
  };

  update(frustum(97.75), frustum(120));
  expect(shadow()).toEqual([[20, 1]]);
  expect(read()).toEqual([[20, 1], [0, 0]]);
  update(frustum(200), frustum(120));
  expect(mesh.visible && mesh.castShadow).toBe(true);
  expect(shadow()).toEqual([[20, 1]]);
  expect(mesh.count).toBe(0);
  const version = mesh.instanceMatrix.version;
  update(frustum(120), frustum(120));
  expect(mesh.instanceMatrix.version).toBe(version);
  expect(read()).toEqual([[20, 1]]);
  update(frustum(200), null);
  expect(mesh.visible).toBe(false);
  update(frustum(110, 15), null);
  expect(mesh.visible).toBe(true);
  expect(mesh.castShadow).toBe(false);
  expect(read()).toEqual([[0, 0], [10, 0.5], [20, 1]]);
  expect(mesh.boundingSphere).toEqual(bounds);
});

it('uploads the new view prefix when the previous shadow pass blocks the main mesh upload', () => {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 3);
  for (let i = 0; i < 3; i++) {
    mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i * 10, 0, 0));
    mesh.setColorAt(i, new THREE.Color(i / 2, 0, 0));
  }
  const update = preparePiaveBatch(mesh);
  const cast = () => {
    (mesh.onBeforeShadow as () => void)();
    (mesh.onAfterShadow as () => void)();
  };
  const checkUpload = (x: number) => {
    const upload = mesh.children.find(child => child.visible) as THREE.InstancedMesh;
    expect(upload).toBeInstanceOf(THREE.InstancedMesh);
    expect(upload.frustumCulled).toBe(false);
    expect(upload.material).toEqual([]);
    expect(upload.count).toBe(0);
    expect(upload.instanceMatrix).toBe(mesh.instanceMatrix);
    expect(upload.instanceColor).toBe(mesh.instanceColor);
    expect(upload.instanceMatrix.array[12]).toBe(x);
    expect(upload.instanceColor!.array[0]).toBe(x / 20);
    expect(mesh.count).toBe(1);
    expect(mesh.castShadow).toBe(false);
  };

  update(frustum(0), frustum(20));
  cast();
  expect(mesh.instanceMatrix.array[12]).toBe(20);
  update(frustum(0), frustum(50));
  checkUpload(0);
  update(frustum(0), frustum(50));
  expect(mesh.children.some(child => child.visible)).toBe(false);

  update(frustum(50), frustum(20));
  cast();
  expect(mesh.count).toBe(0);
  update(frustum(10), null);
  checkUpload(10);
});

it('retains the whole tree cell at its far edge and drops distant cells', () => {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 3);
  [1, 159, 350].forEach((x, i) => mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, 0, 0)));
  const update = preparePiaveBatch(mesh, 160);
  update(frustum(161.25), null);
  expect(mesh.count).toBe(2);
  update(frustum(350), null);
  expect(mesh.count).toBe(1);
  update(frustum(1), null);
  expect(mesh.count).toBe(2);
});

it('drops only Piave scenery whose shadows cannot reach the view and restores it on turns', () => {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 4);
  [-10, -3, 0, 10].forEach((x, i) => mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, 0, 0)));
  const sun = new THREE.Vector3();
  const update = preparePiaveBatch(mesh, undefined, undefined, sun);
  const light = frustum(0, 12);
  const draw = (x: number, sunX: number, sunY = 0) => {
    const view = frustum(x);
    sun.set(sunX, sunY, 0).normalize();
    update(view, light);
    (mesh.onBeforeShadow as () => void)();
    const positions = Array.from({ length: mesh.count }, (_, i) => mesh.instanceMatrix.array[i * 16 + 12]);
    (mesh.onAfterShadow as () => void)();
    expect(mesh.count).toBe(positions.length);
    return positions;
  };

  expect(draw(0, 1)).toEqual([-3, 0, 10]);
  expect(draw(0, 1, 2)).toEqual([-3, 0]);
  expect(draw(0, -1)).toEqual([-10, -3, 0]);
  expect(draw(10, 1)).toEqual([10]);
  expect(draw(0, 1)).toEqual([-3, 0, 10]);
  update(frustum(0), null);
  expect(mesh.castShadow).toBe(false);
  expect(mesh.count).toBe(1);
  expect(mesh.instanceMatrix.array[12]).toBe(0);
});
