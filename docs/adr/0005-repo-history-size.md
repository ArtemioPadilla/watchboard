# ADR-0005: El state de alta rotación sale de la historia de `main`; la historia existente no se reescribe

**Estado:** Aceptado (2026-12-09; propuesto el 2026-12-08)
**Fecha:** 2026-12-09
**Autores:** Watchboard

## Contexto

GitHub reporta el repositorio en **795,210 KB (~777 MiB)** el 2026-12-08
(`gh api repos/ArtemioPadilla/watchboard --jq .size`). La auditoría de la
revisión 2026-12 (`docs/reviews/2026-12/audits/codigo-ci.md` §1, [verified])
midió **775 MiB empacados en 7,191 commits**, de los que:

| Origen | En la historia | En el árbol hoy |
|---|---|---|
| `public/_hourly/` (sobre todo `triage-log*.json` y `state.json`) | **556 MiB (72%)** | 14 MB |
| MP4 de `video/output/` commiteados en abril y borrados después | **139 MiB** | 0 (`.gitignore` los excluye desde entonces) |
| Todo lo demás (código, `trackers/`, `public/_metrics/`, …) | ~80 MiB | `trackers/` 81 MB sin comprimir |

Crece **~15–20 MiB al mes**, y casi todo es la misma causa: archivos de
1–2 MB que se reescriben enteros en cada run. El light scan corre cada 15 min
y commitea `triage-log.json` (1.3 MB), `state.json` (396 KB) y la partición
semanal en curso (`triage-log-YYYY-Www.json`, 1.2–2 MB); el heavy scan
commitea `heavy-state.json`. Git comprime deltas, pero un JSON reordenado o
podado en cada escritura deja un objeto nuevo casi completo por commit. Hoy
GitHub ejecuta 3–4 de los 96 slots diarios del light scan; desde #416 el
Worker los dispara todos en cuanto exista `GITHUB_DISPATCH_TOKEN`
(`docs/runbooks/secrets-and-variables.md`), así que la rotación va a subir,
no a bajar. `public/_metrics/runs/` suma un archivo por
job de la matriz *act* (1,381 hoy, 7.8 MB) y uno por nightly.

Lo que cuesta:

- **Clones y CI.** Cada `actions/checkout` hace fetch de profundidad 1, así
  que CI casi no lo paga. Lo pagan los clones completos: contribuidores,
  agentes con worktrees y `git clone` de cualquiera que quiera auto-hospedar
  (`docs/self-hosting.md`).
- **Límites de GitHub.** GitHub recomienda repos de menos de 1 GB y avisa
  desde 5 GB. A este ritmo, 1 GB llega en ~11–15 meses.
- **Ruido.** El 72% de la historia son snapshots de un log que nadie
  consulta con `git log`: el log se lee en `/breaking-news-audit/`, que solo
  ve la versión actual.

Lo que **no** se puede perder:

