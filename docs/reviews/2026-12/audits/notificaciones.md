# Auditoría — notificaciones y distribución (2026-12-07)

Read-only. Scratch en /tmp (no persistido). Fuente: subagente de auditoría; cada afirmación marcada [verified] o [inferred].

**Resumen:** solo dos canales llegan a alguien: **Bluesky (16 seguidores)** y **Telegram (7 miembros)**, ~8 posts automáticos/día y casi cero interacción (6 interacciones en los últimos 50 posts de Bluesky). X no publica nada desde el 7 abr. Web push y newsletter no pueden funcionar: la CSP del propio sitio bloquea ambos antes de que salga la petición. "0 usuarios" es esencialmente correcto.

## Tabla por canal

| Canal | Estado | Volumen 30 d | Audiencia | Engagement | Evidencia |
|---|---|---|---|---|---|
| Telegram @watchboard_dev | Parcial | ~163 msgs (~5.4/día): 62 videos + ~105 alertas "⚡ Breaking" del light scan | **7 miembros** | Desconocido (preview `/s/` redirige) | [verified] message ids 1285→1448 en `public/_social/video-post-*`; logs light-scan posted=117, 12 dupes; `curl t.me/watchboard_dev` → "7 members" |
| Telegram posts ricos por tracker (`telegram-notify.yml`) | **Roto desde 9 ago** | 0 (send step skipped 74/74 runs) | – | – | [verified] logs "All updates already sent"; `today-updates.json` fechado 2026-08-09 |
| Bluesky watchboard.bsky.social | Funciona | 100 posts: 60 videos + 40 links; links ~0/día en diciembre | **16 seguidores**, sigue a 1, 443 posts, sin display name ni bio, auto-label `bot` | Últimos 50: 5 likes, 0 reposts, 1 reply → 0.12 interacciones/post (0.75% por seguidor) | [verified] public.api.bsky.app getProfile/getAuthorFeed |
| X @watchboard_dev | **Apagado de facto** | **0 tweets** ("0 tweets due" 54/54 runs). Último 2026-04-07 | ? | `utmClicks` = 0 en las 156 filas (campo nunca se llena) | [verified] logs post-social-queue; `public/_social/history.json` |
| Video diario | Funciona, 2 destinos | 31 breaking + 31 progress → Telegram + Bluesky | igual | igual | [verified] `posted` en `video-post-*.json`; instagram/facebook/youtube/reddit = "stub", tiktok = "manual" |
| Web push (push.watchboard.dev) | **Desplegado pero inalcanzable** | no medible | ~0 | – | [verified] worker responde 200 en `/` y `/subscribe`; [verified] CSP `connect-src` en prod **no incluye push.watchboard.dev**; [inferred] el navegador bloquea `PushSubscriptionManager` (`BaseLayout.astro:260`) |
| Newsletter | **Falso** | 0 envíos | 0 | – | [verified] `worker/handlers/newsletter.ts:166` "Placeholder: log the intent"; `NEWSLETTER_SECRET` ausente; CSP bloquea el form; [inferred] `/newsletter/` no se enlaza desde ningún lado |
| RSS | Funciona | `/rss.xml` 50 items (4–7 dic), `/rss/breaking.xml` 50, `/rss/light-scan.xml` 162; `feeds.json` 137 feeds | desconocido | – | [verified] curl + parse, frescos, sin GUIDs duplicados |
| GitHub | – | – | 23 stars, 1 watcher | – | [verified] |

## Hallazgos por impacto

