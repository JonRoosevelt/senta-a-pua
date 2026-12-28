import { CAST } from '../audio/characters.ts';
import { getTimedCaption, SEGUNDA_DIARY } from '../audio/segundaAudio.ts';
import type { OrdnanceStatus } from '../combat/ordnance.ts';
import {
  getControlHints,
  inputModeButtonText,
  type ControllerBrand,
  type InputMode,
} from '../core/input.ts';
import type { GameState } from '../core/state.ts';
import { DEBUG_GATE } from '../debug/gate.ts';
import { CAMPAIGN_ORDER, getMissionDefById, isChapterId, type ChapterId } from '../mission/catalog.ts';
import { saveRecoveryText } from '../mission/campaign.ts';
import { getChapter } from '../mission/chapter.ts';
import { PROLOGUE_RADIO_LINES } from '../mission/prologueConfig.ts';
import { MISSION_RULES } from '../mission/rules.ts';
import { SUFFOLK_CONFIG } from '../mission/suffolkConfig.ts';
import type { DebriefSummary, PiaveBriefing, SegundaDebriefView, SegundaLaunchStatus } from '../mission/session.ts';
import { SEGUNDA_COPY, type SegundaLossCause } from '../mission/segundaSession.ts';
import type { SuffolkDebriefView } from '../mission/suffolkSession.ts';
import {
  BRIEFING_SLIDES,
  CUTSCENE_TAIL_SEC,
  EMBLEM_ASSETS,
  FLASHBACK_SLIDES,
  SEGUNDA_MAP,
  SUZZARA_MAP,
  SUZZARA_ORDERS,
  SUZZARA_HORIZON,
  getBriefingSlides,
  getCaptionAtTime,
  type BriefingSlide,
  type FlashbackSlide,
} from './briefingScript.ts';
import type { HudOverlayData } from './hudData.ts';
import { PiavePresentation, type PiaveScene } from './piavePresentation.ts';
import './screens.css';

const blast = PROLOGUE_RADIO_LINES.pro_hit_blind;
const suzzaraRings = `
    <g class="guns"><circle cx="656" cy="576" r="58"/><circle cx="1052" cy="576" r="58"/></g>
    <g class="trucks">
      <ellipse cx="720.8" cy="405" rx="48" ry="29"/>
      <ellipse cx="983.6" cy="387" rx="48" ry="29"/>
      <ellipse cx="929.6" cy="207" rx="48" ry="29"/>
    </g>
    <g class="roof"><ellipse cx="854" cy="288" rx="67" ry="43"/></g>
`;
const suzzaraHighlights = `
  <svg class="suzzara-highlights" viewBox="0 0 1280 720" aria-hidden="true" fill="none">
    <g stroke="#fff6dc" stroke-width="4">${suzzaraRings}</g>
    <g stroke="#802e1e" stroke-width="2">${suzzaraRings}</g>
  </svg>`;

export interface ScreenCallbacks {
  onStart?: () => void;
  onContinue: () => void;
  onNewGame: () => void;
  getSelectableChapters?: () => readonly ChapterId[];
  onSelectChapter?: (chapter: ChapterId) => void;
  onQuit: () => void;
  onLaunch: () => void;
  onBackToMenu: () => void;
  onRetry: () => void;
  onReorganize: () => void;
  onFarewellBack: () => void;
  onResume: () => void;
  onReviewSegundaMemory?: () => void;
  onRestartCheckpoint: () => void;
  onToggleSound: () => void;
  onToggleInvertPitch: () => void;
  onPauseMenu: () => void;
  onRewindCheckpoint: () => void;
  onRestartMission: () => void;
  onToggleInputMode: () => void;
  onPreloadBriefingAudio?: (url: string) => void;
  onPlayBriefingAudio?: (
    url: string,
    onEnded: () => void,
    onBlocked: () => void,
    onPlaying: () => void,
  ) => void;
  onPauseBriefing?: (paused: boolean) => void;
  onPiaveReturnEnd?: () => void;
  onStopBriefingAudio?: () => void;
  onRetryBriefingAudio?: (onPlaying: () => void) => void;
  onGetBriefingAudioTime?: () => number | null | 'pending';
  onBriefingSlideChime?: () => void;
  onFlashbackComplete?: () => void;
  onSuffolkContinue?: () => void;
  onPiaveContinue?: () => void;
}

type PauseDetails = Pick<HudOverlayData, 'task' | 'primaryObjectives' | 'secondaryReveals' | 'pauseInstruction'> & {
  recentRadio: readonly { speaker: string; text: string }[];
};

export interface ScreenSyncExtras {
  prologueMiss?: string;
  pauseDetails?: PauseDetails;
  flashbackActive?: boolean;
  blastCue?: 'hit' | 'metal';
  suffolkDebrief?: SuffolkDebriefView | null;
  segundaDebrief?: SegundaDebriefView | null;
  segundaLaunchStatus?: SegundaLaunchStatus;
  segundaMemoryReplay?: boolean;
  replay?: boolean;
  piaveBriefing?: PiaveBriefing;
  piaveReturn?: boolean;
}

const SEGUNDA_LOSS_TEXT: Record<SegundaLossCause, string> = {
  ground: 'Colisão com o solo.',
  flak: 'Fogo antiaéreo.',
  other: 'O P-47 caiu.',
};

export interface InputModeUi {
  mode: InputMode;
  preferredMode?: InputMode;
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
  | 'missions'
  | 'briefing'
  | 'flashback'
  | 'debrief'
  | 'suffolk_debrief'
  | 'game_over'
  | 'out_of_ordnance'
  | 'farewell'
  | 'pause';

type BriefingViewMode = 'cutscene' | 'card';

const CHAPTER_PAINTING = {
  prologue: { image: 'ritorno', title: 'Suzzara' },
  suffolk: { image: 'suffolk', title: 'Suffolk Field' },
  piave: { image: 'piave', title: 'Ponte do Piave' },
  segunda: { image: 'ostiglia', title: 'A Segunda Passagem' },
} satisfies Record<ChapterId, { image: string; title: string }>;

const CHAPTER_EYEBROW: Record<ChapterId, string> = {
  prologue: 'PRÓLOGO · O DEPÓSITO DE SUZZARA',
  suffolk: 'TREINAMENTO · SUFFOLK FIELD',
  piave: 'MISSÃO 01 · PONTE DO PIAVE',
  segunda: 'MISSÃO 02 · A SEGUNDA PASSAGEM',
};

const SUFFOLK_RECOVERY_INSTRUCTION =
  `Ao soltar a bomba, puxe para cima. Alcance pelo menos ${SUFFOLK_CONFIG.diveRecoverMinAltitudeAgl} m do solo.`;
const SUFFOLK_GATES = `Passe pelos ${SUFFOLK_CONFIG.ringsRequired} portões em ordem.`;
const SUFFOLK_PANELS = `Destrua ${SUFFOLK_CONFIG.gunneryRequired} dos ${SUFFOLK_CONFIG.gunneryTargets.length} painéis com rajadas curtas.`;
const SUFFOLK_BOMB = `Mire no círculo quadriculado. ${SUFFOLK_RECOVERY_INSTRUCTION}`;
const SUFFOLK_RETURN = 'Último portão → final direta. Pouse e pare na pista.';

const CHAPTER_CARD: Record<
  ChapterId,
  { eyebrow: string; lead: string; chips: Array<{ label: string; value: string; tone?: 'warn' | 'gold' }>; rules: string[] }
> = {
  piave: {
    eyebrow: 'ORDEM DE OPERAÇÃO · MISSÃO 01',
    lead: 'Decole, atravesse o Vale do Pó em reconhecimento armado, destrua a ponte ferroviária do Rio Piave, rompa contato e volte à base.',
    chips: [],
    rules: [],
  },
  segunda: {
    eyebrow: 'ORDEM DE OPERAÇÃO · MISSÃO 02',
    lead: getMissionDefById('segunda')!.briefing,
    chips: [],
    rules: [
      'Entre pelo sudeste. Procure a casa da eclusa de telhado verde.',
      'Veja os canhões no vagão antes de atirar. Mire na locomotiva.',
      'Volte a Pisa e pare na pista.',
    ],
  },
  prologue: {
    eyebrow: 'SUZZARA · 54ª MISSÃO',
    lead: SUZZARA_ORDERS.join(' '),
    chips: [],
    rules: ['Siga a estrada até o pátio.', 'Mire no centro do telhado, acima da entrada escura.'],
  },
  suffolk: {
    eyebrow: 'ORDEM DE OPERAÇÃO · TREINAMENTO',
    lead: `Decole com o mar à esquerda. ${SUFFOLK_GATES} ${SUFFOLK_PANELS}`,
    chips: [
      { label: 'BOMBARDEIO', value: SUFFOLK_BOMB },
      { label: 'POUSO', value: SUFFOLK_RETURN, tone: 'gold' },
    ],
    rules: [
      'O terceiro portão fica perto da praia. Vire para o interior rumo ao quarto.',
      `A bomba deve cair a até ${SUFFOLK_CONFIG.bullseyeQualifyRadius} m do centro. Mantenha pelo menos ${SUFFOLK_CONFIG.diveRecoverMinAltitudeAgl} m de altura após o impacto.`,
    ],
  },
};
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

export function resolvePublicUrl(path: string): string {
  const base = import.meta.env.BASE_URL ?? '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}${path.replace(/^\/+/, '')}`;
}

function q<T extends HTMLElement>(root: HTMLElement, selector: string): T {
  const node = root.querySelector(selector);
  if (!node) throw new Error(`Missing screen node: ${selector}`);
  return node as T;
}

const TACTICAL_KEYS: Partial<Record<string, readonly [string, ...string[]]>> = {
  prologue_brief_02: ['Suzzara · Depósitos de munição', '2 canhões na entrada do pátio', '2 dos 3 caminhões'],
  prologue_brief_03: ['Suzzara · Depósitos de munição', '2 canhões na entrada do pátio', '2 dos 3 caminhões', 'Mire no centro do telhado, acima da entrada escura.'],
  suffolk_brief_03: [
    'Rota de Suffolk', SUFFOLK_GATES, SUFFOLK_PANELS,
    `Solte a bomba no quadriculado. Suba já a ${SUFFOLK_CONFIG.diveRecoverMinAltitudeAgl} m do solo.`,
    SUFFOLK_RETURN,
  ],
  flashback_05_northbound: [
    'Rumo ao norte',
    'Natal · partida em 2 de agosto de 1944',
    'Miami → Nova Iorque → Suffolk Field',
  ],
};

function updateTacticalKey(cutscene: HTMLElement, slideId: string): void {
  const key = TACTICAL_KEYS[slideId];
  const legend = q<HTMLElement>(cutscene, '.cutscene-tactical-key');
  cutscene.classList.toggle('is-tactical-plate', key !== undefined);
  legend.hidden = key === undefined;
  legend.replaceChildren();
  if (!key) return;

  const [title, ...lines] = key;
  const heading = document.createElement('h2');
  heading.textContent = title;
  const list = document.createElement('ul');
  for (const line of lines) {
    const item = document.createElement('li');
    item.textContent = line;
    list.append(item);
  }
  legend.append(heading, list);
}

function name_farewell(farewellActive: boolean, screen: GameState['mission']['screen']): boolean {
  return farewellActive && screen === 'menu';
}

function modeKey(ui: InputModeUi): string {
  return `${ui.mode}|${ui.preferredMode}|${ui.brand}|${ui.connected ? 'on' : 'off'}|${ui.available.join(',')}`;
}

const SEGUNDA_CHECKPOINT_WRITE_WARNING = 'Não foi possível salvar o checkpoint atual. Continuar usa o último checkpoint salvo.';

export class AppScreens {
  private readonly callbacks: ScreenCallbacks;
  readonly piave: PiavePresentation;
  private piaveBriefing?: PiaveBriefing;
  private readonly screens: Record<ScreenName, HTMLDivElement>;
  private readonly continueBtn: HTMLButtonElement;
  private readonly noticeEl: HTMLDivElement;
  private readonly completeNoticeEl: HTMLDivElement;
  private readonly briefingCutsceneEl: HTMLDivElement;
  private readonly briefingCardEl: HTMLDivElement;
  private readonly briefingCardLaunchBtn: HTMLButtonElement;
  private readonly segundaMapEl: HTMLImageElement;
  private readonly segundaDiaryEl: HTMLImageElement;
  private readonly diaryRetry: HTMLButtonElement;
  private readonly segundaDiaryCaptionEl: HTMLDivElement;
  private readonly cutsceneEyebrowEl: HTMLSpanElement;
  private readonly cardEyebrowEl: HTMLDivElement;
  private readonly cardTitleEl: HTMLHeadingElement;
  private readonly cardSubtitleEl: HTMLDivElement;
  private readonly cardLeadEl: HTMLDivElement;
  private readonly cardChipsEl: HTMLDivElement;
  private readonly cardRulesBodyEl: HTMLDivElement;
  private readonly flashbackCutsceneEl: HTMLDivElement;
  private readonly flashbackPlates: [HTMLImageElement, HTMLImageElement];
  private readonly flashbackDotsWrap: HTMLDivElement;
  private readonly flashbackEmblemEl: HTMLImageElement;
  private readonly flashbackFlagEl: HTMLImageElement;
  private readonly flashbackFlag2El: HTMLImageElement;
  private readonly flashbackBadgeLabelEl: HTMLSpanElement;
  private readonly flashbackChapterEl: HTMLDivElement;
  private readonly flashbackStampEl: HTMLDivElement;
  private readonly flashbackTitleCardEl: HTMLDivElement;
  private readonly flashbackCaptionEl: HTMLDivElement;
  private readonly flashbackSoundBtn: HTMLButtonElement;
  private readonly flashbackAudioPromptBtn: HTMLButtonElement;
  private readonly flashbackNextBtn: HTMLButtonElement;
  private readonly suffolkHand = document.createElement('img');
  private handCuePassed = false;
  private readonly cutscenePlates: [HTMLImageElement, HTMLImageElement];
  private cutsceneDots: HTMLSpanElement[];
  private readonly cutsceneStampEl: HTMLDivElement;
  private readonly cutsceneCaptionEl: HTMLDivElement;
  private readonly cutsceneSoundBtn: HTMLButtonElement;
  private readonly cutsceneAudioPromptBtn: HTMLButtonElement;
  private readonly cutsceneNextBtn: HTMLButtonElement;
  private readonly cutsceneLaunchBtn: HTMLButtonElement;
  private readonly cutscenePauseHintEl: HTMLParagraphElement;
  private readonly pilotLineEl: HTMLDivElement;
  private readonly debriefTitleEl: HTMLDivElement;
  private readonly debriefGradeEl: HTMLDivElement;
  private readonly debriefFactorsEl: HTMLDivElement;
  private readonly debriefTableEl: HTMLDivElement;
  private readonly debriefResultEl: HTMLDivElement;
  private readonly debriefActionsEl: HTMLDivElement;
  private readonly suffolkDebriefSubtitleEl: HTMLDivElement;
  private readonly suffolkDebriefTableEl: HTMLDivElement;
  private readonly suffolkDebriefLearnedEl: HTMLDivElement;
  private readonly suffolkDebriefPilotEl: HTMLSpanElement;
  private readonly debriefPilotEl: HTMLSpanElement;
  private readonly debriefSubtitleEl: HTMLDivElement;
  private readonly pauseEyebrowEl: HTMLDivElement;
  private readonly pauseSubtitleEl: HTMLDivElement;
  private readonly pauseRulesTitleEl: HTMLDivElement;
  private readonly pauseRulesLinesEl: HTMLDivElement;
  private readonly gameoverTextEl: HTMLDivElement;
  private readonly ordnancePillarsEl: HTMLSpanElement;
  private readonly ordnanceAmmoEl: HTMLSpanElement;
  private readonly ordnanceBombsEl: HTMLSpanElement;
  private readonly ordnanceTextEl: HTMLDivElement;
  private readonly menuInputModeBtn: HTMLButtonElement;
  private readonly pauseInputModeBtn: HTMLButtonElement;
  private readonly startButton: HTMLButtonElement;
  private readonly menuFooterEl: HTMLDivElement;
  private readonly pauseLegendEl: HTMLDivElement;
  private readonly pauseInstructionEl: HTMLParagraphElement;
  private readonly pauseTaskEl: HTMLParagraphElement;
  private readonly pauseObjectivesEl: HTMLUListElement;
  private readonly pauseTargetsEl: HTMLUListElement;
  private readonly pauseRadioEl: HTMLDivElement;
  private readonly briefingPauseHintEl: HTMLParagraphElement;
  private readonly soundToggleEl: HTMLButtonElement;
  private readonly invertToggleEl: HTMLButtonElement;

