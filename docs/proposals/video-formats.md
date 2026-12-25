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
  nuevos y `daily-video.yml` (los resúmenes anteriores) no corre;
- `legacy`: vuelven los resúmenes anteriores, el diario y el de avances, y `video-formats.yml` solo renderiza y
  sube los videos como artefactos, sin publicar.

## La edición de buenas noticias (2026-12-25)

El resumen de avances se quedó en el video anterior cuando el diario cambió de
formato el 16 de diciembre, así que ninguna mejora posterior le llegó. Ahora es
una **edición del mismo resumen** (`--format progress`, `edition: 'progress'`):
comparte escenas, mapas, voz, corte en español, revisión y copia para el sitio,
y lo que mejore en uno mejora en los dos. Lo propio:

- **Selección** (`pickProgress`): temas con `tone: "progress"`, eventos de los
  últimos 14 días, nivel ≤ 2, una noticia por tema (dos solo si no se llega al
  mínimo), nada que otro video haya contado en 14 días ni el resumen de esa
  misma noche.
- **Qué es buena noticia** (`good-news.ts`): un tipo de evento que sea un logro
  y ninguna palabra de mala noticia. El turno del guion puede además marcar una
  noticia como `notGoodNews`; por eso recibe cuatro para tres lugares.
- **Lugar** (`placeOfProgress`): casi todos sus temas son mundiales. Vale el
  pueblo o territorio que nombra el texto, o el país del regulador que aprueba;
  si no hay, el globo sin marcador.
- **Tono**: verde en vez de rojo, un horizonte cálido, "Progress / Avances" y
  el cierre "That's what went right".

Con menos de dos buenas noticias nuevas no hay video. Repasando del 25 de
noviembre al 25 de diciembre eso deja unos 10 días de 31: el video anterior
salía casi diario porque repetía titulares de hace semanas y contaba malas
noticias ("BioNTech mRNA Cancer Vaccine Fails Phase 3 Trial"). El aviso de días
saltados espera diez, no tres.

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

## Lo que tomamos de cinetic (2026-12-22)

