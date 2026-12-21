import type {
  CheckpointId,
  GameState,
  MissionState,
  SaveStatus,
  Screen,
  Vec3,
} from '../core/state.ts';
import { WORLD_CONFIG } from '../core/config.ts';

export const STATS_SCHEMA = 1 as const;

export interface PerfStats {
  windowFrames: number;
  samples: number;
  fpsInstant: number;
  fpsMean: number;
  frameMsP50: number;
  frameMsP95: number;
  frameMsP99: number;
  frameMsMax: number;
  longFrames: number;
  cpuMsP50: number;
  cpuMsP95: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  programs: number | null;
  jsHeapMB: number | null;
  glVendor: string | null;
  glRenderer: string | null;
  glVersion: string;
  contextLost: boolean;
}

export interface MissionStats {
  screen: Screen;
  paused: boolean;
  touchAssist: boolean;
  invertPitch: boolean;
  state: MissionState;
  stateLabel: string;
  checkpointId: CheckpointId | '';
  checkpointLabel: string;
  deathsAtCheckpoint: number;
  maxDeathsAtCheckpoint: number;
  deathsTotal: number;
  pilotIndex: number;
  pilotsRemaining: number;
  pilotsLostThisMission: number;
  deadPilots: string[];
  score: number;
  missionIndex: number;
  campaignStarted: boolean;
  hasPendingRestore: boolean;
  objectives: { progress: Record<string, number>; completed: string[] };
  missionTimeMs: number;
  simTimeMs: number;
  timeScale: number;
}

export interface PlayerStats {
  pos: Vec3;
  rotationDeg: Vec3;
  speed: number;
  altitudeY: number;
  altitudeAgl: number;
  health: number;
  maxHealth: number;
  isOnGround: boolean;
  takeoffMode: boolean;
  isDead: boolean;
}

export interface SaveStats {
  status: SaveStatus;
  fileExists: boolean;
  lastCheckpointId: CheckpointId | '';
  lastCheckpointState: MissionState | '';
  continueVisible: boolean;
  invalidSaveNotice: boolean;
  lastWriteOk: boolean | null;
  lastWriteAt: number | null;
  writeCount: number;
  savedAt: number | null;
  schemaVersion: number | null;
  storage: 'localStorage' | 'unavailable';
}

export interface TimingStats {
  navigationStartToFirstFrameMs: number | null;
  firstPlayableMs: number | null;
  missionReadyMs: number | null;
  assetsLoadedMs: number | null;
}

export interface StatsSnapshot {
  schema: 1;
  t: number;
  build: {
    version: string;
    mode: 'development' | 'production';
    debug: boolean;
    qa: boolean;
  };
  perf: PerfStats;
  mission: MissionStats;
  player: PlayerStats | null;
  save: SaveStats;
  timing: TimingStats;
}

export interface QaBridge {
  snapshot(): StatsSnapshot;
  resetPerf(windowFrames?: number): void;
  jumpToCheckpoint(id: string): boolean;
  startDirectRun(): Promise<void>;
  setTimeScale(scale: number): void;
  setSeed(seed: number): void;
  killPlayer(): void;
  setInvincible(on: boolean): void;
  teleportPlayer(x: number, y: number, z: number): void;
  triggerRecon?: () => boolean;
  skipCutscene?: () => boolean;
  showSlide?: (index: number) => boolean;
  setTheatre?: (theatre: 'prologue' | 'suffolk' | 'piave') => void;
  triggerPrologueBlast?: () => void;
  storageKey: string;
}

export interface RendererInfoSlice {
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  programs: number | null;
  contextLost: boolean;
}

export interface DerivedPerfSummary {
  windowFrames: number;
  samples: number;
  fpsInstant: number;
  fpsMean: number;
  frameMsP50: number;
  frameMsP95: number;
  frameMsP99: number;
  frameMsMax: number;
  longFrames: number;
  cpuMsP50: number;
  cpuMsP95: number;
}

