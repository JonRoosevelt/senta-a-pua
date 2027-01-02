import type { ExplosionKind } from '../combat/targets.ts';
import type { SegundaTrainId } from '../combat/segundaTrain.ts';
import { campaignMusic, type MusicTrack } from './music.ts';
import type { MissionRuntimeState, Vec3 } from '../core/state.ts';
import type { SimEvent } from '../mission/session.ts';
import type { MemoryPlayback } from '../ui/segundaMemory.ts';
import {
  RADIO_AUDIO_MANIFEST,
  SFX_AUDIO_MANIFEST,
  resolveAudioUrl,
  type SfxKey,
} from './radioManifest.ts';
import { RADIO_DUCK_FACTOR, RADIO_STOP_FADE_SEC, SPEECH_WAIT_SEC, type SpeechClock } from './radioQueue.ts';
import {
  SEGUNDA_MEMORY_MASTERS, SEGUNDA_RADIO, type MemoryMasters, type RadioClip,
} from './segundaAudio.ts';
import { SegundaEffects, type SegundaTrainAudioSample } from './segundaEffects.ts';
import {
  SPRINT2_RADIO_MANIFEST,
  SPRINT2_SFX_MANIFEST,
  type Sprint2SfxKey,
} from './sprint2AudioManifest.ts';
import {
  BOMB_WHISTLE_GAIN,
  BOMB_WHISTLE_RATE_MAX,
  BOMB_WHISTLE_RATE_MIN,
  WINGMAN_BASE_RATES,
  distanceBetween,
  enemyCannonGain,
  fighterDopplerPlaybackRate,
  listenerFrameFromEulerDeg,
  stereoPan,
  wingmanPropGain,
  type ListenerFrame,
} from './spatial.ts';

interface EngineNodes {
  masterGain: GainNode;
  memoryGain: GainNode;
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
  diaryProp?: number;
  throttle: number;
  speed: number;
  onGround: boolean;
  dead: boolean;
  running: boolean;
}

export interface SpatialWingmanInput {
  id: string;
  pos: Vec3;
  active: boolean;
}

export interface SpatialFighterInput {
  active: boolean;
  alive: boolean;
  pos: Vec3;
  velocity: Vec3;
  speed: number;
}

interface FighterAudioNodes {
  source: AudioBufferSourceNode;
  panner: PannerNode;
  gain: GainNode;
}

interface WingmanAudioNodes {
  source: AudioBufferSourceNode;
  panner: StereoPannerNode | null;
  gain: GainNode;
  slotIndex: number;
}

interface BombWhistleState {
  src: AudioBufferSourceNode;
  gain: GainNode;
}

export interface VoiceoverCallbacks {
  onEnded?: () => void;
  onBlocked?: () => void;
  onPlaying?: () => void;
}

interface RadioPlaybackCue extends SpeechClock {
  immediate?: boolean;
  id: string;
  durationSec: number;
  remainingSec: number;
  audio?: RadioClip;
  captionOnly?: boolean;
}

interface MemoryVoice {
  buffer?: AudioBuffer;
  source?: AudioBufferSourceNode;
}

interface WebAudioVoiceover {
  buffer: AudioBuffer;
  offsetSec: number;
  startedAt: number;
  source: AudioBufferSourceNode | null;
  gain: GainNode | null;
}

const MASTER_GAIN = 0.6;
export const VOICEOVER_GAIN = 0.96;
const VOICE_CLOCK_START_MS = 500;
const MEMORY_WAKE_PATH = '/audio/memory/segunda/open-water-wake.wav';
const MEMORY_WAKE_GAIN = 0.62;
const MEMORY_RESUME_FADE_SEC = 0.12;
const MEMORY_CANCEL_FADE_SEC = 0.045;
const RUNWAY_AUDIO = SEGUNDA_RADIO.runway.audio.url;
// CC0 1.0 Public Domain prop loop: https://freesound.org/s/607776/ by TheRandomSoundByte2637.
const PROP_LOOP_PATH = '/audio/engine/prop_loop.mp3';
const SPEECH_DUCK_FACTOR = 0.32;
const EFFECTS_ATTACK_SEC = 0.025;
const DUCK_ATTACK_SEC = 0.12;
const DUCK_RELEASE_SEC = 0.25;
const RADIO_FADE_RELEASE_SEC = 0.045;
const HOLD_WINDOW_SEC = 0.2;
const BURST_RETRIGGER_SEC = 0.85;
const BURST_OVERLAP_SEC = 0.04;
const FIGHTER_PANNER_REF_DISTANCE = 55;
const FIGHTER_PANNER_MAX_DISTANCE = 1200;
const FIGHTER_PANNER_ROLLOFF = 1.15;
const SPATIAL_SMOOTH_SEC = 0.08;

