# Auditoría — subsistemas sin cobertura previa: video diario, Social Command Center, votación, MCP (2026-12-07)

Solo lectura. Fuente: logs de Actions vía `gh api` (30 runs de `daily-video.yml`, 60 jobs), archivos de `main` (`git fetch`, HEAD local = `69cc70b`, 9 commits detrás solo en `notified-proposals.json`), páginas en producción (`curl https://watchboard.dev/...`, deploy de las 18:12 UTC de hoy), un artefacto MP4 descargado e inspeccionado con `ffprobe`/`ffmpeg`, y el servidor MCP instalado y ejecutado por stdio en una copia de scratch. Scratch: `/tmp/claude-0/s/997861546968/scratchpad/subsystems/` (no persistido). Cada afirmación lleva **[verified]** (observado directamente) o **[inferred]** (deducido del código o de la documentación, sin reproducirlo). Lo que ya está en `notificaciones.md` (audiencia, X apagado, crons atrasados, `utm_source=x`, caption ES vacío) no se repite salvo cuando aquí se encuentra la causa.

## Resumen

| Subsistema | Estado | Lo más grave |
|---|---|---|
| Video diario | **Funciona, contenido malo** | 30/30 runs verdes, narración real en los 60 jobs, pero **44 % de los titulares del brief se repiten** (cada 4 días exactos) y **80 % en el progress**; la página **`/videos/` sale vacía en producción** pese a tener 165 entradas |
| Social Command Center | **Inutilizado, y peligroso si se usa** | 0 aprobaciones humanas en toda la historia; el botón Aprobar **sobrescribe el archivo de hoy** con lo que haya en pantalla (otra fecha o una copia vieja de Pages) |
| Votación `/vote` | **Muerto** | 0 votos en 333 runs; no hay enlace desde ningún sitio; el `labels=` del enlace se ignora para no-colaboradores [inferred], así que un voto real no contaría |
| MCP (`mcp/`) | **Funciona solo con `tsx`** | La ruta "producción" documentada (`npm run build && npm start`, y el `bin`) devuelve `[]` en todas las herramientas; nombres de tools en el README no coinciden; `get_breaking_news` devuelve 305 k caracteres |

---

## 1. Video diario

### Tabla de estado (30 runs, 2026-11-08 → 2026-12-07)

| Aspecto | Resultado | Evidencia |
|---|---|---|
| Runs | 30/30 `success`, 1 intento cada uno | [verified] `actions/workflows/daily-video.yml/runs` |
| Hora de inicio (cron `0 0 * * *`) | mediana **05:54 UTC**, rango 04:30–23:47 UTC | [verified] `created_at`; el 12-03 empezó a las 23:47, el 12-02 a las 20:07, el 12-01 a las 14:18 |
| Duración | mediana 5.3 min (4.3–21.6) | [verified] |
| Render | 23.06 s, 1080×1920 @30 fps, h264 + AAC estéreo | [verified] `ffprobe` del artefacto del 12-07 |
| Tamaño | breaking 9.7–14.6 MB, progress 13.6–18.9 MB | [verified] "Uploading video (N MB)" en logs + `daily-log.json` |
| Narración ElevenLabs | **Presente en 60/60 jobs** (EN 159–272 chars, 10.6–17.7 s de voz, delay 3000 ms). Ninguna `::warning:: ELEVENLABS_API_KEY is not set` real | [verified] líneas `[narrate] ... wrote ...mp3`; secret enmascarado `***`; `ELEVENLABS_VOICE_EN/ES` vacíos → voces por defecto |
| Chequeo ffprobe de audio tras el mix | Pasa; el MP4 narrado tiene stream AAC | [verified] |
| Volumen del narrado | **−25.2 LUFS integrado** vs −21.4 LUFS del video sin voz; pico −10.9 dBFS. La música cae a −38 dB en el intro | [verified] `ebur128`/`volumedetect`. Causa: `amix` normaliza (÷2) y además `volume=0.4`/`0.9` [inferred] |
| Narración ES | Se genera cada día y **no se publica en ningún lado** (solo se sube como artefacto); además "3 of 3 trackers have no Spanish headline" en **60/60** jobs → lee titulares en inglés con voz española | [verified] logs; `post-video-social.ts` y Telegram usan `-narrated-en.mp4` |
| Bluesky | 31/31 breaking + 31/31 progress publicados | [verified] `posted.bluesky` en `video-post-*.json` |
| Telegram | 61/62 OK; el 12-03 breaking quedó `"telegram:unknown", "uncertain": true` (warning a los 0.9 s del step) | [verified] `public/_social/video-post-2026-12-03.json`, log del run 47230504897 |
| Instagram / Facebook / YouTube / Reddit | `disabled — skipping` en todos los runs; registro dice `"stub"` | [verified] logs "Meta not configured — no public hosting needed" |
| Release `daily-video` (hosting para Meta) | **No existe**; el repo no tiene ningún release | [verified] `GET releases` → `[]`, `releases/tags/daily-video` → 404 |
| `video-destinations-check.yml` | **0 runs** desde que existe | [verified] |
| Aviso Node 20 (`upload-artifact@v4`) | 58 warnings, uno por job | [verified] |

