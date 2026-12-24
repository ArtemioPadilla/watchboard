/**
 * /today/ and /es/hoy/ (plan 1.3) rendered through the real pages with a fixed
 * edition: they read in order, they end, each language links its own pages,
 * and with no edition yet they still answer.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import type { Edition } from '../../src/lib/edition';
import { canonicals } from '../helpers/html-head';

const mocked = vi.hoisted(() => ({ editions: [] as unknown[] }));
vi.mock('../../src/lib/edition-node', () => ({ EDITION_DIR: 'public/_edition', loadEditions: () => mocked.editions }));
const days = vi.hoisted(() => (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10));
// Two topics hold the same date, one holds a date that is over and one far away.
vi.mock('../../src/lib/upcoming-node', () => {
  const dated = (id: string, date: string, title: string, titleEs?: string) => ({ id, date, title, ...(titleEs ? { titleEs } : {}), sources: [{ name: 'Reuters', url: 'https://www.reuters.com/x', tier: 2 }] });
  return {
    loadUpcoming: (slug: string) => slug === 'mexico' ? [dated('vote', days(3), 'Congress votes', 'Vota el Congreso'), dated('old', days(-2), 'It is over'), dated('far', days(60), 'Far away')]
      : slug === 'nigeria' ? [dated('vote-too', days(3), 'Congress votes', 'Vota el Congreso'), dated('talks', days(5), 'Talks open')] : [],
  };
});
// One event that still exists, of the first story. The real loader reads every file of every tracker.
vi.mock('../../src/lib/data', () => ({
  loadTrackerData: (slug: string) => ({
    timeline: slug === 'markets' ? [{ era: 'E', events: [{ id: 'oil', title: 'Oil passes ninety dollars', year: days(-1), type: 'market', sources: [{ name: 'Reuters', tier: 2, url: 'https://www.reuters.com/oil' }], detail: 'x' }] }] : slug === 'mexico' ? [{ era: 'E', events: [{ id: 'ev-1', title: 'x', year: 'Dec 21, 2026', type: 'other', sources: [], media: [{ type: 'image', url: 'https://img.example/a.jpg', thumbnail: 'https://img.example/a.jpg', width: 1200, height: 675, source: 'EFE' }] }] }] : [],
  }),
}));

const story = (tracker: string, n: number) => ({
  tracker, eventId: `ev-${n}`, day: '2026-12-21', kind: 'other', conflict: false,
  title: { en: `English headline ${n}`, ...(n === 3 ? {} : { es: `Titular en español ${n}` }) },
  text: { en: `English text ${n}.`, ...(n === 3 ? {} : { es: `Texto en español ${n}.` }) },
  why: { en: `Because of ${n}.`, es: `Por la razón ${n}.` },
  sources: [{ name: 'Reuters', url: `https://www.reuters.com/world/${n}`, tier: 2 }, { name: 'BOE', url: `https://boe.es/${n}`, tier: 1 }], outlets: 6,
});
const edition = (date: string): Edition => ({
  version: 1, date, generatedAt: `${date}T12:01:00Z`, considered: 181,
  stories: [story('mexico', 1), story('ukraine-war', 2), story('japan', 3)],
  next: [{ day: days(1), tracker: 'ukraine-war', eventId: 'x', eventDay: '2026-12-21', text: { en: 'A truce starts.', es: 'Empieza una tregua.' } }],
  provenance: { method: 'llm', generatedAt: `${date}T12:01:00Z`, pipeline: 'edition' },
}) as Edition;

const SITE = 'https://watchboard.dev';
let container: AstroContainer;
const render = async (load: () => Promise<{ default: unknown }>, path: string, props: Record<string, unknown> = {}): Promise<string> =>
  container.renderToString((await load()).default as never, { props, request: new Request(`${SITE}${path}`) });
const text = (html: string): string => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ');

beforeAll(async () => {
  container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
});

describe('the latest edition', () => {
  let en = '';
  let es = '';
  beforeAll(async () => {
    mocked.editions = [edition('2026-12-22'), edition('2026-12-21')];
    en = await render(() => import('../../src/pages/today/index.astro'), '/today/');
    es = await render(() => import('../../src/pages/es/hoy/index.astro'), '/es/hoy/');
  });

  it('tells its stories in order and then ends', () => {
    const t = text(en);
    const at = ['Tuesday, December 22', 'English headline 1', 'Because of 1.', 'English headline 2', 'English headline 3', 'What comes next', 'A truce starts.', "That's all for today."].map((s) => t.indexOf(s));
    expect(at.every((i) => i >= 0), String(at)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(en.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(en).toContain('href="/today/2026-12-21/"');
    expect(en).toContain('href="/today/archive/"');
  });

  it('speaks Spanish on /es/hoy/ and marks what is not', () => {
    expect(es).toMatch(/<html lang="es"/);
    expect(text(es)).toContain('Martes 22 de diciembre');
    expect(text(es)).toContain('Eso es todo por hoy.');
    expect(es).toMatch(/<h2[^>]*lang="en"[^>]*>\s*<a[^>]*>English headline 3/);
    expect(es).not.toMatch(/<h2[^>]*lang="en"[^>]*>\s*<a[^>]*>Titular/);
    expect(es).toContain('href="/es/mexico/"');
    expect(es).toContain('href="/es/hoy/2026-12-21/"');
  });

  it('the follow button of each story carries its topic', () => {
    // It shipped without one on 2026-12-22: the button was there and did nothing.
    for (const page of [en, es]) {
      expect([...page.matchAll(/<button[^>]*class="follow-btn"[^>]*>/g)].map((m) => /data-follow-topic="([^"]*)"/.exec(m[0])?.[1])).toEqual(['mexico', 'ukraine-war', 'japan']);
    }
  });

  it('ends with the offers, hidden until the browser can take them', () => {
    for (const html of [en, es]) {
      const end = /<section[^>]*data-edition-end[\s\S]*?<\/main>/.exec(html)![0];
      expect(/<p[^>]*data-edition-alert[^>]*>/.exec(end)![0]).toMatch(/\bhidden\b/);
      expect(/<section[^>]*data-newsletter[^>]*>/.exec(end)![0]).toMatch(/\bhidden\b/);
      expect(end.match(/name="topics"[^>]*checked/g)).toHaveLength(1);
    }
  });

  it('says what else moved in the economy, only on the latest edition', async () => {
    const block = (html: string) => /<section[^>]*data-testid="edition-economy"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
    expect(text(block(en))).toMatch(/Also in the economy Oil passes ninety dollars Markets/);
    expect(block(es)).toMatch(/lang="en"[^>]*>Oil passes ninety dollars/);
    expect(text(block(es))).toContain('Mercados');
    expect(block(es)).toContain('href="/es/temas/#g-economy"');
    expect(block(await render(() => import('../../src/pages/today/[date].astro'), '/today/2026-12-21/', { edition: mocked.editions[1] }))).toBe('');
  });

  it('lists the dates of every topic in the next two weeks, each once, with a file for the calendar', () => {
    const block = (html: string) => /<ul class="dates"[\s\S]*?<\/section>/.exec(html)![0];
    const t = text(block(en));
    expect(t.match(/Congress votes/g)).toHaveLength(2); // the line, and the name of its calendar link
    expect(t).toContain('Talks open');
    expect(t).not.toMatch(/It is over|Far away/);
    expect(block(en)).toContain('href="/dates/mexico/vote.ics"');
    expect(block(es)).toContain('href="/dates/mexico/vote.es.ics"');
    expect(text(block(es))).toContain('Vota el Congreso');
    expect(block(es)).toMatch(/lang="en"[^>]*>Talks open/);
  });

  it('is one page in two languages, each with its own address', () => {
    expect(canonicals(en)).toEqual([`${SITE}/today/`]);
    expect(canonicals(es)).toEqual([`${SITE}/es/hoy/`]);
    for (const html of [en, es]) {
      expect(html).toContain(`hreflang="es" href="${SITE}/es/hoy/"`);
      expect(html).toContain(`hreflang="en" href="${SITE}/today/"`);
    }
    expect(en).toContain(`${SITE}/og/today/2026-12-22.png`);
    expect(es).toContain(`${SITE}/og/hoy/2026-12-22.png`);
  });

  it('shows the tier of every source in words, and the AI label', () => {
    expect(text(en)).toContain('Reuters tier 2');
    expect(text(es)).toContain('BOE nivel 1');
    expect(text(en)).toContain('AI-generated summary from cited sources');
  });

  it('links the event page that exists, and never one that does not', () => {
    expect(en).toContain('href="/mexico/events/2026-12-21-ev-1/"');
    expect(en).not.toContain('/ukraine-war/events/');
    expect(en).toContain('href="/ukraine-war/"');
  });

  it('shows the picture of the event with its credit, and no empty frame without one', () => {
    expect(en.match(/<figure/g)).toHaveLength(1);
    expect(en).toContain('https://img.example/a.jpg');
    expect(text(es)).toContain('Foto : EFE'.replace(' :', ':'));
  });

  it('carries no inline handler, which the CSP would refuse, and stays small', () => {
    expect(en).not.toMatch(/\son(?:error|load|click)=/);
    expect(en).not.toContain('shortName');
  });
});

describe('a past edition and the archive', () => {
  it('a past edition says its year, does not say "today", and leads to the latest', async () => {
    mocked.editions = [edition('2026-12-22'), edition('2026-12-21')];
    const html = await render(() => import('../../src/pages/es/hoy/[date].astro'), '/es/hoy/2026-12-21/', { edition: edition('2026-12-21') });
    const t = text(html);
    expect(t).toContain('Lunes 21 de diciembre de 2026');
    expect(t).toContain('Fin de esta edición.');
    expect(t).not.toContain('Eso es todo por hoy');
    expect(html).toContain('href="/es/hoy/"');
  });

  it('the archive lists every edition', async () => {
    const html = await render(() => import('../../src/pages/today/archive.astro'), '/today/archive/');
    expect(html).toContain('href="/today/2026-12-22/"');
    expect(html).toContain('href="/today/2026-12-21/"');
  });

  it('with no edition yet the pages answer and promise only the first one', async () => {
    mocked.editions = [];
    expect(text(await render(() => import('../../src/pages/today/index.astro'), '/today/'))).toContain('The first edition is out tomorrow morning.');
    expect(text(await render(() => import('../../src/pages/es/hoy/archivo.astro'), '/es/hoy/archivo/'))).toContain('La primera edición sale mañana.');
  });
});
