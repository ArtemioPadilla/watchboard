# Auditoría — frontend en producción (2026-12-07, https://watchboard.dev)

Método: Chromium headless/Playwright contra producción, contexto nuevo por página (primera visita), desktop 1440×900 e iPhone 13 (DSF 1). Bytes/fallos vía CDP; LCP/CLS/long tasks vía PerformanceObserver; screenshot de cada página; SEO con curl + lectura del código. Timings headless (SwiftShader WebGL) → TBT de globo/home inflado; leer como relativo.

## Tabla por página (D = desktop, M = mobile)

| Página | Status | Errores | Peso / requests | LCP | Notas |
|---|---|---|---|---|---|
| `/` | 200 | D: 0 · **M: React #418 ×2** | D 692 KB/72 · M 909 KB/82 | **D 5.1 s** (KPI del lower-third broadcast) · M 1.2 s | Tour de primera visita bloquea la página; TBT D ≈4.2 s |
| `/iran-conflict/` | 200 | M: 3 imágenes bloqueadas (ORB) | D 1.96 MB/100 · **M 5.98 MB**/100 | D 2.9 s · M 1.7 s | **HTML 5.0 MB raw / 1.08 MB gz**; heap 64 MB |
| `/ukraine-war/` | 200 | 0 | D 1.5 MB · M 2.0 MB | 1.8 / 1.7 s | HTML 649 KB gz |
| `/iran-conflict/globe/` | 200 | 5 CORS (D), 2 (M) | D 2.9 MB (CesiumGlobe 1.22 MB + vendor-globe 495 KB) | 1.6 / 0.2 s | TBT ≈17 s headless; heap 92 MB |
| `/search/` | 200 | 0 | 787 / 886 KB | 0.3 / 0.85 s | Pagefind funciona |
| `/metrics/` | 200 | 0 | 683 KB | 0.4 s | 79,400 px de alto (1,369 filas sin paginar) |
| `/breaking-news-audit/` | 200 | 0 | 842 / 921 KB (triage-log 259 KB gz) | 0.4 / 0.6 s | "Last scan: 2h ago" |
| `/vote/` | 200 | 0 | 555 / 503 KB | 0.5 / 0.2 s | OK |
| `/es/` | 200 | **M: #418 ×2** | 781 KB / 1.26 MB | **D 5.5 s** / 1.0 s | UI en inglés (ver 4) |
| `/feeds/` | 200 | 0 | 557 KB | 0.3 / 0.2 s | OK |
| 404 | 404 | 0 | 49 KB | — | canonical a `/404/`, sin noindex |

Costo fijo por página: ~260 KB de PostHog (`array.js` 132 KB, `posthog-recorder.js` 79 KB, `surveys.js` 52 KB) + Cloudflare Insights + 120–320 KB de fuentes. [verified]

## Problemas por impacto

