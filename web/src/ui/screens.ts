import type { OrdnanceStatus } from '../combat/ordnance.ts';
import {
  getControlHints,
  inputModeButtonText,
  type ControllerBrand,
  type InputMode,
} from '../core/input.ts';
import type { GameState } from '../core/state.ts';
import { DEBUG_GATE } from '../debug/gate.ts';
import { MISSIONS, PILOTS } from '../mission/catalog.ts';
import type { DebriefSummary } from '../mission/session.ts';
import './screens.css';

export interface ScreenCallbacks {
  onContinue: () => void;
  onNewGame: () => void;
  onQuit: () => void;
  onLaunch: () => void;
  onBackToMenu: () => void;
  onRetry: () => void;
  onReorganize: () => void;
  onFarewellBack: () => void;
  onResume: () => void;
  onRestartCheckpoint: () => void;
  onToggleSound: () => void;
  onToggleInvertPitch: () => void;
  onPauseMenu: () => void;
  onRewindCheckpoint: () => void;
  onRestartMission: () => void;
  onToggleInputMode: () => void;
}

export interface InputModeUi {
  mode: InputMode;
  brand: ControllerBrand;
  connected: boolean;
  available: InputMode[];
}

const DEFAULT_INPUT_MODE_UI: InputModeUi = {
  mode: 'keyboard',
  brand: 'generic',
  connected: false,
  available: ['keyboard', 'gamepad'],
};

type ScreenName =
  | 'menu'
  | 'briefing'
  | 'debrief'
  | 'game_over'
  | 'out_of_ordnance'
  | 'farewell'
  | 'pause';

const BRIEFING_MAP_SVG = `
<svg class="briefing-map" viewBox="0 0 440 280" role="img" aria-label="Mapa tático do Vale do Pó com rota até a ponte do Rio Piave">
  <rect width="440" height="280" fill="#e9e1c8"/>
  <g stroke="#b7ac8a" stroke-width="1">
    <polygon points="0,150 90,120 130,190 40,230 0,220" fill="#cfd5a8"/>
    <polygon points="70,0 190,0 170,70 90,80" fill="#dccf96"/>
    <polygon points="180,150 290,130 320,190 230,215 170,195" fill="#c3cc9c"/>
    <polygon points="300,190 440,170 440,280 280,280" fill="#d8cb94"/>
    <polygon points="200,70 330,50 360,130 250,140" fill="#e0d7b5"/>
    <polygon points="0,230 60,215 100,280 0,280" fill="#c9d0a2"/>
  </g>
  <g fill="#8a6f9e" stroke="#5f4a73" stroke-width="1.5">
    <polygon points="440,0 440,105 392,96 350,72 372,40 340,0"/>
    <polygon points="340,0 372,40 350,72 300,58 282,22 300,0" fill="#9c84ad"/>
    <polygon points="282,22 300,58 258,66 236,34 250,0 300,0" fill="#7b628f"/>
  </g>
  <path d="M -10 42 C 70 68, 120 112, 205 146 S 340 196, 450 232" fill="none" stroke="#4f9a94" stroke-width="11" stroke-linecap="round" opacity="0.9"/>
  <path d="M -10 52 C 70 78, 122 120, 208 154 S 340 206, 450 242" fill="none" stroke="#7ab7b0" stroke-width="3" stroke-linecap="round" opacity="0.8"/>
  <path d="M 20 170 C 90 150, 130 185, 200 190 S 320 220, 430 210" fill="none" stroke="#b89c6a" stroke-width="2.5" stroke-dasharray="4 5"/>
  <g transform="translate(46 196)">
    <rect x="-18" y="-4" width="44" height="8" fill="#2c3238" transform="rotate(-24)"/>
    <text x="-20" y="22" font-family="monospace" font-size="9" fill="#2c3238" letter-spacing="1.5">BASE AÉREA</text>
  </g>
  <path d="M 50 194 C 80 150, 108 162, 140 170 S 186 128, 210 118 S 268 140, 300 156" fill="none" stroke="#c0392b" stroke-width="3" stroke-dasharray="8 5" stroke-linecap="round"/>
  <polygon points="300,156 288,149 291,160" fill="#c0392b"/>
  <g font-family="monospace" font-size="9" fill="#2c3238" letter-spacing="1.2">
    <circle cx="140" cy="170" r="4" fill="#e0b020" stroke="#2c3238" stroke-width="1.5"/>
    <text x="112" y="188">FORMAÇÃO</text>
    <circle cx="210" cy="118" r="4" fill="#e0b020" stroke="#2c3238" stroke-width="1.5"/>
    <text x="196" y="108">IP</text>
  </g>
  <g transform="translate(303 157)">
    <g transform="rotate(37)">
      <rect x="-34" y="-3.5" width="68" height="7" fill="#2c3238"/>
      <line x1="-34" y1="-1.5" x2="34" y2="-1.5" stroke="#e9e1c8" stroke-width="1"/>
      <line x1="-34" y1="1.5" x2="34" y2="1.5" stroke="#e9e1c8" stroke-width="1"/>
    </g>
    <circle cx="0" cy="0" r="18" fill="none" stroke="#c0392b" stroke-width="2.5"/>
    <circle cx="0" cy="0" r="27" fill="none" stroke="#c0392b" stroke-width="1.5" opacity="0.7"/>
    <line x1="-34" y1="0" x2="-22" y2="0" stroke="#c0392b" stroke-width="2"/>
    <line x1="22" y1="0" x2="34" y2="0" stroke="#c0392b" stroke-width="2"/>
    <line x1="0" y1="-34" x2="0" y2="-22" stroke="#c0392b" stroke-width="2"/>
    <line x1="0" y1="22" x2="0" y2="34" stroke="#c0392b" stroke-width="2"/>
    <polygon points="0,-8 8,0 0,8 -8,0" fill="#c0392b"/>
  </g>
  <text x="352" y="142" font-family="monospace" font-size="9" fill="#2c3238" letter-spacing="1.2">PONTE PIAVE</text>
  <g font-family="monospace" font-size="9" fill="#5f4a73" letter-spacing="1.2">
    <text x="352" y="30">ALPES</text>
  </g>
  <text x="16" y="272" font-family="monospace" font-size="9" fill="#2c3238" letter-spacing="1.6">VALE DO PÓ · VÊNETO · NOV 1944</text>
</svg>`;

