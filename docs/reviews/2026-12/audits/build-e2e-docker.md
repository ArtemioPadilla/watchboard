# Auditoría: build completo, e2e y Docker (2026-12-07)

Alcance: cerrar los huecos de build/test. Se ejecutó el build completo de
producción, la suite Playwright completa, la imagen Docker con su smoke test y
`npm run test:live`, en una VM de 4 vCPU / 15 GB, sobre `69cc70b`.

Etiquetas: **[verificado]** = medido o reproducido en esta sesión.
**[inferido]** = conclusión razonada que no se reprodujo de forma aislada.

Condiciones del entorno, por si los tiempos no cuadran:

- Este sandbox exporta `NODE_OPTIONS=--max-old-space-size=8192`, así que el
  build en el host tuvo el doble del heap por defecto. El build dentro de Docker
  no hereda esa variable y es el que se parece al de CI.
- Durante el build del host había otro agente usando un Chromium headless, con
  `gpu-process` a ~100 % de CPU, así que los tiempos del host están algo
  inflados. El build en Docker se hizo sin esa competencia.

---

## 1. Build completo (`npm run build`)

### Resultado

| Métrica | Valor | Evidencia |
|---|---|---|
| Exit code | **0**, sin crash (ningún 134) | [verificado] |
| Tiempo total (host) | **1 535 s = 25 min 35 s** | [verificado] |
| Tiempo total (dentro de Docker, paso `RUN npm run build`) | **1 047 s = 17 min 27 s** | [verificado] |
| CI (deploy.yml, run 47884932846, paso "Build Astro site") | 718 s = 12 min (astro: 10 min 29 s) | [verificado], log de CI |
| Páginas HTML | **19 427** (CI de hoy: 19 431) | [verificado] |
| Imágenes OG | **16 659** (134 de tracker + 16 525 de evento) | [verificado] |
| Pico de RSS del proceso `astro build` | **~4,35 GB** (muestreo cada 5 s, al final de "generating static routes") | [verificado] |
| Pico de RSS en postbuild (pagefind + csp) | ~2,65 GB | [verificado] |

El "no terminó en 18 min" del intento anterior no indica un cuelgue. En esta
máquina el build tarda entre 17,5 y 25,5 minutos, según haya o no competencia
por la CPU. `astro build` usa en la práctica un solo núcleo (68–120 % de CPU),
así que tener 4 vCPU apenas ayuda. [verificado]

`/usr/bin/time` no existe en la imagen, así que la memoria se midió muestreando
`ps` cada 5 s y el pico real puede ser algo mayor.

### Tiempo por fase (host)

| Fase | Duración | % |
|---|---|---|
| `generate-api` (134 trackers, 16 721 eventos) | 6 s | 0,4 % |
| `copy-cesium` + arranque de astro + `[types]` | 12 s | 0,8 % |
| Vite (2 builds) | 12 s | 0,8 % |
| **OG de tracker** (`/og/[tracker].png`, 134 imágenes) | **219 s** (≈1,6 s/imagen, máx. 5,8 s) | 14 % |
| **OG de evento** (`/og/[tracker]/[eventSlug].png`, 16 525) | **1 013 s** (≈61 ms/imagen; ≈30–45 ms en Docker) | 66 % |
| HTML (≈19,4 k páginas, antes y después de las OG) | ≈127 s | 8 % |
| **Total de "generating static routes"** | 1 359 s (22 min 39 s) | 88 % |
| pagefind (19 427 páginas, 297 812 palabras, 4 idiomas) | 125 s | 8 % |
| `csp-hashes.ts` (19 293 páginas reescritas, 191 156 hashes) | 19 s | 1 % |

Las OG son el **80 % del build** (1 232 s de 1 535). [verificado]

Las 134 OG de tracker cuestan un 14 % siendo el 0,8 % de las imágenes. La causa
es que `src/pages/og/[tracker].png.ts:696-697` **descarga hasta 4 miniaturas
remotas por tracker durante el build**, con un timeout de 5 s cada una. Los
picos de +5,3–5,8 s (por ejemplo `nicaragua-ortega-crisis`, `myanmar-civil-war`)
son ese timeout. [verificado] por lectura del código y tiempos del log.