  private focusIndex = -1;
  private focusList: HTMLElement[] = [];
  private active: ScreenName | null = null;
  private lastKey = '';
  private farewellActive = false;
  private briefingMode: BriefingViewMode = 'cutscene';
  private slideIndex = 0;
  private waitingForPlate = false;
  private slideElapsedSec = 0;
  private slideEndTailSec: number | null = null;
  private slideAudioFinished = false;
  private slideRevealShown = false;
  private activePlateSlot: 0 | 1 = 0;
  private lastCaptionText = '';
  private preloadedSlides = false;
  private chapter: ChapterId = 'piave';
  private chapterViewApplied = false;
  private cutsceneSlides: ReadonlyArray<BriefingSlide> = BRIEFING_SLIDES;
  private piaveChipsHtml = '';
  private piaveRulesHtml = '';
  private readonly blastCaptionEl = document.createElement('div');
  private fbSlideIndex = 0;
  private fbElapsedSec = 0;
  private fbEndTailSec: number | null = null;
  private fbAudioFinished = false;
  private fbLastCaption = '';
  private fbActivePlateSlot: 0 | 1 = 0;
  private fbCompleted = false;
  private fbDots: HTMLSpanElement[] = [];
  private flashbackSlides = FLASHBACK_SLIDES;
  private replay = false;
  private diaryElapsedSec: number | null = null;