const RETICLE_SVG = `
<svg width="88" height="88" viewBox="0 0 88 88" aria-hidden="true">
  <circle cx="44" cy="44" r="26" fill="none" stroke="#e0b020" stroke-width="2" stroke-dasharray="6 5"/>
  <circle cx="44" cy="44" r="12" fill="none" stroke="#e0b020" stroke-width="2"/>
  <line x1="44" y1="6" x2="44" y2="30" stroke="#e0b020" stroke-width="2"/>
  <line x1="44" y1="58" x2="44" y2="82" stroke="#e0b020" stroke-width="2"/>
  <line x1="6" y1="44" x2="30" y2="44" stroke="#e0b020" stroke-width="2"/>
  <line x1="58" y1="44" x2="82" y2="44" stroke="#e0b020" stroke-width="2"/>
  <polygon points="64,62 72,70 64,78 56,70" fill="#c94a38"/>
</svg>`;

const P47_SVG = `
<svg width="120" height="52" viewBox="0 0 120 52" aria-hidden="true">
  <path d="M6 27 C 24 24, 38 22, 56 21 L 74 20 C 86 15, 100 10, 112 8 C 110 14, 104 19, 96 22 L 106 24 C 112 25, 116 27, 118 29 C 112 30, 104 30, 96 30 L 70 31 C 62 36, 54 40, 44 41 L 40 36 L 30 35 C 22 36, 14 34, 6 32 Z" fill="#d9d2bd" stroke="#2c3238" stroke-width="1.5"/>
  <path d="M 92 21 L 98 13 L 102 13 L 98 21 Z" fill="#c94a38"/>
  <ellipse cx="112" cy="27" rx="4" ry="9" fill="#2c3238" opacity="0.5"/>
  <circle cx="48" cy="30" r="5" fill="#2f7d3a"/>
  <circle cx="48" cy="30" r="3.4" fill="#e6c62f"/>
  <circle cx="48" cy="30" r="2" fill="#254b8a"/>
</svg>`;

const BADGE_SVG = `
<svg class="briefing-badge" viewBox="0 0 80 80" role="img" aria-label="Distintivo do 1º Grupo de Aviação de Caça">
  <circle cx="40" cy="40" r="37" fill="#2f7d3a" stroke="#e6dec8" stroke-width="2.5"/>
  <polygon points="40,16 62,40 40,64 18,40" fill="#e6c62f"/>
  <circle cx="40" cy="40" r="12" fill="#254b8a" stroke="#e6dec8" stroke-width="1.5"/>
  <path d="M 30 40 Q 40 33 50 40" fill="none" stroke="#f0e8d2" stroke-width="2"/>
  <circle cx="36" cy="38" r="1.5" fill="#f0e8d2"/>
  <circle cx="40" cy="36.5" r="1.5" fill="#f0e8d2"/>
  <circle cx="44" cy="38" r="1.5" fill="#f0e8d2"/>
  <path d="M 16 62 L 64 62" stroke="#f0e8d2" stroke-width="2.5" stroke-dasharray="3 3"/>
</svg>`;