### Tamaño del artefacto

| Medida | Valor |
|---|---|
| `du -sh dist` | **3,1 GB** (3 096 069 735 B) |
| Ficheros (`find dist -type f`) | **59 560** |
| `dist/og` | **802 MB**, 16 659 ficheros (26 % del tamaño) |
| `dist/es` + `dist/fr` + `dist/pt` | 239 + 240 + 239 = **718 MB** (23 %) |
| `dist/pagefind` | 135 MB, **20 322 ficheros** (34 % del total de ficheros) |
| `dist/briefing` | 125 MB |
| `dist/api` | 92 MB |
| Mayor tracker en inglés | `dist/iran-conflict` 77 MB |
| Artefacto de Pages subido por CI (tar comprimido) | **1 343 448 553 B = 1,34 GB** (run 47884932846) |

Por extensión: 19 427 html, 16 815 png, 2 555 json, 154 js, 141 xml.
[verificado]

**Ficheros más grandes:** `dist/{fr,pt,es}/iran-conflict/index.html` con
**12,8 MB cada uno**, frente a 5,0 MB en inglés. Les siguen `ukraine-war`
(7,3 MB), `trump-presidencies` (7,0 MB), `israel-palestine` (6,9 MB) y
`global-recession-risk` (5,5 MB). 263 HTML pesan más de 1 MB y suman 0,70 GB.

La página localizada pesa 2,5 veces la inglesa. Casi todo son props de islas:
12,2 MB en `fr` frente a 4,4 MB en `en`, con el mismo número de islas (8).
nginx la sirve en 2,8 MB con gzip. [verificado] tamaños. El reparto exacto
(texto traducido más el original) es [inferido].

### Comparación con límites de hosting

| Límite | Valor actual | Estado |
|---|---|---|
| GitHub Pages: sitio publicado ≤ **1 GB** (límite oficial) | 3,1 GB en disco; artefacto de 1,34 GB comprimido | **Excedido.** Hoy despliega igual: los deploys tardan 15–20 min y salen en verde. Pero GitHub solo garantiza 1 GB; el tope "no oficial" del artefacto es 10 GB y el deploy tiene un timeout de 10 min. |
| Cloudflare Pages, plan Free: **20 000 ficheros**/sitio | 59 560 | **Excedido ×3.** Solo `pagefind/` ya tiene 20 322. |
| Cloudflare Pages, planes de pago: 100 000 ficheros (requiere `PAGES_WRANGLER_MAJOR_VERSION=4`) | 59 560 | Cabe, con un margen de ~40 k |
| Cloudflare Pages: 25 MiB por fichero | Máx. 12,8 MB | Cabe |

Cada tracker nuevo añade unas 4 páginas por idioma más 1 OG y una página
por evento (×1, porque los eventos no están localizados). Con ~16,7 k eventos,
los ficheros de eventos y OG crecen con cada actualización nocturna.

### Hallazgos del log

1. **196 eventos no tienen página ni OG.** Hay 392 avisos `Could not render …
   conflicts with higher priority route`: 196 en `/[tracker]/events/[...slug]`
   y 196 en `/og/[tracker]/[eventSlug].png`. Son IDs de evento duplicados dentro
   de un mismo tracker. Astro renderiza uno y descarta el otro **sin fallar el
   build**. Por tracker: mencho-cjng 29, trump-presidencies 21, quantum-theory
   21, september-11 16, world-cup-2026 14, bad-bunny 14, fox-presidency 11,
   china-tech-revolution 11, y otros. El deploy de CI muestra los mismos 392
   avisos. [verificado] Es exactamente el patrón de `docs/silent-failure-patterns.md`.
2. Avisos de deprecación de Vite/Rolldown (`esbuild` → `oxc`,
   `optimizeDeps.esbuildOptions`), emitidos por `@vitejs/plugin-react`. No
   afectan al resultado. [verificado]
