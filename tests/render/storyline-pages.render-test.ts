/**
 * /storylines/ and /es/hilos/ (plan 5.2) rendered through the real pages with
 * the registry as it is: every named story has a page that tells its steps in
 * order, in each language, and the pages around it lead there.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import { MIN_STEPS } from '../../src/lib/ontology/threads';
import type { Storyline } from '../../src/lib/storylines';
import { storylines } from '../../src/lib/storylines-node';
import { canonicals } from '../helpers/html-head';

const SITE = 'https://watchboard.dev';
let container: AstroContainer;
const render = async (load: () => Promise<{ default: unknown }>, path: string, props: Record<string, unknown> = {}): Promise<string> =>
  container.renderToString((await load()).default as never, { props, request: new Request(`${SITE}${path}`) });
const text = (html: string): string => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ');
const steps = (html: string): string[] => html.split('data-testid="storyline-steps"')[1].split('</ol>')[0].split(/<li id="step-/).slice(1);

const all = storylines();
/** The one with most steps: long enough for the jump to the latest. */
const story: Storyline = [...all].sort((a, b) => b.steps.length - a.steps.length)[0];

beforeAll(async () => {
  container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
});

describe('the registry', () => {
  it('only shows stories with three steps or more, of two topics or more, that say what they are about in both languages', () => {
    expect(all.length).toBeGreaterThan(0);
    for (const s of all) {
      expect(s.steps.length, s.id).toBeGreaterThanOrEqual(MIN_STEPS);
      expect(s.trackers.length, s.id).toBeGreaterThan(1);
      for (const l of ['en', 'es'] as const) expect(s.title[l].length * s.intro[l].length, s.id).toBeGreaterThan(0);
      const first = s.steps.map((x) => x[0].date);
      expect(first, s.id).toEqual([...first].sort());
    }
    expect(new Set(all.map((s) => s.id)).size).toBe(all.length);
  });
});

describe('a storyline', () => {
  it('in English: every step once, dated and linked to its event, with a way to the latest', async () => {
    const path = `/storylines/${story.id}/`;
    const html = await render(() => import('../../src/pages/storylines/[id].astro'), path, { story });
    expect(canonicals(html)).toEqual([`${SITE}${path}`]);
    expect(html).toContain(`href="${SITE}/es/hilos/${story.id}/"`);
    expect(html.match(/<h1[^>]*>([^<]*)</)![1].replace(/&#39;/g, "'")).toBe(story.title.en);
    const list = steps(html);
    expect(list).toHaveLength(story.steps.length);
    list.forEach((s, i) => {
      expect(s).toMatch(/<time datetime="\d{4}-\d{2}-\d{2}"/);
      expect(story.steps[i].some((e) => s.includes(`/events/${e.date}-`))).toBe(true);
    });
    if (list.length > 5) expect(html).toContain(`href="#step-${list.length}"`);
    expect(html).toContain('"@type":"ItemList"');
    expect(html).toContain(`data-view="storyline_viewed" data-storyline="${story.id}"`);
    expect(html).toContain(`/og/storylines/${story.id}.png`);
    expect(text(html)).toContain('AI-generated summary from cited sources');
  });

  it('in Spanish: its own words in Spanish, and an English headline says it is English', async () => {
    const html = await render(() => import('../../src/pages/es/hilos/[id].astro'), `/es/hilos/${story.id}/`, { story });
    expect(html).toContain('<html lang="es"');
    expect(text(html)).toContain(story.title.es);
    expect(text(html)).toContain(story.intro.es);
    expect(steps(html)).toHaveLength(story.steps.length);
    for (const s of steps(html)) {
      const h2 = s.match(/<h2([^>]*)><a ([^>]*)>([^<]*)</)!;
      const english = story.steps.flat().some((e) => e.title === h2[3].replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#34;/g, '"'));
      expect(/ lang="en"/.test(h2[1]), h2[3]).toBe(english);
    }
    expect(html).toContain(`/og/hilos/${story.id}.png`);
  });

  it('gives each story a page in both languages', async () => {
    for (const load of [() => import('../../src/pages/storylines/[id].astro'), () => import('../../src/pages/es/hilos/[id].astro')]) {
      const { getStaticPaths } = (await load()) as unknown as { getStaticPaths: () => { params: { id: string } }[] };
      // A story joined to another keeps its old address, which shows the joined one.
      expect(getStaticPaths().map((p) => p.params.id).sort()).toEqual(all.flatMap((s) => [s.id, ...(s.aliases ?? [])]).sort());
    }
  });
});

describe('ways in', () => {
  it('the list has every story, the ones that move first', async () => {
    const html = await render(() => import('../../src/pages/es/hilos/index.astro'), '/es/hilos/');
    const order = [...html.matchAll(/data-storyline="([^"]+)"/g)].map((m) => m[1]);
    expect([...order].sort()).toEqual(all.map((s) => s.id).sort());
    const open = new Set(all.filter((s) => s.open).map((s) => s.id));
    expect(order.slice(0, open.size).every((id) => open.has(id))).toBe(true);
    expect(html).toContain('/es/hoy/');
  });

  it('a topic lists the stories it shares, in the languages that have them', async () => {
    const slug = story.trackers[0];
    const en = await render(() => import('../../src/pages/[tracker]/index.astro'), `/${slug}/`, await topicProps(slug));
    expect(en).toContain('data-testid="topic-storylines"');
    expect(en).toContain(`/storylines/${story.id}/`);
    const fr = await render(() => import('../../src/pages/fr/[tracker]/index.astro'), `/fr/${slug}/`, await topicProps(slug));
    expect(fr).not.toContain('data-testid="topic-storylines"');
  });

  it('an event says which step it is and what came before and after in the story', async () => {
    const at = 1;
    const e = story.steps[at][0];
    const mod = (await import('../../src/pages/[tracker]/events/[...slug].astro')) as unknown as { default: unknown; getStaticPaths: () => Promise<{ params: { tracker: string; slug: string }; props: Record<string, unknown> }[]> };
    const page = (await mod.getStaticPaths()).find((p) => p.params.tracker === e.tracker && String(p.params.slug).includes(e.id));
    expect(page, `${e.tracker}/${e.id} has a page`).toBeDefined();
    const html = await render(async () => mod as { default: unknown }, `/${e.tracker}/events/${page!.params.slug}/`, page!.props);
    const block = html.split('data-testid="event-story"')[1].split('</section>')[0];
    expect(text(block)).toContain(`Step ${at + 1} of ${story.steps.length} in a storyline: ${story.title.en}`);
    expect(block).toContain(`/storylines/${story.id}/`);
    expect(story.steps[0].some((x) => block.includes(x.id))).toBe(true);
    expect(story.steps[at + 1].some((x) => block.includes(x.id))).toBe(true);
  });
});

async function topicProps(slug: string): Promise<Record<string, unknown>> {
  const { getStaticPaths } = (await import('../../src/pages/[tracker]/index.astro')) as unknown as { getStaticPaths: () => { params: { tracker: string }; props?: Record<string, unknown> }[] };
  return (await getStaticPaths()).find((p) => p.params.tracker === slug)?.props ?? {};
}