  constructor(root: HTMLElement, callbacks: ScreenCallbacks, buildId = 'indisponível') {
    this.callbacks = callbacks;
    root.classList.add('screens-root');
    root.innerHTML = '';
    this.blastCaptionEl.className = 'blast-caption';
    this.blastCaptionEl.hidden = true;
    root.append(this.blastCaptionEl);
    root.addEventListener('focusin', (event) => {
      if (event.target !== this.focusList[this.focusIndex]) this.clearGamepadFocus();
    });
    root.addEventListener('focusout', (event) => {
      if (!root.contains(event.relatedTarget as Node | null)) this.clearGamepadFocus();
    });

    // Static default copy is Piave (Mission 1); chapter-specific views overwrite it via applyChapterView.
    const mission = getMissionDefById('piave')!;
    const v = MISSION_RULES.victory;
    const f = MISSION_RULES.failure;
    const r = MISSION_RULES.resources;

    // Menu
    const menu = document.createElement('div');
    menu.className = 'screen screen--main-menu';
    menu.dataset.screen = 'menu';
    menu.innerHTML = `
      <div class="paintings" aria-hidden="true">
        <div></div><div></div><div></div><div></div><div></div>
      </div>
      <button type="button" class="opening-title" data-action="start">
        <span class="opening-panel">
          <span class="opening-label menu-tagline">FORÇA AÉREA BRASILEIRA</span>
          <img src="${EMBLEM_ASSETS.sentaAPua}" alt="Senta a Pua!" />
          <strong>1º Grupo de Aviação de Caça</strong>
          <span class="opening-label">Itália · 1944–1945</span>
          <span data-role="start-prompt"></span>
        </span>
      </button>
      <div class="opening-panel menu-card">
        <h1 class="menu-header-row">
          <img class="menu-emblem" data-role="menu-emblem" src="${EMBLEM_ASSETS.sentaAPua}" alt="Senta a Pua!" />
        </h1>
        <div class="menu-tagline-row opening-label">
          <img class="menu-flag" data-role="menu-flag" src="${EMBLEM_ASSETS.flagBrazil}" alt="" />
          <span>Campanha da Itália</span>
          <img class="menu-fab" data-role="menu-fab" src="${EMBLEM_ASSETS.fabRoundel}" alt="" />
        </div>
        <div class="menu-actions">
          <button type="button" class="screen-btn screen-btn--primary" data-action="continue">CONTINUAR</button>
          <button type="button" class="screen-btn" data-action="new-game">NOVO JOGO</button>
          <button type="button" class="screen-btn" data-action="open-missions">MISSÕES</button>
          <button type="button" class="screen-btn screen-btn--mode" data-action="toggle-input-mode" data-role="menu-input-mode">CONTROLES: TECLADO</button>
          <button type="button" class="screen-btn" data-action="quit">SAIR DO JOGO</button>
        </div>
        <div class="menu-notice" data-role="notice" hidden>Save inválido — use Novo Jogo.</div>
        <div class="menu-notice menu-notice--complete" data-role="complete-notice" hidden>Campanha concluída.</div>
        <div class="menu-footer" data-role="menu-footer"></div>
        <small class="menu-build"></small>
      </div>`;

    q(menu, '.menu-build').textContent = `Versão ${buildId}`;
    this.startButton = q<HTMLButtonElement>(menu, '[data-action="start"]');
    this.startButton.hidden = !callbacks.onStart;
    q(menu, '.menu-card').hidden = !this.startButton.hidden;

    const missions = document.createElement('div');
    missions.className = 'screen screen--missions';
    missions.dataset.screen = 'missions';
    missions.innerHTML = `
      <section class="screen-card missions-card" aria-labelledby="missions-title">
        <header class="missions-header">
          <h1 class="screen-title" id="missions-title" tabindex="-1">Missões</h1>
          <button type="button" class="screen-btn" data-action="close-missions" aria-label="Voltar ao menu principal">VOLTAR</button>
        </header>
        <p>Voe missões avulsas. <span data-role="mission-unlock-hint">Conclua a última missão liberada para abrir a próxima. </span>Para jogar a campanha, use Novo Jogo ou Continuar.</p>
        <ul class="missions-list" data-role="missions-list"></ul>
      </section>`;

    // Briefing (4-slide illustrated cutscene + compact ORDEM DE OPERAÇÃO card)
    const briefing = document.createElement('div');
    briefing.className = 'screen screen--briefing';
    briefing.dataset.screen = 'briefing';
    briefing.innerHTML = `
      <div class="briefing-cutscene" data-role="briefing-cutscene">
        <div class="briefing-save-warning" role="alert" hidden></div>
        <div class="cutscene-stage">
          <div class="chapter-loading" role="status" hidden>
            <img src="${EMBLEM_ASSETS.sentaAPua}" alt="" />
            <strong></strong>
            <span>Carregando missão…</span>
          </div>
          <div class="cutscene-art">
            <img class="cutscene-plate cutscene-plate--a" data-role="plate-a" alt="" decoding="async" aria-hidden="true" />
            <img class="cutscene-plate cutscene-plate--b" data-role="plate-b" alt="" decoding="async" aria-hidden="true" />
            ${suzzaraHighlights}
            <div class="cutscene-vignette"></div>
          </div>
          <aside class="cutscene-tactical-key" aria-label="Legenda do diagrama" tabindex="0" hidden></aside>
        </div>
        <div class="cutscene-topbar">
          <div class="cutscene-eyebrow cutscene-eyebrow--emblems"><img class="cutscene-mini-emblem" src="${EMBLEM_ASSETS.fabRoundel}" alt="" aria-hidden="true" /><img class="cutscene-mini-flag" src="${EMBLEM_ASSETS.flagBrazil}" alt="" aria-hidden="true" /><span data-role="cutscene-eyebrow">MISSÃO 01 · PONTE DO PIAVE</span></div>
          <div class="cutscene-dots" data-role="cutscene-dots" aria-label="Progresso do briefing">
            <span class="cutscene-dot"></span>
            <span class="cutscene-dot"></span>
            <span class="cutscene-dot"></span>
            <span class="cutscene-dot"></span>
          </div>
          <div class="cutscene-controls">
            <button type="button" class="cutscene-ctrl-btn cutscene-ctrl-btn--audio" data-action="cutscene-retry-audio" data-role="cutscene-audio-prompt" hidden>TOQUE PARA OUVIR</button>
            <button type="button" class="cutscene-ctrl-btn" data-action="piave-pause" hidden>PAUSAR</button>
            <button type="button" class="cutscene-ctrl-btn" data-action="toggle-sound" data-role="cutscene-sound">SOM: LIGADO</button>
            <button type="button" class="cutscene-ctrl-btn cutscene-ctrl-btn--skip" data-action="cutscene-skip">PULAR</button>
            <button type="button" class="cutscene-ctrl-btn mission-replay-back" data-action="back" data-role="mission-replay-back" hidden>MENU</button>
          </div>
        </div>
        <div class="cutscene-stamp" data-role="cutscene-stamp" hidden></div>
        <div class="cutscene-bottom">
          <div class="cutscene-caption" data-role="cutscene-caption" aria-live="polite"></div>
          <div class="cutscene-bottom-actions cutscene-briefing-actions">
            <p class="cutscene-pause-hint" data-role="cutscene-pause-hint" hidden></p>
            <button type="button" class="screen-btn cutscene-next-btn" data-action="cutscene-next" data-role="cutscene-next">PRÓXIMO</button>
            <button type="button" class="screen-btn screen-btn--primary cutscene-launch-btn" data-action="launch" data-role="cutscene-launch" hidden>DECOLAR</button>
          </div>
        </div>
      </div>
      <div class="screen-card briefing-card briefing-card--compact" data-role="briefing-card" hidden>
        <div class="briefing-column">
          <div class="illustrated-card-copy">
            <img class="briefing-card-emblem" src="${EMBLEM_ASSETS.sentaAPua}" alt="" aria-hidden="true" />
            <div class="screen-eyebrow" data-role="card-eyebrow">ORDEM DE OPERAÇÃO · MISSÃO 01</div>
            <div class="briefing-header-row">
              <h1 class="screen-title" data-role="card-title">${mission.title}</h1>
              <div class="screen-subtitle" data-role="card-subtitle">${mission.subtitle}</div>
            </div>
            <div class="briefing-lead" data-role="card-lead">Decole, atravesse o Vale do Pó em reconhecimento armado, destrua a ponte ferroviária do Rio Piave, rompa contato e volte à base.</div>
            <div class="briefing-chips" data-role="card-chips">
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
              <div class="briefing-rules-body" data-role="card-rules-body">
                <div><strong>Prioridade:</strong> A ponte ferroviária é o objetivo principal. Bombas nos pilares; economize munição para o retorno.</div>
                <div><strong>Alvos de oportunidade:</strong> Defesas e alvos no vale só são confirmados no reconhecimento e no sobrevoo — são secundários e opcionais conforme a munição (nunca causam falha).</div>
                <div><strong>Recursos:</strong> Casco ${r.hullPct}% · ${r.ammo} cartuchos .50 cal · ${r.bombs} bombas de 500 lb (recarregam no checkpoint; alvos destruídos permanecem).</div>
                <div><strong>Avaliação (1★ a 5★):</strong> Pesa objetivos cumpridos, integridade do casco, baixas de pilotos e eficiência de munição.</div>
              </div>
            </details>
            <div class="briefing-pilot-line" data-role="pilot-line"></div>
            <p class="briefing-pilot-line" data-role="briefing-pause-hint"></p>
            <p class="briefing-pilot-line" data-role="segunda-launch-status" role="status" hidden></p>
          </div>
          <div class="briefing-save-warning" role="alert" hidden></div>
          <div class="screen-btn-row briefing-btn-row">
            <button type="button" class="screen-btn screen-btn--primary" data-action="launch">DECOLAR</button>
            <button type="button" class="screen-btn" data-action="replay-briefing">REVER BRIEFING</button>
            <button type="button" class="screen-btn" data-action="back">MENU PRINCIPAL</button>
          </div>
        </div>
        <div class="suzzara-summary" hidden>
          <img alt="${SUZZARA_MAP.imageAlt}" />
          ${suzzaraHighlights}
        </div>
        <img class="illustrated-card-art" data-role="segunda-map" alt="${SEGUNDA_MAP.imageAlt}" decoding="async" hidden />
      </div>`;

    // Debrief
    const debrief = document.createElement('div');
    debrief.className = 'screen';
    debrief.dataset.screen = 'debrief';
    debrief.innerHTML = `
      <div class="screen-card debrief-card">
        <div class="illustrated-card-copy">
          <div class="debrief-header">
            <div class="debrief-heading-block">
              <div class="debrief-heading-row">
                <img class="debrief-emblem" data-role="debrief-emblem" src="${EMBLEM_ASSETS.sentaAPua}" alt="" aria-hidden="true" />
                <div>
                  <div class="screen-eyebrow" data-role="debrief-eyebrow">DEBRIEFING OPERACIONAL · MISSÃO 01</div>
                  <h1 class="screen-title debrief-heading" data-role="debrief-title">MISSÃO CUMPRIDA!</h1>
                </div>
              </div>
              <div class="screen-subtitle" data-role="debrief-subtitle">${mission.title} · ${mission.subtitle}</div>
              <div class="debrief-pilot-badge">
                <img class="debrief-flag" data-role="debrief-flag" src="${EMBLEM_ASSETS.flagBrazil}" alt="" aria-hidden="true" />
                <span data-role="debrief-pilot">Seu voo</span>
              </div>
            </div>
            <div class="debrief-rating" data-role="debrief-grade" hidden></div>
          </div>
          <div class="screen-rule"></div>
          <div class="debrief-factors" data-role="debrief-factors" hidden></div>
          <div class="debrief-table" data-role="debrief-table"></div>
          <div class="debrief-result" data-role="debrief-result"></div>
          <p class="debrief-result" data-role="segunda-launch-status" role="status" hidden></p>
          <div class="screen-btn-row" data-role="debrief-actions"></div>
        </div>
        <div class="segunda-diary-panel" hidden>
          <img class="illustrated-card-art" data-role="segunda-diary" alt="Diário de Roberto Pessoa Ramos, 12ª missão, 10 de dezembro de 1944. Asa direita atingida." decoding="async" hidden />
          <button type="button" class="cutscene-ctrl-btn cutscene-ctrl-btn--audio" data-action="diary-retry-audio" hidden>OUVIR DIÁRIO</button>
          <div class="segunda-diary-caption" data-role="segunda-diary-caption" aria-live="polite"></div>
        </div>
      </div>`;

    // Suffolk tutorial debrief (learned controls + safe score -> Piave briefing)
    const suffolkDebrief = document.createElement('div');
    suffolkDebrief.className = 'screen screen--suffolk-debrief';
    suffolkDebrief.dataset.screen = 'suffolk_debrief';
    suffolkDebrief.innerHTML = `
      <div class="screen-card debrief-card tutorial-debrief-card">
        <div class="debrief-header">
          <div class="debrief-heading-block">
            <div class="debrief-heading-row">
              <img class="debrief-emblem" data-role="suffolk-debrief-emblem" src="${EMBLEM_ASSETS.sentaAPua}" alt="" aria-hidden="true" />
              <div>
                <div class="screen-eyebrow">DEBRIEFING DE TREINAMENTO · SUFFOLK FIELD</div>
                <h1 class="screen-title debrief-heading" data-role="suffix-debrief-title">TREINAMENTO CONCLUÍDO!</h1>
              </div>
            </div>
            <div class="screen-subtitle" data-role="suffolk-debrief-subtitle">Suffolk County Army Air Field · Long Island · 1944</div>
            <div class="debrief-pilot-badge">
              <img class="debrief-flag" data-role="suffolk-debrief-flag" src="${EMBLEM_ASSETS.flagBrazil}" alt="" aria-hidden="true" />
              <span data-role="suffolk-debrief-pilot">Seu voo</span>
            </div>
          </div>
        </div>
        <div class="suffolk-report">
          <img class="suffolk-pencil" alt="" hidden />
          <div class="suffolk-results" role="region" aria-label="Resultados do voo" tabindex="0">
            <div class="debrief-table" data-role="suffolk-debrief-table"></div>
            <div class="tutorial-learned" data-role="suffolk-debrief-learned"></div>
          </div>
        </div>
        <div class="briefing-save-warning" role="alert" hidden></div>
        <div class="debrief-result" data-role="suffolk-debrief-next">Próxima etapa: briefing da Missão 1 — Ponte do Piave, Itália.</div>
        <div class="screen-btn-row">
          <button type="button" class="screen-btn screen-btn--primary" data-action="suffolk-continue" data-role="suffolk-continue">CONTINUAR PARA O PIAVE</button>
        </div>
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
        <h1 class="screen-title ordnance-title">MUNIÇÃO INSUFICIENTE</h1>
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
        <div class="screen-eyebrow" data-role="pause-eyebrow">VOO SUSPENSO · MISSÃO 01</div>
        <h1 class="screen-title pause-title">PAUSADO</h1>
        <div class="screen-subtitle" data-role="pause-subtitle">${mission.title} · ${mission.subtitle}</div>
        <div class="screen-rule"></div>
        <button type="button" class="screen-btn screen-btn--primary pause-resume" data-action="resume">CONTINUAR VOO</button>
        <button type="button" class="screen-btn" data-action="review-segunda-memory" hidden>REVER LEMBRANÇA</button>
        <div class="pause-details">
          <button type="button" class="screen-btn" data-action="pause-details" aria-controls="pause-mission" aria-expanded="true">Missão</button>
          <div class="pause-panel" id="pause-mission">
            <p data-role="pause-task" data-pause-focus tabindex="-1"></p>
            <ul data-role="pause-objectives" data-pause-focus tabindex="-1"></ul>
            <section hidden>
              <h2>Alvos de oportunidade</h2>
              <ul data-role="pause-targets" data-pause-focus tabindex="-1"></ul>
            </section>
            <div class="pause-rules">
              <div class="pause-rules-title" data-role="pause-rules-title"></div>
              <div class="pause-rules-lines" data-role="pause-rules-lines" data-pause-focus tabindex="-1"></div>
            </div>
          </div>
          <button type="button" class="screen-btn" data-action="pause-details" aria-controls="pause-controls" aria-expanded="false">Controles</button>
          <div class="pause-panel" id="pause-controls" data-pause-focus tabindex="-1" hidden>
            <p data-role="pause-instruction" hidden></p>
            <div data-role="pause-legend"></div>
          </div>
          <button type="button" class="screen-btn" data-action="pause-details" aria-controls="pause-radio" aria-expanded="false">Rádio</button>
          <div class="pause-panel" id="pause-radio" hidden></div>
        </div>
        <div class="pause-actions">
          <button type="button" class="screen-btn" data-action="restart-checkpoint">REINICIAR CHECKPOINT</button>
          <button type="button" class="screen-btn" data-action="toggle-sound" data-role="sound-toggle">SOM: LIGADO</button>
          <button type="button" class="screen-btn" data-action="toggle-invert" data-role="invert-toggle">INVERTER ARFAGEM: NÃO</button>
          <button type="button" class="screen-btn screen-btn--mode" data-action="toggle-input-mode" data-role="pause-input-mode">CONTROLES: TECLADO</button>
          <button type="button" class="screen-btn screen-btn--danger" data-action="pause-menu">MENU PRINCIPAL</button>
        </div>
      </div>`;

    // Flashback cutscene "A Vida Num Instante" (6 slides, distinct destination -> Suffolk briefing)
    const flashback = document.createElement('div');
    flashback.className = 'screen screen--flashback';
    flashback.dataset.screen = 'flashback';
    flashback.innerHTML = `
      <div class="briefing-cutscene flashback-cutscene" data-role="flashback-cutscene">
        <div class="cutscene-stage">
          <div class="cutscene-art">
            <img class="cutscene-plate cutscene-plate--a" data-role="fb-plate-a" alt="" decoding="async" />
            <img class="cutscene-plate cutscene-plate--b" data-role="fb-plate-b" alt="" decoding="async" />
            <div class="cutscene-vignette"></div>
          </div>
          <aside class="cutscene-tactical-key" aria-label="Legenda do diagrama" tabindex="0" hidden></aside>
        </div>
        <div class="cutscene-topbar">
          <div class="flashback-top-left">
            <div class="flashback-badge" data-role="fb-badge">
              <img class="flashback-badge-emblem" data-role="fb-emblem" alt="" aria-hidden="true" />
              <img class="flashback-badge-flag" data-role="fb-flag" alt="" aria-hidden="true" hidden />
              <img class="flashback-badge-flag" data-role="fb-flag2" alt="" aria-hidden="true" hidden />
              <span class="flashback-badge-label" data-role="fb-badge-label"></span>
            </div>
            <div class="flashback-chapter" data-role="fb-chapter"></div>
            <div class="diary-credit">Narrativa inspirada no diário de Roberto Pessoa Ramos</div>
          </div>
          <div class="cutscene-dots" data-role="fb-dots" aria-label="Progresso do flashback"></div>
          <div class="cutscene-controls">
            <button type="button" class="cutscene-ctrl-btn cutscene-ctrl-btn--audio" data-action="cutscene-retry-audio" data-role="fb-audio-prompt" hidden>TOQUE PARA OUVIR</button>
            <button type="button" class="cutscene-ctrl-btn" data-action="toggle-sound" data-role="fb-sound">SOM: LIGADO</button>
            <button type="button" class="cutscene-ctrl-btn cutscene-ctrl-btn--skip" data-action="flashback-skip" data-role="fb-skip">PULAR</button>
          </div>
        </div>
        <div class="cutscene-stamp" data-role="fb-stamp" hidden></div>
        <div class="flashback-title-card" data-role="fb-titlecard" hidden></div>
        <div class="cutscene-bottom">
          <div class="cutscene-caption" data-role="fb-caption" aria-live="polite"></div>
          <div class="cutscene-bottom-actions">
            <button type="button" class="screen-btn cutscene-next-btn" data-action="flashback-next" data-role="fb-next">PRÓXIMO</button>
          </div>
        </div>
      </div>`;

    root.append(menu, missions, briefing, flashback, debrief, suffolkDebrief, gameover, ordnance, farewell, pause);
    this.screens = {
      menu,
      missions,
      briefing,
      flashback,
      debrief,
      suffolk_debrief: suffolkDebrief,
      game_over: gameover,
      out_of_ordnance: ordnance,
      farewell,
      pause,
    };

    this.continueBtn = q<HTMLButtonElement>(menu, '[data-action="continue"]');
    this.noticeEl = q<HTMLDivElement>(menu, '[data-role="notice"]');
    this.completeNoticeEl = q<HTMLDivElement>(menu, '[data-role="complete-notice"]');
    this.briefingCutsceneEl = q<HTMLDivElement>(briefing, '[data-role="briefing-cutscene"]');
    this.piave = new PiavePresentation(this.briefingCutsceneEl, callbacks, resolvePublicUrl);
    this.briefingCardEl = q<HTMLDivElement>(briefing, '[data-role="briefing-card"]');
    this.briefingCardLaunchBtn = q<HTMLButtonElement>(this.briefingCardEl, '[data-action="launch"]');
    this.segundaMapEl = q<HTMLImageElement>(briefing, '[data-role="segunda-map"]');
    this.segundaDiaryEl = q<HTMLImageElement>(debrief, '[data-role="segunda-diary"]');
    this.diaryRetry = q<HTMLButtonElement>(debrief, '[data-action="diary-retry-audio"]');
    this.segundaDiaryCaptionEl = q<HTMLDivElement>(debrief, '[data-role="segunda-diary-caption"]');
    this.segundaDiaryCaptionEl.setAttribute('aria-label', SEGUNDA_DIARY.speaker);
    this.cutscenePlates = [
      q<HTMLImageElement>(briefing, '[data-role="plate-a"]'),
      q<HTMLImageElement>(briefing, '[data-role="plate-b"]'),
    ];
    this.cutsceneDots = Array.from(
      briefing.querySelectorAll<HTMLSpanElement>('[data-role="cutscene-dots"] .cutscene-dot'),
    );
    this.cutsceneStampEl = q<HTMLDivElement>(briefing, '[data-role="cutscene-stamp"]');
    this.suffolkHand.alt = '';
    this.suffolkHand.className = 'suffolk-hand';
    this.suffolkHand.hidden = true;
    this.cutscenePlates[1].after(this.suffolkHand);
    this.cutsceneCaptionEl = q<HTMLDivElement>(briefing, '[data-role="cutscene-caption"]');
    this.cutsceneSoundBtn = q<HTMLButtonElement>(briefing, '[data-role="cutscene-sound"]');
    this.cutsceneAudioPromptBtn = q<HTMLButtonElement>(
      briefing,
      '[data-role="cutscene-audio-prompt"]',
    );
    this.cutsceneNextBtn = q<HTMLButtonElement>(briefing, '[data-role="cutscene-next"]');
    this.cutsceneLaunchBtn = q<HTMLButtonElement>(briefing, '[data-role="cutscene-launch"]');
    this.cutscenePauseHintEl = q<HTMLParagraphElement>(briefing, '[data-role="cutscene-pause-hint"]');
    this.cutsceneEyebrowEl = q<HTMLSpanElement>(briefing, '[data-role="cutscene-eyebrow"]');
    this.cardEyebrowEl = q<HTMLDivElement>(briefing, '[data-role="card-eyebrow"]');
    this.cardTitleEl = q<HTMLHeadingElement>(briefing, '[data-role="card-title"]');
    this.cardSubtitleEl = q<HTMLDivElement>(briefing, '[data-role="card-subtitle"]');
    this.cardLeadEl = q<HTMLDivElement>(briefing, '[data-role="card-lead"]');
    this.cardChipsEl = q<HTMLDivElement>(briefing, '[data-role="card-chips"]');
    this.cardRulesBodyEl = q<HTMLDivElement>(briefing, '[data-role="card-rules-body"]');
    this.flashbackCutsceneEl = q<HTMLDivElement>(flashback, '[data-role="flashback-cutscene"]');
    this.flashbackPlates = [
      q<HTMLImageElement>(flashback, '[data-role="fb-plate-a"]'),
      q<HTMLImageElement>(flashback, '[data-role="fb-plate-b"]'),
    ];
    this.flashbackDotsWrap = q<HTMLDivElement>(flashback, '[data-role="fb-dots"]');
    this.flashbackEmblemEl = q<HTMLImageElement>(flashback, '[data-role="fb-emblem"]');
    this.flashbackFlagEl = q<HTMLImageElement>(flashback, '[data-role="fb-flag"]');
    this.flashbackFlag2El = q<HTMLImageElement>(flashback, '[data-role="fb-flag2"]');
    this.flashbackBadgeLabelEl = q<HTMLSpanElement>(flashback, '[data-role="fb-badge-label"]');
    this.flashbackChapterEl = q<HTMLDivElement>(flashback, '[data-role="fb-chapter"]');
    this.flashbackStampEl = q<HTMLDivElement>(flashback, '[data-role="fb-stamp"]');
    this.flashbackTitleCardEl = q<HTMLDivElement>(flashback, '[data-role="fb-titlecard"]');
    this.flashbackCaptionEl = q<HTMLDivElement>(flashback, '[data-role="fb-caption"]');
    this.flashbackSoundBtn = q<HTMLButtonElement>(flashback, '[data-role="fb-sound"]');
    this.flashbackAudioPromptBtn = q<HTMLButtonElement>(flashback, '[data-role="fb-audio-prompt"]');
    this.flashbackNextBtn = q<HTMLButtonElement>(flashback, '[data-role="fb-next"]');
    this.pilotLineEl = q<HTMLDivElement>(briefing, '[data-role="pilot-line"]');
    this.debriefTitleEl = q<HTMLDivElement>(debrief, '[data-role="debrief-title"]');
    this.debriefGradeEl = q<HTMLDivElement>(debrief, '[data-role="debrief-grade"]');
    this.debriefFactorsEl = q<HTMLDivElement>(debrief, '[data-role="debrief-factors"]');
    this.debriefTableEl = q<HTMLDivElement>(debrief, '[data-role="debrief-table"]');
    this.debriefResultEl = q<HTMLDivElement>(debrief, '[data-role="debrief-result"]');
    this.debriefActionsEl = q<HTMLDivElement>(debrief, '[data-role="debrief-actions"]');
    this.suffolkDebriefSubtitleEl = q<HTMLDivElement>(suffolkDebrief, '[data-role="suffolk-debrief-subtitle"]');
    this.suffolkDebriefTableEl = q<HTMLDivElement>(suffolkDebrief, '[data-role="suffolk-debrief-table"]');
    this.suffolkDebriefLearnedEl = q<HTMLDivElement>(suffolkDebrief, '[data-role="suffolk-debrief-learned"]');
    this.suffolkDebriefPilotEl = q<HTMLSpanElement>(suffolkDebrief, '[data-role="suffolk-debrief-pilot"]');
    this.debriefPilotEl = q<HTMLSpanElement>(debrief, '[data-role="debrief-pilot"]');
    this.debriefSubtitleEl = q<HTMLDivElement>(debrief, '[data-role="debrief-subtitle"]');
    this.pauseEyebrowEl = q<HTMLDivElement>(pause, '[data-role="pause-eyebrow"]');
    this.pauseSubtitleEl = q<HTMLDivElement>(pause, '[data-role="pause-subtitle"]');
    this.pauseRulesTitleEl = q<HTMLDivElement>(pause, '[data-role="pause-rules-title"]');
    this.pauseRulesLinesEl = q<HTMLDivElement>(pause, '[data-role="pause-rules-lines"]');
    this.gameoverTextEl = q<HTMLDivElement>(gameover, '[data-role="gameover-text"]');
    this.ordnancePillarsEl = q<HTMLSpanElement>(ordnance, '[data-role="ordnance-pillars"]');
    this.ordnanceAmmoEl = q<HTMLSpanElement>(ordnance, '[data-role="ordnance-ammo"]');
    this.ordnanceBombsEl = q<HTMLSpanElement>(ordnance, '[data-role="ordnance-bombs"]');
    this.ordnanceTextEl = q<HTMLDivElement>(ordnance, '[data-role="ordnance-text"]');
    this.menuInputModeBtn = q<HTMLButtonElement>(menu, '[data-role="menu-input-mode"]');
    this.pauseInputModeBtn = q<HTMLButtonElement>(pause, '[data-role="pause-input-mode"]');
    this.menuFooterEl = q<HTMLDivElement>(menu, '[data-role="menu-footer"]');
    this.pauseLegendEl = q<HTMLDivElement>(pause, '[data-role="pause-legend"]');
    this.pauseInstructionEl = q<HTMLParagraphElement>(pause, '[data-role="pause-instruction"]');
    this.pauseTaskEl = q<HTMLParagraphElement>(pause, '[data-role="pause-task"]');
    this.pauseObjectivesEl = q<HTMLUListElement>(pause, '[data-role="pause-objectives"]');
    this.pauseTargetsEl = q<HTMLUListElement>(pause, '[data-role="pause-targets"]');
    this.pauseRadioEl = q<HTMLDivElement>(pause, '#pause-radio');
    this.briefingPauseHintEl = q<HTMLParagraphElement>(briefing, '[data-role="briefing-pause-hint"]');
    this.soundToggleEl = q<HTMLButtonElement>(pause, '[data-role="sound-toggle"]');
    this.invertToggleEl = q<HTMLButtonElement>(pause, '[data-role="invert-toggle"]');

    this.briefingCardLaunchBtn.addEventListener('keydown', (event) => {
      if (this.chapter === 'segunda' && event.repeat && (event.code === 'Enter' || event.code === 'Space')) {
        event.preventDefault();
      }
    });

    root.addEventListener('keydown', (event) => {
      const requirePress = this.active === 'menu' || (this.active === 'debrief' && this.chapter === 'piave');
      if (requirePress && event.repeat && (event.key === 'Enter' || event.code === 'Space')) {
        event.preventDefault();
      }
      if (event.key === 'Escape' && this.active === 'missions') {
        event.preventDefault();
        event.stopPropagation();
        this.closeMissions();
      }
    });
    root.addEventListener('click', (event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('.cutscene-tactical-key')) return;
      const btn = target?.closest<HTMLElement>('[data-action]');
      if (btn) {
        event.preventDefault();
        this.handleAction(btn.dataset.action ?? '', btn);
        return;
      }
      if (this.active === 'flashback' && target?.closest('[data-role="flashback-cutscene"]')) {
        event.preventDefault();
        this.advanceCutscene(false);
        return;
      }
      if (this.isCutsceneActive() && target?.closest('[data-role="briefing-cutscene"]')) {
        event.preventDefault();
        this.advanceCutscene(false);
      }
    });
    this.cutsceneSlides = getBriefingSlides(this.chapter);
    this.piaveChipsHtml = this.cardChipsEl.innerHTML;
    this.piaveRulesHtml = this.cardRulesBodyEl.innerHTML;
    this.applyInputModeUi(DEFAULT_INPUT_MODE_UI);
  }

