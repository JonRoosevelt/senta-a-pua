import { CAST, type Speaker } from '../audio/characters.ts';

export interface BriefingKenBurnsPose {
  scale: number;
  translateXPct: number;
  translateYPct: number;
}

export interface BriefingKenBurns {
  from: BriefingKenBurnsPose;
  to: BriefingKenBurnsPose;
}

export interface BriefingCaption {
  startSec: number;
  endSec: number;
  text: string;
}

export interface BriefingSlide {
  speaker: Speaker | null;
  id: string;
  image: string;
  imageAlt?: string;
  audio: string;
  durationSec: number;
  clearCaptionOnEnd?: boolean;
  kenBurns: BriefingKenBurns;
  captions: BriefingCaption[];
  ttsText: string;
  stamp: string | null;
}

export const BRIEFING_SLIDE_IDS = [
  'slide_01_briefing_room',
  'slide_02_po_valley_fog',
  'slide_03_piave_bridge_train',
  'slide_04_senta_a_pua_scram',
] as const;

export type BriefingSlideId = (typeof BRIEFING_SLIDE_IDS)[number];

export const BRIEFING_SLIDES: ReadonlyArray<BriefingSlide> = [
  {
    id: 'slide_01_briefing_room',
    image: '/briefing/slide_01_briefing_room.webp',
    speaker: CAST.commander.name,
    audio: '/audio/briefing/slide_01.mp3',
    durationSec: 11.11,
    kenBurns: {
      from: { scale: 1.0, translateXPct: 0, translateYPct: 0 },
      to: { scale: 1.08, translateXPct: -2.5, translateYPct: 2 },
    },
    captions: [
      { startSec: 0.0, endSec: 2.74, text: 'Pilotos do Primeiro Grupo de Aviação de Caça.' },
      {
        startSec: 3.0,
        endSec: 8.38,
        text: 'A inteligência confirmou: os alemães movem homens e suprimentos pela ferrovia do Rio Piave.',
      },
      { startSec: 8.64, endSec: 11.11, text: 'Uma única ponte. E ela vai cair.' },
    ],
    ttsText:
      'Pilotos do Primeiro Grupo de Aviação de Caça. A inteligência confirmou: os alemães movem homens e suprimentos pela ferrovia do Rio Piave. Uma única ponte. E ela vai cair.',
    stamp: 'MISSÃO 1 · BATISMO DE FOGO — PONTE DO PIAVE · NOVEMBRO DE 1944',
  },
  {
    id: 'slide_02_po_valley_fog',
    image: '/briefing/slide_02_po_valley_fog.webp',
    speaker: CAST.commander.name,
    audio: '/audio/briefing/slide_02.mp3',
    durationSec: 9.88,
    kenBurns: {
      from: { scale: 1.04, translateXPct: 3, translateYPct: 0 },
      to: { scale: 1.04, translateXPct: -2, translateYPct: 0 },
    },
    captions: [
      {
        startSec: 0.0,
        endSec: 2.94,
        text: 'Voem baixo na neblina da manhã até o vale do Piave.',
      },
      {
        startSec: 3.12,
        endSec: 8.01,
        text: 'Inteligência incompleta: defesas e alvos de oportunidade só surgem no sobrevoo.',
      },
      { startSec: 8.23, endSec: 9.88, text: 'Olhos abertos.' },
    ],
    ttsText:
      'Voem baixo na neblina da manhã até o vale do Piave. Inteligência incompleta: defesas e alvos de oportunidade só surgem no sobrevoo. Olhos abertos.',
    stamp: null,
  },
  {
    id: 'slide_03_piave_bridge_train',
    image: '/opening/piave.webp',
    imageAlt: 'Vista aérea da ponte ferroviária sobre o Piave.',
    speaker: CAST.commander.name,
    audio: '/audio/briefing/slide_03.mp3',
    durationSec: 12.54,
    kenBurns: {
      from: { scale: 1.06, translateXPct: 0, translateYPct: 0 },
      to: { scale: 1.12, translateXPct: -2, translateYPct: 1.5 },
    },
    captions: [
      {
        startSec: 0.0,
        endSec: 2.5,
        text: 'O alvo é a ponte ferroviária sobre o Piave.',
      },
      {
        startSec: 2.68,
        endSec: 6.67,
        text: 'Dois pilares bem atingidos derrubam a estrutura. Bombas nos pilares.',
      },
      {
        startSec: 6.85,
        endSec: 10.39,
        text: 'Alvos no vale são secundários e opcionais conforme a munição.',
      },
      { startSec: 10.57, endSec: 12.54, text: 'A ponte é prioridade.' },
    ],
    ttsText:
      'O alvo é a ponte ferroviária sobre o Piave. Dois pilares bem atingidos derrubam a estrutura. Bombas nos pilares. Alvos no vale são secundários e opcionais conforme a munição. A ponte é prioridade.',
    stamp: null,
  },
  {
    id: 'slide_04_senta_a_pua_scram',
    image: '/opening/pisa.webp',
    imageAlt: 'Mecânicos preparam o caça no campo de Pisa.',
    speaker: CAST.commander.name,
    audio: '/audio/briefing/slide_04.mp3',
    durationSec: 10.38,
    kenBurns: {
      from: { scale: 1.12, translateXPct: 0, translateYPct: 0 },
      to: { scale: 1.02, translateXPct: 0, translateYPct: -1.5 },
    },
    captions: [
      {
        startSec: 0.0,
        endSec: 3.1,
        text: 'Três quedas custam um piloto. Vocês têm seis.',
      },
      { startSec: 3.34, endSec: 5.43, text: 'Munição é pouca: não desperdice.' },
      {
        startSec: 5.67,
        endSec: 8.5,
        text: 'Derrube a ponte, rompa contato, volte para casa.',
      },
      { startSec: 8.92, endSec: 10.38, text: 'Senta a Pua!' },
    ],
    ttsText:
      'Três quedas custam um piloto. Vocês têm seis. Munição é pouca: não desperdice. Derrube a ponte, rompa contato, volte para casa. Senta a Pua!',
    stamp: 'SENTA A PUA!',
  },
];

