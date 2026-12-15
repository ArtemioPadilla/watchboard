import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TrackerConfigSchema } from '../../src/lib/tracker-config';
import { KpiSchema } from '../../src/lib/schemas';
import {
  TEMPLATE_DIR,
  TRACKER_TEMPLATE_KINDS,
  type TrackerTemplate,
  assertTemplateFilled,
  calendarKpis,
  getPath,
  instantiateTemplate,
  leftoverMarkers,
  loadTemplate,
  parseTemplate,
  pickTemplateKind,
  renderTemplateBrief,
  scaffoldFiles,
  unfilledFields,
} from './tracker-templates';

const templates = TRACKER_TEMPLATE_KINDS.map(k => loadTemplate(k));

/** What an agent does with the brief: every fill path given a real value. */
function filled(t: TrackerTemplate, slug = 'test-shock'): Record<string, any> {
  const c = instantiateTemplate(t, { slug, startDate: '2026-12-01', status: 'draft' }) as Record<string, any>;
  c.name = 'Test Shock 2026';
  c.shortName = 'Test Shock';
  c.description = 'A test story in Chocó, Colombia.';
  c.tags = ['Chocó', 'Colombia'];
  c.region = 'south-america';
  c.country = 'CO';
  c.map.bounds = { lonMin: -78, lonMax: -75.3, latMin: 2.8, latMax: 6.8 };
  c.map.center = { lon: -76.4, lat: 4.6 };
  c.globe.cameraPresets = { overview: { lon: -76.4, lat: 4.6, alt: 700000, pitch: -90, heading: 0, label: 'Chocó' } };
  c.politicalAvatars = ['co-gov', 'military', 'intl', 'other'];
  c.ai.systemPrompt = c.ai.systemPrompt.replace(/^FILL:.*$/m, 'The story: a test event in Chocó, Colombia, since 1 Dec 2026.');
  c.ai.searchContext = 'Chocó Colombia test December 2026';
  c.ai.coordValidation = { lonMin: -79, lonMax: -74.3, latMin: 1.8, latMax: 7.8 };
  return c;
}

