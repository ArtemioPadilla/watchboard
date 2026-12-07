# Auditoría de audiencia — ¿cuánta gente usa Watchboard de verdad?

**Fecha:** 2026-12-07 · **Alcance:** estimar visitantes humanos de `watchboard.dev` sin acceso a PostHog ni a Cloudflare, solo con señales públicas.
**Método:** API REST de GitHub (traffic, stargazers con `starred_at`, forks, issues, code search), API pública de Bluesky (`getProfile`, `getFollowers`, `getAuthorFeed`), página pública de Telegram, API pública de Feedly, API de ClawHub, Algolia HN, API de Wikipedia, DNS por DoH, HTML y headers de producción, y búsquedas web. Todo fue de solo lectura. No se usó ninguna clave del sitio para consultar datos privados. Los datos crudos están en el scratchpad de la sesión (`/tmp/claude-0/s/997861546968/scratchpad/audience/`), que no se conserva.
Cada afirmación va marcada **[verified]** (se consultó y se vio el dato) o **[inferred]** (es razonamiento o viene de una fuente secundaria).

---

## 1. Resumen

**Estimación: entre 15 y 150 visitantes humanos por semana; lo más probable es 30–80.** Hay picos de cientos en las semanas en que una lista OSINT menciona el sitio. No son "0 usuarios", pero tampoco hay una audiencia que vuelva: ninguna señal de retención supera las dos cifras. Todos los canales propios suman unas 23 cuentas (16 en Bluesky y 7 en Telegram). Los lectores de RSS registrados en Feedly son 0. Desde agosto no ha abierto un issue ningún humano externo, y la página `/vote` lleva 0 votos desde que existe.

El tráfico que existe **viene de fuera y de forma esporádica**: dos menciones en listas OSINT (Dark Web Intelligence en X, el 23 de mayo, y el newsletter de OSINTech, los días 19 y 23 de noviembre), un consumidor del API y unos pocos visitantes del repo. Los buscadores casi no lo traen: solo aparece la home, y en ninguna búsqueda temática.

**Tendencia:** plana tirando a baja. Entre marzo y junio llegaron 17 estrellas, entre julio y septiembre solo una (la del propio dueño) y entre octubre y noviembre 5. La interacción en Bluesky no ha crecido aunque el volumen de posts se triplicó.

**Hueco principal:** la herramienta de medición está instalada (PostHog y Cloudflare Web Analytics cargan en producción), pero nada publica ni guarda una cifra de audiencia. Además, los datos de tráfico de GitHub caducan a los 14 días y nadie los archiva.

---

## 2. Evidencia por fuente

### 2.1 GitHub (repo `ArtemioPadilla/watchboard`)