export const totalDurationSec: number = BRIEFING_SLIDES.reduce(
  (sum, slide) => sum + slide.durationSec,
  0,
);

export function getCaptionAtTime(slide: BriefingSlide, timeSec: number): string {
  if (slide.clearCaptionOnEnd && timeSec >= slide.durationSec) return '';
  const t = Math.max(0, timeSec);
  for (const cap of slide.captions) {
    if (t >= cap.startSec && t < cap.endSec) return cap.text;
  }
  const last = slide.captions[slide.captions.length - 1];
  if (last && t > last.endSec) return last.text;
  // During short inter-caption pauses keep the upcoming or previous caption readable.
  for (let i = slide.captions.length - 1; i >= 0; i -= 1) {
    if (t >= slide.captions[i]!.startSec) return slide.captions[i]!.text;
  }
  return slide.captions[0]?.text ?? '';
}

// ---------- Sprint 2: chapter-keyed briefings and the "A Vida Num Instante" flashback ----------

export type BriefingChapter = 'prologue' | 'suffolk' | 'piave' | 'segunda';

export interface CutsceneEmblemBadge {
  emblem: '/emblems/emblem_senta_a_pua.png' | '/emblems/emblem_fab_roundel.png' | '/emblems/emblem_exercito_brasileiro.png';
  flag?: '/emblems/flag_brazil_1944.png' | '/emblems/flag_usa_1944.png';
  secondFlag?: '/emblems/flag_usa_1944.png' | '/emblems/flag_brazil_1944.png';
  label: string;
}

export interface FlashbackSlide extends BriefingSlide {
  speaker: Speaker;
  chapterLabel: string;
  emblem: CutsceneEmblemBadge;
  titleCard: string | null;
}

export const EMBLEM_ASSETS = {
  sentaAPua: '/emblems/emblem_senta_a_pua.png',
  fabRoundel: '/emblems/emblem_fab_roundel.png',
  exercito: '/emblems/emblem_exercito_brasileiro.png',
  flagBrazil: '/emblems/flag_brazil_1944.png',
  flagUsa: '/emblems/flag_usa_1944.png',
} as const;

