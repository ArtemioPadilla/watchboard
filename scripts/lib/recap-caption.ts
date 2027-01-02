/**
 * What the posts of the year recap say (scripts/year-recap-post.ts). Fixed
 * sentences and the recap's own lines: no model writes them. Pure.
 */
import { disclosureLine, shortDisclosureLine } from '../../src/lib/ai-disclosure.js';

export interface RecapForPost { year: number; edition: 'year' | 'good'; lang: 'en' | 'es'; stories: { text: string }[] }

export const recapTitle = ({ year, edition, lang }: RecapForPost): string =>
  edition === 'good'
    ? (lang === 'es' ? `Las buenas noticias del ${year}` : `The good news of ${year}`)
    : (lang === 'es' ? `El ${year}, mes a mes` : `${year}, month by month`);

const LINE = {
  year: { en: 'The news that shaped the year, on the map. Each story names its source.', es: 'Las noticias que marcaron el año, sobre el mapa. Cada una lleva su fuente.' },
  good: { en: 'Of all the good things that happened, these are our favorites. Each story names its source.', es: 'De todo lo bueno que pasó, estas son nuestras favoritas. Cada una lleva su fuente.' },
} as const;

const html = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** As many whole lines as fit, so that a caption is never cut inside one. */
function fit(lines: string[], room: number): string {
  let out = '';
  for (const l of lines) { if (out.length + l.length + 1 > room) break; out += `${out ? '\n' : ''}${l}`; }
  return out;
}

export function recapCaptions(p: RecapForPost): { bluesky: string; full: string; telegram: string; alt: string; hashtags: string[] } {
  const title = recapTitle(p);
  const mark = p.edition === 'good' ? '🌱' : '🌍';
  const site = p.lang === 'es' ? 'watchboard.dev/es' : 'watchboard.dev';
  const line = LINE[p.edition][p.lang];
  const lines = p.stories.map((s) => `• ${s.text}`);
  const tags = p.lang === 'es' ? `#Resumen${p.year} #Watchboard` : `#Recap${p.year} #Watchboard`;
  const head = `${mark} <b>${html(title)}</b>\n\n${html(line)}\n\n`;
  const foot = `\n\n<a href="https://${site}/">${site}</a>\n\n${tags}`;
  return {
    bluesky: `${mark} ${title}\n\n${line}\n\n${site}\n${shortDisclosureLine({ locale: p.lang })}`,
    full: `${title} — ${p.lang === 'es' ? 'el resumen de Watchboard' : 'the Watchboard recap'}\n\n${fit(lines, 1500)}\n\n${line} ${p.lang === 'es' ? 'Más en' : 'More at'} https://${site}\n\n${disclosureLine({ locale: p.lang })}`,
    // Telegram's caption takes 1024 characters, disclosure included (added by telegram-video-post.ts).
    telegram: `${head}${fit(lines.slice(0, 5).map(html), 420)}${foot}`,
    alt: p.lang === 'es'
      ? `${title}: video narrado en español con ${p.stories.length} noticias, cada una sobre un mapa o una foto, con su fecha y su fuente.`
      : `${title}: a video narrated in English with ${p.stories.length} stories, each on a map or a photo, with its date and its source.`,
    hashtags: [`#${p.year}recap`, p.edition === 'good' ? '#goodnews' : '#yearinreview', '#worldnews', '#Watchboard'],
  };
}

/** What the owner reads on the draft's day. */
export function previewText(p: RecapForPost, stop: string | null, publishes: string): string {
  const head = `🎬 ${stop ? 'Borrador' : 'Ensayo'}: ${recapTitle({ ...p, lang: 'es' })}`;
  const foot = stop ? `Se publica solo el ${publishes}. Para que NO salga, cierra esta incidencia: ${stop}` : 'Es una prueba: no se publica nada.';
  return `${head}\n\n${fit(p.stories.map((s) => `• ${s.text}`), 1000 - head.length - foot.length)}\n\n${foot}`;
}
