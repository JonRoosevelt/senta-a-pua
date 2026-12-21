import type { WorldRenderState } from '../core/state.ts';
import type { DiscoveryGroupId } from '../mission/missionFlow.ts';
import {
  bombSightLabelText,
  DEFAULT_TARGET_LABEL,
  formatDistance,
  labelRectsOverlap,
  targetLabelText,
  touchControlRects,
  type HudAimLock,
  type HudBombSight,
  type HudOverlayData,
  type HudSecondaryMarker,
  type HudSecondaryReveal,
  type HudSpotterOverlay,
  type HudTargetMarker,
  type HudWaypoint,
  type HudWorldBracket,
} from './hudData.ts';
import { EMBLEM_ASSETS } from './briefingScript.ts';
import './hud.css';

const PIXELS_PER_DEGREE = 3;
const PRIMARY_OBJECTIVE_ROWS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'takeoff', label: 'Decolar' },
  { id: 'form_up', label: 'Formação' },
  { id: 'navigate', label: 'Rumo ao Piave' },
  { id: 'bridge', label: 'Destruir a ponte' },
  { id: 'egress', label: 'Romper contato / retornar' },
];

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
  private lastHeading = Number.NaN;
  private lastThrottlePct = -1;
  private lastPitch = Number.NaN;

  private readonly stateLabelEl: HTMLDivElement;
  private readonly objectiveRows = new Map<string, { row: HTMLDivElement; mark: HTMLSpanElement; detail: HTMLSpanElement }>();
  private readonly objectiveListEl: HTMLDivElement;
  private objectiveRowSig = PRIMARY_OBJECTIVE_ROWS.map((d) => d.id).join(',');
  private readonly secondarySectionEl: HTMLDivElement;
  private readonly secondaryListEl: HTMLDivElement;
  private readonly secondaryRows = new Map<
    DiscoveryGroupId,
    {
      root: HTMLDivElement;
      name: HTMLSpanElement;
      count: HTMLSpanElement;
      discoverySeq: number;
    }
  >();
  private readonly speedEl: HTMLSpanElement;
  private readonly altEl: HTMLSpanElement;
  private readonly hullEl: HTMLSpanElement;
  private readonly hullFill: HTMLDivElement;
  private readonly pilotsPipsEl: HTMLSpanElement;
  private readonly attemptsPipsEl: HTMLSpanElement;
  private readonly flightEl: HTMLDivElement;
  private readonly ammoEl: HTMLSpanElement;
  private readonly ammoElRow: HTMLDivElement;
  private readonly bombCells: HTMLSpanElement[] = [];
  private readonly radioEl: HTMLDivElement;
  private readonly radioTextEl: HTMLSpanElement;
  private readonly targetEl: HTMLDivElement;
  private readonly targetArrowEl: HTMLDivElement;
  private readonly targetDiamondEl: HTMLDivElement;
  private readonly targetLabelEl: HTMLDivElement;
  private readonly bombSightEl: HTMLDivElement;
  private readonly bombSightRingEl: HTMLDivElement;
  private readonly bombSightLabelEl: HTMLDivElement;
  private readonly flakWarnEl: HTMLSpanElement;
  private readonly stallWarnEl: HTMLSpanElement;
  private readonly deadEl: HTMLDivElement;
  private readonly hitEl: HTMLDivElement;
  private readonly aimLockEl: HTMLDivElement;
  private readonly aimLockTagEl: HTMLDivElement;
  private readonly flakBracketPool: PooledBracket[] = [];
  private readonly secondaryPool: PooledBracket[] = [];
  private readonly waypointEl: HTMLDivElement;
  private readonly waypointArrowEl: HTMLDivElement;
  private readonly waypointLabelEl: HTMLDivElement;
  private waypointLabelOffset = 0;
  private readonly spotterEl: HTMLDivElement;
  private readonly spotterSubtitleEl: HTMLDivElement;
  private readonly spotterProgressFillEl: HTMLDivElement;
  private readonly spotterBracketPool: PooledBracket[] = [];
  private readonly tipEl: HTMLDivElement;
  private readonly hintEl: HTMLDivElement;
  private readonly bannerEl: HTMLDivElement;
  private readonly bannerTitleEl: HTMLDivElement;
  private readonly bannerTextEl: HTMLDivElement;
  private readonly oobEl: HTMLDivElement;
  private readonly oobArrowEl: HTMLDivElement;
  private readonly oobDetailEl: HTMLDivElement;
  private readonly muteEl: HTMLDivElement;
  private lastBannerSeq = -1;
  private lastOobKey = '';
  private lastOobArrowDeg = Number.NaN;
  private lastMuted = false;
  private lastAimLockKey = '';
  private lastSpotterActive = false;
  private lastSpotterPct = -1;
  private lastTipKey = '';
  private lastControlsHint = '';

  private lastStateLabel = '';
  private lastObjectivesKey = '';
  private lastSecondaryRevealsKey = '';
  private lastPilotsKey = '';
  private lastSpeed = Number.NaN;
  private lastAlt = Number.NaN;
  private lastHullPct = -1;
  private lastAmmo = -1;
  private lastBombs = -1;
  private lastRadioKey = '';
  private lastFlakWarn = false;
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
      '<span class="hud-horizon-center"><span class="hud-horizon-pip"></span></span>' +
      '<span class="hud-horizon-wing"></span>';
    this.pitchContainer.appendChild(horizon);
    reticle.appendChild(this.pitchContainer);
    this.aimLockEl = el('div', 'hud-aim-lock');
    const lockRing = el('div', 'hud-aim-lock-ring');
    this.aimLockTagEl = el('div', 'hud-aim-lock-tag', 'EM MIRA');
    this.aimLockEl.append(lockRing, this.aimLockTagEl);
    reticle.appendChild(this.aimLockEl);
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

    const stateWrap = el('div', 'hud-state');
    this.stateLabelEl = el('div', 'hud-state-label', 'DECOLAGEM');
    const stateHead = el('div', 'hud-state-head');
    const stateEmblem = document.createElement('img');
    stateEmblem.className = 'hud-state-emblem';
    stateEmblem.src = EMBLEM_ASSETS.fabRoundel;
    stateEmblem.alt = '';
    stateEmblem.setAttribute('aria-hidden', 'true');
    stateEmblem.setAttribute('data-role', 'hud-state-emblem');
    stateHead.append(stateEmblem, this.stateLabelEl);
    const objTitle = el('div', 'hud-objectives-title', 'PRIMÁRIOS');
    const objList = el('div', 'hud-objectives');
    this.objectiveListEl = objList;
    for (const def of PRIMARY_OBJECTIVE_ROWS) {
      const row = el('div', 'hud-objective');
      const mark = el('span', 'hud-objective-mark', '☐');
      const label = el('span', 'hud-objective-label', def.label);
      const detail = el('span', 'hud-objective-detail', '');
      row.append(mark, label, detail);
      objList.appendChild(row);
      this.objectiveRows.set(def.id, { row, mark, detail });
    }
    this.secondarySectionEl = el('div', 'hud-secondary-section');
    this.secondarySectionEl.hidden = true;
    const secTitle = el(
      'div',
      'hud-objectives-title hud-objectives-title--secondary',
      'ALVOS DE OPORTUNIDADE',
    );
    this.secondaryListEl = el('div', 'hud-secondary-list');
    this.secondarySectionEl.append(secTitle, this.secondaryListEl);
    stateWrap.append(stateHead, objTitle, objList, this.secondarySectionEl);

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
    this.hintEl = el('div', 'hud-hint', 'S/W arfagem · A/D rolagem · Shift/F manete · Espaço metralhar · B/G bomba · Q/E olhar · Esc pausa');
    ordnance.append(this.ammoElRow, bombsRow, this.hintEl);

    this.radioEl = el('div', 'hud-radio');
    this.radioTextEl = el('span', 'hud-radio-text', '');
    this.radioEl.append(el('span', 'hud-radio-tag', '[RÁDIO]'), this.radioTextEl);

    const warning = el('div', 'hud-warning');
    this.flakWarnEl = el('span', 'hud-warning-item hud-warning--flak', '▲ FLAK');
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
    const spotterFooter = el('div', 'hud-spotter-footer');
    const spotterLeft = el('div', 'hud-spotter-copy');
    const progressBar = el('div', 'hud-spotter-progress');
    this.spotterProgressFillEl = el('div', 'hud-spotter-progress-fill');
    progressBar.appendChild(this.spotterProgressFillEl);
    this.spotterSubtitleEl = el('div', 'hud-spotter-subtitle', '');
    spotterLeft.append(progressBar, this.spotterSubtitleEl);
    const skipBtn = el('button', 'hud-spotter-skip', 'PULAR');
    skipBtn.type = 'button';
    skipBtn.setAttribute('aria-label', 'Pular reconhecimento');
    skipBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.options.onSkipRecon?.();
    });
    spotterFooter.append(spotterLeft, skipBtn);
    this.spotterEl.append(spotterTop, spotterBracketsLayer, spotterFooter);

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
      reticle,
      throttle,
      stateWrap,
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

  update(renderState: WorldRenderState, overlay?: HudOverlayData): void {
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

    if (overlay) this.updateOverlay(overlay, renderState.player.rotationDeg.y);
  }

  private updateOverlay(overlay: HudOverlayData, playerYawDeg: number): void {
    const stateKey = overlay.stateLabel;
    if (stateKey !== this.lastStateLabel) {
      this.lastStateLabel = stateKey;
      this.stateLabelEl.textContent = stateKey.toLocaleUpperCase('pt-BR');
    }

    const primaries = overlay.primaryObjectives;
    this.syncObjectiveRows(primaries);
    const activeIdx = primaries.findIndex((o) => !o.done);
    const activeId =
      activeIdx >= 0 ? primaries[activeIdx]!.id : primaries[primaries.length - 1]?.id ?? '';
    const objKey = `${activeId}|${primaries.map((o) => `${o.done ? '1' : '0'}:${o.detail}`).join('|')}`;
    if (objKey !== this.lastObjectivesKey) {
      this.lastObjectivesKey = objKey;
      for (const o of primaries) {
        const row = this.objectiveRows.get(o.id);
        if (!row) continue;
        row.row.classList.toggle('is-done', o.done);
        row.row.classList.toggle('is-active', o.id === activeId);
        row.mark.textContent = o.done ? '☑' : '☐';
        row.detail.textContent = o.detail;
      }
    }

    this.updateSecondaryReveals(overlay.secondaryReveals);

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

    const radioKey = overlay.radio ? `${overlay.radio.text}|${overlay.radio.remainingSec > 0.4 ? '1' : 'fade'}` : '';
    if (radioKey !== this.lastRadioKey) {
      this.lastRadioKey = radioKey;
      const visible = overlay.radio !== null && overlay.radio.remainingSec > 0;
      this.radioEl.classList.toggle('is-visible', visible);
      this.radioEl.classList.toggle('is-fading', visible && overlay.radio!.remainingSec <= 0.4);
      if (overlay.radio) this.radioTextEl.textContent = overlay.radio.text;
    }

    if (overlay.flakWarning !== this.lastFlakWarn) {
      this.lastFlakWarn = overlay.flakWarning;
      this.flakWarnEl.classList.toggle('is-visible', overlay.flakWarning);
    }
    if (overlay.stall !== this.lastStallWarn) {
      this.lastStallWarn = overlay.stall;
      this.stallWarnEl.classList.toggle('is-visible', overlay.stall);
    }

    const deadKey = overlay.dead ? overlay.respawnSec.toFixed(1) : '';
    if (deadKey !== this.lastDeadKey) {
      this.lastDeadKey = deadKey;
      this.deadEl.classList.toggle('is-visible', overlay.dead);
      if (overlay.dead) {
        this.deadEl.textContent = `P-47 ABATIDO · REINICIANDO EM ${overlay.respawnSec.toFixed(1)} s`;
      }
    }

    if (overlay.hitMarker !== this.lastHit) {
      this.lastHit = overlay.hitMarker;
      this.hitEl.classList.toggle('is-visible', overlay.hitMarker);
    }

    const bannerSeq = overlay.banner ? overlay.banner.seq : -1;
    if (bannerSeq !== this.lastBannerSeq) {
      this.lastBannerSeq = bannerSeq;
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

    if (overlay.muted !== this.lastMuted) {
      this.lastMuted = overlay.muted;
      this.muteEl.classList.toggle('is-visible', overlay.muted);
    }

    this.updateTarget(overlay.target);
    this.updateWaypoint(overlay.waypoint);
    this.updateSecondary(overlay.secondary);
    this.updateBombSight(overlay.bombSight);
    this.updateAimLock(overlay.aimLock);
    this.updateWorldBrackets(this.flakBracketPool, overlay.flakMarkers, true);
    this.updateSpotter(overlay.spotter);
    this.updateOutOfBounds(overlay, playerYawDeg);
    this.updateTip(
      overlay.tip,
      overlay.bombSight?.showImpactDiamond || overlay.state === 'SUFFOLK_DIVE_BOMB',
      overlay.state === 'SUFFOLK_CLEARANCE',
    );
    this.avoidMarkerCollisions(overlay);
    this.updateControlsHint(overlay.controlsHint);
  }

  private avoidMarkerCollisions(overlay: HudOverlayData): void {
    const tip = this.tipEl.classList.contains('is-visible') && !overlay.spotter?.active
      ? this.tipEl.getBoundingClientRect()
      : null;
    const bombLabel = this.avoidBombSightCollisions(overlay.bombSight, tip);
    if (!overlay.waypoint && !overlay.target) return;
    const touch = document.body.classList.contains('is-touch') &&
      !document.body.classList.contains('gamepad-active');
    const controls = touch ? touchControlRects(window.innerWidth, window.innerHeight) : [];

    const target = overlay.target;
    if (target) {
      const marker = { left: target.x - 15, right: target.x + 15, top: target.y - 15, bottom: target.y + 15 };
      const underControls = controls.some((rect) => labelRectsOverlap(marker, rect, 0));
      const label = this.targetLabelEl.getBoundingClientRect();
      this.targetEl.classList.toggle('is-under-controls', underControls);
      const bridgePrompt = (target.label ?? DEFAULT_TARGET_LABEL) === DEFAULT_TARGET_LABEL &&
        overlay.bombSight?.onTarget && !overlay.bombSight.released;
      this.targetDiamondEl.classList.toggle('is-under-bomb-prompt', Boolean(
        bridgePrompt && bombLabel &&
        labelRectsOverlap(this.targetDiamondEl.getBoundingClientRect(), bombLabel, 0)
      ));
      this.targetEl.classList.toggle('is-under-prompt', !target.labelHidden && (
        (tip !== null && labelRectsOverlap(label, tip)) ||
        (bombLabel !== null && labelRectsOverlap(label, bombLabel)) ||
        controls.some((rect) => labelRectsOverlap(label, rect))
      ));
    }

    const waypoint = overlay.waypoint;
    if (!waypoint || waypoint.labelHidden) return;
    const obstacles = [...controls];
    if (tip) obstacles.push(tip);
    if (overlay.banner) obstacles.push(this.bannerEl.getBoundingClientRect());
    if (overlay.bombSight?.showImpactDiamond && bombLabel) obstacles.push(bombLabel);
    const label = this.waypointLabelEl.getBoundingClientRect();
    const baseTop = label.top - this.waypointLabelOffset;
    const candidates = [
      0,
      waypoint.y - 14 - label.height - baseTop,
      ...obstacles.map((rect) => rect.bottom + 8 - baseTop),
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

  private avoidBombSightCollisions(sight: HudBombSight | null, tip: DOMRect | null): DOMRect | null {
    let hideRing = false;
    let hideLabel = false;
    const label = sight ? this.bombSightLabelEl.getBoundingClientRect() : null;
    if (sight?.showImpactDiamond && label && document.body.matches('.is-touch.touch-active:not(.gamepad-active)')) {
      const controls = document.querySelectorAll(
        '.touch-controls :is(.touch-stick, .touch-stick-label, .touch-throttle, .touch-throttle-label, .touch-btn)',
      );
      const obstacles = Array.from(controls, (control) => control.getBoundingClientRect());
      if (tip) obstacles.push(tip);
      const ring = this.bombSightRingEl.getBoundingClientRect();
      hideRing = !sight.onScreen || obstacles.some((rect) => labelRectsOverlap(ring, rect, 4));
      hideLabel = hideRing || label.left < 0 || label.right > window.innerWidth || label.top < 0 ||
        obstacles.some((rect) => labelRectsOverlap(label, rect, 4));
    }
    this.bombSightRingEl.classList.toggle('is-under-chrome', hideRing);
    this.bombSightLabelEl.classList.toggle('is-under-chrome', hideLabel);
    return hideLabel ? null : label;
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

  private updateControlsHint(text: string): void {
    if (text === this.lastControlsHint) return;
    this.lastControlsHint = text;
    this.hintEl.textContent = text;
  }

  private updateAimLock(lock: HudAimLock | null): void {
    const key = lock ? `${lock.id}:${lock.firing ? '1' : '0'}` : '';
    if (key === this.lastAimLockKey) return;
    this.lastAimLockKey = key;
    this.aimLockEl.classList.toggle('is-visible', lock !== null);
    this.aimLockEl.classList.toggle('is-firing', Boolean(lock?.firing));
    if (lock) {
      this.aimLockTagEl.textContent = 'EM MIRA';
    }
  }

  private updateWorldBrackets(
    pool: PooledBracket[],
    items: readonly HudWorldBracket[],
    showDistance: boolean,
  ): void {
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
      const key = `${item.id}:${item.kind}:${item.locked ? '1' : '0'}:${distText}`;
      if (key !== slot.lastKey) {
        slot.lastKey = key;
        slot.root.classList.add('is-visible');
        slot.root.classList.toggle('is-locked', item.locked);
        slot.root.classList.toggle('is-bridge', item.kind === 'bridge');
        slot.label.textContent = distText;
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

  private updateSpotter(spotter: HudSpotterOverlay | null): void {
    const active = Boolean(spotter?.active);
    if (active !== this.lastSpotterActive) {
      this.lastSpotterActive = active;
      this.root.classList.toggle('is-spotter-active', active);
      this.spotterEl.classList.toggle('is-visible', active);
      if (spotter) {
        this.spotterSubtitleEl.textContent = spotter.subtitle;
      }
    }
    if (!active || !spotter) {
      this.updateWorldBrackets(this.spotterBracketPool, [], false);
      return;
    }
    const pct = Math.round(Math.max(0, Math.min(1, spotter.progress)) * 100);
    if (pct !== this.lastSpotterPct) {
      this.lastSpotterPct = pct;
      this.spotterProgressFillEl.style.width = `${pct}%`;
    }
    this.updateWorldBrackets(this.spotterBracketPool, spotter.brackets, false);
  }

  private updateTip(tip: { id: string; text: string } | null, bombing = false, clearance = false): void {
    const key = tip ? `${tip.id}:${tip.text}:${bombing}:${clearance}` : '';
    if (key === this.lastTipKey) return;
    this.lastTipKey = key;
    this.tipEl.classList.toggle('is-visible', tip !== null);
    this.tipEl.classList.toggle('is-bomb-guidance', tip !== null && bombing);
    this.tipEl.classList.toggle('is-clearance-guidance', tip !== null && clearance);
    if (tip) {
      this.tipEl.textContent = tip.text;
    }
  }

  private updateBombSight(sight: HudBombSight | null): void {
    const key = sight
      ? `${sight.onScreen ? 'on' : 'off'}:${sight.onTarget ? 'hit' : 'miss'}:${sight.released ? 'rel' : 'rdy'}:${sight.timeSec.toFixed(1)}:${Boolean(sight.showImpactDiamond)}`
      : '';
    if (key !== this.lastBombSightKey) {
      this.lastBombSightKey = key;
      this.bombSightEl.classList.toggle('is-visible', sight !== null);
      this.bombSightEl.classList.toggle('has-impact-diamond', Boolean(sight?.showImpactDiamond));
      if (sight) {
        this.bombSightEl.classList.toggle('is-onscreen', sight.onScreen);
        this.bombSightEl.classList.toggle('is-offscreen', !sight.onScreen);
        this.bombSightEl.classList.toggle('is-on-target', sight.onTarget);
        this.bombSightEl.classList.toggle('is-released', sight.released);
        this.bombSightLabelEl.textContent = bombSightLabelText(sight);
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
      ? `${target.onScreen ? 'on' : 'off'}:${target.locked ? 'lock' : 'free'}:${target.labelHidden ? 'nolabel' : 'label'}:${target.label ?? ''}:${formatDistance(target.distanceM)}`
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

  private updateWaypoint(waypoint: HudWaypoint | null): void {
    const key = waypoint
      ? `${waypoint.onScreen ? 'on' : 'off'}:${waypoint.label}:${formatDistance(waypoint.distanceM)}:${waypoint.labelHidden ? 'nolabel' : 'label'}`
      : '';
    if (key !== this.lastWaypointKey) {
      this.lastWaypointKey = key;
      this.waypointEl.classList.toggle('is-visible', waypoint !== null);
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
      const angle = Math.round(waypoint.angleRad * 100) / 100;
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

  private syncObjectiveRows(primaries: HudOverlayData['primaryObjectives']): void {
    const sig = primaries.map((o) => o.id).join(',');
    if (sig === this.objectiveRowSig) return;
    this.objectiveRowSig = sig;
    this.objectiveRows.clear();
    this.objectiveListEl.innerHTML = '';
    for (const def of primaries) {
      const row = el('div', 'hud-objective');
      const mark = el('span', 'hud-objective-mark', '☐');
      const label = el('span', 'hud-objective-label', def.label);
      const detail = el('span', 'hud-objective-detail', def.detail);
      row.append(mark, label, detail);
      this.objectiveListEl.appendChild(row);
      this.objectiveRows.set(def.id, { row, mark, detail });
    }
    this.lastObjectivesKey = '';
  }

  private updateSecondaryReveals(reveals: readonly HudSecondaryReveal[]): void {
    const key = reveals
      .map((r) => `${r.id}:${r.countLabel}:${r.done ? 'd' : '-'}:${r.missed ? 'm' : '-'}:${r.isNew ? 'n' : '-'}:${r.discoverySeq}`)
      .join('|');
    if (key === this.lastSecondaryRevealsKey) return;
    this.lastSecondaryRevealsKey = key;

    const activeIds = new Set<DiscoveryGroupId>(reveals.map((r) => r.id));
    for (const [id, slot] of this.secondaryRows) {
      if (activeIds.has(id)) continue;
      slot.root.remove();
      this.secondaryRows.delete(id);
    }

    reveals.forEach((reveal, index) => {
      let slot = this.secondaryRows.get(reveal.id);
      const created = !slot;
      if (!slot) {
        const root = el('div', 'hud-secondary-row');
        root.dataset.sec = reveal.id;
        const mark = el('span', 'hud-secondary-mark', '▸');
        const name = el('span', 'hud-secondary-name', reveal.label);
        const badge = el('span', 'hud-secondary-badge', 'NOVO ALVO');
        const count = el('span', 'hud-secondary-count', reveal.countLabel);
        root.append(mark, name, badge, count);
        root.addEventListener('animationend', () => root.classList.remove('is-flash'));
        slot = { root, name, count, discoverySeq: 0 };
        this.secondaryRows.set(reveal.id, slot);
      }
      const nextEl = this.secondaryListEl.children[index] ?? null;
      if (nextEl !== slot.root) this.secondaryListEl.insertBefore(slot.root, nextEl);
      if (slot.name.textContent !== reveal.label) slot.name.textContent = reveal.label;
      if (slot.count.textContent !== reveal.countLabel) slot.count.textContent = reveal.countLabel;
      if ((created || slot.discoverySeq !== reveal.discoverySeq) && reveal.isNew) {
        slot.root.classList.remove('is-flash');
        void slot.root.offsetWidth;
        slot.root.classList.add('is-flash');
      }
      slot.discoverySeq = reveal.discoverySeq;
      slot.root.classList.toggle('is-new', reveal.isNew);
      slot.root.classList.toggle('is-done', reveal.done);
      slot.root.classList.toggle('is-missed', reveal.missed && !reveal.done);
    });

    this.secondarySectionEl.hidden = reveals.length === 0;
  }
}
