# Auditoría — accesibilidad (WCAG 2.2 AA) y calidad de traducción (2026-12-07)

Producción: https://watchboard.dev · Repo en `69cc70b` (local) · Complementa `frontend.md` (puntos 4 y 5 de ese informe no se repiten, solo se amplían).

**Método.** Chromium headless + Playwright contra producción, contexto nuevo por página, desktop 1440×900 e iPhone 13 (DSF 1), `bypassCSP` solo para inyectar axe-core 4.x (`wcag2a/2aa/21a/21aa/22aa`). Teclado: 25 `Tab` por página registrando elemento, `:focus-visible` y outline/box-shadow computados; `Escape`; apertura de alertas (`A`), atajos (`?`) y dossier (clic derecho en el globo). Movimiento: mismo home con `reducedMotion: 'reduce'` vs `no-preference`, muestreando lower-third, `scrollLeft` del ticker, hash de píxeles del globo y barras de progreso de las historias. Tour: home con localStorage vacío (tour abierto) y con `watchboard-tour-*-v1` completado. Traducción: script sobre `src/i18n/translations.ts`, script sobre `trackers/*/data-{es,fr,pt}/`, comparación con el inglés en el commit de traducción (`82f9c35`, 13 abr 2026) vía API de GitHub y logs de `translate-data.yml`. Evidencia: **[verified]** = observado en producción, en el repo o en logs; **[inferred]** = deducido del código sin reproducirlo.

---

## Resumen ejecutivo

| # | Hallazgo | Severidad | Evidencia |
|---|---|---|---|
| 1 | **Los datos es/pt llevan 8 meses congelados y *sustituyen* a los datos ingleses frescos.** 57 trackers con `data-es/meta.json` (y 57 en pt) tienen `lastUpdated` entre el 17 mar y el 13 abr 2026: retraso mediano **234 días** (192–251). `loadTrackerData` prefiere el archivo de locale, así que `/es/iran-conflict/` muestra "Day 45: UK Splits from US…" (abril, en inglés) como H1 y el badge **"Updated 238 days ago"**. | Crítica | [verified] |
| 2 | **El home inglés (`/`) muestra titulares de abril a cualquier navegador en español.** Con `locale: es-MX`, la tarjeta héroe de Ukraine War dice "Colapsa el alto al fuego de Pascua…" (12 abr) con la etiqueta **LIVE · 4H AGO**, e Iran "Day 45…". Con `en-US` se ve el titular de hoy. | Crítica | [verified] |
| 3 | **La traducción semanal falla en silencio.** Las corridas es (7 dic) y pt (4 dic) terminan en verde pero el paso "Commit and push" se salta: `80 file(s) failed structure validation — skipping commit`. Los archivos viejos (sin `breaking`/`provenance`, longitudes de KPI distintas) hacen fallar la validación global, que es todo-o-nada, así que nunca se publican los nuevos: bloqueo permanente. fr sí se publica (2 dic). | Crítica | [verified] logs de la corrida 47739711796 |
| 4 | El home es la página con más fallas de a11y: 134 filas del feed con controles anidados, `aria-label` en `<div>` sin rol, ticker no desplazable con teclado, contraste 2.3–3.9:1 en footer/idioma/BREAKING; diálogos de alertas y dossier sin gestión de foco; dossier inaccesible con teclado. | Alta | [verified] |
| 5 | `prefers-reduced-motion` solo lo respeta CSS y `GlobeBackground`. Con `reduce` el globo sigue girando, el broadcast cambia de tracker, el ticker se desplaza y las historias móviles avanzan solas. | Alta | [verified] |
| 6 | Tour de primera visita: dos diálogos `aria-modal` montados en desktop; el foco queda atrapado en un solo botón ("Take the 30-second tour"), así que "Skip tour" es inalcanzable con Tab (Escape sí cierra). El fondo no es `inert` ni `aria-hidden`. Con el tour de desktop completado, el primer Tab del home cae en el "Skip tour" del tour **móvil**, antes del skip link. | Alta | [verified] |
| 7 | `/es/` mezcla idiomas en todas las superficies: el UI depende de `navigator.language` y no de la URL, la navegación de tracker y las etiquetas de KPI están en inglés, el H1 del home es inglés y el video y Telegram salen solo en inglés (se genera narración en español que **nunca se publica**). | Alta | [verified] |
| 8 | Diccionario UI: 648 claves y **0 faltantes** en es/fr/pt; 33–49 cadenas idénticas al inglés, casi todas legítimas. Hay mezcla de español peninsular y mexicano, y "tracker"/"rastreador" se usan como sinónimos. | Media | [verified] |

---

## A. Accesibilidad

### A.1 Violaciones axe por regla (producción, 7 dic 2026)

Conteo de nodos. D = desktop, M = móvil. El home con el tour abierto o cerrado da los mismos resultados axe, así que se reporta una sola vez.