function createWarmSaturationCurve(): Float32Array<ArrayBuffer> {
  const samples = 256;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  for (let i = 0; i < samples; i += 1) {
    const x = (i / (samples - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * 1.9);
  }
  return curve;
}

function rampGain(gain: AudioParam, value: number, now: number, seconds: number): void {
  const current = gain.value;
  gain.cancelScheduledValues(now);
  // A hold on a settled parameter can leave the ramp anchored to an older event.
  gain.setValueAtTime(seconds > 0 ? current : value, now);
  if (seconds > 0) gain.linearRampToValueAtTime(value, now + seconds);
}

// Multi-level P-47 R-2800 radial engine + combat WebAudio score + static briefing voiceover playback.
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private effectsGain: GainNode | null = null;
  private whiteNoiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private propBuffer: AudioBuffer | null = null;
  private propLoadStarted = false;
  private samplesLoadStarted = false;
  private sfxBuffers = new Map<SfxKey, AudioBuffer>();
  private sprint2SfxBuffers = new Map<Sprint2SfxKey, AudioBuffer>();
  private blastMuffle = false;
  private radioBuffers = new Map<string, AudioBuffer>();
  private radioLoads = new Map<string, Promise<AudioBuffer | null>>();
  private radioCue: RadioPlaybackCue | null = null;
  private pendingRadio: { buffer?: AudioBuffer; loading?: boolean } | null = null;
  private radioSource: { src: AudioBufferSourceNode; gain: GainNode; endsAt: number; lastTime: number; stalledSec: number } | null = null;
  private frozenBlastTime?: number;
  private memoryPlayback: MemoryPlayback | null = null;
  private memoryWakeBuffers = new Map<string, AudioBuffer>();
  private memoryWakeLoad: Promise<void> | null = null;
  private memoryWake: { source: AudioBufferSourceNode; gain: GainNode; duck: GainNode } | null = null;
  private memoryVoice: MemoryVoice | null = null;
  private gunBurst: { src: AudioBufferSourceNode; gain: GainNode; startedAt: number } | null = null;
  private bombWhistle: BombWhistleState | null = null;
  private listener: ListenerFrame | null = null;
  private segundaEffects: SegundaEffects | null = null;
  private spatialRunning = false;
  private fighterAudio: FighterAudioNodes | null = null;
  private fighterState: { active: boolean; pos: Vec3; rate: number } = {
    active: false,
    pos: { x: 0, y: 0, z: 0 },
    rate: 1,
  };
  private wingmanAudio = new Map<string, WingmanAudioNodes>();
  private wingmanState = new Map<string, { active: boolean; pos: Vec3 }>();
  private lastVolleyAt = -1;
  private consecutiveVolleys = 0;
  private rngState = 0x9e3779b9;
  private engine: EngineNodes | null = null;
  private voiceEl: HTMLAudioElement | null = null;
  private preloadedVoiceEl: HTMLAudioElement | null = null;
  private preloadedVoiceUrl: string | null = null;
  private voiceMode: 'element' | 'webaudio' | null = null;
  private voiceBuffers = new Map<string, AudioBuffer>();
  private voiceLoads = new Map<string, Promise<AudioBuffer | null>>();
  private voiceBuffer: WebAudioVoiceover | null = null;
  private voiceGen = 0;
  private voiceRequest?: { url: string; callbacks: VoiceoverCallbacks };
  private resumeVoice?: () => void;
  private voiceTimeout?: ReturnType<typeof setTimeout>;
  private voiceBlocked = false;
  private voicePlaying = false;
  private music?: {
    track: MusicTrack;
    request: AbortController;
    source?: AudioBufferSourceNode;
    gain?: GainNode;
    level: number;
  };
  private muted = false;
  private paused = false;
  private engineState: EngineUpdate = {
    throttle: 0,
    speed: 0,
    onGround: true,
    dead: false,
    running: false,
  };

  private output?: GainNode;
  private outputs?: { engine: GainNode; radio: GainNode; other: GainNode; ambience: GainNode };

  constructor(
    private readonly memoryMasters: MemoryMasters = SEGUNDA_MEMORY_MASTERS,
    private readonly route?: (ctx: AudioContext, output: GainNode) => NonNullable<SoundEngine['outputs']>,
  ) {}

  get isMuted(): boolean {
    return this.muted;
  }

  get isUnlocked(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  tickBlastRadio(dt: number): boolean {
    const source = this.radioSource;
    if (this.radioCue?.id !== 'pro_hit_blind' || !source || !this.ctx) return false;
    if (this.paused) return true;
    const now = this.ctx.currentTime;
    source.stalledSec = now === source.lastTime ? source.stalledSec + dt : 0;
    source.lastTime = now;
    if (this.radioCue.remainingSec > 0) return true;
    if (now >= source.endsAt) return false;
    if (source.stalledSec < VOICE_CLOCK_START_MS / 1000) return true;

    // A running context can freeze with the entire effects bus queued behind the impact.
    this.frozenBlastTime = now;
    this.stopRadioSource(0);
    this.resetWeaponEffects();
    return false;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (this.voiceRequest && !this.voiceBlocked) {
      if (paused) {
        clearTimeout(this.voiceTimeout);
        if (this.voiceMode === 'webaudio') this.pauseWebAudioVoice();
        else this.voiceEl?.pause();
      } else {
        if (this.voiceMode === 'webaudio' && !this.voiceBuffer && !this.resumeVoice) {
          this.armVoiceoverLoadTimeout(this.voiceGen, this.voiceRequest.url, this.voiceRequest.callbacks);
        }
        this.resumeVoice?.();
      }
    }
    this.syncSpeechDuck();
    if (paused) {
      this.releaseGunBurst(RADIO_FADE_RELEASE_SEC);
      this.stopBombWhistle(RADIO_FADE_RELEASE_SEC);
    }
    const ctx = this.ctx;
    if (!ctx) return;
    try {
      if (paused) void ctx.suspend().catch(() => undefined);
      else void ctx.resume().catch(() => undefined);
    } catch {
      // ignore
    }
    this.applyEngine(0.05);
    this.applySpatial(0.05);
  }

  syncVoiceCue(): void {
    if (this.voiceEl) this.voiceEl.muted = this.muted;
  }

  toggleMute(deferVoice = false): boolean {
    this.muted = !this.muted;
    if (this.master && this.ctx) {
      (this.output ?? this.master).gain.setTargetAtTime(this.muted ? 0 : MASTER_GAIN, this.ctx.currentTime, 0.03);
    }
    if (this.muted || !deferVoice) this.syncVoiceCue();
    if (!deferVoice && !this.muted && this.voiceBlocked) this.retryVoiceover();
    this.syncSpeechDuck();
    return this.muted;
  }

  stopMusic(fadeSec = 0.06): void {
    const { ctx } = this;
    if (!ctx || !this.music) return;
    const { request, source, gain } = this.music;
    request.abort();
    if (source && gain) {
      const now = ctx.currentTime;
      const fade = ctx.state === 'running' ? fadeSec : 0;
      rampGain(gain.gain, 0, now, fade);
      const disconnect = () => {
        source.onended = null;
        source.disconnect();
        gain.disconnect();
      };
      if (fade) source.onended = disconnect;
      source.stop(now + fade);
      if (!fade) disconnect();
    }
    this.music = undefined;
  }

  syncMusic(mission: MissionRuntimeState | null, railAttack = false): void {
    const { ctx, master } = this;
    if (!ctx || !master) return;
    const track = mission && campaignMusic(mission.screen, mission.state, railAttack, this.memoryPlayback?.phase);
    const speech = this.voicePlaying || this.radioSource || this.memoryPlayback?.cue;
    if (this.music && this.music.track !== track) this.stopMusic();
    if (!track) return;
    const menuMusic = track === 'menu' || track === 'menu-choro';
    const level = speech
      ? (menuMusic || track === 'brazil' ? 0.045 : 0.11)
      : (menuMusic ? 0.25 : track === 'brazil' ? 0.13 : 0.23);
    if (this.music) {
      if (this.music.level !== level) {
        this.music.level = level;
        this.music.gain?.gain.setTargetAtTime(level, ctx.currentTime, speech ? 0.025 : 0.3);
      }
      return;
    }
    if (this.paused || this.muted || ctx.state !== 'running') return;
    const request = new AbortController();
    this.music = { track, request, level };
    void this.loadBuffer(ctx, `/audio/music/${track}.mp3`, null, track, { signal: request.signal }).then(buffer => {
      if (!buffer || this.music?.request !== request) return;
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      source.buffer = buffer;
      source.loop = true;
      gain.gain.value = 0;
      gain.gain.setTargetAtTime(this.music.level, ctx.currentTime, 0.25);
      source.connect(gain);
      gain.connect(master);
      this.music.source = source;
      this.music.gain = gain;
      source.start();
    });
  }

  playBriefingChime(): void {
    if (this.muted || !this.ctx || !this.master) return;
    this.playRadioChime();
  }

  prepareMemoryWake(): Promise<void> | undefined {
    const ctx = this.ctx;
    if (!ctx) return;
    return this.memoryWakeLoad ??= this.loadBuffer(
      ctx, resolveAudioUrl(MEMORY_WAKE_PATH), this.memoryWakeBuffers, MEMORY_WAKE_PATH,
    ).then((buffer) => { if (buffer) this.startMemoryWake(MEMORY_RESUME_FADE_SEC); });
  }

  syncMemory(frame: MemoryPlayback | null): void {
    const previous = this.memoryPlayback;
    this.memoryPlayback = frame;
    if (frame && !previous) {
      this.radioCue = null;
      this.pendingRadio = null;
      this.stopRadioSource(0);
      this.preloadMemoryVoices();
    }
    if (frame?.cue !== previous?.cue) {
      if (frame && previous?.cue && this.memoryVoice?.source) {
        this.memoryVoice = null;
        this.syncSpeechDuck();
      } else this.stopMemoryVoice();
    }
    this.syncMemoryVoice();
    if (frame && previous && frame.paused !== previous.paused && this.memoryVoice?.source) this.syncSpeechDuck();
    const ctx = this.ctx;
    const gain = this.engine?.memoryGain.gain;
    if (!ctx || !gain) return;
    if (frame) void this.prepareMemoryWake();
    const now = ctx.currentTime;
    const immediate = this.paused || ctx.state !== 'running';
    if (!frame && previous) {
      this.stopMemoryWake(immediate ? 0 : MEMORY_CANCEL_FADE_SEC);
      const fade = previous.phase === 'italy' && !previous.cue ? previous.fadeSeconds : MEMORY_RESUME_FADE_SEC;
      rampGain(gain, 1, now, immediate ? 0 : fade);
    } else if (frame?.phase === 'approach' && !previous) {
      rampGain(gain, 0.78, now, frame.fadeSeconds);
    } else if (frame?.phase === 'deck' && previous?.phase !== 'deck') {
      rampGain(gain, 0, now, immediate ? 0 : frame.fadeSeconds);
      this.startMemoryWake(frame.fadeSeconds);
    } else if (frame && previous?.phase === 'deck' && frame.phase !== 'deck') {
      const fadeSeconds = immediate ? 0 : frame.fadeSeconds;
      this.stopMemoryWake(fadeSeconds);
      rampGain(gain, 1, now, fadeSeconds);
    } else if (frame?.phase === 'closing' && !frame.paused) {
      const distance = Math.max(0, (frame.phaseSeconds ?? 0) - 0.5);
      gain.setTargetAtTime(1 / (1 + distance * distance), now, 0.08);
    } else if (frame?.phase === 'italy' && previous?.phase === 'closing') {
      rampGain(gain, 1, now, frame.fadeSeconds);
    } else if (frame?.phase === 'italy' && !frame.cue && previous?.cue === 'italy') {
      rampGain(gain, 0.62, now, frame.fadeSeconds);
    } else if (this.wakeDue && !this.memoryWake) {
      this.startMemoryWake(frame?.phase === 'approach' ? frame.fadeSeconds : MEMORY_RESUME_FADE_SEC);
    }
  }

  private preloadMemoryVoices(): void {
    for (const clip of Object.values(this.memoryMasters)) {
      if (clip) void this.loadRadioBuffer(clip.url, clip.url);
    }
  }

  private syncMemoryVoice(): void {
    const { ctx, master, memoryPlayback: frame } = this;
    if (!frame?.cue) return;
    const clip = this.memoryMasters[frame.cue];
    if (!clip) return;
    const clock = frame.clock;
    if (clock) {
      clock.waitSec ??= SPEECH_WAIT_SEC;
      if (!clock.waitSec || (this.muted && (!this.isUnlocked || !this.radioBuffers.has(clip.url)))) {
        clock.waitSec = 0;
        return;
      }
    }
    if (!ctx || !master) return;
    if (!this.memoryVoice) {
      const voice: MemoryVoice = { buffer: this.radioBuffers.get(clip.url) };
      this.memoryVoice = voice;
      if (!voice.buffer) {
        void this.loadRadioBuffer(clip.url, clip.url).then(buffer => {
          if (this.memoryVoice !== voice) return;
          if (!buffer) {
            if (clock) clock.waitSec = 0;
            return;
          }
          voice.buffer = buffer;
          this.syncMemoryVoice();
        });
        return;
      }
    }
    const voice = this.memoryVoice;
    const { buffer } = voice;
    if (!buffer || this.paused || frame.paused || ctx.state !== 'running') return;
    if (clock) clock.waitSec = 0;
    voice.buffer = undefined;
    const end = Math.min(buffer.duration, clip.durationSec);
    if (frame.seconds >= end) return;
    try {
      const source = ctx.createBufferSource();
      voice.source = source;
      source.buffer = buffer;
      source.connect(master);
      source.onended = () => {
        this.releaseMemoryVoice(voice);
      };
      source.start(ctx.currentTime, 0, end);
      this.syncSpeechDuck();
    } catch {
      this.releaseMemoryVoice(voice);
    }
  }

  private stopMemoryVoice(): void {
    const voice = this.memoryVoice;
    this.memoryVoice = null;
    if (!voice?.source) return;
    this.releaseMemoryVoice(voice, true);
  }

  private releaseMemoryVoice(voice: MemoryVoice, stop = false): void {
    const source = voice.source;
    if (!source) return;
    voice.source = undefined;
    source.onended = null;
    if (stop) {
      try { source.stop(); } catch { /* The clip may already have ended. */ }
    }
    source.disconnect();
    this.syncSpeechDuck();
  }

  private get wakeDue(): boolean {
    const frame = this.memoryPlayback;
    return frame?.phase === 'deck' || (frame?.phase === 'approach' && frame.cue === 'wing' && frame.seconds >= SEGUNDA_MEMORY_MASTERS.wing.durationSec - 1.45);
  }

  private startMemoryWake(fadeSeconds: number): void {
    const { ctx, master, memoryPlayback } = this;
    const buffer = this.memoryWakeBuffers.get(MEMORY_WAKE_PATH);
    if (!ctx || ctx.state !== 'running' || !master || !buffer || this.memoryWake || this.paused ||
        memoryPlayback?.paused || !this.wakeDue) return;
    try {
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      const duck = ctx.createGain();
      this.memoryWake = { source, gain, duck };
      source.buffer = buffer;
      source.loop = true;
      source.loopStart = 0;
      source.loopEnd = buffer.duration;
      source.playbackRate.value = 1;
      source.connect(gain);
      gain.connect(duck);
      duck.connect(master);
      duck.gain.value = this.memorySpeechAudible() ? RADIO_DUCK_FACTOR : 1;
      const now = ctx.currentTime;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(MEMORY_WAKE_GAIN, now + fadeSeconds);
      source.onended = () => {
        if (this.memoryWake?.source === source) this.disconnectMemoryWake();
      };
      source.start(now);
    } catch {
      this.disconnectMemoryWake();
    }
  }

  private stopMemoryWake(fadeSeconds: number): void {
    const { ctx, memoryWake } = this;
    if (!ctx || !memoryWake) return;
    try {
      if (fadeSeconds > 0) {
        const now = ctx.currentTime;
        rampGain(memoryWake.gain.gain, 0, now, fadeSeconds);
        memoryWake.source.stop(now + fadeSeconds);
        return;
      }
      memoryWake.source.stop();
    } catch {
      // The source may have ended before its event was delivered.
    }
    this.disconnectMemoryWake();
  }

  private disconnectMemoryWake(): void {
    const wake = this.memoryWake;
    if (!wake) return;
    this.memoryWake = null;
    wake.source.onended = null;
    wake.source.disconnect();
    wake.gain.disconnect();
    wake.duck.disconnect();
  }

  syncRadio(cue: RadioPlaybackCue | null): void {
    if (this.memoryPlayback) return;
    if (cue !== this.radioCue) {
      const previous = this.radioCue;
      if (previous?.waitSec) console.debug('Radio interrupted before playback', previous.id);
      this.radioCue = cue;
      this.pendingRadio = null;
      if (!previous?.immediate && previous?.audio && previous.remainingSec <= 0) {
        this.radioSource = null;
        this.syncRadioDuck();
      } else this.stopRadioSource(this.paused || previous?.immediate || previous?.audio || previous?.id === 'pro_hit_blind' ? 0 : RADIO_STOP_FADE_SEC);
      if (!cue || cue.captionOnly || cue.waitSec === 0) return;
      cue.waitSec = SPEECH_WAIT_SEC;
      this.pendingRadio = {};
    }
    const pending = this.pendingRadio;
    if (!cue || !pending) return;
    const audio = cue.audio;
    const key = audio?.url ?? cue.id;
    const buffer = pending.buffer ?? this.radioBuffers.get(key);
    // Flight instructions expire with the maneuver. A late decode can only serve a later flight.
    if (cue.immediate && (!buffer || !this.ctx || !this.master || (this.ctx.state && !this.isUnlocked && !this.paused))) {
      this.pendingRadio = null;
      cue.waitSec = 0;
      return;
    }
    if (!cue.waitSec || cue.remainingSec <= 0 || (this.muted && !this.paused && (!buffer || this.ctx?.state === 'suspended'))) {
      if (!cue.waitSec) console.warn('Radio playback timed out', cue.id);
      this.pendingRadio = null;
      cue.waitSec = 0;
      return;
    }
    if (!this.ctx || !this.master || pending.loading) return;
    if (!buffer) {
      pending.loading = true;
      if (!audio && !this.paused) this.playRadioChime();
      void this.loadRadioBuffer(key, audio?.url).then(loaded => {
        if (this.pendingRadio !== pending) return;
        pending.loading = false;
        if (!loaded) {
          console.warn('Radio unavailable', cue.id);
          this.pendingRadio = null;
          cue.waitSec = 0;
          return;
        }
        pending.buffer = loaded;
        this.syncRadio(cue);
      });
      return;
    }
    if (this.paused || (this.ctx.state && !this.isUnlocked)) return;
    this.pendingRadio = null;
    cue.waitSec = 0;
    const offset = audio?.offsetSec ?? 0;
    if (!cue.immediate) cue.remainingSec = Math.max(cue.durationSec, audio?.endSec ?? buffer.duration) - offset;
    this.startRadioSource(buffer, offset, cue.immediate ? cue.remainingSec : audio?.endSec);
  }

  /** One-shot Sprint 2 SFX sample (hangar blast, oil canopy hit, ring pass, bullseye). */
  playSfx(key: Sprint2SfxKey, gainPeak = 1): void {
    if (!this.ctx || !this.master) return;
    if (key === 'oilCanopyHit' && this.ctx.currentTime === this.frozenBlastTime) return;
    const buffer = this.sprint2SfxBuffers.get(key);
    if (buffer) this.playSampleBuffer(buffer, gainPeak, 1, null, 0);
  }

  /** Cockpit oil-blackout muffle: lowpasses the engine loop to 480 Hz and drops the engine bed. */
  setBlastMuffle(enabled: boolean): void {
    if (this.blastMuffle === enabled) return;
    this.blastMuffle = enabled;
    this.applyEngine(0.06);
  }

  get isVoiceoverBlocked(): boolean {
    return this.voiceBlocked;
  }

  getVoiceoverTimeSec(): number | null | 'pending' {
    if (this.voiceBlocked || !this.voiceRequest) return null;
    if (this.voiceMode === 'webaudio') {
      if (!this.voicePlaying || !this.voiceBuffer) return 'pending';
      const vb = this.voiceBuffer;
      if (!vb.source || this.paused) return vb.offsetSec;
      const t = vb.offsetSec + Math.max(0, (this.ctx?.currentTime ?? vb.startedAt) - vb.startedAt);
      return Number.isFinite(t) ? Math.min(vb.buffer.duration, t) : null;
    }
    if (!this.voiceEl) return null;
    if (!this.voicePlaying) return 'pending';
    const t = this.voiceEl.currentTime;
    return Number.isFinite(t) ? t : null;
  }

  private canLoadWebAudioVoiceover(): boolean {
    return Boolean(
      this.ctx &&
      (this.outputs?.radio ?? this.master) &&
      typeof fetch === 'function' &&
      typeof this.ctx.decodeAudioData === 'function',
    );
  }

  private shouldUseWebAudioVoiceover(): boolean {
    return this.canLoadWebAudioVoiceover() && (this.ctx!.state === 'running' || this.paused);
  }

  private retainVoiceUrl(url: string): boolean {
    return url === this.voiceRequest?.url || url === this.preloadedVoiceUrl;
  }

  private pruneVoiceBuffers(): void {
    for (const url of this.voiceBuffers.keys()) {
      if (!this.retainVoiceUrl(url)) this.voiceBuffers.delete(url);
    }
  }

  private loadVoiceBuffer(url: string): Promise<AudioBuffer | null> {
    const ctx = this.ctx;
    if (!ctx || typeof fetch !== 'function' || typeof ctx.decodeAudioData !== 'function') {
      return Promise.resolve(null);
    }
    const cached = this.voiceBuffers.get(url);
    if (cached) return Promise.resolve(cached);
    const inflight = this.voiceLoads.get(url);
    if (inflight) return inflight;
    // Pass null cache to loadBuffer so late responses after advancing or stopping are not retained.
    const promise = this.loadBuffer(ctx, url, null, url).then(decoded => {
      if (decoded && this.ctx === ctx && this.retainVoiceUrl(url)) {
        this.voiceBuffers.set(url, decoded);
        this.pruneVoiceBuffers();
      }
      return decoded;
    }).finally(() => {
      if (this.voiceLoads.get(url) === promise) this.voiceLoads.delete(url);
    });
    this.voiceLoads.set(url, promise);
    return promise;
  }

  preloadVoiceover(url: string): void {
    this.preloadedVoiceUrl = url;
    this.pruneVoiceBuffers();
    if (this.shouldUseWebAudioVoiceover()) {
      this.preloadedVoiceEl = null;
      void this.loadVoiceBuffer(url);
      return;
    }
    if (typeof Audio === 'undefined' || this.preloadedVoiceEl?.getAttribute('src') === url) return;
    const el = new Audio();
    el.preload = 'auto';
    el.src = url;
    this.preloadedVoiceEl = el;
  }

  playVoiceover(url: string, callbacks: VoiceoverCallbacks = {}): void {
    this.clearActiveVoiceover();
    this.voiceRequest = { url, callbacks };
    this.preloadedVoiceUrl = null;
    this.pruneVoiceBuffers();
    const gen = this.voiceGen;
    // Use the already-unlocked WebAudio context so post-flight narration (e.g. Piave return)
    // is not blocked by iOS/Safari's per-element HTMLAudioElement gesture policy.
    if (this.shouldUseWebAudioVoiceover()) {
      this.playVoiceoverWebAudio(url, callbacks, gen);
      return;
    }
    this.playVoiceoverElement(url, callbacks, gen);
  }

  private blockVoiceover(gen: number, callbacks: VoiceoverCallbacks): void {
    if (gen !== this.voiceGen || this.voiceBlocked || !this.voiceRequest) return;
    this.voiceBlocked = true;
    this.voicePlaying = false;
    clearTimeout(this.voiceTimeout);
    this.stopWebAudioSource();
    this.voiceBuffer = null;
    try {
      this.voiceEl?.pause();
    } catch {
      // ignore
    }
    callbacks.onBlocked?.();
  }

  private armVoiceoverLoadTimeout(gen: number, url: string, callbacks: VoiceoverCallbacks): void {
    clearTimeout(this.voiceTimeout);
    if (this.paused) return;
    this.voiceTimeout = setTimeout(() => {
      if (gen !== this.voiceGen || this.voiceBlocked || !this.voiceRequest || this.paused || this.voiceBuffer) return;
      console.warn('Narration playback timed out', url);
      this.blockVoiceover(gen, callbacks);
    }, SPEECH_WAIT_SEC * 1000);
  }

  private playVoiceoverWebAudio(url: string, callbacks: VoiceoverCallbacks, gen: number): void {
    this.voiceMode = 'webaudio';
    this.preloadedVoiceEl = null;
    const startWithBuffer = (buffer: AudioBuffer | null) => {
      if (gen !== this.voiceGen || this.voiceBlocked || !this.voiceRequest) return;
      clearTimeout(this.voiceTimeout);
      if (!buffer) {
        this.playVoiceoverElement(url, callbacks, gen);
        return;
      }
      this.voiceBuffer = { buffer, offsetSec: 0, startedAt: 0, source: null, gain: null };
      let attempt = 0;
      const startAtOffset = (current: number) => {
        if (gen !== this.voiceGen || this.voiceBlocked || !this.voiceRequest || !this.voiceBuffer) return;
        if (this.paused || current !== attempt) return;
        const ctx = this.ctx;
        const master = this.outputs?.radio ?? this.master;
        if (!ctx || !master) {
          this.blockVoiceover(gen, callbacks);
          return;
        }
        const vb = this.voiceBuffer;
        if (vb.offsetSec >= vb.buffer.duration) {
          this.finishWebAudioVoice(gen, callbacks);
          return;
        }
        if (ctx.state !== 'running') {
          clearTimeout(this.voiceTimeout);
          this.voiceTimeout = setTimeout(() => {
            if (gen === this.voiceGen && !this.paused && current === attempt && !this.voiceBuffer?.source) {
              console.warn('Narration playback timed out', url);
              this.blockVoiceover(gen, callbacks);
            }
          }, SPEECH_WAIT_SEC * 1000);
          void ctx.resume().then(() => {
            if (gen !== this.voiceGen || this.paused || this.voiceBlocked || current !== attempt) return;
            if (ctx.state === 'running') startAtOffset(current);
            else this.blockVoiceover(gen, callbacks);
          }, () => {
            if (gen === this.voiceGen && !this.paused && current === attempt) {
              this.blockVoiceover(gen, callbacks);
            }
          });
          return;
        }
        this.stopWebAudioSource();
        try {
          const src = ctx.createBufferSource();
          const gain = ctx.createGain();
          src.buffer = vb.buffer;
          gain.gain.value = VOICEOVER_GAIN / MASTER_GAIN;
          src.connect(gain);
          gain.connect(master);
          vb.source = src;
          vb.gain = gain;
          vb.startedAt = ctx.currentTime;
          src.onended = () => {
            if (gen !== this.voiceGen || this.voiceBlocked || this.voiceBuffer?.source !== src) return;
            vb.source = null;
            vb.gain = null;
            try {
              src.disconnect();
              gain.disconnect();
            } catch {
              // ignore
            }
            this.finishWebAudioVoice(gen, callbacks);
          };
          src.start(vb.startedAt, vb.offsetSec);
          this.voicePlaying = true;
          callbacks.onPlaying?.();
          clearTimeout(this.voiceTimeout);
          const checkAt = vb.startedAt;
          this.voiceTimeout = setTimeout(() => {
            if (gen !== this.voiceGen || this.voiceBlocked || !this.voiceRequest || this.paused) return;
            if (this.voiceBuffer?.source !== src) return;
            if (ctx.currentTime <= checkAt) {
              console.warn('Narration clock did not advance', url);
              this.voiceBuffers.delete(url);
              this.blockVoiceover(gen, callbacks);
            }
          }, VOICE_CLOCK_START_MS);
        } catch {
          this.voiceBuffers.delete(url);
          this.blockVoiceover(gen, callbacks);
        }
      };
      this.resumeVoice = () => {
        const current = ++attempt;
        startAtOffset(current);
      };
      if (!this.paused) this.resumeVoice();
    };
    const cached = this.voiceBuffers.get(url);
    if (cached) {
      startWithBuffer(cached);
      return;
    }
    this.armVoiceoverLoadTimeout(gen, url, callbacks);
    void this.loadVoiceBuffer(url).then(startWithBuffer);
  }

  private pauseWebAudioVoice(): void {
    const vb = this.voiceBuffer;
    if (!vb || !vb.source) return;
    const elapsed = Math.max(0, (this.ctx?.currentTime ?? vb.startedAt) - vb.startedAt);
    vb.offsetSec = Math.min(vb.buffer.duration, vb.offsetSec + elapsed);
    this.stopWebAudioSource();
  }

  private stopWebAudioSource(): void {
    const vb = this.voiceBuffer;
    if (!vb?.source) return;
    const { source, gain } = vb;
    vb.source = null;
    vb.gain = null;
    source.onended = null;
    try {
      source.stop();
    } catch {
      // ignore
    }
    try {
      source.disconnect();
      gain?.disconnect();
    } catch {
      // ignore
    }
  }

  private finishWebAudioVoice(gen: number, callbacks: VoiceoverCallbacks): void {
    if (gen !== this.voiceGen || this.voiceBlocked) return;
    clearTimeout(this.voiceTimeout);
    this.voiceBuffer = null;
    this.voiceRequest = undefined;
    this.voicePlaying = false;
    this.resumeVoice = undefined;
    this.pruneVoiceBuffers();
    callbacks.onEnded?.();
  }

  private playVoiceoverElement(url: string, callbacks: VoiceoverCallbacks, gen: number): void {
    if (gen !== this.voiceGen || this.voiceBlocked || !this.voiceRequest) return;
    this.voiceMode = 'element';
    if (typeof Audio === 'undefined') {
      this.blockVoiceover(gen, callbacks);
      return;
    }
    const preloaded = this.preloadedVoiceEl?.getAttribute('src') === url ? this.preloadedVoiceEl : null;
    if (preloaded) this.preloadedVoiceEl = null;
    const el = preloaded && !preloaded.error ? preloaded : new Audio();
    this.voiceEl = el;
    const blocked = () => this.blockVoiceover(gen, callbacks);
    let lastTime = -1;
    const watch = () => {
      if (gen !== this.voiceGen || this.voiceBlocked || !this.voiceRequest) return;
      if (this.paused || lastTime === el.currentTime) return;
      lastTime = el.currentTime;
      clearTimeout(this.voiceTimeout);
      this.voiceTimeout = setTimeout(() => {
        console.warn('Narration playback timed out', url);
        blocked();
      }, SPEECH_WAIT_SEC * 1000);
    };
    const playing = () => {
      if (gen !== this.voiceGen || this.voiceBlocked || !this.voiceRequest) return;
      this.voicePlaying = true;
      callbacks.onPlaying?.();
    };
    el.onended = () => {
      if (gen !== this.voiceGen || this.voiceBlocked) return;
      clearTimeout(this.voiceTimeout);
      this.voiceRequest = undefined;
      this.voicePlaying = false;
      this.pruneVoiceBuffers();
      callbacks.onEnded?.();
    };
    el.onerror = blocked;
    el.ontimeupdate = watch;
    el.preload = 'auto';
    el.setAttribute('playsinline', '');
    el.muted = this.muted;
    el.volume = VOICEOVER_GAIN;
    if (el !== preloaded) el.src = url;
    let attempt = 0;
    this.resumeVoice = () => {
      const current = ++attempt;
      lastTime = -1;
      watch();
      const failed = () => {
        if (!this.paused && current === attempt) blocked();
      };
      try {
        const promise = el.play();
        if (promise) void promise.then(() => {
          if (!this.paused && current === attempt) playing();
        }, failed);
        else if (el.paused) failed();
        else playing();
      } catch {
        failed();
      }
    };
    if (!this.paused) this.resumeVoice();
  }

  retryVoiceover(callbacks: { onPlaying?: () => void } = {}): void {
    if (!this.voiceBlocked || !this.voiceRequest) return;
    this.unlock();
    const { url, callbacks: previous } = this.voiceRequest;
    const onPlaying = previous.onPlaying || callbacks.onPlaying
      ? () => {
          previous.onPlaying?.();
          callbacks.onPlaying?.();
        }
      : undefined;
    const merged = { ...previous, ...callbacks, onPlaying };
    // Only retry WebAudio when the buffer is already decoded and ctx is running so a tap
    // after fetch/decode failure invokes HTMLAudioElement.play() synchronously in the gesture.
    const useWebAudio =
      this.canLoadWebAudioVoiceover() &&
      this.ctx!.state === 'running' &&
      this.voiceBuffers.has(url);
    this.clearActiveVoiceover();
    this.voiceRequest = { url, callbacks: merged };
    this.preloadedVoiceUrl = null;
    this.pruneVoiceBuffers();
    const gen = this.voiceGen;
    if (useWebAudio) {
      this.playVoiceoverWebAudio(url, merged, gen);
      return;
    }
    this.playVoiceoverElement(url, merged, gen);
  }

  private clearActiveVoiceover(): void {
    this.voiceGen += 1;
    this.resumeVoice = undefined;
    clearTimeout(this.voiceTimeout);
    this.stopWebAudioSource();
    this.voiceBuffer = null;
    this.voiceMode = null;
    this.voiceRequest = undefined;
    this.voiceBlocked = false;
    this.voicePlaying = false;
    if (this.voiceEl) {
      this.voiceEl.onended = null;
      this.voiceEl.onerror = null;
      this.voiceEl.ontimeupdate = null;
      try {
        this.voiceEl.pause();
      } catch {
        // ignore
      }
    }
  }

  stopVoiceover(keepPreloadUrl?: string): void {
    this.clearActiveVoiceover();
    if (!keepPreloadUrl || this.preloadedVoiceUrl !== keepPreloadUrl) {
      this.preloadedVoiceUrl = null;
      this.preloadedVoiceEl = null;
    }
    this.pruneVoiceBuffers();
  }

  unlock(): void {
    if (this.ctx) {
      if (!this.paused && !this.isUnlocked && this.ctx.state !== 'closed') {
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
      this.output = master;
      this.outputs = this.route?.(ctx, master);
      this.master = this.outputs?.other ?? master;
      this.effectsGain = ctx.createGain();
      this.effectsGain.connect(this.master);
      this.whiteNoiseBuffer = this.buildWhiteNoiseBuffer(ctx);
      this.pinkNoiseBuffer = this.buildPinkNoiseBuffer(ctx);
      this.engine = this.buildEngine(ctx, this.outputs?.engine ?? master);
      ctx.addEventListener('statechange', () => this.startMemoryWake(MEMORY_RESUME_FADE_SEC));
      if (this.memoryPlayback) void this.prepareMemoryWake();
      this.applyEngine(0.05);
      if (this.listener) this.applyListener(this.listener);
      this.applySpatial(0.05);
      this.loadSamples(ctx);
      if (this.paused) void ctx.suspend().catch(() => undefined);
      else if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    } catch {
      this.ctx = null;
      this.master = null;
      this.effectsGain = null;
    }
  }

  private loadSamples(ctx: AudioContext): void {
    if (this.samplesLoadStarted || typeof fetch !== 'function') return;
    this.samplesLoadStarted = true;
    void this.loadRadioBuffer(RUNWAY_AUDIO, RUNWAY_AUDIO);
    for (const id of Object.keys(SPRINT2_RADIO_MANIFEST)) void this.loadRadioBuffer(id);
    for (const id of ['piave_rumo', 'piave_caca', 'form_up', 'target_run', 'attack', 'first_hit', 'fighter_down', 'egress', 'return_to_base', 'out_of_bounds']) {
      void this.loadRadioBuffer(id);
    }
    for (const { audio: { url } } of Object.values(SEGUNDA_RADIO)) void this.loadRadioBuffer(url, url);
    this.preloadMemoryVoices();
    void this.loadPropSample(ctx);
    for (const key of Object.keys(SFX_AUDIO_MANIFEST) as SfxKey[]) {
      void this.loadBuffer(ctx, resolveAudioUrl(SFX_AUDIO_MANIFEST[key]), this.sfxBuffers, key).then(
        (buffer) => {
          if (buffer && key === 'bf109Engine') this.attachFighterEngine(ctx, buffer);
        },
      );
    }
    for (const [id, path] of Object.entries(RADIO_AUDIO_MANIFEST)) {
      void this.loadRadioBuffer(id, path);
    }
    for (const key of Object.keys(SPRINT2_SFX_MANIFEST) as Sprint2SfxKey[]) {
      void this.loadBuffer(ctx, resolveAudioUrl(SPRINT2_SFX_MANIFEST[key]), this.sprint2SfxBuffers, key);
    }
    for (const [id, path] of Object.entries(SPRINT2_RADIO_MANIFEST)) {
      void this.loadRadioBuffer(id, path);
    }
  }

  private async loadBuffer<K>(
    ctx: AudioContext,
    url: string,
    cache: Map<K, AudioBuffer> | null,
    key: K,
    options?: RequestInit,
  ): Promise<AudioBuffer | null> {
    const cached = cache?.get(key);
    if (cached) return cached;
    try {
      const res = await fetch(url, options);
      if (!res.ok) return null;
      const bytes = await res.arrayBuffer();
      if (this.ctx !== ctx) return null;
      const decoded = await ctx.decodeAudioData(bytes);
      if (this.ctx !== ctx) return null;
      cache?.set(key, decoded);
      return decoded;
    } catch {
      return null;
    }
  }

  private loadRadioBuffer(id: string, path?: string): Promise<AudioBuffer | null> {
    const ctx = this.ctx;
    const url = path ?? RADIO_AUDIO_MANIFEST[id] ?? SPRINT2_RADIO_MANIFEST[id as keyof typeof SPRINT2_RADIO_MANIFEST];
    if (!ctx || !url) return Promise.resolve(null);
    const cached = this.radioBuffers.get(id);
    if (cached) return Promise.resolve(cached);
    const inflight = this.radioLoads.get(id);
    if (inflight) return inflight;
    const options: RequestInit | undefined = id === RUNWAY_AUDIO ? { priority: 'high' } : undefined;
    const promise = this.loadBuffer(ctx, resolveAudioUrl(url), this.radioBuffers, id, options).finally(() => {
      if (this.radioLoads.get(id) === promise) this.radioLoads.delete(id);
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
      this.attachWingmanEngines(ctx, decoded);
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
    const memoryGain = ctx.createGain();
    memoryGain.gain.value = this.memoryPlayback?.phase === 'deck' ? 0 : 1;
    const duckGain = ctx.createGain();
    duckGain.gain.value = 1;
    masterGain.connect(memoryGain);
    memoryGain.connect(duckGain);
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
      memoryGain,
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
      this.attachWingmanEngines(ctx, this.propBuffer, nodes.duckGain);
    }
    return nodes;
  }

  updateEngine(state: EngineUpdate): void {
    this.engineState = { ...state };
    this.applyEngine(0.09);
    this.tickAudio();
  }

  updateSpatialEngines(
    playerPos: Vec3,
    playerRotationDeg: Vec3,
    playerVelocity: Vec3,
    wingmen: readonly SpatialWingmanInput[],
    fighter: SpatialFighterInput | null,
    running = true,
  ): void {
    this.spatialRunning = running;
    const listener = listenerFrameFromEulerDeg(playerPos, playerRotationDeg, playerVelocity);
    this.listener = listener;
    const fighterActive = Boolean(fighter && fighter.active && fighter.alive);
    let rate = 1;
    if (fighterActive && fighter) {
      rate = fighterDopplerPlaybackRate(listener, fighter.pos, fighter.velocity, fighter.speed);
    }
    this.fighterState = {
      active: fighterActive,
      pos: fighter ? { x: fighter.pos.x, y: fighter.pos.y, z: fighter.pos.z } : { x: 0, y: 0, z: 0 },
      rate,
    };
    this.wingmanState.clear();
    for (const w of wingmen) {
      this.wingmanState.set(w.id, {
        active: w.active,
        pos: { x: w.pos.x, y: w.pos.y, z: w.pos.z },
      });
    }
    this.applyListener(listener);
    this.applySpatial();
  }

  private attachFighterEngine(ctx: AudioContext, buffer: AudioBuffer): void {
    if (this.ctx !== ctx || this.fighterAudio) return;
    const master = this.master;
    if (!master || typeof ctx.createPanner !== 'function') return;
    try {
      const panner = ctx.createPanner();
      try {
        panner.panningModel = 'HRTF';
      } catch {
        panner.panningModel = 'equalpower';
      }
      panner.distanceModel = 'inverse';
      panner.refDistance = FIGHTER_PANNER_REF_DISTANCE;
      panner.maxDistance = FIGHTER_PANNER_MAX_DISTANCE;
      panner.rolloffFactor = FIGHTER_PANNER_ROLLOFF;
      if (panner.positionX) {
        panner.positionX.value = 0;
        panner.positionY.value = 0;
        panner.positionZ.value = 0;
      } else if (typeof panner.setPosition === 'function') {
        panner.setPosition(0, 0, 0);
      }
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.playbackRate.value = this.fighterState.rate;
      src.connect(panner);
      panner.connect(gain);
      gain.connect(this.engine?.duckGain ?? master);
      src.start();
      this.fighterAudio = { source: src, panner, gain };
      this.applySpatial(0.02);
    } catch {
      // ignore
    }
  }

  private attachWingmanEngines(ctx: AudioContext, buffer: AudioBuffer, bus?: AudioNode): void {
    if (this.ctx !== ctx) return;
    const output = bus ?? this.engine?.duckGain ?? this.master;
    if (!output) return;
    const ids = ['wing2', 'wing3', 'wing4'];
    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i]!;
      if (this.wingmanAudio.has(id)) continue;
      try {
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.loop = true;
        src.playbackRate.value = WINGMAN_BASE_RATES[i] ?? 1;
        const gain = ctx.createGain();
        gain.gain.value = 0;
        let panner: StereoPannerNode | null = null;
        if (typeof ctx.createStereoPanner === 'function') {
          panner = ctx.createStereoPanner();
          panner.pan.value = 0;
          src.connect(panner);
          panner.connect(gain);
        } else {
          src.connect(gain);
        }
        gain.connect(output);
        src.start();
        this.wingmanAudio.set(id, { source: src, panner, gain, slotIndex: i });
      } catch {
        // ignore
      }
    }
    this.applySpatial(0.02);
  }

  private applyListener(listener: ListenerFrame): void {
    const ctx = this.ctx;
    if (!ctx) return;
    try {
      const l = ctx.listener;
      const t = ctx.currentTime;
      if (l.positionX) {
        l.positionX.setTargetAtTime(listener.pos.x, t, 0.02);
        l.positionY.setTargetAtTime(listener.pos.y, t, 0.02);
        l.positionZ.setTargetAtTime(listener.pos.z, t, 0.02);
        l.forwardX.setTargetAtTime(listener.forward.x, t, 0.02);
        l.forwardY.setTargetAtTime(listener.forward.y, t, 0.02);
        l.forwardZ.setTargetAtTime(listener.forward.z, t, 0.02);
        l.upX.setTargetAtTime(listener.up.x, t, 0.02);
        l.upY.setTargetAtTime(listener.up.y, t, 0.02);
        l.upZ.setTargetAtTime(listener.up.z, t, 0.02);
      } else if (typeof l.setPosition === 'function' && typeof l.setOrientation === 'function') {
        l.setPosition(listener.pos.x, listener.pos.y, listener.pos.z);
        l.setOrientation(
          listener.forward.x,
          listener.forward.y,
          listener.forward.z,
          listener.up.x,
          listener.up.y,
          listener.up.z,
        );
      }
    } catch {
      // ignore
    }
  }

  private setPannerPosition(panner: PannerNode, pos: Vec3, t: number): void {
    try {
      if (panner.positionX) {
        panner.positionX.setTargetAtTime(pos.x, t, 0.03);
        panner.positionY.setTargetAtTime(pos.y, t, 0.03);
        panner.positionZ.setTargetAtTime(pos.z, t, 0.03);
      } else if (typeof panner.setPosition === 'function') {
        panner.setPosition(pos.x, pos.y, pos.z);
      }
    } catch {
      // ignore
    }
  }

  private applySpatial(smooth = SPATIAL_SMOOTH_SEC): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const active = this.spatialRunning && !this.paused;
    const fighter = this.fighterAudio;
    if (fighter) {
      try {
        const target = active && this.fighterState.active ? 1 : 0;
        fighter.gain.gain.setTargetAtTime(target, t, target > 0 ? 0.08 : 0.2);
        fighter.source.playbackRate.setTargetAtTime(this.fighterState.rate, t, 0.08);
        this.setPannerPosition(fighter.panner, this.fighterState.pos, t);
      } catch {
        // ignore
      }
    }
    for (const [id, nodes] of this.wingmanAudio) {
      const state = this.wingmanState.get(id);
      const on = active && Boolean(state?.active);
      let gain = 0;
      let pan = 0;
      if (on && state && this.listener) {
        const dist = distanceBetween(this.listener.pos, state.pos);
        gain = wingmanPropGain(dist, nodes.slotIndex);
        pan = stereoPan(this.listener, state.pos);
      }
      try {
        nodes.gain.gain.setTargetAtTime(gain, t, on ? smooth : 0.2);
        if (nodes.panner) nodes.panner.pan.setTargetAtTime(pan, t, 0.06);
      } catch {
        // ignore
      }
    }
  }

  private panFor(pos: Vec3): number {
    return this.listener ? stereoPan(this.listener, pos) : 0;
  }

  private tickAudio(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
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
    if (s.diaryProp !== undefined) {
      e.propSource?.playbackRate.setTargetAtTime(61171 / 48000, t, 0.02);
      e.propFilter.frequency.setTargetAtTime(1310, t, 0.02);
      e.propGain.gain.setTargetAtTime(0.10176 / MASTER_GAIN, t, 0.02);
      for (const layer of [e.radialGain, e.windGain, e.chargerGain]) layer.gain.setTargetAtTime(0, t, 0.02);
      e.masterGain.gain.setTargetAtTime(s.diaryProp, t, 0.02);
      return;
    }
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
    const propCutoff = this.blastMuffle ? 480 : 260 + throttle * 820 + speedNorm * 460;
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

    const baseLevel = active ? 0.28 + throttle * 0.2 + speedNorm * 0.1 : 0;
    const masterLevel = this.blastMuffle ? baseLevel * 0.45 : baseLevel;
    e.masterGain.gain.setTargetAtTime(masterLevel, t, this.blastMuffle && !s.running ? 0.22 : smooth);
  }

  handleEvents(events: readonly SimEvent[]): void {
    if (!this.ctx || !this.master || this.paused) return;
    for (const event of events) {
      switch (event.type) {
        case 'sfx':
          this.playSfx(event.key);
          break;
        case 'volley':
          this.playVolley();
          break;
        case 'enemy_fire':
          this.playEnemyCannon(event.pos, event.distance ?? 0);
          break;
        case 'segunda_flak_fire':
          this.getSegundaEffects()?.playShot(event.source, event.pos, event.distance, this.listener);
          break;
        case 'bomb_drop':
          this.playBombWhistle();
          break;
        case 'explosion': {
          const distance = event.distance ?? 0;
          const pan = event.pos ? this.panFor(event.pos) : 0;
          if (event.kind === 'bomb' || event.kind === 'pillar') this.stopBombWhistle(0.14);
          if (event.kind === 'flak') {
            if (!this.playFlakSample(distance, pan)) this.playFlakBurst(0.62, pan);
          } else if (event.kind === 'flak_hit') {
            if (!this.playExplosionSample(event.kind, distance, pan)) this.playFlakBurst(0.88, pan);
          } else if (!this.playExplosionSample(event.kind, distance, pan)) {
            this.playExplosion(event.kind === 'truck' ? 0.72 : 1.05, pan);
          }
          break;
        }
        case 'player_crash':
          this.stopBombWhistle(0.1);
          if (!this.playExplosionSample('player', 0)) this.playExplosion(1.25);
          break;
        case 'mission_complete':
          this.stopBombWhistle(0.15);
          if (event.chapter !== 'segunda' && event.chapter !== 'piave') this.playFanfare();
          break;
        case 'game_over':
          this.stopBombWhistle(0.1);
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

  updateSegundaTrain(id: SegundaTrainId, sample: SegundaTrainAudioSample): void {
    if (this.paused || !this.listener) return;
    this.getSegundaEffects()?.updateTrain(id, sample, this.listener);
  }

  clearSegundaEffects(resetWeapons = false): void {
    this.segundaEffects?.clear();
    if (resetWeapons) this.resetWeaponEffects();
  }

  private resetWeaponEffects(): void {
    this.releaseGunBurst(0);
    this.lastVolleyAt = -1;
    this.consecutiveVolleys = 0;
    if (!this.ctx || !this.master) return;
    this.effectsGain?.disconnect();
    this.effectsGain = this.ctx.createGain();
    this.effectsGain.connect(this.master);
  }

  private getSegundaEffects(): SegundaEffects | null {
    if (!this.ctx || !this.master) return null;
    this.segundaEffects ??= new SegundaEffects(this.ctx, this.outputs?.ambience ?? this.engine?.duckGain ?? this.master, this.master);
    return this.segundaEffects;
  }

  private nextRandom(min: number, max: number): number {
    this.rngState = (this.rngState * 1664525 + 1013904223) >>> 0;
    return min + (this.rngState / 0xffffffff) * (max - min);
  }

  private memorySpeechAudible(): boolean {
    return !!this.memoryVoice?.source && !this.paused && !this.muted && !this.memoryPlayback?.paused;
  }

  private syncSpeechDuck(): void {
    this.syncRadioDuck();
    this.applyDuck(this.memoryWake?.duck.gain,
      this.wakeDue && this.memorySpeechAudible() ? RADIO_DUCK_FACTOR : 1);
  }

  private syncRadioDuck(): void {
    const radioAudible = this.radioSource && !this.paused && !this.muted;
    const memoryAudible = this.memoryPlayback?.phase !== 'deck' && this.memorySpeechAudible();
    const engineFactor = radioAudible && this.radioCue?.id === 'suf_rings' ? SPEECH_DUCK_FACTOR : RADIO_DUCK_FACTOR;
    if (this.outputs) this.applyDuck(this.outputs.ambience.gain, radioAudible || memoryAudible ? engineFactor : 1);
    this.applyDuck(this.engine?.duckGain.gain, radioAudible || memoryAudible ? engineFactor : 1);
    this.applyDuck(this.effectsGain?.gain, radioAudible ? SPEECH_DUCK_FACTOR : 1, EFFECTS_ATTACK_SEC);
  }

  private applyDuck(duck: AudioParam | undefined, factor: number, attackSec = DUCK_ATTACK_SEC): void {
    const ctx = this.ctx;
    if (!ctx || !duck) return;
    try {
      const t = ctx.currentTime;
      const current = duck.value;
      const ramp = factor < current ? attackSec : DUCK_RELEASE_SEC;
      duck.cancelScheduledValues(t);
      duck.setValueAtTime(current, t);
      duck.linearRampToValueAtTime(factor, t + ramp);
    } catch {
      // ignore
    }
  }

  private startRadioSource(buffer: AudioBuffer, offsetSec: number, endSec?: number): void {
    const ctx = this.ctx;
    const master = this.outputs?.radio ?? this.master;
    const end = Math.min(endSec ?? buffer.duration, buffer.duration);
    if (!ctx || !master || offsetSec >= end) return;
    try {
      const t0 = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = 1;
      src.connect(gain);
      gain.connect(master);
      src.onended = () => {
        if (this.radioSource?.src !== src) return;
        this.radioSource = null;
        this.syncRadioDuck();
      };
      if (endSec === undefined) {
        src.start(t0, Math.max(0, Math.min(offsetSec, Math.max(0, buffer.duration - 0.05))));
      } else {
        src.start(t0, offsetSec, end - offsetSec);
      }
      this.radioSource = { src, gain, endsAt: t0 + end - offsetSec, lastTime: t0, stalledSec: 0 };
      this.syncRadioDuck();
    } catch {
      // ignore
    }
  }

  private stopRadioSource(fadeSec: number): void {
    const ctx = this.ctx;
    const current = this.radioSource;
    if (!current) return;
    this.radioSource = null;
    this.syncRadioDuck();
    try {
      current.src.onended = null;
      if (ctx && fadeSec > 0) {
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
    pan = 0,
  ): void {
    const ctx = this.ctx;
    const master = this.effectsGain ?? this.master;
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
      if (pan !== 0 && typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        panner.pan.value = Math.max(-1, Math.min(1, pan));
        node.connect(panner);
        node = panner;
      }
      node.connect(gain);
      gain.connect(master);
      src.start(t0);
    } catch {
      // ignore
    }
  }

  private playExplosionSample(kind: ExplosionKind, distance: number, pan = 0): boolean {
    const heavy = kind === 'bomb' || kind === 'pillar' || kind === 'player';
    const buffer = this.sfxBuffers.get(heavy ? 'explosionHeavy' : 'explosionMedium');
    if (!buffer) return false;
    const attenuation = distance > 0 ? Math.max(heavy ? 0.5 : 0.55, 1 - distance / 5200) : 1;
    const gain = (heavy ? this.nextRandom(0.65, 0.78) : this.nextRandom(0.52, 0.64)) * attenuation;
    const rate = heavy ? this.nextRandom(0.92, 1.04) : this.nextRandom(0.94, 1.08);
    this.playSampleBuffer(buffer, gain, rate, null, pan);
    return true;
  }

  private playFlakSample(distance: number, pan = 0): boolean {
    const buffer = this.sfxBuffers.get('flakBurst');
    if (!buffer) return false;
    const proximity = distance > 0 ? Math.max(0, Math.min(1, 1 - distance / 1400)) : 1;
    const gain = this.nextRandom(0.38, 0.44) + proximity * this.nextRandom(0.07, 0.12);
    const rate = this.nextRandom(0.9, 1.1);
    const lowpassHz = 3200 + proximity * 2600;
    this.playSampleBuffer(buffer, gain, rate, lowpassHz, pan);
    return true;
  }

  private playEnemyCannon(pos: Vec3, fallbackDistance = 0): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const distance = this.listener ? distanceBetween(this.listener.pos, pos) : fallbackDistance;
    const pan = this.panFor(pos);
    const gain = enemyCannonGain(distance) * this.nextRandom(0.94, 1.04);
    const rate = this.nextRandom(0.94, 1.05);
    const buffer = this.sfxBuffers.get('enemyCannon');
    if (!buffer) {
      this.playEnemyCannonSynth(gain, pan);
      return;
    }
    this.playSampleBuffer(buffer, gain, rate, null, pan);
  }

  private playEnemyCannonSynth(gainScale: number, pan: number): void {
    const g = Math.max(0.2, Math.min(1, gainScale));
    this.playTone('triangle', 150, 54, 0.12, 0.46 * g, 0, 0.004, pan);
    this.playNoiseBurst(0, 0.09, 'bandpass', 520, 180, 0.58 * g, 0.9, false, pan);
    this.playTone('triangle', 132, 48, 0.1, 0.3 * g, 0.045, 0.004, pan);
  }

  private startGunBurst(buffer: AudioBuffer, overlapSec: number): void {
    const ctx = this.ctx;
    const master = this.effectsGain ?? this.master;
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
    const ctx = this.ctx;
    const master = this.master;
    const buffer = ctx && master ? this.sfxBuffers.get('bombWhistle') : undefined;
    if (!ctx || !master || !buffer) {
      this.playTone('sine', 1280, 380, 2.8, 0.09, 0, 0.35);
      return;
    }
    this.stopBombWhistle(0.02);
    try {
      const t0 = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = this.nextRandom(BOMB_WHISTLE_RATE_MIN, BOMB_WHISTLE_RATE_MAX);
      const gain = ctx.createGain();
      gain.gain.value = BOMB_WHISTLE_GAIN;
      src.connect(gain);
      gain.connect(master);
      src.onended = () => {
        if (this.bombWhistle?.src === src) this.bombWhistle = null;
      };
      src.start(t0);
      this.bombWhistle = { src, gain };
    } catch {
      // ignore
    }
  }

  private stopBombWhistle(fadeSec: number): void {
    const ctx = this.ctx;
    const whistle = this.bombWhistle;
    if (!whistle) return;
    this.bombWhistle = null;
    try {
      whistle.src.onended = null;
      if (ctx) {
        const t = ctx.currentTime;
        whistle.gain.gain.cancelScheduledValues(t);
        whistle.gain.gain.setValueAtTime(Math.max(0.0002, whistle.gain.gain.value), t);
        whistle.gain.gain.linearRampToValueAtTime(0.0001, t + fadeSec);
        whistle.src.stop(t + fadeSec + 0.01);
      } else {
        whistle.src.stop();
      }
    } catch {
      // ignore
    }
  }

  private connectToMaster(node: AudioNode, pan = 0): void {
    const ctx = this.ctx;
    const master = this.effectsGain ?? this.master;
    if (!ctx || !master) return;
    if (pan !== 0 && typeof ctx.createStereoPanner === 'function') {
      try {
        const panner = ctx.createStereoPanner();
        panner.pan.value = Math.max(-1, Math.min(1, pan));
        node.connect(panner);
        panner.connect(master);
        return;
      } catch {
        // fall through to mono
      }
    }
    node.connect(master);
  }

  // Deep shockwave boom + warm rolling pink-noise fireball roar + sharp blast crackle.
  private playExplosion(intensity: number, pan = 0): void {
    const g = Math.min(1.2, 0.82 * intensity);
    this.playTone('sine', 62, 24, 0.72, 0.72 * intensity, 0, 0.008, pan);
    this.playTone('triangle', 110, 36, 0.34, 0.36 * intensity, 0, 0.006, pan);
    this.playNoiseBurst(0, 1.05, 'lowpass', 640, 85, g, 0.75, true, pan);
    this.playNoiseBurst(0, 0.16, 'bandpass', 1650, 380, 0.52 * intensity, 0.9, false, pan);
    this.playNoiseBurst(0.08, 0.42, 'bandpass', 920, 220, 0.34 * intensity, 1.0, true, pan);
  }

  // Crisp 88mm Flak sky-burst: hollow thump + sharp air-burst crack.
  private playFlakBurst(intensity = 0.62, pan = 0): void {
    this.playTone('sine', 76, 30, 0.34, 0.42 * intensity, 0, 0.006, pan);
    this.playNoiseBurst(0, 0.14, 'bandpass', 1050, 280, 0.55 * intensity, 0.95, false, pan);
    this.playNoiseBurst(0.02, 0.44, 'lowpass', 420, 95, 0.64 * intensity, 0.8, true, pan);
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
    pan = 0,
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
      this.connectToMaster(gain, pan);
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
    pan = 0,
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
      this.connectToMaster(gain, pan);
      src.start(t0);
      src.stop(t0 + duration + 0.03);
    } catch {
      // ignore
    }
  }

  dispose(): void {
    this.stopVoiceover();
    this.voiceEl = null;
    this.preloadedVoiceEl = null;
    this.syncRadio(null);
    this.gunBurst = null;
    this.clearSegundaEffects();
    this.segundaEffects = null;
    try {
      this.stopBombWhistle(0.01);
      this.fighterAudio?.source.stop();
      for (const nodes of this.wingmanAudio.values()) nodes.source.stop();
      this.engine?.propSource?.stop();
      this.engine?.windSource?.stop();
      this.ctx?.close();
    } catch {
      // ignore
    }
    this.ctx = null;
    this.master = null;
    this.output = this.outputs = undefined;
    this.effectsGain = null;
    this.engine = null;
    this.fighterAudio = null;
    this.wingmanAudio.clear();
    this.wingmanState.clear();
    this.listener = null;
    this.spatialRunning = false;
    this.bombWhistle = null;
    this.propBuffer = null;
    this.propLoadStarted = false;
    this.samplesLoadStarted = false;
    this.sfxBuffers.clear();
    this.sprint2SfxBuffers.clear();
    this.blastMuffle = false;
    this.radioBuffers.clear();
    this.radioLoads.clear();
    this.voiceBuffers.clear();
    this.voiceLoads.clear();
    this.lastVolleyAt = -1;
    this.consecutiveVolleys = 0;
  }
}
