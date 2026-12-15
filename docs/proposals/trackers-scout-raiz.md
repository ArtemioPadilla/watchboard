# Propuesta: solución de raíz para Scout y las historias ausentes

**Fecha:** 2026-12-09 · **Ítem:** E7 / E7-03 (#465). Decisión del dueño: "Ninguno por ahora" en trackers nuevos, y "revisar y proponer una solución de raíz elegante".

## Recomendación

Cambiar "cada detector abre su propio issue o borrador" por **una sola cola con tres salidas**:

1. **Integrar en un tracker existente** (la mayoría de los casos). Es automático y no gasta cuota extra: la historia entra como pista en el siguiente nightly de ese tracker.
2. **Borrador**: solo con un presupuesto semanal y la cuota bajo 70 %. Arranca en **0** por tu decisión "Ninguno por ahora".
3. **Expirar** sin intervención humana si nadie vuelve a ver la historia en 21 días.

Scout y el heavy scan dejan de crear issues y borradores por su cuenta. Solo **proponen** a la cola. Un script determinista (sin LLM) deduplica, enruta, ordena y expira, y mantiene **un único issue tablero** con casillas para aprobar.

Para los 20 issues abiertos: 13 se integran en trackers existentes, 1 es duplicado del borrador `papua-riots-2026`, 4 pasan a la cola y 2 se cierran porque la historia ya terminó (tabla al final).

## Diagnóstico: por qué se acumulan

Datos de `gh api repos/ArtemioPadilla/watchboard/issues?labels=scout&state=all`, al 2026-12-09:

| Hecho | Número |
| --- | --- |
| Issues de Scout desde el 9 de agosto | **55** |
| Cerrados como completados (con tracker creado) | 10, el último el **15 de octubre**; hoy existen 8 de esos trackers |
| Cerrados como "not planned", casi todos por el autocierre de 60 días | 25 |
| Abiertos | 20: es el **equilibrio** del autocierre (≈ 2.4 por semana × 8.5 semanas), no una pila que crezca sin fin |
| Propuestas desde el 15 de octubre que llegaron a tracker | **0 de 26** |
| Abiertos que se solapan con un tracker existente, según el propio Scout (campo "Overlapping Trackers") | 18 de 20 |
| Abiertos que mi revisión integra en un tracker existente (tabla al final) | 13 de 20 |
| Historias propuestas otra vez después de cerradas | Túnez ×3 (#256, #283, #393), padrón electoral de India ×2 (#313, #378), chips de IA ×2 (#349, #397) |
| La misma historia por dos detectores distintos | Papúa: issue de Scout #395 y borrador `papua-riots-2026` del heavy scan (#545) |

**Causas:**

1. **La única salida es la más cara.** Un tracker nuevo cuesta unos 120 turnos de Claude (init 40 + seed 80, `init-tracker.yml`), el equivalente a tres trackers del nightly. Además compite con el nightly en la ventana semanal, que llegó al **98 % el 6 de diciembre**. Nadie dispara `init-tracker.yml`, así que el autocierre de 60 días es quien decide de facto.
2. **El solape se detecta, pero no se usa.** Scout llena `overlappingTrackers` en casi todos los issues, pero su formato solo permite proponer un tracker *nuevo*. La salida correcta para la mayoría ("esto le toca a `chile`") no existe.
3. **La deduplicación es frágil y está repartida.** Scout deduplica en el prompt (leyendo `scout-coverage.txt`) y después por slug o por fecha y país, **solo contra issues abiertos**. No mira los cerrados, los borradores ni las decisiones del heavy scan. Por eso Túnez vuelve cada pocas semanas.
4. **Dos detectores con dos salidas.** Scout (LLM semanal con búsqueda web) abre issues. El heavy scan (`new_tracker`, #540) crea un borrador **y despacha el seed antes de que lo apruebes** (`hourly-scan.yml`, paso "Trigger seed job"), con lo que gasta cuota en un tracker que quizá rechaces.
5. **No hay presupuesto ni orden.** Veinte issues sueltos no dicen cuál importa más.

## Diseño: una cola, tres salidas

```
   Scout semanal (LLM, búsqueda web)  ─┐
   heavy scan: decisiones new_tracker ─┼─► story-queue (script determinista, diario, sin LLM)
   tú (candidato manual)               ─┘        │ 1. deduplicar contra la cola + lápidas de 90 días
                                                 │ 2. enrutar contra trackers active/archived/draft
                                                 │ 3. ordenar · 4. expirar · 5. presupuesto
                                                 ▼
             ┌──────────────── integrar → pista en review-manifest del tracker X (nightly)
             ├──────────────── borrador → init-tracker.yml (status draft); seed solo al aprobar
             └──────────────── expirar  → lápida (evita que vuelva a proponerse)
                     │
                     └─► 1 issue tablero "Cola de trackers" (se reescribe; casillas para aprobar o descartar)
```

**Piezas:**

| Pieza | Qué hace | Reutiliza |
| --- | --- | --- |
| `scripts/lib/story-queue.ts` (puro, con tests) | `dedupe`, `route`, `rank`, `expire`, `renderDashboard` | `buildKeywordIndex` / `scoreCandidate` (`src/lib/keyword-match.ts`), `geoparse` (`src/lib/gazetteer.ts`), `levelOf` (`scripts/metrics/quota.ts`) |
| Estado `scripts/state/story-queue.json` (o donde lo ponga ADR-0005) | Candidatos con `sightings[]`, `status` (`queued`, `folded`, `drafted`, `expired`, `rejected`) y lápidas de 90 días | Un solo escritor: el job de la cola (regla de ADR-0004) |
| Job `queue` en `tracker-lifecycle.yml`, diario | Lee las decisiones `new_tracker` de `public/_hourly/heavy-triage.json` y la salida de Scout, aplica la cola, actualiza el tablero | Sustituye a "Create GitHub Issues for candidates" y "Close stale scout proposals" |
| Scout | El prompt no cambia; la salida va a la cola en vez de a issues | `--json-schema` actual |
| Heavy scan | `new_tracker` deja de crear el tracker: la decisión ya queda registrada en `heavy-triage.json` | Se elimina la rama `new_tracker` del `act` (agente de 80 turnos, marcar borrador, issue y seed) |
| Aprobación | Marcar la casilla en el tablero (`issues: edited`) despacha `init-tracker.yml` con `status: draft`. El seed y el deploy corren al pasarlo a `active` | `init-tracker.yml` (lo tiene d-shock), `draft-tracker.ts` |

**Reglas (fijas en código, calibradas con la tabla de migración como fixture, como `tests/scan-scoring.test.ts`):**

- **Dedupe:** es la misma historia si coinciden el país y la fecha de inicio (±10 días), o si la similitud Jaccard de tokens del nombre y el tema es ≥ 0.5. Repetirla suma un avistamiento, no crea otra entrada. Una historia que coincide con una lápida no vuelve a la cola salvo que acumule 3 avistamientos nuevos.
- **Enrutar (integrar):** se puntúa nombre + tema contra el índice de palabras clave de cada tracker no archivado (el mismo `scoreCandidate` del light scan), con el veto de hermanos y con el país del gazetteer. Si el mejor resultado es ≥ 0.5 y contiene una entidad ancla del tracker, se integra ahí.
  - **Qué significa integrar:** `generate-review-manifest.ts` agrega la historia a `review-manifest.json` de ese tracker como `storyHints` durante sus 2 siguientes runs del nightly. El tracker la investiga con el presupuesto de turnos que ya tenía.
  - Si el tracker es histórico con intervalo largo, la pista se cuenta como un "evento" para la escalera de `updatePolicy`, de modo que corra en el siguiente nightly.
- **Orden:** `puntaje = Σ avistamientos × confianza × (1 + fuentes tier ≤ 2) × 0.5^(días desde el último avistamiento / 7)`.
- **Expirar:** sin avistamientos en 21 días pasa a `expired` y deja lápida. Sustituye al autocierre de 60 días.
- **Presupuesto:** variable `TRACKER_DRAFTS_PER_WEEK`, **0 por defecto**. Con N > 0, la cola propone en el tablero los N primeros, y solo si `public/_metrics/quota.json` está en nivel `ok` con uso < 0.70 (el umbral de tu opción en E7).
- **Vía rápida para "momento shock" (D-03):** un candidato con puntaje ≥ 0.95, al menos 2 fuentes tier ≤ 2 y avistamientos en 2 scans en 6 h avisa al chat de ops en el momento. No crea nada solo: tú marcas la casilla. Encaja con las plantillas de D-03 que prepara d-shock.

**Menos piezas que hoy:**

| Hoy | Propuesta |
| --- | --- |
| 2 detectores con 2 salidas (issues / borrador + seed) | 2 detectores, **1 salida** (la cola) |
| Deduplicación en el prompt + por título/fecha contra issues abiertos | 1 función con tests, contra todo (cola, lápidas, trackers) |
| Issue creator inline (~120 líneas de JS en YAML) + autocierre de 60 días | 1 script con tests y 1 issue tablero |
| Rama `new_tracker` del heavy scan: agente de 80 turnos + issue + seed antes de aprobar | Se elimina; el borrador lo crea `init-tracker.yml` solo al aprobar |
| ~20 issues abiertos | 1 issue |

## Migración de los 20 issues abiertos

Revisé cobertura con `grep` sobre `trackers/*/data/events/2026-1[0-2]-*.json`. Al migrar, cada issue se cierra con un comentario que enlaza al tracker o al tablero. Los de "Cola" entran a la cola con sus fechas originales (es probable que expiren pronto salvo que reaparezcan).

| # | Candidato | Salida | Tracker / motivo |
| --- | --- | --- | --- |
| 317 | panama-earthquake-2026 | **Cerrar** | Sismo del 9-oct; la fase de respuesta terminó y ningún tracker lo cubrió. Un tracker ahora sería solo histórico |
| 318 | hurricane-simon-2026 | **Integrar** (ya cubierto) | `sheinbaum-presidency` (eventos del 9 y 12-oct); la historia terminó |
| 349 | ai-chip-rout-export-controls-2026 | **Integrar** | `china-tech-revolution` + `global-recession-risk` (Nvidia y la caída de chips ya tienen eventos); mismo tema que #397 |
| 375 | southeast-asia-haze-crisis-2026 | **Cerrar** | Temporada de incendios terminada; nada la cubrió. Si vuelve en 2027, la cola la recibe |
| 377 | poland-constitutional-tribunal-crisis | **Integrar** (ya cubierto) | `poland-political-crisis` (suspensión del presidente del Tribunal, 30-oct) |
| 378 | india-electoral-roll-revision-protests | **Integrar** (ya cubierto) | `india-youth-uprising` (8 eventos sobre el padrón y Gyanesh Kumar). Repetición de #313 |
| 379 | germany-youth-welfare-protests | **Integrar** | `germany` (activo, último evento el 8-dic); hoy sin eventos de estas protestas |
| 381 | tanzania-political-repression | **Cola** | Sin cobertura (Kenia está archivado); historia lenta, rango bajo |
| 382 | krakow-attack-poland-extremism | **Integrar** | `poland-political-crisis` (dominio security); hoy sin eventos del ataque |
| 383 | drc-cholera-outbreak | **Integrar** | `drc-conflict` (impacto humanitario en los Kivus); `ebola-outbreak` es otra enfermedad |
| 385 | europe-hybrid-attack-wave-2026 | **Integrar** | `russia` (evento del 7-dic sobre ataques híbridos en Europa) + `nato-airspace-incursions`, cuyo `searchContext` hoy solo cubre el espacio aéreo y habría que ampliarlo a «incidentes híbridos» (cambio de una línea en `tracker.json`) |
| 386 | chile-fuel-price-truckers-strike-2026 | **Integrar** | `chile` (activo, último evento el 13-nov) |
| 388 | israel-coalition-deadlock-2026 | **Integrar** (ya cubierto) | `israel` (elección del 27-oct) |
| 389 | faa-nationwide-ground-stop-2026 | **Integrar** (ya cubierto) | `united-states` (evento del 13-nov); fue de un día |
| 390 | trump-xi-putin-trilateral-2026 | **Integrar** | `peace-processes` + `trump-presidencies` (`ukraine-war` ya registra la propuesta de cumbre trilateral) |
| 392 | albania-anti-government-protests-2026 | **Cola** | Sin cobertura; violencia el 28 y 29 de noviembre |
| 393 | tunisia-saied-protest-crisis | **Cola**, primeros lugares | Sin cobertura y propuesta 3 veces: los avistamientos repetidos son justo la señal que la cola sabe sumar |
| 395 | papua-unrest-2026 | **Cerrar como duplicado** | Borrador `papua-riots-2026` (#545, decisión P1) |
| 396 | sara-duterte-impeachment | **Cola**, primer lugar | Sin cobertura (`southeast-asia-escalation` no tiene nada de Duterte). Candidato de E7: juntarlo con la CPI de Rodrigo Duterte en un solo `philippines-duterte-reckoning` |
| 397 | nvidia-chip-diversion-scandal | **Integrar** | `china-tech-revolution` (junto con #349) |

**Conteo:** 13 integrar · 4 cola · 2 cerrar · 1 duplicado.

Los otros dos candidatos de E7 que no tienen issue entran a la cola como candidatos manuales:

- `spain-political-crisis-2026`: `ceuta-schengen-crisis` solo cubre en parte la política española.
- `ai-crypto-encryption-shock`: ningún tracker tiene eventos de cifrado o post-cuántica.

## Esfuerzo, costo y riesgos

| Pieza | Esfuerzo |
| --- | --- |
| `story-queue.ts` + tests (fixture: la tabla de arriba) | 1.5 días |
| Job `queue` + tablero + aprobación por casilla | 1 día |
| `storyHints` en `generate-review-manifest.ts` y en el prompt del nightly | 0.5 día |
| Quitar el issue creator y el autocierre de Scout, y la rama `new_tracker` del heavy scan | 0.5 día |
| Migración de los 20 (script de una sola vez, con dry-run) | 0.5 día |

**Costo en cuota:** menor que hoy.

- La cola no usa LLM.
- Integrar no agrega turnos: el nightly del tracker ya corría.
- Se dejan de gastar los 80 turnos del agente `new_tracker` y el seed previo a la aprobación.
- Scout sigue con sus 25 turnos semanales; se pueden bajar a quincenales si la cuota aprieta.

**Riesgos:**

- **Enrutamiento equivocado.** Una historia grande puede quedar escondida en un tracker país, por ejemplo un golpe de Estado integrado en `chile`. Mitigación: lo enrutado se lista en el tablero con su puntaje, y una casilla "esto merece su propio tracker" lo devuelve a la cola. La vía rápida de shock no se enruta.
- **Pistas ignoradas.** El nightly puede no investigar la pista. Mitigación: `nightly-run-report.ts` ya compara el reporte con git; se agrega "pistas atendidas / recibidas" y la pista vuelve a la cola si se ignora 2 veces.
- **Estado nuevo en `main`.** Es un archivo que cambia una vez al día. Respeta "un escritor por archivo" y se puede mover según ADR-0005.
- Cambiar `hourly-scan.yml` y `init-tracker.yml` se cruza con otros PRs (d-shock tiene `init-tracker.yml`): hay que implementarlo después de que se fusionen.

## Qué tienes que hacer tú

1. Aprobar el diseño y la tabla de migración (o corregir filas).
2. Decidir el presupuesto: `TRACKER_DRAFTS_PER_WEEK` = 0 (tu "Ninguno por ahora") o 1 cuando la cuota baje del 70 %.
3. Resolver P1 (aprobar o descartar `papua-riots-2026`), que define el cierre de #395.
4. Después de implementado, revisar el tablero una vez por semana: marcar casillas en vez de despachar workflows a mano.

## Fuentes

- Issues: `gh api 'repos/ArtemioPadilla/watchboard/issues?state=all&labels=scout&per_page=100' --paginate` (2026-12-09).
- Código: `.github/workflows/tracker-lifecycle.yml` (Scout, autocierre de 60 días), `.github/workflows/hourly-scan.yml` (rama `new_tracker`, seed antes de aprobar), `scripts/ci/draft-tracker.ts`, `.github/workflows/init-tracker.yml` (40 + 80 turnos), `scripts/metrics/quota.ts`, `docs/reviews/2026-12/ESTADO.md` (98 % el 6-dic).
