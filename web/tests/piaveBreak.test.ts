import * as THREE from 'three';
import { expect, it } from 'vitest';
import { createCombatState, damageTrainCar } from '../src/combat/targets.ts';
import { buildWorldRenderState, createInitialGameState } from '../src/core/state.ts';
import { AssetLoader } from '../src/render/assetLoader.ts';
import { CombatVisuals } from '../src/world/combatVisuals.ts';
import { createPiaveRiverAndBridge } from '../src/world/piave.ts';
import { preparePiaveBatch } from '../src/world/piaveStatic.ts';

it('cuts both rails and the proxy, then filters late spans in both passes and restores them', () => {
  const loader = new AssetLoader();
  let load!: () => void;
  let pack!: ReturnType<typeof preparePiaveBatch>;
  let spans!: THREE.InstancedMesh;
  loader.loadInstancedAsset = async (id, transforms, parent, _fallback, options) => {
    expect(id).toBe('piave-railway-bridge');
    load = () => {
      spans = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), transforms.length);
      transforms.forEach(({ pos }, i) => spans.setMatrixAt(i, new THREE.Matrix4().makeTranslation(0, 0, pos.z)));
      parent.add(spans);
      options!.onLoaded!(spans);
    };
    return null;
  };
  const group = createPiaveRiverAndBridge(loader, undefined, (mesh, include) => {
    pack = preparePiaveBatch(mesh, include);
  });
  const scene = new THREE.Scene();
  scene.add(group);
  const visuals = new CombatVisuals(scene);
  const frame = buildWorldRenderState(createInitialGameState(), 1);
  const camera = new THREE.PerspectiveCamera();
  const combat = createCombatState();
  const piers = group.getObjectByName('piave_bridge_piers') as THREE.InstancedMesh;
  expect(piers.castShadow && piers.receiveShadow).toBe(true);
  const proxy = piers.parent!.children[1]!;
  const rails = (group.getObjectByName('railway_steel_rails') as THREE.Mesh).geometry;
  const sleepers = group.getObjectByName('railway_sleepers') as THREE.InstancedMesh;
  const position = rails.getAttribute('position');
  const matrix = new THREE.Matrix4();
  const all = new THREE.Frustum();
  for (const plane of all.planes) plane.constant = 10000;
  for (const loaded of [false, true]) {
    if (loaded) load();
    for (const mask of [3, 5, 6, 7, 4, 2, 1, 0, 5]) {
      combat.pillars.forEach(p => { p.destroyed = Boolean(mask & (1 << p.index)); });
      const down = [3, 5, 6, 7].includes(mask);
      expect(group.syncBridge(combat)).toBe(down);
      visuals.sync(combat, frame, 1, camera, down);
      for (const p of combat.pillars) {
        piers.getMatrixAt(p.index, matrix);
        expect(matrix.elements[0]).toBe(p.destroyed ? 0 : 1);
      }
      const zs = Array.from({ length: Math.min(position.count, rails.drawRange.count) }, (_, i) => position.getZ(i));
      expect(zs.some(z => z > 2370 && z < 2530)).toBe(!down);
      const supported: number[] = [];
      for (const side of [-1, 1]) {
        const tipped = down && combat.pillars[side < 0 ? 0 : 2]!.destroyed;
        if (!tipped) supported.push(side * 120);
        const end = 2450 + side * 80;
        expect(zs.filter(v => v === end)).toHaveLength(tipped ? 0 : down ? 6 : 12);
        const closest = zs.findIndex(z => Math.abs(z - end) < 3);
        expect(closest).toBeGreaterThanOrEqual(0);
        if (tipped) expect(position.getY(closest)).toBeLessThan(0);
        else expect(position.getY(closest)).toBeCloseTo(15.29);
      }
      const ties = Array.from({ length: sleepers.count }, (_, i) => {
        sleepers.getMatrixAt(i, matrix);
        const z = matrix.elements[14]!;
        if (Math.abs(Math.abs(z - 2450) - 85) < 3) {
          const tipped = down && combat.pillars[z < 2450 ? 0 : 2]!.destroyed;
          if (tipped) expect(matrix.elements[13]).toBeLessThan(0);
          else expect(matrix.elements[13]).toBeCloseTo(15.185);
        }
        return z;
      });
      expect(ties.some(z => z > 2370 && z < 2530)).toBe(!down);
      for (const z of [2330, 2570]) expect(ties.some(tie => Math.abs(tie - z) < 2)).toBe(true);
      if (!loaded) {
        expect(proxy.children.map(m => (m as THREE.InstancedMesh).count)).toEqual(down ? [2, 78] : [3, 156]);
      } else {
        expect(proxy.parent).toBeNull();
        const wrecks = group.getObjectByName('piave_sunken_spans') as THREE.InstancedMesh;
        expect(wrecks.visible).toBe(down);
        expect(wrecks.count).toBe(4 - supported.length);
        for (let i = 2; i < wrecks.count; i++) {
          wrecks.getMatrixAt(i, matrix);
          const side = Math.sign(matrix.elements[14]!);
          expect(supported).not.toContain(side * 120);
          const inner = new THREE.Vector3(0, 15.08, -40 * side).applyMatrix4(matrix);
          const bank = new THREE.Vector3(0, 15.08, 40 * side).applyMatrix4(matrix);
          expect(inner.y).toBeLessThan(0);
          expect(bank.y).toBeCloseTo(15.08);
        }
        pack(all, all);
        const expected = down ? supported : [-120, -40, 40, 120];
        expect(Array.from({ length: spans.count }, (_, i) => {
          spans.getMatrixAt(i, matrix);
          return matrix.elements[14];
        })).toEqual(expected);
        const away = new THREE.Frustum();
        away.planes[0]!.constant = -10000;
        pack(away, all);
        expect(spans.count).toBe(0);
        (spans.onBeforeShadow as () => void)();
        expect(spans.count).toBe(expected.length);
        (spans.onAfterShadow as () => void)();
        expect(spans.count).toBe(0);
      }
    }
  }
});

it('removes lost wagons, chimney steam and burning wrecks without hiding safe wagons', () => {
  const scene = new THREE.Scene();
  const visuals = new CombatVisuals(scene);
  const combat = createCombatState();
  const frame = buildWorldRenderState(createInitialGameState(), 1);
  frame.simTimeSec = 10;
  const sync = () => visuals.sync(combat, frame, 1, new THREE.PerspectiveCamera());
  const count = (name: string) => (scene.getObjectByName(name) as THREE.InstancedMesh).count;
  const { loco, boxcars } = combat.train;
  sync();
  const steam = count('smoke_puffs');
  loco.lostInGap = boxcars[0]!.lostInGap = true;
  sync();
  expect(count('train_boxcars')).toBe(boxcars.length - 1);
  const idle = count('smoke_puffs');
  expect(idle).toBeLessThan(steam);
  const depot = count('fire_cores');
  const wreck = boxcars[1]!;
  damageTrainCar(combat, wreck, wreck.health, 'gun');
  sync();
  expect(count('fire_cores')).toBeGreaterThan(depot);
  expect(count('smoke_puffs')).toBeGreaterThan(idle);
  wreck.lostInGap = true;
  sync();
  expect(count('fire_cores')).toBe(depot);
  expect(count('smoke_puffs')).toBe(idle);
});