### Hallazgos

**V1. Los titulares se repiten cada 4 días exactos — causa encontrada.** En 31 videos breaking hay 93 huecos y solo **52 titulares distintos**. "Britain Sanctions Sudanese Commanders…" salió **7 veces** (11-08, 11-12, 11-16, 11-20, 11-26, 11-30, 12-04); "Israel Ends Central Gaza Ground Operation" 5 veces; "Bahrain Accuses Iran…" 5 veces [verified] `video/state/daily-log.json`. Dos defectos en `video/src/data/fetch-breaking.ts` se combinan:
- `loadRecentVideoHistory(3)` (línea ~723) solo mira 3 días atrás para el filtro "mismo titular que un video previo → excluir". Al cuarto día el titular ya no está en la ventana y vuelve a pasar [verified: el periodo observado es exactamente 4].
- `noveltyBonus()` (línea 108) da **+20** si `meta.lastUpdated` es posterior a la última aparición. `lastUpdated` avanza cada noche aunque `heroHeadline` no cambie (sudan-conflict: `lastUpdated` 2026-12-06, mismo titular desde ≤ 11-08) [verified], así que el tracker repetido además recibe premio por "novedad".

**V2. El progress brief es casi siempre el mismo.** 93 huecos, **19 titulares distintos** (80 % repetición); 6 titulares salieron 7–8 veces [verified] `video-post-progress-*.json`. Solo hay **13 trackers activos con `tone: "progress"`** [verified], varios sin actualizar desde el 22 oct (ai-for-good, climate-solutions) y `scoreCandidate` en modo positive sigue sumando +5 hasta 90 días de antigüedad. Problemas de contenido asociados:
- "Nov 14: Starship…" el 7 dic: el `heroHeadline` de `spacex-history` *lleva la fecha dentro* y ese tracker no se actualiza desde el 24 nov [verified]. 9 apariciones de titulares con prefijo "Mes DD:" en 30 días ("Oct 9: Analysis Examines Why SpaceX Chose Boca Chica…" el 8 y el 12 nov).
- "BioNTech mRNA Cancer Vaccine **Fails** Phase 3 Trial" apareció **7 veces en el brief de progreso** ("✅ … Science doesn't take days off") [verified]: el filtro es por tono del tracker, no del titular.

**V3. `/videos/` está vacía en producción.** La página publicada dice "No archive entries yet — first entry will land after the next daily run" [verified `curl https://watchboard.dev/videos/`, deploy de hoy 18:12 UTC], mientras `video/state/daily-log.json` tiene **165 entradas** (2026-04-27 → 2026-12-07) y `tracker-history.json` 28 slugs [verified]. Incluso las entradas "legacy" desde `tracker-history.json` salen vacías, lo que indica que **ambas lecturas fallan** y el `catch {}` lo oculta. Causa probable: `src/pages/videos.astro:39,50` resuelve la ruta con `path.dirname(fileURLToPath(import.meta.url)) + '../../video/state/…'`; en el build estático el módulo se ejecuta desde un chunk compilado, no desde `src/pages/`, y la ruta apunta a otro lugar [inferred]. `src/pages/sources.astro:17` usa `resolve('public/…')` (relativo al cwd) y funciona. `src/pages/vote.astro:52` tiene **el mismo patrón** (ver §3). Es el patrón "paso verde, trabajo a ninguna parte" de `docs/silent-failure-patterns.md`.

