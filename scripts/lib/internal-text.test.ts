import { describe, expect, it } from 'vitest';
import { appendToReason, cleanEventText, findInternalText, splitSentences, statesFigure, stripInternalSentences } from './internal-text';

// Real sentences from December 2026 partitions (round-3 audit, agents #2).
describe('findInternalText', () => {
  it.each([
    ['The original article could not be opened, so the scope is not confirmed.', 'read-failure'],
    ['The Google News link could not be resolved to the original Politico article.', 'read-failure'],
    ['Watchboard could not open the article to confirm the scope.', 'read-failure'],
    ['The article could not be fetched (HTTP 403).', 'http-status'],
    ['Araghchi outlined a two-day plan, per a Dec 6 feed summary.', 'feed-summary'],
    ['Only the headline was available; details are unverified.', 'headline-only'],
    ['The page could not be opened by this job.', 'this-run'],
    ['Details were not confirmed by Watchboard at the time of writing.', 'watchboard'],
    ['The heavy scan filed it twice.', 'pipeline-name'],
  ])('%s → %s', (text, id) => {
    expect(findInternalText(text).map((h) => h.id)).toContain(id);
  });

  it.each([
    'The dispute could not be resolved before the deadline.',
    'Rescuers said the crash site could not be reached by road.',
    'Sources could not be reached for comment.',
    'Automated search flags 6,200 new asteroid and comet candidates.',
    'The tracker of shipping data showed 12 tankers.',
    'The rail link could not be restored before Friday.',
  ])('leaves news text alone: %s', (text) => {
    expect(findInternalText(text)).toEqual([]);
  });
});

describe('splitSentences', () => {
  it('does not split after abbreviations', () => {
    expect(splitSentences('The U.S. Army said so. Gen. Smith agreed. Then it ended.')).toEqual([
      'The U.S. Army said so.',
      'Gen. Smith agreed.',
      'Then it ended.',
    ]);
  });
});

describe('statesFigure', () => {
  it('ignores dates, years, times and HTTP codes', () => {
    expect(statesFigure('The article could not be opened (HTTP 403) on 18 December 2026 at 14:05 UTC.')).toBe(false);
    expect(statesFigure('It could not be opened on Dec 18, 2026.')).toBe(false);
    expect(statesFigure('The toll rose to 55; the article could not be opened.')).toBe(true);
  });
});

describe('stripInternalSentences', () => {
  it('removes a whole process-note sentence', () => {
    const r = stripInternalSentences(
      'NDTV reported on 19 December 2026 that Zelensky outlined a three-phase plan. The original article could not be resolved from the aggregator link, so the phases are not verified.',
    );
    expect(r.text).toBe('NDTV reported on 19 December 2026 that Zelensky outlined a three-phase plan.');
    expect(r.removed).toEqual(['The original article could not be resolved from the aggregator link, so the phases are not verified.']);
  });

  it('removes only the note clause of a sentence that also carries a fact', () => {
    const r = stripInternalSentences(
      'Iran now reports five tankers hit naval mines, up from three reported earlier; the post itself could not be opened, so this figure is unconfirmed.',
    );
    expect(r.text).toBe('Iran now reports five tankers hit naval mines, up from three reported earlier.');
    expect(r.removed).toEqual(['the post itself could not be opened, so this figure is unconfirmed']);
  });

  it('removes a process clause inside a factual sentence', () => {
    const r = stripInternalSentences('Trump rejected calls to withdraw troops, The Hill reported on 10 December 2026, per a feed summary.');
    expect(r.text).toBe('Trump rejected calls to withdraw troops, The Hill reported on 10 December 2026.');
  });

  it('leaves a note that states a figure for a person', () => {
    const text = 'The article could not be opened, so the toll of 55 is assumed, not confirmed, to refer to this strike.';
    const r = stripInternalSentences(text);
    expect(r.text).toBe(text);
    expect(r.ambiguous).toHaveLength(1);
  });

  it('returns the text byte for byte when there is nothing to remove', () => {
    const text = 'Talks resumed.  Two  spaces stay.';
    expect(stripInternalSentences(text)).toEqual({ text, removed: [], ambiguous: [] });
  });
});

describe('cleanEventText', () => {
  it('moves the note to confidenceReason and never empties detail', () => {
    const ev: Record<string, unknown> = {
      title: 'Kerch bridge struck',
      detail: 'Ukraine struck the Kerch bridge. The article page could not be opened by this job.',
      confidenceReason: 'Single tier 2 source',
    };
    expect(cleanEventText(ev)).toMatchObject({ changed: true });
    expect(ev.detail).toBe('Ukraine struck the Kerch bridge.');
    expect(ev.confidenceReason).toBe('Single tier 2 source. The article page could not be opened by this job.');

    const only: Record<string, unknown> = { title: 't', detail: 'The original article could not be opened.' };
    expect(cleanEventText(only)).toMatchObject({ changed: false });
    expect(only.detail).toBe('The original article could not be opened.');
  });

  it('reports a note in the title without rewriting it', () => {
    const ev: Record<string, unknown> = { title: 'Watchboard could not open the page', detail: 'x' };
    expect(cleanEventText(ev).ambiguous).toContain('title: Watchboard');
    expect(ev.title).toBe('Watchboard could not open the page');
  });
});

describe('appendToReason', () => {
  it('appends each note once, capitalised and punctuated', () => {
    expect(appendToReason(undefined, ['the page could not be read'])).toBe('The page could not be read.');
    expect(appendToReason('Already. The page could not be read.', ['The page could not be read.'])).toBe('Already. The page could not be read.');
  });
});

describe('the tracker talking about itself (plan 6.4)', () => {
  it('is found, and leaves when it states no figure', () => {
    for (const t of ["No map coordinates are plotted for this event as the target lies far outside this tracker's bounds.", 'Earlier tracker entry misdated this Dec 6.', 'The attack was already logged in this tracker.']) expect(findInternalText(t), t).not.toHaveLength(0);
    expect(stripInternalSentences('Drones hit Novy Urengoy. No map coordinates are plotted for this event.').text).toBe('Drones hit Novy Urengoy.');
  });
  it('leaves the news alone', () => {
    for (const t of ['Kelowna has already logged 41 days above 30°C.', 'The tracker tags of the whales were lost.']) expect(findInternalText(t), t).toEqual([]);
  });
});