| Regla (WCAG) | Impacto | Home D | Home M | `/es/` D/M | `/iran-conflict/` D / M | Globo D / M | `/vote/` | `/metrics/` | `/breaking-news-audit/` | `/search/` | Selector de ejemplo |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `nested-interactive` (4.1.2) | serious | **134** | – | 134 / – | – | – | – | – | – | – | `.cc-feed-row.cc-tracker-live` (`role="button"` con botones ☆/◇ dentro, `FeedRow.tsx:64`) |
| `color-contrast` (1.4.3) | serious | 10 | – | 10 / – | – | – | **24** D+M | 12 D+M | – | – | `.broadcast-ticker-breaking-tag`, `.vote-btn`, botón de filtro de `MetricsDashboard` |
| `aria-prohibited-attr` (4.1.2) | serious | 7 | 7 | 7 / 7 | – | – | – | – | – | – | `.cc-pending-pin` (`<div aria-label>` sin rol, `GlobePanel.tsx`) |
| `scrollable-region-focusable` (2.1.1) | serious | 1 | 1 | 1 / 1 | 2 / – | – | – | – | – | – | `.broadcast-ticker-track`, `.story-circles`, `.cas-table-wrap`, `.timeline-container` |
| `label-content-name-mismatch` (2.5.3) | serious | 1 | 1 | 1 / 1 | 1 / **1,108** | – | – | – | – | – | `.mtab-event-card[aria-label]`, `.cc-hero-card`, `a[aria-label="Telegram Channel"]`, `.map-events-toggle` |
| `target-size` (2.5.8) | serious | – | – | – | 3 / – | 2 / 4 | – | – | – | – | `input.utl-slider`, `.leaflet-control-zoom-out`, `.globe-about-link`, `.utl-zoom-btn` |
| `select-name` (4.1.2) | critical | – | – | – | – | – | – | – | 2 D+M | – | `TriageLogBoard.tsx:105,112` (`<select>` sin etiqueta) |
| **Total de reglas** | | 5 | 3 | 5 / 3 | 3 / 1 | 1 / 1 | 1 | 1 | 1 | **0** | |

[verified] Resultados JSON y capturas: `/tmp/claude-0/s/997861546968/scratchpad/a11y/out/` (scratch, no persistente).

**Detalle de contraste** [verified, cifras de axe]:

| Elemento | Colores | Ratio | Mínimo |
|---|---|---|---|
| Footer del sidebar "Watchboard v1.0 · MIT" | `#4b4d58` sobre `#0a0b0e` | **2.34:1** | 4.5 |
| Link "Status" del footer | `#1f5275` sobre `#0a0b0e` | **2.36:1** | 4.5 |
| Idioma inactivo "ES" del selector | `#66696d` sobre `#101318` | 3.37:1 | 4.5 |
| Etiqueta "BREAKING" del ticker | `#fff` sobre `#e74c3c` | 3.82:1 | 4.5 |
| "Support" | `#db2777` sobre `#1c141e` | 3.91:1 | 4.5 |
| Botón activo de `/metrics/` | `#fff` sobre `#3498db` | 3.15:1 | 4.5 |
| Texto "1 error" de `/metrics/` | `#e74c3c` sobre `#372227` | 3.86:1 | 4.5 |
| `.vote-btn` "Vote on GitHub →" | `#3498db` sobre `#1c2e3f` | 4.40:1 | 4.5 |

**Badges de tier** [verified, cálculo propio en `/iran-conflict/`]: pasan el contraste (`.source-chip.t1` 7.2:1, `.t2` 8.0:1, `.t3` 9.7:1, `.seo-event-tier` gris `--tier-4` 6.1:1), pero se renderizan a **8 px** (`.source-chip`) y 10.4 px. No incumplen AA, pero el tier es la promesa central del producto y a 8 px no se lee [inferred]. `--text-muted: #8b8fa2` da 6.1:1 sobre `--bg-primary`, así que el problema de los textos tenues no son los tokens sino colores locales (`#4b4d58`, `#1f5275`, `#66696d`) y opacidades.

### A.2 Teclado y foco

