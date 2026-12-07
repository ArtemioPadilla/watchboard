# Auditoría — latencia del pipeline de breaking news (30 días a 2026-12-07)

Read-only. Cada afirmación marcada [verified] o [inferred].

**Conclusión:** el camino rápido está roto en tres puntos:
1. GitHub ejecuta el light scan solo el **3%** de las veces programadas.
2. Lo que encuentra el light scan **nunca llega** al scan con IA.
3. El scan con IA ("hourly") solo mira items publicados en las **2 h previas** a su ejecución, lo que cubre ~20% del tiempo.

Así que casi todos los datos de trackers siguen llegando por el nightly. Las alertas de Telegram sí salen del light scan. `telegram-notify.yml` no envía nada desde 2026-08-09.

## Tabla de latencia

| Etapa | mediana | p90 | peor | evidencia |
|---|---|---|---|---|
| Cadencia light scan | 97 de 2,880 runs programados (3.4%); gap 7.1 h | 10.0 h | 25.6 h | [verified] runs API |
| Publicación → detección light (Bluesky `createdAt`, posts < 48 h) | 1.3 h | 4.3 h | 7,323 h (posts fijados viejos re-detectados) | [verified] triage-log |
| Publicación → detección light, modelado desde la cadencia | 3.8 h | 8.5 h | 25.6 h | [inferred] |
| Detección light → alerta Telegram | 0 (mismo run) | 0 | — | [verified] `hourly-light-scan.ts:516` |
| Detección light → triage IA | **nunca**: 0 de 77 runs heavy registraron "promoted pending" | — | — | [verified] |
| Cadencia heavy scan | 74 de 120; arranca 3.7 h después del slot (p90 5.3 h); gap 9.1 h | 14.5 h | 28.4 h | [verified] |
| Publicación → triage IA (items que sí atrapa) | 0.8 h | 1.6 h | 2.0 h (ventana dura) | [verified] 411 timestamps |
| Fracción del tiempo dentro de la ventana de 2 h | 20.2% | | | [verified] |
| Triage IA → commit | ~1 min (run completo 3.1 min) | 3.6 | 4.2 min | [verified] 338/338 jobs hicieron push |
| Commit hourly → sitio live | 17 min | 22 min | 576 min | [verified] 323 commits |
| Inicio nightly tras cron 14:00 | 7.7 h tarde | 9.8 h | 22.3 h | [verified] |
| Commit nightly → live | 26 min | 67 min | 245 min | [verified] |
| Commit de `alerts.json`/triage-log del light scan → live | 200 min | 615 min | 1,269 min | [verified] |
| Tema nuevo → tracker live (Paraguay) | 35.5 h tras el primer post de AP; contenido sembrado 8.5 h después | | | [verified] |
| Telegram vía `telegram-notify.yml` | nada desde 2026-08-09 (74 runs verdes "All updates already sent") | | | [verified] |
| Bluesky para breaking | no hay camino breaking; solo la cola social nocturna (60 de 120 slots corrieron) | | | [verified] `post-social-queue.yml:43` |
| Web push | deploy + hasta 15 min | | | [inferred] `worker/handlers/cron.ts:111` lee el rss.xml desplegado |

**Evento típico, de punta a punta [inferred]:**
- **Telegram:** ~4 h, y solo si puntúa ≥ 0.85 (1.7% de candidatos).
- **Datos del tracker en el sitio:** ~2–3 h si cae en la ventana de 2 h y el top 30 (~20% de probabilidad). Si no, espera al nightly: ~12–20 h, peor ~45 h.