Aunque se arregle la lectura, la página no enlaza al video: solo al run de Actions (`video-day-run`), cuyos artefactos caducan a los 30 días; las URLs de Bluesky/Telegram están en `public/_social/video-post-*.json` y no se usan. El progress tampoco se registra en `daily-log.json` (solo el job breaking hace append) [verified en el workflow].

**V4. Desfase de hora.** El comentario del workflow dice "Midnight UTC = 6 PM CDMX"; en la práctica sale a las ~06:00 UTC (medianoche CDMX) y hasta 24 h tarde [verified]. Mismo problema de cron de GitHub ya descrito en `notificaciones.md` §2.

**V5. Gasto de ElevenLabs en una pista que nadie oye.** Cada noche se sintetizan ~270 chars ES × 2 jobs que solo acaban en artefactos [verified]. Aproximadamente la mitad de los caracteres mensuales [inferred].

### Action items — video

| # | Cambio | Archivos | Criterio de aceptación |
|---|---|---|---|
| V-a | Ventana de deduplicación de titulares ≥ 14 días, comparando contra `daily-log.json` (breaking) y los `video-post-progress-*` (progress); `noveltyBonus` basado en cambio de `heroHeadline`, no en `lastUpdated` | `video/src/data/fetch-breaking.ts` (`loadRecentVideoHistory`, `noveltyBonus`), `fetch-breaking.test.ts` | Test: un tracker con el mismo titular hace 4, 7 y 13 días queda excluido; con `lastUpdated` nuevo y titular igual no recibe +20. Simulación sobre los 31 días reales: ningún titular > 1 vez en 14 días |
| V-b | Progress: excluir titulares con prefijo de fecha (`^[A-Z][a-z]{2} \d{1,2}:`) o con antigüedad > 14 días; descartar titulares con verbos negativos (fails/halts/delays) o pedir `tone` por evento; si quedan < 3 candidatos, publicar 2 o saltarse el día | `fetch-breaking.ts` (`scoreCandidate` modo positive), tests | Test con "Nov 14: Starship…" y "…Fails Phase 3…" → no seleccionados. El brief nunca rellena con titulares > 14 días |
| V-c | `/videos/`: leer con ruta relativa al cwd (`resolve('video/state/daily-log.json')`) o `import` del JSON; fallar el build si el archivo existe y no se pudo parsear; enlazar `posted.bluesky.url` y `posted.telegram` por día; incluir progress | `src/pages/videos.astro`, `daily-video.yml` (append del job progress) | `curl https://watchboard.dev/videos/` muestra ≥ 30 días con link a Bluesky; un test de build cuenta entradas > 0 |
| V-d | Mezcla: `amix=…:normalize=0` + `loudnorm=I=-14:TP=-1.5` sobre la salida | `.github/workflows/daily-video.yml` (dos steps de merge) | `ebur128` del narrado en −15…−13 LUFS; la voz ≥ 6 dB sobre la música |
| V-e | Dejar de generar la pista ES mientras no haya titulares ES vigentes (o publicarla en un destino real); quitar el comentario "6 PM CDMX" | `daily-video.yml`, `scripts/narrate-elevenlabs.ts` | El step solo llama a ElevenLabs para pistas que se publican |
| V-f | Decidir Meta: o bien correr `video-destinations-check.yml` y configurar `META_*`, o borrar el step "Host video for Meta" y los stubs del registro | `daily-video.yml`, `scripts/post-video-social.ts` | O un run con Instagram `success`, o ningún `"stub"` en `video-post-*.json` |
| V-g | `actions/upload-artifact@v5` (Node 24) | `daily-video.yml` | 0 warnings "Node.js 20 is deprecated" |

---

## 2. Social Command Center (`/social/`)

### Tabla de estado (31 archivos de cola, 2026-11-07 → 2026-12-07)

