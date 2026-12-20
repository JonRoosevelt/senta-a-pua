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
import { MISSION_RULES } from '../mission/rules.ts';
import type { DebriefSummary } from '../mission/session.ts';
import { BRIEFING_SLIDES, getCaptionAtTime } from './briefingScript.ts';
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
  onPlayBriefingAudio?: (
    url: string,
    onEnded: () => void,
    onBlocked: () => void,
    onPlaying: () => void,
  ) => void;
  onStopBriefingAudio?: () => void;
  onRetryBriefingAudio?: (onPlaying: () => void) => void;
  onGetBriefingAudioTime?: () => number | null;
  onBriefingSlideChime?: () => void;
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

type BriefingViewMode = 'cutscene' | 'card';

const CUTSCENE_TAIL_SEC = 0.5;
const STAR_POLYGON_POINTS =
  '12,2 15.09,8.26 22,9.27 17,14.14 18.18,21.02 12,17.77 5.82,21.02 7,14.14 2,9.27 8.91,8.26';

function starSvg(filled: boolean): string {
  const variant = filled ? 'debrief-star--filled' : 'debrief-star--empty';
  const fill = filled ? '#F2C94C' : '#5A626A';
  return (
    `<svg class="debrief-star ${variant}" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">` +
    `<polygon points="${STAR_POLYGON_POINTS}" fill="${fill}"/></svg>`
  );
}