function q<T extends HTMLElement>(root: HTMLElement, selector: string): T {
  const node = root.querySelector(selector);
  if (!node) throw new Error(`Missing screen node: ${selector}`);
  return node as T;
}

function modeKey(ui: InputModeUi): string {
  return `${ui.mode}|${ui.brand}|${ui.connected ? 'on' : 'off'}|${ui.available.join(',')}`;
}

export class AppScreens {
  private readonly callbacks: ScreenCallbacks;
  private readonly screens: Record<ScreenName, HTMLDivElement>;
  private readonly continueBtn: HTMLButtonElement;
  private readonly noticeEl: HTMLDivElement;
  private readonly pilotLineEl: HTMLDivElement;
  private readonly debriefTitleEl: HTMLDivElement;
  private readonly debriefTableEl: HTMLDivElement;
  private readonly debriefResultEl: HTMLDivElement;
  private readonly debriefActionsEl: HTMLDivElement;
  private readonly gameoverTextEl: HTMLDivElement;
  private readonly ordnancePillarsEl: HTMLSpanElement;
  private readonly ordnanceAmmoEl: HTMLSpanElement;
  private readonly ordnanceBombsEl: HTMLSpanElement;
  private readonly ordnanceTextEl: HTMLDivElement;
  private readonly menuInputModeBtn: HTMLButtonElement;
  private readonly pauseInputModeBtn: HTMLButtonElement;
  private readonly menuFooterEl: HTMLDivElement;
  private readonly pauseLegendEl: HTMLDivElement;
  private readonly soundToggleEl: HTMLButtonElement;
  private focusIndex = -1;
  private focusList: HTMLButtonElement[] = [];
  private readonly invertToggleEl: HTMLButtonElement;
  private active: ScreenName | null = null;
  private lastKey = '';
  private farewellActive = false;

