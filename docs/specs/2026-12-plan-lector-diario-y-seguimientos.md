# Plan de ejecución: lector diario y seguimientos

**Fecha:** 2026-12-22 · **Estado:** autorizado y entregado completo el 2026-12-22; faltan las mediciones con fecha (sección 7) · **Origen:** [auditoría del 21 de diciembre](https://claude.ai/artifact/3WMquGgUaZGtvkLAeVABuK), más los pendientes de rondas anteriores, los issues abiertos y la retro de la semana 51.

Objetivo: que una persona pueda abrir Watchboard cada día, entender en pocos minutos qué cambió y por qué importa, comprobar de dónde sale cada dato y tener una razón para volver mañana.

Son **32 entregas**, cada una un PR: 2 urgentes, 24 de las siete fases y 6 de seguimiento técnico. La auditoría estimaba entre 16 y 22 para las fases. Suben a 24 porque la medición y el menú común ahora son entregas propias.

## 1. Orden de trabajo

| Orden | Entrega | Depende de | Estado |
|---|---|---|---|
| 1 | U1 · Un archivo roto no detiene la noche | — | ☑ |
| 2 | U2 · Recuperar la noche del 21 | — | ☑ #765 |
| 3 | 0.1 · Cifra de la ONU y comparador de muertes | — | ☑ |
| 4 | 0.2 · Citas, curvas y posturas: solo con respaldo | — | ☑ |
| 5 | 0.3 · Fechas visibles y textos internos | 0.2 | ☑ |
| 6 | 1.1 · Medir lo que hace el lector | — | ☑ |
| 7 | T1 · Cola de noticias, triage e incidentes | U1 | ☑ |
| 8 | 1.2 · Selección diaria de cinco historias | 1.1 | ☑ |
| 9 | 1.3 · Páginas `/today/` y `/es/hoy/` | 1.2 | ☑ |
| 10 | 1.4 · Menú común | 1.3 | ☑ |
| 11 | 1.5 · Portada con la edición primero | 1.3, 1.4 | ☑ |
| 12 | 0.4 · Llenar fuentes y poner al día secciones | 0.2 | ☑ |
| 13 | 3.1 · Página de evento | 1.2, 1.4 | ☑ |
| 14 | 2.1 · Página de tema: resumen y orden | 1.4 | ☑ |
| 15 | 2.2 · Desde tu última visita | 2.1 | ☑ |
| 16 | 4.1 · Seguir desde cualquier página | 1.4 | ☑ |
| 17 | 4.2 · Próximas fechas | 1.3 | ☑ |
| 18 | 4.3 · Un aviso al día y newsletter visible | 1.3, 4.1 | ☑ |
| 19 | 2.3 · Capítulos con mapa | 2.1 | ☑ |
| 20 | 2.4 · Cuatro marcos de página | 2.1 | ☑ |
| 21 | 3.2 · Páginas de evento en español | 3.1 | ☑ |
| 22 | 5.1 · Siglas y quién es quién | 3.1 | ☑ |
| 23 | 5.2 · Hilos: una historia contada una vez | 2.3, T3 | ☑ |
| 24 | 6.1 · Texto legible y movimiento con sentido | 2.1, 3.1 | ☑ |
| 25 | 6.2 · Velocidad | 2.1, 1.5 | ☑ |
| 26 | 6.3 · Español completo | 2.4 | ☑ |
| 27 | 6.4 · Retirar lo que sobra | 1.5, 2.1 | ☑ |
| 28 | T5 · Limpieza | — | ☑ |
| 29–32 | T2, T3, T4 y T6 (sección 5) | se intercalan; T3 va antes de 5.2 | ☑ |

Todo lo que toca los prompts de `update-data.yml` (U1, 0.2, 0.3, 0.4, 3.1, 4.2) va en serie: en paralelo choca.

## 2. Urgente

### U1 · Un archivo roto no detiene la noche

**Qué pasó.** El nightly del 21 de diciembre (run 50818801661, issue #761) no publicó nada. Al `meta.json` de `nato-us-tensions` le faltaba la comilla que cierra `heroSubtitle`. El paso "Validate JSON syntax" es todo o nada, así que se quedaron fuera los datos de los 53 trackers. El resumen del watchdog señala un evento de Haití; ese era un aviso del linter, no la causa. El escaneo de noticias falló por el mismo tipo de error dos veces en tres días: `us-cyclosporiasis-outbreak` el 20 y `lebanon-war-2026` el 22.

**Cambio.**
- `scripts/ci/check-json.ts` (nuevo): valida por tracker. Si un archivo no se puede leer, devuelve **ese tracker** a HEAD, publica el resto y guarda el nombre y la posición del error.
- El job de cada tracker en `update-data.yml` valida sus propios archivos antes de subirlos, y un segundo intento corto del agente repara solo el archivo roto.
- `hourly-scan.yml`, paso "Validate modified JSON": mismo script y mismo reintento.
- Si se apartó algún tracker, la corrida avisa al chat privado de operaciones y nombra la causa real. `self-heal` deja de tomar el primer `::error` que aparece.

**Cómo quedó.** El script se llama `scripts/ci/hold-broken-trackers.ts` y trabaja en `finalize` y en cada job. En vez de un segundo intento del agente, que gasta cuota, `scripts/lib/json-repair.ts` corrige los descuidos que tienen una sola lectura (la comilla de aquella noche es uno). Lo que no se puede reparar se aparta con su tracker, y los errores de esquema pasan antes por el agente de arreglo que ya existía.

**Pruebas.** Fixture con el `meta.json` real del 21 de diciembre: se publican 52 trackers y se aparta 1. Prueba de que ningún paso posterior ve el archivo roto.
**Meta.** Cero noches perdidas por un solo archivo.

### U2 · Recuperar la noche del 21

La noche retenida trae **45 eventos nuevos en 28 trackers, 36 cambios de KPI y 19 titulares**. Ninguno de los 45 ids está hoy en `main`. Los artefactos de GitHub vencen el **22 de diciembre a las 14:32 UTC**. Ya hay una copia, pero en el disco temporal de esta sesión.

**Cómo quedó.** 44 eventos en 27 trackers: el que falta era el mismo ataque de Sistán que iran-conflict ya tenía, y sus fuentes se sumaron a ese evento.

**Cambio.** Fusión por id sobre `main` actual (28 trackers cambiaron después, así que copiar encima borraría datos), reparación de la comilla y las mismas compuertas del nightly: verificación, duplicados, Zod y build.
**Si no se hace.** `main` sigue marcando esos trackers como no visitados, así que las próximas noches deberían volver a buscarlos. Se perdería trabajo y algún evento, no la serie.

## 3. Las siete fases

### Fase 0 · Confianza

**0.1 · Cifra de la ONU y comparador de muertes.**
- En `trackers/ukraine-war/data/casualties.json`, la fila `civilian-killed-un` da como muertos "58,930+", que es la suma de muertos y heridos. La ONU cuenta casi 18,000 muertos ([UN News, 17 nov](https://news.un.org/en/story/2026/11/1168828)). Se corrige con su fuente y su fecha, y se anota en `src/data/corrections.json`.
- `scripts/check-kpi-contradictions.ts` compara también las muertes entre `casualties.json`, los KPI, el titular y los eventos del mismo tracker. Una fila nueva que contradiga a otra más reciente no se publica: se aparta y se avisa.
- Pruebas: el caso de Ucrania debe fallar con el dato viejo y pasar con el nuevo.

**0.2 · Citas, curvas y posturas: solo con respaldo.**
- Hoy hay 3,177 citas textuales y ninguna guarda fuente; el esquema ni siquiera tiene dónde ponerla. De 1,172 curvas de economía, 193 no contienen la cifra que muestra su propia tarjeta.
- Esquema (`src/lib/schemas.ts`): `PolItem.quote` pasa a opcional y gana `quoteSource {name, url, date, tier}`; `EconItem` gana `series [{date, value}]`; `Claim` gana `sources[]`.
- Sitio: una cita aparece solo con `quoteSource`, y una curva solo con `series`. Las posturas enfrentadas (2,803) se conservan con la etiqueta "sin fuente enlazada" hasta tenerla. Afecta a `PoliticalGrid`, `EconGrid`, `ClaimsMatrix` y `MobileIntelTab`, y al payload `/api/data`.
- **Efecto visible:** la sección política queda con nombre, cargo y nota de cargo, y las tarjetas de economía sin curva, hasta que 0.4 las llene. No se borra ningún dato del repo.
- Los prompts de nightly, seed, init y act piden los campos nuevos, y el validador rechaza una cita nueva sin fuente.
- **Cómo quedó.** Una fuente que nadie abrió no es respaldo, así que `scripts/settle-evidence.ts` abre la página de cada cita, curva o postura nueva y solo la acepta si la página la dice (eso estaba previsto para 0.4). La curva también necesita su fuente (`seriesSource`). Lo que falla vuelve a como estaba; no detiene la noche.
- Meta: 100 % de las citas visibles con fuente.

**0.3 · Fechas visibles y textos internos.**
- Fecha en cada fila de víctimas y de economía. En los temas activos, 605 de 632 filas de víctimas y 719 de 753 de economía tienen más de 90 días y hoy no se dice.
- 83 de 552 digests llevan lenguaje del proceso ("no se pudo abrir la fuente"): se extiende `scripts/lib/internal-text.ts` a los digests y se corrigen los existentes.
- 28 de 45 temas históricos dicen "puede estar desactualizado", algo que no aplica a un hecho cerrado. 21 trackers no declaran procedencia. El conteo público de temas omite los 11 archivados.
- **Cómo quedó.** Medidos de nuevo, 307 de los 1,111 digests de un mes hablaban de la corrida ("se actualizó el titular"). El sitio deja fuera esas frases al leer los archivos, así que las traducciones hechas siguen valiendo; la noche las quita de los digests nuevos y el prompt pide solo la noticia. La tabla de víctimas pasa de ocho columnas a cinco, con la nota debajo: ocho no cabían.

**0.4 · Llenar fuentes y poner al día secciones.**
- Una pasada rotativa, como la de KPI: cada noche unos pocos trackers rellenan `quoteSource`, `series` y `sources`. La cita se acepta solo si sus palabras aparecen en la página enlazada (`scripts/lib/source-text.ts`).
- Prioridad: los 38 titulares atrasados y los 10 cargos políticos señalados en la retro, luego los temas con más lectura.
- Usa cuota sobrante, con la misma compuerta de `quota.ts`.
- **Cómo quedó.** `sections-refresh.yml` corre a diario a las 04:37 UTC y solo si sobra cuota. Una sesión sin web pone al día hasta ocho textos de apertura: el titular es el título de un evento del tema, y del resumen (tres frases como máximo) se rechaza cualquier cifra, nombre o fecha que no estuviera en los datos. Otras tres buscan la página de citas, preguntas en disputa y curvas de los temas más leídos. Las sesiones proponen y un script decide: abre cada página, y sin las palabras o los valores no hay fila. Los cargos políticos no necesitaron pasada: la página ya dice, con fuente, quién dejó el cargo. Las citas y curvas aparecerán poco a poco, unas 30 filas intentadas al día.

### Fase 1 · Hoy

**1.1 · Medir lo que hace el lector.**
- En 30 días, 410 sesiones entraron por una página de tema y `tracker_viewed` solo se registró 36 veces. PostHog carga cuando la página queda libre y el evento se dispara antes, así que se pierde en silencio. `trackEvent()` en `src/lib/analytics.ts` tiene el mismo defecto.
- Cola en memoria hasta que PostHog exista, como ya hace `csp-report.ts`. Eventos nuevos: edición abierta y terminada, seguir, copiar cita, capítulo avanzado, clic en fuente, suscripción.
- Respeta Do Not Track y no identifica a nadie. Va antes de lo demás para tener una línea base de comparación.
- **Cómo quedó.** Un evento espera hasta 60 segundos a PostHog y conserva la página y la hora en que ocurrió. Nuevos: evento abierto, clic en fuente (solo el medio), seguir un tema, enlace copiado, boletín y avisos. Los de la edición, la cita y los capítulos se añaden con sus páginas (1.3, 3.2 y 2.3).

**1.2 · Selección diaria de cinco historias.**
- `src/lib/edition.ts` (puro) elige y `edition.yml` (nuevo, 11:43 UTC, 5:43 en Ciudad de México) escribe `public/_edition/AAAA-MM-DD.json`. Es el único que escribe ahí, y no depende del nightly.
- Reglas: eventos de las últimas 48 horas, no incluidos en las 7 ediciones previas. Puntúan los medios independientes (`ontology/coverage/`), el tier de la fuente, los temas que toca y la cercanía con México y América Latina. Máximo dos de conflicto y uno por tema; al menos una historia que no sea de conflicto. Si solo hay tres que cumplan, salen tres y se dice.
- Texto: título y dos frases tomadas del evento. Una sesión corta escribe "por qué importa" en inglés y español y traduce lo que falte; las reglas de `social-judge.ts` rechazan cualquier cifra que no esté en los datos. Si la sesión falla, la edición sale sin esa línea.
- Pruebas: 14 días reales repetidos, con la mezcla y la ausencia de repetidos comprobadas.
- **Cómo quedó.** Además pide dos medios distintos y no más de dos historias por país, y reserva un lugar para México o América Latina cuando hay algo que lo merezca. El filtro también rechaza nombres, conteos con letra y "el primero" o "el peor" que nadie dijo. La sesión elige hasta tres fechas próximas entre las que los eventos mencionan.

**1.3 · Páginas `/today/` y `/es/hoy/`.**
- Una página que se lee de arriba abajo y **termina**: cinco historias, qué viene, y "eso es todo por hoy" con la edición de ayer a un toque. Archivo por fecha, tarjeta para compartir y RSS.
- El briefing largo queda como archivo. Hoy ocupa 130 MB y 1,871 páginas, y solo 334 días cumplen la regla para buscadores: se corrige el texto "across32 trackers" y se aligera.
- **Cómo quedó.** En inglés el titular abre la página del evento; en español abre el tema, porque las páginas de evento aún no existen en español (3.2). Si la edición no es de hoy, la página lo dice y da la hora de la siguiente en el reloj del lector. Del briefing queda la primera frase de cada evento. Y cada página del sitio llevaba 24 KB con la lista de temas para los avisos: ahora se pide al abrir ese panel.

**1.4 · Menú común.** `SiteHeader.astro` en todas las páginas: Hoy, Temas, Mapa, Buscar, idioma. Estaba en la fase 6; se adelanta porque sin él nadie llega a Hoy.
- **Cómo quedó.** El menú lo pone `BaseLayout`, así que una página nueva lo trae sin pedirlo; solo la portada y el globo 3D, que llenan la pantalla, van sin él. Temas no existía fuera del globo: ahora es una página (`/topics/`, `/es/temas/`) con los 139 temas por campo, su titular de hoy y un filtro por nombre. Mapa lleva a la portada, donde está el globo. En los tableros el logo y los idiomas salían dos veces: la barra del tema queda en una línea, con su estado y sus secciones. Metodología, correcciones, cobertura, boletín, inserción, búsqueda y conexiones ya dicen a los buscadores que tienen versión en español.

**1.5 · Portada con la edición primero.** La edición va en el HTML, encima del globo, y también es lo primero en el teléfono. El globo se queda, debajo. El recorrido guiado deja de abrirse solo.
- **Cómo quedó.** Las cuatro portadas son un solo componente: la historia principal con su foto, las demás en breve, el enlace a la edición completa y, debajo, el mapa. Sin edición del día muestra lo último de los temas más activos. El mapa carga cuando el lector se acerca, no se mueve ni avanza mientras no se ve, y la rueda del ratón solo lo acerca después de pulsarlo. Un enlace compartido del mapa sigue abriendo en el mapa. El recorrido se abre desde el botón «?» o el de repetir.
- Meta de la fase: visitas de una sola página en portada, de 62 a 50 % (30 días).

### Fase 2 · Página de tema

**2.1 · Resumen y orden.** `heroSubtitle` existe en los 139 temas y en escritorio no se muestra: pasa a ser el resumen inicial, legible. Se quitan tres de los cuatro titulares repetidos. Orden: qué pasa, qué cambió, mapa, cifras, detalle. Las secciones largas van plegadas y las tablas caben en el teléfono. Meta: visitas de una sola página por debajo de 60 % (74 % en los últimos 7 días, 84 % en 30).
- **Cómo quedó.** Es la misma página en la computadora y en el teléfono; antes el teléfono tenía otra, de cuatro pestañas, que no mostraba nada hasta bajar todos los datos. Abre con el nombre, el titular una sola vez y el resumen completo; sigue lo que cambió, con fecha y medio; después el mapa y las cifras, cada una con su fuente a un clic; al final el detalle, con las primeras filas a la vista y el resto plegado. Guerra en Ucrania en el teléfono pasó de 22,628 a 11,372 píxeles de alto y ya no se desborda a los lados. En el mapa un dedo recorre la página y dos lo mueven; a pantalla completa basta uno. La cronología se maneja con el teclado. Los enlaces viejos a una sección siguen llegando. Falta traducir el texto de las cifras ("+2,822 since Jan 2026"): va en 6.3.

**2.2 · Desde tu última visita.** Solo en el navegador (`src/lib/last-visit.ts`): guarda los ids vistos por tema, no la hora, porque un evento de ayer puede entrar hoy. Primera visita: no aparece nada.

**Cómo quedó.** Junto a "Qué cambió" dice "3 nuevas para ti desde 19 dic" y cada una lleva "Nueva" antes del título; el titular cuenta si es un evento que no habías visto. Volver antes de 30 minutos es la misma visita, así que las marcas no se borran al recargar. El aviso de privacidad ya dice qué se guarda.

**2.3 · Capítulos con mapa.** 122 temas ya tienen tres o más eras. Cada era es un capítulo, y al avanzar el mapa cambia su ventana de tiempo con el modelo existente (`time-window.ts`, `story-replay.ts`). Se puede usar con teclado y sin animación.

- **Cómo quedó.** Un capítulo a la vez: su nombre, sus fechas, un mapa de lo que pasó ahí y sus eventos en orden. De los 908 capítulos de esos 122 temas, 771 tienen algo en el mapa; los demás lo dicen. Lo anterior queda tenue y lo posterior no se dibuja. El último capítulo, «Lo más reciente», va de hoy hacia atrás y su mapa muestra los días que la lista tiene a la vista. El mapa no toma gestos, así que nunca detiene el desplazamiento de la página; el mapa para explorar sigue siendo el del tema. Cada capítulo tiene su dirección (`#chapter-3`). Los nombres de los capítulos siguen en inglés donde el archivo no está traducido (6.3).

**2.4 · Cuatro marcos de página.** `src/lib/page-frame.ts`, igual que el perfil del mapa: conflicto, país, historia, cultura y ciencia. Cambian el orden, los nombres de sección y el tono. BTS deja de verse como un parte de guerra.

- **Cómo quedó.** La regla sale del dominio, las fechas y el país del tema, y `frame` en `tracker.json` la corrige. Conflicto y emergencia: mapa y víctimas pronto, «Cómo se llegó aquí». País: cifras y personas antes que el mapa. Historia: abre con qué fue (`src/data/topic-stories.json`, dos o tres frases en cuatro idiomas, 20 temas) y sus capítulos; lo registrado después va al final. Antes la Segunda Guerra Mundial abría con la avioneta de un piloto hallada en 2026. Cultura y ciencia: «Novedades», «La historia hasta hoy», «Las personas». El título de la página dice lo que tiene («Francia: qué está pasando, cifras e historia») en vez de «Panel de Inteligencia». De paso, 23 países con noticias de esta semana salían como «Histórico» en su página, en la lista de temas y en la portada, porque su archivo cubre siglos: `topicOpen()` decide ahora en todas esas superficies.

### Fase 3 · Página de evento

Es la entrada de 59 % de las sesiones de la última semana, y 84 % de esas se va tras una página.

**3.1 · Contexto y salida.** Orden: qué pasó, por qué importa (campo opcional `whyItMatters`, con las mismas reglas de cifras), cómo lo sabemos, qué vino antes (`arcs.ts`), mapa pequeño del lugar, seguir el tema, copiar la cita. 82 % de los eventos recientes citan una sola fuente: se dice claramente junto al dato. Meta: de 84 a 70 % (7 días; 81 % en 30).

*Cómo quedó (22 dic).* La página sigue el orden del plan. La frase de «cómo lo sabemos» cuenta medios independientes: de 1,531 eventos desde noviembre, 861 descansan en uno solo, 361 solo en publicaciones o agregadores y 309 en varios. Dos medios que imprimen la misma nota de agencia cuentan como uno. «Qué vino antes» y «qué pasó después» salen de las relaciones y los hilos de todo el corpus: 1,839 de 14,317 eventos tienen alguno, y en una muestra de 40 pares unos 35 eran claramente la misma historia. Los demás muestran sus vecinos por fecha, con un título que no promete más. El mapa usa la imagen que ya existe de cada tema; si el lugar queda fuera de ella, queda el nombre con su enlace. `whyItMatters` lo proponen los agentes y lo deja pasar `settle-why.ts`; mientras se llena, la página usa la frase de la edición que contó el evento.

**3.2 · Páginas de evento en español.** `/es/{tema}/events/…` solo donde hay traducción vigente, con hreflang y mapa del sitio. Hoy serían unas 450 de los últimos 90 días: cerca de 34 MB sin comprimir y 10 MB en el paquete. El sitio pesa 0.77 GB estimados, con aviso en 0.85 y límite en 1.00; si se acerca, primero se aligera el briefing.

*Cómo quedó (22 dic).* 380 páginas hoy, con el mismo diseño que en inglés. La regla es por evento, no por archivo: basta con que su título y su texto estén traducidos, aunque el resto del día espere; por archivo eran 311. Cada una tiene su par en hreflang, su entrada en el mapa del sitio y su tarjeta para compartir en español (16 KB). Los enlaces a eventos desde cualquier página en español (tema, edición, personas y lugares, cobertura, mapa) van a la versión en español si existe y, si no, a la inglesa, marcada. Si un texto cambia, su página espera la traducción nueva; quien llegue por un enlace viejo encuentra un aviso con la versión en inglés. De paso, el nombre del lugar sale en español cuando el catálogo lo tiene.

### Fase 4 · Volver

**4.1 · Seguir desde cualquier página.** El botón existe solo en la portada. Pasa a tema, evento y edición con un almacén común (`src/lib/follows.ts`, misma clave). Se corrige que el permiso de notificaciones se pida sin que la persona toque nada.

*Cómo quedó (22 dic).* El botón está en el tema, en el evento y en cada historia de la edición. La portada y la edición muestran «Lo que sigues»: cada tema con su titular y cuántas historias no ha visto esa persona; quien no sigue nada no descarga nada. Seguir no pide ningún permiso: ofrece avisos, y el navegador pregunta solo cuando la persona pulsa «Activar avisos». El panel de avisos, que estaba entero en inglés, habla los cuatro idiomas, abre en el tema que se pidió y ya se puede usar con teclado.

**4.2 · Próximas fechas.** Archivo nuevo `data/upcoming.json` con fecha, precisión y fuente obligatoria (los eventos no admiten fechas futuras). Se muestra en Hoy y en cada tema, y se puede guardar en el calendario. Una fecha pasada se convierte en evento o se retira.

*Cómo quedó (22 dic).* Cada tema con algo por venir abre la sección «Qué viene», entre lo que cambió y el mapa: el día, qué se espera, quién lo dice y un enlace para guardarlo en el calendario. La edición más reciente muestra las que eligió y, detrás de un pliegue, las de todos los temas en las dos semanas siguientes. Empieza con 49 fechas de 30 temas, revisadas una por una sobre 111 frases del corpus; de ahí en adelante las mantienen la nocturna y el escaneo, y un control sin modelo quita la que ninguna fuente nombre. Decisión y formato: ADR-0006.

**4.3 · Un aviso al día y newsletter visible.** El Worker gana la categoría "edición": un solo aviso diario, voluntario, a la hora que publica la edición. El newsletter **ya acepta suscripciones**, pero solo se llega por el pie de página: su formulario pasa al final de Hoy. Meta: lectores que vuelven en 30 días, de 0.7 a 5 %.

*Cómo quedó (22 dic).* La edición termina ofreciendo su aviso: uno al día, en español o en inglés, que no obliga a elegir temas. El Worker lo manda en cuanto el sitio sirve la edición de hoy; si ese día no hay edición, no manda nada, y nunca lo repite. `/health` dice cuándo salió y a cuántos. El formulario del boletín está al final de Hoy, con el resumen semanal ya elegido y los temas en un pliegue.

### Fase 5 · Aprender

**5.1 · Siglas y quién es quién.** 238 siglas distintas en los eventos de los últimos 30 días. Glosario en inglés y español (`src/data/glossary.json`), con la explicación en su primera aparición. En las personas, cargo con fuente y fecha a partir de `ontology/statements/`.

*Cómo quedó (22 dic).* 360 siglas, cada una con su nombre y una frase en los dos idiomas. Una sigla se subraya la primera vez que sale en la página; al pulsarla (o con Enter) se abre su explicación y con Esc se cierra, sin cargar nada. El sentido depende del tema: RSF son las Fuerzas de Apoyo Rápido en Sudán, un préstamo del FMI en Pakistán y Reporteros sin Fronteras en los demás, y una prueba impide que un tema tenga dos sentidos para la misma. Cubre el tema (titular y resumen), el evento y la edición. De las 1,044 apariciones de siglas en un mes de eventos, 444 se explican, 464 son de las que se leen como palabras (EE. UU., ONU, IA, BBC) y 136 quedan sin explicar, casi todas de una sola vez; a los agentes se les pide escribir el nombre completo la primera vez. En las personas, la página del evento dice qué cargo tenían ese día, desde cuándo y según quién, y la de la persona, el actual. Hoy son ocho jefes de Estado o de gobierno: solo cuentan los que un evento con fuente respalda, y los agentes añaden los siguientes. De paso, quien ya tiene sus años escritos (Porfirio Díaz, 1876–1911) deja de llevar «Ya no ocupa el cargo».

**5.2 · Hilos.** Una historia que cruza varios temas se cuenta una vez, en su propia página, y los demás temas enlazan a ella. Parte de los 105 arcos que ya calcula `arcs.ts`; sale solo con tres pasos o más y al menos una relación comprobada.

*Cómo quedó (22 dic).* Los arcos de `arcs.ts` no servían de base: exigir una relación comprobada dejaba dos historias al mes. Ahora una regla sin modelo (`src/lib/ontology/threads.ts`) busca el nombre que varios temas empiezan a usar a la vez y comprueba que sus eventos compartan además otros nombres y parte de lo que dicen sus titulares. En cuatro meses propuso 66; las leí una por una y publiqué 38, con 285 eventos, cada una con al menos tres pasos (los eventos que cuentan lo mismo son un paso) y con título y entrada en inglés y español. Se leen en `/storylines/` y `/es/hilos/`; las enlazan la página de cada tema, la de cada evento ("Paso 5 de 12 de un hilo", con lo de antes y lo de después), la edición, `/temas/` y el pie. Cada mañana `edition.yml` les añade lo nuevo, y la sesión de la edición nombra hasta tres historias nuevas o reescribe la entrada de las que avanzaron; el mismo juez de la edición decide si se publica. Ningún hilo afirma que un paso causó otro. 259 titulares que faltaban en español ya están traducidos; el texto de esos eventos (unos 190 mil caracteres) va ahora antes que el resto pendiente en la traducción.

### Fase 6 · Forma

**6.1 · Texto y movimiento.** Lectura a 16 px y nada por debajo de 12 (hoy 98 % del texto de portada está por debajo). De 35 animaciones sin fin quedan solo las que indican un cambio real. Una prueba e2e mide ambos.

*Cómo quedó (22 dic).* 487 tamaños por debajo de 12 px subieron a 12, y el texto corrido de las páginas de lectura quedó en 16. En la lista del mapa los titulares ocupan hasta dos líneas en vez de cortarse, y su cabecera ya no repite la marca ni los enlaces del pie. De las animaciones sin fin quedan seis, todas de «cargando»; en el globo siguen los anillos de los temas con noticias de última hora en 48 h. La prueba `e2e/readable.spec.ts` mide 30 direcciones en teléfono y computadora: tamaño, texto de lectura, movimiento y desborde horizontal.

**6.2 · Velocidad.** Contenido principal en teléfono por debajo de 2.5 s: hoy el tema tarda 5.2 y la portada 4.3. Primero se mide qué elemento manda y qué lo retrasa; después se toca.

*Cómo quedó (22 dic).* Medido en un teléfono de gama media simulado (Pixel 7, procesador cuatro veces más lento, 1.6 Mbps): la portada bajó de 8.8 a 2.4 segundos y la edición de 12.7 a 2.2. Los temas ya estaban en 1.3 desde 2.1 y quedan en 1.2. Mandaba la foto de la nota principal, detrás de medio mega que no hacía falta para leer: el programa de los avisos en cada página, los textos de los cuatro idiomas, un validador de datos y letras de alfabetos que la página no usa. Ahora la campana carga lo suyo al tocarla, la oferta «Ver en español» viene escrita en la página, y cada tipo de letra se parte en dos archivos. El texto se ve al segundo. Las fotos vienen del medio que las publicó: si su servidor tarda, la foto tarda. Cada foto nueva anota cuánto pesa, y una de más de 200 KB cede su lugar a la siguiente si su servidor no ofrece una copia menor. La oferta de idioma sale ahora en toda página inglesa que tenga versión en el idioma del lector; antes, solo en la portada.

**6.3 · Español completo.** 681 categorías de mapa, nombres de tema y nombres de sección, con la memoria de traducción actual.

*Cómo quedó (22 dic).* El hueco era mayor que el previsto: ningún tema tenía en español sus víctimas, su economía, sus preguntas en disputa, sus personas ni sus listas militares, porque un archivo se sirve traducido solo entero y una fila nueva lo devolvía al inglés. Ahora cada texto se busca por separado en la memoria (6,504 entradas nuevas) y lo que falta se queda en inglés y marcado. Las cifras escritas («Up to 13 killed», «$145 billion») pasan por reglas, sin modelo. En español salen también las categorías del mapa, los nombres de las etapas, los de sección propios de un tema y los de los 139 temas en todas las páginas, más los botones, estados y etiquetas de lector de pantalla que estaban fijos en inglés. Lo que falte entra solo a las tandas de traducción de cada día. Un recorrido de 14 páginas con navegador deja en inglés sin marcar únicamente nombres propios de medios, libros e instituciones. Quedan 1,527 cifras con texto largo y 6,600 nombres de puntos del mapa, que la traducción irá cubriendo.

**6.4 · Retirar lo que sobra.** `HeroSection`, `StartHereRow`, `TrustStrip`, `KpiStrip` y `Hero` no los importa nadie. También salen las tarjetas de ayuda superpuestas, el número rojo sin explicación, y `/videos/` del pie hasta que se puedan reproducir.

*Cómo quedó (22 dic).* Salieron siete componentes que ninguna página importaba, las tarjetas de ayuda que flotaban sobre el mapa, 154 textos de interfaz que nada mostraba (en cada uno de los cuatro idiomas) y las reglas de estilo que solo servían a lo anterior. El número rojo ya no está: al ordenar la lista por actividad, cada tema dice cuántos eventos tuvo en 7 días. `/videos/` salió del pie; la página sigue en su dirección.

## 4. Qué se mide

| Señal | Hoy | Meta | Cuándo |
|---|---|---|---|
| Citas visibles con fuente | 0 % | 100 % | al publicar 0.2 |
| Portada: visitas de una página | 62 % en 30 días | 50 % | 30 días tras 1.5 |
| Tema: visitas de una página | 74 % en 7 días, 84 % en 30 | 60 % | 30 días tras 2.1 |
| Evento: visitas de una página | 84 % en 7 días, 81 % en 30 | 70 % | 30 días tras 3.1 |
| Lectores que vuelven en 30 días | 0.7 % | 5 % | 30 días tras 4.3 |
| Contenido principal, tema en teléfono | 5.2 s | < 2.5 s | al publicar 6.2 |
| KPI con más de 30 días (retro) | 78.2 % | ≤ 50 % | semanal |

Son metas de dirección. Con 1,676 sesiones al mes, y casi un tercio desde Singapur y China que podría ser automático, un cambio pequeño no demuestra nada. T6 separa ese tráfico antes de comparar.

## 5. Seguimientos técnicos

- **T1 · Cola de noticias, triage e incidentes.** El triage falló cinco veces entre el 19 y el 21 de diciembre: hay que encontrar la causa y dar un segundo intento. Cinco noticias urgentes del 19 de diciembre salieron de la cola sin ninguna decisión registrada. Los hechos sí llegaron a sus temas por otra vía, pero nada lo garantiza. Hay que saber por qué salieron y registrar siempre un motivo. Otras dos, de las 04:01 y 04:16 UTC de hoy, esperan turno normal. Se completan los tres reportes de `docs/incidents/` (hoy con huecos).
  **Cómo quedó.** De las cinco fallas, tres eran la cuota semanal agotada y dos un plan completo que se tiró por usar 11 turnos de 10. Ahora el triage se juzga por el plan que dejó, no por cómo terminó la sesión, y tiene un segundo intento salvo si la cuota se acabó. Las cinco noticias salieron porque la cola las daba por vistas al leerlas, no al decidirlas; eso ya lo había corregido #707, y desde entonces las 101 urgentes tienen decisión o siguen en espera. Lo que caduca queda en el registro con su motivo. De paso, dos corridas de traducción del mismo turno ya no se pisan al publicar. Al cerrar el plan apareció que el vigilante de esa cola seguía encendido por una noticia ya decidida: exigía una decisión posterior a la entrada en la cola, y el escaneo con IA a veces llega primero. Ahora usa la misma regla que la cola.
- **T2 · Duplicados y alertas mal dirigidas.** 7.8 % de eventos repetidos entre temas (meta 2 %) y 10.3 % de alertas al tema equivocado (meta 1 %). Se amplía el juego de casos etiquetados antes de tocar reglas.
  *Cómo quedó (22 dic).* Los duplicados se resolvieron en T3. Para las alertas se etiquetaron otros 121 titulares antes de tocar nada: 17 iban al tema equivocado (14 %) y ahora va 1 (0.8 %), sin perder ninguna alerta que valiera la pena. Sobre los 20,241 titulares que el escaneo vio desde octubre las reglas cambian 228 de tema; en los 18 donde el escaneo con IA ya había dado su veredicto, las reglas nuevas coinciden con él en 17 y las anteriores en ninguno. Falta medir una semana real: el informe de los lunes la da.
- **T3 · Ontología.** Falta Santiago Peña en el catálogo, y las relaciones `partOf` y `follows`. La cobertura de sucesos medida el 14 de diciembre era de 30.6 % frente a 90 %: se vuelve a medir y se decide si la meta tiene sentido.
  *Cómo quedó (22 dic).* La meta del 90 % medía lo que no era: de 240 pares de eventos de dos temas que citan el mismo artículo y que leí uno por uno, 110 cuentan hechos distintos, así que agruparlos sería un error. La medida nueva es cuántos de los pares que sí cuentan el mismo hecho están agrupados: 81.5 % (estimado sobre esa lectura), contra 71 % antes de ella. En los últimos 30 días, 4 de 1,057 eventos (0.4 %) repiten a otro tema citando el mismo artículo sin quedar enlazados, y 10 repeticiones con artículos distintos se encontraron a mano y se agruparon. Los pares leídos (`ontology/happenings/pairs-read.json`) mandan sobre las reglas, y el enlace que propone un agente ya se acepta sin artículo en común si los dos textos cuentan lo mismo. Santiago Peña entró solo el 21 de diciembre; ahora quien ocupa un cargo registrado se busca primero (faltan Andy Burnham, András Baka, Ali al-Zaidi y Pedro Alliana) y se consultan 100 nombres al día en vez de 40. `partOf` y `follows` no se guardan como relaciones: un hilo (5.2) dice de qué historia es parte un evento y a cuál sigue.
- **T4 · Lo que las pruebas no ven.** Los archivos `.astro` no pasan revisión de tipos; las pruebas de audio y subtítulos se saltan por falta de ffmpeg; varios scripts solo corren a mano. Cada uno se conecta o se retira.
  **Cómo quedó (primera parte).** `npm run check-types` ya lee los 111 archivos `.astro` y sus scripts de navegador, en seis segundos. El primer día encontró siete errores, dos con daño real: los botones «Seguir» de la edición salieron sin tema y no hacían nada, y la primera pregunta en disputa con fuente habría roto la compilación. De paso apareció otro defecto: desde Astro 7 el sitio perdía los espacios entre elementos («anunverified», «on thestatus page»). Faltan las pruebas de audio y los scripts manuales.
  **Cómo quedó (segunda parte).** Las pruebas que mezclan sonido y queman subtítulos corren ya en el trabajo de video, que instala ffmpeg y falla si no lo encuentra. De 21 scripts que nadie ejecutaba, cinco se conectaron (niveles de fuentes cada noche y en cada escaneo, KPI de periodos cerrados cada día, fotos de Wikipedia y registro de medios cada semana), ocho salieron y ocho se quedan para una persona con su motivo escrito. Una prueba impide que aparezca otro. Al conectarlos se corrigieron 60 fuentes con un nivel que la tabla no permite.
- **T5 · Limpieza.** Pasos inalcanzables de `new_tracker` en `hourly-scan.yml`, `scripts/generate-hook.ts` sin uso, el paso que falta por fijar modelo, y `ESTADO.md` y `CLAUDE.md` al día.
  **Cómo quedó.** El escaneo horario perdió siete pasos que nada alcanzaba y, con ellos, el permiso de abrir issues y despachar flujos: el trabajo que lee noticias ahora solo puede guardar sus datos. También salieron el generador de ganchos, las partes de `draft-tracker.ts` que solo usaban esos pasos y la última excepción de modelo.
- **T6 · Lectores reales (#527).** Separar tráfico probablemente automático, revisar qué temas se leen y ajustar prioridades. Cierra AUD-01.
  **Cómo quedó.** `traffic-history.json` cuenta aparte las visitas que leyeron: abrieron otra página, hicieron clic o bajaron, y no se parecen a un programa. Lo hace por tema y por país, y dice cuánta gente volvió a los 7 y a los 30 días. Con esa cuenta, y no con las sesiones, se ordena qué se traduce y qué secciones se respaldan primero; decide los empates de la noche y uno de cada dos lugares de la verificación diaria de cifras. Se ve en `/metrics/` y en la nota de los lunes.

Issues que se cierran con evidencia: #761 (con U1 y U2), #544 (cuando baje la proporción de KPI viejos), #527 (con T6). #600 avanza solo cuando la cuota baje del 70 %. El PR #762 es de otra sesión y no se toca.

## 6. Lo que solo puede hacer el dueño

Nada de esto detiene las fases 0 a 6.

| Qué | Recomendación |
|---|---|
| Tope de gasto de X, en pausa desde el 20 de diciembre | Esperar: la pausa termina sola el 1 de enero. Para reanudar antes, subir el tope y lanzar `post-social-queue.yml` con `x_resume=true` |
| Fuentes detrás de enlaces de Google News (22 de 112 sin leer) | No abrirlos: buscar el mismo hecho en otro medio, como ya hace el escaneo |
| Borrado automático de ramas y alertas de Dependabot | Activar ambos en los ajustes del repositorio |
| Llaves gratuitas de ReliefWeb, ACLED, UCDP y EIA | ReliefWeb primero: sirve a víctimas y desastres |
| Lanzamiento en comunidades (#477) y oferta a medios (#478): pospuestos sin fecha por el dueño (2026-12-24) | Después de la fase 1, con algo diario que enseñar |
| Credenciales de Instagram, TikTok y YouTube (#234) | Cerrado por ahora; hoy no traen lectores al sitio |

## 7. Con fecha

- **23 dic, hecho:** medición de KPI: 527 de 763 cifras vivas (69 %) llevan más de 30 días sin revisarse; eran 78.2 %. #544 se cierra al bajar de 50 %.
- **24 dic, 14:00 UTC:** primera noche tras el arreglo del corte (#816): tienen que quedar escritos métricas, monitores y cola social.
- **28 dic, 02:00 UTC:** se renueva la cuota semanal; 0.4 empieza después.
- **28 dic, 04:43 UTC:** corre sola la limpieza de ramas ya fusionadas.
- **30 dic:** medir la meta de duplicados de ON-07.
- **1 ene:** X vuelve a publicar.
- **15 ene:** decidir sobre el modelo de decisión en prueba: si más del 5 % de lo que descartaría sigue siendo útil, se apaga (`docs/proposals/decision-models.md`).
- **21 ene:** medir contra las metas de la sección 4 (portada, tema, evento y lectores que vuelven) y revisar juntos.

## 8. Cómo se trabaja

- Un PR por entrega, en español, fusionado a mano solo con todas las comprobaciones en verde.
- Todo cambio visible se revisa en escritorio, teléfono y español antes de fusionar, y en producción después.
- Cada entrega se puede deshacer revirtiendo su PR. Ninguna borra datos: lo que no tiene respaldo se deja de mostrar.
- Sin servicios de pago. Las sesiones de IA usan la suscripción actual y se detienen si la cuota va justa.
- Paradas para revisar juntos: al terminar la fase 0, al publicar Hoy y a los 30 días de la fase 4.

## 9. Decisiones ya tomadas (se pueden cambiar)

1. Lo que no tiene fuente se oculta, no se borra.
2. La edición sale a las 5:43 de Ciudad de México, igual en inglés y español. Francés y portugués enlazan a la inglesa.
3. El aviso diario es voluntario y es uno solo.
4. "Desde tu última visita" y "seguir" viven en el navegador, sin cuentas.
5. El globo se conserva en la portada, debajo de la edición.
