/** storyline-card.ts — the share card of a storyline: its title, what it is about and where it stands, 1200×630. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import satori from 'satori';
import { clipAtWord } from './event-page';
import { renderOgPng } from './og-render-pool';
import { fallbackOgPng } from './og-fallback-png';
import { SATORI_LEGACY_DEFAULTS } from './satori-defaults';
import { STORYLINE_TEXT, storylineCardPath, storylineWhen, type Storyline, type StorylineLocale } from './storylines';

/** What fits at a size a phone's link preview can show. */
const INTRO_MAX = 210;
/** Dots drawn on the line at the foot; a longer story keeps its first and its last ones. */
const DOTS_MAX = 14;

export function storylineCardText(s: Storyline, locale: StorylineLocale): { kicker: string; title: string; intro: string; foot: string } {
  return { kicker: STORYLINE_TEXT[locale].one, title: s.title[locale], intro: clipAtWord(s.intro[locale], INTRO_MAX), foot: storylineWhen(s, locale) };
}

type Node = { type: string; props: Record<string, unknown> };
const el = (style: Record<string, unknown>, children: Node[] | string): Node => ({ type: 'div', props: { style: { ...SATORI_LEGACY_DEFAULTS, ...style }, children } });

let font: Buffer | null = null;

export async function storylineCardPng(s: Storyline, locale: StorylineLocale): Promise<Uint8Array> {
  font ??= readFileSync(join(process.cwd(), 'public/fonts/JetBrainsMono-Regular.ttf'));
  const c = storylineCardText(s, locale);
  const dots = Math.min(s.steps.length, DOTS_MAX);
  const card = el({ width: '1200px', height: '630px', flexDirection: 'column', padding: '52px 64px', backgroundColor: '#0d1117', color: '#e6edf3', fontFamily: 'JetBrains Mono' }, [
    el({ position: 'absolute', top: '0', left: '0', width: '1200px', height: '8px', backgroundColor: '#f39c12' }, []),
    el({ justifyContent: 'space-between', alignItems: 'center' }, [
      el({ fontSize: '30px', color: '#f39c12' }, c.kicker),
      el({ fontSize: '26px', color: '#8b8fa2' }, 'watchboard.dev'),
    ]),
    el({ marginTop: '26px', width: '1070px', fontSize: c.title.length > 44 ? '54px' : '64px', lineHeight: 1.12 }, c.title),
    el({ marginTop: '28px', width: '1070px', fontSize: '30px', lineHeight: 1.4, color: '#b6bccb' }, c.intro),
    el({ position: 'absolute', left: '64px', bottom: '92px', width: '1072px', height: '3px', backgroundColor: '#3a4152' }, []),
    ...Array.from({ length: dots }, (_, i) => el({ position: 'absolute', left: `${64 + Math.round((i * 1048) / (dots - 1))}px`, bottom: '82px', width: '24px', height: '24px', borderRadius: '12px', border: '4px solid #f39c12', backgroundColor: i === dots - 1 ? '#f39c12' : '#0d1117' }, [])),
    el({ position: 'absolute', left: '64px', bottom: '36px', fontSize: '26px', color: '#8b8fa2' }, c.foot),
  ]);
  const svg = await satori(card as never, { width: 1200, height: 630, fonts: [{ name: 'JetBrains Mono', data: font, weight: 400, style: 'normal' }] });
  return new Uint8Array((await renderOgPng(svg, 1200, storylineCardPath(locale, '/', s.id))) ?? fallbackOgPng('#f39c12'));
}
