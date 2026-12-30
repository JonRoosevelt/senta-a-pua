import * as T from 'three';
import { BARREL_AXIS, PIAVE_BUILDING_FIT } from '../world/poValley.ts';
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
  CASEMATE_OFFSET,
  createFlakCasemateGeometry,
  createFlakGunGeometry,
  createFlakTowerGeometry,
  FLAK_PLANK_Y,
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
  scene.add(light, light.target, new T.HemisphereLight(0xe4efff, 0xcac5be, 1.65));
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
  const wreck = new T.MeshStandardMaterial({ color: 0x332d2a });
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
  const failures = new Set<string>();
  const aircraft = new Map<string, T.Object3D>();
  async function model(id: string) {
    let timer: number | undefined;
    try {
      const { object } = await Promise.race([
        loader.loadAssetOrProxy(id, () => {
          throw new Error(id);
        }),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error(id)), 30000);
        }),
      ]);
      if (id === 'cadet_trainer') object.scale.setScalar(11);
      return object;
    } catch {
      failures.add(id);
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  }
  await Promise.all(
    Object.keys(types).map(async (id) => {
      const body = await model(id);
      aircraft.set(id, body ?? (id === 'p47' ? createP47Proxy() : id === 'bf109' ? createBf109Proxy() : new T.Group()));
      loading.textContent = `Loading aircraft · ${aircraft.size}/${Object.keys(types).length}`;
    }),
  );
  const load = (
    id: string,
    x: number,
    z: number,
    display?: { tag: HTMLElement; point: T.Vector3; text: string; fit?: Fit },
  ) => {
    const g = new T.Group();
    g.position.set(x, 0, z);
    scene.add(g);

    const fallback = flakProxies[id]?.();
    if (fallback) {
      const proxy = new T.Mesh(fallback, colors);
      if (id === 'flak88' || id === 'suzzara-flak-wreck') {
        if (!display) proxy.position.y = -0.005;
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
    void model(id).then((object) => {
      if (display) display.tag.textContent = display.text + (object ? '' : ' · missing');
      if (!object) return;
      if (vehicle || fallback) g.clear();
      fallback?.dispose();
      if (id === 'piave-truck') {
        object.position.z += 0.6;
        const body = object.getObjectByProperty('isMesh', true);
        if (body instanceof T.Mesh) body.userData.paint = body.material;
      }
      g.add(object);
      if (display) {
        if (['segunda-engine', 'segunda-boxcar', 'segunda-open-wagon', 'segunda-light-gun'].includes(id)) {
          object.rotation.y = Math.PI / 2;
        }
        if (display.fit) object.scale.set(...display.fit);
        const bounds = new T.Box3().setFromObject(object);
        object.position.y -= bounds.min.y;
        display.point.y = bounds.max.y - bounds.min.y + 0.6;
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
  );
  const direction = vec();
  function frameSubject(e: Experiment) {
    let distance = e.distance;
    direction.set(0.27, 0.53, 0.83);
    if (e.isDogfight()) {
      const [a, b] = e.state.planes;
      const span = direction.copy(a!.p.pos).distanceTo(b!.p.pos);
      distance = Math.max(43, span * 0.89);
      direction.set(0.78, 0.53, 0.34);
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
    const p = e.state.planes[0]?.p;
    if (p && (e.isFlight() || e.name === 'Formation' || e.isDogfight())) {
      out.copy(p.pos);
      if (e.name === 'Formation') out.addScaledVector(vec().copy(e.state.planes[1]!.p.pos).sub(out), 0.45);
      else if (e.state.planes[1]) out.lerp(e.state.planes[1].p.pos, 0.45);
    } else if (e.name === 'Flight line') out.set(3, 3, -5);
    else if (e.name === 'Pisa tower') out.set(e.x, 32, e.z);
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
    for (const [id, dx, dz, tag, fit] of scenery[name] ?? []) {
      const top = vec(x + dx, 5, z + dz);
      load(id, x + dx, z + dz, tag ? { tag: label(e, tag + ' …', top), point: top, text: tag, fit } : undefined);
    }
    if (name === 'Suzzara depot') {
      const hangar = createMunitionsHangar(x, z, model);
      scene.add(hangar.intact, hangar.ruin);
      const top = vec(x, 12, z);
      const tag = label(e, 'Bay', top);
      return () => {
        const state = ui.depot.value;
        const destroyed = state !== 'Intact';
        hangar.setDestroyed(destroyed);
        hangar.ember.visible = state === 'Embers' || state === 'Both';
        if (state === 'Smoke' || state === 'Both') smoke(x, 0.5, z, e.state.time, false);
        const text = destroyed ? 'Ruin' : 'Bay';
        if (tag.textContent !== text) tag.textContent = text;
        top.set(x, destroyed ? 5 : 12, z - (ui.view.value === 'Top' ? 16 : 0));
      };
    }
    if (name === 'Farm') {
      for (const [tag, geometry, dx, dz, scale, color] of [
        ['Oak', winterCrown(true), -7, 19, vec(12, 12, 12), 0x594638],
        ['Willow', winterCrown(false), 9, 19, vec(11, 14, 11), 0x78604a],
        ['Rushes', rushClump(), 18, 15, vec(4, 3, 5), 0xb68a4b],
      ] as const) {
        const plant = new T.Mesh(geometry, new T.MeshStandardMaterial({ color, vertexColors: geometry.hasAttribute('color') }));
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
    if (name === 'Effects') {
      label(e, 'Fire', vec(x - 8, 5, z));
      label(e, 'Smoke', vec(x, 6, z));
      label(e, 'Blast', vec(x + 8, 5, z));
      load('barrel01', x - 8, z);
      load('boxes01', x, z);
    }
    if (name === 'Convoy') {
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
    const cars = name === 'Convoy' ? ['segunda-engine', 'segunda-boxcar', 'segunda-boxcar'].map((id) => load(id, x, z)) : [];
    const drawbars = cars.length ? new TrainDrawbars(cars.length - 1, colors) : null;
    if (drawbars) scene.add(drawbars);
    const gun = name === 'Gunnery' ? load('flak88', x + 32, z - 26) : null;
    if (gun) {
      load('piave-flak-tower', gun.position.x, gun.position.z);
      load('piave-flak-casemate', gun.position.x + CASEMATE_OFFSET.x, gun.position.z + CASEMATE_OFFSET.z);
      gun.position.y = FLAK_PLANK_Y + 0.005;
    }
    const trucks = e.state.combat.trucks.map(() => load('piave-truck', x, z));
    const chimney = vec();
    const planes = e.state.planes.map((a) => {
      const g = new T.Group();
      const body = aircraft.get(a.model)!.clone();
      const prop = body.getObjectByName('propeller');
      g.add(body);
      scene.add(g);
      const missing = failures.has(a.model) && a.model === 'cadet_trainer';
      let gear = body.getObjectByName('gear');
      if (!gear && a.model === 'bf109' && failures.has(a.model)) {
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
      if (!missing) silhouettes.push({ g, bounds, tag });
      return { g, gear, pos, tag, prop, parkedHeight: -bounds.min.y };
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
            } else if (a.model === 'bf109' && p.speed === 0 && !failures.has(a.model)) {
              g.rotation.x = 11.04547 * rad;
              g.position.y = 1.23425;
            } else g.position.y = parkedHeight;
          }
        }
        pos.copy(g.position);

        const text =
          types[a.model] +
          (failures.has(a.model)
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
      if (gun) {
        gun.rotation.z = c.flaks[0]!.destroyed ? 1.2 : 0;
        if (c.flaks[0]!.destroyed) smoke(gun.position.x, gun.position.y, gun.position.z, t);
      }
      if (name === 'Effects') {
        smoke(x - 8 + BARREL_AXIS.x, 1, z + BARREL_AXIS.z, t);
        smoke(x, 1, z, t, false);
      }
      trucks.forEach((m, i) => {
        const a = c.trucks[i]!;
        m.position.copy(a.pos);
        if (!a.destroyed) {
          m.rotation.y = name === 'Gunnery' && i === 1 && Math.cos(t * 1.3) > 0 ? -Math.PI / 2 : Math.PI / 2;
        }
        const body = m.getObjectByProperty('isMesh', true);
        if (body instanceof T.Mesh && body.userData.paint) body.material = a.destroyed ? wreck : body.userData.paint;
        m.rotation.z = a.destroyed ? 0.38 : 0;
        if (a.destroyed) smoke(a.pos.x, 1, a.pos.z, t);
      });
      drawbars?.begin();
      for (let i = 0; i < cars.length; i++) {
        const g = cars[i]!;
        const car = i ? c.train.boxcars[i - 1]! : c.train.loco;
        g.position.copy(car.pos);
        g.rotation.set(0, car.headingRad, car.destroyed ? 0.22 : 0, 'YXZ');
        if (!car.destroyed) drawbars!.place(g, i, false);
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
    for (const view of views) view();
    for (const batch of [particles, tracers, bombs]) batch.instanceMatrix.needsUpdate = true;
    if (particles.instanceColor) particles.instanceColor.needsUpdate = true;
    const occupied: { left: number; right: number; top: number; bottom: number; tag: HTMLElement }[] = [];
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    for (const { g, bounds, tag } of silhouettes) {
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
    const candidates = labels.filter(({ owner, sub, el }) => {
      const active = !ui.hidden && !p && (sub ? owner === e : owner !== e && !ui.tracking);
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
    ui.status(
      failures.size
        ? 'Missing ' + (failures.size > 2 ? failures.size + ' assets' : [...failures].join(', '))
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
    renderer.render(scene, camera);
    if (loading.isConnected) loading.remove();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
