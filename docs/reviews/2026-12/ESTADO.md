# Estado de la revisión 2026-12 — implementación

Actualizado el 2026-12-08. El backlog de [README.md](README.md) marca cada ítem hecho con ✅ y el PR que lo cerró. Los issues de GitHub (label `review-2026-12`) siguen el mismo estado.

## Resumen

- **Hecho en `main`:** 98 de 114 ítems del backlog, en 55 PRs (#398–#553), más tres PRs de soporte: #408 (Playwright en ubuntu-24.04), #546 (hotfix de build) y #549 (tres specs de e2e desactualizados).
- **En curso:** #552 (F-06 globo con geografía, F-07 LCP, F-08 analytics con DNT, F-10 detalles de UI) y PR-47 (CSP en `/embed/` y página de embeds para medios, D-05).
- **Abierto a propósito:** B-02 (OG en un proceso hijo). Solo hace falta si aparece el aviso `Build retried after exit 134` en algún deploy; desde #403 el build no ha vuelto a caer.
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

Comandos y pasos detallados: [docs/runbooks/secrets-and-variables.md](../../runbooks/secrets-and-variables.md).

## Issues que quedan para el dueño

- **#440 C-04 / D2 — X:** correr `x-api-check.yml` en modo `verify` y decidir si se aprueba en `/social/` o se apaga.
- **#474 D-01 / D7 — posicionamiento** y **#475 D-02** (apuesta por español y LatAm; los canales WhatsApp, YouTube Shorts y TikTok necesitan cuentas).
- **#476 D-03** (plantillas para abrir un tracker en < 6 h) y **#477 D-04** (lanzamiento en comunidades con texto escrito a mano).
- **#478 D-05** (embeds para medios): la parte de código va en PR-47; ofrecerlos a medios es trabajo humano.
- **#465 E7-03** — crear trackers para historias grandes ausentes con `init-tracker.yml`. Cada uno gasta cuota de Claude (la ventana semanal llegó al 98 % el 6 de diciembre), por eso no se lanzaron automáticamente.
- **#517 VT-01** — `/vote` ya lee su JSON (#399), pero tiene 0 votos y nada enlaza a la página. Recomendación: retirarla salvo que se vaya a promover.
- **#527 AUD-01 / #528 AUD-02** — revisar PostHog y Cloudflare Web Analytics; dar de alta Search Console y Bing Webmaster y enviar los sitemaps.
- **Tracker `papua-riots-2026`:** el heavy scan lo creó como borrador (#540) y abrió un issue de aprobación.

## Verificado en producción o en un build completo

- Build completo de `main` (local, tras los últimos merges): exit 0, ninguna página sin renderizar; `/iran-conflict/` 106 KB y `/es/iran-conflict/` 105 KB comprimidos (antes 1.07 y 2.7 MB).
- Artefacto de Pages tras el primer deploy con #403: 750 MB (antes 1.34 GB, por encima del límite de 1 GB).
- `/videos/` muestra 165 entradas; `/newsletter/` y `/_hourly/state.json` dan 404; la CSP permite `push.watchboard.dev`.
- Sobre el `dist`: canonical de `/es/iran-conflict/` hacia sí mismo, 404 con `noindex`, sitemap con `lastmod` y `xhtml:link` (`tests/seo-build.test.ts`, 7/7).

## Pendiente de verificar en producción

Cada PR lista lo suyo en "Pendiente de verificar en CI/producción". Lo más importante:

- Que el heavy scan, disparado por el light scan (#547), registre `promoted N pending` y cree eventos con URLs del light scan (#511).
- Que el primer nightly con el prompt nuevo (#533) llegue a una mediana ≥ 4 búsquedas y < 30 % de runs sin cambios.
- Que la guardia de cuota (#534) alerte al 85 % y recorte trackers lentos al 95 %.
- Que las alertas públicas lleguen a Telegram y a Bluesky con fuente y tier (#538).
- Los gates programados (#451): e2e diario, build-check semanal, docker-publish diario.

## Lecciones del proceso

- Dos PRs que mergean sin conflicto de texto pueden romper el build: #530 quitó `buildNow` de la página de tracker y #533 lo seguía usando (arreglado en #546). Desde entonces cada merge que toca páginas se verifica con un build completo de `main`.
- El e2e de `main` llegó a estar en rojo por specs que otros PRs dejaron desactualizados (#536, #542, #548); #549 los arregló. Un spec que falla en `main` pone en rojo a todos los PRs y esconde fallos reales.
