# ADR-0006: Lo que está por venir tiene su propio archivo, con una fuente que nombra el día

**Estado:** Aceptado (2026-12-22)
**Fecha:** 2026-12-22
**Autores:** Watchboard

## Contexto

`DateFieldSchema` rechaza fechas futuras en los eventos, y así debe ser: un
evento es algo que pasó. Pero lo que está por venir (una elección, un fallo, el
fin de un mandato) solo existía como una frase dentro del texto de algún evento.
En 120 días, 111 frases de 49 temas nombraban una fecha futura y ninguna página
podía ordenarlas, mostrarlas ni dejar que alguien las guardara.

## Decisión

- `trackers/{slug}/data/upcoming.json`, opcional: `{id, date, until?, title,
  titleEs?, tentative?, eventId?, sources[]}`. `date` es un día o, si nadie ha
  dicho el día, un mes. Sin fuente no hay fila.
- **Una sola regla decide qué entra**, sin modelo (`scripts/settle-upcoming.ts`,
  en el cierre de la nocturna y en el escaneo): la página enlazada, o un evento
  del mismo tema que cita esa página, tiene que nombrar ese día; el título no
  puede decir una cifra ni un nombre que no estén ahí; y hace falta una fuente de
  nivel 1-2 o dos independientes de nivel 3. Lo que no cumple vuelve a como
  estaba o sale.
- **Una fila sale cuando pasa su día.** El sitio deja de mostrarla ese día; el
  archivo la guarda tres días más para que la nocturna busque qué ocurrió y lo
  registre como evento.
- **El español viaja en la fila** (`titleEs`), no en la memoria de traducción:
  es una línea, se escribe a la vez que la inglesa y una fecha no puede esperar
  a la siguiente corrida de traducción. En francés y portugués se muestra el
  inglés, marcado con `lang="en"`.

## Alternativas

- **Permitir fechas futuras en los eventos**: todo lo que lee eventos (el mapa,
  la línea de tiempo, los avisos, la actividad) da por hecho que ya ocurrieron.
- **Extraer las fechas del texto en cada compilación**, como hacía la edición:
  no distingue lo cancelado de lo vigente, y confunde un aniversario con una cita.

## Consecuencias

- Un archivo más que los agentes pueden escribir, con su control. Si las fechas
  dejan de alimentarse, la sección se vacía sola: nunca muestra algo pasado.
- Cada fecha con día tiene su archivo de calendario por idioma
  (`/dates/{slug}/{id}.ics` y `.es.ics`): dos archivos de ~600 bytes.
