# Video: dos formatos nuevos (prototipo, 2026-12-15)

Estado: **propuesta con prototipo funcionando**. Nada de esto cambia el video
diario actual: los prototipos tienen su propio punto de entrada
(`video/src/proto/index.ts`) y `daily-video.yml` no los toca.

Contexto: `docs/research/reports/Mejoras del video diario.md` (diagnóstico del
video actual y estado del arte 2025–2026). El dueño pidió, tras ver los videos
actuales, "libertad creativa" y dos tipos de video: **varias noticias** y
**una sola noticia animando la situación y explicándola a fondo**.

## Formato A: resumen diario (~30 s)

Prototipo: composición `ProtoBrief`, historia `video/src/proto/stories/brief-2026-12-15.json`.

| Regla | Por qué |
|---|---|
| Las noticias salen de los **eventos de las últimas 36 h** (tier ≤ 2, no `unverified`), no de `meta.heroHeadline` | El video del 15-dic presentó como "de hoy" dos titulares de octubre (Ruanda, 29-oct; México, 19–21-oct): `heroHeadline` no se actualiza a diario |
| El cuadro 0 ya es la primera noticia: titular, mapa y pin | Las plataformas deciden en los primeros 3 s; el actual abría en negro |
| Cada historia tiene su mapa: el globo vuela de un lugar a otro y acerca hasta el país | El mapa es el dato que Watchboard sí tiene (`map-points`, `map-lines`) y no es imagen generada |
| Foto **solo si es del evento**; si no, mapa | La foto de la noticia del Bekaa en su fuente era de Gaza (archivo `PalestinianIsraelConflictGaza`): el prototipo la descarta |
| KPI solo si se relaciona con la historia, con fuente y fecha | Corea del Norte: "~50 ojivas, SIPRI 2025"; Colombia: ninguno antes que uno ajeno |
| Fuente y tier siempre en pantalla; "Basado en medios estatales" cuando aplica | Es la promesa de la marca |
| Sin subtítulos corridos: el texto en pantalla (titular + una línea de contexto) **es** lo que se narra | El actual duplicaba titular y subtítulo |
| Barra de progreso por historia, "1/3 · DEC 14" | Le dice al espectador cuánto falta |

## Formato B: una noticia a fondo (60–90 s)

Prototipo: composición `ProtoDeepDive`, historia `video/src/proto/stories/lebanon-disarm.json`
(el plan de EE. UU. para desarmar a Hezbolá, 87 s).

Capítulos fijos, cada uno un tipo de escena con datos del tracker:

1. **Gancho**: titular grande sobre el país resaltado y la promesa "lo que sabemos / lo que no".
2. **Dónde**: el globo se aleja para mostrar Líbano, Israel e Irán con arcos, y vuelve a acercarse.
3. **Cómo llegamos**: los `map-points` del tracker aparecen por fecha mientras corre un reloj
   (2-mar → 28-oct) y la línea de tiempo marca los hitos que la voz menciona.
4. **El costo**: tres cifras con fuente, tier y fecha de vigencia.
5. **Qué dice el documento**: tarjeta tipo memo; cada punto entra cuando se narra.
6. **¿Quién lo dice?**: la cadena de fuentes (funcionario anónimo → Al Jazeera → Middle East Eye, tier 2)
   y lo que **no** existe todavía (texto, comunicado de EE. UU., reacciones). Ninguna otra cuenta de
   noticias en video hace esto; es el diferenciador de Watchboard.
7. **La presión**: mapa con protestas en Beirut, el ataque al Bekaa y la sede de UNIFIL, con cuenta regresiva
   ("16 días").
8. **Qué vigilar** + fuentes con tier + etiqueta de IA.

Subtítulos palabra por palabra en este formato, porque la narración dice más que el texto en pantalla.

## Cómo está hecho (todo gratis)

- **Mapas vectoriales** con `d3-geo` (proyección ortográfica: el mismo globo sirve de vista mundial y,
  con más escala, de mapa localizador) y costas de **Natural Earth 1:10m** (dominio público) recortadas por
  región en `video/src/proto/geo/`. Sin WebGL ni teselas: corre en CPU.
- **Tipografía** Inter Tight + JetBrains Mono con `@remotion/google-fonts` (el video actual no cargaba sus fuentes).
- **Voz de prueba**: Kokoro-82M (Apache-2.0) en CPU, voces `af_heart` (a fondo) y `am_michael` (resumen).
  En producción puede seguir ElevenLabs; los tiempos por palabra salen de `/with-timestamps`.
- **Render en este contenedor (4 CPU)**: resumen de 31 s en 1 min 26 s; a fondo de 87 s en 4 min 14 s.
- Salida normalizada a −14 LUFS, `+faststart`.

## Cómo verlo

```bash
cd video && npx remotion studio src/proto/index.ts
```

Las fotos (`video/public/proto/media/`) no se versionan; sin ellas las tarjetas de foto salen vacías.

## Lo que falta para producción

1. **Guion automático**: un paso de `claude-code-action` (Max, sin costo por token) que escriba el JSON de
   escenas con esquema Zod (tipos de escena fijos) a partir del tracker; un juez por reglas, como
   `scripts/lib/social-judge.ts`, que rechace cualquier cifra o fecha que no esté en los datos, y la escena
   "¿Quién lo dice?" obligatoria cuando hay una sola fuente o fuentes anónimas.
2. **Selección**: resumen = 3 eventos de las últimas 36 h por actividad y tier; a fondo = 2–3 por semana,
   el tracker con más actividad y una historia con contexto suficiente (timeline + mapa).
3. **Etiquetas sin colisiones** y encuadre automático del mapa a partir de los puntos (hoy son a mano).
4. **Compuerta de QA** (informe, oleada 2.2) antes de publicar.
5. **Distribución**: el resumen a Telegram y Bluesky; el a fondo además a YouTube Shorts / Reels cuando se
   abran, que dan retención y permiten comparar formatos con datos.
6. Versión en español con texto en pantalla en español, solo para los canales en español.