## Cinco ejemplos trazados [verified]
1. **Sarampión EE. UU.:** post AP en Bluesky 11-13 20:00:43 → light scan 22:53:27 (+2h53m), alerta Telegram enviada. Heavy debía correr a las 00:00, arrancó 04:05:05; commit 04:07:35; live 04:23:10. **Publicación → live: 8h22m.** Los eventos citan The Hindu y Al Jazeera, no el item del light scan.
2. **Líbano, 12-07:** RSS Al Jazeera 03:24:48 → heavy 05:15:01 → commit 05:17:19 → live 05:32:34. **2h08m.** El light scan nunca lo vio.
3. **Japón despega cazas (BBC):** alerta Telegram 11-17 12:27:20. Ningún evento de Japón en ningún tracker 11-17 a 11-20 → **solo alerta; el dato nunca llegó.**
4. **Ataque a rascacielos en Riad:** hourly lo commiteó 11-20 00:03:45 (fuente t.me/insiderpaper), live 00:23:15. El light scan alertó la versión de NBC a las 07:08:47, **7 h después** de que el sitio ya lo tenía.
5. **Paraguay (tema nuevo):** AP "Peña renuncia" 11-05 16:40. Light scan lo descartó 20:26 (score 0.32, sin tracker) y descartó 11 versiones más. Decisión `new_tracker` del heavy en el run 11-07 03:45:59 → commit 03:49:49 → deploy 03:50–04:11. El seed llegó 03:52:38, después de que arrancó ese deploy → live solo a las 12:23:43. `seed-tracker.yml` nunca dispara deploy.

**Temas nuevos:** en 30 días hubo exactamente 1 decisión `new_tracker`; creó el tracker sin compuerta humana (6 creados así desde octubre). El light scan no puede producir `new_tracker`. Las decisiones del heavy nunca se escriben al triage log (las 6,901 entradas de 30 d son `scanType: light`).

## Causas raíz
1. **GitHub descarta runs programados** (`light-scan.yml:5`, `hourly-scan.yml:5`).
2. **El traspaso light → heavy no va a ningún lado.** El light scan escribe `pending-candidates.json` en `scripts/state/` (`hourly-types.ts:163`), que está en `.gitignore:68`; el heavy lo lee en `hourly-scan.ts:687` desde un checkout limpio → nunca lo encuentra. Además comparten `state.seen`, así que el heavy trata como viejas todas las URLs que el light ya vio (`hourly-scan.ts:498, 671`). Resultado: 0 de 649 URLs update/defer del light scan aparecen como fuente en eventos de nov/dic.
3. **El heavy borra el state del light.** `hourly-scan.ts:623-626` reconstruye `{lastScan, seen}` y tira `alerted`, `telegramFailed`, `gdacsSeeded`. Consecuencias: **alertas GDACS nunca se disparan** (73 de 97 runs: "seeded … (first run)"); **el tope diario de 6 en Telegram nunca actúa** (hasta 11 alertas el 11-30); **cooldown de 12 h reseteado** cada heavy run.
4. **Ventana de 2 h y tope de 30 candidatos.** `hourly-scan.ts:439/451` solo guarda items de las últimas 2 h mientras los runs están ~9 h separados. `hourly-scan.yml:122` corta 16,212 candidatos a 2,310 (14%; los 77 runs excedieron 30); el resto se marca visto (`hourly-scan.ts:616-626`) y nunca se vuelve a mirar. La fuente GDELT inalcanzable en 77/77 runs.
5. **`telegram-notify.yml` muerto.** Lee `today-updates.json`, que solo escribe `hourly-post.ts`, llamado solo desde pasos `if: false` (`hourly-scan.yml:643, 731`). El dedupe del nightly contra ese archivo (`update-data.yml:143`) también está muerto.
6. **La salida del light scan espera deploys ajenos.** `deploy.yml:19-26` ignora pushes en `public/_hourly/**` → `alerts.json` y el audit log solo salen cuando ocurre otro deploy.
7. **Fallos de deploy.** 4 de 131 builds crashearon con exit 134 `malloc(): unaligned tcache chunk` generando OG images (p. ej. job 145897675802); 2 fallaron por "Timeout reached" en el paso de Pages.
8. **Items viejos regresan como nuevos.** El light scan estampa RSS y Telegram con la hora del scan en vez de la fecha real (`hourly-light-scan.ts:161`, `realtime-sources.ts:81`); URLs vistas se olvidan tras 48 h (`hourly-types.ts:174`); posts fijados de Bluesky (`getAuthorFeed`, `realtime-sources.ts:33`) y previews de Telegram regresan. Un clip de F-16 de febrero alertado 4 veces; un viejo post de BNONews "Trump orders airstrikes on Venezuela" recogido 32 veces. Feed Reuters (`hourly-light-scan.ts:140`) falló 97/97.