3. No hay ningún `heap out of memory` ni `exit 134` en los dos builds locales
   (host y Docker). [verificado]

### Los `exit 134` de CI no son OOM de V8

Tres de los últimos 100 deploys fallaron con exit 134: runs 47591179943
(2026-12-06), 47436974471 (2026-12-04) y 43633118491 (2026-11-14). Los logs
muestran **corrupción del heap de glibc**, no falta de memoria de V8:

```
malloc(): unaligned tcache chunk detected   → Aborted (core dumped)
double free or corruption (out)             → Aborted (core dumped)
double free or corruption (!prev)           → Aborted (core dumped)
```

Las tres caídas ocurren **en la fase de OG de tracker**, unos 3 minutos después
de empezar. Dos de ellas justo después de `/og/nicaragua-ortega-crisis.png
(+5.3s)`, que es una descarga remota agotando su timeout. [verificado]

Causa probable [inferido]: `fetchThumbnailBase64()` pasa bytes descargados de
internet a `sharp(rawBuf)` en el proceso principal. libvips/libheif decodifican
entrada no confiable, y un fallo nativo de memoria mata el proceso entero.
`renderSvgInWorker()` aísla resvg en un Worker thread, pero un Worker comparte
el heap nativo, así que tampoco protege de un `abort()` de glibc.

Esto también **contradice el comentario de `astro.config.mjs`**, según el cual
sharp nunca recibe una imagen descargada ("its only input is
public/textures/earth-dark-blend-4k.webp", lo que haría inalcanzables los
advisories de libvips/libheif). Sí la recibe, en `[tracker].png.ts:204-217`.
[verificado] por lectura del código.

---

## 2. E2E (Playwright)

La configuración no usa `webServer` ni `npm run preview`: `globalSetup`
arranca `npm run dev`, con `astro dev` como daemon. **El e2e prueba el dev
server, no `dist/`.** Ningún workflow ejecuta Playwright contra el sitio
construido. [verificado]

Comando:

```
PUBLIC_ENABLE_DEEPSTATE=true PW_CHROMIUM_PATH=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome \
  npx playwright test --trace off --reporter=list
```

El sandbox solo tiene Chromium 1243, mientras que Playwright 1.58.2 espera el
1208; de ahí `PW_CHROMIUM_PATH`.

**Resultado: 70 pasados, 1 fallido, en 4,6 min.** Primer render del dev
server: 33 s. Sin reintentos (`CI` no estaba definido). [verificado]

| Spec | Tests | Resultado |
|---|---|---|
| activity-sort | 3 | ✅ |
| alerts-panel | 9 | ✅ |
| command-center | 7 | ✅ |
| **dossier** | 3 | **2 ✅ / 1 ❌** |
| geo-layers | 4 | ✅ |
| globe-share | 2 | ✅ |
| home-mobile | 14 | ✅ |
| home-share | 3 | ✅ |
| interests | 7 | ✅ |
| map-share | 2 | ✅ |
| pending-pins | 2 | ✅ |
| provenance | 5 | ✅ |
| radio-layer | 2 | ✅ |
| roadmap | 2 | ✅ |
| search-fallback | 2 | ✅ |
| tracker-page | 4 | ✅ |

**Fallo:** `e2e/dossier.spec.ts:50`, "right-click on the homepage globe opens
the dossier and closes the alerts panel". `getByTestId('dossier-panel')` no
aparece en 15 s.

Al repetirlo con `--repeat-each=3`: **1 pasa y 2 fallan.** Es intermitente: se
cumple 1 vez de cada 4 en esta máquina. [verificado]

Causa raíz [inferido]: el test hace clic derecho en el **centro fijo del
canvas** del globo. En el snapshot del fallo hay 5 pines "Unverified candidate"
de `public/_hourly/alerts.json`, que son datos reales y cambiantes, además de
puntos, anillos y arcos de trackers. `GlobePanel.tsx` solo conecta
`onGlobeRightClick` y `onPolygonRightClick`, no `onPointRightClick` ni los
elementos HTML. Si en el centro cae un punto, un pin HTML (`pointer-events:auto`)
o un anillo, el raycast no llega al globo ni al polígono y el dossier no se
abre. El resultado depende de los datos del día y de la posición de la cámara.

