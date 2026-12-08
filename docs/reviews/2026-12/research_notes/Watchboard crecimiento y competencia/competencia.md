# Competitive landscape: real-time geopolitical / OSINT / news-tracking dashboards (as of December 2026)

Scope note: research done 2026-12-07 with about 20 web searches and fetches, plus the repo's own docs (`docs/competitive-analysis-worldmonitor.md`, last updated 31 Mar 2026; `docs/competitive-analysis-osiris.md`, v2 of 7 Sep 2026). Traffic figures from Semrush and Similarweb are **modelled estimates**, not company data. Several Similarweb pages printed numbers without labels, so it was unclear which were visits and which were ranks. Those cases are flagged below. Data older than 2025 is marked **[pre-2025]**.

## 1. Who are the main players and what is their scale?

### Takeaway
Two kinds of players have real scale. The first is single-theatre live maps run by human editors: Liveuamap (~10–13M visits/month in mid-2025) and DeepStateMAP (~900k views/day, 800k+ Telegram subscribers). The second is horizontal consumer products: Flightradar24 (1M+ paying subscribers) and Ground News (~8M visits/month). The new open-source "global intelligence dashboards" (World Monitor, OSIRIS) get huge GitHub attention, but their site traffic is either unpublished or modest. No player found combines multi-topic depth, historical context and source-tier transparency.

### Cited Findings

