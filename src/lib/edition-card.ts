/** edition-card.ts — the share card of an edition: the day and its headlines, 1200×630. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import satori from 'satori';
import type { Edition } from './edition';
import { editionCardPath, editionHeading, type EditionLocale } from './edition-view';
import { clipAtWord } from './event-page';
import { renderOgPng } from './og-render-pool';
import { fallbackOgPng } from './og-fallback-png';
import { SATORI_LEGACY_DEFAULTS } from './satori-defaults';

const HEADLINE_MAX = 92;

/** What the card says. Three headlines fit at a size a phone's link preview can show. */
export function editionCardText(e: Edition, locale: EditionLocale): { kicker: string; heading: string; headlines: string[]; more: string } {
  const titles = e.stories.map((s) => (locale === 'es' ? s.title.es ?? s.title.en : s.title.en));
  const rest = titles.length - 3;
  return {
    kicker: locale === 'es' ? 'Hoy' : 'Today',
    heading: editionHeading(e.date, locale),
    headlines: titles.slice(0, 3).map((t) => clipAtWord(t, HEADLINE_MAX)),
    more: rest > 0 ? (locale === 'es' ? `y ${rest} más` : `and ${rest} more`) : '',
  };
}

type Node = { type: string; props: Record<string, unknown> };
const el = (style: Record<string, unknown>, children: Node[] | string): Node => ({ type: 'div', props: { style: { ...SATORI_LEGACY_DEFAULTS, ...style }, children } });

let font: Buffer | null = null;

export async function editionCardPng(e: Edition, locale: EditionLocale): Promise<Uint8Array> {
  font ??= readFileSync(join(process.cwd(), 'public/fonts/JetBrainsMono-Regular.ttf'));
  const c = editionCardText(e, locale);
  const card = el({ width: '1200px', height: '630px', flexDirection: 'column', padding: '52px 64px', backgroundColor: '#0d1117', color: '#e6edf3', fontFamily: 'JetBrains Mono' }, [
    el({ position: 'absolute', top: '0', left: '0', width: '1200px', height: '8px', backgroundColor: '#f39c12' }, []),
    el({ justifyContent: 'space-between', alignItems: 'center' }, [
      el({ fontSize: '30px', color: '#f39c12' }, c.kicker),
      el({ fontSize: '26px', color: '#8b8fa2' }, 'watchboard.dev'),
    ]),
    el({ marginTop: '6px', fontSize: '54px', lineHeight: 1.15 }, c.heading),
    el({ flexDirection: 'column', marginTop: '30px', gap: '22px' }, c.headlines.map((h, i) => el({ alignItems: 'flex-start' }, [
      el({ width: '52px', flexShrink: 0, fontSize: '32px', color: '#f39c12' }, String(i + 1)),
      el({ width: '1000px', fontSize: '32px', lineHeight: 1.28 }, h),
    ]))),
    el({ position: 'absolute', left: '116px', bottom: '40px', fontSize: '26px', color: '#8b8fa2' }, c.more),
  ]);
  const svg = await satori(card as never, { width: 1200, height: 630, fonts: [{ name: 'JetBrains Mono', data: font, weight: 400, style: 'normal' }] });
  return new Uint8Array((await renderOgPng(svg, 1200, editionCardPath(locale, '/', e.date))) ?? fallbackOgPng('#f39c12'));
}
