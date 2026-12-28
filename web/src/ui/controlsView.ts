import {
  flightSchemeLabel,
  getControlBindings,
  sampleGamepadLiveHighlights,
  type ControllerBrand,
  type FlightControlScheme,
  type GamepadControlId,
  type GamepadLike,
  type InputMode,
} from '../core/input.ts';

export interface ControlsViewSnapshot {
  activeMode: InputMode;
  brand: ControllerBrand;
  connected: boolean;
  recognizedMapping: boolean;
  appliedScheme: FlightControlScheme;
  appliedInvertPitch: boolean;
  muted: boolean;
  chapter: string;
  pauseInstruction?: string;
  openedFromPause: boolean;
}

export interface ControlsViewCallbacks {
  onApply: (next: { scheme: FlightControlScheme; invertPitch: boolean; restoreDefaults?: boolean }) => void;
  onRestoreDefaults?: () => void;
  onToggleSound: () => void;
  onBack: () => void;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function q<T extends HTMLElement>(root: HTMLElement, selector: string): T {
  const node = root.querySelector(selector);
  if (!node) throw new Error(`Missing controls view node: ${selector}`);
  return node as T;
}

export class ControlsSettingsView {
  readonly root: HTMLDivElement;
  private readonly statusTextEl: HTMLSpanElement;
  private readonly disconnectBadgeEl: HTMLSpanElement;
  private readonly pauseNoteEl: HTMLParagraphElement;
  private readonly previewBannerEl: HTMLDivElement;
  private readonly inspectTabs: Record<InputMode, HTMLButtonElement>;
  private readonly schemeBtns: Record<FlightControlScheme, HTMLButtonElement>;
  private readonly invertBtn: HTMLButtonElement;
  private readonly soundBtn: HTMLButtonElement;
  private readonly diagramWrapEl: HTMLDivElement;
  private readonly diagramSvgEl: SVGSVGElement;
  private readonly diagramCaptionEl: HTMLDivElement;
  private readonly bindingsListEl: HTMLDivElement;
  private readonly usbHostEl: HTMLDivElement;
  private readonly usbNoteEl: HTMLParagraphElement;
  private readonly applyBtn: HTMLButtonElement;
  private readonly restoreBtn: HTMLButtonElement;
  private readonly backBtn: HTMLButtonElement;
  private readonly promptEl: HTMLDivElement;

  private inspectMode: InputMode = 'gamepad';
  private previewScheme: FlightControlScheme = 'classic';
  private previewInvertPitch = false;
  private previewRestorePending = false;
  private snapshot: ControlsViewSnapshot = {
    activeMode: 'keyboard',
    brand: 'generic',
    connected: false,
    recognizedMapping: true,
    appliedScheme: 'classic',
    appliedInvertPitch: false,
    muted: false,
    chapter: 'piave',
    openedFromPause: false,
  };
  private lastActiveHighlights = new Set<GamepadControlId>();
  private lastRenderKey = '';

