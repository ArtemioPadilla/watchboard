import { describe, expect, it } from 'vitest';
import { statusPage, STATUS_DAYS } from './status-page';

const NOW = new Date('2026-12-31T05:00:00Z');
const run = (day: string, status = 'success', pipeline = 'nightly') => ({ timestamp: `${day}T14:30:00Z`, status, pipeline });
const facts = (p: ReturnType<typeof statusPage>) => Object.fromEntries(p.facts.map((f) => [f.title, f.text]));

describe('statusPage', () => {
  it('says that it works, and what failed all the same', () => {
    const p = statusPage({ runs: [run('2026-12-28', 'failure'), run('2026-12-29'), run('2026-12-30')], problems: 0 }, NOW);
    expect(p.ok).toBe(true);
    expect(p.days).toHaveLength(STATUS_DAYS);
    expect(p.days.find((d) => d.date === '2026-12-28')!.label).toBe('28 de diciembre: con alguna falla');
    expect(facts(p).Actualizaciones).toBe('La última que terminó bien fue el 30 de diciembre. En 14 días terminaron bien 2 de 3; 1 día tuvo alguna falla.');
  });

  it('an open problem or a failed night is the headline', () => {
    expect(statusPage({ runs: [run('2026-12-30')], problems: 2 }, NOW)).toMatchObject({ ok: false, headline: 'Hay 2 problemas abiertos' });
    expect(statusPage({ runs: [run('2026-12-30', 'failure')], problems: 0 }, NOW)).toMatchObject({ ok: false, headline: 'La última actualización diaria falló' });
  });

  it('what could not be read is not told: no fact is made of a missing file', () => {
    expect(Object.keys(facts(statusPage({ runs: [], problems: 0 }, NOW)))).toEqual(['Actualizaciones']);
  });

  it('counts people apart from programs, and says how many figures did not match', () => {
    const t = facts(statusPage({ runs: [run('2026-12-30')], problems: 0, sample: { day: '2026-12-28', checked: 30, same: 26 }, visits: { days: [{ date: '2026-12-30', visits: 100, automated: { direct: 60 } }] } }, NOW));
    expect(t['Cifras comprobadas al azar']).toContain('26 coincidían y 4 no');
    expect(t['Quién nos lee']).toContain('40 visitas de personas. Otras 60');
  });
});
