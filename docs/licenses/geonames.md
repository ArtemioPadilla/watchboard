# GeoNames

- Source: `https://download.geonames.org/export/dump/` (cities15000, admin1CodesASCII, allCountries)
- License: CC BY 4.0.
- Used in `src/data/known-places.json`, built by hand with `scripts/geo/build-known-places.ts`: names and rounded positions of cities of 15,000 people or more and of the places our maps name. Read at build time and by the data checks (`scripts/lib/place-check.ts`, `src/lib/event-places.ts`); never sent to the browser.
- Attribution shown: on `/sources/`.