En CI, `retries: 1` lo enmascara la mayor parte del tiempo.

### Historial de `e2e.yml` (últimos 60 días, desde 2026-10-08)

- 147 runs: **102 success, 38 cancelled, 7 failure.** Las cancelaciones vienen
  del `concurrency` con `cancel-in-progress`. Los 7 fallos son del 15 al 18 de
  octubre, en la rama `deps/astro-7` y los diagnósticos. Duración de los
  exitosos: mínimo 4, mediana 8, máximo 17 min. [verificado]
- **Último run: 2026-10-19T22:49Z. Lleva 49 días sin ejecutarse.** [verificado]
  Desde entonces todos los commits a `main` son de bots (`github-actions[bot]`,
  `watchboard-bot`) con `GITHUB_TOKEN`, y esos pushes no disparan workflows.
  Tampoco ha habido PRs.
- Por la misma razón, `build-check.yml` (último: 2026-10-19) y
  `docker-publish.yml` (último: 2026-10-19) tampoco se ejecutan. El único
  workflow vivo que construye es `deploy.yml`, por `schedule`,
  `workflow_dispatch` y `workflow_run`. [verificado]

---

## 3. Docker

El daemon no estaba arrancado, pero `dockerd` funciona en el sandbox. Se
construyó con un Dockerfile de auditoría idéntico al del repo más dos líneas
para confiar en la CA del proxy de salida del sandbox, pasada con
`--build-context ca=…`. El Dockerfile del repo no se modificó.

| Métrica | Valor | Evidencia |
|---|---|---|
| `docker build` total | **1 250 s = 20 min 50 s**, exit 0 | [verificado] |
| Paso `npm ci` | 17,6 s | [verificado] |
| Paso `npm run build` (sin `NODE_OPTIONS`, heap por defecto) | 1 047 s, **sin OOM ni 134** | [verificado] |
| Exportar y desempaquetar la imagen | 136 s | [verificado] |
| Tamaño de la imagen | **8 928 MB** (inspect: 9,36 GB) | [verificado] |
| Capas grandes | `COPY /app/dist` **3,32 GB** + `RUN chown -R …` **3,32 GB** | [verificado] |
| `tests/docker-smoke.sh watchboard:audit` | **8/8 ✅** (/, /iran-conflict/, /api/v1, /rss.xml, /_hourly/state.json, 404, CORS, CSP) | [verificado] |

Checks extra, en el contenedor con el arreglo de tmpfs descrito abajo:
`/healthz` 200, `/og/iran-conflict.png` 200 (922 KB),
`/pagefind/pagefind.js` 200, `/es/iran-conflict/` 200 (12,8 MB, 2,8 MB con
gzip), `/embed/iran-conflict/` 200 sin `frame-ancestors` ni `X-Frame-Options`
(como debe ser), `/` con `X-Frame-Options: SAMEORIGIN` y
`frame-ancestors 'none'`, y `/api/v1` con gzip y `Cache-Control`. [verificado]

### Hallazgos

1. **`RUN chown -R` duplica todo `dist` en una capa nueva.** La imagen local
   pesa 8,9 GB en lugar de ~3,4 GB. La de GHCR `latest` pesa **2,54 GB
   comprimida**, con dos capas de 1 260 MB idénticas salvo el propietario.
   [verificado] en ambas.
   Arreglo: `COPY --chown=nginx:nginx --from=build /app/dist /usr/share/nginx/html`
   y limitar el `chown` a `/var/cache/nginx /var/log/nginx /etc/nginx/conf.d`.
