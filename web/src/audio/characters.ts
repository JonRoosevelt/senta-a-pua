interface Character {
  name: string;
  voiceReference: `/audio/${string}.mp3`;
  portrait: `/${string}.webp` | null;
}

export const CAST = {
  ramos: { name: 'Ramos', voiceReference: '/audio/suzzara/intro_01.mp3', portrait: null },
  commander: { name: 'Comandante', voiceReference: '/audio/briefing/suffolk_brief_01.mp3', portrait: null },
  instructor: { name: 'Instrutor', voiceReference: '/audio/radio/suf_rings.mp3', portrait: null },
  tower: { name: 'Torre Suffolk', voiceReference: '/audio/radio/suf_final.mp3', portrait: null },
  leader: { name: 'Líder', voiceReference: '/audio/radio/pro_flak.mp3', portrait: null },
  control: { name: 'Controle', voiceReference: '/audio/radio/takeoff.mp3', portrait: null },
  wing2: { name: 'Ala 2', voiceReference: '/audio/radio/form_up.mp3', portrait: null },
  wing3: { name: 'Ala 3', voiceReference: '/audio/radio/first_hit.mp3', portrait: null },
  peixoto: { name: 'Peixoto', voiceReference: '/audio/memory/segunda/peixoto-seat.mp3', portrait: null },
  joel: { name: 'Joel', voiceReference: '/audio/radio/segunda/joel-sp-join-radio.mp3', portrait: null },
  ismar: { name: 'Ismar', voiceReference: '/audio/radio/segunda/ismar-spot-west-cadu-radio.mp3', portrait: null },
} as const satisfies Record<string, Character>;

export type CharacterId = keyof typeof CAST;
export type Speaker<Id extends CharacterId = CharacterId> = (typeof CAST)[Id]['name'];