| Aspecto | Resultado | Evidencia |
|---|---|---|
| Entradas | 123: breaking 63, contested 36, digest 16, thread 5, data_viz 3 | [verified] `public/_social/queue-*.json` |
| Estado | posted 41 (todas en Bluesky), **pending_review 78**, auto_approved 4, approved **0**, rejected 0, held 0 | [verified] |
| Idioma | en 116, **es 7** (config dice `["en","es"]`) | [verified] |
| X | 0 publicados (`postedTo.x` nunca) | [verified]; causa en `notificaciones.md` §5 |
| Aprobaciones vía dashboard | **0 commits "via dashboard" en toda la historia de `main`** | [verified] `git log --grep='via dashboard'` |
| Juez: veredictos | 30 d: PUBLISH 69, REVIEW 54. Histórico (374 entradas): PUBLISH 171, REVIEW 143, sin juez 60, **KILL 0, HOLD 0** | [verified] |
| Juez: score | 30 d: 0.70–0.93, mediana 0.82; histórico 0.62–0.95. Nunca < 0.5 | [verified] |
| `budget.json` | dic: spent $0.04 / 2 posts; nov: **$0.84** de $1 — todo de Bluesky | [verified] `history.json` (95 ids `at://`, 61 de X, todos de abril) |
| `weekly-digest.yml` | 10/10 runs verdes; 5 threads en 30 d, **0 publicados** | [verified] |
| CSP | `connect-src` incluye `https://api.github.com` → la escritura desde el navegador no está bloqueada | [verified] meta CSP de `/social/` |

### Cómo escribe la aprobación (y por qué es peligroso)

El dashboard guarda un PAT de GitHub en `sessionStorage` (`wb_gh_token`, se borra al cerrar la pestaña; migró desde `localStorage`) y hace `GET` + `PUT /repos/{repo}/contents/public/_social/queue-<hoy>.json` desde el navegador; "Publish Now" llama a `POST …/actions/workflows/post-social-queue.yml/dispatches` [verified] `src/components/islands/SocialCommandCenter.tsx:339-580,701`.

**S1. Aprobar puede borrar la cola del día (pérdida de datos).** `updateQueueViaGitHub` escribe siempre en `queue-${todayStr()}.json` (`:530`), pero el contenido que sube es el `queue` en pantalla, que se carga para `queueDate`, una fecha que el usuario elige con un `<input type="date">` (`:333,392,916`). Aprobar algo viendo el 5 dic **reemplaza el archivo de hoy con las entradas del 5 dic** [verified por lectura de código; no ejecutado].

**S2. Aun en la fecha correcta, sobrescribe con una copia vieja.** La cola se lee de GitHub Pages (`/_social/queue-*.json`, lo desplegado), no del API. El `sha` se pide justo antes del `PUT`, así que no hay detección de conflicto: lo que los posters, `reslot-social-queue.ts` y el nightly escribieron en `main` desde el último deploy (`postedTo`, `tweetId`, `status: posted`, entradas nuevas por merge) se pierde [inferred del código]. Un `postedTo.bluesky` perdido = la entrada vuelve a estar "due" → **post duplicado en Bluesky** [inferred, vía `scripts/lib/social-due.ts:isDueOn`].

**S3. Seguridad del PAT.** La página no dice qué scopes necesita; lo más fácil es pegar un PAT clásico `repo` (acceso total a todos los repos del usuario) en una página pública, indexable (sin `noindex`) [verified], con `script-src 'unsafe-inline' 'unsafe-eval'` en la CSP base (`csp-hashes.ts` sustituye `unsafe-inline` por hashes, `unsafe-eval` se queda) [verified en `BaseLayout.astro:125`]. El texto de los tweets se renderiza con React (escapado), así que no hay XSS evidente [inferred]. El estado "AUTHENTICATED" se pone sin validar el token [inferred]. Riesgo moderado; el problema real es S1/S2.

**S4. El juez no juzga: es una autoevaluación del mismo prompt.** `scripts/generate-social-queue.ts:285` pide al mismo modelo que genera el tweet "a self-assessment". Resultado: nunca KILL/HOLD en 374 entradas, scores en una franja de 0.25, y PUBLISH/REVIEW se solapan en 0.80–0.85 [verified]. El veredicto sigue casi solo al **tipo** (contested → REVIEW 35/36, thread → REVIEW 5/5, breaking → PUBLISH 52/63) [verified]. Hay una correlación débil con los fact-checks (sin avisos: media 0.836; 1 aviso: 0.774; 2 avisos: 0.72) [verified], pero ninguna entrada con fact-check no verificado llegó a `posted`/`auto_approved`, así que el filtro útil es la regla dura, no el score. No hay datos de engagement por post para calibrar contra resultados (`utmClicks` = 0 siempre; ver `notificaciones.md` §7).

