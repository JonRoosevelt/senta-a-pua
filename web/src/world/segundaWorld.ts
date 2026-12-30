import type { SceneryGroup } from './sceneryKit.ts';
import { advanceBuild, finishBuild } from './worldBuild.ts';
import * as THREE from 'three';
import { WEAPONS_CONFIG } from '../combat/config.ts';
import { SEGUNDA_TRAIN, SEGUNDA_WEST_TRAIN, segundaCarPoseAt, type SegundaTrainId } from '../combat/segundaTrain.ts';
import type { BulletPool } from '../combat/weapons.ts';
import type { Vec3 } from '../core/state.ts';
import { PISA_RUNWAY } from '../mission/segundaRunway.ts';
import type { SegundaSession } from '../mission/segundaSession.ts';
import type { AssetLoader } from '../render/assetLoader.ts';
import { createBoxcarGeometry, createLocoGeometry, TrainDrawbars } from './combatVisuals.ts';
import { quatFromEulerYXZDeg, quatSlerp } from '../core/math.ts';
import { computePropSpinRate } from '../flight/flightModel.ts';
import { createP47, poseP47 } from './p47.ts';
import { winterFlock } from './flock.ts';
import { buildWinterShadows, createWinterMask, winterGroundShadow } from './segundaShadows.ts';
import { buildPisa } from './segundaPisa.ts';
import { buildSegundaLandscape, type UpdateBatch } from './segundaLandscape.ts';
import { createEmberSparkGeometry, createSmokeBillboardGeometry, createSmokePlumeMaterial, getSoftCloudTexture } from './vfxLook.ts';

const puffs = 28;
const steam = new THREE.Color(0xd3cfc6);
const hearth = new THREE.Color(0x62584f);
const smoke = new THREE.Color(0x5c5b5c);
const forward = new THREE.Vector3(0, 0, 1);

function createContact(engine: boolean) {
  const group = new THREE.Group();
  group.visible = false;
  if (engine) {
    const flash = new THREE.Sprite(new THREE.SpriteMaterial({
      map: getSoftCloudTexture(), color: 0xffb339, blending: THREE.AdditiveBlending,
      depthWrite: false, toneMapped: false,
    }));
    flash.scale.setScalar(4);
    group.add(flash);
  } else {
    const geometry = createEmberSparkGeometry();
    const material = new THREE.MeshBasicMaterial({ color: 0xffbf4b, toneMapped: false });
    const sparks = new THREE.InstancedMesh(geometry, material, 7);
    const spark = new THREE.Object3D();
    for (let i = 0; i < sparks.count; i++) {
      const a = i * 2.4;
      spark.position.set(Math.cos(a) * 2, 1 + (i % 3), Math.sin(a) * 2);
      spark.quaternion.setFromUnitVectors(forward, spark.position.clone().normalize());
      spark.updateMatrix();
      sparks.setMatrixAt(i, spark.matrix);
    }
    group.add(sparks);
  }
  return group;
}

interface GunPose {
  yaw: number;
  elevation: number;
  disabled: boolean;
  shotAge: number;
}

export interface SegundaDefenses {
  wagon: GunPose;
  crossing: GunPose & { base: Vec3 };
  bullets: BulletPool;
}

function bindGun(root: THREE.Object3D) {
  const yaw = root.getObjectByName('GunYaw');
  const elevation = yaw?.getObjectByName('GunElevation');
  const rest = yaw?.getObjectByName('GunDisabledPose');
  const muzzle = elevation?.getObjectByName('GunMuzzle');
  if (!yaw || !elevation || !rest || !muzzle || rest.parent !== yaw || elevation.parent !== yaw) return;
  if (!elevation.getObjectByName('GunCradleAndBarrel')?.getObjectByProperty('isMesh', true)) return;
  const flash = createContact(true);
  muzzle.add(flash);
  return (pose: GunPose) => {
    yaw.rotation.y = pose.yaw;
    if (pose.disabled) elevation.quaternion.copy(rest.quaternion);
    else elevation.rotation.x = -pose.elevation;
    flash.visible = !pose.disabled && pose.shotAge >= 0 && pose.shotAge < 0.14;
    if (flash.visible) flash.scale.setScalar(1 + 3 * (1 - pose.shotAge / 0.14));
  };
}