  constructor(root: HTMLElement, callbacks: ScreenCallbacks) {
    this.callbacks = callbacks;
    root.classList.add('screens-root');
    root.innerHTML = '';

    const mission = MISSIONS[0]!;

    // Menu
    const menu = document.createElement('div');
    menu.className = 'screen';
    menu.dataset.screen = 'menu';
    menu.innerHTML = `
      <div class="screen-card menu-card">
        <div class="screen-eyebrow">1º Grupo de Aviação de Caça · Itália 1944–1945</div>
        <h1 class="screen-title menu-title">Senta a Pua!</h1>
        <div class="menu-tagline">MISSÃO 1 · BATISMO DE FOGO · PONTE DO PIAVE</div>
        <div class="screen-rule"></div>
        <div class="menu-actions">
          <button type="button" class="screen-btn screen-btn--primary" data-action="continue">CONTINUAR</button>
          <button type="button" class="screen-btn" data-action="new-game">NOVO JOGO</button>
          <button type="button" class="screen-btn screen-btn--mode" data-action="toggle-input-mode" data-role="menu-input-mode">CONTROLES: TECLADO</button>
          <button type="button" class="screen-btn" data-action="quit">SAIR DO JOGO</button>
        </div>
        <div class="menu-notice" data-role="notice" hidden>Save inválido — use Novo Jogo.</div>
        <div class="menu-footer" data-role="menu-footer"></div>
      </div>`;

    // Briefing
    const briefing = document.createElement('div');
    briefing.className = 'screen';
    briefing.dataset.screen = 'briefing';
    briefing.innerHTML = `
      <div class="screen-card briefing-card">
        <div class="screen-eyebrow">MISSÃO 01 · BRIEFING TÁTICO</div>
        <h1 class="screen-title">${mission.title}</h1>
        <div class="screen-subtitle">${mission.subtitle}</div>
        <div class="screen-rule"></div>
        <div class="briefing-grid">
          <div class="briefing-panel">
            ${BRIEFING_MAP_SVG}
          </div>
          <div class="briefing-side">
            <div class="briefing-compass-tape">
              <span>250</span><strong>260 W</strong><span>280</span><span>290</span>
            </div>
            <div class="briefing-instruments">
              ${RETICLE_SVG}
              ${P47_SVG}
              ${BADGE_SVG}
            </div>
            <div class="briefing-text">${mission.briefing}</div>
          </div>
        </div>
        <div class="briefing-grid" style="margin-top: 14px;">
          <div>
            <div class="briefing-section-title">OBJETIVO PRINCIPAL</div>
            <ul class="briefing-objectives briefing-objectives--primary" data-role="objectives"></ul>
            <div class="briefing-section-title">OBJETIVOS PRIMÁRIOS</div>
            <ul class="briefing-objectives" data-role="primary"></ul>
            <div class="briefing-section-title">OBJETIVOS SECUNDÁRIOS</div>
            <ul class="briefing-objectives" data-role="secondary"></ul>
          </div>
          <div>
            <div class="briefing-section-title">OPCIONAIS</div>
            <ul class="briefing-objectives" data-role="optional"></ul>
            <div class="briefing-section-title">DADOS DA MISSÃO</div>
            <ul class="briefing-objectives">
              <li>Defesas antiaéreas estimadas: ${mission.enemyTowers} posições Flak</li>
              <li>Caças inimigos na área: ${mission.enemyFighters}</li>
              <li>Tentativas por checkpoint: ${mission.checkpointDeaths}</li>
            </ul>
          </div>
        </div>
        <div class="briefing-pilot-line" data-role="pilot-line"></div>
        <div class="screen-btn-row">
          <button type="button" class="screen-btn screen-btn--primary" data-action="launch">DECOLAR</button>
          <button type="button" class="screen-btn" data-action="back">MENU PRINCIPAL</button>
        </div>
      </div>`;

    const objectivesEl = q<HTMLUListElement>(briefing, '[data-role="objectives"]');
    for (const obj of mission.objectives) {
      const li = document.createElement('li');
      li.textContent = obj.label;
      objectivesEl.appendChild(li);
    }
    const fillList = (role: string, items: ReadonlyArray<string>): void => {
      const list = q<HTMLUListElement>(briefing, `[data-role="${role}"]`);
      for (const item of items) {
        const li = document.createElement('li');
        li.textContent = item;
        list.appendChild(li);
      }
    };
    fillList('primary', mission.designObjectives.primary);
    fillList('secondary', mission.designObjectives.secondary);
    fillList('optional', mission.designObjectives.optional);

    // Debrief
    const debrief = document.createElement('div');
    debrief.className = 'screen';
    debrief.dataset.screen = 'debrief';
    debrief.innerHTML = `
      <div class="screen-card debrief-card">
        <div class="screen-eyebrow">DEBRIEFING OPERACIONAL · MISSÃO 01</div>
        <h1 class="screen-title debrief-heading" data-role="debrief-title">MISSÃO CUMPRIDA!</h1>
        <div class="screen-subtitle">${mission.title} · ${mission.subtitle}</div>
        <div class="screen-rule"></div>
        <div class="debrief-table" data-role="debrief-table"></div>
        <div class="debrief-result" data-role="debrief-result"></div>
        <div class="screen-btn-row" data-role="debrief-actions"></div>
      </div>`;

    // Game over
    const gameover = document.createElement('div');
    gameover.className = 'screen';
    gameover.dataset.screen = 'game_over';
    gameover.innerHTML = `
      <div class="screen-card gameover-card">
        <div class="screen-eyebrow">1º GAvCa · RELATÓRIO DE PERDAS</div>
        <h1 class="screen-title gameover-title">FIM DA CAMPANHA</h1>
        <div class="gameover-text" data-role="gameover-text"></div>
        <div class="screen-btn-row">
          <button type="button" class="screen-btn screen-btn--primary" data-action="reorganize">REORGANIZAR ESQUADRÃO</button>
          <button type="button" class="screen-btn" data-action="menu">MENU PRINCIPAL</button>
        </div>
      </div>`;

    // Out of ordnance (mission compromised)
    const ordnance = document.createElement('div');
    ordnance.className = 'screen screen--ordnance';
    ordnance.dataset.screen = 'out_of_ordnance';
    ordnance.innerHTML = `
      <div class="screen-card ordnance-card">
        <div class="screen-eyebrow">1º GAvCa · MISSÃO COMPROMETIDA</div>
        <h1 class="screen-title ordnance-title">MUNIÇÃO ESGOTADA — MISSÃO COMPROMETIDA</h1>
        <div class="screen-rule"></div>
        <div class="ordnance-stats">
          <div class="ordnance-stat">
            <span class="ordnance-stat-label">PILARES RESTANTES</span>
            <span class="ordnance-stat-value" data-role="ordnance-pillars">—</span>
          </div>
          <div class="ordnance-stat">
            <span class="ordnance-stat-label">MUNIÇÃO .50 CAL</span>
            <span class="ordnance-stat-value" data-role="ordnance-ammo">—</span>
          </div>
          <div class="ordnance-stat">
            <span class="ordnance-stat-label">BOMBAS</span>
            <span class="ordnance-stat-value" data-role="ordnance-bombs">—</span>
          </div>
        </div>
        <div class="ordnance-text" data-role="ordnance-text"></div>
        <div class="ordnance-actions">
          <button type="button" class="screen-btn screen-btn--primary" data-action="rewind-checkpoint">VOLTAR AO CHECKPOINT</button>
          <button type="button" class="screen-btn" data-action="restart-mission">REINICIAR MISSÃO</button>
        </div>
      </div>`;

    // Farewell (SAIR DO JOGO)
    const farewell = document.createElement('div');
    farewell.className = 'screen';
    farewell.dataset.screen = 'farewell';
    farewell.innerHTML = `
      <div class="screen-card menu-card">
        <div class="screen-eyebrow">1º GAvCa · ITÁLIA 1944–1945</div>
        <h1 class="screen-title menu-title">Senta a Pua!</h1>
        <div class="gameover-text">Missão encerrada. Obrigado por voar com o 1º Grupo de Aviação de Caça.</div>
        <div class="screen-btn-row">
          <button type="button" class="screen-btn screen-btn--primary" data-action="farewell-back">VOLTAR AO MENU</button>
        </div>
      </div>`;

    // Pause
    const pause = document.createElement('div');
    pause.className = 'screen screen--pause';
    pause.dataset.screen = 'pause';
    pause.innerHTML = `
      <div class="screen-card pause-card">
        <div class="screen-eyebrow">VOO SUSPENSO · MISSÃO 01</div>
        <h1 class="screen-title pause-title">PAUSADO</h1>
        <div class="screen-subtitle">${mission.title} · ${mission.subtitle}</div>
        <div class="screen-rule"></div>
        <div class="pause-actions">
          <button type="button" class="screen-btn screen-btn--primary" data-action="resume">CONTINUAR VOO</button>
          <button type="button" class="screen-btn" data-action="restart-checkpoint">REINICIAR CHECKPOINT</button>
          <button type="button" class="screen-btn" data-action="toggle-sound" data-role="sound-toggle">SOM: LIGADO</button>
          <button type="button" class="screen-btn" data-action="toggle-invert" data-role="invert-toggle">INVERTER ARFAGEM: NÃO</button>
          <button type="button" class="screen-btn screen-btn--mode" data-action="toggle-input-mode" data-role="pause-input-mode">CONTROLES: TECLADO</button>
          <button type="button" class="screen-btn screen-btn--danger" data-action="pause-menu">MENU PRINCIPAL</button>
        </div>
        <div class="pause-controls" data-role="pause-legend"></div>
        <div class="pause-hint">ESC CONTINUA · M ALTERNA O SOM</div>
      </div>`;

    root.append(menu, briefing, debrief, gameover, ordnance, farewell, pause);
    this.screens = {
      menu,
      briefing,
      debrief,
      game_over: gameover,
      out_of_ordnance: ordnance,
      farewell,
      pause,
    };

    this.continueBtn = q<HTMLButtonElement>(menu, '[data-action="continue"]');
    this.noticeEl = q<HTMLDivElement>(menu, '[data-role="notice"]');
    this.pilotLineEl = q<HTMLDivElement>(briefing, '[data-role="pilot-line"]');
    this.debriefTitleEl = q<HTMLDivElement>(debrief, '[data-role="debrief-title"]');
    this.debriefTableEl = q<HTMLDivElement>(debrief, '[data-role="debrief-table"]');
    this.debriefResultEl = q<HTMLDivElement>(debrief, '[data-role="debrief-result"]');
    this.debriefActionsEl = q<HTMLDivElement>(debrief, '[data-role="debrief-actions"]');
    this.gameoverTextEl = q<HTMLDivElement>(gameover, '[data-role="gameover-text"]');
    this.ordnancePillarsEl = q<HTMLSpanElement>(ordnance, '[data-role="ordnance-pillars"]');
    this.ordnanceAmmoEl = q<HTMLSpanElement>(ordnance, '[data-role="ordnance-ammo"]');
    this.ordnanceBombsEl = q<HTMLSpanElement>(ordnance, '[data-role="ordnance-bombs"]');
    this.ordnanceTextEl = q<HTMLDivElement>(ordnance, '[data-role="ordnance-text"]');
    this.menuInputModeBtn = q<HTMLButtonElement>(menu, '[data-role="menu-input-mode"]');
    this.pauseInputModeBtn = q<HTMLButtonElement>(pause, '[data-role="pause-input-mode"]');
    this.menuFooterEl = q<HTMLDivElement>(menu, '[data-role="menu-footer"]');
    this.pauseLegendEl = q<HTMLDivElement>(pause, '[data-role="pause-legend"]');
    this.soundToggleEl = q<HTMLButtonElement>(pause, '[data-role="sound-toggle"]');
    this.invertToggleEl = q<HTMLButtonElement>(pause, '[data-role="invert-toggle"]');

    root.addEventListener('click', (event) => {
      const target = event.target as HTMLElement | null;
      const btn = target?.closest<HTMLElement>('[data-action]');
      if (!btn) return;
      event.preventDefault();
      this.handleAction(btn.dataset.action ?? '');
    });
    this.applyInputModeUi(DEFAULT_INPUT_MODE_UI);
  }

