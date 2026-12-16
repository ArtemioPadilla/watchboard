# Programmatic / code-driven video production and motion design for an automated daily news short (state of the art 2025–2026)

Scope: what could make Watchboard's ~23–30 s vertical 1080×1920 daily brief (Remotion, headless Chrome on a CPU GitHub Actions runner, ElevenLabs narration, libass word-timed captions in a second ffmpeg pass, music bed) look and feel like a professional news short, with feasibility notes for a zero-cost, free/open-source, CI-rendered pipeline. Research date: 2026-12-15.

Pipeline facts used below (read-only look at the repo, not web sources):
- `video/package.json` declares `remotion`, `@remotion/bundler`, `@remotion/cli`, `@remotion/renderer` at `^4.0.0` with React 18.3; the lockfile resolves `remotion` 4.0.448. No `@remotion/transitions`, `@remotion/captions`, `@remotion/media`, fonts or effects packages are installed.
- `video/render.ts` calls `renderMedia({ codec: 'h264', ... })` with no `concurrency`, `crf`, `x264Preset` or `chromiumOptions.gl`, i.e. all Remotion defaults.
- `video/src/Video.tsx`: intro 90 frames (3 s), 150 frames (5 s) per tracker slide, outro 150 frames (5 s); 3 trackers = 690 frames = 23 s at 30 fps. Duration is computed from the tracker count (`calculateDuration(trackerCount)`), so it is known before rendering.
- `video/src/components/CanvasGlobe.tsx` hand-rolls an orthographic projection on a 2D canvas with an Earth texture and GeoJSON features (`delayRender` for loading).
- Measured in CI (GitHub Actions run 49428174106, 2026-12-15, `ubuntu-latest`): the "Render video" step took 58 s in total; the log shows "Rendering to …" at 00:21:45 and the render finishing at 00:22:35, i.e. ~50 s for 690 frames (~14 frames/s). Output: 23.06 s, 4,599 kb/s H.264 (Remotion default CRF). Narration merge 5 s; "Burn captions" (libass pass) 20 s. Narration tracks were 19.09 s and 15.33 s long.

---

## 1. Remotion in 2025–2026: what shipped, and the licence

### Takeaway
Remotion is very active (4.0.550 shipped on 14 Dec 2026). The 2025–26 additions most useful here are captions tooling, `TransitionSeries` with motion blur and sound effects, the free-to-copy "Elements" catalogue (maps, counters, charts, lower thirds, caption styles), `@remotion/effects` and LUTs, `@remotion/sfx`, local Whisper and `@remotion/media` on Mediabunny. Watchboard is a one-person project, so it qualifies for the Free License with unlimited automated renders. The upcoming Remotion 5.0 terms keep the free tier for teams of up to 3 people, but contractors will count toward that number.