| Señal | Valor | Lectura | Estado |
|---|---|---|---|
| Vistas del repo, 14 d (23 nov–6 dic) | **40 vistas / 22 únicos** (~11 únicos/semana). Pico el 3 dic: 12 vistas de 4 personas | Interés muy bajo en el código. Unos pocos de esos únicos serán el dueño o bots | [verified] `traffic/views` |
| Clones, 14 d | 2,974 clones / 669 únicos | **No es audiencia.** Son los checkouts de los workflows (light scan, nightly, video, posters) más mirrors y forks | [verified] número · [inferred] origen |
| Referrers | `github.com` 11/9, `redteamkb.intrusionsec.com` 1/1 | Una base de conocimiento de seguridad enlaza el repo. **No aparece `watchboard.dev`**, pero eso no prueba nada: los enlaces del sitio llevan `rel="noopener noreferrer"`, así que GitHub nunca ve el referrer | [verified] `traffic/popular/referrers`; `rel` en `src/components/static/Footer.astro` y `BaseLayout.astro` |
| Rutas populares | Overview 15/13; varias `blob/<sha>/trackers/saudi-arabia/data/map-points.json` | Las visitas a blobs con SHAs fijos parecen crawlers o agentes que leen datos y no personas | [verified] · [inferred] |
| Estrellas | **23** (una es del dueño). Por mes: mar 2, abr 5, may 6, jun 4, jul 1 (el dueño), ago 0, sep 0, oct 2, nov 3, dic 0 | ~2 al mes. Algunas cuentas parecen bots o granjas (`hmbot041-clo`, `pv25nkgvwt-commits`) | [verified] stargazers con `application/vnd.github.star+json` |
| Forks | 6 (`carloscerlira`, `involvex`, `Pamela-ruiz9`, `webbrain-one`, `Anon8963`, `digitalarchivo`); 0 estrellas en cada uno | Solo `involvex` tiene pushes recientes (7 dic), con pinta de mirror automático | [verified] |
| Watchers | 1 (el dueño) | – | [verified] |
| Issues y PRs de cuentas externas | 29 en total, de 4 humanos: `carloscerlira` (19 el 22 mar + 1 el 26 may), `tg12` (7 entre el 18 y el 23 may, formato de auditoría automatizada), `Pamela-ruiz9` (1 PR), `webbrain-one` (1 PR "[Scout]" automatizado, 11 ago). **Ninguno después del 11 de agosto** | El interés externo activo es nulo desde el verano. `carloscerlira` parece un colaborador cercano, no un usuario orgánico | [verified] `issues?state=all` (397 entre issues y PRs) · [inferred] relación |
| Votos de tracker (`/vote`) | 0 issues `tracker-vote`; `public/_tracker-votes/tally.json` → `totalVotes: 0` | La función de votación comunitaria nunca recibió un voto | [verified] |

### 2.2 Suscriptores de feeds

| Feed | Suscriptores en Feedly | Estado |
|---|---|---|
| `https://watchboard.dev/rss.xml`, `/rss/breaking.xml`, `/rss/light-scan.xml` | **ninguno**: Feedly no conoce el feed (`[]`) | [verified] `cloud.feedly.com/v3/feeds/feed%2F…` |
| `/iran-conflict/rss.xml`, `/ukraine-war/rss.xml`, `/gaza-war/rss.xml`, el dominio viejo `artemiopadilla.github.io/watchboard/rss.xml` y la variante `http://` | **ninguno** (`[]`) | [verified] |
| Control: `hnrss.org/frontpage` | el endpoint responde con `subscribers` | [verified]: el método funciona |
| Feedly search `watchboard.dev` | 0 resultados | [verified] |

Feedly devuelve `[]` cuando nadie ha añadido nunca un feed, así que en Feedly hay **0 suscriptores**. Inoreader no se probó porque su API pide AppID u OAuth. Otros lectores (NetNewsWire, Miniflux, agentes LLM) no se pueden ver desde fuera.

### 2.3 Presencia en buscadores y archivos

| Señal | Resultado | Estado |
|---|---|---|
| Búsqueda web `"watchboard.dev"` y `site:watchboard.dev` (modo estándar) | 0 páginas del dominio | [verified] |
| Búsqueda extendida `"WatchBoard" watchboard.dev OSINT…` | Aparecen la **home** de watchboard.dev, el repo, `x.com/watchboard_dev`, el tweet de @DailyDarkWeb y dos posts de OSINTech | [verified] |
| Búsquedas temáticas ("watchboard iran conflict timeline tracker", "Watchboard intelligence dashboard…") | Watchboard no sale. Salen CFR, Task & Purpose, Al Jazeera, World Monitor, SitDeck y Pharos | [verified] |
| Verificación de Search Console o Bing | Ni `google-site-verification` ni `msvalidate.01` en el HTML, ningún archivo de verificación en `public/` y ningún registro TXT en DNS | [verified] HTML, `public/`, DoH TXT · [inferred] Search Console probablemente no está configurado |
| `robots.txt` y sitemaps | `Allow: /`, `sitemap-index.xml` (200) y `sitemap-news.xml` | [verified] |
| Common Crawl CDX y Wayback CDX | **No se pudieron consultar.** El proxy de esta sesión corta `index.commoncrawl.org` y `web.archive.org` (`ws_closed_mid_exchange`) y WebFetch rechaza `web.archive.org` | [verified] bloqueo |
| Wikipedia (en y es) `exturlusage=watchboard.dev` | 0 enlaces | [verified] |