  constructor(private readonly callbacks: ControlsViewCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'screen screen--settings';
    this.root.dataset.screen = 'settings';
    this.root.hidden = true;
    this.root.innerHTML = `
      <section class="screen-card settings-card" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <header class="settings-header">
          <div>
            <div class="screen-eyebrow">CONFIGURAÇÕES · CONTROLES</div>
            <h1 class="screen-title settings-title" id="settings-title">Controles</h1>
          </div>
          <div class="settings-active-status" aria-live="polite">
            <span class="settings-status-label">Entrada em uso:</span>
            <strong class="settings-status-value" data-role="settings-active-mode">Teclado e mouse</strong>
            <span class="settings-status-badge" data-role="settings-disconnected-badge" hidden>Controle desconectado</span>
          </div>
        </header>
        <p class="settings-pause-instruction" data-role="settings-pause-instruction" hidden></p>

        <div class="settings-toolbar">
          <div class="settings-group" role="group" aria-label="Inspecionar dispositivo">
            <span class="settings-group-label">Visualizar layout</span>
            <div class="settings-segmented" data-nav-layout="row" data-nav-selector="inspect">
              <button type="button" class="screen-btn settings-seg-btn" data-action="settings-inspect" data-inspect="keyboard" aria-pressed="false">Teclado e mouse</button>
              <button type="button" class="screen-btn settings-seg-btn" data-action="settings-inspect" data-inspect="gamepad" aria-pressed="false">Controle</button>
              <button type="button" class="screen-btn settings-seg-btn" data-action="settings-inspect" data-inspect="touch" aria-pressed="false">Toque</button>
            </div>
          </div>

          <div class="settings-group" role="group" aria-label="Esquema de voo">
            <span class="settings-group-label">Esquema de voo</span>
            <div class="settings-segmented" data-nav-layout="row" data-nav-selector="scheme">
              <button type="button" class="screen-btn settings-seg-btn" data-action="settings-scheme" data-scheme="classic" aria-pressed="true">Clássico</button>
              <button type="button" class="screen-btn settings-seg-btn" data-action="settings-scheme" data-scheme="arcade" aria-pressed="false">Arcade</button>
            </div>
          </div>

          <div class="settings-group settings-toggles" data-nav-layout="row">
            <button type="button" class="screen-btn settings-toggle-btn" data-action="settings-invert" data-role="settings-invert" aria-pressed="false">Inverter arfagem: NÃO</button>
            <button type="button" class="screen-btn settings-toggle-btn" data-action="settings-sound" data-role="settings-sound" aria-pressed="false">Som: LIGADO</button>
          </div>
        </div>

        <div class="settings-preview-banner" data-role="settings-preview-banner" role="status" hidden>
          Prévia ativa — confirme em Aplicar para salvar ou Voltar para descartar.
        </div>

        <div class="settings-body">
          <div class="settings-diagram-col" data-role="settings-diagram-col">
            <div class="settings-diagram-caption" data-role="settings-diagram-caption"></div>
            <svg class="controller-diagram" viewBox="0 0 880 336" role="img" aria-hidden="true">
              <!-- Leader lines connecting callouts to controller parts -->
              <g class="pad-leaders">
                <line x1="252" y1="44" x2="296" y2="44" />
                <line x1="252" y1="68" x2="290" y2="68" />
                <line x1="584" y1="44" x2="628" y2="44" />
                <line x1="590" y1="68" x2="628" y2="68" />
                <line x1="440" y1="26" x2="440" y2="104" />
                <line x1="548" y1="114" x2="628" y2="114" />
                <line x1="576" y1="140" x2="628" y2="140" />
                <polyline points="548,166 594,166 628,168" />
                <polyline points="508,152 508,196 628,196" />
                <polyline points="348,154 348,266 258,284" />
                <polyline points="382,212 382,312 262,312" />
                <polyline points="472,206 472,290 738,290" />
              </g>

              <!-- Triggers & Bumpers -->
              <g class="pad-part" data-control-id="lt">
                <rect x="296" y="34" width="60" height="20" rx="5" />
                <text x="326" y="48" text-anchor="middle" data-callout="lt-key">LT</text>
              </g>
              <g class="pad-part" data-control-id="lb">
                <rect x="290" y="58" width="68" height="20" rx="5" />
                <text x="324" y="72" text-anchor="middle" data-callout="lb-key">LB</text>
              </g>
              <g class="pad-part" data-control-id="rt">
                <rect x="524" y="34" width="60" height="20" rx="5" />
                <text x="554" y="48" text-anchor="middle" data-callout="rt-key">RT</text>
              </g>
              <g class="pad-part" data-control-id="rb">
                <rect x="522" y="58" width="68" height="20" rx="5" />
                <text x="556" y="72" text-anchor="middle" data-callout="rb-key">RB</text>
              </g>

              <!-- Controller Body -->
              <path class="pad-body" d="M326 84 C362 80, 518 80, 554 84 C592 89, 616 122, 614 176 C612 216, 592 246, 568 246 C548 246, 526 220, 504 202 L376 202 C354 220, 332 246, 312 246 C288 246, 268 216, 266 176 C264 122, 288 89, 326 84 Z" />

              <!-- Left Stick -->
              <g class="pad-part" data-control-id="ls">
                <circle cx="348" cy="132" r="22" />
                <circle class="pad-stick-cap" cx="348" cy="132" r="12" />
                <text x="348" y="135" text-anchor="middle" class="pad-mini">ESQ</text>
              </g>

              <!-- D-pad -->
              <g class="pad-dpad">
                <g class="pad-part" data-control-id="dpad-up">
                  <rect x="373" y="158" width="18" height="18" rx="3" />
                  <text x="382" y="170" text-anchor="middle" class="pad-mini">↑</text>
                </g>
                <g class="pad-part" data-control-id="dpad-down">
                  <rect x="373" y="194" width="18" height="18" rx="3" />
                  <text x="382" y="206" text-anchor="middle" class="pad-mini">↓</text>
                </g>
                <g class="pad-part" data-control-id="dpad-left">
                  <rect x="355" y="176" width="18" height="18" rx="3" />
                  <text x="364" y="188" text-anchor="middle" class="pad-mini">←</text>
                </g>
                <g class="pad-part" data-control-id="dpad-right">
                  <rect x="391" y="176" width="18" height="18" rx="3" />
                  <text x="400" y="188" text-anchor="middle" class="pad-mini">→</text>
                </g>
              </g>

              <!-- Center Menu/Options -->
              <g class="pad-part" data-control-id="menu">
                <rect x="416" y="104" width="48" height="18" rx="9" />
                <text x="440" y="116" text-anchor="middle" class="pad-mini" data-callout="menu-key">MENU</text>
              </g>

              <!-- Right Stick -->
              <g class="pad-part" data-control-id="rs">
                <circle cx="472" cy="186" r="20" />
                <circle class="pad-stick-cap" cx="472" cy="186" r="11" />
                <text x="472" y="189" text-anchor="middle" class="pad-mini">DIR</text>
              </g>

              <!-- Face Buttons -->
              <g class="pad-part" data-control-id="north">
                <circle cx="536" cy="114" r="12" />
                <text x="536" y="118" text-anchor="middle" class="pad-face" data-callout="north-key">Y</text>
              </g>
              <g class="pad-part" data-control-id="east">
                <circle cx="564" cy="140" r="12" />
                <text x="564" y="144" text-anchor="middle" class="pad-face" data-callout="east-key">B</text>
              </g>
              <g class="pad-part" data-control-id="south">
                <circle cx="536" cy="166" r="12" />
                <text x="536" y="170" text-anchor="middle" class="pad-face" data-callout="south-key">A</text>
              </g>
              <g class="pad-part" data-control-id="west">
                <circle cx="508" cy="140" r="12" />
                <text x="508" y="144" text-anchor="middle" class="pad-face" data-callout="west-key">X</text>
              </g>

              <!-- All 12 Callout Labels (positioned outside controller geometry with zero overlap) -->
              <text x="440" y="20" text-anchor="middle" class="pad-callout" data-callout="menu-text"></text>
              <text x="246" y="48" text-anchor="end" class="pad-callout" data-callout="lt-text"></text>
              <text x="246" y="72" text-anchor="end" class="pad-callout" data-callout="lb-text"></text>
              <text x="634" y="48" text-anchor="start" class="pad-callout" data-callout="rt-text"></text>
              <text x="634" y="72" text-anchor="start" class="pad-callout" data-callout="rb-text"></text>
              <text x="634" y="118" text-anchor="start" class="pad-callout" data-callout="north-text"></text>
              <text x="634" y="144" text-anchor="start" class="pad-callout" data-callout="east-text"></text>
              <text x="634" y="172" text-anchor="start" class="pad-callout" data-callout="south-text"></text>
              <text x="634" y="200" text-anchor="start" class="pad-callout" data-callout="west-text"></text>
              <text x="12" y="294" text-anchor="start" class="pad-callout" data-callout="ls-text"></text>
              <text x="12" y="318" text-anchor="start" class="pad-callout" data-callout="dpad-text"></text>
              <text x="868" y="294" text-anchor="end" class="pad-callout" data-callout="rs-text"></text>
            </svg>
            <div class="settings-usb-slot" id="pause-controls" data-role="settings-usb-slot">
              <p class="settings-usb-note" data-role="settings-usb-note" hidden>
                Autorização USB exige clique, toque ou teclado (Enter/Espaço).
              </p>
            </div>
          </div>

          <div class="settings-bindings-col" data-role="settings-bindings-list" data-scroll-panel="true" tabindex="-1"></div>
        </div>

        <footer class="settings-footer">
          <div class="screen-btn-row settings-actions" data-nav-layout="row">
            <button type="button" class="screen-btn screen-btn--primary" data-action="settings-apply">APLICAR</button>
            <button type="button" class="screen-btn" data-action="settings-restore-defaults">RESTAURAR PADRÃO</button>
            <button type="button" class="screen-btn" data-action="settings-back">VOLTAR</button>
          </div>
          <div class="screen-prompt-bar" data-role="settings-prompt" aria-live="polite"></div>
        </footer>
      </section>
    `;

    this.statusTextEl = q<HTMLSpanElement>(this.root, '[data-role="settings-active-mode"]');
    this.disconnectBadgeEl = q<HTMLSpanElement>(this.root, '[data-role="settings-disconnected-badge"]');
    this.pauseNoteEl = q<HTMLParagraphElement>(this.root, '[data-role="settings-pause-instruction"]');
    this.previewBannerEl = q<HTMLDivElement>(this.root, '[data-role="settings-preview-banner"]');
    this.inspectTabs = {
      keyboard: q<HTMLButtonElement>(this.root, '[data-inspect="keyboard"]'),
      gamepad: q<HTMLButtonElement>(this.root, '[data-inspect="gamepad"]'),
      touch: q<HTMLButtonElement>(this.root, '[data-inspect="touch"]'),
    };
    this.schemeBtns = {
      classic: q<HTMLButtonElement>(this.root, '[data-scheme="classic"]'),
      arcade: q<HTMLButtonElement>(this.root, '[data-scheme="arcade"]'),
    };
    this.invertBtn = q<HTMLButtonElement>(this.root, '[data-role="settings-invert"]');
    this.soundBtn = q<HTMLButtonElement>(this.root, '[data-role="settings-sound"]');
    this.diagramWrapEl = q<HTMLDivElement>(this.root, '[data-role="settings-diagram-col"]');
    this.diagramSvgEl = this.root.querySelector<SVGSVGElement>('.controller-diagram')!;
    this.diagramCaptionEl = q<HTMLDivElement>(this.root, '[data-role="settings-diagram-caption"]');
    this.bindingsListEl = q<HTMLDivElement>(this.root, '[data-role="settings-bindings-list"]');
    this.usbHostEl = q<HTMLDivElement>(this.root, '[data-role="settings-usb-slot"]');
    this.usbNoteEl = q<HTMLParagraphElement>(this.root, '[data-role="settings-usb-note"]');
    this.applyBtn = q<HTMLButtonElement>(this.root, '[data-action="settings-apply"]');
    this.restoreBtn = q<HTMLButtonElement>(this.root, '[data-action="settings-restore-defaults"]');
    this.backBtn = q<HTMLButtonElement>(this.root, '[data-action="settings-back"]');
    this.promptEl = q<HTMLDivElement>(this.root, '[data-role="settings-prompt"]');
  }

