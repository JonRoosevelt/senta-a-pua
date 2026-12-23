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
  id: string;
  image: string;
  imageAlt?: string;
  audio: string;
  durationSec: number;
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
    image: '/briefing/slide_03_piave_bridge_train.webp',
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
    image: '/briefing/slide_04_senta_a_pua_scram.webp',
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
  const t = Math.max(0, timeSec);
  for (const cap of slide.captions) {
    if (t >= cap.startSec && t <= cap.endSec) return cap.text;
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

const PROLOGUE_BRIEF_SPOKEN = [
  'Quatro de março de mil novecentos e quarenta e cinco. Esquadrilha Amarela sobre a frente ao norte de Pádua. Mantenham formação fechada e altitude de ataque.',
  'O reconhecimento localizou depósitos camuflados em Suzzara. Neutralizem a antiaérea do perímetro e os caminhões de apoio no pátio antes do mergulho.',
  'O alvo principal é o grande hangar fortificado no centro do complexo. Bombas precisas no alvo, depois fuga rasa pelo vale a oeste. Senta a Pua!',
] as const;

const PROLOGUE_BRIEF_PARTS: ReadonlyArray<ReadonlyArray<string>> = [
  [
    'Quatro de março de mil novecentos e quarenta e cinco.',
    'Esquadrilha Amarela sobre a frente ao norte de Pádua.',
    'Mantenham formação fechada e altitude de ataque.',
  ],
  [
    'O reconhecimento localizou depósitos camuflados em Suzzara.',
    'Neutralizem a antiaérea do perímetro e os caminhões de apoio no pátio antes do mergulho.',
  ],
  [
    'O alvo principal é o grande hangar fortificado no centro do complexo.',
    'Bombas precisas no alvo, depois fuga rasa pelo vale a oeste.',
    'Senta a Pua!',
  ],
];

const SUFFOLK_BRIEF_SPOKEN = [
  'Agosto de mil novecentos e quarenta e quatro, Suffolk County, Long Island. Bem-vindo ao campo de treinamento do Primeiro Grupo de Caça. Hoje você assume os comandos do Republic Pê quarenta e sete Thunderbolt.',
  'Após a decolagem, siga os quatro portões aéreos sobre a costa do Atlântico. Sinta o peso das asas, incline com suavidade e mantenha a velocidade estável.',
  'Na faixa de tiro, use rajadas curtas das oito metralhadoras ponto cinquenta, depois faça um mergulho limpo sobre o alvo de bombardeio. Complete o circuito e embarque para a Itália.',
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
  [
    'Na faixa de tiro, use rajadas curtas das oito metralhadoras ponto cinquenta, depois faça um mergulho limpo sobre o alvo de bombardeio.',
    'Complete o circuito e embarque para a Itália.',
  ],
];

const PROLOGUE_BRIEF_DURATIONS = [9.061, 9.103, 8.719] as const;
const SUFFOLK_BRIEF_DURATIONS = [12.958, 9.317, 10.661] as const;

export const PROLOGUE_BRIEFING_SLIDES: ReadonlyArray<BriefingSlide> = [
  {
    id: 'prologue_brief_01',
    image: '/briefing/sprint2/prologue_brief_01.webp',
    audio: '/audio/briefing/prologue_brief_01.mp3',
    durationSec: PROLOGUE_BRIEF_DURATIONS[0],
    kenBurns: {
      from: { scale: 1.0, translateXPct: 0, translateYPct: 0 },
      to: { scale: 1.08, translateXPct: -2.5, translateYPct: 1.5 },
    },
    captions: buildTimedCaptions(PROLOGUE_BRIEF_SPOKEN[0], PROLOGUE_BRIEF_PARTS[0]!, PROLOGUE_BRIEF_DURATIONS[0]),
    ttsText: PROLOGUE_BRIEF_SPOKEN[0],
    stamp: 'PRÓLOGO · O DEPÓSITO DE SUZZARA — MARÇO DE 1945',
  },
  {
    id: 'prologue_brief_02',
    image: '/briefing/sprint2/prologue_brief_02.webp',
    audio: '/audio/briefing/prologue_brief_02.mp3',
    durationSec: PROLOGUE_BRIEF_DURATIONS[1],
    kenBurns: {
      from: { scale: 1.05, translateXPct: 2.5, translateYPct: 0 },
      to: { scale: 1.05, translateXPct: -2, translateYPct: 0 },
    },
    captions: buildTimedCaptions(PROLOGUE_BRIEF_SPOKEN[1], PROLOGUE_BRIEF_PARTS[1]!, PROLOGUE_BRIEF_DURATIONS[1]),
    ttsText: PROLOGUE_BRIEF_SPOKEN[1],
    stamp: null,
  },
  {
    id: 'prologue_brief_03',
    image: '/briefing/sprint2/prologue_brief_03.webp',
    audio: '/audio/briefing/prologue_brief_03.mp3',
    durationSec: PROLOGUE_BRIEF_DURATIONS[2],
    kenBurns: {
      from: { scale: 1.1, translateXPct: 0, translateYPct: 0 },
      to: { scale: 1.02, translateXPct: 0, translateYPct: -1.5 },
    },
    captions: buildTimedCaptions(PROLOGUE_BRIEF_SPOKEN[2], PROLOGUE_BRIEF_PARTS[2]!, PROLOGUE_BRIEF_DURATIONS[2]),
    ttsText: PROLOGUE_BRIEF_SPOKEN[2],
    stamp: 'SENTA A PUA!',
  },
];

export const SUFFOLK_BRIEFING_SLIDES: ReadonlyArray<BriefingSlide> = [
  {
    id: 'suffolk_brief_01',
    image: '/briefing/sprint2/suffolk_brief_01.webp',
    audio: '/audio/briefing/suffolk_brief_01.mp3',
    durationSec: SUFFOLK_BRIEF_DURATIONS[0],
    kenBurns: {
      from: { scale: 1.0, translateXPct: 0, translateYPct: 0 },
      to: { scale: 1.08, translateXPct: -2, translateYPct: 1.5 },
    },
    captions: buildTimedCaptions(
      SUFFOLK_BRIEF_SPOKEN[0], SUFFOLK_BRIEF_PARTS[0]!, SUFFOLK_BRIEF_DURATIONS[0], [0, 4.778, 8.238],
    ),
    ttsText: SUFFOLK_BRIEF_SPOKEN[0],
    stamp: 'TREINAMENTO · SUFFOLK FIELD — AGOSTO DE 1944',
  },
  {
    id: 'suffolk_brief_02',
    image: '/briefing/sprint2/suffolk_brief_02.webp',
    audio: '/audio/briefing/suffolk_brief_02.mp3',
    durationSec: SUFFOLK_BRIEF_DURATIONS[1],
    kenBurns: {
      from: { scale: 1.05, translateXPct: 2.5, translateYPct: 0 },
      to: { scale: 1.05, translateXPct: -2, translateYPct: 0 },
    },
    captions: buildTimedCaptions(SUFFOLK_BRIEF_SPOKEN[1], SUFFOLK_BRIEF_PARTS[1]!, SUFFOLK_BRIEF_DURATIONS[1]),
    ttsText: SUFFOLK_BRIEF_SPOKEN[1],
    stamp: null,
  },
  {
    id: 'suffolk_brief_03',
    image: '/briefing/sprint2/suffolk_brief_03.webp',
    audio: '/audio/briefing/suffolk_brief_03.mp3',
    durationSec: SUFFOLK_BRIEF_DURATIONS[2],
    kenBurns: {
      from: { scale: 1.1, translateXPct: 0, translateYPct: 0 },
      to: { scale: 1.02, translateXPct: 0, translateYPct: -1.5 },
    },
    captions: buildTimedCaptions(SUFFOLK_BRIEF_SPOKEN[2], SUFFOLK_BRIEF_PARTS[2]!, SUFFOLK_BRIEF_DURATIONS[2]),
    ttsText: SUFFOLK_BRIEF_SPOKEN[2],
    stamp: 'SENTA A PUA!',
  },
];

export const SEGUNDA_MAP = {
  image: '/briefing/segunda/map.svg',
  imageAlt: 'Setor entre Ostiglia e Verona. Há trilhos dos dois lados do canal.',
};

const stillPose = { scale: 1, translateXPct: 0, translateYPct: 0 };

export const SEGUNDA_BRIEFING_SLIDES: ReadonlyArray<BriefingSlide> = [
  {
    id: 'segunda-pisa',
    image: '/briefing/segunda/pisa.webp',
    imageAlt: 'Porta do quarto no Albergo Nettuno, com a bandeira do Brasil e a flâmula da Esquadrilha Amarela.',
    audio: '/audio/briefing/segunda/02-pisa-memory-dry.mp3',
    durationSec: 9.745,
    kenBurns: { from: stillPose, to: stillPose },
    captions: [
      { startSec: 0, endSec: 1.8, text: 'Éramos cinco no mesmo quarto.' },
      { startSec: 1.8, endSec: 5.24, text: 'Não havia aquecimento,\ne a luz mal parava acesa.' },
      { startSec: 5.24, endSec: 9.745, text: 'Na porta, pendurei a bandeira do Brasil\ne a flâmula da Esquadrilha Amarela.' },
    ],
    ttsText: 'Éramos cinco no mesmo quarto. Não havia aquecimento, e a luz mal parava acesa. Na porta, pendurei a bandeira do Brasil e a flâmula da Esquadrilha Amarela.',
    stamp: 'PISA · 3 DE DEZEMBRO DE 1944 · PESSOA RAMOS',
  },
  {
    id: 'segunda-map',
    ...SEGUNDA_MAP,
    audio: '/audio/briefing/segunda/03-rail-briefing-recon-dry.mp3',
    durationSec: 12.5,
    kenBurns: { from: stillPose, to: stillPose },
    captions: [
      { startSec: 0, endSec: 6, text: 'Faça o reconhecimento entre Ostiglia e Verona.\nHá trilhos dos dois lados do canal.' },
      { startSec: 6, endSec: 12.5, text: 'Interrompa o transporte militar inimigo e volte a Pisa.' },
    ],
    ttsText: 'Faça o reconhecimento entre Ostiglia e Verona. Há trilhos dos dois lados do canal. Interrompa o transporte militar inimigo e volte a Pisa.',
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

const FLASHBACK_SPOKEN = [
  'O clarão tomou o vale inteiro. A explosão sacudiu o avião, e fumaça com óleo cegou o canopy. Naquele segundo sem horizonte, pensei ter chegado minha hora, e minha vida inteira passou diante dos olhos.',
  'Voltei a João Pessoa, onde nasci. Ao Colégio Militar no Rio, e ao doze de janeiro de quarenta e um, quando Maria Iná tornou-se minha companheira de vida, a lembrança que atravessava o oceano em cada carta.',
  'Lembrei dos pátios da Escola Militar do Realengo, em trinta e sete. Do orgulho do uniforme do Exército Brasileiro e dos primeiros voos na Escola Militar de Aviação.',
  'Vieram a jovem Força Aérea Brasileira, o Correio Aéreo Nacional, os caças Pê quarenta em Natal e quarenta e quatro patrulhas sobre o Atlântico Sul, até o chamado para o Primeiro Grupo de Caça. Senta a Pua!',
  'Em agosto de quarenta e quatro, deixei Natal com Perdigão, Valdir e Eustórgio. Miami, Nova Iorque, e o trem rumo ao desconhecido, atrás de uma máquina pesada que ainda precisava virar nossa.',
  'Suffolk County, Long Island. Bandeiras do Brasil e dos Estados Unidos lado a lado. Poucos aviões, uma hora preciosa no Thunderbolt, era ali que tudo começava.',
] as const;

const FLASHBACK_PARTS: ReadonlyArray<ReadonlyArray<string>> = [
  [
    'O clarão tomou o vale inteiro.',
    'A explosão sacudiu o avião, e fumaça com óleo cegou o canopy.',
    'Naquele segundo sem horizonte, pensei ter chegado minha hora, e minha vida inteira passou diante dos olhos.',
  ],
  [
    'Voltei a João Pessoa, onde nasci.',
    'Ao Colégio Militar no Rio, e ao doze de janeiro de quarenta e um, quando Maria Iná tornou-se minha companheira de vida,',
    'a lembrança que atravessava o oceano em cada carta.',
  ],
  [
    'Lembrei dos pátios da Escola Militar do Realengo, em trinta e sete.',
    'Do orgulho do uniforme do Exército Brasileiro e dos primeiros voos na Escola Militar de Aviação.',
  ],
  [
    'Vieram a jovem Força Aérea Brasileira, o Correio Aéreo Nacional, os caças Pê quarenta em Natal e quarenta e quatro patrulhas sobre o Atlântico Sul,',
    'até o chamado para o Primeiro Grupo de Caça.',
    'Senta a Pua!',
  ],
  [
    'Em agosto de quarenta e quatro, deixei Natal com Perdigão, Valdir e Eustórgio.',
    'Miami, Nova Iorque, e o trem rumo ao desconhecido, atrás de uma máquina pesada que ainda precisava virar nossa.',
  ],
  [
    'Suffolk County, Long Island.',
    'Bandeiras do Brasil e dos Estados Unidos lado a lado.',
    'Poucos aviões, uma hora preciosa no Thunderbolt, era ali que tudo começava.',
  ],
];

const FLASHBACK_DURATIONS = [13.05, 13.071, 10.981, 13.178, 12.367, 11.352] as const;
const FLASHBACK_STEMS = [
  'flashback_01_blast',
  'flashback_02_roots_inah',
  'flashback_03_realengo',
  'flashback_04_fab_career',
  'flashback_05_northbound',
  'flashback_06_suffolk',
] as const;
const FLASHBACK_CAPTION_STARTS: Partial<Record<(typeof FLASHBACK_STEMS)[number], readonly number[]>> = {
  flashback_05_northbound: [0, 5.055],
  flashback_06_suffolk: [0, 2.547, 5.907],
};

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
    emblem: { emblem: EMBLEM_ASSETS.fabRoundel, flag: EMBLEM_ASSETS.flagBrazil, label: 'JOÃO PESSOA · MARIA INAH' },
    stamp: 'JOÃO PESSOA · PARAÍBA',
    titleCard: null,
    kenBurns: { from: { scale: 1.02, translateXPct: -2, translateYPct: 0 }, to: { scale: 1.09, translateXPct: 2, translateYPct: 0.5 } },
  },
  {
    chapterLabel: 'A VIDA NUM INSTANTE · III',
    emblem: { emblem: EMBLEM_ASSETS.exercito, flag: EMBLEM_ASSETS.flagBrazil, label: 'ESCOLA MILITAR DO REALENGO · 1937' },
    stamp: 'REALENGO · 1937',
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
    titleCard: 'SUFFOLK COUNTY ARMY AIR FIELD · 1944',
    kenBurns: { from: { scale: 1.1, translateXPct: 0, translateYPct: 0 }, to: { scale: 1.02, translateXPct: 0, translateYPct: -1 } },
  },
];

export const FLASHBACK_SLIDES: ReadonlyArray<FlashbackSlide> = FLASHBACK_STEMS.map((stem, i) => {
  const meta = FLASHBACK_META[i]!;
  const durationSec = FLASHBACK_DURATIONS[i]!;
  return {
    id: stem,
    image: `/briefing/sprint2/${stem}.webp`,
    audio: `/audio/flashback/flashback_${String(i + 1).padStart(2, '0')}.mp3`,
    durationSec,
    kenBurns: meta.kenBurns,
    captions: buildTimedCaptions(
      FLASHBACK_SPOKEN[i]!, FLASHBACK_PARTS[i]!, durationSec, FLASHBACK_CAPTION_STARTS[stem],
    ),
    ttsText: FLASHBACK_SPOKEN[i]!,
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
