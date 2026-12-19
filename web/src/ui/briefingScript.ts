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
    durationSec: 15.38,
    kenBurns: {
      from: { scale: 1.0, translateXPct: 0, translateYPct: 0 },
      to: { scale: 1.08, translateXPct: -2.5, translateYPct: 2 },
    },
    captions: [
      { startSec: 0.0, endSec: 6.1, text: 'Pilotos do Primeiro Grupo de Aviação de Caça.' },
      {
        startSec: 6.3,
        endSec: 11.4,
        text: 'Os alemães movem homens e suprimentos pela ferrovia do Rio Piave.',
      },
      { startSec: 11.6, endSec: 15.38, text: 'Uma única ponte. E ela vai cair.' },
    ],
    ttsText:
      'Pilotos do Primeiro Grupo de Aviação de Caça. A inteligência confirmou: os alemães movem homens e suprimentos pela ferrovia do Rio Piave. Uma única ponte. E ela vai cair.',
    stamp: 'MISSÃO 1 · BATISMO DE FOGO — PONTE DO PIAVE · NOVEMBRO DE 1944',
  },
  {
    id: 'slide_02_po_valley_fog',
    image: '/briefing/slide_02_po_valley_fog.webp',
    audio: '/audio/briefing/slide_02.mp3',
    durationSec: 13.72,
    kenBurns: {
      from: { scale: 1.04, translateXPct: 3, translateYPct: 0 },
      to: { scale: 1.04, translateXPct: -2, translateYPct: 0 },
    },
    captions: [
      {
        startSec: 0.0,
        endSec: 5.75,
        text: 'Vocês vão voar baixo, dentro da neblina da manhã, até o Vale do Pó.',
      },
      {
        startSec: 5.95,
        endSec: 11.2,
        text: 'Baterias antiaéreas e caças inimigos esperam por vocês.',
      },
      { startSec: 11.4, endSec: 13.72, text: 'Olhos abertos.' },
    ],
    ttsText:
      'Vocês vão voar baixo, dentro da neblina da manhã, até o Vale do Pó. Lá embaixo, baterias antiaéreas e caças inimigos esperam por vocês. Olhos abertos.',
    stamp: null,
  },
  {
    id: 'slide_03_piave_bridge_train',
    image: '/briefing/slide_03_piave_bridge_train.webp',
    audio: '/audio/briefing/slide_03.mp3',
    durationSec: 15.0,
    kenBurns: {
      from: { scale: 1.06, translateXPct: 0, translateYPct: 0 },
      to: { scale: 1.12, translateXPct: -2, translateYPct: 1.5 },
    },
    captions: [
      {
        startSec: 0.0,
        endSec: 4.65,
        text: 'O trem de suprimentos já cruza a ponte.',
      },
      {
        startSec: 4.85,
        endSec: 10.35,
        text: 'Dois pilares bem atingidos derrubam a estrutura inteira.',
      },
      {
        startSec: 10.55,
        endSec: 15.0,
        text: 'Bombas nos pilares. Metralhadoras no trem, nas baterias e nos caças.',
      },
    ],
    ttsText:
      'O trem de suprimentos já cruza a ponte. Dois pilares bem atingidos derrubam a estrutura inteira. Bombas nos pilares. Metralhadoras no trem, nas baterias e nos caças.',
    stamp: null,
  },
  {
    id: 'slide_04_senta_a_pua_scram',
    image: '/briefing/slide_04_senta_a_pua_scram.webp',
    audio: '/audio/briefing/slide_04.mp3',
    durationSec: 15.76,
    kenBurns: {
      from: { scale: 1.12, translateXPct: 0, translateYPct: 0 },
      to: { scale: 1.02, translateXPct: 0, translateYPct: -1.5 },
    },
    captions: [
      {
        startSec: 0.0,
        endSec: 3.9,
        text: 'Três quedas custam um piloto. Vocês têm seis.',
      },
      { startSec: 4.1, endSec: 8.1, text: 'Munição é pouca: não desperdice.' },
      {
        startSec: 8.3,
        endSec: 12.6,
        text: 'Derrube a ponte, rompa contato, volte para casa.',
      },
      { startSec: 12.8, endSec: 15.76, text: 'Senta a Pua!' },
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