  private handleAction(action: string, button: HTMLElement): void {
    if (this.piave.scene !== null && !this.briefingCutsceneEl.contains(button)) return;
    switch (action) {
      case 'piave-pause':
        this.piave.togglePause();
        break;
      case 'start':
        if (!this.isOpening()) return;
        this.dismissTitle();
        this.callbacks.onStart?.();
        q(this.screens.menu, '.menu-actions button:not([hidden])').focus({ preventScroll: true });
        break;
      case 'continue':
        this.callbacks.onContinue();
        break;
      case 'new-game':
        this.callbacks.onNewGame();
        break;
      case 'open-missions':
        if (this.active === 'menu') this.openMissions();
        break;
      case 'close-missions':
        if (this.active === 'missions') this.closeMissions();
        break;
      case 'select-chapter': {
        const chapter = button.dataset.chapter;
        if (this.active === 'missions' && isChapterId(chapter) &&
            this.callbacks.getSelectableChapters?.().includes(chapter)) {
          this.callbacks.onSelectChapter?.(chapter);
        }
        break;
      }
      case 'quit':
        this.callbacks.onQuit();
        this.farewellActive = true;
        this.show('farewell');
        break;
      case 'launch':
        if (button === this.cutsceneLaunchBtn && this.chapter === 'prologue' && !this.slideRevealShown) return;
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
      case 'flashback-skip':
        this.skipCutscene();
        break;
      case 'flashback-next':
        this.advanceCutscene(true);
        break;
      case 'diary-retry-audio':
        if (this.active === 'debrief' && !this.diaryRetry.hidden) {
          this.diaryElapsedSec = null;
          this.playSegundaDiary();
        }
        break;
      case 'cutscene-retry-audio':
        this.callbacks.onRetryBriefingAudio?.(() => {
          this.cutsceneAudioPromptBtn.hidden = true;
          this.flashbackAudioPromptBtn.hidden = true;
        });
        break;
      case 'replay-briefing':
        this.showBriefingSlide(0);
        break;
      case 'piave-continue':
        if (this.active === 'debrief' && this.chapter === 'piave') this.callbacks.onPiaveContinue?.();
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
      case 'review-segunda-memory':
        this.callbacks.onReviewSegundaMemory?.();
        break;
      case 'pause-details': {
        const panel = this.screens.pause.querySelector<HTMLElement>(`#${button.getAttribute('aria-controls')}`)!;
        panel.hidden = !panel.hidden;
        button.setAttribute('aria-expanded', String(!panel.hidden));
        break;
      }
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
      case 'suffolk-continue':
        this.callbacks.onSuffolkContinue?.();
        break;
      default:
        break;
    }
  }

  private openMissions(): void {
    const available = this.callbacks.getSelectableChapters?.() ?? [CAMPAIGN_ORDER[0]];
    q<HTMLElement>(this.screens.missions, '[data-role="mission-unlock-hint"]').hidden =
      available.length === CAMPAIGN_ORDER.length;
    const list = q(this.screens.missions, '[data-role="missions-list"]');
    list.replaceChildren(...CAMPAIGN_ORDER.map((chapter) => {
      const item = document.createElement('li');
      if (!available.includes(chapter)) {
        item.className = 'mission-entry-locked';
        item.textContent = 'Capítulo bloqueado';
        return item;
      }
      const mission = getMissionDefById(chapter)!;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'mission-entry';
      button.dataset.action = 'select-chapter';
      button.dataset.chapter = chapter;
      const title = document.createElement('strong');
      title.textContent = mission.title;
      const subtitle = document.createElement('span');
      subtitle.textContent = mission.subtitle;
      button.append(title, subtitle);
      item.append(button);
      return item;
    }));
    this.show('missions');
    this.screens.missions.scrollTop = 0;
    q(this.screens.missions, '#missions-title').focus({ preventScroll: true });
  }

  private closeMissions(): void {
    this.show('menu');
    q(this.screens.menu, '[data-action="open-missions"]').focus();
  }

  get flashbackSlideId(): string | undefined {
    return this.active === 'flashback' && !this.fbCompleted ? this.flashbackSlides[this.fbSlideIndex]?.id : undefined;
  }

  isCutsceneActive(): boolean {
    if (this.active === 'flashback') return true;
    return this.active === 'briefing' && this.briefingMode === 'cutscene';
  }

  skipCutscene(): boolean {
    if (this.active === 'flashback') {
      this.finishFlashback();
      return true;
    }
    if (this.active !== 'briefing') return false;
    if (this.piave.scene === 'return') {
      this.show(null);
      this.lastKey = '';
      this.callbacks.onPiaveReturnEnd?.();
      this.debriefActionsEl.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
      return true;
    }
    if (this.piave.scene === 'direct' || this.piave.scene === 'quiet') {
      this.enterCutsceneSlide(0);
      return true;
    }
    if (this.chapter === 'segunda' && this.isCutsceneActive() && this.slideIndex === 0) {
      return this.advanceCutscene();
    }
    this.showBriefingCard();
    return true;
  }

  private showBriefingCard(mapFailed = false): void {
    this.callbacks.onStopBriefingAudio?.();
    this.piave.cancel();
    this.briefingMode = 'card';
    if (this.chapter === 'prologue') {
      this.cutsceneCaptionEl.textContent = '';
      this.briefingCutsceneEl.dataset.target = '';
      const plate = this.cutscenePlates[this.activePlateSlot];
      plate.onload = plate.onerror = null;
      const summary = q(this.briefingCardEl, '.suzzara-summary');
      const map = q<HTMLImageElement>(summary, 'img');
      summary.hidden = true;
      this.briefingCardEl.classList.remove('illustrated-card');
      map.onload = null;
      map.removeAttribute('src');
      if (!mapFailed) {
        const reveal = () => {
          if (map.onload !== reveal || this.active !== 'briefing' || this.chapter !== 'prologue' || this.briefingMode !== 'card') return;
          summary.hidden = false;
          this.briefingCardEl.classList.add('illustrated-card');
        };
        map.onload = reveal;
        map.src = resolvePublicUrl(SUZZARA_MAP.image);
      }
    }
    this.slideEndTailSec = null;
    this.briefingCutsceneEl.hidden = true;
    this.briefingCardEl.hidden = false;
    this.screens.briefing.classList.remove('is-cutscene');
    this.clearGamepadFocus();
    if (this.chapter !== 'suffolk' || this.replay) {
      this.briefingCardLaunchBtn.focus({ preventScroll: true });
    }
  }

  showBriefingSlide(index: number): boolean {
    if (this.active !== 'briefing' || this.cutsceneSlides.length === 0) return false;
    const clamped = Math.max(0, Math.min(this.cutsceneSlides.length - 1, Math.floor(index)));
    this.enterCutsceneSlide(clamped);
    return true;
  }