**S5. El presupuesto de X lo consume Bluesky, que es gratis.** `scripts/bluesky-post.ts:415,547-549` comprueba y descuenta del mismo `budget.json` ($0.01–0.02 por post). Noviembre cerró en $0.84/$1.00 **sin un solo tweet** [verified]. Con ~60 posts en un mes, Bluesky se bloquearía a sí mismo ("Monthly budget exhausted") y bloquearía a X [inferred].

**S6. El digest semanal nunca sale.** `weekly-digest.yml` añade un thread con un juez **fijo** (`score: 0.75, verdict: 'REVIEW', factChecks: []`) y `publishAt: now` al archivo del domingo [verified]. Los threads nunca se auto-aprueban y los posters solo leen el archivo del día, así que si nadie aprueba antes de las 23:59 UTC del domingo, se pierde. 5/5 en 30 días sin publicar [verified]. El paso del newsletter se salta (sin `NEWSLETTER_SECRET`).

### Action items — social

| # | Cambio | Archivos | Criterio de aceptación |
|---|---|---|---|
| S-a | Escribir en `queue-${queueDate}.json`; leer la cola **del API** (`contents` + `sha`) antes de editar, aplicar solo el cambio de estado por `id` sobre esa versión y reintentar ante 409; deshabilitar acciones en fechas pasadas | `src/components/islands/SocialCommandCenter.tsx` (`updateQueueViaGitHub`, handlers) + test | Test: aprobar viendo otra fecha no toca el archivo de hoy; un `postedTo` presente en el remoto sobrevive a una aprobación |
| S-b | Indicar en la UI un PAT fine-grained limitado a este repo con `Contents: RW` + `Actions: RW`; validar con `GET /repos/{repo}` y rechazar tokens con más alcance si es detectable; `noindex` en `/social/` | `SocialCommandCenter.tsx`, `src/pages/social.astro`, i18n | La página muestra los scopes; un token inválido no marca "AUTHENTICATED" |
| S-c | Presupuesto por plataforma: Bluesky no descuenta (o lleva su propio contador sin tope) | `scripts/bluesky-post.ts`, `scripts/social-types.ts`, `public/_social/budget.json` (migración) | Un post de Bluesky no cambia `budget.spent`; test |
| S-d | Juez independiente (segunda llamada con solo el tweet + datos, o reglas deterministas: números presentes en el digest/KPIs, longitud, tier de la fuente) o dejar de mostrar el score como señal | `scripts/generate-social-queue.ts`, `update-data.yml` (post-process) | En una semana aparece al menos un REVIEW/KILL por motivo de datos, o el score desaparece de la UI y del status |
| S-e | Weekly digest: `publishAt` en el slot del lunes 13:00 en el archivo del lunes, o publicarlo solo en Bluesky como auto; quitar el juez inventado | `.github/workflows/weekly-digest.yml` | El próximo digest semanal aparece en Bluesky, o el workflow se elimina |
| S-f | Decidir el canal humano: si en 2 semanas nadie aprueba, retirar el gate de X y `notify-social-proposals.ts` (ya propuesto en `notificaciones.md` §5) | — | Decisión registrada en `docs/runbooks/secrets-and-variables.md` |

---

## 3. Votación de trackers (`/vote`)

| Aspecto | Resultado | Evidencia |
|---|---|---|
| Votos | **0** (`totalVotes: 0`, `candidates: []`) | [verified] `public/_tracker-votes/tally.json`, página en vivo "0 / 10" en todas las tarjetas |
| Issues con label `tracker-vote` | **0, abiertos o cerrados, en toda la historia** | [verified] `GET issues?labels=tracker-vote&state=all` |
| Issues `[Graduate]` | 0 | [verified] búsqueda |
| Runs de `tally-tracker-votes.yml` | 333 en total; 30 d: 28 `schedule`, 0 por eventos de issue. 62 runs por eventos el 2026-08-20 (cualquier issue dispara el workflow, no solo los de voto) | [verified] |
| Commits | Un commit "chore(votes): tally …" **por día** con 0 votos (cambia solo `lastUpdated`) | [verified] `git log` 12-05 y 12-06 |
| Hora real | cron 13:30 UTC, corre ~21:25 UTC | [verified] |
| Enlaces a `/vote` | **Ninguno**: ni en la home publicada ni en ningún `.astro/.tsx/.ts` de `src/` | [verified] grep + `curl /` |