function round2(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

export function nearestRankPercentile(sortedAsc: readonly number[], p: number): number {
  const n = sortedAsc.length;
  if (n < 2) return 0;
  const idx = Math.max(0, Math.min(n - 1, Math.ceil((p / 100) * n) - 1));
  return round2(sortedAsc[idx] ?? 0);
}

export class PerfRingBuffer {
  private capacity: number;
  private frameRing: Float64Array;
  private cpuRing: Float64Array;
  private head = 0;
  private count = 0;
  private longFrameCount = 0;
  private lastFrameMs = 0;
  private hasBaseline = false;

  constructor(windowFrames = 600) {
    this.capacity = Math.max(2, Math.floor(windowFrames));
    this.frameRing = new Float64Array(this.capacity);
    this.cpuRing = new Float64Array(this.capacity);
  }

  record(frameMs: number, cpuMs: number): void {
    // First frame after init/reset establishes the rAF timestamp baseline and is not counted.
    if (!this.hasBaseline) {
      this.hasBaseline = true;
      return;
    }

    const safeFrameMs = Number.isFinite(frameMs) && frameMs > 0 ? frameMs : 0;
    const safeCpuMs = Number.isFinite(cpuMs) && cpuMs >= 0 ? cpuMs : 0;

    if (this.count === this.capacity && this.frameRing[this.head]! > 25.0) {
      this.longFrameCount -= 1;
    }

    this.frameRing[this.head] = safeFrameMs;
    this.cpuRing[this.head] = safeCpuMs;
    if (safeFrameMs > 25.0) {
      this.longFrameCount += 1;
    }

    this.head = (this.head + 1) % this.capacity;
    if (this.count < this.capacity) {
      this.count += 1;
    }
    this.lastFrameMs = safeFrameMs;
  }

  reset(windowFrames?: number): void {
    if (typeof windowFrames === 'number' && Number.isFinite(windowFrames) && windowFrames >= 2) {
      this.capacity = Math.floor(windowFrames);
      this.frameRing = new Float64Array(this.capacity);
      this.cpuRing = new Float64Array(this.capacity);
    }
    this.head = 0;
    this.count = 0;
    this.longFrameCount = 0;
    this.lastFrameMs = 0;
    this.hasBaseline = false;
  }

  compute(): DerivedPerfSummary {
    const n = this.count;
    if (n < 2) {
      return {
        windowFrames: this.capacity,
        samples: n,
        fpsInstant: n >= 1 && this.lastFrameMs > 0 ? round2(1000 / this.lastFrameMs) : 0,
        fpsMean: 0,
        frameMsP50: 0,
        frameMsP95: 0,
        frameMsP99: 0,
        frameMsMax: 0,
        longFrames: this.longFrameCount,
        cpuMsP50: 0,
        cpuMsP95: 0,
      };
    }

    const frames: number[] = new Array(n);
    const cpus: number[] = new Array(n);
    let sumFrame = 0;
    for (let i = 0; i < n; i += 1) {
      const f = this.frameRing[i]!;
      frames[i] = f;
      cpus[i] = this.cpuRing[i]!;
      sumFrame += f;
    }
    frames.sort((a, b) => a - b);
    cpus.sort((a, b) => a - b);

    return {
      windowFrames: this.capacity,
      samples: n,
      fpsInstant: this.lastFrameMs > 0 ? round2(1000 / this.lastFrameMs) : 0,
      fpsMean: sumFrame > 0 ? round2((n / sumFrame) * 1000) : 0,
      frameMsP50: nearestRankPercentile(frames, 50),
      frameMsP95: nearestRankPercentile(frames, 95),
      frameMsP99: nearestRankPercentile(frames, 99),
      frameMsMax: round2(frames[n - 1] ?? 0),
      longFrames: this.longFrameCount,
      cpuMsP50: nearestRankPercentile(cpus, 50),
      cpuMsP95: nearestRankPercentile(cpus, 95),
    };
  }
}

export class StatsTracker {
  readonly live: StatsSnapshot;
  private readonly ring = new PerfRingBuffer(600);
  private framesSinceRecompute = 0;
  private lastRecomputeTs = 0;
  private firstFrameRecorded = false;

  constructor(options: {
    glVendor: string | null;
    glRenderer: string | null;
    glVersion: string;
    contextLost: boolean;
    version?: string;
    mode: 'development' | 'production';
    qa: boolean;
    initialState: GameState;
  }) {
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    this.live = {
      schema: STATS_SCHEMA,
      t: round2(now),
      build: {
        version: options.version ?? '0.1.0',
        mode: options.mode,
        debug: true,
        qa: options.qa,
      },
      perf: {
        windowFrames: 600,
        samples: 0,
        fpsInstant: 0,
        fpsMean: 0,
        frameMsP50: 0,
        frameMsP95: 0,
        frameMsP99: 0,
        frameMsMax: 0,
        longFrames: 0,
        cpuMsP50: 0,
        cpuMsP95: 0,
        drawCalls: 0,
        triangles: 0,
        geometries: 0,
        textures: 0,
        programs: null,
        jsHeapMB: readJsHeapMB(),
        glVendor: options.glVendor,
        glRenderer: options.glRenderer,
        glVersion: options.glVersion,
        contextLost: options.contextLost,
      },
      mission: buildMissionStats(options.initialState),
      player: buildPlayerStats(options.initialState),
      save: { ...options.initialState.save },
      timing: {
        navigationStartToFirstFrameMs: null,
        firstPlayableMs: round2(now),
        missionReadyMs: round2(now),
        assetsLoadedMs: round2(now),
      },
    };
  }

  recordFrame(
    nowMs: number,
    frameMs: number,
    cpuMs: number,
    renderInfo: RendererInfoSlice,
    state: GameState,
  ): void {
    if (!this.firstFrameRecorded) {
      this.firstFrameRecorded = true;
      this.live.timing.navigationStartToFirstFrameMs = round2(nowMs);
    }

    this.ring.record(frameMs, cpuMs);
    this.framesSinceRecompute += 1;

    this.live.t = round2(nowMs);
    this.live.perf.drawCalls = renderInfo.drawCalls;
    this.live.perf.triangles = renderInfo.triangles;
    this.live.perf.geometries = renderInfo.geometries;
    this.live.perf.textures = renderInfo.textures;
    this.live.perf.programs = renderInfo.programs;
    this.live.perf.contextLost = renderInfo.contextLost;

    this.syncGameState(state);

    if (this.framesSinceRecompute >= 15 || nowMs - this.lastRecomputeTs >= 250) {
      this.recomputeDerived(nowMs);
    }
  }

  resetPerf(windowFrames?: number): void {
    this.ring.reset(windowFrames);
    this.framesSinceRecompute = 0;
    this.recomputeDerived(typeof performance !== 'undefined' ? performance.now() : 0);
  }

  snapshot(state: GameState): StatsSnapshot {
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    this.live.t = round2(now);
    this.syncGameState(state);
    this.recomputeDerived(now);
    return JSON.parse(JSON.stringify(this.live)) as StatsSnapshot;
  }

  private recomputeDerived(nowMs: number): void {
    const summary = this.ring.compute();
    Object.assign(this.live.perf, summary);
    this.live.perf.jsHeapMB = readJsHeapMB();
    this.framesSinceRecompute = 0;
    this.lastRecomputeTs = nowMs;
  }

  private syncGameState(state: GameState): void {
    this.live.mission = buildMissionStats(state);
    this.live.player = state.mission.screen === 'mission' ? buildPlayerStats(state) : null;
    this.live.save = { ...state.save };
  }
}

function readJsHeapMB(): number | null {
  const perf = performance as Performance & {
    memory?: { usedJSHeapSize: number };
  };
  if (!perf.memory || !Number.isFinite(perf.memory.usedJSHeapSize)) {
    return null;
  }
  return round2(perf.memory.usedJSHeapSize / 1048576);
}

function buildMissionStats(state: GameState): MissionStats {
  const m = state.mission;
  return {
    screen: m.screen,
    paused: m.paused,
    touchAssist: m.touchAssist,
    invertPitch: m.invertPitch,
    state: m.state,
    stateLabel: m.stateLabel,
    checkpointId: m.checkpointId,
    checkpointLabel: m.checkpointLabel,
    deathsAtCheckpoint: m.deathsAtCheckpoint,
    maxDeathsAtCheckpoint: m.maxDeathsAtCheckpoint,
    deathsTotal: m.deathsTotal,
    pilotIndex: m.pilotIndex,
    pilotsRemaining: m.pilotsRemaining,
    pilotsLostThisMission: m.pilotsLostThisMission,
    deadPilots: [...m.deadPilots],
    score: m.score,
    missionIndex: m.missionIndex,
    campaignStarted: m.campaignStarted,
    hasPendingRestore: m.hasPendingRestore,
    objectives: {
      progress: { ...m.objectives.progress },
      completed: [...m.objectives.completed],
    },
    missionTimeMs: round2(m.missionTimeMs),
    simTimeMs: round2(m.simTimeMs),
    timeScale: m.timeScale,
  };
}

function buildPlayerStats(state: GameState): PlayerStats {
  const p = state.player;
  return {
    pos: { x: round2(p.pos.x), y: round2(p.pos.y), z: round2(p.pos.z) },
    rotationDeg: {
      x: round2(p.rotationDeg.x),
      y: round2(p.rotationDeg.y),
      z: round2(p.rotationDeg.z),
    },
    speed: round2(p.speed),
    altitudeY: round2(p.altitudeY),
    altitudeAgl: round2(p.altitudeAgl),
    health: p.health,
    maxHealth: p.maxHealth,
    isOnGround: p.isOnGround,
    takeoffMode: p.takeoffMode,
    isDead: p.isDead,
  };
}

export const QA_STORAGE_KEY = WORLD_CONFIG.storageKey;

declare global {
  interface Window {
    __stats?: StatsSnapshot;
    __qa?: QaBridge;
  }
}