[Leonxlnx/cinetic](https://github.com/Leonxlnx/cinetic) (MIT) es un skill de
motion design para agentes: películas de lanzamiento, un kit de Remotion y
herramientas en Python para revisar el archivo exportado. No hace noticias,
pero tres de sus revisiones encontraron fallas reales en los nuestros:

| Revisión del repo | Qué encontró aquí | Cambio |
|---|---|---|
| Etiquetas de color del archivo entregado: primarios, transferencia y matriz en 1 (BT.709) y rango limitado | Salíamos como `yuvj420p` de rango completo, matriz BT.601 y sin transferencia ni primarios (el valor por defecto de Remotion 4), que cada reproductor puede leer a su manera. Convertir a BT.709 desde cuadros JPEG subía 16 puntos el verde de nuestro rojo `#FF4D52`; desde PNG queda a 1-9 puntos de cada canal | `render` usa `--color-space=bt709 --image-format=png` (en la prueba, PNG tardó ~20 % más que JPEG); `finish` escribe transferencia y primarios en el VUI sin recodificar (`h264_metadata`) y falla si el archivo no dice BT.709 de rango limitado (`delivery.ts`) |
| Ritmo: muestras cada 100 ms comparadas con las de 200 ms antes, un píxel cuenta si cambia más de 16 valores; lista los tramos más quietos (`tempo.py`) | Con nuestra propia implementación (`pace.ts`): el resumen del 12-21 estaba quieto el 82 % del tiempo, una noticia sin foto sostenía un solo encuadre ~11 s, y el gancho del a fondo del 12-18 tenía 6.7 s quietos | `finish` escribe el reporte en el resumen del paso (ayuda para editar, nunca un umbral: una lectura sostenida debe estar quieta) |
| "Cada zoom empieza en un encuadre de contexto que ambos comparten" (formato explainer) y una acción nueva cada pocos segundos | — | Una noticia sin foto, el gancho y "qué sigue" llegan al doble de ancho (el lugar entre sus vecinos) y a media voz la cámara entra a su encuadre: en el resumen con la segunda frase, donde una noticia con foto muestra la foto (`keysThrough` con `beats`, `beatTime`). Mismo plan del 12-21: 82 % → 77 % quieto, el tramo más largo 11.3 s → 7.2 s; gancho del 12-18: 6.7 s → dos tramos de ~3 s |

El encuadre ancho mostraba el borde rectangular del recorte de costas
detalladas (cortado solo para el encuadre final). Ahora el mapa desvanece el
detalle cuando la vista se sale de su recorte (`detailCover`), lo que también
quita el destello que ya tenía el zoom de apertura.

No adoptadas: su biblioteca de efectos de composición en Python/Skia (otra
pila de render), la música de Mixkit/Incompetech (ya tenemos una pista) y los
efectos de sonido (los nuestros se calculan en `sfx.ts`, abajo).
Pendiente por lo que mostró el ritmo: una noticia larga sin foto (Ucrania,
12.8 s de voz) seguía con ~7 s en un encuadre; le faltaba contenido, no cámara (resuelto
abajo, "El segundo hecho").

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
Tight y JetBrains Mono (OFL). ElevenLabs queda solo en los videos anteriores.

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

## Revisión automática antes de publicar

`cli.ts check` (reglas en `qa.ts`, medidas en `LayoutProbe.tsx`) corre después
de `finish` y antes de cualquier publicación. Mide en tres cuadros por noticia
o escena las cajas de texto que dibujó el navegador: texto cortado, encimado,
fuera de la zona que dejan libre los botones de las apps, o ilegible contra su
fondo; y en el archivo final: que dure lo que dice su plan, que no tenga
tramos en negro, el volumen, y que la voz de cada segmento se oiga y no esté
cortada. Lo que no se pudo medir cuenta como falla. Si falla, no se publica
nada, el video queda como artefacto, el chat privado de operaciones recibe el
motivo y el job queda en rojo.

La primera corrida encontró un error que ya se publicaba: en toda noticia del
resumen con cifra, la línea de la fuente caía a 1415–1437 px, debajo de los
botones de TikTok y Reels.

## El segundo hecho y los sonidos

Una noticia sin foto muestra "ALSO THIS WEEK": hasta dos hechos verificados de
los últimos 7 días del mismo tracker, de otro lugar, con fecha, medio y tier, y
su pin en el mapa (`elsewhereOf` en `context.ts`, `beats.ts`).

Los dos sonidos (el pin que cae, la cámara que se va) se calculan en `sfx.ts`
en vez de descargarse: sin licencia que cuidar ni archivo que desaparezca. Muy
bajos a propósito, y ninguno en el cierre.

## Corte en español

`localize.ts` traduce el plan que el juez ya aprobó: una sesión corta recibe
solo la lista de textos (nunca lugares, fechas, tiers ni valores) y cada
traducción se revisa: los mismos números, en cifra o en palabra, que se lea en
español y que quepa. Lo que falla se quita (una línea, una cifra, una noticia);
nunca queda inglés en su lugar. Voz de Kokoro (`ef_dora` el resumen, `em_alex`
el a fondo), textos de pantalla en `l10n.ts`, y la misma revisión automática.

Se hace solo si existe un canal en español SEPARADO (`TELEGRAM_CHANNEL_ID_ES`,
o `BLUESKY_HANDLE_ES` + `BLUESKY_PASSWORD_ES`) y va solo ahí, después de los
canales en inglés. Para verlo sin publicar, el workflow acepta
`dry_run=true spanish=true`.

## Instagram y Facebook

El workflow ya hospeda el MP4 y pasa los datos de Meta; no hace nada hasta que
existan `META_PAGE_ACCESS_TOKEN`, `META_IG_USER_ID` y `META_FB_PAGE_ID`.

## Anterior contra nuevo (2026-12-22)

Bluesky, `public/_metrics/social-engagement.json`: el resumen anterior sumó
4 interacciones en las semanas 47 a 50 (28 publicaciones) y cero clics. El
nuevo lleva seis días y también cero clics. Con 17 seguidores no hay muestra para decir cuál
retiene mejor, y ni Bluesky ni un bot de Telegram dan reproducciones o tiempo
visto. Desde ahora las métricas separan `video_daily` (anterior),
`video_brief`, `video_deepdive` y `video_progress`. La retención real solo se
podrá comparar con Instagram o TikTok.

## Auditoría del 2026-12-23

Se midieron los cuatro videos del día y se vieron cuadro por cuadro. Lo que se
corrigió, con su regla (`audit.test.ts`):

- **Portada**: el "a fondo" abría sin titular, y el primer cuadro es la portada
  que muestran las apps. Ahora está completo desde el cuadro 0 y `check` falla
  (`cover`) si no hay titular ahí.
- **Línea de tiempo**: cada hito entra cuando la voz lo nombra (`saidTimes`),
  no a intervalos iguales, y la fecha escrita es siempre la suya. El juez quita
  los hitos que la voz no nombra si quedan dos o más.
- **Cifras fijas**: nada cuenta desde cero. Un cuadro pausado decía 11,724
  muertes donde eran 17,994.
- **Fecha del dato**: `lastUpdated` es el día en que alguien lo verificó. La
  fecha en pantalla sale del texto de la fuente (`dataDate`: "through Oct
  2026" → "as of OCT 2026"); si no la dice, se lee "checked DEC 21".
- **Subtítulos en el resumen** y en la apertura del "a fondo". El resumen en
  inglés pasó de 81 % a 51 % de imagen quieta.
- **Noticia sin foto**: "Earlier on this topic", hasta dos hechos anteriores
  del tema con fecha, fuente y tier (`earlierOf`: verificados, tier ≤ 2, de
  los últimos 45 días). Cada renglón espera a que el anterior se haya podido
  leer (`cardTiming`, tres palabras por segundo).
- **Punta de flecha** en los arcos de ataque, y un aviso (`reading-time`, no
  bloquea) cuando un texto dura menos de lo que toma leerlo.

### Flechas de ataque (24 dic 2026)

Los cuatro arcos de ataque que publicó el resumen salían al revés: la flecha
partía siempre del lugar de la noticia, que es donde cae el golpe ("Pakistani
airstrikes kill 12 in eastern Afghanistan" iba de Afganistán a Pakistán).
Ahora `strike.ts` decide quién ataca por las palabras del evento ("Pakistani
airstrikes", "blamed Saudi Arabia", "struck by Russian drones"): la flecha sale
del atacante, llega a donde pasó, y sin esas palabras no se dibuja. Vale también
para el "a fondo". Los puntos del mapa y sus nombres se apagan antes de tocar el
titular, la línea de contexto, la tarjeta o los subtítulos (`pinFade`).

## Pendiente

1. Retirar el job anterior de `daily-video.yml` (decisión del dueño).
2. Los secretos de Meta y de los canales en español (los crea el dueño).

## En el sitio (24 dic 2026)

Los videos se ven también en `/videos/` y `/es/videos/`, en la edición del
mismo día y en la página de cada tema que cuentan. Después de publicar, el
flujo hace una copia de 720p (unos 2 MB), su portada y un registro con las
noticias y lo que dice la voz (`cli.ts site`), y los deja como artefactos que
caducan solos: 7 días el resumen, 14 el análisis. El despliegue los recoge
antes de construir el sitio. Así no crece el repositorio y el límite de 1 GB
de Pages queda lejos (como mucho 150 MB de video).
