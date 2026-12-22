# Font licences

The three typefaces bundled in `public/fonts/` are published under the SIL Open
Font License 1.1, which requires its text to accompany the font files.

| font | files | licence |
| --- | --- | --- |
| JetBrains Mono | `JetBrainsMono-Regular.ttf`, `jetbrains-mono-latin.woff2`, `jetbrains-mono-ext.woff2` | [`JetBrainsMono-OFL.txt`](./JetBrainsMono-OFL.txt) |
| DM Sans | `dm-sans-latin.woff2`, `dm-sans-ext.woff2` | [`DMSans-OFL.txt`](./DMSans-OFL.txt) |
| Cormorant Garamond | `cormorant-garamond-latin.woff2`, `cormorant-garamond-ext.woff2`, `cormorant-garamond-italic.woff` | [`Cormorant-OFL.txt`](./Cormorant-OFL.txt) |

Each file is the verbatim `OFL.txt` from that font's own upstream repository,
carrying its own copyright line. They were not reconstructed — a wrong
copyright line asserts something false about someone else's work, which is
worse than a missing file.

Sources: [JetBrains/JetBrainsMono](https://github.com/JetBrains/JetBrainsMono),
[googlefonts/dm-fonts](https://github.com/googlefonts/dm-fonts),
[CatharsisFonts/Cormorant](https://github.com/CatharsisFonts/Cormorant).

## Why two files per font

Until 2026-12-22 each `-latin.woff2` also held Cyrillic, Greek, Vietnamese and
hundreds of symbols: 223 KB for a home page that used none of them. They were
cut in two with fonttools, no glyph lost, and `unicode-range` in
`src/styles/global.css` tells the browser which one a page needs (105 KB for
Spanish or English). To cut a newer version of a font the same way:

```bash
pip install fonttools brotli
pyftsubset font.woff2 --flavor=woff2 --output-file=font-latin.woff2 \
  --unicodes="<the unicode-range of that file in global.css>" \
  --layout-features=kern,mark,mkmk,ccmp,locl,tnum,lnum,frac,liga
```

JetBrains Mono goes without `liga` and `calt`: they turn `->` and `!=` into
other signs, which is for code.