2. **`docker compose up -d` tal como está documentado entra en un bucle de
   reinicios.** `docker-compose.yml` usa `read_only: true` con un `tmpfs`
   `/var/cache/nginx` montado como root, y el proceso `nginx` (no root) falla
   con:
   `nginx: [emerg] mkdir() "/var/cache/nginx/client_temp" failed (13: Permission denied)`.
   Con `restart: unless-stopped` el contenedor reinicia sin parar.
   Se reprodujo con el `docker-compose.yml` real del repo (Docker 29.9.3).
   [verificado]
   Arreglo comprobado: `tmpfs: ["/var/cache/nginx:uid=101,gid=101", "/run:uid=101,gid=101", "/tmp"]`.
   Con eso el contenedor arranca, pasa el healthcheck y sirve. [verificado]
   El smoke test no detecta este fallo porque lanza `docker run` sin
   `--read-only`.
3. **La imagen publicada lleva 49 días sin actualizarse.** `ghcr.io/artemiopadilla/watchboard:latest`
   es pública, multi-arquitectura (amd64 y arm64) y existe, pero se creó el
   2026-10-19T23:26Z desde el commit `aa514a7`. Quien la usa sirve datos de
   octubre: `docker-publish` solo se dispara con push a `main`, y los pushes de
   bots no lo disparan. [verificado]
4. **Duración de `docker-publish` en CI:** los runs exitosos tardan de 19 a
   50 min. Cinco se cancelaron al llegar al `timeout-minutes: 60` (60, 60, 61,
   61 y 67 min). En total 58 success, 37 cancelled y 5 failure de 100.
   [verificado] Cada push a `main` construye el sitio dos veces: una para el
   smoke test en amd64 y otra para el push multi-arquitectura. Si la segunda no
   acierta en la caché `type=gha` (que admite 10 GB por repo y aquí recibe capas
   de 3 GB o más con `mode=max`), repite el build completo. [inferido]
5. **BuildKit corta el log a 2 MiB** (`[output clipped, log limit 2MiB reached]`)
   a mitad de las OG. Si el build falla dentro de Docker, el mensaje final, por
   ejemplo un `Aborted`, no aparece en el log de CI. [verificado] El fallo del
   2026-10-19 (run 39211074769) solo muestra `did not complete successfully`.
6. Aviso menor de nginx: `duplicate extension "wasm"` en `docker/nginx.conf:32`,
   porque `mime.types` ya lo define. [verificado]

---

## 4. `npm run test:live`

Tarda **14 s**: 95 ficheros y 1 077 tests, con **1 075 pasados y 2 fallidos**.
[verificado]

Los dos fallos son los únicos tests live, en `tests/live/dossier.live.test.ts`:

- `Nominatim resolves Baghdad to IQ` falla con `Nominatim HTTP 403`.
- `Wikidata returns facts for IQ` falla con `Wikidata HTTP 403`, con el cuerpo
  "Please identify your user agent, see …User-Agent_policy".

Causa raíz [verificado]: el `fetch` de Node (undici) envía `User-Agent: node`,
y tanto Nominatim como Wikimedia bloquean ese UA. Con `curl -A node` se obtiene
403 en ambos; con cualquier otro UA, 200. Llamando a `reverseGeocode` y
`countryFacts` con un `fetchImpl` que añade un UA identificable, los dos
devuelven `IQ` / `Baghdad`. No es un fallo de producción, porque el navegador
pone su propio UA. **Es un fallo del test**: en Node nunca puede pasar, así que
los tests live del dossier no prueban nada en ningún entorno.

Ningún workflow ejecuta `test:live`, así que nadie lo había visto. [inferido]

---

## Acciones

