import { getControlBindings, type ControllerBrand, type InputMode } from '../core/input.ts';
import type { WorldRenderState } from '../core/state.ts';
import {
  bombReleaseActionable,
  bombSightLabelText,
  clearPiaveBearing,
  DEFAULT_TARGET_LABEL,
  formatDistance,
  isPiaveApproachPhase,
  LABEL_OVERLAP_MARGIN_PX,
  labelRectsOverlap,
  targetLabelText,
  touchControlRects,
  usesCompactPiaveApproachLabel,
  type HudBombSight,
  type HudLabelRect,
  type HudOverlayData,
  type HudSecondaryMarker,
  type HudSpotterOverlay,
  type HudTargetMarker,
  type HudWaypoint,
  type HudWorldBracket,
} from './hudData.ts';
import type { HudGunSight } from './hudProjection.ts';
import { EMBLEM_ASSETS } from './briefingScript.ts';
import './hud.css';

const PIXELS_PER_DEGREE = 3;
const SUZZARA_TOUCH_WAYPOINT_GAP_PX = 32;
const TOUCH_CONTROL_SELECTOR =
  '.touch-controls :is(.touch-stick, .touch-stick-knob, .touch-stick-label, .touch-throttle, .touch-throttle-knob, .touch-throttle-label, .touch-btn:not([hidden]))';

interface MeasuredTouchControl {
  rect: HudLabelRect;
  isLeft: boolean;
}
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export interface HudShellOptions {
  onPause?: () => void;
  onSkipRecon?: () => void;
}

interface PooledBracket {
  root: HTMLDivElement;
  box: HTMLDivElement;
  label: HTMLDivElement;
  tag: HTMLDivElement;
  lastKey: string;
  lastX: number;
  lastY: number;
}

export class HudShell {
  private readonly root: HTMLElement;
  private readonly options: HudShellOptions;
  private readonly compassTrack: HTMLDivElement;
  private readonly throttleFill: HTMLDivElement;
  private readonly pitchContainer: HTMLDivElement;
  private segundaWagonAbove: boolean | undefined;
  private segundaPitchMask = '';
  private lastHeading = Number.NaN;
  private lastThrottlePct = -1;
  private lastPitch = Number.NaN;

  private readonly stateEl: HTMLDivElement;
  private readonly taskLabelEl: HTMLSpanElement;
  private readonly taskSuffixEl: HTMLSpanElement;
  private readonly taskDetailEl: HTMLSpanElement;
  private readonly speedEl: HTMLSpanElement;
  private readonly altEl: HTMLSpanElement;
  private readonly hullEl: HTMLSpanElement;
  private readonly hullFill: HTMLDivElement;
  private readonly pilotsPipsEl: HTMLSpanElement;
  private readonly attemptsPipsEl: HTMLSpanElement;
  private readonly instruments: HTMLElement[];
  private readonly flightEl: HTMLDivElement;
  private readonly ammoEl: HTMLSpanElement;
  private readonly ammoElRow: HTMLDivElement;
  private readonly bombCells: HTMLSpanElement[] = [];
  private readonly radioEl: HTMLDivElement;
  private readonly radioSpeakerEl: HTMLSpanElement;
  private readonly radioTextEl: HTMLSpanElement;
  private readonly radioAnnouncementEl: HTMLSpanElement;
  private readonly targetEl: HTMLDivElement;
  private readonly targetArrowEl: HTMLDivElement;
  private readonly targetDiamondEl: HTMLDivElement;
  private readonly targetLabelEl: HTMLDivElement;
  private targetLabelOffset = 0;
  private targetLabelOffsetX = 0;
  private readonly bombSightEl: HTMLDivElement;
  private readonly bombSightRingEl: HTMLDivElement;
  private readonly bombSightLabelEl: HTMLDivElement;
  private readonly flakWarnEl: HTMLSpanElement;
  private readonly flakArrowEl: HTMLSpanElement;
  private readonly stallWarnEl: HTMLSpanElement;
  private readonly deadEl: HTMLDivElement;
  private readonly hitEl: HTMLDivElement;
  private readonly gunSightEl: HTMLDivElement;
  private readonly gunSightRingEl: HTMLDivElement;
  private readonly gunSightLabelEl: HTMLDivElement;
  private readonly flakBracketPool: PooledBracket[] = [];
  private readonly secondaryPool: PooledBracket[] = [];
  private readonly waypointEl: HTMLDivElement;
  private readonly waypointArrowEl: HTMLDivElement;
  private readonly waypointLabelEl: HTMLDivElement;
  private waypointLabelOffset = 0;
  private readonly spotterEl: HTMLDivElement;
  private readonly spotterFooter = el('div', 'hud-spotter-footer');
  private readonly spotterSubtitleEl: HTMLDivElement;
  private readonly spotterSkipBtn: HTMLButtonElement;
  private readonly spotterProgressFillEl: HTMLDivElement;
  private readonly spotterBracketPool: PooledBracket[] = [];
  private readonly tipEl: HTMLDivElement;
  private readonly checkpointEl: HTMLSpanElement;
  private readonly bannerEl: HTMLDivElement;
  private readonly bannerTitleEl: HTMLDivElement;
  private readonly bannerTextEl: HTMLDivElement;
  private readonly oobEl: HTMLDivElement;
  private readonly oobArrowEl: HTMLDivElement;
  private readonly oobDetailEl: HTMLDivElement;
  private readonly muteEl: HTMLDivElement;
  private lastBannerKey = '';
  private lastCheckpointKey = '';
  private checkpointInterrupted = false;
  private lastOobKey = '';
  private lastOobArrowDeg = Number.NaN;
  private lastMuteHintVisible = false;
  private lastGunSightX = Number.NaN;
  private lastGunSightY = Number.NaN;
  private lastSpotterActive = false;
  private lastSpotterPct = -1;
  private lastTipKey = '';

  private lastPilotsKey = '';
  private lastSpeed = Number.NaN;
  private lastAlt = Number.NaN;
  private lastHullPct = -1;
  private lastAmmo = -1;
  private lastBombs = -1;
  private lastRadioKey = '';
  private lastFlakWarn = false;
  private lastPlayerHitAngle?: number;
  private lastStallWarn = false;
  private lastDeadKey = '';
  private lastHit = false;
  private lastTargetKey = '';
  private lastTargetX = Number.NaN;
  private lastTargetY = Number.NaN;
  private lastTargetAngle = Number.NaN;
  private lastWaypointKey = '';
  private lastWaypointX = Number.NaN;
  private lastWaypointY = Number.NaN;
  private lastWaypointAngle = Number.NaN;
  private lastBombSightKey = '';
  private lastBombSightX = Number.NaN;
  private lastBombSightY = Number.NaN;