### 2.4 Menciones y backlinks

| Dónde | Qué | Alcance | Estado |
|---|---|---|---|
| **@DailyDarkWeb** (X, "Dark Web Intelligence"), 23 may 2026 | Hilo "Free tools for monitoring global events…" que pone "WatchBoard — watchboard.dev/" junto a Glint, SitDeck, WorldWatch, Intelligence X, FlightRadar24… | Cuenta grande de threat intel; no se pudo ver el número de seguidores ni el engagement | [verified] texto vía `realme2-dev/x-threat-intel-public` y búsqueda web · [inferred] alcance |
| **OSINTech's OSINT Anatomy** (Substack), 19 nov (Timeline #189) y 23 nov ("Tool of the Week") | "Choose one of 132 topic trackers (North Korea, Sudan, Yemen, Ebola etc) to view a news dashboard with an interactive map…" | ~4.5K suscriptores según el perfil de Substack | [verified] texto · [inferred] suscriptores (snippet de búsqueda sin fecha) |
| Repo `bormaxi8080/osint-timeline` | Copia en Markdown del mismo timeline de OSINTech | – | [verified] code search |
| `redteamkb.intrusionsec.com` | Enlace al repo, 1 visita | – | [verified] referrer |
| **`Pamela-ruiz9/sfm-monitor`** | Consume `https://watchboard.dev/api/v1` a diario por GitHub Actions (4 trackers: global-recession-risk, sheinbaum-presidency, trump-presidencies, mexico) y lo muestra en su dashboard | **El único consumidor del API conocido.** Es también quien abrió la PR #121 | [verified] code search |
| **ClawHub** (skill `artemiopadilla/watchboard`) | **885 descargas, 15 instalaciones**; el 11 may eran 780 y 15 | Las descargas suben ~15 al mes con las instalaciones fijas en 15, lo que apunta a crawlers o escáneres. La skill hermana `memegen` tiene casi las mismas cifras | [verified] `clawhub.ai/api/v1/skills/watchboard` y el dataset `kosmits-ai/skills-update-study` · [inferred] lectura |
| Hacker News (Algolia) | 0 resultados para `watchboard.dev` y para `artemiopadilla/watchboard` | Nunca hubo un Show HN, aunque la estrategia de promoción de marzo (`docs/superpowers/specs/2026-03-28-promotion-strategy-design.md`) lo planeaba | [verified] |
| Reddit | Sin datos: el API devolvió 403 y no se intentó esquivarlo. La búsqueda web no encontró hilos | – | [verified] 403 · [inferred] ausencia |
| Bluesky (búsqueda de posts) | `searchPosts` en `public.api.bsky.app` → 403 (pide auth) | – | [verified] |
| GitHub code search `"watchboard.dev"` fuera del repo | 26 archivos: 14 en el repo personal del dueño (`personal-claw`), 6 en `sfm-monitor`, 2 en `x-threat-intel-public`, 1 en `osint-timeline`, 1 en `skills-update-study` y 2 falsos positivos (`vvu.watchboard.devseed`) | – | [verified] |

### 2.5 Canales sociales propios

| Canal | Audiencia | Interacción | Estado |
|---|---|---|---|
| Bluesky `watchboard.bsky.social` (creado el 12 abr) | **16 seguidores** (la API lista 7 visibles), sigue a 1, 443 posts | En total **41 likes, 15 reposts y 9 replies** en 443 posts; 51 posts (11.5%) con alguna interacción. Por mes: oct 105 posts → 8 likes; nov 106 → 8 likes; dic 16 → 0 | [verified] `getProfile`, `getFollowers`, `getAuthorFeed` |
| Telegram `t.me/watchboard_dev` | **7 members** | El preview `/s/` redirige (302), así que no se ven las vistas por mensaje. Que diga "members" y no "subscribers" sugiere que es un grupo y no un canal | [verified] · [inferred] tipo |
| X `@watchboard_dev` | No se pudo leer (WebFetch → 402) | `public/_social/history.json` registra 61 posts en X, el último en abril, cuando llegó la suspensión | [verified] 402 e historial |
| Clics desde redes | `utmClicks` = 0 en los 156 posts de `history.json` | **No es un dato:** el campo se escribe en `0` y nunca se rellena (`scripts/bluesky-post.ts:560`, `post-social-queue.ts:227`, `hourly-post.ts:177,253`) | [verified] |

