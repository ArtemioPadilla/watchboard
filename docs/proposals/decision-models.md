# Modelos de decisión ("System 1") para rutear el light scan

**Fecha:** 2026-12-10 · **Estado:** modo sombra y prefiltro del heavy scan con compuerta automática implementados (2026-12-14)

## Recomendación

Adoptar **Strands Decider v2 E2B**, local, en CPU, como segunda opinión del light scan, con la **política B**:

- las palabras clave siguen proponiendo los ocho trackers con mejor puntaje;
- el modelo decide si el titular importa (cola o descarte) y a qué tracker va;
- **una alerta de las palabras clave nunca se toca**, así que las alertas públicas quedan exactamente como hoy.

Sobre los 262 titulares etiquetados, la política B saca todas las clases iguales o mejor que las palabras clave:

| Clase | Palabras clave (hoy) | E2B + política B |
|---|---|---|
| Accionable con el tracker correcto (lo que llega al heavy scan) | P 0.79 · R 0.71 | **P 0.86 · R 0.86** |
| Cola | P 0.64 · R 0.54 | **P 0.75 · R 0.73** |
| Descarte | P 0.56 · R 0.70 | **P 0.76 · R 0.77** |
| Alerta | P 0.66 · R 0.71 | P 0.66 · R 0.71 (igual, por diseño) |

El primer paso no es producción sino **modo sombra**: el modelo decide junto a las palabras clave, se registran las dos decisiones y se comparan con el triage del heavy scan sobre tráfico real durante una o dos semanas (ver "Siguiente paso").

## Qué es un modelo de decisión

Es un modelo que no genera texto: recibe un estado y preguntas tipadas y devuelve probabilidades calibradas en una sola pasada. Los tipos de pregunta son tres:

- `choice`: elige entre opciones con descripción, hasta 255;
- `noul`: probabilidad de sí o no;
- `score`: posición en una escala.

Strands Decider v2 (AWS, 23 de noviembre de 2026) son cinco modelos con pesos abiertos, licencia Apache-2.0 y base Gemma 4, de E2B a 31B. Se sirven con `pip install strands-decider` y `strands-decider serve`, que expone el endpoint `/v1/systemone`.

## Cómo se evaluó

- **Datos:** `tests/fixtures/scan-scoring/candidates.json`, 262 titulares reales del triage etiquetados a mano.
  - Tienen alerta, cola o descarte y los trackers correctos, contra el corpus fijo `corpus.json` de 123 trackers activos.
  - Es el mismo set con el que `tests/scan-scoring.test.ts` mide las palabras clave.
  - El muestreo es estratificado: en producción cerca del 90 % es descarte, así que estas tasas no son tasas de producción.
- **Métrica:** la del test. Una predicción es correcta si acierta la decisión y, en alerta y cola, si el tracker es uno de los aceptados. "Accionable" junta alerta y cola y exige el tracker correcto.
- **Preguntas al modelo**, en una sola petición:
  - el estado es `{headline, publisher, source tier}`;
  - `route` (choice): alerta, cola o descarte, cada opción con la definición de la política de etiquetado;
  - `tracker` (choice): los ocho trackers con mejor puntaje de palabras clave más "none", descritos por nombre, tags y `searchContext`.
  - Si `tracker` es "none" o `route` es descarte, el resultado es descarte.
- **Políticas combinadas:**
  - **A:** el modelo decide accionable o descarte y el tracker; la alerta solo sale si las palabras clave también alertan.
  - **B:** como A, pero una alerta de las palabras clave nunca baja.
- **Máquina:** 4 vCPU y 15 GB de RAM, sin GPU, parecida a un runner `ubuntu-24.04` de GitHub (4 vCPU, 16 GB).
- **Las indicaciones no se ajustaron a estos datos:** una sola redacción, una sola corrida. Las políticas A y B no tienen umbrales ajustados.

## Resultados completos

Precisión (P) y recall (R) por clase, n = 262:

