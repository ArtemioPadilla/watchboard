import { describe, expect, it } from 'vitest';
import type { Edition, Upcoming } from '../../src/lib/edition.js';
import { englishProblem, judgeTexts, smallNumbers, unknownNames, WHY } from './judge.js';

const story = (tracker: string) => ({
  tracker, eventId: `${tracker}-1`, day: '2026-12-21', kind: 'disaster.hazard', conflict: false, outlets: 6,
  title: { en: 'Paraguay floods linked to El Niño kill 25 and displace more than 34,000 families' },
  text: { en: 'Rains raised the flow of the Paraguay and Paraná rivers and overwhelmed flood defences. The flooding has killed 25 people and displaced more than 34,000 families.' },
  sources: [{ name: 'El Comercio', url: 'https://elcomercio.pe/x', tier: 2 }],
});
const draft: Edition = {
  version: 1, date: '2026-12-22', generatedAt: '2026-12-22T11:50:00Z', next: [], considered: 181,
  stories: [story('super-el-nino-2026'), story('b'), story('c')],
  provenance: { method: 'heuristic', generatedAt: '2026-12-22T11:50:00Z', pipeline: 'edition' },
};
const corpus = new Map([['super-el-nino-2026/super-el-nino-2026-1', JSON.stringify({
  ...story('super-el-nino-2026').title, context: { before: [{ day: '2026-12-13', title: 'Ecuador declares 90-day national emergency over El Niño rains; 75 dead since August' }] },
})]]);
const good = {
  tracker: 'super-el-nino-2026', eventId: 'super-el-nino-2026-1',
  titleEs: 'Las inundaciones por El Niño en Paraguay dejan 25 muertos y más de 34,000 familias desplazadas',
  textEs: 'Las lluvias elevaron el caudal de los ríos Paraguay y Paraná y rebasaron las defensas. Las inundaciones dejan 25 muertos y más de 34,000 familias desplazadas.',
  whyEn: 'Paraguay is the second country in the region with dozens of deaths from this El Niño, after Ecuador, where 75 have died since August.',
  whyEs: 'Paraguay es el segundo país de la región con decenas de muertos por este El Niño, después de Ecuador, donde han muerto 75 personas desde agosto.',
};
const upcoming: Upcoming[] = [{ day: '2026-12-24', tracker: 'russia', eventId: 'r1', eventDay: '2026-12-20', sentence: 'Russian Defence Ministry announces three holiday pauses in hostilities, adding Dec 24-26' }];
const judge = (over: Partial<typeof good> = {}, next: unknown[] = []) => judgeTexts(draft, { stories: [{ ...good, ...over }], next }, corpus, upcoming);

describe('judgeTexts', () => {
  it('takes a faithful translation and a grounded reason', () => {
    const { edition } = judge();
    expect(edition.stories[0]).toMatchObject({ title: { es: good.titleEs }, text: { es: good.textEs }, why: { en: good.whyEn, es: good.whyEs } });
  });

  it('never lets the session touch the stories, their order or their English', () => {
    const { edition } = judgeTexts(draft, { stories: [{ ...good, title: { en: 'Other' }, sources: [] }, { tracker: 'new', eventId: 'new-1', titleEs: 'x' }] }, corpus, []);
    expect(edition.stories.map((s) => [s.tracker, s.title.en, s.text.en, s.sources])).toEqual(draft.stories.map((s) => [s.tracker, s.title.en, s.text.en, s.sources]));
  });

  it.each([
    ['a figure the English does not have', { textEs: good.textEs.replace('25 muertos', '52 muertos') }],
    ['a text that is still English', { textEs: draft.stories[0].text.en }],
    ['no title', { titleEs: '' }],
    ['a number in words the English does not have', { textEs: `${good.textEs} Hay cuatro regiones afectadas.` }],
  ])('leaves the whole Spanish out with %s', (_, over) => {
    const { edition, refused } = judge(over);
    expect(edition.stories[0].title.es).toBeUndefined();
    expect(edition.stories[0].text.es).toBeUndefined();
    expect(refused.map((r) => r.where)).toContain('super-el-nino-2026/super-el-nino-2026-1 · Spanish');
  });

  it.each([
    ['a figure not in the data', 'It is the worst flood in Paraguay in 140 years and the toll of the whole season.', /140/],
    ['a name nobody mentioned', 'The floods cut the road that carries soy from Paraguay to the port of Rosario.', /Rosario/],
    ['a count of its own', 'Paraguay is the third country of the region with dozens of deaths in this season.', /counts nobody stated: 3/],
    ['a rank nobody stated', 'The floods in Paraguay are the worst since the ones that Ecuador had in August.', /rank nobody stated: worst/],
    ['a prediction', 'The floods in Paraguay will certainly become the deadliest of the whole season.', /predicts/],
    ['two sentences', 'Paraguay has seen floods since August. The defences were overwhelmed by the rivers.', /one sentence/],
    ['a question', 'Why do the floods in Paraguay matter to people who live in the rest of the region?', /question/],
    ['the pipeline', 'Watchboard has logged several floods in Paraguay and Ecuador since the month of August.', /pipeline/],
  ])('refuses a reason with %s', (_, whyEn, why) => {
    const { edition, refused } = judge({ whyEn });
    expect(edition.stories[0].why).toBeUndefined();
    expect(refused.find((r) => r.where.endsWith('why'))?.reason).toMatch(why);
    expect(edition.stories[0].title.es).toBe(good.titleEs);
  });

  it('keeps the reason in English when its Spanish adds a number', () => {
    expect(judge({ whyEs: good.whyEs.replace('75', '750') }).edition.stories[0].why).toEqual({ en: good.whyEn });
  });

  it('takes only the dates it offered, once each', () => {
    const n = { day: '2026-12-24', tracker: 'russia', eventId: 'r1', en: 'The first of three holiday pauses announced by Russia is due to begin.', es: 'Debe empezar la primera de las tres pausas navideñas que anunció Rusia.' };
    const { edition, refused } = judge({}, [n, n, { ...n, day: '2026-12-25' }, { ...n, tracker: 'ukraine' }]);
    expect(edition.next).toEqual([{ day: '2026-12-24', tracker: 'russia', eventId: 'r1', eventDay: '2026-12-20', text: {
      en: 'The first of three holiday pauses announced by Russia is due to begin', es: 'Empezará la primera de las tres pausas navideñas que anunció Rusia',
    } }]);
    expect(refused.filter((r) => r.where.startsWith('next')).map((r) => r.reason)).toEqual(['twice', 'not one of the dates offered', 'not one of the dates offered']);
  });

  it.each([null, 'text', [], { stories: 'x', next: 3 }, { stories: [null, 4] }])('goes out as chosen when the session wrote %o', (raw) => {
    const { edition, accepted } = judgeTexts(draft, raw, corpus, upcoming);
    expect(accepted).toBe(0);
    expect(edition).toEqual(draft);
  });
});

