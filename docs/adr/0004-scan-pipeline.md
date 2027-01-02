# ADR-0004: Dos workflows de scan con un escritor por archivo; el light scan dispara el heavy bajo demanda

**Estado:** Aceptado
**Fecha:** 2026-12-08
**Autores:** Watchboard

## Contexto

El camino de breaking news tiene dos workflows:

- `light-scan.yml` — scan de palabras clave sin IA. Desde #416 lo dispara el
  Worker (`worker/handlers/dispatch.ts`) cada 15 min por `workflow_dispatch`,
  con el `schedule:` de GitHub a minutos impares como respaldo y un job
  `guard` que vuelve no-op el respaldo cuando el Worker ya cubrió el slot.
  Alerta a Telegram y Bluesky (#538), publica `alerts.json` al Worker (#535) y
  encola candidatos en `public/_hourly/pending-candidates.json`.
- `hourly-scan.yml` — el "heavy": sondea sus propias fuentes, añade la cola del
  light, corre el triage con Claude y la matriz *act* que escribe datos de
  trackers. Corría con `cron: '0 */6 * * *'`.

El ítem P-05 de la revisión 2026-12 (`docs/reviews/2026-12/README.md`) pedía
unificarlos porque "dos workflows que comparten state compiten entre sí; es la
fuente de P-01 y P-03". Ese diagnóstico ya no describe el código:

| Archivo en `public/_hourly/` | Escritor (script → workflow) | Desde |
|---|---|---|
| `state.json` (`seen`, `alerted`, `gdacsSeeded`, `telegramFailed`) | `hourly-light-scan.ts` → `light-scan.yml` | #511 |
| `pending-candidates.json` (cola light → heavy) | `hourly-light-scan.ts` → `light-scan.yml` | #511 |
| `triage-log.json` y `triage-log-YYYY-Www.json` | `hourly-light-scan.ts` (fusiona `heavy-triage.json`) → `light-scan.yml` | #539 |
| `alerts.json`, `gdacs.json` | `hourly-light-scan.ts` → `light-scan.yml` | — |
| `heavy-state.json` (`lastHeavyScan`, su propio `seen`) | `hourly-scan.ts` → `hourly-scan.yml` (job `scan`) | #511 |
| `heavy-triage.json` (decisiones del triage) | `record-heavy-triage.ts` → `hourly-scan.yml` (job `scan`) | #539 |
| `telegram-sent.json` | `telegram-channel.ts` → `telegram-notify.yml` | #415 |

El heavy *consume* la cola registrando en `heavy-state.json` lo que trió; el
siguiente light quita esas entradas (`splitPending`, `scripts/hourly-types.ts`).
Ningún archivo tiene dos escritores. Quedaba uno latente: el paso "Commit and
push" del job *act* hacía `git add ... public/_hourly/ ...` — el directorio
entero — en un job cuyo agente tiene `Write` y lee contenido de feeds.

Lo que sí sigue roto es la **latencia light → triage**. Con el cron de 6 h,
GitHub ejecutó 74 de 120 slots en 30 días, arrancando 3.7 h tarde de mediana
(`audits/latencia.md`). Lo que el light encola espera horas al triage aunque
el light ya corra cada 15 min.

Y el triage cuesta cuota. La ventana semanal de la suscripción Max llegó al
**98% el 6 de diciembre** sin overage (`audits/prompts-ia.md` §3). El camino
horario gasta hoy unos **$2.3/día a precio de lista** (triage 2.5 runs/día a
$0.213; act 10.9/día a $0.153), de un total de CI de $44–65/semana.

Medido en el triage log (237 runs del light scan, 12 oct – 8 dic, 57 días):
el **98%** de los runs encoló algo (1,681 candidatos, 29.5/día) y hubo
candidatos ≥ 0.85 **los 57 días** (326, 5.7/día). "Correr el triage IA si hay
pending" equivale a correrlo siempre, así que la regla necesita un intervalo
mínimo y un tope.

## Decisión

**Opción (b): se mantienen dos workflows, cada archivo de state con un solo
escritor, y el light scan dispara el heavy scan bajo demanda.** El `schedule:`
del heavy queda solo como respaldo.

Contrato (`scripts/ci/heavy-dispatch.ts`, la única fuente de estas reglas; en
modo ahorro, encendido desde 2026-12-26, los números son los de
`scripts/ci/savings-mode.ts`: 6 al día, 2 cada 6 h, 180 y 300 min):

1. **Quién dispara.** Solo `light-scan.yml`, en un paso posterior al commit de
   su state (para que la cola ya esté en `main`) y al publish de `alerts.json`.
   El paso hace `POST .../actions/workflows/hourly-scan.yml/dispatches` con
   `ref: main` e `inputs.reason = high | pending`. El Worker no dispara
   `hourly-scan.yml`: dos disparadores harían falta coordinarlos, y un test lo
   fija.
2. **Cuándo** (`decideDispatch`, función pura):
   - nada esperando en la cola (descontando lo que `heavy-state.json` ya trió) → no;
   - un run de `hourly-scan.yml` en cola o corriendo → no (ese run, o el
     siguiente light, se ocupa);
   - ≥ `MAX_DISPATCHES_PER_24H` (**10**) runs `workflow_dispatch` en las últimas
     24 h → no;
   - si espera un candidato con score ≥ `HIGH_THRESHOLD` (0.85): sí, cuando
     pasaron **60 min** desde el último intento; si solo hay moderados: sí,
     a los **180 min**. "Último intento" = `lastHeavyScan` o el último run
     fallido, para que un heavy roto no se redispare cada 15 min. Un run que el
     guard saltó (verde, sin trabajo) no cuenta.
   - si no se puede leer la lista de runs → no se dispara a ciegas (`::warning::`);
     si GitHub rechaza el dispatch → el paso sale en rojo.
3. **Guard en el heavy** (`guardHeavyRun`, primer job de `hourly-scan.yml`, lee
   `heavy-state.json` de `main`):
   - `workflow_dispatch` con `reason = manual` (el default) → corre siempre;
   - `reason = high | pending` → se salta si un heavy sondeó hace < 60 min
     (cubre dos light runs que compitieron con el commit de un heavy);
   - `schedule` → se salta si un heavy sondeó hace < 180 min. Con el light
     arriba y algo en cola (98% del tiempo), el light dispara al menos así de
     seguido, así que el respaldo solo trabaja cuando ese camino está caído o
     la cola vacía.
4. **Concurrencia.** `hourly-scan` sigue con `cancel-in-progress: false`
   (cancelar puede dejar un triage pagado sin `heavy-state.json`). El job
   `scan` hace checkout de `main`, no del SHA del evento: un run que esperó en
   la cola de concurrencia lee el state que dejó el anterior.
5. **Respaldo.** `cron: '23 */6 * * *'`: misma cadencia, fuera del minuto :00.
6. **Un escritor por archivo**, con la tabla de arriba como contrato. El job
   *act* deja de hacer `git add public/_hourly/`. `tests/ci/scan-pipeline.test.ts`
   recorre los `git add`/`git rm` de todos los workflows y falla si un archivo
   de `public/_hourly/` tiene dos workflows escritores.

## Consecuencias

**Latencia.** Un candidato ≥ 0.85 llega al triage en el siguiente light run
(≤ 15 min tras la detección) más el salto de `workflow_dispatch` (~35 s según
un reporte de la comunidad, sin medir aquí), salvo que haya habido un heavy en
los 60 min anteriores. Después: guard + scan (~4 min), act y deploy (17 min de
mediana, `audits/latencia.md`). Del orden de 40 min de detección a sitio,
contra horas hoy. Los moderados esperan hasta 3 h. Nada de esto toca la
cadencia del light: el paso nuevo dura segundos (tope 1 min) y el job sigue
por debajo de 15 min (timeout 11).

**Cuota.** Cota dura: 10 runs disparados al día + el respaldo, que solo
trabaja tras 3 h sin heavy. Estimación [inferida de las tasas de arriba]:
~8–10 heavy runs/día contra ~2.5 que se ejecutaron de verdad en noviembre.
Triage: ~$1.7–2.1/día. Act escala con trackers distintos por run, no con
runs: estimo 15–25 invocaciones/día, ~$2.3–3.8/día. En total, **~$4–6/día
contra ~$2.3/día hoy: unos +$13–26/semana** sobre un CI de $44–65/semana.
Es caro con la ventana al 98%, y por eso las palancas están en constantes
con nombre (`HIGH_MIN_INTERVAL_MIN`, `PENDING_MIN_INTERVAL_MIN`,
`MAX_DISPATCHES_PER_24H`). La guardia de cuota de AI-07 debería poder
bajarlas cuando `utilization` ≥ 0.85. Ese cableado no existe todavía.

*Actualización 2026-12-09 (decisión HD del dueño):* el código salió con
90/300 min y 6 al día, más prudente que este texto; el dueño eligió
**60/180 min y 10 al día**, que es lo que dicen ahora el contrato y
`heavy-dispatch.ts`. Es hasta ~4 heavy runs más al día contra la misma
ventana de Max; si el probe de cuota marca ≥ 0.85 de forma sostenida, estas
tres constantes son lo primero que hay que bajar.

*Actualización 2027-01-02 (decisión del dueño): carril rápido.* El 1 de enero
la alerta de los ataques a Irán salió a las 23:46 UTC con los seis heavy del
día gastados; el siguiente tocaba a las 04:46. Una historia que cuentan cinco
medios grandes en tres horas se escribe ya: `reason=express` salta el sondeo y
el triage (la respuesta ya se sabe) y corre una sola sesión `act` sobre un
tema, con su propio tope (6 al día, una por hora). No cuenta contra los topes
de arriba ni mueve `lastHeavyScan`. El plan lo arma una regla
(`express-plan.ts`) desde el state, no desde un input del dispatch.

**Aislamiento de fallos.** Siguen separados. Si el triage se queda sin cuota,
el heavy sale en rojo y el light (alertas, `state.alerted`, `alerts.json`)
sigue verde. La deduplicación de alertas de fallo de `light-scan.yml`
("solo el primero de una racha") no se mezcla con fallos de IA. Cada
workflow conserva sus permisos: solo el job `scan` del light gana
`actions: write`, para el dispatch, y no tiene ningún paso con LLM.

**Carrera restante en commits de state.** Los archivos son disjuntos, así que
un `pull --rebase` entre un commit del light y uno del heavy nunca choca en
`public/_hourly/`. Lo que queda es el push no fast-forward, que ya cubren los
reintentos (`push-state.sh` en el light; el loop de 3 intentos del heavy;
`hourly-push.sh` en act). Además, el dispatch ocurre *después* del push del
light, y el siguiente light llega 15 min después, así que los dos commits rara
vez se cruzan. Queda un escritor fuera de CI: `scripts/local-hourly.ts` hace
`git add public/_hourly/` desde la máquina de un desarrollador. Es manual y
queda fuera del alcance de este ADR.

**Más runs, más ruido.** `telegram-notify.yml` corre en cada `completed` del
heavy, incluidos los que el guard saltó: encuentra nada que mandar y termina
(sin Claude). El job `guard` añade ~1 min de runner (checkout + `npm ci`) a
cada heavy.

**Backlog.** P-05 queda hecho en código; su "hecho cuando" de 7 días sin
commits de state desde dos workflows se verifica en producción. La nota de
`worker/handlers/dispatch.ts`, que dice que `hourly-scan.yml` hace checkout
del SHA del evento, queda desactualizada: ya hace checkout de `main` y tiene
guard. Aun así no debe entrar a la allowlist del Worker (punto 1).

## Alternativas consideradas

**(a) Fusión total en un `scan.yml` cada 15 min**, con el triage y la matriz
act condicionados a "hay pending o algo ≥ 0.85". Descartada:

- *Cuota:* igual que (b) con las mismas reglas, porque la decisión es la misma.
  Sin intervalo ni tope sería el triage en el 98% de los slots, ~96/día.
- *Latencia:* un run con triage y act dura 5–20 min (timeouts de 20 + 15). Con
  un grupo de concurrencia por workflow, eso bloquea 1–2 slots del light, y
  GitHub guarda solo un run pendiente por grupo: el resto se cancela sin
  avisar, justo contra el SLO de P-02 (mediana entre runs ≤ 20 min). Usar
  concurrencia por job lo evita, pero el `guard` del light (que mira runs
  `workflow_dispatch` recientes) tendría que distinguir runs con la parte de
  IA aún en curso.
- *Aislamiento:* la conclusión del run mezclaría fallos del light y de IA. Una
  cuota agotada pondría en rojo el scan de 15 min en cada slot, y la
  deduplicación "primer fallo de la racha" escondería un fallo real del light
  detrás de los de IA.
- *Permisos:* el job de 15 min tendría `issues: write`, `id-token: write` y
  `actions: write`, o una matriz de permisos por job dentro de un archivo de
  ~1,500 líneas.
- *Complejidad y riesgo:* reescribir los dos archivos más calientes del repo
  (#537, #540, #535, #538 los tocaron esta semana), con 11 archivos de test
  que fijan su estructura.
- *Carrera de state:* ninguna ventaja. Con un escritor por archivo ya no hay
  conflicto que eliminar.

**(b′) Solo dejar el cron del heavy y subirlo a cada hora** (lo que proponía
P-02). Descartada: 24 triages al día haya o no algo en cola, y GitHub entrega
una fracción impredecible de esos slots.

**(b″) Que el Worker dispare `hourly-scan.yml`.** Descartada: el Worker no ve
la cola ni `heavy-state.json` sin leer el repo en cada tick (10 ms de CPU en
el plan free). Además serían dos disparadores con reglas distintas.

## Referencias

- `docs/reviews/2026-12/README.md` — P-01, P-02, P-03, P-04, P-05, P-08, AI-07.
- `docs/reviews/2026-12/audits/latencia.md`, `audits/prompts-ia.md` §2–3.
- PRs #410, #416, #511, #535, #537, #538, #539, #540.
- Código: `scripts/ci/heavy-dispatch.ts`, `.github/workflows/light-scan.yml`,
  `.github/workflows/hourly-scan.yml`, `scripts/hourly-types.ts`
  (`splitPending`, `loadHeavyState`), `worker/handlers/dispatch.ts`.
- Tests: `tests/ci/scan-pipeline.test.ts`, `tests/scan-handoff.test.ts`.
