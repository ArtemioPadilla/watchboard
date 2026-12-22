import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BriefPlanSchema, DeepPlanSchema, type BriefPlan, type DeepPlan } from './types';
import { checkTranslations, dayEs, localizePlan, slotsOf, translationProblem, type Slot } from './localize';
import { captionChunks } from './timing';
import { fmtDay, shortDate } from './dates';
import { UI } from './l10n';

const read = (name: string) => JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));
const brief = BriefPlanSchema.parse(read('brief.json')) as BriefPlan;
const deep = DeepPlanSchema.parse(read('deepdive.json')) as DeepPlan;

const SPELT = { two: 'dos', three: 'tres', four: 'cuatro', five: 'cinco', six: 'seis', seven: 'siete', eight: 'ocho', nine: 'nueve', ten: 'diez' };

/** A stand-in translation: Spanish words, the same figures, within the length. */
const fake = (s: Slot) => {
  const figures = [...(s.text.match(/\d[\d,.]*\d|\d/g) ?? []), ...Object.entries(SPELT).flatMap(([en, es]) => (new RegExp(`\\b${en}\\b`, 'i').test(s.text) ? [es] : []))].join(' ');
  return (s.spoken ? `Según las autoridades, esto es lo que se sabe de la situación ${figures}.` : `Dato de prueba ${figures}`).trim();
};
const strings = (plan: BriefPlan | DeepPlan, over: Record<string, string> = {}) => ({ strings: { ...Object.fromEntries(slotsOf(plan).map((s) => [s.id, fake(s)])), ...over } });

describe('translationProblem', () => {
  const slot: Slot = { id: 'x', text: 'Strikes killed 10 people and injured 33, officials say', max: 90 };
  it('accepts a faithful translation', () => {
    expect(translationProblem(slot, 'Los ataques mataron a 10 personas e hirieron a 33, según autoridades')).toBeNull();
  });
  it('refuses a lost, changed or added figure', () => {
    expect(translationProblem(slot, 'Los ataques mataron a 10 personas, según autoridades')).toMatch(/lost/);
    expect(translationProblem(slot, 'Los ataques mataron a 12 personas e hirieron a 33')).toMatch(/lost/);
    expect(translationProblem(slot, 'Los 4 ataques mataron a 10 personas e hirieron a 33')).toMatch(/does not have/);
  });
  it('compares small numbers and spelt ones too', () => {
    const s: Slot = { id: 'x', text: 'Strike kills three and wounds 4 in Gaza', max: 90 };
    expect(translationProblem(s, 'Un ataque mata a tres personas y hiere a 4 en Gaza')).toBeNull();
    expect(translationProblem(s, 'Un ataque mata a 3 personas y hiere a cuatro en Gaza')).toBeNull();
    expect(translationProblem(s, 'Un ataque mata a ocho personas y hiere a 4 en Gaza')).toMatch(/lost: 3/);
    expect(translationProblem({ ...s, text: 'We cannot verify either account' }, 'No podemos verificar ninguna de las dos versiones')).toBeNull();
  });
  it('refuses English left in place, hype, a missing text and one too long', () => {
    expect(translationProblem(slot, slot.text)).toBeTruthy();
    expect(translationProblem(slot, '¡Los ataques mataron a 10 personas e hirieron a 33!')).toMatch(/banned/);
    expect(translationProblem(slot, '')).toBe('missing');
    expect(translationProblem({ ...slot, max: 20 }, 'Los ataques mataron a 10 personas e hirieron a 33')).toMatch(/≤ 20/);
  });
  it('writes the United States in full where it is read aloud', () => {
    const s: Slot = { id: 'a.say', text: 'He travels to the US.', max: 200, spoken: true };
    expect(checkTranslations([s], { strings: { 'a.say': 'El presidente viajará a los EE. UU.' } }).texts['a.say']).toBe('El presidente viajará a los Estados Unidos.');
  });
});

describe('localizePlan', () => {
  it('changes the words and nothing that carries the facts', () => {
    const { plan, problems } = localizePlan(brief, strings(brief));
    expect(problems).toEqual([]);
    const es = plan as BriefPlan;
    expect(BriefPlanSchema.safeParse(es).success).toBe(true);
    expect([es.lang, es.segments]).toEqual(['es', undefined]);
    es.stories.forEach((s, i) => {
      const en = brief.stories[i];
      expect([s.eventId, s.eventDate, s.source, s.cam, s.focus, s.place.lon, s.place.lat, s.kpi?.num]).toEqual([en.eventId, en.eventDate, en.source, en.cam, en.focus, en.place.lon, en.place.lat, en.kpi?.num]);
    });
  });

  it('drops a story it cannot say, and one whose caveat is lost, rather than show English', () => {
    expect((localizePlan(brief, strings(brief, { 's1.say': '' })).plan as BriefPlan).stories.map((s) => s.eventId)).toEqual(brief.stories.slice(1).map((s) => s.eventId));
    const i = brief.stories.findIndex((s) => s.caveat);
    expect(i).toBeGreaterThanOrEqual(0);
    expect((localizePlan(brief, strings(brief, { [`s${i + 1}.caveat`]: '' })).plan as BriefPlan).stories).toHaveLength(brief.stories.length - 1);
  });

  it('has no cut at all without a translation, or for a deep dive that lost its caveat', () => {
    expect(localizePlan(brief, null).plan).toBeNull();
    expect(localizePlan(deep, strings(deep, { 'caveat.say': '' })).plan).toBeNull();
    const { plan } = localizePlan(deep, strings(deep));
    expect(DeepPlanSchema.safeParse(plan).success).toBe(true);
    expect((plan as DeepPlan).scenes.map((s) => s.kind)).toEqual(deep.scenes.map((s) => s.kind));
  });
});

describe('Spanish on screen', () => {
  it('writes dates day first', () => {
    expect([dayEs('DEC 14'), shortDate('2026-01-09', 'es'), shortDate('2026-01-09')]).toEqual(['14 DIC', '9 ENE', 'JAN 9']);
    expect(fmtDay(Date.UTC(2026, 7, 3) / 86400000, 'es')).toBe('3 AGO');
  });

  it('never ends a caption on an article or a preposition', () => {
    const words = 'El almacén está en la Ciudad de Gaza y albergaba a varias familias desplazadas'.split(' ').map((w, i) => ({ w, s: i * 0.3, e: i * 0.3 + 0.28 }));
    for (const c of captionChunks(words, undefined, 'es').slice(0, -1)) expect(['el', 'la', 'en', 'de', 'y', 'a']).not.toContain(c[c.length - 1].w.toLowerCase());
  });

  // JavaScript's \b ends a word at an accented letter: "nó" would match /^n\b/.
  it('finds the turn to what is not known, not words that only start like it', () => {
    expect(['no', 'No,', 'aún', 'quién'].every((w) => UI.es.unknownSaid.test(w))).toBe(true);
    expect(['noticia', 'nómina', 'cómodo'].some((w) => UI.es.unknownSaid.test(w))).toBe(false);
  });
});
