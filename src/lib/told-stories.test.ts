import { describe, expect, it } from 'vitest';
import { storiesToTell } from './told-stories';

const story = (day: string, es?: string) => ({ day, title: { text: day, ...(es ? { es } : {}) }, image: { url: '', source: '', tier: 1 } });
const all = [story('2026-12-30', 'hoy'), story('2026-12-20'), story('2026-09-09', 'viejo')] as Parameters<typeof storiesToTell>[0];

describe('the stories a phone tells', () => {
  it('are recent and in the language of the page', () => {
    expect(storiesToTell(all, 'es', '2026-12-31T10:00:00Z').map((s) => s.day)).toEqual(['2026-12-30']);
    expect(storiesToTell(all, 'en', '2026-12-31T10:00:00Z').map((s) => s.day)).toEqual(['2026-12-30', '2026-12-20']);
  });
});