| Configuración | Alerta | Cola | Descarte | Accionable |
|---|---|---|---|---|
| Palabras clave (hoy) | 0.66 / 0.71 | 0.64 / 0.54 | 0.56 / 0.70 | 0.79 / 0.71 |
| E2B v2, solo modelo (híbrido) | 0.30 / 0.95 | 0.78 / 0.27 | 0.75 / 0.77 | 0.87 / 0.86 |
| E2B v2 + política A | 0.67 / 0.71 | 0.75 / 0.73 | 0.75 / 0.77 | 0.87 / 0.86 |
| **E2B v2 + política B** | **0.66 / 0.71** | **0.75 / 0.73** | **0.76 / 0.77** | **0.86 / 0.86** |
| v1 2B (Qwen3.5), solo modelo | 0.54 / 0.76 | 0.89 / 0.18 | 0.45 / 1.00 | 0.96 / 0.45 |
| v1 2B + política B | 0.66 / 0.71 | 0.82 / 0.29 | 0.47 / 1.00 | 0.96 / 0.49 |

Rendimiento en CPU:

| Modelo | Latencia por titular | RAM | Carga | Disco |
|---|---|---|---|---|
| E2B v2, bf16, híbrido (~470 tokens) | mediana 1.7 s, p90 2.5 s | pico 6.0 GB | 13 s | 9.6 GB |
| E2B v2, catálogo completo (~5,900 tokens) | ~47 s | — | — | — |
| v1 2B, fp32 (v1 no admite bf16) | mediana 4.5 s, p90 7.1 s | 8.8 GB | — | — |

Lo que se ve en los ejemplos:

- **El modelo acierta 54 titulares que las palabras clave fallan y falla 21 que ellas aciertan.**
- Su fuerte es **descartar coincidencias espurias** que las palabras clave mandaban a la cola:
  - fútbol que coincide con `world-cup-2026`;
  - juicios de la Corte Suprema que coinciden con `united-states`;
  - donaciones de Musk que coinciden con `spacex-history`;
  - deuda europea que coincide con `europe-climate-crisis-2026`.
- Sus errores:
  - **descartó una alerta real** ("Saudi Arabia says debris from intercepted missiles falls in Mecca region"), y por eso la política B no le deja bajar alertas;
  - mandó a `trump-presidencies` titulares sobre Musk que eran de `spacex-history`;
  - descartó notas suaves que estaban en el alcance de un tracker (el récord de Bad Bunny en Spotify Wrapped, la visita del papa).
- **Solo modelo, marca casi todo como alerta** (P 0.30). No sirve para decidir alertas públicas sin la regla.
- **v1 2B descarta demasiado:** recall accionable 0.45. Además es más lento y pesado en CPU. Queda fuera.
- **El catálogo completo** (sin lista corta) tarda ~47 s por titular en CPU. Solo sería viable con GPU (62 ms por pregunta en una H100, según AWS).
- **La lista corta tiene un techo:** contiene un tracker correcto en 172 de los 183 titulares accionables (94 %), y en 18 de los 262 está vacía.

## Dónde correría

| Opción | Viabilidad | Costo |
|---|---|---|
| Dentro de `light-scan.yml` en runners de GitHub | Cabe en RAM (6 GB de 16). Pero descarga 9.6 GB por run: con S1 serían 96 runs al día, ~1 TB diario desde Hugging Face. El modelo no cabe bien en la caché de Actions (límite típico de 10 GB por repo). **No.** | 0 |
| Workflow aparte de modo sombra, 4–6 veces al día | Descarga 10 GB por run, pocas veces al día; se puede liberar disco del runner. Sirve para medir. **Sí, para la fase de sombra.** | 0 |
| Servidor pequeño siempre encendido (4 vCPU, 8 GB, CPU), con `strands-decider serve` detrás de un secreto; el light scan lo llama por HTTPS | 1.7 s × ~10–40 candidatos por run cabe en el presupuesto del job. **Opción de producción.** | ~US$20–40 al mes, o una máquina tuya |
| Runner self-hosted en tu máquina | Funciona, pero el repo es público: un runner propio solo debe aceptar workflows de `main`, nunca `pull_request`. | 0 |

## Riesgos y salvedades

- **Muestra pequeña y estratificada.** 262 titulares; en producción el 90 % es descarte. La fase de sombra existe para medir con tráfico real.
- **Calibración.** La literatura reciente muestra que las probabilidades de estos modelos pueden fallar sin avisar ("Typed Decision Probabilities Can Fail Silently", arXiv 2611.40528). La política B no usa umbrales sobre probabilidades, solo la elección; si se usan después, hay que calibrarlos con datos propios.
- **Manipulación.** Los titulares de los feeds son contenido no confiable. Un titular redactado para empujar la decisión podría mover al modelo ("Same Facts, Different Decision", arXiv 2611.27016). La política B limita el daño: el modelo no puede crear alertas ni subir algo a alerta.
- **Versión fija.** El modelo se carga por nombre con revisión fija (`--revision`). Una actualización en Hugging Face no cambia las decisiones sin aviso.

