import { describe, it, expect } from 'vitest';
import { shortDisclosureLine } from '../../src/lib/ai-disclosure';
import { labelVideoCaption, VIDEO_CAPTION_LIMIT } from './telegram-video';
import {
  buildBlueskyVideoTextEs, buildTelegramVideoCaptionEs, blueskyLeadLinkEs, listNamesEs, displayDateEs, NOTHING_IN_SPANISH,
} from './video-caption';
import { disclosureLine } from '../../src/lib/ai-disclosure';
import {
  blueskyLeadLink,
  blueskyLinkDisplay,
  blueskyLinkFacet,
  buildBlueskyVideoText,
  buildCaseLexicon,
  buildTelegramVideoCaption,
  cleanHeadline,
  displayDate,
  graphemeLength,
  itemUrl,
  listNames,
  readBrief,
  sentenceCase,
  slugTag,
  visibleLength,
  type BriefItem,
  type VideoBrief,
} from './video-caption';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Prose as the trackers write it: sentence case, names capitalised mid-sentence. */
const lexicon = buildCaseLexicon([
  'NASA said on Monday that the battery engineering work for the extreme temperatures on the Moon continues.',
  'The surface operations of Artemis advance; engineers say the details matter.',
  'Two strikes hit towers in Riyadh as the Saudi-led coalition escalates its campaign.',
  'The regulator approves a vaccine for children. Talks with the United States resume on sanctions relief.',
  'Officials said the summit would unveil a plan, and the minister unveiled it.',
  'The band wins prizes; the country resumes talks each year while spending rises.',
  'The model approves more, and the vaccine is better.',
]);

describe('sentenceCase', () => {
  it('lowers the common words of a Title Case headline and keeps the names', () => {
    expect(sentenceCase("Houthi Strikes Hit Riyadh's Faisaliah Towers as Saudi-Led Coalition Escalates", lexicon))
      .toBe("Houthi strikes hit Riyadh's Faisaliah towers as Saudi-led coalition escalates");
  });

  it('turns an ALL CAPS headline into a sentence, keeping acronyms and names the prose capitalises', () => {
    expect(sentenceCase("NASA DETAILS BATTERY ENGINEERING FOR MOON'S EXTREME TEMPERATURES AS ARTEMIS SURFACE OPERATIONS ADVANCE", lexicon))
      .toBe("NASA details battery engineering for Moon's extreme temperatures as Artemis surface operations advance");
  });

  it('keeps acronyms, codes and mixed-case names as their owners write them', () => {
    expect(sentenceCase('FDA Approves CTX310 Vaccine For Children in US', lexicon)).toBe('FDA approves CTX310 vaccine for children in US');
    expect(sentenceCase('Bad Bunny Wins Best Latin at 2026 MTV VMAs for "NUEVAYoL"', lexicon)).toBe('Bad Bunny wins Best Latin at 2026 MTV VMAs for "NUEVAYoL"');
    expect(sentenceCase('Apple Ships iPhone Update To McDonald Stores', buildCaseLexicon(['the update ships to stores']))).toBe('Apple ships iPhone update to McDonald stores');
  });

  it('keeps an unknown capitalised word: a lowered name reads as an error, a capitalised word does not', () => {
    expect(sentenceCase('Faisaliah Summit Opens in Zanzibar With Talks')).toBe('Faisaliah Summit Opens in Zanzibar with Talks');
  });

  it('lowers a headline verb the corpus only knows in its base form', () => {
    expect(sentenceCase('Tesla Unveils New Roadster at Official Event', buildCaseLexicon(['they will unveil it at the official event', 'it was an official unveil']))).toBe('Tesla unveils new Roadster at official event');
  });

  it('writes multi-word names whole, and months capitalised', () => {
    expect(sentenceCase('Iran Resumes Talks With United States in May', lexicon)).toBe('Iran resumes talks with United States in May');
    expect(sentenceCase('IRAN RESUMES TALKS WITH THE UNITED STATES IN MAY', lexicon)).toBe('Iran resumes talks with the United States in May');
  });

  it('lowers an ordinal and leaves a headline already in sentence case alone', () => {
    expect(sentenceCase('NATO SPENDING RISES FOR 12TH YEAR', lexicon)).toBe('NATO spending rises for 12th year');
    const s = 'Beam Therapeutics reports strong BEACON results for base-editing therapy at ASH';
    expect(sentenceCase(s, lexicon)).toBe(s);
    expect(sentenceCase('battery-electric cars outsell gas cars in China')).toBe('Battery-electric cars outsell gas cars in China');
  });

  it('drops markup and spacing a headline should not carry', () => {
    expect(cleanHeadline('UAP Disclosure:<br>PURSUE  Releases Files')).toBe('UAP Disclosure: PURSUE Releases Files');
    expect(sentenceCase('')).toBe('');
  });
});