type DefenseStatus = 'unconfigured' | 'loading' | 'ready' | 'failed';

function* indexProps(nodes: THREE.Object3D[], obstacles: THREE.Box3[]) {
  const matrix = new THREE.Matrix4();
  for (const props of nodes) {
    if (!(props instanceof THREE.InstancedMesh)) continue;
    props.geometry.computeBoundingBox();
    for (let i = 0; i < props.count; i++) {
      if (i % 1024 === 0) yield;
      props.getMatrixAt(i, matrix);
      const box = props.geometry.boundingBox!.clone().applyMatrix4(matrix);
      // The fixed railway uses world coordinates. Sleepers and terrain stay below both endpoints.
      if (box.max.y > 1.5) obstacles.push(box);
    }
  }
}

export function* buildSegundaEnvironment(loader: AssetLoader) {
  const shade = createWinterMask();
  const pending: Generator<void, void>[] = [];
  const schedule = (work: Generator<void, void>) => pending.push(work);
  const { group: landscape, loadAssets, fixedObstacles } = yield* buildSegundaLandscape(loader, schedule);
  const obstacles: THREE.Box3[] = [];
  yield* indexProps(fixedObstacles, obstacles);
  const fixedCount = obstacles.length;
  const fixed = new Set<THREE.Object3D>(fixedObstacles);
  yield* indexProps(landscape.children.filter(node => !fixed.has(node)), obstacles);
  const updates: UpdateBatch[] = [];
  function shadeGround(root: THREE.Group) {
    for (const mesh of root.children) {
      if (mesh instanceof THREE.Mesh && mesh.receiveShadow && !mesh.castShadow &&
          mesh.material instanceof THREE.MeshStandardMaterial) winterGroundShadow(mesh.material, shade);
    }
  }
  shadeGround(landscape);
  // Until the assets settle, a single tree in the light volume would submit the entire valley.
  const waiting: THREE.InstancedMesh[] = [];
  landscape.traverseVisible(mesh => {
    if (mesh instanceof THREE.InstancedMesh && mesh.castShadow) {
      waiting.push(mesh);
      mesh.castShadow = false;
    }
  });
  loadAssets((batches, nodes) => {
    if (landscape.disposed) return;
    // Cargo rays need the selected landmark bounds on the first frame with the new models.
    obstacles.length = fixedCount;
    finishBuild(indexProps(nodes.filter(node => !fixed.has(node)), obstacles));
    for (const batch of waiting) batch.castShadow = true;
    schedule(buildWinterShadows(shade, landscape));
    updates.push((view, light, eye) => {
      for (const update of batches) update(view, light, eye);
    });
  });
  const pisa = yield* buildPisa(loader, updates, landscape, schedule);
  yield* buildWinterShadows(shade, pisa);
  shadeGround(pisa);
  yield;
  while (pending.length) yield* pending.shift()!;
  updates.push(() => {
    if (!pending.length || landscape.disposed || !landscape.visible || (typeof document !== 'undefined' && document.hidden)) return;
    if (advanceBuild(pending[0]!, 2)) pending.shift();
  });
  return { landscape, pisa, obstacles, updates };
}

export class SegundaWorld {
  readonly group = new THREE.Group();
  readonly sceneryBatches: UpdateBatch[];
  private readonly flock = winterFlock();
  private readonly landscape: SceneryGroup;
  private readonly railway = new THREE.Group();
  private readonly drawbars: TrainDrawbars;
  private observingRail = false;
  private readonly pisa: THREE.Group;
  private readonly trains = {
    opening: this.createCars('opening'),
    west: this.createCars('west'),
  };