| Página | Skip link | Foco visible | Observaciones |
|---|---|---|---|
| `/` (tour completado) | Existe y es visible al enfocar (219×39 en 0,0). **Pero** el primer Tab cae en "Skip tour" del onboarding **móvil** (1367,707) si `watchboard-tour-mobile-v1` no está marcado, que es el caso de todo usuario de desktop | Sí, salvo el input "Search trackers" (`outline: none`, sin box-shadow) | Orden: ⚠ alertas → Share → About → Telegram → luces → radio → ticker → sidebar. El globo (`canvas`, `tabIndex -1`) no se alcanza con teclado |
| `/` (tour abierto) | n/a | Sí | **Trampa defectuosa**: 14 Tabs seguidos quedan en "Take the 30-second tour →"; "Skip tour" es inalcanzable. Hay dos `role="dialog" aria-modal="true"` con el mismo `aria-labelledby="watchboard-tour-hero-title"` (tour desktop y `MobileOnboarding`). `main` no es `inert` ni `aria-hidden`. Escape cierra los dos ✔ |
| `/iran-conflict/` | Sí, visible | Sí | Tras la nav aparece un foco llamado "⬟ ⬟ ⬟ …" (10 marcadores del mapa con un glifo como nombre) y luego varios `path` SVG de Leaflet sin nombre |
| `/iran-conflict/globe/` | Sí | Sliders de fecha/hora sin indicador (`outline: none`) | **Sin `<h1>`**. Botones `«`, `»`, `ALL/QTR/MO/WK/DAY`, `+6` sin `aria-label` y sin `aria-pressed` (el estado seleccionado solo es visual) |
| `/search/` | Sí, pero **el primer Tab cae en "Clear" con `opacity: 0`** (foco invisible) | — | Pagefind por lo demás correcto, 0 violaciones axe |
| `/vote/`, `/metrics/`, `/breaking-news-audit/` | Sí | Sí | `/metrics/` exige ~1,400 Tabs (sin paginar, ver `frontend.md` #10) |

En **todas** las páginas, al activar el skip link el foco queda en `BODY`: `<main id="main-content">` no tiene `tabindex="-1"`. Chrome mueve el punto de partida secuencial, pero VoiceOver/Safari no lo garantizan [verified el foco; el comportamiento en Safari es inferred].

**Paneles** [verified]:

| Panel | Rol | Foco al abrir | Trampa | Escape | Devolución de foco |
|---|---|---|---|---|---|
| Alertas (`A`) — `AlertsPanel.tsx:49` | `role="dialog"`, sin `aria-modal` | **No se mueve** (sigue en BODY) | No: Tab recorre el fondo | Cierra ✔ | No |
| Dossier (clic derecho en el globo) — `DossierPanel.tsx:42` | `role="dialog"`, sin `aria-modal` | **No se mueve** | No | Cierra ✔ | No |
| Dossier con teclado | — | **No existe forma de abrirlo con teclado** (clic derecho, long-press o clic en polígono) | — | — | — |
| Atajos (`?`) | No apareció ningún `role="dialog"` visible tras `Shift+/` | — | — | — | — [verified ausencia; puede que el overlay no use rol] |

### A.3 `prefers-reduced-motion`

| Movimiento | `no-preference` | `reduce` | Fuente |
|---|---|---|---|
| Auto-rotación del globo del home | Gira (hash de píxeles cambia a +3 s y a +23 s) | **Gira igual** | `CommandCenter.tsx:305` `setAutoRotate(true, 0.3)`, `useBroadcastMode.ts:192,253` |
| Ciclo del broadcast (lower-third) | Ukraine → Hormuz en ~24 s | **Ukraine → Hormuz en ~12 s** | `useBroadcastMode.ts` (no consulta `matchMedia`) |
| Ticker | `scrollLeft` 0 → 7,922 → 8,435 | **0 → 8,435** (desplazamiento por JS, inmune a la regla CSS global) | `BroadcastOverlay.tsx:249-268` |
| Historias móviles (auto-avance) | 0 → 1 → 2 segmentos completos en 18 s | **0 → 1 → 2** | `MobileStoryCarousel.tsx` |
| Animaciones CSS | — | Neutralizadas por `global.css:3376` ✔ | |

Solo `GlobeBackground.tsx:139` lee `prefers-reduced-motion` [verified grep]. El contenido que se mueve solo durante más de 5 s también requiere pausa (2.2.2): existe `B` en desktop y tocar para pausar en móvil, pero no hay ningún control visible que lo anuncie a lectores de pantalla [inferred].

### A.4 Nombres accesibles de mapa y globo

| Superficie | Controles visibles | Con `aria-label` | Nombre débil (≤3 caracteres o solo un glifo) |
|---|---|---|---|
| `/iran-conflict/globe/` | 25 | 10 | 8: `«`, `»`, `ALL`, `QTR`, `MO`, `WK`, `DAY`, `+6` |
| Mapa de `/iran-conflict/` | 33 | 9 | 18, incluidos **10 botones "⬟"** |

Lo positivo [verified]: los toggles de categoría del mapa tienen `aria-pressed` (4), Leaflet zoom tiene `aria-label`, los sliders tienen `aria-valuetext` ("Nov 26, 2026") y axe no reporta `button-name`. Los `<canvas>` (Cesium y Three.js) no tienen `role="img"` ni `aria-label`, y no hay una alternativa textual enlazada del tipo "N eventos en el mapa, ver lista" [verified].

### A.5 Idioma, encabezados y táctil

- **`lang`** [verified]: `/es/` y `/es/iran-conflict/` → `lang="es"`, `og:locale es_MX` ✔. Con un navegador inglés, sin embargo, el contenido de `/es/` sale en inglés bajo `lang="es"` (el lector lo pronuncia con voz española, falla 3.1.1). El caso inverso también ocurre: `/` con navegador `es-MX` muestra titulares en español bajo `lang="en"` (3.1.2).
- **Encabezados** [verified]: un solo H1 en todas las páginas salvo el globo (0 H1). Sin saltos de nivel. H1 de `/es/` = "Watchboard — Intelligence Dashboard Platform" (inglés). H1 de `/es/iran-conflict/` = el titular de abril en inglés; sus H2 ("Military Operations", "Humanitarian Impact", …) también están en inglés.
- **Táctil, iPhone 13** (objetivos de menos de 24 px; AA 2.5.8 admite excepción por espaciado) [verified]:

| Página | <24 px | Ejemplos |
|---|---|---|
| Home | 4 (5 con el tour) | Alertas "⚠ 11" 33×16, "Share view" 28×20, "About" 24×19, "Skip tour" 60×21 |
| Globo | **14** | Evento anterior/siguiente 28×21, Play 33×23, "⚙ 1hr" 46×20, LIVE 49×20, `«` 20×17 |
| Tracker | 1 | Logo "WB" 14×19 |
| `/vote/` | 1 | "← Watchboard" 94×16 |
| `/breaking-news-audit/` | 1 | Slider de confianza 129×16 |

Los botones flotantes (refrescar, chat) tapan texto del feed y de la historia móvil (captura `es-m-esMX.png`) [verified].

---

## B. Calidad de traducción

### B.1 Diccionario de UI (`src/i18n/translations.ts`)

| Locale | Claves | Faltantes vs en | Vacías | Idénticas al inglés | Legítimas (cognados, siglas, marca) | Problemáticas |
|---|---|---|---|---|---|---|
| en | 648 | — | — | — | — | — |
| es | 648 | **0** | 0 | 35 | ~33 (`Global`, `HUD`, `OK`, `KPIs`, `Capital`, meses "Mar/May/Jun/…") | `globe.hudVisible` "HUD Visible" (→ "HUD visible"); `time.*` usa abreviaturas inglesas ("Sep", no "sept.") |
| fr | 648 | **0** | 0 | 49 | ~45 | `about.openSource` "Open Source" (→ « Open source » o « Code source ouvert »); `social.budget`/`social.date` en mayúsculas inglesas |
| pt | 648 | **0** | 0 | 33 | ~31 | `footer.status`/`map.status` "Status" (aceptable en pt-BR) |

[verified] El tipo `TranslationKeys` garantiza la paridad de claves en compilación. Ese no es el problema. El problema es **lo que no pasa por el diccionario**:

- Solo 35 de 119 archivos `.tsx`/`.astro` en `src/components` y `src/pages` importan i18n [verified grep].
- Literales en inglés observados en `/es/` con navegador `es-MX` [verified en capturas]: "134 trackers", "37 updated today", "About", "Telegram", "Hover the ticker or card to pause and explore", "4h ago"/"22h ago", "CONFLICT" (dominio en la tarjeta héroe), "BREAKING" (ticker), etiquetas de KPI del lower-third ("RUSSIAN MILITARY CASUALTIES"), nombres de tracker ("UKRAINE WAR", "HORMUZ CRISIS"); en el tracker, la nav "TIMELINE · MAP · MILITARY…" (`navSections` de `tracker.json`, `src/pages/es/[tracker]/index.astro:62`), el badge "Updated 238 days ago — Data may be outdated", la categoría "POLITICAL" y las fechas con formato inglés en español ("Dic 7, 2026" en vez de "7 dic 2026").
- `BaseLayout.astro:242`: el skip link pt dice "Ir para o conteudo principal" (falta la tilde: **conteúdo**) [verified].

**Calidad del español de UI** (juicio nativo, es-MX/neutro):

| Clave | Actual | Problema | Propuesta |
|---|---|---|---|
| `tour.ticker.body` (l. 981) | "Cicla automáticamente entre trackers. Pulsa B… Pasa el ratón…" | Calco ("cicla") + peninsular ("pulsa", "ratón") | "Rota automáticamente entre trackers. Presiona B para pausar. Pasa el cursor para explorar." |
| `tour.closing.body` (l. 987) | "Pulsa / para buscar…" | Peninsular; `cc.search` usa "presiona" | "Presiona / para buscar…" |
| `cc.globeHint` (l. 799) | "Scroll para zoom" | Anglicismo | "Desplázate para acercar" |
| `dossier.noNearby` (l. 897) | "Sin eventos curados" | Calco de *curated* | "Sin eventos seleccionados a menos de 300 km" |
| `dossier.error` | "No se pudo construir el dossier" | Calco | "No se pudo generar la ficha" |
| `cc.search` / `sidebar.trackers` vs `alerts.forTracker`, `tour.*` | "rastreadores" (10 usos) vs "tracker" (14 usos) | Inconsistencia terminológica | Elegir uno (recomiendo conservar "tracker" como término de producto) y aplicarlo en todo el diccionario |

### B.2 Datos traducidos (`trackers/*/data-{es,fr,pt}/`)

**Inventario y frescura** [verified, `lastUpdated` de cada `meta.json` contra el inglés]:

| Locale | `meta.json` | `kpis.json` | `digests.json` | `meta` aún en inglés | Etiquetas KPI en inglés | Retraso vs EN (mediana / rango) | Más reciente |
|---|---|---|---|---|---|---|---|
| es | 57 / 134 | 55 | 36 | **17** (incluidos iran-conflict, gaza-war, sheinbaum-presidency, mexico, sudan-conflict) | 80 de 566 | **234 d** / 192–251 | 13 abr 2026 |
| fr | **134** / 134 | 134 | 36 | 0 | ~0 (los falsos positivos son "Population") | **0 d** / 0–60 (104 trackers ≤7 d) | 2 dic 2026 |
| pt | 57 / 134 | 57 | 36 | **17** | **193 de 597** | **234 d** / 192–251 | 13 abr 2026 |

Los `digests.json` de los tres idiomas (36 trackers, 724 entradas) son de abril y **~62 % de las entradas siguen en inglés** (titulares tipo "X Tracker Update — …" con resumen inglés). Ninguno de los tres se actualiza [verified].

**Causa del congelamiento** [verified]: `translate-data.yml` volvió a correr (cron semanal), pero:

1. La validación estructural (paso "Validate translated data structure") recorre **todos** los `data-{locale}/` y, si un archivo falla, no publica ninguno. Los archivos de abril tienen otras claves (`breaking` y `provenance` faltan en 32 `meta.json`) y otras longitudes de KPI (9 vs 8, 12 vs 10, 17 vs 10…), así que fallan siempre. La corrida es del 7 dic tradujo 30+ archivos y los descartó (`80 file(s) failed structure validation — skipping commit`). La de pt del 4 dic, lo mismo.
2. El job termina **success** porque el paso de validación solo escribe `valid=false` y el commit queda `if:`-eado. La alerta `if: failure()` nunca se dispara. Es el patrón de `docs/silent-failure-patterns.md`.
3. `trackers/{slug}/translation-hashes.json` guarda un solo `"locale"` y lo sobrescribe cada idioma (hoy `"locale": "fr"` en iran-conflict), así que la detección de cambios por hash no puede funcionar para tres locales [verified archivo; el efecto es inferred].

**Muestra de calidad** (15 es, 10 fr, 10 pt). Se compara contra el inglés vigente al traducir (commit `82f9c35` para es/pt) o contra el inglés actual (fr):

| # | Locale / tracker / campo | Hallazgo | Tipo |
|---|---|---|---|
| es-1 | iran-conflict, gaza-war, sheinbaum-presidency, mexico, sudan-conflict / `heroHeadline` + `heroSubtitle` | **Texto inglés idéntico al EN de abril**: nunca se tradujo, y sustituye al EN actual | Sin traducir + obsoleto |
| es-2 | ukraine-war / `heroHeadline` | "Colapsa el alto al fuego de Pascua — Ambos bandos reportan miles de violaciones": fiel y fluido, pero mezcla "alto al fuego" y "cese al fuego" en el mismo texto; dateline "Day 1,508 — April 12, 2026" sin traducir | Consistencia |
| es-3 | ukraine-war / KPI `russian-casualties` | "~1.29M" (marzo) vs EN actual "~1.526M+": **236 mil bajas de diferencia** en la página es; `contestNote` en inglés | Dato obsoleto |
| es-4 | amlo-presidency / hero | Buena traducción, pero en Title Case ("Reducción Récord de Pobreza…"; el español usa mayúscula inicial solo en la primera palabra); "Tren Maya de $28 mil millones de USD" es redundante → "28 mil millones de dólares"; el dateline "DÍA 2130 — MARZO 2026 — REPORTE DE SITUACIÓN" no corresponde al EN ("Mexico City — December 2018–September 2024") | Estilo + divergencia de fuente |
| es-5 | ayotzinapa / hero | "fueron desaparecidos forzosamente" es un calco → "fueron víctimas de desaparición forzada"; dateline "DAY 4214 — APRIL 2026 — INVESTIGATION STATUS" sin traducir | Terminología |
| es-6 | bad-bunny / hero | Fluido y preciso; "streams" se acepta en es-MX; dateline "2016–Present" sin traducir | Menor |
| es-7 | chernobyl-disaster / hero | "Chernóbil: A Casi 40 Años…": el subtítulo es no corresponde al EN de la misma fecha (traducido de otra versión) | Divergencia |
| es-8 | sinaloa-fragmentation / hero | Fiel ("Policía de Escuinapa colapsa tras 5 agentes asesinados"), cifras y fechas preservadas; dateline "July 25, 2024–Present" en inglés | Menor |
| es-9 | cuba-crises / digest 2026-04-12 | Fiel; "excluye notablemente" y "un estimado de" son calcos → "excluye, en particular, a… unas 1,000–1,200 personas" | Estilo |
| es-10 | mx-political-history / digest 2026-04-13 | "Última hora: Cámara de Diputados aprueba…": correcto; en otros digests "Breaking:" se tradujo como "Urgente:" (inconsistencia) | Consistencia |
| es-11 | ayotzinapa / digest 2026-03-26 | **Idéntico al inglés** | Sin traducir |
| es-12 | uap-disclosure / digest 2026-04-05 | **Idéntico al inglés** | Sin traducir |
| es-13 | amlo-presidency / KPIs | "Total de Homicidios (Sexenio)": buen uso de *sexenio*, pero Title Case; valores preservados | Estilo |
| es-14 | ayotzinapa / KPI `years_elapsed` | "11+" vs EN "12" (obsoleto) | Dato obsoleto |
| es-15 | Formato numérico | Datos con convención mexicana (2,010; 13.4) ✔; las publicaciones es mezclan "10.920 casos" y "~11,200 casos" | Consistencia |
| fr-1 | iran-conflict / hero | Tipografía francesa correcta (espacio antes de « : », comillas « »), fluido; pero el titular es de 6 días antes que el EN (Bahreïn vs Araghchi) | Retraso leve |
| fr-2 | iran-conflict / `operationName` | "Opération Epic Fury / Lion rugissant": medio traducido, contra la regla de mantener nombres de operaciones | Regla incumplida |
| fr-3 | gaza-war / hero | Fiel, "Ligne jaune", "Bande de Gaza / Israël, octobre 2023 à aujourd'hui" ✔ | OK |
| fr-4 | ukraine-war / hero | "Zelensky rejette l'accord de Trump…" vs EN "Russia Hammers Kyiv…": titular de otra fecha | Obsoleto |
| fr-5 | sheinbaum-presidency | Fiel ("Un ancien procureur inculpé de trahison…") ✔ | OK |
| fr-6 | super-el-nino-2026 | "+3,3 °C", "07 SEPT. 2026": localización numérica y de fecha correcta ✔ | OK |
| fr-7 | iran-conflict / KPI `iran_killed` | La nota usa "6 530" (formato francés) pero el **valor** queda "~7,039+" | Inconsistencia de formato |
| fr-8 | sudan-conflict / KPI | Valor "14 million+": palabra inglesa en la UI francesa (→ « 14 millions+ ») | Sin localizar |
| fr-9 | france / KPIs | "68.6 million", "$3.13 trillion" sin localizar (→ « 68,6 millions », « 3 130 Md$ ») | Sin localizar |
| fr-10 | ayotzinapa, uap-disclosure / digests | Idénticos al inglés | Sin traducir |
| pt-1 | 17 `meta` (iran-conflict, gaza-war, mexico, sudan-conflict…) | Inglés idéntico al EN de abril | Sin traducir |
| pt-2 | cuba-crises / digest 2026-04-12 | **Error de exactitud**: se omite "an estimated 1,000–1,200 people jailed under 'crimes against authority'" y se agrega "um ponto de impasse nas negociações com os EUA", que no está en la fuente (verificado contra `82f9c35`) | Alucinación |
| pt-3 | sinaloa-fragmentation / hero | "5 Oficiais Mortos": *oficial* en pt-BR es rango militar → "5 policiais/agentes mortos"; "18 de Maio" → en portugués los meses van en minúscula: "18 de maio" | Terminología + ortografía |
| pt-4 | ayotzinapa / hero | "foram desaparecidos à força" (calco) → "foram vítimas de desaparecimento forçado"; `operationName` "Case Ayotzinapa — 43 Disappeared Students" mezcla inglés | Terminología |
| pt-5 | amlo-presidency / hero | "US$ 28 bi", "13,4 milhões": localización correcta pt-BR ✔ | OK |
| pt-6 | ukraine-war / hero | Buena traducción; dateline "Day 1,508 — April 12, 2026" y `operationName` "Full-Scale Invasion" sin traducir | Parcial |
| pt-7 | ukraine-war / KPIs | Etiquetas en inglés ("Russian Military Casualties"), valor obsoleto "~1.301M" | Sin traducir + obsoleto |
| pt-8 | chernobyl-disaster | "Chernobyl: 40 Anos Após…" fiel pero en Title Case | Estilo |
| pt-9 | bad-bunny | Fiel; "Headliner" sin traducir (aceptable en pt-BR) | Menor |
| pt-10 | mx-political-history / digest | "Urgente: Câmara dos Deputados Aprova…" fiel ✔ | OK |

**Valoración.** Cuando existe, la traducción del modelo es buena y natural en los tres idiomas, con números y fechas preservados en la gran mayoría de casos. Los problemas dominantes no son de calidad lingüística sino de pipeline: (a) contenido sin traducir publicado como traducción, (b) contenido obsoleto que *gana* sobre el inglés fresco y (c) campos excluidos del prompt (`dateline`, valores de KPI, digests) que dejan la página a medio traducir.

### B.3 Superficies que mezclan idiomas en `/es/`

| Superficie | Idioma observado | Evidencia |
|---|---|---|
| `<title>` home | Español ✔ | [verified] |
| `<title>` tracker | Mezcla: "Iran Conflict — Panel de Inteligencia" | [verified] |
| `meta description` tracker | Inglés ("Intelligence dashboard tracking the 2026 Iran-US/Israel conflict…") | [verified] |
| H1 home / tracker | Inglés / inglés de abril | [verified] |
| Islas (sidebar, tour, alertas) | **Según `navigator.language`**, no la URL: navegador inglés → `/es/` en inglés; navegador es-MX → `/` (inglés) en español | [verified] capturas `es-d.png` vs `es-d-esMX.png`, `useLocale.ts` |
| Titulares de tarjetas del home | `headlineEs` de abril cuando el navegador es español, incluso en `/` (`index.astro:120`, `FeedRow.tsx:45`, `HeroCard.tsx:33`, `SidebarPanel.tsx:132`) | [verified] |
| Broadcast lower-third, ticker, nombres de tracker | Inglés siempre | [verified] |
| Nav y H2 del tracker, KPIs | Inglés (`navSections` de `tracker.json`; `data-es/kpis.json` en inglés) | [verified] |
| Eventos del timeline | Inglés (no hay `data-es/events/`) con categorías mezcladas ("DIPLOMÁTICO" junto a "POLITICAL") | [verified] |
| Video diario | Texto en pantalla en inglés; `narration-es.mp3` y `…-narrated-es.mp4` **se generan pero ningún paso los publica** (solo `-narrated-en` en `daily-video.yml:222-335`) | [verified] grep |
| Caption de Telegram | Inglés (`t.headline`) | [verified] código |
| Cola social (X/Bluesky) | 7 de 119 entradas en es en los últimos 30 días, de buena calidad; los posts de Bluesky no declaran `langs`, así que el filtro de idioma de Bluesky no las identifica | [verified] cola, [inferred] `langs` |

---

## Action items

| # | Qué | Archivos | Criterio de aceptación |
|---|---|---|---|
| T1 | **Dejar de servir traducciones viejas.** Usar `data-{locale}/meta.json`/`kpis.json` solo si su `lastUpdated` ≥ el inglés (o si el hash de la fuente coincide); si no, caer al inglés. Lo mismo para `headlineEs` en el home | `src/lib/data.ts:53` (`getTrackerData`), `src/pages/index.astro:120`, `FeedRow.tsx:45`, `HeroCard.tsx:33`, `SidebarPanel.tsx:132` | `/es/iran-conflict/` muestra el titular de hoy y "Updated <24h"; `/` con `es-MX` muestra el mismo titular que con `en-US` mientras no exista traducción fresca. Test unitario con meta es más vieja que en → devuelve en |
| T2 | **Desbloquear `translate-data.yml`**: validar y commitear por tracker (los que pasan se publican; los que fallan se listan); hacer fallar el job (y alertar al chat de ops) si hubo cambios y 0 se publicaron | `.github/workflows/translate-data.yml` (pasos "Validate translated data structure" y "Commit and push") | La próxima corrida es actualiza ≥1 `data-es/meta.json`; un `valid=false` deja el job en rojo y manda alerta a `TELEGRAM_ALERT_CHAT_ID` |
| T3 | `translation-hashes.json` por locale (`{ "es": {...}, "fr": {...}, "pt": {...} }` o `translation-hashes.{locale}.json`) | Mismo workflow + prompt | Tras una corrida fr, la corrida es sigue detectando sus archivos pendientes |
| T4 | Purga única: borrar `data-{es,pt}/meta.json`/`kpis.json` cuyo texto sea idéntico al inglés de origen (17 meta es, 17 meta pt, ~56 kpis pt) y los digests no traducidos | `trackers/*/data-{es,pt}/` | Script de check (T5) en 0 |
| T5 | Check en CI de traducción: falla si un campo traducible es idéntico al inglés (whitelist de nombres propios) o si `lastUpdated` del locale va >14 días detrás | nuevo `scripts/check-translations.ts`, `test.yml` o `data-freshness.yml` | Corre en PR; hoy reportaría 57+57 trackers atrasados |
| T6 | Ampliar el prompt: traducir `dateline`, localizar formato numérico de `value` (fr/pt), no traducir `operationName` salvo nombre oficial establecido, sentence case en es/pt, meses en minúscula en pt, glosario (desaparición forzada, policiais, cese al fuego) | `translate-data.yml` (prompt), `src/lib/translation-fields.ts` | Muestreo de 10 traducciones sin Title Case ni datelines en inglés |
| T7 | El idioma de la UI sale de la URL en `/es|fr|pt/` (y `navigator.language` solo sugiere, sin cambiar idioma, en `/`); `<html lang>` siempre coincide con el texto | `src/i18n/useLocale.ts`, `CommandCenter.tsx`, `BaseLayout.astro` | `/es/` con navegador `en-US` se ve en español; `/` con `es-MX` se ve en inglés con un aviso "Ver en español" |
| T8 | Pasar por `t()` los literales observados: badges del header, coach hint, tiempo relativo, dominio de la tarjeta héroe, BREAKING, FreshnessBadge, nav de tracker (`navSections` → claves i18n), H1 del home | `CommandCenter/*.tsx`, `BroadcastOverlay.tsx`, `Header.astro`, `src/pages/{es,fr,pt}/[tracker]/index.astro:62`, `src/pages/es/index.astro` | Captura de `/es/` y `/es/iran-conflict/` sin cadenas inglesas de UI (los nombres propios no cuentan) |
| T9 | Español de UI: neutro/mexicano consistente ("Presiona", "cursor"), un solo término para *tracker*, las 5 correcciones de B.1; tilde de "conteúdo" en pt | `src/i18n/translations.ts:799,897,981,987…`, `BaseLayout.astro:242` | `grep -c "Pulsa\|ratón"` = 0 |
| T10 | Publicar el video narrado en es (o dejar de generarlo) y poner `langs: [entry.lang]` en los posts de Bluesky | `daily-video.yml:222-335`, `scripts/post-video-social.ts`, `scripts/bluesky-post.ts` | Existe un post es con el `-narrated-es.mp4`, o desaparece el paso es de ElevenLabs |
| A1 | Tour: un solo diálogo en desktop (no montar `MobileOnboarding` con `enabled=false`); trampa de foco que recorra todos los botones; fondo `inert` | `Onboarding/HeroStep.tsx`, `Onboarding/MobileOnboarding.tsx`, `CommandCenter/MobileStoryCarousel.tsx` | Con el tour abierto, Tab alterna "Take the tour" ↔ "Skip tour"; un solo `[aria-modal]` en el DOM; con el tour de desktop completado, el primer Tab es el skip link |
| A2 | Alertas y dossier: mover el foco al panel al abrir (`aria-modal` o al menos foco en el título), devolverlo al disparador al cerrar; abrir el dossier desde teclado (p. ej. `Enter` sobre un país en la vista GEO o "Dossier de este tracker") | `AlertsPanel.tsx:49`, `shared/DossierPanel.tsx:42`, `useDossier.ts` | Test Playwright: `A` → `activeElement` dentro de `[data-testid=alerts-panel]`; Escape → foco vuelve al botón ⚠ |
| A3 | `prefers-reduced-motion`: sin auto-rotación, sin ciclo de broadcast ni scroll automático del ticker, sin auto-avance de historias; y un botón visible de pausa | `CommandCenter.tsx:305`, `useBroadcastMode.ts`, `BroadcastOverlay.tsx`, `MobileStoryCarousel.tsx`, `GlobePanel.tsx:377` | Con `reducedMotion:'reduce'`, el hash del globo, `scrollLeft` del ticker, el lower-third y los segmentos de historia no cambian en 30 s |
| A4 | Feed del sidebar: `.cc-feed-row` deja de ser `role="button"`; usar un `<a>`/`<button>` para abrir y los botones ☆/◇ como hermanos | `CommandCenter/FeedRow.tsx:64` | axe `nested-interactive` = 0 en `/` |
| A5 | Contraste: footer, Status, idioma inactivo, BREAKING (rojo más oscuro, p. ej. `#c0392b`), Support, `.vote-btn` (`#5dade2`), botones de `/metrics/` | `src/styles/global.css`, `src/styles/broadcast.css:92`, `src/pages/vote.astro:261`, `MetricsDashboard.tsx` | axe `color-contrast` = 0 en `/`, `/vote/`, `/metrics/` |
| A6 | Nombres y estado: `aria-label` en `«`/`»`/`+6`/zoom ALL…DAY + `aria-pressed`; marcadores "⬟" con nombre de categoría o `aria-hidden`; paths de Leaflet sin foco; `role="img"` + `aria-label` en los canvas con enlace a la lista de eventos; `<h1>` (puede ser visualmente oculto) en el globo; `aria-label` en los `<select>` de auditoría; quitar `aria-label` de `.cc-pending-pin` o darle `role="img"`; quitar `aria-label` redundante de `.mtab-event-card` | `UnifiedTimelineBar.tsx`, `IntelMap.tsx`, `GlobePanel.tsx`, `src/pages/[tracker]/globe.astro`, `TriageLogBoard.tsx:105,112` | axe `select-name`, `aria-prohibited-attr`, `label-content-name-mismatch` = 0; 0 botones con nombre ≤3 caracteres sin `aria-label` |
| A7 | Skip link: `tabindex="-1"` en `<main id="main-content">`; quitar del orden de Tab el "Clear" invisible de `/search/`; indicador de foco en el input de búsqueda y en los sliders | `src/layouts/BaseLayout.astro:242`, `search.astro`, `global.css` | Tras Enter en el skip link, `activeElement` = `MAIN`; primer Tab en `/search/` = skip link |
| A8 | Objetivos táctiles ≥24×24 (ideal 44) en el globo móvil y en el header del home; que los botones flotantes no tapen contenido | `UnifiedTimelineBar.tsx`, CSS de `CommandCenter` | Cero controles <24 px en iPhone 13 en `/` y el globo; axe `target-size` = 0 |
| A9 | Gate de a11y en CI: axe con Playwright sobre `/`, un tracker y el globo (build local), fallando en violaciones nuevas (baseline como `check-types`) | `tests/`, `.github/workflows/test.yml` | El PR que reintroduzca `nested-interactive` falla |

### Lo que está bien
Skip link presente, traducido y visible en todas las páginas. Un H1 por página (salvo el globo) y sin saltos de nivel. `/search/` sin violaciones axe. Escape cierra tour, alertas y dossier. Las animaciones CSS respetan `reduce`. Los sliders tienen `aria-valuetext`. Los toggles de categoría del mapa tienen `aria-pressed`. Diccionario con paridad de claves garantizada por tipos. Traducción francesa al día y con tipografía cuidada. Las traducciones existentes preservan cifras y fechas.

## Para la memoria del proyecto (sugerencias)
- `translate-data.yml` puede terminar en verde sin publicar nada: la validación estructural es todo-o-nada y los archivos viejos la bloquean (visto en las corridas del 4 y 7 dic 2026; fuente: logs de GitHub Actions).
- `data-{locale}/` tiene prioridad sobre `data/` en `loadTrackerData`, así que un archivo de locale obsoleto oculta datos frescos (fuente: `src/lib/data.ts:53`).