const CUTSCENE_TAIL_SEC = 0.5;

export function buildTimedCaptions(
  spoken: string,
  parts: ReadonlyArray<string>,
  durationSec: number,
  measuredStarts?: readonly number[],
): BriefingCaption[] {
  if (measuredStarts) {
    return parts.map((text, i) => ({
      startSec: measuredStarts[i]!,
      endSec: measuredStarts[i + 1] ?? durationSec,
      text,
    }));
  }

  const lower = spoken.toLocaleLowerCase('pt-BR');
  const total = Math.max(1, spoken.length);
  const starts: number[] = [];
  let cursor = 0;
  for (const part of parts) {
    const idx = lower.indexOf(part.toLocaleLowerCase('pt-BR'), cursor);
    const startChar = idx >= 0 ? idx : cursor;
    starts.push((startChar / total) * durationSec);
    cursor = Math.max(cursor, startChar + part.length);
  }
  const out: BriefingCaption[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const startSec = i === 0 ? 0 : Number(starts[i]!.toFixed(2));
    const nextStart = i + 1 < parts.length ? Number(starts[i + 1]!.toFixed(2)) : durationSec;
    const endSec = Number(Math.min(durationSec, nextStart).toFixed(2));
    out.push({ startSec, endSec: Math.max(endSec, startSec + 0.01), text: parts[i]! });
  }
  const last = out[out.length - 1]!;
  last.endSec = durationSec;
  return out;
}

const SUFFOLK_BRIEF_SPOKEN = [
  'Agosto de mil novecentos e quarenta e quatro, Suffolk County, Long Island. Bem-vindo ao campo de treinamento do Primeiro Grupo de Caça. Hoje você assume os comandos do Republic Pê quarenta e sete Thunderbolt.',
  'Após a decolagem, siga os quatro portões aéreos sobre a costa do Atlântico. Sinta o peso das asas, incline com suavidade e mantenha a velocidade estável.',
] as const;

const SUFFOLK_BRIEF_PARTS: ReadonlyArray<ReadonlyArray<string>> = [
  [
    'Agosto de mil novecentos e quarenta e quatro, Suffolk County, Long Island.',
    'Bem-vindo ao campo de treinamento do Primeiro Grupo de Caça.',
    'Hoje você assume os comandos do Republic Pê quarenta e sete Thunderbolt.',
  ],
  [
    'Após a decolagem, siga os quatro portões aéreos sobre a costa do Atlântico.',
    'Sinta o peso das asas, incline com suavidade e mantenha a velocidade estável.',
  ],
];

const SUFFOLK_BRIEF_DURATIONS = [12.958, 9.317] as const;
const stillPose = { scale: 1, translateXPct: 0, translateYPct: 0 };

export const SUZZARA_MAP = {
  image: '/briefing/suzzara/suzzara-map.svg',
  imageAlt: 'Dois canhões na entrada do pátio, três caminhões e um depósito no meio.',
  speaker: CAST.commander.name,
  stamp: null,
  kenBurns: { from: stillPose, to: stillPose },
};

export const SUZZARA_ORDERS = [
  'Primeiro, acerte os dois canhões.',
  'Depois, dois caminhões.',
  'Guarde as bombas pro depósito do meio.',
] as const;

