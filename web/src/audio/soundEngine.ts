import type { ExplosionKind } from '../combat/targets.ts';
import { RADIO_LINES } from '../mission/missionFlow.ts';
import type { SimEvent } from '../mission/session.ts';
import {
  RADIO_AUDIO_MANIFEST,
  SFX_AUDIO_MANIFEST,
  resolveAudioUrl,
  type SfxKey,
} from './radioManifest.ts';
import { RADIO_STOP_FADE_SEC, RadioQueue, type RadioQueueClip } from './radioQueue.ts';

interface EngineNodes {
  masterGain: GainNode;
  duckGain: GainNode;
  propFilter: BiquadFilterNode;
  propGain: GainNode;
  propSource: AudioBufferSourceNode | null;
  radialOsc: OscillatorNode;
  radialSubOsc: OscillatorNode;
  radialFilter: BiquadFilterNode;
  radialGain: GainNode;
  chopLfo: OscillatorNode;
  chopDepth: GainNode;
  windFilter: BiquadFilterNode;
  windGain: GainNode;
  windSource: AudioBufferSourceNode;
  chargerOsc: OscillatorNode;
  chargerGain: GainNode;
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

const MASTER_GAIN = 0.6;
// CC0 1.0 Public Domain prop loop: https://freesound.org/s/607776/ by TheRandomSoundByte2637.
const PROP_LOOP_PATH = '/audio/engine/prop_loop.mp3';
const RADIO_CLIPS: Readonly<Record<string, RadioQueueClip>> = Object.fromEntries(
  Object.values(RADIO_LINES).map((line) => [
    line.id,
    {
      id: line.id,
      durationSec: line.durationSec,
      priority: 'priority' in line && line.priority === true,
    },
  ]),
);
const DUCK_ATTACK_SEC = 0.12;
const DUCK_RELEASE_SEC = 0.25;
const RADIO_FADE_RELEASE_SEC = 0.045;
const HOLD_WINDOW_SEC = 0.2;
const BURST_RETRIGGER_SEC = 0.85;
const BURST_OVERLAP_SEC = 0.04;

function createWarmSaturationCurve(): Float32Array<ArrayBuffer> {
  const samples = 256;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  for (let i = 0; i < samples; i += 1) {
    const x = (i / (samples - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * 1.9);
  }
  return curve;
}

// Multi-level P-47 R-2800 radial engine + combat WebAudio score + static briefing voiceover playback.
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private whiteNoiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private propBuffer: AudioBuffer | null = null;
  private propLoadStarted = false;
  private samplesLoadStarted = false;
  private sfxBuffers = new Map<SfxKey, AudioBuffer>();
  private radioBuffers = new Map<string, AudioBuffer>();
  private radioLoads = new Map<string, Promise<AudioBuffer | null>>();
  private radioQueue = new RadioQueue();
  private radioSource: { id: string; src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private gunBurst: { src: AudioBufferSourceNode; gain: GainNode; startedAt: number } | null = null;
  private lastVolleyAt = -1;
  private consecutiveVolleys = 0;
  private lastAudioTime: number | null = null;
  private rngState = 0x9e3779b9;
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
    this.radioQueue.setPaused(paused);
    this.flushRadioEvents();
    if (paused) this.releaseGunBurst(RADIO_FADE_RELEASE_SEC);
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
    this.radioQueue.setMuted(this.muted);
    this.flushRadioEvents();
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
      this.loadSamples(this.ctx);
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
      if (typeof ctx.createDynamicsCompressor === 'function') {
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -8;
        limiter.knee.value = 12;
        limiter.ratio.value = 4;
        limiter.attack.value = 0.004;
        limiter.release.value = 0.12;
        master.connect(limiter);
        limiter.connect(ctx.destination);
      } else {
        master.connect(ctx.destination);
      }
      this.ctx = ctx;
      this.master = master;
      this.whiteNoiseBuffer = this.buildWhiteNoiseBuffer(ctx);
      this.pinkNoiseBuffer = this.buildPinkNoiseBuffer(ctx);
      this.engine = this.buildEngine(ctx, master);
      this.applyEngine(0.05);
      this.loadSamples(ctx);
      if (this.paused) void ctx.suspend().catch(() => undefined);
      else if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    } catch {
      this.ctx = null;
      this.master = null;
    }
  }

