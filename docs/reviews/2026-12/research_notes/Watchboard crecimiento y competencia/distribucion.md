# Distribution playbook: how indie OSINT / news / data-dashboard / map projects got their first 1,000 users

Research date: 2026-12-07. Researcher budget was about 20 tool calls. Several primary sources (Arabian Business, Silicon Canals) refused automated fetches (HTTP 405/403), so some World Monitor figures come from search snippets and secondary write-ups, and are marked as such. Facts about Watchboard itself come from files in this repository (paths given in place of URLs).

## 1. Case studies: what a launch produced and what kept the audience

### Takeaway
Every breakout in this category came from **an external news shock meeting a tool that was already live and that people could link to**: Flightradar24 with the 2010 Iceland ash cloud, Liveuamap with Crimea in 2014, OWID with COVID in 2020, World Monitor and War.direct with the Iran war in early 2026. Show HN or Product Hunt alone produced a one-day spike (War Atlas: front page and 186 points) or nothing (defogwar: 2 points; World Monitor on Product Hunt: 7 followers). Retention came from being the habitual place to check during an ongoing crisis, which is why Liveuamap reports that 70% of its visitors are returning ones.

### Cited Findings
**World Monitor (koala73/worldmonitor, Elie Habib, CEO of Anghami). The closest comparable.**
- Built in January 2026 by "vibe-coding" over one weekend. Habib: "I built World Monitor on a Sunday because I needed it for myself." — [Kuwait Times/AFP, 14 Mar 2026](https://kuwaittimes.com/article/41060/lifestyle/the-rise-of-ai-war-dashboards/); [Entrepreneur ME](https://mena.entrepreneur.com/business-news/how-elie-habib-built-world-monitor-to-track-global-events-in-real-time)
- 4.4 million visits between January and mid-March 2026 (Habib to AFP). It has no ads because he "does not want to profit from the conflict." Interest surged once the Middle East conflict erupted. — [Kuwait Times/AFP](https://kuwaittimes.com/article/41060/lifestyle/the-rise-of-ai-war-dashboards/)
- Other outlets give other numbers: about 3 million users by early March ([Arabian Business, via search snippet](https://www.arabianbusiness.com/business/technology/exclusive-anghami-co-founders-ai-tool-tracking-global-crises-draws-millions-of-users)), more than 2 million unique users ([Sunday Guardian](https://sundayguardianlive.com/trending/what-is-world-monitor-how-the-anghami-ceos-side-project-became-a-leading-geopolitics-global-affairs-research-platform-all-you-need-to-know-174034/); [Silicon Canals](https://siliconcanals.com/sc-n-anghami-ceos-side-project-world-monitor-now-has-2-million-users-tracking-conflicts-in-real-time/)), and a single-day peak of 216,000 visitors during escalations (search snippet). Visits and unique users are different metrics, so these figures do not contradict each other outright, but none of them is audited.
- The GitHub repo shows about 83.8k stars and 12.5k forks (undated snapshot) — [GitHub activity](https://github.com/koala73/worldmonitor/activity). This repo's own competitive analysis recorded 45,787 stars earlier in 2026 (`docs/competitive-analysis-worldmonitor.md`), so stars kept compounding after the spike.
- Its Product Hunt listing showed only 7 followers. Product Hunt was not the growth channel. — [Product Hunt](https://www.producthunt.com/posts/world-monitor)
- Distribution assets visible in coverage: a well-known founder (a music-streaming CEO), mainstream press (AFP, Interesting Engineering on X, Arabian Business), and open source with contributors adding features. — [Interesting Engineering on X](https://x.com/IntEngineering/status/2032275510818988522); [Kuwait Times/AFP](https://kuwaittimes.com/article/41060/lifestyle/the-rise-of-ai-war-dashboards/)
- In the same wave, "Monitor the Situation" (co-created by an a16z staffer) had more than 3,200 concurrent viewers on a single Friday in March 2026. Memes mocking "dashboard watchers" also circulated, which signals a crowded genre. — [Kuwait Times/AFP](https://kuwaittimes.com/article/41060/lifestyle/the-rise-of-ai-war-dashboards/)
- An expert caution that attaches to the whole genre: "They are not mere eye-candy... but they are not truth engines either"; "The hallucination risk is real" (Wei Sun, Counterpoint). — [Kuwait Times/AFP](https://kuwaittimes.com/article/41060/lifestyle/the-rise-of-ai-war-dashboards/)

**War.direct (Iran war, 2026).**
- Built "in a few hours" after the US-Israel strikes on Iran on 28 Feb 2026 so the founder could follow his daughter's Gulf travel. He reports **200,000+ visitors in 48 hours, purely by word of mouth**: friends and family asked for the link and passed it on, with no ads or press. He then moved it to its own domain as a free, non-commercial service. The figure is self-reported, and the Product Hunt post itself drew no replies. — [Product Hunt / War.direct](https://www.producthunt.com/p/war-direct/war-direct-real-time-conflict-intelligence-dashboard-for-the-iran-war)

**Show HN results for comparable launches (2026).**
- *War Atlas* ("interactive cartography of every named war"): **186 points and 26 comments**. The author said the front page exhausted their Vercel hobby plan. Feedback covered contrast, Firefox crashes, disputed casualty figures, missing wars, and suspicion that the UI "looks like default LLM output," which made one commenter question its reliability. — [HN mirror, item 48863080](https://hn.nuxt.dev/item/48863080)
- *defogwar.com* ("Show HN: interactive globe for verified combat events"): **2 points and 7 comments**. The criticism was "a lot of events missing" (Ukraine was left out "for quality reasons"), and the co-author admitted the AI merged related incidents. — [HN mirror, item 47337327](https://hn.jakechampion.name/item/47337327)

**Liveuamap (2014–).**
- Launched 18 Feb 2014 to track Russian activity in Ukraine, so it went live days before Crimea. The founders had been experimenting with algorithms that filter and correlate social-media reports. — [Wikipedia](https://en.wikipedia.org/wiki/Liveuamap)
- Reported **25,000 unique visitors a day "without the implementation of any marketing methods," 70% of them returning**. The core audience is in Western countries; Ukrainians are about 10%. The article is undated, so the figures may not be from 2014. — [UADN](https://uadn.net/?p=31991)
- Method: it requires at least two independent sources per event, which is credibility as a product feature. — [Nonprofit Quarterly](https://nonprofitquarterly.org/citizen-journalists-collaboratively-map-conflict-in-ukraine/)

**Flightradar24 (2006–).**
- Started as a hobby project by two Swedish aviation enthusiasts with a small receiver network, and opened to worldwide data contributions in 2009. Before its breakout it had up to 40,000 daily visitors by early 2010. — [Irish Examiner](https://www.irishexaminer.com/news/spotlight/arid-41805173.html?type=app)
- The turning point was the 2010 Eyjafjallajökull eruption, when international media used the site to show the grounded airspace. — [Flightradar24 blog](https://www.flightradar24.com/blog/flight-tracking-news/special-event/marking-10-years-since-eyjafjallajokull/); [Euronews, 17 Mar 2026](https://www.euronews.com/2026/03/17/how-flightradar24-became-aviations-most-watched-screen-as-flights-are-disrupted)
- It repeated the pattern in 2026, becoming "aviation's most watched screen" as flights were disrupted. — [Euronews](https://www.euronews.com/2026/03/17/how-flightradar24-became-aviations-most-watched-screen-as-flights-are-disrupted)

**Our World in Data (2011/2014–).**
- Max Roser: the site was password-protected for months and shared only with a few friends, and it had "just 202 visitors… in the first year". After the public launch in May 2014 it averaged about 20,000 visitors a month in the first six months. — [OWID history](https://ourworldindata.org/history-of-our-world-in-data)
- The COVID pages launched in early March 2020. The team grew from 6 to 20 people by late 2021, and the site had **89 million unique visitors in 2021**. — [OWID COVID history](https://ourworldindata.org/owid-covid-history); [Wikipedia](https://en.wikipedia.org/wiki/Our_World_in_Data)
- More than 3,000 individual donors supported it in 2020 and more than 4,000 by 2023. — [Wikipedia](https://en.wikipedia.org/wiki/Our_World_in_Data)

### Inferences
- The repeating pattern is **already be live, and be the link people share, when the event breaks**. Every breakout above was in place before its spike (Liveuamap, Flightradar24, OWID) or was built within hours of the event and shared person to person (War.direct, World Monitor). A scheduled "launch day" with no news hook does far less.
- Watchboard has already run through one such window (Iran war, Feb–Mar 2026) without breaking out, while World Monitor and War.direct each pulled six- or seven-figure audiences. The difference was not features. It was a founder network, word of mouth and press pickup, plus a single focused "what's happening now" surface rather than 125 trackers.
- An HN front page buys hundreds of points and a one-off traffic spike (War Atlas). A weak Show HN buys nothing (defogwar). HN commenters attack completeness and accuracy first, and specifically flag AI-looking UIs and AI-merged events. For an AI-updated product, both are predictable failure points to fix before posting.
- Retention in this category is habit during an ongoing crisis (Liveuamap's 70% returning visitors), not a feature set.

### Gaps
- I found no first-party World Monitor founder post giving the initial channel (an X post, LinkedIn, HN?) or day-1 numbers. The primary sources returned 403/405.
- ADS-B Exchange, Windy and "is it down" dashboards: no early-growth numbers were collected within the budget.
- No Show HN thread with published visitor analytics was found for a war or news dashboard. Only point counts are available.
- Liveuamap's 25k/day figure is undated.

## 2. Which channels convert for news/OSINT tools

### Takeaway
The channels with evidence behind them are, in rough order: **press and journalist pickup during a news spike**, **personal and founder networks plus word of mouth**, **open-source / GitHub virality** (once there is momentum), and **Show HN** (high variance). Curated awesome-lists and Product Hunt delivered little or nothing for comparable projects, and Watchboard's own awesome-osint PR was closed without merging. r/OSINT has explicit rules that an AI-written or marketing-style post will break.

### Cited Findings
- Press as the amplifier: Flightradar24's breakout was media using it on air in 2010 ([Flightradar24 blog](https://www.flightradar24.com/blog/flight-tracking-news/special-event/marking-10-years-since-eyjafjallajokull/)); World Monitor's millions coincided with AFP, Interesting Engineering and Arabian Business coverage ([Kuwait Times/AFP](https://kuwaittimes.com/article/41060/lifestyle/the-rise-of-ai-war-dashboards/); [Interesting Engineering](https://x.com/IntEngineering/status/2032275510818988522)).
- Word of mouth: War.direct's 200k+ visitors in 48 hours came only from friends and family sharing the link. — [Product Hunt](https://www.producthunt.com/p/war-direct/war-direct-real-time-conflict-intelligence-dashboard-for-the-iran-war)
- Product Hunt is weak in this genre: World Monitor's listing had 7 followers, and the War.direct post had no replies. — [Product Hunt WM](https://www.producthunt.com/posts/world-monitor); [Product Hunt War.direct](https://www.producthunt.com/p/war-direct/war-direct-real-time-conflict-intelligence-dashboard-for-the-iran-war)
- Show HN ranges from 186 points (War Atlas) to 2 points (defogwar). — [HN 48863080](https://hn.nuxt.dev/item/48863080); [HN 47337327](https://hn.jakechampion.name/item/47337327)
- **r/OSINT tool-post rules (tightened April 2025)**, prompted by "an influx of AI-generated code, unreliable APIs, data breach junk": the code must be public on GitHub; the APIs used must be disclosed, with an explanation of how the tool differs from existing services; owners may not promote paid tools; posts must be written by a human, and the rules say to "steer clear of AI-generated content"; "obvious marketing" posts are removed. — [r/OSINT mod post via mirror](https://redlib.hbubli.cc/r/OSINT/comments/1jw2m5l/posting_about_new_toolsapps)
- **Watchboard's own list submissions (planned versus done):** PRs went to awesome-osint (#855), awesome-astro (#85) and OSINT-Framework (#665), plus an Astro showcase comment. The Bellingcat toolkit does not accept submissions (`docs/osint-list-submissions.md`). **awesome-osint #855 was opened 30 Mar 2026 and closed unmerged on 31 Mar 2026, with no comments.** — [GitHub PR #855](https://github.com/jivoi/awesome-osint/pull/855). The repo's own analysis already concluded it should resubmit only "once the project has 30-50+ stars and external validation" (`docs/competitive-analysis-worldmonitor.md`). I did not verify the status of the awesome-astro and OSINT-Framework PRs (GitHub API access was blocked in this session).
- **Watchboard's planned launch posts** (`docs/launch-posts.md`; `docs/superpowers/plans/2026-03-28-promotion-strategy.md`): a Show HN ("48 AI-powered intelligence dashboards…"), an X thread, a LinkedIn post, and six-plus subreddit posts. The draft copy leads with "AI-powered" and with "create one in 25 min" (a builder pitch) rather than a reader benefit. I found no evidence in the repo that the HN or Reddit posts went out, but the repo would not necessarily record that.
- **Watchboard's X/social output so far:** `public/_social/history.json` lists **156 posted tweets** (61 in Apr 2026, 3 in Sep, 44 in Oct, 46 in Nov, 2 in Dec), with **0 total `utmClicks`** across all of them. That is either zero click-throughs or click tracking that was never wired up. Either way, nothing shows the channel producing visitors. The account was suspended once (April 2026) for "inauthentic behavior" (`docs/runbooks/secrets-and-variables.md`; CLAUDE.md).
- GitHub: 23 stars, 6 forks, repo created 2026-03-04 (GitHub API, queried 2026-12-07).

### Inferences
- Lists such as awesome-osint gate on social proof, so they **follow** traction rather than create it. Do not spend effort there before roughly 50+ stars or some press.
- A Reddit post has to be human-written, link the GitHub repo, name its data sources and APIs, and explain how Watchboard differs from Liveuamap and World Monitor. The current drafts in `launch-posts.md` (emoji, "magic", "AI-powered" in the headline) are the style the r/OSINT mods say they remove.
- Journalist and press outreach is the channel with the best evidence for this category. It works when the pitch is a specific, timely asset ("the only bilingual timeline of X with sources tiered 1–4"), not "a platform with 125 dashboards".
- SEO for "<conflict> timeline / map" queries: no direct evidence was collected. Static Astro pages with dated, sourced timelines are structurally suited to it. The risk is Google's scaled-content policy (section 4).

### Gaps
- No data was found on conversion from Telegram channels, Bluesky OSINT circles, Substack newsletters, GIJN, or Wikipedia external links for comparable tools. Wikipedia external links are generally rel=nofollow and editors remove self-added links (general knowledge, not verified here).
- No r/geopolitics or r/dataisbeautiful self-promotion rule text was retrieved.

## 3. Retention: what brings people back daily

### Takeaway
The evidence points to **habit tied to an ongoing story** (Liveuamap: 70% returning, with no marketing) and **trust or source discipline** (Liveuamap's two-source rule), more than to retention features. I found no specific evidence on email, push or personalization for comparable indie tools.

### Cited Findings
- Liveuamap: 70% of 25k daily uniques are returning visitors, it did no marketing, and it requires two independent sources per event. — [UADN](https://uadn.net/?p=31991); [Nonprofit Quarterly](https://nonprofitquarterly.org/citizen-journalists-collaboratively-map-conflict-in-ukraine/)
- World Monitor's traffic peaks (216k in one day, per a search snippet) track escalations, so demand is event-driven. — [Sunday Guardian](https://sundayguardianlive.com/trending/what-is-world-monitor-how-the-anghami-ceos-side-project-became-a-leading-geopolitics-global-affairs-research-platform-all-you-need-to-know-174034/)
- OWID turned its COVID spike into durable support: more than 3,000 donors in 2020 and more than 4,000 by 2023. — [Wikipedia](https://en.wikipedia.org/wiki/Our_World_in_Data)

### Inferences
- For Watchboard, that suggests a push or alert channel tied to **specific trackers a reader follows** (per-tracker Telegram or email "something changed" alerts). The pieces already exist (light scan, alerts.json, per-tracker RSS), but nothing in the evidence above proves which one retains best.
- Retention after a spike depends on credibility. The genre's main criticism is reliability, so visible sourcing (tiers, "AI · Claude" provenance badges) is a retention feature, not decoration.

### Gaps
- No public open-rate or retention data was found for news-alert bots or digest emails from indie tools.

## 4. Failure modes for AI-generated news sites

### Takeaway
The documented failure modes are: (a) **search penalties for scaled AI content**, (b) **platform suspensions for automated posting** (Watchboard has already had one on X), (c) **trust attacks** on AI-looking UIs and AI-merged or missing events in HN and Reddit threads, and (d) **community bans on AI-written promo posts** (r/OSINT).

### Cited Findings
- Google's March 2024 "scaled content abuse" policy covers many pages generated mainly to manipulate rankings, "no matter whether content is produced through automation, human efforts, or some combination." — [Google Search Central, Mar 2024](https://developers.google.com/search/blog/2024/03/core-update-spam-policies)
- Case study: a manual action for "Scaled content abuse" removed a whole directory of AI-generated local news articles (National Today) from the index, and the lost visibility carried over to ChatGPT search. This is a single agency anecdote. — [GSQI](https://www.gsqi.com/marketing-blog/when-mt-ai-crumbles-chatgpt-follows/)
- A vendor (Originality.ai, which has a commercial interest) reported 1,446 manual actions out of 79k sites checked in March 2024. Its methodology is unaudited. — [Originality.ai](https://originality.ai/can-google-detect-penalize-ai-content)
- A September 2026 spam update reportedly included scaled content abuse. I did not verify this against Google's own documentation. — [ppc.land](https://ppc.land/scaled-content-abuse/)
- X enforcement: suspensions of roughly 200,000 accounts in a Chinese bot farm (2026) and of 968 RT-linked accounts (2024). Individual users report permanent suspensions for "bot-like" behavior with appeals that receive only automated replies. — [TechRadar](https://techradar.com/pro/security/x-says-it-found-and-took-down-a-chinese-bot-farm-posting-anti-ai-data-center-content-to-thousands-of-followers); [SecurityWeek](https://www.securityweek.com/us-disrupts-ai-powered-russian-bot-farm-on-x/); [Consortium News](https://consortiumnews.com/2025/04/06/x-made-me-dark/)
- Watchboard specifically: its X account was suspended in April 2026 for "inauthentic behavior". Since then the `hot_take` and `meme` types and the fr/pt translations have been dropped, and only human-approved posts go out (CLAUDE.md; `docs/runbooks/secrets-and-variables.md`).
- HN trust attacks: War Atlas was criticized for a UI that "looks like default LLM output"; defogwar's AI merged related events and missed Ukraine. — [HN 48863080](https://hn.nuxt.dev/item/48863080); [HN 47337327](https://hn.jakechampion.name/item/47337327)
- Expert framing in mainstream press: AI war dashboards are "not truth engines," and "the hallucination risk is real." — [Kuwait Times/AFP](https://kuwaittimes.com/article/41060/lifestyle/the-rise-of-ai-war-dashboards/)

### Inferences
- With 125 trackers updated nightly by AI, Watchboard matches the *shape* Google's policy describes (many auto-generated pages). Its mitigations are original structure (timelines, tiers, maps), sourcing, and human editorial value. Thin trackers with few events are a liability for search and should probably be `noindex`ed or held as drafts until seeded.
- On X, the automated-poster risk has been realized once already. Posting volume brings no measured benefit (0 UTM clicks across 156 posts), so the case for spending effort or risk there is weak.

### Gaps
- No case was found of X suspending a news-aggregator bot specifically, beyond Watchboard's own.
- No data on Bluesky's tolerance for automated news accounts.

## 5. The Spanish-language / LatAm angle

### Takeaway
Mexico is a large, heavily social, low-trust news market, and its press-safety situation is severe. That points to demand for sourced, neutral, bilingual trackers of Mexican politics and security, but I found **no direct evidence of an underserved audience or of which channel reaches it**.

### Cited Findings
- Mexico (Reuters DNR 2025): 129M people, 81% internet penetration, and **63% use social media for news weekly**. Traditional media remain influential and politically aligned YouTubers are prominent. — [Reuters Institute DNR 2025 (via search summary)](https://reutersinstitute.politics.ox.ac.uk/digital-news-report/2025/mexico)
- **Trust in news is 36%**, 14% pay for online news, 40% share news via social, messaging or email, and TikTok is the fastest-growing news platform (+6pp). — [Reuters Institute DNR 2025 Mexico](https://reutersinstitute.politics.ox.ac.uk/digital-news-report/2025/mexico)
- Worldwide, WhatsApp and Instagram are each used for news by about 19% of respondents. — [DNR 2025 executive summary](https://reutersinstitute.politics.ox.ac.uk/digital-news-report/2025/dnr-executive-summary)
- Nine journalists were killed in Mexico in 2025, the second-highest total in the world, and 28 remain missing. — [Reuters Institute DNR 2026 Mexico](https://reutersinstitute.politics.ox.ac.uk/digital-news-report/2026/mexico)

### Inferences
- Low trust (36%) plus high social sharing (40%) makes a market where a transparently sourced tracker can be distinctive. The channels with evidence of scale in Mexico are WhatsApp, YouTube and TikTok, not X or Bluesky. Watchboard currently distributes on Telegram, Bluesky and X, which is a mismatch for this audience.
- Given the danger to Mexican journalists, a neutral aggregator citing tiered sources could be a useful resource for local reporters and fact-checkers (possible partners: Animal Político, Verificado, data teams at local outlets). This is a hypothesis only.

### Gaps
- No platform-level percentages for Mexico (WhatsApp, Facebook, YouTube, Telegram) were retrieved; the DNR Mexico page shown did not list them.
- No Spanish-language indie data or OSINT dashboard launch case with numbers was found. The existing Mexican security trackers (Causa en Común, TResearch homicide counts, SESNSP open data) were not examined.
- No evidence was found on whether Spanish versions of trackers get search traffic for queries like "cronología / mapa en vivo".
