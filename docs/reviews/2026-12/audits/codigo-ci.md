# Auditoría — salud del código, CI y backend (2026-12-07)

Read-only (no commits, `dist/` local borrado). Cada afirmación marcada [verified] o [inferred].

**Contexto clave:** el último commit humano fue el **2026-10-19 (#373)**. Los 717 commits de los últimos 30 días son de bots (616 github-actions, 101 watchboard-bot). Por eso `test.yml` tiene 0 runs: los pushes con GITHUB_TOKEN no disparan workflows. [verified]

## 1. Estado por área

| Área | Estado | Evidencia |
|---|---|---|
| Tests | **Pasan**: 1075 ok, 2 skipped, 94 archivos, 14 s | [verified] `npx vitest run` (ruidoso, sin fallos) |
| Type check | **Pasa**: 0 errores, baseline 0 | [verified] `npm run check-types` |
| Build local | **No terminó** en 18 min (4 cores); iba por ~13.4k OG PNGs por evento, sin crash | [verified]. En CI tarda ~10 min y pasa |
| CI 30 d | 616 runs: 604 ok, 11 fallos, 1 cancelado | [verified] |
| Minutos Actions | ~5,600 min/mes equivalentes (deploy ~2,400, nightly ~1,800, hourly ~700). Repo **público** → gratis sin tope. Los límites reales son el tamaño del artefacto de Pages y la confiabilidad del cron | [verified] |
| Tamaño del repo | 775 MiB empacado, 7,191 commits. **556 MiB (72%) es historial de `public/_hourly`** (triage-log). 139 MiB de MP4 viejos de `video/output` (abril). Crece ~15–20 MiB/mes | [verified] |
| Dependencias | 7 high, 0 critical | sección 5 |

## 2. Fallos de CI y causas [verified en logs]

| Run | Causa |
|---|---|
| deploy 12-04 22:18, 12-06 01:04, 11-14 19:37 | Build aborta con **exit 134** (glibc "double free or corruption" / "unaligned tcache chunk") renderizando `/og/*.png`. El aislamiento con worker threads en `src/pages/og/[tracker].png.ts:12-68` / `src/lib/og-render-worker.mjs` no sirve: comparten heap. También usa `sharp`. Qué librería nativa corrompe el heap: [inferred] |
| deploy 11-12 05:00 | Mismo abort tras "18969 page(s) built … Complete!" (teardown) |
| deploy 11-10 00:13 y 01:16 | `deploy-pages` atascado en "syncing_files" hasta timeout (600 s). Warning: **"Uploaded artifact size of 1314964076 bytes exceeds the allowed size of 1 GB"**. Los 3 deploys exitosos más recientes pesaron 1.343 GB → **todos los deploys exceden el límite** y funcionan solo porque GitHub lo tolera hoy. `dist/og` solo = 668 MB+ |
| light-scan 11-28 23:50 | Timeout de 4 min; silencio tras gdacs. Los fetch RSS (`scripts/hourly-light-scan.ts:151`) y Bluesky/Telegram (`src/lib/realtime-sources.ts:61`) **no tienen timeout/AbortSignal**. `feeds.reuters.com` muerto hace años y sigue listado (`hourly-light-scan.ts:140`, `hourly-scan.ts:49`, `tracker-feeds.ts:102`) |
| refresh-radio-layers 12-02 | Overpass 502/504 en 16 países; el gate lo pone rojo con razón (8 países 61–69 d viejos) |
| credential-canary 11-18 | `getMe` de Telegram falló una vez; transitorio; sin retry |
| post-social-queue 11-09 | Startup failure con 0 jobs; causa no encontrada |
| tally-tracker-votes 11-11 | ~4 días pendiente en el grupo `main-commits`, luego cancelado |

**Cron de GitHub degradado y empeorando:** light-scan 97 runs en 30 d (~3%); por semana: 99 en julio, 51 en septiembre, 28 en noviembre. hourly-scan 74/120, post-social 60/120. Nightly (cron 14:00) arranca 20:00–23:00 (en julio 15:00–16:00); canary 06:00 → ~15:00; video 00:00 → ~05:30.

## 3. Concurrencia
- **15 workflows hacen push a `main`**; solo 5 comparten el grupo `main-commits`.
- En 30 d, los 324 pushes de hourly-scan y los de push-state llegaron (0 pérdidas) [verified ~700 logs].
- Pero ruidoso: 70% de pushes de la matriz "act" chocan al primer intento (251 conflictos en `public/_metrics/index.json`, que escribe cada job); 43 `! [rejected] (fetch first)`; hasta 5 reintentos.

## 4. Items críticos de la auditoría de junio

| Item | Estado | Evidencia |
|---|---|---|
| Inyección vía `workflow_dispatch` en batch-init | **Arreglado** | `batch-init-trackers.yml:40-62`. Otros aún interpolan inputs libres en `run:`: `init-tracker.yml`, `seed-tracker.yml`, `translate-data.yml`, `e2e-diagnostic.yml:53`, `x-api-check.yml:59` (bajo riesgo: requiere write access) |
| Prompt injection en hourly-scan | **Parcial** | Delimitadores `<untrusted-feed-data>` + párrafo SECURITY (`hourly-scan.yml:147,518,693`). Pero: (a) el agente de triage corre con `--dangerously-skip-permissions` (`:139`) bajo `contents: write, actions: write` con credenciales de checkout persistidas; (b) **`suggestedSlug` del modelo no se valida** (`:201`) y se interpola en shell en `:768`, `:773`, `:969` |
| SSRF/escape de shell en thumbnail-utils y local-hourly | **Casi arreglado** | `safeFetch` con allowlist, bloqueo de IP privada, chequeo por redirect (`scripts/thumbnail-utils.ts:130-215`). `scripts/local-hourly.ts:597,611,714,720` aún pasa slugs del modelo a `execSync` (solo local) |
| Escape de `</script>` en JSON-LD | **Arreglado** | `src/lib/json-ld.ts:10` |
| Tamaño/prune del triage-log | **Parcial** | Archivo principal 1.1 MB, pero particiones semanales nunca se podan: 15 archivos W34–W48 = 28 MB servidos y commiteados |
| Locales fr/pt | **Arreglado** | `src/lib/data.ts:40-59` |
| Carreras de commits | **Arreglado en efecto** | `scripts/ci/push-state.sh`, `hourly-push.sh`; 10 de 15 workflows sin grupo de concurrencia |

## 5. Dependencias
astro 7.4.0 (CLAUDE.md dice "Astro 5"/"5.18"); **@astrojs/react 4.4.2 vs 7.1.9** (3 majors atrás); cesium 1.139 → 1.148; zod 3 → 4 (advisory de agotamiento de memoria, fix requiere v4); vitest 4 → 5; typescript 5.9 → 7.0; satori 0.26 → 0.64; @atproto/api 0.15 → 0.33 (arrastra zod viejo). `npm audit`: 7 high (zod, @atproto ×4, dompurify y vite arreglables con `npm audit fix`).

## 6. Higiene
- Archivos sueltos en la raíz sin referencias: `probe{,2,3,4}.ts`, `repro{,2}.mjs`, `test-{collision-scan,geoparse,uk}.ts`, `{tone,video}-simulation-2026-04-18.txt`.
- Scripts que nada invoca: `post-social.ts`, `generate-social-drafts.ts`, `generate-social-preview.ts`, `generate-header-image.ts`, `generate-profile-image.ts`, `cleanup-trash-thumbnails.ts`, `generate-artemis-trajectory.ts`. **`generate-stat-card.ts` y `generate-hook.ts` se describen como vivos en CLAUDE.md pero ningún workflow los llama.**
- `agent-triforce/`: 50 archivos (596 KB) de plugin vendorizado.
- `worker/` desplegado manualmente (sin wrangler en CI → puede divergir). **`POST /cron` sin autenticación** (`worker/index.ts:86-88`, lectura de código).
- `functions/api/push/`: duplicado muerto, divergente de `worker/`.
- TECH_DEBT.md sin actualizar desde 2026-03-09 (TD-014 "no tests" sigue Open con 1,075 tests).

## 7. Self-review
- Corre los martes; un agente abre hasta 4 issues `self-review` por "dimensión".
- **Rotación atascada:** `self-review/state.json` no existe y `git diff --quiet` ignora archivos sin trackear (`self-review.yml:120-123`) → nunca commitea → siempre repite `silent-failure`.
- **Nadie actúa:** 6 issues abiertos, ninguno cerrado ni comentado (#374, #376, #380, #384, #391, #394). #374, #380, #394 son el mismo bug (el fingerprint incluye el título, `scripts/lib/self-review.ts:86`).
- **#376 es real:** el light scan nunca commitea `pending-candidates.json` → el loop light → heavy no funciona.

## Problemas ordenados
1. Artefacto de Pages 1.34 GB vs límite 1 GB (~13k OG PNGs por evento, 668+ MB) → ya causó timeouts.
2. Corrupción de heap nativa en OG aborta el build (4/131 deploys).
3. Cron degradado: light-scan ~3%, nightly ~7 h tarde.
4. Promoción light → heavy rota (#376).
5. Triage de hourly-scan con permisos totales + `suggestedSlug` sin validar hacia shell.
6. Self-review atascado, duplicado e ignorado.
7. Fetches del light scan sin timeout.
8. Particiones de triage-log sin podar (28 MB).
9. Advisories high en zod/@atproto; @astrojs/react 3 majors atrás.
10. Archivos/scripts muertos, `functions/`, CLAUDE.md y TECH_DEBT.md desactualizados.

## Action items propuestos (un PR cada uno)
1. **Reducir OG:** `src/pages/og/[tracker]/[eventSlug].png.ts` solo para últimos N días o trackers live (fallback a la tarjeta del tracker) o JPEG. Verificar `du -sh dist` < 900 MB y sin warning de tamaño.
2. **resvg en child process:** `src/pages/og/[tracker].png.ts:38-70` + `og-render-worker.mjs` con `child_process.fork`. Test con SVG que crashea → PNG fallback.
3. **Cron fuera de :00/:15 + trigger externo** (requiere token → decisión del dueño). Verificar ≥ 80% de 96 runs/día.
4. **Traspaso pending-candidates (#376):** `.gitignore:68`, `light-scan.yml:84`, `scripts/hourly-types.ts:163`.
5. **Endurecer triage:** validar `suggestedSlug` `^[a-z0-9-]{3,60}$` en `hourly-scan.yml:201`; `--allowedTools Read,Write` en vez de skip-permissions; slug vía env en `:768/:773/:969`. Test con slug `a";id;"`.
6. **Timeouts:** `AbortSignal.timeout(15000)` en `scripts/hourly-light-scan.ts:151`, `src/lib/realtime-sources.ts:28,61`; quitar Reuters.
7. **Self-review:** `git status --porcelain` en `self-review.yml:120` o sembrar `state.json`; quitar título del fingerprint (`scripts/lib/self-review.ts:86`); cerrar #374/#380 como duplicados.
8. **Podar particiones:** `src/lib/triage-log.ts` 8 semanas + stage de borrados.
9. **Deps:** `npm audit fix`; @astrojs/react 7.x; verificar tests, types, build CI.
10. **Higiene:** borrar archivos sueltos, `functions/`, scripts muertos (o cablear `generate-hook`/`generate-stat-card`); actualizar CLAUDE.md y TD-014.
