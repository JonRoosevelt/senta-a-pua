import * as THREE from 'three';
import type { CombatState } from '../combat/targets.ts';
import type { WorldRenderState } from '../core/state.ts';
import { computePropSpinRate } from '../flight/flightModel.ts';
import type { AssetLoader } from '../render/assetLoader.ts';
import { computeSunDirectionTuple, LIGHTING_CONFIG, PALETTE } from '../render/palette.ts';
import { DEFAULT_LIVE_TUNING, type LiveTuning } from '../tuning/tuningSchema.ts';
import { createAirfieldStructures, createAutumnFoliage } from './airfieldProps.ts';
import { createAtmosphere, type Atmosphere } from './atmosphere.ts';
import { CombatVisuals } from './combatVisuals.ts';
import { createCountryside } from './countryside.ts';
import { createP47Proxy } from './p47Proxy.ts';
import { createPiaveRiverAndBridge, updatePiaveWater } from './piave.ts';
import {
  createDolomitesRing,
  createEmptyWorldPropPlacements,
  createGermanScrambleStrip,
  createItalianVillages,
  createPoValleyTerrain,
  createWindingRoads,
  SHARED_HORIZON_SUN_DIR,
  type WorldPropPlacements,
} from './poValley.ts';
import { createRunwayGroup } from './runway.ts';
import { createSkyDome, updateSkySunDirection } from './sky.ts';
import {
  applyValleyMist,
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

  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly sunDir = new THREE.Vector3();
  private readonly sunOffset = new THREE.Vector3();
  private readonly skyDome: THREE.Mesh;
  private readonly dolomitesRing: THREE.Object3D;
  private readonly playerRoot: THREE.Group;
  private readonly playerPropBlur: THREE.Mesh;
  private readonly windsock: THREE.Object3D | null;
  private readonly piaveGroup: THREE.Group;
  private readonly combatVisuals: CombatVisuals;
  private readonly atmosphere: Atmosphere;
  private readonly mobile: boolean;
  private propellerNode: THREE.Object3D | null = null;
  private atmosphereEnabled = true;
  private liveTuning: LiveTuning = { ...DEFAULT_LIVE_TUNING };
  private propBlurMaxOpacity: number = DEFAULT_LIVE_TUNING.propBlurOpacity;
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(assetLoader: AssetLoader, options?: WorldSceneOptions) {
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
    this.sunOffset.copy(sunDir).multiplyScalar(180);

    const shadowMapSize = options?.shadowMapSize ?? LIGHTING_CONFIG.shadowMapSize;
    this.sunLight = new THREE.DirectionalLight(PALETTE.sunColor, LIGHTING_CONFIG.sunIntensity);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    const half = LIGHTING_CONFIG.shadowFrustumHalf;
    this.sunLight.shadow.camera.left = -half;
    this.sunLight.shadow.camera.right = half;
    this.sunLight.shadow.camera.top = half;
    this.sunLight.shadow.camera.bottom = -half;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 420;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.04;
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

    const propPlacements = createEmptyWorldPropPlacements();
    const terrain = createPoValleyTerrain();
    this.scene.add(terrain);
    this.dolomitesRing = createDolomitesRing();
    this.scene.add(this.dolomitesRing);
    const villagesGroup = createItalianVillages(propPlacements);
    this.scene.add(villagesGroup);
    const scrambleFallback = createGermanScrambleStrip(propPlacements);
    this.scene.add(scrambleFallback);
    this.scene.add(createRunwayGroup());
    const airfieldGroup = createAirfieldStructures(assetLoader, propPlacements);
    this.windsock = airfieldGroup.getObjectByName('airfield_windsock') ?? null;
    this.scene.add(airfieldGroup);
    const countrysideGroup = createCountryside(propPlacements);
    this.scene.add(countrysideGroup);
    // Build roads + yards + crooked viottoli and foliage after all building placements are collected.
    this.scene.add(createWindingRoads(propPlacements));
    this.scene.add(createAutumnFoliage(propPlacements));
    this.piaveGroup = createPiaveRiverAndBridge(assetLoader, sunDir);
    this.scene.add(this.piaveGroup);

    const instancedScenery = new THREE.Group();
    instancedScenery.name = 'world_instanced_scenery';
    this.scene.add(instancedScenery);

    const sceneryLoads = new Map<keyof WorldPropPlacements, Promise<THREE.InstancedMesh | null>>();
    for (const key of INSTANCED_SCENERY_KEYS) {
      sceneryLoads.set(
        key,
        assetLoader.loadInstancedAsset(key, propPlacements[key], instancedScenery, undefined, {
          name: `scenery_${key}`,
          castShadow: true,
          receiveShadow: true,
          frustumCulled: false,
          matteClamp: true,
          onLoaded: (mesh) => {
            applyValleyMist(mesh.material);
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

    retireWhenLoaded(
      ['house01', 'village_building', 'church'],
      villagesGroup.getObjectByName('villages_procedural_fallback') ?? null,
    );
    retireWhenLoaded(
      ['farmhouse'],
      countrysideGroup.getObjectByName('countryside_farmhouses') ?? null,
    );
    retireWhenLoaded(['ammo_depot', 'boxes01'], scrambleFallback);
    retireWhenLoaded(
      ['church01', 'house01', 'boxes01', 'barrel01', 'barricade01'],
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

  syncFromState(renderState: WorldRenderState, camera: THREE.PerspectiveCamera): void {
    const p = renderState.player;
    this.playerRoot.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.euler.set(
      THREE.MathUtils.degToRad(p.rotationDeg.x),
      THREE.MathUtils.degToRad(p.rotationDeg.y),
      THREE.MathUtils.degToRad(p.rotationDeg.z),
      'YXZ',
    );
    this.playerRoot.quaternion.setFromEuler(this.euler);
    this.playerRoot.visible = !p.isDead;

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

    if (this.windsock) {
      const t = renderState.simTimeSec;
      this.windsock.rotation.y = 0.4 + Math.sin(t * 1.9) * 0.18;
      this.windsock.rotation.z = -0.14 + Math.sin(t * 4.3) * 0.08;
    }

    // Follow player with the directional shadow frustum so runway shadows stay sharp.
    this.sunLight.target.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.sunLight.position.copy(this.sunLight.target.position).add(this.sunOffset);
    this.sunLight.target.updateMatrixWorld();

    this.skyDome.position.set(camera.position.x, 0, camera.position.z);
    // Keep the Dolomites ring perpetually >= 5 km out on the horizon with subtle 10% parallax.
    this.dolomitesRing.position.set(camera.position.x * 0.9, 0, camera.position.z * 0.9);
    updatePiaveWater(this.piaveGroup, renderState.simTimeSec);
    this.atmosphere.update(camera, renderState.simTimeSec, this.mobile);
  }

  private applyFogAndMist(): void {
    const t = this.liveTuning;
    const enabled = this.atmosphereEnabled;
    const fogNear = enabled ? t.fogNear : 1800;
    const fogFar = enabled ? Math.max(t.fogNear + 50, t.fogFar) : 12000;
    const mistStrength = enabled ? t.mistStrength : 0;

    SHARED_VALLEY_MIST.value = mistStrength;
    SHARED_VALLEY_MIST_UNIFORMS.uMistCloseBase.value = t.mistCloseBase;
    SHARED_VALLEY_MIST_UNIFORMS.uMistHeightFalloff.value = t.mistHeightFalloff;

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

  applyLiveTuning(tuning: LiveTuning, camera?: THREE.PerspectiveCamera): void {
    this.liveTuning = { ...tuning };
    this.applyFogAndMist();

    const [sx, sy, sz] = computeSunDirectionTuple(tuning.sunElevationDeg, tuning.sunAzimuthDeg);
    this.sunDir.set(sx, sy, sz).normalize();
    this.sunOffset.copy(this.sunDir).multiplyScalar(180);
    this.sunLight.intensity = tuning.sunIntensity;
    this.sunLight.position.copy(this.sunLight.target.position).add(this.sunOffset);
    this.sunLight.target.updateMatrixWorld();
    this.hemiLight.intensity = tuning.hemiIntensity;

    const rimAzim = THREE.MathUtils.degToRad(tuning.sunAzimuthDeg + 165);
    const rimElev = THREE.MathUtils.degToRad(22);
    this.rimLight.position.set(
      Math.cos(rimElev) * Math.sin(rimAzim) * 200,
      Math.sin(rimElev) * 200,
      Math.cos(rimElev) * Math.cos(rimAzim) * 200,
    );

    updateSkySunDirection(this.skyDome, this.sunDir);
    SHARED_HORIZON_SUN_DIR.value.copy(this.sunDir);
    const riverUniforms = this.piaveGroup.userData.riverUniforms as
      | { uSunDir?: { value: THREE.Vector3 } }
      | undefined;
    if (riverUniforms?.uSunDir) {
      riverUniforms.uSunDir.value.copy(this.sunDir);
    }

    this.propBlurMaxOpacity = tuning.propBlurOpacity;
    this.combatVisuals.setPropBlurOpacity(tuning.propBlurOpacity);

    if (camera) {
      camera.fov = tuning.cameraFov;
      camera.updateProjectionMatrix();
    }
  }

  setAtmosphereEnabled(enabled: boolean): void {
    this.atmosphereEnabled = enabled;
    this.atmosphere.setEnabled(enabled);
    this.applyFogAndMist();
  }

  syncCombat(
    combat: CombatState,
    renderState: WorldRenderState,
    alpha: number,
    camera: THREE.PerspectiveCamera,
  ): void {
    this.combatVisuals.sync(combat, renderState, alpha, camera);
  }
}