### 2.6 Analítica instalada en el sitio (solo se comprobó que existe)

| Elemento | Hallazgo | Estado |
|---|---|---|
| Cloudflare Web Analytics | Beacon `static.cloudflareinsights.com/beacon.min.js` con `data-cf-beacon` en todas las páginas (`BaseLayout.astro`) | [verified] |
| PostHog | Se inicializa en producción (`us.i.posthog.com`) con `capture_pageview`, `capture_pageleave`, `autocapture` y web vitals. Hay clave pública en el HTML; no se usó | [verified] |
| Hosting y DNS | Lo sirve **GitHub Pages** (`server: GitHub.com`, Fastly/varnish); los NS son de Cloudflare (`sarah`/`yew.ns.cloudflare.com`) **sin proxy** | [verified] headers y DoH. [inferred] Las "zone analytics" HTTP de Cloudflare estarán vacías; los únicos datos de Cloudflare son los del beacon JS y las consultas DNS |
| Contadores públicos | `push.watchboard.dev` no expone estadísticas (solo `/subscribe`, `/unsubscribe`, `/preferences`, `/cron`, `/`) | [verified] `worker/index.ts` |

---

## 3. Estimación de visitantes humanos por semana

| Fuente de tráfico | Humanos/semana (rango) | Razonamiento |
|---|---|---|
| Canales propios (Bluesky + Telegram) | 0–10 | 23 cuentas, ~1 interacción por cada 9 posts. Con CTR de 1–3% sobre ~50 posts/semana y 16 seguidores, salen pocos clics [inferred] |
| RSS | 0–5 | 0 en Feedly; algún lector o agente puede haber quedado fuera [inferred] |
| Buscadores | 5–50 | La home está indexada pero no posiciona en búsquedas temáticas, no hay Search Console y los sitemaps tienen miles de URLs de long tail. Es la incógnita más grande [inferred] |
| Menciones externas (listas OSINT, KB) | 0–30 de base, **50–300 la semana de una mención** | OSINTech tiene ~4.5K suscriptores; con 1–5% de CTR serían 45–225 clics repartidos entre el 19 y el 26 de nov. El tweet de @DailyDarkWeb en mayo coincide con 3 estrellas entre el 21 y el 25 may. El repo no subió el 23–25 nov (1, 3 y 5 vistas/día), así que el clic fue al sitio y no a GitHub [inferred] |
| Directo / boca a boca / dueño y conocidos | 5–30 | El dueño, colaboradores (`carloscerlira`, `Pamela-ruiz9`) y quien llega desde el repo (~11 únicos/semana en GitHub) [inferred] |
| **Total** | **~15–150; lo más probable 30–80** | **Proporción sitio:repo** [inferred]: en proyectos open source con sitio propio, el sitio suele recibir entre 2 y 10 veces los únicos del repo, lo que con ~11 únicos/semana en GitHub da 20–110. Encaja con la suma por canal |

Advertencias:
- **El tráfico no humano casi seguro supera al humano** [inferred]. Hay más de 13k páginas de eventos y OG images, `llms`/`feeds.json`/API v1 abiertos y lectores automáticos de blobs en GitHub. Si PostHog no filtra bots, cualquier cifra suya va a salir inflada.
- **"0 usuarios"** (README de la revisión) es cierto para la retención, porque no hay comunidad que vuelva, pero no para las visitas puntuales.

**Tendencia** [inferred a partir de lo verificado]: plana o ligeramente a la baja. El interés de marzo a junio (17 estrellas, 28 issues externos y la PR de Pamela) se apagó entre julio y septiembre. En octubre y noviembre hay un repunte pequeño (5 estrellas y la mención de OSINTech) que sale de listas de terceros, no de canales propios.