- Un escritor por archivo (ADR-0004, `tests/ci/scan-pipeline.test.ts`).
- Las rutas que sirve el sitio: `/_hourly/triage-log.json` y sus particiones
  las lee `/breaking-news-audit/` en runtime. `alerts.json` ya se sirve
  desde el Worker (#535), con la copia estática como respaldo.
- El estado entre runs: `state.json` (`seen`, `alerted`), `heavy-state.json` y
  `pending-candidates.json` tienen que sobrevivir de un run al siguiente, o
  vuelven los re-posteos que arreglaron #198, #410 y #511.

## Decisión

**Dos partes, y solo la primera se propone para ejecutar:**

1. **Cortar el crecimiento (sin reescribir nada).** Cada workflow que escribe
   state de alta rotación deja de commitearlo en `main` y lo commitea en **su
   propia rama huérfana**, siempre como **un solo commit** reemplazado con
   `git push --force` en cada run:

   | Rama | Escritor | Archivos |
   |---|---|---|
   | `state/light-scan` | `light-scan.yml` | `state.json`, `pending-candidates.json`, `triage-log.json`, `triage-log-YYYY-Www.json`, `alerts.json`, `gdacs.json`, `freezer-log.json`, `source-health.json` |
   | `state/hourly-scan` | `hourly-scan.yml` | `heavy-state.json`, `heavy-triage.json`, `heavy-source-health.json` |
   | `state/telegram` | `telegram-notify.yml` | `telegram-sent.json`, `telegram-sent-es.json`, `push-notices.json` (desde el 2026-12-25, lo lee el Worker) |

   (`freezer-log.json` y `telegram-sent-es.json` se añadieron el 2026-12-15:
   llegaron a `main` con #613 y #614 después de aceptar este ADR.
   `source-health.json` y `heavy-source-health.json`, la salud por fuente de
   cada escaneo, se añadieron el 2026-12-20; el ligero lee el del pesado
   solo para avisar.)

   - Una rama por escritor es la tabla de ADR-0004 trasladada a ramas: un
     force-push nunca pisa el trabajo de otro workflow.
   - Los lectores (el heavy lee la cola del light; el light fusiona
     `heavy-triage.json`) hacen `git fetch --depth 1 origin state/<x>` y
     copian los archivos a `public/_hourly/` antes de correr.
   - `deploy.yml` hace lo mismo antes de `npm run build`, así que Pages sigue
     sirviendo las mismas rutas y `/breaking-news-audit/` no cambia.
   - Un objeto que deja de ser alcanzable tras el force-push lo recoge el GC
     de GitHub; el tamaño de cada rama queda acotado al de su árbol (~14 MB
     entre las tres).
   - `GITHUB_TOKEN` puede hacer force-push a una rama del mismo repo y `main`
     no tiene protección de rama, así que no hace falta ningún secreto nuevo.
   - Migración: un PR que copia los archivos actuales a las tres ramas,
     cambia los `git add` de los tres workflows y `scripts/local-hourly.ts`,
     y después los borra de `main` en un commit. `scan-pipeline.test.ts` pasa
     a comprobar ramas en vez de rutas.

2. **No reescribir la historia existente.** Los 556 MiB de `_hourly` y los
   139 MiB de MP4 se quedan. `git filter-repo` solo se reconsidera con una
   decisión explícita del dueño y si el repo se acerca a 1 GB después de
   aplicar la parte 1 (ver Alternativas).

## Implementación (2026-12-09)

El dueño aprobó la parte 1 para después de S1 (el `GITHUB_DISPATCH_TOKEN`
que hace que el light scan corra los 96 slots del día). Cómo quedó, y dónde
se aparta del texto de arriba:

- **Un solo script, `scripts/ci/state-branch.ts`**, con dos modos. `pull
  <nombre>...` hace `git fetch --depth 1` de la rama, borra de
  `public/_hourly/` los archivos que esa rama posee (una partición podada no
  sobrevive desde una copia vieja), copia los de la rama y guarda el SHA leído
  en `.git/watchboard-state/<nombre>`. `push <nombre>` arma un commit sin
  padre con un índice temporal (el índice y el árbol del job no se tocan) y
  hace `git push --force-with-lease=refs/heads/state/<x>:<SHA leído>`. Si la
  rama se movió desde el pull, no reintenta ni pisa: `::error::` y alerta al
  chat privado de ops. Un fallo de red se reintenta con backoff y se alerta en
  el último intento. `push-state.sh` sigue para lo que va a `main`; no se usa
  para las ramas de state (rebase no tiene sentido en un commit huérfano).
- **La tabla de ramas vive en el código** (`STATE_BRANCHES`), y
  `tests/ci/scan-pipeline.test.ts` la cruza con los workflows: un solo
  workflow hace `push` de cada rama, ninguno hace `git add`/`git rm` de esos
  archivos en `main`, nadie empuja `state/*` por otro camino, todo `push` va
  precedido de su `pull` en el mismo job, y cada lector hace `pull` antes de
  leer.
- **Lectores.** Además de los de la tabla: el guard del heavy scan
  (`lastHeavyScan`), `deploy.yml` y `docker-publish.yml` antes de construir el
  sitio (las rutas `/_hourly/*` y `rss/light-scan.xml` no cambian),
  `metrics-daily.yml` (latency ledger), el job `delivery` de
  `credential-canary.yml`, y el linter de eventos nuevos del nightly y de los
  jobs *act* (lee los titulares del triage log). Los escaneos fallan si no
  pueden leer su state; los demás usan `--optional` y siguen con un
  `::warning::`.
- **Migración: los archivos salen de `main` en el mismo PR** (y `.gitignore`
  los excluye), no en un commit posterior. La siembra la hace la primera
  corrida de cada escritor: si su rama no existe, `pull` busca con la API de
  commits el último commit de `main` que tocó el archivo marcador
  (`state.json`, `heavy-state.json`, `telegram-sent.json`), que es el que lo
  borró, y copia los archivos de su padre. El lease vacío hace que solo un
  push pueda crear la rama. Sembrar en el PR con un push a las tres ramas
  habría dejado el state congelado en el momento del PR, no en el del merge.
- **Respaldo.** Cada escritor sube lo que empujó como artefacto
  (`light-scan-state`, `hourly-scan-state`, `telegram-state`, 14 días).
- `public/_hourly/archive/` y `today-updates.json` no son state de alta
  rotación y siguen en `main`.

### Actualización (2026-12-15)

La rama se puso al día con `main` antes del rollout (S1 está activo desde el
2026-12-15 06:15 UTC: el light scan corre los 96 turnos del día). Lo nuevo:

- **Dos archivos más, cada uno con su único escritor.** `freezer-log.json`
  (el paso "Thaw frozen trackers" del light scan, #613) va a
  `state/light-scan`; `telegram-sent-es.json` (el canal en español, #614) va a
  `state/telegram` junto al log en inglés.
- **El deshielo sigue yendo a `main`.** El `tracker.json` que el freezer
  descongela es configuración, no state: se commitea a `main` con
  `push-state.sh` *antes* del push del state. `freezer-log.json` registra el
  deshielo y bloquea otro durante 24 h, así que si ese push falla el paso
  devuelve el log a la copia que leyó del pull y el siguiente scan vuelve a
  descongelar.
- **Lectores nuevos.** `decider-shadow.yml` (lee el triage log; sin
  `--optional`: un run sin log registraría "sin diferencias"), el job `queue`
  de `tracker-lifecycle.yml` (las decisiones `new_tracker` de `triage-log.json`
  y `heavy-triage.json`), `metrics-daily.yml` también para
  `social-engagement.ts` (triage log y `telegram-sent.json`), y
  `telegram-notify.yml`, que además de su rama lee `state/light-scan` en modo
  lectura y opcional. Un test nuevo de `scan-pipeline.test.ts` falla si un
  script lee de `public/_hourly/` un archivo que ninguna rama posee.
- **Siembra.** Mientras `main` todavía tiene el archivo marcador, `pull`
  siembra desde la punta de `main` y no desde el último commit que tocó el
  marcador: un run que solo publica en español reescribe
  `telegram-sent-es.json` sin tocar `telegram-sent.json`, y sembrar desde ese
  commit traería un log viejo y re-postearía. Después del merge se sigue
  sembrando desde el padre del commit que borró los archivos.

## Consecuencias

**Mejora.** El crecimiento de la historia baja a lo que cambia de verdad:
datos de trackers, métricas y código. La estimación [inferida de la tabla de
arriba: 72% del volumen es `_hourly`] es pasar de ~15–20 MiB/mes a ~4–6
MiB/mes. Con el Worker disparando los 96 slots, `main` se ahorra ~100
commits de bots al día.
`git log` de `main` vuelve a ser legible.

**Se pierde.** La historia del state: no se puede hacer `git log -p` de
`state.json` para depurar un re-posteo, ni volver a la versión de ayer de la
cola. Mitigación: cada run sube los archivos de su rama como artefacto de
Actions (retención de 14 días), que es donde se depura un run concreto.

**Más difícil.** Leer el state ya no es `cat public/_hourly/state.json` en un
checkout de `main`: hay que hacer fetch de la rama. Un `git clone` normal
trae todas las ramas, así que el clon completo incluye las tres, pero cada
una pesa un commit.

**Riesgo.** Un force-push que falla a mitad deja la rama en el commit
anterior: el siguiente run reprocesa lo que este ya hizo. Es el mismo modo de
fallo que hoy tiene un push rechazado, y `push-state.sh` ya lo alerta al chat
privado de ops; el script tiene que aprender a hacer el force-push con
`--force-with-lease` sobre el SHA que leyó.

**Backlog.** H-04 queda decidido en papel. La parte 1 es un ítem nuevo de
tamaño M (tres workflows, `deploy.yml`, `local-hourly.ts`, el test de un
escritor por archivo). No toca `public/_metrics/` ni `trackers/`.

## Alternativas consideradas

**(a) Artefactos de Actions.** Descartada para state, aceptada como respaldo
(parte 1). Caducan (90 días como máximo en repos públicos), no los sirve
Pages, y leer el último artefacto de otro workflow exige buscar el run por
API: un run que encuentra el artefacto equivocado (o ninguno) vuelve a
empezar sin memoria, que es el modo de fallo de #198.

**(b) Cloudflare R2 o KV detrás del Worker.** Viable y la más rápida para el
lector: `/breaking-news-audit/` leería el log en vivo, como ya hace
`alerts.json` desde #535. Descartada por ahora: son rutas nuevas
autenticadas en el Worker (otro secreto compartido como `ALERTS_SECRET`), un
binding de R2, y el plan gratuito limita a 10 ms de CPU por petición, así que
el Worker no puede parsear ni podar un JSON de 2 MB, solo guardarlo tal cual.
Es el paso siguiente natural si el audit page necesita estar en vivo.

**(c) Repo aparte (`watchboard-state`).** Igual que la parte 1 pero aislado
del clon. Descartada: `GITHUB_TOKEN` no puede escribir en otro repo, así que
pide un PAT o una deploy key nueva en cuatro workflows, y suma un repo que
mantener.

**(d) Rama huérfana con historia (sin force-push).** Saca el ruido de `main`
pero no el peso: `git clone` trae todas las ramas, así que el repo seguiría
creciendo igual.

**(e) `git filter-repo` sobre `public/_hourly/` y `video/output/`.** Bajaría
el repo a ~80 MiB, pero:

- reescribe todos los SHA de `main`: cada clon, fork, worktree y PR abierto
  queda divergente (en esta revisión hay unos diez agentes trabajando en
  ramas a la vez);
- GitHub conserva los objetos viejos en `refs/pull/*`, que no se pueden
  borrar; el tamaño solo baja tras un GC que hay que pedir a soporte de
  GitHub;
- exige congelar los 14 bots que hacen push a `main` durante la ventana.

Solo tiene sentido después de la parte 1 (si no, en un año vuelve a pesar lo
mismo) y con una decisión explícita. No se hace en este ADR.

**(f) Seguir igual y podar más.** #411 ya poda las particiones a 8 semanas,
lo que limita el árbol pero no la historia: cada versión podada sigue en ella.

## Referencias

- `docs/reviews/2026-12/README.md` — H-02, H-04.
- `docs/reviews/2026-12/audits/codigo-ci.md` §1 (tamaño del repo) y §6.
- ADR-0004 (un escritor por archivo en `public/_hourly/`).
- PRs #198, #410, #411, #416, #511, #535, #539, #547.
- Código: `.github/workflows/light-scan.yml` (paso de commit del state),
  `.github/workflows/hourly-scan.yml` (job `scan`),
  `.github/workflows/telegram-notify.yml`, `.github/workflows/deploy.yml`
  (`paths-ignore: public/_hourly/**`), `scripts/ci/push-state.sh`,
  `src/pages/breaking-news-audit.astro`, `scripts/local-hourly.ts`.
