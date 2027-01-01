import { existsSync } from 'node:fs';
import { expect, it } from 'vitest';
import { CAST } from '../src/audio/characters.ts';
import { MEMORY_LINES, SEGUNDA_DIARY, SEGUNDA_RADIO } from '../src/audio/segundaAudio.ts';
import { RADIO_LINES } from '../src/mission/missionFlow.ts';
import { PROLOGUE_RADIO_LINES } from '../src/mission/prologueConfig.ts';
import { SUFFOLK_RADIO_LINES } from '../src/mission/suffolkConfig.ts';
import { FLASHBACK_SLIDES, SUFFOLK_REFLECTION, getBriefingSlides } from '../src/ui/briefingScript.ts';

it('keeps one local voice reference per speaker across all four chapters', () => {
  expect(CAST.ramos.voiceReference).toBe('/audio/suzzara/intro_01.mp3');
  const cast = Object.values(CAST);
  expect(new Set(cast.map(c => c.name)).size).toBe(cast.length);
  for (const { voiceReference, portrait } of cast) {
    for (const path of [voiceReference, portrait]) {
      if (path) expect(existsSync(`public${path}`), path).toBe(true);
    }
  }
  const radio = [
    ...Object.values(PROLOGUE_RADIO_LINES), ...Object.values(SUFFOLK_RADIO_LINES),
    ...Object.values(RADIO_LINES), ...Object.values(SEGUNDA_RADIO),
  ];
  const speakers = radio.map(line => line.speaker);
  expect(new Set(speakers)).toEqual(new Set([
    'Líder', 'Ala 2', 'Ala 3', 'Controle', 'Instrutor', 'Torre Suffolk', 'Joel', 'Ismar',
  ]));
  expect(PROLOGUE_RADIO_LINES.pro_hit_blind.speaker).toBe(CAST.leader.name);
  expect(SUFFOLK_RADIO_LINES.suf_takeoff.speaker).toBe(CAST.tower.name);
  expect(SUFFOLK_RADIO_LINES.suf_rings.speaker).toBe(CAST.instructor.name);
  expect(SUFFOLK_RADIO_LINES.suf_final.speaker).toBe(CAST.tower.name);
});

it('keeps Ramos, commander briefings and cadet dialogue distinct', () => {
  const ramos = CAST.ramos.name;
  const commander = CAST.commander.name;
  const prologue = getBriefingSlides('prologue');
  expect(prologue.slice(0, 2).map(s => s.speaker)).toEqual([ramos, ramos]);
  for (const order of prologue.slice(2)) expect(order.speaker).toBe(commander);
  expect([...FLASHBACK_SLIDES, SUFFOLK_REFLECTION].map(s => s.speaker)).toEqual(Array(7).fill(ramos));
  expect(getBriefingSlides('suffolk').map(s => s.speaker)).toEqual(Array(3).fill(commander));
  expect(getBriefingSlides('piave').map(s => s.speaker)).toEqual(Array(4).fill(commander));
  expect(getBriefingSlides('segunda').map(s => s.speaker)).toEqual([ramos, commander]);
  expect(SEGUNDA_DIARY.speaker).toBe(ramos);
  expect(Object.entries(MEMORY_LINES).filter(([, [text]]) => text.startsWith(`${ramos}:`)).map(([id]) => id))
    .toEqual(['wing', 'boarding', 'friendship', 'lead', 'italy']);
  expect(MEMORY_LINES.join[0]).toMatch(/^Peixoto:/);
  expect(MEMORY_LINES.reply[0]).toMatch(/^Peixoto:/);
  expect(MEMORY_LINES.joel[0]).toMatch(/^Joel:/);
});