---

## 4. Siguientes pasos baratos para medir de verdad

Están ordenados por costo/beneficio. Los cuatro primeros los puede hacer el dueño hoy, en menos de una hora.

1. **PostHog → Web analytics (últimos 90 días)** [inferred: esto es lo que hay que mirar]:
   - "Unique visitors" semanal con **"Filter out internal and test users"** activado. Excluir el `distinct_id`/IP del dueño y `$browser` headless o bot.
   - Desglose por `$referring_domain` e `$initial_referring_domain`, sobre todo del **19 al 26 de nov** (OSINTech: buscar `osintech.substack.com`, `substack.com`, email) y del **23 al 30 de may** (`t.co`, `x.com`).
   - **Retención** día 0 → 7 → 30. Es la cifra que de verdad dice si hay "usuarios".
   - Top `$pathname`: ¿home o trackers? ¿cuáles? Y `$geoip_country_name` para ver si el público hispanohablante existe.
2. **Cloudflare → Web Analytics (sitio `watchboard.dev`)**: visitas, page views, referrers y países según el beacon, para cruzar con PostHog. Las dos cifras deberían cuadrar en ±30%. Además, **DNS Analytics** de la zona: las consultas DNS diarias son un piso independiente de bloqueadores, aunque incluyen crawlers.
3. **Google Search Console y Bing Webmaster Tools**: verificar por DNS TXT, que es posible porque la zona está en Cloudflare, y enviar `sitemap-index.xml` y `sitemap-news.xml`. Es la única forma de conocer impresiones y clics orgánicos, y la fuente más incierta de la tabla anterior.
4. **Archivar el tráfico de GitHub antes de que caduque.** El API solo guarda 14 días. Basta un paso diario en un workflow existente que agregue `traffic/views`, `traffic/clones` y `popular/referrers` a `public/_metrics/github-traffic.json`. Necesita un token con permiso de push, porque `GITHUB_TOKEN` no puede leer traffic.
5. **`public/_metrics/audience.json` público y semanal**, con solo agregados y una fila por semana: visitantes únicos (de la API de PostHog con una personal API key de solo lectura guardada como secret, o del GraphQL RUM de Cloudflare), seguidores de Bluesky (`getProfile`), miembros de Telegram (`getChatMemberCount`), estrellas, suscriptores de Feedly, descargas/instalaciones de ClawHub y votos de `/vote`. Encaja con la filosofía de transparencia del sitio y con la regla del repo de verificar el artefacto. La página `/metrics/` ya existe para mostrarlo.
6. **Atribución que funcione:**
   - Rellenar `utmClicks` desde PostHog (agrupando `$pageview` por `utm_campaign` igual al id del post) o borrar el campo, porque hoy es un 0 constante que parece un dato.
   - Corregir `utm_source=x` en los links de Bluesky (`scripts/generate-social-queue.ts:333,335`, ya reportado en `notificaciones.md`).
   - Añadir `?ref=watchboard.dev` o quitar `noreferrer` del enlace al repo, para ver cuántos pasan del sitio a GitHub.
7. **Aprovechar los picos que ya ocurren:** agradecer y contactar a OSINTech y a @DailyDarkWeb, y pedir entrada en `awesome-osint` y en el OSINT Framework. Las dos únicas fuentes de tráfico demostradas son listas OSINT de terceros.

---

## 5. Lo que no se pudo verificar

- Visitas reales del sitio: no hay acceso a PostHog ni a Cloudflare, por diseño de esta auditoría.
- Common Crawl y Wayback Machine: el proxy de la sesión cortó la conexión (`ws_closed_mid_exchange`) y WebFetch no puede acceder a `web.archive.org`.
- Reddit: el API devolvió 403 y no se insistió. X: el perfil devolvió 402. Búsqueda de posts en Bluesky: 403 sin auth. Inoreader: requiere AppID.
- Seguidores de @DailyDarkWeb y engagement de su tweet. Suscriptores exactos de OSINTech: el dato de ~4.5K sale de un snippet de búsqueda sin fecha.
