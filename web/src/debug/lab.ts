import { brazilYard, crossingViews, piaveYard, winterViews, winterYard } from './crossingYard.ts';
import { sceneryFailures } from '../render/assetRecovery.ts';
import { sceneryYard, structureView } from './sceneryYard.ts';
import { railView, routeYard } from './routeYard.ts';
import { routeMaterial, staffCar } from '../world/routeProps.ts';
import { suzzaraYard, yardView } from './suzzaraYard.ts';
import { fieldProps, fieldView } from './fieldProps.ts';
import { farmPlants, farmView } from './farm.ts';
import { paintVegetation } from '../world/vegetation.ts';
import { batch, poplarBranches } from '../world/segundaLandscape.ts';
import { shadeDecemberAsset } from '../world/segundaHorizon.ts';
import * as T from 'three';
import { BARREL_AXIS, PIAVE_BUILDING_FIT } from '../world/poValley.ts';
import { isTrainCarRenderedLive } from '../combat/targets.ts';
import { FLIGHT_CONFIG } from '../flight/config.ts';
import { createFlakPitGeometry, createMunitionsHangar } from '../world/prologueWorld.ts';
import { poseP47 } from '../world/p47.ts';
import { createP47Proxy } from '../world/p47Proxy.ts';
import { rushClump, winterCrown } from '../world/segundaWinter.ts';
import { AssetLoader } from '../render/assetLoader.ts';
import { createGameRenderer, resolveRendererProfile } from '../render/renderer.ts';
import {
  createBf109Proxy,
  createBombGeometry,
  flakSite,
  createFlakCasemateGeometry,
  createFlakGunGeometry,
  createFlakTowerGeometry,
  TrainDrawbars,
} from '../world/combatVisuals.ts';
import { createLab, types, type Experiment, type TestName } from './labSim.ts';
import { controls } from './labControls.ts';
import './lab.css';

const rad = Math.PI / 180;
const vec = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);

type Fit = readonly [number, number, number];
const flakProxies: Record<string, () => T.BufferGeometry> = {
  flak88: createFlakGunGeometry,
  'suzzara-flak-wreck': () => createFlakGunGeometry(true),
  'suzzara-flak-pit': createFlakPitGeometry,
  'piave-flak-tower': createFlakTowerGeometry,
  'piave-flak-casemate': createFlakCasemateGeometry,
};
const scenery: Partial<Record<TestName, [id: string, x: number, z: number, tag: string, fit?: Fit][]>> = {
  Structures: [
    ['segunda-house', -28, 0, 'Cerea · full'],
    ['segunda-house-lod', -14, 0, 'Cerea · LOD'],
    ['winter-smoking-farmhouse', 4, 0, 'Winter farm'],
    ['winter-farmhouse-lod', 25, 0, 'Piave farm'],
  ],
  Houses: [
    ['segunda-house', -7, 0, 'Cerea'],
    ['suffolk-house', 7, 0, 'Suffolk'],
  ],
  Airfield: [
    ['hangar01', -20, 0, 'Hangar 1'],
    ['tower', 0, 0, 'Tower'],
    ['hangar02', 20, 0, 'Hangar 2'],
  ],
  'Pisa tower': [['pisa-tower', 0, 0, 'Pisa tower']],
  Village: [
    ['seconda-church', -19, 0, 'Church'],
    ['segunda-house', 0, 0, 'Town house', PIAVE_BUILDING_FIT.village_building],
    ['seconda-church', 19, 0, 'Chapel', PIAVE_BUILDING_FIT.church01],
  ],
  Farm: [
    ['winter-smoking-farmhouse', -20, 0, 'Winter farm'],
    ['winter-outbuilding', 2, 0, 'Sheds'],
    ['winter-outbuilding', 4, -12, ''],
    ['winter-poplar', 18, -3, 'Poplars'],
    ['winter-poplar', 24, 1, ''],
    ['winter-poplar', 29, -4, ''],
  ],
  Defenses: [
    ['ammo_depot', -19, 0, 'Ammo depot'],
    ['bunker', -3, 0, 'Bunker'],
    ['flak88', 10, 0, 'Flak 88'],
    ['suzzara-flak-wreck', 16, 0, 'Wreck'],
    ['segunda-light-gun', 22, 0, 'Light gun'],
    ['suzzara-flak-pit', -10, -20, 'Suzzara pit'],
  ],
  'Rail yard': [
    ['piave-railway-bridge', 0, -13, 'Rail bridge'],
    ['segunda-engine', -20, 10, 'Engine'],
    ['segunda-boxcar', 2, 10, 'Boxcar'],
    ['segunda-open-wagon', 21, 10, 'Open wagon'],
  ],
  Supplies: [
    ['barrel01', -7, 0, 'Barrel'],
    ['boxes01', 0, 0, 'Stack'],
    ['barricade01', 7, 0, 'Barricade'],
    ['crate', 14, 0, 'Single crate'],
  ],
};

