import { PROLOGUE_CONFIG } from '../mission/prologueConfig.ts';

export interface CanopyOilCameraShake {
  readonly pitchDeg: number;
  readonly rollDeg: number;
  readonly yawDeg: number;
}

export interface CanopyOilVfxSnapshot {
  readonly active: boolean;
  readonly complete: boolean;
  readonly elapsedSec: number;
  readonly flashOpacity: number;
  readonly oilOpacity: number;
  readonly oilScale: number;
  readonly oilDripPx: number;
  readonly sootOpacity: number;
  readonly blackoutOpacity: number;
  readonly hudOpacity: number;
  readonly fovBoostDeg: number;
}

export const CANOPY_OIL_DURATION_SEC = PROLOGUE_CONFIG.blastDurationSec;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export class CanopyOilVfx {
  private active = false;
  private elapsedSec = 0;
  private rootEl: HTMLDivElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private frame?: HTMLImageElement;
  private memory?: HTMLImageElement;
  private reduced = false;
  private smoke?: HTMLCanvasElement;
  private flame?: HTMLCanvasElement;

  constructor(parent?: HTMLElement | null) {
    if (parent) this.mount(parent);
  }

  mount(parent: HTMLElement): void {
    if (this.rootEl) return;
    const root = document.createElement('div');
    root.className = 'canopy-oil-overlay';
    root.setAttribute('aria-hidden', 'true');
    root.style.cssText = 'position:fixed;inset:0;pointer-events:none;overflow:hidden;z-index:45;display:none';
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    canvas.style.cssText = 'width:100%;height:100%;object-fit:cover';
    root.append(canvas);
    parent.append(root);
    this.rootEl = root;
    if (typeof CanvasRenderingContext2D === 'undefined') return;
    this.ctx = canvas.getContext('2d');
    this.smoke = plumeSprite(false);
    this.flame = plumeSprite(true);
    this.frame = new Image();
    this.frame.src = import.meta.env.BASE_URL + 'assets/wave25-sky/cockpit-frame.webp';
  }

  trigger(): void {
    if (this.ctx && !this.memory) {
      this.memory = new Image();
      this.memory.src = import.meta.env.BASE_URL + 'briefing/suzzara/ramos-v6/blind.jpg';
    }
    this.active = true;
    this.reduced = !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (this.rootEl) this.rootEl.style.display = 'block';
    if (this.ctx) this.ctx.canvas.style.transform = this.reduced ? '' : 'scale(1.06) translateX(1.5%)';
    this.seek(0);
  }

  update(dtSec: number): void {
    if (Number.isFinite(dtSec) && dtSec > 0) this.seek(this.elapsedSec + dtSec);
  }

  seek(seconds: number): void {
    if (!this.active) return;
    this.elapsedSec = Math.min(CANOPY_OIL_DURATION_SEC, seconds);
    const g = this.ctx;
    if (!g || !this.smoke || !this.flame) return;
    const t = this.elapsedSec;
    g.clearRect(0, 0, 1280, 720);
    if (!this.reduced) {
      drawBlast(g, t, this.smoke, this.flame);
      drawOil(g, t - PROLOGUE_CONFIG.oilCanopyHitDelaySec);
      if (this.frame?.naturalWidth) g.drawImage(this.frame, 0, 0);
      g.fillStyle = '#fff1be';
      g.globalAlpha = clamp01((0.2 - t) / 0.14);
      g.fillRect(0, 0, 1280, 720);
    } else {
      g.fillStyle = '#211916';
      g.fillRect(0, 0, 1280, 720);
    }
    if (this.memory?.naturalWidth) {
      const mix = this.reduced ? clamp01(t / 0.18) : clamp01((t - CANOPY_OIL_DURATION_SEC + 0.6) / 0.5);
      g.globalAlpha = mix * mix * (3 - 2 * mix);
      g.drawImage(this.memory, 0, 0);
    }
    g.globalAlpha = 1;
  }

  reset(): void {
    this.active = false;
    this.elapsedSec = 0;
    if (this.rootEl) this.rootEl.style.display = 'none';
  }

  isActive(): boolean {
    return this.active;
  }

  isComplete(): boolean {
    return this.active && this.elapsedSec >= CANOPY_OIL_DURATION_SEC;
  }

  getElapsedSec(): number {
    return this.elapsedSec;
  }

  // Legacy diagnostics sample these envelopes. The pilot camera keeps its base projection.
  getFovBoost(): number {
    if (!this.active) return 0;
    const t = this.elapsedSec;
    if (t < 0.12) {
      return lerp(0, 6.0, clamp01(t / 0.12));
    }
    const decay = clamp01((t - 0.12) / 0.9);
    return 6.0 * (1 - decay) * (1 - decay);
  }

  getCameraShakeOffset(): CanopyOilCameraShake {
    if (!this.active) return { pitchDeg: 0, rollDeg: 0, yawDeg: 0 };
    const t = this.elapsedSec;
    const envelope =
      t < 0.12
        ? clamp01(t / 0.12)
        : Math.max(0, 1 - clamp01((t - 0.12) / 0.9));
    const amp = 3.8 * envelope * envelope;
    return {
      pitchDeg: Math.sin(t * 53.0) * amp * 0.85,
      rollDeg: Math.cos(t * 67.0 + 0.7) * amp,
      yawDeg: Math.sin(t * 41.0 + 1.4) * amp * 0.45,
    };
  }

  getHudOpacity(): number {
    return this.active ? 0 : 1;
  }

  getSnapshot(): CanopyOilVfxSnapshot {
    const t = this.elapsedSec;
    if (!this.active) {
      return {
        active: false,
        complete: false,
        elapsedSec: 0,
        flashOpacity: 0,
        oilOpacity: 0,
        oilScale: 0.82,
        oilDripPx: 0,
        sootOpacity: 0,
        blackoutOpacity: 0,
        hudOpacity: 1,
        fovBoostDeg: 0,
      };
    }

    // 0.00 -> 0.08 s: blinding amber flash peaks at 0.92, then decays through burnt crimson.
    let flashOpacity = 0;
    if (t < 0.08) {
      flashOpacity = lerp(0, 0.92, t / 0.08);
    } else if (t < 0.55) {
      flashOpacity = lerp(0.92, 0.55, (t - 0.08) / 0.47);
    } else {
      flashOpacity = lerp(0.55, 0, clamp01((t - 0.55) / 1.2));
    }

    // 0.12 s: canopy oil strike snaps oil splatter onto glass (scale 0.82 -> 1.04) and soot 0 -> 0.85.
    const oilStrikeT = t < 0.12 ? 0 : clamp01((t - 0.12) / 0.06);
    const oilOpacity = t < 0.12 ? 0 : lerp(0.85, 1.0, oilStrikeT);
    const oilScale = t < 0.12 ? 0.82 : lerp(0.82, 1.04, oilStrikeT);
    const sootOpacity = t < 0.12 ? 0 : lerp(0.85, 0.96, clamp01((t - 0.12) / 1.1));

    const oilDripPx = t <= 0.47 ? 0 : lerp(0, 28, clamp01((t - 0.47) / 1.38));

    // 0.55 -> 1.75 s: blast glow decays into deep charcoal blackout (0.98) for seamless flashback cut-in.
    const blackoutOpacity = t <= 0.55 ? 0 : lerp(0, 0.98, clamp01((t - 0.55) / 1.2));

    return {
      active: true,
      complete: t >= CANOPY_OIL_DURATION_SEC,
      elapsedSec: t,
      flashOpacity,
      oilOpacity,
      oilScale,
      oilDripPx,
      sootOpacity,
      blackoutOpacity,
      hudOpacity: this.getHudOpacity(),
      fovBoostDeg: this.getFovBoost(),
    };
  }

  dispose(): void {
    this.reset();
    this.rootEl?.remove();
    this.rootEl = null;
    this.ctx = null;
    this.frame = this.memory = undefined;
    this.smoke = this.flame = undefined;
  }
}

