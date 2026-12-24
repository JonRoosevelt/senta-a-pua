import { describe, expect, it } from 'vitest';
import {
  BRIEFING_SLIDE_IDS,
  BRIEFING_SLIDES,
  CUTSCENE_TAIL_SEC,
  FLASHBACK_SLIDES,
  PROLOGUE_BRIEFING_SLIDES,
  SUFFOLK_BRIEFING_SLIDES,
  getCaptionAtTime,
  totalDurationSec,
} from '../src/ui/briefingScript.ts';

it.each([
  {
    slide: SUFFOLK_BRIEFING_SLIDES[0]!,
    boundaries: [0, 4.778, 8.238, 12.958],
    audioBytes: 208_605,
  },
  { slide: PROLOGUE_BRIEFING_SLIDES[0]!, boundaries: [0, 2.42], audioBytes: 59_373 },
  { slide: PROLOGUE_BRIEFING_SLIDES[1]!, boundaries: [0, 3.068, 5.088, 7.78, 12.23], audioBytes: 294_957 },
  {
    slide: FLASHBACK_SLIDES[0]!,
    boundaries: [0, 2.502, 4.451, 6.294, 8.415, 12.643, 15.611, 18.443, 25.5],
    audioBytes: 395_541,
  },
  { slide: PROLOGUE_BRIEFING_SLIDES[2]!, boundaries: [0, 3.867, 6.12, 9.103], audioBytes: 110_072 },
  { slide: PROLOGUE_BRIEFING_SLIDES[3]!, boundaries: [0, 2.457, 3.703, 4.8], audioBytes: 58_509 },
  { slide: FLASHBACK_SLIDES[1]!, boundaries: [0, 2.072, 6.066, 10.8], audioBytes: 168_381 },
  { slide: FLASHBACK_SLIDES[2]!, boundaries: [0, 6.228, 9.63, 14.2], audioBytes: 228_621 },
  { slide: FLASHBACK_SLIDES[3]!, boundaries: [0, 3.048, 6.04, 10.7], audioBytes: 166_941 },
  { slide: FLASHBACK_SLIDES[4]!, boundaries: [0, 3.472, 6.645, 8.7, 11.261, 15.4], audioBytes: 243_549 },
  { slide: FLASHBACK_SLIDES[5]!, boundaries: [0, 1.951, 6.25, 8.938, 11.55], audioBytes: 278_829 },
])('uses the approved narration and caption windows for $slide.id', async ({ slide, boundaries, audioBytes }) => {
  const fsSpec = 'node:fs';
  const fs = (await import(/* @vite-ignore */ fsSpec)) as NodeFsSubset;
  expect(fs.statSync(new URL(`../public${slide.audio}`, import.meta.url)).size).toBe(audioBytes);
  expect(slide.durationSec).toBe(boundaries.at(-1));
  expect(slide.captions.map(({ startSec, endSec }) => [startSec, endSec])).toEqual(
    boundaries.slice(0, -1).map((start, i) => [start, boundaries[i + 1]]),
  );
  expect(slide.captions.map(({ text }) => text).join(' ')).toBe(slide.ttsText);
  for (const [i, start] of boundaries.slice(1, -1).entries()) {
    expect(getCaptionAtTime(slide, start - 0.001)).toBe(slide.captions[i]!.text);
    expect(getCaptionAtTime(slide, start + 0.001)).toBe(slide.captions[i + 1]!.text);
  }
  expect(CUTSCENE_TAIL_SEC).toBe(0.5);
  const closing = slide === PROLOGUE_BRIEFING_SLIDES[1] || slide === FLASHBACK_SLIDES[5];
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
  it('has the four ordered slides matching final ffprobe-measured durations (43.91 s total)', () => {
    expect(BRIEFING_SLIDES).toHaveLength(4);
    expect(BRIEFING_SLIDES.map((s) => s.id)).toEqual([...BRIEFING_SLIDE_IDS]);
    expect(BRIEFING_SLIDES.map((s) => s.durationSec)).toEqual([11.11, 9.88, 12.54, 10.38]);
    expect(totalDurationSec).toBeCloseTo(43.91, 6);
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
        [0, 3.1],
        [3.34, 5.43],
        [5.67, 8.5],
        [8.92, 10.38],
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
    expect(totalAudioBytes).toBe(530_254);
  });

  it('points every slide at existing static WebP and MP3 assets under web/public/ within 2.5 MB budget', async () => {
    const fsSpec = 'node:fs';
    const fs = (await import(/* @vite-ignore */ fsSpec)) as NodeFsSubset;
    let totalBytes = 0;
    BRIEFING_SLIDES.forEach((slide, i) => {
      expect(slide.image).toBe([
        '/briefing/slide_01_briefing_room.webp', '/briefing/slide_02_po_valley_fog.webp',
        '/opening/piave.webp', '/opening/pisa.webp',
      ][i]);
      expect(slide.image.endsWith('.webp')).toBe(true);
      const num = String(i + 1).padStart(2, '0');
      expect(slide.audio).toBe(`/audio/briefing/slide_${num}.mp3`);

      const imgUrl = new URL(`../public/${slide.image.replace(/^\/+/, '')}`, import.meta.url);
      const audioUrl = new URL(`../public/${slide.audio.replace(/^\/+/, '')}`, import.meta.url);
      expect(fs.existsSync(imgUrl)).toBe(true);
      expect(fs.existsSync(audioUrl)).toBe(true);
      const imgBytes = fs.statSync(imgUrl).size;
      const audioBytes = fs.statSync(audioUrl).size;
      expect(imgBytes).toBeGreaterThan(10_000);
      expect(imgBytes).toBeLessThanOrEqual(slide.image === '/opening/piave.webp' ? 285_000 : 250_000);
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
      'MISSÃO 1 · BATISMO DE FOGO — PONTE DO PIAVE · NOVEMBRO DE 1944',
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
      'Três quedas custam um piloto. Vocês têm seis.',
      'Munição é pouca: não desperdice.',
      'Derrube a ponte, rompa contato, volte para casa.',
      'Senta a Pua!',
    ]);
    expect(s4!.ttsText).toBe(
      'Três quedas custam um piloto. Vocês têm seis. Munição é pouca: não desperdice. Derrube a ponte, rompa contato, volte para casa. Senta a Pua!',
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

    expect(s2!.kenBurns.from.scale).toBe(1.04);
    expect(s2!.kenBurns.to.scale).toBe(1.04);
    expect(s2!.kenBurns.from.translateXPct).toBe(3);
    expect(s2!.kenBurns.to.translateXPct).toBe(-2);

    expect(s3!.kenBurns.from.scale).toBe(1.06);
    expect(s3!.kenBurns.to.scale).toBe(1.12);

    expect(s4!.kenBurns.from.scale).toBe(1.12);
    expect(s4!.kenBurns.to.scale).toBe(1.02);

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
