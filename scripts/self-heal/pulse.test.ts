import { describe, expect, it } from 'vitest';
import { buildCountryMatcher, countryTrackers, isClosedArc, type StateEntity } from './country-trackers';
import {
  PULSE_COOLDOWN_DAYS,
  PULSE_MISS_RETRIES,
  missedTriggers,
  titleWords,
  PULSE_DUE_SCORE,
  PULSE_SHRINK_SCORE,
  computeSignals,
  countryCoverageParagraph,
  decidePulse,
  effectiveInterval,
  nextStep,
  promptLine,
  type PulseDigest,
  type PulseEvent,
  type PulseTracker,
  type PulseTriageEntry,
} from './pulse';

const NOW = new Date('2026-12-17T14:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

const STATES: StateEntity[] = [
  {
    id: 'Q801',
    kind: 'state',
    iso2: 'IL',
    labels: { en: 'Israel', es: 'Israel', fr: 'Israël', pt: 'Israel' },
    aliases: { en: ['IL', 'State of Israel'] },
    demonyms: { en: ['Israeli', 'Israelis'], es: ['israelí'] },
  },
  { id: 'Q142', kind: 'state', iso2: 'FR', labels: { en: 'France', es: 'Francia' }, demonyms: { en: ['French'] } },
  { id: 'Q96', kind: 'state', iso2: 'MX', labels: { en: 'Mexico', es: 'México' }, demonyms: { en: ['Mexican'] } },
  { id: 'Q155', kind: 'state', iso2: 'BR', labels: { en: 'Brazil', es: 'Brasil' } },
];

const policy = (...escalation: number[]) => ({ updatePolicy: { escalation, quietThreshold: 0 } });

const TRACKERS: PulseTracker[] = [
  // A country tracker, last visited 25 days ago: the case of 2026-12-15..18.
  { slug: 'israel', status: 'active', country: 'IL', lastRun: daysAgo(25), ai: policy(30, 60, 90, 180, 365) },
  // Where the Israel news actually lands.
  { slug: 'israel-palestine', status: 'active', country: 'IL', lastRun: daysAgo(0.2), ai: policy(1, 1, 1, 7) },
  // A closed arc in the news: France is named, but the war ended in 1918.
  { slug: 'world-war-1', status: 'active', country: 'FR', endDate: '1918-11-11', lastRun: daysAgo(60), ai: policy(30, 60, 90) },
  // A tracker named after its country but marked closed by hand would also stay out.
  { slug: 'france', status: 'active', country: 'FR', lastRun: daysAgo(40), ai: { pulse: false, ...policy(7, 14, 30) } },
  // A quiet tracker: nothing names it.
  { slug: 'brazil', status: 'active', country: 'BR', lastRun: daysAgo(40), ai: policy(30, 60, 90) },
  { slug: 'mexico', status: 'active', country: 'MX', lastRun: daysAgo(20), ai: policy(14, 14, 30) },
];

function world(trackers: PulseTracker[] = TRACKERS) {
  const countryTrackerOf = countryTrackers(trackers, STATES);
  return { countryTrackerOf, countriesIn: buildCountryMatcher(STATES, new Set(countryTrackerOf.keys())) };
}

const ev = (slug: string, date: string, title: string, id = title): PulseEvent => ({ slug, date, id, title });
const light = (title: string, matchedTracker: string | null, decision = 'defer', confidence = 0.5, hoursAgo = 5, also?: string[]): PulseTriageEntry => ({
  timestamp: new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString(),
  scanType: 'light',
  decision,
  confidence,
  candidate: { title, url: `https://example.org/${encodeURIComponent(title)}`, matchedTracker, ...(also ? { alsoTrackers: also } : {}) },
});

const ISRAEL_NEWS: PulseEvent[] = [
  ev('israel-palestine', '2026-12-16', "Knesset dissolves; Israel heads to elections"),
  ev('israel-palestine', '2026-12-17', 'Israeli cabinet approves inquiry into October 7'),
  ev('gaza-war', '2026-12-15', 'Israeli strikes kill 12 in Gaza'),
  ev('october-7-attack', '2026-12-16', "Israel's new government sets up a state commission"),
  ev('lebanon-war-2026', '2026-12-17', 'Israeli drone strike in southern Lebanon'),
  ev('world-war-1', '2026-12-16', 'French archive opens Verdun files'),
  // Old: outside the 3-day window.
  ev('gaza-war', '2026-12-01', 'Israel and Hamas trade fire'),
];
const ISRAEL_LIGHT: PulseTriageEntry[] = [
  light('Israel seeks diplomatic reset under Eisenkot', 'israel-palestine', 'update', 0.95),
  light("Israelis hold rival rallies for and against Eisenkot's new government", null, 'discard', 0.26),
  light('Netanyahu vows to fight on as protest rocks Tel Aviv, Israel', null, 'discard', 0.26),
  light('Trump will host the new Israeli PM in Florida', null, 'discard', 0.26),
  light('Knesset votes on new Israeli coalition', 'israel', 'defer', 0.66),
  light('French farmers protest in Paris', 'france', 'defer', 0.6),
];

function decide(extra: { events?: PulseEvent[]; triage?: PulseTriageEntry[]; digests?: PulseDigest[]; trackers?: PulseTracker[]; cap?: number; scheduled?: string[] } = {}) {
  const trackers = extra.trackers ?? TRACKERS;
  const w = world(trackers);
  const signals = computeSignals({
    trackers,
    events: extra.events ?? ISRAEL_NEWS,
    triage: extra.triage ?? ISRAEL_LIGHT,
    digests: extra.digests ?? [],
    ...w,
    anchorTrackers: new Map(),
    entitiesIn: () => [],
    now: NOW,
  });
  return { signals, decision: decidePulse({ trackers, signals, scheduled: new Set(extra.scheduled ?? []), now: NOW, cap: extra.cap }) };
}

describe('country trackers', () => {
  it('a tracker named after its country is its country tracker; a story in that country is not', () => {
    const m = countryTrackers(TRACKERS, STATES);
    expect(m.get('IL')).toBe('israel');
    expect([...m.values()]).not.toContain('israel-palestine');
    expect([...m.values()]).not.toContain('world-war-1');
    // france is marked ai.pulse: false — a closed arc, so not a country tracker either.
    expect(m.has('FR')).toBe(false);
  });

  it('frozen, archived and closed trackers are never country trackers', () => {
    const t = (o: Partial<PulseTracker>): PulseTracker => ({ slug: 'israel', status: 'active', country: 'IL', ...o });
    expect(countryTrackers([t({ frozen: { since: '2026-12-01', reason: 'x' } })], STATES).size).toBe(0);
    expect(countryTrackers([t({ status: 'archived' })], STATES).size).toBe(0);
    expect(countryTrackers([t({ endDate: '2020-01-01' })], STATES).size).toBe(0);
    expect(isClosedArc({ endDate: '1918-11-11' })).toBe(true);
    expect(isClosedArc({ ai: { pulse: false } })).toBe(true);
    expect(isClosedArc({})).toBe(false);
  });

  it('finds countries by name, demonym and possessive, in title order, and not inside "New Mexico"', () => {
    const m = buildCountryMatcher(STATES);
    expect(m("Israel's government falls; Mexican peso slides")).toEqual(['IL', 'MX']);
    expect(m('Israeli strikes kill 12')).toEqual(['IL']);
    expect(m('Gobierno israelí aprueba')).toEqual(['IL']);
    expect(m('FERC OKs gas pipeline for New Mexico data center')).toEqual([]);
    expect(m('Israelite kings')).toEqual([]);
    expect(m('ISRAEL in capitals')).toEqual([]);
  });
});

describe('activity pulse decision', () => {
  it('pulls a country tracker in the news forward, leaves a closed arc and a quiet tracker alone', () => {
    const { signals, decision } = decide();
    const israel = signals.get('israel')!;
    expect(israel.score).toBeGreaterThanOrEqual(PULSE_DUE_SCORE);
    expect(israel.counts.crossEvents).toBe(5); // the 2026-12-01 event is outside the window
    expect(decision.due).toEqual(['israel']);
    const e = decision.entries.find((x) => x.slug === 'israel')!;
    expect(e.action).toBe('due');
    expect(e.headlines.length).toBeGreaterThan(0);
    expect(decision.entries.find((x) => x.slug === 'world-war-1')).toBeUndefined();
    expect(decision.entries.find((x) => x.slug === 'france')).toBeUndefined();
    expect(decision.entries.find((x) => x.slug === 'brazil')).toBeUndefined();
  });

  it('a tracker the cadence already selects is not pulled again', () => {
    expect(decide({ scheduled: ['israel'] }).decision.due).toEqual([]);
  });

  it('a tracker visited within the cooldown is held, not pulled (its cadence shrinks instead)', () => {
    const trackers = TRACKERS.map((t) => (t.slug === 'israel' ? { ...t, lastRun: daysAgo(PULSE_COOLDOWN_DAYS - 1) } : t));
    // Its last run recorded the dissolution the others filed: the cooldown holds.
    const own = ev('israel', '2026-12-16', 'Knesset dissolves itself, Israel heads to early elections');
    const { signals, decision } = decide({ trackers, events: [...ISRAEL_NEWS, own] });
    expect(signals.get('israel')!.triggers.recorded).toBeGreaterThan(0);
    expect(decision.due).toEqual([]);
    expect(decision.entries.find((x) => x.slug === 'israel')).toMatchObject({ action: 'held' });
  });

  it('a run that recorded none of the events pulling it does not hold the tracker (israel, 2026-12-19)', () => {
    const trackers = TRACKERS.map((t) => (t.slug === 'israel' ? { ...t, lastRun: daysAgo(0.9) } : t));
    // The manual run added two archaeology finds and nothing about the government.
    const own = [ev('israel', '2026-12-16', 'Hasmonean coin hoard found near Modiin'), ev('israel', '2026-12-17', 'Byzantine oil lamp unearthed in Galilee')];
    const { signals, decision } = decide({ trackers, events: [...ISRAEL_NEWS, ...own] });
    expect(signals.get('israel')!.triggers).toEqual({ recorded: 0, total: 5 });
    expect(decision.due).toEqual(['israel']);
    expect(decision.entries.find((x) => x.slug === 'israel')!.reason).toMatch(/recorded none of the 5 event\(s\) naming it \(cooldown waived\)/);
  });

  it('the waiver is bounded: not for a run hours old, not once spent this cooldown window', () => {
    const at = (d: number) => TRACKERS.map((t) => (t.slug === 'israel' ? { ...t, lastRun: daysAgo(d) } : t));
    const w = (d: number, pulls: number) => {
      const trackers = at(d);
      const { signals } = decide({ trackers });
      return decidePulse({ trackers, signals, scheduled: new Set(), now: NOW, recentPulls: new Map([['israel', pulls]]) });
    };
    expect(w(0.2, 0).due).toEqual([]);
    expect(w(1, PULSE_MISS_RETRIES).due).toEqual(['israel']);
    expect(w(1, PULSE_MISS_RETRIES + 1).due).toEqual([]);
    expect(w(1, PULSE_MISS_RETRIES + 1).entries.find((x) => x.slug === 'israel')).toMatchObject({ action: 'held' });
  });

  it('a tracker with no event of another tracker naming it is never waived', () => {
    expect(missedTriggers({ triggers: { recorded: 0, total: 0 } }, 3, 0)).toBe(false);
    expect(missedTriggers({ triggers: { recorded: 1, total: 4 } }, 3, 0)).toBe(false);
    expect(missedTriggers({ triggers: { recorded: 0, total: 4 } }, 3, 0)).toBe(true);
  });

  it('titleWords folds case, diacritics and plurals and drops short and stop words', () => {
    expect([...titleWords('Israël’s Knesset votes on the new coalitions after talks')].sort()).toEqual(['coalition', 'israel', 'knesset', 'talk', 'vote']);
  });

  it('caps the pulls a night, strongest first; the rest are held', () => {
    const events: PulseEvent[] = [
      ...ISRAEL_NEWS,
      ...Array.from({ length: 4 }, (_, i) => ev('sheinbaum-presidency', '2026-12-17', `Mexico announces measure ${i}`)),
      ...Array.from({ length: 4 }, (_, i) => ev('usmca-trade-rupture', '2026-12-16', `Mexican exports fall ${i}`)),
    ];
    const triage = [...ISRAEL_LIGHT, light('Mexico storm', 'mexico', 'update', 0.9)];
    const both = decide({ events, triage, cap: 8 }).decision;
    expect(both.due.sort()).toEqual(['israel', 'mexico']);
    const one = decide({ events, triage, cap: 1 }).decision;
    expect(one.due).toHaveLength(1);
    const strongest = both.entries.filter((e) => e.action === 'due').sort((a, b) => b.score - a.score)[0].slug;
    expect(one.due).toEqual([strongest]);
    const held = one.entries.find((e) => e.action === 'held')!;
    expect(held.reason).toMatch(/over the nightly cap \(1\)/);
    expect(decide({ events, triage, cap: 0 }).decision.due).toEqual([]);
  });

  it('a moderate signal only shrinks the cadence', () => {
    const triage = [light('Brazil holds rates', 'brazil', 'defer', 0.5), light('Brazil floods', 'brazil', 'defer', 0.5), light('Brazil vote', 'brazil', 'defer', 0.5), light('Brazil strike', 'brazil', 'defer', 0.5)];
    const { signals, decision } = decide({ triage, events: [] });
    expect(signals.get('brazil')!.score).toBeGreaterThanOrEqual(PULSE_SHRINK_SCORE);
    expect(signals.get('brazil')!.score).toBeLessThan(PULSE_DUE_SCORE);
    expect(decision.entries.find((e) => e.slug === 'brazil')).toMatchObject({ action: 'shrink' });
    expect(decision.due).toEqual([]);
  });

  it('a breaking update of its own, or of a typed sibling, is a strong signal', () => {
    const trackers = TRACKERS.map((t) => (t.slug === 'brazil' ? { ...t, related: [{ slug: 'mexico', relation: 'context' }] } : t));
    const digests: PulseDigest[] = [
      { slug: 'brazil', date: '2026-12-16', title: 'Breaking: Brazil court rules', source: 'breaking' },
      { slug: 'brazil', date: '2026-12-17', title: 'Breaking: Brazil cabinet resigns', source: 'breaking' },
      { slug: 'mexico', date: '2026-12-17', title: 'Breaking: Mexico tariff', source: 'breaking' },
      { slug: 'brazil', date: '2026-12-17', title: 'Nightly digest', source: 'nightly' },
    ];
    const { signals, decision } = decide({ trackers, digests, events: [], triage: [] });
    expect(signals.get('brazil')!.counts).toMatchObject({ ownBreaking: 2, relatedBreaking: 1 });
    expect(decision.due).toContain('brazil');
  });

  it('the prompt says why the run happened, lists what other trackers recorded with their sources, and asks for the national-level ones', () => {
    const events = [{ ...ISRAEL_NEWS[0], url: 'https://www.reuters.com/x', source: 'Reuters' }, ...ISRAEL_NEWS.slice(1)];
    const { decision } = decide({ events });
    const line = promptLine(decision, 'israel');
    expect(line).toMatch(/^WHY THIS RUN: pulled forward by the activity pulse/);
    // Sourced events of other trackers come first, with date, tracker and link.
    const items = line.split('\n').filter((l) => l.startsWith('- ['));
    expect(items[0]).toMatch(/^- \[2026-12-1\d · recorded by (israel-palestine|gaza-war|october-7-attack|lebanon-war-2026)\] /);
    expect(line).toContain("- [2026-12-16 · recorded by israel-palestine] Knesset dissolves; Israel heads to elections — Reuters: https://www.reuters.com/x");
    expect(line).toMatch(/government change, an election/);
    expect(line).toMatch(/update the hero\/meta headline/);
    expect(line).toMatch(/Do not let archaeology, culture or other slow-moving items crowd it out/);
    expect(promptLine(decision, 'gaza-war')).toBe('WHY THIS RUN: the tracker is due on its regular cadence.');
    expect(promptLine(null, 'israel')).toBe('WHY THIS RUN: the tracker is due on its regular cadence.');
  });

  it('the prompt context reaches back to the last run for the milestone, national politics first and in order', () => {
    const older: PulseEvent[] = [
      // 10 days old, outside the 3-day signal window, no country name in the title:
      // it reaches israel's prompt because israel-palestine is set in IL and it is political.
      { slug: 'israel-palestine', date: '2026-12-07', id: 'sworn', title: 'Eisenkot wins confidence vote and is sworn in as prime minister', type: 'political', url: 'https://example.org/sworn' },
      { slug: 'israel-palestine', date: '2026-12-08', id: 'raid', title: 'Troops raid a refugee camp', type: 'military' },
    ];
    const base = decide();
    const { signals, decision } = decide({ events: [...ISRAEL_NEWS, ...older] });
    // The score is the 3-day signal: the older events do not change it.
    expect(signals.get('israel')!.score).toBe(base.signals.get('israel')!.score);
    const ctx = signals.get('israel')!.context;
    expect(ctx[0]).toMatchObject({ title: 'Eisenkot wins confidence vote and is sworn in as prime minister', via: 'national politics in IL' });
    expect(ctx.map((h) => h.title)).not.toContain('Troops raid a refugee camp');
    expect(promptLine(decision, 'israel').split('\n')[2]).toBe('- [2026-12-07 · recorded by israel-palestine] Eisenkot wins confidence vote and is sworn in as prime minister — https://example.org/sworn');
    // Nothing before the last run: a tracker visited yesterday gets only what came after.
    const visited = TRACKERS.map((t) => (t.slug === 'israel' ? { ...t, lastRun: daysAgo(1) } : t));
    expect(decide({ trackers: visited, events: [...ISRAEL_NEWS, ...older] }).signals.get('israel')!.context.map((h) => h.date).every((d) => d >= '2026-12-16')).toBe(true);
  });

  it('a tracker the cadence (or a manual run) selected still gets the headlines in its prompt', () => {
    const { decision } = decide({ scheduled: ['israel'] });
    expect(decision.due).toEqual([]);
    expect(decision.entries.find((e) => e.slug === 'israel')).toMatchObject({ action: 'scheduled' });
    expect(promptLine(decision, 'israel')).toMatch(/^WHY THIS RUN: due on its cadence, and its subject was in the news[\s\S]*Knesset dissolves/);
  });

  it('the present-day paragraph names the country and outranks a history-only systemPrompt', () => {
    const p = countryCoverageParagraph('Israel');
    expect(p).toMatch(/^PRESENT-DAY COVERAGE: this is the tracker of Israel\./);
    expect(p).toMatch(/this paragraph wins/);
  });
});

describe('adaptive cadence', () => {
  const esc = [1, 1, 3, 7, 14, 30];

  it('a visit that found news resets to the first step; a quiet one climbs', () => {
    expect(nextStep(4, esc, { visited: true, productive: true })).toMatchObject({ step: 0 });
    expect(nextStep(2, esc, { visited: true, productive: false })).toMatchObject({ step: 3 });
    expect(nextStep(5, esc, { visited: true, productive: false })).toMatchObject({ step: 5 }); // ceiling
  });

  it('a pulse restarts the escalation from its first step, whatever the visit finds', () => {
    expect(nextStep(5, esc, { visited: true, productive: false, pulse: 'due' })).toMatchObject({ step: 1 });
    expect(nextStep(5, esc, { visited: true, productive: true, pulse: 'due' })).toMatchObject({ step: 0 });
    // Without the pulse the same quiet visit would have stayed at the ceiling.
    expect(nextStep(5, esc, { visited: true, productive: false }).step).toBe(5);
  });

  it('a busy world moves an unvisited tracker one step down, never below the floor; a quiet one stays', () => {
    expect(nextStep(4, esc, { visited: false, pulse: 'shrink' })).toMatchObject({ step: 3 });
    expect(nextStep(4, esc, { visited: false, pulse: 'held' })).toMatchObject({ step: 3 });
    expect(nextStep(0, esc, { visited: false, pulse: 'shrink' })).toMatchObject({ step: 0 });
    expect(nextStep(4, esc, { visited: false, pulse: null })).toMatchObject({ step: 4, reason: '' });
  });

  it('eligibility reads the cadence step first, the update-log quiet runs otherwise', () => {
    const t = { ai: policy(30, 60, 90, 180, 365) };
    expect(effectiveInterval(t, undefined, 4)).toBe(365);
    expect(effectiveInterval(t, { step: 0, intervalDays: 30, floorDays: 30, ceilingDays: 365, since: '', reason: '' }, 4)).toBe(30);
    expect(effectiveInterval(t, { step: 99, intervalDays: 0, floorDays: 30, ceilingDays: 365, since: '', reason: '' }, 0)).toBe(365);
    expect(effectiveInterval({ ai: { updateIntervalDays: 3 } }, undefined, 9)).toBe(3);
  });
});