  getUsbContainer(): HTMLElement {
    return this.usbHostEl;
  }

  getPromptElement(): HTMLElement {
    return this.promptEl;
  }

  getPrimaryFocusTarget(): HTMLElement {
    return this.schemeBtns[this.previewScheme];
  }

  open(snapshot: ControlsViewSnapshot): void {
    this.snapshot = { ...snapshot };
    this.inspectMode = snapshot.activeMode;
    this.previewScheme = snapshot.appliedScheme;
    this.previewInvertPitch = snapshot.appliedInvertPitch;
    this.previewRestorePending = false;
    this.lastRenderKey = '';
    this.render();
  }

  syncSnapshot(snapshot: ControlsViewSnapshot): void {
    const dirty = this.isDirty();
    this.snapshot = { ...snapshot };
    if (!dirty) {
      this.previewScheme = snapshot.appliedScheme;
      this.previewInvertPitch = snapshot.appliedInvertPitch;
    }
    this.render();
  }

  isDirty(): boolean {
    return (
      this.previewRestorePending ||
      this.previewScheme !== this.snapshot.appliedScheme ||
      this.previewInvertPitch !== this.snapshot.appliedInvertPitch
    );
  }

  getPreviewState(): { inspectMode: InputMode; scheme: FlightControlScheme; invertPitch: boolean } {
    return {
      inspectMode: this.inspectMode,
      scheme: this.previewScheme,
      invertPitch: this.previewInvertPitch,
    };
  }