  private handleAction(action: string): void {
    switch (action) {
      case 'continue':
        this.callbacks.onContinue();
        break;
      case 'new-game':
        this.callbacks.onNewGame();
        break;
      case 'quit':
        this.callbacks.onQuit();
        this.farewellActive = true;
        this.show('farewell');
        break;
      case 'launch':
        this.callbacks.onLaunch();
        break;
      case 'back':
        this.callbacks.onBackToMenu();
        break;
      case 'retry':
        this.callbacks.onRetry();
        break;
      case 'reorganize':
        this.callbacks.onReorganize();
        break;
      case 'menu':
        this.callbacks.onBackToMenu();
        break;
      case 'farewell-back':
        this.farewellActive = false;
        this.lastKey = '';
        this.callbacks.onFarewellBack();
        break;
      case 'resume':
        this.callbacks.onResume();
        break;
      case 'restart-checkpoint':
        this.callbacks.onRestartCheckpoint();
        break;
      case 'toggle-sound':
        this.callbacks.onToggleSound();
        break;
      case 'toggle-invert':
        this.callbacks.onToggleInvertPitch();
        break;
      case 'pause-menu':
        this.callbacks.onPauseMenu();
        break;
      case 'rewind-checkpoint':
        this.callbacks.onRewindCheckpoint();
        break;
      case 'restart-mission':
        this.callbacks.onRestartMission();
        break;
      case 'toggle-input-mode':
        this.callbacks.onToggleInputMode();
        break;
      default:
        break;
    }
  }

