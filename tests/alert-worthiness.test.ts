import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  alertWorthiness,
  MOMENTUM_MIN_SOURCES,
  trackerIdentityWords,
  worthinessSignals,
} from '../scripts/lib/alert-worthiness';
import { publicAlertGate } from '../scripts/hourly-light-scan';

/**
 * Real light-scan candidates, trimmed from the triage logs on the
 * `state/light-scan` branch: every candidate between 2026-12-02 and
 * 2026-12-16 that cleared the score, the substance gate and C-05 and would
 * have been posted (after cooldown and daily cap) before this gate existed,
 * plus the seven alerts actually sent on 2026-12-15/16. `becameEvent` says
 * whether a tracker event on the story appeared within 72 h (an event citing
 * the URL, a heavy-scan `update` verdict, or a same-story event); `evidence`
 * names it.
 */
interface Case {
  timestamp: string;
  candidate: { title: string; url: string; source?: string; feedOrigin?: string; timestamp?: string };
  tracker: { slug: string; name?: string; shortName?: string };
  sources: number;
  becameEvent: boolean;
  evidence: string[];
  sentOn20261215: boolean;
  expect: 'post' | 'withhold';
  sameStory?: Array<{ title: string; url: string; source?: string; timestamp?: string }>;
}
const fixture = JSON.parse(
  readFileSync(join(__dirname, 'fixtures', 'alert-worthiness', 'alerts-2026-12.json'), 'utf8'),
) as { cases: Case[] };
const cases = fixture.cases;
const sent = cases.filter((c) => c.sentOn20261215);
const byTitle = (start: string): Case => {
  const c = cases.find((x) => x.candidate.title.startsWith(start));
  if (!c) throw new Error(`fixture has no case starting "${start}"`);
  return c;
};
const judge = (c: Case) => alertWorthiness({ title: c.candidate.title, tracker: c.tracker, sources: c.sources });

