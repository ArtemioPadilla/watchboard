# Revisión profunda de Watchboard — diciembre 2026

> **Estado de la implementación (2026-12-08):** ver [ESTADO.md](ESTADO.md). Los ítems hechos están marcados con ✅ y el PR que los cerró.

**Fecha:** 2026-12-07 · **Alcance:** pipeline de noticias, latencia, notificaciones, datos, frontend en producción, código/CI, seguridad, competencia y crecimiento.
**Método:** 5 auditorías internas en paralelo (lectura de código, API de runs de GitHub, logs de jobs, historial git completo, Playwright contra `watchboard.dev`, APIs públicas de Bluesky/Telegram) + investigación externa con 4 líneas en paralelo y un informe de síntesis. Los hallazgos principales se volvieron a comprobar directamente en el código. Cada afirmación de los informes de detalle va marcada como **[verified]** (con comando o archivo) o **[inferred]**.

| Documento | Qué contiene |
|---|---|
| **Este archivo** | Resumen, respuestas directas, decisiones pendientes y **el backlog de action items con checklists** listo para subagentes |
| [audits/latencia.md](audits/latencia.md) | Latencia de punta a punta medida, 5 casos trazados y causas raíz con `archivo:línea` |
| [audits/notificaciones.md](audits/notificaciones.md) | Telegram, Bluesky, X, video, push, newsletter y RSS: volumen, audiencia y engagement |
| [audits/datos.md](audits/datos.md) | Frescura, volumen, calidad de fuentes, relevancia, traducciones y peso del repo |
| [audits/frontend.md](audits/frontend.md) | Producción: peso, errores, LCP, SEO, i18n y analytics, más el estado de la auditoría de junio |
| [audits/codigo-ci.md](audits/codigo-ci.md) | Build, tests, tipos, CI, concurrencia, seguridad, dependencias e higiene |
| [audits/prompts-ia.md](audits/prompts-ia.md) | **2ª ronda.** Capa de IA: 1,066 invocaciones de Claude, prompt por prompt, cuota y prompts de reemplazo |
| [audits/fact-check-conflicto.md](audits/fact-check-conflicto.md) · [audits/fact-check-general.md](audits/fact-check-general.md) | **2ª ronda.** Verificación de hechos de 100 eventos aleatorios, con intervalos de confianza |
| [audits/subsistemas.md](audits/subsistemas.md) | **2ª ronda.** Video diario, Social Command Center, votación y servidor MCP |
| [audits/accesibilidad-traducciones.md](audits/accesibilidad-traducciones.md) | **2ª ronda.** WCAG 2.2 AA con axe en producción y calidad de traducción es/fr/pt |
| [audits/audiencia.md](audits/audiencia.md) | **2ª ronda.** Estimación de audiencia real con proxies públicos |
| [audits/build-e2e-docker.md](audits/build-e2e-docker.md) | **2ª ronda.** Build completo medido (3.1 GB, 59 560 archivos, 25 min), causa de los `exit 134`, e2e (70/71) y Docker (imagen de 8.9 GB, compose que no arranca) |
| [plan-issues-prs.md](plan-issues-prs.md) · [issues.json](issues.json) | **Plan de issues y PRs**: milestones, labels, ~38 PRs en 4 oleadas y el catálogo de issues listo para crear |
| [explicacion.html](explicacion.html) | Explicación didáctica en HTML (también publicada como artefacto) |
| [reports/Watchboard crecimiento y competencia.md](reports/Watchboard%20crecimiento%20y%20competencia.md) | Investigación externa: competencia, primeros usuarios, alternativas al cron, latencia, confianza, SEO y EU AI Act |
| [research_notes/](research_notes/) | Notas de investigación con todas las citas |

---

## 1. Respuestas directas

| Pregunta | Respuesta | Estado |
|---|---|---|
| ¿Funciona todo? | **Todo sale en verde, pero mucho no hace nada.** 604 de 616 runs fueron exitosos en 30 días, y aun así el light scan corre ~3% de lo programado, el traspaso light → IA nunca ocurre, `telegram-notify` no envía nada desde agosto y la CSP bloquea push y newsletter. Es el patrón de `docs/silent-failure-patterns.md` a gran escala. | 🔴 |
| ¿Backend? | Los tests (1,075) y los tipos (0 errores) pasan. El pipeline tiene cuatro defectos estructurales: cron, traspaso, borrado de state y ventana de 2 h. Cada deploy excede el límite de 1 GB de Pages (1.34 GB), y 4 de 131 builds crashearon por corrupción de heap al generar OG images. | 🟠 |
| ¿Frontend? | Carga y se ve profesional; la CSP con hashes, el JSON-LD y Pagefind funcionan. Pero cada tracker manda **5 MB de HTML** (12.8 MB en `/es/`), el home móvil tira React #418 en cada visita, las páginas es/fr/pt tienen el canonical apuntando al inglés (Google las descarta) y PostHog graba sesiones ignorando DNT y sin pedir consentimiento. | 🟠 |
| ¿Las noticias? | Llegan unos 24 eventos al día, pero **el volumen cayó 72% en 8 semanas**. 23% de los eventos recientes solo tienen fuentes tier 4 ("Google News"), 1,067 fuentes de agregadores están etiquetadas tier 1–2 y el validador no lo ve porque no lee `data/events/`. **2ª ronda:** en 100 eventos verificados al azar, **ninguno es inventado**, pero el **14–22% tiene un error de hecho** (fecha, cifra, atribución, exageración) y el 30% algún defecto. Los eventos que solo citan Google News fallan el **22–44%**. | 🟠 |
| ¿Las actualizaciones? | El nightly arranca **7.7 h tarde** (mediana) y se saltó 3 días en noviembre y diciembre. **73% de los KPIs tienen más de 90 días.** Los datelines ("Day 255 — Nov 9") están congelados. 38% de los digests no traen ningún cambio real. El badge "Updated 8h ago" es técnicamente cierto pero engaña. | 🔴 |
| ¿Las notificaciones? | Solo llegan a **Bluesky (16 seguidores)** y **Telegram (7 miembros)**, con 6 interacciones en los últimos 50 posts. X lleva 0 posts desde el 7 de abril, con 78 propuestas sin aprobar. El push no puede suscribir a nadie (CSP) y el newsletter es un placeholder que guarda emails sin enviar nada. | 🔴 |
| ¿Es relevante? | En parte. Los conflictos grandes están cubiertos, pero se escaparon historias mayores de noviembre y diciembre (shock de cifrado/IA y crash cripto, crisis política en España, Duterte en la CPI, Nvidia) y hay alertas mal asignadas (MH370 → `mh17-shootdown`). Nunca se ha archivado un tracker, ni siquiera historias terminadas como `russia-biolab-incident-2026`. Español y portugués van **234 días** atrás. | 🟠 |
| ¿Cuánto tardamos en conocer, publicar y notificar breaking news? | **Telegram:** ~4 h (mediana modelada; 8.5 h p90), y solo para el 1.7% de los candidatos que puntúan ≥ 0.85. **Dato en el tracker:** ~2–3 h si el evento cae en la ventana de 2 h del scan con IA (~20% de probabilidad); si no, espera al nightly: **12–20 h, peor ~45 h**. **Tema nuevo → tracker:** el caso Paraguay tardó **35.5 h** y su contenido sembrado salió 8.5 h después. Los competidores relevantes publican en minutos. | 🔴 |
| ¿Por qué 0 usuarios? | **No son 0:** la estimación con proxies públicos es de **30–80 visitantes humanos por semana** (rango 15–150), con picos cuando una lista OSINT nos menciona (OSINTech, nov.), pero **nada indica que vuelvan**: Feedly 0 suscriptores, 22 visitantes únicos del repo en 14 días, Google solo indexa el home. Hay cuatro causas acumuladas. (1) Nada mide la audiencia y casi nada llega a nadie. (2) Los canales de captación del sitio (push y newsletter) están rotos. (3) Desde el 19 de octubre nadie hace commits ni atiende los issues: todos los commits de los últimos 30 días son de bots. (4) El posicionamiento compite en velocidad, donde no se puede ganar. La investigación indica que el hueco está en el **contexto verificable multi-tema y en español**, y que los despegues llegan cuando un shock informativo encuentra la herramienta ya lista. | 🔴 |

---

## 2. Lo esencial en siete puntos