export async function startLab() {
  const loading = document.createElement('div');
  loading.id = 'lab-loading';
  loading.setAttribute('role', 'status');
  loading.textContent = 'Loading aircraft…';
  document.body.append(loading);
  const canvas = document.querySelector<HTMLCanvasElement>('#game-canvas')!;
  const profile = resolveRendererProfile();
  const renderer = createGameRenderer({ canvas, profile, maxPixelRatio: profile.mobile ? 1 : 1.5 });
  const camera = new T.PerspectiveCamera(51, 1, 0.2, 2400);
  camera.rotation.order = 'YXZ';
  const widths = new Map<string, number>();
  let panel: DOMRect | undefined;
  function resize() {
    widths.clear();
    panel = undefined;
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    camera.aspect = canvas.clientWidth / canvas.clientHeight;
    camera.updateProjectionMatrix();
  }
  resize();
  window.addEventListener('resize', resize);
  const scene = new T.Scene();
  scene.background = new T.Color(0xc9d8e1);
  scene.fog = new T.Fog(0xc9d8e1, 240, 1150);
  const light = new T.DirectionalLight(0xffefd7, 2.4);
  light.castShadow = true;
  light.shadow.mapSize.setScalar(profile.mobile ? 1024 : 2048);
  Object.assign(light.shadow.camera, { left: -80, right: 80, bottom: -80, top: 80, near: 1, far: 400 });
  light.shadow.camera.updateProjectionMatrix();
  light.shadow.normalBias = 0.035;
  const skyLight = new T.HemisphereLight(0xe4efff, 0xcac5be, 1.65);
  scene.add(light, light.target, skyLight);
  const grid = new T.DataTexture(
    new Uint8Array([185, 185, 185, 255, 158, 158, 158, 255, 158, 158, 158, 255, 185, 185, 185, 255]),
    2,
    2,
  );
  grid.colorSpace = T.SRGBColorSpace;
  grid.wrapS = grid.wrapT = T.RepeatWrapping;
  grid.repeat.set(400, 400);
  grid.generateMipmaps = true;
  grid.minFilter = T.NearestMipmapLinearFilter;
  grid.needsUpdate = true;
  const ground = new T.Mesh(new T.PlaneGeometry(6400, 6400), new T.MeshStandardMaterial({ map: grid }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const cube = new T.BoxGeometry();
  const steel = new T.MeshStandardMaterial({ color: 0x262e33 });
  const tire = new T.CylinderGeometry(0.42, 0.42, 0.3, 12).rotateZ(Math.PI / 2);
  const colors = new T.MeshStandardMaterial({ vertexColors: true });
  const paintHeight = 0.021;
  const paint = new Map<number, T.MeshStandardMaterial>();
  function strip(x: number, z: number, w: number, d: number, color: number, h = 0.02, base = 0) {
    if (!paint.has(color)) paint.set(color, new T.MeshStandardMaterial({
      color, polygonOffset: h === paintHeight, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    }));
    const m = new T.Mesh(cube, paint.get(color));
    m.position.set(x, base + h / 2, z);
    m.scale.set(w, h, d);
    m.receiveShadow = true;
    scene.add(m);
  }
  const world = createLab();
  const runways = world.filter(e => e.hasRunway()).map(e => e.runway);
  const loader = new AssetLoader({ mobile: profile.mobile });
  const failures = new Map<symbol, { id: string; slot: string }>();
  const aircraft = new Map<string, T.Object3D>();
  const replacements = new Map<string, ((body: T.Object3D) => void)[]>();
  function model(id: string, slot: string, missing?: () => void) {
    const key = Symbol();
    const unavailable = () => {
      window.clearTimeout(timer);
      failures.set(key, { id, slot });
      missing?.();
    };
    // A slow request can still fill this slot after startup stops waiting for it.
    const timer = window.setTimeout(unavailable, 30000);
    return new Promise<T.Object3D>(resolve => loader.placeModel(id, object => {
      const mesh = object.getObjectByProperty('isMesh', true);
      if (!(mesh instanceof T.Mesh) || !mesh.geometry.getAttribute('position')?.count) return false;
      resolve(object);
    }, unavailable)).then(object => {
      window.clearTimeout(timer);
      failures.delete(key);
      if (id === 'cadet_trainer') object.scale.setScalar(11);
      return object;
    });
  }
  await Promise.all(Object.keys(types).map(id => new Promise<void>(resolve => {
    const show = (body: T.Object3D) => {
      aircraft.set(id, body);
      loading.textContent = `Loading aircraft · ${aircraft.size}/${Object.keys(types).length}`;
      resolve();
    };
    void model(id, id === 'cadet_trainer' ? 'missing' : 'proxy', () => {
      if (aircraft.has(id)) return;
      replacements.set(id, []);
      show(id === 'p47' ? createP47Proxy() : id === 'bf109' ? createBf109Proxy() : new T.Group());
    }).then(body => {
      show(body);
      for (const replace of replacements.get(id) ?? []) replace(body.clone());
      replacements.delete(id);
    });
  })));
  const load = (
    area: string,
    id: string,
    x: number,
    z: number,
    display?: { tag: HTMLElement; point: T.Vector3; text: string; fit?: Fit },
  ) => {
    const g = new T.Group();
    g.position.set(x, 0, z);
    g.userData.load = 'loading';
    scene.add(g);

    const winter = id === 'winter-poplar';
    if (winter) {
      const branches = batch(g, 'winter_branches', new T.BoxGeometry());
      poplarBranches(branches.add, 0, 0, 14);
      branches.finish();
    }
    const fallback = flakProxies[id]?.();
    if (fallback) {
      const proxy = new T.Mesh(fallback, colors);
      if (display && (id === 'flak88' || id === 'suzzara-flak-wreck')) {
        proxy.rotation.y = Math.PI / 2;
        proxy.scale.setScalar(0.5);
      }
      proxy.castShadow = true;
      g.add(proxy);
    }
    const vehicle = !display && (id === 'piave-truck' || id === 'segunda-engine' || id === 'segunda-boxcar');
    if (vehicle) {
      const proxy = new T.Mesh(cube, steel);
      if (id === 'piave-truck') proxy.scale.set(2.76, 2.8, 7.6);
      else proxy.scale.set(3.35, 4, id === 'segunda-engine' ? 18.4 : 14);
      proxy.position.y = proxy.scale.y / 2;
      g.add(proxy);
    }
    const bounds = area === 'Defenses' && display ? new T.Box3().setFromObject(g) : undefined;
    if (bounds && display) {
      bounds.translate(g.position.clone().negate());
      silhouettes.push({ g, bounds, tag: display.tag });
    }
    const state = vehicle || fallback || winter ? 'proxy' : 'missing';
    const slot = area + ' · ' + (display?.text ?? `x ${x}, z ${z}`) + ' · ' + state;
    void model(id, slot, () => {
      g.userData.load = winter ? 'missing foliage' : state;
      if (display) display.tag.textContent = display.text + ' · ' + g.userData.load;
    }).then(object => {
      g.userData.load = '';
      if (display) display.tag.textContent = display.text;
      if (winter) {
        const tree = object.getObjectByProperty('isMesh', true) as T.Mesh;
        tree.name = 'winter_poplar';
        shadeDecemberAsset(tree);
        object.name = id;
        g.children[0]!.visible = false;
      }
      if (vehicle || fallback) g.clear();
      fallback?.dispose();
      if (id === 'piave-truck') object.position.z += 0.6;
      g.add(object);
      if (display) {
        if (['segunda-engine', 'segunda-boxcar', 'segunda-open-wagon', 'segunda-light-gun'].includes(id)) {
          object.rotation.y = Math.PI / 2;
        }
        if (display.fit) object.scale.set(...display.fit);
        const box = new T.Box3().setFromObject(object);
        object.position.y -= box.min.y;
        display.point.y = box.max.y - box.min.y + 0.6;
        if (bounds) bounds.setFromObject(g).translate(g.position.clone().negate());
      }
    });
    return g;
  };
  const labels: { el: HTMLElement; point: T.Vector3; owner: Experiment; sub: boolean }[] = [];
  function label(owner: Experiment, text: string, point: T.Vector3, sub = true) {
    const el = document.createElement('div');
    el.className = 'lab-tag';
    el.textContent = text;
    document.body.append(el);
    labels.push({ el, point, owner, sub });
    return el;
  }
  function describe(tag: HTMLElement, title: string, slots: string[]) {
    const missing = slots.filter(Boolean);
    const status = missing.includes('loading') ? 'loading'
      : missing.length && missing.length < slots.length ? 'partial'
      : missing[0];
    const text = title + (status ? ' · ' + status : '');
    if (tag.textContent !== text) tag.textContent = text;
  }
  const engine = new Audio('./audio/engine/prop_loop.mp3');
  engine.loop = true;
  engine.volume = 0.18;
  const clips = ['gun_50cal_burst', 'explosion_medium', 'flak_burst'].map(
    (id) => new Audio('./audio/sfx/' + id + '.mp3'),
  );
  let audible = false;
  function play(clip: HTMLAudioElement) {
    if (audible && clip.paused) void clip.play().catch(() => {});
  }
  const anchor = vec(),
    last = vec();
  const ui = controls(
    world,
    canvas,
    () => {
      const e = ui.current;
      target(e, anchor);
      last.copy(anchor);
      frameSubject(e);
    },
    (on) => {
      audible = on;
      if (on) play(engine);
      else for (const a of [engine, ...clips]) a.pause();
    },
    () => loader.retryFailed(),
    id => id !== 'cadet_trainer' || !replacements.has(id),
  );
  const direction = vec();
  function inspection(e: Experiment) {
    if (e.name === 'Crossings') return crossingViews[ui.view.value as keyof typeof crossingViews];
    if (e.name === 'Winter rail') return winterViews[ui.view.value as keyof typeof winterViews];
    if (e.name === 'Structures') return structureView(ui.view.value);
    if (e.name === 'Rail yard') return railView(ui.view.value);
    if (e.name === 'Convoy' && ui.view.value === 'Staff car') return [0, 1, e.z + 11.5, 6, 2, 5] as const;
    if (e.name === 'Field props') return fieldView(ui.view.value);
    if (e.name === 'Suzzara yard') return yardView(ui.view.value);
  }
  function frameSubject(e: Experiment) {
    const view = inspection(e);
    let distance = e.distance;
    direction.set(0.27, 0.53, 0.83);
    if (e.isDogfight()) {
      const [a, b] = e.state.planes;
      const span = direction.copy(a!.p.pos).distanceTo(b!.p.pos);
      distance = Math.max(43, span * 0.89);
      direction.set(0.78, 0.53, 0.34);
    } else if (view) {
      const [, , , dx, dy, dz] = view;
      direction.set(dx, dy, dz);
      distance = 1;
    } else if (e.name === 'Farm') {
      distance = farmView(ui.view.value)[2];
      direction.set(0, 0.5, 0.87);
    } else if (e.name === 'Pisa tower') {
      if (ui.view.value === 'West') direction.set(-1, 0.1, 0);
      else direction.set(0, 0.1, 1);
    } else if (e.name === 'Suzzara depot' || e.name === 'Houses') {
      if (ui.view.value === 'Top') direction.set(0, 1, 0.035);
      else direction.set(0, 0.5, ui.view.value === '−Z' ? -0.87 : 0.87);
    } else if (scenery[e.name] || e.name === 'Flight line') {
      direction.set(0, 0.5, 0.87);
    }
    camera.position.copy(anchor).addScaledVector(direction, distance);
    camera.lookAt(anchor);
  }
  function target(e: Experiment, out: T.Vector3) {
    const view = inspection(e);
    const p = e.state.planes[0]?.p;
    if (p && (e.isFlight() || e.name === 'Formation' || e.isDogfight())) {
      out.copy(p.pos);
      if (e.name === 'Formation') out.addScaledVector(vec().copy(e.state.planes[1]!.p.pos).sub(out), 0.45);
      else if (e.state.planes[1]) out.lerp(e.state.planes[1].p.pos, 0.45);
    } else if (e.name === 'Flight line') out.set(3, 3, -5);
    else if (view) {
      const [x, y, z] = view;
      out.set(e.x + x, y, z);
    } else if (e.name === 'Farm') {
      const [offset, height] = farmView(ui.view.value);
      out.set(e.x, height, e.z + offset);
    } else if (e.name === 'Pisa tower') out.set(e.x, 32, e.z);
    else if (e.name === 'Supplies') out.set(e.x + 3.5, 2, e.z);
    else if (e.name === 'Suzzara depot') out.set(e.x, 6, e.z);
    else {
      const high = e.name === 'Village' || e.name === 'Rail yard' || e.name === 'Gunnery';
      out.set(e.x, high ? 9 : scenery[e.name] ? 6 : 3, e.z);
    }
  }
  const particles = new T.InstancedMesh(new T.IcosahedronGeometry(1, 0), new T.MeshBasicMaterial(), 1600);
  const tracers = new T.InstancedMesh(cube, new T.MeshBasicMaterial({ color: 0xffe682 }), 512);
  const bombs = new T.InstancedMesh(createBombGeometry(), colors, 64);
  for (const pool of [particles, tracers, bombs]) {
    pool.frustumCulled = false;
    scene.add(pool);
  }
  const tmp = new T.Object3D(),
    tint = new T.Color();
  function puff(x: number, y: number, z: number, size: number, color: number) {
    if (particles.count >= particles.instanceMatrix.count) return;
    tmp.position.set(x, y, z);
    tmp.scale.setScalar(size);
    tmp.rotation.set(y, z, x);
    tmp.updateMatrix();
    particles.setColorAt(particles.count, tint.setHex(color));
    particles.setMatrixAt(particles.count++, tmp.matrix);
  }
  function smoke(x: number, y: number, z: number, t: number, fire = true) {
    for (let i = 0; i < 18; i++) {
      const f = (t * 0.29 + i / 18) % 1;
      puff(
        x + f * f * 5 + Math.cos(i) * f,
        y + f * 10,
        z + Math.sin(i) * f,
        0.36 + f * 1.35,
        f < 0.27 && fire ? (i % 2 ? 0xff6817 : 0xffc553) : i % 2 ? 0x484848 : 0x55585a,
      );
    }
  }
  const silhouettes: { g: T.Group; bounds: T.Box3; tag: HTMLElement }[] = [];
  let display = scene;
  const views = world.map((e) => {
    const { x, z, name } = e;
    const point = vec(x, 9, z);
    label(e, name, point, false);
    if (e.hasRunway()) {
      strip(x, -180, 32, 500, 0x444a50);
      for (const side of [-1, 1]) strip(x + side * 15, -180, 0.4, 500, 0xf6f1da, paintHeight);
      for (let j = 0; j < 25; j++) strip(x, 60 - 20 * j, 0.5, 9, 0xffffff, paintHeight);
    }
    if (name === 'Flight line') {
      for (const px of [-16, 0, 15]) {
        strip(px, 6, 13, 0.22, 0xffcb50);
        strip(px, -6, 13, 0.22, 0xffcb50);
      }
    }
    const rows = new Map<string, { el: HTMLElement; slots: T.Group[] }>();
    for (const [id, dx, dz, tag, fit] of scenery[name] ?? []) {
      const top = vec(x + dx, 5, z + dz);
      const el = tag ? label(e, tag + ' …', top) : undefined;
      const slot = load(name, id, x + dx, z + dz, el ? { tag: el, point: top, text: tag, fit } : undefined);
      if (el) rows.set(id, { el, slots: [] });
      rows.get(id)?.slots.push(slot);
    }
    if (name === 'Crossings' || name === 'Winter rail') {
      let piave: ReturnType<typeof piaveYard> | undefined;
      let brazil: ReturnType<typeof brazilYard> | undefined;
      let winter: ReturnType<typeof winterYard> | undefined;
      let lastView = '', start = 0, previous = 0, state = e.state;
      return () => {
        if (ui.current !== e) {
          lastView = '';
          return;
        }
        const view = ui.view.value;
        const reset = view !== lastView || state !== e.state;
        state = e.state;
        lastView = view;
        if (reset) start = previous = state.time;
        const dt = state.time - previous;
        previous = state.time;
        if (name === 'Winter rail') display = (winter ??= winterYard(loader, camera, light))(view, state.time - start, dt, reset);
        else if (view === 'Brazil creek') display = (brazil ??= brazilYard(camera))();
        else display = (piave ??= piaveYard(loader, camera))(view, state.time - start, dt, reset);
      };
    }
    if (name === 'Structures') {
      let samples: ReturnType<typeof sceneryYard> | undefined;
      return () => {
        if (ui.current !== e) {
          samples?.dispose();
          samples = undefined;
          return;
        }
        if (!samples && ui.view.value !== 'Houses') {
          samples = sceneryYard(x, loader);
          scene.add(samples.yard);
        }
        samples?.update(ui.view.value, e.state.time);
      };
    }
    if (name === 'Rail yard') {
      let samples: T.Group | undefined;
      return () => {
        const active = ui.current === e && ui.view.value !== 'Stock';
        if (active && !samples) {
          samples = routeYard(x, loader);
          scene.add(samples);
        }
        if (samples) samples.visible = active;
      };
    }
    if (name === 'Suzzara yard') {
      let update: ReturnType<typeof suzzaraYard> | undefined;
      return () => {
        if (ui.current === e) update ??= suzzaraYard(scene, x, loader, light);
        update?.(ui.current === e, ui.view.value, e.state.time);
      };
    }
    if (name === 'Field props') {
      let update: ReturnType<typeof fieldProps> | undefined;
      return () => {
        if (ui.current === e) update ??= fieldProps(scene, x);
        update?.(e.state.time, ui.current === e, ui.view.value);
      };
    }
    if (name === 'Suzzara depot') {
      const parts: Record<string, string> = {};
      const hangar = createMunitionsHangar(x, z, id => {
        parts[id] = 'loading';
        return model(id, 'Suzzara depot · proxy', () => { parts[id] = 'proxy'; }).then(object => {
          parts[id] = '';
          return object;
        });
      });
      scene.add(hangar.intact, hangar.ruin);
      const top = vec(x, 12, z);
      const tag = label(e, 'Bay', top);
      return () => {
        const state = ui.depot.value;
        const destroyed = state !== 'Intact';
        hangar.setDestroyed(destroyed);
        hangar.ember.visible = state === 'Embers' || state === 'Both';
        if (state === 'Smoke' || state === 'Both') smoke(x, 0.5, z, e.state.time, false);
        describe(tag, destroyed ? 'Ruin' : 'Bay', destroyed ? [parts.ruin!] : [parts.bay!, parts.hangar01!]);
        top.set(x, destroyed ? 5 : 12, z - (ui.view.value === 'Top' ? 16 : 0));
      };
    }
    if (name === 'Farm') {
      farmPlants(scene, x, (tag, point) => label(e, tag, point));
      for (const [tag, geometry, dx, dz, scale, color] of [
        ['Oak', winterCrown(true), -7, 19, vec(12, 12, 12), 0x594638],
        ['Willow', winterCrown(false), 9, 19, vec(11, 14, 11), 0x78604a],
        ['Rushes', rushClump(), 18, 15, vec(4, 3, 5), 0xb68a4b],
      ] as const) {
        const plant = new T.Mesh(geometry, new T.MeshStandardMaterial({ color, vertexColors: geometry.hasAttribute('color') }));
        paintVegetation(plant.material);
        plant.name = tag;
        plant.position.set(x + dx, 0, z + dz);
        plant.scale.copy(scale);
        plant.castShadow = plant.receiveShadow = true;
        if (tag === 'Rushes') plant.material.side = T.DoubleSide;
        scene.add(plant);
        const top = new T.Box3().setFromObject(plant).max.y;
        label(e, tag, vec(x + dx, top + 0.6, z + dz));
      }
    }
    const fire = name === 'Effects' ? load(name, 'barrel01', x - 8, z) : null;
    const plume = name === 'Effects' ? load(name, 'boxes01', x, z) : null;
    const fireTag = fire && label(e, 'Fire', vec(x - 8, 5, z));
    const smokeTag = plume && label(e, 'Smoke', vec(x, 6, z));
    if (fire) label(e, 'Blast', vec(x + 8, 5, z));
    if (name === 'Convoy') {
      const staff = new T.Mesh(staffCar(), routeMaterial());
      staff.name = 'lab_staff_car';
      staff.position.set(x, 0.02, z + 11.5);
      staff.rotation.y = Math.PI / 2;
      staff.castShadow = staff.receiveShadow = true;
      scene.add(staff);
      strip(0, z + 8, 124, 10, 0x57595b);
      strip(0, z - 6, 124, 5, 0x797673, 0.08);
      for (const side of [-1, 1]) strip(0, z - 6 + side * 0.88, 124, 0.28, 0x3a3d40, 0.04, 0.12);
      const ties = new T.InstancedMesh(new T.BoxGeometry(0.36, 0.04, 3.2), new T.MeshStandardMaterial({ color: 0x5c4332 }), 49);
      ties.name = 'convoy_sleepers';
      ties.position.set(0, 0.1, z - 6);
      for (let i = 0; i < ties.count; i++) ties.setMatrixAt(i, new T.Matrix4().makeTranslation((i - 24) * 2.5, 0, 0));
      ties.receiveShadow = true;
      scene.add(ties);
    }
    const cars = name === 'Convoy' ? ['segunda-engine', 'segunda-boxcar', 'segunda-boxcar'].map((id) => load(name, id, x, z)) : [];
    const drawbars = cars.length ? new TrainDrawbars(cars.length - 1, colors) : null;
    if (drawbars) scene.add(drawbars);
    const flak = e.state.combat.flaks[0];
    const site = flak && flakSite(flak.pos, flak.index);
    const gun = flak && load(name, 'flak88', flak.pos.x, flak.pos.z);
    const tower = flak && load(name, 'piave-flak-tower', flak.pos.x, flak.pos.z);
    const casemate = flak && load(name, 'piave-flak-casemate', flak.pos.x, flak.pos.z);
    const siteTag = flak && label(e, 'Flak', vec(flak.pos.x, 15, flak.pos.z));
    if (site && tower && casemate) {
      site.tower.decompose(tower.position, tower.quaternion, tower.scale);
      site.casemate.decompose(casemate.position, casemate.quaternion, casemate.scale);
    }
    let lastShot = -Infinity, shots = 0;
    const trucks = e.state.combat.trucks.map(() => load(name, 'piave-truck', x, z));
    const vehicleTags = [...trucks, ...cars].map(() => {
      const point = vec();
      return { tag: label(e, '', point), point };
    });
    const chimney = vec();
    const planes = e.state.planes.map((a) => {
      const g = new T.Group();
      const body = aircraft.get(a.model)!.clone();
      const prop = body.getObjectByName('propeller');
      g.add(body);
      scene.add(g);
      let gear = body.getObjectByName('gear');
      if (!gear && a.model === 'bf109' && replacements.has(a.model)) {
        gear = new T.Group();
        for (const side of [-1, 1]) {
          const wheel = new T.Mesh(tire, steel);
          wheel.position.set(side * 2, -1.55, -0.9);
          const strut = new T.Mesh(cube, steel);
          strut.position.set(side * 2, -0.92, -0.9);
          strut.scale.set(0.14, 1.3, 0.14);
          gear.add(wheel, strut);
        }
        g.add(gear);
      }
      const pos = vec();
      const tag = label(e, types[a.model], pos);
      const bounds = new T.Box3().setFromObject(g);
      const plane = { g, gear, pos, tag, prop, parkedHeight: -bounds.min.y };
      silhouettes.push({ g, bounds, tag });
      replacements.get(a.model)?.push(replacement => {
        bounds.setFromObject(replacement);
        g.clear().add(replacement);
        plane.gear = replacement.getObjectByName('gear');
        plane.prop = replacement.getObjectByName('propeller');
        plane.parkedHeight = -bounds.min.y;
      });
      return plane;
    });
    let event = 0;
    return () => {
      const { time: t, combat: c } = e.state;
      target(e, point);
      point.y += name === 'Flight line' ? 6 : 10;
      planes.forEach(({ g, gear, pos, tag, prop, parkedHeight }, i) => {
        const a = e.state.planes[i]!,
          p = a.p,
          r = p.rotationDeg;
        g.position.copy(p.pos);
        g.rotation.set(r.x * rad, r.y * rad, r.z * rad, 'YXZ');
        if (prop) prop.rotation.z = p.propAngle;
        if (a.model === 'p47') {
          if (p.isOnGround) g.position.y = FLIGHT_CONFIG.wheelHeight;
          const height = g.position.y;
          if (height < 8 && runways.some(({ center, width, length }) =>
            Math.abs(p.pos.x - center.x) <= width / 2 && Math.abs(p.pos.z - center.z) <= length / 2
          )) g.position.y += paintHeight * (1 - T.MathUtils.smoothstep(height, 1.5, 3.5));
          poseP47(g, height);
        } else {
          if (gear) gear.visible = a.gear;
          if (p.isOnGround && Number.isFinite(parkedHeight)) {
            if (a.model === 'cadet_trainer' && p.speed === 0) {
              g.rotation.x = 12.084 * rad;
              g.position.y = 1.537;
            } else if (a.model === 'bf109' && p.speed === 0 && !replacements.has(a.model)) {
              g.rotation.x = 11.04547 * rad;
              g.position.y = 1.23425;
            } else g.position.y = parkedHeight;
          }
        }
        pos.copy(g.position);

        const text =
          types[a.model] +
          (replacements.has(a.model)
            ? a.model === 'cadet_trainer' ? ' · missing' : ' · proxy'
            : p.health < 50
              ? ' · damaged'
              : a.status
                ? ' · ' + a.status
                : name === 'Flight line'
                  ? a.model === 'cadet_trainer' ? ' · fixed' : gear && !gear.visible ? ' · up' : ' · down'
                  : '');
        if (tag.textContent !== text) tag.textContent = text;
        if (p.health < 50 || p.isDead) smoke(pos.x, pos.y + 1, pos.z, t);
      });
      if (gun && site && siteTag && tower && casemate) {
        const f = c.flaks[0]!;
        const loaded = !gun.userData.load;
        (loaded ? site.gun : site.proxy).decompose(gun.position, gun.quaternion, gun.scale);
        gun.visible = !f.destroyed && !f.hidden;
        tower.visible = casemate.visible = !f.hidden;
        const parts = f.destroyed ? [tower, casemate] : [gun, tower, casemate];
        describe(siteTag, f.destroyed ? 'Empty deck' : 'Flak', parts.map(g => g.userData.load));
        if (shots !== f.shotsFired) lastShot = f.shotsFired > shots ? t : -Infinity;
        shots = f.shotsFired;
        if (gun.visible && t - lastShot < 0.14) {
          const muzzle = loaded ? site.muzzle : site.proxyMuzzle;
          puff(muzzle.x, muzzle.y, muzzle.z, 3 - 17 * (t - lastShot), 0xffe682);
        }
        if (f.destroyed) smoke(gun.position.x, gun.position.y, gun.position.z, t);
      }
      if (fire && plume && fireTag && smokeTag) {
        describe(fireTag, 'Fire', [fire.userData.load]);
        describe(smokeTag, 'Smoke', [plume.userData.load]);
        if (!fire.userData.load) smoke(x - 8 + BARREL_AXIS.x, 1, z + BARREL_AXIS.z, t);
        if (!plume.userData.load) smoke(x, 1, z, t, false);
      }
      if (name === 'Farm') {
        for (const [id, text] of [['winter-poplar', 'Poplars'], ['winter-outbuilding', 'Sheds']] as const) {
          const row = rows.get(id)!;
          describe(row.el, text, row.slots.map(g => g.userData.load));
        }
      }
      trucks.forEach((m, i) => {
        const a = c.trucks[i]!;
        m.position.copy(a.pos);
        if (!a.destroyed) {
          m.rotation.y = name === 'Gunnery' && i === 1 && Math.cos(t * 1.3) > 0 ? -Math.PI / 2 : Math.PI / 2;
        }
        m.visible = !a.destroyed;
        const { tag, point } = vehicleTags[i]!;
        point.copy(m.position).y += 5;
        describe(tag, a.destroyed ? 'Truck hit' : 'Truck', [m.userData.load]);
        if (a.destroyed) smoke(a.pos.x, 1, a.pos.z, t);
      });
      drawbars?.begin();
      for (let i = 0; i < cars.length; i++) {
        const g = cars[i]!;
        const car = i ? c.train.boxcars[i - 1]! : c.train.loco;
        g.position.copy(car.pos);
        g.rotation.set(0, car.headingRad, 0, 'YXZ');
        g.visible = isTrainCarRenderedLive(c.train, car);
        if (g.visible) drawbars!.place(g, i, false);
        const { tag, point } = vehicleTags[trucks.length + i]!;
        point.copy(g.position).y += 7;
        describe(tag, (i ? 'Boxcar' : 'Engine') + (car.destroyed ? ' hit' : ''), [g.userData.load]);
        if (car.destroyed) smoke(car.pos.x, 2.4, car.pos.z, t);
        else if (!i) {
          const stack = g.getObjectByName('StackLip');
          if (stack) stack.getWorldPosition(chimney);
          else g.localToWorld(chimney.set(0, 4, 7.15));
          smoke(chimney.x, chimney.y, chimney.z, t, false);
        }
      }
      drawbars?.finish();
      const near = point.distanceTo(camera.position) < 180;
      if (c.nextEventId <= event) event = 0;
      for (const blast of c.explosions) {
        const { x, y, z } = blast.pos;
        const f = blast.ageSec / blast.durationSec;
        if (near && blast.id > event) play(clips[blast.kind === 'flak' ? 2 : 1]!);
        event = Math.max(event, blast.id);
        for (let i = 0; i < 28; i++) {
          const d = blast.radius * 0.36 * f * (0.45 + i / 40);
          puff(
            x + Math.cos(i * 5) * d,
            y + d * (1 + Math.sin(i)),
            z + Math.sin(i * 5) * d,
            (0.4 + (i % 4)) * Math.sin(Math.PI * f),
            f < 0.35 ? (i % 2 ? 0xffc336 : 0xff6114) : 0x514f50,
          );
        }
      }
      for (const pool of [c.playerBullets.items, c.flakShells, c.bombs.items]) {
        for (const b of pool)
          if (b.active) {
            const bomb = pool === c.bombs.items;
            const batch = bomb ? bombs : tracers;
            tmp.position.copy(b.pos);
            tmp.lookAt(vec().copy(b.pos).add(b.vel));
            if (bomb) tmp.scale.setScalar(1);
            else tmp.scale.set(0.14, 0.14, 5);
            tmp.updateMatrix();
            if (batch.count < batch.instanceMatrix.count) batch.setMatrixAt(batch.count++, tmp.matrix);
            if (near && pool === c.playerBullets.items) play(clips[0]!);
          }
      }
    };
  });
  labels.sort((a, b) => Number(b.sub) - Number(a.sub));
  const projection = new T.Matrix4(),
    transform = new T.Matrix4(),
    frustum = new T.Frustum(),
    box = new T.Box3();
  ui.select(world[0]!);
  const offset = vec(),
    projected = vec();
  let before = performance.now();
  function frame(now: number) {
    const dt = Math.min(0.1, (now - before) / 1000);
    before = now;
    ui.sample();
    for (const e of world) e.advance(dt, ui.input, world);
    const e = ui.current,
      p = e.state.planes[ui.pilot]?.p;
    target(e, anchor);
    if (p) {
      offset.set(0, 5, 18).applyEuler(new T.Euler(p.rotationDeg.x * rad, p.rotationDeg.y * rad, 0, 'YXZ'));
      camera.position.copy(p.pos).add(offset);
      camera.position.y = Math.max(2, camera.position.y);
      camera.lookAt(p.pos.x, p.pos.y + 1, p.pos.z);
      engine.playbackRate = 0.75 + p.throttle * 0.55;
    } else {
      engine.playbackRate = 1;
      if (ui.horizontal || ui.vertical || ui.lift || ui.dx || ui.dy || ui.zoom) ui.tracking = false;
      if (ui.tracking) {
        camera.position.add(offset.subVectors(anchor, last));
        if (e.isDogfight()) frameSubject(e);
      }
      camera.rotation.y -= ui.dx * 0.005;
      camera.rotation.x = T.MathUtils.clamp(camera.rotation.x - ui.dy * 0.005, -1.54, 1.54);
      const speed = (ui.fast ? 180 : 34) * dt;
      camera.translateX(ui.horizontal * speed);
      camera.translateZ(-ui.vertical * speed + ui.zoom);
      camera.position.y = Math.max(1, camera.position.y + ui.lift * speed);
    }
    last.copy(anchor);
    ui.dx = ui.dy = ui.zoom = 0;
    camera.updateMatrixWorld();
    light.castShadow = ui.shadow.checked;
    light.target.position.copy(camera.position).add(camera.getWorldDirection(offset).multiplyScalar(44));
    light.target.position.y = Math.max(0, light.target.position.y);
    const angle = Number(ui.sun.value) * rad;
    light.position
      .copy(light.target.position)
      .add(offset.set(-140 * Math.cos(angle), 140 * Math.sin(angle), 55));
    for (const batch of [particles, tracers, bombs]) batch.count = 0;
    display = scene;
    for (const view of views) view();
    for (const batch of [particles, tracers, bombs]) batch.instanceMatrix.needsUpdate = true;
    if (particles.instanceColor) particles.instanceColor.needsUpdate = true;
    const occupied: { left: number; right: number; top: number; bottom: number; tag: HTMLElement }[] = [];
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    for (const { g, bounds, tag } of silhouettes) {
      if (bounds.isEmpty()) continue;
      g.updateMatrix();
      transform.multiplyMatrices(projection, g.matrix);
      if (!frustum.setFromProjectionMatrix(transform).intersectsBox(bounds)) continue;
      box.copy(bounds).applyMatrix4(transform);
      if (box.max.z < -1 || box.min.z > 1) continue;
      occupied.push({
        left: ((1 + box.min.x) * innerWidth) / 2,
        right: ((1 + box.max.x) * innerWidth) / 2,
        top: ((1 - box.max.y) * innerHeight) / 2,
        bottom: ((1 - box.min.y) * innerHeight) / 2,
        tag,
      });
    }
    const candidates = labels.filter(({ owner, sub, el, point }) => {
      const inRow = (e.name !== 'Farm' && e.name !== 'Structures') || !sub || Math.abs(point.z - anchor.z) < 70;
      const active = display === scene && inRow && !ui.hidden && !p && (sub ? owner === e : owner !== e && !ui.tracking);
      if (!active && !el.hidden) el.hidden = true;
      return active;
    });
    const pending = candidates.filter(({ el }) => !widths.has(el.textContent!));
    for (const { el } of pending) el.hidden = false;
    if (candidates.length) panel ??= document.getElementById('lab-tools')!.getBoundingClientRect();
    for (const { el } of pending) widths.set(el.textContent!, el.getBoundingClientRect().width);
    for (const { point, el, owner } of candidates) {
      if (!panel) continue;
      projected.copy(point);
      if (owner === e && e.name === 'Houses' && ui.view.value === 'Top') projected.z -= 4.25;
      projected.project(camera);
      const half = widths.get(el.textContent!)! / 2;
      if (
        Math.abs(projected.x) > 1 ||
        Math.abs(projected.y) > 1 ||
        Math.abs(projected.z) > 1 ||
        half * 2 > panel.width
      ) {
        el.hidden = true;
        continue;
      }
      const x = T.MathUtils.clamp(((projected.x + 1) * innerWidth) / 2, panel.left + half, panel.right - half);
      const y = ((1 - projected.y) * innerHeight) / 2;
      const plane = occupied.find((rect) => rect.tag === el);
      const above = plane ? plane.top - 20 : y - 16;
      const below = plane ? plane.bottom + 20 : y - 16;
      const row = [above, below, above - 31, below + 31].find(
        (cy) =>
          cy >= 75 &&
          cy <= innerHeight - 65 &&
          !occupied.some(
            (r) => x + half + 3 > r.left && x - half - 3 < r.right && cy + 16 > r.top && cy - 16 < r.bottom,
          ),
      );
      el.hidden = row === undefined;
      if (row === undefined) continue;
      occupied.push({ left: x - half, right: x + half, top: row - 13, bottom: row + 13, tag: el });
      el.style.transform = `translate(${x}px,${row}px) translate(-50%,-50%)`;
    }
    const tracked = p ?? e.state.planes[0]?.p;
    const slots = [...failures.values()];
    const missing = new Set(slots.map(slot => slot.id));
    const details = slots.map(({ id, slot }) => id + ' · ' + slot);
    for (const { id, proxy } of loader.failures.values()) {
      if (!missing.has(id)) details.push(id + (proxy ? ' · proxy' : ' · missing'));
      missing.add(id);
    }
    for (const id of new Set(sceneryFailures.values())) {
      details.push(id + (id.endsWith('.png') ? ' · unpainted' : ' · missing'));
    }
    const report = details.join(' / ');
    if (ui.issues.textContent !== report) ui.issues.textContent = report;
    ui.status(
      missing.size
        ? 'Missing ' + (missing.size > 2 ? missing.size + ' assets' : [...missing].join(', '))
        : report ? 'Assets unavailable · Tools'
        : display.userData.load ? display.userData.load
        : p
          ? `${p.isDead ? 'Impact · Reset' : Math.round(p.speed) + ' m/s · ' + Math.round(p.throttle * 100) + '% · ' + Math.round(p.pos.y) + ' m'}`
          : e.name === 'Gunnery'
            ? `Hits ${e.state.combat.trucks.filter((t) => t.destroyed).length}/3 · Flak ${e.state.combat.flaks[0]!.shotsFired}`
            : e.name === 'Convoy'
              ? `Train ${e.state.speed.toFixed(1)} m/s`
              : e.isFlight() && tracked
                ? e.state.planes[0]!.status + ' · ' + Math.round(tracked.speed) + ' m/s'
                : e.name,
    );
    if (light.parent !== display) display.add(light, light.target, skyLight);
    display.background = scene.background;
    display.fog = scene.fog;
    renderer.render(display, camera);
    if (loading.isConnected) loading.remove();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
