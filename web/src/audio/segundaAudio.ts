import { CAST } from './characters.ts';
import type { SpeechClock } from './radioQueue.ts';

const leftCall = {
  text: 'Ramos, tô na sua esquerda.', durationSec: 1.75, url: '/audio/radio/segunda/joel-sp-join-radio.mp3',
} as const;

export const MEMORY_LINES = {
  wing: [`${CAST.ramos.name}: Quando o Joel baixou a asa, por um instante eu tava voando com o Peixoto de novo.`, 6.3],
  field: [`${CAST.ramos.name}: Parece que foi ontem. Nós dois, lá no Campo dos Afonsos.`, 5.1],
  boarding: [`${CAST.ramos.name}: Eu tinha onze anos. Ia pro Colégio Militar, no Rio. Em Maceió, o Peixoto embarcou.`, 8.1],
  friendship: [`${CAST.ramos.name}: Nossa amizade começou ali.`, 2.8],
  join: [`${CAST.peixoto.name}: Ô, Ramos! Guardou meu lugar?`, 2.22],
  lead: [`${CAST.ramos.name}: Do meu lado. Onde é que você acha?`, 3.2],
  reply: [`${CAST.peixoto.name}: Então puxa a curva. Eu vou contigo.`, 2.24],
  joel: [`${CAST.joel.name}: ${leftCall.text}`, leftCall.durationSec],
  italy: [`${CAST.ramos.name}: Tô te vendo, Joel.`, 2.21],
} as const;

export type MemoryCue = keyof typeof MEMORY_LINES;
export type MemoryMasters = Readonly<Partial<Record<MemoryCue, {
  url: string;
  durationSec: number;
}>>>;

export const SEGUNDA_MEMORY_MASTERS = {
  wing: { url: '/audio/segunda/ramos/ramos-wing.mp3', durationSec: MEMORY_LINES.wing[1] },
  field: { url: '/audio/segunda/ramos/ramos-field.mp3', durationSec: MEMORY_LINES.field[1] },
  boarding: { url: '/audio/segunda/ramos/ramos-boarding.mp3', durationSec: MEMORY_LINES.boarding[1] },
  friendship: { url: '/audio/segunda/ramos/ramos-friendship.mp3', durationSec: MEMORY_LINES.friendship[1] },
  join: { url: '/audio/memory/segunda/peixoto-seat.mp3', durationSec: MEMORY_LINES.join[1] },
  lead: { url: '/audio/segunda/ramos/ramos-side.mp3', durationSec: MEMORY_LINES.lead[1] },
  reply: { url: '/audio/memory/segunda/peixoto-turn.mp3', durationSec: MEMORY_LINES.reply[1] },
  joel: { url: leftCall.url, durationSec: leftCall.durationSec },
  italy: { url: '/audio/segunda/ramos/ramos-return-radio.mp3', durationSec: MEMORY_LINES.italy[1] },
} as const satisfies Required<MemoryMasters>;

