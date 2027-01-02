# ADR-0007: El recap anual se hace solo, y cerrar una incidencia lo para

**Estado:** Propuesto
**Fecha:** 2027-01-01
**Autores:** Watchboard

## Contexto

Los dos recaps de 2026 (el año y sus buenas noticias) se escribieron y
revisaron a mano. Repetirlo cada año exige que alguien se acuerde en diciembre.
Dos cosas que se vieron al hacerlos pesan en el diseño:

- Nuestros datos no bastan. Enero y febrero de 2026 tienen menos de 90 eventos
  cada uno, porque el sitio empezaba, y la muerte de El Mencho no estaba en ninguno.
- El dueño los vio antes de que salieran y pidió cambios. Un video que sale en
  seis cuentas sin que nadie pueda pararlo no es aceptable.

## Decisión

- **Borrador el 30 de diciembre, publicación el 31 salvo que se pare**
  (`.github/workflows/year-recap.yml`), con un ensayo el 3 de diciembre. El
  borrador se manda al chat privado y abre una incidencia por video: cerrarla lo
  para. Si el borrador no pudo mandarse, no hay borrador y no se publica.
- **Un modelo elige y escribe; las reglas deciden** (`video/src/formats/recap-year.ts`).
  Cada noticia necesita una página de nivel 1-2 (1-3 en las buenas noticias) que
  se pueda leer, que hable de eso y que no sea anterior al hecho. Una cifra que esa
  página no imprime no sale. Al menos una noticia por mes.
- **Dos fuentes externas nuevas, ninguna como fuente de un hecho:**
  - la página del año de Wikipedia en inglés, solo para saber qué buscar;
  - Wikimedia Commons, para fotos CC0, de dominio público, CC BY o CC BY-SA, con
    autor, año y licencia en pantalla. Un modelo mira las candidatas; si ninguna
    muestra el tema, puede usar una del lugar, rotulada como tal, o ninguna.
- **El borrador pasa de una corrida a otra como artefacto**, no como commit: son
  unos 100 MB de video. Solo se acepta de corridas en `main` de ese diciembre
  (`scripts/ci/recap-draft.sh`).
- **El registro de publicación** es `public/_social/video-post-recap-<año>[-good].json`.
  Si existe, aunque esté a medias, ningún cron vuelve a publicar.

## Consecuencias

- Son tres sesiones de modelo por video y por corrida, unas doce al año con el ensayo.
- Un cron de GitHub puede no llegar: el borrador y la publicación tienen un
  segundo horario, que no hace nada si el primero funcionó.
- Lo que ocurra entre el borrador y la publicación no está en el video. El 31 se
  manda al chat privado lo más contado desde entonces, y el cierre del video dice
  su fecha.
- Si Wikipedia o Commons no contestan, el recap sale igual, con menos de dónde
  elegir o con mapas en lugar de fotos.

## Alternativas consideradas

- **Publicar el mismo día 30 sin aviso**: nadie podría pararlo.
- **Esperar un sí para publicar**: el 31 de diciembre es fácil que nadie conteste.
- **Un recap cada mes**: el dueño lo descartó.
- **Solo nuestros eventos**: se les escapan noticias del año.

## Referencias

- `docs/guide/video.md`, «Year recap»
- Recaps de 2026: `video/recaps/2026/`
