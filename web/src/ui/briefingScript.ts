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
        text: 'Os alemães movem homens e suprimentos pela ferrovia do Rio Piave.',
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
