import type { SpeechClock } from './radioQueue.ts';

export const MEMORY_LINES = {
  boarding: ['Em Maceió, o Peixoto embarcou no mesmo navio. Foi ali que começou nossa amizade.', 5.3],
  join: ['Peixoto: Ô, Ramos! Tá passeando?', 2.3],
  lead: ['Ramos: Eu? Tô esperando você!', 1.48],
  reply: ['Peixoto: Então vai, puxa a fila!', 1.9],
  laugh: ['Peixoto: Calma, rapaz! Eu tava brincando!', 3],
  joel: ['Joel: Ramos? Tá me ouvindo?', 2.8],
  italy: ['Ramos: Tô, Joel. Tô aqui.', 2.6],
} as const;

export type MemoryCue = keyof typeof MEMORY_LINES;
export type MemoryMasters = Readonly<Partial<Record<MemoryCue, {
  url: string;
  durationSec: number;
}>>>;

export const SEGUNDA_MEMORY_MASTERS = {
  boarding: { url: '/audio/memory/segunda/ramos-deck-narration-dry.mp3', durationSec: 5.295 },
  join: { url: '/audio/memory/segunda/d-peixoto-join-dry.mp3', durationSec: 103680 / 48000 },
  lead: { url: '/audio/memory/segunda/d-ramos-lead-dry.mp3', durationSec: 69167 / 48000 },
  reply: { url: '/audio/memory/segunda/d-peixoto-reply-dry.mp3', durationSec: 62400 / 48000 },
  laugh: { url: '/audio/memory/segunda/d-peixoto-laugh-dry.mp3', durationSec: 126248 / 48000 },
  joel: { url: '/audio/memory/segunda/joel-sp-return-radio.mp3', durationSec: 1.76 },
  italy: { url: '/audio/memory/segunda/ramos-italy-answer-radio.mp3', durationSec: 1.68 },
} as const satisfies Required<MemoryMasters>;

export const SEGUNDA_RADIO = {
  runway: {
    id: 'segunda_runway', speaker: 'Controle', text: 'Pista livre. Pode decolar.', durationSec: 2.472,
    audio: { url: '/audio/radio/segunda/controle-runway-nicola-radio.mp3' },
  },
  clearance: {
    id: 'segunda_clearance', speaker: 'Controle', text: 'Pode voltar à base.', durationSec: 2.088,
    audio: { url: '/audio/radio/segunda/controle-clearance-nicola-radio.mp3' },
  },
  final: {
    id: 'segunda_final', speaker: 'Controle', text: 'Pista à frente. Reduza a potência.', durationSec: 2.808,
    audio: { url: '/audio/radio/segunda/controle-final-nicola-radio.mp3' },
  },
  go_around: {
    id: 'segunda_go_around', speaker: 'Controle', text: 'Arremeta. Potência máxima.', durationSec: 2.4,
    audio: { url: '/audio/radio/segunda/controle-go-around-nicola-radio.mp3' },
  },
  joined: {
    id: 'segunda_joined', speaker: 'Joel', text: 'Ramos, tô na sua esquerda.', durationSec: 1.75,
    audio: { url: '/audio/radio/segunda/joel-sp-join-radio.mp3' },
  },
  search_hint: {
    id: 'segunda_search_hint', speaker: 'Joel',
    text: 'Contorne a ferrovia. Incline de leve ou passe mais baixo, a uns 60 m.', durationSec: 5.24,
    audio: { url: '/audio/radio/segunda/joel-sp-search-hint-radio.mp3' },
  },
  spot_opening: {
    id: 'segunda_spot_opening', speaker: 'Joel', text: 'Canhões no vagão. Pare a locomotiva.', durationSec: 2.285,
    audio: { url: '/audio/radio/segunda/joel-sp-spot-opening-radio.mp3' },
  },
  spot_west: {
    id: 'segunda_spot_west', speaker: 'Ismar', text: 'Outro trem militar. Tem um canhão atrás!', durationSec: 3.216,
    audio: { url: '/audio/radio/segunda/ismar-spot-west-cadu-radio.mp3' },
  },
  stop: {
    id: 'segunda_stop', speaker: 'Controle', text: 'Trem parado.', durationSec: 1.608,
    audio: { url: '/audio/radio/segunda/controle-stop-nicola-radio.mp3' },
    captionStartSec: 0.22,
  },
  break: {
    id: 'segunda_break', speaker: 'Joel', text: 'Vou conferir o outro lado do canal.', durationSec: 2.11,
    audio: { url: '/audio/radio/segunda/joel-sp-break-radio.mp3' },
  },
  crossing: {
    id: 'segunda_crossing', speaker: 'Ismar', text: 'Fogo no cruzamento!', durationSec: 1.9845,
    audio: { url: '/audio/radio/segunda/ismar-flak-radio.mp3' },
  },
  rejoined: {
    id: 'segunda_rejoined', speaker: 'Joel', text: 'Estamos juntos.', durationSec: 53768 / 48000,
    audio: { url: '/audio/radio/segunda/joel-sp-rejoined-radio.mp3' },
  },
} as const;

export type SegundaRadioKey = keyof typeof SEGUNDA_RADIO;
export type RadioClip = { url: string; offsetSec?: number; endSec?: number };
export type SegundaRadioCue = (typeof SEGUNDA_RADIO)[SegundaRadioKey] & SpeechClock & {
  key: SegundaRadioKey;
  remainingSec: number;
  captionStartSec?: number;
  captionOnly: boolean;
  audio?: RadioClip;
};

export const SEGUNDA_DIARY = {
  url: '/audio/briefing/segunda/05-ramos-diary-dry.mp3',
  durationSec: 8.63,
  captions: [
    { startSec: 0, endSec: 2.73, text: 'Na segunda passagem\ncontra a outra locomotiva,' },
    { startSec: 2.73, endSec: 4.67, text: 'fui atingido na asa direita.' },
    { startSec: 4.67, endSec: 6.06, text: 'Continuei atirando.' },
    { startSec: 6.06, endSec: 8.63, text: 'Só olhei pra asa quando comecei a subir.' },
  ],
} as const;

export function getTimedCaption(clip: typeof SEGUNDA_DIARY, timeSec: number): string {
  return clip.captions.find(({ startSec, endSec }) => timeSec >= startSec && timeSec < endSec)?.text ?? '';
}
