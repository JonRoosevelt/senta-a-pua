import * as THREE from 'three';
import type { WorldRenderState } from '../core/state.ts';
import { computePropSpinRate } from '../flight/flightModel.ts';
import type { SegundaTrainId } from '../combat/segundaTrain.ts';
import type { SegundaSession } from '../mission/segundaSession.ts';
import type { MissionSession } from '../mission/session.ts';
import type { AssetLoader } from '../render/assetLoader.ts';
import { computeSunDirectionTuple, LIGHTING_CONFIG, PALETTE } from '../render/palette.ts';
import { DEFAULT_LIVE_TUNING, type LiveTuning } from '../tuning/tuningSchema.ts';
import { updateAirfieldFlags } from './airfieldFlags.ts';
import { createAirfieldStructures, createAutumnFoliage } from './airfieldProps.ts';
import { createAtmosphere, type Atmosphere } from './atmosphere.ts';
import { CombatVisuals } from './combatVisuals.ts';
import { createCountryside } from './countryside.ts';
import { createP47Proxy } from './p47Proxy.ts';
import { createPiaveRiverAndBridge, updatePiaveWater } from './piave.ts';
import { preparePiaveBatch } from './piaveStatic.ts';
import {
  createEmptyWorldPropPlacements,
  createGermanScrambleStrip,
  createItalianVillages,
  piaveScenery,
  createPoValleyTerrain,
  createWindingRoads,
  SHARED_HORIZON_SUN_DIR,
  type WorldPropPlacements,
} from './poValley.ts';
import { createPrologueWorld, type PrologueWorld } from './prologueWorld.ts';
import { createRunwayGroup } from './runway.ts';
import { SegundaWorld } from './segundaWorld.ts';
import { createPaintedSky, createSkyDome, updateSkyColors, updateSkySunDirection } from './sky.ts';
import { createSuffolkWorld, type SuffolkWorld } from './suffolkWorld.ts';
import { THEATRE_ATMOSPHERE, type TheatreId } from './theatreHeights.ts';
import {
  applyValleyMist,
  setValleyMistUniforms,
  SHARED_VALLEY_MIST,
  SHARED_VALLEY_MIST_UNIFORMS,
} from './valleyMist.ts';
import { createPropBlurMaterial } from './vfxLook.ts';

export interface WorldSceneOptions {
  shadowMapSize?: number;
  mobile?: boolean;
}

function retireFallbackObject(target: THREE.Object3D | null): void {
  if (!target) return;
  target.visible = false;
  target.parent?.remove(target);
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  target.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      geometries.add(child.geometry);
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) materials.add(m);
    }
  });
  for (const g of geometries) g.dispose();
  for (const m of materials) m.dispose();
}

const INSTANCED_SCENERY_KEYS: ReadonlyArray<keyof WorldPropPlacements> = [
  'piave-truck',
  'church01',
  'house01',
  'village_building',
  'church',
  'farmhouse',
  'ammo_depot',
  'bunker',
  'boxes01',
  'barrel01',
  'barricade01',
];

// Aligned to p47.glb propeller hub (-0.00158, -0.01341, -4.38) + blade sweep plane (-4.55, r = 1.64 m).
function createPropBlurDisc(): THREE.Mesh {
  const geo = new THREE.CircleGeometry(1.64, 24);
  const mat = createPropBlurMaterial(0);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'player_prop_blur';
  mesh.position.set(-0.0016, -0.0134, -4.55);
  mesh.renderOrder = 3;
  return mesh;
}

export class PoValleyWorldScene {
  readonly scene: THREE.Scene;

