import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildKeywordIndices, headlineKind, routeCandidate } from '../src/lib/keyword-match';
import { buildTitleMatcher, titleEntities } from '../scripts/lib/entity-anchors';
import { loadCatalog } from '../scripts/ontology/extract-entities';
import { headlineLang } from '../scripts/lib/alert-format';
import { alertWorthiness, refersBack } from '../scripts/lib/alert-worthiness';
import { alertTitle, publicAlertGate, rehome } from '../scripts/hourly-light-scan';
import { buildToldIndex, type FiledEvent } from '../scripts/lib/told-stories';
import { alertSeverity, buildAlertsFile } from '../src/lib/alerts-file';
import { sameTopicElsewhere, topicKeyOf } from '../scripts/lib/topic-key';
import type { TriageLogEntry } from '../scripts/hourly-types';

const DIR = join(__dirname, 'fixtures', 'scan-scoring');
const read = (f: string) => JSON.parse(readFileSync(join(DIR, f), 'utf8'));
interface Row {
  id: string; at: string; title: string; source: string; sourceTier?: 1 | 2 | 3;
  expected: { lang: 'en' | 'es' | null; verdict: 'alert' | 'queue' | 'language' | 'no-name' | 'colour'; trackers: string[] };
}
const { alerts } = read('alerts-2026-12c.json') as { alerts: Row[] };
const idx = buildKeywordIndices([...read('corpus.json'), ...read('alerts-2026-12.json').extraCorpus]);
const matcher = buildTitleMatcher(loadCatalog(join(__dirname, '..', 'ontology', 'entities')));
const route = (r: Pick<Row, 'title' | 'source' | 'sourceTier'>) => routeCandidate(
  { title: r.title, url: '', source: r.source, timestamp: '', matchedTracker: null, feedOrigin: 'rss', sourceTier: r.sourceTier },
  idx, titleEntities(matcher, r.title));
const of = (words: string) => alerts.find((a) => a.title.includes(words))!;

/** The site reading of 24 Dec 2026, plan 7.1: one row per alert found wrong, and the good ones beside them. */
describe('alerts of 17–24 Dec 2026', () => {
  it.each(alerts.map((a) => [a.id, a] as const))('%s: language, topic and whether it may be public', (_, a) => {
    expect(headlineLang(a), a.title).toBe(a.expected.lang);
    const r = route(a);
    if (a.expected.verdict !== 'language') expect(a.expected.trackers, a.title).toContain(r.tracker);
    const worthy = alertWorthiness({ title: a.title, tracker: { slug: r.tracker }, sources: 1 }).worthy;
    const verdict = !a.expected.lang ? 'language' : r.decision !== 'alert' ? 'queue' : !alertTitle(a) ? 'no-name' : worthy ? 'alert' : 'colour';
    expect(verdict, a.title).toBe(a.expected.verdict);
  });

  it('a short title in Portuguese says it by its account', () => {
    expect(headlineLang({ title: 'Jorge Viana deve assumir Meio Ambiente de Lula 4', source: 'bsky:folha.com', language: 'pt' })).toBeNull();
    expect(headlineLang({ title: 'Russians attack Kyiv with ballistic missiles - Українська правда', source: 'google-news-en' })).toBe('en');
  });

  it('a post that never names its subject is replaced by the headline of the article it links', () => {
    const post = of('disaster at the plant').title;
    expect(refersBack(post)).toBe(true);
    expect(alertTitle({ title: post, articleTitle: 'Death toll in Serbian explosives plant blast rises to 20' })).toBe('Death toll in Serbian explosives plant blast rises to 20');
    for (const ok of ['The death toll from a series of huge blasts at an explosives factory outside Serbia\'s capital has climbed to 20', 'The Philippine Senate convened for voting', 'Death toll rises to 42']) {
      expect(refersBack(ok), ok).toBe(false);
    }
  });

  it('a death without an age is no alert of a security topic either, a violent one is', () => {
    const at = (title: string) => route({ title, source: 'google-news-mx', sourceTier: 2 });
    expect(at('Muere Daniel Betancourth, cantante de La Voz Ecuador - El Financiero').decision).not.toBe('alert');
    expect(headlineKind('Lebanon’s ex-PM among more than 50 accused of murder over Beirut blast')).toBe('domestic');
  });
});

const ev = (tracker: string, date: string, title: string, urls: string[] = [], detail?: string): FiledEvent =>
  ({ tracker, id: title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40), date, title, urls, ...(detail ? { detail } : {}) });