  show(screen: ScreenName | null): void {
    if (this.active === screen) return;
    this.active = screen;
    this.clearGamepadFocus();
    for (const name of Object.keys(this.screens) as ScreenName[]) {
      const node = this.screens[name];
      const on = name === screen;
      node.classList.toggle('is-visible', on);
      node.hidden = !on;
    }
  }

  private visibleActionButtons(): HTMLButtonElement[] {
    if (!this.active) return [];
    const node = this.screens[this.active];
    const list = Array.from(node.querySelectorAll<HTMLButtonElement>('button[data-action]'));
    return list.filter((b) => !b.hidden && !b.disabled && b.closest('[hidden]') === null);
  }

  private clearGamepadFocus(): void {
    for (const btn of this.focusList) btn.classList.remove('is-gamepad-focus');
    this.focusList = [];
    this.focusIndex = -1;
  }

  private paintGamepadFocus(): void {
    for (let i = 0; i < this.focusList.length; i += 1) {
      this.focusList[i]!.classList.toggle('is-gamepad-focus', i === this.focusIndex);
    }
  }

  handleGamepadNav(deltaY: number): void {
    if (!deltaY) return;
    const list = this.visibleActionButtons();
    if (list.length === 0) return;
    if (this.focusList.length !== list.length || this.focusList.some((b, i) => b !== list[i])) {
      this.clearGamepadFocus();
      this.focusList = list;
    }
    const step = deltaY > 0 ? 1 : -1;
    if (this.focusIndex < 0) this.focusIndex = step > 0 ? 0 : list.length - 1;
    else this.focusIndex = (this.focusIndex + step + list.length) % list.length;
    this.paintGamepadFocus();
  }

  handleGamepadConfirm(): boolean {
    const list = this.visibleActionButtons();
    if (list.length === 0) return false;
    if (this.focusIndex < 0 || this.focusIndex >= list.length) {
      this.clearGamepadFocus();
      this.focusList = list;
      this.focusIndex = 0;
    }
    const btn = list[this.focusIndex]!;
    this.paintGamepadFocus();
    btn.click();
    return true;
  }

  handleGamepadCancel(): boolean {
    if (this.active === 'pause') {
      this.callbacks.onResume();
      return true;
    }
    if (this.active === 'farewell') {
      this.farewellActive = false;
      this.lastKey = '';
      this.callbacks.onFarewellBack();
      return true;
    }
    return false;
  }

