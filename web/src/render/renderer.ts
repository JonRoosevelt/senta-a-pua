import * as THREE from 'three';
import type { ChaseCameraController } from './camera.ts';

export interface GlEnvironmentInfo {
  glVendor: string | null;
  glRenderer: string | null;
  glVersion: string;
  contextLost: boolean;
}

export interface RendererProfile {
  mobile: boolean;
  maxPixelRatio: number;
  antialias: boolean;
  powerPreference: WebGLPowerPreference;
  shadowMapSize: number;
  shadowMapType: THREE.ShadowMapType;
}

export interface RendererOptions {
  canvas: HTMLCanvasElement;
  profile?: RendererProfile;
  maxPixelRatio?: number;
  shadows?: boolean;
}

export interface ViewportMetrics {
  width: number;
  height: number;
}

const rendererViewportCache = new WeakMap<
  THREE.WebGLRenderer,
  { width: number; height: number; dpr: number }
>();

export function isMobileGpuProfile(): boolean {
  const coarse =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  const mobileUa =
    typeof navigator !== 'undefined' &&
    /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
  return coarse || mobileUa;
}

export function resolveRendererProfile(mobile = isMobileGpuProfile()): RendererProfile {
  if (mobile) {
    // Tier C mobile preset: disable MSAA renderbuffer, cap DPR to 1.25, and halve shadow map
    // resolution to stay below iOS WebKit Jetsam GPU memory limits.
    return {
      mobile: true,
      maxPixelRatio: 1.25,
      antialias: false,
      powerPreference: 'default',
      shadowMapSize: 1024,
      shadowMapType: THREE.PCFShadowMap,
    };
  }
  return {
    mobile: false,
    maxPixelRatio: 2,
    antialias: true,
    powerPreference: 'high-performance',
    shadowMapSize: 2048,
    shadowMapType: THREE.PCFSoftShadowMap,
  };
}

export function measureCanvasViewport(canvas: HTMLCanvasElement): ViewportMetrics {
  const width = Math.max(
    1,
    Math.round(canvas.clientWidth || window.visualViewport?.width || window.innerWidth),
  );
  const height = Math.max(
    1,
    Math.round(canvas.clientHeight || window.visualViewport?.height || window.innerHeight),
  );
  return { width, height };
}

export function createGameRenderer(options: RendererOptions): THREE.WebGLRenderer {
  const profile = options.profile ?? resolveRendererProfile();
  const maxPixelRatio = options.maxPixelRatio ?? profile.maxPixelRatio;
  const shadows = options.shadows ?? true;

  const renderer = new THREE.WebGLRenderer({
    canvas: options.canvas,
    antialias: profile.antialias,
    powerPreference: profile.powerPreference,
  });

  const dpr = Math.min(window.devicePixelRatio || 1, maxPixelRatio);
  const { width, height } = measureCanvasViewport(options.canvas);

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.setPixelRatio(dpr);
  renderer.setSize(width, height, false);
  rendererViewportCache.set(renderer, { width, height, dpr });

  renderer.shadowMap.enabled = shadows;
  renderer.shadowMap.type = profile.shadowMapType;

  return renderer;
}

export function syncRendererViewport(
  renderer: THREE.WebGLRenderer,
  cameraController: ChaseCameraController,
  canvas: HTMLCanvasElement,
  maxPixelRatio = resolveRendererProfile().maxPixelRatio,
  force = false,
): ViewportMetrics {
  const { width, height } = measureCanvasViewport(canvas);
  const dpr = Math.min(window.devicePixelRatio || 1, maxPixelRatio);
  const prev = rendererViewportCache.get(renderer);

  if (force || !prev || prev.width !== width || prev.height !== height || prev.dpr !== dpr) {
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);
    cameraController.updateProjection(width, height);
    rendererViewportCache.set(renderer, { width, height, dpr });
  }

  return { width, height };
}

export function resizeRenderer(
  renderer: THREE.WebGLRenderer,
  camera: THREE.PerspectiveCamera,
  maxPixelRatio = resolveRendererProfile().maxPixelRatio,
): void {
  const { width, height } = measureCanvasViewport(renderer.domElement);
  const dpr = Math.min(window.devicePixelRatio || 1, maxPixelRatio);
  renderer.setPixelRatio(dpr);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  rendererViewportCache.set(renderer, { width, height, dpr });
}

export function readGlEnvironmentInfo(renderer: THREE.WebGLRenderer): GlEnvironmentInfo {
  const gl = renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const glVendor = ext ? String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) ?? '') || null : null;
  const glRenderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '') || null : null;
  const glVersion = String(gl.getParameter(gl.VERSION) ?? '');

  return {
    glVendor,
    glRenderer,
    glVersion,
    contextLost: gl.isContextLost(),
  };
}
