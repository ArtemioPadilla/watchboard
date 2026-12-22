# Ontología de trackers y eventos — plan detallado

**Fecha:** 2026-12-09 · **Estado:** aprobada el 2026-12-09 con las decisiones O1, O2, O4, O5 y O6 del dueño (§11); O3 decidida el 2026-12-14 (vocabulario propio alineado con PLOVER). ON-01 a ON-12 implementados (ON-06 por debajo de su meta de cobertura, ver §6.3). El 2026-12-16 entraron ON-07 (#632), ON-08 (#630), ON-09 (#634), ON-10 (#633), ON-11 (#635), ON-12 (#637 filtros de búsqueda, #639 relaciones `causes`/`respondsTo` y arcos), más #636 (actores clave enlazados), #638 (nombres de partido y de persona no son lugares) y #640 (`/es/search/`). Notas: el 8.4 % de duplicados de ON-07 era histórico; en los 14 días previos fue 1.5 % solo por título y 0 % con la regla de ON-06, la meta se mide hacia el 2026-12-30. O4 se aplica contando como hecho cada suceso una vez más cada evento que ningún suceso agrupa: 455 de 503 entidades tienen página (40 si se contaran solo los sucesos guardados). ON-12 solo implementa `causes` y `respondsTo` (44 relaciones, 93 % de precisión a mano); `partOf` y `follows` quedan pendientes, igual que la bonificación de arcos en el video · **Actualiza:** [2026-04-22-knowledge-graph-design.md](2026-04-22-knowledge-graph-design.md), aprobada en abril y nunca implementada.

## 1. Resumen

Hoy cada tracker es una isla: un mismo hecho se escribe varias veces en trackers distintos, con títulos e IDs diferentes, y nada sabe que son el mismo. Este plan añade cinco cosas, en este orden: un **vocabulario de tipos de evento** (302 → ~20), **relaciones tipadas entre trackers** (ya existe el campo; nadie lo usa), **entidades con ID de Wikidata** (personas, organizaciones, estados, lugares), **identidad canónica de eventos** (un "suceso" agrupa sus apariciones en varios trackers) y las **superficies** que lo aprovechan ("también en", páginas de entidad, alertas por entidad, API). Todo vive en JSON dentro del repo y se indexa en el build: no necesita D1 ni ningún servicio nuevo. Son 12 PRs en 4 fases; las dos primeras casi no cambian nada visible (el vocabulario de tipos, ON-01, ya está: §4).

## 2. Por qué ahora: lo que se midió (main, 2026-12-08)

Script: recorrer `trackers/*/data/events/*.json` y las eras de `timeline.json` de los 134 trackers no draft. URLs normalizadas (sin esquema, `www` ni barra final); se excluye `news.google.com` porque sus ids no identifican el artículo.

| Medida | Valor | Qué significa |
|---|---|---|
| Eventos | 20 925 en 134 trackers | — |
| Artículos citados por más de un tracker | 857 (de 22 884) | la misma fuente respalda eventos en trackers distintos |
| Eventos que comparten artículo con otro tracker | **1 760 (8.4 %)** | el mismo hecho escrito varias veces; máximo, 5 trackers por artículo |
| Pares de trackers que comparten ≥ 5 artículos | 68, de los que **39 no están declarados como relacionados** | `ai.relatedTrackers` no refleja la realidad |
| Pares con más artículos compartidos | ukraine ↔ ukraine-war (106), gaza-war ↔ israel-palestine (72), iran-conflict ↔ trump-presidencies (60), iran-conflict ↔ peace-processes (52) | — |
| Tipos de evento distintos | **302**; los 20 más usados cubren el 72 %; 113 tipos se usan < 5 veces | `diplomatic` y `diplomacy` conviven; no hay vocabulario |
| Tags de tracker | 729, de los que 626 se usan una sola vez | los tags no funcionan como vocabulario |
| Eventos con al menos una URL de fuente | 16 171 (77 %) | la URL es la mejor señal para agrupar |
| Relaciones tipadas (`related`) | definidas en `tracker-config.ts`, **usadas por 0 trackers** | — |
| `ai.relatedTrackers` (sin tipo) | 129 trackers; 97 tienen exactamente 5; 4 referencias a slugs inexistentes | relleno mecánico del init |
| `series` / `aggregate` | 11 / 0 trackers | — |

Ejemplo: el artículo de NPR del 2 de mayo sobre la contrapropuesta iraní de 14 puntos respalda eventos en `iran-conflict`, `iran`, `peace-processes`, `trump-presidencies` y `global-recession-risk`, con títulos como "Iran Submits 14-Point Peace Proposal to US via Pakistan" y "Iran Submits 14-Point Counter-Proposal; Trump Calls Himself Dissatisfied". Son cinco escrituras, cinco gastos de cuota del modelo y cinco versiones que pueden contradecirse.

## 3. Qué existe hoy y se reutiliza

| Pieza | Dónde | Papel en la ontología |
|---|---|---|
| Relaciones tipadas `related: [{slug, relation}]` con `predecessor, successor, context, parallel, component, continuation` | `src/lib/tracker-config.ts` (`RelatedTrackerSchema`) | se adopta tal cual para Tracker ↔ Tracker |
| `series` (`mx-presidencies`, `israel-palestine`…) | `tracker-config.ts` | se mantiene; equivale a "parte de una serie ordenada" |
| `aggregate` + `geoPath` / `geoSecondary` / `country` | `tracker-config.ts`, `src/lib/data.ts`, `geo-utils.ts` | jerarquía geográfica; `country` pasa a enlazar una entidad Estado |
| Gazetteer (puntos, centros, países, alias multilingües) | `src/lib/gazetteer.ts`, `country-names.ts` | semilla de las entidades Lugar y del extractor determinista |
| Dossier (Wikidata SPARQL, Nominatim, `trackersForCountry`) | `src/lib/dossier.ts` | ya habla con Wikidata; la página de entidad lo reutiliza |
| Tabla fija de tiers | `src/lib/source-tiers.ts` (#419) | dominio → medio; ayuda a decidir qué copia de un evento es la canónica |
| Linter de eventos nuevos | `scripts/lib/event-lint.ts` (#419) | se añaden reglas de tipo y de duplicado entre trackers |
| Dedupe de IDs dentro de un tracker | `scripts/dedupe-event-ids.ts` (#406) | el agrupamiento entre trackers es el paso siguiente |
| Brief de hermanos por solapamiento de palabras | `scripts/generate-sibling-brief.ts` | desde ON-02 pone primero los `related` tipados (con su relación) y descarta slugs inexistentes; en la fase 4 pasa a vecinos del grafo |
| Verificación de alto impacto | `src/lib/event-verification.ts` (#532) | un suceso con 2 fuentes independientes en trackers distintos se verifica entre ellos |

## 4. Modelo

```
                    related{parallel|component|context|predecessor|successor|continuation}
        Tracker ───────────────────────────────────────────────────────────── Tracker
          │  focus (entidades centrales del tracker)                               │
          │                                                                         │
          │ contiene                                                                │ contiene
          ▼                                                                         ▼
     Evento local  ── sameAs ──►  Suceso (canónico, hp_…)  ◄── sameAs ──  Evento local
          │                          │       │
          │ type ─► TipoDeEvento      │       ├── actor{agente|objetivo|mediador} ─► Entidad (Q…)
          │                          │       ├── lugar ─────────────────────────────► Entidad Lugar (Q…)
          │                          │       └── fuentes (unión, con tier de la tabla)
          │                          │
          │                          └── causa / responde_a / parte_de / sigue_a ─► Suceso
          ▼
     fuentes, media, status (como hoy)

     Entidad ── miembro_de / dirige / ubicado_en ──► Entidad      (de Wikidata, no se edita a mano)
```

### Clases

| Clase | Qué es | ID | Dónde vive |
|---|---|---|---|
| **Tracker** | una historia o tema que se sigue | `slug` (como hoy) | `trackers/{slug}/tracker.json` |
| **Evento local** | cómo cuenta un tracker un hecho: su título, su detalle, su era | `{slug}/{id}` (como hoy) | `trackers/{slug}/data/events/*.json`, `timeline.json` |
| **Suceso** | el hecho del mundo, independiente de quién lo cuente | `hp_{YYYYMMDD}_{hash6}` | `ontology/happenings/{YYYY-MM}.json` |
| **Entidad** | persona, organización, Estado, grupo armado, lugar o concepto | QID de Wikidata (`Q794` = Irán); `x_{slug}` solo si no existe en Wikidata | `ontology/entities/{tipo}.json` |
| **Tipo de evento** | vocabulario controlado de ~20 tipos en 2 niveles | `conflict.assault`, `diplomacy.agreement`… (o el grupo, `diplomacy`) | `ontology/event-types.json` |
| **Tema** | vocabulario controlado que reemplaza a los 729 tags | `nuclear-weapons`, `migration`… (nombre en el grafo: `topic:<id>`) | `ontology/topics.json` (ON-03) |

El Evento local **no se mueve ni se reescribe**: gana campos opcionales (`happening`, `actors`, `place`); `typeId` ni siquiera se escribe, se deriva en el build del texto de `type` (ON-01, §4). Así la migración es aditiva, el sitio sigue funcionando en cada paso y la traducción (#404) no se toca.

### Relaciones

| Relación | Entre | Tipo | Quién la crea |
|---|---|---|---|
| `related` | Tracker → Tracker | `parallel`, `component`, `context`, `predecessor`, `successor`, `continuation` | automático (O5): `suggest-related.ts` a partir de artículos compartidos, con umbral, auditoría y reversión; lo que escribe una persona se respeta |
| `sameAs` | Evento local → Suceso | — | agrupador determinista (§6.3); el modelo solo propone |
| `actor` | Suceso → Entidad | `agent` (quien actúa), `target` (sobre quien), `mediator`, `mentioned` | extractor (§6.2) |
| `place` | Suceso → Entidad Lugar | — | gazetteer y coordenadas de `map-points` |
| `causes`, `respondsTo` | Suceso → Suceso | — | reglas sobre el título (ON-12) |
| `partOf`, `follows` | Suceso → Hilo, Suceso → Suceso | — | no se guardan: las da el hilo del que el evento es parte (`src/lib/ontology/threads.ts`, entrega 5.2 del plan del lector diario) |
| `focus` | Tracker → Entidad | `primary`, `secondary` | derivado: entidades con más sucesos en el tracker; editable |
| `memberOf`, `leaderOf`, `locatedIn` | Entidad → Entidad | — | Wikidata (P463, P35/P6, P131/P17), cacheado |

### Vocabulario de tipos (O3 decidido; **hecho en ON-01**)

El dueño decidió O3 el 2026-12-14: vocabulario propio de ~20 tipos alineado con PLOVER, **sin tocar el texto original de `type`**. Está en `ontology/event-types.json`: 22 tipos en 11 grupos más `other`, cada uno con etiqueta en en/es/fr/pt, una definición corta y los códigos PLOVER que le corresponden (los 16 de PLOVER tienen un tipo; ciencia, cultura, salud, desastres y sociedad no tienen código porque PLOVER no los cubre).

| Tipo | Etiqueta (es) | PLOVER | Definición |
|---|---|---|---|
| `conflict.assault` | Ataque | ASSAULT | Use of armed force: attacks, air or missile strikes, battles, bombings, shelling, shootdowns, killings, massacres, terror attacks. |
| `conflict.mobilize` | Movimiento militar | MOBILIZE, THREATEN | Military posture without reported combat: deployments, buildups, exercises, operations, weapons tests, explicit threats of force. |
| `conflict.coerce` | Coerción | COERCE | Coercion by security forces short of battle: crackdowns, raids, seizures, blockades, detentions, kidnappings, repression, censorship. |
| `conflict.ceasefire` | Desescalada | RETREAT, CONCEDE | De-escalation: ceasefires, truces, withdrawals, surrenders, prisoner or hostage releases. |
| `diplomacy.agreement` | Acuerdo | AGREE, COOPERATE | Agreements and cooperation between states or parties: treaties, accords, peace deals, alliances, accessions, partnerships. |
| `diplomacy.talks` | Negociaciones | CONSULT | Diplomatic contact: negotiations, summits, meetings, official visits, mediation. |
| `diplomacy.statement` | Declaración | ACCUSE, REJECT, REQUEST, SUPPORT | Public positions of governments and officials: statements, reactions, accusations, demands, rejections, expressions of support. |
| `diplomacy.sanction` | Sanción | SANCTION | Punitive non-military measures between states: sanctions, embargoes, punitive tariffs, expulsions, severed ties. |
| `politics.election` | Elección | — | Elections, referendums, campaigns, primaries and their results. |
| `politics.government` | Gobierno | — | Domestic politics and power: appointments, resignations, cabinets, leadership changes, coups, party politics, scandals. |
| `politics.policy` | Política pública | — | Laws and public policy: legislation, decrees, regulation, reforms, constitutional changes, government programmes. |
| `politics.protest` | Protesta | PROTEST | Protests, demonstrations, labour strikes, riots, civil unrest, resistance movements. |
| `legal.judicial` | Judicial | — | Justice and law enforcement: court rulings, trials, charges, indictments, investigations, criminal arrests, corruption cases. |
| `economy.finance` | Economía | — | Economy and finance: markets, prices, inflation, interest rates, budgets, investment, company results, economic forecasts. |
| `economy.trade` | Comercio y suministro | — | Trade and supply: trade deals, tariffs, shipping, energy and commodity supply, supply-chain and infrastructure disruption. |
| `humanitarian.crisis` | Humanitario | AID | Civilian harm and relief: casualty tolls, displacement, refugees, famine, aid delivery, evacuations, human-rights abuses. |
| `disaster.hazard` | Desastre | — | Natural hazards and accidents: earthquakes, storms, floods, wildfires, droughts, landslides, explosions, outages, environmental damage. |
| `health.outbreak` | Salud | — | Public health: disease outbreaks, case counts, variants, lockdowns, vaccination campaigns, health advisories. |
| `science.research` | Investigación | — | Science: discoveries, breakthroughs, studies, publications, experiments, clinical trials, regulatory approvals of products. |
| `science.technology` | Tecnología | — | Technology and engineering: launches, missions, product releases, technical milestones, infrastructure and energy projects. |
| `culture.event` | Cultura y deporte | — | Culture, entertainment and sport: concerts, tours, albums, films, awards, records, matches, tournaments, qualifications. |
| `society.social` | Sociedad | — | Society and history: social issues, religion, migration, crime, commemorations, public controversies, historical developments. |
| `other` | Otro | — | None of the types above fits, or the raw type is too generic to classify (for example 'update' or 'event'). |

**Diferencia deliberada con el plan original: no hay backfill.** El plan decía escribir `typeId` en cada evento. ON-01 no reescribe ningún archivo de eventos: `ontology/event-types.json` lleva un mapa `aliases` del texto crudo normalizado (minúsculas, sin espacios sobrantes) a un id, y `src/lib/ontology/event-types.ts` (`typeIdFor`, `resolveTypeId`) deriva `typeId` en el build. Así no hay diff de 21 000 eventos, ni conflictos con los bots que escriben esos archivos cada 15 minutos, ni nada que traducir, y corregir un mapeo es cambiar una línea del mapa.

**Dos niveles en el mapa.** Un alias apunta a un tipo (`protest` → `politics.protest`) o, cuando el texto crudo es demasiado amplio para un solo tipo de su grupo, al grupo (`diplomatic` → `diplomacy`, `political` → `politics`): el modelo reparte esos casos entre varios tipos del mismo grupo y ninguno pasa el umbral, pero el grupo sí.

**Cómo se pobló (O5, sin revisión humana).** `scripts/ontology/map-event-types.ts` hace una pregunta `choice` al modelo de decisión compartido (Strands Decider v2 E2B) por cada texto crudo sin alias; el estado es el texto y tres títulos de ejemplo del corpus (de trackers distintos cuando los hay) y los criterios son los 23 tipos con su definición. Con confianza ≥ 0.6 se acepta el tipo; si no, y el grupo del tipo elegido suma ≥ 0.6 de la probabilidad, se acepta el grupo; si no, el alias es `other` y la decisión queda en `lowConfidence` de `ontology/event-types-audit.json` con el top 2. Todas las decisiones (con modelo, revisión, ejemplos y las cinco opciones más probables) están en ese archivo. El script es idempotente: solo pregunta lo que no tiene alias (`--retry-low` vuelve a preguntar los `other`, `--dry-run` solo lista), y un alias escrito a mano no se toca.

**Resultado del 2026-12-14** (21 188 eventos, 303 textos crudos distintos; `other` ya era un id):

| | Textos crudos | Eventos |
|---|---|---|
| Tipo aceptado con confianza ≥ 0.6 | 138 (45.7 %) | 9 790 (46.2 %) |
| Grupo aceptado (tipo < 0.6, grupo ≥ 0.6) | 37 (12.3 %) | 7 643 (36.1 %) |
| `other` por confianza baja | 127 (42.1 %) | 3 754 (17.7 %) |
| `other` como texto crudo | 1 | 1 |

303 textos crudos → 27 ids distintos (21 tipos, 5 grupos y `other`; `conflict.mobilize` no lo eligió ningún texto). Los `other` más grandes son textos que los trackers usan con sentidos distintos (`milestone` 639: récords de K-pop, satélites, zapatillas; `legal` 451, confianza 0.57; `social` 198; `security` 176; `controversy` 155; `battle` 134, cuyos ejemplos son conmemoraciones). Es el límite de mapear por texto crudo y no por evento: `military` (3 522) va entero a `conflict.assault` aunque incluya despliegues. Por eso la insignia de la página de evento y del feed móvil muestra la etiqueta del **grupo** ("Conflicto"), que es correcta para todos, y deja el tipo y el texto crudo en el tooltip.

**Dónde se usa.** `typeId` en `public/api/v1/events/*.json`, `trackers/*.json` y `search-index.json` (`scripts/generate-api.ts`); en la salida de eventos del MCP (`get_tracker_events`, `search_events`); insignias de tipo de la página de evento y del feed móvil. `event-lint.ts` avisa (`unmapped-type`, nunca error) cuando un evento nuevo trae un texto sin alias, para que la siguiente corrida del script lo mapee. Pendiente: filtro por tipo en el timeline (fase 3) y, si `other` resulta molesto, mapear por par (tracker, texto) en vez de por texto.

## 5. Formatos

- **Esquemas Zod** en `src/lib/ontology/` (`EntitySchema`, `HappeningSchema`, `EventTypeSchema`, `TopicSchema`), con tests, igual que `schemas.ts`.
- **Archivos** en `ontology/`, fragmentados para que los diffs y los conflictos de los bots sean pequeños: entidades por tipo, sucesos por mes, vocabularios en un archivo cada uno.
- **Índices de build** (no se commitean): `public/api/v1/graph/` con `entities.json`, `happenings/{YYYY-MM}.json`, `trackers/{slug}.json` (vecinos, entidades foco, sucesos compartidos). Mismo patrón que `generate-api.ts`.
- **JSON-LD** en las páginas de evento y de entidad con `schema.org/Event` y `sameAs` a Wikidata (SEO).
- **D1 opcional, no en v1**: la spec de abril lo ponía en el centro, pero el sitio es estático, la cuenta de Cloudflare ni siquiera tiene `CLOUDFLARE_ACCOUNT_ID` configurado y los índices caben en JSON (estimado < 5 MB para 21 k eventos). Si más adelante hace falta consultar en vivo, el Worker puede cargar esos JSON.

## 6. Cómo se puebla

### 6.1 Vocabularios y relaciones de tracker (sin modelo)

1. `scripts/ontology/map-event-types.ts` (**hecho en ON-01**): cuenta los tipos crudos del corpus y, por cada uno sin alias, hace una pregunta `choice` al modelo de decisión compartido; escribe `aliases` en `ontology/event-types.json` y cada decisión en `ontology/event-types-audit.json` (§4).
2. `scripts/ontology/suggest-related.ts` (**hecho en ON-02**): por cada par de trackers no draft cuenta los artículos que citan los dos (particiones de eventos y eras de `timeline.json`; URL sin esquema, `www`/`m.`, parámetros de rastreo ni barra final; fuera los ids de Google News, wikis, blogs en vivo, portadas y secciones). Con ≥ 5 artículos escribe la relación en `related` de los dos `tracker.json`, sin pasar por revisión humana (O5), con reglas fijas:
   - misma `series` y uno es el hub → el hub lista al otro como `component`; el miembro lista al hub como `context`;
   - misma `series`, `order` consecutivo y el primero tiene `endDate` ≤ `startDate` del segundo → `predecessor` / `successor` (sin las dos señales no adivina un orden);
   - mismo `domain`, fechas solapadas e inicios a ≤ 365 días → `parallel`;
   - todo lo demás → `context`.
   Entrada `{slug: X, relation: R}` en el tracker T se lee "X es el R de T". Cada decisión queda en `ontology/related-audit.json` (par, artículos compartidos, cobertura, tres ejemplos, relación escrita en cada lado y por qué), con los pares de 3–4 artículos listados como casi-candidatos sin aplicar. Para deshacer: `ontology/related-overrides.json` rechaza un par para siempre, y `--revert` quita todo lo que el script escribió. Una entrada escrita o editada por una persona no se toca y el par queda como `declared`. Correr dos veces sobre los mismos datos no cambia nada. Por ahora se corre a mano (`npx tsx scripts/ontology/suggest-related.ts`, `--dry-run` para ver sin escribir); programarlo como job semanal que commitea con `push-state.sh` queda pendiente.
3. `scripts/ontology/assign-topics.ts` (**hecho en ON-03**): vocabulario de 77 temas en `ontology/topics.json` (etiquetas en/es/fr/pt, definición, dominios esperados y `aliases`, las formas normalizadas de tag que señalan el tema). Se derivó de los 729 tags agrupados por frecuencia y los dominios, y se podó con reglas fijas (`scripts/lib/topics.ts`): la geografía no es tema, las entidades tampoco (solo quedan como alias), las variantes se funden, un tema debe poder aplicarse a ≥ 2 trackers, los dominios no son temas, los tags comodín no son temas, ≤ 80 en total. Cada tracker no draft recibe 2–6: preselección por tags, texto y dominio; una pregunta `noul` por candidato al modelo de decisión local; se queda lo que tiene p ≥ 0.6, con tope 6 y relleno hasta 2 con los más probables. `ontology/topics-audit.json` guarda probabilidades, señales y regla de cada tracker (y sirve de caché: con las mismas entradas no se pregunta otra vez) más el destino de cada tag. Lo que edita una persona se respeta; `--revert` quita lo escrito. Los `tags` no se tocan (el light scan los usa).
4. `ai.relatedTrackers` pasa a calcularse a partir de `related` y del grafo; deja de escribirse a mano. ON-02 hace la mitad: el brief de hermanos del nightly pone primero los `related` tipados y descarta los slugs que no son trackers construidos (las 4 referencias colgantes: `ceuta-schengen-crisis` → `morocco-spain-relations`, `eu-migration-policy`, `italy-politics`; `libya-conflict` → `sahel-crisis`). Los `tracker.json` conservan esas entradas hasta que se decida borrar `ai.relatedTrackers`.

### 6.2 Entidades (determinista primero, modelo después)

1. **Semilla**: los países (`country-names.ts` cubre hoy 54; se completa a los ~195 Estados con su QID de Wikidata por código ISO), los lugares del gazetteer con QID cuando Wikidata lo tenga, y una lista curada de ~150 actores frecuentes (jefes de Estado, gobiernos, ejércitos, grupos armados, organismos) con alias en en/es/fr/pt traídos de Wikidata.
   **Hecho en ON-04** (`scripts/ontology/build-entity-catalog.ts`, esquemas en `src/lib/ontology/schemas.ts`): 509 entidades con QID en `ontology/entities/{states,persons,organizations,armed-groups,places}.json` — 202 Estados (todo ítem con código ISO 3166-1 alfa-2 no disuelto que sea Estado soberano, esté en `country-names.ts` o sea DK, NL, HK, MO, GL, EH o Kosovo; etiquetas, alias y gentilicios P1549 en los 4 idiomas), 187 actores y 120 lugares. Los actores no son una lista escrita a mano: salen del corpus (secuencias de palabras con mayúscula en el `detail` de los eventos, sin cargos ni gentilicios delante, en ≥ 2 trackers y ≥ 12 eventos; los 900 términos más frecuentes) y se resuelven con la búsqueda de entidades de Wikidata. Esa búsqueda se hace a través del servicio SPARQL (`wikibase:mwapi` EntitySearch, que llama a `wbsearchentities` del lado de Wikidata) porque la API de acción responde 429 a las IP de salida compartidas. Reglas fijas de aceptación (`scripts/ontology/lib/actor-resolve.ts`): clase por la raíz más cercana de P31/P279 (persona, grupo armado, organización, lugar; medios de comunicación, eventos y operaciones quedan fuera), no ser una clase, mínimo de sitelinks, que el término sea etiqueta, alias, sigla exacta o iniciales, o apellido, y que los países que Wikidata da para el ítem aparezcan en los eventos del término (así "Rubio" no es el pueblo de Rubió ni "IDF" Île-de-France). Cada decisión queda en `ontology/entities/audit/actors.json`; `ontology/entities/overrides.json` rechaza o fija un término para siempre (O5), y las respuestas de Wikidata quedan en `ontology/entities/cache/wikidata.json`, así que `--offline` reconstruye el catálogo igual sin red.
2. **Extractor determinista** (`scripts/ontology/extract-entities.ts`): coincidencia de alias con límites de palabra sobre título y detalle, igual que `geoparse()` de `gazetteer.ts`, más reglas de rol simples (sujeto del título → `agent`). Sin red y reproducible.
3. **Propuestas del modelo, aceptadas automáticamente (O5)**: en el nightly y en el act del hourly, el prompt recibe las entidades foco del tracker con sus alias, escribe `actors` con IDs del catálogo y puede proponer entidades nuevas. No hay cola de revisión humana: un paso determinista acepta la propuesta si resuelve a un QID de Wikidata (etiqueta o alias exacto, tipo compatible) y aparece en ≥ 2 eventos con fuentes independientes; si no resuelve, entra como `x_…` solo con ≥ 3 eventos; lo demás se rechaza. Cada aceptación y rechazo va a `ontology/entities/audit/{YYYY-MM}.json` con la propuesta, la regla que decidió y el run que la produjo; `--revert <run>` quita lo que entró en ese run, y una lista de rechazos fijos evita que vuelva.
4. **Backfill** de los 20 925 eventos con el extractor determinista: cero cuota. El modelo solo trata lo que queda sin entidades y es reciente.

   **Hecho en ON-05, con un cambio respecto a lo escrito arriba**: el backfill **no** escribe `actors`/`place` dentro de los archivos de eventos. Las referencias van a `ontology/event-entities/{tracker}.json` (id del evento → `entities` con QIDs en orden de aparición, `agent` cuando una entidad abre el título, `place` del gazetteer con su QID si lo tiene), una línea por evento. Motivo: los ~20 000 eventos viven en archivos que reescriben a diario el nightly, el act del hourly y el traductor; un campo nuevo en cada uno era un diff de miles de archivos ahora y ruido de fusión después, y la traducción compara la estructura de cada archivo con el inglés. Un archivo aparte por tracker se regenera entero en segundos (`npx tsx scripts/ontology/extract-entities.ts`, sin red ni cuota) y no toca ningún dato de tracker.
   Extractor (`scripts/ontology/lib/entity-extract.ts`): alias del catálogo en 4 idiomas, gentilicios y apellidos, con límites de palabra y diacríticos plegados, la coincidencia más larga primero, y reglas fijas de precisión: siglas solo en mayúsculas (y de dos letras solo UN, EU, AU), una forma que comparten dos entidades no se usa, una palabra que el corpus escribe más en minúscula que en mayúscula no es nombre, un apellido solo cuenta con el nombre completo en el mismo evento o si fue el término del corpus que llevó a esa persona al catálogo ("Trump"), un nombre de pila distinto delante es otra persona ("Frank Rubio"), "Georgia", "Jordan", "Chad"… necesitan corroboración (el país del tracker o un gentilicio), "New Mexico" no es México, y un lugar seguido de un medio ("Middle East Eye", "Times of India") o de un nombre propio no cuenta. `ontology/entities/overrides.json` → `dropSurfaces` retira formas concretas ("Gaza" para Gaza City, "Senate" para el Senado de EE. UU.). Resultado sobre main del 2026-12-14: **91.4 % de los 21 187 eventos con al menos una entidad** (19 365), 15 563 con lugar. **Precisión 99.0 %** (720 de 727 entidades extraídas) en una muestra de 200 eventos etiquetada a mano (`ontology/event-entities/sample-labelled.json`, los 200 eventos de menor sha1 de `tracker/id`; los 7 errores llevan nota); `npx tsx scripts/ontology/sample-entities.ts` la recalcula y un test comprueba que la muestra describe los archivos commiteados.

### 6.3 Sucesos (agrupar los duplicados entre trackers)

1. **Candidatos**: eventos de trackers distintos que comparten al menos un artículo normalizado y caen a ±2 días (la misma ventana que usa el dedupe del nightly).
2. **Confirmación**: similitud de títulos (palabras significativas compartidas, la misma medida que `sameFinding` de #413) y entidades compartidas. Si las dos señales coinciden, se agrupan automáticamente; si solo una, **no** se agrupan y el par queda en el registro de auditoría como candidato (sin revisión humana, O5), visible en la métrica de `/metrics/`.
3. **Canónico**: el suceso toma la fecha más temprana bien soportada, la unión de fuentes (con tier de la tabla fija) y el título de la copia con mejor fuente. Cada evento local guarda `happening: "hp_…"` y conserva su propio título y detalle.
4. **En la ingesta**: antes de escribir un evento, el agente recibe los sucesos de las últimas 72 h de los trackers vecinos. Si el hecho ya existe, enlaza (`happening`) y solo escribe lo específico de su tracker. Es el cambio que más cuota ahorra.
5. **Lint**: regla nueva `duplicate-happening` en `event-lint.ts`: un evento nuevo que comparte artículo con otro tracker y no enlaza el suceso es un aviso; tras dos semanas, error.

**Hecho en ON-06** (`scripts/ontology/build-happenings.ts`, reglas en `scripts/ontology/lib/happenings.ts`), medido sobre main del 2026-12-14:

- **Candidatos**: eventos de dos trackers que citan el mismo artículo (`articleKey` de ON-02) a ±2 días. Un artículo citado por más de 6 eventos es un resumen (el parte diario de la ONU, el de ISW) y no cuenta.
- **Confirmación**: los títulos tienen que coincidir (`titleOverlap` de #413): solapamiento ≥ 0.6 con ≥ 3 palabras comunes, o ≥ 0.5 con ≥ 4 el mismo día, o ≥ 0.4 con ≥ 4 y un actor (persona, organización o grupo armado) en los dos títulos, el mismo día. Las entidades solas **no** sirven de segunda señal: dos eventos de Gaza del mismo día que citan un mismo resumen comparten Israel, Hamás y Gaza y cuentan hechos distintos (Jaccard 0.4–0.7 en pares falsos). Ningún suceso junta dos eventos del mismo tracker ni pasa de 2 días.
- **Resultado**: 236 sucesos con 509 eventos. El campo `happening` (O1) se escribió en esos 509 eventos de 449 archivos por empalme (`json-splice`): cada archivo cambia solo en la coma y la línea nuevas, y un archivo cuyo empalme no se puede probar igual al JSON esperado no se escribe. `ontology/happenings/{YYYY-MM}.json` guarda cada suceso (fecha más temprana, título de la copia con mejor tier, miembros, unión de fuentes, artículos que los unieron); `ontology/happenings/audit.json` lista los 597 pares con una sola señal, los 13 conflictos y los rechazados; `ontology/happenings/overrides.json` rechaza un par para siempre; `--revert` quita todos los campos y archivos generados. La métrica va a `public/_metrics/happenings.json` (el panel de `/metrics/` es de otro PR).
- **Precisión**: 0 agrupaciones falsas en 100 sucesos revisados a mano (`ontology/happenings/sample-checked.json`). La primera revisión encontró una (una amenaza del 7 de mayo agrupada con el colapso de la tregua del 8); quedó rechazada en `overrides.json` y la muestra se volvió a sacar. Con las reglas del 2026-12-22 (T3) entraron 63 sucesos nuevos en la muestra: 2 juntaban hechos distintos (dos ataques de días seguidos en el Líbano; un balance de la tregua y una declaración de Netanyahu). Están en `pairs-read.json` como distintos y la muestra se volvió a sacar.
- **Cobertura: 30.6 % de los eventos duplicados, no el ≥ 90 % de §8.** La cifra de §2 cambió con los datos (hoy 2 183 eventos con la definición simple de URL, 1 662 con `articleKey`), y casi un cuarto de esos 1 662 no puede agruparse con estas reglas: 129 no tienen fecha de día y unos 270 solo comparten el artículo con eventos a más de 2 días. De los 1 263 restantes, la mayoría de los pares citan un mismo resumen y cuentan hechos distintos. "≥ 90 %" y "0 agrupaciones falsas" no se pueden cumplir a la vez con artículo + título + entidades; se priorizó la precisión (O5 publica sin revisión). Subir la cobertura sin perder precisión pide comparar el detalle de los eventos o que el modelo enlace el suceso al escribir (ON-07).

**Medida corregida (2026-12-22, T3 del plan del lector diario).** El denominador de §8 estaba mal: citar el mismo artículo no es contar el mismo hecho. Leídos uno por uno 240 pares de dos temas con artículo en común que las reglas dejaban fuera o en duda, 130 cuentan el mismo hecho y 110 no. Los veredictos están en `ontology/happenings/pairs-read.json` y mandan sobre reglas y enlaces (`cluster(…, read)`).

- **Meta nueva**: proporción de los pares que cuentan el mismo hecho que están agrupados, `estimatedCoverage` en `public/_metrics/happenings.json`; se calcula con los pares leídos y, para los no leídos, con la proporción medida en una muestra al azar (21 de 90, 23 %). Hoy 81.5 % (818 pares estimados, 667 agrupados); antes de leer, ≈ 71 %.
- **No hay umbral de texto que los separe**: comparar además el detalle llega, en el mejor corte, a 95 % de precisión para 40 pares más. Se prefirió leer.
- **Punto ciego**: repeticiones que citan artículos distintos. En un mes se encontraron entre 16 y 18 pares; 10 se leyeron y agruparon. El enlace que propone el agente (`happening`) se rechazaba en ese caso; ahora se acepta si los dos textos coinciden (`textAgreement` ≥ 0.4, regla `texts-agree`): los dos únicos rechazos por falta de artículo eran correctos.
- **Lo que se vigila cada semana**: `recent.unlinkedSameFactShare`, la proporción de eventos de los últimos 30 días que repiten a otro tema sin enlace (0.4 %; meta < 2 %).

### 6.4 Ingesta al escribir (2026-12-20, fase 6 del plan "fuentes, calidad, frescura, imágenes y grafo")

- **Al escribir, no el lunes**: el nightly (finalize) y cada job act del hourly corren `scripts/ontology/ingest-graph.ts` antes de su commit de datos: entidades (las mismas funciones de ON-05 sobre todo el corpus, aplicadas solo a los eventos tocados), tipo de evento (búsqueda de alias, sin modelo) y sucesos (el plan completo de ON-06, del que se escriben solo los sucesos con un evento tocado). Escribe solo `ontology/`; `resolve-rebase-conflicts.sh` fusiona por clave. Medido: de 0 de 142 eventos desde el 16-dic con entidades a 142 de 142 (133 con al menos una). `ontology-refresh.yml` sigue siendo la reconstrucción completa, reporta la deriva y un test con fixture comprueba que ambos caminos escriben los mismos bytes.
- **O1 revisada**: el campo `happening` ya no se escribe en los eventos (730 archivos lo perdieron por empalme, con sus 13 traducciones vigentes y sus hashes). La pertenencia vive solo en `ontology/happenings/` y se une al leer (`lib/corpus.ts`, `graph.ts` ya lo hacía, `arcs-node.ts`). Motivo: el campo era dato derivado dentro de archivos que reescriben tres bots, y cada cambio de suceso invalidaba la traducción del archivo. El agente sigue proponiendo con `happening`; `ingest-accept.ts` decide, lo registra en la auditoría y quita el campo.
- **Cola de candidatos** (`discover-entities.ts`, diario en `metrics-daily.yml`): nombres que el extractor no resuelve → `ontology/candidates/{YYYY-MM}.json`; con ≥ 3 eventos o en el título de un evento con fuente tier 1–2 se buscan en Wikidata (servicio de consultas, sin clave, caché) y se añaden a `ontology/entities/discovered.json` si `resolveTerm` y tres comprobaciones más (rango, clase excluida por encima, contexto de país) aceptan; cada alta en `ontology/candidates/audit.json`.
- **Tipos**: vocabulario en el prompt (`scripts/prompts/event-types.ts`), `unmapped-type` es error en eventos nuevos, y 77 tipos crudos revisados a mano salen de `other` (`ontology/event-types-reviewed.json`): 17.8 % → 5.9 % del corpus; `milestone` (649 eventos de cultura, espacio y ciencia) queda en `other`.
- **Integridad**: `tests/ontology-integrity.test.ts` y `tests/ci/ontology-writers.test.ts`; la auditoría de ingesta se compacta por mes con retención de 90 días (los enlaces aceptados se conservan).

## 7. Cómo se usa

| Superficie | Qué cambia | Fase |
|---|---|---|
| Página de evento | "También seguido en: …" con enlaces a las otras apariciones; JSON-LD `Event` | 3 |
| Página de tracker | "Trackers relacionados" con el tipo de relación (**ya en ON-02**, escritorio, 4 idiomas); "Actores clave" (entidades foco) | 1 / 3 |
| Página de entidad `/entity/{qid}/` (en/es) | línea de tiempo cruzada de todos los sucesos donde aparece, trackers que la siguen, datos de Wikidata (reutiliza el dossier) | 3 |
| Timeline del tracker | filtro por actor y por tipo de evento normalizado | 3 |
| Alertas | una alerta sobre una entidad avisa a todos los trackers que la tienen como foco (hoy solo al tracker que ganó el scoring) | 4 |
| Light scan | el scoring usa los alias de entidades en vez de tags sueltos (complementa a #543) | 4 |
| Brief de hermanos del nightly | vecinos del grafo en vez de solapamiento de palabras | 4 |
| Video y social | bonus por trackers del mismo arco el mismo día (la idea de la spec de abril) | 4 |
| API y MCP | `/api/v1/graph/…`; tools `get_entity`, `get_happening`, `related_trackers` | 3 |
| Búsqueda (Pagefind) | facetas por entidad y tipo | 4 |
| `/metrics/` | tasa de duplicados entre trackers y cobertura de entidades | 2 |

**Guarda de SEO**: una página de entidad solo se indexa si tiene ≥ 10 sucesos en ≥ 2 trackers; las demás llevan `noindex` y salen del sitemap, con la misma lógica que los trackers delgados de #531. Sin esto, miles de páginas casi vacías reactivan el riesgo de "scaled content abuse".

## 8. Fases y PRs

| PR | Fase | Qué | Esfuerzo | Depende | Hecho cuando |
|---|---|---|---|---|---|
| **ON-01** | 1 | **Hecho.** Vocabulario de tipos (303 → 22 tipos en 11 grupos + `other`) con `aliases` mapeados por el modelo de decisión; `typeId` derivado en el build (API, MCP, insignias), **sin backfill** de los archivos de eventos; regla de lint `unmapped-type` para eventos nuevos | M | O3 | 100 % de los eventos con `typeId` (cumplido: test de cobertura del corpus); 0 eventos nuevos con tipo sin alias en una semana (se mide con el aviso del lint) |
| **ON-02** | 1 | `suggest-related.ts` aplica `related` tipado automáticamente, con auditoría, rechazos y `--revert`; el brief de hermanos lo usa primero y descarta las 4 referencias colgantes; lista "Trackers relacionados" en el dashboard (4 idiomas) | S | — | cada par con ≥ 5 artículos compartidos tiene relación escrita, declarada o rechazada a propósito en `ontology/related-audit.json` (63 pares con la definición de artículo de ON-02, 2026-12-09) |
| **ON-03** | 1 | Vocabulario de temas que reemplaza tags; mapeo de los 729 | S | — | ≤ 80 temas; cada tracker con 2–6 |
| **ON-04** | 2 | Esquemas Zod de `ontology/`, catálogo semilla (países + gazetteer + ~150 actores) con QIDs y alias en 4 idiomas desde Wikidata | M | O2 | catálogo valida; ≥ 300 entidades con QID |
| **ON-05** | 2 | Extractor determinista + backfill de `actors`/`place` en los 20 925 eventos | M | ON-04 | ≥ 70 % de los eventos con al menos una entidad; precisión ≥ 90 % sobre una muestra etiquetada de 200 |
| **ON-06** | 2 | Agrupador de sucesos + `ontology/happenings/`; `happening` en eventos locales; métrica en `/metrics/` | M | ON-05 | ≥ 90 % de los 1 760 eventos duplicados agrupados; 0 agrupaciones falsas en una muestra de 100 |
| **ON-07** | 2 | Ingesta: prompts del nightly y del act reciben entidades foco y sucesos vecinos; propuestas aceptadas o rechazadas por umbral con auditoría (O5); regla `duplicate-happening` | M | ON-06 | en 2 semanas, < 2 % de eventos nuevos duplican un suceso existente (hoy 8.4 %) |
| **ON-08** | 3 | Índices de build `/api/v1/graph/…` + tools MCP | S | ON-06 | la API devuelve vecinos y sucesos; smoke de MCP verde |
| **ON-09** | 3 | Páginas de evento y tracker: "también en", actores clave, relacionados con tipo; JSON-LD | M | ON-08 | render tests; peso de la página de tracker sigue < 300 KB gz (#551) |
| **ON-10** | 3 | Páginas de entidad en/es con guarda de SEO | M | ON-08, O4 | solo las entidades sobre el umbral entran al sitemap; test de build |
| **ON-11** | 4 | Alertas por entidad, scoring del light scan con alias, brief de hermanos desde el grafo | M | ON-07 | fixture de #543 no empeora; una alerta sobre una entidad llega a todos sus trackers foco |
| **ON-12** | 4 | Video/social por arcos, facetas de búsqueda, relaciones entre sucesos (`causes`, `respondsTo`) | M | ON-09 | — |

Las fases 1 y 2 no cambian nada visible del sitio, salvo la lista "Trackers relacionados" que ON-02 añade al dashboard; la 3 es la primera que se ve de verdad. Orden posible: ON-02 y ON-03 en paralelo (archivos distintos), ON-01 cuando se decida O3; ON-04 → ON-05 → ON-06 en serie; ON-07 después de ver una semana de ON-06.

## 9. Métricas de éxito

| Métrica | Hoy | Meta |
|---|---|---|
| Eventos que duplican un hecho ya escrito en otro tracker | 8.4 % (1 760) | < 2 % en eventos nuevos |
| Tipos de evento | 302 (303 el 2026-12-14) | ~20 (+ aliases); tras ON-01: 27 ids (303 textos crudos); 82 % de los eventos en un tipo o grupo, 17.7 % en `other` |
| Pares con ≥ 5 artículos compartidos sin relación declarada | 39 de 68 (medición del §2); 0 de 63 tras ON-02 | 0 sin decisión |
| Eventos con al menos una entidad | 0 | ≥ 70 % |
| Cuota del modelo por hecho cubierto en N trackers | N escrituras | 1 escritura + N enlaces |

## 10. Riesgos

- **Curación automática sin revisión (O5)**: una relación, entidad o agrupación equivocada se publica sin que nadie la vea antes. Mitigación: umbrales conservadores (dos señales para agrupar, QID o varias apariciones para una entidad, reglas fijas que no adivinan un orden entre trackers), registro de auditoría con el motivo de cada decisión, reversión de un comando (`--revert`) y listas de rechazos fijos para que un error corregido no vuelva. La métrica a vigilar es la tasa de decisiones revertidas; si pasa del 5 % en un mes, se suben los umbrales.
- **Agrupaciones falsas**: dos hechos distintos que citan un mismo artículo de resumen. Mitigación: exigir dos señales (artículo + título o entidades); con una sola no se agrupa y el caso queda en la auditoría.
- **Extracción ruidosa**: alias ambiguos ("Georgia", "Jordan", "Chad"). Mitigación: mismas reglas que el gazetteer (prioridad al país del tracker, lista de palabras comunes), muestra etiquetada como en #543.
- **Diffs grandes en datos**: el backfill toca miles de archivos de eventos. Mitigación: scripts idempotentes con edición puntual (`json-splice` de #532), un PR por campo, regenerar en vez de resolver conflictos.
- **Cuota**: el modelo solo propone y solo sobre eventos nuevos; lo que entra lo decide un paso determinista; el backfill es determinista.
- **SEO**: páginas de entidad delgadas; guarda del §7.
- **Traducciones**: el título del suceso canónico es inglés; las páginas en/es usan el nombre de la entidad que trae Wikidata en cada idioma, sin pasar por el traductor.

## 11. Decisiones del dueño

Respuestas del dueño del 2026-12-09.

| # | Decisión | Opciones | Recomendación | **Decidido** |
|---|---|---|---|---|
| **O1** | ¿Identidad canónica de eventos? | (a) campo `happening` en los eventos locales, que no se mueven; (b) mover todos los eventos a un almacén global con "apariciones" por tracker | **(a)**: aditivo, no rompe páginas, traducciones ni bots; (b) solo si las superficies de la fase 3 lo piden | **(a)** campo `happening` en cada evento local |
| **O2** | ¿IDs de entidades? | QID de Wikidata; slugs propios | **Wikidata**: nombres en 4 idiomas, relaciones y datos gratis; `x_…` para lo que no esté | **QID de Wikidata** |
| **O3** | ¿Vocabulario de tipos? | propio de ~20 alineado con PLOVER; CAMEO completo (~300 códigos); dejarlo libre | **propio alineado con PLOVER**: cubre ciencia y cultura, que CAMEO no | **Propio de ~20 alineado con PLOVER** (2026-12-14, tras la explicación de abajo), conservando intacto el texto original de `type`. Implementado en ON-01 (§4) |
| **O4** | ¿Páginas públicas de entidad? | sí con guarda de SEO; solo internas (API/MCP); no | **sí con guarda**: las entidades con ≥ 10 sucesos en ≥ 2 trackers son contenido útil y enlazable | **Sí, con la guarda de SEO** del §7 |
| **O5** | ¿Quién crea entidades nuevas? | modelo directo; modelo propone + revisión semanal; solo humano | **propone + revisión**: igual que los trackers draft de #540 | **Todo automático**: sin revisión humana; umbrales de confianza, registro de auditoría y reversión fácil (§6.1, §6.2, §6.3, §10) |
| **O6** | ¿Almacén? | JSON en el repo + índices de build; D1 (spec de abril) | **JSON en el repo**: auditable, sin dependencia de Cloudflare; D1 solo si hace falta consulta en vivo | **JSON en el repo** |

### O3 explicado (decidido el 2026-12-14: vocabulario propio)

Cada evento tiene un campo `type` que dice de qué clase de hecho se trata. Hoy el modelo lo escribe libremente, y por eso hay **302 tipos distintos** para lo que en realidad son unas pocas clases. Por ejemplo, `diplomatic`, `diplomacy` y `Diplomatic` son tres tipos diferentes para la computadora, aunque signifiquen lo mismo; igual pasa con `military`, `attack` y `strike`. Consecuencia: un filtro "solo eventos diplomáticos" se pierde dos de cada tres, y no se puede contar ni comparar entre trackers.

Un **vocabulario** es una lista corta y fija de tipos (~20). Cada evento conserva su texto original en `type` y gana un campo nuevo `typeId` con el tipo de la lista: los tres de arriba pasan a `diplomacy.statement` (o el que corresponda) sin borrar lo que escribió el modelo. Las opciones son:

- **Vocabulario propio de ~20 tipos** (recomendado): lo hacemos nosotros, cubre también ciencia y cultura, y se alinea con PLOVER para poder compararnos con bases de datos de eventos.
- **CAMEO completo**: el estándar académico de ~300 códigos; muy detallado, pero pensado solo para política y conflicto, sin ciencia ni cultura.
- **Dejarlo libre**: no se hace nada; los 302 tipos siguen y el filtro por tipo de la fase 3 no se puede construir bien.

## 12. Qué cambia respecto a la spec de abril

- **Se mantiene**: entidades con alias y QID, "también en", página de entidad, bonus de arcos en video, integración con el prompt.
- **Cambia**: D1 deja de ser el centro (JSON + índices de build); las "relationships" entre trackers usan el campo `related` que ya existe en `tracker.json`; los "event-links" escritos a mano se sustituyen por sucesos agrupados automáticamente a partir de artículos compartidos, que es donde está el 8.4 % medido.
- **Se añade**: vocabulario de tipos (O3, ON-01) y de temas, métrica de duplicados, guarda de SEO, regla de lint, cifras de partida.
- **Cambia por O5**: la revisión humana de pendientes de la spec de abril desaparece; la curación es automática con umbrales, auditoría y reversión.