## Revisión del scoring (`keyword-match.ts:41` alerta 0.85, `:48` defer 0.25)
Decisiones del light scan: 89.9% descartadas, 8.4% defer, 1.7% alertadas.
- **20 alertadas (muestra):** ~8 breaking real en el tracker correcto; ~9 en tema pero no breaking (explainers, Spotify Wrapped, discursos del Papa, un duplicado); 3 al tracker equivocado: MH370 → `mh17-shootdown` (severidad "critical", sigue en `alerts.json`), un rescate de erizo y un sorteo de Nations League → `europe-climate-crisis-2026`.
- **20 descartadas (muestra):** ~16 correctas. Fallos: "Iran attacks Oman navigation systems" (0.32), "Taiz siege", "Pope in Argentina"; más el viejo item de Venezuela asignado a `venezuela-earthquake-2026`.

## Pasos que reportan éxito sin hacer nada [verified]
- `telegram-notify.yml`: 74 runs verdes, nada enviado desde agosto.
- El contador `posted` del light scan y su log "posted directly + queued for heavy scan" cuentan duplicados saltados (`hourly-light-scan.ts:549`), y "queued" nunca llega al heavy.
- El paso "Log discarded candidates" del heavy escribe `public/_hourly/discarded/`, que nunca se commitea (solo `state.json`, `hourly-scan.yml:317`).
- Los envíos exitosos de Telegram del light scan no registran nada → los ~104 envíos reales no se pueden confirmar desde logs [inferred].

**Worker de push en Cloudflare:** vivo (`/subscribe` 200 con VAPID; cron 15 min; `PushSubscriptionManager` montado en `BaseLayout.astro:260`). Ningún workflow lo despliega → despliegue manual. Suscriptores no verificados. (Ver auditoría de notificaciones: la CSP del sitio lo bloquea.)

## Fixes en orden de prioridad
1. **State wipe (XS, ~1 h):** `hourly-scan.ts:623` → `{...state, lastScan, seen}` + test de regresión. Restaura GDACS, tope diario y cooldown.
2. **Scheduler externo (S, medio día):** rama `scheduled()` en el worker existente (`worker/index.ts`, nuevo `worker/handlers/dispatch.ts`) que llame `POST /repos/ArtemioPadilla/watchboard/actions/workflows/{light-scan,hourly-scan}.yml/dispatches` cada 15 min / cada hora. Fine-grained PAT con `actions:write` como secret del Worker. Cron de GitHub como respaldo, fuera del minuto 0.
3. **Traspaso real (S):** `pending-candidates.json` en `public/_hourly/` (`hourly-types.ts:163`, `.gitignore:68`); commitearlo en `light-scan.yml:84` y `hourly-scan.yml:317`; que `hourly-scan.ts:687` lo vacíe y lo commitee.
4. **"Desde el último scan" en vez de 2 h (S):** `hourly-scan.ts:439` → `state.lastScan − 30 min`; subir/quitar el tope de 30 (`hourly-scan.yml:122`); marcar como vistos solo los triados (`hourly-scan.ts:616`).
5. **Fusionar ambos scans (M, 1–2 días):** keyword scan cada 15 min; triage IA + matriz act solo cuando pending tenga items o algo puntúe ≥ 0.85. Un workflow. Elimina la carrera de state.
6. **Datos de alerta live sin rebuild (S):** servir `alerts.json` desde Worker/KV, o desde raw.githubusercontent con TTL (`useAlerts.ts:8`, `live-layers.ts:193`); `seed-tracker.yml` despacha `deploy.yml`; reintentar build una vez en exit 134.
7. **Quitar o recablear `telegram-notify.yml` (S).**
8. **Que no regresen items viejos (S–M):** fecha real de publicación (`hourly-light-scan.ts:161`, `realtime-sources.ts:38/81`); rechazar > 24 h; saltar posts fijados/reposts de Bluesky; quitar Reuters (`:140`); boost por nombre de tracker más estricto (MH370 ≠ mh17).
9. **Logging honesto (XS–S):** `posted` solo cuenta envíos reales; decisiones del heavy (incluido `new_tracker`) al triage log; commitear o quitar `discarded/`.
10. **Bluesky para breaking (S):** publicar la alerta del light scan en Bluesky en la misma llamada que Telegram (`alertAndRecord`).
