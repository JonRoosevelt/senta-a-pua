import * as THREE from 'three';

export function preparePiaveBatch(mesh: THREE.InstancedMesh, partition?: number | ((index: number) => boolean)) {
  const cellSize = typeof partition === 'number' ? partition : undefined;
  const include = typeof partition === 'function' ? partition : undefined;
  mesh.updateWorldMatrix(true, false);
  if (!mesh.boundingSphere) mesh.computeBoundingSphere();
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();

  const cells = new Map<string | number, { bounds: THREE.Box3; indices: number[] }>();
  const matrix = new THREE.Matrix4();
  const box = new THREE.Box3();
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix);
    matrix.premultiply(mesh.matrixWorld);
    box.copy(mesh.geometry.boundingBox!).applyMatrix4(matrix);
    const key = cellSize
      ? `${Math.floor(matrix.elements[12] / cellSize)},${Math.floor(matrix.elements[14] / cellSize)}`
      : i;
    let cell = cells.get(key);
    if (!cell) {
      cell = { bounds: new THREE.Box3(), indices: [] };
      cells.set(key, cell);
    }
    cell.bounds.union(box);
    cell.indices.push(i);
  }

  const color = new THREE.Color();
  const blocks = Array.from(cells.values(), ({ bounds, indices }) => {
    const matrices = new Float32Array(indices.length * 16);
    const colors = mesh.instanceColor ? new Float32Array(indices.length * 3) : null;
    indices.forEach((index, i) => {
      mesh.getMatrixAt(index, matrix);
      matrix.toArray(matrices, i * 16);
      if (colors) {
        mesh.getColorAt(index, color);
        color.toArray(colors, i * 3);
      }
    });
    return { bounds, matrices, colors, index: indices[0]!, count: indices.length, pass: -1 };
  });

  // r174 keys uploads by object. The last shadow pass shares the next scene's frame ID.
  // A second object with no materials can upload the same attributes without a draw.
  const upload = new THREE.InstancedMesh(mesh.geometry, [], 0);
  upload.instanceMatrix = mesh.instanceMatrix;
  upload.instanceColor = mesh.instanceColor;
  upload.frustumCulled = false;
  upload.visible = false;
  mesh.add(upload);

  let shadowRendered = false;
  let shadowCount = 0;
  let packedCount = mesh.count;
  let sceneCount = mesh.count;
  mesh.onBeforeShadow = () => { mesh.count = shadowCount; };
  mesh.onAfterShadow = () => {
    shadowRendered = true;
    mesh.count = sceneCount;
  };

  return (view: THREE.Frustum, light: THREE.Frustum | null) => {
    let changed = false;
    let inView = false;
    for (const block of blocks) {
      const active = !include || include(block.index);
      const seen = active && view.intersectsBox(block.bounds);
      inView ||= seen;
      const pass = active && light?.intersectsBox(block.bounds) ? 2 : seen ? 1 : 0;
      if (pass !== block.pass) changed = true;
      block.pass = pass;
    }

    upload.visible = shadowRendered && changed && inView;
    shadowRendered = false;
    if (changed) {
      let offset = 0;
      for (let pass = 2; pass > 0; pass--) {
        for (const block of blocks) {
          if (block.pass !== pass) continue;
          mesh.instanceMatrix.array.set(block.matrices, offset * 16);
          if (block.colors) mesh.instanceColor!.array.set(block.colors, offset * 3);
          offset += block.count;
        }
        if (pass === 2) shadowCount = offset;
      }
      mesh.castShadow = shadowCount > 0;
      mesh.visible = offset > 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      packedCount = offset;
    }
    sceneCount = inView ? packedCount : 0;
    mesh.count = sceneCount;
  };
}