  private loadSamples(ctx: AudioContext): void {
    void this.loadPropSample(ctx);
    if (this.samplesLoadStarted || typeof fetch !== 'function') return;
    this.samplesLoadStarted = true;
    for (const key of Object.keys(SFX_AUDIO_MANIFEST) as SfxKey[]) {
      void this.loadBuffer(ctx, resolveAudioUrl(SFX_AUDIO_MANIFEST[key]), this.sfxBuffers, key);
    }
    for (const [id, path] of Object.entries(RADIO_AUDIO_MANIFEST)) {
      void this.loadRadioBuffer(id, path);
    }
  }

  private async loadBuffer<K>(
    ctx: AudioContext,
    url: string,
    cache: Map<K, AudioBuffer>,
    key: K,
  ): Promise<AudioBuffer | null> {
    const cached = cache.get(key);
    if (cached) return cached;
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const bytes = await res.arrayBuffer();
      if (this.ctx !== ctx) return null;
      const decoded = await ctx.decodeAudioData(bytes);
      if (this.ctx !== ctx) return null;
      cache.set(key, decoded);
      return decoded;
    } catch {
      return null;
    }
  }

  private loadRadioBuffer(id: string, path?: string): Promise<AudioBuffer | null> {
    const ctx = this.ctx;
    const url = path ?? RADIO_AUDIO_MANIFEST[id];
    if (!ctx || !url) return Promise.resolve(null);
    const cached = this.radioBuffers.get(id);
    if (cached) return Promise.resolve(cached);
    const inflight = this.radioLoads.get(id);
    if (inflight) return inflight;
    const promise = this.loadBuffer(ctx, resolveAudioUrl(url), this.radioBuffers, id).finally(() => {
      this.radioLoads.delete(id);
    });
    this.radioLoads.set(id, promise);
    return promise;
  }

  private async loadPropSample(ctx: AudioContext): Promise<void> {
    if (this.propLoadStarted || typeof fetch !== 'function') return;
    this.propLoadStarted = true;
    try {
      const res = await fetch(resolveAudioUrl(PROP_LOOP_PATH));
      if (!res.ok) return;
      const bytes = await res.arrayBuffer();
      if (this.ctx !== ctx) return;
      const decoded = await ctx.decodeAudioData(bytes);
      if (this.ctx !== ctx || !this.engine) return;
      this.propBuffer = decoded;
      this.attachPropLoop(ctx, this.engine, decoded);
      this.applyEngine(0.14);
    } catch {
      // Warm synthesized radial + pink-noise wash layers continue seamlessly on decode/network error.
    }
  }

  private attachPropLoop(ctx: AudioContext, engine: EngineNodes, buffer: AudioBuffer): void {
    if (engine.propSource) {
      try {
        engine.propSource.stop();
        engine.propSource.disconnect();
      } catch {
        // ignore
      }
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.playbackRate.value = 0.72;
    src.connect(engine.propFilter);
    src.start();
    engine.propSource = src;
  }

  private buildWhiteNoiseBuffer(ctx: AudioContext): AudioBuffer {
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

  private buildPinkNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const seconds = 2.4;
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 0x51a7c0de;
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    for (let i = 0; i < length; i += 1) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const white = (seed / 0xffffffff) * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.14;
      b6 = white * 0.115926;
      data[i] = Math.max(-1, Math.min(1, pink));
    }
    return buffer;
  }

  private buildEngine(ctx: AudioContext, master: GainNode): EngineNodes {
    const masterGain = ctx.createGain();
    masterGain.gain.value = 0;
    const duckGain = ctx.createGain();
    duckGain.gain.value = 1;
    masterGain.connect(duckGain);
    duckGain.connect(master);

    // Layer A: Real CC0 75 Hz propeller rumble loop through warm dynamic lowpass.
    const propFilter = ctx.createBiquadFilter();
    propFilter.type = 'lowpass';
    propFilter.frequency.value = 340;
    propFilter.Q.value = 0.7;
    const propGain = ctx.createGain();
    propGain.gain.value = 0;
    propFilter.connect(propGain);
    propGain.connect(masterGain);

    // Layer B: Warm 18-cylinder radial sub-bass throb (triangle + sine -> soft tanh saturation -> AM blade chop).
    const radialOsc = ctx.createOscillator();
    radialOsc.type = 'triangle';
    radialOsc.frequency.value = 54;
    const radialSubOsc = ctx.createOscillator();
    radialSubOsc.type = 'sine';
    radialSubOsc.frequency.value = 27;
    const subMix = ctx.createGain();
    subMix.gain.value = 0.65;

    const shaper = ctx.createWaveShaper();
    shaper.curve = createWarmSaturationCurve();
    shaper.oversample = '2x';

    const radialFilter = ctx.createBiquadFilter();
    radialFilter.type = 'lowpass';
    radialFilter.frequency.value = 220;
    radialFilter.Q.value = 0.9;

    const amGain = ctx.createGain();
    amGain.gain.value = 0.84;
    const chopLfo = ctx.createOscillator();
    chopLfo.type = 'sine';
    chopLfo.frequency.value = 18;
    const chopDepth = ctx.createGain();
    chopDepth.gain.value = 0.18;
    chopLfo.connect(chopDepth);
    chopDepth.connect(amGain.gain);

    const radialGain = ctx.createGain();
    radialGain.gain.value = 0.32;

    radialOsc.connect(shaper);
    radialSubOsc.connect(subMix);
    subMix.connect(shaper);
    shaper.connect(radialFilter);
    radialFilter.connect(amGain);
    amGain.connect(radialGain);
    radialGain.connect(masterGain);

    // Layer C: Filtered pink-noise propeller wash & cockpit airflow rush.
    const windSource = ctx.createBufferSource();
    windSource.buffer = this.pinkNoiseBuffer ?? this.whiteNoiseBuffer;
    windSource.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 360;
    windFilter.Q.value = 0.75;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.08;
    windSource.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(masterGain);

    // Layer D: Subtle high-throttle turbo-supercharger turbine whine (-24 dB).
    const chargerOsc = ctx.createOscillator();
    chargerOsc.type = 'sine';
    chargerOsc.frequency.value = 420;
    const chargerGain = ctx.createGain();
    chargerGain.gain.value = 0;
    chargerOsc.connect(chargerGain);
    chargerGain.connect(masterGain);

    radialOsc.start();
    radialSubOsc.start();
    chopLfo.start();
    windSource.start();
    chargerOsc.start();

    const nodes: EngineNodes = {
      masterGain,
      duckGain,
      propFilter,
      propGain,
      propSource: null,
      radialOsc,
      radialSubOsc,
      radialFilter,
      radialGain,
      chopLfo,
      chopDepth,
      windFilter,
      windGain,
      windSource,
      chargerOsc,
      chargerGain,
    };

    if (this.propBuffer) {
      this.attachPropLoop(ctx, nodes, this.propBuffer);
    }
    return nodes;
  }

  updateEngine(state: EngineUpdate): void {
    this.engineState = { ...state };
    this.applyEngine(0.09);
    this.tickAudio();
  }

  private tickAudio(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const dt = this.lastAudioTime === null ? 0 : Math.max(0, Math.min(0.25, now - this.lastAudioTime));
    this.lastAudioTime = now;
    if (!this.paused && dt > 0) {
      this.radioQueue.tick(dt);
      this.flushRadioEvents();
    }
    if (this.gunBurst && (this.paused || now - this.lastVolleyAt > HOLD_WINDOW_SEC)) {
      this.releaseGunBurst(RADIO_FADE_RELEASE_SEC);
    }
    if (now - this.lastVolleyAt > HOLD_WINDOW_SEC) this.consecutiveVolleys = 0;
  }

  private applyEngine(smooth: number): void {
    const ctx = this.ctx;
    const e = this.engine;
    if (!ctx || !e) return;
    const s = this.engineState;
    const t = ctx.currentTime;
    const throttle = Math.max(0, Math.min(1, s.throttle));
    const speedNorm = Math.max(0, Math.min(1.4, s.speed / 120));
    const rpmNorm = Math.max(0, Math.min(1.2, throttle * 0.74 + speedNorm * 0.36));
    const active = s.running && !s.dead && !this.paused;
    const hasPropLoop = e.propSource !== null;

    // Multi-level RPM scaling: idle (0.62x) -> cruise (~1.02x) -> full-throttle dive (1.48x).
    const propRate = 0.62 + rpmNorm * 0.72;
    if (e.propSource) {
      e.propSource.playbackRate.setTargetAtTime(Math.min(1.48, propRate), t, smooth);
    }
    const propCutoff = 260 + throttle * 820 + speedNorm * 460;
    e.propFilter.frequency.setTargetAtTime(Math.min(1850, propCutoff), t, smooth);
    e.propGain.gain.setTargetAtTime(hasPropLoop ? 0.42 + throttle * 0.32 + speedNorm * 0.12 : 0, t, smooth);

    // Warm 18-cylinder radial throb: stronger when sample is still loading, blends underneath once loaded.
    const radialFreq = 44 + rpmNorm * 74;
    e.radialOsc.frequency.setTargetAtTime(radialFreq, t, smooth);
    e.radialSubOsc.frequency.setTargetAtTime(radialFreq * 0.5, t, smooth);
    e.radialFilter.frequency.setTargetAtTime(175 + throttle * 185 + speedNorm * 85, t, smooth);
    e.chopLfo.frequency.setTargetAtTime(13 + rpmNorm * 26, t, smooth);
    e.chopDepth.gain.setTargetAtTime(0.26 - Math.min(0.12, rpmNorm * 0.1), t, smooth);
    const radialLevel = hasPropLoop ? 0.16 + throttle * 0.11 : 0.34 + throttle * 0.18;
    e.radialGain.gain.setTargetAtTime(radialLevel, t, smooth);

    // Prop-wash on runway + quadratic cockpit airflow rush at cruise and combat dive speeds.
    const airCutoff = 310 + throttle * 260 + speedNorm * 640;
    const airLevel = 0.05 + throttle * 0.08 + speedNorm * speedNorm * 0.22;
    e.windFilter.frequency.setTargetAtTime(Math.min(1450, airCutoff), t, smooth);
    e.windGain.gain.setTargetAtTime(Math.min(0.38, airLevel), t, smooth);

    // Subtle supercharger turbine presence only at high combat throttle or fast dive.
    const chargerDrive = Math.max(0, rpmNorm - 0.55);
    e.chargerOsc.frequency.setTargetAtTime(380 + rpmNorm * 420, t, smooth);
    e.chargerGain.gain.setTargetAtTime(Math.min(0.024, chargerDrive * 0.036), t, smooth);

    const masterLevel = active ? 0.28 + throttle * 0.2 + speedNorm * 0.1 : 0;
    e.masterGain.gain.setTargetAtTime(masterLevel, t, smooth);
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
        case 'explosion': {
          const distance = event.distance ?? 0;
          if (event.kind === 'flak') {
            if (!this.playFlakSample(distance)) this.playFlakBurst();
          } else if (event.kind === 'flak_hit') {
            if (!this.playExplosionSample(event.kind, distance)) this.playFlakBurst(0.88);
          } else if (!this.playExplosionSample(event.kind, distance)) {
            this.playExplosion(event.kind === 'truck' ? 0.72 : 1.05);
          }
          break;
        }
        case 'radio':
          this.submitRadio(event.id, event.serial);
          break;
        case 'player_crash':
          if (!this.playExplosionSample('player', 0)) this.playExplosion(1.25);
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

  private nextRandom(min: number, max: number): number {
    this.rngState = (this.rngState * 1664525 + 1013904223) >>> 0;
    return min + (this.rngState / 0xffffffff) * (max - min);
  }

  private submitRadio(id: string, serial?: number): void {
    const clip = RADIO_CLIPS[id];
    if (!clip) return;
    this.radioQueue.submit(clip, serial);
    this.flushRadioEvents();
  }

  private flushRadioEvents(): void {
    const events = this.radioQueue.drainEvents();
    for (const event of events) {
      if (event.type === 'play') this.startRadioSource(event.id);
      else if (event.type === 'stop') this.stopRadioSource(RADIO_STOP_FADE_SEC);
      else this.applyDuck(event.factor);
    }
  }

  private applyDuck(factor: number): void {
    const ctx = this.ctx;
    const duck = this.engine?.duckGain;
    if (!ctx || !duck) return;
    try {
      const t = ctx.currentTime;
      const current = duck.gain.value;
      const ramp = factor < current ? DUCK_ATTACK_SEC : DUCK_RELEASE_SEC;
      duck.gain.cancelScheduledValues(t);
      duck.gain.setValueAtTime(current, t);
      duck.gain.linearRampToValueAtTime(factor, t + ramp);
    } catch {
      // ignore
    }
  }

  private startRadioSource(id: string, offsetSec = 0): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    this.stopRadioSource(RADIO_STOP_FADE_SEC);
    const buffer = this.radioBuffers.get(id);
    if (!buffer) {
      this.playRadioChime();
      void this.loadRadioBuffer(id).then((loaded) => {
        if (!loaded || this.paused || this.radioQueue.activeId !== id || this.radioSource) return;
        const clip = RADIO_CLIPS[id];
        const elapsed = clip ? Math.max(0, clip.durationSec - this.radioQueue.remainingSec) : 0;
        if (elapsed > 0.6 || elapsed >= loaded.duration - 0.25) return;
        this.startRadioSource(id, elapsed);
      });
      return;
    }
    try {
      const t0 = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = 1;
      src.connect(gain);
      gain.connect(master);
      src.onended = () => {
        if (this.radioSource?.src === src) this.radioSource = null;
        this.radioQueue.notifyEnded(id);
        this.flushRadioEvents();
      };
      src.start(t0, Math.max(0, Math.min(offsetSec, Math.max(0, buffer.duration - 0.05))));
      this.radioSource = { id, src, gain };
    } catch {
      // ignore
    }
  }

  private stopRadioSource(fadeSec: number): void {
    const ctx = this.ctx;
    const current = this.radioSource;
    if (!current) return;
    this.radioSource = null;
    try {
      current.src.onended = null;
      if (ctx) {
        const t = ctx.currentTime;
        current.gain.gain.cancelScheduledValues(t);
        current.gain.gain.setValueAtTime(Math.max(0.0002, current.gain.gain.value), t);
        current.gain.gain.linearRampToValueAtTime(0.0001, t + fadeSec);
        current.src.stop(t + fadeSec + 0.005);
      } else {
        current.src.stop();
      }
    } catch {
      // ignore
    }
  }

  private playSampleBuffer(
    buffer: AudioBuffer,
    gainPeak: number,
    playbackRate: number,
    lowpassHz: number | null = null,
  ): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    try {
      const t0 = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = playbackRate;
      const gain = ctx.createGain();
      gain.gain.value = gainPeak;
      let node: AudioNode = src;
      if (lowpassHz !== null) {
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = lowpassHz;
        filter.Q.value = 0.7;
        src.connect(filter);
        node = filter;
      }
      node.connect(gain);
      gain.connect(master);
      src.start(t0);
    } catch {
      // ignore
    }
  }

  private playExplosionSample(kind: ExplosionKind, distance: number): boolean {
    const heavy = kind === 'bomb' || kind === 'pillar' || kind === 'player';
    const buffer = this.sfxBuffers.get(heavy ? 'explosionHeavy' : 'explosionMedium');
    if (!buffer) return false;
    const attenuation = distance > 0 ? Math.max(heavy ? 0.5 : 0.55, 1 - distance / 5200) : 1;
    const gain = (heavy ? this.nextRandom(0.65, 0.78) : this.nextRandom(0.52, 0.64)) * attenuation;
    const rate = heavy ? this.nextRandom(0.92, 1.04) : this.nextRandom(0.94, 1.08);
    this.playSampleBuffer(buffer, gain, rate);
    return true;
  }

  private playFlakSample(distance: number): boolean {
    const buffer = this.sfxBuffers.get('flakBurst');
    if (!buffer) return false;
    const proximity = distance > 0 ? Math.max(0, Math.min(1, 1 - distance / 1400)) : 1;
    const gain = this.nextRandom(0.38, 0.44) + proximity * this.nextRandom(0.07, 0.12);
    const rate = this.nextRandom(0.9, 1.1);
    const lowpassHz = 3200 + proximity * 2600;
    this.playSampleBuffer(buffer, gain, rate, lowpassHz);
    return true;
  }

  private startGunBurst(buffer: AudioBuffer, overlapSec: number): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const t = ctx.currentTime;
    const previous = this.gunBurst;
    this.gunBurst = null;
    if (previous) {
      try {
        previous.src.onended = null;
        previous.gain.gain.cancelScheduledValues(t);
        previous.gain.gain.setValueAtTime(Math.max(0.0002, previous.gain.gain.value), t);
        previous.gain.gain.linearRampToValueAtTime(0.0001, t + overlapSec);
        previous.src.stop(t + overlapSec + 0.01);
      } catch {
        // ignore
      }
    }
    try {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = this.nextRandom(0.96, 1.04);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.44, t + overlapSec);
      src.connect(gain);
      gain.connect(master);
      src.onended = () => {
        if (this.gunBurst?.src === src) this.gunBurst = null;
      };
      src.start(t);
      this.gunBurst = { src, gain, startedAt: t };
    } catch {
      // ignore
    }
  }

  private releaseGunBurst(fadeSec: number): void {
    const ctx = this.ctx;
    const burst = this.gunBurst;
    if (!burst) return;
    this.gunBurst = null;
    try {
      burst.src.onended = null;
      if (ctx) {
        const t = ctx.currentTime;
        burst.gain.gain.cancelScheduledValues(t);
        burst.gain.gain.setValueAtTime(Math.max(0.0002, burst.gain.gain.value), t);
        burst.gain.gain.linearRampToValueAtTime(0.0001, t + fadeSec);
        burst.src.stop(t + fadeSec + 0.01);
      } else {
        burst.src.stop();
      }
    } catch {
      // ignore
    }
  }

  // 8x .50 cal Browning M2 wing battery: sampled CC0 shot + held burst layer, instantaneous synth fallback.
  private playVolley(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const shot = this.sfxBuffers.get('gunShot');
    const burst = this.sfxBuffers.get('gunBurst');
    if (!shot && !burst) {
      this.playVolleySynth();
      return;
    }
    const now = ctx.currentTime;
    const holding = this.lastVolleyAt >= 0 && now - this.lastVolleyAt <= HOLD_WINDOW_SEC;
    this.consecutiveVolleys = holding ? this.consecutiveVolleys + 1 : 1;
    this.lastVolleyAt = now;
    if (shot) {
      this.playSampleBuffer(shot, this.nextRandom(0.42, 0.48), this.nextRandom(0.94, 1.06));
    } else {
      this.playVolleySynth();
    }
    if (burst && this.consecutiveVolleys >= 2) {
      if (!this.gunBurst) this.startGunBurst(burst, BURST_OVERLAP_SEC);
      else if (now - this.gunBurst.startedAt >= BURST_RETRIGGER_SEC) {
        this.startGunBurst(burst, BURST_OVERLAP_SEC);
      }
    }
  }

  // 8x .50 cal Browning M2 wing battery: chesty low-mid thump + warm muzzle roar + crisp supersonic air crack.
  private playVolleySynth(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    for (let i = 0; i < 3; i += 1) {
      const delay = i * 0.014;
      this.playTone('triangle', 124 - i * 8, 42, 0.068, 0.34 - i * 0.05, delay, 0.004);
      this.playNoiseBurst(
        delay,
        0.075,
        'bandpass',
        460 - i * 45,
        175,
        0.48 - i * 0.08,
        0.85,
        true,
      );
      this.playNoiseBurst(
        delay,
        0.034,
        'bandpass',
        2450 - i * 210,
        1050,
        0.32 - i * 0.06,
        1.1,
        false,
      );
    }
  }

  private playBombWhistle(): void {
    this.playTone('sine', 1280, 380, 2.8, 0.09, 0, 0.35);
  }

  // Deep shockwave boom + warm rolling pink-noise fireball roar + sharp blast crackle.
  private playExplosion(intensity: number): void {
    const g = Math.min(1.2, 0.82 * intensity);
    this.playTone('sine', 62, 24, 0.72, 0.72 * intensity, 0, 0.008);
    this.playTone('triangle', 110, 36, 0.34, 0.36 * intensity, 0, 0.006);
    this.playNoiseBurst(0, 1.05, 'lowpass', 640, 85, g, 0.75, true);
    this.playNoiseBurst(0, 0.16, 'bandpass', 1650, 380, 0.52 * intensity, 0.9, false);
    this.playNoiseBurst(0.08, 0.42, 'bandpass', 920, 220, 0.34 * intensity, 1.0, true);
  }

  // Crisp 88mm Flak sky-burst: hollow thump + sharp air-burst crack.
  private playFlakBurst(intensity = 0.62): void {
    this.playTone('sine', 76, 30, 0.34, 0.42 * intensity, 0, 0.006);
    this.playNoiseBurst(0, 0.14, 'bandpass', 1050, 280, 0.55 * intensity, 0.95, false);
    this.playNoiseBurst(0.02, 0.44, 'lowpass', 420, 95, 0.64 * intensity, 0.8, true);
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
    usePink = true,
  ): void {
    const ctx = this.ctx;
    const master = this.master;
    const buffer = (usePink ? this.pinkNoiseBuffer : this.whiteNoiseBuffer) ?? this.whiteNoiseBuffer;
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
    this.radioQueue.clear();
    this.radioQueue.drainEvents();
    this.radioSource = null;
    this.gunBurst = null;
    try {
      this.engine?.propSource?.stop();
      this.engine?.windSource?.stop();
      this.ctx?.close();
    } catch {
      // ignore
    }
    this.ctx = null;
    this.master = null;
    this.engine = null;
    this.propBuffer = null;
    this.propLoadStarted = false;
    this.samplesLoadStarted = false;
    this.sfxBuffers.clear();
    this.radioBuffers.clear();
    this.radioLoads.clear();
    this.lastAudioTime = null;
    this.lastVolleyAt = -1;
    this.consecutiveVolleys = 0;
  }
}
