# Licence for Watchboard data and text

Copyright © 2026 Watchboard (Artemio Padilla). All rights reserved.

*Resumen en español más abajo.*

## Two licences, two kinds of material

**Code: MIT.** The [MIT licence](LICENSE) covers the source code in this
repository: the site and its components, the scripts, the workflows, the
Worker, the MCP server and the video templates. You may use, copy, modify and
redistribute the code under its terms.

**Data and text: all rights reserved.** The MIT licence does **not** cover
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

- embedding a Watchboard card (`/embed/`) or any other page on another site;
- republishing, mirroring or redistributing the data or text, in whole or in
  substantial part, including through a public copy of the built site or the
  Docker image;
- building a dataset, product, service or model from it;
- any commercial use of the data or text.

GitHub's Terms of Service let users view and fork this public repository on
GitHub; that does not grant a licence to republish the data or text anywhere
else.

## How to ask

- To embed a card: open an issue with the
  [embed permission template](https://github.com/ArtemioPadilla/watchboard/issues/new?template=embed-permission.yml).
  The [embed guide](https://watchboard.dev/embeds/) explains what the card
  shows and the conditions (the attribution, the link back and the AI label
  stay intact).
- For anything else: [open an issue](https://github.com/ArtemioPadilla/watchboard/issues/new/choose)
  saying what you want to use, where and how.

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
- **Sin pedir permiso** puedes leer el sitio, suscribirte a los feeds,
  consultar la API o el servidor MCP para tu propia lectura, enlazar cualquier
  página y citar fragmentos breves con atribución y enlace: «Watchboard
  (watchboard.dev), resumen generado con IA» más la URL. Esto no limita el
  derecho de cita ni lo que la ley ya permite.
- **Con permiso**: insertar una tarjeta (`/embed/`) en otro sitio,
  republicar o redistribuir los datos o textos, crear con ellos un conjunto
  de datos, producto o modelo, y cualquier uso comercial.
- **Cómo pedirlo**: para insertar una tarjeta, abre un issue con la
  [plantilla de permiso de inserción](https://github.com/ArtemioPadilla/watchboard/issues/new?template=embed-permission.yml);
  para lo demás, [abre un issue](https://github.com/ArtemioPadilla/watchboard/issues/new/choose)
  explicando qué quieres usar, dónde y cómo.
- Las fuentes citadas, las imágenes y los videos de terceros siguen siendo de
  sus dueños.
