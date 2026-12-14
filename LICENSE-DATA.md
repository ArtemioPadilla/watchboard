# Licence for Watchboard data and text

Copyright © 2026 Watchboard (Artemio Padilla). All rights reserved.

*Resumen en español más abajo.*

## Two licences, two kinds of material

**Code: MIT.** The [MIT licence](LICENSE) covers the source code in this
repository: the site and its components, the scripts, the workflows, the
Worker, the MCP server and the video templates. You may use, copy, modify and
redistribute the code under its terms.

**Data and text: all rights reserved, embeds free.** The MIT licence does **not** cover
Watchboard's data and text. That means:

- everything under `trackers/` (tracker configurations, `data/`, and the
  translated `data-es/`, `data-fr/`, `data-pt/` copies);
- what the site and its channels publish from it: the public JSON API
  (`/api/v1/`, `/api/data/`, `/api/cards/`), the RSS, JSON and OPML feeds,
  the alerts file, the embeddable cards (`/embed/`), the OG images, the daily
  videos, and the Telegram, Bluesky and X posts;
- the text itself wherever it appears: summaries, digests, headlines, event
  descriptions, KPI values and labels, claims, and their translations.

Much of that text is written by a language model from sources it cites
("AI-generated summary from cited sources"; see the
[methodology](https://watchboard.dev/methodology/)). The selection,
structure, sourcing and tiering are Watchboard's work and are covered by this
notice.

## What you may do without asking

- **Embed a tracker card** (`/embed/{slug}/`) on any site, including one with
  ads or a paywall, with the code from the [embed guide](https://watchboard.dev/embeds/),
  as long as the card stays unmodified: its attribution, the "Open on
  Watchboard" link back and the AI label ("AI-generated summary from cited
  sources") stay visible and intact. Do not crop, cover, restyle or rewrite
  the card, and do not frame it so that any of those is hidden. The
  `theme` and `lang` options the guide documents are not modifications.
  This permission covers showing the card as Watchboard serves it; it is not
  a licence to copy the data or text out of it.
- Read the site, subscribe to the feeds, and query the API or run the MCP
  server for your own reading and research.
- Quote short excerpts (a figure, a sentence, a headline) in reporting,
  commentary, criticism, teaching or research, with attribution and a link:
  "Watchboard (watchboard.dev), AI-generated summary" plus the URL of the page
  you quote. Check the source Watchboard cites for a figure before you rely on
  it.
- Link to any page.

Nothing here limits what the law already allows you, such as fair use, fair
dealing or the right of quotation (*derecho de cita*).

## What needs permission

Anything else, for example:

- republishing, mirroring or redistributing the data or text, in whole or in
  substantial part, including through a public copy of the built site or the
  Docker image;
- building a dataset, product or service from it;
- training, fine-tuning or evaluating an AI model on it;
- any commercial use of the data or text (embedding the unmodified card on a
  commercial site is not this; see above);
- embedding a modified card, or framing any other page of the site.

GitHub's Terms of Service let users view and fork this public repository on
GitHub; that does not grant a licence to republish the data or text anywhere
else.

## How to ask

Embedding the unmodified card needs no request. For the uses above, open an
issue with the
[data and text reuse request template](https://github.com/ArtemioPadilla/watchboard/issues/new?template=embed-permission.yml)
saying what you want to use, where and how, and wait for the answer in that
issue. The issue is public; do not post anything you want to keep private.

## Third-party material

Sources cited by Watchboard belong to their publishers. Images and videos
shown with events (thumbnails taken from a publisher's page, Wikimedia
Commons files, YouTube clips) remain the property of their owners under their
own terms; this notice grants nothing in them. Map tiles, geographic layers
and live feeds keep the licences recorded in `docs/licenses/` and on
[/sources/](https://watchboard.dev/sources/).

---

## Resumen en español

- **El código** de este repositorio se publica con la [licencia MIT](LICENSE).
- **Los datos y los textos** de Watchboard no: todo lo que hay en `trackers/`
  y lo que el sitio publica a partir de ello (API JSON, feeds RSS, tarjetas
  para insertar, imágenes OG, videos, publicaciones en redes, resúmenes,
  titulares, cifras y sus traducciones) es © Watchboard, todos los derechos
  reservados.
- **Insertar una tarjeta es libre**: puedes poner la tarjeta de un tracker
  (`/embed/`) en cualquier sitio, también uno con anuncios o muro de pago, con
  el código de la [guía de inserción](https://watchboard.dev/es/embeds/), sin
  pedir permiso, siempre que la tarjeta quede sin modificar: la atribución, el
  enlace «Abrir en Watchboard» y la etiqueta de IA visibles e intactos (sin
  recortarla, taparla ni cambiarle el estilo). Las opciones `theme` y `lang`
  de la guía no cuentan como modificación. Esto no autoriza a copiar los datos
  o textos de la tarjeta.
- **Sin pedir permiso** también puedes leer el sitio, suscribirte a los feeds,
  consultar la API o el servidor MCP para tu propia lectura, enlazar cualquier
  página y citar fragmentos breves con atribución y enlace: «Watchboard
  (watchboard.dev), resumen generado con IA» más la URL. Esto no limita el
  derecho de cita ni lo que la ley ya permite.
- **Con permiso**: republicar o redistribuir los datos o textos, crear con
  ellos un conjunto de datos, producto o servicio, entrenar o evaluar un
  modelo de IA, cualquier uso comercial de los datos o textos, e insertar una
  tarjeta modificada u otra página del sitio.
- **Cómo pedirlo**: abre un issue con la
  [plantilla de solicitud de reutilización de datos y textos](https://github.com/ArtemioPadilla/watchboard/issues/new?template=embed-permission.yml)
  explicando qué quieres usar, dónde y cómo, y espera la respuesta en el mismo
  issue. Para insertar la tarjeta sin modificar no hace falta pedir nada.
- Las fuentes citadas, las imágenes y los videos de terceros siguen siendo de
  sus dueños.