## Modo sombra (implementado)

`.github/workflows/decider-shadow.yml` corre 6 veces al día. Levanta el modelo con `.github/actions/decider-serve`: espera `GET /health` con sondas cortas y luego manda una sola petición de calentamiento con 300 s de límite. Antes sondeaba `/v1/systemone` con 10 s de límite, y como la primera pasada en CPU fría tarda 15–35 s, la mitad de las corridas fallaba con el servidor ya arriba. Sus límites:
- no toca el light scan;
- no usa secretos ni cuota de Claude;
- corre E2B con revisión fija, torch solo CPU (1.1 GB) y bf16.

En cada corrida:
- toma los candidatos del light scan que todavía no ha visto, con 8 h de retraso para que el heavy scan ya los haya triado, hasta 600 por corrida o 30 minutos (2–4 s cada uno con títulos reales);
- los rutea con la política B;
- escribe en `public/_metrics/decider-shadow.json` los conteos por día:
  - las transiciones palabras clave → B;
  - cuántas veces cada uno coincidió con el heavy scan;
  - cuántos descartes de B confirmó o contradijo el heavy scan;
  - los rescates (descartes de las palabras clave que B mandaría a la cola), para revisarlos a mano.
- sube las filas de la corrida como artefacto por 30 días.

Prueba local con 40 candidatos reales del 10 de diciembre:
- 36 consultas, 0 fallos;
- 7 rescates, entre ellos "Israel's Eisenkot set to oust Netanyahu…" (Reuters), que las palabras clave habían descartado;
- B coincidió con el heavy scan en 2 de 7 URLs triadas; las palabras clave, en 0.