function plumeSprite(hot: boolean): HTMLCanvasElement {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 192;
  const g = sprite.getContext('2d')!;
  const rand = seededRand(hot ? 804 : 92);
  for (let i = 0; i < 520; i++) {
    const angle = rand() * Math.PI * 2;
    const distance = rand() ** 0.7 * 72;
    const x = 96 + distance * Math.cos(angle);
    const y = 96 + distance * Math.sin(angle);
    const r = (0.25 + rand()) * (1 - i / 600) * 28;
    const cloud = g.createRadialGradient(x, y, 0, x, y, r);
    const light = rand() + (y - 96) / 160;
    const color = hot
      ? light > 0.55 ? '#fff69a' : '#f9560a'
      : light > 0.68 ? '#7b4031' : '#201923';
    cloud.addColorStop(0, color + 'd0');
    cloud.addColorStop(0.65, color + '8a');
    cloud.addColorStop(1, color + '00');
    g.fillStyle = cloud;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  return sprite;
}

function drawBlast(
  g: CanvasRenderingContext2D,
  t: number,
  smoke: HTMLCanvasElement,
  flame: HTMLCanvasElement,
): void {
  const rand = seededRand(19450414);
  const bloom = 1 - Math.exp(-7 * t);
  g.save();
  g.translate(761, 371);
  const glow = g.createRadialGradient(0, 0, 0, 0, 0, 700);
  glow.addColorStop(0, '#fff3a7');
  glow.addColorStop(0.35, '#ff751ba8');
  glow.addColorStop(1, '#41172444');
  g.fillStyle = glow;
  g.fillRect(-761, -371, 1280, 720);

  g.drawImage(flame, -160, -65, 320, 320);
  for (let i = 0; i < 80; i++) {
    const age = (rand() + t * 0.53) % 1;
    const spread = (rand() - 0.5) * (245 + age * 330);
    const x = bloom * (spread - age * 128 + 38 * Math.sin(age * 8 + i));
    const y = 55 - age * 550 * bloom;
    const radius = (48 + rand() * 78) * bloom * (0.65 + age);
    if (radius < 1) continue;
    const heat = clamp01((0.39 - t * 0.09 - age) * 13);
    g.globalAlpha = Math.min(1, age * 16, (1 - age) * 6);
    g.save();
    g.translate(x, y);
    g.rotate(i + age * (i % 2 ? 2 : -2));
    if (heat < 1) g.drawImage(smoke, -radius, -radius, radius * 2, radius * 2);
    if (heat > 0) {
      g.globalAlpha *= heat;
      g.drawImage(flame, -radius, -radius, radius * 2, radius * 2);
    }
    g.restore();
  }
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'lighter';
  g.fillStyle = glow;
  g.save();
  g.scale(0.29 * bloom, 0.24 * bloom);
  g.fillRect(-700, -700, 1400, 1400);
  g.restore();
  g.globalCompositeOperation = 'source-over';

  for (let i = 0; i < 105; i++) {
    const age = t - rand() * 0.64;
    const vx = (rand() - 0.5) * 980;
    const vy = 90 - rand() * 590;
    const depth = 1 - age * (0.42 + rand() * 0.94);
    if (age <= 0 || depth < 0.08) continue;
    g.save();
    g.translate(vx * age / depth, age * (vy + 185 * age) / depth);
    g.rotate(Math.atan2(vy + 370 * age, vx));
    g.scale(1 / depth, 1 / depth);
    if (i % 6 === 0) {
      g.rotate(i + age * 11);
      g.fillStyle = '#2c1b19';
      g.fillRect(-8, -3, 16, 6);
      g.fillStyle = '#cf5826';
      g.fillRect(-8, -3, 15, 1);
    } else {
      g.fillStyle = '#ff782b99';
      g.fillRect(-13, -1, 13, 2);
      g.fillStyle = '#fff6aa';
      g.fillRect(-5, -0.8, 6, 1.6);
    }
    g.restore();
  }
  g.restore();
}

function drawOil(g: CanvasRenderingContext2D, age: number): void {
  if (age <= 0) return;
  const rand = seededRand(2503);
  const flow = 1 - Math.exp(-age * 1.65);
  const close = clamp01((age - 1.36) / 0.34);
  g.save();
  for (const left of [true, false]) {
    const strike = clamp01((age - (left ? 0 : 0.075)) * 6);
    const spread = 1 - (1 - strike) ** 3;
    g.save();
    g.translate(left ? 250 : 720, left ? 540 : 495);
    g.scale(spread * (0.8 + flow * 0.32), spread * (0.65 + flow * 0.55));
    const sheet = new Path2D(left
      ? 'M-500 220 V-740 H-45 Q-100 -480 72 -390 C112 -374 79 -291 172 -316 S336 -406 263 -264 C181 -108 344 -167 387 45 L450 220Z'
      : 'M-50 150 Q-25 -53 80 -100 C208 -144 215 -336 261 -290 S337 -257 384 -527 Q410 -618 435 -790 H790 V185Z');
    g.save();
    g.translate(left ? 100 * close : -150 * close, -72 * flow);
    const film = g.createLinearGradient(0, 80, 190, -350);
    film.addColorStop(0, '#160f0efc');
    film.addColorStop(0.48, '#321e16ef');
    film.addColorStop(0.8, '#754323ad');
    film.addColorStop(1, '#321c18ed');
    g.fillStyle = film;
    g.fill(sheet);
    g.strokeStyle = '#301508cc';
    g.lineWidth = 5;
    g.stroke(sheet);
    g.strokeStyle = '#ffbc62bc';
    g.lineWidth = 1.3;
    g.stroke(sheet);
    g.restore();
    for (let i = 0; i < 148; i++) {
      const x = (left ? -355 : -55) + rand() * (left ? 570 : 470);
      const y = rand() * 190;
      const length = (90 + rand() ** 2 * 710) * (0.38 + flow * 0.75);
      const dx = length * (0.18 + rand() * 0.62);
      const w = 0.45 + rand() ** 5 * 16;
      g.beginPath();
      g.moveTo(x, y);
      g.bezierCurveTo(x + 25, y - length * 0.55, x + dx * 0.84, y - length * 0.63, x + dx, y - length);
      g.lineWidth = w;
      g.lineCap = 'round';
      g.strokeStyle = i % 4 ? '#1b100d80' : '#a3592544';
      g.stroke();
      g.lineWidth = 0.75;
      g.strokeStyle = '#f497412a';
      g.stroke();
      g.beginPath();
      const tip = y - length - 6 - rand() * 32;
      g.ellipse(x + dx, tip, w * 0.57, w, Math.atan2(dx, length), 0, Math.PI * 2);
      g.fillStyle = '#27150fcc';
      g.fill();
      g.strokeStyle = '#ffd184aa';
      g.stroke();
      if (w > 4) {
        g.beginPath();
        g.arc(x + dx - w * 0.23, tip - w * 0.36, w * 0.17, 0, Math.PI * 2);
        g.fillStyle = '#ffeac5ce';
        g.fill();
      }
    }
    g.restore();
  }
  g.globalAlpha = 0.78 * close;
  g.fillStyle = '#180e0c';
  g.fillRect(0, 0, 1280, 720);
  g.restore();
}
