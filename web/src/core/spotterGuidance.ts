import {
  getControlBindings,
  type ControllerBrand,
  type FlightControlScheme,
  type InputMode,
} from './input.ts';
import { clamp, smoothstep } from './math.ts';
import type { MissionState, Vec3 } from './state.ts';

export const RECON_DURATION_SEC = 2.5;
export const RECON_BLEND_SEC = 0.35;
export const RECON_TIME_SCALE = 0.15;
export const RECON_VANTAGE_POS: Vec3 = { x: 260, y: 195, z: 2920 };
export const RECON_VANTAGE_LOOK: Vec3 = { x: 100, y: 12, z: 2420 };

export const TIPS_STORAGE_KEY = 'senta_pua_tips_v1';
export const TIP_MAX_DURATION_SEC = 5.5;

const MICRO_TIP_IDS = [
  'takeoff', 'flakLock', 'bombLock', 'prologueDepot',
  'suffolkTakeoff', 'suffolkWaypoints', 'suffolkGunnery', 'suffolkBomb', 'suffolkClearance',
] as const;
export type MicroTipId = typeof MICRO_TIP_IDS[number];

export interface ActiveMicroTip {
  id: MicroTipId;
  text: string;
}

export interface TipStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface MicroTipContext {
  missionState: MissionState;
  isOnGround: boolean;
  altitudeAgl: number;
  speed: number;
  aimLocked: boolean;
  bombOnTarget: boolean;
  roundsFired: number;
  bombsDropped: number;
  isTouch: boolean;
  suppressed: boolean;
  paused?: boolean;
  lesson?: ActiveMicroTip | null;
  inputMode?: InputMode;
  controllerBrand?: ControllerBrand;
  flightScheme?: FlightControlScheme;
}

export class SpotterReconController {
  readonly durationSec: number;
  readonly blendSec: number;
  readonly timeScale: number;

  private active = false;
  private seenThisRun = false;
  private elapsedSec = 0;

  constructor(
    durationSec = RECON_DURATION_SEC,
    blendSec = RECON_BLEND_SEC,
    timeScale = RECON_TIME_SCALE,
  ) {
    this.durationSec = durationSec;
    this.blendSec = blendSec;
    this.timeScale = timeScale;
  }

  isActive(): boolean {
    return this.active;
  }

  hasSeenThisRun(): boolean {
    return this.seenThisRun;
  }

  resetForNewRun(): void {
    this.active = false;
    this.seenThisRun = false;
    this.elapsedSec = 0;
  }

  trigger(force = false): boolean {
    if (this.active) return false;
    if (!force && this.seenThisRun) return false;
    this.active = true;
    this.seenThisRun = true;
    this.elapsedSec = 0;
    return true;
  }

  skip(): void {
    if (!this.active) return;
    this.active = false;
    this.elapsedSec = this.durationSec;
  }

  step(realDtSec: number): void {
    if (!this.active) return;
    const dt = Number.isFinite(realDtSec) && realDtSec > 0 ? Math.min(realDtSec, 0.1) : 0;
    this.elapsedSec += dt;
    if (this.elapsedSec >= this.durationSec) {
      this.elapsedSec = this.durationSec;
      this.active = false;
    }
  }

  getBlendAlpha(): number {
    if (!this.active) return 0;
    if (this.elapsedSec < this.blendSec) {
      return smoothstep(0, this.blendSec, this.elapsedSec);
    }
    const remaining = this.durationSec - this.elapsedSec;
    if (remaining < this.blendSec) {
      return smoothstep(0, this.blendSec, remaining);
    }
    return 1;
  }

  getProgress(): number {
    if (!this.active) return 1;
    return clamp(this.elapsedSec / this.durationSec, 0, 1);
  }

  getEffectiveTimeScale(baseTimeScale: number): number {
    if (!this.active) return baseTimeScale;
    return Math.min(baseTimeScale, this.timeScale);
  }
}

