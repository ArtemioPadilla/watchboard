# Video: dos formatos nuevos

Estado: **en producción desde 2026-12-16** (decisión del dueño: "Sí, hagámoslo",
tras ver los prototipos del 15-dic). Código en `video/src/formats/`, workflow
`.github/workflows/video-formats.yml`.

Contexto: `docs/research/reports/Mejoras del video diario.md` (diagnóstico del
video anterior y estado del arte 2025–2026). El dueño pidió "libertad creativa"
y dos tipos de video: **varias noticias** y **una sola noticia animando la
situación y explicándola a fondo**.

| | Resumen (`Brief`) | A fondo (`DeepDive`) |
|---|---|---|
| Cuándo | diario, 02:17 UTC | lunes, miércoles y viernes, después del resumen |
| Duración | 35–45 s (2–3 noticias) | 60–90 s (6–8 escenas) |
| Voz | Kokoro `af_heart` | Kokoro `am_michael` |
| Registro de publicación | `public/_social/video-post-<fecha>.json` (el mismo que el resumen anterior) | `public/_social/video-post-deepdive-<fecha>.json` |
| Texto del post | `video-caption.ts --kind breaking` | `--kind deepdive` ("🔎 Explained", `utm_campaign=explainer`) |

Canales: Telegram y Bluesky en inglés. Sin corte en español hasta que existan
los canales en español separados (decisión del dueño, 2026-12-14). Instagram y
Facebook no están conectados en este workflow (el anterior los tiene, pero
siguen sin `META_PAGE_ACCESS_TOKEN`).

## Cambiar entre el video anterior y los nuevos

Variable de repositorio `VIDEO_FORMAT`:

- sin definir (o cualquier valor que no sea `legacy`): publican los formatos
  nuevos y el job `video` de `daily-video.yml` (el resumen anterior) no corre;
- `legacy`: vuelve el resumen anterior, y `video-formats.yml` solo renderiza y
  sube los videos como artefactos, sin publicar.

El resumen de avances (`daily-video.yml`, job `video-progress`) no cambia.

`workflow_dispatch` con `dry_run=true` (el valor por defecto) renderiza y sube
los MP4 como artefactos sin publicar ni hacer commit; `format` elige uno y
`slug` fuerza el tracker del a fondo (tiene que calificar de todos modos).

## Pasos (`video/src/formats/cli.ts`)

1. **plan**: elige las noticias y arma el contexto (`context.json`), la vista
   para el modelo (`model-context.json`) y sus reglas (`prompt.txt`). Sale con
   78 cuando nada califica: el día se salta, y al tercer resumen saltado
   seguido llega una línea al chat privado de operaciones.
2. **guion**: un turno corto de `claude-code-action` (suscripción Max, sin
   costo por token; `Read,Write`, 6 turnos) escribe `script.json`: solo texto
   e ids, nunca coordenadas, fechas en pantalla ni valores de KPI.
3. **judge**: juez por reglas (`judge.ts`), no el modelo. Cada cifra debe
   estar en los datos del tracker (`extractFigures`/`isGrounded` de
   `scripts/lib/social-judge.ts`); sin palabras de clickbait, hashtags,
   enlaces ni emoji; longitudes máximas. Una noticia del resumen que falla
   usa su versión determinista (título del evento acortado en una pausa de
   cláusula, mejor fuente). Un a fondo cuyo gancho, "dónde", línea de tiempo
   o "quién lo dice" falla **no se publica** (aviso al chat de operaciones).
4. **fetch-assets / assets**: Natural Earth 1:10m (v5.1.2) y el modelo de
   Kokoro, fijados por sha256 (`pinned.ts`) y cacheados; las costas se
   recortan solo a las regiones que visitan las cámaras (`geo-crop.ts`). La
   foto del artículo (`og:image`) solo si los bytes son una imagen ≥ 640×320.
5. **voice**: Kokoro-82M en la CPU del runner (`tts_kokoro.py`, dependencias
   fijadas en `requirements-tts.txt`), con tiempos por palabra.