  sync(
    state: GameState,
    summary: DebriefSummary | null,
    muted = false,
    ordnance: OrdnanceStatus | null = null,
    inputModeUi: InputModeUi | null = null,
  ): void {
    const modeUi = inputModeUi ?? DEFAULT_INPUT_MODE_UI;
    const screen = state.mission.screen;
    if (screen !== 'menu') this.farewellActive = false;
    if (this.farewellActive && screen === 'menu') {
      this.show('farewell');
      return;
    }
    const name: ScreenName | null =
      screen === 'mission' && state.mission.paused
        ? 'pause'
        : screen === 'menu'
          ? 'menu'
          : screen === 'briefing'
            ? 'briefing'
            : screen === 'debrief' || screen === 'victory'
              ? 'debrief'
              : screen === 'game_over'
                ? 'game_over'
                : screen === 'out_of_ordnance'
                  ? 'out_of_ordnance'
                  : null;
    if (name === null) {
      this.show(null);
      this.lastKey = '';
      return;
    }
    this.show(name);
    const key = this.buildKey(name, state, summary, muted, ordnance, modeUi);
    if (key === this.lastKey && this.active === name) return;
    this.lastKey = key;
    if (name === 'menu') this.updateMenu(state, modeUi);
    else if (name === 'briefing') this.updateBriefing(state);
    else if (name === 'debrief') this.updateDebrief(state, summary);
    else if (name === 'game_over') this.updateGameOver(state, summary);
    else if (name === 'pause') this.updatePause(muted, state.mission.invertPitch, modeUi);
    else if (name === 'out_of_ordnance') this.updateOrdnance(ordnance);
  }

  private buildKey(
    name: ScreenName,
    state: GameState,
    summary: DebriefSummary | null,
    muted: boolean,
    ordnance: OrdnanceStatus | null,
    modeUi: InputModeUi,
  ): string {
    const m = state.mission;
    switch (name) {
      case 'menu':
        return `menu|${m.screen}|${state.save.continueVisible}|${state.save.invalidSaveNotice}|${modeKey(modeUi)}`;
      case 'briefing':
        return `briefing|${m.pilotIndex}|${m.pilotsRemaining}|${m.missionIndex}`;
      case 'debrief':
        return `debrief|${m.screen}|${summary ? JSON.stringify(summary) : ''}`;
      case 'game_over':
        return `gameover|${m.pilotIndex}|${m.deadPilots.length}|${m.pilotsLostThisMission}`;
      case 'pause':
        return `pause|${muted ? 'mudo' : 'ligado'}|${m.invertPitch ? 'inv' : 'norm'}|${modeKey(modeUi)}`;
      case 'out_of_ordnance':
        return `ordnance|${ordnance ? JSON.stringify(ordnance) : ''}`;
      default:
        return `${name}|${m.screen}`;
    }
  }

  private updateOrdnance(ordnance: OrdnanceStatus | null): void {
    if (!ordnance) {
      this.ordnancePillarsEl.textContent = '—';
      this.ordnanceAmmoEl.textContent = '—';
      this.ordnanceBombsEl.textContent = '—';
      this.ordnanceTextEl.textContent =
        'Sem munição suficiente para destruir os pilares restantes da ponte.';
      return;
    }
    this.ordnancePillarsEl.textContent = `${ordnance.intactPillars} de ${ordnance.totalPillars} (${ordnance.pillarsDestroyed}/${ordnance.totalPillars} destruídos)`;
    this.ordnanceAmmoEl.textContent = `${ordnance.ammoRemaining} cartuchos`;
    this.ordnanceBombsEl.textContent = `${ordnance.bombsRemaining}`;
    const need = ordnance.pillarsNeeded;
    const text =
      `A ponte ainda precisa de ${need} ${need === 1 ? 'pilar destruído' : 'pilares destruídos'} ` +
      `(${ordnance.intactPillars} intactos, ${ordnance.remainingPillarHealth} pontos de estrutura). ` +
      `Restam ${ordnance.ammoRemaining} cartuchos e ${ordnance.bombsRemaining} bombas — ` +
      'insuficiente para concluir a missão. Volte ao último checkpoint ou reinicie a missão.';
    this.ordnanceTextEl.textContent = text;
  }

  private updatePause(muted: boolean, invertPitch: boolean, modeUi: InputModeUi): void {
    this.soundToggleEl.textContent = muted ? 'SOM: MUDO' : 'SOM: LIGADO';
    this.soundToggleEl.setAttribute('aria-pressed', String(muted));
    this.invertToggleEl.textContent = invertPitch ? 'INVERTER ARFAGEM: SIM' : 'INVERTER ARFAGEM: NÃO';
    this.invertToggleEl.setAttribute('aria-pressed', String(invertPitch));
    this.applyInputModeUi(modeUi);
  }