export function getMicroTipCopy(
  id: MicroTipId,
  mode: InputMode = 'keyboard',
  brand: ControllerBrand = 'generic',
  pillarAttack = false,
  scheme: FlightControlScheme = 'classic',
): string {
  const { tokens } = getControlBindings({ mode, brand, scheme });
  switch (id) {
    case 'takeoff':
      if (mode === 'touch') return `DESLIZE ${tokens.throttleUp} E PUXE ${tokens.pitchStick}`;
      return `${tokens.throttleUp.toUpperCase()} ACELERA · ${tokens.pitchStick.toUpperCase()} SOBE`;
    case 'flakLock':
      return `ALVO NO CONE · SEGURE ${tokens.fire.toUpperCase()}`;
    case 'bombLock':
      if (mode === 'touch') return pillarAttack ? `PILAR · TOQUE ${tokens.bombShort}` : `ALVO TRAVADO · TOQUE ${tokens.bombShort}`;
      if (mode === 'gamepad') {
        const prefix = scheme === 'arcade' && pillarAttack ? 'PILAR' : 'ALVO TRAVADO';
        const verb = scheme === 'arcade' ? 'APERTE' : 'TOQUE';
        return `${prefix} · ${verb} ${tokens.bombShort.toUpperCase()}`;
      }
      return `SOLTE BOMBA (${tokens.bombShort.toUpperCase()})`;
    default:
      return '';
  }
}

export class MicroTipsController {
  private readonly storage: TipStorageLike | null;
  private readonly seen = new Set<MicroTipId>();
  private activeId: MicroTipId | null = null;
  private activeAgeSec = 0;
  private activePhase: MissionState | null = null;
  private roundsAtShow = 0;
  private bombsAtShow = 0;

  constructor(storage: TipStorageLike | null = null) {
    this.storage = storage;
    this.loadSeen();
  }

  private loadSeen(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(TIPS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (MICRO_TIP_IDS.includes(item)) {
            this.seen.add(item);
          }
        }
      }
    } catch {
      // Corrupt or blocked storage must never break mission boot.
    }
  }

  private persistSeen(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(TIPS_STORAGE_KEY, JSON.stringify([...this.seen]));
    } catch {
      // Ignore storage quota/privacy denial.
    }
  }

  hasSeen(id: MicroTipId): boolean {
    return this.seen.has(id);
  }

  dismissCurrent(): void {
    if (!this.activeId) return;
    this.seen.add(this.activeId);
    this.persistSeen();
    this.activeId = null;
    this.activeAgeSec = 0;
  }

  update(ctx: MicroTipContext, realDtSec: number): ActiveMicroTip | null {
    if (ctx.paused) return null;
    if (ctx.suppressed) {
      this.dismissCurrent();
      return null;
    }
    if (this.activePhase !== ctx.missionState) {
      this.dismissCurrent();
      this.activePhase = ctx.missionState;
    }
    const dt = Number.isFinite(realDtSec) && realDtSec > 0 ? Math.min(realDtSec, 0.1) : 0;

    if (this.activeId) {
      this.activeAgeSec += dt;
      const completed =
        (this.activeId === 'takeoff' && (!ctx.isOnGround || ctx.altitudeAgl > 3)) ||
        (this.activeId === 'flakLock' && ctx.roundsFired > this.roundsAtShow) ||
        (this.activeId === 'bombLock' && ctx.bombsDropped > this.bombsAtShow);
      const lostContext =
        (this.activeId === 'flakLock' && !ctx.aimLocked) ||
        (this.activeId !== 'takeoff' && this.activeId !== 'flakLock' &&
          this.activeId !== 'bombLock' && this.activeId !== ctx.lesson?.id);
      if (completed || lostContext) {
        this.dismissCurrent();
      } else if (this.activeId === 'bombLock' && !ctx.bombOnTarget) {
        this.activeId = null;
        this.activeAgeSec = 0;
      } else if (this.activeAgeSec >= TIP_MAX_DURATION_SEC) {
        this.dismissCurrent();
      }
    }

    if (!this.activeId) {
      let next: MicroTipId | null = null;
      if (ctx.lesson && !this.seen.has(ctx.lesson.id)) {
        next = ctx.lesson.id;
      } else if (ctx.missionState === 'TAKEOFF' && ctx.isOnGround && !this.seen.has('takeoff')) {
        next = 'takeoff';
      } else if (ctx.aimLocked && !this.seen.has('flakLock')) {
        next = 'flakLock';
      } else if (ctx.bombOnTarget && !this.seen.has('bombLock')) {
        next = 'bombLock';
      }

      if (next) {
        this.activeId = next;
        this.activeAgeSec = 0;
        this.roundsAtShow = ctx.roundsFired;
        this.bombsAtShow = ctx.bombsDropped;
      }
    }

    if (!this.activeId) return null;
    const mode = ctx.inputMode ?? (ctx.isTouch ? 'touch' : 'keyboard');
    if (ctx.lesson?.id === this.activeId) return ctx.lesson;
    return {
      id: this.activeId,
      text: getMicroTipCopy(
        this.activeId,
        mode,
        ctx.controllerBrand ?? 'generic',
        ctx.missionState === 'ATTACK_TARGET',
        ctx.flightScheme ?? 'classic',
      ),
    };
  }
}