describe('alertWorthiness on the alerts sent on 2026-12-15/16', () => {
  it('has the seven alerts the channel received', () => {
    expect(sent).toHaveLength(7);
  });

  it('withholds the Brazil "new framework for cooperation" alert: a meeting, not an event', () => {
    const w = judge(byTitle('Brazilian President Luiz Inacio Lula da Silva said Brazil, Canada and Mexico'));
    expect(w.worthy).toBe(false);
    if (!w.worthy) expect(w.reason).toMatch(/^statement or meeting without a hard event \(framework/);
  });

  it('withholds the Serbia follow-up whose only event word is the tracker\'s own subject ("blast")', () => {
    const c = byTitle('Serbian factory held explosives above permitted limit before deadly blast');
    const w = judge(c);
    expect(w.signals.eventWords).toEqual([]);
    expect(w.worthy).toBe(false);
    if (!w.worthy) expect(w.reason).toMatch(/^no hard event .* 2 independent source\(s\), 3 needed$/);
  });

  it.each([
    ['Sudan’s army bombs RSF military headquarters in Nyala', 'event "bombs"'],
    ['A military drone strike hit a paramilitary camp in Sudan', 'figure 160'],
    ['LNG tanker hit in Strait of Hormuz, Iran says two tankers struck naval mines', 'figure two'],
    ['Three Salvadoran soldiers killed in Haiti gang raid', 'figure three'],
    ['Israeli military says it struck Hezbollah infrastructure in eastern Lebanon', 'event "struck"'],
  ])('posts "%s" (%s)', (start, basis) => {
    const c = byTitle(start);
    const w = judge(c);
    expect(w.worthy).toBe(true);
    if (w.worthy) expect(w.basis).toBe(basis);
  });
});

describe('alertWorthiness on two weeks of real alerts (2026-12-02 – 2026-12-16)', () => {
  it.each(cases.map((c) => [c.candidate.title.slice(0, 80), c] as const))('%s', (_t, c) => {
    expect(judge(c).worthy ? 'post' : 'withhold').toBe(c.expect);
  });

  it('posts stories that became tracker events at a clearly higher rate than it withholds them', () => {
    const posted = cases.filter((c) => judge(c).worthy);
    const held = cases.filter((c) => !judge(c).worthy);
    const rate = (xs: Case[]) => xs.filter((c) => c.becameEvent).length / xs.length;
    expect(held.length).toBeGreaterThanOrEqual(10);
    expect(rate(posted)).toBeGreaterThan(rate(held) + 0.15);
  });
});

describe('worthinessSignals', () => {
  const serbia = { slug: 'serbia-explosives-factory-blast', name: 'Serbia Defence Factory Explosions Tracker', shortName: 'Serbia Factory Blasts' };

  it('drops the tracker\'s own name words from the event words, in any inflection', () => {
    expect(trackerIdentityWords(serbia).has('blast')).toBe(true);
    expect(trackerIdentityWords(serbia).has('explosion')).toBe(true);
    expect(worthinessSignals('EU calls for probe into Serbia arms factory blast', serbia).eventWords).toEqual([]);
    expect(worthinessSignals('Blast at Serbia explosives factory kills 11', serbia).eventWords).toEqual(['kills']);
  });

  it('counts figures but not years, dates, designators or numbers in the tracker\'s name', () => {
    const t = { slug: 'october-7-attack', name: 'October 7 Attack Tracker' };
    expect(worthinessSignals("Israel's new cabinet approves inquiry into 7 October 2023 attack", t).figures).toEqual([]);
    expect(worthinessSignals('US F-16 shot down on Dec 5 near the strait', { slug: 'x' }).figures).toEqual([]);
    expect(worthinessSignals('Drone strike kills at least 160 in Darfur', { slug: 'x' }).figures).toEqual(['160']);
    expect(worthinessSignals('Haiti evacuated thousands of people from Carrefour', { slug: 'x' }).figures).toEqual(['thousands']);
    expect(worthinessSignals('Detienen a dos alcaldes en Sinaloa', { slug: 'x' }).figures).toEqual(['dos']);
  });

  it('reads "won\'t" as no event and a reaction only when it leads the headline', () => {
    expect(worthinessSignals("Putin says Russia won't negotiate a limited ceasefire", { slug: 'x' }).eventWords).toEqual([]);
    expect(worthinessSignals('Kyiv car bomb kills general in attack Ukraine calls terrorism', { slug: 'x' }).reactionLead).toEqual([]);
    expect(worthinessSignals('Putin tells G20 Ukraine war is not an invasion as Burnham urges him to end killing', { slug: 'x' }).reactionLead)
      .toEqual(['tells', 'urges']);
  });

  it('reads "fire" and "launch" as events only where they report one (2026-12-16/17 withholds)', () => {
    const x = { slug: 'x' };
    // Withheld live, became tracker events.
    expect(worthinessSignals('North Korea fires short-range ballistic missiles off its west coast, Seoul says reut.rs/4jEBIe6', { slug: 'south-korea', name: 'Korea History Tracker', shortName: 'Korea' }).eventWords).toEqual(['fires']);
    expect(worthinessSignals("Iran says oil tankers on fire in Hormuz, announces new 'phase of management' - Reuters", { slug: 'iran-conflict', name: 'Iran Conflict Tracker' }).eventWords).toEqual(['fire']);
    expect(worthinessSignals('Gunmen opened fire on a bus in Kandahar', x).eventWords).toEqual(['fire']);
    expect(worthinessSignals('Russia launches drones and missiles at Kyiv overnight', x).eventWords).toEqual(['launches']);
    expect(worthinessSignals('Corea del Norte lanza misiles balísticos al mar', x).eventWords).toEqual(['lanza']);
    // Not events.
    for (const title of [
      'Gaza cease-fire holds for a third day',
      'Ceasefire talks resume in Cairo',
      'Prime minister under fire over budget leak',
      'Trump fires back at critics of Iran policy',
      'Army told to hold fire near the border',
      'Fire chief warns of a dry season',
      'EU launches probe into Chinese electric cars',
      'Lula said Brazil, Canada and Mexico launched a new framework for cooperation',
      'La inflación se dispara en Argentina',
    ]) expect(worthinessSignals(title, x).eventWords, title).toEqual([]);
    // A tracker named after fires does not count its own subject.
    expect(worthinessSignals('Fires spread north of Athens', { slug: 'greece-fires', name: 'Greece Fires Tracker' }).eventWords).toEqual([]);
  });

  it('flags retrospectives, quote-led reactions and colour pieces as features', () => {
    for (const title of [
      'Homes surrounded a Serbian explosives plant for decades. Then disaster struck',
      'In the absence of answers, rumours swirl over deadly Serbian explosion',
      "'Not an invasion': Putin defends Ukraine conflict, blasts western sanctions at G20 summit - The Times of India",
      'In December 2006, Mexican President Felipe Calderón launched a military offensive against drug cartels',
      'Full speech: Putin tells G20 Ukraine war was not an ‘invasion’ - Al Jazeera',
    ]) expect(worthinessSignals(title, { slug: 'x' }).feature, title).toBe(true);
    expect(worthinessSignals('Three Salvadoran soldiers killed in Haiti gang raid', { slug: 'haiti-collapse' }).feature).toBe(false);
  });
});

describe('alertWorthiness rules', () => {
  const t = { slug: 'x' };
  it('lets wide coverage carry a headline without an event word or figure', () => {
    const title = "Israel's new cabinet approves inquiry into the attack";
    expect(alertWorthiness({ title, tracker: t, sources: MOMENTUM_MIN_SOURCES - 1 }).worthy).toBe(false);
    expect(alertWorthiness({ title, tracker: t, sources: MOMENTUM_MIN_SOURCES }).worthy).toBe(true);
  });

  it('does not let coverage carry a meeting or a reaction', () => {
    expect(alertWorthiness({ title: 'Leaders launch new framework for cooperation at summit', tracker: t, sources: 5 }).worthy).toBe(false);
    expect(alertWorthiness({ title: 'Putin tells G20 the war is not an invasion', tracker: t, sources: 5 }).worthy).toBe(false);
  });

  it('reads "blames X for deadly strikes" as the strikes, not a reaction (Houthi media, 2026-12-19 20:31)', () => {
    const r = alertWorthiness({ title: 'Houthi-run media blames Saudi Arabia for deadly strikes on Yemen’s capital as fighting intensifies.', tracker: { slug: 'saudi-arabia' }, sources: 1 });
    expect(r).toMatchObject({ worthy: true, basis: 'event "deadly"' });
    // A blame about no happening stays a reaction; "deadly" alone is not an event word.
    expect(alertWorthiness({ title: 'Minister blames opposition for the crisis', tracker: t, sources: 1 }).worthy).toBe(false);
    expect(worthinessSignals('Factory held explosives above permitted limit before deadly blast', t).eventWords).toEqual(['blast']);
  });

  it('keeps a meeting headline that also reports a killing with a figure', () => {
    expect(alertWorthiness({ title: 'Strike kills 12 as summit opens in Doha', tracker: t, sources: 1 }).worthy).toBe(true);
  });
});

describe('publicAlertGate (the light scan\'s order: C-05, then worthiness)', () => {
  const gate = (c: Case) =>
    publicAlertGate({ ...c.candidate }, c.tracker, c.sameStory ?? [], new Date(c.timestamp));

  it('recounts the same independent sources the replay saw', () => {
    for (const c of sent) expect(gate(c).sources, c.candidate.title).toBe(c.sources);
  });

  it('writes the worthiness reason to the audit log for the Brazil alert, and nothing for Sudan or Hormuz', () => {
    expect(gate(byTitle('Brazilian President Luiz Inacio Lula')).withheld).toMatch(
      /^alert withheld: statement or meeting without a hard event \(framework, cooperation, meeting\)$/,
    );
    expect(gate(byTitle('Sudan’s army bombs RSF')).withheld).toBeUndefined();
    expect(gate(byTitle('A military drone strike hit a paramilitary camp')).withheld).toBeUndefined();
    expect(gate(byTitle('LNG tanker hit in Strait of Hormuz')).withheld).toBeUndefined();
  });

  it('posts the Kerch bridge strike reported by the Kyiv Post through Google News (withheld as tier 4 on 2026-12-18)', () => {
    const r = gate(byTitle('Russia’s Kerch Bridge Reportedly Struck'));
    expect(r.publisher).toMatchObject({ name: 'Kyiv Post', via: 'Google News', tier: 2 });
    expect(r.withheld).toBeUndefined();
  });

  it('applies C-05 first: a tier-4 lone publisher is withheld for its tier, whatever the headline', () => {
    const r = publicAlertGate(
      { title: 'Three Salvadoran soldiers killed in Haiti gang raid', url: 'https://t.me/someosint/123' },
      { slug: 'haiti-collapse', name: 'Haiti Collapse Tracker' },
      [],
    );
    expect(r.withheld).toMatch(/^alert withheld: @someosint \(Telegram\) is tier 4 with 0 independent source\(s\)$/);
  });
});

describe('alertWorthiness, week of 2026-12-14 – 21', () => {
  const lebanon = { slug: 'lebanon', name: 'Lebanon', shortName: 'Lebanon' };
  const yemen = { slug: 'yemen-conflict', name: 'Yemen Conflict', shortName: 'Yemen' };
  it('counts "one killed" as a figure, so a reaction-led headline with a death is not withheld (it became an event)', () => {
    const v = alertWorthiness({ title: 'Hezbollah chief vows ‘no limits’ as one killed at huge anti-government protest in Beirut', tracker: lebanon, sources: 1 });
    expect(v.worthy).toBe(true);
  });
  it('keeps "one of" and "no one" out of the figures', () => {
    expect(worthinessSignals('One of the parties vows to block the budget', lebanon).figures).toEqual([]);
    expect(worthinessSignals('Minister says no one will be spared, vows inquiry', lebanon).figures).toEqual([]);
  });
  it('reads "ablaze" as a happening', () => {
    expect(alertWorthiness({ title: 'Ship ablaze at Yemeni port after reported Saudi-led strike', tracker: yemen, sources: 1 }).worthy).toBe(true);
  });
});
