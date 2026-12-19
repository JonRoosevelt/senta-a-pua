export const FIXED_DT = 1 / 60;
export const MAX_FRAME_DT = 0.1;
export const MAX_SUBSTEPS = 8;

export interface ClockStepResult {
  steps: number;
  alpha: number;
  simTime: number;
  clampedDt: number;
}

export class FixedTimestepClock {
  readonly fixedDt: number;
  readonly maxFrameDt: number;
  readonly maxSubsteps: number;

  private accumulator = 0;
  private simTime = 0;
  private stepCount = 0;

  constructor(
    fixedDt = FIXED_DT,
    maxFrameDt = MAX_FRAME_DT,
    maxSubsteps = MAX_SUBSTEPS,
  ) {
    this.fixedDt = fixedDt;
    this.maxFrameDt = maxFrameDt;
    this.maxSubsteps = maxSubsteps;
  }

  step(
    rawFrameDtSeconds: number,
    onFixedStep: (dt: number, simTime: number) => void,
    timeScale = 1,
  ): ClockStepResult {
    const validDt = Number.isFinite(rawFrameDtSeconds) && rawFrameDtSeconds > 0
      ? rawFrameDtSeconds
      : 0;
    const clampedDt = Math.min(validDt, this.maxFrameDt);
    const safeScale = Number.isFinite(timeScale) && timeScale > 0 ? timeScale : 1;

    this.accumulator += clampedDt * safeScale;

    let steps = 0;
    while (this.accumulator >= this.fixedDt && steps < this.maxSubsteps) {
      this.accumulator -= this.fixedDt;
      this.simTime += this.fixedDt;
      this.stepCount += 1;
      steps += 1;
      onFixedStep(this.fixedDt, this.simTime);
    }

    if (steps === this.maxSubsteps && this.accumulator >= this.fixedDt) {
      // Drop leftover debt after hitting substep cap so tab-switch stalls cannot spiral.
      this.accumulator = 0;
    }

    return {
      steps,
      alpha: this.accumulator / this.fixedDt,
      simTime: this.simTime,
      clampedDt,
    };
  }

  getSimTime(): number {
    return this.simTime;
  }

  getStepCount(): number {
    return this.stepCount;
  }

  getAlpha(): number {
    return this.accumulator / this.fixedDt;
  }

  reset(): void {
    this.accumulator = 0;
    this.simTime = 0;
    this.stepCount = 0;
  }
}
