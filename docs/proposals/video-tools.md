# Propuesta: herramientas de video con IA y mejoras al video diario

**Fecha:** 2026-12-09 · **Ítem:** nota del dueño en V1 ("también han habido muchas herramientas recientes para hacer videos con Claude, sería bueno ver qué hay y siempre mejorar"). Decisión V1: **alternar una semana el brief de 23 s y otra el hook de 18 s**.

> **Estado al 24-dic-2026:** el resumen de diapositivas y su alternancia de cortes, de los que habla esta propuesta, se retiraron. Los formatos que publican ahora están en `docs/proposals/video-formats.md`. Los subtítulos quemados siguen en el resumen de avances.

## Recomendación

**Seguir con Remotion.** Ninguna herramienta nueva justifica migrar: Remotion ya renderiza las tres composiciones, tiene Agent Skills oficiales para Claude Code y su licencia es gratuita para un proyecto individual. Lo que más vale ahora, en este orden:

1. **Subtítulos quemados en el video**, sincronizados con los tiempos que ElevenLabs ya puede devolver, sin Whisper. Casi todos los videos cortos se ven sin sonido, y hoy la voz solo llega a quien activa el audio.
2. **Medir la alternancia brief/hook** con un plan fijado de antemano (abajo). Sin él, la alternancia no decide nada.
3. **Un corte en español de verdad**: hoy el audio en español va sobre diapositivas en inglés.
4. **Instalar las Agent Skills de Remotion** en `video/`, para que cualquier sesión de Claude Code que edite el video siga las prácticas de Remotion.
5. **Revisión visual automática**: fotogramas fijos de cada render en el resumen del job.

El formato horizontal y HyperFrames quedan para después (razones abajo).

## Qué hay hoy

Resumen de CLAUDE.md, "Daily intelligence brief video":