  private applyInputModeUi(ui: InputModeUi): void {
    const hints = getControlHints(ui.mode, ui.brand);
    const buttonText = inputModeButtonText(
      ui.mode,
      ui.brand,
      ui.connected,
      ui.available.length,
    );
    const canCycle = ui.available.length > 1;
    this.menuInputModeBtn.hidden = !canCycle;
    this.pauseInputModeBtn.hidden = !canCycle;
    this.menuInputModeBtn.textContent = buttonText;
    this.pauseInputModeBtn.textContent = buttonText;
    this.menuInputModeBtn.setAttribute('aria-label', `${buttonText} (alternar)`);
    this.pauseInputModeBtn.setAttribute('aria-label', `${buttonText} (alternar)`);
    const disconnected = ui.mode === 'gamepad' && !ui.connected ? ' · CONTROLE DESCONECTADO' : '';
    this.pauseLegendEl.textContent = `${hints.footer}${disconnected}`;
    this.menuFooterEl.textContent = `${hints.footer}${disconnected}${DEBUG_GATE ? ' · F9 CHECKPOINTS' : ''}`;
  }

  private updateMenu(state: GameState, modeUi: InputModeUi): void {
    this.continueBtn.hidden = !state.save.continueVisible;
    this.noticeEl.hidden = !state.save.invalidSaveNotice;
    this.applyInputModeUi(modeUi);
  }

  private updateBriefing(state: GameState): void {
    const m = state.mission;
    const pilot = PILOTS[m.pilotIndex] ?? 'Piloto Substituto';
    this.pilotLineEl.textContent = `PILOTO: ${pilot.toUpperCase()} | PILOTOS RESTANTES: ${m.pilotsRemaining}`;
  }

  private updateDebrief(state: GameState, summary: DebriefSummary | null): void {
    if (!summary) {
      this.debriefTableEl.innerHTML = '';
      this.debriefResultEl.textContent = '';
      this.debriefActionsEl.innerHTML = '';
      return;
    }
    this.debriefTitleEl.textContent = 'MISSÃO CUMPRIDA!';
    const rows: Array<{ label: string; value: string; tone: 'good' | 'bad' | 'neutral' }> = [
      {
        label: 'Ponte ferroviária',
        value: summary.bridgeDestroyed ? 'Destruída' : 'Operacional',
        tone: summary.bridgeDestroyed ? 'good' : 'bad',
      },
      {
        label: 'Locomotiva',
        value: summary.locomotiveDestroyed ? 'Destruída' : 'Intacta',
        tone: summary.locomotiveDestroyed ? 'good' : 'bad',
      },
      {
        label: 'Vagões',
        value: `${summary.boxcarsDestroyed}/${summary.boxcarsTotal}`,
        tone: summary.boxcarsDestroyed > 0 ? 'good' : 'neutral',
      },
      {
        label: 'Flak neutralizadas',
        value: `${summary.flaksDestroyed}/${summary.flaksTotal}`,
        tone: summary.flaksDestroyed > 0 ? 'good' : 'neutral',
      },
      {
        label: 'Caminhões destruídos',
        value: `${summary.trucksDestroyed}/${summary.trucksTotal}`,
        tone: summary.trucksDestroyed > 0 ? 'good' : 'neutral',
      },
      {
        label: 'Aeronaves abatidas',
        value: String(summary.fightersDestroyed),
        tone: summary.fightersDestroyed > 0 ? 'good' : 'neutral',
      },
      {
        label: 'Integridade do P-47',
        value: `${summary.integrityPct}%`,
        tone: summary.integrityPct >= 60 ? 'good' : 'bad',
      },
      {
        label: 'Tempo da missão',
        value: summary.missionTimeText,
        tone: 'neutral',
      },
    ];
    this.debriefTableEl.innerHTML = rows
      .map(
        (r) =>
          `<div class="debrief-row"><span class="debrief-label">${r.label}</span><span class="debrief-value debrief-value--${r.tone}">${r.value}</span></div>`,
      )
      .join('');
    this.debriefResultEl.textContent = summary.resultText;
    this.debriefActionsEl.innerHTML =
      '<button type="button" class="screen-btn screen-btn--primary" data-action="retry">VOAR NOVAMENTE</button>' +
      '<button type="button" class="screen-btn" data-action="menu">MENU PRINCIPAL</button>';
    void state;
  }

  private updateGameOver(state: GameState, summary: DebriefSummary | null): void {
    const m = state.mission;
    const lost = m.deadPilots.length > 0 ? m.deadPilots.join(', ') : `${m.pilotsLostThisMission} pilotos`;
    const integrity = summary ? ` Última integridade do P-47: ${summary.integrityPct}%.` : '';
    this.gameoverTextEl.textContent =
      `Todos os pilotos do 1º GAvCa foram perdidos em combate.${integrity} ` +
      `Pilotos abatidos: ${lost}. O esquadrão precisa ser reorganizado antes de voltar ao Piave.`;
  }
}
