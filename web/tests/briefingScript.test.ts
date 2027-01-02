import { createHash } from 'node:crypto';
import { ramosCues } from '../src/ui/ramosFilm.ts';
import { describe, expect, it } from 'vitest';
import {
  BRIEFING_SLIDE_IDS,
  BRIEFING_SLIDES,
  CUTSCENE_TAIL_SEC,
  FLASHBACK_SLIDES,
  PROLOGUE_BRIEFING_SLIDES,
  SUFFOLK_BRIEFING_SLIDES,
  SUFFOLK_REFLECTION,
  getCaptionAtTime,
  totalDurationSec,
} from '../src/ui/briefingScript.ts';

it.each([
  {
    slide: SUFFOLK_BRIEFING_SLIDES[0]!,
    boundaries: [0, 4.768141],
    audioBytes: 96_698,
  },
  { slide: PROLOGUE_BRIEFING_SLIDES[0]!, boundaries: [0, 2.42], audioBytes: 59_373 },
  { slide: PROLOGUE_BRIEFING_SLIDES[1]!, boundaries: [0, 4.229, 6.8], audioBytes: 96_813 },
  {
    slide: FLASHBACK_SLIDES[0]!,
    boundaries: [0, 2.502, 4.451, 6.294, 8.415, 10.136, 12.643, 15.611, 18.16],
    audioBytes: 297_621,
  },
  { slide: PROLOGUE_BRIEFING_SLIDES[2]!, boundaries: [0, 3.867, 6.12, 9.103], audioBytes: 110_072 },
  { slide: PROLOGUE_BRIEFING_SLIDES[3]!, boundaries: [0, 2.457, 3.703, 4.8], audioBytes: 58_509 },
  { slide: FLASHBACK_SLIDES[1]!, boundaries: [0, 2.072, 5.9], audioBytes: 95_037 },
  { slide: FLASHBACK_SLIDES[2]!, boundaries: [0, 2.688, 5.79], audioBytes: 97_101 },
  { slide: FLASHBACK_SLIDES[3]!, boundaries: [0, 4.9], audioBytes: 76_677 },
  { slide: FLASHBACK_SLIDES[4]!, boundaries: [0, 3.048, 6.04, 10.7], audioBytes: 166_941 },
  { slide: FLASHBACK_SLIDES[5]!, boundaries: [0, 5.505, 8.48], audioBytes: 137_421 },
  { slide: SUFFOLK_REFLECTION, boundaries: [0, 1.951, 6.25, 8.938, 11.55], audioBytes: 278_829 },
])('uses the approved narration and caption windows for $slide.id', async ({ slide, boundaries, audioBytes }) => {
  const fsSpec = 'node:fs';
  const fs = (await import(/* @vite-ignore */ fsSpec)) as NodeFsSubset;
  expect(fs.statSync(new URL(`../public${slide.audio}`, import.meta.url)).size).toBe(audioBytes);
  expect(slide.durationSec).toBe(boundaries.at(-1));
  expect(slide.captions.map(({ startSec, endSec }) => [startSec, endSec])).toEqual(
    boundaries.slice(0, -1).map((start, i) => [start, boundaries[i + 1]]),
  );
  const caption = slide.captions.map(({ text }) => text).join(' ');
  if (slide === SUFFOLK_BRIEFING_SLIDES[0]) {
    expect(caption).toBe('Hoje você assume os comandos do Republic P-47 Thunderbolt.');
    expect(slide.ttsText).toBe(caption.replace('P-47', 'Pê quarenta e sete'));
  } else expect(caption).toBe(slide.ttsText);
  for (const [i, start] of boundaries.slice(1, -1).entries()) {
    expect(getCaptionAtTime(slide, start - 0.001)).toBe(slide.captions[i]!.text);
    expect(getCaptionAtTime(slide, start + 0.001)).toBe(slide.captions[i + 1]!.text);
  }
  expect(CUTSCENE_TAIL_SEC).toBe(0.5);
  const closing = slide === PROLOGUE_BRIEFING_SLIDES[1] || !PROLOGUE_BRIEFING_SLIDES.includes(slide);
  expect(getCaptionAtTime(slide, slide.durationSec)).toBe(closing ? '' : slide.captions.at(-1)!.text);
});