export const PROLOGUE_BRIEFING_SLIDES: ReadonlyArray<BriefingSlide> = [
  {
    id: 'intro_01',
    image: '/briefing/suzzara/07-pisa.webp',
    imageAlt: 'Dois caças sobrevoam os campos à tarde.',
    speaker: CAST.ramos.name,
    audio: '/audio/suzzara/intro_01.mp3',
    durationSec: 2.42,
    kenBurns: { from: stillPose, to: stillPose },
    captions: [{ startSec: 0, endSec: 2.42, text: 'Sou Roberto Pessoa Ramos.' }],
    ttsText: 'Sou Roberto Pessoa Ramos.',
    stamp: '1º Grupo de Aviação de Caça · FAB · Itália',
  },
  {
    id: 'intro_05',
    image: '/briefing/suzzara/04-ruth.webp',
    imageAlt: 'Mão de Ramos sobre o diário, com a aliança à vista.',
    speaker: CAST.ramos.name,
    audio: '/audio/suzzara/intro_05-ruth.mp3',
    durationSec: 12.23,
    clearCaptionOnEnd: true,
    kenBurns: { from: stillPose, to: stillPose },
    captions: [
      { startSec: 0, endSec: 3.068, text: 'Soube que minha filha Ruth tinha nascido.' },
      { startSec: 3.068, endSec: 5.088, text: 'Eu nem estava escalado.' },
      { startSec: 5.088, endSec: 7.78, text: 'Na volta, me chamaram pra voar.' },
      { startSec: 7.78, endSec: 12.23, text: 'Naquele dia, eu tinha mais um motivo pra voltar.' },
    ],
    ttsText: 'Soube que minha filha Ruth tinha nascido. Eu nem estava escalado. Na volta, me chamaram pra voar. Naquele dia, eu tinha mais um motivo pra voltar.',
    stamp: 'Livorno · 4 de março de 1945',
  },
  {
    ...SUZZARA_MAP,
    id: 'prologue_brief_02',
    audio: '/audio/briefing/prologue_brief_02.mp3',
    durationSec: 9.103,
    captions: [
      { startSec: 0, endSec: 3.867, text: 'O reconhecimento localizou depósitos camuflados em Suzzara.' },
      { startSec: 3.867, endSec: 6.12, text: 'Neutralizem a antiaérea do perímetro' },
      { startSec: 6.12, endSec: 9.103, text: 'e os caminhões de apoio no pátio antes do mergulho.' },
    ],
    ttsText: 'O reconhecimento localizou depósitos camuflados em Suzzara. Neutralizem a antiaérea do perímetro e os caminhões de apoio no pátio antes do mergulho.',
  },
  {
    ...SUZZARA_MAP,
    id: 'prologue_brief_03',
    audio: '/audio/briefing/prologue_brief_03.mp3',
    durationSec: 4.8,
    captions: [
      { startSec: 0, endSec: 2.457, text: 'O depósito fica no hangar central.' },
      { startSec: 2.457, endSec: 3.703, text: 'Bombas no alvo!' },
      { startSec: 3.703, endSec: 4.8, text: 'Senta a Pua!' },
    ],
    ttsText: 'O depósito fica no hangar central. Bombas no alvo! Senta a Pua!',
  },
];

export const SUFFOLK_BRIEFING_SLIDES: ReadonlyArray<BriefingSlide> = [
  {
    id: 'suffolk_brief_01',
    image: '/briefing/suffolk/briefing.webp',
    imageAlt: 'O comandante aponta para a pista de giz. Um P-47 espera do lado de fora.',
    speaker: CAST.commander.name,
    audio: '/audio/briefing/suffolk_brief_01.mp3',
    durationSec: SUFFOLK_BRIEF_DURATIONS[0],
    kenBurns: { from: stillPose, to: stillPose },
    captions: buildTimedCaptions(
      SUFFOLK_BRIEF_SPOKEN[0], SUFFOLK_BRIEF_PARTS[0]!, SUFFOLK_BRIEF_DURATIONS[0], [0, 4.778, 8.238],
    ),
    ttsText: SUFFOLK_BRIEF_SPOKEN[0],
    stamp: null,
  },
  {
    id: 'suffolk_brief_02',
    image: '/opening/suffolk.webp',
    imageAlt: 'Um caça sobrevoa o litoral de Long Island.',
    speaker: CAST.commander.name,
    audio: '/audio/briefing/suffolk_brief_02.mp3',
    durationSec: SUFFOLK_BRIEF_DURATIONS[1],
    kenBurns: {
      from: { scale: 1.05, translateXPct: 2.5, translateYPct: 0 },
      to: { scale: 1.05, translateXPct: -2, translateYPct: 0 },
    },
    captions: buildTimedCaptions(SUFFOLK_BRIEF_SPOKEN[1], SUFFOLK_BRIEF_PARTS[1]!, SUFFOLK_BRIEF_DURATIONS[1], [0, 4.35]),
    ttsText: SUFFOLK_BRIEF_SPOKEN[1],
    stamp: null,
  },
  {
    id: 'suffolk_brief_03',
    image: '/briefing/suffolk/route.svg',
    imageAlt: 'Na ida, mantenha o mar à esquerda. O terceiro portão fica junto à praia. Vire para o interior no quarto. Depois da faixa de tiro e do círculo, atravesse o portão de saída. Você já estará na final. Pouse e pare na pista.',
    speaker: CAST.commander.name,
    audio: '/audio/briefing/suffolk_brief_03.mp3',
    durationSec: 7.968,
    kenBurns: { from: stillPose, to: stillPose },
    captions: [
      { startSec: 0, endSec: 2.865, text: 'Atinja os três painéis com rajadas curtas.' },
      { startSec: 2.865, endSec: 6.005, text: 'Solte a bomba no círculo e passe pelo último portão.' },
      { startSec: 6.005, endSec: 7.968, text: 'Depois, pouse e pare na pista.' },
    ],
    ttsText: 'Atinja os três painéis com rajadas curtas. Solte a bomba no círculo e passe pelo último portão. Depois, pouse e pare na pista.',
    stamp: null,
  },
];

