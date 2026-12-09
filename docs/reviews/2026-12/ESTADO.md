# Estado de la revisión 2026-12 — implementación

Actualizado el 2026-12-08, al terminar la implementación. El backlog de [README.md](README.md) marca cada ítem hecho con ✅ y el PR que lo cerró. Los issues de GitHub (label `review-2026-12`) siguen el mismo estado.

## Resumen

- **Hecho en `main`:** 102 de 114 ítems del backlog, en 47 PRs del plan (PR-01 a PR-47, entre #398 y #555), más PRs de soporte: #408 (Playwright en ubuntu-24.04), #546 (hotfix de build), #549 (tres specs de e2e desactualizados), #556 (contraste del texto de carga del globo, que hacía intermitente el gate de axe) y #557 (tag de la imagen Docker en minúsculas).
- **Fuera del plan original, hecho:** PR-46 (#530, seguimientos de las oleadas 1 y 2) y PR-47 (#555, CSP en las 134 páginas `/embed/` y página de embeds para medios, la parte de código de D-05).
- **Abierto a propósito:** B-02 (OG en un proceso hijo). Solo hace falta si aparece el aviso `Build retried after exit 134` en algún deploy; desde #403 el build no ha vuelto a caer.
- **Quedan 11 ítems, todos del dueño** (decisiones, cuentas o trabajo editorial): ver abajo.
- **Decisiones tomadas según la recomendación del §4:** D1 (PAT para el scheduler), D3 (newsletter retirada), D4 (etiqueta de IA en todo), D5 (mantener español), D6 (11 trackers archivados), D8 (PostHog sin grabación, con DNT), D9 (trackers nuevos como borrador). **D2 (X) y D7 (posicionamiento) quedan para el dueño.**

## Lo que solo puede hacer el dueño

Sin esto, varias piezas ya mergeadas están instaladas pero inactivas.

| Qué | Dónde | Activa |
|---|---|---|
| `GITHUB_DISPATCH_TOKEN` (PAT fine-grained, solo este repo, `Actions: Read and write`, 90 días) | Secreto del Worker: `npx wrangler secret put GITHUB_DISPATCH_TOKEN` | Scheduler externo cada 15 min (#416) |
| `CLOUDFLARE_ACCOUNT_ID` | Secreto del repo | Deploy del Worker desde CI (#416); hasta entonces `npx wrangler deploy` a mano |
| `ALERTS_SECRET` (mismo valor en los dos sitios; primero desplegar el Worker) | Secreto del repo y del Worker | `alerts.json` en vivo sin rebuild (#535) |
| `CRON_SECRET` (opcional) | Secreto del Worker | `POST /cron` autenticado (#416) |
| `TRAFFIC_TOKEN` (PAT, `Administration: read`) | Secreto del repo | Archivo diario del tráfico de GitHub (#534) |
| `POSTHOG_PERSONAL_API_KEY` + `POSTHOG_PROJECT_ID` | Secreto y variable del repo | Visitantes y `utmClicks` en `/metrics/` (#534) |
| `LIGHT_SCAN_MAX_AGE_MIN=30` | Variable del repo, cuando el scheduler funcione | Canary de entrega más estricto (#534) |
| Borrar las claves `newsletter:` del KV `PUSH_SUBSCRIPTIONS` | Cloudflare | Emails guardados antes de retirar la newsletter (#409) |
| Perfil de Bluesky (nombre, bio, avatar, link) | App de Bluesky | C-06 |

Comandos y pasos detallados: [docs/runbooks/secrets-and-variables.md](../../runbooks/secrets-and-variables.md). Todas las decisiones pendientes (33, con contexto medido, opciones y recomendación) están en [decisiones.html](decisiones.html); el plan de ontología entre trackers y eventos, en [docs/specs/2026-12-ontologia-trackers-eventos.md](../../specs/2026-12-ontologia-trackers-eventos.md).

## Issues que quedan para el dueño

- **#440 C-04 / D2 — X:** correr `x-api-check.yml` en modo `verify` y decidir si se aprueba en `/social/` o se apaga.
- **#474 D-01 / D7 — posicionamiento** y **#475 D-02** (apuesta por español y LatAm; los canales WhatsApp, YouTube Shorts y TikTok necesitan cuentas).
- **#476 D-03** (plantillas para abrir un tracker en < 6 h) y **#477 D-04** (lanzamiento en comunidades con texto escrito a mano).
- **#478 D-05** (embeds para medios): la parte de código está en #555 (`/embeds/`, `/es/embeds/`); ofrecerlos a medios es trabajo humano. Revisar la redacción de licencia de esa página: el repo declara MIT para el código y nada para datos y textos.
- **#465 E7-03** — crear trackers para historias grandes ausentes con `init-tracker.yml`. Cada uno gasta cuota de Claude (la ventana semanal llegó al 98 % el 6 de diciembre), por eso no se lanzaron automáticamente.
- **#517 VT-01** — `/vote` ya lee su JSON (#399), pero tiene 0 votos y nada enlaza a la página. Recomendación: retirarla salvo que se vaya a promover.
- **#527 AUD-01 / #528 AUD-02** — revisar PostHog y Cloudflare Web Analytics; dar de alta Search Console y Bing Webmaster y enviar los sitemaps.
- **Tracker `papua-riots-2026`:** el heavy scan lo creó como borrador (#540) y abrió un issue de aprobación.

## Verificado en producción (2026-12-08, tras el deploy de #555)

| Comprobación | Antes de la revisión | Ahora |
|---|---|---|
| Artefacto de Pages | 1.34 GB (por encima del límite de 1 GB; deploys fallidos) | **589 MB** |
| `/iran-conflict/` (gzip, servido) | 1.07 MB | **110 KB** |
| `/es/iran-conflict/` (gzip, servido) | 2.7 MB | **108 KB** |
| `dist` del build | 3.1 GB, 196 páginas sin renderizar por IDs duplicados | **1.8 GB**, 0 |
| Páginas sin CSP | 134 (`/embed/*`) | **0** |
| Canonical de `/es/iran-conflict/` | apuntaba a la versión inglesa | a sí misma |
| `/videos/` | vacía | 165 entradas |
| `/newsletter/`, `/_hourly/state.json`, `/_hourly/pending-candidates.json` | 200 | 404 |
| `/methodology/`, `/es/corrections/`, `/embeds/` | no existían | 200 |
| API pública | sin etiqueta | `disclaimer` con la etiqueta de IA y enlaces a metodología y correcciones |
| PostHog | grababa sesiones incluso con DNT | `respect_dnt`, sin grabación ni surveys |

Además: build completo de `main` sin errores, `tests/seo-build.test.ts` 7/7 sobre el `dist` (canonical, hreflang, 404 `noindex`, sitemap con `lastmod` y `xhtml:link`).

## Pendiente de verificar en producción

Cada PR lista lo suyo en "Pendiente de verificar en CI/producción". Lo más importante:

- Que el heavy scan, disparado por el light scan (#547), registre `promoted N pending` y cree eventos con URLs del light scan (#511).
- Que el primer nightly con el prompt nuevo (#533) llegue a una mediana ≥ 4 búsquedas y < 30 % de runs sin cambios.
- Que la guardia de cuota (#534) alerte al 85 % y recorte trackers lentos al 95 %.
- Que las alertas públicas lleguen a Telegram y a Bluesky con fuente y tier (#538).
- Los gates programados (#451): e2e diario, build-check semanal, docker-publish diario (el primer publish tras #557).
- **El light scan sigue dependiendo del cron de GitHub** hasta que exista `GITHUB_DISPATCH_TOKEN`: el 8 de diciembre corrió a las 04:31 y no volvió a correr en las siguientes 4 h. Es el problema de latencia de fondo de la revisión; el scheduler del Worker (#416) lo resuelve en cuanto el token esté configurado.

## Lecciones del proceso

- Dos PRs que mergean sin conflicto de texto pueden romper el build: #530 quitó `buildNow` de la página de tracker y #533 lo seguía usando (arreglado en #546). Desde entonces cada merge que toca páginas se verifica con un build completo de `main`.
- El e2e de `main` llegó a estar en rojo por specs que otros PRs dejaron desactualizados (#536, #542, #548); #549 los arregló. Un spec que falla en `main` pone en rojo a todos los PRs y esconde fallos reales.
- El navegador de CI (headless shell de Chrome 145) y el local (Chromium más nuevo) no siempre coinciden: un ticker renderizado en el servidor rompía el primer Tab solo en el de CI (#552). Para reproducir un fallo de e2e de CI, usar el mismo build del navegador.
- Un `npm ci` dentro de un worktree cuyo `node_modules` es un enlace vació la instalación compartida durante la implementación; se restauró.