it('uses the archived commander recordings over a still map', () => {
  const orders = PROLOGUE_BRIEFING_SLIDES.slice(2);
  expect(orders).toHaveLength(2);
  for (const slide of orders) {
    expect(slide.audio).toBe('/audio/briefing/' + slide.id + '.mp3');
    expect(slide.kenBurns.from).toEqual(slide.kenBurns.to);
  }
});

interface NodeFsSubset {
  existsSync(path: URL): boolean;
  statSync(path: URL): { size: number };
}

describe('Briefing cutscene script (Wave 8 spoiler-free re-cut / pm_santa audio)', () => {
  it('has the four ordered slides matching decoded durations', () => {
    expect(BRIEFING_SLIDES).toHaveLength(4);
    expect(BRIEFING_SLIDES.map((s) => s.id)).toEqual([...BRIEFING_SLIDE_IDS]);
    expect(BRIEFING_SLIDES.map((s) => s.durationSec)).toEqual([11.11, 9.88, 12.54, 7.10322]);
    expect(totalDurationSec).toBeCloseTo(40.63322, 6);
    expect(totalDurationSec).toBeGreaterThanOrEqual(35);
    expect(totalDurationSec).toBeLessThanOrEqual(45);
    expect(BRIEFING_SLIDES.map((s) => s.captions.map((c) => [c.startSec, c.endSec]))).toEqual([
      [
        [0, 2.74],
        [3, 8.38],
        [8.64, 11.11],
      ],
      [
        [0, 2.94],
        [3.12, 8.01],
        [8.23, 9.88],
      ],
      [
        [0, 2.5],
        [2.68, 6.67],
        [6.85, 10.39],
        [10.57, 12.54],
      ],
      [
        [0, 2.15],
        [2.39, 5.22],
        [5.64, 7.10322],
      ],
    ]);
  });

  it('ships all four final briefing MP3s under web/public/audio/briefing/', async () => {
    const fsSpec = 'node:fs';
    const fs = (await import(/* @vite-ignore */ fsSpec)) as NodeFsSubset;
    let totalAudioBytes = 0;
    for (let i = 1; i <= 4; i += 1) {
      const name = `slide_${String(i).padStart(2, '0')}.mp3`;
      const audioUrl = new URL(`../public/audio/briefing/${name}`, import.meta.url);
      expect(fs.existsSync(audioUrl)).toBe(true);
      const bytes = fs.statSync(audioUrl).size;
      expect(bytes).toBeGreaterThan(100_000);
      totalAudioBytes += bytes;
    }
    expect(totalAudioBytes).toBe(548_018);
  });

  it('points every slide at existing room, chart and MP3 assets under web/public/ within 2.5 MB budget', async () => {
    const fsSpec = 'node:fs';
    const fs = (await import(/* @vite-ignore */ fsSpec)) as NodeFsSubset;
    let totalBytes = 0;
    BRIEFING_SLIDES.forEach((slide, i) => {
      expect(slide.image).toBe(i === 0 ? '/briefing/slide_01_briefing_room.webp' : '/briefing/piave/route.svg');
      const num = String(i + 1).padStart(2, '0');
      expect(slide.audio).toBe(`/audio/briefing/slide_${num}.mp3`);

      const imgUrl = new URL(`../public/${slide.image.replace(/^\/+/, '')}`, import.meta.url);
      const audioUrl = new URL(`../public/${slide.audio.replace(/^\/+/, '')}`, import.meta.url);
      expect(fs.existsSync(imgUrl)).toBe(true);
      expect(fs.existsSync(audioUrl)).toBe(true);
      const imgBytes = fs.statSync(imgUrl).size;
      const audioBytes = fs.statSync(audioUrl).size;
      expect(imgBytes).toBeGreaterThan(i === 0 ? 10_000 : 3_000);
      expect(imgBytes).toBeLessThanOrEqual(i === 0 ? 250_000 : 10_000);
      expect(audioBytes).toBeGreaterThan(20_000);
      totalBytes += imgBytes + audioBytes;
    });
    expect(totalBytes).toBeLessThanOrEqual(2_500_000);
  });

  it('resolves captions cleanly across each slide timeline', () => {
    const s1 = BRIEFING_SLIDES[0]!;
    expect(getCaptionAtTime(s1, 0)).toBe(s1.captions[0]!.text);
    expect(getCaptionAtTime(s1, 7.0)).toBe(s1.captions[1]!.text);
    expect(getCaptionAtTime(s1, 14.0)).toBe(s1.captions[2]!.text);
    expect(getCaptionAtTime(s1, 20.0)).toBe(s1.captions[2]!.text);
  });

  it('keeps captions ordered, inside each slide duration and spoken by ttsText', () => {
    for (const slide of BRIEFING_SLIDES) {
      expect(slide.captions.length).toBeGreaterThanOrEqual(3);
      let prevEnd = -1;
      for (const cap of slide.captions) {
        expect(cap.startSec).toBeGreaterThanOrEqual(0);
        expect(cap.startSec).toBeGreaterThan(prevEnd);
        expect(cap.endSec).toBeGreaterThan(cap.startSec);
        expect(cap.endSec).toBeLessThanOrEqual(slide.durationSec + 1e-9);
        expect(cap.text.length).toBeGreaterThan(0);
        expect(slide.ttsText.toLocaleLowerCase('pt-BR')).toContain(
          cap.text.toLocaleLowerCase('pt-BR'),
        );
        prevEnd = cap.endSec;
      }
      expect(slide.captions[0]!.startSec).toBe(0);
      expect(slide.captions[slide.captions.length - 1]!.endSec).toBeCloseTo(
        slide.durationSec,
        6,
      );
      expect(slide.ttsText.length).toBeGreaterThan(0);
    }
  });

  it('keeps the exact pt-BR commander script with spoken forms only', () => {
    const [s1, s2, s3, s4] = BRIEFING_SLIDES;
    expect(s1!.captions.map((c) => c.text)).toEqual([
      'Pilotos do Primeiro Grupo de Aviação de Caça.',
      'A inteligência confirmou: os alemães movem homens e suprimentos pela ferrovia do Rio Piave.',
      'Uma única ponte. E ela vai cair.',
    ]);
    expect(s1!.ttsText).toBe(
      'Pilotos do Primeiro Grupo de Aviação de Caça. A inteligência confirmou: os alemães movem homens e suprimentos pela ferrovia do Rio Piave. Uma única ponte. E ela vai cair.',
    );
    expect(s1!.stamp).toBe(
      'Piave, novembro de 1944 · Missão fictícia',
    );

    expect(s2!.captions.map((c) => c.text)).toEqual([
      'Voem baixo na neblina da manhã até o vale do Piave.',
      'Inteligência incompleta: defesas e alvos de oportunidade só surgem no sobrevoo.',
      'Olhos abertos.',
    ]);
    expect(s2!.ttsText).toBe(
      'Voem baixo na neblina da manhã até o vale do Piave. Inteligência incompleta: defesas e alvos de oportunidade só surgem no sobrevoo. Olhos abertos.',
    );

    expect(s3!.captions.map((c) => c.text)).toEqual([
      'O alvo é a ponte ferroviária sobre o Piave.',
      'Dois pilares bem atingidos derrubam a estrutura. Bombas nos pilares.',
      'Alvos no vale são secundários e opcionais conforme a munição.',
      'A ponte é prioridade.',
    ]);
    expect(s3!.ttsText).toBe(
      'O alvo é a ponte ferroviária sobre o Piave. Dois pilares bem atingidos derrubam a estrutura. Bombas nos pilares. Alvos no vale são secundários e opcionais conforme a munição. A ponte é prioridade.',
    );

    expect(s4!.captions.map((c) => c.text)).toEqual([
      'Munição é pouca: não desperdice.',
      'Derrube a ponte, rompa contato, volte para casa.',
      'Senta a Pua!',
    ]);
    expect(s4!.ttsText).toBe(
      'Munição é pouca: não desperdice. Derrube a ponte, rompa contato, volte para casa. Senta a Pua!',
    );
    expect(s4!.stamp).toBe('SENTA A PUA!');

    for (const slide of BRIEFING_SLIDES) {
      expect(slide.ttsText).not.toMatch(/[0-9]/);
      expect(slide.ttsText).not.toMatch(/1º|1o|GAvCa/i);
      for (const cap of slide.captions) {
        expect(cap.text).not.toMatch(/[0-9]/);
      }
    }
  });

  it('keeps slides 2 and 3 spoiler-free for Flak, fighters, train, convoy and trucks', () => {
    const spoilerPattern =
      /\b(flak|trem|trens|caças?|caça|caza|baterias|antia[ée]reas|comboio|caminh[õo]es|bf[\s-]?109|metralhadoras|suprimentos)\b/i;
    for (const slide of [BRIEFING_SLIDES[1]!, BRIEFING_SLIDES[2]!]) {
      expect(slide.ttsText).not.toMatch(spoilerPattern);
      for (const cap of slide.captions) {
        expect(cap.text).not.toMatch(spoilerPattern);
      }
    }
    // Only rail traffic (slide 1) and the bridge objective (slide 3) are named upfront.
    expect(BRIEFING_SLIDES[2]!.ttsText).toContain('prioridade');
    expect(BRIEFING_SLIDES[1]!.ttsText).toContain('oportunidade');
  });

  it('defines Ken Burns poses per slide', () => {
    const [s1, s2, s3, s4] = BRIEFING_SLIDES;
    expect(s1!.kenBurns.from.scale).toBe(1.0);
    expect(s1!.kenBurns.to.scale).toBe(1.08);
    expect(s1!.kenBurns.to.scale).toBeGreaterThan(s1!.kenBurns.from.scale);

    for (const slide of [s2!, s3!, s4!]) {
      expect(slide.kenBurns.from).toEqual({ scale: 1, translateXPct: 0, translateYPct: 0 });
      expect(slide.kenBurns.to).toEqual(slide.kenBurns.from);
    }

    for (const slide of BRIEFING_SLIDES) {
      for (const pose of [slide.kenBurns.from, slide.kenBurns.to]) {
        expect(pose.scale).toBeGreaterThanOrEqual(1);
        expect(Math.abs(pose.translateXPct)).toBeLessThanOrEqual(3);
        expect(Math.abs(pose.translateYPct)).toBeLessThanOrEqual(3);
      }
      expect(slide.stamp === null || slide.stamp.length > 0).toBe(true);
    }
    expect(s2!.stamp).toBeNull();
    expect(s3!.stamp).toBeNull();
  });
});

it('matches every cue in the approved Suffolk SRT', () => {
  const timestamp = (sec: number) => new Date(Math.round(sec * 1000)).toISOString().slice(11, 23).replace('.', ',');
  const srt = ramosCues.map(({ startSec, endSec, text }, i) =>
    [i + 1, timestamp(startSec) + ' --> ' + timestamp(endSec), text, ''].join('\n')).join('\n');
  expect(createHash('sha256').update(srt).digest('hex')).toBe('f0ece1cbeca6628818cdb9efb4d422029a874a8f54a143f747ce5b8039da3103');
});