**Hallazgos.**
- **Nadie llega a la página**: no hay enlace en la home, el footer ni la navegación [verified]. (Contexto: la audiencia total es 16 seguidores en Bluesky y 7 en Telegram, `notificaciones.md`).
- **Un voto real probablemente no contaría.** El botón abre `issues/new?labels=tracker-vote&title=…&body=…` (`src/pages/vote.astro:60`). GitHub solo aplica `labels` desde la URL si quien abre el issue tiene permiso de triage en el repo [inferred, documentación de GitHub sobre query parameters]; el tally filtra por ese label (`tally-tracker-votes.yml`, `-F labels=tracker-vote`), así que el issue de un visitante se crearía sin label y se ignoraría. El marcador `vote-slug:` del cuerpo sí está, pero solo se lee después de filtrar por label.
- **Cada voto crea un issue nuevo** en vez de sumar a uno existente por slug: con tráfico real llenaría el tracker de issues duplicados [inferred del diseño].
- `/vote` lee `tally.json` con el mismo patrón `import.meta.url` que rompe `/videos/` (`vote.astro:52`) [verified código]. Hoy no se nota porque el tally está vacío; con votos, la página seguiría diciendo 0 [inferred].

### Action items — votación

| # | Cambio | Archivos | Criterio de aceptación |
|---|---|---|---|
| T-a | Decidir si se mantiene. Si **no**: borrar `src/pages/vote.astro`, `tally-tracker-votes.yml`, `public/_tracker-votes/`, la mención en `CLAUDE.md`. Si **sí**: los puntos siguientes | — | Decisión escrita en `docs/tracker-roadmap.md` |
| T-b | Un issue fijo por candidato (creado por el workflow, con label) y el botón enlaza a ese issue para reaccionar 👍; o contar issues por `vote-slug:` sin exigir el label | `vote.astro`, `tally-tracker-votes.yml` | Un usuario sin permisos sobre el repo vota y el tally lo cuenta en el siguiente run (probado con una cuenta externa) |
| T-c | Leer `tally.json` con ruta relativa al cwd (igual que V-c) | `src/pages/vote.astro:52` | Con un `tally.json` de prueba con 3 votos, el HTML construido muestra "3 / 10" |
| T-d | No hacer commit si solo cambia `lastUpdated`; disparar el workflow solo para issues con label o `vote-slug` | `tally-tracker-votes.yml` | 0 commits de tally en una semana sin votos |
| T-e | Enlazar `/vote` desde el footer y la página about | `src/components/static/Footer.astro` | Enlace presente en la home publicada |

---

## 4. Servidor MCP (`mcp/`)

| Aspecto | Resultado | Evidencia |
|---|---|---|
| Instalación | `npm ci` en 3 s, 99 paquetes; `tsc --noEmit` limpio | [verified] copia en scratch con `trackers/` y `public/` enlazados |
| CI | `.github/workflows/subpackage-types.yml` compila `mcp/` (último run verde 2026-10-19). **`CLAUDE.md` está desactualizado** al decir que nada type-checka `mcp/` | [verified] |
| Ejecución con `npx tsx server.ts` | Responde `initialize`, `tools/list`, `resources/list` y las 7 tools | [verified] stdio JSON-RPC |
| Ejecución con `npm run build && npm start` (o el `bin`) | **Todas las tools devuelven datos vacíos** (`list_trackers` → `[]`) | [verified] |
| Tools | `list_trackers`, `get_tracker_summary`, `get_tracker_events`, `get_breaking_news`, `search_events`, `get_tracker_kpis`, `get_tracker_claims`. Resources: `watchboard://trackers`, `watchboard://rss`, `watchboard://tracker/{slug}` (134 listados) | [verified] |
| Publicación | No está en npm (`npm view watchboard-mcp-server` → 404); no hay servidor remoto; solo clonar el repo | [verified] |
| Documentación | `mcp/README.md` + sección en `README.md` raíz | [verified] |
| API generada | Lee bien `public/api/v1/trackers.json` (`{generated, count, trackers[]}`, `activity.score`) y coincide con producción; en un clon limpio ese archivo no existe (gitignored) → `activity: null` hasta correr `generate-api` | [verified] formato; [inferred] clon limpio |
| Path traversal | `get_tracker_summary {"slug":"../../etc"}` → "Tracker not found" | [verified] |