export const SEGUNDA_MAP = {
  image: '/briefing/segunda/map.svg',
  imageAlt: 'Há trilhos dos dois lados do canal. Entre pelo sudeste. A casa da eclusa fica na margem oeste do canal. Procure canhões no vagão.',
};

export const SEGUNDA_BRIEFING_SLIDES: ReadonlyArray<BriefingSlide> = [
  {
    id: 'segunda-pisa',
    image: '/briefing/segunda/pisa.webp',
    imageAlt: 'Cinco ganchos vazios à esquerda da lâmpada. Na porta, a bandeira do Brasil e a flâmula da Esquadrilha Amarela.',
    speaker: CAST.ramos.name,
    audio: '/audio/segunda/ramos/02-pisa-memory-dry.mp3',
    durationSec: 12.7,
    kenBurns: { from: stillPose, to: stillPose },
    captions: [
      { startSec: 0, endSec: 2.884, text: 'Éramos cinco no mesmo quarto.' },
      { startSec: 2.884, endSec: 6.889, text: 'Não havia aquecimento,\ne a luz mal parava acesa.' },
      { startSec: 6.889, endSec: 12.7, text: 'Na porta, pendurei a bandeira do Brasil\ne a flâmula da Esquadrilha Amarela.' },
    ],
    ttsText: 'Éramos cinco no mesmo quarto. Não havia aquecimento, e a luz mal parava acesa. Na porta, pendurei a bandeira do Brasil e a flâmula da Esquadrilha Amarela.',
    stamp: 'PISA · 3 DE DEZEMBRO DE 1944 · PESSOA RAMOS',
  },
  {
    id: 'segunda-map',
    ...SEGUNDA_MAP,
    speaker: CAST.commander.name,
    audio: '/audio/briefing/segunda/03-rail-briefing-recon-dry.mp3',
    durationSec: 12.024,
    kenBurns: { from: stillPose, to: stillPose },
    captions: [
      { startSec: 0, endSec: 6, text: 'Faça o reconhecimento entre Ostiglia e Verona.\nHá trilhos dos dois lados do canal.' },
      { startSec: 6, endSec: 8.765, text: 'Confirme a carga militar antes de atirar.' },
      { startSec: 8.765, endSec: 12.024, text: 'Pare os trens militares que encontrar e volte a Pisa.' },
    ],
    ttsText: 'Faça o reconhecimento entre Ostiglia e Verona. Há trilhos dos dois lados do canal. Confirme a carga militar antes de atirar. Pare os trens militares que encontrar e volte a Pisa.',
    stamp: '10 DE DEZEMBRO DE 1944 · COMANDANTE',
  },
];