  private createCars(trainId: SegundaTrainId) {
    const footprint = new THREE.PlaneGeometry(1, 1, 4, 4).rotateX(-Math.PI / 2);
    const colors: number[] = [];
    const uv = footprint.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) {
      const rim = uv.getX(i) % 1 === 0 || uv.getY(i) % 1 === 0;
      colors.push(0.012, 0.009, 0.008, rim ? 0 : 0.83);
    }
    footprint.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
    const shade = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
    return SEGUNDA_TRAIN.cars.map(car => {
      const node = new THREE.Group();
      node.name = (trainId === 'west' ? 'segunda_west_' : 'segunda_') + car.id;
      const contact = createContact(car.kind === 'engine');
      const shadow = new THREE.Mesh(footprint, shade);
      shadow.name = 'wheel_shadow';
      shadow.position.y = 0.025;
      shadow.scale.set(6, 1, car.halfLength * 2.36);
      shadow.raycast = () => {};
      node.add(contact, shadow);
      this.railway.add(node);
      const body = new THREE.Group();
      node.add(body);
      return { trainId, car, node, body, contact, proxy: true, age: Infinity };
    });
  }

  private readonly tracers = new THREE.InstancedMesh(
    new THREE.OctahedronGeometry(1),
    new THREE.MeshBasicMaterial({ color: 0xffdf96, toneMapped: false }),
    WEAPONS_CONFIG.bulletPoolSize,
  );
  private readonly incoming = new THREE.InstancedMesh(
    this.tracers.geometry,
    new THREE.MeshBasicMaterial({ color: 0xff5a2a, toneMapped: false }),
    WEAPONS_CONFIG.enemyBulletPoolSize,
  );
  private showDefenses?: (state?: SegundaDefenses) => void;

  private readonly loads: Record<SegundaTrainId, THREE.Object3D[]> = { opening: [], west: [] };
  private readonly obstacles: THREE.Box3[];

  cargoVisible(id: SegundaTrainId, camera: THREE.PerspectiveCamera, player: THREE.Object3D,
    cssHeight: number, paused: boolean, covered?: (x: number, y: number) => boolean): boolean {
    if (paused || this.status !== 'ready' || !this.observingRail || !this.railway.visible ||
        !this.group.visible || !(cssHeight > 0) || (typeof document !== 'undefined' && document.hidden)) return false;
    for (let parent = this.group.parent; parent; parent = parent.parent) {
      if (!parent.visible) return false;
    }
    const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    if (eye.y <= 1.5) return false;
    const guns = this.loads[id];
    const socket = guns[0]?.parent;
    if (!socket) return false;
    const project = (node: THREE.Object3D, x: number, y: number, z: number) =>
      new THREE.Vector3(x, y, z).applyMatrix4(node.matrixWorld).project(camera);
    const pixels = (a: THREE.Vector3, b: THREE.Vector3) =>
      Math.hypot((a.x - b.x) * camera.aspect, a.y - b.y) * cssHeight / 2;
    const center = project(socket, 0, 0, 0);
    if (Math.abs(center.z) > 1 || Math.abs(center.x) > 1 || Math.abs(center.y) > 1) return false;
    const span = Math.max(...[-2.1, 2.1].map(x =>
      pixels(project(socket, x, 0, -7), project(socket, -x, 0, 7))));
    if (span < 8) return false;

    const ray = new THREE.Raycaster();
    ray.layers.mask = camera.layers.mask;
    const meshes: THREE.Mesh[] = [];
    const collect = (node: THREE.Object3D) => {
      if (node instanceof THREE.Mesh && !(node instanceof THREE.InstancedMesh) &&
          node.layers.test(camera.layers) && node.name !== 'winter_fields' && node.name !== 'segunda_banks_and_rail' &&
          node.name !== 'winter_marsh' && node.name !== 'winter_canal') {
        meshes.push(node);
      }
    };
    this.group.traverseVisible(collect);
    player.traverseVisible(collect);
    const point = new THREE.Vector3();
    const puff = new THREE.Matrix4();
    const clear = (pivot: THREE.Object3D, x: number, z: number) => {
      const target = new THREE.Vector3(x, 0, z).applyMatrix4(pivot.matrixWorld);
      const screen = target.clone().project(camera);
      if (Math.abs(screen.x) > 0.64 || Math.abs(screen.y) > 0.72 || Math.abs(screen.z) > 1 ||
          covered?.((1 + screen.x) / 2, (1 - screen.y) / 2)) return false;
      const distance = target.distanceTo(eye);
      ray.set(eye, target.sub(eye).normalize());
      ray.far = distance + 2;
      for (const box of this.obstacles) {
        if (ray.ray.intersectBox(box, point) && point.distanceTo(eye) < distance) return false;
      }
      if (this.plume.visible) {
        for (let i = 0; i < this.plume.count; i++) {
          this.plume.getMatrixAt(i, puff);
          if (puff.elements[10]! < 0.35) continue;
          point.setFromMatrixPosition(puff);
          const radius = 0.6 * Math.hypot(puff.elements[0]!, puff.elements[1]!);
          if (point.distanceTo(eye) < distance && ray.ray.distanceToPoint(point) < radius) return false;
        }
      }
      const hit = ray.intersectObjects(meshes, false).find(({ object, face }) => {
        const mat = (object as THREE.Mesh).material;
        const surface = Array.isArray(mat) ? mat[face?.materialIndex ?? 0] : mat;
        return surface?.visible && (!surface.transparent || surface.opacity >= 0.85);
      });
      const cradle = pivot.getObjectByName('GunCradleAndBarrel');
      return !!hit && !!cradle?.getObjectById(hit.object.id);
    };

    let seen = 0;
    for (const gun of guns) {
      const pivot = gun.getObjectByName('GunElevation');
      if (!pivot) continue;
      const height = pixels(project(gun, 0, 0, 0), project(gun, 0, 1.97, 0));
      const length = pixels(project(pivot, 0, 0, -0.47), project(pivot, 0, 0, 1.62));
      if (Math.max(height, length) < 2.8) continue;
      if (id === 'west') return clear(pivot, 0, 0) && clear(pivot, 0.375, 0.29);
      if (clear(pivot, 0, 0) && ++seen === 2) return true;
    }
    return false;
  }

  private status: DefenseStatus = 'loading';

  get defenseStatus(): DefenseStatus {
    return this.status;
  }

  private async loadDefenses(loader: AssetLoader): Promise<DefenseStatus> {
    const manifest = await loader.loadManifest(['segunda-open-wagon', 'segunda-light-gun']);
    if (!manifest) return 'failed';
    const { 'segunda-open-wagon': wagonAsset, 'segunda-light-gun': gunAsset } = manifest.assets;
    if (wagonAsset === undefined && gunAsset === undefined) return 'unconfigured';
    if (!wagonAsset?.url || !gunAsset?.url) return 'failed';
    const required = async (id: string) => {
      const asset = await loader.loadAssetOrProxy(id, () => new THREE.Group());
      if (asset.source !== 'glb') throw new Error(id);
      return asset.object;
    };
    const [deck, mount] = await Promise.all([required('segunda-open-wagon'), required('segunda-light-gun')]);
    const socket = deck.getObjectByName('GunSocket');
    const rear = this.trains.west.find(entry => entry.car.id === 'wagon_3');
    if (!socket || !rear || !deck.getObjectByName('WagonDeckAndRunningGear')?.getObjectByProperty('isMesh', true)) {
      loader.discardTemplate('segunda-open-wagon');
      return 'failed';
    }
    const freight = this.trains.opening.find(entry => entry.car.id === 'wagon_3')!;
    const cargo = deck.clone();
    const rack = cargo.getObjectByName('GunSocket')!;
    const guns = [-4, 0, 4].map(z => {
      const gun = mount.clone();
      gun.name = 'segunda_cargo_' + z;
      gun.position.z = z;
      gun.scale.setScalar(1.5);
      rack.add(gun);
      return gun;
    });
    mount.getObjectByName('TransportChocks')?.removeFromParent();
    const fixed = mount.clone();
    const wagon = bindGun(mount);
    const crossing = bindGun(fixed);
    if (!wagon || !crossing) {
      loader.discardTemplate('segunda-light-gun');
      return 'failed';
    }
    this.loads.opening.push(...guns);
    this.projectTrain(cargo, freight.node);
    freight.node.add(cargo);
    socket.add(mount);
    this.projectTrain(deck, rear.node);
    this.loads.west.push(mount);
    rear.node.add(deck);
    this.railway.add(fixed);
    this.showDefenses = state => {
      freight.body.visible = rear.body.visible = !state;
      cargo.visible = deck.visible = fixed.visible = !!state;
      if (!state) return;
      fixed.position.copy(state.crossing.base);
      wagon(state.wagon);
      crossing(state.crossing);
    };
    this.showDefenses();
    return 'ready';
  }

  private readonly plume: THREE.InstancedMesh;
  private readonly steamFaces = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1),
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: true,
      uniforms: THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      vertexShader: `
        #include <fog_pars_vertex>
        varying vec3 face;
        varying float opacity;
        void main() {
          vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          face = normalize(mat3(instanceMatrix) * normal);
          opacity = instanceColor.r;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: `
        #include <fog_pars_fragment>
        varying vec3 face;
        varying float opacity;
        void main() {
          vec3 tone = mix(vec3(0.32, 0.335, 0.37), vec3(0.73, 0.68, 0.61), smoothstep(-0.65, 0.8, face.y));
          gl_FragColor = vec4(tone, opacity);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }
      `,
    }), 2 * puffs);
  private readonly transform = new THREE.Object3D();
  private readonly densityColor = new THREE.Color();
  private readonly tint = new THREE.Color();
  private readonly direction = new THREE.Vector3();
  private readonly chimney = new THREE.Vector3(0, 4.89, 7.15);
  private time = 0;
  private readonly escorts: THREE.Group[] = [];

  private readonly cast = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { sun: { value: null } },
    vertexShader: `
      uniform vec3 sun;
      void main() {
        vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
        p.xz -= p.y * sun.xz / max(sun.y, 0.05);
        gl_Position = projectionMatrix * viewMatrix * vec4(p.x, 0.42, p.z, 1.0);
      }
    `,
    fragmentShader: `void main() { gl_FragColor = vec4(1.0); }`,
  });

  // One mask covers the nearer train. The two tracks are over 2 km apart.
  private createCastSurface() {
    const mask = new THREE.WebGLRenderTarget(512, 512, { depthBuffer: false, samples: 4 });
    const camera = new THREE.OrthographicCamera(-64, 64, 64, -64, 0.1, 10);
    camera.rotation.x = -Math.PI / 2;
    camera.layers.set(30);
    const surface = new THREE.Mesh(new THREE.PlaneGeometry(128, 128).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x121527, alphaMap: mask.texture, transparent: true, depthWrite: false, fog: false }));
    surface.name = 'train_shadow_surface';
    surface.raycast = () => {};
    surface.renderOrder = -1;
    const clear = new THREE.Color();
    surface.onBeforeRender = renderer => {
      const target = renderer.getRenderTarget();
      const alpha = renderer.getClearAlpha();
      const reset = renderer.info.autoReset;
      renderer.getClearColor(clear);
      renderer.info.autoReset = false;
      camera.position.copy(surface.position);
      camera.position.y += 5;
      try {
        renderer.setRenderTarget(mask);
        renderer.setClearColor(0, 0);
        renderer.render(this.railway, camera);
      } finally {
        renderer.setRenderTarget(target);
        renderer.setClearColor(clear, alpha);
        renderer.info.autoReset = reset;
      }
    };
    this.railway.add(surface);
    return surface;
  }

  private readonly castSurface = this.createCastSurface();

  private readonly projections: { shade: THREE.Mesh; car: THREE.Object3D }[] = [];

  private projectTrain(model: THREE.Object3D, car: THREE.Object3D) {
    const parts: THREE.Mesh[] = [];
    model.traverse(part => { if (part instanceof THREE.Mesh) parts.push(part); });
    for (const part of parts) {
      part.castShadow = false;
      part.receiveShadow = true;
      const shade = new THREE.Mesh(part.geometry, this.cast);
      shade.name = 'train_cast';
      shade.layers.set(30);
      shade.raycast = () => {};
      shade.frustumCulled = false;
      part.add(shade);
      this.projections.push({ shade, car });
    }
  }

  constructor(private readonly loader: AssetLoader, sunDir: THREE.Vector3, environment = finishBuild(buildSegundaEnvironment(loader))) {
    this.cast.uniforms.sun!.value = sunDir;

    this.group.name = 'segunda_world_root';
    this.group.addEventListener('removed', () => this.disposeScenery());
    this.railway.name = 'segunda_railway';
    this.landscape = environment.landscape;
    this.pisa = environment.pisa;
    this.obstacles = environment.obstacles;
    this.sceneryBatches = environment.updates;
    this.landscape.add(this.flock.mesh);
    this.group.add(this.landscape, this.railway, this.pisa);
    for (let i = 0; i < 3; i++) {
      const node = createP47(loader);
      node.visible = false;
      this.group.add(node);
      this.escorts.push(node);
    }
    const material = createSmokePlumeMaterial(sunDir);
    material.uniforms.uSunDir!.value = sunDir;
    // Retain the original opacity and radius for cargo occlusion.
    material.fragmentShader = material.fragmentShader.replace('float alpha = tex.a * vAlpha;',
      'float alpha = tex.a * vAlpha * mix(1.0, 0.54, smoothstep(0.4, 0.6, vInstColor.r));');
    this.plume = new THREE.InstancedMesh(createSmokeBillboardGeometry(), material, 3 * puffs);
    this.plume.name = 'segunda_plume';
    this.steamFaces.name = 'segunda_steam_faces';
    this.steamFaces.frustumCulled = false;
    this.steamFaces.renderOrder = 1;
    this.railway.add(this.steamFaces);
    this.tracers.name = 'segunda_tracers';
    this.plume.frustumCulled = this.tracers.frustumCulled = false;
    this.incoming.name = 'segunda_incoming';
    this.incoming.frustumCulled = false;
    this.railway.add(this.plume, this.tracers, this.incoming);
    const defenses = async () => {
      this.status = 'loading';
      this.status = await this.loadDefenses(loader).catch(() => 'failed' as const);
      if (this.status !== 'ready') loader.failures.set(defenses, { id: 'segunda-defenses', proxy: false });
    };
    void defenses();
    const allCars = [...this.trains.opening, ...this.trains.west];
    const paint = new THREE.MeshStandardMaterial({ vertexColors: true });
    this.drawbars = new TrainDrawbars(allCars.length - 2, paint);
    this.railway.add(this.drawbars);
    this.reset(false);
    for (const kind of ['engine', 'wagon'] as const) {
      const engine = kind === 'engine';
      const cars = allCars.filter(entry => entry.car.kind === kind);
      const geometry = engine ? createLocoGeometry() : createBoxcarGeometry();
      const proxies = cars.map(({ body }) => {
        const proxy = new THREE.Mesh(geometry, paint);
        proxy.castShadow = proxy.receiveShadow = true;
        body.add(proxy);
        return proxy;
      });
      loader.placeModel(engine ? 'segunda-engine' : 'segunda-boxcar', model => {
        if (engine) model.getObjectByName('StackLip')?.getWorldPosition(this.chimney);
        cars.forEach((entry, i) => {
          const { body, node } = entry;
          entry.proxy = false;
          body.remove(proxies[i]!);
          const car = i === cars.length - 1 ? model : model.clone();
          this.projectTrain(car, node);
          body.add(car);
        });
        geometry.dispose();
      });
    }
  }

  private disposeScenery() {
    if (this.landscape.disposed) return;
    this.landscape.dispose();
    this.sceneryBatches.length = 0;
    this.flock.mesh.removeFromParent();
    this.flock.mesh.geometry.dispose();
    this.flock.mesh.material.dispose();
  }

  reset(retry = true): void {
    if (retry) this.loader.retryFailed();
    this.landscape.visible = this.pisa.visible = this.railway.visible = false;
    this.time = 0;
    this.flock.fly(0);
    for (const node of this.escorts) node.visible = false;
    this.tracers.count = this.incoming.count = 0;
    this.showDefenses?.();
    for (const cars of Object.values(this.trains)) {
      for (const entry of cars) entry.age = Infinity;
    }
    this.drawbars.begin();
    this.placeTrain('opening', SEGUNDA_TRAIN.startS, SEGUNDA_TRAIN.cruiseSpeed, 0, false);
    this.placeTrain('west', SEGUNDA_WEST_TRAIN.startS, 0, 0, false);
    this.drawbars.finish();
  }

  step(session: SegundaSession, dt: number): void {
    if (session.fatalImpact) return;
    this.time += dt;
    this.flock.fly(this.time);
    for (const [i, node] of this.escorts.entries()) {
      const prop = node.getObjectByName('propeller');
      if (prop) prop.rotation.z += computePropSpinRate(0.86, session.formation.wingmen[i]!.speed) * dt;
    }
    for (const train of [session.train, session.westTrain]) {
      for (const entry of this.trains[train.id]) entry.age += dt;
    }
    for (const event of session.events) {
      if (event.type !== 'engine_strike' && event.type !== 'wagon_spark') continue;
      const entry = this.trains[event.trainId].find(({ car }) => car.id === event.carId)!;
      const { headS, compression } = session.getTrainRenderSample(1, event.trainId);
      const pose = segundaCarPoseAt(entry.car, headS, compression, event.trainId);
      const { x, y, z } = event.pos;
      entry.contact.position.set(x - pose.x, y - pose.y, z - pose.z)
        .applyAxisAngle(THREE.Object3D.DEFAULT_UP, -pose.headingRad);
      entry.age = 0;
    }
  }

  sync(session: SegundaSession & { defenses?: SegundaDefenses }, alpha: number, eye: THREE.Vector3): void {
    this.landscape.visible = this.pisa.visible = true;
    this.observingRail = !session.atPisa;
    this.railway.visible = this.observingRail || session.requiredStops === 2;
    if (session.fatalImpact) alpha = 1;
    for (const [i, node] of this.escorts.entries()) {
      const w = session.formation.wingmen[i]!;
      node.visible = w.active;
      node.position.lerpVectors(w.prevPos, w.pos, alpha);
      const a = w.prevRotationDeg;
      const b = w.rotationDeg;
      const q = quatSlerp(quatFromEulerYXZDeg(a.x, a.y, a.z), quatFromEulerYXZDeg(b.x, b.y, b.z), alpha);
      node.quaternion.set(q.x, q.y, q.z, q.w);
      poseP47(node, session.atPisa ? node.position.y - PISA_RUNWAY.center.y : Infinity);
    }
    if (!this.railway.visible) return;
    this.showDefenses?.(session.defenses);
    this.drawbars.begin();
    for (const train of [session.train, session.westTrain]) {
      const { headS, speed, compression } = session.getTrainRenderSample(alpha, train.id);
      this.placeTrain(train.id, headS, speed, compression, train.engineHealth === 0, train.departed && !train.identified);
    }
    this.drawbars.finish();
    const center = this.castSurface.position;
    const opening = this.trains.opening[1]!.node.position;
    const west = this.trains.west[1]!.node.position;
    center.copy(eye.distanceToSquared(opening) < eye.distanceToSquared(west) ? opening : west);
    center.y = 0.42;
    const distance = eye.distanceTo(center);
    this.castSurface.visible = distance < 670;
    this.castSurface.material.opacity = 0.44 * (1 - THREE.MathUtils.smoothstep(distance, 300, 670));
    for (const { shade, car } of this.projections) {
      shade.visible = eye.distanceToSquared(car.position) < 750 ** 2;
    }
    this.writeTracers(this.tracers, session.bullets, alpha, eye);
    this.writeTracers(this.incoming, session.defenses?.bullets, alpha, eye);
  }

  private writeTracers(mesh: THREE.InstancedMesh, pool: BulletPool | undefined, alpha: number, eye: THREE.Vector3) {
    mesh.count = 0;
    if (!pool) return;
    const incoming = mesh === this.incoming;
    const tmp = this.transform;
    for (const { active, prevPos, pos, vel, ttl } of pool.items) {
      if (!active) continue;
      tmp.position.lerpVectors(prevPos, pos, alpha);
      this.direction.copy(vel);
      let half = 5;
      let radius = 0.13;
      if (incoming) {
        const travel = (WEAPONS_CONFIG.enemyBulletTtlSec - ttl) * this.direction.length();
        half = Math.min(9, (travel - tmp.position.distanceTo(pos)) / 2);
        if (half <= 0) continue;
        radius = THREE.MathUtils.clamp(tmp.position.distanceTo(eye) * 0.0035, 0.15, 2.7);
      }
      this.direction.normalize();
      tmp.position.addScaledVector(this.direction, -half);
      tmp.quaternion.setFromUnitVectors(forward, this.direction);
      tmp.scale.set(radius, radius, half);
      tmp.updateMatrix();
      mesh.setMatrixAt(mesh.count++, tmp.matrix);
    }
    if (mesh.count) mesh.instanceMatrix.needsUpdate = true;
  }

  private placeTrain(id: SegundaTrainId, headS: number, speed: number, compression: number, disabled: boolean,
    searching = false): void {
    const cars = this.trains[id];
    for (let i = 0; i < cars.length; i++) {
      const { car, node, contact, age, body, proxy } = cars[i]!;
      const pose = segundaCarPoseAt(car, headS, compression, id);
      node.position.set(pose.x, pose.y, pose.z);
      node.rotation.y = pose.headingRad;
      const spacing = i ? car.offset - cars[i - 1]!.car.offset : 0;
      this.drawbars.place(node, i, body.visible && proxy, spacing);
      const engine = car.kind === 'engine';
      const t = age / (engine ? 0.19 : 0.32);
      contact.visible = t < 1;
      if (contact.visible) contact.scale.setScalar(engine ? 1 - t * t : 0.6 + t);
    }
    const loco = cars[0]!.node;
    const tmp = this.transform;
    const offset = id === 'west' ? puffs : 0;
    const motion = speed / SEGUNDA_TRAIN.cruiseSpeed;
    const stopped = disabled ? 1 - motion : 0;
    const idleSteam = searching ? 1 - motion : 0;
    const strength = disabled ? 1 : 0.38 + 0.62 * (motion + idleSteam);
    const trail = id === 'west' ? Math.min(speed * 4.8, headS - SEGUNDA_WEST_TRAIN.startS) : speed * 4.8;
    if (id === 'opening') this.steamFaces.count = 0;
    this.tint.copy(steam).lerp(smoke, stopped);
    for (let i = 0; i < puffs; i++) {
      const age = i === 0 ? 0 : (this.time / 4.8 + i / (puffs - 1)) % 1;
      const t = age * (0.32 + 0.68 * age);
      const size = strength * (0.78 + (disabled ? 10 : 15) * Math.sqrt(t));
      const opacity = strength * (0.68 + 0.16 * stopped) * (1 - THREE.MathUtils.smoothstep(t, 0.32, 1));
      tmp.position.set(Math.sin(11 * t + i) * t, 0.65 * strength + 6 * Math.sqrt(t) + t * (17 + 21 * stopped + 14 * idleSteam), -trail * t)
        .add(this.chimney)
        .applyQuaternion(loco.quaternion).add(loco.position);
      tmp.rotation.set(0, 0, i * 1.3 + t);
      tmp.scale.set(size, size, opacity);
      tmp.updateMatrix();
      this.plume.setMatrixAt(offset + i, tmp.matrix);
      this.plume.setColorAt(offset + i, this.tint);
      if (t < 0.4 && stopped < 1) {
        const radius = size * (0.59 + 0.055 * Math.sin(i * 5));
        tmp.position.y += Math.sin(i * 2.4) * radius * 0.19;
        tmp.scale.set(radius, radius * 0.85, radius * 1.16);
        tmp.updateMatrix();
        const index = this.steamFaces.count++;
        this.steamFaces.setMatrixAt(index, tmp.matrix);
        const density = 0.77 * opacity * (1 - stopped) * (1 - THREE.MathUtils.smoothstep(t, 0.08, 0.4));
        this.steamFaces.setColorAt(index, this.densityColor.setScalar(density));
      }
    }
    if (id === 'opening') {
      // Court at (-470, 380), house at (-478, 370), stack 30% of its width left of center.
      for (let i = 0; i < puffs; i++) {
        const t = i === 0 ? 0 : (this.time / 7 + i / (puffs - 1)) % 1;
        const size = 1.2 + 9 * Math.sqrt(t);
        tmp.position.set(-484.3 + 12 * t * t, 10 + 39 * t, 370);
        tmp.rotation.set(0, 0, i * 1.3 + t);
        tmp.scale.set(size, size, 0.48 * (1 - THREE.MathUtils.smoothstep(t, 0.36, 1)));
        tmp.updateMatrix();
        this.plume.setMatrixAt(2 * puffs + i, tmp.matrix);
        this.plume.setColorAt(2 * puffs + i, hearth);
      }
    }
    this.steamFaces.instanceMatrix.needsUpdate = true;
    if (this.steamFaces.instanceColor) this.steamFaces.instanceColor.needsUpdate = true;
    this.plume.instanceMatrix.needsUpdate = true;
    this.plume.instanceColor!.needsUpdate = true;
  }
}
