import type { SegundaDefenseId } from '../combat/segundaDefense.ts';
import { SEGUNDA_TRAIN, type SegundaTrainId } from '../combat/segundaTrain.ts';
import type { Vec3 } from '../core/state.ts';
import { distanceBetween, inverseDistanceGain, stereoPan, type ListenerFrame } from './spatial.ts';

export interface SegundaTrainAudioSample {
  pos: Vec3;
  speed: number;
  powered: boolean;
  braking: boolean;
}

interface TrainLayer {
  source: AudioBufferSourceNode;
  gain: AudioParam;
}

interface TrainVoice {
  rail: TrainLayer;
  steam: TrainLayer;
  brake: TrainLayer;
  pan: AudioParam | undefined;
}

const TAU = 2 * Math.PI;
const SMOOTH_SEC = 0.035;

function synthesize(ctx: AudioContext, seconds: number, sample: (time: number, noise: number) => number): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.round(ctx.sampleRate * seconds), ctx.sampleRate);
  const channel = buffer.getChannelData(0);
  let seed = 0xd3c;
  for (let i = 0; i < channel.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    channel[i] = sample(i / ctx.sampleRate, seed / 0x80000000 - 1);
  }
  return buffer;
}

export class SegundaEffects {
  private readonly trains = new Map<SegundaTrainId, TrainVoice>();
  private readonly sources = new Map<AudioBufferSourceNode, AudioParam>();
  private rail: AudioBuffer | undefined;
  private steam: AudioBuffer | undefined;
  private brake: AudioBuffer | undefined;
  private shot: AudioBuffer | undefined;

  constructor(private readonly ctx: AudioContext, private readonly ambience: AudioNode, private readonly master: AudioNode) {}

  updateTrain(id: SegundaTrainId, sample: SegundaTrainAudioSample, listener: ListenerFrame): void {
    const { ctx } = this;
    const distance = distanceBetween(listener.pos, sample.pos);
    const proximity = inverseDistanceGain(distance, 95, 1.15, 620);
    const speed = Math.min(1, Math.max(0, sample.speed / SEGUNDA_TRAIN.cruiseSpeed));
    const time = ctx.currentTime;
    let voice = this.trains.get(id);
    if (speed === 0 || proximity === 0) {
      if (!voice) return;
      this.trains.delete(id);
      for (const layer of [voice.rail, voice.steam, voice.brake]) {
        layer.gain.setTargetAtTime(0, time, SMOOTH_SEC);
        layer.source.stop(time + 4 * SMOOTH_SEC);
      }
      return;
    }
    if (!voice) {
      voice = this.startTrain();
      this.trains.set(id, voice);
    }
    voice.pan?.setTargetAtTime(stereoPan(listener, sample.pos), time, SMOOTH_SEC);
    const rate = 0.3 + 0.7 * speed;
    voice.rail.source.playbackRate.setTargetAtTime(rate, time, SMOOTH_SEC);
    voice.steam.source.playbackRate.setTargetAtTime(rate, time, SMOOTH_SEC);
    voice.rail.gain.setTargetAtTime(0.32 * proximity * speed, time, SMOOTH_SEC);
    voice.steam.gain.setTargetAtTime(sample.powered ? 0.39 * proximity * speed : 0, time, SMOOTH_SEC);
    voice.brake.gain.setTargetAtTime(sample.braking ? 0.32 * proximity * Math.sqrt(speed) : 0, time, SMOOTH_SEC);
  }

  playShot(source: SegundaDefenseId, pos: Vec3, distance: number, listener: ListenerFrame | null): void {
    const proximity = inverseDistanceGain(distance, 165, 1, 1000);
    if (proximity === 0) return;
    this.shot ??= synthesize(this.ctx, 0.13, (t, noise) =>
      Math.min(1, t / 0.0015) * (0.65 * noise * Math.exp(-t * 76) +
        0.34 * Math.sin(TAU * (185 * t - 420 * t * t)) * Math.exp(-t * 31)));

    const panner = this.createPanner(this.master);
    if (panner && listener) panner.pan.value = stereoPan(listener, pos);
    this.startLayer(this.shot, panner ?? this.master, false, 0.87 * proximity,
      source === 'wagon' ? 1.08 : 0.94, panner);
  }

  clear(): void {
    this.trains.clear();
    const now = this.ctx.currentTime;
    for (const [source, gain] of this.sources) {
      gain.setTargetAtTime(0, now, SMOOTH_SEC);
      source.stop(now + 4 * SMOOTH_SEC);
    }
    this.sources.clear();
  }

  private startTrain(): TrainVoice {
    this.rail ??= synthesize(this.ctx, 1, (t, noise) => {
      const clack = Math.exp(-((t * 4) % 1) * 23);
      return 0.22 * Math.sin(TAU * 71 * t) + clack * (0.42 * Math.sin(TAU * 310 * t) + 0.36 * noise);
    });
    this.steam ??= synthesize(this.ctx, 1, (t, noise) =>
      0.64 * noise * (0.5 + 0.5 * Math.sin(TAU * 3 * t)) ** 3);
    this.brake ??= synthesize(this.ctx, 1, (t, noise) =>
      (0.19 * Math.sin(TAU * 580 * t) + 0.4 * noise) * (0.7 + 0.3 * Math.sin(TAU * 7 * t)));

    const panner = this.createPanner(this.ambience);
    const output = panner ?? this.ambience;
    return {
      rail: this.startLayer(this.rail, output, true),
      steam: this.startLayer(this.steam, output, true),
      brake: this.startLayer(this.brake, output, true, 0, 1, panner),
      pan: panner?.pan,
    };
  }

  private createPanner(destination: AudioNode): StereoPannerNode | undefined {
    if (typeof this.ctx.createStereoPanner !== 'function') return;
    const node = this.ctx.createStereoPanner();
    node.connect(destination);
    return node;
  }

  private startLayer(
    buffer: AudioBuffer, output: AudioNode, loop: boolean, level = 0, rate = 1, panner?: StereoPannerNode,
  ): TrainLayer {
    const source = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    source.buffer = buffer;
    source.loop = loop;
    source.playbackRate.value = rate;
    gain.gain.value = level;
    source.connect(gain);
    gain.connect(output);
    this.sources.set(source, gain.gain);
    source.onended = () => {
      this.sources.delete(source);
      source.disconnect();
      gain.disconnect();
      panner?.disconnect();
    };
    source.start();
    return { source, gain: gain.gain };
  }
}