  handleAction(action: string, button: HTMLElement): boolean {
    switch (action) {
      case 'settings-inspect': {
        const mode = button.dataset.inspect as InputMode | undefined;
        if (mode === 'keyboard' || mode === 'gamepad' || mode === 'touch') {
          this.inspectMode = mode;
          this.render();
        }
        return true;
      }
      case 'settings-scheme': {
        const scheme = button.dataset.scheme as FlightControlScheme | undefined;
        if (scheme === 'classic' || scheme === 'arcade') {
          this.previewScheme = scheme;
          this.previewRestorePending = false;
          this.render();
        }
        return true;
      }
      case 'settings-invert':
        this.previewInvertPitch = !this.previewInvertPitch;
        this.previewRestorePending = false;
        this.render();
        return true;
      case 'settings-sound':
        this.callbacks.onToggleSound();
        return true;
      case 'settings-apply': {
        const restoreDefaults = this.previewRestorePending;
        this.previewRestorePending = false;
        this.callbacks.onApply({
          scheme: this.previewScheme,
          invertPitch: this.previewInvertPitch,
          restoreDefaults,
        });
        this.snapshot.appliedScheme = this.previewScheme;
        this.snapshot.appliedInvertPitch = this.previewInvertPitch;
        this.render();
        return true;
      }
      case 'settings-restore-defaults':
        this.previewScheme = 'classic';
        this.previewInvertPitch = false;
        this.previewRestorePending = true;
        this.render();
        return true;
      case 'settings-back':
        this.discardAndClose();
        return true;
      default:
        return false;
    }
  }