  private readonly assetLoader: AssetLoader;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly sunDir = new THREE.Vector3();
  private readonly shadowRight = new THREE.Vector3();
  private readonly shadowUp = new THREE.Vector3();
  private readonly sunOffset = new THREE.Vector3();
  private readonly skyDome: THREE.Mesh;
  private readonly paintedSky = createPaintedSky();
  private skyTheatre?: TheatreId;
  private readonly panoramas = new Map<string, Promise<THREE.Texture>>();
  private readonly gradientSky: THREE.Material | THREE.Material[];
  private readonly piaveRoot: THREE.Group;
  private readonly playerRoot: THREE.Group;
  private readonly playerPropBlur: THREE.Mesh;
  private readonly windsock: THREE.Object3D | null;
  private readonly piaveGroup: ReturnType<typeof createPiaveRiverAndBridge>;
  private readonly combatVisuals: CombatVisuals;
  private readonly atmosphere: Atmosphere;
  private readonly mobile: boolean;
  private activeTheatre: TheatreId = 'piave';
  private prologueWorld: PrologueWorld | null = null;
  private suffolkWorld: SuffolkWorld | null = null;
  private segundaWorld: SegundaWorld | null = null;
  private lastSimTimeSec = 0;
  private propellerNode: THREE.Object3D | null = null;
  private atmosphereEnabled = true;
  private liveTuning: LiveTuning = { ...DEFAULT_LIVE_TUNING };
  private propBlurMaxOpacity: number = DEFAULT_LIVE_TUNING.propBlurOpacity;
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(assetLoader: AssetLoader, options?: WorldSceneOptions) {
    this.assetLoader = assetLoader;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(PALETTE.horizonFog);
    this.scene.fog = new THREE.Fog(
      PALETTE.horizonFog,
      LIGHTING_CONFIG.fogNear,
      LIGHTING_CONFIG.fogFar,
    );

    const [sx, sy, sz] = computeSunDirectionTuple(
      LIGHTING_CONFIG.sunElevationDeg,
      LIGHTING_CONFIG.sunAzimuthDeg,
    );
    this.sunDir.set(sx, sy, sz).normalize();
    const sunDir = this.sunDir;

    const shadowMapSize = options?.shadowMapSize ?? LIGHTING_CONFIG.shadowMapSize;
    this.sunLight = new THREE.DirectionalLight(PALETTE.sunColor, LIGHTING_CONFIG.sunIntensity);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    this.configureSunShadow();
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight(
      PALETTE.ambientSky,
      PALETTE.ambientGround,
      LIGHTING_CONFIG.hemiIntensity,
    );
    this.scene.add(this.hemiLight);

    // Cool sky rim light opposite the sun separates P-47 and bridge silhouettes from terrain.
    const rimAzim = THREE.MathUtils.degToRad(LIGHTING_CONFIG.sunAzimuthDeg + 165);
    const rimElev = THREE.MathUtils.degToRad(22);
    this.rimLight = new THREE.DirectionalLight(PALETTE.skyRimColor, LIGHTING_CONFIG.rimIntensity);
    this.rimLight.position.set(
      Math.cos(rimElev) * Math.sin(rimAzim) * 200,
      Math.sin(rimElev) * 200,
      Math.cos(rimElev) * Math.cos(rimAzim) * 200,
    );
    this.rimLight.castShadow = false;
    this.scene.add(this.rimLight);

    this.skyDome = createSkyDome(sunDir);
    this.gradientSky = this.skyDome.material;
    this.scene.add(this.skyDome);

    this.playerRoot = new THREE.Group();
    this.playerRoot.name = 'player_aircraft';
    this.scene.add(this.playerRoot);

    this.playerPropBlur = createPropBlurDisc();
    this.playerRoot.add(this.playerPropBlur);

    // Mount immediate procedural proxy synchronously, then queue p47 first before airfield/bridge/combat.
    const initialProxy = createP47Proxy();
    this.attachPlayerModel(initialProxy);

    void assetLoader.loadAssetOrProxy('p47', createP47Proxy).then((loaded) => {
      if (loaded.source === 'glb') {
        this.attachPlayerModel(loaded.object);
        initialProxy.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            child.geometry.dispose();
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            for (const m of mats) m.dispose();
          }
        });
      }
    });

    this.piaveRoot = new THREE.Group();
    this.piaveRoot.name = 'piave_world_root';
    this.scene.add(this.piaveRoot);

    const propPlacements = createEmptyWorldPropPlacements();
    const terrain = createPoValleyTerrain();
    this.piaveRoot.add(terrain);
    createItalianVillages(propPlacements);
    const scrambleFallback = createGermanScrambleStrip(propPlacements);
    this.piaveRoot.add(scrambleFallback);
    this.piaveRoot.add(createRunwayGroup());
    const airfieldGroup = createAirfieldStructures(assetLoader, propPlacements);
    this.windsock = airfieldGroup.getObjectByName('airfield_windsock') ?? null;
    this.piaveRoot.add(airfieldGroup);
    const countrysideGroup = createCountryside(propPlacements);
    this.piaveRoot.add(countrysideGroup);
    // Build roads + yards + crooked viottoli and foliage after all building placements are collected.
    const roads = createWindingRoads(propPlacements);
    this.piaveRoot.add(roads);
    const batches: ReturnType<typeof preparePiaveBatch>[] = [];
    const register = (mesh: THREE.InstancedMesh, include?: (index: number) => boolean) => {
      batches.push(preparePiaveBatch(mesh, include));
    };
    this.piaveGroup = createPiaveRiverAndBridge(assetLoader, sunDir, register);
    const ribbon = this.piaveGroup.getObjectByName('piave_river_ribbon')!;
    const registerFoliage = (mesh: THREE.InstancedMesh) => batches.push(preparePiaveBatch(mesh, 160));
    const foliage = createAutumnFoliage(propPlacements, [roads, ribbon], registerFoliage);
    this.piaveRoot.add(foliage, this.piaveGroup);
    for (const mesh of foliage.children) {
      if (mesh instanceof THREE.InstancedMesh) registerFoliage(mesh);
    }

    const eye = new THREE.Vector3();
    const view = new THREE.Frustum();
    const projection = new THREE.Matrix4();
    this.scene.onBeforeRender = (renderer, _scene, camera) => {
      const active = this.piaveRoot.visible ? batches
        : this.prologueWorld?.group.visible ? this.prologueWorld.sceneryBatches
        : this.suffolkWorld?.group.visible ? this.suffolkWorld.sceneryBatches
        : this.segundaWorld?.group.visible ? this.segundaWorld.sceneryBatches : null;
      if (!active?.length) return;
      view.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const shadow = this.sunLight.shadow;
      const casts = renderer.shadowMap.enabled && this.sunLight.castShadow;
      if (casts) shadow.updateMatrices(this.sunLight);
      const light = casts ? shadow.getFrustum() : null;
      eye.setFromMatrixPosition(camera.matrixWorld);
      if ((this.piaveRoot.visible || this.activeTheatre === 'segunda') && this.scene.fog instanceof THREE.Fog) {
        // Three r174 stores the far plane at index 4. Fog depth is measured along the camera axis.
        const far = view.planes[4]!;
        far.constant = Math.min(far.constant, this.scene.fog.far - far.normal.dot(eye));
      }
      for (const update of active) update(view, light, eye);
    };

    const instancedScenery = new THREE.Group();
    instancedScenery.name = 'world_instanced_scenery';
    this.piaveRoot.add(instancedScenery);

    const sceneryLoads = new Map<keyof WorldPropPlacements, Promise<THREE.InstancedMesh | null>>();
    for (const key of INSTANCED_SCENERY_KEYS) {
      const { id, sites } = piaveScenery(key, propPlacements);
      sceneryLoads.set(
        key,
        assetLoader.loadInstancedAsset(id, sites, instancedScenery, undefined, {
          name: `scenery_${key}`,
          castShadow: true,
          receiveShadow: true,
          frustumCulled: true,
          matteClamp: key !== 'piave-truck',
          localMaterial: id !== key || key === 'piave-truck',
          onLoaded: (mesh) => {
            applyValleyMist(mesh.material);
            batches.push(preparePiaveBatch(mesh, undefined, undefined, sunDir));
          },
        }),
      );
    }

    const retireWhenLoaded = (
      keys: ReadonlyArray<keyof WorldPropPlacements>,
      fallback: THREE.Object3D | null,
    ) => {
      if (!fallback) return;
      void Promise.all(keys.map((k) => sceneryLoads.get(k)!)).then((results) => {
        if (results.every((mesh) => mesh !== null)) {
          retireFallbackObject(fallback);
        }
      });
    };

    retireWhenLoaded(['ammo_depot', 'boxes01'], scrambleFallback);
    retireWhenLoaded(
      ['boxes01', 'barrel01', 'barricade01'],
      airfieldGroup.getObjectByName('airfield_arch_props_fallback') ?? null,
    );

    this.mobile = options?.mobile ?? false;
    this.atmosphere = createAtmosphere(sunDir);
    this.atmosphere.registerMistUniform(SHARED_VALLEY_MIST);
    const riverUniforms = this.piaveGroup.userData.riverUniforms as
      | { uMistStrength?: { value: number } }
      | undefined;
    if (riverUniforms?.uMistStrength) {
      this.atmosphere.registerMistUniform(riverUniforms.uMistStrength);
    }
    this.scene.add(this.atmosphere.group);

    // Combat visuals look up the bridge pier InstancedMesh by name, so build after the bridge.
    this.combatVisuals = new CombatVisuals(this.scene, assetLoader, sunDir);
  }

  private attachPlayerModel(model: THREE.Object3D): void {
    const keep = this.playerPropBlur;
    for (let i = this.playerRoot.children.length - 1; i >= 0; i -= 1) {
      const child = this.playerRoot.children[i]!;
      if (child !== keep) {
        this.playerRoot.remove(child);
      }
    }
    this.playerRoot.add(model);
    this.propellerNode = model.getObjectByName('propeller') ?? null;
  }

  getTheatre(): TheatreId {
    return this.activeTheatre;
  }

  getPrologueWorld(): PrologueWorld {
    if (!this.prologueWorld) {
      this.prologueWorld = createPrologueWorld(this.assetLoader);
      this.prologueWorld.group.visible = this.activeTheatre === 'prologue';
      this.scene.add(this.prologueWorld.group);
    }
    return this.prologueWorld;
  }

  getSuffolkWorld(): SuffolkWorld {
    if (!this.suffolkWorld) {
      this.suffolkWorld = createSuffolkWorld(this.assetLoader);
      this.suffolkWorld.group.visible = this.activeTheatre === 'suffolk';
      this.scene.add(this.suffolkWorld.group);
    }
    return this.suffolkWorld;
  }

  setTheatre(theatre: TheatreId): void {
    if (this.activeTheatre === 'segunda' && theatre !== 'segunda') this.resetSegunda();
    this.activeTheatre = theatre;
    if (theatre === 'prologue') {
      this.getPrologueWorld();
    } else if (theatre === 'suffolk') {
      this.getSuffolkWorld();
    }

    if (theatre === 'segunda' && !this.segundaWorld) {
      this.segundaWorld = new SegundaWorld(this.assetLoader, this.sunDir);
      this.scene.add(this.segundaWorld.group);
    }
    if (this.segundaWorld) this.segundaWorld.group.visible = theatre === 'segunda';
    this.piaveRoot.visible = theatre === 'piave';
    if (this.prologueWorld) {
      this.prologueWorld.group.visible = theatre === 'prologue';
    }
    if (this.suffolkWorld) {
      this.suffolkWorld.group.visible = theatre === 'suffolk';
    }
    this.combatVisuals.setPiaveEntitiesVisible(theatre === 'piave');
    this.applyActiveTheatreAtmosphere();
  }

  triggerPrologueBlast(pilotView = false): void {
    this.getPrologueWorld().triggerMunitionsHangarBlast(pilotView);
  }

  resetPrologueBlast(): void {
    if (this.prologueWorld) {
      this.prologueWorld.resetBlast();
    }
  }

  private selectSky(theatre: TheatreId): void {
    if (theatre === 'segunda' || typeof document === 'undefined') return;
    const piave = theatre === 'piave';
    const file = piave ? 'piave-dolomites.png' : 'suffolk.webp';
    let panorama = this.panoramas.get(file);
    if (!panorama) {
      const url = new URL(`assets/wave25-sky/${file}`, document.baseURI);
      panorama = new THREE.TextureLoader().loadAsync(url.href).then(texture => {
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.wrapS = THREE.RepeatWrapping;
        if (piave) texture.anisotropy = 8;
        return texture;
      });
      this.panoramas.set(file, panorama);
    }
    panorama.then(texture => {
      if (this.activeTheatre !== theatre) return;
      const preset = THEATRE_ATMOSPHERE[theatre];
      const uniforms = this.paintedSky.uniforms;
      uniforms.panorama!.value = texture;
      uniforms.afternoon!.value = theatre === 'prologue';
      uniforms.piave!.value = piave;
      uniforms.azimuth!.value = piave ? 0 : THREE.MathUtils.degToRad(preset.sunAzimuthDeg);
      uniforms.pole!.value.setHex(piave ? 0x89bfe8 : theatre === 'suffolk' ? 0x1a73d8 : preset.skyZenith);
      uniforms.haze!.value.setHex(preset.fogColor);
      this.skyDome.material = this.paintedSky;
    }, error => {
      this.panoramas.delete(file);
      console.warn('Using gradient sky', error);
    });
  }

  private configureSunShadow(): void {
    const piave = this.activeTheatre === 'piave';
    const plain = this.activeTheatre === 'prologue';
    const winter = this.activeTheatre === 'segunda';
    const shadow = this.sunLight.shadow;
    const camera = shadow.camera;
    const half = LIGHTING_CONFIG.shadowFrustumHalf;
    camera.right = piave ? 360 : winter ? 230 : half;
    camera.left = -camera.right;
    camera.top = piave ? 165 : winter ? 140 : half;
    camera.bottom = -camera.top;
    camera.zoom = plain ? 0.4 : 1;
    camera.near = 10;
    camera.far = winter ? 1240 : piave ? 1000 : plain ? 800 : 420;
    camera.updateProjectionMatrix();
    shadow.bias = winter ? -0.000055 : piave ? -0.0002 : -0.0005;
    shadow.normalBias = winter ? 0.055 : 0.04;
    this.sunOffset.copy(this.sunDir).multiplyScalar(piave || winter ? 500 : plain ? 380 : 180);
    this.shadowRight.crossVectors(camera.up, this.sunDir).normalize();
    this.shadowUp.crossVectors(this.sunDir, this.shadowRight);
  }

  private applyActiveTheatreAtmosphere(): void {
    this.skyDome.material = this.gradientSky;
    const preset = THEATRE_ATMOSPHERE[this.activeTheatre];
    const isPiave = this.activeTheatre === 'piave';
    const sunElev = isPiave ? this.liveTuning.sunElevationDeg : preset.sunElevationDeg;
    const sunAzim = isPiave ? this.liveTuning.sunAzimuthDeg : preset.sunAzimuthDeg;
    const sunIntensity = isPiave ? this.liveTuning.sunIntensity : preset.sunIntensity;
    const hemiIntensity = isPiave ? this.liveTuning.hemiIntensity : preset.hemiIntensity;

    const [sx, sy, sz] = computeSunDirectionTuple(sunElev, sunAzim);
    this.sunDir.set(sx, sy, sz).normalize();
    this.configureSunShadow();

    this.sunLight.color.setHex(preset.sunColor);
    this.sunLight.intensity = sunIntensity;
    this.sunLight.position.copy(this.sunLight.target.position).add(this.sunOffset);
    this.sunLight.target.updateMatrixWorld();

    this.hemiLight.color.setHex(preset.ambientSky);
    this.hemiLight.groundColor.setHex(preset.ambientGround);
    this.hemiLight.intensity = hemiIntensity;

    const rimAzim = THREE.MathUtils.degToRad(sunAzim + 165);
    const rimElev = THREE.MathUtils.degToRad(22);
    this.rimLight.color.setHex(preset.skyRimColor);
    this.rimLight.intensity = preset.rimIntensity;
    this.rimLight.position.set(
      Math.cos(rimElev) * Math.sin(rimAzim) * 200,
      Math.sin(rimElev) * 200,
      Math.cos(rimElev) * Math.cos(rimAzim) * 200,
    );

    updateSkyColors(this.skyDome, {
      zenith: preset.skyZenith,
      mid: preset.skyMid,
      horizon: preset.skyHorizon,
      sun: preset.sunColor,
      mistWarmth: this.activeTheatre === 'segunda' ? 0.24 : 1,
      december: this.activeTheatre === 'segunda',
      sunDisc: this.activeTheatre === 'segunda' ? 2 : 0,
    });
    updateSkySunDirection(this.skyDome, this.sunDir);
    this.skyTheatre = undefined;
    SHARED_HORIZON_SUN_DIR.value.copy(this.sunDir);

    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.setHex(preset.fogColor);
    }
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.setHex(preset.fogColor);
    }

    const riverUniforms = this.piaveGroup.userData.riverUniforms as
      | { uSunDir?: { value: THREE.Vector3 } }
      | undefined;
    if (riverUniforms?.uSunDir) {
      riverUniforms.uSunDir.value.copy(this.sunDir);
    }

    this.applyFogAndMist();
  }

  syncFromState(renderState: WorldRenderState, camera: THREE.PerspectiveCamera, pilotView = false): void {
    const p = renderState.player;
    this.playerRoot.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.euler.set(
      THREE.MathUtils.degToRad(p.rotationDeg.x),
      THREE.MathUtils.degToRad(p.rotationDeg.y),
      THREE.MathUtils.degToRad(p.rotationDeg.z),
      'YXZ',
    );
    this.playerRoot.quaternion.setFromEuler(this.euler);
    this.playerRoot.visible = !p.isDead && !pilotView;

    if (this.propellerNode && !p.isDead) {
      this.propellerNode.rotation.z = p.propAngle;
    }

    const spinRate = p.isDead ? 0 : computePropSpinRate(p.throttle, p.speed);
    const blurAlpha = THREE.MathUtils.smoothstep(spinRate, 19, 54);
    const showBlur = !p.isDead && blurAlpha > 0.01 && this.propBlurMaxOpacity > 0.005;
    this.playerPropBlur.visible = showBlur;
    if (showBlur) {
      this.playerPropBlur.rotation.z = p.propAngle * 0.78;
      const mat = this.playerPropBlur.material as THREE.MeshBasicMaterial;
      mat.opacity = blurAlpha * this.propBlurMaxOpacity;
    }

    const t = renderState.simTimeSec;
    const dtSec = Math.max(0, Math.min(0.1, t - this.lastSimTimeSec));
    this.lastSimTimeSec = t;
    updateAirfieldFlags(t);

    if (this.windsock && this.activeTheatre === 'piave') {
      this.windsock.rotation.y = 0.4 + Math.sin(t * 1.9) * 0.18;
      this.windsock.rotation.z = -0.14 + Math.sin(t * 4.3) * 0.08;
    }

    const target = this.sunLight.target.position;
    target.set(p.pos.x, p.pos.y, p.pos.z);
    const winter = this.activeTheatre === 'segunda';
    if (this.activeTheatre === 'piave' || winter) {
      const ahead = winter ? 112 : 230;
      target.y = winter ? Math.min(60, target.y * 0.42) : Math.min(48, target.y * 0.32);
      target.x -= Math.sin(this.euler.y) * ahead;
      target.z -= Math.cos(this.euler.y) * ahead;
      // Snap in the light plane so static silhouettes stay on the same texels through a bank.
      const { camera, mapSize } = this.sunLight.shadow;
      for (const axis of [this.shadowRight, this.shadowUp]) {
        const pitch = axis === this.shadowRight ? 2 * camera.right / mapSize.x : 2 * camera.top / mapSize.y;
        const distance = target.dot(axis);
        target.addScaledVector(axis, Math.round(distance / pitch) * pitch - distance);
      }
    } else if (this.activeTheatre === 'prologue') {
      // Keep the aircraft and the ground ahead in the same shadow map.
      target.y *= 0.5;
      target.x -= Math.sin(this.euler.y) * 165;
      target.z -= Math.cos(this.euler.y) * 165;
    }
    this.sunLight.position.copy(this.sunLight.target.position).add(this.sunOffset);
    this.sunLight.target.updateMatrixWorld();

    if (renderState.screen !== 'menu' && this.skyTheatre !== this.activeTheatre) {
      this.skyTheatre = this.activeTheatre;
      this.selectSky(this.activeTheatre);
    }
    this.skyDome.position.copy(camera.position);

    if ((this.activeTheatre === 'piave' || this.activeTheatre === 'prologue') && this.scene.fog instanceof THREE.Fog) {
      this.paintedSky.uniforms.horizonDrop!.value = Math.max(0, camera.position.y) / this.scene.fog.far;
    }
    if (this.activeTheatre === 'piave') {
      updatePiaveWater(this.piaveGroup, t);
    } else if (this.activeTheatre === 'prologue') {
      this.prologueWorld?.update(dtSec, t);
    } else if (this.activeTheatre === 'suffolk') {
      this.suffolkWorld?.update(dtSec, t);
    }

    this.atmosphere.update(camera, t, this.mobile);
  }

  private applyFogAndMist(): void {
    const preset = THEATRE_ATMOSPHERE[this.activeTheatre];
    const isPiave = this.activeTheatre === 'piave';
    const t = this.liveTuning;
    const enabled = this.atmosphereEnabled;

    const baseNear = isPiave ? t.fogNear : preset.fogNear;
    const baseFar = isPiave ? t.fogFar : preset.fogFar;
    const baseMistStrength = isPiave ? t.mistStrength : preset.mistStrength;
    const baseMistClose = isPiave ? t.mistCloseBase : preset.mistCloseBase;
    const baseMistFalloff = isPiave ? t.mistHeightFalloff : preset.mistFalloff;

    const fogNear = enabled ? baseNear : 1800;
    const fogFar = enabled ? Math.max(baseNear + 50, baseFar) : 12000;
    const mistStrength = enabled ? baseMistStrength : 0;

    setValleyMistUniforms({
      colorHex: preset.mistColor,
      strength: mistStrength,
      closeBase: baseMistClose,
      farRamp: preset.mistFarRamp,
      heightFalloff: baseMistFalloff,
      baseY: preset.mistBaseY,
      cap: preset.mistCap,
    });

    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.near = fogNear;
      this.scene.fog.far = fogFar;
    }
    const riverUniforms = this.piaveGroup.userData.riverUniforms as
      | {
          uFogNear?: { value: number };
          uFogFar?: { value: number };
          uMistStrength?: { value: number };
          uSunDir?: { value: THREE.Vector3 };
        }
      | undefined;
    if (riverUniforms?.uFogNear) riverUniforms.uFogNear.value = fogNear;
    if (riverUniforms?.uFogFar) riverUniforms.uFogFar.value = fogFar;
    if (riverUniforms?.uMistStrength) riverUniforms.uMistStrength.value = mistStrength;
  }

  getLiveTuning(): LiveTuning {
    return { ...this.liveTuning };
  }

  applyLiveTuning(tuning: LiveTuning, camera?: THREE.PerspectiveCamera, forceAllTheatres = false): void {
    this.liveTuning = { ...tuning };
    this.propBlurMaxOpacity = tuning.propBlurOpacity;
    this.combatVisuals.setPropBlurOpacity(tuning.propBlurOpacity);

    if (camera) {
      camera.fov = tuning.cameraFov;
      camera.updateProjectionMatrix();
    }

    if (this.activeTheatre !== 'piave' && !forceAllTheatres) {
      return;
    }

    if (forceAllTheatres && this.activeTheatre !== 'piave') {
      const enabled = this.atmosphereEnabled;
      const fogNear = enabled ? tuning.fogNear : 1800;
      const fogFar = enabled ? Math.max(tuning.fogNear + 50, tuning.fogFar) : 12000;
      SHARED_VALLEY_MIST.value = enabled ? tuning.mistStrength : 0;
      SHARED_VALLEY_MIST_UNIFORMS.uMistCloseBase.value = tuning.mistCloseBase;
      SHARED_VALLEY_MIST_UNIFORMS.uMistHeightFalloff.value = tuning.mistHeightFalloff;
      if (this.scene.fog instanceof THREE.Fog) {
        this.scene.fog.near = fogNear;
        this.scene.fog.far = fogFar;
      }
      const [sx, sy, sz] = computeSunDirectionTuple(tuning.sunElevationDeg, tuning.sunAzimuthDeg);
      this.sunDir.set(sx, sy, sz).normalize();
      if (this.activeTheatre === 'segunda') {
        this.configureSunShadow();
        SHARED_HORIZON_SUN_DIR.value.copy(this.sunDir);
      } else {
        this.sunOffset.copy(this.sunDir).multiplyScalar(180);
      }
      this.sunLight.intensity = tuning.sunIntensity;
      this.hemiLight.intensity = tuning.hemiIntensity;
      updateSkySunDirection(this.skyDome, this.sunDir);
      return;
    }

    this.applyActiveTheatreAtmosphere();
  }

  setAtmosphereEnabled(enabled: boolean): void {
    this.atmosphereEnabled = enabled;
    this.atmosphere.setEnabled(enabled);
    this.applyFogAndMist();
  }

  get segundaDefenseStatus() {
    return this.segundaWorld?.defenseStatus ?? 'idle';
  }

  get segundaDefensesReady(): boolean {
    return this.activeTheatre === 'segunda' && this.segundaDefenseStatus === 'ready';
  }

  segundaCargoVisible(id: SegundaTrainId, camera: THREE.PerspectiveCamera, cssHeight: number,
    paused: boolean, covered?: (x: number, y: number) => boolean): boolean {
    return this.activeTheatre === 'segunda' &&
      !!this.segundaWorld?.cargoVisible(id, camera, this.playerRoot, cssHeight, paused, covered);
  }

  resetSegunda(): void {
    this.segundaWorld?.reset();
    this.combatVisuals.resetTransientVfx();
  }

  stepSegunda(session: SegundaSession, dt: number): void {
    if (this.activeTheatre === 'segunda') this.segundaWorld?.step(session, dt);
  }

  syncCombat(
    session: MissionSession,
    renderState: WorldRenderState,
    alpha: number,
    camera: THREE.PerspectiveCamera,
  ): void {
    const { combat, segunda } = session;
    if (this.activeTheatre === 'segunda') {
      this.segundaWorld?.sync(segunda, alpha, this.skyDome.position);
      if (segunda.fatalImpact) this.combatVisuals.syncFatalImpact(combat, renderState.simTimeSec, segunda.fatalImpact);
    } else if (this.activeTheatre === 'piave') {
      this.combatVisuals.sync(combat, renderState, alpha, camera, this.piaveGroup.syncBridge(combat));
    } else {
      this.combatVisuals.syncPlayerTracers(session[this.activeTheatre].combat.playerBullets, renderState);
    }
  }
}