export const SEGUNDA_RADIO = {
  runway: {
    id: 'segunda_runway', speaker: CAST.control.name, text: 'Pista livre. Pode decolar.', durationSec: 2.472,
    audio: { url: '/audio/radio/segunda/controle-runway-nicola-radio.mp3' },
  },
  clearance: {
    id: 'segunda_clearance', speaker: CAST.control.name, text: 'Pode voltar à base.', durationSec: 2.088,
    audio: { url: '/audio/radio/segunda/controle-clearance-nicola-radio.mp3' },
  },
  final: {
    id: 'segunda_final', speaker: CAST.control.name, text: 'Pista à frente. Reduza a potência.', durationSec: 2.808,
    audio: { url: '/audio/radio/segunda/controle-final-nicola-radio.mp3' },
  },
  go_around: {
    id: 'segunda_go_around', speaker: CAST.control.name, text: 'Arremeta. Potência máxima.', durationSec: 2.4,
    audio: { url: '/audio/radio/segunda/controle-go-around-nicola-radio.mp3' },
  },
  joined: {
    id: 'segunda_joined', speaker: CAST.joel.name, text: leftCall.text, durationSec: leftCall.durationSec,
    audio: { url: leftCall.url },
  },
  search_hint: {
    id: 'segunda_search_hint', speaker: CAST.joel.name,
    text: 'Contorne a ferrovia. Incline de leve ou passe mais baixo, a uns 60 m.', durationSec: 5.24,
    audio: { url: '/audio/radio/segunda/joel-sp-search-hint-radio.mp3' },
  },
  spot_opening: {
    id: 'segunda_spot_opening', speaker: CAST.joel.name, text: 'Canhões no vagão. Pare a locomotiva.', durationSec: 2.285,
    audio: { url: '/audio/radio/segunda/joel-sp-spot-opening-radio.mp3' },
  },
  spot_west: {
    id: 'segunda_spot_west', speaker: CAST.ismar.name, text: 'Outro trem militar. Tem um canhão atrás!', durationSec: 3.216,
    audio: { url: '/audio/radio/segunda/ismar-spot-west-cadu-radio.mp3' },
  },
  hit: {
    id: 'segunda_hit', speaker: CAST.control.name, text: 'Locomotiva atingida. Cesse fogo.', durationSec: 2.856,
    audio: { url: '/audio/radio/segunda/controle-hit.mp3' },
  },
  stop: {
    id: 'segunda_stop', speaker: CAST.control.name, text: 'Trem parado. Cruze o canal a oeste.', durationSec: 2.856,
    audio: { url: '/audio/radio/segunda/controle-stop-west.mp3' },
  },
  stop_east: {
    id: 'segunda_stop_east', speaker: CAST.control.name, text: 'Os dois pararam. Saia a leste.', durationSec: 2.616,
    audio: { url: '/audio/radio/segunda/controle-stop-east.mp3' },
  },
  break: {
    id: 'segunda_break', speaker: CAST.joel.name, text: 'Eu cubro a travessia. Confira a linha a oeste.', durationSec: 2.66,
    audio: { url: '/audio/radio/segunda/joel-cross-radio.mp3' },
  },
  east: {
    id: 'segunda_east', speaker: CAST.control.name, text: 'Cesse fogo! Saia a leste!', durationSec: 2.328,
    audio: { url: '/audio/radio/segunda/controle-east-radio.mp3' },
  },
  aligned: {
    id: 'segunda_aligned', speaker: CAST.control.name, text: 'Alinhado. Mantenha a aproximação.', durationSec: 2.616,
    audio: { url: '/audio/radio/segunda/controle-aligned-radio.mp3' },
  },
  crossing: {
    id: 'segunda_crossing', speaker: CAST.ismar.name, text: 'Fogo no cruzamento!', durationSec: 1.9845,
    audio: { url: '/audio/radio/segunda/ismar-flak-radio.mp3' },
  },
  rejoined: {
    id: 'segunda_rejoined', speaker: CAST.joel.name, text: 'Estamos juntos.', durationSec: 53768 / 48000,
    audio: { url: '/audio/radio/segunda/joel-sp-rejoined-radio.mp3' },
  },
} as const;

export type SegundaRadioKey = keyof typeof SEGUNDA_RADIO;
export type RadioClip = { url: string; offsetSec?: number; endSec?: number };
export type SegundaRadioCue = (typeof SEGUNDA_RADIO)[SegundaRadioKey] & SpeechClock & {
  key: SegundaRadioKey;
  remainingSec: number;
  captionOnly: boolean;
  audio?: RadioClip;
};

export const SEGUNDA_DIARY = {
  speaker: CAST.ramos.name,
  url: '/audio/segunda/ramos/05-ramos-diary-dry.mp3',
  durationSec: 10.85,
  captions: [
    { startSec: 0, endSec: 3.663, text: 'Na segunda passagem\ncontra a outra locomotiva,' },
    { startSec: 3.663, endSec: 6.058, text: 'fui atingido na asa direita.' },
    { startSec: 6.058, endSec: 8.04, text: 'Continuei atirando.' },
    { startSec: 8.04, endSec: 10.85, text: 'Só olhei pra asa quando comecei a subir.' },
  ],
} as const;

export function getTimedCaption(clip: typeof SEGUNDA_DIARY, timeSec: number): string {
  return clip.captions.find(({ startSec, endSec }) => timeSec >= startSec && timeSec < endSec)?.text ?? '';
}
