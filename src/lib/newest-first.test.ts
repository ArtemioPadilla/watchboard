import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { claimsNewestFirst, latestYear, peopleNewestFirst, tollNewestFirst } from './newest-first';

const egypt = (file: string) => JSON.parse(readFileSync(`trackers/egypt/data/${file}.json`, 'utf8'));

describe('a country that is still followed starts with today', () => {
  it('reads the last year of a text', () => {
    expect(latestYear('Viceroy of Egypt (1805–1848)')).toBe(1848);
    expect(latestYear('First Pharaoh (~3100 BCE)')).toBe(-1);
    expect(latestYear('Primer faraón (~3100 a. C.)')).toBe(-1);
    expect(latestYear('Governor (868–884 CE)')).toBe(884);
    expect(latestYear('Economy Minister (2024–)')).toBe(latestYear('Presidente (2014–presente)'));
    expect(latestYear('840 protesters')).toBeUndefined();
  });

  it('Egypt: its president before its pharaohs, Sinai before Qadesh', () => {
    const people = peopleNewestFirst<{ role: string; name: string }>(egypt('political'));
    expect(people[0].name).toBe('Abdel Fattah el-Sisi');
    expect(people.at(-1)!.role).toMatch(/BCE/);
    expect(tollNewestFirst<{ category: string }>(egypt('casualties'))[0].category).toMatch(/Sinai/);
    const questions = claimsNewestFirst<{ question: string; sideA: { text: string }; sideB: { text: string }; resolution: string }>(egypt('claims')).map((c) => c.question);
    expect(questions.slice(0, 5).join()).not.toMatch(/Pyramids|Cleopatra|Akhenaten|Exodus/);
  });
});
