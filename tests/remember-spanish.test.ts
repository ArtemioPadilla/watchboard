import { describe, expect, it } from 'vitest';
import { rememberSpanish } from '../scripts/ci/remember-spanish';
import { emptyMemory, eventFromMemory, lookup } from '../src/lib/translation-memory';

const EVENT = { title: 'Strikes kill 12 in Tehran', detail: 'The army said 12 people died in the strikes on Friday.', whyItMatters: 'It is the first attack on the city since June.' };
const ES = { id: 'a', title: 'Ataques matan a 12 personas en Teherán', detail: 'El ejército dijo que 12 personas murieron en los ataques del viernes.', whyItMatters: 'Es el primer ataque contra la ciudad desde junio.' };
const english = new Map<string, Partial<typeof EVENT>>([['a', EVENT], ['meta', { title: 'Strikes hit Tehran on Friday', detail: undefined }]]);

describe('the Spanish an act session returns', () => {
  it('makes the event one the Spanish pages can show whole', () => {
    const m = emptyMemory('es');
    expect(rememberSpanish(m, english, [ES, { id: 'meta', title: 'Ataques golpean Teherán el viernes' }], '2027-01-02')).toEqual({ added: 4, refused: [] });
    expect(eventFromMemory(m, EVENT)).toEqual({ title: ES.title, detail: ES.detail, whyItMatters: ES.whyItMatters });
    expect(lookup(m, 'Strikes hit Tehran on Friday')).toBe('Ataques golpean Teherán el viernes');
  });
  it('leaves out a figure the English has not, English passed as Spanish and an event that is not there', () => {
    const m = emptyMemory('es');
    const r = rememberSpanish(m, english, [{ id: 'a', title: 'Ataques matan a 40 personas en Teherán', detail: EVENT.detail }, { id: 'zz', title: 'x' }, null], '2027-01-02');
    expect(r.added).toBe(0);
    expect(r.refused).toHaveLength(4);
    expect(rememberSpanish(m, english, undefined, '2027-01-02')).toEqual({ added: 0, refused: [] });
  });
  it('does not replace a translation there is', () => {
    const m = emptyMemory('es');
    rememberSpanish(m, english, [ES], '2027-01-02');
    expect(rememberSpanish(m, english, [{ ...ES, title: 'Mueren 12 personas en Teherán' }], '2027-01-03').added).toBe(0);
  });
});
