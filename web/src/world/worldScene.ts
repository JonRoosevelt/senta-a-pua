import * as THREE from 'three';
import type { CombatState } from '../combat/targets.ts';
import type { WorldRenderState } from '../core/state.ts';
import type { AssetLoader } from '../render/assetLoader.ts';
import { LIGHTING_CONFIG, PALETTE } from '../render/palette.ts';
import { createAirfieldStructures, createAutumnFoliage } from './airfieldProps.ts';
import { createAtmosphere, type Atmosphere } from './atmosphere.ts';
import { CombatVisuals } from './combatVisuals.ts';
import { createCountryside } from './countryside.ts';
import { createP47Proxy } from './p47Proxy.ts';
import { createPiaveRiverAndBridge, updatePiaveWater } from './piave.ts';
import {
  createDolomitesRing,
  createGermanScrambleStrip,
  createItalianVillages,
  createPoValleyTerrain,
  createWindingRoads,
} from './poValley.ts';
import { createRunwayGroup } from './runway.ts';
import { createSkyDome } from './sky.ts';

export interface WorldSceneOptions {
  shadowMapSize?: number;
  mobile?: boolean;
}

function createPropBlurDisc(): THREE.Mesh {
  const geo = new THREE.CircleGeometry(1.82, 20);
  const mat = new THREE.MeshBasicMaterial({
    color: 0x222426,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0, 0.12, -4.85);
  mesh.renderOrder = 3;
  return mesh;
}

export class PoValleyWorldScene {
  readonly scene: THREE.Scene;

  private readonly sunLight: THREE.DirectionalLight;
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
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(assetLoader: AssetLoader, options?: WorldSceneOptions) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(PALETTE.horizonFog);
    this.scene.fog = new THREE.Fog(
      PALETTE.horizonFog,
      LIGHTING_CONFIG.fogNear,
      LIGHTING_CONFIG.fogFar,
    );

    const elev = THREE.MathUtils.degToRad(LIGHTING_CONFIG.sunElevationDeg);
    const azim = THREE.MathUtils.degToRad(LIGHTING_CONFIG.sunAzimuthDeg);
    const sunDir = new THREE.Vector3(
      Math.cos(elev) * Math.sin(azim),
      Math.sin(elev),
      Math.cos(elev) * Math.cos(azim),
    ).normalize();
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

    const hemiLight = new THREE.HemisphereLight(
      PALETTE.ambientSky,
      PALETTE.ambientGround,
      LIGHTING_CONFIG.hemiIntensity,
    );
    this.scene.add(hemiLight);

    // Cool sky rim light opposite the sun separates P-47 and bridge silhouettes from terrain.
    const rimAzim = THREE.MathUtils.degToRad(LIGHTING_CONFIG.sunAzimuthDeg + 165);
    const rimElev = THREE.MathUtils.degToRad(22);
    const rimLight = new THREE.DirectionalLight(PALETTE.skyRimColor, LIGHTING_CONFIG.rimIntensity);
    rimLight.position.set(
      Math.cos(rimElev) * Math.sin(rimAzim) * 200,
      Math.sin(rimElev) * 200,
      Math.cos(rimElev) * Math.cos(rimAzim) * 200,
    );
    rimLight.castShadow = false;
    this.scene.add(rimLight);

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

    const terrain = createPoValleyTerrain();
    this.scene.add(terrain);
    this.dolomitesRing = createDolomitesRing();
    this.scene.add(this.dolomitesRing);
    this.scene.add(createWindingRoads());
    this.scene.add(createItalianVillages());
    this.scene.add(createGermanScrambleStrip());
    this.scene.add(createRunwayGroup());
    const airfieldGroup = createAirfieldStructures(assetLoader);
    this.windsock = airfieldGroup.getObjectByName('airfield_windsock') ?? null;
    this.scene.add(airfieldGroup);
    this.scene.add(createAutumnFoliage());
    this.scene.add(createCountryside());
    this.piaveGroup = createPiaveRiverAndBridge(assetLoader, sunDir);
    this.scene.add(this.piaveGroup);

    this.mobile = options?.mobile ?? false;
    this.atmosphere = createAtmosphere(sunDir);
    const terrainMist = terrain.userData.mistUniform as { value: number } | undefined;
    if (terrainMist) this.atmosphere.registerMistUniform(terrainMist);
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

    if (this.propellerNode) {
      this.propellerNode.rotation.z = p.propAngle;
    }

    const propSpinning = !p.isDead && (p.throttle > 0.08 || p.speed > 4);
    this.playerPropBlur.visible = propSpinning;
    if (propSpinning) {
      this.playerPropBlur.rotation.z = p.propAngle * 0.7;
      const mat = this.playerPropBlur.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.min(0.32, 0.16 + p.throttle * 0.16);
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

  setAtmosphereEnabled(enabled: boolean): void {
    this.atmosphere.setEnabled(enabled);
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
