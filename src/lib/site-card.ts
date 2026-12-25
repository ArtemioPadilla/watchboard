/**
 * site-card.ts — site-wide OG card (`/og-card.png`, `/og-card-es.png`) — replaces the legacy public/og-card.png that still
 * showed the old Iran-Conflict-only branding.
 *
 * Generated at build time via satori → resvg. Reflects the actual current
 * state (tracker count) so it doesn't drift when new trackers ship.
 *
 * Per-tracker pages override this via /og/<slug>.png; this is the fallback
 * for everything else (home, /feeds/, /about/, /metrics/, etc.).
 */
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadAllTrackers } from './tracker-registry';
import { SATORI_LEGACY_DEFAULTS } from './satori-defaults';

const WIDTH = 1200;
const HEIGHT = 630;

let regularFont: ArrayBuffer | null = null;
let boldFont: ArrayBuffer | null = null;

function loadFont(file: string): ArrayBuffer {
  const buf = readFileSync(join(process.cwd(), 'public/fonts', file));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

type SatoriNode = Record<string, unknown>;
function el(style: Record<string, unknown>, children: SatoriNode[] | SatoriNode | string): SatoriNode {
  return { type: 'div', props: { style: { ...SATORI_LEGACY_DEFAULTS, ...style }, children } };
}

const TEXT = {
  en: { line: '● VERIFIABLE CONTEXT AFTER THE ALERT', tagline: 'AI-written summaries from cited sources, a tier on every source, a public methodology.', topics: 'TRACKERS', daily: 'updated daily', foot: '/feeds — RSS · /api — JSON · /metrics — status' },
  es: { line: '● CONTEXTO VERIFICABLE DESPUÉS DE LA ALERTA', tagline: 'Resúmenes escritos con IA a partir de fuentes citadas, con el nivel de cada fuente y una metodología pública.', topics: 'TEMAS', daily: 'se actualiza cada día', foot: '/es/hoy — las historias del día · /es/mapa — el mapa' },
} as const;

export async function siteCard(locale: keyof typeof TEXT): Promise<Response> {
  const w = TEXT[locale];
  if (!regularFont) regularFont = loadFont('JetBrainsMono-Regular.ttf');
  if (!boldFont) boldFont = loadFont('JetBrainsMono-Regular.ttf'); // reuse if no bold variant

  const trackers = loadAllTrackers();
  // Every tracker with a page, archived ones included: the homepage's number.
  const trackerCount = trackers.filter((t) => t.status !== 'draft').length;

  const card = el(
    {
      width: WIDTH,
      height: HEIGHT,
      flexDirection: 'column',
      backgroundColor: '#0d1117',
      color: '#e6edf3',
      fontFamily: 'JetBrains Mono',
      position: 'relative',
    },
    [
      // Top accent gradient strip
      el(
        {
          width: '100%',
          height: 4,
          background: 'linear-gradient(90deg, #f85149 0%, #d29922 50%, #58a6ff 100%)',
        },
        [],
      ),
      // Main content column
      el(
        {
          flex: 1,
          flexDirection: 'column',
          justifyContent: 'center',
          padding: '0 80px',
          gap: 24,
        },
        [
          // Live indicator
          el(
            { flexDirection: 'row', alignItems: 'center', gap: 12, color: '#3fb950', fontSize: 22, letterSpacing: 2 },
            [
              el({ width: 12, height: 12, borderRadius: 6, backgroundColor: '#3fb950' }, []),
              el({}, w.line),
            ],
          ),
          // Wordmark
          el(
            { fontSize: 120, fontWeight: 700, color: '#e6edf3', letterSpacing: -2, marginTop: -8 },
            'WATCHBOARD',
          ),
          // Tagline
          el(
            { fontSize: 32, color: '#9498a8', lineHeight: 1.3, maxWidth: 920 },
            w.tagline,
          ),
          // Stats row
          el(
            { flexDirection: 'row', alignItems: 'center', gap: 32, marginTop: 16, fontSize: 24 },
            [
              el({ flexDirection: 'row', alignItems: 'baseline', gap: 8 }, [
                el({ fontSize: 44, fontWeight: 700, color: '#58a6ff' }, String(trackerCount)),
                el({ color: '#8b949e', letterSpacing: 1 }, w.topics),
              ]),
              el({ width: 1, height: 32, backgroundColor: '#30363d' }, []),
              el({ color: '#8b949e' }, w.daily),
            ],
          ),
        ],
      ),
      // Footer
      el(
        {
          padding: '20px 80px',
          borderTop: '1px solid #30363d',
          fontSize: 18,
          color: '#8b949e',
          justifyContent: 'space-between',
          alignItems: 'center',
        },
        [el({}, 'watchboard.dev'), el({ color: '#58a6ff' }, w.foot)],
      ),
    ],
  );

  const svg = await satori(card as never, {
    width: WIDTH,
    height: HEIGHT,
    fonts: [
      { name: 'JetBrains Mono', data: regularFont, weight: 400, style: 'normal' },
      { name: 'JetBrains Mono', data: boldFont, weight: 700, style: 'normal' },
    ],
  });

  const png = new Resvg(svg, { fitTo: { mode: 'width', value: WIDTH } }).render().asPng();

  // `asPng()` hands back a Node Buffer, whose type is `Buffer<ArrayBufferLike>`
  // and so not a web `BodyInit` (it could in principle be shared memory). The
  // copy is one PNG's worth and happens at build time.
  return new Response(new Uint8Array(png), {
    headers: {
      'Content-Type': 'image/png',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
