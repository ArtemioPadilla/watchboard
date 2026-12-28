import { describe, expect, it } from 'vitest';
import { isRunSentence, readerDigests, readerDigestText, footerNoteText, splitSentences, wholeDigestTitle } from './digest-text';

// Sentences written by the nightly between August and December 2026.
const ABOUT_THE_RUN = [
  'No new verified events this run.',
  'Searches for Nov 26 to Dec 3 found no new combat events confirmed by two or more independent sources with verifiable article URLs.',
  'Nightly review of Nov 27-Dec 4 found no new US-NATO developments verifiable with two or more independent sources.',
  'No data sections were changed.',
  'KPIs and events were left unchanged.',
  'The hero headline was rewritten to the current state.',
  'Map data, KPIs, casualty running totals and the hero summary were refreshed to reflect the week\'s escalation, and the tracker is now flagged breaking.',
  'Two previously missing late-October events were added.',
  'Refreshed the unemployment and approval KPIs accordingly.',
  'The outbreak remains flagged as breaking.',
  'A reported Billie Holiday posthumous pardon could not be dated to a specific signing day, so it was not added.',
  'Sudan Tribune returned HTTP 403 for direct fetch, so exact dates could not be confirmed.',
];

const NEWS = [
  'Al Jazeera reported that a drone attack in Nyala killed 13 civilians, including four children.',
  'The inflation KPI was updated to 7.8%.',
  'No group claimed responsibility for the attack.',
  'No survivors were found under the rubble.',
  'A source close to the artist told El Nuevo Día the plan is for three closing shows, but as of this update neither Bad Bunny nor Rimas has issued an official announcement.',
  'The Senate did not vote on the bill.',
  'The army reviewed its rules of engagement after the strike.',
  'Search teams found two more bodies on Tuesday.',
  'The event is marked unverified because it rests on one Tier-2 source.',
  'Added the Dec 4 shooting of a Honduran man by an ICE officer in San Antonio, per NBC News.',
];

describe('readerDigestText', () => {
  it.each(ABOUT_THE_RUN)('leaves out: %s', (s) => {
    expect(isRunSentence(s)).toBe(true);
  });

  it.each(NEWS)('keeps: %s', (s) => {
    expect(readerDigestText(s)).toEqual({ text: s, removed: [] });
  });

  it('keeps the news around a note, and the news inside a sentence that is half note', () => {
    expect(readerDigestText('A mortar shell killed two in Zawiya. No KPI figures were revised. Talks resume on Dec 9.').text)
      .toBe('A mortar shell killed two in Zawiya. Talks resume on Dec 9.');
    expect(readerDigestText('Searches for Nov 26-Dec 3 found no new armed clashes; the December 2025 ceasefire is reported as holding.').text)
      .toBe('The December 2025 ceasefire is reported as holding.');
    expect(readerDigestText('No new border incidents were found for September 22-29, 2026, and the December 2025 ceasefire continues to hold in form.').text)
      .toBe('The December 2025 ceasefire continues to hold in form.');
  });

  it('hands back the original byte for byte when there is nothing to leave out', () => {
    const s = 'One  double space.\nAnd a line break.';
    expect(readerDigestText(s).text).toBe(s);
  });
});

describe('readerDigests', () => {
  const d = (summary: string, sectionsUpdated: string[] = ['events']) => ({ date: '2026-12-20', title: 'T', summary, sectionsUpdated, source: 'daily' as const });

  it('empties a digest that says only that nothing happened, and keeps its entry', () => {
    expect(readerDigests([d('No new verified events this run. Other sections are unchanged.')])).toEqual([d('')]);
    expect(readerDigests([d('No new developments. The oil KPI is $80.', ['kpis'])])).toEqual([d('', ['kpis'])]);
  });

  it('returns untouched entries as they are', () => {
    const one = d('Al Jazeera reported 13 dead in Nyala.');
    expect(readerDigests([one])[0]).toBe(one);
  });
});

describe('footerNoteText', () => {
  it('drops the dates that past runs left, in every language, and keeps the rest', () => {
    expect(footerNoteText('Data updated 2026-08-31. Data updated 2026-08-29. Sources include CENTCOM and IDF. Data updated 2026-09-02.')).toBe('Sources include CENTCOM and IDF.');
    expect(footerNoteText('Datos actualizados el 2026-08-31. Las fuentes incluyen CENTCOM.')).toBe('Las fuentes incluyen CENTCOM.');
    expect(footerNoteText('Dados atualizados em 31/08/2026. As fontes incluem CENTCOM.')).toBe('As fontes incluem CENTCOM.');
    expect(footerNoteText('Sources: AP, BBC.')).toBe('Sources: AP, BBC.');
  });
});

describe('wholeDigestTitle', () => {
  it('restores a breaking title that is the start of its summary', () => {
    const summary = "Afghan Taliban spokesman Mujahid rejected Pakistan's claim linking the Khyber attack to Afghanistan.";
    expect(wholeDigestTitle("Breaking: Afghan Taliban spokesman Mujahid rejected Pakistan's claim linking the Khyber…", summary))
      .toBe(`Breaking: ${summary}`);
  });
  it('leaves a title that is not the start of the summary', () => {
    expect(wholeDigestTitle('Breaking: Thirteen people died in a helicopter crash in Somalia, the defence ministry said…', 'Thirteen people died when a Somali military helicopter crashed.')).toMatch(/…$/);
  });
});

describe('splitSentences', () => {
  it('an abbreviation does not end a sentence', () => {
    expect(splitSentences('El presidente de EE. UU. viaja a Miami. Vuelve el lunes.')).toEqual(['El presidente de EE. UU. viaja a Miami.', 'Vuelve el lunes.']);
    expect(splitSentences('Gen. Smith spoke. He left.')).toEqual(['Gen. Smith spoke.', 'He left.']);
  });
});