1. **Páginas de tracker con HTML de varios MB; es/fr/pt aún peores.** [verified] `/iran-conflict/` 5.0 MB raw / 1.08 MB gz. `LatestEvents` y `TimelineSection` serializan ~2.1 MB de props cada una (`LatestEvents client:visible events={flatEvents}` pasa todos los eventos a un widget que muestra 6). `/es/iran-conflict/` = **12.8 MB raw / 2.8 MB gz** (igual `/fr/`): `src/pages/es/[tracker]/index.astro` es un fork viejo que inlinea `MobileTabShell` (5.1 MB) e `IntelMap` (2.6 MB) en vez del patrón Loader + `/api/data/{slug}.json`. Además mobile EN descarga `/api/data/iran-conflict.json` (1 MB gz). Archivos: `src/pages/[tracker]/index.astro:137,143`, `src/pages/{es,fr,pt}/[tracker]/index.astro`.
2. **Cada vista móvil del home lanza React #418.** [verified error; causa inferida] `CommandCenter.tsx:225`: `useState(() => typeof window !== 'undefined' && window.innerWidth < 768)` → servidor renderiza desktop, cliente móvil renderiza mobile → React descarta y re-renderiza la isla (647 KB de props). Fix: inicializar `false` y setear en `useEffect`, o decidir layout por CSS.
3. **Tracker móvil carga fotos de 1920 px en thumbnails de 60 px.** [verified] `.mtab-event-thumb` usa `aljazeera…?resize=1920,1440` (una de 2.34 MB). 3 items `type: article` (URLs HTML) usados como `<img>` → bloqueados (ORB). Fix: reescribir parámetros de resize de CDNs conocidos a ~160 px y filtrar `usableMedia()` a tipos imagen. `src/lib/media-utils.ts`.
4. **Páginas de idioma rotas para SEO y medio traducidas.** [verified] `/es/iran-conflict/` tiene `canonical`/`og:url` apuntando a la URL inglesa (`BaseLayout.astro:20` arma `pageUrl` sin locale) → se le dice a Google que descarte las 405 páginas es/fr/pt mientras hreflang apunta a ellas. `/es/` tiene `hreflang="en"` y `x-default` apuntando a `/es/` y sin alternos (`hasLocalizedVersions = !!trackerSlug`, línea 23). Las islas eligen idioma por `navigator.language`/localStorage, no por URL → navegador en inglés ve `/es/` en inglés. Meta description y parte del título de `/es/iran-conflict/` en inglés.
5. **El tour de primera visita bloquea el home; en desktop hay dos tours montados.** [verified] Modal blur fullscreen "1 / 7" + bottom sheet móvil "1 / 3" detrás (`MobileStoryCarousel` monta `<MobileOnboarding/>` ignorando `enabled`). En móvil los botones flotantes tapan el texto del tour.
6. **Badges "Updated Xh ago" correctos pero el contenido al lado lleva semanas viejo.** [verified] Iran: dateline del globo "DAY 255 — NOVEMBER 9, 2026"; KPI "Days of Conflict" = **210** (actualizado 25 sep; real 283); subtítulo del hero del 9 nov. Ukraine: "Day 1,675 — September 25, 2026" (real 1,748). Hero francés del 15 nov. KPIs con prosa ("23 (Pentagon tally, per Oct 30 reports)", párrafo de 3 líneas sobre Brent en el lower-third). Fix: calcular `dayCount`/`dateline` en build desde `startDate`; el writer es `scripts/update-data.ts:832` y los paths nightly/hourly de Claude no lo tocan.
7. **El globo del tracker no tiene geografía.** [verified] `CesiumGlobe.tsx:794` `baseLayer={false}` con color `#0d0f14` y sin `countries-110m.json` → marcadores sobre esfera negra sin costas ni fronteras. Celestrak TLE falla por CORS (5 errores desktop, 2 mobile) en cada página de globo.
8. **LCP del home ≈5.1–5.5 s en desktop.** [verified headless] Elemento LCP = `.broadcast-lt-kpi-value` que aparece a los ~5 s. TBT ≈4 s (Three.js).
9. **Analytics ignora consentimiento y DNT.** [verified] PostHog carga en todas las páginas, cookie `ph_phc_*`, **session recording arranca** incluso con `DNT: 1`. Sin banner de consentimiento (`BaseLayout.astro:219`).
10. **Sitemap.** [verified] `sitemap-0.xml` 19,426 URLs (1,849 briefings, 1,107 páginas de eventos de Irán), sin `<lastmod>` ni hreflang; `sitemap-news.xml` 27 URLs y al día; 404 con canonical a `/404/`; OG image de Irán 922 KB; títulos de tracker sin marca; assets `_astro` con `max-age=600` (limitación GH Pages).

## Lo que está bien
JSON-LD válido; CSP con hashes sin `'unsafe-inline'` y sin violaciones; OG/Twitter completos, un H1, alt en imágenes; `/api/v1/trackers.json` (134 trackers), `/feeds.json` (137), `/rss.xml`, `/feeds.opml` OK; Pagefind OK. Indexación: búsqueda `site:watchboard.dev` sin resultados (inconcluso — revisar Search Console).

## Estado de la auditoría de junio (items de frontend)

| Item | Estado |
|---|---|
| #1 hidratación i18n #418 | **Arreglado en desktop**; #418 volvió en mobile por otra causa (punto 2) |
| #2 SyntaxError en globe.astro | **Arreglado** |
| Globo negro | Parcialmente "por diseño": sin imágenes ni fronteras (punto 7) |
| #6 triage-log 7.2 MB | **Arreglado**: 1,344 entradas, 1.1 MB raw / 259 KB gz |
| #7 fr/pt no cargan | **Arreglado** (datos FR viejos, 15 nov) |
| #8 JSON-LD | Parsea; escape de `</script>` no confirmado |
| #10 wheel del mapa secuestra scroll | **Arreglado** |
| Doble "BREAKING" en ticker | **Sigue** |
| Dos `<h2>` "Latest Events" | **Sigue** |
| Spanglish | **Sigue** en `/es/` con navegador inglés |

## Action items propuestos
1. `[tracker]/index.astro`: ≤20 eventos a `LatestEvents`, timeline desde JSON; portar es/fr/pt al patrón Loader. Meta: HTML < 300 KB gz.
2. Arreglar el inicializador `isMobile` en `CommandCenter.tsx:225`.
3. `BaseLayout.astro`: `pageUrl`/canonical con locale, hreflang completo en home y estáticas; islas toman `locale` de la ruta.
4. Reducir thumbnails remotos y sacar URLs `type:'article'` de `<img>`.
5. `MobileOnboarding` respeta `enabled`; botones flotantes no tapan el sheet.
6. `dayCount`/`dateline`/KPI "Days of Conflict" derivados en build desde `startDate`.
7. Fronteras en `CesiumGlobe`; proxy o snapshot de TLEs de Celestrak.
8. PostHog: `respect_dnt`, recording tras consentimiento, quitar surveys si no se usan.
9. Sitemap: `lastmod` + hreflang; 404 con noindex y canonical correcto; comprimir OG PNGs.
10. Quitar doble BREAKING, segundo `<h2>`, paginar `/metrics/`.
