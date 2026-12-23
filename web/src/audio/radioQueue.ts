export const SPEECH_WAIT_SEC = 6;

export interface SpeechClock {
  waitSec?: number;
}

export function waitingForSpeech(clock: SpeechClock, dt: number): boolean {
  if (!clock.waitSec) return false;
  clock.waitSec = Math.max(0, clock.waitSec - dt);
  return true;
}

export interface RadioQueueClip {
  id: string;
  durationSec: number;
  priority?: boolean;
}

export type RadioQueueEvent =
  | { type: 'play'; id: string; preempted: string | null }
  | { type: 'stop'; id: string }
  | { type: 'duck'; factor: number };

export interface RadioQueueOptions {
  duckFactor?: number;
  maxQueue?: number;
}

// -5 dB engine bus attenuation while voiced radio traffic is on air.
export const RADIO_DUCK_FACTOR = 0.56;
export const RADIO_STOP_FADE_SEC = 0.025;

export type RadioSubmitResult = 'started' | 'queued' | 'preempted' | 'ignored';

export class RadioQueue {
  private readonly duckFactor: number;
  private readonly maxQueue: number;
  private active: RadioQueueClip | null = null;
  private activeRemainingSec = 0;
  private queue: RadioQueueClip[] = [];
  private lastSerial: number | null = null;
  private lastDuckTarget = 1;
  private paused = false;
  private muted = false;
  private events: RadioQueueEvent[] = [];

  constructor(options: RadioQueueOptions = {}) {
    this.duckFactor = options.duckFactor ?? RADIO_DUCK_FACTOR;
    this.maxQueue = options.maxQueue ?? 4;
  }

  get activeId(): string | null {
    return this.active?.id ?? null;
  }

  get activeClip(): RadioQueueClip | null {
    return this.active;
  }

  get queuedIds(): string[] {
    return this.queue.map((clip) => clip.id);
  }

  get remainingSec(): number {
    return this.activeRemainingSec;
  }

  get isActive(): boolean {
    return this.active !== null;
  }

  get isDucking(): boolean {
    return this.active !== null && !this.paused && !this.muted;
  }

  get duckTarget(): number {
    return this.isDucking ? this.duckFactor : 1;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  get isMuted(): boolean {
    return this.muted;
  }

  submit(clip: RadioQueueClip, serial?: number): RadioSubmitResult {
    if (serial !== undefined) {
      if (this.lastSerial !== null && serial <= this.lastSerial) return 'ignored';
      this.lastSerial = serial;
    }
    if (!clip.id || !(clip.durationSec > 0)) return 'ignored';
    if (this.active?.id === clip.id) return 'ignored';
    if (this.queue.some((queued) => queued.id === clip.id)) return 'ignored';
    if (!this.active) {
      this.start(clip, null);
      return 'started';
    }
    if (clip.priority) {
      const preempted = this.active.id;
      this.events.push({ type: 'stop', id: preempted });
      this.queue = [];
      this.start(clip, preempted);
      return 'preempted';
    }
    if (this.queue.length < this.maxQueue) this.queue.push(clip);
    return 'queued';
  }

  tick(dtSec: number): void {
    if (this.paused || !this.active || !(dtSec > 0)) return;
    this.activeRemainingSec -= dtSec;
    if (this.activeRemainingSec <= 0) this.finishActive();
  }

  notifyEnded(id: string): void {
    if (this.active?.id !== id) return;
    this.finishActive();
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    this.syncDuck();
  }

  setMuted(muted: boolean): void {
    if (this.muted === muted) return;
    this.muted = muted;
    this.syncDuck();
  }

  clear(): void {
    if (this.active) {
      this.events.push({ type: 'stop', id: this.active.id });
      this.active = null;
      this.activeRemainingSec = 0;
    }
    this.queue = [];
    this.syncDuck();
  }

  /** Opens a new serial window (chapter/checkpoint radio stream restart). Does not touch audio state. */
  resetSerial(): void {
    this.lastSerial = null;
  }

  drainEvents(): RadioQueueEvent[] {
    const drained = this.events;
    this.events = [];
    return drained;
  }

  private start(clip: RadioQueueClip, preempted: string | null): void {
    this.active = clip;
    this.activeRemainingSec = clip.durationSec;
    this.events.push({ type: 'play', id: clip.id, preempted });
    this.syncDuck();
  }

  private finishActive(): void {
    const finished = this.active;
    if (!finished) return;
    this.active = null;
    this.activeRemainingSec = 0;
    this.events.push({ type: 'stop', id: finished.id });
    const next = this.queue.shift() ?? null;
    if (next) this.start(next, null);
    else this.syncDuck();
  }

  private syncDuck(): void {
    const target = this.duckTarget;
    if (this.lastDuckTarget === target) return;
    this.lastDuckTarget = target;
    this.events.push({ type: 'duck', factor: target });
  }
}
