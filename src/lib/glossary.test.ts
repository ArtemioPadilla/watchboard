import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import { GLOSSARY, glossarist, inScope, type Explained, type GlossPart } from './glossary';

const terms = (parts: GlossPart[]) => parts.filter((p): p is Explained => typeof p !== 'string').map((p) => p.text);
const whole = (parts: GlossPart[]) => parts.map((p) => (typeof p === 'string' ? p : p.text)).join('');

describe('the glossary file', () => {
  const topics = readdirSync('trackers');
  it('has both languages, one sentence each, and no id twice', () => {
    expect(new Set(GLOSSARY.map((e) => e.id)).size).toBe(GLOSSARY.length);
    for (const e of GLOSSARY) {
      expect(e.en.terms.length + e.es.terms.length, e.id).toBeGreaterThan(0);
      for (const w of [e.en, e.es]) {
        expect(w.name, e.id).toMatch(/\S/);
        expect(w.note, e.id).toMatch(/^[\p{Lu}"0-9].*[."]$/u);
        expect(w.note.length, e.id).toBeLessThanOrEqual(120);
      }
      expect(Boolean(e.topics && e.except), e.id).toBe(false);
    }
  });
  it('limits entries only to topics that exist', () => {
    const unknown = GLOSSARY.flatMap((e) => [...(e.topics ?? []), ...(e.except ?? [])].filter((t) => !topics.includes(t)).map((t) => `${e.id}: ${t}`));
    expect(unknown).toEqual([]);
  });
  it('never gives one acronym two meanings in the same topic', () => {
    const twice: string[] = [];
    for (const topic of [...topics, 'a-topic-of-tomorrow']) for (const lang of ['en', 'es'] as const) {
      const seen = new Map<string, string>();
      for (const e of GLOSSARY) if (inScope(e, topic)) for (const t of e[lang].terms) {
        if (seen.has(t)) twice.push(`${topic} ${lang} ${t}: ${seen.get(t)}, ${e.id}`);
        seen.set(t, e.id);
      }
    }
    expect(twice).toEqual([]);
  });
});

describe('glossarist', () => {
  it('explains an acronym the first time only, across the texts of a page', () => {
    const g = glossarist('en', 'sudan-conflict');
    const first = g('The RSF took the town; the RSF denied it.');
    expect(first).toEqual(['The ', { id: 'rsf-sudan', text: 'RSF', name: 'Rapid Support Forces', note: expect.any(String) }, ' took the town; the RSF denied it.']);
    expect(g('The RSF again.')).toEqual(['The RSF again.']);
  });
  it('reads the same letters by the topic', () => {
    const name = (topic: string) => (glossarist('en', topic)('per RSF')[1] as Explained).name;
    expect(name('sudan-conflict')).toBe('Rapid Support Forces');
    expect(name('pakistan')).toBe('Resilience and Sustainability Facility');
    expect(name('argentina')).toBe('Reporters Without Borders');
  });
  it('takes plurals, possessives and compounds, and never a piece of a longer code', () => {
    const say = (text: string, topic = 'ukraine-war') => terms(glossarist('en', topic)(text));
    expect(say("Three MEPs, NATO's chief and a CIA-backed group")).toEqual(['MEP', 'NATO', 'CIA']);
    expect(say('CAR-T, IRIS-T, FLA-JNIM and MEPS', 'sahel-insurgency')).toEqual([]);
    expect(say('a PD-L1 inhibitor', 'cancer-breakthroughs')).toEqual(['PD-L1']);
    expect(say('see OKO.press and @FIFA, www.FDA.gov')).toEqual([]);
  });
  it('leaves a line in capitals alone, where WHO is a pronoun', () => {
    expect(terms(glossarist('en', 'mencho-cjng')('SUSPECT WHO FLED: the WHO says'))).toEqual(['WHO']);
    expect(terms(glossarist('en', 'mencho-cjng')('FBI, DEA and CIA agents'))).toEqual(['FBI', 'DEA', 'CIA']);
  });
  it('uses the acronyms of the text and the words of the page', () => {
    expect(terms(glossarist('es', 'brazil')('La OMS y la OTAN'))).toEqual(['OMS', 'OTAN']);
    // An English text on a Spanish page: English acronyms, explained in Spanish and marked as such.
    const [, who] = glossarist('es', 'brazil')('The WHO said', { lang: 'en' }) as [string, Explained];
    expect(who).toMatchObject({ text: 'WHO', name: 'Organización Mundial de la Salud', lang: 'es' });
    expect(glossarist('es', 'brazil')('La OMS', { lang: undefined })[1]).not.toHaveProperty('lang');
  });
  it('keeps every character of the text, and says nothing in French or Portuguese', () => {
    const text = 'JNIM-led raid (FAMa, UN) — MOU signed; $GDP "NATO".';
    expect(whole(glossarist('en', 'sahel-insurgency')(text))).toBe(text);
    expect(glossarist('fr', 'france')("L'OTAN et l'AIEA")).toEqual(["L'OTAN et l'AIEA"]);
    expect(glossarist('en')('')).toEqual([]);
  });
  it('NPR is money in Nepal and a radio network elsewhere', () => {
    expect(glossarist('es', 'nepal-china-flash-floods')('724 mil millones de NPR')[1]).toMatchObject({ name: 'Rupia nepalí' });
    expect(glossarist('es', 'iran-conflict')('informó NPR')[1]).toMatchObject({ name: 'National Public Radio' });
  });
  it('drops a name that only repeats the acronym', () => {
    expect(glossarist('en', 'russia')('per TASS')[1]).toEqual({ id: 'tass', text: 'TASS', note: "Russia's state news agency." });
  });
});
