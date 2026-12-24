import type * as THREE from 'three';
import { snapshotPlayerPrevious, type GameState, type SimulationHooks } from '../core/state.ts';
import type { CheckpointHudView } from '../mission/session.ts';
import { readGlEnvironmentInfo } from '../render/renderer.ts';
import type { TheatreId } from '../world/theatreHeights.ts';
import { DebugOverlay } from './overlay.ts';
import { QA_STORAGE_KEY, StatsTracker, type QaBridge } from './stats.ts';

export interface DebugInstallContext {
  renderer: THREE.WebGLRenderer;
  hideOverlay?: boolean;
  state: GameState;
  hooks: SimulationHooks;
  snapCamera: () => void;
  getCheckpointHud?: () => CheckpointHudView;
  setAtmosphereEnabled?: (enabled: boolean) => void;
  setTheatre?: (theatre: TheatreId) => void;
  triggerPrologueBlast?: () => void;
}

export interface DebugHandle {
  onFrame: (nowMs: number, frameMs: number, cpuMs: number) => void;
  isSelectorOpen: () => boolean;
  dispose: () => void;
}

export function installDebug(ctx: DebugInstallContext): DebugHandle {
  const glInfo = readGlEnvironmentInfo(ctx.renderer);
  const params = new URLSearchParams(location.search);
  if (!ctx.hideOverlay && params.get('fx') === 'mist-off') {
    ctx.setAtmosphereEnabled?.(false);
  }
  const previewTheatre = !ctx.hideOverlay && params.get('theatre');
  if (previewTheatre === 'prologue' || previewTheatre === 'suffolk' || previewTheatre === 'piave') {
    ctx.setTheatre?.(previewTheatre);
  }
  const tracker = new StatsTracker({
    glVendor: glInfo.glVendor,
    glRenderer: glInfo.glRenderer,
    glVersion: glInfo.glVersion,
    contextLost: glInfo.contextLost,
    mode: import.meta.env.DEV ? 'development' : 'production',
    qa: import.meta.env.VITE_QA === '1',
    initialState: ctx.state,
  });

  const jump = (id: string): boolean => {
    if (ctx.hooks.onJumpToCheckpoint && ctx.hooks.onJumpToCheckpoint(id)) {
      return true;
    }
    console.warn("[Piave] Jump ignorado: checkpoint inválido/desabilitado '%s'.", id);
    return false;
  };

  const overlay = ctx.hideOverlay ? null : new DebugOverlay({
    onSelect: (id: string) => {
      jump(id);
    },
    ...(ctx.getCheckpointHud ? { getCheckpointHud: ctx.getCheckpointHud } : {}),
  });

  const bridge: QaBridge = {
    snapshot: () => tracker.snapshot(ctx.state),
    resetPerf: (windowFrames?: number) => tracker.resetPerf(windowFrames),
    jumpToCheckpoint: (id: string) => jump(id),
    startDirectRun: async () => {
      if (ctx.hooks.onDirectRun) {
        ctx.hooks.onDirectRun();
        return;
      }
      ctx.state.mission.campaignStarted = false;
      ctx.state.mission.screen = 'mission';
    },
    setTimeScale: (scale: number) => {
      const clamped = Number.isFinite(scale) ? Math.max(0.1, Math.min(8, scale)) : 1;
      ctx.state.mission.timeScale = clamped;
    },
    setSeed: (seed: number) => {
      if (Number.isFinite(seed)) {
        ctx.state.mission.rngSeed = Math.floor(seed);
      }
    },
    killPlayer: () => {
      if (ctx.hooks.onKillPlayer) {
        ctx.hooks.onKillPlayer();
        return;
      }
      ctx.state.player.health = 0;
      ctx.state.player.isDead = true;
    },
    setInvincible: (on: boolean) => {
      ctx.state.mission.invincible = Boolean(on);
    },
    teleportPlayer: (x: number, y: number, z: number) => {
      ctx.state.player.pos.x = x;
      ctx.state.player.pos.y = y;
      ctx.state.player.pos.z = z;
      ctx.state.player.altitudeY = y;
      snapshotPlayerPrevious(ctx.state.player);
      ctx.snapCamera();
    },
    triggerRecon: () => ctx.hooks.onTriggerRecon?.() ?? false,
    skipCutscene: () => ctx.hooks.onSkipCutscene?.() ?? false,
    showSlide: (index: number) => ctx.hooks.onShowSlide?.(index) ?? false,
    setTheatre: (theatre: TheatreId) => ctx.setTheatre?.(theatre),
    triggerPrologueBlast: () => ctx.triggerPrologueBlast?.(),
    storageKey: QA_STORAGE_KEY,
  };

  window.__stats = tracker.live;
  window.__qa = bridge;

  return {
    onFrame: (nowMs: number, frameMs: number, cpuMs: number) => {
      const info = ctx.renderer.info;
      tracker.recordFrame(
        nowMs,
        frameMs,
        cpuMs,
        {
          drawCalls: info.render.calls,
          triangles: info.render.triangles,
          geometries: info.memory.geometries,
          textures: info.memory.textures,
          programs: info.programs ? info.programs.length : null,
          contextLost: ctx.renderer.getContext().isContextLost(),
        },
        ctx.state,
      );
      overlay?.update(tracker.live, nowMs);
    },
    isSelectorOpen: () => overlay?.isSelectorOpen() ?? false,
    dispose: () => {
      overlay?.dispose();
      delete window.__stats;
      delete window.__qa;
    },
  };
}
