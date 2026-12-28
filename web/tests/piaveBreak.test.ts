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
  loader.loadInstancedAsset = async (_, transforms, parent, _fallback, options) => {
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
  const proxy = piers.parent!.children[1]!;
  const rails = (group.getObjectByName('railway_steel_rails') as THREE.Mesh).geometry;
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
      for (const z of [2370, 2530]) expect(zs.filter(v => v === z)).toHaveLength(down ? 6 : 12);
      if (!loaded) {
        expect(proxy.children.map(m => (m as THREE.InstancedMesh).count)).toEqual(down ? [2, 78] : [3, 156]);
      } else {
        expect(proxy.parent).toBeNull();
        pack(all, all);
        const expected = down ? [-120, 120] : [-120, -40, 40, 120];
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
