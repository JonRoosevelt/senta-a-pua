import type { SimEvent } from '../mission/session.ts';

interface EngineNodes {
  oscMain: OscillatorNode;
  oscSub: OscillatorNode;
  lfo: OscillatorNode;
  lfoGain: GainNode;
  filter: BiquadFilterNode;
  gain: GainNode;
}

export interface EngineUpdate {
  throttle: number;
  speed: number;
  onGround: boolean;
  dead: boolean;
  running: boolean;
}

export interface VoiceoverCallbacks {
  onEnded?: () => void;
  onBlocked?: () => void;
  onPlaying?: () => void;
}

const MASTER_GAIN = 0.55;

// Procedural WebAudio score + optional static HTMLAudioElement briefing voiceover playback.
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private engine: EngineNodes | null = null;
  private voiceEl: HTMLAudioElement | null = null;
  private voiceGen = 0;
  private voiceBlocked = false;
  private voicePlaying = false;
  private muted = false;
  private paused = false;
  private engineState: EngineUpdate = {
    throttle: 0,
    speed: 0,
    onGround: true,
    dead: false,
    running: false,
  };

  get isMuted(): boolean {
    return this.muted;
  }

  get isUnlocked(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  get isPaused(): boolean {
    return this.paused;
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    const ctx = this.ctx;
    if (!ctx) return;
    try {
      if (paused) void ctx.suspend().catch(() => undefined);
      else void ctx.resume().catch(() => undefined);
    } catch {
      // ignore
    }
    this.applyEngine(0.05);
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : MASTER_GAIN, this.ctx.currentTime, 0.03);
    }
    if (this.voiceEl) {
      this.voiceEl.muted = this.muted;
    }
    return this.muted;
  }

  playBriefingChime(): void {
    if (this.muted || !this.ctx || !this.master) return;
    this.playRadioChime();
  }

  get isVoiceoverBlocked(): boolean {
    return this.voiceBlocked;
  }

  getVoiceoverTimeSec(): number | null {
    if (!this.voiceEl || !this.voicePlaying || this.voiceEl.paused) return null;
    const t = this.voiceEl.currentTime;
    return Number.isFinite(t) ? t : null;
  }

  playVoiceover(url: string, callbacks: VoiceoverCallbacks = {}): void {
    this.stopVoiceover();
    if (typeof Audio === 'undefined') {
      this.voiceBlocked = true;
      callbacks.onBlocked?.();
      return;
    }
    const gen = this.voiceGen;
    const el = this.voiceEl ?? new Audio();
    el.preload = 'auto';
    el.setAttribute('playsinline', '');
    el.muted = this.muted;
    el.volume = 0.96;
    el.src = url;
    el.currentTime = 0;
    this.voiceEl = el;

    el.onended = () => {
      if (gen !== this.voiceGen) return;
      this.voicePlaying = false;
      callbacks.onEnded?.();
    };
    el.onerror = () => {
      if (gen !== this.voiceGen) return;
      this.voicePlaying = false;
    };

    try {
      const promise = el.play();
      if (promise && typeof promise.then === 'function') {
        promise.then(
          () => {
            if (gen !== this.voiceGen) return;
            this.voiceBlocked = false;
            this.voicePlaying = true;
            callbacks.onPlaying?.();
          },
          () => {
            if (gen !== this.voiceGen) return;
            this.voiceBlocked = true;
            this.voicePlaying = false;
            callbacks.onBlocked?.();
          },
        );
      } else {
        this.voiceBlocked = el.paused;
        this.voicePlaying = !el.paused;
        if (el.paused) callbacks.onBlocked?.();
        else callbacks.onPlaying?.();
      }
    } catch {
      this.voiceBlocked = true;
      this.voicePlaying = false;
      callbacks.onBlocked?.();
    }
  }

  retryVoiceover(callbacks: { onPlaying?: () => void } = {}): void {
    this.unlock();
    const el = this.voiceEl;
    if (!el || !el.src) return;
    const gen = this.voiceGen;
    el.muted = this.muted;
    try {
      const promise = el.play();
      if (promise && typeof promise.then === 'function') {
        promise.then(
          () => {
            if (gen !== this.voiceGen) return;
            this.voiceBlocked = false;
            this.voicePlaying = true;
            callbacks.onPlaying?.();
          },
          () => undefined,
        );
      } else if (!el.paused) {
        this.voiceBlocked = false;
        this.voicePlaying = true;
        callbacks.onPlaying?.();
      }
    } catch {
      // ignore
    }
  }

  stopVoiceover(): void {
    this.voiceGen += 1;
    this.voiceBlocked = false;
    this.voicePlaying = false;
    if (this.voiceEl) {
      this.voiceEl.onended = null;
      this.voiceEl.onerror = null;
      try {
        this.voiceEl.pause();
      } catch {
        // ignore
      }
    }
  }

  unlock(): void {
    if (this.ctx) {
      if (!this.paused && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => undefined);
      }
      return;
    }
    const Ctor: typeof AudioContext | undefined =
      typeof window !== 'undefined'
        ? (window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
        : undefined;
    if (!Ctor) return;
    try {
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : MASTER_GAIN;
      master.connect(ctx.destination);
      this.ctx = ctx;
      this.master = master;
      this.noiseBuffer = this.buildNoiseBuffer(ctx);
      this.engine = this.buildEngine(ctx, master);
      this.applyEngine(0.05);
      if (this.paused) void ctx.suspend().catch(() => undefined);
      else if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    } catch {
      this.ctx = null;
      this.master = null;
    }
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const seconds = 1.5;
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 0x1a2b3c4d;
    for (let i = 0; i < length; i += 1) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[i] = (seed / 0xffffffff) * 2 - 1;
    }
    return buffer;
  }

  private buildEngine(ctx: AudioContext, master: GainNode): EngineNodes {
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 520;
    filter.Q.value = 0.8;

    const oscMain = ctx.createOscillator();
    oscMain.type = 'sawtooth';
    oscMain.frequency.value = 70;
    const oscSub = ctx.createOscillator();
    oscSub.type = 'square';
    oscSub.frequency.value = 35;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.35;

    // Slight radial-engine flutter.
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 23;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 6;
    lfo.connect(lfoGain);
    lfoGain.connect(oscMain.frequency);
    lfoGain.connect(oscSub.frequency);

    oscMain.connect(filter);
    oscSub.connect(subGain);
    subGain.connect(filter);
    filter.connect(gain);
    gain.connect(master);

    oscMain.start();
    oscSub.start();
    lfo.start();
    return { oscMain, oscSub, lfo, lfoGain, filter, gain };
  }

  updateEngine(state: EngineUpdate): void {
    this.engineState = { ...state };
    this.applyEngine(0.08);
  }

  private applyEngine(smooth: number): void {
    const ctx = this.ctx;
    const e = this.engine;
    if (!ctx || !e) return;
    const s = this.engineState;
    const t = ctx.currentTime;
    const throttle = Math.max(0, Math.min(1, s.throttle));
    const speed = Math.max(0, s.speed);
    const base = 70 + throttle * 150 + speed * 1.8;
    e.oscMain.frequency.setTargetAtTime(base, t, smooth);
    e.oscSub.frequency.setTargetAtTime(base * 0.5, t, smooth);
    e.lfo.frequency.setTargetAtTime(18 + throttle * 14, t, smooth);
    e.filter.frequency.setTargetAtTime(420 + throttle * 620 + speed * 3, t, smooth);
    const targetGain = s.running && !s.dead && !this.paused ? 0.07 + throttle * 0.11 + speed * 0.0012 : 0;
    e.gain.gain.setTargetAtTime(targetGain, t, smooth);
  }

  handleEvents(events: readonly SimEvent[]): void {
    if (!this.ctx || !this.master || this.paused) return;
    for (const event of events) {
      switch (event.type) {
        case 'volley':
          this.playVolley();
          break;
        case 'bomb_drop':
          this.playBombWhistle();
          break;
        case 'explosion':
          if (event.kind === 'flak') this.playFlakBurst();
          else if (event.kind === 'flak_hit') this.playFlakBurst(0.8);
          else this.playExplosion(event.kind === 'truck' ? 0.6 : 1);
          break;
        case 'radio':
          this.playRadioChime();
          break;
        case 'player_crash':
          this.playExplosion(1.2);
          break;
        case 'mission_complete':
          this.playFanfare();
          break;
        case 'game_over':
          this.playTone('triangle', 220, 110, 0.9, 0.16, 0);
          break;
        case 'ui_confirm':
          this.playTone('triangle', 660, 880, 0.09, 0.1, 0);
          break;
        case 'ordnance_empty':
          this.playTone('triangle', 440, 220, 0.5, 0.14, 0);
          break;
      }
    }
  }

  private playVolley(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    for (let i = 0; i < 3; i += 1) {
      const delay = i * 0.012;
      this.playNoiseBurst(delay, 0.06, 'bandpass', 1900 - i * 240, 900, 0.42 - i * 0.08, 0.9);
    }
    this.playTone('square', 170, 70, 0.045, 0.22, 0);
  }

  private playBombWhistle(): void {
    this.playTone('sine', 1350, 420, 3.0, 0.09, 0, 0.4);
  }

  private playExplosion(intensity: number): void {
    const g = Math.min(1.2, 0.75 * intensity);
    this.playNoiseBurst(0, 0.75, 'lowpass', 900, 80, g, 0.7);
    this.playTone('sine', 88, 30, 0.5, 0.6 * intensity, 0);
  }

  private playFlakBurst(intensity = 0.55): void {
    this.playNoiseBurst(0, 0.32, 'lowpass', 460, 110, intensity, 0.8);
    this.playTone('sine', 74, 38, 0.26, 0.32 * intensity, 0);
  }

  private playRadioChime(): void {
    this.playTone('sine', 880, 880, 0.085, 0.12, 0);
    this.playTone('sine', 1320, 1320, 0.11, 0.12, 0.1);
  }

  private playFanfare(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    for (let i = 0; i < notes.length; i += 1) {
      this.playTone('triangle', notes[i]!, notes[i]!, 0.18, 0.13, i * 0.14);
    }
  }

  private playTone(
    type: OscillatorType,
    freqStart: number,
    freqEnd: number,
    duration: number,
    gainPeak: number,
    delay: number,
    attackSec = 0.008,
  ): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    try {
      const t0 = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(1, freqStart), t0);
      if (freqEnd !== freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqEnd), t0 + duration);
      }
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, gainPeak), t0 + attackSec);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      osc.connect(gain);
      gain.connect(master);
      osc.start(t0);
      osc.stop(t0 + duration + 0.03);
    } catch {
      // Audio node failures must never break the game loop.
    }
  }

  private playNoiseBurst(
    delay: number,
    duration: number,
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number,
    gainPeak: number,
    q: number,
  ): void {
    const ctx = this.ctx;
    const master = this.master;
    const buffer = this.noiseBuffer;
    if (!ctx || !master || !buffer) return;
    try {
      const t0 = ctx.currentTime + delay;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.Q.value = q;
      filter.frequency.setValueAtTime(Math.max(20, freqStart), t0);
      filter.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + duration);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(Math.max(0.0002, gainPeak), t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(master);
      src.start(t0);
      src.stop(t0 + duration + 0.03);
    } catch {
      // ignore
    }
  }

  dispose(): void {
    this.stopVoiceover();
    this.voiceEl = null;
    try {
      this.ctx?.close();
    } catch {
      // ignore
    }
    this.ctx = null;
    this.master = null;
    this.engine = null;
  }
}
