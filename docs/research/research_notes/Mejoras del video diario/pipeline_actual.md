# Baseline: the Watchboard daily brief video and its pipeline (as of 2026-12-15)

Scope: what the published video looks and sounds like now, how it is made, its measured technical properties and audience results, known weaknesses, and the limits any improvement has to work within. Everything below was read from the repo at `main` (shallow clone, 2026-12-15 07:05 UTC), from read-only `gh api` calls on ArtemioPadilla/watchboard, and from the real MP4s of two production runs. I downloaded those MP4s and inspected them with ffprobe/ffmpeg and with my own eyes on extracted frames.

**Downloaded artefacts** (untrusted data, inspected only with ffprobe/ffmpeg/Read):
- `research_notes/Mejoras del video diario/current_video/run-49428174106/`: the latest production run, 2026-12-15, cut **daily** (`WatchboardDaily`). Files: `watchboard-2026-12-15.mp4` (silent render), `watchboard-2026-12-15-narrated-en.mp4` (**the file posted to Bluesky and Telegram**), `watchboard-2026-12-15-narrated-es.mp4`, `narration-en.mp3`, `narration-es.mp3`, `captions-en.ass`, `captions-es.ass`. Source: artifact `daily-video-49428174106` of [run 49428174106](https://github.com/ArtemioPadilla/watchboard/actions/runs/49428174106).
- `research_notes/Mejoras del video diario/current_video/run-49045275711-hook/`: run of 2026-12-13, cut **hook** (`WatchboardDaily-Hook`), before captions existed. Files: `watchboard-2026-12-13.mp4`, `watchboard-2026-12-13-narrated-en.mp4`, `narration-en.mp3`. Source: [run 49045275711](https://github.com/ArtemioPadilla/watchboard/actions/runs/49045275711).
- The `daily-video` release does **not exist** (`GET releases/tags/daily-video` → 404), because it is only created once `META_PAGE_ACCESS_TOKEN` is set. Workflow artifacts (30-day retention) were the only way to get the files.

**Extracted frames**, 540 px wide, in `research_notes/Mejoras del video diario/current_video/frames/`:
- Daily cut, 2026-12-15, narrated-en: `daily-2026-12-15_t00.0s.png`, `_t00.5s`, `_t02.0s`, `_t03.0s`, `_t04.0s`, `_t05.5s`, `_t07.6s`, `_t08.6s`, `_t10.5s`, `_t13.0s`, `_t14.5s`, `_t16.0s`, `_t18.0s`, `_t20.0s`, `_t22.3s` (15 files).
- Hook cut, 2026-12-13, narrated-en: `hook-2026-12-13_t00.3s.png`, `_t01.5s`, `_t04.5s`, `_t16.5s` (4 files).

---

## 1. How the video is built: scenes, timing, look, sound and content selection

### Takeaway
One Remotion 4 project renders two breaking-news cuts that alternate by ISO week, plus a progress brief. The **daily** cut is 23.0 s: a 3 s logo intro, three 5 s tracker slides over a persistent canvas night-globe, and a 5 s outro. The **hook** cut is 18.0 s: a 2 s full-screen headline, slides of 5 s, 4 s and 4 s with **no globe**, and a 3 s "Follow" card.

ElevenLabs narration (Adam voice), the music mix, loudness normalisation and burned-in captions are all added afterwards with ffmpeg. Content is ranked by deterministic code with no LLM: freshness, `breaking` flag, activity index, escalation and novelty, with a 14-day no-repeat rule for headlines. Each slide's image, KPI and source are taken from the tracker's latest data, **not matched to the headline**.

### Cited Findings

**Compositions and timing**
- Four compositions at 1080×1920, 30 fps: `WatchboardDaily` (dark), `WatchboardProgress` (the same `Video` component with the `day` theme), `WatchboardDaily-Hook` and `WatchboardDaily-Short` (one tracker). — [video/src/Root.tsx](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/Root.tsx)
- Daily/progress frame layout: `INTRO_FRAMES=90` (3 s), `SLIDE_FRAMES=150` (5 s each, up to 3 trackers) and `OUTRO_FRAMES=150` (5 s), for 690 frames or 23 s. There is a global 8-frame fade from black. — [video/src/Video.tsx#L34-L36, L80](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/Video.tsx)
- Hook layout: `HOOK_FRAMES=60` (2 s), lead slide 150 (5 s), secondaries 120 (4 s each) and `CTA_FRAMES=90` (3 s), for 540 frames or 18 s. The hook cut passes **no `geoFeatures` or `earthTexture`**, so it has no globe, and it renders the "derived" headline (`deriveHookHeadline`). `scripts/generate-hook.ts` (LLM hook candidates) is not wired into any workflow. — [video/src/HookVideo.tsx#L37-L40](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/HookVideo.tsx); CLAUDE.md "generate-hook.ts … Not wired"
- Cut selection: odd ISO week → `daily`, even ISO week → `hook`, by the run's UTC date; the repo variable `VIDEO_CUT` can pin one. 2026-W51 is odd, so the 2026-12-15 run printed `[cut] 2026-12-15: daily (WatchboardDaily) — alternating by ISO week: 2026-W51 is odd`. Owner decision V1, taken 2026-12-09. — [video/src/select-cut.ts#L45-L88](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/select-cut.ts); job log of [run 49428174106](https://github.com/ArtemioPadilla/watchboard/actions/runs/49428174106)
- When `mapEnabled === false` and the tracker has events, a `TimelineSlide` replaces the `TrackerSlide`. — [video/src/Video.tsx](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/Video.tsx)

**Visual design**
- Defaults in `slide-style.ts`:
  - Image card: 852 px wide at 40 % from the top, 2 px accent border.
  - Tracker name: monospace, 54 px, letter-spacing 15, accent colour, uppercase.
  - Headline: DM Sans 700, 42 px with a thumbnail and 48 px without; `maxWidth` 940; truncated at 150 characters (`smartTruncate`) and clipped at `maxHeight: 5em`.
  - KPI: label 22 px grey `#9498a8`, value 56/72 px in the accent colour between «/» chevrons.
  - Tier badge: 29 px. Source text: 32 px grey.
  - Animation: enter spring of 20 frames, exit of 15 frames (fade + 80 px slide down), headline delay 20 frames, KPI 35, source 50, image 20.
  - Intro: "WATCHBOARD" 96 px red `#e74c3c`, "DAILY INTELLIGENCE BRIEF" 50 px, date 70 px, at delays of 8/30/50 frames.
  - Outro: "watchboard.dev" 94 px; stats line 28 px; "SUBSCRIBE · COLLABORATE · GET KNOWLEDGE" 22 px.
  - Source: [video/src/data/slide-style.ts#L117-L205, L385-L421, L492-L516](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/data/slide-style.ts); [video/src/components/Outro.tsx#L118-L145](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/components/Outro.tsx)
- Accent colours per slide in the dark theme come from `SLIDE_ACCENTS`, visible in the frames as red, then blue, then amber. The day theme uses amber `#f0a500`, green `#27ae60` and blue `#2980b9`. Dark background: `#0a0b0e`, a starfield of 120 stars, a grid, a vignette and a red scanline. — [video/src/Video.tsx](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/Video.tsx); [video/src/components/Background.tsx](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/components/Background.tsx)
- **Fonts are never loaded.** The only Google Fonts `@import` (DM Sans, JetBrains Mono) is in `video/src/styles/global.css`, and that file is imported nowhere. There is no `@remotion/google-fonts` or `loadFont` either; a grep of `src/`, `render.ts`, `prep-studio.ts` and `remotion.config.ts` finds nothing. The frames show generic fallback faces: an Arial/Liberation-like sans and a Courier/Liberation-Mono-like mono. The hook text falls back from `Inter` to the system sans. — [video/src/styles/global.css#L21](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/styles/global.css); frames `daily-2026-12-15_t02.0s.png`, `_t05.5s.png`, `hook-2026-12-13_t00.3s.png`
- The README's "Design system" still advertises DM Sans/JetBrains Mono. — [video/README.md](https://github.com/ArtemioPadilla/watchboard/blob/main/video/README.md)

**Globe**
- `CanvasGlobe` is a hand-written orthographic projection drawn on a 700×700 canvas in the top 55 % of the frame. It uses the NASA night-lights texture for the dark theme and a day texture for progress, plus `countries-110m.json`.
- It eases to each tracker's `mapCenter` in about 15 frames with a fast-out bezier, holds there with a pulsing accent dot, and eases out before the next slide. That rotation *is* the only transition between trackers.
- `dpr = 1`. CLAUDE.md says "DPR is hard-coded to 2", but the code comment explains why that was abandoned, so the doc has drifted.
- Sources: [video/src/components/CanvasGlobe.tsx#L60-L151, L596-L603](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/components/CanvasGlobe.tsx); [video/render.ts](https://github.com/ArtemioPadilla/watchboard/blob/main/video/render.ts) (`EARTH_TEXTURE_DARK/DAY`)

**Music**
- There is a single track. `video/music/globe-insight-apple-keynote.mp3` is 25.05 s, MP3 128 kbps, and identical (same md5) to `public/bg-music.mp3` and `src/assets/bg-music.mp3`.
- `render.ts` "rotates" by `musicFiles[dayOfYear % musicFiles.length]`, which with one file is a no-op. PR #98 (2026-04-13) removed the other 8 tracks.
- Inside the render the music plays at `volume={0.6}` and loops.
- Sources: [video/render.ts#L289](https://github.com/ArtemioPadilla/watchboard/blob/main/video/render.ts); [PR #98](https://github.com/ArtemioPadilla/watchboard/pull/98); [video/src/Video.tsx#L115](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/Video.tsx)

**Narration (ElevenLabs)**
- Request: `POST /v1/text-to-speech/{voice}/with-timestamps?output_format=mp3_44100_128`, model `eleven_multilingual_v2`, `voice_settings {stability 0.5, similarity_boost 0.75, style 0.2, speaker_boost}`.
- Voices: English "Adam" `pNInz6obpgDQGcFmaJgB` ("deep, newsreader register"); Spanish "Antoni" `ErXwobaYiN019PkySvjV`. `ELEVENLABS_VOICE_EN/ES` are unset, so the defaults are used.
- Source: [scripts/narrate-elevenlabs.ts#L60-L68, L384-L398](https://github.com/ArtemioPadilla/watchboard/blob/main/scripts/narrate-elevenlabs.ts)
- The script is written to fit the picture:
  - It contains headlines only, one per tracker, then a closing line: "These and N more, with full timelines and sources, at watchboard dot dev." KPI values are deliberately not spoken.
  - Budget = `(videoSeconds − leadIn) × 14 chars/s × 0.9`. Pauses are `<break time="0.6s"/>` between items and 0.7 s before the closing line.
  - A trailing headline that does not fit is **dropped**, never truncated.
  - Lead-in is 3 s for daily/progress and 2 s for hook.
  - Source: [scripts/narrate-elevenlabs.ts#L106-L135, L194-L330](https://github.com/ArtemioPadilla/watchboard/blob/main/scripts/narrate-elevenlabs.ts)

**Mixing**
- [video/mix-narration.sh](https://github.com/ArtemioPadilla/watchboard/blob/main/video/mix-narration.sh) does the following:
  - Music `volume=0.4` and voice `adelay=<lead-in>, volume=0.9`, combined with `amix … normalize=0`.
  - Two-pass `loudnorm` to I = −14 LUFS, TP = −1.5 dBTP, LRA 18; AAC at 48 kHz.
  - The step fails if the result is outside −14 ± 1 LUFS and warns if the voice is less than 6 dB above the music.
  - There is **no ducking or sidechain**: the music level is constant under the voice.
- Since the render already applies 0.6, the effective music gain is 0.6 × 0.4 = 0.24.

**Captions**
- [video/src/build-captions.ts](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/build-captions.ts) and [video/src/captions.ts#L56-L59, L317-L326, L418](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/captions.ts) do the following:
  - Convert the ElevenLabs character alignment to words, shifted by the same lead-in as the mix.
  - Group them into pages of at most 2 lines of 20 characters, never across a sentence end or a pause longer than 450 ms.
  - Write an ASS file: DejaVu Sans Bold 68 px, white text with a 6 px black outline and 2 px shadow, alignment 8 (**top-centre**), `MarginV` 300 px, the word being spoken in amber `#f0c060`. The voice's "dot dev" is written as "watchboard.dev".
- [video/burn-captions.sh](https://github.com/ArtemioPadilla/watchboard/blob/main/video/burn-captions.sh) re-encodes with `libx264 -preset medium -crf 18`, copies the audio, and checks the streams, the duration and that the first caption frame really changed.
- Merged 2026-12-14 in [PR #592](https://github.com/ArtemioPadilla/watchboard/pull/592).

**Content selection** ([video/src/data/fetch-breaking.ts](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/data/fetch-breaking.ts))
- Breaking (conflict) score:
  - +100 if `meta.breaking`.
  - Up to +25 from the activity index (`ACTIVITY_BONUS_MAX`).
  - Age ≤ 1 d: +30; ≤ 7 d: +15; ≤ 30 d: +5.
  - +10 for the conflict domain, +5 for live trackers, +3 if `dayCount > 0`.
  - Plus an escalation bonus, minus a cooldown penalty, plus or minus the novelty bonus (lines 726–779).
- Exclusions:
  - A headline shown in either brief in the last 14 days (`HEADLINE_DEDUP_DAYS=14`).
  - A tracker not updated within 72 h; progress uses 14 days (`MAX_AGE_HOURS`).
  - A dated headline older than 72 h.
  - Setback headlines (progress brief only).
- Minimum items: 1 for breaking, 2 for progress; below that the run exits 78 and the day is skipped (lines 161–177).
- At most 2 trackers per domain (`pickWithDiversity`, line 966).
- Headline source: `meta.heroHeadline`. The progress brief falls back to the newest verified event (#609).
- **Thumbnail:** the first image found in the media of the newest 5 event-partition files of the tracker (`findThumbnailUrls`, lines 583–626), fetched by `render.ts`, which falls back to `og:image`.
- **KPI:** the tracker's `kpis[0]`. **Source label and tier:** those of that KPI (lines 885–922).
- **Inference:** none of the three is chosen to match the headline.

### Inferences
- The design intent (DM Sans/JetBrains Mono and a "newsroom" look) never reaches production. Every render, in Studio and in CI, uses whatever fallback fonts Chromium finds. Loading fonts properly (e.g. `@remotion/google-fonts` or bundled font files) is a zero-cost fix with a large visual effect.
- The only motion grammar is spring-in/fade-out cards over a slowly rotating globe. There are no hard cuts, no camera moves on the photo (Ken Burns), no data animation (the `KpiCounter` component exists but `TrackerSlide` does not use it), and no map zoom to the location.

### Gaps
- I did not render stills with Remotion locally; the CI artefacts were enough. The progress (day-theme) composition was not inspected visually, because it has not been published since 2026-12-07 and its artefacts in the inspected runs were skipped. An older progress artefact exists: `daily-video-progress-47762394876` (37 MB, 2026-12-07).

---

## 2. What the published video actually looks and sounds like (measured)

### Takeaway
The 2026-12-15 published file is a 23.1 s H.264 1080×1920/30 fps video at about 4 Mb/s with AAC stereo audio at −13.9 LUFS. Its first frame is black, and the first news text appears only at 3.0–3.7 s.

The voice runs behind the pictures. Headline 2 spills into slide 3, and **slide 3 (Sheinbaum) is never narrated**: its 5 s play under the tail of the Lebanon sentence and the closing call to action. Top-centre karaoke captions repeat the on-screen headline. The KPI row and the source row sit in the bottom 13–3 % of the frame, inside the area platform UI covers, and the source text runs off the right edge.

Images and KPIs often do not match the headline: an Ebola photo for a sanctions story, a Sheinbaum–Xi handshake for a treason charge, KPIs dated August and September. The outro says "30 TRACKERS" while the voice says "These and 121 more".

### Cited Findings

**Technical properties, daily cut 2026-12-15** — ffprobe/ebur128 on the artefacts of [run 49428174106](https://github.com/ArtemioPadilla/watchboard/actions/runs/49428174106)

| file | duration | video | audio | size | integrated loudness / LRA / true peak |
|---|---|---|---|---|---|
| `watchboard-2026-12-15-narrated-en.mp4` (posted) | 23.10 s, 690 frames | H.264 High, 1080×1920, 30 fps, 3.80 Mb/s, yuvj420p | AAC LC 48 kHz stereo, 197 kb/s | 11.5 MB | **−13.9 LUFS**, LRA 2.8 LU, −1.3 dBFS |
| `watchboard-2026-12-15.mp4` (silent render) | 23.06 s | H.264 4.28 Mb/s | AAC 317 kb/s (music only) | 13.3 MB | −21.4 LUFS, LRA 1.5 |
| `watchboard-2026-12-15-narrated-es.mp4` | 23.10 s | H.264 3.95 Mb/s | AAC | 12.0 MB | −14.2 LUFS, LRA 10.9 (long music-only tail) |
| `narration-en.mp3` | 19.12 s | — | MP3 44.1 kHz mono 128 kb/s | 306 KB | −17.2 LUFS |

- Job log: `[mix] after: -13.9 LUFS · voice -18.1 LUFS vs music -29.3 LUFS`, `voice sits 11.2 dB over the music`; `[captions] 8 pages, 3.00s–22.49s of 23.06s`. — [run 49428174106 logs](https://github.com/ArtemioPadilla/watchboard/actions/runs/49428174106)

**Technical properties, hook cut 2026-12-13** — artefacts of [run 49045275711](https://github.com/ArtemioPadilla/watchboard/actions/runs/49045275711)
- 18.10 s, 540 frames, about 1.56 Mb/s, 3.5 MB, −14.3 LUFS, LRA 8.2, peak −1.0 dBFS, no captions (they shipped the next day).
- Hook-cut files are 3.45–4.15 MB against 11.6–14 MB for the daily cut, because there is no globe and the background is mostly flat black. — `video/state/daily-log.json` entries 2026-12-09..13

**Scene changes**
- `select='gt(scene,0.08)'` finds only 7.53 s and 12.53 s, the ends of slides 1 and 2. Every other change is a fade or spring, so the cutting is soft and low-contrast throughout. — ffmpeg on `narrated-en.mp4`

**Narration transcript (EN, from `captions-en.ass`) and timing against the slides**
- 3.00–8.45 s: "U.S. Imposes New Sanctions on Rwanda Over M23 Conflict in Congo." Slide 1, DRC, runs 3.0–8.0 s: **in sync** but overruns by 0.45 s.
- 8.70–14.62 s: "US hands Lebanon plan to disarm Hezbollah as protests enter 12th day." Slide 2, Lebanon, runs 8.0–13.0 s: **overruns 1.6 s into slide 3**.
- 15.01–22.49 s: "These and 121 more, with full timelines and sources, at watchboard.dev." Slide 3 (Sheinbaum, 13–18 s) and the outro (18–23 s): **the slide 3 headline is never spoken**.
- Cause: the script budget was 252 characters, and the 64-character third headline (+0.6 s pause) did not fit, so it was dropped by design. The script estimated "16.3s of speech" (log), but the MP3 is 19.12 s: the Adam voice reads about 11.7 chars/s, not the assumed 14.
- Source: `captions-en.ass`; [scripts/narrate-elevenlabs.ts#L194, L287-L330](https://github.com/ArtemioPadilla/watchboard/blob/main/scripts/narrate-elevenlabs.ts); job log line `[narrate] breaking/en: 252 chars, 16.3s of speech starting at 3.00s of 23.06s of video`
- The headlines are read verbatim in the trackers' own mixed casing: "U.S. Imposes New Sanctions…" in Title Case, then "US hands Lebanon…" in sentence case. The captions show them the same way.
- ES track: "EE. UU. impone nuevas sanciones a Ruanda por el conflicto del M23 en el Congo. Estas y 122 más, con cronologías y fuentes, en watchboard.dev." It is 15.36 s long, speaks one headline, and plays over the **English** slides. — `captions-es.ass`; log `1 of 3 trackers have no current Spanish headline`

**Second-by-second storyboard, daily cut 2026-12-15** (frame files in `current_video/frames/`; positions converted to 1080×1920)
- **0.0 s** (`t00.0s`): fully black frame, from the global fade (8 frames) plus the intro fade (15 frames). Music starts.
- **0.5 s** (`t00.5s`): night globe over Africa/Europe (y about 200–850 px, roughly 10–44 %), with "WATCHBOARD" in red, about 96 px, at y about 986 px (51 %). Nothing else.
- **2.0 s** (`t02.0s`): plus a red rule, "DAILY INTELLIGENCE BRIEF" (grey mono, letter-spaced) and "DECEMBER 15, 2026" (white mono, at y about 1340 px, 70 %). There is still **no news on screen**.
- **3.0 s** (`t03.0s`): the intro has faded out and the slide has not yet appeared. The frame is the globe with a red dot on Congo and a lone caption, "U.S.", in amber at y about 330 px. The lower 55 % of the frame is empty.
- **4.0–7.6 s** (`t04.0s`, `t05.5s`, `t07.6s`): **slide 1, DRC Conflict**.
  - Globe at top with karaoke captions ("Imposes New / Sanctions on Rwanda", "Over M23 Conflict / in Congo.") drawn **over the globe**.
  - Photo card at y about 770–1154 px (40–60 %): a UNOCHA photo whose URL contains "ebola", dated 2026-08, showing a displacement-camp street.
  - "DRC CONFLICT" in red letter-spaced mono at 63 %.
  - Headline at 42 px, white, 2 lines, at 68–73 %: "U.S. Imposes New Sanctions on Rwanda Over M23 Conflict in Congo". This is **the same sentence the captions are speaking**, so the frame shows the headline twice.
  - KPI: "KILLED, EASTERN DRC SINCE JAN 2025" in 22 px grey and "« 7000+ »" in red, at 83–87 %.
  - Bottom row at 97 %: a red "TIER 2 — MAJOR OUTLET" badge plus "PM Judith Suminwa", the KPI's source, not the headline's.
- **8.6 s** (`t08.6s`): transition. The globe rotates to Lebanon (blue dot) and only "LEBANON WAR 2026" in blue mono shows. The intro, slide entrances and this beat leave most of the frame empty for about 1 s.
- **10.5 s** (`t10.5s`): **slide 2, Lebanon War 2026**.
  - Photo of masked protesters in front of the Banque du Liban.
  - Headline "US hands Lebanon plan to disarm Hezbollah as protests enter 12th day".
  - KPI "KILLED IN LEBANON (MOH) « 4386 »", whose source is "Lebanese Ministry of Public Health, as of 17 Sep". The as-of date is **cut off the right edge** ("…of Public Hea"). The KPI is three months old with no date on screen.
- **13.0 s** (`t13.0s`): the globe is on Mexico (amber dot) while the caption still says "protests enter / 12th day." This is the **voice–picture desync**.
- **14.5–16.0 s** (`t14.5s`, `t16.0s`): **slide 3, Sheinbaum (2024–)**.
  - Photo of Sheinbaum shaking hands with Xi Jinping (an NPR image of 2026-11-16), for the headline "Ex-Prosecutor Charged With Treason in Mexico Over US Drug Raid".
  - KPI "PRESIDENTIAL APPROVAL RATING « 57% »", source "Bloomberg LatAm Pulse (AtlasIntel), August 6, 2026", which also runs off the edge.
  - Captions meanwhile: "These and **121** more, / with full timelines".
- **18.0 s** (`t18.0s`): slide 3 has exited; globe over the Americas; the caption "These and 121 more, with full timelines" continues alone.
- **20.0–22.3 s** (`t20.0s`, `t22.3s`): **outro**.
  - "watchboard.dev" at about 94 px (47 %), a red rule, and "**30 TRACKERS** · UPDATED BY AI · FREE AND OPEN SOURCE" in 28 px grey mono. The spoken "121 more" contradicts this.
  - Then "SUBSCRIBE · COLLABORATE · GET KNOWLEDGE" at 22 px, about 1120 px.
  - The caption "and sources, at / watchboard.dev." sits **above** the identical big "watchboard.dev". The fade to black starts at frame 120 of the outro.
- Sources: frames listed above; [video/src/data/fetch-breaking.ts#L1160](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/data/fetch-breaking.ts) (`totalTrackers: scored.length`, the 30 non-excluded candidates: the log says 94 excluded); [scripts/narrate-elevenlabs.ts#L289, L517](https://github.com/ArtemioPadilla/watchboard/blob/main/scripts/narrate-elevenlabs.ts) (`countActiveTrackers()`); `video/state/daily-log.json` 2026-12-15 entry (thumbnail URLs, KPI sources)

**Storyboard, hook cut 2026-12-13**
- **0.3 s** (`hook-…_t00.3s`): pure black background with a left-aligned bold white sans headline at about 104 px across 6 lines: "ICE Deportations and Arrests Hit Record High, CBS News Reports". A short red rule sits under it. The frame is legible and has a real "first frame" (no fade from black).
- **4.5 s** (`_t04.5s`): the slide is the same `TrackerSlide`, **but the top 40 % of the frame is empty black** (no globe). Photo, "ICE", headline, KPI "ICE ARRESTS (JULY 2026) « 49571 »", "TIER 2 — MAJOR OUTLET · AP".
- **16.5 s** (`_t16.5s`): CTA card: "DAILY OSINT BRIEFS / **Follow** / @watchboard.dev" in the centre of a black frame. The other two slides of that day had KPI labels such as "TRUMP 'DIVIDEND' PROPOSAL (SEP 10, 2026 — $5,000/ADULT, CONTINGENT ON GOP KEEPING CONGRESS)". — `video/state/daily-log.json` 2026-12-13

**Text size at phone scale** (inference from px sizes: a 1080 px frame shown about 390 pt wide on a 6.1" phone is a factor of about 0.36)
- Headline 42 px ≈ 15 pt (readable). Captions 68 px ≈ 24 pt (good). KPI label 22 px ≈ 8 pt and outro CTA 22 px ≈ 8 pt (hard to read). Source line 32 px ≈ 11.5 pt.

**Safe zones**
- Measured positions are given above.
- Top band (0–14 %): the daily cut keeps it mostly clear; the globe starts at about 10 %. Captions sit at 15.6–22 %, just below it.
- Bottom 20–25 %: the KPI block (83–87 %) and the tier/source row (97 %) are inside it, where TikTok/Reels/Shorts overlay the caption, handle and buttons. The hook's "watchboard.dev" at `bottom: 120` (94 %) is too.
- Right 10–15 %: the source text overflows the right edge on 2 of 3 slides.
- Sources: frames; [video/src/components/TrackerSlide.tsx#L395-L430](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/components/TrackerSlide.tsx) (`whiteSpace: nowrap; textOverflow: ellipsis` on a flex child that does not shrink in practice); [video/src/components/Hook.tsx#L123](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/components/Hook.tsx)

### Inferences
- **Hook:**
  - The daily cut spends its scroll-stop window (0–3 s) on a black frame, a logo and a date. The first fact appears at about 3.7 s.
  - The hook cut solves the first second, but then shows slides with an empty top half and a text-only CTA.
  - Neither cut opens on motion or a picture.
- **Attention competition:**
  - Captions (top), the headline (middle) and the KPI (bottom) are three text blocks on screen at once.
  - Two of them carry the same sentence, sometimes out of sync with each other: the captions lag the slide.
  - The amber word highlight is the brightest element on screen and pulls the eye away from the photo.
- **Credibility risks:**
  - Photos and KPIs that do not match the headline (Ebola photo; old casualty and approval numbers with no date).
  - A tier badge that describes the KPI's source, not the story's.
  - Contradictory tracker counts (30 against 121/122).
  - Mixed Title/sentence case.
  - For a product whose promise is sourcing tiers, these are the most damaging defects.
- **Production feel against professional news shorts:**
  - Static cards, fallback fonts and one fixed music bed.
  - No B-roll motion, no on-image zoom, no hard cuts on beats, no lower-third/brand system, no per-story location label.
  - Captions placed over the globe rather than in a planned caption band.
  - The overall feel is a "dashboard slideshow" rather than a news short. (Subjective, based on the frames.)
- The narration pacing constant (`CHARS_PER_SECOND = 14`) is calibrated on old Polly-era runs ("425 characters became 29.6 s"), which works out to about 14.4 chars/s including pauses. It overestimates the Adam/multilingual_v2 speed seen here (about 11.7 chars/s), so the voice overruns every slide and ends 0.6 s before the last frame.

### Gaps
- No real phone-UI overlay test was done; the zones are generic estimates (top 10–14 %, bottom 20–25 %, right 10–15 %) from the brief, not measured per platform.
- Whether the yuvj420p (full-range) flag in the final file causes colour shifts on some players was not tested.

---

## 3. Prior proposals: what is implemented and what is still open

### Takeaway
The December proposal is `docs/proposals/video-tools.md` (2026-12-09). It recommends staying on Remotion, and of its 7 items only **#1 (captions)** is fully done, by an ffmpeg/libass route instead of in Remotion. #2 (measuring the alternation) is half done: the alternation and the `cut` log exist, but the metric script and `utm_content` do not. #3 to #7 are open.

Issue #157's ideas (hook first, rank by impact, ElevenLabs, on-screen CTA) were all implemented, but **its visual overhaul was not**. #157 asked to kill bullet slides, use map overlays, make 0.3 s cuts and keep a centre-safe layout. Its LLM hook-headline generator exists and is unwired.

### Cited Findings
- **Proposal of 2026-12-09.** Recommendation: "Seguir con Remotion". Priorities: (1) burned-in captions with ElevenLabs timestamps; (2) a measurement plan for the alternation; (3) a real Spanish cut, with on-screen text and voice; (4) installing Remotion Agent Skills in `video/`; (5) automatic still-frame review in the job summary; (6) a 16:9 variant; (7) a chosen cover (frame 0 carrying the headline).
  - Measurement plan: `cut` in `daily-log.json`; `utm_content=brief|hook`; a `public/_metrics/video-ab.json` metric read at 48 h (Telegram views scraped from the public preview `t.me/s/<channel>`, Bluesky interactions, PostHog clicks); 8 weeks; a decision rule fixed in advance.
  - The proposal says even ISO weeks = brief and odd = hook. The implementation is the reverse: odd = daily, even = hook.
  - Source: [docs/proposals/video-tools.md](https://github.com/ArtemioPadilla/watchboard/blob/main/docs/proposals/video-tools.md); [video/src/select-cut.ts#L48-L49](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/select-cut.ts)
- Status per item, verified in the code on 2026-12-15:
  - #1 **done** (PR #592, 2026-12-14), as a second ffmpeg pass. Captions sit top-centre, not in the "lower third" the proposal described.
  - #2 **partial**: alternation and `cut` are in `daily-log.json` (#566). No `video-ab.json`, no `utm_content` (grep of `scripts/`, workflows and `src/lib` finds neither).
  - #3 **not done**: the Spanish narration still plays over English slides.
  - #4 **not done**: no `.claude`/skills directory in `video/`.
  - #5 **not done**: no `renderStill` or stills in `daily-video.yml`.
  - #6 and #7 **not done**.
  - Sources: [PR #592](https://github.com/ArtemioPadilla/watchboard/pull/592); [PR #566](https://github.com/ArtemioPadilla/watchboard/pull/566); repo grep
- **Issue #157** (2026-05-26, closed 2026-08-20), "Reel Optimization: Hook-First Format, Impact Ranking, Voice & Visual Overhaul".
  - Context it gave: "daily reels get 200-1000 views and ~6,300 accounts reached/month, but only 40 followers and low completion rates… 80% non-followers".
  - Problems it listed: no hook, too many topics, a robotic Polly voice, static bullet visuals, a weak CTA.
  - Asks: a 0–2 s hook with the map animated behind it; "kill bullet-point slides — use map overlays with text annotations"; "0.3s cuts, not 1s fades"; a centre-safe zone; LLM hook headlines in threat/countdown/contrarian/stakes patterns; an on-screen CTA that is not narrated.
  - Targets: completion > 30 %, follow conversion > 3 %, 500 followers in 60 days.
  - Source: [issue #157](https://github.com/ArtemioPadilla/watchboard/issues/157)
- Engineering done for #157:
  - #227 rank by escalation.
  - #228 hook composition.
  - #229 hook-headline generator with validation: not wired, and `HookVideo` uses `deriveHookHeadline()` instead.
  - #232 narration count fix.
  - Polly to ElevenLabs via #244 / #301.
  - Sources: [PR list](https://github.com/ArtemioPadilla/watchboard/pulls?q=video); CLAUDE.md "generate-hook.ts … Not wired"
- **#243** (closed 2026-12-09, decided by alternation V1): "If the brief's value is completeness rather than retention, the current cut may be the better product". It also pointed to #234: "the publishing bottleneck plausibly matters more for the metrics #157 wanted to move than the format does." — [issue #243](https://github.com/ArtemioPadilla/watchboard/issues/243)
- **#234** (open since 2026-08-20), "Automate video publishing". At the time Instagram/TikTok were "manual" and YouTube a stub, and "the success metrics #157 proposes cannot be measured".
  - #325 (merged 2026-10-15) wrote the YouTube Shorts adapter, inert until 3 OAuth secrets exist; privacy defaults to private.
  - The Meta adapters exist (#306) and are inert.
  - TikTok has "no unattended upload path".
  - Sources: [issue #234](https://github.com/ArtemioPadilla/watchboard/issues/234); [PR #325](https://github.com/ArtemioPadilla/watchboard/pull/325)
- **December audit** (2026-12-07, `docs/reviews/2026-12/audits/subsistemas.md` §1), verdict "Funciona, contenido malo". Findings:
  - 44 % of breaking headlines repeated exactly every 4 days, 80 % in the progress brief.
  - Narrated mix at −25.2 LUFS.
  - ES track generated nightly and never published.
  - `/videos/` empty in production.
  - Fixes: #418 (14-day dedupe, loudnorm, ES gating), #399/#509 (`/videos`).
  - Sources: [docs/reviews/2026-12/audits/subsistemas.md](https://github.com/ArtemioPadilla/watchboard/blob/main/docs/reviews/2026-12/audits/subsistemas.md); [PR #418](https://github.com/ArtemioPadilla/watchboard/pull/418)
- **PR #609** (merged 2026-12-15 01:31 UTC, i.e. after the 00:20 run inspected here):
  - New `scripts/lib/video-caption.ts`. Deterministic `sentenceCase()` for the **post text**, not for the video.
  - New Bluesky text: "📊 Today's brief: <lead>. Also: A and B." plus an event link and the AI label, `langs: ['en']`.
  - The progress brief falls back to recent verified events.
  - Skip-streak alert to the ops chat.
  - The Spanish cut is no longer posted to the English accounts.
  - Its list of things to check in production: "La primera corrida real de daily-video.yml".
  - Source: [PR #609](https://github.com/ArtemioPadilla/watchboard/pull/609)
- **PR #614** (merged 2026-12-15 03:55 UTC): the Spanish narrated cut is produced only if a Spanish channel exists, and published only there. — [PR #614](https://github.com/ArtemioPadilla/watchboard/pull/614)

### Inferences
- The **visual** half of #157 was never done: centre-safe layout, map overlays instead of cards, fast cuts, and the hook's map background. Every PR since then has worked on selection, audio, captions and post text. The slide design in `TrackerSlide.tsx` is essentially the April/August design, with #120 "increase font sizes and anchor text to bottom of frame" (April), which is partly what pushed the KPI and source into the bottom unsafe zone.
- The sentence-case fix from #609 applies to captions in the post text but **not** to the video's on-screen headlines or its burned-in captions, both of which still use the raw `heroHeadline` casing.

### Gaps
- I did not read the Claude Doc "Plan de mejora de mensajes y publicaciones" (referenced in memory and in #609) that drove #605–#616; its video-specific findings are only known through #609's summary.

---

## 4. Data: runs, skips, durations, sizes, cuts, audience results

### Takeaway
The breaking video has published almost every day since April. Of 188 scheduled runs, 181 succeeded, 5 failed (2026-09-23..27) and 2 were cancelled. Since October it posts to Bluesky and Telegram every day, while the progress brief has been **skipped every day from 2026-12-08 through 2026-12-15**.

Engagement is close to zero:
- **Bluesky video posts:** 31 daily-video posts in 5 weeks (2026-W47..W51) drew 4 interactions in total (0.13 per post). The progress video drew 2 on 22 posts.
- **Clicks:** 0 UTM clicks from any video post.
- **Telegram:** 6 members and no readable per-message stats.
- **Bluesky:** 17 followers.

There is no view or completion data at all.

### Cited Findings
- **`video/state/daily-log.json`**:
  - 173 entries, breaking only (the progress job does not append), from 2026-04-27 to 2026-12-15.
  - 60 dates missing: 2026-06-12..2026-08-09 and 2026-08-18.
  - 172 entries with 3 items, 1 with 0 (the initial entry).
  - Cuts: 166 entries before the cut was logged; `hook` on 2026-12-09..13 (5); `daily` on 2026-12-14..15 (2).
  - File size (silent render) min 3.45 / median 13.04 / max 15.59 MB.
  - `narratedFile` present in 73 entries, from 2026-10-04.
  - 65 distinct tracker slugs. Most frequent: ukraine-war 42, gaza-war 31, iran-conflict 29, hormuz-food-security-crisis 26, afghanistan-pakistan-war 23.
  - The 3-tracker sets repeat on a 4-day cycle up to 2026-12-08, e.g. ukraine-war/iran-conflict/hormuz on 11-21, 11-25 and 11-29. From 2026-12-09 the sets are diverse, after #418.
  - Source: [video/state/daily-log.json](https://github.com/ArtemioPadilla/watchboard/blob/main/video/state/daily-log.json) (analysed locally)
- **Post records `public/_social/video-post*.json`:**
  - 263 files: 188 breaking (2026-04-12 → 2026-12-15), 75 progress (2026-04-19 → **2026-12-07**, the last progress post).
  - Breaking posted to: bluesky 184, telegram 74, bluesky-es 1.
  - Progress posted to: bluesky 72, telegram 66.
  - Platform map in each record: `tiktok: manual`, `instagram/facebook/youtube/reddit: stub`, `bluesky: auto`.
  - On 2026-12-15 the Spanish cut was posted as `bluesky-es` **on the English account** (`watchboard.bsky.social/post/3n4o6pzt47swq`), before #609/#614 merged.
  - Caption that day: the old format "Watchboard Daily Brief — 2026-12-15" plus three headlines plus the AI label; hashtags `#OSINT #geopolitics #Watchboard`.
  - Source: [public/_social/video-post-2026-12-15.json](https://github.com/ArtemioPadilla/watchboard/blob/main/public/_social/video-post-2026-12-15.json)
- **Progress skip on 2026-12-15**: the log says `[dedup] excluded 13 candidates`, `[skip] 0 usable progress item(s), fewer than the 2 this brief needs`. That run used code from before #609. — progress job log of [run 49428174106](https://github.com/ArtemioPadilla/watchboard/actions/runs/49428174106)
- **Workflow runs** (`daily-video.yml`, event=schedule): 188 runs from 2026-04-13 to 2026-12-15, with 181 success, 5 failure (2026-09-23..27) and 2 cancelled (2026-05-02, 2026-08-18).
  - Duration of successful runs, both jobs: median 5.5 min, p90 6.6 min. Since 2026-12-08 about 3–4 min, because the progress job skips.
  - Start time: cron `0 0 * * *` UTC, but actual starts drift. The last 30 had a median of 06:13 UTC (range 00:20–23:47); in the last 4 days 00:20–00:22.
  - Source: [actions/workflows/daily-video.yml/runs](https://github.com/ArtemioPadilla/watchboard/actions/workflows/daily-video.yml)
- **Step timing on 2026-12-15**, from the job's step list: render 58 s in total for 690 frames (thumbnail download about 1.4 s; bundle plus render 00:21:40 → 00:22:35), narration 3 s (both languages), mix 5 s, captions 20 s (two libx264 re-encodes, about 10 s each), Bluesky upload/processing about 21 s. Whole video job: 3 min 16 s. — [run 49428174106 jobs](https://github.com/ArtemioPadilla/watchboard/actions/runs/49428174106)
- **Engagement by kind**, `public/_metrics/social-engagement.json`, generated 2026-12-15 06:31, window 2026-W47..W51:

| channel / kind | posts | likes | reposts | replies | interactions/post |
|---|---|---|---|---|---|
| bluesky video_daily | 31 | 3 | 0 | 1 | 0.129 |
| bluesky video_progress | 22 | 2 | 0 | 0 | 0.091 |
| bluesky breaking | 32 | 2 | 0 | 1 | 0.094 |
| bluesky digest | 23 | 0 | 1 | 0 | 0.043 |
| bluesky alert | 28 | 0 | 0 | 0 | 0 |
| bluesky thread | 1 | 1 | 0 | 0 | 1.0 |
| telegram (alert 111, tracker_update 53, video_daily 30, video_progress 22) | — | n/a | n/a | n/a | not measurable ("a bot cannot read views or reactions on a channel") |

- Per week, Bluesky video_daily drew 0, 3, 1, 0 and 0 interactions. UTM clicks were 0 for every video row. W49's best post was a video_daily (1 interaction). Bluesky video posts had no `langs` until W50. Source: [public/_metrics/social-engagement.json](https://github.com/ArtemioPadilla/watchboard/blob/main/public/_metrics/social-engagement.json)
- **Audience**, `public/_metrics/audience.json`, 2026-12-15: Telegram members 6, Bluesky followers 17, GitHub stars 24, website visitors (7 days) 410, pageviews (7 days) 503. — [public/_metrics/audience.json](https://github.com/ArtemioPadilla/watchboard/blob/main/public/_metrics/audience.json)
- The only reach numbers ever recorded for the video are from #157 (May 2026, Instagram reels uploaded by hand): "200–1000 views and ~6,300 accounts reached/month… 40 followers". — [issue #157](https://github.com/ArtemioPadilla/watchboard/issues/157)
- The owner's memory note says the measured audience was "Bluesky: 17 followers, 83 interactions over 517 posts; Telegram: 6 members", and that English content is what the audience came for. (From the user's memory note `project_social_language_english.md`, 2026-12-14.)

### Inferences
- At 0.13 interactions per post on 17 followers, no format comparison (brief against hook) can be decided from Bluesky interactions. The 8-week alternation would compare about 28 posts per arm with a total expected signal of about 4 interactions per arm. The proposal itself called the result "orientativo, no significativo". Reach (views, completion) has to come from somewhere else, such as YouTube Shorts analytics if it is ever enabled, or `t.me/s/` view counts, which the proposal mentions and nothing implements.
- The video kinds are not worse than other post kinds on Bluesky; everything is near zero. The bottleneck is distribution and audience size, as #234 argued, as much as the format.

### Gaps
- No view counts for Bluesky video (the public API does not expose plays, and nothing records them) and none for Telegram (a bot cannot read them; the `t.me/s/` scrape is not implemented).
- Whether the owner still uploads to Instagram or TikTok by hand is unknown. The post records only say `tiktok: manual`, `instagram: stub`.
- The ElevenLabs usage and invoice: see §6.

---

## 5. Known weaknesses (synthesis, each traceable to evidence above)

### Takeaway
The weaknesses cluster in five areas:
1. **First 3 seconds:** black frame, logo, date (daily cut).
2. **Voice and picture out of sync:** slide 3 is never narrated; the speech-rate constant is wrong.
3. **Content mismatch:** photo, KPI and tier are not about the headline; stale KPIs show no date; tracker counts contradict each other.
4. **Layout:** text in the bottom unsafe zone, overflowing source line, duplicated text (captions plus headline), empty top half in the hook cut.
5. **Production basics:** unloaded fonts, one music bed for 8 months with no ducking, soft fades only.

Measurement is missing entirely (views, completion, cut comparison), and the progress brief has been off for 8 days.

### Cited Findings
- Black first frame; first fact at about 3.7 s. — frames `daily-2026-12-15_t00.0s.png`, `_t02.0s.png`, `_t03.0s.png`; [Video.tsx#L80](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/Video.tsx)
- Third headline dropped and voice lag of up to 1.6 s. Assumed 14 chars/s against about 11.7 measured. — `captions-en.ass`; job log `16.3s of speech` against a 19.12 s MP3; [narrate-elevenlabs.ts#L194](https://github.com/ArtemioPadilla/watchboard/blob/main/scripts/narrate-elevenlabs.ts)
- Photo, KPI and tier not tied to the headline. — [fetch-breaking.ts#L583-L626, L885-L922](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/data/fetch-breaking.ts); daily-log 2026-12-15 (Ebola photo URL; KPI sources dated 17 Sep and 6 Aug 2026)
- "30 TRACKERS" (outro) against "121 more" (EN voice) and "122 más" (ES voice). — [fetch-breaking.ts#L1160](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/data/fetch-breaking.ts); [Video.tsx#L171](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/Video.tsx); `captions-*.ass`
- KPI and source rows at 83–97 % of the height; the source overflows the right edge. — frames `_t05.5s`, `_t10.5s`, `_t16.0s`
- Captions duplicate the headline and sit over the globe at 15–22 %. — frames; [captions.ts#L317-L326](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/captions.ts)
- Hook cut: empty top 40 % on slides; no captions before 2026-12-14. — `hook-2026-12-13_t04.5s.png`
- Fonts not loaded. — §1
- Single music track since 2026-04-13; constant level, no ducking. — [PR #98](https://github.com/ArtemioPadilla/watchboard/pull/98); [mix-narration.sh#L51-L53](https://github.com/ArtemioPadilla/watchboard/blob/main/video/mix-narration.sh)
- Casing mixed between Title Case and sentence case on screen and in captions. — frames `_t04.0s`, `_t10.5s`
- Progress brief skipped 2026-12-08..15; the fix in #609 is not yet verified in production. — post records; [PR #609](https://github.com/ArtemioPadilla/watchboard/pull/609)
- The ES cut posted to the English Bluesky account on 2026-12-15, against the owner's 2026-12-14 decision; fixed afterwards by #609/#614. — `video-post-2026-12-15.json`; memory note `project_social_language_english.md`
- `scripts/generate-hook.ts` is built but unwired; `HookVideo` falls back to `deriveHookHeadline()`. — CLAUDE.md; [HookVideo.tsx](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/HookVideo.tsx)
- Docs have drifted: the README says DM Sans/JetBrains Mono, and CLAUDE.md says the globe uses DPR 2 (the code uses 1). — [video/README.md](https://github.com/ArtemioPadilla/watchboard/blob/main/video/README.md); [CanvasGlobe.tsx#L603](https://github.com/ArtemioPadilla/watchboard/blob/main/video/src/components/CanvasGlobe.tsx)

### Inferences
- Several fixes are cheap and deterministic, need no new service, and fit in the existing pipeline:
  - Load the fonts.
  - Calibrate `CHARS_PER_SECOND` from `alignment.json`, or build slide timings from the narration's alignment instead of fixed 150-frame slides.
  - Pick the media and KPI linked to the headline's event (#609 already attaches `eventId`), and print the KPI's as-of date.
  - Move the KPI and source rows up.
  - Fix the outro count.

### Gaps
- None beyond those listed in the other sections.

---

## 6. Constraints any improvement must respect

### Takeaway
Everything runs once a night on a GitHub-hosted `ubuntu-latest` runner with no GPU. The render takes about 1 minute and the whole job 3–6 minutes, within a 40-minute timeout. Remotion is free for this project.

The only paid service is ElevenLabs, at about 220–250 English characters per video. The repository does not record which ElevenLabs plan is in use; the free tier (10k credits a month) carries no commercial licence.

The owner wants zero-cost tools. English channels stay English, and Spanish goes only to separate Spanish accounts (secrets set on 2026-12-15 according to memory; the runbook still says MISSING). Meta, YouTube and TikTok are inert or manual. Any change must also keep the house rule of verifying the artefact, not the exit code.

### Cited Findings
- **Runner:** `runs-on: ubuntu-latest`, `timeout-minutes: 40` for each of the two jobs. It installs `ffmpeg fonts-dejavu-core` via apt, runs `npm ci --legacy-peer-deps` in `video/` and `npx remotion browser ensure`, and uses node 22. Concurrency group `main-commits`, not cancelled. — [.github/workflows/daily-video.yml#L1-L56](https://github.com/ArtemioPadilla/watchboard/blob/main/.github/workflows/daily-video.yml)
- **Render cost:** 690 frames in about 55 s on the runner (12.6 MB output); the captions pass adds about 10 s per language. — job log, [run 49428174106](https://github.com/ArtemioPadilla/watchboard/actions/runs/49428174106)
- **Order of steps** (fixed because the narration budget needs the rendered duration): render → narrate (ffprobe duration) → mix → burn captions → (host for Meta only if a token exists) → Bluesky → Telegram → Spanish channels → commit records. Every post-render step is `continue-on-error`, with a final gate that turns the job red. — [daily-video.yml#L176-L345](https://github.com/ArtemioPadilla/watchboard/blob/main/.github/workflows/daily-video.yml); [PR #592](https://github.com/ArtemioPadilla/watchboard/pull/592) ("conserva el orden render → presupuesto de la narración → mezcla")
- **Remotion licence:** "gratis para personas y empresas de hasta 3 empleados". — [docs/proposals/video-tools.md §Costo](https://github.com/ArtemioPadilla/watchboard/blob/main/docs/proposals/video-tools.md) (citing https://www.remotion.dev/license)
- **ElevenLabs usage:** about 252 script characters for EN breaking and 168 for ES on 2026-12-15; the December audit measured EN at 159–272 characters. — job log; [audits/subsistemas.md](https://github.com/ArtemioPadilla/watchboard/blob/main/docs/reviews/2026-12/audits/subsistemas.md)
- **ElevenLabs plans:**
  - The free plan is 10,000 credits a month with no commercial licence (attribution required).
  - Starter is the cheapest tier with commercial rights. Its price is about $5–6 a month ($1 first month on the official page), and the credit count is reported inconsistently (30k by third parties).
  - The `/with-timestamps` cost parity was flagged in #592 as "hay que confirmarlo en el registro de uso".
  - Sources: [elevenlabs.io/pricing](https://www.elevenlabs.io/pricing); [dupple.com/learn/is-elevenlabs-free](https://dupple.com/learn/is-elevenlabs-free); [bigvu.tv ElevenLabs pricing 2026](https://bigvu.tv/blog/elevenlabs-pricing-2026-plans-credits-commercial-rights-api-costs/); [PR #592](https://github.com/ArtemioPadilla/watchboard/pull/592)
- **Secrets** (runbook):
  - `ELEVENLABS_API_KEY` **set**.
  - `META_PAGE_ACCESS_TOKEN` **MISSING**: Instagram and Facebook are no-ops and no release asset is created.
  - `YOUTUBE_CLIENT_ID/SECRET/REFRESH_TOKEN` **MISSING**: Shorts is disabled.
  - `TELEGRAM_CHANNEL_ID_ES`, `BLUESKY_HANDLE_ES/_PASSWORD_ES` marked **MISSING** "until the owner creates" them.
  - Repo variables `ELEVENLABS_VOICE_EN/ES` and `VIDEO_CUT` are unset (alternation).
  - Source: [docs/runbooks/secrets-and-variables.md#L49-L61, L297-L305](https://github.com/ArtemioPadilla/watchboard/blob/main/docs/runbooks/secrets-and-variables.md)
  - The user's memory note `project_review_2026_12.md` (update 2026-12-15) says the owner **set** the "Spanish channel secrets" that day, so the runbook is probably out of date.
  - The 00:20 run still produced and posted the ES cut because it ran pre-#609 code. I could not verify which secrets exist; the session cannot read them.
- **Language policy** (owner, 2026-12-14/15): the existing English accounts (Telegram channel, @watchboard.bsky.social) stay English-only. Spanish goes to separate accounts, and nothing is switched off; the owner wants to iterate on quality and measure weekly. — the user's memory note `project_social_language_english.md`; [PR #614](https://github.com/ArtemioPadilla/watchboard/pull/614)
- **Code side of the language policy:** the Spanish narrated cut is produced only when a Spanish channel exists and is posted only there. Exit 4 means no current Spanish headline, so no Spanish track. — [PR #614](https://github.com/ArtemioPadilla/watchboard/pull/614); [scripts/narrate-elevenlabs.ts header](https://github.com/ArtemioPadilla/watchboard/blob/main/scripts/narrate-elevenlabs.ts)
- **Zero-cost preference:** "todo, con tus recomendaciones, pero a costo cero: nada de servicios ni servidores de pago" (round of 2026-12-14). — [docs/reviews/2026-12/ESTADO.md §Ronda del 2026-12-14](https://github.com/ArtemioPadilla/watchboard/blob/main/docs/reviews/2026-12/ESTADO.md)
- **Earlier budget framing:** "Worth weighing against the monthly social budget, currently targeted at $1". — [issue #244](https://github.com/ArtemioPadilla/watchboard/issues/244)
- **Platform limits already coded:**
  - YouTube Shorts eligibility (≤ 60 s) is asserted before upload; titles are ≤ 100 characters; `#Shorts` only when it fits. — [PR #325](https://github.com/ArtemioPadilla/watchboard/pull/325)
  - Telegram captions ≤ 1024 characters; Bluesky text ≤ 300 graphemes. — CLAUDE.md "Workflow"
  - Bluesky video upload worked for an 11.0 MB file, processing in about 20 s. — job log
- **Publishing safety:**
  - Infra alerts go to the private ops chat only (`TELEGRAM_ALERT_CHAT_ID`), never the public channel.
  - Bluesky posting uses pre-chosen rkeys (no double posts).
  - Re-runs use `ref: main` so records are not duplicated.
  - Source: [daily-video.yml#L26-L33](https://github.com/ArtemioPadilla/watchboard/blob/main/.github/workflows/daily-video.yml); CLAUDE.md
- **House rule:** "verify the artefact, not the exit code" (stills, LUFS, streams). The existing checks: the LUFS window, the voice-over-music dB warning, the caption-frame-changed check, and the output-size check (> 100 kB). — [docs/silent-failure-patterns.md](https://github.com/ArtemioPadilla/watchboard/blob/main/docs/silent-failure-patterns.md); [mix-narration.sh](https://github.com/ArtemioPadilla/watchboard/blob/main/video/mix-narration.sh); [burn-captions.sh](https://github.com/ArtemioPadilla/watchboard/blob/main/video/burn-captions.sh); [render.ts](https://github.com/ArtemioPadilla/watchboard/blob/main/video/render.ts)
- **Packaging:** `video/` is a separate npm package (React 18.3, Remotion ^4.0, zod via Root). It is type-checked and tested in `subpackage-types.yml` (video's own vitest: 81 tests as of #592), not by the root gates. — CLAUDE.md "Type checking"; [video/package.json](https://github.com/ArtemioPadilla/watchboard/blob/main/video/package.json); [PR #592](https://github.com/ArtemioPadilla/watchboard/pull/592)

### Inferences
- Monthly ElevenLabs use: about 250 characters × 30 for the breaking brief, plus about 250 × 30 for progress once it returns, plus Spanish if channels exist. That is roughly 15–23k characters a month, which is above the 10k free tier. So unless narration is cut back, the key is probably on a paid plan, or will exhaust a free one. A zero-cost alternative would need a local TTS (e.g. an open model on the CPU runner), at some quality risk. This is unverified because the plan is not recorded.
- Any improvement that renders captions or timing inside Remotion must solve the "duration before narration" ordering. `selectComposition()` gives the duration without rendering, as the proposal noted, but the current code chose the ffmpeg second pass precisely to avoid reordering.
- Because CPU render time is about 1 minute, there is ample headroom: a 40-minute timeout against a 3–6 minute job. Heavier visuals (a WebGL globe, more frames, a second composition for a Spanish on-screen cut, stills for a contact sheet) are affordable in runner minutes. GitHub Actions is free for public repos; the repo is public, with 24 stars per audience.json.

### Gaps
- The ElevenLabs subscription tier, monthly usage and invoice are not in the repo or in any doc I found.
- Runner hardware (vCPU/RAM) was not measured in this session. The workflow only says `ubuntu-latest`. Per GitHub's general docs public-repo runners are 4 vCPU, but I did not re-verify that here.
- The actual current state of the Spanish secrets could not be read (secrets are write-only from this session); the memory note and the runbook disagree.