describe('template files', () => {
  it('are exactly the four kinds, one file each', () => {
    const files = readdirSync(TEMPLATE_DIR).filter(f => f.endsWith('.json')).sort();
    expect(files).toEqual([...TRACKER_TEMPLATE_KINDS].map(k => `${k}.json`).sort());
  });

  it('live outside trackers/, which ~75 scripts and every workflow glob walk', () => {
    expect(TEMPLATE_DIR.split(/[\\/]/)[0]).not.toBe('trackers');
  });

  for (const t of templates) {
    describe(t.kind, () => {
      it('passes TrackerConfigSchema as written and once instantiated', () => {
        expect(TrackerConfigSchema.safeParse(t.tracker).success).toBe(true);
        const c = instantiateTemplate(t, { slug: 'x-y', startDate: '2026-12-01', status: 'active' });
        const parsed = TrackerConfigSchema.parse(c);
        expect(parsed.status).toBe('active');
        expect(parsed.template).toEqual({ kind: t.kind, version: t.version });
      });

      it('uses the shortest cadence the pipeline supports while the story is hot', () => {
        const ai = t.tracker.ai as Record<string, any>;
        expect(ai.updateIntervalDays).toBe(1);
        // The nightly is daily (escalation entries are whole days, minimum 1)
        // and the hourly act job takes any active tracker on every item.
        expect(ai.updatePolicy.escalation.slice(0, 5)).toEqual([1, 1, 1, 1, 1]);
        expect(ai.updatePolicy.quietThreshold).toBe(0);
        expect(t.tracker.temporal).toBe('live');
      });

      it('has backfill targets for every enabled section it seeds', () => {
        const ai = t.tracker.ai as Record<string, any>;
        for (const s of ['timeline', 'mapPoints', 'kpis']) expect(ai.backfillTargets[s], s).toBeGreaterThan(0);
        expect(ai.enabledSections).toContain('timeline');
      });

      it('has a nav entry for each section that renders one, and unique ids', () => {
        const sections = t.tracker.sections as string[];
        const nav = (t.tracker.navSections as { id: string }[]).map(n => n.id);
        const want: Record<string, string> = {
          timeline: 'sec-timeline', map: 'sec-map', military: 'sec-military', casualties: 'sec-humanitarian',
          economic: 'sec-economic', claims: 'sec-contested', political: 'sec-political',
        };
        for (const s of sections) if (want[s]) expect(nav, s).toContain(want[s]);
        expect(nav.length).toBe(sections.filter(s => want[s]).length);
        const cats = (getPath(t.tracker, 'map.categories') as { id: string }[]).map(c => c.id);
        expect(new Set(cats).size).toBe(cats.length);
        expect(cats.length).toBeGreaterThanOrEqual(3);
      });

      it('has a KPI skeleton of ids and labels, no values, one calendar KPI', () => {
        const ids = t.kpis.map(k => k.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(t.kpis.filter(k => k.dayCounter)).toHaveLength(1);
        for (const k of t.kpis) expect(Object.keys(k)).not.toContain('value');
      });

      it('lists every placeholder as unfilled until a topic supplies it', () => {
        const c = instantiateTemplate(t, { slug: 'x-y', startDate: '2026-12-01', status: 'draft' });
        expect(unfilledFields(c, t)).toEqual(t.fill.map(f => f.path));
        expect(() => assertTemplateFilled(c)).toThrow(/still holds .* template placeholders.*map\.bounds/);
      });

      it('accepts the config once every fill path is supplied', () => {
        const c = filled(t);
        expect(unfilledFields(c, t)).toEqual([]);
        expect(leftoverMarkers(c)).toEqual([]);
        expect(() => assertTemplateFilled(c)).not.toThrow();
        expect(TrackerConfigSchema.safeParse(c).success).toBe(true);
      });

      it('scaffolds data files that pass the data schemas, with no lastRun', () => {
        const files = scaffoldFiles(t, { slug: 'x-y', startDate: '2026-12-01', status: 'draft' }, new Date('2026-12-09T12:00:00Z'));
        for (const [p, body] of Object.entries(files)) expect(() => JSON.parse(body), p).not.toThrow();
        const kpis = JSON.parse(files[join('trackers', 'x-y', 'data', 'kpis.json')]);
        expect(kpis).toHaveLength(1);
        expect(KpiSchema.parse(kpis[0]).value).toBe('9');
        expect(JSON.parse(files[join('trackers', 'x-y', 'data', 'update-log.json')])).toEqual({ tracker: 'x-y', sections: {} });
        expect(Object.keys(files).some(p => p.endsWith('meta.json'))).toBe(false);
      });

      it('briefs the agent with every fill path and the KPI skeleton', () => {
        const brief = renderTemplateBrief(t, 'x-y');
        expect(brief.startsWith(`TEMPLATE: ${t.kind} v${t.version}`)).toBe(true);
        for (const f of t.fill) expect(brief).toContain(`- ${f.path}: `);
        for (const k of t.kpis.filter(k => !k.dayCounter)) expect(brief).toContain(`- ${k.id} "${k.label}"`);
        expect(brief).toContain('Never estimate');
      });
    });
  }
});

describe('parseTemplate', () => {
  const raw = () => JSON.parse(readFileSync(join(TEMPLATE_DIR, 'war.json'), 'utf8'));

  it('rejects a tracker that fails TrackerConfigSchema', () => {
    const r = raw();
    r.tracker.sections = ['hero', 'military-ops'];
    expect(() => parseTemplate(r)).toThrow(/tracker\.sections/);
  });

  it('rejects a mismatched kind, slug or status', () => {
    expect(() => parseTemplate(raw(), 'disaster')).toThrow(/named disaster\.json/);
    const r = raw();
    r.tracker.slug = 'war';
    r.tracker.status = 'active';
    expect(() => parseTemplate(r)).toThrow(/template-war.*draft/);
  });

  it('rejects unknown top-level keys', () => {
    expect(() => parseTemplate({ ...raw(), extra: 1 })).toThrow();
  });
});

describe('pickTemplateKind', () => {
  const e = (suggestedDomain: string, suggestedName: string, summary = '', extra: Record<string, unknown> = {}) => ({
    suggestedDomain, suggestedName, suggestedSlug: suggestedName.toLowerCase().replace(/\W+/g, '-'), triggerEvent: { summary }, ...extra,
  });

  it('honours an explicit template field', () => {
    expect(pickTemplateKind(e('science', 'Comet', '', { template: 'disaster' }))).toBe('disaster');
    expect(pickTemplateKind(e('conflict', 'X', '', { template: 'nonsense' }))).toBe('war');
  });

  it('maps the stories the hourly scan has proposed before', () => {
    expect(pickTemplateKind(e('disaster', 'Bangkok Floods 2026'))).toBe('disaster');
    expect(pickTemplateKind(e('security', 'Poland Political Crisis'))).toBe('political-crisis');
    expect(pickTemplateKind(e('governance', 'Paraguay Peña Impeachment', 'Congress votes to impeach President Peña'))).toBe('political-crisis');
    expect(pickTemplateKind(e('conflict', 'Israel–Hezbollah War 2026'))).toBe('war');
    expect(pickTemplateKind(e('security', 'Russia Biolab Incident 2026'))).toBeNull();
    expect(pickTemplateKind(e('science', 'Interstellar Comet 3I/ATLAS'))).toBeNull();
  });

  it('puts the hazard first, then elections, then crises before war', () => {
    expect(pickTemplateKind(e('conflict', 'Gaza flooding', 'Floods hit displacement camps'))).toBe('disaster');
    expect(pickTemplateKind(e('governance', 'Brazil 2026', 'Runoff between Lula and Tarcísio'))).toBe('election');
    expect(pickTemplateKind(e('conflict', 'Niger coup', 'Soldiers detain the president in a coup'))).toBe('political-crisis');
    expect(pickTemplateKind(e('conflict', 'Sudan', 'RSF offensive on El Fasher; clashes and airstrikes'))).toBe('war');
    expect(pickTemplateKind(e('', 'Terremoto en Oaxaca', 'Un sismo de magnitud 7.4'))).toBe('disaster');
    expect(pickTemplateKind(e('', 'Elecciones en Honduras', 'Segunda vuelta'))).toBe('election');
  });

  it('survives garbage', () => {
    expect(pickTemplateKind(undefined)).toBeNull();
    expect(pickTemplateKind('war')).toBeNull();
    expect(pickTemplateKind({ suggestedDomain: 42 })).toBeNull();
  });
});

describe('leftoverMarkers / calendarKpis', () => {
  it('finds a placeholder left anywhere, by path', () => {
    expect(leftoverMarkers({ a: { b: ['ok', 'FILL: x'] } })).toEqual(['a.b[1]']);
  });

  it('counts day 1 on the start date', () => {
    const [k] = calendarKpis(templates[0], '2026-12-09', new Date('2026-12-09T03:00:00Z'));
    expect(k.value).toBe('1');
    expect(k.source).toBe('Since Dec 9, 2026');
  });
});