1. **El cron de GitHub dejó de funcionar para este repo.** El light scan, programado cada 15 minutos, corrió 97 de 2,880 veces en 30 días; por semana fueron 99 runs en julio, 51 en septiembre y 28 en noviembre. El nightly de las 14:00 arranca entre las 20:00 y las 23:00. Mover el cron fuera de `:00` no ayudó en el caso mejor documentado. La solución probada es un **scheduler externo que llame a `workflow_dispatch`**, y ya existe un Cloudflare Worker con cron cada 15 min (`wrangler.toml`).
2. **El pipeline de breaking news tiene tres cortes además del cron.** (a) El light scan escribe `pending-candidates.json` en una ruta que está en `.gitignore`, así que el heavy scan nunca la ve (issue #376, abierto por el propio self-review y sin atender). (b) El heavy scan borra `alerted`, `telegramFailed` y `gdacsSeeded` del state (`scripts/hourly-scan.ts:623`), por lo que las alertas GDACS nunca se disparan y el tope diario de Telegram no actúa. (c) El heavy scan solo mira las últimas 2 h, con runs separados ~9 h.
3. **Los deploys funcionan por tolerancia.** El artefacto pesa 1.34 GB contra un límite de 1 GB, por ~13k OG PNGs por evento que ocupan 668 MB o más. Además, los datos del light scan (`public/_hourly/**`) están en `paths-ignore` de `deploy.yml`, así que `alerts.json` llega al sitio con 200 min de mediana y 615 min de p90.
4. **El contenido aparenta estar más fresco y mejor sustentado de lo que está.** Los KPIs están congelados, los datelines desfasados, los digests salen vacíos, se etiqueta como tier 2 lo que viene de "Google News" y 35% de los thumbnails son páginas HTML en vez de imágenes. Para un producto cuya promesa es la *transparencia de fuentes*, este es el riesgo de reputación más serio.
5. **Las vías de suscripción del sitio están bloqueadas por el propio sitio.** `connect-src` no incluye `push.watchboard.dev` (verificado). El newsletter no envía (`worker/handlers/newsletter.ts:166`, "Placeholder").
6. **No hay dueño activo.** El último commit humano fue el 2026-10-19. Hay 6 issues de self-review sin respuesta, 78 propuestas de X sin aprobar y 20 issues de Scout abiertos desde octubre. La automatización produce trabajo que nadie consume.
7. **Hay obligaciones de etiquetado de IA desde el 2 de agosto de 2026** (EU AI Act, art. 50(4)): el texto generado por IA sobre temas de interés público debe etiquetarse en la primera exposición, salvo que tenga revisión humana **y** un responsable editorial con nombre. Watchboard no cumple ninguna de las dos condiciones. El badge "AI · Claude" está en el hero, pero no en RSS, posts sociales, alertas, API ni captions de video. Ver informe externo, §"La etiqueta de IA es obligatoria".

---

## 3. Flujo actual vs. objetivo

```
HOY (medido)
evento ──(cron GitHub ~3/día, gap 7 h)──▶ light scan ──▶ Telegram (~4 h, 1.7% de candidatos)
                                            │
                                            └─ pending-candidates.json (gitignored) ──✖ nunca llega
heavy scan (cron 6 h → real ~9 h, ventana 2 h, tope 30) ──▶ commit ──▶ deploy (17 min) ──▶ sitio
nightly (14:00 → real ~21:40) ──▶ commit ──▶ deploy (26 min) ──▶ sitio
alerts.json del light scan ──(paths-ignore: espera otro deploy, 200 min)──▶ sitio

OBJETIVO (después de las épicas P y B)
Worker cron */15 ──workflow_dispatch──▶ scan unificado (keywords cada 15 min)
     ├─ score ≥ umbral ──▶ Telegram + Bluesky (≤ 20 min desde la publicación)
     ├─ alerts.json ──▶ KV/R2 del Worker ──▶ sitio sin rebuild (≤ 20 min)
     └─ candidatos ──▶ triage IA (desde lastScan, sin tope 30) ──▶ commit ──▶ deploy (≤ 60–90 min)
```

**Metas de latencia (SLO) propuestas:** alerta en Telegram/Bluesky en p50 ≤ 20 min y p90 ≤ 45 min desde la publicación; dato en el tracker en p50 ≤ 90 min y p90 ≤ 3 h; tema nuevo con tracker borrador en ≤ 6 h. Las medirá la tarea **O-01**.

---

## 4. Decisiones que solo tú puedes tomar

Los subagentes no deben adivinar estas respuestas. Las tareas que dependen de una decisión la citan con su ID (`D1`, `D2`…).

| ID | Decisión | Opciones | Recomendación |
|---|---|---|---|
| **D1** | Token para el scheduler externo | Fine-grained PAT con **solo `Actions: write`** sobre este repo, guardado como secret del Worker (`wrangler secret put`); o GitHub App | PAT con expiración a 90 días, registrado en `docs/runbooks/secrets-and-variables.md` |
| **D2** | ¿Qué hacer con X? | Correr `x-api-check.yml mode=verify`. Si funciona: aprobar en `/social/` o permitir autoaprobación solo para `digest` y `breaking`. Si no: apagarlo | Verificar primero. Si no vas a aprobar a mano cada semana, **apágalo** y deja de generar propuestas |
| **D3** | Newsletter | Integrar un proveedor real (Buttondown, Resend…) o quitar `/newsletter/` | Quitarlo hasta tener audiencia; hoy recoge emails a los que nunca se escribe, lo cual es un problema de confianza y de privacidad |
| **D4** | Responsable editorial y etiquetado de IA | (a) Etiquetar toda superficie como IA. (b) Nombrar un editor y revisar antes de publicar para acogerse a la excepción del art. 50(4) | (a) ya; (b) solo si vas a revisar de verdad. **No inventes un autor**: Google lo trata como engaño |
| **D5** | Locales es/pt | Reactivar la traducción o retirarlos | **Español sí** (es tu ventaja competitiva); evalúa retirar **pt** |
| **D6** | Archivar trackers | Aprobar la lista de E7-01 | Aprobar |
| **D7** | Posicionamiento | "El más rápido" vs. "el contexto verificable después de la alerta, multi-tema y en español" | El segundo (ver informe externo) |
| **D8** | Consentimiento y analytics | Banner de consentimiento, o PostHog sin cookies ni grabación de sesiones | Sin grabación por defecto, `respect_dnt`, sin surveys |
| **D9** | Creación automática de trackers | Mantener `new_tracker` sin compuerta humana o pasarlo a borrador más un issue | Borrador (`status: draft`) más un issue para aprobar |

---

## 5. Backlog de action items

**Formato de cada item:**
`- [ ] **ID** Título — Esfuerzo (XS < 2 h · S ≤ 1 d · M 2–3 d · L > 3 d) · Depende de · Toca (archivos)`
seguido de **Contexto** (por qué), **Hacer** (qué) y **Hecho cuando** (verificación del artefacto, no del exit code).

Prioridades: **P0** = sin esto el producto no cumple su promesa; **P1** = confianza y calidad; **P2** = crecimiento; **P3** = higiene.

### Épica P — Camino rápido de breaking news (P0)

- [x] **P-01** ✅ #410 (PR-01) — Dejar de borrar el state del light scan — XS · Toca `scripts/hourly-scan.ts:623-626`, tests
  - **Contexto:** `updatedState = { lastScan, seen }` descarta `alerted`, `telegramFailed` y `gdacsSeeded`. Por eso GDACS nunca alerta (73 de 97 runs dicen "seeded … first run"), el tope diario de 6 alertas no actúa (hasta 11 el 11-30) y el cooldown de 12 h se reinicia.
  - **Hacer:** `{ ...state, lastScan, seen: [...] }` y un test de regresión que verifique que `alerted` y `gdacsSeeded` sobreviven a un heavy scan.
  - **Hecho cuando:** el test pasa, y tras el siguiente heavy run `public/_hourly/state.json` en `main` conserva `alerted` y `gdacsSeeded`.

- [x] **P-02** ✅ #416 (PR-11) — Scheduler externo: el Worker llama a `workflow_dispatch` — S · Depende de **D1** · Toca `worker/index.ts`, nuevo `worker/handlers/dispatch.ts`, `wrangler.toml`, `docs/runbooks/secrets-and-variables.md`
  - **Contexto:** GitHub entrega ~3% de los crons. Hay un reporte en la comunidad de GitHub de que `workflow_dispatch` llega en unos 35 s (testimonio único: hay que medirlo). El Worker ya tiene `crons = ["*/15 * * * *"]`. Free plan: 5 crons y 10 ms de CPU, sin contar el tiempo de espera de `fetch`.
  - **Hacer:** en `scheduled()`, elegir el workflow según `event.cron` (allowlist fija: `light-scan.yml` cada 15 min, `hourly-scan.yml` cada hora, `update-data.yml` diario, `post-social-queue.yml` en sus slots) y hacer `POST /repos/ArtemioPadilla/watchboard/actions/workflows/{file}/dispatches` con `ref: main`. Guardar el último dispatch en KV. **Ninguna ruta HTTP debe poder disparar un dispatch.** Mantener el `schedule:` de GitHub como respaldo, movido a minutos impares (por ejemplo `7,22,37,52`).
  - **Seguridad:** el token se guarda como secret, nunca en `[vars]`. Un token filtrado podría disparar workflows de Claude y gastar la cuota de Max, así que la allowlist va hardcodeada.
  - **Hecho cuando:** tras 48 h, la API de runs muestra ≥ 90% de los slots de light-scan con `event: workflow_dispatch` y la mediana entre runs es ≤ 20 min.

- [x] **P-03** ✅ #511 (PR-12) — Traspaso real light → heavy (#376) — S · Depende de P-01 (mismo archivo) · Toca `scripts/hourly-types.ts:163`, `.gitignore:68`, `.github/workflows/light-scan.yml:84`, `.github/workflows/hourly-scan.yml:317`, `scripts/hourly-scan.ts:687`
  - **Contexto:** `pending-candidates.json` vive en `scripts/state/`, que está ignorado. Resultado: 0 de 649 URLs que el light scan marcó update/defer aparecen como fuente de eventos.
  - **Hacer:** moverlo a `public/_hourly/pending-candidates.json` (o commitearlo donde está), añadirlo a las listas de `git add` de ambos workflows, y que el heavy lo vacíe y commitee al consumirlo. Separar `seen` del light y del heavy para que el heavy no descarte URLs que el light solo vio.
  - **Hecho cuando:** tras un light scan con candidatos, el archivo está en `main`, el log del heavy siguiente dice "promoted N pending", y al menos un evento nuevo cita una URL que vino del light scan. Cerrar #376.

- [x] **P-04** ✅ #410 (PR-01) — Ventana del heavy scan: desde `lastScan`, no 2 h fijas — S · Depende de P-01 · Toca `scripts/hourly-scan.ts:439,451,616`, `.github/workflows/hourly-scan.yml:122`
  - **Contexto:** con runs cada ~9 h y una ventana de 2 h, solo el 20% del tiempo queda cubierto. Además, el tope de 30 candidatos corta 16,212 a 2,310, y los descartados se marcan como vistos y no se vuelven a revisar.
  - **Hacer:** ventana = `max(state.lastScan − 30 min, now − 24 h)`. Marcar como vistos solo los candidatos triados. Subir el tope a unos 80 o agruparlos por tracker antes de cortar.
  - **Hecho cuando:** hay un test unitario de la ventana, y el log de un run real muestra una ventana igual al tiempo transcurrido desde el run anterior.

- [x] **P-05** ✅ #547 (PR-34) — Unificar light y heavy en un solo workflow — M · Depende de P-02, P-03, P-04 · Toca `light-scan.yml`, `hourly-scan.yml` (uno nuevo `scan.yml`), `docs/adr/` (nuevo ADR)
  - **Contexto:** dos workflows que comparten state compiten entre sí. Es la fuente de P-01 y P-03.
  - **Hacer:** escribir primero un ADR. Luego, cada 15 min: scan de keywords; solo si hay pending o algo ≥ 0.85, correr triage IA y la matriz act. Un solo dueño de `state.json`.
  - **Hecho cuando:** existe el ADR, durante 7 días no hay commits de state de dos workflows distintos, y el SLO de P-02 se cumple.

- [x] **P-06** ✅ #401 (PR-03) — Fecha real de publicación y fin de los ítems zombi — S · Toca `scripts/hourly-light-scan.ts:140,161`, `src/lib/realtime-sources.ts:33,38,81`, `scripts/hourly-types.ts:174`
  - **Contexto:** los ítems se estampan con la hora del scan. Los posts fijados de Bluesky y las previews de Telegram regresan cada 48 h: un clip de F-16 de febrero se alertó 4 veces y el post de "airstrikes on Venezuela" se recogió 32 veces. Además, Reuters no tiene RSS desde 2020 y falla en 97 de 97 runs.
  - **Hacer:** usar `pubDate`/`createdAt` reales, rechazar ítems de más de 24 h, saltar posts fijados y reposts, y quitar los feeds de Reuters (`hourly-light-scan.ts:140`, `hourly-scan.ts:49`, `tracker-feeds.ts:102`).
  - **Hecho cuando:** hay un test con un post fijado viejo (se descarta), y en 7 días ninguna URL aparece más de una vez en el triage log.

- [x] **P-07** ✅ #401 (PR-03) — Timeouts en todos los fetch del scan — XS · Toca `scripts/hourly-light-scan.ts:151`, `src/lib/realtime-sources.ts:28,61`
  - **Contexto:** un feed colgado agotó el timeout de 4 min del job el 11-28.
  - **Hacer:** `AbortSignal.timeout(15000)` y que cada fuente falle de forma aislada.
  - **Hecho cuando:** un test con un fetch que nunca resuelve termina en menos de 16 s y el resto de las fuentes sí se procesan.

- [x] **P-08** ✅ #535 (PR-21) — `alerts.json` en vivo sin rebuild — S · Depende de P-02 · Toca `worker/` (ruta GET `/alerts`), el scan (escribe en KV vía la API de Cloudflare o un endpoint con auth), `src/components/islands/shared/useAlerts.ts:8`, `src/lib/live-layers.ts:193`, la CSP (`BaseLayout.astro`, `public/_headers`)
  - **Contexto:** `deploy.yml` ignora `public/_hourly/**`, así que las alertas tardan 200 min de mediana en aparecer.
  - **Alternativa barata:** leer desde `raw.githubusercontent.com` con TTL (también requiere ajustar la CSP).
  - **Hecho cuando:** un alerta nueva es visible en el panel de alertas del home en ≤ 20 min sin que haya habido deploy, y `live-layers.test.ts` pasa con el host nuevo.

- [x] **P-09** ✅ #539 (PR-22) — Logging honesto en el scan — XS · Toca `scripts/hourly-light-scan.ts:549`, `.github/workflows/hourly-scan.yml:317`, `src/lib/triage-log.ts`
  - **Contexto:** `posted` cuenta duplicados saltados, "queued for heavy scan" nunca llega al heavy, las decisiones del heavy (incluido `new_tracker`) no van al triage log, y `discarded/` se escribe pero nunca se commitea.
  - **Hacer:** contar solo envíos confirmados (`message_id`), registrar cada envío, escribir las decisiones del heavy con `scanType: heavy`, y commitear o eliminar `discarded/`.
  - **Hecho cuando:** `/breaking-news-audit/` muestra entradas `heavy` y el número de `posted` coincide con los `message_id` de Telegram.

- [x] **P-10** ✅ #538 (PR-24) — Alerta del light scan también a Bluesky — S · Depende de P-06, C-05 · Toca `scripts/hourly-light-scan.ts` (`alertAndRecord`), `scripts/lib/bsky-retry.ts`
  - **Contexto:** hoy Bluesky no tiene camino de breaking; solo recibe la cola social nocturna.
  - **Hecho cuando:** una alerta aparece en Telegram y en Bluesky en el mismo run, con `langs` y sin duplicados (la rkey se elige antes de publicar).

- [x] **P-11** ✅ #543 (PR-23) — Revisar el scoring y el ruteo — S · Toca `src/lib/keyword-match.ts:41,48`, tests
  - **Contexto:** de 20 alertas muestreadas, ~9 no eran breaking y 3 fueron a un tracker equivocado (MH370 → `mh17-shootdown`, un erizo → `europe-climate-crisis-2026`). Hubo fallos reales: "Iran attacks Oman navigation systems" sacó 0.32.
  - **Hacer:** que un boost por nombre de tracker requiera coincidencia exacta de entidad, penalizar explainers y features, y crear un set de 40 casos etiquetados como fixture.
  - **Hecho cuando:** existe el fixture con ≥ 40 casos y precision/recall reportados en el test; MH370 ya no rutea a mh17.

- [x] **P-12** ✅ #415 (PR-16) — Quitar o recablear `telegram-notify.yml` — S · Toca `.github/workflows/telegram-notify.yml`, `scripts/telegram-channel.ts`, `scripts/hourly-post.ts`, `.github/workflows/update-data.yml:143`
  - **Contexto:** 74 runs verdes sin enviar nada desde el 9 de agosto. `today-updates.json` solo lo escriben pasos de X que están en `if: false` (`hourly-scan.yml:643,731`).
  - **Hacer:** o el job act escribe el manifiesto sin depender de X, o se borra el workflow junto con la lectura muerta del nightly.
  - **Hecho cuando:** o hay un post rico en Telegram tras un commit hourly, o el workflow ya no existe.

### Épica B — Build y deploy confiables (P0)

- [x] **B-01** ✅ #403 (PR-04) — Bajar el artefacto de Pages por debajo de 1 GB — S · Toca `src/pages/og/[tracker]/[eventSlug].png.ts` (y sus rutas)
  - **Contexto:** 1.34 GB contra un límite de 1 GB; ya causó 2 deploys con "Timeout reached". `dist/og` mide ≥ 668 MB por ~13k PNGs por evento.
  - **Medido el 7 dic** ([build-e2e-docker.md](audits/build-e2e-docker.md)): `dist` = 3.1 GB y 59 560 archivos; `dist/og` 802 MB (16 525 PNG por evento, 1 013 s de build); las copias es/fr/pt suman 718 MB porque cada página localizada lleva los props en inglés **y** los traducidos (−0.5 GB si no se duplican).
  - **Hacer:** generar OG por evento solo para los últimos 30 días o los trackers live, y para el resto apuntar `og:image` a la tarjeta del tracker. Considerar JPEG o WebP.
  - **Hecho cuando:** el log del deploy no muestra "exceeds the allowed size" y el tamaño del artefacto es < 900 MB.

- [x] **B-02** ✅ #562 — Renderizar OG en un proceso hijo — S · Depende de B-01 (mismos archivos) · Toca `src/pages/og/[tracker].png.ts:12-70`, `src/lib/og-render-worker.mjs`
  - **Contexto:** 4 de 131 builds murieron con exit 134 (`malloc(): unaligned tcache chunk`). Los worker threads comparten el heap y no aíslan la corrupción. Causa probable, ver **BX-01**: `og/[tracker].png.ts` descarga hasta 4 miniaturas remotas por tracker y las decodifica con sharp. Si BX-01 elimina los crashes, B-02 pasa a ser opcional.
  - **Hacer:** `child_process.fork` con un pool pequeño y PNG de fallback si el hijo muere.
  - **Hecho cuando:** un test con un SVG que hace crashear al renderizador produce el PNG de fallback y el build completa.

- [x] **B-03** ✅ #491 (PR-17) — Disparar el deploy desde `seed-tracker.yml` e `init-tracker.yml` — XS · Toca esos workflows
  - **Contexto:** Paraguay quedó 8.5 h sin contenido porque el seed llegó después de que arrancó el deploy.
  - **Hecho cuando:** después de un seed hay un run de `deploy.yml` con `event: workflow_dispatch`.

- [x] **B-04** ✅ #403 (PR-04) — Reintentar el build una vez ante exit 134 — XS · Toca `.github/workflows/deploy.yml` (paso "Build Astro site")
  - **Hecho cuando:** el workflow tiene el reintento y lo registra con un `::warning::`.

### Épica C — Canales y suscripciones (P0)

- [x] **C-01** ✅ #398 (PR-05) — Permitir `push.watchboard.dev` en la CSP — XS · Toca `src/layouts/BaseLayout.astro:125`, `public/_headers:16`, test nuevo junto a `live-layers.test.ts` (reusar `scripts/lib/csp-hosts.ts`)
  - **Contexto:** comprobado directamente: `connect-src` no incluye el host. Tanto `push-client.ts` como `newsletter.astro` lo llaman.
  - **Hacer:** añadir el host y un test que extraiga `API_BASE` de `src/lib/push-client.ts` y verifique que está en la CSP.
  - **Hecho cuando:** en producción, suscribirse a push desde Chromium crea la suscripción (el Worker responde 2xx) y PostHog no registra ningún `csp_violation` de ese host.

- [x] **C-02** ✅ #409 (PR-42) — Newsletter: integrar o retirar — S · Depende de **D3** · Toca `worker/handlers/newsletter.ts:166`, `src/pages/newsletter.astro`
  - **Hecho cuando:** o se envía un email de prueba real, o `/newsletter/` devuelve 404 y ya no se guarda ningún email.

- [x] **C-03** ✅ #416 (PR-11) — Autenticar `POST /cron` del Worker y desplegarlo desde CI — S · Toca `worker/index.ts:86-88`, nuevo workflow `deploy-worker.yml` (wrangler), borrar `functions/api/push/` (duplicado muerto)
  - **Contexto:** hoy el Worker se despliega a mano y puede divergir del repo.
  - **Hecho cuando:** `POST /cron` sin secret responde 401 y un cambio en `worker/` se despliega solo.

- [x] **C-04** ✅ #566 (X apagado con historial; falta que el dueño ponga `X_POSTING_ENABLED=false`) — Decidir X — XS · Depende de **D2** · Toca repo vars, `scripts/notify-social-proposals.ts`
  - **Contexto:** 0 tweets desde el 7 de abril, 78 entradas en `pending_review` y 75 propuestas notificadas sin ninguna aprobación. El estado de las credenciales es contradictorio.
  - **Hecho cuando:** o hay tweets publicados, o `X_POSTING_ENABLED` está apagado y las propuestas para X dejan de generarse.

- [x] **C-05** ✅ #538 (PR-24) — Texto público de alertas — S · Toca `scripts/hourly-light-scan.ts:263`
  - **Contexto:** hoy el texto público expone slug y score ("⚡ Breaking (slug, score 0.95)"), y fuentes tier 4 salen como "Breaking".
  - **Hacer:** titular, fuente con nombre y tier, enlace al tracker y una línea de etiqueta de IA (E6). Para el público, exigir tier ≤ 2 o corroboración de 2 fuentes; lo de tier 3–4 va solo a la cola.
  - **Hecho cuando:** un snapshot test fija el formato y ninguna alerta tier 4 sale como "Breaking".

- [x] **C-06** ✅ #460 (PR-31) — Perfil y posts de Bluesky — XS · Toca el perfil (manual), `scripts/generate-social-queue.ts:333,335`, poster de Bluesky
  - **Contexto:** sin display name ni bio, `utm_source=x` en links de Bluesky, sin `langs`, y EN/ES mezclados.
  - **Hecho cuando:** el perfil tiene nombre, bio, avatar y link; los posts llevan `langs` y `utm_source=bluesky`.

- [x] **C-07** ✅ #418 (PR-20) — Video diario sin titulares repetidos ni viejos — S · Toca `video/render.ts` (selección), `video/state/tracker-history.json`
  - **Contexto:** el mismo bullet apareció hasta 5 veces, el progress del 7 de diciembre mostraba "Nov 14: Starship…", y el caption en español va sin titulares.
  - **Hacer:** descartar ítems de más de 72 h, deduplicar entre días y considerar un video al día en vez de dos.
  - **Hecho cuando:** un test de selección rechaza ítems > 72 h y titulares repetidos en 3 días.

- [x] **C-08** ✅ #460 (PR-31) — Posters que recuperen slots perdidos — S · Toca `scripts/bluesky-post.ts`, `scripts/post-social-queue.ts`
  - **Contexto:** solo corrieron 60 de 120 slots y 4 entradas `auto_approved` nunca salieron.
  - **Hecho cuando:** hay un test en el que una entrada vencida del slot anterior (o de ayer) se publica en el siguiente run.

### Épica E4 — Confianza de los datos (P1)

- [x] **E4-01** ✅ #405 (PR-09) — Calcular `dayCount`, `dateline` y "Days of Conflict" en build — S · Toca `src/pages/[tracker]/index.astro`, `globe.astro`, `Hero.astro`, `KpiStrip.astro`, nuevo helper en `src/lib/` desde `startDate`; dejar de escribirlos en `scripts/update-data.ts:832`
  - **Contexto:** Iran muestra "DAY 255 — NOVEMBER 9" y un KPI de 210 cuando el día real es el 283; Ukraine muestra "Day 1,675 — Sep 25".
  - **Hecho cuando:** un test unitario del helper pasa y la página de Irán en producción muestra el día correcto.

- [x] **E4-02** ✅ #533 (PR-14) — Los KPIs se re-verifican o se marcan como viejos — M · Toca el prompt del nightly en `.github/workflows/update-data.yml` (~L279/293), `scripts/check-data-freshness.ts`, `KpiStrip.astro`
  - **Contexto:** 73% de los KPIs live tienen más de 90 días; hay KPIs con prosa ("23 (Pentagon tally, per Oct 30 reports)").
  - **Hacer:** el prompt exige revisar los KPIs de trackers live. El check de frescura alerta si un KPI live tiene más de 30 días. La UI muestra "as of {fecha}" en KPIs de más de 14 días. Limitar el largo del valor del KPI en el schema.
  - **Hecho cuando:** `check-data-freshness` lista los KPIs viejos, y tras 2 nightlies el porcentaje de KPIs live con más de 90 días baja del 50%.

- [x] **E4-03** ✅ #419 (PR-13) — Que `check-source-tiers.ts` revise de verdad — S · Toca `scripts/check-source-tiers.ts`
  - **Contexto:** reporta solo 8 hallazgos porque no lee `data/events/*.json` ni `events[].sources[]` dentro de las eras de `timeline.json`. Existen 1,067 fuentes de agregadores con tier 1–2 y 982 URLs de `news.google.com`.
  - **Hacer:** recorrer las particiones y las eras; marcar `news.google.com`, "Google News" y Yahoo con tier ≤ 2; añadir `--strict` para eventos nuevos en el finalize del nightly y en el act del hourly.
  - **Hecho cuando:** el script reporta ≥ 1,000 hallazgos sobre el corpus actual y `--strict` falla con un evento de prueba "Google News" tier 2.

- [x] **E4-04** ✅ #532 (PR-37) — Corregir los tiers y resolver los redirects de Google News — M · Depende de E4-03 · Nuevo script `scripts/fix-aggregator-sources.ts`
  - **Hacer:** resolver el redirect hacia la URL del medio, reasignar el tier según el dominio y degradar a tier 4 los que no se resuelvan. Correrlo primero con `--dry-run`.
  - **Hecho cuando:** `check-source-tiers` baja a < 50 hallazgos y un diff muestreado de 20 cambios se ve correcto.

- [x] **E4-05** ✅ #417 (PR-15) — Thumbnails que sean imágenes — S · Toca `scripts/backfill-media.ts`, el validador, `src/lib/media-utils.ts` (`usableMedia`)
  - **Contexto:** 3,690 de 10,581 (35%) apuntan a la página del artículo. En móvil se cargan fotos de 1920 px en miniaturas de 60 px.
  - **Hacer:** rechazar un thumbnail igual a la URL fuente o que no sea `image/*`; reescribir los parámetros de resize de CDNs conocidos (Al Jazeera, TOI) a ~160 px.
  - **Hecho cuando:** un test del validador pasa y la página móvil de Irán pesa < 2 MB.

- [x] **E4-06** ✅ #405 (PR-09) — No más actualizaciones vacías — S · Toca el prompt del nightly y del hourly act, `scripts/ensure-digests.ts`
  - **Contexto:** 38% de los digests solo cambian `meta`; `lastUpdated` sube sin noticias, lo que vuelve inútil el Data Freshness Alarm.
  - **Hacer:** no escribir digest ni subir `lastUpdated` si no cambió nada fuera de `meta`; añadir un `lastEventAt` separado.
  - **Hecho cuando:** un test de `ensure-digests` con un diff de solo `meta` no produce digest.

- [x] **E4-07** ✅ #419 (PR-13) — Dedupe por URL y por similitud antes de promover — S · Toca `scripts/hourly-scan.ts` (paso act), `scripts/lib/`
  - **Contexto:** el plan de Araghchi del 30 de noviembre volvió el 6 de diciembre desde una fuente tier 4 y marcado breaking; el F-16 en Hormuz entró 3 veces en 2 días; hay 37 pares casi duplicados en 60 días.
  - **Hecho cuando:** hay un test con los casos Araghchi y F-16, y el script de near-dupes da < 10 pares por 60 días.

- [x] **E4-08** ✅ #419 (PR-13) — Fechas completas en eventos de timeline live — S · Toca `src/lib/schemas.ts` (refine solo para trackers live), un script de migración
  - **Contexto:** 1,377 eventos fechados solo "2026" no se pueden ordenar ni filtrar.
  - **Hecho cuando:** el schema rechaza `year: "2026"` en trackers live nuevos y la migración deja < 100 sin fecha completa.

- [x] **E4-09** ✅ #532 (PR-37) — Verificación de afirmaciones de alto impacto — M · Toca el prompt act y un nuevo paso de verificación
  - **Contexto:** en 5 verificaciones, "300% tariffs" estaba fechado un mes después de lo real y "Hamas military wing chief" no estaba corroborado.
  - **Hacer:** los eventos `breaking` o con muertes requieren ≥ 2 fuentes independientes o una tier ≤ 2; si no, se marcan `status: unverified`.
  - **Hecho cuando:** el schema y la UI soportan `unverified`, y un test con un evento de una sola fuente tier 4 lo marca así.

### Épica F — Frontend: rendimiento, SEO e i18n (P1)

- [x] **F-01** ✅ #551 (PR-26) — HTML del tracker < 300 KB gz — M · Toca `src/pages/[tracker]/index.astro:137,143`, `src/pages/{es,fr,pt}/[tracker]/index.astro`
  - **Contexto:** `/iran-conflict/` pesa 5.0 MB raw (1.08 MB gz) y `/es/iran-conflict/` 12.8 MB raw (2.8 MB gz). `LatestEvents` recibe todos los eventos para mostrar 6, y las páginas de idioma son un fork viejo que inlinea `MobileTabShell` (5.1 MB) e `IntelMap` (2.6 MB).
  - **Hacer:** ≤ 20 eventos a `LatestEvents`, timeline lazy desde `/api/data/{slug}.json`, y portar es/fr/pt al patrón Loader. Idealmente las 4 rutas deberían compartir un solo componente de página.
  - **Hecho cuando:** `curl --compressed` muestra < 300 KB gz en las 4 variantes de `/iran-conflict/` y no hay regresión visual (screenshot).

- [x] **F-02** ✅ #407 (PR-06) — Arreglar React #418 en el home móvil — XS · Toca `src/components/islands/CommandCenter/CommandCenter.tsx:225`
  - **Contexto:** `useState(() => window.innerWidth < 768)` hace que el render del servidor y el del cliente no coincidan, y React re-renderiza una isla con 647 KB de props.
  - **Hecho cuando:** un Playwright con iPhone 13 en `/` y `/es/` no muestra errores #418 en la consola.

- [x] **F-03** ✅ #531 (PR-27) — Canonical y hreflang con locale — S · Toca `src/layouts/BaseLayout.astro:20-23`, `astro.config.mjs` (sitemap con i18n)
  - **Contexto:** `/es/iran-conflict/` tiene `canonical` apuntando a la URL en inglés, lo que le dice a Google que descarte 405 páginas. `/es/` no tiene alternos.
  - **Hecho cuando:** un test de build verifica que el canonical de `/es/x/` es `/es/x/`, que hay hreflang completo en home y trackers, y que el sitemap lleva `xhtml:link`.

- [x] **F-04** ✅ #542 (PR-28) — Las islas toman el locale de la ruta — S · Toca `getPreferredLocale` y las islas que lo usan
  - **Contexto:** con un navegador en inglés, `/es/` se ve en inglés.
  - **Hecho cuando:** un Playwright con `locale: 'en-US'` en `/es/` muestra el H1 y las islas en español.

- [x] **F-05** ✅ #536 (PR-29) — El onboarding no bloquea el contenido — S · Toca `MobileStoryCarousel.tsx` (respetar `enabled` en `<MobileOnboarding/>`), los estilos de los botones flotantes, el primer paso de `OnboardingTour.tsx`
  - **Contexto:** en desktop hay dos tours montados y un modal a pantalla completa en la primera visita.
  - **Hacer:** un primer paso que no bloquee (tooltip o banner en vez de modal).
  - **Hecho cuando:** en la primera visita en desktop el hero es visible sin interactuar y no existe el sheet móvil en el DOM.

- [x] **F-06** ✅ #552 (PR-39) — El globo del tracker con geografía — S · Toca `src/components/islands/CesiumGlobe/CesiumGlobe.tsx:794`, TLEs (snapshot en el light scan o quitar los grupos que fallan)
  - **Contexto:** se ven marcadores sobre una esfera negra, y hay 5 errores CORS de Celestrak por página.
  - **Hecho cuando:** un screenshot muestra costas y fronteras, y la consola no tiene errores CORS.

- [x] **F-07** ✅ #552 (PR-39) — LCP del home < 2.5 s en desktop — S · Toca el broadcast lower-third y el hero SSR
  - **Contexto:** el elemento LCP es `.broadcast-lt-kpi-value`, que aparece a los ~5 s.
  - **Hecho cuando:** PerformanceObserver mide LCP < 2.5 s en 3 corridas.

- [x] **F-08** ✅ #552 (PR-39) — Analytics con respeto al usuario — XS · Depende de **D8** · Toca `src/layouts/BaseLayout.astro:219`
  - **Contexto:** la grabación de sesiones arranca incluso con DNT=1; además se cargan 130 KB de recorder y surveys.
  - **Hecho cuando:** con `DNT: 1`, `has_opted_out_capturing()` devuelve true y la grabación no arranca.

- [x] **F-09** ✅ #531 (PR-27) — Sitemap y SEO técnico — S · Toca la config de sitemap, `src/pages/404.astro`, las OG PNG, los títulos
  - **Contexto:** 19,426 URLs sin `lastmod`; la 404 tiene canonical a `/404/` y no lleva noindex; la OG de Irán pesa 922 KB; los títulos de tracker no incluyen la marca.
  - **Hacer:** `lastmod` según el último evento; `noindex` para trackers con < N eventos (riesgo de "scaled content abuse").
  - **Hecho cuando:** el sitemap tiene `lastmod` y la 404 tiene `noindex`.

- [x] **F-10** ✅ #552 (PR-39) — Detalles de UI pendientes de junio — XS · Toca el ticker y `LatestEvents`
  - **Contexto:** doble "BREAKING" en el ticker, dos `<h2>` "Latest Events" y `/metrics/` de 79,400 px sin paginar.
  - **Hecho cuando:** cada uno se verifica en un screenshot.

### Épica E6 — Transparencia de IA y cumplimiento (P1)

- [x] **E6-01** ✅ #548 (PR-35) — Etiqueta de IA en cada superficie — S · Depende de **D4** · Toca `scripts/hourly-light-scan.ts` (texto de Telegram), el poster de Bluesky, `src/pages/rss*.ts` y `[tracker]/rss.xml.ts`, `scripts/generate-api.ts`, el caption del video y `ProvenanceBadge.astro`
  - **Contexto:** el art. 50(4) del EU AI Act aplica desde el 2 de agosto de 2026 y exige la etiqueta en la primera exposición. Una etiqueta de una línea cuesta menos confianza que una detallada (Reuters Institute 2026; experimentos de Trusting News y FAccT 2026).
  - **Hacer:** una línea corta, "Resumen generado con IA a partir de fuentes citadas · Metodología", en todas las superficies.
  - **Hecho cuando:** un test de snapshot por superficie contiene la etiqueta.

- [x] **E6-02** ✅ #548 (PR-35) — Páginas de metodología y de correcciones — S · Toca nuevas `src/pages/methodology.astro` y `corrections.astro` (más sus variantes `/es/`), el footer
  - **Contexto:** los sitios que NewsGuard clasifica como granjas de contenido de IA no tienen supervisión humana ni divulgación. Una metodología pública, un registro de correcciones y la escala de tiers explicada separan a Watchboard de ese perfil.
  - **Hacer:** explicar el pipeline real, la escala de tiers, qué es IA y qué no, cómo reportar un error (issue de GitHub) y un log de correcciones alimentado por un JSON.
  - **Hecho cuando:** ambas páginas están enlazadas desde el footer y desde la etiqueta de E6-01.

- [x] **E6-03** ✅ #531 (PR-27) — `noindex` para trackers delgados — XS · Toca el layout de tracker
  - **Contexto:** es el riesgo de "scaled content abuse" de Google con 134 trackers generados automáticamente.
  - **Hecho cuando:** los trackers con < 10 eventos o sin evento en 90 días llevan `noindex` y salen del sitemap.

### Épica E7 — Cartera de trackers y relevancia (P1)

- [x] **E7-01** ✅ #412 (PR-41) — Archivar trackers muertos — S · Depende de **D6** · Toca el `status` en `trackers/{slug}/tracker.json`
  - **Candidatos:** russia-biolab-incident-2026, pakistan-kp-emergency-2026, venezuela-earthquake-2026, indonesia-flores-earthquake, nepal-china-flash-floods, canada-wildfires-2026, georgia-crisis, shield-of-the-americas, bolivia-crisis-2026, kenya-genz-protests, brics. Además, fusionar o ralentizar los 6 trackers de "progreso" científico (66–70 días sin eventos).
  - **Hecho cuando:** los trackers archivados ya no aparecen en las matrices del nightly ni del hourly (comprobado en el log del resolve).

- [x] **E7-02** ✅ #540 (PR-33) — Arreglar Prune — S · Toca `.github/workflows/tracker-lifecycle.yml:363-381`, el template de tracker de hourly-scan
  - **Contexto:** Prune nunca ha abierto un issue: se salta los trackers sin `updatePolicy` y su umbral nunca se alcanza.
  - **Hacer:** incluir todos los trackers; umbral de "sin evento en 45 días" o ≥ 10 runs quietos; `updatePolicy` obligatorio en los trackers nuevos.
  - **Hecho cuando:** un dry-run lista los candidatos de E7-01.

- [x] **E7-03** ✅ decidido "ninguno por ahora"; propuesta de raíz en #565 (`docs/proposals/trackers-scout-raiz.md`) — Crear trackers para historias grandes ausentes — M · Depende de **D9** · Usar `init-tracker.yml`
  - **Candidatos:** ai-crypto-encryption-shock, spain-political-crisis-2026, la CPI de Duterte y el impeachment de Sara Duterte (#396), nvidia/AI-chips (#397/#349). Triar los 20 issues abiertos de Scout (los más viejos son #317 y #318, del 11 de octubre).
  - **Hecho cuando:** los trackers están live con seed, y los issues de Scout están cerrados o etiquetados.

- [x] **E7-04** ✅ #540 (PR-33) — `new_tracker` como borrador con compuerta humana — S · Depende de **D9** · Toca `hourly-scan.yml` (rama new_tracker), `tracker-config.ts`
  - **Hecho cuando:** una decisión `new_tracker` crea un tracker en `draft` más un issue, y nada se publica hasta aprobarlo.

- [x] **E7-05** ✅ #404 (PR-08) — Traducciones: español vivo — M · Depende de **D5** · Toca `.github/workflows/translate-data.yml`, `scripts/check-translation-freshness.ts`
  - **Contexto:** es y pt tienen 57 trackers con 234 días de atraso; 77 trackers no tienen es; solo se traducen `meta`, `kpis` y `digests`.
  - **Hacer:** reactivar es diario para los trackers live y decidir sobre pt.
  - **Hecho cuando:** el lag mediano de es es < 3 días en los trackers live.

### Épica S — Seguridad (P1/P2)

- [x] **S-01** ✅ #402 (PR-02) — Validar `suggestedSlug` y no interpolarlo en el shell — XS · Toca `.github/workflows/hourly-scan.yml:201,768,773,969`
  - **Hacer:** regex `^[a-z0-9-]{3,60}$` y pasarlo vía `env:`.
  - **Hecho cuando:** un plan de prueba con slug `a";id;"` se descarta, y actionlint y zizmor salen limpios.

- [x] **S-02** ✅ #541 (PR-38) — Quitar `--dangerously-skip-permissions` del triage — S · Toca `hourly-scan.yml:139,500,683`
  - **Contexto:** el agente lee contenido no confiable (RSS, Telegram) con `contents: write` y `actions: write`.
  - **Hacer:** usar `--allowedTools` mínimos por paso y `persist-credentials: false` donde no se haga push.
  - **Hecho cuando:** un run real completa con las herramientas restringidas.

- [x] **S-03** ✅ #541 (PR-38) — Inputs de `workflow_dispatch` vía `env` — XS · Toca `init-tracker.yml`, `seed-tracker.yml`, `translate-data.yml`, `e2e-diagnostic.yml:53`, `x-api-check.yml:59`
  - **Hecho cuando:** zizmor no reporta template injection.

- [x] **S-04** ✅ #541 (PR-38) — Dependencias — S · Toca `package.json`
  - **Contexto:** `npm audit` reporta 7 high (zod, @atproto, dompurify, vite); @astrojs/react va 3 majors atrás (4.4 frente a 7.1).
  - **Hacer:** `npm audit fix` y subir @astrojs/react; zod 4 en un PR aparte, porque toca todos los schemas.
  - **Hecho cuando:** tests, check-types y el build de CI pasan, y `npm audit --audit-level=high` baja.

### Épica O — Observabilidad y métricas de verdad (P1)

- [x] **O-01** ✅ #534 (PR-36) — Medir la latencia y la ventaja de detección — S · Toca `src/lib/triage-log.ts`, `public/_metrics/`, `/metrics/`
  - **Contexto:** ningún competidor publica su latencia. Medirla y publicarla es a la vez diferenciador y control de calidad.
  - **Hacer:** guardar `publishedAt`, `firstSeenAt`, `alertedAt`, `committedAt` y `liveAt` por ítem, y calcular la ventaja frente a la primera fuente tier 1–2.
  - **Hecho cuando:** `/metrics/` muestra p50 y p90 por etapa de los últimos 7 días.

- [x] **O-02** ✅ #534 (PR-36) — Medir la audiencia — XS · Toca `credential-canary.yml` o un nuevo script en `public/_metrics/audience.json`
  - **Contexto:** hoy nadie sabe cuántos usuarios hay. PostHog no se revisó en esta auditoría por falta de acceso: revisarlo es lo primero que debes hacer tú.
  - **Hacer:** registrar a diario el `getChatMemberCount` de Telegram, el `followersCount` de Bluesky, las suscripciones push (KV) y las visitas de PostHog (si hay API key).
  - **Hecho cuando:** hay una serie diaria en `audience.json` y una gráfica en `/metrics/`.

- [x] **O-03** ✅ #534 (PR-36) — Canary de entrega real, no solo de credenciales — S · Toca `credential-canary.yml`
  - **Hacer:** verificar que el último light scan tiene menos de 30 min, que el último envío a Telegram tiene menos de 24 h, que el último deploy es posterior al último commit de datos y que el artefacto es < 1 GB; enviar alertas al chat privado de ops.
  - **Hecho cuando:** romper a propósito uno de esos puntos en un dry-run hace saltar la alerta.

- [x] **O-04** ✅ #413 (PR-18) — Self-review que avance y que alguien lea — XS · Toca `self-review.yml:120-123`, `scripts/lib/self-review.ts:86`
  - **Contexto:** la rotación está atascada en `silent-failure` y hay 6 issues sin atender.
  - **Hacer:** cerrar #374 y #380 como duplicados de #394; un resumen semanal al chat de ops.
  - **Hecho cuando:** el siguiente run commitea `state.json` y elige otra dimensión.

### Épica D — Distribución y crecimiento (P2; requiere decisiones y trabajo humano)

Basado en el [informe externo](reports/Watchboard%20crecimiento%20y%20competencia.md). Primero hay que arreglar P, B y C: no tiene sentido traer gente a un producto cuyas alertas llegan 4 h tarde y cuyos KPIs llevan 3 meses viejos.

- [x] **D-01** ✅ #567 — Posicionamiento — Depende de **D7**: "el contexto verificable después de la alerta". Reescribir el hero, la meta description y el README. No competir con Liveuamap o DeepState en velocidad.
- [x] **D-02** ✅ (parte en español: canales aparte de Telegram y Bluesky #614, asiento para México y Latinoamérica en la edición diaria, traducciones con la región primero; los canales nuevos, WhatsApp, YouTube y TikTok, no por ahora, decisión del dueño, 2026-12-24) — Apostar por el español y LatAm: trackers de México (seguridad, Sheinbaum, cárteles) y LatAm al día, en español real. Canales de la región: **WhatsApp Channels, YouTube Shorts y TikTok** (Telegram, Bluesky y X apenas pesan ahí). Los posts de video ya se generan; falta publicarlos en esos canales (los adaptadores de Meta e Instagram ya existen como stub).
- [x] **D-03** ✅ #568 — Preparar el "momento shock": tener plantillas listas para abrir un tracker en menos de 6 h cuando estalle algo grande, porque así despegaron Flightradar24, Liveuamap, OWID y World Monitor. Requiere E7-04 y P-05.
- **D-04** (pospuesto sin fecha por el dueño, 2026-12-24) Lanzamiento en comunidades con texto **escrito a mano**: r/OSINT exige código público y prohíbe textos de IA y marketing, y los borradores de `docs/launch-posts.md` (emoji, "AI-powered") son justo lo que esas reglas eliminan. Show HN con una demo concreta (por ejemplo, la página de latencia de O-01) y no un listado de features.
- **D-05** (pospuesto sin fecha por el dueño, 2026-12-24) (licencia: todos los derechos reservados y embeds con permiso, #567; falta ofrecerlos a medios) Embeds para periodistas y bloggers (ya existe `embed/[tracker]`): documentarlos y ofrecerlos a medios en español.
- **D-06** (cerrado 2026-12-24: opcional y en la cuenta del dueño; el dominio ya está verificado en el DNS) Search Console: verificar indexación, enviar los sitemaps y revisar la cobertura de `/es/` después de F-03.

### Épica H — Higiene (P3)

- [x] **H-01** ✅ #553 (PR-40) — Borrar los archivos sueltos de la raíz (`probe*.ts`, `repro*.mjs`, `test-{collision-scan,geoparse,uk}.ts`, `*-simulation-*.txt`) y los scripts sin uso: `post-social.ts`, `generate-social-drafts.ts`, `generate-social-preview.ts`, `generate-header-image.ts`, `generate-profile-image.ts`, `cleanup-trash-thumbnails.ts` y `generate-artemis-trajectory.ts`. `generate-hook.ts` y `generate-stat-card.ts` hay que cablearlos o dejar de describirlos como vivos. Hecho cuando el grep de referencias sale vacío y los tests pasan.
- [x] **H-02** ✅ #411 (PR-19) — Podar las particiones del triage-log a 8 semanas (`src/lib/triage-log.ts`) y no servir `state.json` (470 KB) públicamente. Hoy pesan 28 MB y crecen unos 2 MB por semana.
- [x] **H-03** ✅ #553 (PR-40) — Actualizar la documentación. En CLAUDE.md: 125 → 134 trackers, "Astro 5" → 7, y las descripciones de `generate-stat-card`/`generate-hook`. En TECH_DEBT.md: TD-014.
- [x] **H-04** ✅ #553 (PR-40) — Escribir un ADR sobre la historia del repo: 556 MiB de los 775 MiB son `public/_hourly`, más 139 MiB de MP4. Decidir si mover los logs fuera de git (artefactos, R2 o una rama huérfana). **No reescribir historia sin una decisión explícita.**
- [x] **H-05** ✅ #553 (PR-40) — `public/_metrics/index.json` provoca el 70% de los conflictos de push en la matriz act. Hacer que cada job escriba su propio archivo y que el finalize los agregue.

### Segunda ronda — items nuevos

Vienen de las auditorías de la 2ª ronda. Cada item remite a la tabla de su auditoría, que trae los archivos exactos y el criterio de aceptación completo; aquí solo va lo necesario para priorizar.

#### Épica AI — Capa de IA y prompts (P0/P1) · fuente: [audits/prompts-ia.md](audits/prompts-ia.md)

- [x] **AI-01** ✅ #402 (PR-02) — Los prompts reciben `$(…)` literal — **XS, P0** · Toca `hourly-scan.yml:502-549` (act) y los prompts de seed, init, batch-init y new_tracker
  - **Contexto:** `prompt:` de claude-code-action no pasa por shell. Verificado en el log del job 145558049924: el modelo recibe el texto literal `$(cat /tmp/schemas-condensed.txt)`. Trabaja sin schema, sin config ni media, y siempre escribe en el archivo de *hoy*. Así se cuelan noticias viejas como nuevas.
  - **Hacer:** generar el prompt en un paso previo (archivo renderizado con las variables) y pasarlo como output de ese paso (`${{ steps.render.outputs.prompt }}`, que GitHub sí expande) o como archivo que el prompt pida leer, más un test en `lint-workflows.yml` que falle si un prompt contiene `$(` (R7).
  - **Hecho cuando:** el log de un run act muestra el schema expandido y `lint-workflows` falla ante un `$(` en un prompt.
- [x] **AI-02** ✅ #533 (PR-14) — Reescribir el prompt del nightly — **M, P1** · `update-data.yml:244-366` (§6.1 trae el reemplazo)
  - **Contexto:** mediana de 2 búsquedas y 7 de 30 turnos; en 57% de los runs el agente no añade nada. Además ordena usar la URL del artículo como thumbnail (`:314`) y lo prohíbe tres líneas después (`:377`), el ejemplo de `year` es `"2026"` (`:369`) y no pide revisar KPIs.
  - **Hecho cuando:** salida estructurada con búsquedas y eventos por tracker (R6), mediana ≥ 4 búsquedas, y < 30% de runs "quiet" en trackers live.
- [x] **AI-03** ✅ #537 (PR-25) — Reescribir los prompts del hourly act y del triage — **S** (§6.2, §6.3)
  - **Contexto:** el ejemplo pone Al Jazeera en tier 1 (`hourly-scan.yml:537`) y no hay regla para agregadores.
  - **Depende de:** AI-01.
- [x] **AI-04** ✅ #405 (PR-09) — Sacar del modelo lo determinista (R1 y R3) — **S**
  - **Hacer:** estampar `lastUpdated` y escribir el digest solo si hubo cambios fuera de `meta`/`digests`/`update-log`.
  - **Nota:** se fusiona con E4-06.
- [x] **AI-05** ✅ #419 (PR-13) — Linter de eventos nuevos (R4) — **M**: thumbnail == url; agregador con tier < 4; `year` sin día; duplicado ±7–14 días; URL ya citada antes (noticia vieja); cifras del título ausentes de la fuente; fecha de publicación a más de 2 días de la partición.
  - **Nota:** fusiona E4-03, E4-07 y E4-08 con los patrones del fact-check.
  - **Hecho cuando:** corre bloqueando en el finalize y en el act, y los 18 errores del fact-check que son detectables se rechazan en un test con fixtures.
- [x] **AI-06** ✅ #419 (PR-13) — Tabla fija medio → tier — **S**
  - **Contexto:** el modelo no decide el tier: en el fact-check los 4 eventos "tier 1" eran medios y no fuentes oficiales.
  - **Hacer:** tier 1 solo para una allowlist de dominios oficiales y agregadores fijos en tier 4.
  - **Archivos:** nuevo `src/lib/source-tiers.ts` usado por el linter y por los prompts.
- [x] **AI-07** ✅ #534 (PR-36) — Guardia de cuota (R9) — **S**: alerta a ops con `utilization` ≥ 0.85; con ≥ 0.95 el nightly salta los trackers lentos.
  - **Contexto:** la ventana semanal de Max llegó al 98% el 6 de diciembre sin aviso, y si se agota el nightly sale verde de todos modos.
- [x] **AI-08** ✅ #533 (PR-14) — Extender el normalizador de enums a `timeline.json` (R5) y prohibir agentes en background en todos los prompts (R10) — **XS**
- [x] **AI-09** ✅ #533 (PR-14) — Un solo `vars.CLAUDE_MODEL` en los 9 workflows (R8) — **XS**
- [x] **AI-10** ✅ #460 (PR-31) — Cola social: prompt de 90 KB con reglas muertas (memes, fr/pt), un juez que se califica a sí mismo y digests huecos (R11 + subsistemas S-d) — **S**

#### Épica T — Traducciones (P0 para es) · fuente: [audits/accesibilidad-traducciones.md](audits/accesibilidad-traducciones.md) §Action items

- [x] **T-01** ✅ #400 (PR-07) — Dejar de servir traducciones viejas (T1) — **S, P0**
  - **Contexto:** `src/lib/data.ts:53` prefiere `data-es/` aunque tenga 234 días. `/es/iran-conflict/` muestra el titular de abril y un navegador en español ve titulares de abril **en el home inglés** (`index.astro:120`).
  - **Hecho cuando:** un test en el que la meta es es más vieja que en devuelve la inglesa, y `/` con `es-MX` muestra el titular de hoy.
- [x] **T-02** ✅ #404 (PR-08) — Desbloquear `translate-data.yml` (T2 + T3) — **S, P0**
  - **Contexto:** la validación es de todo o nada, así que 80 archivos viejos bloquean el commit y el job sale verde sin publicar nada. Además `translation-hashes.json` es uno solo para los tres idiomas y hoy dice `"fr"` en los 134.
  - **Hecho cuando:** la próxima corrida es actualiza ≥ 1 `meta.json`, y un fallo pone el job en rojo y alerta.
- [x] **T-03** ✅ #542 (PR-28) — Purgar las copias inglesas disfrazadas de traducción y añadir un check en CI (T4 + T5) — **S**
- [x] **T-04** ✅ #542 (PR-28) — Prompt de traducción con glosario, sentence case, datelines y formato numérico (T6) — **XS**
- [x] **T-05** ✅ #542 (PR-28) — Idioma de la UI desde la URL y literales a `t()` (T7 + T8; fusiona F-04) — **M**
- [x] **T-06** ✅ #542 (PR-28) — Español neutro/mexicano consistente en la UI (T9) — **XS**

#### Épica A11Y — Accesibilidad WCAG 2.2 AA (P1) · fuente: la misma auditoría, A1–A9

- [x] **A11Y-01** ✅ #536 (PR-29) — Un solo diálogo en el tour con trampa de foco correcta y fondo `inert` (A1; fusiona F-05) — **S**
- [x] **A11Y-02** ✅ #536 (PR-29) — Foco en los paneles de alertas y dossier, y dossier abrible desde el teclado (A2) — **S**
- [x] **A11Y-03** ✅ #536 (PR-29) — Respetar `prefers-reduced-motion` y añadir un botón de pausa (A3) — **S**
- [x] **A11Y-04** ✅ #550 (PR-30) — Quitar el `nested-interactive` del feed: 134 casos (A4) — **XS**
- [x] **A11Y-05** ✅ #550 (PR-30) — Contraste (A5) — **XS**
- [x] **A11Y-06** ✅ #550 (PR-30) — Nombres accesibles, `<h1>` en el globo y objetivos táctiles (A6 + A8) — **S**
- [x] **A11Y-07** ✅ #550 (PR-30) — Skip link funcional (A7) y gate de axe en CI con baseline (A9) — **S**

#### Épica V — Video diario · fuente: [audits/subsistemas.md](audits/subsistemas.md) §1

- [x] **V-01** ✅ #418 (PR-20) — Deduplicar titulares en una ventana ≥ 14 días y basar `noveltyBonus` en el titular (V-a); excluir titulares viejos o negativos del progress (V-b) — **S**
  - **Contexto:** el 44% de los titulares del video breaking se repiten (cada 4 días exactos) y el 80% de los del progress.
  - **Nota:** reemplaza C-07.
- [x] **V-02** ✅ #399 (PR-10) — `/videos/` y `/vote/` están vacíos en producción por la ruta del JSON (V-c + T-c) — **XS**
- [x] **V-03** ✅ #418 (PR-20) — Normalizar el volumen a −14 LUFS (hoy −25) (V-d) — **XS**
- [x] **V-04** ✅ #418 (PR-20) — Publicar la narración en español o dejar de generarla (V-e + T10) y decidir Meta/YouTube (V-f) — **S**, decisión

#### Épica SC — Social Command Center · fuente: [audits/subsistemas.md](audits/subsistemas.md) §2

- [x] **SC-01** ✅ #460 (PR-31) — Que "Approve" deje de sobrescribir la cola (S-a) — **S, P1**
  - **Riesgo:** el día que alguien apruebe algo se pueden perder registros de publicación y duplicar posts.
- [x] **SC-02** ✅ #460 (PR-31) — Pedir un PAT con scopes mínimos en la UI y `noindex` en `/social/` (S-b) — **XS**
- [x] **SC-03** ✅ #460 (PR-31) — Presupuesto por plataforma: Bluesky gasta hoy el presupuesto de X (S-c) — **XS**
- [x] **SC-04** ✅ #460 (PR-31) — Juez independiente o quitar el score (S-d); weekly digest publicable (S-e) — **S**

#### Épica VT — Votación (decisión) · fuente: [audits/subsistemas.md](audits/subsistemas.md) §3

- [x] **VT-01** ✅ #563 (se mantiene) — Decidir si se mantiene `/vote` (T-a) — **decisión**
  - **Contexto:** 0 votos en su historia. El voto externo probablemente no cuenta porque GitHub ignora el label que pone la URL, y nada enlaza a `/vote`.
  - **Si se mantiene:** T-b, T-d y T-e. **Si no:** borrar la página y el workflow.

#### Épica BX — Build, e2e y Docker · fuente: [audits/build-e2e-docker.md](audits/build-e2e-docker.md)

- [x] **BX-01** ✅ #403 (PR-04) — Quitar la descarga remota de miniaturas del OG por tracker — **S** · Toca `src/pages/og/[tracker].png.ts`, `astro.config.mjs` (comentario)
  - **Contexto:** los 3 `exit 134` de CI son abortos nativos de glibc (corrupción del heap) en la fase de OG por tracker, no un OOM de V8. Esa ruta descarga hasta 4 imágenes de terceros y las pasa a sharp: entrada no confiable, unos 3 min de build y builds no deterministas. El comentario de `astro.config.mjs` dice lo contrario.
  - **Hacer:** usar solo assets locales (o un backfill que guarde los PNG en el repo) y corregir el comentario.
  - **Hecho cuando:** el build no hace ninguna petición de red en la fase OG (comprobado con la red cortada) y 10 deploys seguidos terminan sin exit 134.
- [x] **BX-02** ✅ #406 (PR-43) — Fallar el build ante IDs de evento duplicados y deduplicar los 196 actuales — **S** · Toca `scripts/validate-data*`, `getStaticPaths` de las rutas de evento, datos
  - **Contexto:** 196 eventos no tienen página ni OG y nadie se entera (392 avisos "Could not render" en el log).
  - **Hecho cuando:** un ID duplicado hace fallar `validate-data` con el archivo y el ID, y el build no emite ningún "Could not render".
- [x] **BX-03** ✅ #414 (PR-45) — Imagen Docker usable: `COPY --chown`, tmpfs con `uid=101,gid=101` y smoke test en modo read-only — **XS** · Toca `Dockerfile`, `docker-compose.yml`, `tests/docker-smoke.sh`, `docker/nginx.conf` (quitar el `wasm` duplicado)
  - **Contexto:** la imagen pesa 8.9 GB porque `RUN chown -R` copia `dist` otra vez; `docker compose up` entra en un bucle de reinicios porque nginx no puede escribir en la tmpfs (el arreglo está comprobado).
  - **Hecho cuando:** la imagen pesa < 4 GB y `docker compose up` responde 200 en `/`; el smoke test corre también con `--read-only --tmpfs …`.
- [x] **BX-04** ✅ #451 (PR-44) — Volver a ejecutar los gates de CI — **XS** · Toca `.github/workflows/e2e.yml`, `build-check.yml`, `docker-publish.yml`
  - **Contexto:** llevan 49 días sin correr porque los pushes de los bots no disparan workflows; la imagen `latest` de GHCR es del 19 de octubre.
  - **Hacer:** añadir `schedule` o `workflow_run` desde `deploy.yml`; en `docker-publish`, reutilizar el `dist` del deploy en lugar de reconstruir el sitio.
  - **Hecho cuando:** los tres workflows tienen un run de los últimos 7 días y la imagen de GHCR tiene datos de esta semana.
- [x] **BX-05** ✅ #451 (PR-44) — Estabilizar `dossier.spec.ts:50` — **S** · Toca `tests/e2e/dossier.spec.ts`
  - **Contexto:** 70 de 71 pruebas pasan; esta falla 2 de cada 3 veces porque hace clic derecho en el centro del globo, donde puede haber pines en vivo.
  - **Hecho cuando:** 10 ejecuciones seguidas pasan.
- [x] **BX-06** ✅ #451 (PR-44) — Tests live con `User-Agent` identificable y ejecución semanal no bloqueante — **XS** · Toca `tests/live/dossier.live.test.ts`, workflow nuevo
  - **Contexto:** los dos tests live dan 403 porque Node envía `User-Agent: node`; con uno real pasan.
  - **Hecho cuando:** `npm run test:live` pasa y existe un run semanal.
- [x] **BX-07** ✅ #451 (PR-44) — Playwright contra el `dist` construido, con su CSP de hashes — **S** · Toca un job nuevo en `e2e.yml`
  - **Contexto:** hoy nada prueba el sitio tal como se publica; un script inline rechazado por la CSP pasaría desapercibido.
  - **Hecho cuando:** un subconjunto de e2e corre contra `astro preview` o nginx y falla si aparece un `csp_violation`.

#### Épica M — Servidor MCP · fuente: [audits/subsistemas.md](audits/subsistemas.md) §4

- [x] **M-01** ✅ #420 (PR-32) — La ruta de producción (`npm run build && npm start`) devuelve vacío porque busca los datos en otro directorio; añadir un smoke test en CI (M-a + M-b) — **S**
- [x] **M-02** ✅ #420 (PR-32) — Respuestas acotadas (`get_breaking_news` devuelve 305k caracteres y `list_trackers` llega truncado a mitad del JSON), `search_events` ordenado por fecha y README correcto (M-c, M-d, M-e) — **S**

#### Épica AUD — Medición de audiencia · fuente: [audits/audiencia.md](audits/audiencia.md)

- [x] **AUD-01** ✅ (2026-12-24: `traffic-history.json` tiene las visitas por día y canal desde abril y el bloque `readers` cuántos vuelven a 7 y 30 días; se ve en `/metrics/`) — Revisar PostHog y Cloudflare Web Analytics: visitantes únicos semanales sin bots, referrers del 19–26 de noviembre y retención a 7 y 30 días — **humano, XS**
- **AUD-02** (cerrado 2026-12-24 con D-06) Dar de alta Search Console y Bing Webmaster y enviar los sitemaps (fusiona D-06) — **humano, XS**
- [x] **AUD-03** ✅ #534 (PR-36) — Guardar a diario el tráfico de GitHub (se pierde a los 14 días) y publicar `audience.json` con totales (fusiona O-02); llenar `utmClicks` o eliminarlo — **S**

---

## 6. Cómo ejecutar esto con subagentes

### 6.1 Oleadas paralelizables sin conflictos de archivos

Cada oleada agrupa tareas que **no tocan los mismos archivos** y pueden ir en ramas y PRs paralelos. Las tareas con decisión pendiente (`D*`) esperan tu respuesta.

| Oleada | Tareas en paralelo | Archivos "propiedad" de cada una |
|---|---|---|
| **1** (P0 sin decisiones) | P-01 + P-04 (un agente) · P-06 + P-07 (un agente) · B-01 → B-02 (un agente, en secuencia) · C-01 · F-02 · S-01 | `scripts/hourly-scan.ts` · `scripts/hourly-light-scan.ts` y `src/lib/realtime-sources.ts` · `src/pages/og/**` · `BaseLayout.astro` y `public/_headers` · `CommandCenter.tsx` · `hourly-scan.yml` (solo las líneas del slug) |
| **2** | P-02 (requiere D1) · P-03 (después de P-01) · B-03 + B-04 · E4-01 · E4-03 · O-04 · H-02 | `worker/**` · `hourly-types.ts`, `.gitignore` y la sección add de `light-scan.yml` · `deploy.yml` y `seed-tracker.yml` · helper nuevo y componentes del hero · `check-source-tiers.ts` · `self-review*` · `triage-log.ts` |
| **3** | P-08 · P-09 · P-11 · C-05 → P-10 · F-01 · F-03 (después de C-01) · E4-05 · E4-06 · E7-02 | Worker y `useAlerts.ts` · logging · `keyword-match.ts` · alertas públicas · páginas de tracker · `BaseLayout` (canonical) · `media-utils.ts` · prompts y `ensure-digests` · `tracker-lifecycle.yml` |
| **4** | P-05 (ADR primero) · E4-02 · E4-04 · E4-07 · E4-09 · E6-* · F-04…F-10 · O-01…O-03 | Varios. Coordinar `hourly-scan.yml` y `update-data.yml` para que no los toquen dos agentes a la vez |
| **Humano** | D1–D9, C-04, E7-01, E7-03, D-01…D-06 | — |

**Archivos calientes**, con un solo agente a la vez: `scripts/hourly-scan.ts`, `.github/workflows/hourly-scan.yml`, `.github/workflows/update-data.yml`, `src/layouts/BaseLayout.astro`, `src/pages/[tracker]/index.astro`.

### 6.2 Plantilla de brief para cada subagente

```
Eres un desarrollador en el repo watchboard (Astro 7 + scripts TS + GitHub Actions).
Lee primero: CLAUDE.md, docs/silent-failure-patterns.md y la tarea <ID> en
docs/reviews/2026-12/README.md (más la sección citada de docs/reviews/2026-12/audits/<área>.md).

Tarea: <ID — título>.
Contexto: <pegar Contexto del item>.
Alcance: SOLO estos archivos: <lista "Toca">. Si necesitas tocar otro, detente y repórtalo.
Fuera de alcance: <tareas vecinas que otro agente tiene>.

Hecho cuando: <pegar "Hecho cuando">. Verifica el ARTEFACTO (archivo, página, log,
conteo), no el exit code. Corre `npm test` y `npm run check-types`; si tocaste páginas,
`npm run build` (tarda ~10 min y puede pasar 18 en máquinas de 4 cores).

Entrega: rama `claude/<id>-<slug>`, commits pequeños, PR con la evidencia de verificación
(salida de comandos y screenshots). No habilites auto-merge: main no tiene protección
y el merge se dispara al instante (ver CLAUDE.md, "Merging").
```

### 6.3 Reglas para que los agentes no repitan el patrón

1. **Un verde no prueba nada.** Toda tarea tiene un "Hecho cuando" que inspecciona el resultado real, como `state.json` en `main`, la API de runs, un screenshot o el tamaño del artefacto.
2. **Los commits de bots no disparan CI** (GITHUB_TOKEN). El test de una tarea tiene que correr en el PR humano, no en el commit automático posterior.
3. **Las rutas `[tracker]` son invisibles a los pathspecs simples de git** (ver `silent-failure-patterns.md`). Hay que entrecomillarlas o escaparlas.
4. **Nada de secretos en `[vars]`, prompts ni logs.** Las alertas de infraestructura van a `TELEGRAM_ALERT_CHAT_ID`, nunca al canal público.
5. **Revisión de seguridad** (`/security-review`) en todo PR que toque workflows con `claude-code-action`, el Worker o el manejo de contenido de feeds.
6. Cerrar el issue relacionado (#376, #374, #380…) en el mismo PR.

---

## 7. Métricas de éxito

| Métrica | Hoy | 30 días | 90 días |
|---|---|---|---|
| Runs del scan por día (de 96) | ~3 | ≥ 86 | ≥ 90 |
| Publicación → alerta (p50 / p90) | ~4 h / 8.5 h | ≤ 30 min / 90 min | ≤ 20 min / 45 min |
| Publicación → dato en tracker (p50) | 12–20 h | ≤ 3 h | ≤ 90 min |
| Candidatos del light scan que llegan a un evento | 0% | > 10% | > 25% |
| Artefacto de Pages | 1.34 GB | < 900 MB | < 700 MB |
| KPIs live con más de 90 días | 73% | < 40% | < 10% |
| Fuentes de agregadores con tier 1–2 | 1,067 | < 200 | < 50 |
| Thumbnails que no son imagen | 35% | < 10% | < 2% |
| HTML gz de `/iran-conflict/` (en / es) | 1.08 / 2.8 MB | < 300 KB | < 200 KB |
| Lag de traducción es (trackers live) | 234 d | < 7 d | < 2 d |
| Audiencia (Telegram + Bluesky + push + email) | 23 | medida a diario | 500 |
| Visitantes únicos semanales | **desconocido** (revisar PostHog) | medido | ×10 respecto a la línea base |

---

## 8. Lo que funciona bien (no romper)

- **Base técnica sana:** 1,075 tests en verde, 0 errores de tipos con un baseline que ratchetea, CSP con hashes y sin violaciones, JSON-LD válido y escapado, Pagefind funcionando, RSS válido y fresco, `/api/v1/trackers.json` y 137 feeds.
- **Problemas de la auditoría de junio ya resueltos:** inyección en batch-init, SSRF en thumbnails, JSON-LD, carga de los locales fr/pt, el scroll capturado por el mapa, el SyntaxError del globo y el tamaño del triage-log principal.
- **Pushes concurrentes:** 0 pushes perdidos en 30 días, aunque con muchos reintentos.
- **Duplicación entre trackers baja:** el sibling brief funciona.
- **Visualización diferenciada:** command center, carousel móvil, provenance badges y la página de auditoría pública son activos reales. Lo que falla es el contenido y la entrega, no el producto visual.
- **Pocos competidores en español:** la investigación no encontró ningún dashboard en vivo, multi-tema y con fuentes citadas en español.