export const BRIEFING_SLIDES_BY_CHAPTER: Readonly<Record<BriefingChapter, ReadonlyArray<BriefingSlide>>> = {
  prologue: PROLOGUE_BRIEFING_SLIDES,
  suffolk: SUFFOLK_BRIEFING_SLIDES,
  piave: BRIEFING_SLIDES,
  segunda: SEGUNDA_BRIEFING_SLIDES,
};

export function getBriefingSlides(chapter: BriefingChapter): ReadonlyArray<BriefingSlide> {
  return BRIEFING_SLIDES_BY_CHAPTER[chapter] ?? BRIEFING_SLIDES;
}

export function briefingTotalDurationSec(chapter: BriefingChapter): number {
  return getBriefingSlides(chapter).reduce((sum, slide) => sum + slide.durationSec, 0);
}

export const SUZZARA_HORIZON = '/briefing/suzzara/05-horizon.webp';

const FLASHBACK_PARTS = [
  [
    'Ouvi um barulho de lata.', 'Achei que era o fim.', 'Saí do outro lado.', 'Ainda estava voando.',
    'O avião tremia. Ganhei altura pra saltar.', 'Consegui compensar o avião.', 'Foi difícil, mas voltei.',
    'Depois do pouso, contaram 53 furos e rasgos.',
  ],
  ['Nasci em João Pessoa.', 'Aos onze anos, fui pro Colégio Militar, no Rio.', 'Em 1941, casei com Maria Inah.'],
  [
    'Lembrei dos pátios da Escola Militar de Realengo, em 1937.',
    'Do orgulho do uniforme do Exército Brasileiro',
    'e dos primeiros voos na Escola Militar de Aviação.',
  ],
  ['Voei no Correio Aéreo Nacional.', 'Em Natal, pilotei o P-40.', 'Fiz 44 missões de patrulha no Atlântico Sul.'],
  [
    'Em agosto de 1944, deixei Natal', 'com Perdigão, Waldyr e Eustórgio.', 'Miami, Nova Iorque,',
    'e o trem rumo ao desconhecido,', 'atrás de uma máquina pesada que ainda precisava virar nossa.',
  ],
  ['Faltava avião.', 'Em Suffolk, só consegui voar uma hora no P-47.', 'Uma hora de voo.', 'E uma guerra inteira pela frente.'],
] as const;

const FLASHBACK_DURATIONS = [25.5, 10.8, 14.2, 10.7, 15.4, 11.55] as const;
const FLASHBACK_STEMS = [
  'flashback_01_blast',
  'flashback_02_roots_inah',
  'flashback_03_realengo',
  'flashback_04_fab_career',
  'flashback_05_northbound',
  'flashback_06_suffolk',
] as const;
const FLASHBACK_CAPTION_STARTS = [
  [0, 2.502, 4.451, 6.294, 8.415, 12.643, 15.611, 18.443],
  [0, 2.072, 6.066],
  [0, 6.228, 9.63],
  [0, 3.048, 6.04],
  [0, 3.472, 6.645, 8.7, 11.261],
  [0, 1.951, 6.25, 8.938],
] as const;