**Live conflict maps (human-edited)**
- Liveuamap: Semrush estimates ~9.73M visits in May 2025, 12.7M in June 2025 and 11.76M in July 2025. 68.58% of traffic is Direct and 20.25% comes from google.com — [Semrush, updated Aug 2025](https://cw.semrush.com/website/liveuamap.com/overview)
- Liveuamap's mobile app has about 982K cumulative installs (period undated) — [AppGoblin](https://appgoblin.info/apps/com.altwork.liveuamap/trends)
- Liveuamap was launched 18 Feb 2014 by Ukrainian engineers Rodion Rozhkovskiy and Oleksandr Bilchenko (Dnipro). It covers Syria, Yemen, Russia–Ukraine and the Arab–Israeli conflicts. The UN, MSF, NZZ and The Guardian have used its maps — [Wikipedia](https://en.wikipedia.org/wiki/Liveuamap)
- DeepStateMAP: averaged ~900,000 views/day in Aug 2025 and passed 1 billion cumulative views by Feb 2024 — [Wikipedia](https://en.wikipedia.org/wiki/DeepStateMap.Live)
- DeepStateMAP: up to 100,000 concurrent users. ~70% of the audience is Ukrainian. The team has 100+ paid staff and volunteers. Launched 24 Feb 2022, it began as a Telegram channel in Feb 2020. The channel grew from ~3,000 subscribers (early 2022) to 800,000+ (2025) — [Kyiv Post, c. Apr 2025](https://www.kyivpost.com/amp/post/57024)
- Semrush lists 9.17M visits for deepstatemap.live (period not stated). 66.22% Direct, 26.32% Google — [Semrush](https://cw.semrush.com/website/deepstatemap.live/overview)
- In Similarweb's October 2026 competitor set for understandingwar.org (ISW), the closest peers were cfr.org, liveuamap.com, deepstatemap.live, atlanticcouncil.org, aljazeera.com, kyivindependent.com, storymaps.arcgis.com, criticalthreats.org (CTP), russiamatters.org and washingtoninstitute.org. Global ranks: deepstatemap.live #3,667, liveuamap.com #5,755, understandingwar.org #24,069, criticalthreats.org #243,669. Lower is bigger, so DeepState and Liveuamap outrank ISW's own site — [Similarweb, Oct 2026](https://www.similarweb.com/website/understandingwar.org/competitors/)

**Open-source "global intelligence dashboards"**
- World Monitor (koala73/worldmonitor): 45,787 stars and 7,341 forks at v2.6.5 on 31 Mar 2026. It was created 8 Jan 2026 — [repo doc](/home/user/watchboard/docs/competitive-analysis-worldmonitor.md)
- Later GitHub snapshots show 73,260+ stars and 10,984+ forks, then 83.8k stars and 12.5k forks (dates not given, 2026) — [DEV Community](https://dev.to/wonderlab/open-source-project-131-worldmonitor-real-time-global-intelligence-dashboard-with-73k-stars-1il); [GitHub](https://github.com/koala73/worldmonitor/activity)
- World Monitor has six variants (world, tech, finance, commodity, happy, energy), each on its own subdomain. It offers a REST API at api.worldmonitor.app with an OpenAPI spec, an MCP server at worldmonitor.app/mcp, SDKs (Python, npm, Ruby, Go, Cargo), a CLI, and a Tauri desktop app for Windows, macOS and Linux. Its "AI-synthesized" briefs support local Ollama or OpenRouter. It provides a Country Instability Index (CII v14, 31 Tier-1 countries). License is AGPL-3.0 with commercial licensing on offer. A "/pro" page issues API keys. The README makes **no user or traffic claims** — [README](https://raw.githubusercontent.com/koala73/worldmonitor/main/README.md)
- Similarweb's Oct 2026 page for world-monitor.app (a copycat domain) lists worldmonitor.app as its top competitor, along with warmonitor.app, war-monitor.com and iranmonitor.org. **The numbers are unlabelled.** The fetch read 13,704 as worldmonitor.app's "visits" and #46,358 as its rank, but the columns look swapped (a site with 13.7k visits would not rank #46k globally). The safest reading is that worldmonitor.app ranked roughly #13.7k globally in Oct 2026. Treat this as unverified — [Similarweb, Oct 2026](https://www.similarweb.com/website/world-monitor.app/competitors/)
- The same Oct 2026 set shows a wave of clones and look-alikes (warmonitor.app, war-monitor.com, iranmonitor.org, world-monitor.app). The "live war globe" category was crowded by late 2026 — [Similarweb](https://www.similarweb.com/website/world-monitor.app/competitors/)
- World Monitor's Product Hunt listing had only 7 followers — [Product Hunt](https://www.producthunt.com/posts/world-monitor)
- OSIRIS (simplifaisoul/osiris) had ~8.6k stars and ~1.8k forks as of 7 Sep 2026. Watchboard had 19 stars and 5 forks. OSIRIS has 33 toggleable layers, no history and no curation. Its "risk score" is keyword counting, and it calls Gemini 2.0 Flash on demand without a cache — [repo doc](/home/user/watchboard/docs/competitive-analysis-osiris.md)

**Horizontal consumer products**
- Flightradar24 claims "1,000,000+ subscribers" (undated) — [FR24 premium](https://www.flightradar24.com/premium/)
- Flightradar24's 2024 revenue was SEK 420M (~US$41M), up 18%, at a 52% margin. Sprints Capital bought ~35% in 2025 at a valuation above SEK 4B — [Realtid](https://www.realtid.se/perfectweekend/hobbyprojekt-blev-en-extremt-lonsam-global-dataplattform/); [Mexico Business News](https://mexicobusiness.news/aerospace/news/flightradar24-sells-35-stake-us500-million)
- Ground News had just under 8M visits in July (Similarweb, cited Sep 2025). It reached No. 1 among free news apps on the App Store in spring 2025 and aggregates 40,000+ outlets with ~30,000 AI summaries/day. It does not disclose subscriber numbers — [CJR, 8 Sep 2025](https://www.cjr.org/analysis/the-business-of-balance-ground.news.php)
- Perplexity: one low-authority 2026 source reports 25M weekly active users in April 2026, up from 15M in Nov 2025. These are company-wide figures, not Discover's — [lovable.app insight page](https://s15000.lovable.app/insights/perplexity-ai-news). Discover launched in 2024 as a personalised feed — [AlternativeTo](https://alternativeto.net/news/2024/9/perplexity-ai-launches-personalized-discover-feed)
- Particle (AI news reader) launched on the web in May 2025, has an "Opposite Sides" feature and has raised $15.3M in total — [TechCrunch, May 2025](https://techcrunch.com/2025/05/06/particle-brings-its-ai-powered-news-reader-to-the-web)

**Prediction markets as "situational awareness"**
- In March 2026 the Tow Center found at least 11 X accounts with "news" or "updates" in their bios that are Polymarket affiliates. Together they get >3× the impressions of Polymarket's own account. They post "BREAKING" over outdated reports, and a NYT analysis found hundreds of false or misleading posts on Polymarket's account — [CJR Tow Center](https://www.cjr.org/tow_center/polymarket-affiliates-are-spreading-misinformation-on-x.php)
- X and Polymarket announced an official partnership that combines X data, Polymarket odds and Grok explanations of market moves — [Ground News summary](https://ground.news/article/polymarket-and-announce-official-prediction-market-partnership)

**Data infrastructure (ACLED)**
- ACLED data is free with registration. The API requires a free account. A paid "myACLED" offers bespoke monitors. The EULA and Content Usage Terms were updated 8 Jul 2025 — [ACLED myACLED FAQ](https://acleddata.com/myacled-faqs); [CASRAI guide](https://casrai.org/guides/acled); [ACLED EULA](https://acleddata.com/eula)

### Inferences
- Liveuamap, DeepState and FR24 are each 2–3 orders of magnitude larger than any new AI dashboard. All three are habitual "Direct" destinations (66–69% of traffic is direct), so people go to them by habit or bookmark when news breaks, not through search.
- Among the Ukraine maps, DeepState and Liveuamap outrank ISW's own site. For war tracking, maps beat analysis prose on reach. ISW still matters as the upstream source that media quote.
- GitHub stars (World Monitor at 80k+) did not turn into a visible site audience. Stars measure developer curiosity, not readers, so Watchboard should not benchmark itself on stars.
- The "live 3D war globe" niche filled with clones in 2026, so being "another globe" will not differentiate Watchboard.

### Gaps
- No public 2026 traffic for liveuamap.com or deepstatemap.live. The latest found is mid-2025.
- No reliable visits figure for worldmonitor.app or OSIRIS. The Similarweb columns were ambiguous.
- Follower counts for OSINTdefender, Sentdefender and BNO News on X and Telegram could not be retrieved. Search returned nothing reliable, and live profile pages were not fetched.
- No figures found for Crisis Group CrisisWatch usage, GDELT-based dashboards, Bellingcat tool traffic, Metaculus, or Perplexity Discover specifically.

## 2. What features and channels actually drive their audience?

### Takeaway
Speed through a native social channel, mainly Telegram (and X), plus a single map URL people bookmark. Dashboards with no push channel rely on launch spikes from GitHub, Hacker News or Product Hunt. Ground News grew through paid YouTube creator sponsorships. Developer-facing players (World Monitor) compete on API, MCP and SDKs.

### Cited Findings
- DeepState's Telegram channel came first (2020). The map followed in 2022, and the channel reached 800k+ subscribers. Revenue comes partly from Telegram advertising — [Kyiv Post](https://www.kyivpost.com/amp/post/57024)
- Liveuamap and DeepState traffic is ~2/3 Direct and ~1/5–1/4 Google — [Semrush Liveuamap](https://cw.semrush.com/website/liveuamap.com/overview); [Semrush DeepState](https://cw.semrush.com/website/deepstatemap.live/overview)
- Liveuamap's maps get distribution through institutional and press reuse (UN, MSF, Guardian, NZZ). It keeps archives so users can replay how a map changed — [Wikipedia](https://en.wikipedia.org/wiki/Liveuamap)
- Ground News markets mainly through sponsorships with YouTubers across the political spectrum (e.g., Adam Conover, PaxTube). Its signature features are the "Blindspot" feed and the bias-distribution chart — [CJR](https://www.cjr.org/analysis/the-business-of-balance-ground.news.php)
- Polymarket-affiliated "news" accounts on X out-reach the brand account by >3× impressions, so the X "BREAKING" format is the audience engine — [CJR Tow Center](https://www.cjr.org/tow_center/polymarket-affiliates-are-spreading-misinformation-on-x.php)
- World Monitor offers a public API, an MCP endpoint, SDKs in 5 ecosystems, a desktop app and 6 vertical variants. Its README lists no push or alert channel such as Telegram — [README](https://raw.githubusercontent.com/koala73/worldmonitor/main/README.md)
- Flightradar24's free tier is ad-supported and drives scale. Subscriptions and B2B data monetize it — [Realtid](https://www.realtid.se/perfectweekend/megasuccen-flightradar24-fortsatter-lyfta-tjanar-nastan-en-miljon-kronor-om-dagen/)

### Inferences
- The proven acquisition loop is channel first, map second (DeepState). A Telegram or X account that is fast and trusted builds the audience, and the map is where that audience goes to "see it".
- Watchboard already distributes via Telegram, Bluesky, X and RSS, but at 0 users it has no audience on any of them yet. The lesson from DeepState is to pick one channel and one theatre and win there before going wide.
- Embeds and institutional reuse (Liveuamap in UN/press reports) are a real channel. Watchboard's existing `/embed/[tracker]/` widget (repo doc) is aimed at that channel but undeveloped.
- An MCP/API surface is now table stakes for developer mindshare (World Monitor). Watchboard has `/api` and `/skill` (Osiris doc), which covers parity.

### Gaps
- No data on push-notification usage or newsletter sizes for any competitor.
- How much of Liveuamap's audience comes from its own X and Telegram accounts was not found.

## 3. What is their typical latency to breaking news and how do they achieve it?

### Takeaway
The fastest players work in minutes. They combine automated social-media crawling or wire monitoring with small human verification teams (Liveuamap's two-editor rule, DeepState's geolocation and military sources), and social accounts like BNO run 24/7 desks. AI dashboards that pull raw feeds (World Monitor, OSIRIS) are fast but uncurated. Watchboard's nightly AI update plus a 15-minute light scan is structurally hours slower on curated data.

### Cited Findings
- Liveuamap's algorithms filter and correlate geolocated social posts and score authors by history. Events that cross the threshold go to human review, and **at least two members must agree** before an event is published. Editors also use satellite imagery and official communications — [Wikipedia](https://en.wikipedia.org/wiki/Liveuamap)
- DeepState verifies submissions (often by geolocation) before changing the map. Most source material comes from the Ukrainian military. Staff go through security checks and polygraphs — [Kyiv Post](https://www.kyivpost.com/amp/post/57024). The article does not give a latency figure.
- BNO News is described as a compact, real-time operation focused on speed and verification, funded through licensing, subscriptions and reader support. This comes from a secondary directory page, so weight it lightly — [pampam.city directory](https://www.pampam.city/independent-media-map-europe-hnD5WEt60imvJn2oAjEb/xAY3sfmBKMQWYt48DFjI)
- World Monitor uses a 4-tier cache (5m/10m/30m/2h) over 30+ upstream APIs, so data is near real-time but raw — [repo doc](/home/user/watchboard/docs/competitive-analysis-worldmonitor.md)
- OSIRIS polls earthquakes every 15 min, news every 30 min, flights every 5 min, and maritime and cyber every 10 s. Its "machine assessment" is a constant string triggered by keyword score — [repo doc](/home/user/watchboard/docs/competitive-analysis-osiris.md)
- Polymarket-affiliated accounts favour speed over accuracy: "BREAKING" posts over outdated reports — [CJR Tow Center](https://www.cjr.org/tow_center/polymarket-affiliates-are-spreading-misinformation-on-x.php)

### Inferences
- Watchboard cannot win a speed race with human-staffed 24/7 desks or Telegram-native channels. Its defensible lane is the "second read": within hours, verified and tiered, with historical context. It should not try to be first.
- The light-scan → Telegram alert path is the only part of Watchboard close to competitive latency. It should be measured, for example as median minutes from a Tier-1/2 source publishing to the Watchboard alert.

### Gaps
- No published median latency numbers for any competitor. Saying "minutes" is an inference from method descriptions, not from measurements.
- No primary-source description of OSINTdefender's, Sentdefender's or BNO's workflows was found.

## 4. Business models: what is free vs paid?

### Takeaway
Almost everyone gives the core map or feed away free. Money comes from ads plus small ad-removal subscriptions (Liveuamap, FR24), donations and Telegram ads (DeepState), consumer premium tiers on analysis features (Ground News, FR24), B2B data or API licensing (FR24, World Monitor Pro and commercial licences, myACLED), and wire licensing (BNO).

### Cited Findings
- Liveuamap's iOS ad-removal subscription costs $1.99/month or $10.49/half-year in the US (£1.99/£9.49 in the UK). No public API pricing was found — [App Store](https://apps.apple.com/us/app/1003808504); [Adapty paywall library](https://adapty.io/paywall-library/liveuamap/)
- DeepState is mostly donation-funded, with Telegram ads and merchandise. Its founders call it a patriotic, not commercial, project — [Kyiv Post](https://www.kyivpost.com/amp/post/57024)
- Flightradar24 earns from ads (free tier), subscriptions (1M+ claimed) and B2B data. 2024 revenue was SEK 420M at a 52% margin — [FR24 premium](https://www.flightradar24.com/premium/); [Realtid](https://www.realtid.se/perfectweekend/hobbyprojekt-blev-en-extremt-lonsam-global-dataplattform/)
- Ground News is freemium and paywalls its factuality ratings. It pays Ad Fontes for ratings. AllSides says Ground News used its ratings without permission — [CJR](https://www.cjr.org/analysis/the-business-of-balance-ground.news.php)
- World Monitor's code is AGPL-3.0, with commercial licences for non-AGPL use. API keys come via worldmonitor.app/pro — [README](https://raw.githubusercontent.com/koala73/worldmonitor/main/README.md)
- ACLED data is free with registration. Bespoke monitors are sold through myACLED — [ACLED FAQ](https://acleddata.com/myacled-faqs)
- BNO News: licensing, subscriptions and reader support (secondary source) — [pampam.city](https://www.pampam.city/independent-media-map-europe-hnD5WEt60imvJn2oAjEb/xAY3sfmBKMQWYt48DFjI)

### Inferences
- Willingness to pay in this category is small per user (Liveuamap $1.99/month) and needs very large free audiences. At 0 users, monetization is premature. Watchboard's zero-infrastructure cost (GitHub Pages plus a Max-subscription OAuth) is the real advantage, because it can run free indefinitely.
- The higher-value paths are B2B: data/API licensing, embeds for newsrooms and NGOs, and bespoke trackers (the myACLED model). These need credibility signals such as citations and reuse, not traffic alone.

### Gaps
- No pricing found for World Monitor Pro, Liveuamap's API or business tier, or Ground News tiers (the pages were not fetched).
- No revenue data for Liveuamap, DeepState, BNO or ISW.

## 5. Gaps and positioning opportunities for a small AI-driven player

### Takeaway
Nobody found offers **one place with many topics, historical depth, and per-claim source-tier transparency**, nor a credible **Spanish-language/LatAm live-tracking** product. Incumbents are single-theatre (DeepState), map-first and context-light (Liveuamap), raw-feed globes (World Monitor and its clones), or bias-labelling aggregators without geography (Ground News). The trust gap is widening (Polymarket "news" accounts, keyword "AI" scores in OSIRIS), and that favours a transparent, tiered, auditable product.

### Cited Findings
- Ground News sells "every side" and bias labels, but CJR argues that adding labels to aggregated content does not improve news quality. Its labels come from third parties, which has caused disputes with AllSides and MBFC — [CJR](https://www.cjr.org/analysis/the-business-of-balance-ground.news.php)
- Prediction-market "news" accounts on X spread misleading BREAKING posts at scale — [CJR Tow Center](https://www.cjr.org/tow_center/polymarket-affiliates-are-spreading-misinformation-on-x.php)
- OSIRIS's "risk score" and "assessment" are not AI: the score is 1 plus 2 per keyword from a list of 24 terms, and the assessment is a fixed string. World Monitor has no source tiering and no timeline UI. Watchboard has tiers 1–4, 4-pole sourcing, timelines, claims matrices and RSS — [repo OSIRIS doc](/home/user/watchboard/docs/competitive-analysis-osiris.md); [repo WM doc](/home/user/watchboard/docs/competitive-analysis-worldmonitor.md)
- Similarweb's Oct 2026 look-alikes are all live war globes (warmonitor.app, war-monitor.com, iranmonitor.org) — [Similarweb](https://www.similarweb.com/website/world-monitor.app/competitors/)
- Spanish-language geopolitics demand exists through explainer media, not live trackers: El Orden Mundial calls itself the reference for international affairs across web, social, podcast and newsletters — [EOM advertising page](https://elordenmundial.com/publicidad/); Descifrando la Guerra (founded 2017) covers international politics including under-covered countries — [Planeta de Libros](https://www.planetadelibros.com/autor/descifrando-la-guerra/000059323)
- LatAm security mapping is mostly static or periodic: InSight Crime's FTO map, START/UMD's cartel-zones infographic, Ioan Grillo's 2024 cartel-territory map. No live, multi-topic Spanish dashboard appeared in search — [InSight Crime](https://insightcrime.org/news/us-foreign-terrorist-designations-in-latin-america-an-interactive-map/); [START](https://www.start.umd.edu/tracking-cartels); [Ground News on Grillo map](https://ground.news/article/mexican-cartel-territory-2024-milhaud-maps)
- World Monitor's UI is multilingual (no count stated). Earlier analysis reported 21 languages versus Watchboard's en/es (complete) and fr/pt (partial) — [README](https://raw.githubusercontent.com/koala73/worldmonitor/main/README.md); [repo WM doc](/home/user/watchboard/docs/competitive-analysis-worldmonitor.md)

### Inferences
- **Positioning:** "the context layer behind the breaking alert." When a DeepState or OSINTdefender post goes viral, Watchboard is where people check what led up to it, who claims what, and how reliable each source is. That means linking into existing high-velocity channels rather than competing with them.
- **Spanish/LatAm wedge:** strong Spanish explainer brands exist (EOM, Descifrando la Guerra), but nobody runs live, sourced, Spanish-first trackers on Mexico security, Mexican presidencies, Venezuela, Haiti and Sahel-in-Spanish. Watchboard already has Mexico and CDMX trackers and complete Spanish. A Spanish Telegram/X channel plus partnerships or embeds with those explainer outlets is the least-contested way in. This is an inference; demand was not measured.
- **Source-tier transparency as the brand:** the market is moving toward distrust (Polymarket accounts, the Ground News rating disputes). A public, auditable tier on every data point, provenance badges and an open audit page (`/breaking-news-audit`) is a differentiator nobody else ships.
- **Historical depth and multi-topic breadth** (country histories, science arcs, cultural arcs) put Watchboard partly outside the war-map category. It competes more for "explainer" attention, with Wikipedia and EOM, than for speed. Evergreen pages mean SEO is a real channel; incumbents get only ~20–26% of traffic from Google.
- **Avoid:** building another raw live-feed globe, where the space is saturated with clones, or chasing minute-level latency.

### Gaps
- No quantitative evidence of demand for Spanish-language live geopolitical dashboards (search volumes, audience sizes of EOM or Descifrando la Guerra). Audience figures were behind paywalls (Rephonic).
- Did not verify whether Liveuamap runs active LatAm or Mexico regional maps in 2026. The search returned no result for its LatAm subdomains.
- No user research on why people choose one tracker over another. The drivers above come from traffic-source mix and growth histories, not from surveys.