| # | Prioridad | Acción | Esfuerzo |
|---|---|---|---|
| A1 | **P0** | Quitar la descarga remota de miniaturas de `/og/[tracker].png.ts`, o moverla a un script de backfill que guarde los PNG en el repo. Elimina la entrada no confiable a sharp (causa probable de los `exit 134`), unos 3 min de build y el no-determinismo. Corregir de paso el comentario de `astro.config.mjs`. | S |
| A2 | **P0** | Fallar el build ante IDs de evento duplicados, en `validate-data` o en `getStaticPaths`, y deduplicar los 196 actuales. Hoy desaparecen en silencio. | S |
| A3 | **P1** | Plan de tamaño para GitHub Pages: 3,1 GB / 1,34 GB comprimido frente al límite de 1 GB. Opciones: OG de evento bajo demanda (Worker o R2) o solo para los eventos de N días; no duplicar en cada página localizada los props en inglés más los traducidos (−0,5 GB aprox.); paginar el timeline de los trackers grandes. | M |
| A4 | **P1** | Dockerfile: `COPY --chown=nginx:nginx` en lugar de `RUN chown -R`. La imagen baja de 8,9 GB a unos 3,4 GB y la de GHCR de 2,5 GB a unos 1,3 GB comprimidos. | XS |
| A5 | **P1** | `docker-compose.yml`: tmpfs con `uid=101,gid=101` (comprobado). Añadir a `tests/docker-smoke.sh` una segunda ejecución con `--read-only --tmpfs …` igual que en compose. | XS |
| A6 | **P1** | Volver a ejecutar los gates: añadir `schedule` (diario o semanal) a `e2e.yml`, `build-check.yml` y `docker-publish.yml`, o dispararlos con `workflow_run` desde `deploy.yml`. Llevan 49 días sin correr y la imagen de GHCR tiene datos de octubre. | XS |
| A7 | P2 | `dossier.spec.ts:50`: no hacer clic en el centro fijo del canvas. Usar un control de prueba que inyecte lat/lng, o desactivar puntos y pines antes del clic. Opcional: conectar `onPointRightClick` y `onHtmlElement…` al dossier, que también sería un arreglo de UX. | S |
| A8 | P2 | `tests/live/dossier.live.test.ts`: pasar un `fetchImpl` con un `User-Agent` identificable, y ejecutar `test:live` en un workflow semanal no bloqueante. | XS |
| A9 | P2 | Añadir un job de Playwright contra `dist/` (servido con `astro preview` o nginx), aunque sea un subconjunto. Hoy nada prueba el sitio construido con su CSP de hashes. | S |
| A10 | P2 | `docker-publish`: subir `timeout-minutes` o reutilizar el `dist` del deploy (por ejemplo, descargar el artefacto de Pages y hacer un Dockerfile solo con nginx) para no construir el sitio dos o tres veces por push. Con BuildKit, `BUILDKIT_STEP_LOG_MAX_SIZE` evita que el log se corte. | S |
| A11 | P3 | Si se valora Cloudflare Pages: 59 560 ficheros exigen plan de pago (pagefind solo ya supera el límite Free). Revisar también que `/embed/*` no herede `frame-ancestors 'none'` de `/*`: `_headers` de Cloudflare combina reglas, a diferencia de `headers-to-nginx.ts`. [inferido] | — |
| A12 | P3 | Quitar la entrada `wasm` duplicada de `docker/nginx.conf`. | XS |

## Reproducción

- Logs y mediciones de esta sesión: `/tmp/claude-0/s/997861546968/scratchpad/build/`
  (`build.log` con timestamp epoch por línea, `mem-series.txt`,
  `dist-stats.txt`, `e2e.log`, `e2e-dossier-rerun.log`, `docker-build.log`,
  `test-live.log`, `Dockerfile.audit`, `ci-deploy.log`, `fail-*.log`). Es un
  directorio temporal y puede borrarse.
- Un build de Docker dentro de este sandbox necesita `--network host`,
  `--build-arg HTTPS_PROXY=…` y la CA del proxy, por eso el Dockerfile de
  auditoría. En CI no hace falta.

Fuentes de los límites:
[GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits),
[upload-pages-artifact README](https://github.com/actions/upload-pages-artifact),
[Cloudflare Pages limits](https://developers.cloudflare.com/pages/platform/limits),
[Cloudflare changelog 2026-01-23 (100k ficheros en planes de pago)](https://developers.cloudflare.com/changelog/2026-01-23-pages-file-limit-increase/).