6. **render / finish**: Remotion (`index.ts` → `Brief` | `DeepDive`), luego
   −14 LUFS, AAC 48 kHz, `+faststart`; se verifican pistas y duración.
7. **publish-data / log**: la entrada de los scripts de publicación (forma
   de `breaking.json`) y la entrada en `video/state/daily-log.json`
   (`format`, `mode: brief|explainer`, visible en `/videos/`).

## Selección (`select.ts`)

**Resumen**: eventos de los **últimos 2 días** (no `meta.heroHeadline`: el
video del 15-dic presentó como "de hoy" titulares de octubre), con fuente
tier ≤ 2, no `unverified`, con página de evento y no mostrados en 14 días
(por id o título). Puntaje: índice de actividad, tier y número de medios,
frescura, `breaking`, peso del tema, foto; un tracker mostrado ayer pierde
puntos. Máximo 3 (mínimo 2), no más de 2 por dominio o región, nunca la misma
historia dos veces. Un a fondo no cuenta para el enfriamiento del resumen.

**A fondo**: tracker `live` con mapa y ≥ 2 KPIs, sin a fondo en 21 días, con
≥ 6 eventos verificados (tier ≤ 2) en 45 días y un evento ancla de los
últimos 4 días con detalle (≥ 200 caracteres) que no haya salido en video.

## Qué se ve

**Resumen**: el cuadro 0 ya es la primera noticia. Por historia: rótulo
`TRACKER · 1/3 · DEC 14`, titular con la frase clave resaltada, una línea de
contexto, el globo que vuela al lugar y resalta el país, la foto (el mapa sube
para que el pin no quede debajo), un KPI con fuente y fecha, y la fuente con
su tier. Cierre: "Every story has a timeline and its sources", número de
trackers, etiqueta de IA.

**A fondo**, capítulos fijos con datos del tracker:

1. **Gancho**: titular grande sobre el país; "lo que sabemos / lo que no".
2. **Dónde**: lugares y arcos; el país se resalta cuando la voz lo nombra.
3. **Cómo llegamos**: la fecha corre hasta la de cada hito cuando la voz lo
   menciona, y los `map-points` del tracker se encienden por fecha.
4. **Las cifras**: hasta 3 KPIs con fuente, tier y fecha.
5. **Cita** o **lista** (opcionales).
6. **¿Quién lo dice?**: qué descansa en qué fuentes y qué no se sabe todavía.
   Obligatoria; es el diferenciador de Watchboard.
7. **Qué vigilar**: la próxima fecha con cuenta regresiva.
8. Cierre con `watchboard.dev/<slug>` y etiqueta de IA.

Subtítulos palabra por palabra en todo menos el gancho y el cierre.

**Mapa**: una historia de un país o del centro de un tracker muestra el país
entero; una de una ciudad, la ciudad dentro de su país si el país cabe en
12°, si no la región de 4.5° alrededor (`storyCam` en `places.ts`). Un país
que no cabe en 24° (EE. UU. con Alaska y Hawái, Rusia) se encuadra por su
parte más grande. Las etiquetas de los pines no se tapan (`labels.ts`:
derecha, izquierda, abajo, arriba; si no cabe, el pin va sin etiqueta).

**Fotos**: solo la foto del artículo, filtrada como en el nightly
(`imageGate` de `scripts/lib/source-text.ts`: nada de blogs en vivo, cuya
`og:image` es la cabecera del blog y no la noticia; nada de avatares ni
placeholders) y nunca una imagen de red social (`cdn.bsky.app`, `pbs.twimg.com`…):
el 2026-12-21 una tarjeta genérica "BREAKING NEWS" de Reuters llenó la noticia
de Arabia Saudita.

## Lo que tomamos de claude-shorts-skills (2026-12-21)