- Remotion 4: `WatchboardDaily` (brief, ~23 s), `WatchboardDaily-Hook` (~18 s), `WatchboardProgress`, `WatchboardDaily-Short`, en vertical 1080×1920. `VIDEO_CUT` (variable del repo) elige el corte del brief (`video/src/select-cut.ts`, #243).
- La narración de ElevenLabs (`scripts/narrate-elevenlabs.ts`) se escribe **después** del render, ajustada a la duración que mide ffprobe, y se mezcla con ffmpeg y `adelay`. Hay pista en inglés y, cuando hay titulares vigentes en español, en español.
- Se publica en Telegram y Bluesky (decisión V2). Los adaptadores de Meta están escritos pero apagados, y YouTube Shorts es un stub.
- `video/state/daily-log.json` guarda los ítems, el tamaño y el modo de cada día, **pero no qué corte salió**.
- No hay subtítulos.

## Herramientas revisadas

| Herramienta | Qué es | Estado (dic-2026) | Para Watchboard |
| --- | --- | --- | --- |
| **Remotion Agent Skills** | Skills oficiales de buenas prácticas para agentes; `npx remotion skills add` o el plugin de Claude Code | 13 skills. Sustituyen al servidor MCP de Remotion, cuyo servicio alojado se apagó (las fuentes dan fechas distintas) | **Adoptar** (esfuerzo S): mejora cada sesión que toca `video/` |
| **`@remotion/captions`** (`createTikTokStyleCaptions`) + `@remotion/install-whisper-cpp` | Agrupa tokens con tiempo en "páginas" de subtítulos; Whisper transcribe en local | Estable. La plantilla oficial TikTok es el ejemplo de referencia | **Adoptar solo `@remotion/captions`**: los tiempos pueden venir de ElevenLabs y Whisper sobra |
| **ElevenLabs `/with-timestamps`** | La misma síntesis de voz, con el tiempo de cada carácter (`alignment.characters`, `character_start_times_seconds`) | Documentado; existe también en streaming | **Adoptar**: subtítulos exactos sin transcribir. Cambia el endpoint, no el costo por carácter (verificar en la factura) |
| **HyperFrames** (HeyGen) | HTML/CSS/JS → MP4 determinista con navegador sin cabeza; Apache 2.0; skills para agentes | Activo, con plugin para Claude | **No migrar**: haría lo mismo que Remotion con otra pila. Solo valdría si quisiéramos renderizar componentes del sitio tal cual |
| Motion Canvas / Revideo | Animación por código en TypeScript; Revideo es un fork con audio y render | No encontré actividad de 2026 que lo confirme | No |
| Remotion Lambda / Cloud Run | Render distribuido | Estable | No hace falta: un render dura minutos en el runner |
| Editores con IA (CapCut, Descript, etc.) | Edición manual asistida | — | Fuera de alcance: el video es automático y diario |

## Mejoras priorizadas

| # | Mejora | Valor | Esfuerzo | Notas |
| --- | --- | --- | --- | --- |
| 1 | **Subtítulos quemados** con tiempos de ElevenLabs | Alto | M (1–2 días) | Ver "Cómo hacer los subtítulos" |
| 2 | **Plan de medición** de la alternancia | Alto, porque sin él V1 no se resuelve | S (medio día) + 8 semanas de calendario | Ver abajo |
| 3 | **Corte en español** (texto en pantalla y voz) | Medio-alto (L1) | M | Composición con la prop `locale`; solo trackers con titular `data-es` vigente; si hay menos de 2, no hay corte en español ese día (como ya hace la narración) |
| 4 | **Agent Skills de Remotion** en `video/` | Medio | S | Herramienta de desarrollo; no toca CI |
| 5 | **Fotogramas fijos** de control (`renderStill` en 1 s, 5 s y el último) en el resumen del job | Medio: detecta un globo en negro o un titular cortado | S | Aplica "verificar el artefacto, no el exit code" |
| 6 | Variante horizontal 16:9 | Bajo hoy | M | Sirve para YouTube y embeds. Con V2 en "solo Telegram y Bluesky" no tiene dónde publicarse |
| 7 | Portada elegida (fotograma 0 con el titular) | Bajo-medio | S | El hook ya resuelve casi todo |

### Cómo hacer los subtítulos (mejora 1)

El problema de diseño es el orden. Hoy la narración se escribe después del render porque su presupuesto de caracteres depende de la duración medida. Los subtítulos tienen que renderizarse **dentro** de Remotion, así que el orden se invierte:

1. Calcular la duración **antes** de renderizar: `selectComposition()` de `@remotion/renderer` devuelve `durationInFrames` y `fps` sin renderizar nada. Es el mismo número que hoy da ffprobe, porque la duración de la composición es determinista. `budgetForSeconds()` y `narrationDelaySeconds()` no cambian.
2. Narrar con `POST /v1/text-to-speech/{voice}/with-timestamps`: guardar el MP3 y `alignment` en `narration-en.json`.
3. Pasar de caracteres a palabras (cortar por espacios; el inicio de cada palabra es el tiempo de su primer carácter), sumar el retraso de entrada y llamar a `createTikTokStyleCaptions({ combineTokensWithinMilliseconds: 1200 })`.
4. Renderizar con `captions` como prop. Un componente `<Captions>` dibuja la página activa en el tercio inferior, por encima de la zona que tapa la interfaz de Telegram y Bluesky.
5. La mezcla de ffmpeg queda igual. Prueba nueva: el último subtítulo termina antes que el video, y ninguna palabra empieza antes del retraso de entrada.

Riesgo: si ElevenLabs falla, el video sale sin voz ni subtítulos, como hoy sale sin voz. No debe salir con subtítulos de una narración que no existe.

**Implementado (2026-12-14)** por otra ruta: en vez de invertir el orden con `selectComposition`, los subtítulos se queman en una segunda pasada de ffmpeg (libass) después de la mezcla, con los tiempos de `/with-timestamps` (`video/src/captions.ts`, `video/src/build-captions.ts`, `video/burn-captions.sh`). El render sigue primero y el presupuesto del guion no cambia; cada idioma se quema con su propia alineación. Ver CLAUDE.md, "Burned-in captions".

### Plan de medición de la alternancia (mejora 2)

- **Asignación:** en semanas ISO pares, brief; en impares, hook. Es una regla en `selectCut()` (por ejemplo, `VIDEO_CUT=alternate`) y no un cambio manual de la variable. Así cada brazo cae en todos los días de la semana.
- **Registro:** agregar `cut` a cada entrada de `video/state/daily-log.json` y `utm_content=brief|hook` al enlace del post.
- **Métricas, leídas a las 48 h de cada post** (un script en `metrics-daily.yml` escribe `public/_metrics/video-ab.json`):
  - Telegram: vistas del post. La Bot API no las da; la vista previa pública `t.me/s/<canal>` sí las muestra por post.
  - Bluesky: likes + reposts + respuestas + citas (`app.bsky.feed.getPosts`, API pública).
  - Clics: visitas con `utm_content` en PostHog. Requiere `POSTHOG_PERSONAL_API_KEY`, que hoy falta; sin ella esta métrica queda en null, no en 0.
- **Duración:** 8 semanas (4 por brazo, unos 28 posts cada uno). Con el público actual (16 seguidores en Bluesky) el resultado será **orientativo**, no significativo. Por eso la regla se fija ahora:
  - Se queda el **hook**, salvo que la mediana de vistas en Telegram del brief sea al menos 20 % mayor en al menos 3 de los 4 pares de semanas consecutivas.
  - Bluesky y los clics solo desempatan.
- **Factores que distorsionan:** los días de noticia grande. Se reportan aparte las semanas con un tracker con actividad ≥ 80 (`computeActivity`). También el crecimiento de seguidores, que se controla comparando semanas contiguas.
- **Quién decide:** tú, con la tabla en `/metrics/`. El script solo mide.

## Costo

- Remotion: gratis para personas y empresas de hasta 3 empleados (revisar la licencia si cambia la estructura del proyecto).
- ElevenLabs: mismo consumo por carácter. `/with-timestamps` no agrega caracteres (verificar en la primera factura).
- Todo lo demás corre en el runner de GitHub sin costo adicional. No gasta cuota de Claude.

## Riesgos

- Subtítulos mal sincronizados se notan más que no tener subtítulos: la prueba de alineación es obligatoria y hay que revisar a mano la primera semana.
- Un corte más en español es un render más por día: unos minutos de runner.
- Con tan poca audiencia, la medición puede no separar los dos cortes. La regla fijada de antemano evita decidir por ruido.

## Qué tienes que hacer tú

1. Aprobar el orden propuesto (o reordenarlo).
2. Cuando exista la regla de alternancia, poner `VIDEO_CUT=alternate`.
3. Opcional: crear `POSTHOG_PERSONAL_API_KEY` para medir clics.
4. Revisar a mano los primeros 7 videos con subtítulos.

`daily-video.yml` y los scripts sociales los tiene otro PR en curso (d-pipe). Estas mejoras se implementan después, en PRs separados.

## Fuentes (consultadas el 2026-12-09)

- Remotion Agent Skills: <https://www.remotion.dev/docs/ai/skills> · <https://remotion.dev/skills>
- Remotion, subtítulos: <https://remotion.dev/docs/captions/create-tiktok-style-captions> · transcripción: <https://www.remotion.dev/docs/captions/transcribing> · plantilla TikTok: <https://github.com/remotion-dev/template-tiktok>
- Licencia de Remotion: <https://www.remotion.dev/license>
- ElevenLabs, voz con tiempos: <https://elevenlabs.io/docs/api-reference/text-to-speech-with-timestamps> · streaming: <https://elevenlabs.io/docs/api-reference/text-to-speech/stream-with-timestamps>
- HyperFrames: <https://github.com/heygen-com/hyperframes> · <https://developers.heygen.com/hyperframes-overview>
- Motion Canvas: <https://motioncanvas.io/> · Revideo: <https://github.com/redotvideo/revideo>
- Video sin sonido y subtítulos (cifras de la industria, orientativas): <https://digiday.com/media/75-percent-of-people-watch-mobile-videos-on-mute> · <https://assets.equativ.com/research/Equativ_Creative-Enhancements-Research_Guide.pdf>