**Hallazgos.**
- **M1. El build roto.** `server.ts:26-27` calcula `REPO_ROOT = resolve(__dirname, "..")`. Con `tsx`, `__dirname` = `mcp/` → raíz correcta; compilado, `__dirname` = `mcp/dist/` → `REPO_ROOT = mcp/` y `TRACKERS_DIR = mcp/trackers` no existe. `readJsonFile` se traga el error y todo sale vacío [verified]. El README raíz dice `npm install && npm start`, que además falla sin `npm run build` (no hay `dist/` en el repo) [verified].
- **M2. Nombres de tools del README no existen.** `mcp/README.md` lista `watchboard_list_trackers`, `watchboard_get_tracker_summary`, …; el servidor registra `list_trackers`, `get_tracker_summary`, … [verified]. La descripción también dice "48+ trackers" (hay 134).
- **M3. Respuestas inutilizables por tamaño u orden.**
  - `get_breaking_news` no pasa por `truncateIfNeeded` y devolvió **304,991 caracteres** con 35 trackers "breaking" [verified]; hay 35 `meta.json` con `"breaking": true` (incluidos `chile`, `cuba-crises`), lo que también es un problema de datos [verified].
  - `list_trackers` se corta a 50,000 caracteres **en medio del JSON** (respuesta 50,091 chars, JSON inválido) y el aviso sugiere "Use domain/status filters", pero la tool no tiene esos parámetros [verified].
  - `search_events` recorre los trackers en orden alfabético y corta al llegar a `limit`: `"ceasefire", limit 3` devolvió 3 eventos de `afghanistan-pakistan-war` de junio y septiembre, ninguno reciente [verified].
- **M4. Datos viejos al agente.** `get_tracker_summary ukraine-war` devuelve `dateline: "Day 1,675 — September 25, 2026"` junto a un titular de diciembre [verified] (problema de `meta.json`, que el MCP expone sin marcar).

### Action items — MCP

| # | Cambio | Archivos | Criterio de aceptación |
|---|---|---|---|
| M-a | Encontrar la raíz subiendo directorios hasta hallar `trackers/` (o `WATCHBOARD_ROOT` env); fallar en el arranque con un mensaje claro si no existe | `mcp/server.ts` | `npm run build && node dist/server.js` → `list_trackers` devuelve 134 entradas; con una raíz inválida el proceso sale ≠ 0 |
| M-b | Smoke test en CI: arrancar el servidor (tsx **y** dist), `tools/list` + `list_trackers` + `get_breaking_news`, comprobar JSON válido y no vacío | `.github/workflows/subpackage-types.yml`, script nuevo en `mcp/` | El job falla si una tool devuelve `[]` o JSON inválido |
| M-c | README: nombres reales, número de trackers sin cifra fija, `npm run build` antes de `npm start` | `mcp/README.md`, `README.md` | Copiar y pegar los comandos del README funciona en un clon limpio |
| M-d | `get_breaking_news` con `limit` y truncado; `list_trackers` con filtros `domain`/`status` y truncado a nivel de elementos (JSON válido + `truncated: true`); `search_events` ordenado por fecha desc. en todos los trackers antes de cortar | `mcp/server.ts` | Ninguna respuesta > 50 k caracteres; toda respuesta es JSON parseable; `search_events "ceasefire"` devuelve primero eventos de los últimos 7 días |
| M-e | Actualizar `CLAUDE.md` ("Neither is type-checked by anything in CI") | `CLAUDE.md` | Texto coincide con `subpackage-types.yml` |

---

## Prioridad sugerida

1. **S-a** (el único que puede destruir datos y duplicar posts el día que alguien use el dashboard).
2. **V-a / V-b** (calidad diaria de lo único que se publica cada día) y **V-c + T-c** (mismo bug de ruta en dos páginas, un solo arreglo).
3. **M-a + M-b** (la ruta "producción" del MCP no funciona y nada lo detecta).
4. **S-c**, **V-d**, **S-e**.
5. Decisiones de producto: **T-a** (mantener o borrar la votación), **S-f**, **V-f** (Meta).

## Nota sobre memoria

No había notas de memoria del usuario para este repositorio; nada de este informe viene de memoria.
