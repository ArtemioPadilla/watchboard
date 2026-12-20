/**
 * A throwaway repository root for the dated-statement tests: two states, two
 * people, one bank, one tracker with events, political.json and a KPI.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const ISRAEL = 'Q801';
export const MEXICO = 'Q96';

function write(root: string, rel: string, data: unknown, raw = false): void {
  const p = join(root, rel);
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, raw ? String(data) : JSON.stringify(data, null, 2) + '\n');
}

export interface FixtureOpts {
  political?: unknown[];
  events?: Record<string, unknown[]>;
  kpis?: unknown;
  temporal?: 'live' | 'historical';
}

export function makeRoot(opts: FixtureOpts = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'statements-'));
  write(root, 'ontology/entities/states.json', {
    version: 1,
    kind: 'state',
    entities: [
      { id: ISRAEL, kind: 'state', iso2: 'IL', labels: { en: 'Israel', es: 'Israel' }, aliases: { en: ['State of Israel'] }, demonyms: { en: ['Israeli'] } },
      { id: MEXICO, kind: 'state', iso2: 'MX', labels: { en: 'Mexico', es: 'México' }, aliases: { en: ['United Mexican States'] }, demonyms: { en: ['Mexican'] } },
    ],
  });
  write(root, 'ontology/entities/persons.json', {
    version: 1,
    kind: 'person',
    entities: [
      { id: 'Q43723', kind: 'person', labels: { en: 'Benjamin Netanyahu' }, countries: [ISRAEL] },
      { id: 'Q796885', kind: 'person', labels: { en: 'Gadi Eisenkot' }, countries: [ISRAEL] },
    ],
  });
  write(root, 'ontology/statements/subjects.json', {
    version: 1,
    subjects: [{ id: 'local:banxico', kind: 'centralBank', country: MEXICO, labels: { en: 'Bank of Mexico', es: 'Banco de México' }, aliases: ['Banxico', 'Bank of Mexico'], rateName: 'overnight rate' }],
  });
  write(root, 'ontology/statements/kpi-map.json', { version: 1, kpis: [{ tracker: 'israel-watch', kpiId: 'banxico-rate', subject: 'local:banxico', property: 'policyRate' }] });
  write(root, 'trackers/israel-watch/tracker.json', { slug: 'israel-watch', status: 'active', temporal: opts.temporal ?? 'live', country: 'IL' });
  const events = opts.events ?? {
    '2026-12-10': [
      {
        id: 'eisenkot-sworn-in',
        year: 'Dec 10, 2026',
        title: "Gadi Eisenkot is sworn in as Israel's prime minister, ending Netanyahu's tenure",
        detail: 'The Knesset approved the government 61-59.',
        sources: [
          { name: 'Times of Israel', tier: 2, url: 'https://www.timesofisrael.com/eisenkot-sworn-in/' },
          { name: 'Haaretz', tier: 2, url: 'https://www.haaretz.com/eisenkot/' },
        ],
      },
    ],
    '2026-11-05': [
      {
        id: 'banxico-cut',
        year: 'Nov 5, 2026',
        title: 'Banxico cuts its benchmark rate 25bp to 6.25%',
        detail: 'The board voted 3-2.',
        sources: [{ name: 'Reuters', tier: 2, url: 'https://www.reuters.com/markets/banxico-cut/' }],
      },
      {
        id: 'weak-claim',
        year: 'Nov 5, 2026',
        title: 'Banxico cuts its benchmark rate to 6.00%, posts say',
        detail: '',
        sources: [{ name: 'X post', tier: 4, url: 'https://x.com/someone/status/1' }],
      },
    ],
  };
  for (const [day, list] of Object.entries(events)) write(root, `trackers/israel-watch/data/events/${day}.json`, list);
  write(
    root,
    'trackers/israel-watch/data/political.json',
    opts.political ?? [
      { id: 'netanyahu', name: 'Benjamin Netanyahu', role: 'Prime Minister of Israel (2022–present)', avatar: 'il', initial: 'N', quote: 'q', lastUpdated: '2026-11-01' },
      { id: 'eisenkot', name: 'Gadi Eisenkot', role: 'Prime Minister of Israel (since December 2026)', avatar: 'il', initial: 'E', quote: 'q', lastUpdated: '2026-12-11' },
      { id: 'herzog', name: 'Isaac Herzog', role: 'President of Israel (2021–present)', avatar: 'il', initial: 'H', quote: 'q' },
    ],
  );
  write(
    root,
    'trackers/israel-watch/data/kpis.json',
    opts.kpis ??
      '[\n  {\n    "id": "banxico-rate",\n    "label": "Banxico Policy Rate",\n    "value": "6.50%",\n    "color": "blue",\n    "source": "Banco de M\\u00e9xico, Aug 6",\n    "contested": false,\n    "delta": "held",\n    "lastUpdated": "2026-08-06T14:00:00Z"\n  },\n  {"id": "other", "label": "Other", "value": "1", "color": "red", "source": "s", "contested": false}\n]',
    typeof opts.kpis === 'undefined',
  );
  return root;
}
