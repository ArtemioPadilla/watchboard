import { describe, expect, it } from 'vitest';
import { FRAME_NAMES, FRAME_ORDER, PAGE_FRAMES, pageFrame, topicOpen, topicTitle } from './page-frame';
import { loadAllTrackers } from './tracker-registry';
import { sectionName, TOPIC_SECTIONS } from './topic-view';
import type { Locale } from '../i18n/translations';

const today = '2026-12-22';
const LOCALES: Locale[] = ['en', 'es', 'fr', 'pt'];

describe('pageFrame', () => {
  it.each([
    [{ slug: 'sudan-conflict', domain: 'conflict', temporal: 'live', country: 'SD' }, 'conflict'],
    [{ slug: 'canada-wildfires-2026', domain: 'disaster', temporal: 'live', country: 'CA' }, 'conflict'],
    [{ slug: 'france', domain: 'governance', temporal: 'historical', country: 'FR' }, 'country'],
    [{ slug: 'china', domain: 'history', temporal: 'historical', country: 'CN' }, 'country'],
    [{ slug: 'peru', domain: 'governance', temporal: 'historical', country: 'PE' }, 'country'],
    [{ slug: 'european-union', domain: 'governance', temporal: 'historical', country: 'EU' }, 'country'],
    [{ slug: 'sheinbaum-presidency', domain: 'governance', temporal: 'live', country: 'MX' }, 'country'],
    [{ slug: 'fox-presidency', domain: 'governance', temporal: 'historical', endDate: '2006-11-30', country: 'MX' }, 'history'],
    [{ slug: 'fukushima-disaster', domain: 'disaster', temporal: 'historical', country: 'JP' }, 'history'],
    [{ slug: 'bts', domain: 'culture', temporal: 'live', country: 'KR' }, 'culture'],
    [{ slug: 'quantum-theory', domain: 'science', temporal: 'historical' }, 'culture'],
    [{ slug: 'world-cup-2026', domain: 'culture', temporal: 'live', endDate: '2026-07-19', country: 'US' }, 'history'],
    [{ slug: 'next-cup', domain: 'culture', temporal: 'live', endDate: '2027-07-19' }, 'culture'],
    [{ slug: 'uap', domain: 'security', temporal: 'historical', frame: 'culture' as const }, 'culture'],
  ])('%o', (config, frame) => expect(pageFrame(config, today)).toBe(frame));

  it('a country is never closed, a story is when its file says so, and an archived topic is not followed', () => {
    expect(topicOpen({ slug: 'france', country: 'FR', temporal: 'historical' }, today)).toBe(true);
    expect(topicOpen({ slug: 'fukushima-disaster', country: 'JP', temporal: 'historical', domain: 'disaster' }, today)).toBe(false);
    expect(topicOpen({ slug: 'x', temporal: 'live', endDate: '2026-07-19' }, today)).toBe(false);
    expect(topicOpen({ slug: 'x', temporal: 'live', status: 'archived', domain: 'conflict' }, today)).toBe(false);
  });
});

describe('the four pages', () => {
  it('each shows every block once', () => {
    for (const f of PAGE_FRAMES) expect([...FRAME_ORDER[f]].sort(), f).toEqual([...TOPIC_SECTIONS].sort());
  });

  it('a frame renames the same blocks in every language, and never two to one name', () => {
    for (const f of PAGE_FRAMES) {
      const renamed = LOCALES.map((l) => Object.keys(FRAME_NAMES[f][l]).sort());
      for (const r of renamed) expect(r, f).toEqual(renamed[0]);
      for (const l of LOCALES) {
        const names = TOPIC_SECTIONS.map((s) => sectionName(s, [], l, FRAME_NAMES[f][l]).label);
        expect(new Set(names).size, `${f} ${l}`).toBe(names.length);
      }
    }
  });

  it("a topic's own label wins over the frame's", () => {
    expect(sectionName('political', [{ id: 'political', label: 'Members' }], 'en', FRAME_NAMES.culture.en)).toEqual({ label: 'Members' });
    expect(sectionName('political', [{ id: 'political', label: 'Political' }], 'es', FRAME_NAMES.culture.es)).toEqual({ label: 'Las personas' });
  });
});

describe('topicTitle', () => {
  const all = TOPIC_SECTIONS;
  it('says what the page has, in its language', () => {
    expect(topicTitle('France', 'country', true, all, 'en')).toBe('France: latest news, key figures and history');
    expect(topicTitle('Francia', 'country', true, all, 'es')).toBe('Francia: qué está pasando, cifras e historia');
    expect(topicTitle('France', 'country', true, all, 'fr')).toBe('France : ce qui se passe, chiffres clés et histoire');
    expect(topicTitle('BTS', 'culture', true, ['latest', 'timeline'], 'pt')).toBe('BTS: novidades e cronologia');
    expect(topicTitle('X', 'history', false, [], 'en')).toBe('X');
  });
  it('promises no news of a topic that is no longer followed', () => {
    expect(topicTitle('Kenya Gen Z Protests', 'country', false, all, 'en')).toBe('Kenya Gen Z Protests: timeline, map and key figures');
  });
});

it('every topic gets a page, and each kind has some', () => {
  const frames = new Set(loadAllTrackers().filter((c) => c.status !== 'draft').map((c) => pageFrame(c, today)));
  expect([...frames].sort()).toEqual([...PAGE_FRAMES].sort());
});
