import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vocabularyJson from '../../../ontology/event-types.json';
import {
  EVENT_TYPES,
  EVENT_TYPE_LOCALES,
  EventTypesFileSchema,
  OTHER_TYPE_ID,
  eventTypeBadge,
  eventTypeGroupLabel,
  eventTypeLabel,
  getEventType,
  normalizeRawType,
  resolveTypeId,
  typeIdFor,
  validTypeIds,
  type EventTypesFile,
} from './event-types';
import { collectRawTypes } from '../../../scripts/ontology/map-event-types';

/** PLOVER's sixteen event types (Halterman et al., the CAMEO successor). */
const PLOVER = new Set([
  'AGREE', 'CONSULT', 'SUPPORT', 'CONCEDE', 'COOPERATE', 'AID', 'RETREAT', 'REQUEST',
  'ACCUSE', 'REJECT', 'THREATEN', 'PROTEST', 'SANCTION', 'MOBILIZE', 'COERCE', 'ASSAULT',
]);

const label = (en: string) => ({ en, es: en, fr: en, pt: en });
const mini = (aliases: Record<string, string> = {}): EventTypesFile =>
  EventTypesFileSchema.parse({
    version: 1,
    description: 'test',
    groups: [
      { id: 'diplomacy', label: label('Diplomacy'), definition: 'Diplomacy in general.' },
      { id: 'other', label: label('Other'), definition: 'Nothing fits.' },
    ],
    types: [
      { id: 'diplomacy.talks', group: 'diplomacy', plover: ['CONSULT'], label: label('Talks'), definition: 'Negotiations, meetings, summits.' },
      { id: 'other', group: 'other', plover: [], label: label('Other'), definition: 'None of the types above fits.' },
    ],
    aliases,
  });

describe('normalizeRawType', () => {
  // mcp/lib.ts carries a copy of this function; its test asserts the same cases.
  it('lowercases, trims and collapses whitespace', () => {
    expect(normalizeRawType('  Diplomatic  ')).toBe('diplomatic');
    expect(normalizeRawType('Peace\t Talks')).toBe('peace talks');
    expect(normalizeRawType('MILITARY-OP')).toBe('military-op');
  });
});

describe('typeIdFor', () => {
  const v = mini({ diplomatic: 'diplomacy.talks', 'peace process': 'diplomacy' });

  it('is case- and whitespace-insensitive', () => {
    expect(typeIdFor('diplomatic', v)).toBe('diplomacy.talks');
    expect(typeIdFor('  DIPLOMATIC ', v)).toBe('diplomacy.talks');
    expect(typeIdFor('Peace   Process', v)).toBe('diplomacy');
  });

  it('maps a type id written as raw text to itself, but not a bare group name', () => {
    expect(typeIdFor('diplomacy.talks', v)).toBe('diplomacy.talks');
    expect(typeIdFor('Other', v)).toBe('other');
    expect(typeIdFor('diplomacy', v)).toBeUndefined();
  });

  it('is undefined for unmapped, empty or non-string input; resolveTypeId makes that `other`', () => {
    for (const raw of ['never-seen', '', '   ', undefined, null, 42, 'constructor', '__proto__', 'toString']) {
      expect(typeIdFor(raw, v)).toBeUndefined();
      expect(resolveTypeId(raw, v)).toBe(OTHER_TYPE_ID);
    }
  });
});

describe('labels and badge', () => {
  it('label a type, its group, and a group used as a type id', () => {
    expect(eventTypeLabel('diplomacy.talks', 'en')).toBe('Talks');
    expect(eventTypeLabel('diplomacy.talks', 'es')).toBe('Negociaciones');
    expect(eventTypeGroupLabel('diplomacy.talks', 'fr')).toBe('Diplomatie');
    expect(eventTypeLabel('diplomacy', 'pt')).toBe('Diplomacia');
    expect(getEventType('diplomacy')?.group).toBe('diplomacy');
    expect(eventTypeLabel('conflict.assault', 'xx')).toBe('Attack'); // unknown locale → English
    expect(eventTypeLabel('no.such')).toBe('no.such');
  });

  it('the badge shows the group label and keeps the raw text in the tooltip', () => {
    const v = mini({ diplomatic: 'diplomacy.talks' });
    expect(eventTypeBadge('Diplomatic', 'en', v)).toEqual({ id: 'diplomacy.talks', text: 'Diplomacy', title: 'Talks · Diplomatic' });
    expect(eventTypeBadge('weird-new-type', 'en', v)).toEqual({ id: 'other', text: 'Other', title: 'Other · weird-new-type' });
  });
});