const FLASHBACK_META: ReadonlyArray<{
  chapterLabel: string;
  emblem: CutsceneEmblemBadge;
  stamp: string | null;
  titleCard: string | null;
  kenBurns: BriefingKenBurns;
}> = [
  {
    chapterLabel: 'A VIDA NUM INSTANTE · I',
    emblem: { emblem: EMBLEM_ASSETS.sentaAPua, label: 'SENTA A PUA!' },
    stamp: 'SUZZARA · 4 DE MARÇO DE 1945',
    titleCard: null,
    kenBurns: { from: { scale: 1.06, translateXPct: 1.5, translateYPct: 0 }, to: { scale: 1.12, translateXPct: -1.5, translateYPct: 1 } },
  },
  {
    chapterLabel: 'A VIDA NUM INSTANTE · II',
    emblem: { emblem: EMBLEM_ASSETS.fabRoundel, flag: EMBLEM_ASSETS.flagBrazil, label: 'JOÃO PESSOA' },
    stamp: 'JOÃO PESSOA · PARAÍBA',
    titleCard: null,
    kenBurns: { from: { scale: 1.02, translateXPct: -2, translateYPct: 0 }, to: { scale: 1.09, translateXPct: 2, translateYPct: 0.5 } },
  },
  {
    chapterLabel: 'A VIDA NUM INSTANTE · III',
    emblem: { emblem: EMBLEM_ASSETS.exercito, flag: EMBLEM_ASSETS.flagBrazil, label: 'ESCOLA MILITAR DE REALENGO · 1937' },
    stamp: 'Quatro anos antes · Realengo, 1937',
    titleCard: null,
    kenBurns: { from: { scale: 1.04, translateXPct: 0, translateYPct: -1 }, to: { scale: 1.11, translateXPct: -2, translateYPct: 1.5 } },
  },
  {
    chapterLabel: 'A VIDA NUM INSTANTE · IV',
    emblem: { emblem: EMBLEM_ASSETS.fabRoundel, flag: EMBLEM_ASSETS.flagBrazil, label: 'FORÇA AÉREA BRASILEIRA' },
    stamp: 'ATLÂNTICO SUL · 1941–1944',
    titleCard: null,
    kenBurns: { from: { scale: 1.03, translateXPct: 2, translateYPct: 0 }, to: { scale: 1.1, translateXPct: -1.5, translateYPct: -0.5 } },
  },
  {
    chapterLabel: 'A VIDA NUM INSTANTE · V',
    emblem: {
      emblem: EMBLEM_ASSETS.sentaAPua,
      flag: EMBLEM_ASSETS.flagBrazil,
      secondFlag: EMBLEM_ASSETS.flagUsa,
      label: 'NATAL → MIAMI → NOVA YORK · 1944',
    },
    stamp: null,
    titleCard: null,
    kenBurns: { from: { scale: 1.05, translateXPct: 0, translateYPct: 1 }, to: { scale: 1.11, translateXPct: 1.5, translateYPct: -1 } },
  },
  {
    chapterLabel: 'A VIDA NUM INSTANTE · VI',
    emblem: {
      emblem: EMBLEM_ASSETS.sentaAPua,
      flag: EMBLEM_ASSETS.flagBrazil,
      secondFlag: EMBLEM_ASSETS.flagUsa,
      label: 'SENTA A PUA!',
    },
    stamp: null,
    titleCard: 'Suffolk · Agosto de 1944',
    kenBurns: { from: { scale: 1.1, translateXPct: 0, translateYPct: 0 }, to: { scale: 1.02, translateXPct: 0, translateYPct: -1 } },
  },
];

export const FLASHBACK_SLIDES: ReadonlyArray<FlashbackSlide> = FLASHBACK_STEMS.map((stem, i) => {
  const meta = FLASHBACK_META[i]!;
  const durationSec = FLASHBACK_DURATIONS[i]!;
  const parts = FLASHBACK_PARTS[i]!;
  const ttsText = parts.join(' ');
  const recording = stem === 'flashback_06_suffolk' ? 'intro_02-suffolk' : `flashback_0${i + 1}`;
  return {
    id: stem,
    image: `/briefing/sprint2/${stem}.webp`,
    speaker: CAST.ramos.name,
    audio: `/audio/suzzara/${recording}.mp3`,
    durationSec,
    clearCaptionOnEnd: stem === 'flashback_06_suffolk',
    kenBurns: meta.kenBurns,
    captions: buildTimedCaptions(ttsText, parts, durationSec, FLASHBACK_CAPTION_STARTS[i]!),
    ttsText,
    stamp: meta.stamp,
    chapterLabel: meta.chapterLabel,
    emblem: meta.emblem,
    titleCard: meta.titleCard,
  };
});

export const FLASHBACK_TOTAL_DURATION_SEC: number = FLASHBACK_SLIDES.reduce(
  (sum, slide) => sum + slide.durationSec,
  0,
);

export { CUTSCENE_TAIL_SEC };