  constructor(root: HTMLElement, options: HudShellOptions = {}) {
    this.root = root;
    this.options = options;
    root.innerHTML = '';

    const compass = el('div', 'hud-compass');
    this.compassTrack = el('div', 'hud-compass-track');
    this.populateCompassTicks();
    const caret = el('div', 'hud-compass-caret');
    compass.append(this.compassTrack, caret);

    const reticle = el('div', 'hud-reticle');
    this.pitchContainer = el('div', 'hud-pitch-container');

    const pitchLines = [
      { deg: 10, top: 18 },
      { deg: 5, top: 52 },
      { deg: -5, top: 120 },
      { deg: -10, top: 154 },
    ];
    for (const line of pitchLines) {
      const row = el('div', 'hud-pitch-row');
      row.style.top = `${line.top}px`;
      row.innerHTML = `<span>${line.deg}</span><span class="hud-pitch-bar"></span><span class="hud-pitch-bar"></span><span>${line.deg}</span>`;
      this.pitchContainer.appendChild(row);
    }

    const horizon = el('div', 'hud-horizon');
    horizon.innerHTML =
      '<span class="hud-horizon-wing"></span>' +
      '<span class="hud-horizon-center"></span>' +
      '<span class="hud-horizon-wing"></span>';
    this.pitchContainer.appendChild(horizon);
    reticle.append(this.pitchContainer, el('span', 'hud-horizon-pip'));
    this.gunSightEl = el('div', 'hud-gun-sight');
    this.gunSightRingEl = el('div', 'hud-gun-sight-ring');
    this.gunSightLabelEl = el('div', 'hud-gun-sight-label');
    this.gunSightEl.append(this.gunSightRingEl, this.gunSightLabelEl);
    this.hitEl = el('div', 'hud-hit', '×');
    reticle.appendChild(this.hitEl);

    this.bannerEl = el('div', 'hud-banner');
    this.bannerTitleEl = el('div', 'hud-banner-title', '');
    this.bannerTextEl = el('div', 'hud-banner-text', '');
    this.bannerEl.append(this.bannerTitleEl, this.bannerTextEl);
    this.muteEl = el('div', 'hud-mute', 'M · SOM DESLIGADO');

    const pauseBtn = el('button', 'hud-pause', 'II');
    pauseBtn.type = 'button';
    pauseBtn.setAttribute('aria-label', 'Pausar');
    pauseBtn.title = 'Pausar (Esc)';
    pauseBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.options.onPause?.();
    });

    const throttle = el('div', 'hud-throttle');
    const thrLabel = el('div', 'hud-throttle-label', 'THR');
    const thrFrame = el('div', 'hud-throttle-frame');
    this.throttleFill = el('div', 'hud-throttle-fill');
    thrFrame.appendChild(this.throttleFill);
    throttle.append(thrLabel, thrFrame);

    this.stateEl = el('div', 'hud-state');
    const stateHead = el('div', 'hud-state-head');
    const stateEmblem = document.createElement('img');
    stateEmblem.className = 'hud-state-emblem';
    stateEmblem.src = EMBLEM_ASSETS.fabRoundel;
    stateEmblem.alt = '';
    stateEmblem.setAttribute('aria-hidden', 'true');
    stateEmblem.setAttribute('data-role', 'hud-state-emblem');
    const task = el('div', 'hud-objective is-active');
    const taskLabel = el('span', 'hud-objective-label');
    this.taskLabelEl = el('span', '');
    this.taskSuffixEl = el('span', '');
    taskLabel.append(this.taskLabelEl, this.taskSuffixEl);
    this.taskDetailEl = el('span', 'hud-objective-detail');
    task.append(taskLabel, this.taskDetailEl);
    stateHead.append(stateEmblem, task);
    this.checkpointEl = el('span', 'hud-checkpoint', 'Checkpoint');
    this.checkpointEl.hidden = true;
    this.stateEl.append(stateHead, this.checkpointEl);
    this.stateEl.hidden = true;

    this.flightEl = el('div', 'hud-flight');
    const speedRow = el('div', 'hud-readout');
    this.speedEl = el('span', 'hud-readout-value', '0');
    speedRow.append(el('span', 'hud-readout-label', 'VEL'), this.speedEl, el('span', 'hud-readout-unit', 'MPH'));
    const altRow = el('div', 'hud-readout');
    this.altEl = el('span', 'hud-readout-value', '0');
    altRow.append(el('span', 'hud-readout-label', 'ALT'), this.altEl, el('span', 'hud-readout-unit', 'm'));
    const hullRow = el('div', 'hud-readout hud-readout--hull');
    this.hullEl = el('span', 'hud-readout-value', '100');
    const hullBar = el('div', 'hud-hull-bar');
    this.hullFill = el('div', 'hud-hull-fill');
    hullBar.appendChild(this.hullFill);
    hullRow.append(el('span', 'hud-readout-label', 'CASCO'), this.hullEl, el('span', 'hud-readout-unit', '%'), hullBar);
    const pilotsRow = el('div', 'hud-readout hud-readout--pilots');
    this.pilotsPipsEl = el('span', 'hud-pilots-pips', '●●●●●●');
    this.attemptsPipsEl = el('span', 'hud-attempts-pips', '◆◆◆');
    pilotsRow.append(
      el('span', 'hud-readout-label', 'PILOTOS'),
      this.pilotsPipsEl,
      this.attemptsPipsEl,
    );
    this.flightEl.append(speedRow, altRow, hullRow, pilotsRow);

    const ordnance = el('div', 'hud-ordinance');
    this.ammoElRow = el('div', 'hud-ammo');
    this.ammoEl = el('span', 'hud-ammo-value', '720');
    this.ammoElRow.append(el('span', 'hud-ammo-label', 'MUN .50'), this.ammoEl);
    const bombsRow = el('div', 'hud-bombs');
    bombsRow.appendChild(el('span', 'hud-ammo-label', 'BOMBAS'));
    for (let i = 0; i < 2; i += 1) {
      const cell = el('span', 'hud-bomb', '');
      this.bombCells.push(cell);
      bombsRow.appendChild(cell);
    }
    ordnance.append(this.ammoElRow, bombsRow);
    this.instruments = [this.flightEl, ordnance, throttle, compass, pauseBtn];

    this.radioEl = el('div', 'hud-radio');
    this.radioTextEl = el('span', 'hud-radio-text', '');
    this.radioSpeakerEl = el('span', 'hud-radio-tag');
    this.radioEl.setAttribute('role', 'status');
    this.radioAnnouncementEl = el('span', 'hud-radio-announcement');
    this.radioEl.append(this.radioSpeakerEl, this.radioTextEl, this.radioAnnouncementEl);

    const warning = el('div', 'hud-warning');
    this.flakWarnEl = el('span', 'hud-warning-item hud-warning--flak');
    this.flakArrowEl = el('span', 'hud-flak-arrow', '▲');
    this.flakWarnEl.append(this.flakArrowEl, ' FLAK');
    this.stallWarnEl = el('span', 'hud-warning-item hud-warning--stall', 'STALL');
    warning.append(this.flakWarnEl, this.stallWarnEl);

    this.deadEl = el('div', 'hud-dead', '');

    this.targetEl = el('div', 'hud-target');
    this.targetArrowEl = el('div', 'hud-target-arrow');
    this.targetDiamondEl = el('div', 'hud-target-diamond');
    this.targetLabelEl = el('div', 'hud-target-label', '');
    this.targetEl.append(this.targetArrowEl, this.targetDiamondEl, this.targetLabelEl);

    this.waypointEl = el('div', 'hud-waypoint');
    this.waypointArrowEl = el('div', 'hud-waypoint-arrow');
    const waypointDiamond = el('div', 'hud-waypoint-diamond');
    this.waypointLabelEl = el('div', 'hud-waypoint-label', '');
    this.waypointEl.append(this.waypointArrowEl, waypointDiamond, this.waypointLabelEl);

    this.bombSightEl = el('div', 'hud-bombsight');
    this.bombSightRingEl = el('div', 'hud-bombsight-ring');
    this.bombSightLabelEl = el('div', 'hud-bombsight-label', 'IMPACTO');
    this.bombSightEl.append(this.bombSightRingEl, this.bombSightLabelEl);

    const flakLayer = el('div', 'hud-flak-layer');
    for (let i = 0; i < 3; i += 1) {
      flakLayer.appendChild(this.createBracketSlot(this.flakBracketPool, 'hud-flak-bracket'));
    }

    const secondaryLayer = el('div', 'hud-secondary-layer');
    for (let i = 0; i < 2; i += 1) {
      secondaryLayer.appendChild(
        this.createBracketSlot(this.secondaryPool, 'hud-secondary-bracket'),
      );
    }

    this.spotterEl = el('div', 'hud-spotter');
    const spotterTop = el('div', 'hud-spotter-top', 'RECONHECIMENTO DO ALA');
    const spotterBracketsLayer = el('div', 'hud-spotter-brackets');
    for (let i = 0; i < 4; i += 1) {
      spotterBracketsLayer.appendChild(
        this.createBracketSlot(this.spotterBracketPool, 'hud-spotter-bracket'),
      );
    }
    const spotterLeft = el('div', 'hud-spotter-copy');
    const progressBar = el('div', 'hud-spotter-progress');
    this.spotterProgressFillEl = el('div', 'hud-spotter-progress-fill');
    progressBar.appendChild(this.spotterProgressFillEl);
    this.spotterSubtitleEl = el('div', 'hud-spotter-subtitle', '');
    this.spotterSubtitleEl.setAttribute('role', 'status');
    spotterLeft.append(progressBar);
    const skipBtn = el('button', 'hud-spotter-skip', 'PULAR');
    skipBtn.type = 'button';
    skipBtn.setAttribute('aria-label', 'Pular reconhecimento');
    skipBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.options.onSkipRecon?.();
    });
    this.spotterSkipBtn = skipBtn;
    this.spotterFooter.append(spotterLeft, skipBtn);
    this.spotterEl.append(spotterTop, spotterBracketsLayer, this.spotterSubtitleEl, this.spotterFooter);

    this.tipEl = el('div', 'hud-tip', '');

    this.oobEl = el('div', 'hud-oob');
    this.oobEl.setAttribute('role', 'alert');
    this.oobArrowEl = el('div', 'hud-oob-arrow');
    this.oobArrowEl.innerHTML =
      '<svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">' +
      '<polygon points="13,2 22,21 13,16 4,21" fill="currentColor"/>' +
      '</svg>';
    const oobCopy = el('div', 'hud-oob-copy');
    const oobTitle = el('div', 'hud-oob-title', 'FORA DA ÁREA DE OPERAÇÕES');
    this.oobDetailEl = el('div', 'hud-oob-detail', '');
    oobCopy.append(oobTitle, this.oobDetailEl);
    this.oobEl.append(this.oobArrowEl, oobCopy);

    root.append(
      compass,
      this.gunSightEl,
      reticle,
      throttle,
      this.stateEl,
      this.flightEl,
      ordnance,
      this.radioEl,
      warning,
      this.oobEl,
      this.bannerEl,
      this.muteEl,
      pauseBtn,
      this.deadEl,
      flakLayer,
      secondaryLayer,
      this.bombSightEl,
      this.targetEl,
      this.waypointEl,
      this.tipEl,
      this.spotterEl,
    );
  }

  private createBracketSlot(pool: PooledBracket[], className: string): HTMLDivElement {
    const slotRoot = el('div', className);
    const box = el('div', `${className}-box`);
    const label = el('div', `${className}-label`, '');
    const tag = el('div', `${className}-tag`, 'EM MIRA');
    slotRoot.append(box, label, tag);
    pool.push({
      root: slotRoot,
      box,
      label,
      tag,
      lastKey: '',
      lastX: Number.NaN,
      lastY: Number.NaN,
    });
    return slotRoot;
  }

  private populateCompassTicks(): void {
    const cardinals: Record<number, string> = {
      0: 'N',
      90: 'E',
      180: 'S',
      270: 'W',
    };

    // Repeat -180..540 deg so wrap-around around 0/360 stays seamless.
    for (let deg = -180; deg <= 540; deg += 5) {
      const x = deg * PIXELS_PER_DEGREE;
      const normalized = ((deg % 360) + 360) % 360;
      const isMajor = normalized % 30 === 0;

      const tick = document.createElement('div');
      tick.className = isMajor
        ? 'hud-compass-tick hud-compass-tick--major'
        : 'hud-compass-tick hud-compass-tick--minor';
      tick.style.left = `${x}px`;
      this.compassTrack.appendChild(tick);

      if (isMajor) {
        const label = document.createElement('div');
        label.className = 'hud-compass-label';
        label.style.left = `${x}px`;
        label.textContent = cardinals[normalized] ?? String(normalized).padStart(3, '0');
        this.compassTrack.appendChild(label);
      }
    }
  }

  update(
    renderState: WorldRenderState,
    overlay?: HudOverlayData,
    inputMode: InputMode = 'keyboard',
    brand: ControllerBrand = 'generic',
  ): void {
    // Convert Three.js Y-rotation (180 deg = +Z) to compass heading (0..359 deg).
    const heading = (((360 - renderState.player.rotationDeg.y) % 360) + 360) % 360;
    const roundedHeading = Math.round(heading * 10) / 10;
    if (roundedHeading !== this.lastHeading) {
      this.lastHeading = roundedHeading;
      const offsetX = 120 - roundedHeading * PIXELS_PER_DEGREE;
      this.compassTrack.style.transform = `translate3d(${offsetX.toFixed(1)}px, 0, 0)`;
    }

    const throttlePct = Math.round(Math.max(0, Math.min(1, renderState.player.throttle)) * 100);
    if (throttlePct !== this.lastThrottlePct) {
      this.lastThrottlePct = throttlePct;
      this.throttleFill.style.height = `${throttlePct}%`;
    }

    const pitch = Math.round(renderState.player.rotationDeg.x * 10) / 10;
    if (pitch !== this.lastPitch) {
      this.lastPitch = pitch;
      const pitchShift = Math.max(-36, Math.min(36, pitch * 2.4));
      this.pitchContainer.style.transform = `translate3d(0, ${pitchShift.toFixed(1)}px, 0)`;
    }

    if (overlay) this.updateOverlay(overlay, renderState.player.rotationDeg.y, inputMode, brand);
  }

  get taskVisible(): boolean {
    return !this.stateEl.hidden && this.stateEl.style.visibility !== 'hidden';
  }

  private updateOverlay(
    overlay: HudOverlayData,
    playerYawDeg: number,
    inputMode: InputMode,
    brand: ControllerBrand = 'generic',
  ): void {
    this.root.classList.toggle('is-suffolk-dive', overlay.state === 'SUFFOLK_DIVE_BOMB');
    this.root.classList.toggle('is-depot-run', overlay.state === 'PROLOGUE_HANGAR_ATTACK');
    this.root.classList.toggle('is-suzzara-flight', overlay.state.startsWith('PROLOGUE_'));
    this.root.classList.toggle('is-suzzara-flak', overlay.state === 'PROLOGUE_SUPPRESS_FLAK');
    this.stateEl.hidden = !overlay.task;
    this.stateEl.classList.toggle('is-returning', !!overlay.compactReturn);
    const label = overlay.task?.label ?? '';
    const detail = overlay.task?.detail ?? '';
    if (this.taskLabelEl.textContent !== label) this.taskLabelEl.textContent = label;
    if (this.taskDetailEl.textContent !== detail) this.taskDetailEl.textContent = detail;
    const suffix = overlay.task?.labelSuffix ?? '';
    if (this.taskSuffixEl.textContent !== suffix) this.taskSuffixEl.textContent = suffix;
    const taskLabel = this.taskLabelEl.parentElement!;
    this.stateEl.classList.toggle('has-survivor', Boolean(suffix));
    this.taskSuffixEl.style.visibility = suffix && taskLabel.scrollWidth > taskLabel.clientWidth ? 'hidden' : '';

    const pilotsKey = `${overlay.pilotsRemaining}/${overlay.pilotsTotal}|${overlay.deathsAtCheckpoint}/${overlay.maxDeathsAtCheckpoint}`;
    if (pilotsKey !== this.lastPilotsKey) {
      this.lastPilotsKey = pilotsKey;
      const alive = Math.max(0, Math.min(overlay.pilotsTotal, overlay.pilotsRemaining));
      const lost = Math.max(0, overlay.pilotsTotal - alive);
      this.pilotsPipsEl.textContent = `${'●'.repeat(alive)}${'○'.repeat(lost)}`;
      this.pilotsPipsEl.classList.toggle('is-low', alive <= 2);
      const maxAttempts = Math.max(1, overlay.maxDeathsAtCheckpoint);
      const remainingAttempts = Math.max(0, maxAttempts - overlay.deathsAtCheckpoint);
      this.attemptsPipsEl.textContent = `${'◆'.repeat(remainingAttempts)}${'◇'.repeat(maxAttempts - remainingAttempts)}`;
      this.attemptsPipsEl.classList.toggle('is-low', remainingAttempts <= 1);
    }

    if (overlay.speedMph !== this.lastSpeed) {
      this.lastSpeed = overlay.speedMph;
      this.speedEl.textContent = String(overlay.speedMph);
    }
    if (overlay.altitudeM !== this.lastAlt) {
      this.lastAlt = overlay.altitudeM;
      this.altEl.textContent = String(overlay.altitudeM);
    }
    const hullPct = Math.round(
      Math.max(0, Math.min(1, overlay.maxHealth > 0 ? overlay.health / overlay.maxHealth : 0)) * 100,
    );
    if (hullPct !== this.lastHullPct) {
      this.lastHullPct = hullPct;
      this.hullEl.textContent = String(hullPct);
      this.hullFill.style.width = `${hullPct}%`;
      this.hullFill.classList.toggle('is-low', hullPct <= 35);
    }

    if (overlay.ammo !== this.lastAmmo) {
      this.lastAmmo = overlay.ammo;
      this.ammoEl.textContent = String(overlay.ammo);
      this.ammoElRow.classList.toggle('is-low', overlay.ammo <= overlay.maxAmmo * 0.1);
    }
    if (overlay.bombs !== this.lastBombs) {
      this.lastBombs = overlay.bombs;
      for (let i = 0; i < this.bombCells.length; i += 1) {
        this.bombCells[i]!.classList.toggle('is-spent', i >= overlay.bombs);
      }
    }

    const radio = overlay.radio;
    const captionPages = radio?.captionPages;
    const radioText = captionPages && radio
      ? captionPages[radio.remainingSec > radio.durationSec * 0.45 ? 0 : 1]
      : radio?.text;
    const radioKey = overlay.radio ? `${overlay.radio.speaker}|${overlay.radio.text}|${overlay.radio.remainingSec > 0.4 ? '1' : 'fade'}` : '';
    if (radio && radioText !== undefined && this.radioTextEl.textContent !== radioText) {
      this.radioTextEl.textContent = radioText;
    }
    if (radioKey !== this.lastRadioKey) {
      this.lastRadioKey = radioKey;
      const visible = overlay.radio !== null && overlay.radio.remainingSec > 0;
      this.radioEl.classList.toggle('is-visible', visible);
      this.radioEl.classList.toggle('is-fading', visible && overlay.radio!.remainingSec <= 0.4);
      if (overlay.radio) {
        const speaker = `[${overlay.radio.speaker}]`;
        if (this.radioSpeakerEl.textContent !== speaker) this.radioSpeakerEl.textContent = speaker;
        for (const fragment of [this.radioSpeakerEl, this.radioTextEl]) {
          if (captionPages) fragment.setAttribute('aria-hidden', 'true');
          else fragment.removeAttribute('aria-hidden');
        }
        const announcement = captionPages && visible ? `${speaker} ${overlay.radio.text}` : '';
        if (this.radioAnnouncementEl.textContent !== announcement) this.radioAnnouncementEl.textContent = announcement;
        if (captionPages) this.radioEl.scrollTop = 0;
      } else {
        this.radioAnnouncementEl.textContent = '';
      }
    }

    const captionVisible = this.radioEl.classList.contains('is-visible') && !overlay.spotter?.active;
    const compactSegundaKeyboard = this.root.classList.contains('hud-segunda') &&
      inputMode === 'keyboard' && window.innerWidth <= 960 && window.innerHeight <= 430 &&
      window.innerWidth > window.innerHeight;
    const flightPanel = compactSegundaKeyboard ? this.flightEl.getBoundingClientRect() : null;
    if (captionVisible && flightPanel?.width) {
      this.radioEl.style.setProperty('--segunda-radio-left', `${Math.ceil(flightPanel.right) + 8}px`);
    } else {
      this.radioEl.style.removeProperty('--segunda-radio-left');
    }
    if (captionVisible && overlay.radio && !captionPages) {
      const { durationSec, remainingSec } = overlay.radio;
      const page = this.radioEl.clientHeight;
      if (page && durationSec > 0) {
        const pages = Math.ceil((this.radioEl.scrollHeight - 1) / page);
        const index = Math.floor((1 - remainingSec / durationSec) * pages);
        this.radioEl.scrollTop = Math.max(0, index) * page;
      }
    }
    const hideTaskForCaption = overlay.task && !overlay.compactReturn && captionVisible && (overlay.replaceTaskWithRadio ??
      labelRectsOverlap(this.stateEl.getBoundingClientRect(), this.radioEl.getBoundingClientRect(), 0));
    this.stateEl.classList.toggle('is-suffolk-return', !!overlay.compactReturn &&
      overlay.state.startsWith('SUFFOLK_') && captionVisible);
    this.stateEl.style.visibility = hideTaskForCaption ? 'hidden' : '';

    const hitAngle = overlay.playerHitAngleRad;
    const showFlak = overlay.flakWarning || hitAngle !== undefined;
    if (showFlak !== this.lastFlakWarn) {
      this.lastFlakWarn = showFlak;
      this.flakWarnEl.classList.toggle('is-visible', showFlak);
    }
    if (hitAngle !== this.lastPlayerHitAngle) {
      this.lastPlayerHitAngle = hitAngle;
      this.flakWarnEl.classList.toggle('is-player-hit', hitAngle !== undefined);
      this.flakArrowEl.style.transform = hitAngle === undefined ? '' : `rotate(${hitAngle}rad)`;
    }
    if (overlay.stall !== this.lastStallWarn) {
      this.lastStallWarn = overlay.stall;
      this.stallWarnEl.classList.toggle('is-visible', overlay.stall);
    }

    const deadKey = overlay.dead && overlay.respawnSec > 0 ? overlay.respawnSec.toFixed(1) : '';
    if (deadKey !== this.lastDeadKey) {
      this.lastDeadKey = deadKey;
      this.deadEl.classList.toggle('is-visible', Boolean(deadKey));
      if (deadKey) {
        this.deadEl.textContent = `P-47 ABATIDO · REINICIANDO EM ${deadKey} s`;
      }
    }

    if (overlay.hitMarker !== this.lastHit) {
      this.lastHit = overlay.hitMarker;
      this.hitEl.classList.toggle('is-visible', overlay.hitMarker);
    }

    const bannerKey = overlay.banner ? `${overlay.banner.seq}:${overlay.banner.title}:${overlay.banner.text}` : '';
    if (bannerKey !== this.lastBannerKey) {
      this.lastBannerKey = bannerKey;
      this.bannerEl.classList.toggle('is-visible', overlay.banner !== null);
      this.bannerEl.classList.toggle('is-pilot-lost', overlay.pilotLost !== null);
      if (overlay.banner) {
        this.bannerTitleEl.textContent = overlay.banner.title;
        this.bannerTextEl.textContent = overlay.banner.text;
        this.bannerEl.dataset.bannerTitle = overlay.banner.title;
        this.bannerEl.classList.remove('is-animating');
        void this.bannerEl.offsetWidth;
        this.bannerEl.classList.add('is-animating');
      }
    }

    const muteHintVisible = overlay.muted && inputMode !== 'touch';
    if (muteHintVisible !== this.lastMuteHintVisible) {
      this.lastMuteHintVisible = muteHintVisible;
      this.muteEl.classList.toggle('is-visible', muteHintVisible);
    }

    const piave = overlay.primaryObjectives.some(({ id }) => id === 'bridge');
    const releaseReady = bombReleaseActionable(overlay);
    const guns = !!overlay.gunMode && !overlay.guidancePaused && !overlay.dead &&
      !overlay.outOfBounds && !overlay.spotter?.active;
    this.root.classList.toggle('has-gun-sight', guns);
    const sight = guns && overlay.gunSight?.onScreen ? overlay.gunSight : null;
    const aimId = sight?.id ?? '';
    const objectiveInSight = overlay.target?.label === sight?.label || aimId.startsWith('pillar:');
    let target = sight && objectiveInSight && overlay.target?.onScreen && !releaseReady &&
      !overlay.bombSight?.released ? null : overlay.target;
    const gunWaypoint = overlay.state === 'SUFFOLK_GUNNERY' || overlay.waypoint?.aimId === aimId;
    let waypoint = sight && gunWaypoint && overlay.waypoint?.onScreen ? null : overlay.waypoint;
    const touch = document.body.classList.contains('is-touch') &&
      !document.body.classList.contains('gamepad-active');
    const touchActive = touch && document.body.classList.contains('touch-active');
    const measuredControls = touch ? this.measureLiveTouchControls() : [];
    const controlRects = touch
      ? (measuredControls.length > 0
        ? measuredControls.map((c) => c.rect)
        : touchControlRects(window.innerWidth, window.innerHeight))
      : [];
    this.updateOutOfBounds(overlay, playerYawDeg);
    this.updateCheckpoint(overlay, releaseReady);
    const chromeRects = piave ? this.activeCaptionAndTelemetryRects() : [];
    if (piave) {
      const { innerWidth: width, innerHeight: height } = window;
      if (target) {
        const radius = target.onScreen && target.locked ? 17 : 13;
        const placed = clearPiaveBearing(target, width, height, radius, chromeRects, controlRects);
        target = placed && placed !== target ? { ...placed, labelTopOffset: undefined } : placed;
      }
      if (waypoint) waypoint = clearPiaveBearing(waypoint, width, height, 12, chromeRects, controlRects);
    }
    this.targetEl.classList.toggle('is-piave', piave);
    this.updateTarget(target);
    const suzzaraApproach = overlay.state === 'PROLOGUE_APPROACH';
    if (waypoint && suzzaraApproach && touchActive) {
      waypoint = this.positionSuzzaraTouchWaypoint(waypoint);
    }
    if (waypoint && !waypoint.onScreen && touchActive && overlay.state.startsWith('SUFFOLK_')) {
      let x = waypoint.x;
      for (const { rect, isLeft } of measuredControls) {
        if (waypoint.y < rect.top - 20 || waypoint.y > rect.bottom + 20) continue;
        if (isLeft) {
          x = Math.max(x, rect.right + 20);
        } else {
          x = Math.min(x, rect.left - 20);
        }
      }
      let y = waypoint.y;
      if (captionVisible && overlay.state === 'SUFFOLK_FINAL') {
        const caption = this.radioEl.getBoundingClientRect();
        if (labelRectsOverlap({ left: x, right: x, top: y, bottom: y }, caption, 16)) y = caption.top - 16;
      }
      if (x !== waypoint.x || y !== waypoint.y) waypoint = { ...waypoint, x, y, labelHidden: true };
    }
    if (waypoint?.variant === 'segunda' && flightPanel?.width) {
      const obstacles = captionVisible ? [flightPanel, this.radioEl.getBoundingClientRect()] : [flightPanel];
      waypoint = clearPiaveBearing(waypoint, window.innerWidth, window.innerHeight, 12, obstacles);
    }
    this.updateWaypoint(waypoint, suzzaraApproach);
    const secondary = sight ? overlay.secondary.filter(({ kind }) =>
      !(kind === 'train' && aimId.startsWith('train:')) &&
      !(kind === 'convoy' && aimId.startsWith('truck:')),
    ) : overlay.secondary;
    this.updateSecondary(secondary);
    this.updateBombSight(overlay.bombSight, releaseReady);
    this.updateGunSight(sight);
    this.gunSightEl.classList.remove('is-label-above');
    this.gunSightLabelEl.style.translate = '';
    this.gunSightEl.classList.remove('is-segunda-wagon');
    const pitchKeepouts = [...(guns ? overlay.segundaLowEngines ?? [] : [])];
    if (sight && overlay.waypoint?.variant === 'segunda') {
      const { innerWidth: width, innerHeight: height } = window;
      const fits = (label: HudLabelRect) => label.left >= 0 && label.right <= width &&
        label.top >= 0 && label.bottom <= height &&
        (!flightPanel?.width || !labelRectsOverlap(label, flightPanel, 4)) &&
        (inputMode !== 'touch' || !controlRects.some((rect) => labelRectsOverlap(label, rect, 14)));
      if (sight.label === 'VAGÃO') {
        this.gunSightEl.classList.add('is-segunda-wagon');
        const above = this.segundaWagonAbove ?? (this.gunSightEl.classList.contains('is-central') ||
          (touch && this.gunSightEl.classList.contains('is-low')));
        this.gunSightEl.classList.toggle('is-label-above', above);
        let label = this.gunSightLabelEl.getBoundingClientRect();
        if (!fits(label)) {
          this.gunSightEl.classList.toggle('is-label-above', !above);
          label = this.gunSightLabelEl.getBoundingClientRect();
        }
        const visible = fits(label);
        if (visible && label.width > 0 && label.height > 0) {
          this.segundaWagonAbove = this.gunSightEl.classList.contains('is-label-above');
          pitchKeepouts.push(label);
        }
        this.gunSightLabelEl.style.visibility = visible ? '' : 'hidden';
      } else {
        if (flightPanel?.width && !fits(this.gunSightLabelEl.getBoundingClientRect())) {
          this.gunSightEl.classList.add('is-label-above');
        }
        this.gunSightLabelEl.style.visibility = fits(this.gunSightLabelEl.getBoundingClientRect()) ? '' : 'hidden';
      }
    } else {
      this.gunSightLabelEl.style.visibility = '';
      if (!this.root.classList.contains('hud-segunda')) this.segundaWagonAbove = undefined;
    }
    if (pitchKeepouts.length > 0 || this.segundaPitchMask) this.clearSegundaPitch(pitchKeepouts);
    const flakMarkers = sight && aimId.startsWith('flak:')
      ? overlay.flakMarkers.filter(({ id }) => id !== aimId) : overlay.flakMarkers;
    this.updateWorldBrackets(
      this.flakBracketPool,
      flakMarkers,
      true,
      piave || isPiaveApproachPhase(overlay.state),
      overlay.aimLock?.id,
    );
    this.updateSpotter(overlay.spotter, inputMode, brand);
    this.avoidMarkerCollisions(
      overlay,
      target,
      waypoint,
      flakMarkers,
      secondary,
      sight,
      releaseReady,
      piave,
      touch,
      touchActive,
      controlRects,
      chromeRects,
    );
  }

  private clearSegundaPitch(keepouts: readonly HudLabelRect[]): void {
    const pitch = this.pitchContainer.getBoundingClientRect();
    const margin = 3;
    const holes = keepouts.filter((rect) => labelRectsOverlap(pitch, rect, margin)).map((rect) => {
      const left = Math.floor(rect.left - pitch.left - margin);
      const top = Math.floor(rect.top - pitch.top - margin);
      const width = Math.ceil(rect.right - pitch.left + margin) - left;
      const height = Math.ceil(rect.bottom - pitch.top + margin) - top;
      return `linear-gradient(#000 0 0) ${left}px ${top}px / ${width}px ${height}px no-repeat`;
    });
    const mask = holes.length ? ['linear-gradient(#000 0 0) subtract', ...holes].join(', ') : '';
    if (mask !== this.segundaPitchMask) {
      this.segundaPitchMask = mask;
      this.pitchContainer.style.mask = mask;
    }
  }

  private updateCheckpoint(overlay: HudOverlayData, releaseReady: boolean): void {
    const key = overlay.checkpointNotice === undefined ? '' : `${overlay.state}:${overlay.checkpointNotice}`;
    if (key !== this.lastCheckpointKey) {
      this.lastCheckpointKey = key;
      this.checkpointInterrupted = false;
    }
    this.checkpointInterrupted ||= Boolean(overlay.guidancePaused || overlay.radio?.remainingSec ||
      overlay.dead || overlay.stall || overlay.flakWarning || overlay.outOfBounds ||
      overlay.aimLock || overlay.tip || overlay.banner || overlay.spotter?.active ||
      releaseReady || overlay.bombSight?.released ||
      overlay.secondaryReveals.some(({ isNew }) => isNew));
    this.checkpointEl.hidden = !key || this.checkpointInterrupted || this.stateEl.hidden;
  }

  private gunSightBounds(): HudLabelRect[] {
    if (!this.gunSightEl.classList.contains('is-visible') || this.gunSightEl.style.visibility === 'hidden') return [];
    const bounds: HudLabelRect[] = [this.gunSightRingEl.getBoundingClientRect()];
    if (this.gunSightLabelEl.style.visibility !== 'hidden') {
      bounds.push(this.gunSightLabelEl.getBoundingClientRect());
    }
    return bounds;
  }

  private measureLiveTouchControls(): MeasuredTouchControl[] {
    const nodes = document.querySelectorAll(TOUCH_CONTROL_SELECTOR);
    const measured: MeasuredTouchControl[] = [];
    for (const node of nodes) {
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const isLeft =
        node.classList.contains('touch-stick') ||
        node.classList.contains('touch-stick-knob') ||
        node.classList.contains('touch-stick-label');
      measured.push({ rect, isLeft });
    }
    return measured;
  }

  private positionSuzzaraTouchWaypoint(waypoint: HudWaypoint): HudWaypoint {
    const stick = document.querySelector('.touch-controls .touch-stick')?.getBoundingClientRect();
    const cluster = document.querySelector('.touch-controls .touch-right')?.getBoundingClientRect();
    if (!stick?.width || !cluster?.width) return waypoint;

    // Keep a fixed corridor across the control heights so the marker never snaps around a control corner.
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    const dx = waypoint.x - cx;
    const left = Math.min(cx, stick.right + SUZZARA_TOUCH_WAYPOINT_GAP_PX);
    const right = Math.max(cx, cluster.left - SUZZARA_TOUCH_WAYPOINT_GAP_PX);
    if (waypoint.x >= left && waypoint.x <= right) return waypoint;
    const x = dx < 0 ? left : right;
    const scale = (x - cx) / dx;
    return { ...waypoint, x, y: cy + (waypoint.y - cy) * scale, onScreen: false };
  }

  private reticleCenterRect(): HudLabelRect {
    const cx = window.innerWidth * 0.5;
    const cy = window.innerHeight * 0.5;
    const radius = this.root.classList.contains('has-gun-sight') ? (window.innerHeight <= 430 ? 21 : 25) : 10;
    const halfWidth = Math.max(22, radius);
    return { left: cx - halfWidth, right: cx + halfWidth, top: cy - radius, bottom: cy + radius };
  }

  private activeCaptionAndTelemetryRects(): HudLabelRect[] {
    const rects: HudLabelRect[] = [];
    const pushIfMeasured = (node: HTMLElement) => {
      const r = node.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) rects.push(r);
    };
    this.instruments.forEach(pushIfMeasured);
    if (!this.stateEl.hidden && this.stateEl.style.visibility !== 'hidden') pushIfMeasured(this.stateEl);
    if (this.radioEl.classList.contains('is-visible')) pushIfMeasured(this.radioEl);
    if (this.bannerEl.classList.contains('is-visible') || Number(window.getComputedStyle(this.bannerEl).opacity) > 0) {
      pushIfMeasured(this.bannerEl);
    }
    if (this.oobEl.classList.contains('is-visible')) pushIfMeasured(this.oobEl);
    if (this.flakWarnEl.classList.contains('is-visible')) pushIfMeasured(this.flakWarnEl);
    if (this.stallWarnEl.classList.contains('is-visible')) pushIfMeasured(this.stallWarnEl);
    return rects;
  }

  private avoidMarkerCollisions(
    overlay: HudOverlayData,
    target: HudTargetMarker | null,
    waypoint: HudWaypoint | null,
    flakMarkers: readonly HudWorldBracket[],
    secondary: readonly HudSecondaryMarker[],
    sight: HudGunSight | null,
    releaseReady: boolean,
    piave: boolean,
    touch: boolean,
    touchActive: boolean,
    controls: readonly HudLabelRect[],
    chromeRects: HudLabelRect[],
  ): void {
    const { tip, bombLabel } = this.layoutBombSightAndTip(overlay, releaseReady, touchActive, controls, chromeRects);
    if (piave && tip && tip.width && tip.height) chromeRects.push(tip);
    const reticle = this.reticleCenterRect();
    const compactSuzzara = touch &&
      (overlay.state === 'PROLOGUE_APPROACH' || overlay.state === 'PROLOGUE_SUPPRESS_FLAK') &&
      window.innerHeight <= 430 && window.innerWidth > window.innerHeight;
    const compactSuzzaraFlak = compactSuzzara && overlay.state === 'PROLOGUE_SUPPRESS_FLAK';
    const guardSuzzaraSight = compactSuzzara && sight?.id.startsWith('flak:');
    const suzzaraChrome = compactSuzzaraFlak || guardSuzzaraSight ? this.activeCaptionAndTelemetryRects() : [];
    const overlapsControl = (a: HudLabelRect, b: HudLabelRect) =>
      a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const ring = guardSuzzaraSight ? this.gunSightRingEl.getBoundingClientRect() : null;
    const sightBlocked = ring && controls.some((rect) => overlapsControl(ring, rect));
    this.gunSightEl.style.visibility = sightBlocked ? 'hidden' : '';

    if (guardSuzzaraSight && !sightBlocked) {
      const label = this.gunSightLabelEl.getBoundingClientRect();
      const blockingControls = controls.filter((rect) => overlapsControl(label, rect));
      const offsets = [0, ...blockingControls.flatMap((rect) => [
        Math.floor(rect.left - label.right - 1), Math.ceil(rect.right - label.left + 1),
      ])].sort((a, b) => Math.abs(a) - Math.abs(b));
      const chrome = tip ? [...suzzaraChrome, tip] : suzzaraChrome;
      const offset = offsets.find((dx) => {
        const moved = { left: label.left + dx, right: label.right + dx, top: label.top, bottom: label.bottom };
        return moved.left >= 0 && moved.right <= window.innerWidth && moved.top >= 0 &&
          moved.bottom <= window.innerHeight - 2 &&
          !chrome.some((rect) => labelRectsOverlap(moved, rect, 4)) &&
          !controls.some((rect) => overlapsControl(moved, rect));
      });
      if (offset === undefined) this.gunSightLabelEl.style.visibility = 'hidden';
      else if (offset !== 0) this.gunSightLabelEl.style.translate = `${offset}px 0`;
    }

    if (piave && sight) {
      const label = this.gunSightLabelEl.getBoundingClientRect();
      if (label.width > 0 && label.height > 0) {
        const guard = [...controls, ...chromeRects];
        const blocked = (r: HudLabelRect) =>
          r.left < 2 || r.right > window.innerWidth - 2 || r.top < 2 || r.bottom > window.innerHeight - 2 ||
          guard.some((rect) => labelRectsOverlap(r, rect, 4));
        if (blocked(label)) {
          const ring = this.gunSightRingEl.getBoundingClientRect();
          const ringTop = ring.height > 0 ? ring.top : sight.y - 11;
          const aboveBottom = ringTop - 5;
          const above: HudLabelRect = {
            left: label.left,
            right: label.right,
            top: aboveBottom - label.height,
            bottom: aboveBottom,
          };
          if (!blocked(above)) {
            this.gunSightEl.classList.add('is-label-above');
          } else {
            this.gunSightLabelEl.style.visibility = 'hidden';
          }
        }
      }
    }

    if (piave) {
      const bracketGuard = [...controls, ...chromeRects];
      for (let i = 0; i < this.flakBracketPool.length; i += 1) {
        const slot = this.flakBracketPool[i]!;
        const item = flakMarkers[i];
        if (!item) {
          slot.root.classList.remove('is-under-chrome');
          continue;
        }
        const raw = slot.box.getBoundingClientRect();
        const box: HudLabelRect = raw.width > 0 && raw.height > 0
          ? raw
          : { left: item.x - 11, right: item.x + 11, top: item.y - 11, bottom: item.y + 11 };
        slot.root.classList.toggle(
          'is-under-chrome',
          bracketGuard.some((rect) => labelRectsOverlap(box, rect, 4)),
        );
      }
    }

    if (target) {
      const marker = { left: target.x - 15, right: target.x + 15, top: target.y - 15, bottom: target.y + 15 };
      const underControls = controls.some((rect) => labelRectsOverlap(marker, rect, 0));
      this.targetEl.classList.toggle('is-under-controls', underControls);
      const bridge = piave || (target.label ?? DEFAULT_TARGET_LABEL) === DEFAULT_TARGET_LABEL;
      const bridgePrompt = !piave && bridge && releaseReady;
      const releasedInFlight = piave && Boolean(overlay.bombSight?.released && overlay.bombSight.showInFlightLabel);
      const releasedOverBridge = bridge && overlay.bombSight?.released && !releasedInFlight;
      this.targetDiamondEl.classList.toggle('is-under-bomb-prompt', Boolean(
        bridgePrompt && bombLabel &&
        labelRectsOverlap(this.targetDiamondEl.getBoundingClientRect(), bombLabel, 0)
      ));
      const underFlak = (label: HudLabelRect) => target.labelTopOffset !== undefined &&
        this.flakBracketPool.some((slot, i) => {
          const flak = flakMarkers[i];
          return flak && ((!slot.label.hidden && labelRectsOverlap(label, slot.label.getBoundingClientRect(), 0)) ||
            (flak.locked && !slot.tag.hidden && labelRectsOverlap(label, slot.tag.getBoundingClientRect(), 0)));
        });
      const prompts = [...controls];
      if (tip) prompts.push(tip);
      if (bombLabel && !releasedOverBridge) prompts.push(bombLabel);
      const blocked = (label: HudLabelRect) => prompts.some((rect) => labelRectsOverlap(label, rect)) ||
        (piave && !target.onScreen && chromeRects.some((rect) => labelRectsOverlap(label, rect, 4)));
      const label = this.targetLabelEl.getBoundingClientRect();
      const base = {
        left: label.left - this.targetLabelOffsetX, right: label.right - this.targetLabelOffsetX,
        top: label.top - this.targetLabelOffset, bottom: label.bottom - this.targetLabelOffset,
      };
      const smartTouchPlacement = touch && (
        compactSuzzaraFlak ||
        usesCompactPiaveApproachLabel(target, window.innerWidth) ||
        // A shifted Piave bearing draws an arrow even if its target projects on screen.
        (piave && overlay.target?.onScreen)
      );
      let offset = 0;
      let offsetX = 0;
      let noClearPosition = false;
      if (smartTouchPlacement && !target.labelHidden && !underControls) {
        const labelAnchor = compactSuzzaraFlak ? this.targetDiamondEl.getBoundingClientRect() : marker;
        const clearFlakWarning = piave && isPiaveApproachPhase(overlay.state) &&
          usesCompactPiaveApproachLabel(target, window.innerWidth) &&
          this.flakWarnEl.classList.contains('is-visible');
        const placed = label.width > 0 && label.height > 0
          ? this.compactApproachLabelOffset(base, labelAnchor, prompts, piave || compactSuzzaraFlak,
              compactSuzzaraFlak ? suzzaraChrome : chromeRects, clearFlakWarning)
          : undefined;
        offset = placed?.y ?? 0;
        offsetX = placed?.x ?? 0;
        noClearPosition = placed === undefined;
      } else if (target.onScreen && target.labelTopOffset !== undefined && !target.labelHidden && !underControls) {
        const sightBounds = this.gunSightBounds();
        const avoidBounds = piave ? [...sightBounds, reticle] : sightBounds;
        if (avoidBounds.some((rect) => labelRectsOverlap(base, rect, 0))) {
          const chrome: HudLabelRect[] = [];
          if (overlay.banner) chrome.push(this.bannerEl.getBoundingClientRect());
          if (overlay.radio) chrome.push(this.radioEl.getBoundingClientRect());
          const shifted = (dy: number) => ({ ...base, top: base.top + dy, bottom: base.bottom + dy });
          const fits = (moved: HudLabelRect) => moved.top >= 4 && moved.bottom <= window.innerHeight - 4 &&
            moved.left >= 4 && moved.right <= window.innerWidth - 4 && !blocked(moved) &&
            !chrome.some((rect) => labelRectsOverlap(moved, rect, 4));
          const raised = Math.floor(Math.min(...avoidBounds.map(({ top }) => top)) - base.bottom - 4);
          const above = shifted(raised);
          if (fits(above) && !underFlak(above)) {
            offset = raised;
          } else {
            noClearPosition = true;
          }
        }
      }
      if (offset !== this.targetLabelOffset || offsetX !== this.targetLabelOffsetX) {
        this.targetLabelOffset = offset;
        this.targetLabelOffsetX = offsetX;
        this.targetLabelEl.style.translate = offset || offsetX ? `${offsetX}px ${offset}px` : '';
      }
      this.targetEl.classList.toggle('is-under-prompt', !target.labelHidden && (noClearPosition ||
        (!smartTouchPlacement && offset === 0 && (blocked(base) || (touch && underFlak(base))))));
      if (releasedOverBridge && bombLabel && (
        labelRectsOverlap(bombLabel, this.targetDiamondEl.getBoundingClientRect(), 4) ||
        (!target.labelHidden && labelRectsOverlap(bombLabel, this.targetLabelEl.getBoundingClientRect(), 4))
      )) {
        this.bombSightLabelEl.classList.add('is-under-chrome');
      }
    }

    if (waypoint && !waypoint.labelHidden) {
      const obstacles = [...controls];
      if (tip) obstacles.push(tip);
      if (overlay.banner) obstacles.push(this.bannerEl.getBoundingClientRect());
      if (overlay.bombSight?.showImpactDiamond && bombLabel) obstacles.push(bombLabel);
      if (piave) {
        obstacles.push(reticle, ...chromeRects);
      }
      if (overlay.state === 'PROLOGUE_APPROACH') {
        obstacles.push(...this.activeCaptionAndTelemetryRects());
      }
      const label = this.waypointLabelEl.getBoundingClientRect();
      const baseTop = label.top - this.waypointLabelOffset;
      const candidates = [
        0,
        waypoint.y - 14 - label.height - baseTop,
        ...obstacles.map((rect) => rect.bottom + 8 - baseTop),
        ...obstacles.map((rect) => rect.top - 8 - label.height - baseTop),
      ];
      const offset = candidates.find((dy) => {
        const rect = { left: label.left, right: label.right, top: baseTop + dy, bottom: baseTop + dy + label.height };
        return rect.top >= 4 && rect.bottom <= window.innerHeight - 4 &&
          !obstacles.some((obstacle) => labelRectsOverlap(rect, obstacle, 4));
      });
      this.waypointLabelEl.classList.toggle('is-under-chrome', offset === undefined);
      if (offset !== undefined && offset !== this.waypointLabelOffset) {
        this.waypointLabelOffset = offset;
        this.waypointLabelEl.style.top = `calc(13px + ${offset}px)`;
      }
    }

    if (piave) {
      const secBoxGuard = [...controls, ...chromeRects];
      if (waypoint && !waypoint.labelHidden && !this.waypointLabelEl.classList.contains('is-under-chrome')) {
        secBoxGuard.push(this.waypointLabelEl.getBoundingClientRect());
      }
      const secLabelGuard: HudLabelRect[] = [...secBoxGuard, reticle];
      if (target && !this.targetEl.classList.contains('is-under-controls')) {
        const diamond = this.targetDiamondEl.getBoundingClientRect();
        if (diamond.width > 0 && diamond.height > 0) secLabelGuard.push(diamond);
        if (!target.labelHidden && !this.targetEl.classList.contains('is-under-prompt')) {
          const tLabel = this.targetLabelEl.getBoundingClientRect();
          if (tLabel.width > 0 && tLabel.height > 0) secLabelGuard.push(tLabel);
        }
      }
      if (bombLabel) secLabelGuard.push(bombLabel);
      if (overlay.bombSight?.onScreen && !this.bombSightRingEl.classList.contains('is-under-chrome')) {
        const bRing = this.bombSightRingEl.getBoundingClientRect();
        if (bRing.width > 0 && bRing.height > 0) secLabelGuard.push(bRing);
      }
      for (let i = 0; i < this.flakBracketPool.length; i += 1) {
        const slot = this.flakBracketPool[i]!;
        if (!slot.root.classList.contains('is-visible') || slot.root.classList.contains('is-under-chrome')) continue;
        const fBox = slot.box.getBoundingClientRect();
        if (fBox.width > 0 && fBox.height > 0) secLabelGuard.push(fBox);
      }
      for (let i = 0; i < this.secondaryPool.length; i += 1) {
        const slot = this.secondaryPool[i]!;
        const item = secondary[i];
        if (!item) {
          slot.root.classList.remove('is-under-chrome');
          slot.label.classList.remove('is-under-chrome');
          continue;
        }
        const rawBox = slot.box.getBoundingClientRect();
        const box: HudLabelRect = rawBox.width > 0 && rawBox.height > 0
          ? rawBox
          : { left: item.x - 7, right: item.x + 7, top: item.y - 7, bottom: item.y + 7 };
        const boxBlocked = secBoxGuard.some((rect) => labelRectsOverlap(box, rect, 4));
        slot.root.classList.toggle('is-under-chrome', boxBlocked);
        const rawLabel = slot.label.getBoundingClientRect();
        const estWidth = `${item.label} · ${formatDistance(item.distanceM)}`.length * 6.5;
        const labelRect: HudLabelRect = rawLabel.width > 0 && rawLabel.height > 0
          ? rawLabel
          : { left: item.x - estWidth / 2, right: item.x + estWidth / 2, top: item.y - 19, bottom: item.y - 7 };
        const labelBlocked = boxBlocked ||
          labelRect.left < 2 || labelRect.right > window.innerWidth - 2 ||
          labelRect.top < 2 || labelRect.bottom > window.innerHeight - 2 ||
          secLabelGuard.some((rect) => labelRectsOverlap(labelRect, rect, 4));
        slot.label.classList.toggle('is-under-chrome', labelBlocked);
      }
    }
  }

  private compactApproachLabelOffset(
    base: HudLabelRect,
    marker: HudLabelRect,
    prompts: HudLabelRect[],
    protectReticle = false,
    sharedChrome?: readonly HudLabelRect[],
    clearFlakWarning = false,
  ): { x: number; y: number } | undefined {
    const chrome: HudLabelRect[] = [marker];
    if (sharedChrome && sharedChrome.length > 0) {
      chrome.push(...sharedChrome);
    } else {
      chrome.push(this.flightEl.getBoundingClientRect());
      if (!this.stateEl.hidden && this.stateEl.style.visibility !== 'hidden') {
        chrome.push(this.stateEl.getBoundingClientRect());
      }
      if (this.radioEl.classList.contains('is-visible')) chrome.push(this.radioEl.getBoundingClientRect());
      // The banner can keep painting after its overlay entry expires.
      if (this.bannerEl.classList.contains('is-visible') || Number(window.getComputedStyle(this.bannerEl).opacity) > 0) {
        chrome.push(this.bannerEl.getBoundingClientRect());
      }
      if (this.oobEl.classList.contains('is-visible')) chrome.push(this.oobEl.getBoundingClientRect());
      if (this.flakWarnEl.classList.contains('is-visible')) chrome.push(this.flakWarnEl.getBoundingClientRect());
      if (this.stallWarnEl.classList.contains('is-visible')) chrome.push(this.stallWarnEl.getBoundingClientRect());
    }
    if (protectReticle) chrome.push(this.reticleCenterRect());
    chrome.push(...this.gunSightBounds());
    for (const { root, box, label, tag } of this.flakBracketPool) {
      if (!root.classList.contains('is-visible') || root.classList.contains('is-under-chrome')) continue;
      chrome.push(box.getBoundingClientRect());
      if (!label.hidden) chrome.push(label.getBoundingClientRect());
      if (!tag.hidden && root.classList.contains('is-locked')) chrome.push(tag.getBoundingClientRect());
    }

    const obstacles = [
      ...chrome.map((rect) => ({ rect, gap: 4 })),
      ...prompts.map((rect) => ({ rect, gap: LABEL_OVERLAP_MARGIN_PX })),
    ].filter(({ rect }) => rect.right > rect.left && rect.bottom > rect.top);
    const placeAt = (x: number) => {
      const row = { ...base, left: base.left + x, right: base.right + x };
      if (row.left < 4 || row.right > window.innerWidth - 4) return undefined;
      const column = obstacles.filter(({ rect, gap }) => rect.left <= row.right + gap && rect.right >= row.left - gap);
      const below = column.map(({ rect, gap }) => Math.ceil(rect.bottom + gap + 1 - row.top)).sort((a, b) => a - b);
      const above = column.map(({ rect, gap }) => Math.floor(rect.top - gap - 1 - row.bottom)).sort((a, b) => b - a);
      const y = [0, ...above.filter((dy) => dy < 0), ...below.filter((dy) => dy > 0)].find((dy) => {
        const moved = { ...row, top: row.top + dy, bottom: row.bottom + dy };
        return moved.top >= 4 && moved.bottom <= window.innerHeight - 4 &&
          !column.some(({ rect, gap }) => labelRectsOverlap(moved, rect, gap));
      });
      return y === undefined ? undefined : { x, y };
    };
    const centered = placeAt(0);
    if (centered || !clearFlakWarning) return centered;

    const warning = this.flakWarnEl.getBoundingClientRect();
    const offsets = [Math.floor(warning.left - 5 - base.right), Math.ceil(warning.right + 5 - base.left)];
    offsets.sort((a, b) => Math.abs(a) - Math.abs(b));
    return placeAt(offsets[0]!) ?? placeAt(offsets[1]!);
  }

  private layoutBombSightAndTip(
    overlay: HudOverlayData,
    releaseReady: boolean,
    touch: boolean,
    controls: readonly HudLabelRect[],
    chromeRects: readonly HudLabelRect[],
  ): { tip: DOMRect | null; bombLabel: DOMRect | null } {
    const { bombSight: sight } = overlay;
    const piave = overlay.primaryObjectives.some(({ id }) => id === 'bridge');
    const depot = overlay.state === 'PROLOGUE_HANGAR_ATTACK' && sight;
    let labelX = '50vw';
    let labelY = '14vh + 20px';
    if (depot && document.body.classList.contains('is-touch')) {
      // The label is centered on x and ends 16px above y. Leave 8px beside the pause button or task.
      if (this.radioEl.classList.contains('is-visible')) {
        labelX = '100vw - max(14px, env(safe-area-inset-right)) - 50px - 50%';
        labelY = '40px';
      } else {
        labelX = 'max(50vw, max(14px, env(safe-area-inset-left)) + 256px + 50%)';
        labelY = 'max(14vh + 20px, 67px)';
      }
    } else if (depot) {
      labelX = 'max(50vw, var(--hud-compass-left) + var(--hud-compass-width) + 8px + 50%)';
    }
    const suffolk = touch && overlay.state === 'SUFFOLK_DIVE_BOMB';
    if (suffolk) {
      labelX = 'max(14px, env(safe-area-inset-left)) + 110px';
      labelY = '126px';
    }
    this.bombSightLabelEl.style.translate = sight && (depot || suffolk)
      ? `calc(${labelX} - ${sight.x}px) calc(${labelY} - ${sight.y}px)` : '';
    const label = sight ? this.bombSightLabelEl.getBoundingClientRect() : null;
    const avoidChrome = piave || (touch && sight?.showImpactDiamond);
    let hideRing = false;
    let hideLabel = false;

    const ring = avoidChrome && sight
      ? this.bombSightRingEl.getBoundingClientRect()
      : null;
    if (avoidChrome && label) {
      const obstacles = [...controls, ...chromeRects];
      if (suffolk) obstacles.push(this.flightEl.getBoundingClientRect());
      hideRing = Boolean(ring && (!sight?.onScreen || obstacles.some((rect) => labelRectsOverlap(ring, rect, 4))));
      hideLabel = hideRing || label.left < 0 || label.right > window.innerWidth || label.top < 0 ||
        label.bottom > window.innerHeight ||
        obstacles.some((rect) => labelRectsOverlap(label, rect, 4));
    }

    const bearing = piave && overlay.target && (releaseReady || sight?.showInFlightLabel)
      ? this.targetDiamondEl.getBoundingClientRect() : null;
    if (bearing && label && labelRectsOverlap(label, bearing, 4)) hideLabel = true;
    const danger = overlay.stall || overlay.flakWarning || overlay.outOfBounds || overlay.dead;
    const candidate = overlay.tip?.id === 'bombLock' ? null : overlay.tip?.id === 'flakLock'
      ? { ...overlay.tip, text: overlay.tip.text.replace('ALVO NO CONE · ', '') }
      : overlay.tip;
    const obscuredAim = suffolk && sight && !sight.released && !overlay.criticalTip &&
      !overlay.guidancePaused && !danger && !releaseReady && (!overlay.banner || candidate?.id === 'suffolkBomb')
      ? { id: 'suffolkBomb', text: 'Alinhe com o círculo' } : null;
    const inFlightFallback = piave && hideLabel && sight?.released && sight.showInFlightLabel &&
      !overlay.criticalTip && !overlay.guidancePaused && !danger && !releaseReady && !candidate
      ? { id: 'piaveInFlight', text: 'EM VOO' } : null;
    const tipForPhase = !overlay.guidancePaused && (overlay.criticalTip || (!danger && !releaseReady))
      ? (hideRing && obscuredAim) || candidate || inFlightFallback : null;
    const releaseFallback = hideLabel && releaseReady ? sight?.releaseCommand : null;
    this.updateTip(
      releaseFallback ? { id: 'bombLock', text: releaseFallback } : tipForPhase,
      sight?.showImpactDiamond || overlay.state === 'SUFFOLK_DIVE_BOMB',
      overlay.state === 'SUFFOLK_CLEARANCE',
    );
    this.tipEl.style.translate = '';
    let tip = this.tipEl.classList.contains('is-visible') && !overlay.spotter?.active
      ? this.tipEl.getBoundingClientRect()
      : null;
    if (tip && bearing && (releaseFallback || inFlightFallback) && labelRectsOverlap(tip, bearing, 4)) {
      const obstacles = [...controls, ...chromeRects, this.reticleCenterRect()];
      const { left, right, top, width, height } = tip;
      const offsets = [bearing.right + 6 - left, bearing.left - 6 - right];
      const dx = offsets.sort((a, b) => Math.abs(a) - Math.abs(b)).find((x) => {
        const moved = new DOMRect(left + x, top, width, height);
        return moved.left >= 4 && moved.right <= window.innerWidth - 4 &&
          !obstacles.some((rect) => labelRectsOverlap(moved, rect, 4));
      });
      this.tipEl.style.translate = dx === undefined ? `0 ${bearing.top - tip.bottom - 6}px` : `${dx}px 0`;
      tip = this.tipEl.getBoundingClientRect();
    }
    if (avoidChrome && tip && label) {
      if (!hideRing && ring && labelRectsOverlap(ring, tip, 4)) {
        hideRing = true;
        if (obscuredAim) {
          this.updateTip(obscuredAim, true);
          tip = this.tipEl.getBoundingClientRect();
        }
      }
      hideLabel ||= hideRing || labelRectsOverlap(label, tip, 4);
    }
    if (depot) {
      hideRing ||= !depot.onScreen;
      hideLabel = false;
    }
    this.bombSightRingEl.classList.toggle('is-under-chrome', hideRing);
    this.bombSightLabelEl.classList.toggle('is-under-chrome', hideLabel);
    return { tip, bombLabel: hideLabel ? null : label };
  }

  private updateOutOfBounds(overlay: HudOverlayData, playerYawDeg: number): void {
    const visible = overlay.outOfBounds && !overlay.dead && !overlay.spotter?.active;
    const countdown = Math.max(0, overlay.outOfBoundsCountdownSec).toFixed(1);
    const hdg = Math.round(((overlay.returnHeadingDeg % 360) + 360) % 360);
    const key = visible ? `${countdown}:${hdg}` : '';
    if (key !== this.lastOobKey) {
      this.lastOobKey = key;
      this.oobEl.classList.toggle('is-visible', visible);
      if (visible) {
        const hdgStr = String(hdg === 360 ? 0 : hdg).padStart(3, '0');
        this.oobDetailEl.textContent = `RETORNE EM ${countdown}s · RUMO ${hdgStr}°`;
      }
    }
    if (!visible) return;
    // Screen-space turn arrow: player forward is local -Z rotated by yawDeg, screen right is forward x up.
    const yawRad = (playerYawDeg * Math.PI) / 180;
    const fx = -Math.sin(yawRad);
    const fz = -Math.cos(yawRad);
    const retRad = (overlay.returnHeadingDeg * Math.PI) / 180;
    const tx = Math.sin(retRad);
    const tz = Math.cos(retRad);
    const dotRight = tx * -fz + tz * fx;
    const dotFwd = tx * fx + tz * fz;
    const relDeg = Math.round((Math.atan2(dotRight, dotFwd) * 180) / Math.PI);
    if (relDeg !== this.lastOobArrowDeg) {
      this.lastOobArrowDeg = relDeg;
      this.oobArrowEl.style.transform = `rotate(${relDeg}deg)`;
    }
  }


  private updateGunSight(sight: HudGunSight | null): void {
    this.gunSightEl.classList.toggle('is-visible', sight !== null);
    this.gunSightEl.classList.toggle('is-aligned', Boolean(sight?.aligned));
    if (!sight) return;
    if (this.gunSightLabelEl.textContent !== sight.label) this.gunSightLabelEl.textContent = sight.label;
    const x = Math.round(sight.x * 2) / 2;
    const y = Math.round(sight.y * 2) / 2;
    if (x !== this.lastGunSightX || y !== this.lastGunSightY) {
      this.lastGunSightX = x;
      this.lastGunSightY = y;
      this.gunSightEl.style.setProperty('--sight-y', `${y}px`);
      this.gunSightEl.style.setProperty('--sight-x', `${x}px`);
      this.gunSightEl.classList.toggle('is-central', Math.abs(y - window.innerHeight / 2) <= 46 &&
        Math.abs(x - window.innerWidth / 2) <= 92);
      this.gunSightEl.classList.toggle('is-low', y >= window.innerHeight - 200);
      this.gunSightEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    }
  }

  private updateWorldBrackets(
    pool: PooledBracket[],
    items: readonly HudWorldBracket[],
    showDistance: boolean,
    hideText = false,
    aimLockId?: string,
  ): void {
    const recon = pool === this.spotterBracketPool && items.length > 0;
    const footerTop = recon ? this.spotterFooter.getBoundingClientRect().top : Infinity;
    for (let i = 0; i < pool.length; i += 1) {
      const slot = pool[i]!;
      const item = items[i];
      if (!item) {
        if (slot.lastKey !== '') {
          slot.lastKey = '';
          slot.root.classList.remove('is-visible', 'is-locked', 'is-bridge');
        }
        continue;
      }
      const distText = showDistance ? `${item.label} · ${formatDistance(item.distanceM)}` : item.label;
      const hideTag = hideText || item.id === aimLockId;
      const key = `${item.id}:${item.kind}:${hideTag}:${item.locked ? '1' : '0'}:${hideText}:${distText}`;
      if (key !== slot.lastKey) {
        slot.lastKey = key;
        slot.root.classList.add('is-visible');
        slot.root.classList.toggle('is-locked', item.locked);
        slot.root.classList.toggle('is-bridge', item.kind === 'bridge');
        slot.label.hidden = hideText;
        slot.tag.hidden = hideTag;
        slot.label.textContent = distText;
      }
      const x = Math.round(item.x * 2) / 2;
      const below = item.y + 18 > footerTop;
      if (recon) {
        slot.root.classList.add('is-visible');
        slot.root.classList.toggle('is-below', below);
      }
      const y = Math.round((below ? Math.min(item.y, footerTop - 10) : item.y) * 2) / 2;
      if (x !== slot.lastX || y !== slot.lastY) {
        slot.lastX = x;
        slot.lastY = y;
        slot.root.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      }
    }
  }

  private updateSpotter(
    spotter: HudSpotterOverlay | null,
    inputMode: InputMode = 'keyboard',
    brand: ControllerBrand = 'generic',
  ): void {
    const active = Boolean(spotter?.active);
    if (active !== this.lastSpotterActive) {
      this.lastSpotterActive = active;
      this.root.classList.toggle('is-spotter-active', active);
      this.spotterEl.classList.toggle('is-visible', active);
    }
    if (!active || !spotter) {
      this.updateWorldBrackets(this.spotterBracketPool, [], false);
      return;
    }
    const skipLabel = inputMode === 'gamepad'
      ? `${getControlBindings({ mode: 'gamepad', brand }).tokens.back} · PULAR`
      : 'PULAR';
    if (this.spotterSkipBtn.textContent !== skipLabel) {
      this.spotterSkipBtn.textContent = skipLabel;
    }
    if (this.spotterSubtitleEl.textContent !== spotter.subtitle) {
      this.spotterSubtitleEl.textContent = spotter.subtitle;
    }
    const pct = Math.round(Math.max(0, Math.min(1, spotter.progress)) * 100);
    if (pct !== this.lastSpotterPct) {
      this.lastSpotterPct = pct;
      this.spotterProgressFillEl.style.width = `${pct}%`;
    }
    this.updateWorldBrackets(this.spotterBracketPool, spotter.brackets, false);
    const occupied: HudLabelRect[] = [];
    const caption = this.spotterSubtitleEl.getBoundingClientRect();
    if (caption.width && caption.height) occupied.push(caption);
    for (const { root, box, label } of this.spotterBracketPool) {
      if (!root.classList.contains('is-visible')) continue;
      const bounds = [box.getBoundingClientRect(), label.getBoundingClientRect()];
      if (bounds.some((rect) => occupied.some((other) => labelRectsOverlap(rect, other, 2)))) {
        root.classList.remove('is-visible');
      } else {
        occupied.push(...bounds);
      }
    }
  }

  private updateTip(tip: { id: string; text: string } | null, bombing = false, clearance = false): void {
    const key = tip ? `${tip.id}:${tip.text}:${bombing}:${clearance}` : '';
    if (key === this.lastTipKey) return;
    this.lastTipKey = key;
    this.tipEl.classList.toggle('is-visible', tip !== null);
    this.tipEl.classList.toggle('is-bomb-guidance', tip !== null && bombing);
    this.tipEl.classList.toggle('is-clearance-guidance', tip !== null && clearance);
    this.tipEl.textContent = tip?.text ?? '';
  }

  private updateBombSight(sight: HudBombSight | null, highlighted: boolean): void {
    const label = sight ? bombSightLabelText(sight, highlighted) : '';
    const key = sight
      ? `${sight.onScreen}:${highlighted}:${sight.released}:${Boolean(sight.showImpactDiamond)}:${label}`
      : '';
    if (key !== this.lastBombSightKey) {
      this.lastBombSightKey = key;
      this.bombSightEl.classList.toggle('is-visible', sight !== null);
      this.bombSightEl.classList.toggle('has-impact-diamond', Boolean(sight?.showImpactDiamond));
      if (sight) {
        this.bombSightEl.classList.toggle('is-onscreen', sight.onScreen);
        this.bombSightEl.classList.toggle('is-offscreen', !sight.onScreen);
        this.bombSightEl.classList.toggle('is-on-target', highlighted);
        this.bombSightEl.classList.toggle('is-released', sight.released);
        this.bombSightEl.classList.toggle('is-in-flight', Boolean(sight.showInFlightLabel));
        this.bombSightLabelEl.textContent = label;
      }
    }
    if (!sight) return;
    const x = Math.round(sight.x * 2) / 2;
    const y = Math.round(sight.y * 2) / 2;
    if (x !== this.lastBombSightX || y !== this.lastBombSightY) {
      this.lastBombSightX = x;
      this.lastBombSightY = y;
      this.bombSightEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    }
  }

  private updateTarget(target: HudTargetMarker | null): void {
    const key = target
      ? `${target.onScreen ? 'on' : 'off'}:${target.locked ? 'lock' : 'free'}:${target.labelHidden ? 'nolabel' : 'label'}:${target.label ?? ''}:${formatDistance(target.distanceM)}:${target.labelTopOffset ?? ''}`
      : '';
    if (key !== this.lastTargetKey) {
      this.lastTargetKey = key;
      this.targetEl.classList.toggle('is-visible', target !== null);
      if (target) {
        this.targetEl.classList.toggle('is-onscreen', target.onScreen);
        this.targetEl.classList.toggle('is-offscreen', !target.onScreen);
        this.targetEl.classList.toggle('is-locked', target.locked);
        this.targetEl.classList.toggle('is-label-suppressed', target.labelHidden);
        this.targetLabelEl.textContent = targetLabelText(target.distanceM, target.label);
        this.targetLabelEl.style.top = target.labelTopOffset === undefined ? '' : `${target.labelTopOffset}px`;
      }
    }
    if (!target) return;

    const x = Math.round(target.x * 2) / 2;
    const y = Math.round(target.y * 2) / 2;
    if (x !== this.lastTargetX || y !== this.lastTargetY) {
      this.lastTargetX = x;
      this.lastTargetY = y;
      this.targetEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    }
    if (!target.onScreen) {
      const angle = Math.round(target.angleRad * 100) / 100;
      if (angle !== this.lastTargetAngle) {
        this.lastTargetAngle = angle;
        this.targetArrowEl.style.transform = `translate(-50%, -50%) rotate(${angle}rad)`;
      }
    }
  }

  private updateWaypoint(waypoint: HudWaypoint | null, suzzaraApproach: boolean): void {
    const key = waypoint
      ? `${waypoint.variant ?? ''}:${waypoint.onScreen ? 'on' : 'off'}:${waypoint.label}:${formatDistance(waypoint.distanceM)}:${waypoint.labelHidden ? 'nolabel' : 'label'}`
      : '';
    if (key !== this.lastWaypointKey) {
      this.lastWaypointKey = key;
      this.waypointEl.classList.toggle('is-visible', waypoint !== null);
      this.waypointEl.classList.toggle('is-segunda', waypoint?.variant === 'segunda');
      if (waypoint) {
        this.waypointEl.classList.toggle('is-onscreen', waypoint.onScreen);
        this.waypointEl.classList.toggle('is-offscreen', !waypoint.onScreen);
        this.waypointEl.classList.toggle('is-label-suppressed', waypoint.labelHidden === true);
        this.waypointLabelEl.textContent = `${waypoint.label} · ${formatDistance(waypoint.distanceM)}`;
      }
    }
    if (!waypoint) return;
    const x = Math.round(waypoint.x * 2) / 2;
    const y = Math.round(waypoint.y * 2) / 2;
    if (x !== this.lastWaypointX || y !== this.lastWaypointY) {
      this.lastWaypointX = x;
      this.lastWaypointY = y;
      this.waypointEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    }
    if (!waypoint.onScreen) {
      const arrowAngle = waypoint.angleRad - (suzzaraApproach ? Math.PI / 2 : 0);
      const angle = Math.round(arrowAngle * 100) / 100;
      if (angle !== this.lastWaypointAngle) {
        this.lastWaypointAngle = angle;
        this.waypointArrowEl.style.transform = `translate(-50%, -50%) rotate(${angle}rad)`;
      }
    }
  }

  private updateSecondary(markers: readonly HudSecondaryMarker[]): void {
    for (let i = 0; i < this.secondaryPool.length; i += 1) {
      const slot = this.secondaryPool[i]!;
      const item = markers[i];
      if (!item) {
        if (slot.lastKey !== '') {
          slot.lastKey = '';
          slot.root.classList.remove('is-visible', 'is-locked', 'is-train', 'is-convoy');
        }
        continue;
      }
      const text = `${item.label} · ${formatDistance(item.distanceM)}`;
      const key = `${item.kind}:${item.locked ? '1' : '0'}:${text}`;
      if (key !== slot.lastKey) {
        slot.lastKey = key;
        slot.root.classList.add('is-visible');
        slot.root.classList.toggle('is-locked', item.locked);
        slot.root.classList.toggle('is-train', item.kind === 'train');
        slot.root.classList.toggle('is-convoy', item.kind === 'convoy');
        slot.label.textContent = text;
      }
      const x = Math.round(item.x * 2) / 2;
      const y = Math.round(item.y * 2) / 2;
      if (x !== slot.lastX || y !== slot.lastY) {
        slot.lastX = x;
        slot.lastY = y;
        slot.root.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      }
    }
  }
}