1. **Las dos formas de suscribirse en el sitio están bloqueadas por la CSP propia.** `connect-src` en `src/layouts/BaseLayout.astro:125` y `public/_headers:16` omite `https://push.watchboard.dev`; `push-client.ts` y `newsletter.astro` llaman ese host [verified]. El test CSP de `live-layers.test.ts` solo cubre `LIVE_LAYERS`, así que CI no lo detecta [inferred].
2. **GitHub ejecuta los crons muchas menos veces de lo escrito.** light-scan: 97 runs en 30 d (de 2,880); post-social-queue 60/120; hourly-scan 74/120 [verified]. Las alertas "breaking" llegan ~3 veces/día en lotes; 4 entradas `auto_approved` nunca se publicaron; Bluesky links en 0 los días 2–5 y 7 dic.
3. **El dedupe y el tope diario de Telegram se resetean cada 6 h.** `scripts/hourly-scan.ts:623-626` reconstruye el state como `{lastScan, seen}` y tira `alerted`, `telegramFailed`, `gdacsSeeded` [verified]. Efectos: tope de 6/día excedido (7–8 envíos el 11-07, 11-15, 11-29, 11-30); historias repetidas (Kim–Xi ×3, ex primera dama de Paraguay ×3); **las alertas GDACS nunca se disparan** (73 runs con "seeded N existing alerts without alerting (first run)").
4. **Posts ricos de Telegram muertos desde el 9 ago.** `today-updates.json` solo lo escribe `hourly-post.ts` `postBreaking`/`postNewTracker`, llamados solo desde pasos de X en `hourly-scan.yml` que ahora son `if: false` → `telegram-notify.yml` corre verde sin nada que enviar.
5. **X: 0 posts y 0 aprobaciones humanas.** 123 entradas en 30 d: 41 a Bluesky, 78 en `pending_review` sin nadie, 4 `auto_approved` atascadas. 75 propuestas notificadas al ops chat, ninguna con `status: "approved"` jamás. Estado de credenciales contradictorio (comentario en `hourly-scan.yml` dice 401; runbook dice "set"). `x-api-check.yml` nunca ha corrido.
6. **Calidad del contenido público.** Texto de Telegram expone slug y score: "⚡ Breaking (slug, score 0.95)" (`hourly-light-scan.ts:263`). Fuentes tier 4 (tg:disclosetv, tg:insiderpaper, osinttechnical) salen como "Breaking"; misruteos (MH370 bajo `mh17-shootdown`, concierto de Jennifer Hudson en el Vaticano bajo `pope-leo-health-crisis`). Videos repiten el mismo bullet hasta 5 veces; el progress del 7 dic muestra "Nov 14: Starship…". Caption en español sin titulares; Bluesky sin `langs`, EN/ES mezclados.
7. **Atribución mal y nada mide audiencia.** Links de Bluesky llevan `utm_source=x` (`scripts/generate-social-queue.ts:333,335`). No se registran seguidores en ningún lado. Descripción de Telegram aún dice "51 world events".
8. **Menores.** Feed Reuters (`feeds.reuters.com`) falla 97/97 runs (Reuters no tiene RSS público desde 2020). [inferred] @watchboard_dev podría ser grupo y no canal de difusión.

## Canary y freshness
- Credential canary 28/29 verdes (18 nov falló Telegram, se recuperó). Solo valida `getMe` del bot, no que el canal sea alcanzable ni push/X/entrega.
- Data freshness 29/29 verdes: "134 active, 0/134 past 2x cadence, stalest mexico-us-conflict 58d".

## Action items propuestos
1. Añadir `https://push.watchboard.dev` a `connect-src` (`BaseLayout.astro:125`, `public/_headers:16`) + test que afirme que el host de `push-client.ts`/`newsletter.astro` está en la CSP.
2. `scripts/hourly-scan.ts:623`: `{ ...state, lastScan, seen }` + test de regresión que `alerted` y `gdacsSeeded` sobreviven.
3. Mover el trigger de 15 min fuera de GitHub cron (worker Cloudflare ya tiene `*/15`). Posters: publicar entradas vencidas de slots anteriores y del archivo de ayer.
4. Arreglar o borrar el path rico de Telegram (`saveManifest` fuera de `postBreaking`, o borrar `telegram-notify.yml` + `scripts/telegram-channel.ts`).
5. Decidir X: correr `x-api-check.yml -f mode=verify`; si vive, aprobar o auto-aprobar solo `digest`/`breaking`; si no, desactivar `X_POSTING_ENABLED` y las notificaciones de propuestas.
6. Newsletter: proveedor real en `worker/handlers/newsletter.ts:166` + `NEWSLETTER_SECRET`, o quitar `/newsletter/` (no recolectar emails que nunca se usan).
7. Texto/filtro de alertas públicas (`hourly-light-scan.ts:263`): sin slug/score, nombre de fuente, tier ≤ 2 para público, misruteos solo a cola.
8. Perfil Bluesky (nombre, bio, avatar), `utm_source` correcto, `langs`, evitar titulares repetidos/viejos en video (`video/render.ts` + `tracker-history.json`), considerar 1 video/día.
9. Medir audiencia: Telegram `getChatMemberCount` + Bluesky `followersCount` en `public/_metrics/`; llenar `utmClicks` desde PostHog o quitar el campo.
10. Housekeeping: descripción de Telegram, quitar feed Reuters muerto.