describe('buildCaseLexicon', () => {
  it('ignores the first word of a sentence and of a quotation', () => {
    const lx = buildCaseLexicon(['Strikes continued. The strikes hit "Towers" and towers.']);
    expect(lx.evidence('strikes')).toEqual({ lower: 1, caps: 0 });
    expect(lx.evidence('towers')).toEqual({ lower: 1, caps: 0 });
  });

  it('records the usual capitalised form', () => {
    const lx = buildCaseLexicon(['the agency NASA said, and NASA added, while Nasa once wrote']);
    expect(lx.evidence('nasa')).toEqual({ lower: 0, caps: 3, form: 'NASA' });
  });
});

const item = (over: Partial<BriefItem> = {}): BriefItem => ({ slug: 'iran', name: 'Iran', headline: 'Iran sets red lines for US talks', ...over });

describe('itemUrl', () => {
  it('links the event page when the selection knows the event, else the tracker page', () => {
    expect(itemUrl(item({ eventId: 'Iran_Red Lines', eventDate: '2026-12-14' }))).toBe('https://watchboard.dev/iran/events/2026-12-14-iran-red-lines/');
    expect(itemUrl(item())).toBe('https://watchboard.dev/iran/');
    expect(itemUrl(item({ eventId: 'x', eventDate: 'Dec 14' }))).toBe('https://watchboard.dev/iran/');
  });
});