  advanceCutscene(allowLaunchOnLast = true): boolean {
    if (this.active === 'flashback') {
      this.advanceFlashback();
      return true;
    }
    if (!this.isCutsceneActive()) return false;
    if (this.piave.scene !== null && typeof this.piave.scene !== 'number') return this.skipCutscene();
    if (this.cutsceneSlides[this.slideIndex]?.image === SUZZARA_MAP.image && !this.briefingCutsceneEl.dataset.target) return true;
    const lastIdx = this.cutsceneSlides.length - 1;
    if (this.slideIndex < lastIdx) {
      this.enterCutsceneSlide(this.slideIndex + 1);
      return true;
    }
    if (this.chapter === 'piave' && !this.slideRevealShown) return this.skipCutscene();
    if (this.chapter === 'segunda') {
      this.showBriefingCard();
      return true;
    }
    if (!this.slideRevealShown) {
      if (this.chapter === 'prologue') return true;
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

  /** Flashback navigation: manual next or auto-advance; last slide exits to Suffolk briefing. */
  advanceFlashback(): void {
    if (this.active !== 'flashback' || this.fbCompleted) return;
    const lastIdx = this.flashbackSlides.length - 1;
    if (this.fbSlideIndex < lastIdx) {
      this.enterFlashbackSlide(this.fbSlideIndex + 1);
      return;
    }
    this.finishFlashback();
  }

  private finishFlashback(): void {
    if (this.fbCompleted) return;
    this.fbCompleted = true;
    this.flashbackCaptionEl.textContent = '';
    this.fbEndTailSec = null;
    this.callbacks.onStopBriefingAudio?.();
    this.clearGamepadFocus();
    this.callbacks.onFlashbackComplete?.();
  }

  tickBriefing(dtSec: number): void {
    if (this.piave.scene !== null) {
      if (!this.slideRevealShown && this.piave.tick(Math.max(0, dtSec))) {
        if (this.piave.scene === BRIEFING_SLIDES.length - 1) this.revealFinalSlideCallout();
        else this.advanceCutscene(false);
      }
      return;
    }
    if (this.diaryElapsedSec !== null) {
      const audioTime = this.callbacks.onGetBriefingAudioTime?.();
      if (audioTime === 'pending') {
        this.segundaDiaryCaptionEl.textContent = '';
        return;
      }
      this.diaryElapsedSec = audioTime ?? (this.diaryElapsedSec + Math.max(0, dtSec));
      if (audioTime == null && this.diaryElapsedSec >= SEGUNDA_DIARY.durationSec && this.diaryRetry.hidden) {
        this.stopSegundaDiary();
      } else this.updateSegundaDiaryCaption();
      return;
    }
    if (this.active === 'flashback') {
      this.tickFlashback(dtSec);
      return;
    }
    if (!this.isCutsceneActive()) return;
    const slide = this.cutsceneSlides[this.slideIndex];
    if (!slide) return;

    if (this.waitingForPlate) {
      this.slideElapsedSec += Math.max(0, dtSec);
      if (this.slideElapsedSec >= 15) this.showBriefingCard(true);
      return;
    }
    const audioTime = slide.audio ? this.callbacks.onGetBriefingAudioTime?.() ?? null : null;
    if (slide.image === SUZZARA_MAP.image && audioTime !== null && this.slideRevealShown && !this.slideAudioFinished) {
      this.slideRevealShown = false;
      this.briefingCutsceneEl.classList.remove('is-final-reveal');
      this.cutsceneLaunchBtn.hidden = this.cutscenePauseHintEl.hidden = true;
    }
    if (audioTime === 'pending') {
      this.lastCaptionText = this.cutsceneCaptionEl.textContent = '';
      return;
    }
    if (audioTime !== null) {
      this.slideElapsedSec = audioTime;
    } else {
      this.slideElapsedSec += Math.max(0, dtSec);
    }

    if (slide.id === 'suffolk_brief_01' && !this.handCuePassed && this.slideElapsedSec >= slide.captions[2]!.startSec) {
      this.handCuePassed = true;
      const master = this.cutscenePlates[this.activePlateSlot];
      this.suffolkHand.hidden = !master.naturalWidth || !this.suffolkHand.complete || !this.suffolkHand.naturalWidth ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
    const caption = getCaptionAtTime(slide, this.slideElapsedSec);
    if (caption !== this.lastCaptionText) {
      this.lastCaptionText = caption;
      this.cutsceneCaptionEl.textContent = caption;
    }

    if (slide.image === SUZZARA_MAP.image) {
      const last = this.slideIndex === this.cutsceneSlides.length - 1;
      if (!last) {
        const target = this.slideElapsedSec >= slide.captions[2]!.startSec ? 'trucks'
          : this.slideElapsedSec >= slide.captions[1]!.startSec ? 'guns' : 'yard';
        if (this.briefingCutsceneEl.dataset.target !== target) this.briefingCutsceneEl.dataset.target = target;
      }
      if (this.slideAudioFinished || (audioTime === null && this.slideElapsedSec >= slide.durationSec)) {
        if (!last) this.advanceCutscene(false);
        else if (!this.slideRevealShown) this.revealFinalSlideCallout();
      }
      return;
    }

    const lastLaunchSlide = this.chapter !== 'segunda' && this.slideIndex === this.cutsceneSlides.length - 1;
    if (lastLaunchSlide && !this.slideRevealShown) {
      const lastCapStart = slide.captions[slide.captions.length - 1]?.startSec ?? slide.durationSec;
      if (this.slideElapsedSec >= lastCapStart || this.slideAudioFinished) {
        this.revealFinalSlideCallout();
      }
    }

    if (this.slideEndTailSec !== null) {
      this.slideEndTailSec -= Math.max(0, dtSec);
      if (this.slideEndTailSec <= 0) {
        this.slideEndTailSec = null;
        if (!lastLaunchSlide) {
          this.advanceCutscene(false);
        }
      }
      return;
    }

    if (!this.slideAudioFinished && this.slideElapsedSec >= slide.durationSec + (slide.id === 'intro_01' ? 0 : CUTSCENE_TAIL_SEC)) {
      if (!lastLaunchSlide) {
        this.advanceCutscene(false);
      } else if (!this.slideRevealShown) {
        this.revealFinalSlideCallout();
      }
    }
  }

  private preloadBriefingImages(): void {
    if (this.preloadedSlides || typeof Image === 'undefined') return;
    this.preloadedSlides = true;
    for (const slide of this.cutsceneSlides) {
      const img = new Image();
      img.src = resolvePublicUrl(slide.image);
    }
  }

  private tickFlashback(dtSec: number): void {
    if (this.fbCompleted) return;
    const slide = this.flashbackSlides[this.fbSlideIndex];
    if (!slide) return;
    const audioTime = this.callbacks.onGetBriefingAudioTime?.() ?? null;
    if (audioTime === 'pending') {
      this.fbLastCaption = this.flashbackCaptionEl.textContent = '';
      return;
    }
    if (audioTime !== null) {
      this.fbElapsedSec = audioTime;
    } else {
      this.fbElapsedSec += Math.max(0, dtSec);
    }
    const caption = getCaptionAtTime(slide, this.fbElapsedSec);
    if (caption !== this.fbLastCaption) {
      if (slide.id === 'flashback_01_blast') {
        const horizon = this.fbElapsedSec >= slide.captions[2]!.startSec;
        this.flashbackCutsceneEl.classList.toggle('is-horizon', horizon);
        const plate = this.flashbackPlates[this.fbActivePlateSlot];
        const src = resolvePublicUrl(horizon ? SUZZARA_HORIZON : slide.image);
        if (plate.getAttribute('src') !== src) {
          plate.src = src;
          plate.alt = horizon ? 'O horizonte reaparece além do arco da cabine.' : 'Clarão na cabine.';
        }
        this.flashbackCutsceneEl.classList.toggle('is-inspection', this.fbElapsedSec >= slide.captions[7]!.startSec);
      } else if (slide.id === 'flashback_02_roots_inah') {
        const portrait = this.fbElapsedSec >= slide.captions[2]!.startSec;
        this.flashbackStampEl.textContent = portrait ? 'Maria Inah · 12 de janeiro de 1941' : slide.stamp;
        this.flashbackBadgeLabelEl.textContent = portrait ? 'MARIA INAH' : slide.emblem.label;
      }
      this.fbLastCaption = caption;
      this.flashbackCaptionEl.textContent = caption;
    }
    const isLast = this.fbSlideIndex === this.flashbackSlides.length - 1;
    if (this.fbEndTailSec !== null) {
      this.fbEndTailSec -= Math.max(0, dtSec);
      if (this.fbEndTailSec <= 0) {
        this.fbEndTailSec = null;
        if (!isLast) this.enterFlashbackSlide(this.fbSlideIndex + 1);
        else this.finishFlashback();
      }
      return;
    }
    if (!this.fbAudioFinished && this.fbElapsedSec >= slide.durationSec + CUTSCENE_TAIL_SEC) {
      if (!isLast) this.enterFlashbackSlide(this.fbSlideIndex + 1);
      else this.finishFlashback();
    }
  }

  private preloadFlashbackImages(): void {
    if (typeof Image === 'undefined') return;
    const images = this.flashbackSlides.map(slide => slide.image);
    images.push(SUZZARA_HORIZON);
    if (!this.replay) images.push(getBriefingSlides('suffolk')[0]!.image);
    for (const image of images) {
      const img = new Image();
      img.src = resolvePublicUrl(image);
    }
  }

  private enterFlashbackSlide(index: number): void {
    const slide: FlashbackSlide | undefined = this.flashbackSlides[index];
    if (!slide) return;
    if (index === 0) this.preloadFlashbackImages();
    this.flashbackCutsceneEl.classList.remove('is-horizon', 'is-inspection');
    this.fbSlideIndex = index;
    this.fbElapsedSec = 0;
    this.fbEndTailSec = null;
    this.fbAudioFinished = false;
    this.fbLastCaption = '';
    if (this.active !== 'flashback') return;

    this.flashbackCutsceneEl.dataset.slide = String(index);
    this.flashbackCaptionEl.setAttribute('aria-label', slide.speaker);
    q(this.flashbackCutsceneEl, '.diary-credit').hidden = index !== 0;
    updateTacticalKey(this.flashbackCutsceneEl, slide.id);
    this.flashbackAudioPromptBtn.hidden = true;
    this.clearGamepadFocus();

    const nextSlot: 0 | 1 = this.fbActivePlateSlot === 0 ? 1 : 0;
    const prevImg = this.flashbackPlates[this.fbActivePlateSlot];
    const nextImg = this.flashbackPlates[nextSlot];
    this.fbActivePlateSlot = nextSlot;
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

    for (let i = 0; i < this.fbDots.length; i += 1) {
      const dot = this.fbDots[i]!;
      dot.classList.toggle('is-active', i === index);
      dot.classList.toggle('is-done', i < index);
    }

    this.flashbackEmblemEl.src = resolvePublicUrl(slide.emblem.emblem);
    if (slide.emblem.flag) {
      this.flashbackFlagEl.src = resolvePublicUrl(slide.emblem.flag);
      this.flashbackFlagEl.hidden = false;
    } else {
      this.flashbackFlagEl.hidden = true;
    }
    if (slide.emblem.secondFlag) {
      this.flashbackFlag2El.src = resolvePublicUrl(slide.emblem.secondFlag);
      this.flashbackFlag2El.hidden = false;
    } else {
      this.flashbackFlag2El.hidden = true;
    }
    this.flashbackBadgeLabelEl.textContent = slide.emblem.label;
    this.flashbackChapterEl.textContent = slide.chapterLabel;

    if (slide.stamp) {
      this.flashbackStampEl.textContent = slide.stamp;
      this.flashbackStampEl.hidden = false;
    } else {
      this.flashbackStampEl.hidden = true;
    }
    if (slide.titleCard) {
      this.flashbackTitleCardEl.textContent = slide.titleCard;
      this.flashbackTitleCardEl.hidden = false;
    } else {
      this.flashbackTitleCardEl.hidden = true;
    }

    const isLast = index === this.flashbackSlides.length - 1;
    this.flashbackNextBtn.hidden = false;
    this.flashbackNextBtn.textContent = isLast ? 'CONTINUAR' : 'PRÓXIMO';

    const initialCaption = getCaptionAtTime(slide, 0);
    this.fbLastCaption = initialCaption;
    this.flashbackCaptionEl.textContent = initialCaption;

    this.callbacks.onPlayBriefingAudio?.(
      resolvePublicUrl(slide.audio),
      () => {
        if (this.active !== 'flashback' || this.fbSlideIndex !== index || this.fbCompleted) return;
        this.fbAudioFinished = true;
        if (slide.clearCaptionOnEnd) {
          this.fbElapsedSec = slide.durationSec;
          this.fbLastCaption = this.flashbackCaptionEl.textContent = '';
        }
        this.fbEndTailSec = CUTSCENE_TAIL_SEC;
      },
      () => {
        if (this.active !== 'flashback' || this.fbSlideIndex !== index) return;
        this.flashbackAudioPromptBtn.hidden = false;
      },
      () => {
        if (this.active !== 'flashback' || this.fbSlideIndex !== index) return;
        this.flashbackAudioPromptBtn.hidden = true;
      },
    );
    const nextAudio = this.flashbackSlides[index + 1]?.audio ?? (!this.replay ? getBriefingSlides('suffolk')[0]!.audio : '');
    if (nextAudio) this.callbacks.onPreloadBriefingAudio?.(resolvePublicUrl(nextAudio));
  }

  private enterCutsceneSlide(index: number, apron = '', scene: PiaveScene = index): void {
    const slide = this.cutsceneSlides[index];
    if (!slide) return;
    if (this.chapter !== 'piave') this.preloadBriefingImages();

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
    this.briefingCutsceneEl.dataset.slideId = slide.id;
    this.cutsceneEyebrowEl.textContent = slide.id.startsWith('intro_') ? 'PRÓLOGO · ROBERTO PESSOA RAMOS'
      : slide.image === SUZZARA_MAP.image ? 'SUZZARA · 54ª MISSÃO' : CHAPTER_EYEBROW[this.chapter];
    const target = slide.image === SUZZARA_MAP.image
      ? (index === this.cutsceneSlides.length - 1 ? 'roof' : 'yard') : '';
    this.briefingCutsceneEl.dataset.target = '';
    this.suffolkHand.hidden = true;
    this.handCuePassed = false;
    if (slide.id === 'suffolk_brief_01' && !this.suffolkHand.src) {
      this.suffolkHand.src = resolvePublicUrl('/briefing/suffolk/briefing-release.webp');
    }
    updateTacticalKey(this.briefingCutsceneEl, slide.id);
    this.cutsceneAudioPromptBtn.hidden = true;
    this.clearGamepadFocus();

    const active = this.cutscenePlates[this.activePlateSlot];
    const opening = index === 0 && this.chapter === 'suffolk';
    this.waitingForPlate = false;
    if (index === 0) {
      for (const plate of this.cutscenePlates) {
        plate.onload = plate.onerror = null;
        delete plate.dataset.ready;
        plate.classList.remove('is-active', 'is-animating');
        plate.setAttribute('aria-hidden', 'true');
        plate.alt = '';
        plate.removeAttribute('src');
      }
    }
    const piave = this.chapter === 'piave';
    q(this.briefingCutsceneEl, '[data-role="mission-replay-back"]').hidden = !this.replay || scene === 'return';
    q(this.briefingCutsceneEl, '[data-action="piave-pause"]').hidden = !piave;
    if (piave) {
      q(this.briefingCutsceneEl, '.chapter-loading').hidden = true;
      this.piave.start(scene, apron);
      this.briefingCutsceneEl.dataset.slideId = typeof scene === 'number' ? slide.id : 'piave-' + scene;
    } else if (target && active.getAttribute('src') === resolvePublicUrl(slide.image) && active.dataset.ready === 'true') {
      this.briefingCutsceneEl.dataset.target = target;
    } else if (target || active.getAttribute('src') !== resolvePublicUrl(slide.image) || index === 0) {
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
      const loading = q(this.briefingCutsceneEl, '.chapter-loading');
      loading.style.background = apron ? `#0d1115 url("${apron}") center / cover` : '';
      loading.classList.toggle('is-apron', !!apron);
      loading.hidden = index !== 0 && !target;
      delete nextImg.dataset.ready;
      this.waitingForPlate = opening || !!target;
      const settle = async (event: Event | string) => {
        let failed = typeof event === 'string' || event.type === 'error';
        if (opening && !failed && nextImg.decode) {
          try { await nextImg.decode(); } catch { failed = true; }
        }
        if (nextImg.onload !== settle || this.cutscenePlates[this.activePlateSlot] !== nextImg ||
            this.active !== 'briefing' || this.briefingMode !== 'cutscene' || this.cutsceneSlides[this.slideIndex] !== slide) return;
        nextImg.onload = nextImg.onerror = null;
        loading.hidden = true;
        if (!this.waitingForPlate) return;
        this.waitingForPlate = false;
        if (failed) {
          this.showBriefingCard(true);
          return;
        }
        this.slideElapsedSec = 0;
        if (opening) nextImg.classList.add('is-animating');
        nextImg.dataset.ready = 'true';
        this.briefingCutsceneEl.dataset.target = target;
        this.playCutsceneAudio(slide);
        if (this.callbacks.onGetBriefingAudioTime?.() !== 'pending') {
          this.lastCaptionText = this.cutsceneCaptionEl.textContent = getCaptionAtTime(slide, 0);
        }
      };
      nextImg.onload = nextImg.onerror = settle;
      nextImg.src = resolvePublicUrl(slide.image);
      nextImg.alt = slide.imageAlt ?? slide.captions[0]?.text ?? '';
      nextImg.removeAttribute('aria-hidden');
      prevImg.setAttribute('aria-hidden', 'true');
      nextImg.classList.remove('is-animating');
      void nextImg.offsetWidth;
      nextImg.classList.add('is-active');
      if (!opening) nextImg.classList.add('is-animating');
      prevImg.classList.remove('is-active');
    }

    for (let i = 0; i < this.cutsceneDots.length; i += 1) {
      const dot = this.cutsceneDots[i]!;
      dot.classList.toggle('is-active', i === index);
      dot.classList.toggle('is-done', i < index);
    }

    const isLast = index === this.cutsceneSlides.length - 1;
    const segunda = this.chapter === 'segunda';
    const lastLaunchSlide = isLast && !segunda;
    if (slide.stamp && !lastLaunchSlide) {
      this.cutsceneStampEl.textContent = slide.stamp;
      this.cutsceneStampEl.classList.remove('cutscene-stamp--hero');
      this.cutsceneStampEl.hidden = false;
    } else {
      this.cutsceneStampEl.hidden = true;
      this.cutsceneStampEl.classList.remove('cutscene-stamp--hero');
    }

    this.cutsceneNextBtn.hidden = lastLaunchSlide || (piave && typeof scene !== 'number');
    this.cutsceneNextBtn.textContent = segunda && isLast ? 'CONTINUAR' : 'PRÓXIMO';
    this.cutsceneLaunchBtn.hidden = !lastLaunchSlide || this.chapter === 'prologue' || piave;
    this.cutscenePauseHintEl.hidden = this.cutsceneLaunchBtn.hidden;

    if (piave) return;
    const initialCaption = this.waitingForPlate ? '' : getCaptionAtTime(slide, 0);
    this.lastCaptionText = initialCaption;
    this.cutsceneCaptionEl.textContent = initialCaption;
    if (slide.speaker) this.cutsceneCaptionEl.setAttribute('aria-label', slide.speaker);
    else this.cutsceneCaptionEl.removeAttribute('aria-label');

    if (index === 0 && !segunda) {
      this.callbacks.onBriefingSlideChime?.();
    }
    if (this.waitingForPlate) {
      this.callbacks.onStopBriefingAudio?.();
      return;
    }
    this.playCutsceneAudio(slide);
  }

  private playCutsceneAudio(slide: BriefingSlide): void {
    const index = this.slideIndex;
    const lastLaunchSlide = index === this.cutsceneSlides.length - 1 && this.chapter !== 'segunda';
    if (!slide.audio) {
      this.callbacks.onStopBriefingAudio?.();
      return;
    }
    this.callbacks.onPlayBriefingAudio?.(
      resolvePublicUrl(slide.audio),
      () => {
        if (this.active !== 'briefing' || !this.isCutsceneActive() || this.cutsceneSlides[this.slideIndex] !== slide) return;
        this.slideAudioFinished = true;
        if (slide.clearCaptionOnEnd || slide.image === SUZZARA_MAP.image) {
          this.slideElapsedSec = slide.durationSec;
          this.lastCaptionText = this.cutsceneCaptionEl.textContent = getCaptionAtTime(slide, slide.durationSec);
        }
        if (lastLaunchSlide) {
          this.revealFinalSlideCallout();
        } else if (slide.image !== SUZZARA_MAP.image) {
          this.slideEndTailSec = slide.id === 'intro_01' ? 0 : CUTSCENE_TAIL_SEC;
        }
      },
      () => {
        if (this.active !== 'briefing' || !this.isCutsceneActive() || this.cutsceneSlides[this.slideIndex] !== slide) return;
        this.cutsceneAudioPromptBtn.hidden = false;
      },
      () => {
        if (this.active !== 'briefing' || !this.isCutsceneActive() || this.cutsceneSlides[this.slideIndex] !== slide) return;
        this.cutsceneAudioPromptBtn.hidden = true;
      },
    );
    const nextAudio = this.cutsceneSlides[index + 1]?.audio;
    if (nextAudio) this.callbacks.onPreloadBriefingAudio?.(resolvePublicUrl(nextAudio));
  }

  private revealFinalSlideCallout(): void {
    const slide = this.cutsceneSlides[this.cutsceneSlides.length - 1]!;
    this.slideRevealShown = true;
    q(this.briefingCutsceneEl, '[data-action="piave-pause"]').hidden = true;
    this.briefingCutsceneEl.classList.add('is-final-reveal');
    if (slide.stamp && this.chapter !== 'piave') {
      this.cutsceneStampEl.textContent = slide.stamp;
      this.cutsceneStampEl.classList.add('cutscene-stamp--hero');
      this.cutsceneStampEl.hidden = false;
    }
    this.cutsceneLaunchBtn.hidden = false;
    this.cutscenePauseHintEl.hidden = false;
    this.cutsceneNextBtn.hidden = true;
  }

  private applyChapterView(chapter: ChapterId): void {
    this.chapter = chapter;
    this.cutsceneSlides = getBriefingSlides(chapter);
    const painting = CHAPTER_PAINTING[chapter];
    const art = new URL(resolvePublicUrl(`/opening/${painting.image}.webp`), document.baseURI).href;
    this.screens.briefing.style.setProperty('--chapter-art', `url("${art}")`);
    q(this.briefingCutsceneEl, '.chapter-loading strong').textContent = painting.title;
    this.preloadedSlides = false;
    const segunda = chapter === 'segunda';
    this.screens.briefing.classList.toggle('screen--suffolk', chapter === 'suffolk');
    this.screens.briefing.classList.toggle('screen--segunda', segunda);
    this.screens.debrief.classList.toggle('screen--segunda', segunda);
    q(this.briefingCardEl, '.suzzara-summary').hidden = true;
    this.briefingCardEl.classList.toggle('illustrated-card', segunda);
    this.segundaMapEl.hidden = !segunda;
    if (segunda) this.segundaMapEl.src = resolvePublicUrl(SEGUNDA_MAP.image);
    this.cutsceneEyebrowEl.textContent = CHAPTER_EYEBROW[chapter];
    q<HTMLElement>(this.screens.debrief, '[data-role="debrief-eyebrow"]').textContent =
      chapter === 'segunda' ? CHAPTER_EYEBROW.segunda : 'DEBRIEFING OPERACIONAL · MISSÃO 01';
    this.cutsceneLaunchBtn.textContent = this.briefingCardLaunchBtn.textContent =
      segunda || chapter === 'prologue' ? 'INICIAR VOO' : 'DECOLAR';
    q<HTMLButtonElement>(this.briefingCardEl, '[data-action="replay-briefing"]').hidden = this.cutsceneSlides.length === 0;
    // Rebuild dots to match chapter slide count.
    const dotsWrap = this.cutsceneDots[0]?.parentElement ?? null;
    if (dotsWrap) {
      dotsWrap.innerHTML = '';
      const fresh: HTMLSpanElement[] = [];
      for (let i = 0; i < this.cutsceneSlides.length; i += 1) {
        const dot = document.createElement('span');
        dot.className = 'cutscene-dot';
        dotsWrap.appendChild(dot);
        fresh.push(dot);
      }
      this.cutsceneDots = fresh;
    }
    const def = getMissionDefById(chapter);
    const card = CHAPTER_CARD[chapter];
    if (def) {
      this.cardTitleEl.textContent = segunda ? 'A Segunda Passagem' : def.title;
      this.cardSubtitleEl.textContent = def.subtitle;
    }
    this.cardEyebrowEl.textContent = card.eyebrow;
    this.cardLeadEl.textContent = card.lead;
    if (chapter === 'piave') {
      if (this.piaveChipsHtml) this.cardChipsEl.innerHTML = this.piaveChipsHtml;
      if (this.piaveRulesHtml) this.cardRulesBodyEl.innerHTML = this.piaveRulesHtml;
    } else {
      this.cardChipsEl.innerHTML = card.chips
        .map(
          (chip) =>
            `<div class="briefing-chip${chip.tone ? ` briefing-chip--${chip.tone}` : ''}">` +
            `<span class="briefing-chip-label">${chip.label}</span>` +
            `<span class="briefing-chip-value">${chip.value}</span></div>`,
        )
        .join('');
      this.cardRulesBodyEl.innerHTML = card.rules
        .map((line) => `<div>${line}</div>`)
        .join('');
    }
  }

  isOpening(): boolean {
    return this.active === 'menu' && !this.startButton.hidden;
  }

  getUsbControlsContainer(): HTMLElement {
    return q(this.screens.pause, '#pause-controls');
  }

  private dismissTitle(): void {
    this.startButton.hidden = true;
    q(this.screens.menu, '.menu-card').hidden = false;
    this.clearGamepadFocus();
  }

  show(screen: ScreenName | null, piaveScene: PiaveScene = 0): void {
    if (this.active === screen) return;
    const prev = this.active;
    this.active = screen;
    this.clearGamepadFocus();
    if (prev === 'briefing' && screen !== 'briefing') {
      this.piave.cancel();
      this.callbacks.onStopBriefingAudio?.();
      this.slideEndTailSec = null;
      this.screens.briefing.classList.remove('is-cutscene');
    }
    if (prev === 'flashback' && screen !== 'flashback') {
      this.callbacks.onStopBriefingAudio?.();
      this.fbEndTailSec = null;
    }
    if (prev === 'debrief') this.stopSegundaDiary();
    for (const name of Object.keys(this.screens) as ScreenName[]) {
      const node = this.screens[name];
      const on = name === screen;
      node.classList.toggle('is-visible', on);
      node.hidden = !on;
    }
    if (this.isOpening()) this.startButton.focus({ preventScroll: true });
    else if (!this.startButton.hidden) this.dismissTitle();
    if (screen === 'pause') {
      const pause = this.screens.pause;
      const compact = window.matchMedia('(min-width: 540px) and (max-height: 420px)').matches;
      for (const button of pause.querySelectorAll<HTMLButtonElement>('[data-action="pause-details"]')) {
        const panel = pause.querySelector<HTMLElement>(`#${button.getAttribute('aria-controls')}`)!;
        panel.hidden = compact || panel.id !== 'pause-mission';
        button.setAttribute('aria-expanded', String(!panel.hidden));
      }
      q<HTMLElement>(pause, '.pause-card').scrollTop = 0;
      q<HTMLButtonElement>(pause, '[data-action="resume"]').focus({ preventScroll: true });
    } else if (screen === 'briefing') {
      const apron = prev === 'flashback' && this.flashbackSlides[this.fbSlideIndex]?.id === 'flashback_06_suffolk';
      if (this.cutsceneSlides.length) {
        const previous = prev === 'suffolk_debrief' ? q<HTMLImageElement>(this.screens.suffolk_debrief, '.suffolk-pencil').src
          : apron ? this.flashbackPlates[this.fbActivePlateSlot].src : '';
        this.enterCutsceneSlide(0, previous, piaveScene);
        if (prev === 'missions' && !this.cutsceneNextBtn.hidden) this.cutsceneNextBtn.focus({ preventScroll: true });
      } else {
        this.skipCutscene();
      }
    } else if (screen === 'flashback') {
      this.flashbackSlides = this.replay && !this.callbacks.getSelectableChapters?.().includes('suffolk')
        ? FLASHBACK_SLIDES.slice(0, -1) : FLASHBACK_SLIDES;
      this.fbCompleted = false;
      this.fbSlideIndex = 0;
      const dotsWrap = this.flashbackDotsWrap;
      dotsWrap.innerHTML = '';
      const dots: HTMLSpanElement[] = [];
      for (let i = 0; i < this.flashbackSlides.length; i += 1) {
        const dot = document.createElement('span');
        dot.className = 'cutscene-dot';
        dotsWrap.appendChild(dot);
        dots.push(dot);
      }
      this.fbDots = dots;
      this.flashbackCutsceneEl.classList.add('is-cutscene');
      this.enterFlashbackSlide(0);
    }
  }

  private visibleActionButtons(): HTMLElement[] {
    if (!this.active) return [];
    const node = this.screens[this.active];
    const list = Array.from(node.querySelectorAll<HTMLElement>('button[data-action], [data-pause-focus]'));
    return list.filter((item) => item.closest('[hidden]') === null && !item.matches(':disabled'));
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
    if (this.isCutsceneActive()) {
      const retry = this.active === 'flashback' ? this.flashbackAudioPromptBtn : this.cutsceneAudioPromptBtn;
      this.clearGamepadFocus();
      if (!retry.hidden && deltaY < 0) {
        this.focusList = [retry];
        this.focusIndex = 0;
        this.paintGamepadFocus();
      }
      return;
    }
    const list = this.visibleActionButtons();
    if (list.length === 0) return;
    if (this.focusList.length !== list.length || this.focusList.some((b, i) => b !== list[i])) {
      this.clearGamepadFocus();
      this.focusList = list;
    }
    if (this.active === 'pause') this.focusIndex = list.indexOf(document.activeElement as HTMLElement);
    const step = deltaY > 0 ? 1 : -1;
    if (this.focusIndex < 0) this.focusIndex = step > 0 ? 0 : list.length - 1;
    else this.focusIndex = (this.focusIndex + step + list.length) % list.length;
    this.paintGamepadFocus();
    if (this.active === 'pause') this.focusList[this.focusIndex]?.focus();
  }

  handleGamepadConfirm(): boolean {
    if (this.isCutsceneActive()) {
      const selected = this.focusList[this.focusIndex];
      if (selected?.dataset.action === 'cutscene-retry-audio' && !selected.hidden) {
        this.clearGamepadFocus();
        selected.click();
        return true;
      }
      return this.advanceCutscene(true);
    }
    const list = this.visibleActionButtons();
    if (list.length === 0) return false;
    if (this.active === 'pause' || this.focusIndex < 0 || this.focusIndex >= list.length) {
      this.clearGamepadFocus();
      this.focusList = list;
      this.focusIndex = this.active === 'pause' ? Math.max(0, list.indexOf(document.activeElement as HTMLElement)) : 0;
    }
    const btn = list[this.focusIndex]!;
    this.paintGamepadFocus();
    if (!btn.matches('button[data-action]')) return false;
    btn.click();
    return true;
  }

  handleGamepadCancel(): boolean {
    if (this.active === 'missions') {
      this.closeMissions();
      return true;
    }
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
    extras: ScreenSyncExtras = {},
  ): void {
    this.replay = extras.replay === true;
    const modeUi = inputModeUi ?? DEFAULT_INPUT_MODE_UI;
    const retryLabel = modeUi.mode === 'gamepad' ? '↑ OUVIR' : 'TOQUE PARA OUVIR';
    if (this.cutsceneAudioPromptBtn.textContent !== retryLabel) {
      this.cutsceneAudioPromptBtn.textContent = this.flashbackAudioPromptBtn.textContent = retryLabel;
    }
    const screen = state.mission.screen;
    const chapter = getChapter(state);
    if (name_farewell(this.farewellActive, screen)) {
      this.show('farewell');
      return;
    }
    const chapterChanged = !this.chapterViewApplied || chapter !== this.chapter;
    if (chapterChanged) {
      this.piave.cancel();
      this.applyChapterView(chapter);
      this.chapterViewApplied = true;
    }
    const flashback = extras.flashbackActive === true;
    const caption = !flashback && screen === 'mission' && !state.mission.paused && extras.blastCue
      ? extras.blastCue === 'hit' ? `${blast.speaker}: ${blast.text}` : '[Estalo de metal]'
      : '';
    if (this.blastCaptionEl.textContent !== caption) {
      this.blastCaptionEl.textContent = caption;
      this.blastCaptionEl.hidden = !caption;
    }
    const closing = chapter === 'piave' && screen === 'debrief' && summary?.outcome === 'debrief' &&
      !state.player.isDead && (extras.piaveReturn || this.piave.scene === 'return');
    const restoreFlight = state.mission.hasPendingRestore && state.mission.pendingCheckpointId !== 'piave_briefing';
    const intro = extras.piaveBriefing?.intro ?? (restoreFlight ? 'orders' : 'quiet');
    const piaveScene = closing ? 'return' : chapter === 'piave' && intro !== 'orders' ? intro : 0;
    const name: ScreenName | null = flashback
      ? 'flashback'
      : screen === 'mission' && state.mission.paused
        ? 'pause'
        : screen === 'menu'
          ? (this.active === 'missions' ? 'missions' : 'menu')
          : screen === 'briefing' || closing
            ? 'briefing'
            : screen === 'debrief' || screen === 'victory'
              ? chapter === 'suffolk'
                ? 'suffolk_debrief'
                : 'debrief'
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
    const newPiave = chapter === 'piave' && screen === 'briefing' && this.piaveBriefing !== extras.piaveBriefing;
    this.piaveBriefing = extras.piaveBriefing;
    const restartBriefing = name === 'briefing' && this.active === 'briefing' &&
      (chapterChanged || newPiave || (this.piave.scene === 'return' && !closing));
    const openingPause = name === 'pause' && this.active !== 'pause';
    this.show(name, piaveScene);
    const saveWarning = !this.replay && !state.mission.hasPendingRestore && state.mission.campaignStarted &&
      state.save.lastWriteOk === false && (chapter === 'suffolk' || (chapter === 'piave' && screen === 'briefing'))
      ? 'Não foi possível salvar. ' + saveRecoveryText(state.save) : '';
    if (name === 'pause') {
      q<HTMLButtonElement>(this.screens.pause, '[data-action="review-segunda-memory"]').hidden =
        !extras.segundaMemoryReplay;
      if (openingPause || chapterChanged) {
        const pauseWarning = chapter === 'segunda' && state.mission.campaignStarted && state.save.lastWriteOk === false
          ? SEGUNDA_CHECKPOINT_WRITE_WARNING : saveWarning;
        this.updatePauseDetails(extras.pauseDetails, pauseWarning);
      }
      const instruction = extras.pauseDetails?.pauseInstruction ?? '';
      if (this.pauseInstructionEl.textContent !== instruction) {
        this.pauseInstructionEl.textContent = instruction;
        this.pauseInstructionEl.hidden = !instruction;
      }
    }
    if (restartBriefing) {
      this.piave.cancel();
      if (this.cutsceneSlides.length) this.enterCutsceneSlide(0, '', piaveScene);
      else this.skipCutscene();
      this.lastKey = '';
    }
    const launchStatus = chapter === 'segunda' ? extras.segundaLaunchStatus : undefined;
    const baseKey = `${this.buildKey(name, state, summary, muted, ordnance, modeUi)}|${this.replay}|${launchStatus ?? ''}|${saveWarning}`;
    const key =
      name === 'suffolk_debrief' && extras.suffolkDebrief
        ? `${baseKey}|${JSON.stringify(extras.suffolkDebrief)}`
        : (name === 'debrief' || name === 'game_over') && extras.segundaDebrief
          ? `${baseKey}|${JSON.stringify(extras.segundaDebrief)}|${state.mission.score}|${state.mission.pilotIndex}`
          : baseKey;
    if (key === this.lastKey && this.active === name) return;
    this.lastKey = key;
    if (name === 'menu') this.updateMenu(state, modeUi);
    else if (name === 'briefing') {
      this.updateBriefing(state, muted);
      this.screens.briefing.querySelectorAll<HTMLElement>('.briefing-save-warning').forEach(el => {
        el.textContent = saveWarning;
        el.hidden = !saveWarning;
      });
      const pauseKey = getControlHints(modeUi.mode, modeUi.brand).rows.find(({ action }) => action === 'Pausa')?.keys;
      const pauseHint = `Pausa para ver objetivos e controles (${pauseKey}).`;
      const instruction = chapter === 'piave' ? 'Destrua 2 dos 3 pilares e volte à pista.' : '';
      this.briefingPauseHintEl.textContent = instruction ? instruction + ' ' + pauseHint : pauseHint;
      this.cutscenePauseHintEl.textContent = instruction ? instruction + ` Pausa (${pauseKey}).` : pauseHint;
    } else if (name === 'flashback') this.updateFlashback(muted);
    else if (name === 'debrief') {
      if (chapter === 'segunda') this.updateSegundaDebrief(state, extras.segundaDebrief ?? null);
      else this.updateDebrief(state, summary);
    } else if (name === 'suffolk_debrief') this.updateSuffolkDebrief(state, extras.suffolkDebrief ?? null, saveWarning);
    else if (name === 'game_over') this.updateGameOver(state, summary, extras.segundaDebrief?.lossCause);
    else if (name === 'pause') this.updatePause(muted, state.mission.invertPitch, modeUi, chapter);
    else if (name === 'out_of_ordnance') this.updateOrdnance(ordnance, extras.prologueMiss);
    if (name === 'briefing' || name === 'debrief') {
      const message = launchStatus === 'failed'
        ? 'Não foi possível carregar os recursos da missão. Verifique a conexão e recarregue a página para tentar voar.'
        : launchStatus === 'idle' || launchStatus === 'loading' ? 'Carregando os recursos da missão…' : '';
      const notice = q<HTMLElement>(this.screens[name], '[data-role="segunda-launch-status"]');
      notice.hidden = !message;
      notice.textContent = message;
      for (const button of this.screens[name].querySelectorAll<HTMLButtonElement>(
        'button[data-action="launch"], button[data-action="retry"], button[data-action="restart-mission"]',
      )) {
        button.disabled = Boolean(message);
      }
    }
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
        return `menu|${m.screen}|${state.save.continueVisible}|${state.save.invalidSaveNotice}|${state.save.completedNotice}|${state.save.lastWriteOk}|${modeKey(modeUi)}`;
      case 'briefing':
        return `briefing|${this.chapter}|${m.pilotIndex}|${m.pilotsRemaining}|${m.missionIndex}|${muted ? 'mudo' : 'ligado'}|${modeKey(modeUi)}`;
      case 'flashback':
        return `flashback|${muted ? 'mudo' : 'ligado'}`;
      case 'debrief':
        return `debrief|${this.chapter}|${m.screen}|${state.save.lastWriteOk}|${summary ? JSON.stringify(summary) : ''}`;
      case 'suffolk_debrief':
        return `suffolk_debrief|${this.chapter}|${m.screen}|${m.score}|${m.pilotIndex}`;
      case 'game_over':
        return `gameover|${this.chapter}|${m.pilotIndex}|${m.deadPilots.length}|${m.pilotsLostThisMission}`;
      case 'pause':
        return `pause|${this.chapter}|${muted ? 'mudo' : 'ligado'}|${m.invertPitch ? 'inv' : 'norm'}|${modeKey(modeUi)}`;
      case 'out_of_ordnance':
        return `ordnance|${ordnance ? JSON.stringify(ordnance) : ''}`;
      default:
        return `${name}|${m.screen}`;
    }
  }

  private updateOrdnance(ordnance: OrdnanceStatus | null, miss?: string): void {
    q<HTMLButtonElement>(this.screens.out_of_ordnance, '[data-action="rewind-checkpoint"]').textContent =
      this.chapter === 'prologue' ? 'REFAZER APROXIMAÇÃO' : 'VOLTAR AO CHECKPOINT';
    if (!ordnance) {
      this.ordnancePillarsEl.textContent = '—';
      this.ordnanceAmmoEl.textContent = '—';
      this.ordnanceBombsEl.textContent = '—';
      this.ordnanceTextEl.textContent =
        'Sem munição suficiente para destruir os pilares restantes da ponte.';
      return;
    }
    this.ordnanceAmmoEl.textContent = `${ordnance.ammoRemaining} cartuchos`;
    this.ordnanceBombsEl.textContent = `${ordnance.bombsRemaining}`;
    const label = this.ordnancePillarsEl.previousElementSibling!;
    const shortage = ordnance.shortage;
    if (shortage) {
      const [target, reason] = {
        guns: ['Canhões e caminhões', 'Faltam cartuchos para destruir os alvos de Suzzara.'],
        hangar: ['Depósito do meio', 'Sem bombas.'],
        panels: ['Painéis', 'A munição restante não basta para concluir o treino de tiro.'],
        bullseye: ['Alvo circular', 'As bombas acabaram antes de acertar o alvo.'],
      }[shortage] as [string, string];
      label.textContent = 'OBJETIVO';
      this.ordnancePillarsEl.textContent = target;
      this.ordnanceTextEl.textContent = this.chapter === 'prologue'
        ? [miss, reason].filter(Boolean).join(' ') : `${reason} Volte ao último checkpoint ou reinicie a missão.`;
      return;
    }
    label.textContent = 'PILARES RESTANTES';
    this.ordnancePillarsEl.textContent = `${ordnance.intactPillars} de ${ordnance.totalPillars} (${ordnance.pillarsDestroyed}/${ordnance.totalPillars} destruídos)`;
    const need = ordnance.pillarsNeeded;
    const text =
      `A ponte ainda precisa de ${need} ${need === 1 ? 'pilar destruído' : 'pilares destruídos'} ` +
      `(${ordnance.intactPillars} intactos, ${ordnance.remainingPillarHealth} pontos de estrutura). ` +
      `Restam ${ordnance.ammoRemaining} cartuchos e ${ordnance.bombsRemaining} bombas — ` +
      'insuficiente para concluir a missão. Voltar ao último checkpoint viável devolve a munição e as bombas daquela etapa, ou reinicie a missão.';
    this.ordnanceTextEl.textContent = text;
  }

  private pauseCopy(chapter: ChapterId): {
    eyebrow: string;
    subtitle: string;
    rulesTitle: string;
    lines: string[];
  } {
    const v = MISSION_RULES.victory;
    const f = MISSION_RULES.failure;
    const def = getMissionDefById(chapter);
    if (chapter === 'piave') {
      return {
        eyebrow: 'VOO SUSPENSO · MISSÃO 01',
        subtitle: def ? `${def.title} · ${def.subtitle}` : 'Missão 1 · Piave',
        rulesTitle: 'REGRAS DA MISSÃO',
        lines: [
          `<strong>Vitória:</strong> ${v.pillarsToDestroy} de ${v.pillarsTotal} pilares + volta à base`,
          `<strong>Falha:</strong> ${f.pilotsTotal} pilotos perdidos ou munição esgotada`,
          `<strong>Pilotos:</strong> ${f.deathsPerPilot} quedas no mesmo checkpoint = 1 piloto (${f.pilotsTotal})`,
          '<strong>Nota:</strong> 1★ a 5★ · ponte, oportunidade, casco, pilotos e munição',
        ],
      };
    }
    if (chapter === 'segunda') {
      return {
        eyebrow: 'VOO SUSPENSO · MISSÃO 02',
        subtitle: def!.title,
        rulesTitle: 'ORDEM DE OPERAÇÃO',
        lines: CHAPTER_CARD.segunda.rules,
      };
    }
    if (chapter === 'prologue') {
      return {
        eyebrow: 'VOO SUSPENSO · PRÓLOGO',
        subtitle: def ? `${def.title} · ${def.subtitle}` : 'Prólogo: O Depósito de Suzzara',
        rulesTitle: 'OBJETIVOS DO PRÓLOGO',
        lines: [
          `<strong>Objetivo:</strong> ${SUZZARA_ORDERS.join(' ')}`,
          `<strong>Pilotos:</strong> ${f.deathsPerPilot} quedas no mesmo checkpoint = 1 piloto (${f.pilotsTotal})`,
        ],
      };
    }
    return {
      eyebrow: 'VOO SUSPENSO · TREINAMENTO',
      subtitle: def ? `${def.title} · ${def.subtitle}` : 'Treinamento: Suffolk Field',
      rulesTitle: 'OBJETIVOS DO TREINAMENTO',
      lines: [
        '<strong>Portões:</strong> decole da pista e atravesse os 4 portões costeiros em ordem',
        '<strong>Faixa de tiro:</strong> rajadas curtas de .50 cal para destruir ao menos 3 dos 6 alvos de madeira',
        `<strong>Bombardeio:</strong> Solte a bomba de 500 lb no círculo quadriculado. ${SUFFOLK_RECOVERY_INSTRUCTION}`,
        '<strong>Pouso:</strong> após o último portão, você já estará na final. Pouse e reduza a manete ao mínimo até parar. Se precisar, arremeta com potência máxima.',
      ],
    };
  }

  private updatePauseDetails(details?: PauseDetails, saveWarning = ''): void {
    const task = details?.task;
    this.pauseTaskEl.textContent = [task?.label, task?.detail, saveWarning].filter(Boolean).join(' · ');
    this.pauseTaskEl.hidden = !this.pauseTaskEl.textContent;
    const item = (parts: string[]): HTMLLIElement => {
      const li = document.createElement('li');
      li.textContent = parts.filter(Boolean).join(' · ');
      return li;
    };
    this.pauseObjectivesEl.replaceChildren(...(details?.primaryObjectives ?? []).map((row) =>
      item([row.label, row.detail, row.done ? 'Concluído' : ''])));
    const reveals = details?.secondaryReveals ?? [];
    this.pauseTargetsEl.parentElement!.hidden = reveals.length === 0;
    this.pauseTargetsEl.replaceChildren(...reveals.map((row) =>
      item([row.label, row.countLabel, row.done ? 'Concluído' : row.missed ? 'Perdido' : ''])));
    const lines = details?.recentRadio ?? [];
    this.pauseRadioEl.replaceChildren(...lines.map(({ speaker, text }) => {
      const line = document.createElement('p');
      line.dataset.pauseFocus = '';
      line.tabIndex = -1;
      const attributed = /^Ala (Dois|Três):/.test(text)
        || Object.values(CAST).some(({ name }) => text.startsWith(`${name}:`));
      line.textContent = attributed ? text : `${speaker}: ${text}`;
      return line;
    }));
    if (!lines.length) this.pauseRadioEl.textContent = 'Nenhuma mensagem recente.';
  }

  private updatePause(muted: boolean, invertPitch: boolean, modeUi: InputModeUi, chapter: ChapterId = 'piave'): void {
    const copy = this.pauseCopy(chapter);
    this.pauseEyebrowEl.textContent = copy.eyebrow;
    this.pauseSubtitleEl.textContent = copy.subtitle;
    this.pauseRulesTitleEl.textContent = copy.rulesTitle;
    this.pauseRulesLinesEl.innerHTML = copy.lines.map((line) => `<div>${line}</div>`).join('');
    this.soundToggleEl.textContent = muted ? 'SOM: MUDO' : 'SOM: LIGADO';
    this.soundToggleEl.setAttribute('aria-pressed', String(muted));
    this.invertToggleEl.textContent = invertPitch ? 'INVERTER ARFAGEM: SIM' : 'INVERTER ARFAGEM: NÃO';
    this.invertToggleEl.setAttribute('aria-pressed', String(invertPitch));
    this.applyInputModeUi(modeUi);
  }

  private applyInputModeUi(ui: InputModeUi): void {
    const hints = getControlHints(ui.mode, ui.brand);
    const preferredMode = ui.preferredMode ?? ui.mode;
    const buttonText = inputModeButtonText(
      preferredMode,
      ui.brand,
      ui.connected,
      ui.available.length,
    );
    const canCycle = ui.available.length > 1;
    q(this.startButton, '[data-role="start-prompt"]').textContent = ui.mode === 'touch'
      ? 'Toque para iniciar'
      : ui.mode === 'gamepad' ? `Pressione ${ui.brand === 'playstation' ? '×' : 'A'} para iniciar`
        : 'Pressione Enter para iniciar';
    this.menuInputModeBtn.hidden = !canCycle;
    this.pauseInputModeBtn.hidden = !canCycle;
    this.menuInputModeBtn.textContent = buttonText;
    this.pauseInputModeBtn.textContent = buttonText;
    this.menuInputModeBtn.setAttribute('aria-label', `${buttonText} (alternar)`);
    this.pauseInputModeBtn.setAttribute('aria-label', `${buttonText} (alternar)`);
    const disconnected = preferredMode === 'gamepad' && !ui.connected ? 'Controle desconectado' : '';
    const rows = hints.rows
      .filter(({ action }) => this.chapter !== 'segunda' || action !== 'Bomba')
      .map(({ action, keys }) => {
        const line = document.createElement('p');
        line.textContent = `${action} · ${keys}`;
        return line;
      });
    this.pauseLegendEl.replaceChildren(...(disconnected ? [disconnected, ...rows] : rows));
    this.menuFooterEl.textContent = `${hints.footer}${disconnected ? ` · ${disconnected}` : ''}${DEBUG_GATE ? ' · F9 CHECKPOINTS' : ''}`;
  }

  private updateMenu(state: GameState, modeUi: InputModeUi): void {
    this.continueBtn.hidden = !state.save.continueVisible;
    const writeFailed = state.save.continueVisible && state.save.lastWriteOk === false;
    this.noticeEl.hidden = !state.save.invalidSaveNotice && !writeFailed;
    this.noticeEl.textContent = writeFailed
      ? 'Não foi possível salvar. Tente continuar novamente.'
      : 'Save inválido — use Novo Jogo.';
    this.completeNoticeEl.hidden = !state.save.completedNotice;
    this.applyInputModeUi(modeUi);
  }

  private updateBriefing(state: GameState, muted: boolean): void {
    const m = state.mission;
    this.pilotLineEl.textContent = 'Pilotos restantes: ' + m.pilotsRemaining;
    this.cutsceneSoundBtn.textContent = muted ? 'SOM: MUDO' : 'SOM: LIGADO';
    this.cutsceneSoundBtn.setAttribute('aria-pressed', String(muted));
    this.briefingCutsceneEl.classList.toggle('is-muted', muted);
  }

  private updateFlashback(muted: boolean): void {
    this.flashbackSoundBtn.textContent = muted ? 'SOM: MUDO' : 'SOM: LIGADO';
    this.flashbackSoundBtn.setAttribute('aria-pressed', String(muted));
  }

  private updateSuffolkDebrief(state: GameState, debrief: SuffolkDebriefView | null, saveWarning: string): void {
    const pencil = q<HTMLImageElement>(this.screens.suffolk_debrief, '.suffolk-pencil');
    pencil.hidden = !debrief;
    if (debrief && !pencil.src) pencil.src = resolvePublicUrl('/briefing/suffolk/debrief.webp');
    const warning = q(this.screens.suffolk_debrief, '.briefing-save-warning');
    warning.textContent = saveWarning;
    warning.hidden = !saveWarning;
    q(this.screens.suffolk_debrief, '[data-role="suffolk-debrief-next"]').hidden = this.replay || !!saveWarning;
    q(this.screens.suffolk_debrief, '[data-role="suffolk-continue"]').textContent = this.replay
      ? 'MENU PRINCIPAL' : 'CONTINUAR PARA O PIAVE';
    this.suffolkDebriefSubtitleEl.textContent = 'Suffolk County Army Air Field · Long Island · 1944';
    if (!debrief) {
      this.suffolkDebriefPilotEl.textContent = 'Seu voo';
      this.suffolkDebriefTableEl.innerHTML = '';
      this.suffolkDebriefLearnedEl.innerHTML = '';
      return;
    }
    this.suffolkDebriefPilotEl.textContent =
      `Seu voo · Pilotos restantes: ${state.mission.pilotsRemaining} · ${debrief.pilotsLost} BAIXAS`;
    const rows: Array<{ label: string; value: string; tone: 'good' | 'bad' | 'neutral' }> = [
      {
        label: 'Portões costeiros',
        value: `${debrief.ringsPassed}/${debrief.ringsTotal}`,
        tone: debrief.ringsPassed >= debrief.ringsTotal ? 'good' : 'bad',
      },
      {
        label: 'Alvos na faixa de tiro',
        value: `${debrief.panelsDestroyed}/${debrief.panelsTotal} (mín. ${debrief.panelsRequired})`,
        tone: debrief.panelsDestroyed >= debrief.panelsRequired ? 'good' : 'bad',
      },
      {
        label: 'Bombardeio (500 lb)',
        value:
          debrief.bombDistanceM === null
            ? debrief.bombQualified ? 'Concluído' : 'Sem impacto'
            : `${debrief.bombDistanceM} m do centro${debrief.bombDirect ? ' · NA MOSCA' : ''}`,
        tone: debrief.bombQualified || (debrief.bombDistanceM !== null && debrief.bombDistanceM <= 24)
          ? 'good' : 'bad',
      },
      {
        label: 'Portão de liberação',
        value: debrief.clearancePassed ? 'Concluído' : 'Pendente',
        tone: debrief.clearancePassed ? 'good' : 'bad',
      },
      {
        label: 'Tempo de voo',
        value: debrief.missionTimeText,
        tone: 'neutral',
      },
      {
        label: 'Pontuação',
        value: `${debrief.score} pts · ${debrief.pilotsLost} pilotos perdidos`,
        tone: debrief.pilotsLost === 0 ? 'good' : 'bad',
      },
    ];
    this.debriefTableEl.innerHTML = '';
    this.suffolkDebriefTableEl.innerHTML = rows
      .map(
        (r) =>
          `<div class="debrief-row"><span class="debrief-label">${r.label}</span><span class="debrief-value debrief-value--${r.tone}">${r.value}</span></div>`,
      )
      .join('');
    this.suffolkDebriefLearnedEl.innerHTML =
      '<div class="tutorial-learned-title">O QUE VOCÊ APRENDEU</div>' +
      debrief.learned.map((line) => `<div class="tutorial-learned-row">✓ ${line}</div>`).join('');
    void state;
  }

  private updateSegundaDebrief(state: GameState, debrief: SegundaDebriefView | null): void {
    const def = getMissionDefById('segunda')!;
    const m = state.mission;
    const complete = debrief?.outcome === 'complete';
    this.showSegundaDiary(complete);
    this.debriefSubtitleEl.textContent = def.subtitle;
    this.debriefTitleEl.textContent = complete ? 'MISSÃO CUMPRIDA!' : 'MISSÃO INTERROMPIDA';
    this.debriefPilotEl.textContent = 'Seu voo';
    this.debriefGradeEl.hidden = true;
    this.debriefFactorsEl.hidden = true;
    this.debriefTableEl.innerHTML = debrief ? [
      ...(debrief.stops === null ? [] : [['Locomotivas paradas', `${debrief.stops}${complete || debrief.discoveredAll ? '/2' : ''}`]]),
      [debrief.stops === null ? 'Saída' : 'Pouso em Pisa', complete ? 'Confirmado' : 'Incompleto'],
      ['Integridade do P-47', `${debrief.integrityPct}%`],
      ['Pontuação da campanha', String(m.score)],
    ].map(([label, value]) =>
      `<div class="debrief-row"><span class="debrief-label">${label}</span><span class="debrief-value">${value}</span></div>`
    ).join('') : '';
    this.debriefResultEl.textContent = complete
      ? debrief.stops === null ? 'O retorno à base foi confirmado.' : 'As duas locomotivas pararam e o retorno à base foi confirmado.'
      : debrief?.outcome === 'escaped' ? SEGUNDA_COPY.escaped
      : debrief?.outcome === 'empty' ? SEGUNDA_COPY.empty : SEGUNDA_LOSS_TEXT[debrief?.lossCause ?? 'other'];
    if (debrief?.pilotLost) {
      this.debriefResultEl.textContent += m.pilotsRemaining === 1
        ? ' A campanha perdeu um piloto. Resta um.'
        : ` A campanha perdeu um piloto. Restam ${m.pilotsRemaining}.`;
    }
    if (m.campaignStarted && state.save.lastWriteOk === false) {
      this.debriefResultEl.textContent += complete ? ' Não foi possível salvar o resultado.' : ` ${SEGUNDA_CHECKPOINT_WRITE_WARNING}`;
    }
    if (!complete && debrief) {
      if (debrief.lossCause === 'flak' && debrief.wagonActive) {
        this.debriefResultEl.textContent += ' O canhão do vagão continua ativo mesmo com o trem parado.';
      }
      const count = debrief.retryStops ?? 0;
      const segment = m.checkpointId === 'segunda_takeoff' ? 'decolagem'
        : m.checkpointId === 'segunda_final' ? 'pouso em Pisa'
        : count === 2 ? 'saída a leste'
        : debrief.retryBraking ? 'trem freando'
        : debrief.retrySearch ? (count ? 'busca a oeste' : 'busca') : 'ataque';
      this.debriefResultEl.textContent += ` Retomada · ${segment} · ${count} ${count === 1 ? 'trem parado' : 'trens parados'}.`;
    }
    const canRewind = !complete && m.checkpointId === 'segunda_retry';
    const retryLabel = complete ? 'VOAR NOVAMENTE'
      : m.checkpointId === 'segunda_final' ? 'TENTAR O POUSO DE NOVO'
      : m.checkpointId === 'segunda_takeoff' ? 'TENTAR A DECOLAGEM DE NOVO'
      : debrief?.retrySearch ? 'RETOMAR A BUSCA' : 'TENTAR DE NOVO';
    this.debriefActionsEl.innerHTML =
      `<button type="button" class="screen-btn screen-btn--primary" data-action="retry">${retryLabel}</button>` +
      (canRewind ? '<button type="button" class="screen-btn" data-action="restart-mission">REINICIAR MISSÃO</button>' : '') +
      '<button type="button" class="screen-btn" data-action="menu">MENU PRINCIPAL</button>';
  }

  private showSegundaDiary(visible: boolean): void {
    if (!visible) this.stopSegundaDiary();
    this.segundaDiaryEl.hidden = !visible;
    const panel = this.segundaDiaryEl.parentElement!;
    panel.hidden = !visible;
    panel.parentElement?.classList.toggle('illustrated-card', visible);
    if (visible && this.diaryElapsedSec === null) {
      this.diaryRetry.hidden = false;
      this.segundaDiaryEl.src = resolvePublicUrl('/briefing/segunda/diary.svg') + '#summary';
    }
  }

  playSegundaDiary(): void {
    if (this.active !== 'debrief' || this.segundaDiaryEl.hidden || this.diaryElapsedSec !== null) return;
    this.diaryRetry.hidden = true;
    this.segundaDiaryEl.src = resolvePublicUrl('/briefing/segunda/diary.svg');
    this.diaryElapsedSec = 0;
    this.updateSegundaDiaryCaption();
    this.callbacks.onPlayBriefingAudio?.(
      resolvePublicUrl(SEGUNDA_DIARY.url),
      () => this.stopSegundaDiary(),
      () => {
        if (this.active === 'debrief' && this.diaryElapsedSec !== null) this.diaryRetry.hidden = false;
      },
      () => {},
    );
  }

  private updateSegundaDiaryCaption(): void {
    const caption = getTimedCaption(SEGUNDA_DIARY, this.diaryElapsedSec ?? SEGUNDA_DIARY.durationSec);
    if (this.segundaDiaryCaptionEl.textContent !== caption) this.segundaDiaryCaptionEl.textContent = caption;
  }

  private stopSegundaDiary(): void {
    if (this.diaryElapsedSec === null) return;
    this.diaryElapsedSec = null;
    this.diaryRetry.hidden = false;
    this.segundaDiaryEl.src = resolvePublicUrl('/briefing/segunda/diary.svg') + '#summary';
    this.updateSegundaDiaryCaption();
    this.callbacks.onStopBriefingAudio?.();
  }

  private updateDebrief(state: GameState, summary: DebriefSummary | null): void {
    this.showSegundaDiary(false);
    const chapterDef = getMissionDefById(this.chapter);
    if (chapterDef) this.debriefSubtitleEl.textContent = `${chapterDef.title} · ${chapterDef.subtitle}`;
    if (!summary) {
      this.debriefPilotEl.textContent = 'Seu voo';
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
    const showCampaignPoints = !this.replay && state.mission.campaignStarted && summary.campaignPoints !== undefined;
    const campaignSegment = showCampaignPoints
      ? summary.campaignPoints!.previous !== undefined
        ? ` · Campanha: ${summary.campaignPoints!.previous} → ${summary.campaignPoints!.current} pts`
        : ` · Campanha: ${summary.campaignPoints!.current} pts`
      : '';
    this.debriefPilotEl.textContent =
      `Seu voo${campaignSegment} · Pilotos restantes: ${remainingPilots}/${totalPilots}`;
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
    const pillarsTotal = summary.pillarsTotal ?? MISSION_RULES.victory.pillarsTotal;
    const bridgeValue = summary.bridgeDestroyed
      ? summary.pillarsDestroyed !== undefined
        ? `Destruída (${summary.pillarsDestroyed}/${pillarsTotal} pilares)`
        : 'Destruída'
      : 'Operacional';
    const rows: Array<{ label: string; value: string; tone: 'good' | 'bad' | 'neutral' }> = [
      {
        label: 'Ponte ferroviária',
        value: bridgeValue,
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
        tone: summary.locomotiveDestroyed ? 'good' : 'neutral',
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
    const showAdvance = this.chapter === 'piave' && !this.replay && Boolean(this.callbacks.onPiaveContinue);
    if (showAdvance && state.save.lastWriteOk === false) {
      this.debriefResultEl.textContent += ' Não foi possível salvar. Tente continuar novamente.';
    }
    this.debriefActionsEl.innerHTML =
      (showAdvance
        ? '<button type="button" class="screen-btn screen-btn--primary" data-action="piave-continue">CONTINUAR PARA A MISSÃO 2</button>'
        : '') +
      `<button type="button" class="screen-btn${showAdvance ? '' : ' screen-btn--primary'}" data-action="retry">VOAR NOVAMENTE</button>` +
      '<button type="button" class="screen-btn" data-action="menu">MENU PRINCIPAL</button>';
  }

  private updateGameOver(state: GameState, summary: DebriefSummary | null, lossCause?: SegundaLossCause): void {
    if (this.chapter === 'segunda') {
      const lastLoss = lossCause ? ` Última perda: ${SEGUNDA_LOSS_TEXT[lossCause]}` : '';
      this.gameoverTextEl.textContent = `Não há mais pilotos disponíveis na campanha.${lastLoss} Reorganize o esquadrão para tentar a missão de dezembro de novo.`;
      return;
    }
    const m = state.mission;
    const lost = m.deadPilots.length > 0 ? m.deadPilots.join(', ') : `${m.pilotsLostThisMission} pilotos`;
    const integrity = summary ? ` Última integridade do P-47: ${summary.integrityPct}%.` : '';
    const destination =
      this.chapter === 'prologue'
        ? 'ao Prólogo'
        : this.chapter === 'suffolk'
          ? 'ao treinamento em Suffolk'
          : 'ao Piave';
    this.gameoverTextEl.textContent =
      `Todos os pilotos do 1º GAvCa foram perdidos em combate.${integrity} Pilotos abatidos: ` +
      `${lost}. O esquadrão precisa ser reorganizado antes de voltar ${destination}.`;
  }
}
