# Estado de la revisión 2026-12 — implementación

Actualizado el 2026-12-24 (§ "Después de esta revisión"); antes, el 2026-12-22, tras la autorreparación, tres rondas de auditoría y sus arreglos (§ "Rondas del 2026-12-17 al 2026-12-20"). El backlog de [README.md](README.md) marca cada ítem hecho con ✅ y el PR que lo cerró. Los issues de GitHub (label `review-2026-12`) siguen el mismo estado.

## Después de esta revisión

- **Globo y mapas (21 dic).** Auditoría y plan F0 a F6 en `main`; el último PR fue #759.
- **Lector diario (desde el 21 dic).** La auditoría de todo el sitio llevó al plan de [docs/specs/2026-12-plan-lector-diario-y-seguimientos.md](../../specs/2026-12-plan-lector-diario-y-seguimientos.md): 32 entregas, todas en `main` (22 dic), con su estado en la tabla de ese documento.
- **Un solo estilo en mapas y páginas (23 y 24 dic).** Seis entregas ([docs/specs/2026-12-mapas-mismo-estilo.md](../../specs/2026-12-mapas-mismo-estilo.md)), #809 a #815, con las reglas en `DESIGN.md` y una prueba que impide salirse.
- **Cierre (24 dic).** Cuatro entregas: la noche escribe sus métricas antes que cualquier revisión opcional, y un trabajo cortado por tiempo avisa (#816); Diego García en su sitio, titulares sin mayúsculas sostenidas y mapas que no esconden puntos tras la barra de tiempo (#818); el modelo en prueba que no arranca en procesadores que no lo sostienen; y la tarjeta para otros sitios en el idioma pedido y con la fecha de sus cifras.

## Resumen

- **Hecho en `main`:** 102 de 114 ítems del backlog, en 47 PRs del plan (PR-01 a PR-47, entre #398 y #555), más PRs de soporte: #408 (Playwright en ubuntu-24.04), #546 (hotfix de build), #549 (tres specs de e2e desactualizados), #556 (contraste del texto de carga del globo, que hacía intermitente el gate de axe) y #557 (tag de la imagen Docker en minúsculas).
- **Fuera del plan original, hecho:** PR-46 (#530, seguimientos de las oleadas 1 y 2) y PR-47 (#555, CSP en las 134 páginas `/embed/` y página de embeds para medios, la parte de código de D-05).
- **Abierto a propósito:** B-02 (OG en un proceso hijo). Solo hace falta si aparece el aviso `Build retried after exit 134` en algún deploy; desde #403 el build no ha vuelto a caer.
- **Quedan 11 ítems, todos del dueño** (decisiones, cuentas o trabajo editorial): ver abajo.
- **Decisiones tomadas según la recomendación del §4:** D1 (PAT para el scheduler), D3 (newsletter retirada), D4 (etiqueta de IA en todo), D5 (mantener español), D6 (11 trackers archivados), D8 (PostHog sin grabación, con DNT), D9 (trackers nuevos como borrador). **D2 (X) y D7 (posicionamiento) quedan para el dueño.**

## Lo que solo puede hacer el dueño

El 15 de diciembre el dueño hizo casi todos los pasos de la [Guía de pasos manuales de Watchboard](https://claude.ai/artifact/QDKd2CgDxiy2xAB4LvQNcw), y se comprobaron en producción:

| Paso | Estado (2026-12-15) |
|---|---|
| Aprobar `serbia-explosives-factory-blast` (#577) | ✅ Aprobado, publicado y #577 cerrado |
| `GITHUB_DISPATCH_TOKEN` (fine-grained, solo este repo, `Actions: Read and write`, **sin caducidad**; revisar una vez al año) y `CLOUDFLARE_ACCOUNT_ID` | ✅ Worker desplegado a las 06:08 UTC; desde las 06:15 despacha el light scan cada 15 min (`/health`: `ok: true`, 204) |
| `ALERTS_SECRET` | ✅ `/alerts` responde 200 y el light scan publica las alertas en vivo |
| `TRAFFIC_TOKEN` | ✅ 14 días de vistas de GitHub archivados |
| `POSTHOG_PERSONAL_API_KEY` + `POSTHOG_PROJECT_ID` | ✅ 410 visitantes y 503 páginas vistas en 7 días en `/metrics/` (la variable tenía primero la llave `phc_…` y se corrigió al número del proyecto) |
| `LIGHT_SCAN_MAX_AGE_MIN=30` | ✅ |
| X por reglas (`X_AUTO_MODE=rules`, cuenta marcada como automatizada) | ✅ Primer post desde abril el 15 de diciembre a las 07:25 UTC (resumen de Gaza, $0.01) |
| Canales en español (`TELEGRAM_CHANNEL_ID_ES`, `BLUESKY_HANDLE_ES`, `BLUESKY_PASSWORD_ES`) | ✅ el canario confirma el bot como admin y el login de Bluesky |
| Newsletter: Resend, dominio, `RESEND_API_KEY`, dirección postal, setup | ✅ `/newsletter/status` responde `configured: true`; segmentos y temas creados; SPF, DKIM y DMARC en el DNS |
| Search Console y Bing | ✅ verificación de Google en el DNS |
| `TRACKER_DRAFTS_PER_WEEK=5` | ✅ (los borradores aparecen cuando la lectura de cuota es válida, #618) |
| Lanzamiento y embeds para medios (#477, #478) | Pendiente del dueño: el texto de lanzamiento lo escribe una persona (r/OSINT y Hacker News rechazan texto generado). La tarjeta ya sale en español |
| Credenciales de YouTube, Instagram y Facebook (#234) | Cerrado por ahora (24 dic): el código queda listo y se enciende con las credenciales |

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
| V1 video | Alternar brief y hook por semana ISO | #566; apagado desde el 16 dic, al cubrirlo los formatos nuevos (`video-formats.yml`); se borra el 31 dic si no fallan |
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
| O3 vocabulario de tipos | "No entiendo"; el 2026-12-14, la recomendación | Vocabulario propio de 22 tipos alineado con PLOVER, el texto original se conserva (#598) |

Hallazgos de esta ronda: el dispatch del heavy scan desde el light scan nunca pasaba del triage (faltaba `allowed_bots`, #560); el gate de axe dependía de los datos del día (#559); zod 4 sin adaptar habría dejado pasar datos inválidos en el nightly (#571); el heavy scan despacha el seed de un borrador antes de que se apruebe.

## Ronda del 2026-12-14 (costo cero)

El dueño pidió "todo, con tus recomendaciones, pero a costo cero": nada de servicios ni servidores de pago. Todo lo que sigue corre en GitHub Actions, el Worker gratuito o el plan gratuito de Resend.

| PR | Qué | Estado |
|---|---|---|
| #590 | La validación que falla o revienta ya no deja pasar datos (#391, #384) | En `main` |
| #591 | Traducciones servidas archivo por archivo cuando el hash del inglés coincide | En `main`; antes es y pt no servían traducido ningún tracker |
| #596 | Traducción por tabla de frases con memoria (`i18n/memory/`) y write-back diario sin modelo | En `main` |
| #588 | Embeds libres con atribución; datos y textos siguen reservados (decisión LI) | En `main`; `/embeds/` lo dice |
| #592 | Subtítulos quemados en el video, sincronizados con la narración | En `main` |
| #594 | Newsletter con doble opt-in en el plan gratuito de Resend, apagada hasta configurarla | En `main`; falta la cuenta (tabla de arriba) |
| #593 | Una sola cola de historias ausentes con presupuesto semanal y tablero | En `main`; tablero #600, 20 issues sueltas de Scout cerradas con comentario (13 integradas, 5 a la cola, 1 duplicada, 1 cerrada; #381 caducó por la regla de 21 días) |
| #589, #595 | Panel del modo sombra en `/metrics/`; arranque robusto del modelo de decisión y prefiltro del heavy scan detrás de una compuerta automática (≥ 7 días, ≥ 15 pp de mejora, < 5 % de descartes contradichos) | En `main`; la compuerta se abre sola, `DECIDER_PREFILTER=off` la apaga |
| #598 | ON-01: 22 tipos de evento (decisión O3), `typeId` derivado en el build, el `type` original intacto | En `main` |
| #597 | ON-03: 77 temas para los trackers | En `main` |
| #599 | ON-04: catálogo de 509 entidades con QIDs de Wikidata | En `main` |
| #601 | ON-05: entidades por evento, 91.4 % de cobertura, 99.0 % de precisión en 200 eventos etiquetados | En `main` |
| #602 | ON-06: 236 sucesos con 509 eventos, 0 agrupaciones falsas en 100 revisados, 30.6 % de cobertura (meta 90 %); refresco semanal `ontology-refresh.yml` | En `main` |

También: #434 cerrado.

Medido el 2026-12-14 sobre lo aplicado el 9 de diciembre:
- el video alterna corte por semana (W50 hook, W51 brief);
- KPIs vivos frescos: 6 % (antes 1 %); se vuelve a medir hacia el 23 de diciembre (decisión KP);
- modo sombra: la política B acierta 53 % frente a 36 % de las palabras clave (+17.4 pp), 3 de 67 descartes contradichos, 4 de 7 días;
- el dispatch del heavy scan desde el light scan funciona (#560);
- nightly en verde.

Verificado en producción tras el deploy: `/newsletter/`, `/privacy/`, `/es/privacidad/` y `/metrics/` responden 200.

## Ronda del 2026-12-15 (mensajes y publicaciones)

Auditoría de todo lo que publica Watchboard y plan en [Plan de mejora de mensajes y publicaciones](https://claude.ai/artifact/1Y1kC7HeTBEjVFTZgpKPiW). Decisiones del dueño: redes en inglés y español en cuentas aparte, nada se apaga, todo se mejora y se itera con medición semanal, X vuelve por reglas.

| PR | Qué |
|---|---|
| #605 | Bluesky ya no repite el texto de un post como descripción cortada (83 de 125 posts propios lo hacían) |
| #606 | Alertas con titular limpio, contexto del tracker y fuente discreta; tarjeta del tracker en Bluesky |
| #607 | Actualizaciones de Telegram con KPIs pertinentes, fuente y tier, enlace al evento y selección por calidad |
| #608 | Respuesta por tipo de publicación y canal en `/metrics/`, con resumen semanal al chat privado |
| #609 | Textos de video sin cortes; el brief de progreso vuelve a salir (sin publicar desde el 8 de diciembre) |
| #610 | La cola social publica por reglas, sin revisión pendiente, espaciada y coherente |
| #611 | La prueba con datos reales cuenta lo revisado, no lo que cae al inglés |
| #612 | La cola se publica cada hora |
| #613 | Congeladora: 7 trackers inactivos sin autoactualización hasta que haya cobertura nueva; Prune congela en vez de abrir issues |
| #614 | Canales en español aparte (Telegram y Bluesky) |
| #615 | Una sola `og:image` por página de evento, la del evento |
| #616 | X publica solo por reglas: 3 al día, sin breaking, solo texto con enlace |
| #617 | Las métricas diarias despliegan el sitio para que `/metrics/` muestre el día |
| #618 | Una corrida sin dato de cuota ya no pisa la última lectura válida |

También: 20 issues sueltas de Scout cerradas (tablero #600), 8 issues de Prune cerrados (#578–#585), #440 y #475 cerrados.

## Ronda del 2026-12-16 (estado fuera de `main`, borradores y calidad de las alertas)

| PR | Qué |
|---|---|
| #620 | Los borradores necesitan etiquetas (`draft-tracker.ts` mark/approve); Serbia recibe las suyas |
| #621 | La actualización de Telegram responde a su alerta y su enlace pasa a la página del evento tras el deploy; `pin-intro.yml`; el canario vigila el reloj del Worker |
| #569 | **ADR-0005 en producción:** el estado de los escaneos vive en `state/light-scan`, `state/hourly-scan` y `state/telegram`; los e2e lo leen en modo lectura. Sembrado desde `main` sin perder `alerted` ni repetir publicaciones |
| #622 | `allowed_bots` en `update-data.yml` e `init-tracker.yml`: claude-code-action rechazaba a los bots y el paso salía verde sin hacer nada (tres borradores y la primera actualización de Serbia) |
| #623, #627 | Pruebas con datos reales que rompieron los trackers nuevos (tablero de historias, tipo `disclosure`, auditoría de temas; temas de España a mano) |
| #625 | **Filtro de calidad de las alertas:** una alerta pública necesita un suceso consumado, una cifra o 3 medios independientes; reuniones, reacciones y análisis se retienen con su motivo y siguen a la cola del escaneo pesado. Calibrado con 8 semanas de triage: lo que pasa se confirma 2,5 veces más que lo retenido. El tope de 6 queda como freno |

Borradores del tablero #600 aprobados y publicados con eventos: `spain-snap-election-puigdemont-return`, `ai-crypto-encryption-shock`, `sara-duterte-impeachment`. Mensajes de presentación fijados en los cuatro canales. #624 (bajar el tope a 3) cerrado sin fusionar: el dueño pidió alertas buenas, no menos alertas.

Después, el mismo día ("¿puedes implementar absolutamente todo?"):

| PR | Qué |
|---|---|
| #629 | Cifras de trackers leídas de los archivos (#626); ESTADO del 16 |
| #630 | ON-08: grafo en `/api/v1/graph/` (652 archivos, 4.2 MB) y tools MCP `get_tracker_graph`, `get_entity`, `get_happening` |
| #631 | Rotación diaria de KPIs (`kpi-refresh.yml`, 08:29 UTC, 8 trackers, guarda de cuota al 70 %; un KPI solo se da por verificado con una fuente tier 1–3 consultada en la sesión) |
| #632 | ON-07: la ingesta recibe entidades foco, sucesos y eventos vecinos; enlaza `happening` con auditoría; regla `duplicate-happening` y métrica de duplicados por corrida |
| #633 | ON-10: 455 páginas de entidad en inglés y español con guarda de SEO, índice `/entity/` |
| #634 | ON-09: "También en", actores clave, evidencia de los relacionados y sucesos compartidos; JSON-LD con Wikidata |
| #635 | ON-11: el escaneo ligero ancla por entidades (140 pares en 60 trackers, 29 exclusiones revisadas a mano) y encola a todos los trackers foco con una sola alerta por historia; brief de hermanos desde el grafo |
| #636 | Los actores clave enlazan a su página de entidad |
| #637 | ON-12: filtros de búsqueda por tema, tipo de evento, actor, tracker y periodo |
| #638 | Nombres de partido y de persona no son lugares ("Colorado Party", Putin en Vladímir) |
| #639 | ON-12: relaciones `causes`/`respondsTo` (44, 93 % de precisión) y arcos en el video y la cola social |
| #640 | `/es/search/` |

Pendiente con fecha: primera rotación de KPIs (16 dic 08:29 UTC), video del 17, resumen semanal del 21 (iterar textos, alertas y anclas), KPIs el 23, meta de duplicados de ON-07 hacia el 30. Santiago Peña falta en el catálogo de entidades (un evento de Paraguay queda en "Santiago").

## Rondas del 2026-12-17 al 2026-12-20 (autorreparación y tres auditorías)

Pedido del dueño: que nada vuelva a quedarse viejo o roto sin que alguien lo note, y auditar todo. 43 PRs fusionados entre #642 y #698; lo que sigue es qué quedó funcionando y cómo se comprobó.

| Tema | Qué quedó | PRs | Comprobado |
|---|---|---|---|
| Autorreparación | Vigilante cada hora (`self-heal.yml`): avisa una vez por problema, reintenta lo pasajero, despacha lo que se detuvo y, tras tres fallas iguales, propone un arreglo como PR. Rotación de KPIs que crece sola. Trackers que adelantan su visita cuando su tema sale en las noticias | #650, #651, #654, #662 | `israel`, sin una visita del nightly desde el 22-nov, recoge el cambio de gobierno del 10-dic desde la corrida del 20-dic |
| Heavy scan | Falló 2.5 días (15 al 18-dic) al guardar su estado; arreglado. El triage se saltó 24 min el 19-dic por una comparación con `null`; arreglado, y ahora falla si quedan candidatos sin revisar | #646, #680 | Heavy scans del 19 y 20-dic con triage y actualizaciones |
| Seguridad de agentes | Todos los agentes sin shell, confinados, con el token del job y permiso de escritura por ruta (`Edit(/trackers/<slug>/data/**/*.json)`); acciones fijadas por SHA; Worker con límites; Dependabot | #665, #666, #675, #683, #690 | Heavy scan 50579901066 y nightly 50574447644: cero permisos denegados en triage y act, datos escritos |
| Nightly | Reloj propio (`lastNightlyRun`), tope de 45 con orden por atraso y actividad en lugar de alfabético | #684, #689 | Primer nightly completo con el orden nuevo: 20-dic 14:00 UTC, por revisar |
| Avisos | Telegram y el vigilante se despachan de forma explícita: GitHub no avisa de corridas iniciadas por el bot | #689 | `telegram-notify.yml` corrió por despacho a las 03:17, 03:26 y 03:43 UTC del 20-dic |
| Redes | Enlaces al evento correcto, tier real de Reuters/AP en Bluesky, sin lenguaje del pipeline; X se pausa solo al llegar al tope de gasto | #645, #656, #682, #689 | X bloqueado por el tope desde el 18-dic: falta subirlo (abajo) |
| Sitio | Portada con enlaces reales, página de evento completa, imágenes al tamaño dibujado, texto en inglés marcado en `/es/`, secciones altas visibles en escritorio | #658, #660, #664, #679, #685, #691, #698 | En producción el 20-dic: las tres secciones altas de `/iran-conflict/` en opacidad 1 |
| Datos | Portadas y KPIs que contradicen los eventos se detectan; KPIs "Days since" y estáticos; fotos de Wikimedia equivocadas marcadas | #661, #684 | Monitores en `public/_metrics/hero-freshness.json` y `kpi-contradictions.json` |
| Traducción | Prioridad a portadas y KPIs de México y Latinoamérica; corrida pequeña diaria | #647, #655, #662 | |
| Medición | Tráfico por canal en `/metrics/`, retrospectiva semanal, marca nueva | #648, #649, #662 | Primer resumen semanal: 21-dic |
| Pruebas y documentación | `main` no se pone en rojo por datos nuevos; límite de 20 s; CLAUDE.md sin duplicados; patrones de falla silenciosa de diciembre | #657, #686, #687, #697 | |

**Tercera auditoría (20-dic, ocho áreas).** Sus hallazgos y el plan para atenderlos están en el [Plan de fuentes, calidad y frescura](https://claude.ai/artifact/4dBFqzUqppLQQhMHFZcKPZ). La fase 0 (lo urgente) está hecha; las fases 1 a 5 esperan el visto bueno del dueño. Lo más importante que queda abierto:

- Los agentes escriben la mayoría de los eventos desde el titular porque no logran abrir la fuente (92 de 120 revisados); solo 33 de 51 feeds directos funcionan y GDELT no entrega nada.
- De la publicación de una noticia a que aparece en el sitio pasan 89 min de mediana y 26 h 39 min en el percentil 90.
- 9 de 36 alertas revisadas fueron al tracker equivocado.
- En el teléfono el mapa dibuja una sola tesela y el dashboard no tiene encabezados; el mapa pide 226 tabulaciones con teclado.

**Pendiente del dueño tras estas rondas:**

| Paso | Por qué |
|---|---|
| Subir el tope de gasto mensual de X en el portal de desarrolladores y luego correr `post-social-queue.yml` con `x_resume=true` | X responde 403 desde el 18-dic; el publicador está en pausa hasta el 1 de enero si no se sube |
| Correr "Prune merged branches" con `apply` (Actions → Run workflow) | 220 de 243 ramas son de PRs ya fusionados; el simulacro corrió bien, y el borrado automático queda para los lunes 04:43 UTC |
| Activar "Automatically delete head branches" y las alertas de Dependabot en Settings | Solo el dueño puede cambiar la configuración del repositorio |
| Decidir las actualizaciones mayores de Dependabot: #668, #670, #672, #673 y #692 a #696 | Cambian versiones mayores (TypeScript 7, React 19, vitest 5, SDK de Anthropic 1.x) o la rama de nginx |

## Implementación del plan del 2026-12-20 (fuentes, calidad, frescura, imágenes, grafo y cobertura)

El dueño pidió implementar todo el [plan](https://claude.ai/artifact/4dBFqzUqppLQQhMHFZcKPZ) con las recomendaciones. Lo hicieron diez frentes en paralelo y se fusionó uno por uno, con las pruebas en verde.

| Frente | PRs | Medido |
|---|---|---|
| Leer la fuente y segunda fuente | #705 | Fuente leída en 66 de 112 URLs (antes 28 de 120 eventos); 121 medios regionales a tier 2; un sitio sin listar vale tier 3; texto interno en eventos de diciembre de 178 archivos a unos 8; razones del triage guardadas (236 de 236) |
| Fuentes | #706, #714 | Feeds directos con ítems recientes de 32/51 a 131/133; ninguna búsqueda de Google News vacía; GDELT de 0 a 60 candidatos por corrida; monitor de salud por fuente con aviso a los 3 días; candidatos propios del escaneo pesado puntuados (≥ 0.4), tope de triage 120 |
| Frescura | #707, #714 | Candidatos fuertes sin revisar de 13/84 a 0; alertas al tracker equivocado de 9/36 a 0; Telegram sin pérdidas (resumen a las 20:00 UTC); 14 despachos al día y 4 cada 6 h |
| KPIs y traducciones | #708, #713 | Hashes de traducción v3 (sobreviven a ediciones no traducibles): archivos traducidos servidos de 2,185 a 2,318 de 2,430; 367 KPIs fijos; 22 KPIs desde APIs públicas sin clave |
| Hechos fechados | #702 | 42 hechos (cargos de gobierno y tasas); Banxico y BoJ corregidos; 15 cargos "presente" contradichos marcados como pasados en el sitio |
| Sitio | #711 | `datePublished` en 13,900 de 14,031 eventos; briefings indexables de 1,869 a 334; mapa con 7 tabulaciones en vez de 226; mapa móvil completo; selector de idioma en dashboard y evento |
| Imágenes | #701, #703, #716 | Fotos de portada rotas o logos de 25/136 a 0/136; medidas al escribir; genéricas marcadas cada semana; mapa de respaldo propio por tracker |
| Grafo al guardar | #709 | Eventos recientes con entidades de 0 a 100 %; tipo "other" de 18 % a 6 %; cola diaria de nombres nuevos contra Wikidata; `happening` fuera de los archivos de eventos; integridad en CI |
| Explorador del grafo | #710, #715 | `/graph/` y `/es/graph/`, arcos de historia, cargo actual desde los hechos fechados |
| Cobertura de una historia | #712, #717 | 206 historias, 87 con 3 medios o más, 47 de 50 enlaces correctos a mano; resumen vivo, desglose, encuadre y puntos ciegos; orientación política en "sin datos suficientes" (solo 19 medios con orientación registrada en Wikidata) |

Decisiones tomadas con la recomendación: tope de despachos 14/4, KPIs con fecha exacta de un evento fijos a los 30 días, hechos fechados como fuente de cargos y tasas, `happening` fuera de los eventos (revierte O1 de la especificación de ontología, §6.4), mapa de respaldo propio en vez de copiar fotos a R2.

**Pendiente del dueño, además de lo anterior:** cómo resolver los enlaces de Google News (22 de 112 fuentes siguen sin leerse) y registrar claves gratuitas (ReliefWeb, ACLED, UCDP, EIA) para más KPIs desde datos.

## Revisión del primer nightly y pendientes (2026-12-20, tarde y noche)

El nightly de las 14:12 UTC (run 50635820760) fue el primero con todo el plan. Corrió 53 trackers, todos en verde, sin escrituras fuera del confinamiento, con 6 a 10 búsquedas cada uno. Dejó los héroes atrasados en 51 de 126 (venían de 97). Lo que salió de revisarlo, y de lo que quedaba, se fusionó con las pruebas en verde:

| Qué | PR | Resultado |
|---|---|---|
| Telegram mostraba una tarjeta de meses atrás (día 1512, logos de Google News, `DAY NaN`) porque guarda cada foto por su URL | #719 | La URL de la tarjeta lleva la hora (`?v=AAAAMMDDHH`) |
| Modelo de decisión: 111 de 111 consultas fallidas en un runner ~30× más lento | #720 | Una consulta de prueba mide la velocidad; si es lento, la corrida se salta y la siguiente retoma la ventana |
| Tasas rechazadas por banco desconocido (Bank Indonesia, «Türkiye») | #721 | 11 bancos centrales más y resolución por país; las dos tasas quedan registradas |
| "Lo último de este tracker" omitía un evento fuera de orden | #721 | Ordena antes de cortar |
| Toda primera visita cargaba la página dos veces (el service worker se instala y la página recargaba) | #722 | Una sola carga, comprobado en producción; una actualización muestra un aviso en lugar de recargar |
| El triaje tuvo una llamada de herramienta negada en 3 de 11 corridas sin decir cuál | #723 | Cada negación se nombra (herramienta y ruta) en el log y el resumen |
| Cobertura: 125 medios vía Google News en T4 (Vox, Euronews…) | #724 | El tier de su propio sitio (2 o 3); los agregadores siguen en 4 |
| Nadie escribía viñetas del resumen vivo | #725 | El prompt lista los eventos con 3 o más medios y una viñeta puede citar esos medios |
| El refresh de KPIs se saltaba con el 13 % de la semana por vencer | #732 | Cerca del reinicio semanal, una corrida opcional llega hasta 90 % |
| 32 % de los eventos recientes sin verificar | #733 | El nightly recibe sus eventos sin verificar y los medios de la cobertura que pueden confirmarlos |
| Dependabot con versiones mayores | #726, #727, #728, #729, #730, #731 | TypeScript 7 en `mcp/`, React 19 en `video/`, SDK de Anthropic 1.22, vitest 5 y acciones de GitHub. No se adoptan nginx 1.31 (mainline) ni satellite.js 7 (rompe el build); Dependabot los ignora con el motivo escrito |

## Issues que quedan para el dueño

- **#477 D-04** (lanzamiento) y **#478 D-05** (ofrecer los embeds a medios), después del 21 de diciembre. **#527 AUD-01** (revisar PostHog) ya no depende del dueño: `/metrics/` cuenta quién lee, qué temas y cuántos vuelven (seguimiento T6 del plan del lector).
- Las propuestas de `docs/proposals/` ya aplicadas: newsletter (#594), Scout (#593) y video (#592, subtítulos). Queda la de herramientas de video (`video-tools.md`), sin decisión pendiente.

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
- Resolver conflictos uniendo las dos versiones línea a línea rompe código y documentos: en esta ronda dejó dos listas de imports y una llave sin cerrar en `mcp/lib.test.ts` (#598) y triplicó la línea de estado del spec de la ontología. Después de cada merge con `main`, leer el diff de los archivos en conflicto antes de subir.
- Un `npm ci` dentro de un worktree cuyo `node_modules` es un enlace vació la instalación compartida durante la implementación; se restauró.