describe('EventTypesFileSchema', () => {
  it('accepts the committed vocabulary', () => {
    expect(() => EventTypesFileSchema.parse(vocabularyJson)).not.toThrow();
  });

  it('rejects an alias to an unknown id, a non-normalised key, a duplicate id and a missing `other`', () => {
    const ok = mini();
    const bad = (patch: (f: EventTypesFile) => void) => {
      const f = structuredClone(ok);
      patch(f);
      return EventTypesFileSchema.safeParse(f).success;
    };
    expect(bad(() => {})).toBe(true);
    expect(bad((f) => (f.aliases.x = 'diplomacy.nope'))).toBe(false);
    expect(bad((f) => (f.aliases['Diplomatic'] = 'diplomacy.talks'))).toBe(false);
    expect(bad((f) => f.types.push({ ...f.types[0] }))).toBe(false);
    expect(bad((f) => (f.types = f.types.filter((t) => t.id !== 'other')))).toBe(false);
    expect(bad((f) => (f.types[0].group = 'politics'))).toBe(false);
  });

  it('has ~20 types, every one labelled in en/es/fr/pt, PLOVER codes from PLOVER only', () => {
    expect(EVENT_TYPES.types.length).toBeGreaterThanOrEqual(18);
    expect(EVENT_TYPES.types.length).toBeLessThanOrEqual(25);
    for (const t of [...EVENT_TYPES.types, ...EVENT_TYPES.groups]) {
      for (const l of EVENT_TYPE_LOCALES) expect(t.label[l], `${t.id} ${l}`).toBeTruthy();
    }
    for (const t of EVENT_TYPES.types) for (const code of t.plover) expect(PLOVER.has(code), `${t.id} ${code}`).toBe(true);
    // Every PLOVER type has a home in the vocabulary.
    expect(new Set(EVENT_TYPES.types.flatMap((t) => t.plover))).toEqual(PLOVER);
  });
});

describe('corpus coverage (ON-01 acceptance)', () => {
  it('every raw type of every event in trackers/ resolves to a type id through an alias', () => {
    const stats = collectRawTypes(path.join(process.cwd(), 'trackers'));
    expect(stats.size).toBeGreaterThan(250);
    const unmapped = [...stats.values()].filter((s) => typeIdFor(s.key) === undefined).map((s) => `${s.key} (${s.count})`);
    expect(unmapped, 'run npx tsx scripts/ontology/map-event-types.ts').toEqual([]);
    const ids = validTypeIds();
    for (const s of stats.values()) expect(ids.has(typeIdFor(s.key)!)).toBe(true);
  }, 60_000);

  it('the audit agrees with the aliases it explains', () => {
    const auditPath = path.join(process.cwd(), 'ontology', 'event-types-audit.json');
    const audit = JSON.parse(fs.readFileSync(auditPath, 'utf8')) as {
      threshold: number;
      model: { model: string; baseRevision?: string } | null;
      lowConfidence: string[];
      decisions: Array<{ raw: string; typeId: string; level: string; confidence: number; groupP: number; choice: string; top2: unknown[] }>;
    };
    expect(audit.threshold).toBe(0.6);
    expect(audit.model?.model).toBeTruthy();
    expect(audit.model?.baseRevision).toBeTruthy();
    for (const d of audit.decisions) {
      expect(EVENT_TYPES.aliases[d.raw], d.raw).toBe(d.typeId);
      if (d.level === 'type') expect(d.confidence).toBeGreaterThanOrEqual(audit.threshold);
      if (d.level === 'group') {
        expect(d.confidence).toBeLessThan(audit.threshold);
        expect(d.groupP).toBeGreaterThanOrEqual(audit.threshold);
        expect(d.choice.startsWith(`${d.typeId}.`)).toBe(true);
      }
      if (d.level === 'other') expect(d.typeId).toBe(OTHER_TYPE_ID);
    }
    const low = audit.decisions.filter((d) => d.level === 'other').map((d) => d.raw);
    for (const raw of low) expect(audit.decisions.find((d) => d.raw === raw)!.confidence).toBeLessThan(audit.threshold);
    expect(audit.lowConfidence).toEqual(low);
    for (const d of audit.decisions.filter((x) => audit.lowConfidence.includes(x.raw))) expect(d.top2.length).toBe(2);
  });
});