### Cited Findings
**Release cadence and recent changes**
- Latest releases: v4.0.550 (14 Dec), .549 (7 Dec), .548 (30 Nov), .547 (24 Nov), .546 (23 Nov), .545 (18 Nov), .544 (16 Nov), .543 (11 Nov), roughly one a week. — [GitHub releases](https://github.com/remotion-dev/remotion/releases)
- npm: `remotion` 4.0.550 published 2026-12-14. The license field is "SEE LICENSE IN LICENSE.md" for `remotion`, `@remotion/media`, `@remotion/web-renderer`, `@remotion/effects`, `@remotion/transitions`, `@remotion/lottie`, `@remotion/rive` and `@remotion/light-leaks`. It is MIT for `@remotion/captions`, `@remotion/three`, `@remotion/sfx`, `@remotion/google-fonts`, `@remotion/animated-emoji`, `@remotion/install-whisper-cpp`, `@remotion/whisper-web`, `@remotion/layout-utils`, `@remotion/noise`, `@remotion/paths`, `@remotion/shapes`, `@remotion/motion-blur` and `@remotion/luts`. — [npm registry: remotion](https://registry.npmjs.org/remotion) (queried 2026-12-15 for each package name, e.g. [@remotion/sfx](https://registry.npmjs.org/@remotion/sfx))
- Blog, 11 Nov 2026, "Make videos programmatically, interactively and agentically": Agent Skills are now the default way to make videos, and the Studio is interactive (select, drag, trim, crop elements). — [Remotion blog](https://www.remotion.dev/blog)
- Studio changes: effects can be added to any element (4.0.546); audio level meters and an OpenTimeline export (4.0.543/544). — [GitHub releases](https://github.com/remotion-dev/remotion/releases)
- Breaking or notable changes: 4.0.544 "validates props against the composition `schema` during rendering"; 4.0.548 makes the CLI reject the removed `--quality` flag; 4.0.549 removes implicit `--no-*` negation and rejects unknown flags (described as part of Remotion 5.0); 4.0.550 makes `@remotion/media` throw if `playbackRate`/`toneFrequency` changes over time. — [GitHub releases](https://github.com/remotion-dev/remotion/releases)

**Captions**
- `@remotion/captions`: `createTikTokStyleCaptions()` (since 4.0.216) groups `Caption[]` into pages. Each page has `text`, `startMs` and `durationMs`, plus `tokens[]` with absolute `fromMs`/`toMs` per word for word-by-word animation. `combineTokensWithinMilliseconds` caps page length (low values give word-by-word pages). `breakOnSilenceAfterMilliseconds` (since 4.0.514) starts a new page after a pause. Spaces belong to the following word, so the container needs `white-space: pre`. — [Remotion docs: createTikTokStyleCaptions](https://www.remotion.dev/docs/captions/create-tiktok-style-captions)
- 4.0.550 adds `serializeVtt()` and makes `ensureMaxCharactersPerLine()` count grapheme clusters; 4.0.547 adds caption styling and editing guides. — [GitHub releases](https://github.com/remotion-dev/remotion/releases)
- Captions are editable in Studio via `Interactive.create()` with `Interactive.captionsSchema` (v4.0.536+). — [Remotion docs: displaying captions](https://www.remotion.dev/docs/captions/displaying)

**Transitions, effects, SFX**
- `@remotion/transitions` (since 4.0.53): `<TransitionSeries>`, `useTransitionProgress()`, `makeHtmlInCanvasPresentation()` (shader presentations) and "audio transitions" (a sound effect attached to a transition). — [Remotion docs: transitions](https://www.remotion.dev/docs/transitions)
- 4.0.545 adds `motionBlur` to `TransitionSeries.Transition` (GPU-composited) and warms up transitions during premounting; 4.0.549 adds a Transitions catalogue page. — [GitHub releases](https://github.com/remotion-dev/remotion/releases)
- `@remotion/light-leaks` (created 2026-02-01, Remotion licence) — "Light leak effects for Remotion". — [npm: @remotion/light-leaks](https://registry.npmjs.org/@remotion/light-leaks)
- Effects (since v4.0.464): an `effects` prop takes an array of pixel effects, e.g. `effects={[blur({radius: 40})]}`. It works on `<Solid>`, `<Video>`, `<Img>`, `<CanvasImage>`, `<AnimatedImage>`, `<Gif>`, `<RemotionRiveCanvas>` and `@remotion/shapes`, and other HTML can be wrapped in `<HtmlInCanvas>`. — [Remotion docs: effects](https://www.remotion.dev/docs/effects)
- `@remotion/luts` ("Color grade preset (LUT) library", MIT, created 2026-12-14). — [npm: @remotion/luts](https://registry.npmjs.org/@remotion/luts); [GitHub releases](https://github.com/remotion-dev/remotion/releases)
- `@remotion/sfx` (MIT, created 2026-02-25) exports whip, whoosh, pageTurn, uiSwitch, mouseClick, shutterModern, shutterOld, ding, vineBoom and meme sounds, with peaks normalised to −3 dB. "All files can be used without attribution", but the per-sound licence pages are referenced rather than a blanket CC0 statement. There is no riser. — [Remotion docs: sfx](https://www.remotion.dev/docs/sfx)

**Media, web rendering, transcription**
- Performance docs now say: use `<Video>` from `@remotion/media`; `<Html5Video>` and `<OffthreadVideo>` "are not optimized". — [Remotion docs: performance](https://www.remotion.dev/docs/performance)
- Remotion deprecated its own Media Parser as of 1 Feb 2026 in favour of Mediabunny, and sponsors Mediabunny with $1,000/month. — [Remotion blog](https://www.remotion.dev/blog)
- Mediabunny 1.66.7 (2026-12-10) is MPL-2.0; Remotion 4.0.544 upgraded to Mediabunny 1.66.0. — [npm: mediabunny](https://registry.npmjs.org/mediabunny); [GitHub releases](https://github.com/remotion-dev/remotion/releases)
- `@remotion/web-renderer` (client-side rendering) is a stable API from v4.0.491. It encodes with WebCodecs via Mediabunny instead of FFmpeg, needs no bundling and supports "a subset of tags and CSS properties". — [Remotion docs: web-renderer](https://www.remotion.dev/docs/web-renderer)
- Local transcription: `npx remotion whisper` commands for transcription and model management (4.0.546). `@remotion/install-whisper-cpp` (MIT, 2024) and `@remotion/whisper-web` (MIT, created 2025-05-14, whisper.cpp in WASM) also exist. — [GitHub releases](https://github.com/remotion-dev/remotion/releases); [npm: @remotion/whisper-web](https://registry.npmjs.org/@remotion/whisper-web)

**Elements catalogue (drop-in building blocks)**
- Categories include Captions (Basic, Rounded, Moving Pill, Popping Word, Word Highlight); Charts & Data (Horizontal/Vertical Bar, Line, Pie, Number Counter); Maps (A-to-B Map Flyover, Spinning Globe, Watercolor Map); Overlays (Location Lower Third, Name Lower Third, Social Safe Zones); Storytelling (News Article Highlight, Speed Lines, On-Screen Messages, Polaroid Pictures); Text Effects (Circle Marker, Crossed Off, Strike Through, Text Marker, Cylinder Text…); Backgrounds; Audio visualisers. — [Remotion Elements](https://www.remotion.dev/elements)
- Install with `npx remotion elements use <element-url> --composition <id> --yes`, or copy the `.element.tsx` source by hand. — [Remotion Elements: Spinning Globe](https://www.remotion.dev/elements/maps/spinning-globe.md)
- Editor Starter: a paid template for building a custom video editor (blog post, 21 Aug 2025). — [Remotion blog](https://www.remotion.dev/blog)

**Licence**
- Free License: "individuals and companies of up to 3 people", unlimited commercial use. Company License: "Remotion for Automators" at $0.01/render, billed in blocks of 1,000, with a $100/month minimum; "Remotion for Creators" at $25/seat/month; Enterprise from $500/month. 4.0.548 includes still renders in the Company License instead of charging $0.01 each. — [Remotion license & pricing](https://www.remotion.dev/docs/license/pricing.md); [GitHub releases](https://github.com/remotion-dev/remotion/releases)
- FAQ: under the Free License "you can automate any number of renders locally or in the cloud"; individuals are eligible "whether for personal or commercial use"; no licence is needed "even if you set up an automation, launch a SaaS, or are using it commercially". Remotion "is source-available software, but it is not open source software". — [Remotion license FAQ](https://www.remotion.dev/docs/license/faq.md)
- Remotion 5.0 (described as upcoming, not yet released): contractors, freelancers and founders count toward headcount; a Company License is needed at 4 or more people; Automators customers must report render counts through telemetry, while it stays voluntary for Free License users. "If you don't want to accept these changes, you can stay on Remotion 4.0." — [Remotion 5.0 license changes](https://www.remotion.dev/docs/license/5-0-changes.md); [Remotion license FAQ](https://www.remotion.dev/docs/license/faq.md)

### Inferences
- Watchboard appears to be a one-person project, so it qualifies for the Free License, including daily CI rendering, under both the 4.x and the announced 5.0 terms. The licence only becomes a cost if 4 or more people (contractors included under 5.0) work on it. This is the main structural argument for keeping an Apache-2.0 fallback such as HyperFrames in mind (section 3).
- The installed version is 4.0.448, about 100 patch releases behind. Upgrading brings the captions, transitions with motion blur, light leaks, sfx, effects and LUTs, and Elements features. Risk: since 4.0.544, props are validated against the composition `schema` during rendering. `Root.tsx` uses a Zod `videoSchema` for the style trees, so if `render.ts`'s `inputProps` (`data, geoFeatures, earthTexture, theme`) do not satisfy that schema, renders will start throwing. Pin an exact version and test the upgrade.
- Elements are copied into the repo as source, so they cost nothing at runtime and stay editable. The packages behind them (effects, light-leaks, transitions) are under the Remotion licence, which is free for this project.

### Gaps
- No official release date for Remotion 5.0 was found, nor whether it will require React 19 (the video package is on React 18.3).
- The Editor Starter price was not retrieved (it is not needed for this pipeline).
- The licence of individual `@remotion/sfx` sounds was not inspected, beyond "can be used without attribution".

---

## 2. Captions in-composition (React) versus burned in with libass

### Takeaway
Remotion now has first-class word-timed captions (`createTikTokStyleCaptions`, five ready-made caption Elements, Studio editing). In-composition captions can animate per word (pop, pill, scale, colour), can be previewed in Studio, and can be timed together with ducking and slide cuts. Their cost is ordering: the narration (with its alignment) must exist before the render. Today the pipeline renders first and fits the narration to the measured video length. Because the duration is already a deterministic function of the tracker count, that order could be flipped. libass stays cheaper to keep and lets one render carry captions in several languages.

### Cited Findings
- Remotion's Word Highlight Captions element takes `Caption[]`, pages them with `createTikTokStyleCaptions` (`combineTokensWithinMilliseconds` defaults to 800 ms) and colours the active word (`#2563eb`; other words white). Words get an outline (stroke = fontSize/7). It uses Montserrat 700 from `@remotion/google-fonts`, an 80 px target that shrinks to fit the width (default 682 px), and waits for the font to load. It is built with `Interactive.create`, so it can be edited in Studio. — [Remotion Elements: Word Highlight Captions](https://www.remotion.dev/elements/captions/word-highlight-captions.md)
- Other caption Elements: Basic, Rounded, Moving Pill, Popping Word. — [Remotion Elements](https://www.remotion.dev/elements)
- Tokens carry absolute `fromMs`/`toMs`; `breakOnSilenceAfterMilliseconds` forces page breaks at pauses ("only compares caption timestamps and does not analyze audio"). — [Remotion docs: createTikTokStyleCaptions](https://www.remotion.dev/docs/captions/create-tiktok-style-captions)
- Remotion's own local transcription path (`npx remotion whisper`) can produce word timings when the TTS provider gives none. — [GitHub releases](https://github.com/remotion-dev/remotion/releases)
- Safe zones: no platform publishes an organic safe zone. Third-party guides attribute Meta ad guidance of roughly the top 14 % (about 250–270 px) and bottom 35 % (about 670 px) clear on 1080×1920, with about 65 px side margins and the right-hand action buttons needing about 90–120 px. Organic Reels guides suggest about 250 px top and 250–340 px bottom. The figures disagree. — [Tella: social safe zones](https://www.tella.com/help/editing/social-safe-zones); [Hopper HQ: Instagram Reel size 2026](https://www.hopperhq.com/blog/instagram-reel-size/); [Socialync: Reels safe zones](https://www.socialync.io/tools/safe-zones/instagram-reels)
- Remotion ships a "Social Safe Zones" overlay element for previewing UI overlap in Studio. — [Remotion Elements](https://www.remotion.dev/elements)
- The current pipeline (per the repo's CLAUDE.md) uses pages of at most 2 lines of at most 20 characters, never across a sentence or pause, with the spoken word in amber. Captions sit top-centre 300 px down in DejaVu Sans Bold 68 px, burned with libass after the narration mix, and each language is burned from its own alignment. Measured cost: 20 s per video in CI (run 49428174106).

### Inferences
- **What libass does well today**: it is decoupled from Remotion and from the render order, costs about 20 s, and one silent render serves the English and Spanish cuts with their own captions. Its weaknesses are limited motion (no spring "pop", per-word scale or animated pill behind the active word), fonts limited to what is installed on the runner, and captions that cannot react to slide content or avoid a KPI that sits in the same place.
- **What in-composition captions add**: per-word spring scale or pill highlight (the dominant short-form style), emphasis colours for numbers and named places (the tokens can be matched against KPI values and tracker names, e.g. numbers in the accent colour), emoji via `@remotion/animated-emoji`, collision-aware placement (captions move when a slide shows a lower third), and frame-accurate sync with J-cuts and ducking (sections 6 and 7).
- **Ordering**: in-composition captions need the alignment before the render. Because `calculateDuration(trackerCount)` makes the length deterministic (23 s for 3 trackers), the narration can be budgeted on that number, synthesised first, and its alignment passed as `inputProps`. The `--video-seconds` measurement would then become a check rather than an input. The other option, rendering twice, roughly doubles the 50 s render.
- **Multi-language cost**: in-composition captions mean one render per language (about 50 s each at today's speed), which is affordable on a 40-minute job timeout.
- **Placement**: the current 300 px-from-top position already sits below the roughly 250–270 px top band all guides agree on. Bottom-third placement (the TikTok/Reels default) collides with the caption and description UI in most guides, so top or upper-middle is defensible.

### Gaps
- No primary-source evidence (platform or newsroom A/B data) was found on which caption style "performs" best (word-by-word versus karaoke versus static) for news shorts. Claims online are vendor marketing.
- libass karaoke features (`\k` tags) and their animation limits were not re-checked in this session.

---

## 3. Alternatives and complements: when would they beat Remotion?

### Takeaway
None of the alternatives clearly beats Remotion for this pipeline. HyperFrames (HeyGen, Apache-2.0, April 2026) is the only actively released, genuinely open-source peer, and the natural fallback if the Remotion licence ever applies. Motion Canvas, Editly and Theatre.js look dormant judging by npm. Revideo has pivoted to powering a product. MoviePy 2 and FFmpeg filter graphs are complements for post-processing, not replacements. Lottie, dotLottie and Rive are worth using inside Remotion for designer-made assets (logo stings, icons).

### Cited Findings
- **HyperFrames** (heygen-com/hyperframes): Apache-2.0, "no per-render fees or commercial-use thresholds". It seeks each frame in headless Chrome (Puppeteer) and encodes with FFmpeg ("same input, same frames, same output"). Scenes are plain HTML/CSS/JS with seekable animation (GSAP, CSS, Lottie, Three.js, Anime.js, WAAPI). The CLI offers `init/preview/render/add`, plus Docker and AWS Lambda paths, and needs Node 22.19+ and FFmpeg. It credits Remotion as inspiration and contrasts itself as open source versus source-available. — [GitHub: heygen-com/hyperframes](https://github.com/heygen-com/hyperframes)
- HyperFrames npm 0.10.45 was published 2026-12-15, Apache-2.0. — [npm: hyperframes](https://registry.npmjs.org/hyperframes)
- One review says HeyGen carved it out of its internal stack and released it in mid-April 2026, having used Remotion in production before. A hosted Studio exists with a $25/month Pro tier (the framework itself is free). — [DEV Community review](https://dev.to/andrew-ooo/hyperframes-review-heygens-html-to-video-for-ai-agents-170i); [HeyGen help center](https://help.heygen.com/en/articles/15001510-hyperframes-x-heygen)
- The fetched GitHub page reported about 105k stars and 10k forks. That number is unusually high for an eight-month-old project and was not cross-checked. — [GitHub: heygen-com/hyperframes](https://github.com/heygen-com/hyperframes)
- **Revideo** (fork of Motion Canvas with audio, library-first): MIT, `@revideo/core` 0.11.0 (2026-07-10). The README now calls it "the engine behind Midrender". — [npm: @revideo/core](https://registry.npmjs.org/@revideo/core); [GitHub: redotvideo/revideo](https://github.com/redotvideo/revideo)
- **Motion Canvas**: MIT, 21.1k stars; latest npm `@motion-canvas/core` 3.17.2 dated 2024-12-14. — [npm](https://registry.npmjs.org/@motion-canvas/core); [GitHub](https://github.com/motion-canvas/motion-canvas)
- **Editly** (declarative FFmpeg/Node editing): latest npm 0.14.2, 2022-12-23. — [npm: editly](https://registry.npmjs.org/editly)
- **Theatre.js**: `@theatre/core` 0.7.2, 2024-05-19, Apache-2.0. — [npm: @theatre/core](https://registry.npmjs.org/@theatre/core)
- **MoviePy**: 2.2.1, released 2025-05-21, MIT. — [PyPI: moviepy](https://pypi.org/pypi/moviepy/json)
- **Lottie / dotLottie / Rive**: `@lottiefiles/dotlottie-web` 0.83.2 (2026-11-12, MIT); `@rive-app/canvas` 2.60.0 (2026-12-14, MIT); Remotion wrappers `@remotion/lottie` and `@remotion/rive` (4.0.550). `<RemotionRiveCanvas>` accepts Remotion effects. — [npm: dotlottie-web](https://registry.npmjs.org/@lottiefiles/dotlottie-web); [npm: @rive-app/canvas](https://registry.npmjs.org/@rive-app/canvas); [Remotion docs: effects](https://www.remotion.dev/docs/effects)
- **GSAP** 3.15.1 (2026-11-04): licence field "Standard 'no charge' license". — [npm: gsap](https://registry.npmjs.org/gsap)
- **Remotion's own comparison page** with Motion Canvas exists for reference. — [Remotion: compare Motion Canvas](https://www.remotion.dev/docs/compare/motion-canvas)

### Inferences
- **Stay on Remotion**: the pipeline already has its compositions, Studio tooling (`slide-style.ts` and Zod props), tests and a 50 s render. A migration buys nothing visible.
- **HyperFrames would win** if (a) the project grows to 4 or more people and does not want $100/month for Automators, or (b) scenes are to be generated by agents as plain HTML and GSAP. Its rendering model (headless Chrome, seek per frame, FFmpeg) is the same as Remotion's, so CPU render times should be similar (not measured).
- **FFmpeg filter graphs** remain the right tool for audio (sidechain ducking, loudnorm), caption burning and per-platform re-encodes after the render. That is already the pattern here.
- **Lottie and Rive** are worth adopting for a branded intro/outro sting or animated icons per domain (conflict, election, disaster), made once in a free editor and played frame-accurately in Remotion. Rive's free-tier editor terms were not checked.
- **Manim** (math animation) and **Motion Canvas** are aimed at explanatory diagrams. Neither offers anything a news brief needs that Remotion plus SVG cannot do.

### Gaps
- No CPU render benchmarks comparing HyperFrames and Remotion were found.
- Revideo's and Motion Canvas's latest commit dates were not visible (GitHub pages were fetched without dates); the npm dates are the best available signal.
- Manim's current version and licence were not retrieved this session.
- Rive editor pricing and export terms on the free tier were not checked.

---

## 4. Maps and globes for news video

### Takeaway
The most professional-looking and cheapest upgrade is a globe-to-locator "fly-in" per slide. Keep the existing 2D-canvas orthographic globe (CPU-friendly) for the wide shot, then cut or zoom into a MapLibre locator map rendered frame by frame from self-hosted Protomaps vector tiles (ODbL, attribution required), with Natural Earth or Blue-Marble-style imagery for the globe. Remotion now documents exactly this MapLibre pattern and ships "A-to-B Map Flyover" and "Spinning Globe" elements. Avoid tile.openstreetmap.org (headless bots are explicitly prohibited), Google Earth Studio (attribution-bound, no commercial licence, not automatable) and EOX Sentinel-2 cloudless 2018–2024 (CC BY-NC-SA). WebGL maps on a GPU-less runner need `--gl=swangle` and low concurrency, which will slow the render.

### Cited Findings
**Remotion map recipe**
- Remotion's maps guide uses MapLibre GL JS plus Turf.js (`npm i --save-exact maplibre-gl @turf/turf`) with the public MapLibre demo style, so no token is needed. The map is created with `interactive: false`, `fadeDuration: 0` and `attributionControl: false`, and `map.remove()` must not be called in cleanup. Each frame computes progress with `interpolate()` and `Easing.inOut(Easing.cubic)`, positions the camera with `map.jumpTo(map.calculateCameraOptionsFromTo(...))` (altitude in metres, e.g. 180000), and wraps the frame in `delayRender` until `map.once('idle')`. `map.triggerRepaint()` forces idle when the camera has not moved. Routes are drawn with `turf.greatCircle()` and `turf.lineSliceAlong()`, and markers and labels as GeoJSON circle and symbol layers. Suggested command: `npx remotion render … --gl=angle --concurrency=1` ("Use single concurrency for WebGL-heavy map renders"). — [Remotion docs: maps](https://www.remotion.dev/docs/maps)
- Remotion's GL guidance: on CPU-only machines use `swangle` ("Rendering might be slow"); avoid `angle` on GitHub Actions because it "fails on Actions runners because they have no GPU". Lambda and Cloud Run default to `swangle`, and Remotion 5.0 will default to `angle` with a SwiftShader fallback. — [Remotion docs: gl-options](https://www.remotion.dev/docs/gl-options). Note: this contradicts the maps guide's `--gl=angle` for CI use.
- The Remotion Element "A-to-B Map Flyover" uses `delayRender('Loading MapLibre flyover')`. "Spinning Globe" uses `CanvasImage` with the `sphere` effect from `@remotion/effects/sphere` (radius 420 px, default texture `https://remotion.media/earth.jpg`, props `speed`, `longitude`, `shading`) and no three.js or d3. — [Remotion Elements: Map Flyover](https://www.remotion.dev/elements/maps/map-flyover.md); [Remotion Elements: Spinning Globe](https://www.remotion.dev/elements/maps/spinning-globe.md)

**Libraries (versions and licences on npm, 2026-12-15)**
- `maplibre-gl` 6.22.0 (2026-12-10, BSD-3-Clause); `deck.gl` 9.4.2 (2026-11-24, MIT); `three-globe` 2.45.7 (2026-11-30, MIT); `react-globe.gl` 2.38.0 (2026-05-16, MIT); `pmtiles` 4.5.0 (BSD-3-Clause); `@protomaps/basemaps` 5.7.2 (BSD-3-Clause). — [npm: maplibre-gl](https://registry.npmjs.org/maplibre-gl); [npm: deck.gl](https://registry.npmjs.org/deck.gl); [npm: three-globe](https://registry.npmjs.org/three-globe); [npm: pmtiles](https://registry.npmjs.org/pmtiles)
- MapLibre examples cover custom camera animations and animated lines. — [MapLibre: customize camera animations](https://maplibre.org/maplibre-gl-js/docs/examples/customize-camera-animations/); [MapLibre: animate a line](https://maplibre.org/maplibre-gl-js/docs/examples/animate-a-line/)

**Tile and imagery sources: terms**
- **OSM standard tiles**: bulk downloading includes "Headless bots that pan/zoom the map to force rendering" and building tile archives. "Offline use is not permitted on `tile.openstreetmap.org`". A unique User-Agent is required, caches must last at least 7 days, attribution must be visible, and access may be blocked without notice. The policy recommends self-hosting or a provider that allows prefetching. — [OSMF Tile Usage Policy](https://operations.osmfoundation.org/policies/tiles/)
- **Protomaps**: the planet basemap is one PMTiles file (about 120 GB, z0–15) with daily builds at maps.protomaps.com/builds. `pmtiles extract` cuts a region and `--maxzoom` shrinks it (each zoom level roughly doubles size). It is distributed as an ODbL Produced Work with OSM attribution required; hotlinking is discouraged, so copy it to your own storage. — [Protomaps docs: downloads](https://docs.protomaps.com/basemaps/downloads)
- **EOX Sentinel-2 cloudless**: the 2016 mosaic is CC BY 4.0; 2018–2024 mosaics are CC BY-NC-SA 4.0, with commercial terms sold separately. 2024 WMTS template: `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg` (z0–14). Required attribution: "Sentinel-2 cloudless - https://s2maps.eu by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024)". — [EOX: Sentinel-2 cloudless 2024](https://eox.at/2025/03/sentinel-2-cloudless-2024/); [EOX non-commercial licence](https://cloudless.eox.at/license-non-commercial); [OSM wiki: Sentinel-2](https://wiki.openstreetmap.org/wiki/Sentinel-2)
- **NASA imagery**: the current guidelines say NASA insignia, logotype, identifiers and imagery "are not in the public domain", while older guidance says NASA imagery "is not protected by copyright unless noted". Commercial use must not imply endorsement, and NASA asks for credit. No Blue-Marble-specific licence was found. — [NASA images and media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/); [NASA SVS: Black Marble](https://svs.gsfc.nasa.gov/14872)
- **Google Earth Studio**: all uses require attribution to "Google Earth" and the imagery providers, applied as an automatic watermark. The FAQ says Google "does not currently offer a license to use Google Earth imagery for commercial applications". The general Geo guidelines prohibit commercial or promotional use. — [Earth Studio attribution docs](https://earth.google.com/studio/docs/attribution/); [Earth Studio FAQ](https://www.google.com/earth/studio/faq/); [Google Geo guidelines](https://about.google/brand-resource-center/products-and-services/geo-guidelines/)

**Newsroom practice**
- Vendor tools now sell animated locator maps for broadcast and social: everviz map keyframes for zoom, tilt and pan with social/video export (NAB 2026); Chyron AXIS animated map sequences (Oct 2025); Avid WorldMapper. — [everviz: NAB 2026](https://www.everviz.com/blog/maps-at-newsroom-speed-at-nab-2026/); [SVG News: Chyron AXIS](https://www.sportsvideo.org/2025/10/02/chyron-unveils-new-axis-next-gen-map-graphics-for-newsrooms/); [Avid WorldMapper](https://avid.com/products/worldmapper)
- Reuters Graphics distributes graphics through its Graphics Server to reuters.com and Reuters Connect. Its onboarding guide does not describe a vertical-video map workflow. — [Reuters Graphics 101](https://reuters-graphics.github.io/docs_onboarding-guide/graphics_department/graphics_101)

### Inferences
- **Recommended stack (zero cost, CI-safe)**:
  1. Wide shot: keep the current orthographic `CanvasGlobe` (2D canvas, no WebGL), or swap it for the Spinning Globe element's `sphere` effect over a public-domain or CC-BY texture. Add a highlighted country polygon, a pulsing pin and a short great-circle arc from the previous tracker's location to the next, so the globe "travels" between slides.
  2. Close-up: a MapLibre locator rendered per frame from a regional PMTiles extract committed or cached as a release asset (no network dependency, ODbL credit on screen). Use a dark news style (grey land, muted water, one accent for the focus area, city labels at z5–8), a 1.5–2 s zoom from z3 to z6–7 with ease-in-out, then hold.
  3. Natural Earth admin-0/admin-1 vectors for country outlines and highlighting (licence not re-checked this session; see Gaps).
- **CPU cost**: WebGL under `swangle` with `--concurrency=1` is the documented path, so the map segments will dominate render time. A practical way around it is to pre-render each locator sequence once (MapLibre at `--concurrency=1`) as a short clip and play it in the main composition, or to render map stills (start and end camera) and fake the zoom with a CSS scale/crossfade. Measure with `npx remotion benchmark` before committing.
- Imagery: for satellite texture use the EOX 2016 (CC BY) mosaic or NASA imagery with credit. Avoid EOX 2018–2024 unless Watchboard is certain it is non-commercial (it has Meta/X/Bluesky publishing; NC is risky). Do not use Google Earth Studio: the attribution watermark and commercial ambiguity, plus the fact that it is a manual browser tool, rule it out for an unattended daily render.

### Gaps
- No primary write-ups were found from Reuters, NYT, BBC, Bloomberg or Al Jazeera on how they animate locator maps specifically in shorts. The style ("globe spin, then zoom to region, then pin and label") is evident in their output, but no source documents their pipeline.
- CesiumJS frame capture in Remotion and Cesium ion terms for tiles in video were not researched this session (the site already uses Cesium).
- Natural Earth's public-domain terms and NASA GIBS endpoint terms were not fetched this session.
- No measured CPU render time for a MapLibre scene under swangle at 1080×1920 was found.

---

## 5. Animated data visualisation and kinetic typography

### Takeaway
The building blocks are now ready-made in Remotion Elements: Number Counter, bar, line and pie charts, text markers and strike-throughs, lower thirds and "News Article Highlight". Combined with `@remotion/paths` (line drawing), `@remotion/layout-utils` (fit text) and `@remotion/google-fonts`, they give a "number goes up, sparkline draws on, headline types in" grammar at no cost. Newsroom vertical video is graphics-led (The Economist since 2022, the Washington Post's motion graphics team), but no source documents their specific motion specs.

### Cited Findings
- Remotion Elements "Charts & Data": Horizontal Bar Chart, Line Chart, Number Counter, Pie Chart, Vertical Bar Chart. "Text Effects": Circle Marker, Crossed Off, Strike Through, Text Marker, Cylinder Text, Spinning Text Wheel. "Overlays": Location Lower Third, Name Lower Third. "Storytelling": News Article Highlight, On-Screen Messages, Polaroid Pictures. — [Remotion Elements](https://www.remotion.dev/elements)
- Supporting packages (MIT): `@remotion/paths` ("Utilities for working with SVG paths"), `@remotion/layout-utils` ("Utilities for working with layouts"), `@remotion/shapes`, `@remotion/noise`, `@remotion/google-fonts`, `@remotion/animated-emoji` ("Google Fonts Animated Emojis as Remotion components"), `@remotion/motion-blur`. — [npm: @remotion/paths](https://registry.npmjs.org/@remotion/paths); [npm: @remotion/layout-utils](https://registry.npmjs.org/@remotion/layout-utils); [npm: @remotion/animated-emoji](https://registry.npmjs.org/@remotion/animated-emoji)
- The Economist began making data- and graphics-led explainers for TikTok in 2022 and launched an in-app video tab in March 2025. At the Washington Post, the motion graphics team builds graphics specifically for vertical stories; its director of editorial video said vertical videos needed extra effort "as animations and other graphics are usually required". — [Nieman Lab: news outlets push vertical video](https://niemanlab.org/2024/12/news-outlets-push-vertical-video-to-the-homepage); [journalism.co.uk: Washington Post vertical video](https://www.journalism.co.uk/washington-post-vertical-video/)
- Publishers (Time, CNN, NYT) are adding vertical video in 2026 to chase ad budgets. — [Digiday: publishers turn to vertical video in 2026](https://digiday.com/media/media-briefing-publishers-turn-to-vertical-video-to-compete-with-creators-and-grow-ad-revenue-in-2026)
- Remotion warns that GPU-accelerated CSS (box-shadow, text-shadow, gradients, blur, drop-shadow) is slow on GPU-less cloud instances and suggests precomputed images. — [Remotion docs: performance](https://www.remotion.dev/docs/performance)

### Inferences
- **KPI counters**: animate from the previous value (`deltaDetail` already exists in the KPI schema) to the current one over about 0.8–1.2 s with an ease-out spring, use tabular numerals so the digits do not jitter, flash the delta arrow (▲/▼ in the accent colour) after the count settles, and stamp the "as of" date small underneath. Honest motion matters here: count from the real previous value, not from 0.
- **Sparklines**: draw a 7–30 point series on with `evolvePath`-style stroke-dash animation, with a dot riding the line end and the last value labelled. Data is already available per tracker (KPI history, event counts).
- **Typographic hierarchy for phones at 1080 px width**: one headline at about 64–80 px bold (2–3 lines max), a kicker or tracker name at about 32–40 px caps in the accent colour, numbers at 120–180 px. Keep body text out of the video (it lives in the caption or post). The Word Highlight element's 80 px Montserrat is a reference point. Fonts must be bundled, not system fonts, for a deterministic CI render (`@remotion/google-fonts` or files in `public/`).
- **Text animation presets that read as news, not meme**: a mask-reveal or slide-up per line (staggered 60–100 ms), a marker highlight sweeping under the key phrase (Text Marker element), and strike-through for revised figures (useful for corrections and "unverified" states). Avoid bouncy per-letter effects.
- **CPU cost**: prefer flat colours and pre-rendered PNG textures over live `filter: blur`, box-shadow and large gradients. These are the documented slow paths without a GPU.

### Gaps
- No primary sources were found (talks at Malofiej or SND, team write-ups) documenting motion-design conventions or durations used by Bloomberg, The Economist or Axios in their shorts. "Vox/Johnny Harris-style map zooms" are a recognised style, but no 2025–26 primary source on their tooling was retrieved.
- No data was found on optimal on-screen text size or reading time for vertical news on phones.

---

## 6. Pacing and editing grammar implemented in code

### Takeaway
Today the brief is a fixed rhythm (3 s intro, 5 s per tracker, 5 s outro), and the repo shows no transitions between slides. Sources for news-short pacing are thin. The code-level techniques are available for free: `TransitionSeries` (with motion blur and attached SFX), light leaks, Ken Burns via `interpolate`, 2.5D parallax from a single photo using an Apache-2.0 depth model, and a segment progress bar. J and L cuts become possible once narration timing is known before the render.

### Cited Findings
- `<TransitionSeries>` with presentations, `useTransitionProgress()` and sound effects attached to transitions (audio transitions); `makeHtmlInCanvasPresentation()` for shader transitions. — [Remotion docs: transitions](https://www.remotion.dev/docs/transitions)
- `motionBlur` on `TransitionSeries.Transition` (4.0.545); a Transitions catalogue page (4.0.549). — [GitHub releases](https://github.com/remotion-dev/remotion/releases)
- `@remotion/light-leaks` (2026) and `@remotion/motion-blur` (MIT). — [npm: @remotion/light-leaks](https://registry.npmjs.org/@remotion/light-leaks); [npm: @remotion/motion-blur](https://registry.npmjs.org/@remotion/motion-blur)
- Layout elements: "Picture in Picture Transition", "Slide to Split Screen", "Rotating Cards"; storytelling "Speed Lines". — [Remotion Elements](https://www.remotion.dev/elements)
- Depth Anything V2 Small (24.8M parameters) is Apache-2.0; Base, Large and Giant are CC-BY-NC-4.0. It outputs relative depth. — [GitHub: Depth-Anything-V2](https://github.com/DepthAnything/Depth-Anything-V2); [Hugging Face: Depth-Anything-V2-Small](https://huggingface.co/depth-anything/Depth-Anything-V2-Small/blob/main/README.md)
- The current narration starts after the 3 s intro (`INTRO_FRAMES`) via an ffmpeg `adelay` sidecar and is budgeted at 14 characters/s × 0.9 headroom of the window after the lead-in (repo CLAUDE.md, "Daily intelligence brief video").

### Inferences
- **Cut length**: 5 s per slide with the narration about one headline per slide is reasonable. Varying it per slide (e.g. 4–7 s driven by that slide's narration duration from the alignment) keeps the picture locked to the voice instead of drifting, and needs narration-first ordering (section 2).
- **J-cuts**: start the next slide's headline audio about 300–500 ms before the visual cut, so the cut lands on a stressed word. **L-cuts**: let the music swell carry over the cut into the outro. Both are simple frame offsets once word timings are inputs.
- **Transitions**: one consistent transition family reads as "broadcast". For example, a fast directional slide or wipe in the accent colour (about 8–12 frames) with motion blur and a soft whoosh, plus a light leak only on intro and outro. A `TransitionSeries` overlap shortens total duration by the transition length, so `calculateDuration` must account for it. Motion blur is GPU-composited per the release note, so check its cost on swangle or the default renderer.
- **Ken Burns**: the slide thumbnail can get a slow 1.00→1.08 scale plus a 2–3 % pan over its 5 s, with direction alternating per slide. It is trivial in `interpolate()` and nearly free on CPU (one transform per frame).
- **2.5D parallax**: precompute a depth map per thumbnail in CI with Depth Anything V2 *Small* (Apache-2.0; CPU inference on a 1080 px image should take seconds, not measured). Then displace foreground and background layers in a small canvas or WebGL shader. Risks: halo artefacts at depth edges, inpainting needs, and WebGL cost under swangle. It is a nice-to-have after the basics.
- **Progress or segment indicator**: thin segmented bars at the top (Instagram-stories style, one segment per tracker) tell the viewer how much is left. This is a cheap retention device and trivially frame-derived.
- **Looping ending**: end on a frame that visually matches the opening (same globe angle and logo position) so autoplay loops feel seamless. Keep the outro under about 3 s; today it is 5 s, 22 % of a 23 s video.

### Gaps
- No primary or empirical sources were found on optimal cut length, transition use or loop endings for news shorts in 2025–26. Recommendations above are craft inferences, not evidence-backed.
- The CPU cost of `TransitionSeries` motion blur and light leaks without a GPU was not measured.

---

## 7. Audio in code: ducking, SFX, loudness, free libraries

### Takeaway
The pipeline already normalises to −14 LUFS / −1.5 dBTP, which matches the community convention. Instagram and TikTok publish no LUFS target, and YouTube's −14 figure is not in an official document found here. The upgrades are voice-keyed ducking of the music bed (ffmpeg `sidechaincompress`, or volume curves in Remotion from the caption timings) and a small, licence-clean SFX set (whoosh, click, ding) on transitions and counters. `@remotion/sfx` and the Sonniss GDC bundles are the cleanest free sources. Pixabay music is usable but can trigger Content ID claims.

### Cited Findings
- Loudness: no official LUFS target from Instagram or TikTok was found. Guides list them as "Not published" (estimates −14 to −16 LUFS); −14 LUFS integrated / −1 dBTP is the common practical target; YouTube's −14 is widely quoted without a linked official document. — [Forasoft: LUFS targets per platform 2026](https://www.forasoft.com/learn/audio-for-video/articles-audio/lufs-targets-per-platform-2026); [OpenClip: audio normalization](https://openclip.app/learn/audio-normalization)
- Instagram Reels (Graph API spec): AAC, at most 48 kHz, mono or stereo, 128 kbps audio. — [Meta: IG User Media reference](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media)
- `@remotion/sfx`: whoosh, whip, pageTurn, uiSwitch, mouseClick, shutter, ding (and meme sounds), peak-normalised to −3 dB, "can be used without attribution", MIT package. — [Remotion docs: sfx](https://www.remotion.dev/docs/sfx)
- Remotion transitions can carry an attached sound effect ("audio transitions"). — [Remotion docs: transitions](https://www.remotion.dev/docs/transitions)
- Sonniss #GameAudioGDC bundles: free, royalty-free, commercial use without attribution (lifetime licence) per coverage of the 2018–2020 bundles. From 2024 the licence forbids using the assets to train AI models. The 2026 bundle is 347+ files (7.47 GB). Read the current licence at sonniss.com/gdc-bundle-license. — [Bedroom Producers Blog: GDC 2024](https://bedroomproducersblog.com/2024/06/27/sonniss-gdc-2024/); [Rekkerd: GDC 2026 bundle](https://rekkerd.org/sonniss-releases-gdc-2026-game-audio-bundle/); [Bedroom Producers Blog: GDC 2020](https://bedroomproducersblog.com/2020/09/22/sonniss-gdc-2020-bundle/)
- Pixabay music and SFX: commercial and non-commercial use including social media, no attribution required, no ML training. Some tracks are registered with YouTube Content ID (shield icon), so licensed use can still be claimed and must be disputed with the licence certificate. — [Pixabay FAQ](https://pixabay.com/service/faq/); [Pixabay licence summary](https://pixabay.com/sv/service/license/)
- YouTube Audio Library: YouTube's help says it "can't give legal guidance" on off-platform issues. Terms are per track (some CC BY needing attribution), with no blanket off-platform permission found. — [YouTube Help: Audio Library](https://support.google.com/youtube/answer/3376882)
- Current mix: `amix normalize=0`, two-pass `loudnorm` to −14 LUFS / −1.5 dBTP, with the output measured afterwards (repo CLAUDE.md).
- FFmpeg provides a `sidechaincompress` filter for keying one stream's compression from another (doc reference, not re-fetched this session). — [FFmpeg filters: sidechaincompress](https://ffmpeg.org/ffmpeg-filters.html#sidechaincompress)

### Inferences
- **Ducking**: in the existing ffmpeg mix, split the voice to a sidechain and run `[music][voice]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=300` before `amix`. A starting point is music about −20 dB under speech and back up in gaps, followed by the existing two-pass loudnorm. With narration-first ordering, Remotion's per-frame `volume` callback on the music `<Audio>` can instead ramp the bed down 150 ms before each caption page (deterministic, previewable in Studio).
- **SFX grammar** (sparingly, about 3–5 per video): a soft whoosh on each slide transition, a tick or click per counter landing, a ding on the outro logo, each about 10–15 dB under the voice. Avoid `vineBoom` and other meme sounds, which undercut a news register.
- **Loudness per platform**: keep a single master at −14 LUFS / −1 to −1.5 dBTP, AAC 48 kHz 128–192 kbps. Instagram's spec caps audio at 48 kHz and documents 128 kbps, and Telegram and Bluesky normalise less, so −14 is a safe single target.
- **Music**: a royalty-free, Content-ID-free bed is safest, because Content ID claims would hit any future YouTube Shorts upload. Prefer the Sonniss GDC bundles (SFX and some ambience), CC0 material or Pixabay tracks without the shield icon, and record the licence of each file in the repo.

### Gaps
- No official loudness specification from Meta, TikTok or YouTube was found; −14 LUFS is a community convention.
- Freesound CC0 filtering and Free Music Archive licences were not checked this session.
- The Sonniss licence text itself was not fetched, only coverage of it.

---

## 8. Rendering performance on CPU runners and encoding settings

### Takeaway
The current render is fast: about 50 s for 690 frames at 1080×1920 on `ubuntu-latest` with default settings, plus 20 s for the caption burn. That leaves plenty of headroom under the 40-minute job timeout for richer motion. The risks are WebGL (maps or three.js) and heavy CSS effects, which fall back to software rendering (`swangle`) on GPU-less runners. H.264 at the Remotion default CRF 18 (about 4.6 Mb/s observed) satisfies every target platform's spec. AV1 and VP9 would only slow encoding, and HEVC has poor browser support.

### Cited Findings
- GitHub-hosted `ubuntu-latest`: 4 CPU, 16 GB RAM, 14 GB SSD for public repositories; 2 CPU, 8 GB RAM for private ones. GPU runners exist only as "larger runners" on Team/Enterprise plans. — [GitHub Docs: GitHub-hosted runners](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)
- Measured: run 49428174106 on 2026-12-15 rendered the 690-frame (23.0 s) composition in about 50 s ("Rendering to …" 00:21:45 → done 00:22:35; the whole render step took 58 s) at 4,599 kb/s; caption burn 20 s. — [GitHub Actions run 49428174106](https://github.com/ArtemioPadilla/watchboard/actions/runs/49428174106)
- Remotion: run `npx remotion benchmark` to pick `--concurrency`, which can speed up or slow down a render. Default concurrency is half the available threads (per Remotion docs summarised in search). WebGL, 2D canvas and GPU-accelerated CSS (box-shadow, text-shadow, gradients, blur, drop-shadow) can be slow without a GPU, so replace them with precomputed images. JPEG frames are faster than PNG (PNG is only needed for transparency). Use `--log=verbose` to list the slowest frames. — [Remotion docs: performance](https://www.remotion.dev/docs/performance); [Remotion docs: benchmark](https://www.remotion.dev/docs/cli/benchmark)
- GL backends: `swangle` for CPU-only machines and Lambda; avoid `angle` on GitHub Actions; Remotion 5 will default to `angle` with a SwiftShader fallback; `angle-egl` for cloud GPUs. — [Remotion docs: gl-options](https://www.remotion.dev/docs/gl-options)
- Encoding: default CRF is 18 for H.264 (range 1–51), 23 for H.265, 30 for AV1 (0–63) and 28 for VP9. H.264 has "very fast" encoding and the broadest browser support; H.265 has "very poor" browser support; AV1 encoding is "significantly slower"; VP8 and VP9 are slow. `videoBitrate` cannot be combined with `crf`. Hardware-accelerated encoding (since 4.0.228) is for H.264/H.265 on macOS, Linux and Windows (NVIDIA). — [Remotion docs: encoding](https://www.remotion.dev/docs/encoding)
- YouTube recommended upload settings: MP4, H.264 High Profile, progressive, 2 consecutive B-frames, closed GOP of half the frame rate, CABAC, VBR, 4:2:0. 1080p SDR at 24–30 fps: 8 Mbps; at 48–60 fps: 12 Mbps. — [YouTube Help: recommended upload encoding settings](https://support.google.com/youtube/answer/1722171)
- Instagram Reels (Graph API): MOV/MP4, "no edit lists, moov atom at the front of the file", HEVC or H.264, progressive, closed GOP, 4:2:0, 23–60 fps, at most 1920 px wide, VBR up to 25 Mbps, 3 s–15 min, at most 300 MB; 9:16 recommended. — [Meta: IG User Media reference](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media)
- Web rendering (`@remotion/web-renderer`, WebCodecs via Mediabunny) is a stable alternative path, but supports only a CSS subset. — [Remotion docs: web-renderer](https://www.remotion.dev/docs/web-renderer)

### Inferences
- **Budget**: at about 14 frames/s today, a richer composition rendering 3–4× slower (about 3–4 min) would still be negligible against the 40-minute timeout and free public-repo minutes. WebGL map segments at `--concurrency=1` under swangle are the only realistic way to blow the budget, so pre-render or still-frame them (section 4).
- **Concurrency**: the repo passes none, so Remotion uses half the threads (2 of 4). A one-off `npx remotion benchmark` on the runner may show 3–4 is faster for DOM/canvas-only scenes. Keep 1 for any WebGL map composition.
- **GL flag**: if any WebGL is added, set `chromiumOptions: { gl: 'swangle' }` explicitly in `render.ts`. When Remotion 5 changes the default to `angle`, confirm the SwiftShader fallback works on Actions, since the 4.x docs say `angle` fails there.
- **Encoding**: H.264 at CRF 18 (about 4.6 Mb/s) is within every platform's spec, and platforms re-encode anyway. Worth adding: AAC 48 kHz, a `+faststart` (moov at front) remux for Instagram, closed GOP, and `yuv420p`. The ffmpeg merge and burn passes already re-encode, so their x264 settings, not Remotion's, decide the final file. Checking that `-preset`, `-crf` and `-movflags +faststart` are set there is cheap. Do not switch to AV1 or HEVC: no platform here requires it, and both would slow the encode.
- **Determinism**: bundle fonts, pin the Remotion version exactly (`^4.0.0` floats), and keep map tiles local so the same data renders identically. This also makes the existing tests more meaningful.

### Gaps
- No published Remotion benchmark for 1080×1920 on GitHub-hosted runners was found. The 50 s figure is this repo's own single measurement (one run, DOM and 2D-canvas only).
- Whether the watchboard repository is public (4 vCPU) or private (2 vCPU) was not confirmed (`gh repo view` uses GraphQL, which is blocked here). The 14 frames/s measurement reflects whichever runner was used.
- The `x264Preset` option and Remotion's exact default for it were not confirmed in the fetched encoding page.
- Telegram's bot upload limit (commonly 50 MB for `sendVideo`) and Bluesky's video limits were not re-fetched; at about 13 MB for 23 s (4.6 Mb/s) neither is close.
