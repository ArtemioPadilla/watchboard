# Estado de la revisión 2026-12 — implementación

Actualizado el 2026-12-09, tras la ronda de decisiones del dueño. El backlog de [README.md](README.md) marca cada ítem hecho con ✅ y el PR que lo cerró. Los issues de GitHub (label `review-2026-12`) siguen el mismo estado.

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
| `X_POSTING_ENABLED=false` | Variable del repo (Settings → Secrets and variables → Actions → Variables) | X apagado; el notificador deja de anunciar propuestas (#566). Desde una sesión de Claude no se puede cambiar |
| Correr `kv-newsletter-audit.yml` (después de `CLOUDFLARE_ACCOUNT_ID`) | Actions | Cuenta las claves `newsletter:` sin imprimir correos (#565); las claves se conservan por decisión K1 |
| Perfil de Bluesky (nombre, bio, avatar, link) | App de Bluesky | C-06 |

Comandos y pasos detallados: [docs/runbooks/secrets-and-variables.md](../../runbooks/secrets-and-variables.md). Todas las decisiones pendientes (33, con contexto medido, opciones y recomendación) están en [decisiones.html](decisiones.html); el plan de ontología entre trackers y eventos, en [docs/specs/2026-12-ontologia-trackers-eventos.md](../../specs/2026-12-ontologia-trackers-eventos.md).

## Ronda de decisiones del 2026-12-09

El dueño respondió la hoja [decisiones.html](decisiones.html). Resultado:

| Decisión | Elección | Estado |
|---|---|---|
| S1, S2, S3, M1 (secretos) | Crearlos | Pendiente del dueño (tabla de arriba) |
| K1 newsletter | Conservar las claves, analizar y diseñar una newsletter | Propuesta en `docs/proposals/newsletter.md` y workflow de auditoría (#565) |
| P1 papua-riots-2026 | Aprobar | Activo (#561), #545 cerrado |
| D2 X | Apagar y seguir generando propuestas como historial | Código en #566; falta la variable |
| C6 perfil de Bluesky | Lo edita el dueño en la app | Pendiente del dueño |
| V1 video | Alternar brief y hook por semana ISO | #566 (`cut` en `daily-log.json`); herramientas en `docs/proposals/video-tools.md` |
| V2 redes de video | Solo Telegram y Bluesky | Sin cambios |
| D7 posicionamiento | Contexto verificable, metodología, multi-idioma | #567 |
| L1 español y LatAm | Primero en el sitio | Run extra de español (#566) |
| LI licencia | Datos y textos con todos los derechos reservados; embeds con permiso | #567 (`LICENSE-DATA.md`, plantilla `embed-permission`) |
| A1 Search Console | Lo hace el dueño esta semana | Pendiente del dueño |
| VT `/vote` | Mantener | #563 |
| D4 lanzamiento | Después de D7 y del perfil de Bluesky, texto del dueño | Pendiente |
| D3 plantillas shock | Sí | #568 (también arregla la elegibilidad del nightly, que el 9 de diciembre saltó los 17 trackers diarios) |
| E7 trackers nuevos | Ninguno; solución de raíz | Propuesta en `docs/proposals/trackers-scout-raiz.md` (#565) |
| TR traducciones | Run extra de español con cuota | #566 |
| KP KPIs viejos | Esperar dos semanas | Medir hacia el 23 de diciembre |
| HD heavy scan | 60/180 min y 10 al día | #566 |
| PR Prune | Dejar abrir los issues | Sin cambios |
| A5 ADR-0005 | Implementar después de S1 | #569 en borrador, con rollout y rollback |
| DP dependencias | Un PR por major | #300 cerrado; @astrojs/react 7 (#570), zod 4 (#571), satori 0.64 (#572) |
| B2 OG en proceso hijo | Hacerlo ya | #562 |
| CA canary | Cerrar #387 | Cerrado |
| ON, O1, O2, O4, O5, O6 ontología | Arrancar; O5 todo automático | ON-02 en #564 (63 pares, 41 trackers) |
| O3 vocabulario de tipos | "No entiendo" | Pendiente: explicación en el spec; ON-01 bloqueado |

Hallazgos de esta ronda: el dispatch del heavy scan desde el light scan nunca pasaba del triage (faltaba `allowed_bots`, #560); el gate de axe dependía de los datos del día (#559); zod 4 sin adaptar habría dejado pasar datos inválidos en el nightly (#571); el heavy scan despacha el seed de un borrador antes de que se apruebe.

## Issues que quedan para el dueño

- **#475 D-02**, **#477 D-04**, **#478 D-05** (ofrecer los embeds a medios), **#527 AUD-01** y **#528 AUD-02**.
- O3 (vocabulario de tipos de evento), con la explicación en `docs/specs/2026-12-ontologia-trackers-eventos.md`.
- Las propuestas de `docs/proposals/` (newsletter, video, Scout), que esperan su decisión.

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