describe('the title and the reason of the French and Portuguese home pages', () => {
  const own = {
    titleFr: 'Les inondations liées à El Niño font 25 morts et plus de 34 000 familles déplacées au Paraguay',
    whyFr: 'Le Paraguay est le deuxième pays de la région à compter des dizaines de morts à cause de cet El Niño, après l’Équateur, où 75 personnes sont mortes depuis août.',
    titlePt: 'Enchentes ligadas ao El Niño deixam 25 mortos e mais de 34.000 famílias deslocadas no Paraguai',
    whyPt: 'O Paraguai é o segundo país da região com dezenas de mortos neste El Niño, depois do Equador, onde 75 pessoas morreram desde agosto.',
  };
  const story0 = (over = {}) => { const { edition, refused } = judgeTexts(draft, { stories: [{ ...good, ...own, ...over }] }, corpus, []); return { s: edition.stories[0], refused }; };

  it('are kept when they say the same', () => {
    const { s } = story0();
    expect(s.title).toMatchObject({ fr: own.titleFr, pt: own.titlePt });
    expect(s.why).toMatchObject({ en: good.whyEn, fr: own.whyFr, pt: own.whyPt });
  });

  it.each([
    ['a figure of its own', { titleFr: own.titleFr.replace('25', '52') }, 'fr'],
    ['a thousand that is another', { titlePt: own.titlePt.replace('34.000', '43.000') }, 'pt'],
    ['Spanish where Portuguese was asked', { titlePt: good.titleEs }, 'pt'],
    ['English', { titleFr: draft.stories[0].title.en }, 'fr'],
  ] as const)('go without that language with %s, and the others stay', (_, over, locale) => {
    const { s } = story0(over);
    expect(s.title[locale]).toBeUndefined();
    expect(s.why?.[locale]).toBeUndefined();
    expect(s.title[locale === 'fr' ? 'pt' : 'fr']).toBeDefined();
    expect(s.title.es).toBe(good.titleEs);
  });

  it('a reason in another language never stands without the English one', () => {
    expect(story0({ whyEn: '' }).s.why).toBeUndefined();
  });
});

describe('grounding', () => {
  it('a demonym is grounded by its country, and accents do not matter', () => {
    expect(unknownNames('The Ukrainian army and the Parana river', 'Ukraine and the Paraná')).toEqual([]);
    expect(unknownNames('A vote in Bolivia', 'Ukraine')).toEqual(['Bolivia']);
  });
  it('a count or a rank the data states passes; months and "the Strait" name nobody', () => {
    expect(englishProblem('It is the third attack in the Strait of Hormuz since February, a record.', 'Hormuz: 3 attacks, a record, 2026-02-11', WHY)).toBeNull();
    expect(unknownNames('It ends in February', 'It ends in March')).toEqual(['February']);
  });
  it('numbers written as words count as numbers, in both languages', () => {
    expect([...smallNumbers('Cuatro muertos, 7 heridos y la tercera noche; el 2026-12-05 hubo 40')]).toEqual([4, 7, 3]);
  });
});