describe('what the topics already have (told-stories)', () => {
  const events = [
    ev('hormuz-food-security-crisis', '2026-12-23', 'IRGC says three tankers exploded after hitting mines in the Strait of Hormuz, Euronews reports'),
    ev('spacex-history', '2026-12-23', 'SpaceX says it slowed Starlink in Ukraine in October over unauthorized drone use', [],
      'SpaceX acknowledged on December 23 that it had throttled the speed of its Starlink service in Ukraine earlier this year, an episode that Ukrainian officials say hampered the ability of Kyiv to fight against Russian attacks.'),
    ev('lebanon', '2026-12-22', 'Lebanon accuses more than 50 former officials of murder in Beirut port blast indictments, Jerusalem Post reports'),
    ev('serbia-explosives-factory-blast', '2026-12-22', 'Serbian factory blast death toll rises to 20, interior minister says'),
    ev('gaza-war', '2026-12-19', "Two Palestinians killed in Israeli airstrike on house in Gaza's Maghazi refugee camp"),
    ev('iran-conflict', '2026-12-20', 'Iran says two oil tankers hit sea mines in the Strait of Hormuz, citing Anadolu Agency', ['https://www.aa.com.tr/en/x/1?utm=1']),
  ];
  // The rest of the day's headlines: what makes "Gaza" common and "Starlink" rare.
  const log = [...read('candidates.json').candidates, ...read('alerts-2026-12b.json').alerts, ...alerts].map((c: Row, i: number) => ({ title: c.title, url: `https://n.test/${i}` }));
  const told = buildToldIndex(events, log);
  const at = (iso: string, title: string, prefer?: string, url = 'https://x.test/a', days?: number) =>
    told.match({ title, url }, { now: new Date(iso), prefer, days })?.event;

  it('the three tankers and Starlink were told hours before', () => {
    expect(at('2026-12-24T04:15:00Z', 'IRGC says three tankers exploded after hitting mines in Hormuz', 'iran-conflict', undefined, 1)?.tracker).toBe('hormuz-food-security-crisis');
    expect(at('2026-12-24T02:30:00Z', "SpaceX has acknowledged it throttled the speed of its Starlink service in Ukraine earlier this year, an episode that drew criticism that the company was impeding Kyiv's ability to fight against Russian attacks.", 'spacex-history', undefined, 1)?.tracker).toBe('spacex-history');
  });

  it('the Beirut port indictment lives in lebanon, and the alert follows it', () => {
    const c = of('ex-PM among more than 50');
    const home = told.match({ title: c.title, url: 'https://x.test/b' }, { now: new Date(c.at), prefer: 'lebanon-war-2026' });
    expect(home?.event.tracker).toBe('lebanon');
    const moved = rehome({ ...route(c), tracker: 'lebanon-war-2026', alsoTrackers: [] }, home);
    expect(moved).toMatchObject({ tracker: 'lebanon', alsoTrackers: ['lebanon-war-2026'] });
  });

  it('a higher toll and another strike are news', () => {
    expect(at('2026-12-23T04:00:00Z', 'Serbian factory blast death toll rises to 23, interior minister says')).toBeUndefined();
    expect(at('2026-12-20T09:00:00Z', 'Israeli forces kill 11 in Gaza, winter cold-related death toll increases', 'gaza-war')).toBeUndefined();
  });

  it('the same article is the same fact, whatever the words', () => {
    expect(at('2026-12-21T09:00:00Z', 'Mines keep ships away', undefined, 'https://aa.com.tr/en/x/1')?.tracker).toBe('iran-conflict');
  });

  it('a told fact is not alerted, and the log says where it is', () => {
    const c = of('IRGC says three tankers');
    const gate = publicAlertGate({ title: c.title, url: 'https://bsky.app/profile/euronews.com/post/1' }, { slug: 'hormuz-food-security-crisis' }, [], new Date(c.at),
      told.match({ title: c.title, url: '' }, { now: new Date(c.at), days: 1 }));
    expect(gate.withheld).toMatch(/already told \(hormuz-food-security-crisis\/.*2026-12-23\)/);
  });

  it('two topics do not alert the same words twice', () => {
    expect(sameTopicElsewhere(topicKeyOf('IRGC says three tankers exploded after hitting mines in Hormuz'), topicKeyOf('Three tankers exploded in Hormuz after hitting mines'))).toBe(true);
    expect(sameTopicElsewhere(topicKeyOf('Israeli strike kills three in central Gaza'), topicKeyOf('Israeli strike kills two in southern Lebanon near the border'))).toBe(false);
  });
});

describe('the alerts list', () => {
  const NOW = new Date('2026-12-24T19:00:00Z');
  const entry = (title: string, tracker: string, score: number, url: string, hoursAgo = 1): TriageLogEntry => ({
    timestamp: new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString(),
    candidate: { title, url, source: 'aljazeera', timestamp: '', matchedTracker: tracker, feedOrigin: 'rss', sourceTier: 2 },
    decision: 'update', reason: '', confidence: score, model: null, scanType: 'light',
  });

  it('"critical" is for something that happened', () => {
    expect(alertSeverity(of('more parishioners').title, 'ukraine-war', 0.954, 2)).toBe('elevated');
    expect(alertSeverity('Ukrainians relieved as 48-hour Christmas ceasefire begins', 'ukraine-war', 0.95, 2)).toBe('elevated');
    expect(alertSeverity('Two killed, several injured in car explosion in Syria’s Damascus', 'syria', 0.95, 2)).toBe('critical');
  });

  it('one news is one row with one severity, whatever topic it was matched to', () => {
    const title = 'Israeli strike kills two in Gaza as children&#x27;s hospital generator fails';
    const f = buildAlertsFile([entry(title, 'gaza-war', 0.75, 'https://a.test/1', 1), entry(`${title} https://aje.news/nx`, 'israel-palestine', 0.953, 'https://a.test/2', 2)], NOW);
    expect(f.entries).toHaveLength(1);
    expect(f.entries[0]).toMatchObject({ tracker: 'gaza-war', also: ['israel-palestine'], severity: 'critical' });
    expect(f.entries[0].title).toContain("children's");
  });

  it('says how far back it reaches once it is cut, and links the event that tells it', () => {
    const many = Array.from({ length: 70 }, (_, i) => entry(`Alpha${i} beta${i} gamma${i} delta${i} dies`, 'syria', 0.9, `https://a.test/${i}`, i / 10));
    expect(buildAlertsFile(many, NOW).coveredHours).toBe(5);
    const one = buildAlertsFile([entry('Two killed in Damascus', 'syria', 0.9, 'https://a.test/x')], NOW, new Set(), () => '/syria/events/2026-12-24-x/');
    expect(one).toMatchObject({ coveredHours: 72, entries: [{ resolved: true, eventPath: '/syria/events/2026-12-24-x/' }] });
  });
});
