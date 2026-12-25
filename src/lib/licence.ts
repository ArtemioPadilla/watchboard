/**
 * licence.ts — the terms Watchboard's data and text are published under
 * (owner decision on review item D-05; full notice in LICENSE-DATA.md).
 *
 * The MIT licence in LICENSE covers the code only. Data and text (trackers/**,
 * the public API, the feeds, generated summaries) are © Watchboard, all rights
 * reserved. Two things are free without asking: embedding a /embed/ card
 * unmodified, with its attribution, link back and AI label intact (owner
 * decision LI, 2026-12), and short quotes with attribution and a link.
 * Republishing, datasets, AI training and commercial reuse need permission.
 *
 * Pure and import-free, so ai-disclosure.ts (imported by many Node scripts)
 * can put the line in the API disclaimer without pulling in methodology.ts.
 */

/** Same repository as REPO_URL in methodology.ts (a test keeps them equal). */
export const LICENCE_REPO_URL = 'https://github.com/ArtemioPadilla/watchboard';

export const DATA_LICENSE_URL = `${LICENCE_REPO_URL}/blob/main/LICENSE-DATA.md`;
export const CODE_LICENSE_URL = `${LICENCE_REPO_URL}/blob/main/LICENSE`;

/** What /sources/ says of the layers we made ourselves: the same as the API says of its data. */
export const OWN_LAYER_LICENSE = '© Watchboard, all rights reserved';

/** One line for machine-readable surfaces (the `license` field of the API disclaimer). */
export const DATA_LICENSE_LINE =
  `Data and text © Watchboard, all rights reserved (code: MIT). Embedding the /embed/ cards unmodified, and short quotes, ` +
  `with attribution and a link are free; republishing, datasets, AI training, commercial or other reuse of the data or text ` +
  `needs permission: ${DATA_LICENSE_URL}`;