  discardAndClose(): void {
    this.previewScheme = this.snapshot.appliedScheme;
    this.previewInvertPitch = this.snapshot.appliedInvertPitch;
    this.previewRestorePending = false;
    this.updateLiveGamepad(null);
    this.callbacks.onBack();
  }

  updateLiveGamepad(pad: GamepadLike | null | undefined): void {
    const active = sampleGamepadLiveHighlights(pad);
    if (
      active.size === this.lastActiveHighlights.size &&
      Array.from(active).every((id) => this.lastActiveHighlights.has(id))
    ) {
      return;
    }
    this.lastActiveHighlights = active;
    for (const node of this.diagramSvgEl.querySelectorAll<SVGElement>('[data-control-id]')) {
      const id = node.dataset.controlId as GamepadControlId;
      node.classList.toggle('is-live-active', active.has(id));
    }
    for (const row of this.bindingsListEl.querySelectorAll<HTMLElement>('[data-control-ids]')) {
      const ids = (row.dataset.controlIds ?? '').split(',').filter(Boolean) as GamepadControlId[];
      row.classList.toggle('is-live-active', ids.some((id) => active.has(id)));
    }
  }

  private render(): void {
    const s = this.snapshot;
    const usbBtn = this.usbHostEl.querySelector<HTMLButtonElement>('.gamesir-usb-connect');
    const usbVisible = Boolean(usbBtn && !usbBtn.hidden);
    const key = [
      s.activeMode,
      s.brand,
      s.connected ? '1' : '0',
      s.recognizedMapping ? '1' : '0',
      s.appliedScheme,
      s.appliedInvertPitch ? '1' : '0',
      s.muted ? '1' : '0',
      s.chapter,
      s.openedFromPause ? '1' : '0',
      s.pauseInstruction ?? '',
      this.inspectMode,
      this.previewScheme,
      this.previewInvertPitch ? '1' : '0',
      this.previewRestorePending ? '1' : '0',
      usbVisible ? '1' : '0',
    ].join('|');
    if (key === this.lastRenderKey) return;
    this.lastRenderKey = key;

    const activeSpec = getControlBindings({
      mode: s.activeMode,
      brand: s.brand,
      scheme: s.appliedScheme,
      invertPitch: s.appliedInvertPitch,
      recognizedMapping: s.recognizedMapping,
    });
    this.statusTextEl.textContent = activeSpec.deviceLabel;

    const showDisconnected = !s.connected && (this.inspectMode === 'gamepad' || s.activeMode === 'gamepad');
    const showUnrecognized = s.connected && !s.recognizedMapping;
    this.disconnectBadgeEl.hidden = !showDisconnected && !showUnrecognized;
    this.disconnectBadgeEl.textContent = showUnrecognized
      ? 'Controle não reconhecido'
      : 'Controle desconectado';

    const pauseNote = s.openedFromPause ? (s.pauseInstruction ?? '') : '';
    this.pauseNoteEl.textContent = pauseNote;
    this.pauseNoteEl.hidden = !pauseNote;

    for (const mode of ['keyboard', 'gamepad', 'touch'] as const) {
      const btn = this.inspectTabs[mode];
      const selected = this.inspectMode === mode;
      btn.classList.toggle('is-selected', selected);
      btn.setAttribute('aria-pressed', String(selected));
    }

    for (const scheme of ['classic', 'arcade'] as const) {
      const btn = this.schemeBtns[scheme];
      const selected = this.previewScheme === scheme;
      btn.classList.toggle('is-selected', selected);
      btn.setAttribute('aria-pressed', String(selected));
    }

    this.invertBtn.textContent = `Inverter arfagem: ${this.previewInvertPitch ? 'SIM' : 'NÃO'}`;
    this.invertBtn.setAttribute('aria-pressed', String(this.previewInvertPitch));

    this.soundBtn.textContent = `Som: ${s.muted ? 'MUDO' : 'LIGADO'}`;
    this.soundBtn.setAttribute('aria-pressed', String(s.muted));

    const dirty = this.isDirty();
    this.previewBannerEl.hidden = !dirty;
    this.applyBtn.classList.toggle('is-dirty', dirty);
    this.usbNoteEl.hidden = !usbVisible;

    const hasBombs = !s.openedFromPause || s.chapter !== 'segunda';
    const inspectSpec = getControlBindings({
      mode: this.inspectMode,
      brand: s.brand,
      scheme: this.previewScheme,
      invertPitch: this.previewInvertPitch,
      recognizedMapping: s.connected ? s.recognizedMapping : true,
      hasBombs,
    });

    const isGamepadInspect = this.inspectMode === 'gamepad';
    this.diagramSvgEl.style.display = isGamepadInspect ? '' : 'none';
    this.diagramWrapEl.classList.toggle('is-non-gamepad', !isGamepadInspect);
    this.diagramCaptionEl.textContent = isGamepadInspect
      ? `${inspectSpec.deviceLabel} · ${flightSchemeLabel(this.previewScheme)}${!s.connected ? ' · Controle desconectado' : ''}`
      : `${inspectSpec.deviceLabel} · ${flightSchemeLabel(this.previewScheme)}`;

    if (isGamepadInspect) {
      const c = inspectSpec.diagramCallouts;
      const setCallout = (name: string, value: string): void => {
        const el = this.diagramSvgEl.querySelector(`[data-callout="${name}"]`);
        if (el) el.textContent = value;
      };
      const isPs = s.brand === 'playstation';
      const isGeneric = s.brand === 'generic';
      setCallout('lt-key', isPs ? 'L2' : isGeneric ? 'GE' : 'LT');
      setCallout('lb-key', isPs ? 'L1' : isGeneric ? 'OE' : 'LB');
      setCallout('rt-key', isPs ? 'R2' : isGeneric ? 'GD' : 'RT');
      setCallout('rb-key', isPs ? 'R1' : isGeneric ? 'OD' : 'RB');
      setCallout('menu-key', isPs ? 'OPT' : isGeneric ? '≡' : 'MENU');
      setCallout('north-key', isPs ? '△' : isGeneric ? '▲' : 'Y');
      setCallout('east-key', isPs ? '○' : isGeneric ? '▶' : 'B');
      setCallout('south-key', isPs ? '✕' : isGeneric ? '▼' : 'A');
      setCallout('west-key', isPs ? '□' : isGeneric ? '◀' : 'X');

      setCallout('lt-text', c.lt);
      setCallout('lb-text', c.lb);
      setCallout('rt-text', c.rt);
      setCallout('rb-text', c.rb);
      setCallout('ls-text', c.ls);
      setCallout('dpad-text', c.dpad);
      setCallout('rs-text', c.rs);
      setCallout('menu-text', c.menu);
      setCallout('north-text', c.north);
      setCallout('east-text', c.east);
      setCallout('south-text', c.south);
      setCallout('west-text', c.west);
    }

    const renderSection = (title: string, rows: typeof inspectSpec.flightRows): string => {
      const items = rows
        .map((row) => {
          const alt = row.alternate ? ` <span class="binding-alt">ou ${escapeHtml(row.alternate)}</span>` : '';
          const arrows = row.arrows ? ` <span class="binding-arrows">${escapeHtml(row.arrows)}</span>` : '';
          return (
            `<li class="binding-row" data-binding-id="${escapeHtml(row.id)}" data-control-ids="${row.controlIds.join(',')}" aria-label="${escapeHtml(row.accessible)}">` +
            `<span class="binding-action">${escapeHtml(row.action)}</span>` +
            `<span class="binding-keys"><strong>${escapeHtml(row.primary)}</strong>${alt}${arrows}</span>` +
            `</li>`
          );
        })
        .join('');
      return `<section class="binding-section"><h2>${escapeHtml(title)}</h2><ul>${items}</ul></section>`;
    };

    this.bindingsListEl.innerHTML =
      renderSection('Menus', inspectSpec.menuRows) +
      renderSection('Voo', inspectSpec.flightRows);

    // Re-apply active highlights if any were active before re-render.
    if (this.lastActiveHighlights.size > 0) {
      for (const row of this.bindingsListEl.querySelectorAll<HTMLElement>('[data-control-ids]')) {
        const ids = (row.dataset.controlIds ?? '').split(',').filter(Boolean) as GamepadControlId[];
        row.classList.toggle('is-live-active', ids.some((id) => this.lastActiveHighlights.has(id)));
      }
    }

    // Keep buttons cleanly labeled for accessibility.
    this.restoreBtn.setAttribute('aria-label', 'Restaurar padrão dos controles');
    this.backBtn.setAttribute('aria-label', 'Voltar sem aplicar alterações pendentes');
  }
}