[fahniazz/claude-shorts-skills](https://github.com/fahniazz/claude-shorts-skills)
(MIT) son skills para shorts de historias en 3D y de Minecraft, no de
noticias; tres de sus reglas sí aplican:

| Regla del repo | Aquí |
|---|---|
| Zona segura de Shorts: arriba 8 %, derecha 16 %, abajo 25 %, izquierda 4 % | Ya la cumplíamos con margen: `SAFE` en `theme.ts` es la unión más estricta de TikTok, Reels y Shorts (abajo 29 %). Sin cambio. |
| Subtítulos de 2-3 palabras, nunca a través de una pausa, nunca terminando en palabra de enlace, nunca partiendo un nombre; se quedan 0.25 s tras la última palabra | Adoptada (`captionChunks` en `timing.ts`). Antes uno de cada cinco trozos terminaba en "the/its/to" ("…Qatar its", "…Security Council the"). Ahora ≤ 3 palabras y ≤ 24 caracteres; un nombre o una fecha ("October 7") puede pasarse en vez de partirse. |
| Ritmo de 3.2-4.1 palabras por segundo (entretenimiento) | Medimos 2.2 p/s a velocidad 1.0, lento hasta para noticias (2.5-2.8). Kokoro pasa a 1.1 (`VOICE_SPEED`, `KOKORO_SPEED` lo cambia): el resumen del 12-21 pasa de 36.2 s a 30.4 s y el a fondo del 12-18 de 80.5 s a 76.3 s. |

No adoptadas: alineación con faster-whisper (otro modelo que fijar y
descargar; nuestro tiempo por palabra ya se mide por oración y el error queda
dentro de ella), el bucle de "videos de oro" por rendimiento (con 17
seguidores en Bluesky no hay señal todavía) y la mezcla de música
+3 dB / efectos −6 dB (no usamos efectos).

## Horario y cuota

El workflow corre a las **02:17 UTC**, después de que la ventana semanal del
plan Max se reinicia (lunes 02:00 UTC, visto el 2026-12-14 y el 12-21). A las
01:17 la corrida del lunes encontraba la ventana en su punto más bajo: el
2026-12-21 la sesión del guion se cortó antes de su primera petición, el
resumen salió con su texto determinista y el a fondo no se hizo. La alerta al
chat de operaciones ahora dice la causa real (sesión sin guion y la lectura de
`scripts/metrics/quota.ts`) en vez de "el juez rechazó el guion", y avisa
también cuando el resumen sale con texto determinista.

## Costo y licencias

Todo gratis: Remotion (licencia gratuita para equipos de hasta 3 personas),
d3-geo, Natural Earth (dominio público), Kokoro-82M (Apache-2.0), fuentes Inter
Tight y JetBrains Mono (OFL). ElevenLabs sigue solo en el video anterior.

Fotos: las `og:image` de los artículos se muestran con crédito y no se
versionan, igual que en el video anterior; no son nuestras para
redistribuirlas de otra forma.

## Editar

```bash
cd video && npx remotion studio src/formats/index.ts
```

Los props por defecto son `src/formats/fixtures/{brief,deepdive}.json`
(planes sin voz ni fotos, tiempos estimados). Para un plan real del resumen
sin modelo (cada noticia en su versión determinista) y sin voz:

```bash
cd video && npx tsx src/formats/cli.ts plan --format brief && npx tsx src/formats/cli.ts judge && npx tsx src/formats/cli.ts voice --silent
```

y abrir `output/formats/plan.json` como props en Studio. El a fondo necesita
un `script.json`: sin él, el juez lo rechaza.

## Pendiente

1. Corte en español cuando existan `TELEGRAM_CHANNEL_ID_ES` y la cuenta de
   Bluesky en español.
2. Instagram/Facebook (hospedar el MP4 en el release `daily-video`, como el
   workflow anterior) cuando exista `META_PAGE_ACCESS_TOKEN`.
3. Comparar retención entre el video anterior y los nuevos con
   `social-engagement.json` antes de retirar `daily-video.yml`.
