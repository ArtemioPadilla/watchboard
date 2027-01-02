---
version: alpha
name: "watchboard"
description: "A daily paper with a map in it. Dark, quiet, set in two typefaces; colour is kept for the data."
colors:
  background: "#0a0b0e"
  surface: "#12141a"
  surface-raised: "#181b23"
  surface-hover: "#1e2130"
  outline: "#2a2d3a"
  outline-strong: "#363a4a"
  on-background: "#e8e9ed"
  on-background-muted: "#9498a8"
  here: "#f39c12"
  alert: "#e74c3c"
  live: "#2ecc71"
  link: "#3498db"
typography:
  headline: { fontFamily: "Cormorant Garamond", fontSize: "1.75rem", fontWeight: 600, lineHeight: 1.2 }
  title: { fontFamily: "Cormorant Garamond", fontSize: "1.25rem", fontWeight: 600, lineHeight: 1.3 }
  body: { fontFamily: "DM Sans", fontSize: "1rem", fontWeight: 400, lineHeight: 1.6 }
  control: { fontFamily: "DM Sans", fontSize: "0.875rem", fontWeight: 500, lineHeight: 1.4 }
  note: { fontFamily: "DM Sans", fontSize: "0.75rem", fontWeight: 400, lineHeight: 1.4 }
rounded:
  mark: "3px"
  panel: "8px"
  pill: "999px"
---

# How Watchboard looks

One look for the whole site: the page of a story, the map in it, the home map and
the 3D globe. The values above are the ones in `:root` (`src/styles/global.css`);
`tests/design-rules.test.ts` fails if the two disagree.

## Rules

**Type.** DM Sans for everything a reader reads or presses. Cormorant Garamond for
titles, for the date the map is showing and for a figure that stands alone (with
`font-variant-numeric: lining-nums`: its old-style 1 reads as an I). No terminal typeface: figures that
change in place (clocks, counters) use DM Sans with `font-variant-numeric:
tabular-nums`. JetBrains Mono is for code only (`/api/`, `/guide/`).

**Case.** Sentence case, no added letter-spacing. Capitals are for acronyms (UTC,
GPS, UN) and nothing else: neither `text-transform: uppercase` nor a label typed
in capitals.

**Sizes.** Five: 12, 14, 16, 20 and 28 px. Controls are 14, notes and labels on the
map 12, what is made to be read 16. Nothing is under 12.

**Pages.** Menu, content and footer share one width (`--page-width`, 1080 px) and one
margin (`--page-pad`), so they start on the same line. A page's title is `--font-page`,
a headline that opens its own page `--font-article`, a section `--font-section`. A line
to read is `--measure` wide: 80 letters at most. A page of text is `.reading-page`. What
you write in has the `--field-border` outline, what you press `--pill-border`.

**Source tier.** One drawing, `TierPill` ("tier 2" in a pill of the tier's colour), and one
name per tier (`src/lib/tier-utils.ts`). Never "T2".

**Shapes.** What you press is a pill with a one-pixel outline and no fill, at least
32 px tall (24 is the floor inside a dense list). What holds things is a panel
with 8 px corners. Swatches and bars of a chart have 3 px.

**Pressed** dims to 70 % while the finger is down (one rule in `global.css`), so a
phone, which has no hover, answers too.

**Colour is for data.** Categories, source tiers and map marks carry colour, in a
dot or a mark, never as the fill of a box or the colour of a whole label. Outside
the data only three colours mean something:

| | Means |
|---|---|
| Amber | where you are: the current page, the topic you follow |
| Red | breaking news and harm |
| Green | live |

**Selected** looks the same everywhere: `--selected-bg` with `--selected-text`.
A tab in a row of tabs is the one exception: amber underline, as in the menu.

**Panels over a map** are all but opaque (`--panel-solid`, 98.5 %: under a fully opaque one that scrolls, Chromium stops drawing the globe) with an outline, no blur; pills over
it use `--panel`. Nothing glows. Shared classes: `.wb-pill`, `.wb-panel`, `.wb-count`.
In a dialog the one thing to press is `.wb-pill--main` (the light fill) and what only
undoes or skips is `.wb-pill--text`.

**Motion.** Name what changes (`transition: border-color 0.15s`), never `all`. What
may repeat for ever is listed in `tests/motion-inventory.test.ts`.

## Tokens

| Token | For |
|---|---|
| `--font-text`, `--font-title`, `--font-code` | the three families |
| `--size-note` … `--size-headline` | the five sizes |
| `--radius-mark`, `--radius-panel`, `--radius-pill` | the three corners |
| `--font-page`, `--font-article`, `--font-section` | the title of a page, of an article, of a section |
| `--page-width`, `--page-pad`, `--page-top`, `--measure` | where a page starts and how long its lines are |
| `--panel-solid`, `--panel`, `--scrim` | a panel; a pill over a map; what dims the page |
| `--fill-soft`, `--fill-hover` | a quiet block; the row under the pointer |
| `--selected-bg`, `--selected-text` | what is selected |
| `--here`, `--alert`, `--live` | the three colours with a meaning |

Colours of the data are not tokens: categories are in `src/lib/map-style.ts`,
tiers in `--tier-1` … `--tier-4`.

## How it is kept

`npm run check-design` counts, file by file, colours written by hand, the terminal
typeface, `text-transform: uppercase` and `transition: all`, and fails when a file
has more than `design-baseline.json` allows. The numbers only go down: after
cleaning a file run `npm run check-design -- --update`. The same rule runs in the
tests. If a colour is really data, put it in `src/lib/`, which is not counted.

The format is [DESIGN.md](https://github.com/google-labs-code/design.md); the idea
of a contract with a check behind it comes from the `inceptor` starter. Its
components are not used here.