**Con ADR-0005 (#569):** cuando el state de `public/_hourly/` salga de `main`, este workflow tiene que hacer `pull` de `state/light-scan` y `state/hourly-scan` antes de leer `triage-log.json`.

## Siguiente paso propuesto

1. ~~**`decider-shadow.yml`**~~ (hecho, ver arriba), 6 veces al día:
   - descarga E2B y rutea con la política B los candidatos del light scan desde la última corrida;
   - escribe las dos decisiones en un artefacto y en `public/_metrics/decider-shadow.json`;
   - cuando el heavy scan haya triado esos candidatos, compara las dos rutas con su decisión.
   - Sin secretos y sin tocar el light scan.
2. ~~**Prefiltro del heavy scan detrás de una compuerta automática**~~ (hecho, ver abajo). Ya no hace falta decidir a mano cuándo pasar a producción para esta decisión: la compuerta lo decide con los números de la sombra.
3. Después, con los mismos números, decidir si se extiende a otras decisiones:
   - O3, tipos de evento;
   - "¿mismo suceso?" en la ontología;
   - "¿merece tracker?" para borradores y Scout.

## Prefiltro del heavy scan (fase 2, implementado)

En el job `scan` de `hourly-scan.yml`, antes del triage con Claude:
- con 3 candidatos o más, levanta el modelo en el runner con la acción `.github/actions/decider-serve` (la misma que usa la sombra) y corre `scripts/decider/prefilter.ts`;
- con menos de 3, o con la variable del repo `DECIDER_PREFILTER` en `off`, no levanta nada.

Qué puede descartar (`scripts/decider/prefilter-plan.ts`): solo los candidatos que las palabras clave mandan a la cola y que la política B descarta. Nunca descarta:
- una alerta de las palabras clave;
- nada que el light scan haya alertado (puntaje de alerta en la cola, o `update` del light scan en el triage log);
- un descarte de las palabras clave (la sombra no mide esa transición contra el heavy scan);
- un titular que el modelo llama noticia de última hora sin tracker en la lista corta: es justo lo que el triage puede convertir en tracker nuevo. Se agregó tras la prueba local: un sismo con muertos en China que las palabras clave habían mandado a `china-tech-revolution`.

La compuerta (`src/lib/decider-gate.ts`) lee `public/_metrics/decider-shadow.json` y se abre sola cuando, sumando todos los días del archivo:
- hay al menos 7 días con candidatos que el heavy scan ya triagió;
- la coincidencia de la política B con el heavy scan supera a la de las palabras clave por 15 puntos o más (`bRight/n − kwRight/n`);
- de lo que B descartó, el heavy scan usó menos del 5 %, con al menos 30 descartes medidos;
- el archivo midió el mismo modelo y la misma revisión que corre el prefiltro.

Con la compuerta cerrada solo registra en el resumen del paso lo que descartaría. Abierta:
- quita esos candidatos de la entrada del triage;
- registra cada uno en `heavy-triage.json` como `discard` con la razón "decision-model prefilter (gate open)";
- si no queda ninguno, no llama al triage.

Nunca detiene el heavy scan: si el modelo no arranca, si una llamada falla tras dos reintentos o si se agota el presupuesto de 360 s, todo va al triage como antes. Cada paso del modelo tiene `continue-on-error` y un límite de tiempo.

Al 14 de diciembre la compuerta está cerrada solo por los días (4 de 7): B coincide 17.4 puntos más que las palabras clave y el heavy scan usó 3 de sus 67 descartes (4.5 %).

Al 24 de diciembre van 13 días y 1,347 decisiones comparadas. B coincide 24.1 puntos más que las palabras clave, pero el heavy scan usó 26 de sus 385 descartes (6.8 %, límite 5 %), así que la compuerta sigue cerrada. **El 15 de enero se decide:** si ese porcentaje sigue por encima del 5 %, se apaga el modelo de prueba.

### Procesadores sin bf16

GitHub reparte varios procesadores bajo la misma etiqueta de runner. De 18 corridas en modo sombra del 21 al 24 de diciembre, las 12 que terminaron tenían `avx512_bf16`; las 6 que no (4 en rojo, 2 cortadas a los 45 minutos) no la tenían. El modelo corre en bf16, y sin esas instrucciones ninguna petición responde en sus 60 s. Desde el 24 de diciembre `decider-serve` mira `/proc/cpuinfo` antes de instalar o descargar nada (`cpu-fit.sh`):
- el modo sombra se retira en verde, con un aviso que nombra el procesador, y la siguiente corrida empieza donde terminó la última registrada;
- el prefiltro del heavy scan pasa todo al triage, como siempre que el modelo no está.

Hasta el 30 de diciembre lo segundo no se cumplía: la ventana no podía empezar más de 48 h atrás y el light scan registra entre 1,000 y 1,800 candidatos al día, contra unos 600 que alcanzaban a medir las corridas (150 cada una, una de cada tres retirada). Casi todas las ventanas empezaban en ese límite y lo anterior se perdía. Ahora el límite son los 7 días que el triage log conserva siempre.

## Cómo repetir la evaluación

```bash
python3 -m venv .venv-decider && .venv-decider/bin/pip install "strands-decider[cpu]"
.venv-decider/bin/strands-decider serve StrandsAgents/strands-decider-E2B-gemma4-v2-2611 \
  --port 8011 --device cpu --dtype bfloat16 &          # bf16: in fp32 it does not fit in 16 GB
npx tsx scripts/eval/decider/kw-dump.ts scripts/eval/decider/results/kw.json
.venv-decider/bin/python scripts/eval/decider/run_eval.py hybrid 8011 scripts/eval/decider/results/e2b-hybrid.jsonl
python3 scripts/eval/decider/metrics.py scripts/eval/decider/results/e2b-hybrid.jsonl
```

`scripts/eval/decider/results/` guarda las corridas de esta evaluación:
- E2B híbrido y v1 híbrido, completas;
- dos titulares con el catálogo completo, como medición de latencia.

## Fuentes

- [GitHub: strands-labs/strands-decider](https://github.com/strands-labs/strands-decider)
- [Hugging Face: strands-decider-E2B-gemma4-v2-2611](https://huggingface.co/StrandsAgents/strands-decider-E2B-gemma4-v2-2611)
- [Dataconomy, 25 de noviembre de 2026: pesos abiertos de Strands Decider V2](https://dataconomy.com/2026/11/25/aws-releases-open-weight-strands-decider-v2-models/)
- [arXiv 2611.40528: Typed Decision Probabilities Can Fail Silently](https://arxiv.org/pdf/2611.40528)
- [arXiv 2611.27016: Same Facts, Different Decision](https://arxiv.org/pdf/2611.27016)
- [Hugging Face: decision models en llama.cpp](https://huggingface.blog/blog/ggml-org-decision-models-in-llamacpp/)