function resolvePublicUrl(path: string): string {
  const base = import.meta.env.BASE_URL ?? '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}${path.replace(/^\/+/, '')}`;
}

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
  private readonly completeNoticeEl: HTMLDivElement;
  private readonly briefingCutsceneEl: HTMLDivElement;
  private readonly briefingCardEl: HTMLDivElement;
  private readonly cutscenePlates: [HTMLImageElement, HTMLImageElement];
  private readonly cutsceneDots: HTMLSpanElement[];
  private readonly cutsceneStampEl: HTMLDivElement;
  private readonly cutsceneCaptionEl: HTMLDivElement;
  private readonly cutsceneSoundBtn: HTMLButtonElement;
  private readonly cutsceneAudioPromptBtn: HTMLButtonElement;
  private readonly cutsceneNextBtn: HTMLButtonElement;
  private readonly cutsceneLaunchBtn: HTMLButtonElement;
  private readonly pilotLineEl: HTMLDivElement;
  private readonly debriefTitleEl: HTMLDivElement;
  private readonly debriefGradeEl: HTMLDivElement;
  private readonly debriefFactorsEl: HTMLDivElement;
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
  private readonly invertToggleEl: HTMLButtonElement;

  private focusIndex = -1;
  private focusList: HTMLButtonElement[] = [];
  private active: ScreenName | null = null;
  private lastKey = '';
  private farewellActive = false;
  private briefingMode: BriefingViewMode = 'cutscene';
  private slideIndex = 0;
  private slideElapsedSec = 0;
  private slideEndTailSec: number | null = null;
  private slideAudioFinished = false;
  private slideRevealShown = false;
  private activePlateSlot: 0 | 1 = 0;
  private lastCaptionText = '';
  private preloadedSlides = false;

  constructor(root: HTMLElement, callbacks: ScreenCallbacks) {
    this.callbacks = callbacks;
    root.classList.add('screens-root');
    root.innerHTML = '';

    const mission = MISSIONS[0]!;
    const v = MISSION_RULES.victory;
    const f = MISSION_RULES.failure;
    const r = MISSION_RULES.resources;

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
        <div class="menu-notice menu-notice--complete" data-role="complete-notice" hidden>Missão 1 concluída — use Novo Jogo para jogar novamente.</div>
        <div class="menu-footer" data-role="menu-footer"></div>
      </div>`;

    // Briefing (4-slide illustrated cutscene + compact ORDEM DE OPERAÇÃO card)
    const briefing = document.createElement('div');
    briefing.className = 'screen screen--briefing';
    briefing.dataset.screen = 'briefing';
    briefing.innerHTML = `
      <div class="briefing-cutscene" data-role="briefing-cutscene">
        <div class="cutscene-stage">
          <img class="cutscene-plate cutscene-plate--a" data-role="plate-a" alt="" decoding="async" />
          <img class="cutscene-plate cutscene-plate--b" data-role="plate-b" alt="" decoding="async" />
          <div class="cutscene-vignette"></div>
        </div>
        <div class="cutscene-topbar">
          <div class="cutscene-eyebrow">MISSÃO 01 · PONTE DO PIAVE</div>
          <div class="cutscene-dots" data-role="cutscene-dots" aria-label="Progresso do briefing">
            <span class="cutscene-dot"></span>
            <span class="cutscene-dot"></span>
            <span class="cutscene-dot"></span>
            <span class="cutscene-dot"></span>
          </div>
          <div class="cutscene-controls">
            <button type="button" class="cutscene-ctrl-btn cutscene-ctrl-btn--audio" data-action="cutscene-retry-audio" data-role="cutscene-audio-prompt" hidden>TOQUE PARA OUVIR</button>
            <button type="button" class="cutscene-ctrl-btn" data-action="toggle-sound" data-role="cutscene-sound">SOM: LIGADO</button>
            <button type="button" class="cutscene-ctrl-btn cutscene-ctrl-btn--skip" data-action="cutscene-skip">PULAR</button>
          </div>
        </div>
        <div class="cutscene-stamp" data-role="cutscene-stamp" hidden></div>
        <div class="cutscene-bottom">
          <div class="cutscene-caption" data-role="cutscene-caption" aria-live="polite"></div>
          <div class="cutscene-bottom-actions">
            <button type="button" class="screen-btn cutscene-next-btn" data-action="cutscene-next" data-role="cutscene-next">PRÓXIMO</button>
            <button type="button" class="screen-btn screen-btn--primary cutscene-launch-btn" data-action="launch" data-role="cutscene-launch" hidden>DECOLAR</button>
          </div>
        </div>
      </div>
      <div class="screen-card briefing-card briefing-card--compact" data-role="briefing-card" hidden>
        <div class="screen-eyebrow">ORDEM DE OPERAÇÃO · MISSÃO 01</div>
        <div class="briefing-header-row">
          <h1 class="screen-title">${mission.title}</h1>
          <div class="screen-subtitle">${mission.subtitle}</div>
        </div>
        <div class="briefing-lead">Decole, atravesse o Vale do Pó em reconhecimento armado, destrua a ponte ferroviária do Rio Piave, rompa contato e volte à base.</div>
        <div class="briefing-chips">
          <div class="briefing-chip">
            <span class="briefing-chip-label">VITÓRIA</span>
            <span class="briefing-chip-value">${v.pillarsToDestroy} de ${v.pillarsTotal} pilares da ponte + volta à base</span>
          </div>
          <div class="briefing-chip briefing-chip--warn">
            <span class="briefing-chip-label">FALHA</span>
            <span class="briefing-chip-value">${f.pilotsTotal} pilotos perdidos ou sem munição para a ponte</span>
          </div>
          <div class="briefing-chip">
            <span class="briefing-chip-label">PILOTOS</span>
            <span class="briefing-chip-value">${f.pilotsTotal} · ${f.deathsPerPilot} quedas no mesmo checkpoint = 1 piloto</span>
          </div>
          <div class="briefing-chip briefing-chip--gold">
            <span class="briefing-chip-label">NOTA</span>
            <span class="briefing-chip-value">1★ a 5★ · desempenho no debrief</span>
          </div>
        </div>
        <details class="briefing-rules-details">
          <summary class="briefing-rules-summary">REGRAS</summary>
          <div class="briefing-rules-body">
            <div><strong>Prioridade:</strong> A ponte ferroviária é o objetivo principal. Bombas nos pilares; economize munição para o retorno.</div>
            <div><strong>Alvos de oportunidade:</strong> Defesas e alvos no vale só são confirmados no reconhecimento e no sobrevoo — são secundários e opcionais conforme a munição (nunca causam falha).</div>
            <div><strong>Recursos:</strong> Casco ${r.hullPct}% · ${r.ammo} cartuchos .50 cal · ${r.bombs} bombas de 500 lb (recarregam no checkpoint; alvos destruídos permanecem).</div>
            <div><strong>Avaliação (1★ a 5★):</strong> Pesa objetivos cumpridos, integridade do casco, baixas de pilotos e eficiência de munição.</div>
          </div>
        </details>
        <div class="briefing-pilot-line" data-role="pilot-line"></div>
        <div class="screen-btn-row briefing-btn-row">
          <button type="button" class="screen-btn screen-btn--primary" data-action="launch">DECOLAR</button>
          <button type="button" class="screen-btn" data-action="replay-briefing">REVER BRIEFING</button>
          <button type="button" class="screen-btn" data-action="back">MENU PRINCIPAL</button>
        </div>
      </div>`;

    // Debrief
    const debrief = document.createElement('div');
    debrief.className = 'screen';
    debrief.dataset.screen = 'debrief';
    debrief.innerHTML = `
      <div class="screen-card debrief-card">
        <div class="debrief-header">
          <div>
            <div class="screen-eyebrow">DEBRIEFING OPERACIONAL · MISSÃO 01</div>
            <h1 class="screen-title debrief-heading" data-role="debrief-title">MISSÃO CUMPRIDA!</h1>
            <div class="screen-subtitle">${mission.title} · ${mission.subtitle}</div>
          </div>
          <div class="debrief-rating" data-role="debrief-grade" hidden></div>
        </div>
        <div class="screen-rule"></div>
        <div class="debrief-factors" data-role="debrief-factors" hidden></div>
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
        <div class="pause-rules">
          <div class="pause-rules-title">REGRAS DA MISSÃO</div>
          <div class="pause-rules-lines">
            <div><strong>Vitória:</strong> ${v.pillarsToDestroy} de ${v.pillarsTotal} pilares + volta à base</div>
            <div><strong>Falha:</strong> ${f.pilotsTotal} pilotos perdidos ou munição esgotada</div>
            <div><strong>Pilotos:</strong> ${f.deathsPerPilot} quedas no mesmo checkpoint = 1 piloto (${f.pilotsTotal})</div>
            <div><strong>Nota:</strong> 1★ a 5★ · ponte, oportunidade, casco, pilotos e munição</div>
          </div>
          <div class="pause-rules-compact">${v.pillarsToDestroy} de ${v.pillarsTotal} pilares + voltar · ${f.deathsPerPilot} quedas = 1 piloto (${f.pilotsTotal}) · sem munição = missão comprometida</div>
        </div>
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
    this.completeNoticeEl = q<HTMLDivElement>(menu, '[data-role="complete-notice"]');
    this.briefingCutsceneEl = q<HTMLDivElement>(briefing, '[data-role="briefing-cutscene"]');
    this.briefingCardEl = q<HTMLDivElement>(briefing, '[data-role="briefing-card"]');
    this.cutscenePlates = [
      q<HTMLImageElement>(briefing, '[data-role="plate-a"]'),
      q<HTMLImageElement>(briefing, '[data-role="plate-b"]'),
    ];
    this.cutsceneDots = Array.from(
      briefing.querySelectorAll<HTMLSpanElement>('[data-role="cutscene-dots"] .cutscene-dot'),
    );
    this.cutsceneStampEl = q<HTMLDivElement>(briefing, '[data-role="cutscene-stamp"]');
    this.cutsceneCaptionEl = q<HTMLDivElement>(briefing, '[data-role="cutscene-caption"]');
    this.cutsceneSoundBtn = q<HTMLButtonElement>(briefing, '[data-role="cutscene-sound"]');
    this.cutsceneAudioPromptBtn = q<HTMLButtonElement>(
      briefing,
      '[data-role="cutscene-audio-prompt"]',
    );
    this.cutsceneNextBtn = q<HTMLButtonElement>(briefing, '[data-role="cutscene-next"]');
    this.cutsceneLaunchBtn = q<HTMLButtonElement>(briefing, '[data-role="cutscene-launch"]');
    this.pilotLineEl = q<HTMLDivElement>(briefing, '[data-role="pilot-line"]');
    this.debriefTitleEl = q<HTMLDivElement>(debrief, '[data-role="debrief-title"]');
    this.debriefGradeEl = q<HTMLDivElement>(debrief, '[data-role="debrief-grade"]');
    this.debriefFactorsEl = q<HTMLDivElement>(debrief, '[data-role="debrief-factors"]');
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
      if (btn) {
        event.preventDefault();
        this.handleAction(btn.dataset.action ?? '');
        return;
      }
      if (this.isCutsceneActive() && target?.closest('[data-role="briefing-cutscene"]')) {
        event.preventDefault();
        this.advanceCutscene(false);
      }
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
        this.callbacks.onStopBriefingAudio?.();
        this.callbacks.onLaunch();
        break;
      case 'back':
        this.callbacks.onStopBriefingAudio?.();
        this.callbacks.onBackToMenu();
        break;
      case 'cutscene-skip':
        this.skipCutscene();
        break;
      case 'cutscene-next':
        this.advanceCutscene(true);
        break;
      case 'cutscene-retry-audio':
        this.callbacks.onRetryBriefingAudio?.(() => {
          this.cutsceneAudioPromptBtn.hidden = true;
        });
        break;
      case 'replay-briefing':
        this.showBriefingSlide(0);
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

  isCutsceneActive(): boolean {
    return this.active === 'briefing' && this.briefingMode === 'cutscene';
  }

  skipCutscene(): boolean {
    if (this.active !== 'briefing') return false;
    this.callbacks.onStopBriefingAudio?.();
    this.briefingMode = 'card';
    this.slideEndTailSec = null;
    this.briefingCutsceneEl.hidden = true;
    this.briefingCardEl.hidden = false;
    this.screens.briefing.classList.remove('is-cutscene');
    this.clearGamepadFocus();
    return true;
  }

  showBriefingSlide(index: number): boolean {
    if (this.active !== 'briefing') return false;
    const clamped = Math.max(0, Math.min(BRIEFING_SLIDES.length - 1, Math.floor(index)));
    this.enterCutsceneSlide(clamped);
    return true;
  }

  advanceCutscene(allowLaunchOnLast = true): boolean {
    if (!this.isCutsceneActive()) return false;
    const lastIdx = BRIEFING_SLIDES.length - 1;
    if (this.slideIndex < lastIdx) {
      this.enterCutsceneSlide(this.slideIndex + 1);
      return true;
    }
    if (!this.slideRevealShown) {
      this.revealFinalSlideCallout();
      return true;
    }
    if (allowLaunchOnLast) {
      this.callbacks.onStopBriefingAudio?.();
      this.callbacks.onLaunch();
      return true;
    }
    return false;
  }

  tickBriefing(dtSec: number): void {
    if (!this.isCutsceneActive()) return;
    const slide = BRIEFING_SLIDES[this.slideIndex];
    if (!slide) return;

    const audioTime = this.callbacks.onGetBriefingAudioTime?.() ?? null;
    if (audioTime !== null) {
      this.slideElapsedSec = Math.max(this.slideElapsedSec, audioTime);
    } else {
      this.slideElapsedSec += Math.max(0, dtSec);
    }

    const caption = getCaptionAtTime(slide, this.slideElapsedSec);
    if (caption !== this.lastCaptionText) {
      this.lastCaptionText = caption;
      this.cutsceneCaptionEl.textContent = caption;
    }

    const isLast = this.slideIndex === BRIEFING_SLIDES.length - 1;
    if (isLast && !this.slideRevealShown) {
      const lastCapStart = slide.captions[slide.captions.length - 1]?.startSec ?? slide.durationSec;
      if (this.slideElapsedSec >= lastCapStart || this.slideAudioFinished) {
        this.revealFinalSlideCallout();
      }
    }

    if (this.slideEndTailSec !== null) {
      this.slideEndTailSec -= Math.max(0, dtSec);
      if (this.slideEndTailSec <= 0) {
        this.slideEndTailSec = null;
        if (!isLast) {
          this.enterCutsceneSlide(this.slideIndex + 1);
        }
      }
      return;
    }

    if (!this.slideAudioFinished && this.slideElapsedSec >= slide.durationSec + CUTSCENE_TAIL_SEC) {
      if (!isLast) {
        this.enterCutsceneSlide(this.slideIndex + 1);
      } else if (!this.slideRevealShown) {
        this.revealFinalSlideCallout();
      }
    }
  }

  private preloadBriefingImages(): void {
    if (this.preloadedSlides || typeof Image === 'undefined') return;
    this.preloadedSlides = true;
    for (const slide of BRIEFING_SLIDES) {
      const img = new Image();
      img.src = resolvePublicUrl(slide.image);
    }
  }

  private enterCutsceneSlide(index: number): void {
    const slide = BRIEFING_SLIDES[index];
    if (!slide) return;
    this.preloadBriefingImages();

    this.briefingMode = 'cutscene';
    this.slideIndex = index;
    this.slideElapsedSec = 0;
    this.slideEndTailSec = null;
    this.slideAudioFinished = false;
    this.slideRevealShown = false;
    this.lastCaptionText = '';

    this.briefingCutsceneEl.hidden = false;
    this.briefingCardEl.hidden = true;
    this.screens.briefing.classList.add('is-cutscene');
    this.briefingCutsceneEl.classList.remove('is-final-reveal');
    this.briefingCutsceneEl.dataset.slide = String(index);
    this.cutsceneAudioPromptBtn.hidden = true;
    this.clearGamepadFocus();

    // Crossfade between the two full-bleed plates and bind Ken Burns motion per slide.
    const nextSlot: 0 | 1 = this.activePlateSlot === 0 ? 1 : 0;
    const prevImg = this.cutscenePlates[this.activePlateSlot];
    const nextImg = this.cutscenePlates[nextSlot];
    this.activePlateSlot = nextSlot;

    const kb = slide.kenBurns;
    nextImg.style.setProperty('--kb-from-scale', String(kb.from.scale));
    nextImg.style.setProperty('--kb-from-x', `${kb.from.translateXPct}%`);
    nextImg.style.setProperty('--kb-from-y', `${kb.from.translateYPct}%`);
    nextImg.style.setProperty('--kb-to-scale', String(kb.to.scale));
    nextImg.style.setProperty('--kb-to-x', `${kb.to.translateXPct}%`);
    nextImg.style.setProperty('--kb-to-y', `${kb.to.translateYPct}%`);
    nextImg.style.setProperty('--kb-dur', `${slide.durationSec.toFixed(2)}s`);
    nextImg.src = resolvePublicUrl(slide.image);
    nextImg.alt = slide.captions[0]?.text ?? '';
    nextImg.classList.remove('is-animating');
    void nextImg.offsetWidth;
    nextImg.classList.add('is-active', 'is-animating');
    prevImg.classList.remove('is-active');

    for (let i = 0; i < this.cutsceneDots.length; i += 1) {
      const dot = this.cutsceneDots[i]!;
      dot.classList.toggle('is-active', i === index);
      dot.classList.toggle('is-done', i < index);
    }

    const isLast = index === BRIEFING_SLIDES.length - 1;
    if (slide.stamp && !isLast) {
      this.cutsceneStampEl.textContent = slide.stamp;
      this.cutsceneStampEl.classList.remove('cutscene-stamp--hero');
      this.cutsceneStampEl.hidden = false;
    } else {
      this.cutsceneStampEl.hidden = true;
      this.cutsceneStampEl.classList.remove('cutscene-stamp--hero');
    }

    this.cutsceneNextBtn.hidden = isLast;
    this.cutsceneLaunchBtn.hidden = !isLast;

    const initialCaption = getCaptionAtTime(slide, 0);
    this.lastCaptionText = initialCaption;
    this.cutsceneCaptionEl.textContent = initialCaption;

    if (index === 0) {
      this.callbacks.onBriefingSlideChime?.();
    }
    this.callbacks.onPlayBriefingAudio?.(
      resolvePublicUrl(slide.audio),
      () => {
        if (!this.isCutsceneActive() || this.slideIndex !== index) return;
        this.slideAudioFinished = true;
        if (isLast) {
          this.revealFinalSlideCallout();
        } else {
          this.slideEndTailSec = CUTSCENE_TAIL_SEC;
        }
      },
      () => {
        if (!this.isCutsceneActive() || this.slideIndex !== index) return;
        this.cutsceneAudioPromptBtn.hidden = false;
      },
      () => {
        if (!this.isCutsceneActive() || this.slideIndex !== index) return;
        this.cutsceneAudioPromptBtn.hidden = true;
      },
    );
  }

  private revealFinalSlideCallout(): void {
    const slide = BRIEFING_SLIDES[BRIEFING_SLIDES.length - 1]!;
    this.slideRevealShown = true;
    this.briefingCutsceneEl.classList.add('is-final-reveal');
    if (slide.stamp) {
      this.cutsceneStampEl.textContent = slide.stamp;
      this.cutsceneStampEl.classList.add('cutscene-stamp--hero');
      this.cutsceneStampEl.hidden = false;
    }
    this.cutsceneLaunchBtn.hidden = false;
    this.cutsceneNextBtn.hidden = true;
  }

  show(screen: ScreenName | null): void {
    if (this.active === screen) return;
    const prev = this.active;
    this.active = screen;
    this.clearGamepadFocus();
    if (prev === 'briefing' && screen !== 'briefing') {
      this.callbacks.onStopBriefingAudio?.();
      this.slideEndTailSec = null;
      this.screens.briefing.classList.remove('is-cutscene');
    }
    for (const name of Object.keys(this.screens) as ScreenName[]) {
      const node = this.screens[name];
      const on = name === screen;
      node.classList.toggle('is-visible', on);
      node.hidden = !on;
    }
    if (screen === 'briefing') {
      this.enterCutsceneSlide(0);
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
    if (!deltaY || this.isCutsceneActive()) return;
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
    if (this.isCutsceneActive()) {
      return this.advanceCutscene(true);
    }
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
    if (this.isCutsceneActive()) {
      return this.skipCutscene();
    }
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
    else if (name === 'briefing') this.updateBriefing(state, muted);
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
        return `menu|${m.screen}|${state.save.continueVisible}|${state.save.invalidSaveNotice}|${state.save.completedNotice}|${modeKey(modeUi)}`;
      case 'briefing':
        return `briefing|${m.pilotIndex}|${m.pilotsRemaining}|${m.missionIndex}|${muted ? 'mudo' : 'ligado'}`;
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
    this.completeNoticeEl.hidden = !state.save.completedNotice;
    this.applyInputModeUi(modeUi);
  }

  private updateBriefing(state: GameState, muted: boolean): void {
    const m = state.mission;
    const pilot = PILOTS[m.pilotIndex] ?? 'Piloto Substituto';
    this.pilotLineEl.textContent = `PILOTO: ${pilot.toUpperCase()} | PILOTOS RESTANTES: ${m.pilotsRemaining}`;
    this.cutsceneSoundBtn.textContent = muted ? 'SOM: MUDO' : 'SOM: LIGADO';
    this.cutsceneSoundBtn.setAttribute('aria-pressed', String(muted));
  }

  private updateDebrief(state: GameState, summary: DebriefSummary | null): void {
    if (!summary) {
      this.debriefGradeEl.hidden = true;
      this.debriefGradeEl.className = 'debrief-rating';
      this.debriefGradeEl.removeAttribute('aria-label');
      this.debriefGradeEl.innerHTML = '';
      this.debriefFactorsEl.hidden = true;
      this.debriefFactorsEl.innerHTML = '';
      this.debriefTableEl.innerHTML = '';
      this.debriefResultEl.textContent = '';
      this.debriefActionsEl.innerHTML = '';
      return;
    }
    this.debriefTitleEl.textContent = 'MISSÃO CUMPRIDA!';
    const rating = summary.rating;
    const f = rating.factors;
    if (rating.stars !== null && rating.rankLabel !== null) {
      const stars = rating.stars;
      const starsHtml = [1, 2, 3, 4, 5].map((n) => starSvg(n <= stars)).join('');
      this.debriefGradeEl.hidden = false;
      this.debriefGradeEl.className = `debrief-rating debrief-rating--stars-${stars}`;
      this.debriefGradeEl.setAttribute(
        'aria-label',
        `Avaliação: ${stars} de 5 estrelas — ${rating.rankLabel}`,
      );
      this.debriefGradeEl.innerHTML =
        '<div class="debrief-rating-eyebrow">AVALIAÇÃO DA MISSÃO</div>' +
        `<div class="debrief-stars" role="img" aria-hidden="true">${starsHtml}</div>` +
        `<div class="debrief-rank-label">${rating.rankLabel}</div>`;
    } else {
      this.debriefGradeEl.hidden = true;
      this.debriefGradeEl.className = 'debrief-rating';
      this.debriefGradeEl.removeAttribute('aria-label');
      this.debriefGradeEl.innerHTML = '';
    }
    const totalPilots = MISSION_RULES.failure.pilotsTotal;
    const remainingPilots = Math.max(0, Math.min(totalPilots, state.mission.pilotsRemaining));
    const fiveStarHull = MISSION_RULES.rating.tiers.five.minIntegrityPct;
    const factors: Array<{
      label: string;
      value: string;
      tone: 'good' | 'bad' | 'neutral';
      sub: string;
    }> = [
      {
        label: 'OBJETIVOS',
        value: f.objectivesLabel,
        tone: rating.secondariesHit >= 2 ? 'good' : 'neutral',
        sub: 'Primário e oportunidade',
      },
      {
        label: 'CASCO',
        value: `${Math.round(f.hullPct)}%`,
        tone: f.hullPct >= fiveStarHull ? 'good' : f.hullPct >= 40 ? 'neutral' : 'bad',
        sub: 'Integridade do P-47',
      },
      {
        label: 'PILOTOS',
        value: `${f.pilotsLost} baixas`,
        tone: f.pilotsLost === 0 ? 'good' : 'bad',
        sub: `${remainingPilots}/${totalPilots} disponíveis`,
      },
      {
        label: 'MUNIÇÃO',
        value: `${Math.round(f.efficiencyPct)}%`,
        tone: 'neutral',
        sub: 'Eficiência de combate',
      },
    ];
    this.debriefFactorsEl.hidden = false;
    this.debriefFactorsEl.innerHTML = factors
      .map(
        (x) =>
          `<div class="debrief-factor"><span class="debrief-factor-label">${x.label}</span>` +
          `<span class="debrief-factor-value${x.tone === 'neutral' ? '' : ` debrief-value--${x.tone}`}">${x.value}</span>` +
          `<span class="debrief-factor-sub">${x.sub}</span></div>`,
      )
      .join('');
    const rows: Array<{ label: string; value: string; tone: 'good' | 'bad' | 'neutral' }> = [
      {
        label: 'Ponte ferroviária',
        value: summary.bridgeDestroyed ? 'Destruída' : 'Operacional',
        tone: summary.bridgeDestroyed ? 'good' : 'bad',
      },
      {
        label: 'Secundários',
        value: `${rating.secondariesHit}/${MISSION_RULES.secondariesRequired}`,
        tone: rating.secondariesHit >= 2 ? 'good' : 'neutral',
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
        tone: summary.integrityPct >= fiveStarHull ? 'good' : 'bad',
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