describe('buildBlueskyVideoText', () => {
  const brief: VideoBrief = {
    date: '2026-12-14',
    trackers: [
      item({ slug: 'saudi-arabia', name: 'Saudi Arabia', headline: "Houthi Strikes Hit Riyadh's Faisaliah Towers", eventId: 'houthi-riyadh', eventDate: '2026-12-14' }),
      item({ slug: 'mecca-defense-pact', name: 'Mecca Pact', headline: 'Mecca Alliance Meets' }),
      item(),
    ],
  };

  it('is the lead headline, the others by name, the most specific link and the AI label', () => {
    expect(buildBlueskyVideoText(brief, 'breaking', lexicon)).toBe(
      "📊 Today's brief: Houthi strikes hit Riyadh's Faisaliah towers. Also: Mecca Pact and Iran.\n\n" +
        'watchboard.dev/saudi-arabia/events/\u2026\n' +
        shortDisclosureLine({ locale: 'en' }),
    );
  });

  it('shows a long event link short, with a facet to the full event URL over exactly those bytes', () => {
    const text = buildBlueskyVideoText(brief, 'breaking', lexicon);
    const link = blueskyLeadLink(text, brief)!;
    expect(link).toEqual({
      display: 'watchboard.dev/saudi-arabia/events/\u2026',
      // The facet carries the click attribution; the text shows the bare page.
      url: 'https://watchboard.dev/saudi-arabia/events/2026-12-14-houthi-riyadh/?utm_source=bluesky&utm_medium=video&utm_campaign=daily-brief',
    });
    const facet = blueskyLinkFacet(text, link.display, link.url)!;
    const bytes = new TextEncoder().encode(text);
    expect(new TextDecoder().decode(bytes.slice(facet.index.byteStart, facet.index.byteEnd))).toBe(link.display);
    expect(facet.features[0].uri).toBe(link.url);
    // A tracker page is short: shown whole, no facet needed beyond detection.
    expect(blueskyLinkDisplay('https://watchboard.dev/iran/')).toBe('watchboard.dev/iran/');
  });

  it('drops the "Also" names one by one before anything else', () => {
    const full = buildBlueskyVideoText(brief, 'breaking', lexicon);
    const max = graphemeLength(full) - 4; // " and Iran" no longer fits
    const fitted = buildBlueskyVideoText(brief, 'breaking', lexicon, max);
    expect(fitted).toContain('Also: Mecca Pact.');
    expect(fitted).not.toContain('Iran.');
    expect(graphemeLength(fitted)).toBeLessThanOrEqual(max);
  });

  it('never cuts a word: a lead too long gives way to the next item, then to the names alone', () => {
    const long = 'Word '.repeat(80).trim();
    const two: VideoBrief = { date: 'x', trackers: [item({ slug: 'a', name: 'Alpha', headline: long }), item({ slug: 'b', name: 'Beta', headline: 'Beta wins' })] };
    const text = buildBlueskyVideoText(two, 'breaking', lexicon);
    expect(text).toMatch(/^📊 Today's brief: Beta wins\. Also: Alpha\.\n/);
    const none: VideoBrief = { date: 'x', trackers: [item({ slug: 'a', name: 'Alpha', headline: long }), item({ slug: 'b', name: 'Beta', headline: long })] };
    expect(buildBlueskyVideoText(none, 'progress', lexicon)).toMatch(/^🌱 Today's progress brief: Alpha and Beta\.\n\nwatchboard\.dev\n/);
  });

  it('fits 300 graphemes for any number of long items, ending with the label, never with "…"', () => {
    for (let n = 1; n <= 8; n++) {
      const many: VideoBrief = {
        date: 'x',
        trackers: Array.from({ length: n }, (_, i) => item({ slug: `t-${i}`, name: `Tracker Number ${i}`, headline: `A Long Headline About Something That Happened Today In A Faraway Place, Number ${i}`.repeat(1 + (i % 3)) })),
      };
      const text = buildBlueskyVideoText(many, 'breaking', lexicon);
      expect(graphemeLength(text)).toBeLessThanOrEqual(300);
      expect(text).not.toContain('…');
      expect(text.endsWith(shortDisclosureLine({ locale: 'en' }))).toBe(true);
    }
  });

  it('does not double the full stop after a headline that ends a sentence', () => {
    const q = buildBlueskyVideoText({ date: 'x', trackers: [item({ headline: 'Will the talks resume?' })] }, 'breaking', lexicon);
    expect(q.split('\n')[0]).toBe("📊 Today's brief: Will the talks resume?");
  });

  it('lists names in plain English', () => {
    expect(listNames(['A'])).toBe('A');
    expect(listNames(['A', 'B'])).toBe('A and B');
    expect(listNames(['A', 'B', 'C'])).toBe('A, B and C');
  });
});

describe('buildTelegramVideoCaption', () => {
  const brief: VideoBrief = {
    date: '2026-12-14',
    trackers: [
      item({ slug: 'saudi-arabia', name: 'Saudi Arabia', headline: "Houthi Strikes Hit Riyadh's Faisaliah Towers", eventId: 'houthi-riyadh', eventDate: '2026-12-14' }),
      item({ slug: 'ai-for-good', name: 'R&D < AI', headline: 'Model Approves Vaccine & More' }),
    ],
  };

  it('one line per item, the name linked to its most specific page, the headline in sentence case', () => {
    const cap = buildTelegramVideoCaption(brief, 'breaking', lexicon);
    expect(cap.split('\n\n')).toEqual([
      '🔴 <b>Watchboard daily brief</b> · Dec 14, 2026',
      '• <b><a href="https://watchboard.dev/saudi-arabia/events/2026-12-14-houthi-riyadh/?utm_source=telegram&amp;utm_medium=video&amp;utm_campaign=daily-brief">Saudi Arabia</a></b>: ' +
        "Houthi strikes hit Riyadh's Faisaliah towers.\n" +
        '• <b><a href="https://watchboard.dev/ai-for-good/?utm_source=telegram&amp;utm_medium=video&amp;utm_campaign=daily-brief">R&amp;D &lt; AI</a></b>: Model approves vaccine &amp; more.',
      '<a href="https://watchboard.dev/?utm_source=telegram&amp;utm_medium=video&amp;utm_campaign=daily-brief">watchboard.dev</a>',
      '#SaudiArabia #AiForGood #Watchboard',
    ]);
  });

  it('progress has its own title and no slogan', () => {
    const cap = buildTelegramVideoCaption(brief, 'progress', lexicon);
    expect(cap.startsWith('🌱 <b>Watchboard progress brief</b> · Dec 14, 2026')).toBe(true);
    expect(cap).not.toMatch(/days off/);
    expect(cap).toContain('utm_campaign=progress-brief');
  });

  it('the explainer has its own title, campaign and Bluesky lead', () => {
    const one: VideoBrief = { date: '2026-12-14', trackers: [brief.trackers[0]] };
    const cap = buildTelegramVideoCaption(one, 'deepdive', lexicon);
    expect(cap.startsWith('🔎 <b>Watchboard explainer</b> · Dec 14, 2026')).toBe(true);
    expect(cap).toContain('/saudi-arabia/events/2026-12-14-houthi-riyadh/');
    expect(cap).toContain('utm_campaign=explainer');
    expect(cap).not.toContain('daily-brief');
    expect(buildBlueskyVideoText(one, 'deepdive', lexicon)).toMatch(/^🔎 Explained: Houthi strikes hit Riyadh's Faisaliah towers\.\n/);
  });

  it('caps the topical hashtags at four, plus #Watchboard', () => {
    const six: VideoBrief = { date: '2026-12-14', trackers: Array.from({ length: 6 }, (_, i) => item({ slug: `t-${i}`, name: `T${i}` })) };
    const tags = buildTelegramVideoCaption(six, 'breaking', lexicon).split('\n\n').pop()!;
    expect(tags).toBe('#T0 #T1 #T2 #T3 #Watchboard');
  });

  it('with the AI label added, stays inside 1024 characters by dropping hashtags, then whole items', () => {
    const many: VideoBrief = {
      date: '2026-12-14',
      trackers: Array.from({ length: 12 }, (_, i) => item({ slug: `tracker-${i}`, name: `Tracker ${i}`, headline: `Headline number ${i} `.repeat(6).trim() })),
    };
    const cap = buildTelegramVideoCaption(many, 'breaking', lexicon);
    const labelled = labelVideoCaption(cap);
    expect(visibleLength(labelled)).toBeLessThanOrEqual(VIDEO_CAPTION_LIMIT);
    expect(labelled).toContain('AI-generated summary');
    expect(cap).not.toContain('#Watchboard'); // hashtags went first
    // Each line that is there is whole.
    for (const line of cap.split('\n').filter((l) => l.startsWith('•'))) expect(line).toMatch(/Headline number \d+\.$/);
    expect(cap.split('\n').filter((l) => l.startsWith('•')).length).toBeLessThan(12);
  });
});

describe('helpers', () => {
  it('slugTag, displayDate', () => {
    expect(slugTag('saudi-arabia')).toBe('#SaudiArabia');
    expect(displayDate('2026-12-14')).toBe('Dec 14, 2026');
    expect(displayDate('soon')).toBe('soon');
  });

  it('readBrief keeps what the captions need, including the event the selection matched', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wb-caption-'));
    try {
      const p = join(dir, 'b.json');
      writeFileSync(p, JSON.stringify({ date: '2026-12-15', trackers: [{ slug: 's', name: 'S', headline: 'H', icon: 'x', eventId: 'e', eventDate: '2026-12-14' }] }));
      expect(readBrief(p)).toEqual({ date: '2026-12-15', trackers: [{ slug: 's', name: 'S', headline: 'H', eventId: 'e', eventDate: '2026-12-14' }] });
      writeFileSync(p, '{}');
      expect(() => readBrief(p)).toThrow(/no date/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// 2026-12-15: texts for the separate Spanish channels.

describe('Spanish video texts', () => {
  const brief = {
    date: '2026-12-14',
    trackers: [
      { slug: 'mexico', name: 'Mexico', headline: 'Sheinbaum Claims 51% Drop In Homicides', headlineEs: 'El Segundo Informe de Sheinbaum afirma una caída de 51% en homicidios' },
      { slug: 'ukraine-war', name: 'Ukraine', headline: 'Russia Hammers Kyiv' },
      { slug: 'colombia', name: 'Colombia', headline: 'Petro Signs Decree', headlineEs: 'Petro firma un decreto de emergencia económica' },
    ],
  };

  it('Bluesky: Spanish headlines only, /es/ link, Spanish AI label, within 300 and no English item', () => {
    const t = buildBlueskyVideoTextEs(brief)!;
    expect(t).toBe(`📊 Resumen de hoy: El Segundo Informe de Sheinbaum afirma una caída de 51% en homicidios. También: Colombia.\n\nwatchboard.dev/es/mexico/\n${shortDisclosureLine({ locale: 'es' })}`);
    expect(t).not.toMatch(/Ukraine|Russia|Today/);
    expect(graphemeLength(t)).toBeLessThanOrEqual(300);
    expect(blueskyLeadLinkEs(t, brief)).toEqual({ display: 'watchboard.dev/es/mexico/', url: 'https://watchboard.dev/es/mexico/?utm_source=bluesky_es&utm_medium=video&utm_campaign=daily-brief' });
    expect(blueskyLeadLinkEs(t, brief, 'progress')!.url).toContain('utm_campaign=progress-brief');
  });

  it('Bluesky: fits by dropping names and leads, never cutting a headline; null with no Spanish headline', () => {
    const long = { date: brief.date, trackers: [{ ...brief.trackers[0], headlineEs: `${'Una frase muy larga sobre el informe '.repeat(9).trim()}` }, brief.trackers[2]] };
    const t = buildBlueskyVideoTextEs(long)!;
    expect(graphemeLength(t)).toBeLessThanOrEqual(300);
    expect(t).toContain('Petro firma un decreto de emergencia económica.');
    expect(t).not.toContain('…');
    expect(buildBlueskyVideoTextEs({ date: brief.date, trackers: [brief.trackers[1]] })).toBeNull();
  });

  it('Telegram: Spanish title and date, /es/ links with telegram_es, Spanish headlines only, room for the Spanish label', () => {
    const c = buildTelegramVideoCaptionEs(brief, 'breaking')!;
    expect(c.split('\n')[0]).toBe('🔴 <b>Resumen diario de Watchboard</b> · 14 dic 2026');
    expect(c).toContain('<a href="https://watchboard.dev/es/mexico/?utm_source=telegram_es&amp;utm_medium=video&amp;utm_campaign=daily-brief">Mexico</a></b>: El Segundo Informe de Sheinbaum afirma una caída de 51% en homicidios.');
    expect(c).not.toMatch(/Ukraine|Russia|Daily brief/);
    const labelled = labelVideoCaption(c, 'es');
    expect(labelled).toContain(disclosureLine({ format: 'html', locale: 'es' }));
    expect(labelled.length).toBeLessThan(VIDEO_CAPTION_LIMIT * 2);
    expect(buildTelegramVideoCaptionEs({ date: brief.date, trackers: [brief.trackers[1]] })).toBeNull();
    expect(buildTelegramVideoCaptionEs(brief, 'progress')!.split('\n')[0]).toBe('🌱 <b>Resumen de avances de Watchboard</b> · 14 dic 2026');
  });

  it('helpers', () => {
    expect(listNamesEs(['A', 'B', 'C'])).toBe('A, B y C');
    expect(displayDateEs('2026-01-03')).toBe('3 ene 2026');
    expect(NOTHING_IN_SPANISH).toBe(4);
  });
});
