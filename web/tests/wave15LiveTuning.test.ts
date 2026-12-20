import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { AssetLoader } from '../src/render/assetLoader.ts';
import { ChaseCameraController } from '../src/render/camera.ts';
import { createLiveTuningController } from '../src/tuning/liveTuningController.ts';
import {
  DEFAULT_LIVE_TUNING,
  mergeLiveTuning,
  sanitizeLiveTuning,
  TUNING_SPEC,
} from '../src/tuning/tuningSchema.ts';
import { SHARED_HORIZON_SUN_DIR } from '../src/world/poValley.ts';
import { SHARED_VALLEY_MIST, SHARED_VALLEY_MIST_UNIFORMS } from '../src/world/valleyMist.ts';
import { PoValleyWorldScene } from '../src/world/worldScene.ts';

describe('Wave 15 live tuning schema & engine', () => {
  it('defines all 12 dialed-back defaults inside their TUNING_SPEC bounds', () => {
    expect(TUNING_SPEC.length).toBe(12);
    expect(DEFAULT_LIVE_TUNING.fogNear).toBe(280);
    expect(DEFAULT_LIVE_TUNING.fogFar).toBe(3100);
    expect(DEFAULT_LIVE_TUNING.mistStrength).toBe(1.0);
    expect(DEFAULT_LIVE_TUNING.mistCloseBase).toBe(0.07);
    expect(DEFAULT_LIVE_TUNING.mistHeightFalloff).toBe(0.012);
    expect(DEFAULT_LIVE_TUNING.sunElevationDeg).toBe(11.5);
    expect(DEFAULT_LIVE_TUNING.sunAzimuthDeg).toBe(130.5);
    expect(DEFAULT_LIVE_TUNING.sunIntensity).toBe(2.85);
    expect(DEFAULT_LIVE_TUNING.hemiIntensity).toBe(0.85);
    expect(DEFAULT_LIVE_TUNING.exposure).toBe(1.0);
    expect(DEFAULT_LIVE_TUNING.propBlurOpacity).toBe(0.56);
    expect(DEFAULT_LIVE_TUNING.cameraFov).toBe(56);

    for (const field of TUNING_SPEC) {
      const val = DEFAULT_LIVE_TUNING[field.key];
      expect(val, `${field.key} >= min`).toBeGreaterThanOrEqual(field.min);
      expect(val, `${field.key} <= max`).toBeLessThanOrEqual(field.max);
    }
  });

  it('sanitizes input by clamping out-of-range numbers and rejecting non-finite/non-number/unknown keys', () => {
    expect(sanitizeLiveTuning(null)).toEqual({});
    expect(sanitizeLiveTuning(undefined)).toEqual({});
    expect(sanitizeLiveTuning([1, 2, 3])).toEqual({});
    expect(sanitizeLiveTuning('fogNear')).toEqual({});

    const cleaned = sanitizeLiveTuning({
      fogNear: -50,
      fogFar: 99999,
      mistStrength: 4.5,
      mistCloseBase: -0.2,
      mistHeightFalloff: 0.001,
      sunElevationDeg: Number.NaN,
      sunAzimuthDeg: Number.POSITIVE_INFINITY,
      sunIntensity: '2.5',
      hemiIntensity: true,
      exposure: 1.4,
      propBlurOpacity: 0.3,
      cameraFov: 99,
      unknownHack: 123,
      __proto__: { polluted: true },
    });

    expect(cleaned).toEqual({
      fogNear: 50,
      fogFar: 8000,
      mistStrength: 2.0,
      mistCloseBase: 0,
      mistHeightFalloff: 0.004,
      exposure: 1.4,
      propBlurOpacity: 0.3,
      cameraFov: 80,
    });
    expect('unknownHack' in cleaned).toBe(false);
    expect('sunElevationDeg' in cleaned).toBe(false);
    expect('sunAzimuthDeg' in cleaned).toBe(false);
    expect('sunIntensity' in cleaned).toBe(false);
    expect('hemiIntensity' in cleaned).toBe(false);

    const merged = mergeLiveTuning({ fogNear: 400, unknownKey: 7 });
    expect(merged.fogNear).toBe(400);
    expect(merged.fogFar).toBe(DEFAULT_LIVE_TUNING.fogFar);
    expect(merged.mistCloseBase).toBe(DEFAULT_LIVE_TUNING.mistCloseBase);
  });

  it('updates live controller state incrementally, notifies subscribers, and resets cleanly', () => {
    const applied: number[] = [];
    const seen: number[] = [];
    const ctrl = createLiveTuningController((next) => {
      applied.push(next.fogNear);
    });
    const unsub = ctrl.subscribe((next) => {
      seen.push(next.fogFar);
    });

    const step1 = ctrl.apply({ fogNear: 420, exposure: 1.18 });
    expect(step1.fogNear).toBe(420);
    expect(step1.exposure).toBe(1.18);
    expect(step1.fogFar).toBe(DEFAULT_LIVE_TUNING.fogFar);

    const step2 = ctrl.apply({ fogFar: 4200 });
    expect(step2.fogNear).toBe(420);
    expect(step2.fogFar).toBe(4200);
    expect(applied).toEqual([420, 420]);
    expect(seen).toEqual([DEFAULT_LIVE_TUNING.fogFar, 4200]);

    unsub();
    const reset = ctrl.reset();
    expect(reset).toEqual(DEFAULT_LIVE_TUNING);
    expect(seen.length).toBe(2);
  });

  it('applies live fog, mist, sun, and FOV changes to PoValleyWorldScene and preserves QA mist-off override', () => {
    const loader = new AssetLoader({ manifestUrl: 'invalid://skip' });
    const world = new PoValleyWorldScene(loader, { shadowMapSize: 512 });
    const camCtrl = new ChaseCameraController(16 / 9);
    camCtrl.updateProjection(1280, 720);

    try {
      const custom = mergeLiveTuning({
        fogNear: 450,
        fogFar: 4200,
        mistStrength: 1.5,
        mistCloseBase: 0.14,
        mistHeightFalloff: 0.018,
        sunElevationDeg: 28,
        sunAzimuthDeg: 200,
        sunIntensity: 3.4,
        hemiIntensity: 1.1,
        propBlurOpacity: 0.2,
        cameraFov: 68,
      });

      world.applyLiveTuning(custom, camCtrl.camera);
      camCtrl.setBaseFov(custom.cameraFov);

      expect(world.getLiveTuning()).toEqual(custom);
      const fog = world.scene.fog as THREE.Fog;
      expect(fog.near).toBe(450);
      expect(fog.far).toBe(4200);
      expect(SHARED_VALLEY_MIST.value).toBe(1.5);
      expect(SHARED_VALLEY_MIST_UNIFORMS.uMistCloseBase.value).toBe(0.14);
      expect(SHARED_VALLEY_MIST_UNIFORMS.uMistHeightFalloff.value).toBe(0.018);
      expect(SHARED_HORIZON_SUN_DIR.value.y).toBeCloseTo(Math.sin((28 * Math.PI) / 180), 3);
      expect(camCtrl.camera.fov).toBe(68);

      // QA ?fx=mist-off overrides fog & mist even if remote tuning arrives afterward.
      world.setAtmosphereEnabled(false);
      expect(fog.near).toBe(1800);
      expect(fog.far).toBe(12000);
      expect(SHARED_VALLEY_MIST.value).toBe(0);

      world.applyLiveTuning(mergeLiveTuning({ fogNear: 300, fogFar: 2900, mistStrength: 1.3 }));
      expect(fog.near).toBe(1800);
      expect(fog.far).toBe(12000);
      expect(SHARED_VALLEY_MIST.value).toBe(0);

      world.setAtmosphereEnabled(true);
      expect(fog.near).toBe(300);
      expect(fog.far).toBe(2900);
      expect(SHARED_VALLEY_MIST.value).toBe(1.3);
    } finally {
      world.applyLiveTuning(mergeLiveTuning());
    }
  });
});
