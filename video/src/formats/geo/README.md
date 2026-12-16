# geo/

`world-110m.json` is the globe every format draws at low zoom: Natural Earth
1:110m Admin 0 countries (public domain, `ne_110m_admin_0_countries.geojson`
from `nvkelso/natural-earth-vector`), reduced to a `name`
property (`iso` is always null; nothing reads it), coordinates rounded to 2 decimals and rings oriented the way
d3-geo expects (exterior clockwise, holes counter-clockwise, as `orient()` in
`../geo-crop.ts` does). It is committed because every render needs it and it
is about 170 KB.

The 1:10m shapes for the zoomed-in regions are not committed: `cli.ts
fetch-assets` downloads them pinned by sha256 (`../pinned.ts`) and `cli.ts
assets` crops them to the region each plan's cameras visit (`../geo-crop.ts`).
