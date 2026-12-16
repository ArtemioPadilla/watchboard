# Short-form vertical NEWS video in 2025–2026: what works, platform facts for automated posting, and growth for a tiny automated publisher

Scope note: researched 2026-12-15. Every figure is dated where the source dates it; evidence older than 2025 is flagged "(older)". Many "best practice" numbers on the web come from vendors or ad guides, which is flagged where it applies. Pipeline facts about the current Watchboard video (23.06 s render, 18.05 s hook cut, 3 s intro lead-in, captions top-centre 300 px down at 68 px, narration budget 14 chars/s × 0.9) come from the repository's CLAUDE.md, not from outside sources.

## 1. Viewer behaviour: hook, retention, length, sound-off, captions, text density, looping, CTAs, covers

### Takeaway
News video demand is growing, and most of the growth is on social and video platforms. On TikTok and Instagram, news is watched mostly *incidentally* and in clips under 2 minutes, so the first ~3 seconds decide distribution. Instagram now exposes a "skip rate" for exactly that window, and YouTube counts "engaged views" only past the first seconds. Front-load the single most important fact; don't open on a branded intro. Captions are expected, but the often-quoted "85% watch muted" figures date from 2016–2019 and come from vendors or Facebook.

### Cited Findings
**Demand and audience (Reuters Institute, Pew)**
- DNR 2025 (June 2025, 48 markets): weekly social-video news use rose from 52% (2020) to 65% (2025); weekly any-video news use from 67% to 75%. In the US, weekly news-video use was 72%, and 61% of it happened on third-party platforms versus 29% on news sites or apps — [Reuters Institute DNR 2025 executive summary](https://reutersinstitute.politics.ox.ac.uk/digital-news-report/2025/dnr-executive-summary)
- DNR 2025: across markets 55% prefer to read news, 31% to watch and 15% to listen. Younger groups, especially 18–24s, are much more likely to prefer watching or listening. Text "offers speed and control", which is why it still dominates — [DNR 2025 executive summary](https://reutersinstitute.politics.ox.ac.uk/digital-news-report/2025/dnr-executive-summary)
- DNR 2025 weekly news use by platform: YouTube 30%, Instagram 19%, TikTok 16% (17% in the body text; US 12%, Thailand 49%). Creators and personalities matter on every network except Facebook. HugoDécrypte reaches 22% of under-35s in France — [DNR 2025 executive summary](https://reutersinstitute.politics.ox.ac.uk/digital-news-report/2025/dnr-executive-summary)
- DNR 2026 video chapter (16 June 2026): among TikTok news-video watchers, 55% watch videos under 2 minutes, 43% 2–5 minutes and 18% 6–20 minutes. On YouTube, 35% watch 6–20 minutes and 23% over 20 minutes — [Reuters Institute DNR 2026, "Broadcast, streaming and platforms"](https://reutersinstitute.politics.ox.ac.uk/digital-news-report/2026/broadcast-streaming-platforms-changing-landscape-news-video)
- DNR 2026: 54% of TikTok news users and 55% of Instagram news users mostly come across news *incidentally*, while there for other reasons. On YouTube, 55% seek news *intentionally* — [DNR 2026 video chapter](https://reutersinstitute.politics.ox.ac.uk/digital-news-report/2026/broadcast-streaming-platforms-changing-landscape-news-video)
- DNR 2026: from 2023 to 2026, news-video use grew +7 pp on TikTok, +5 pp on Instagram, +3 pp on Facebook and +2 pp on YouTube, and fell −5 pp on publisher websites. Instagram reaches 36% of 18–24s for weekly news video, and TikTok "almost four in ten" — [DNR 2026 video chapter](https://reutersinstitute.politics.ox.ac.uk/digital-news-report/2026/broadcast-streaming-platforms-changing-landscape-news-video)
- Reuters Institute (March 2026) on young audiences: recommends meeting young people on social platforms, in short-form video and through personality-led formats. It also warns that the idea that young people consume *only* short-form is overstated (seen in search summary only, not read in full) — [Understanding young news audiences](https://reutersinstitute.politics.ox.ac.uk/understanding-young-news-audiences-time-rapid-change)
- Pew (25 Sep 2025): 20% of US adults regularly get news on TikTok (3% in 2020), and 43% of adults under 30 do — [Pew 2025](https://www.pewresearch.org/short-reads/2025/09/25/1-in-5-americans-now-regularly-get-news-on-tiktok-up-sharply-from-2020/). Pew's update of 19 Oct 2026 (August 2026 survey) finds the overall share unchanged, and 39% among 18–29s — [Pew 2026](https://www.pewresearch.org/short-reads/2026/10/19/1-in-5-americans-regularly-get-news-on-tiktok/)

**Hook / first seconds**
- TikTok's own ad research: "over 63% of all videos with the highest click-through rate highlight their key message or product within the first 3 seconds." This is ad data and correlational — [TikTok Auction Ads Creative Tips (PDF)](https://ads.tiktok.com/business/library/Auction_Ads_Creative_Tips.pdf). TikTok's Creative Codes (May 2023, older) say to "land the content value proposition early and in the first six seconds" — [TikTok Creative Codes](https://ads.tiktok.com/business/library/TikTok_CreativeCodes_May2023.pdf)
- Instagram's API metric `reels_skip_rate` = views that skipped the reel during the first 3 seconds ÷ initial views. Meta's December 2025 update presents it as a gauge of "how engaging a Reel's opening is" — [Instagram Media Insights reference](https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights/); [Meta developer blog, 3 Dec 2025](https://developers.facebook.com/blog/post/2025/12/03/instragram-api-updates/)
- YouTube: `engagedViews` = views "past the initial seconds". For Shorts, average view duration is computed from engaged views and their watch time — [YouTube Analytics metrics](https://developers.google.com/youtube/analytics/metrics); [YouTube Help: engagement](https://support.google.com/youtube/answer/9313698?hl=en)
- Newsroom practice (RJI, 11 journalists at 10 newsrooms, report dated June 2025, published March 2026): "To capture attention within the crucial first three seconds, news organizations can front-load key information like surprising statistics, captivating questions, or intriguing ambient sound." The interviewees also describe the algorithm as prioritising "videos under 60 seconds with compelling opening hooks" (practitioner belief, not platform data) — [RJI, Kaia Tran, "The New Tactics of TikTok Journalism"](https://rjionline.org/wp-content/uploads/sites/2/2026/03/How-TikTok-is-Redefining-News-Kaia-Tran-March-2026-RJI.pdf)
- INMA (2025): "lead with a hook. Capture viewers in the first one to three seconds" — [INMA](https://www.inma.org/blogs/big-data-for-news-publishers/post.cfm/nail-key-features-of-tiktok-facebook-to-go-viral-in-2025)
- Structure: RJI describes "loop-and-flashback narratives that begin with dynamic moments before providing context" as a successful TikTok news structure — [RJI report](https://rjionline.org/wp-content/uploads/sites/2/2026/03/How-TikTok-is-Redefining-News-Kaia-Tran-March-2026-RJI.pdf)

**Length**
- YouTube Shorts accept uploads of up to 3 minutes since 15 Oct 2024. Any upload of 3 minutes or less with a square or taller aspect ratio is treated as a Short — [PetaPixel, 4 Oct 2024](https://petapixel.com/2024/10/04/youtube-shorts-expands-video-length-to-three-minutes/)
- Tubular Labs data on Asia-Pacific news YouTube channels (Nov 2025–Feb 2026), via a trade site: engagement clusters at very short clips (0–30 s) and at long explainers (15–20 min). The 2–5 minute videos that dominate uploads perform weakly per video. This is one region and one platform — [PPC Land](https://ppc.land/news-publishers-are-posting-at-the-wrong-time-and-the-data-proves-it/)
- Nieman Lab (June 2026) on DNR 2026: demand for news video is growing and "it's not all short-form" (search snippet) — [Nieman Lab](https://niemanlab.org/2026/06/the-demand-for-news-video-is-growing-and-thats-a-good-thing-for-publishers)

**Sound-off and captions (mostly older, vendor-reported)**
- "85% of all videos on Facebook are watched with the sound off" (Facebook/Digiday era, 2016 — older). Verizon Media/Publicis (2019, older): 92% of mobile viewers watch with sound off, about 83% across devices — [3Play Media summary](https://www.3playmedia.com/blog/verizon-media-and-publicis-media-find-viewers-want-captions/)
- Facebook's internal study said captions raised video-ad view time by about 12% on average (older, ad context) — [3Play Media](https://www.3playmedia.com/blog/captions-increase-viewership-for-facebook-video-ads/). Independent tests show smaller effects. An Instapage A/B test found 5% higher average view time and 3% more viewers with captions — [Instapage](https://instapage.com/blog/closed-captioning-mute-videos). A DDN test on YouTube found +7.32% views on captioned videos (per [Kapwing statistics roundup](https://kapwing.com/resources/subtitle-statistics))
- RJI: newsrooms report "automatic caption inconsistencies" in TikTok's in-app tools. They also replace sensitive words in captions with asterisks or "algospeak" (e.g. "unalive") to avoid moderation down-ranking — [RJI report](https://rjionline.org/wp-content/uploads/sites/2/2026/03/How-TikTok-is-Redefining-News-Kaia-Tran-March-2026-RJI.pdf)

**Looping, polish, CTAs**
- YouTube's `audienceWatchRatio` can exceed 1 on Shorts because of rewinds and looping (third-party API docs) — [Zernio retention API doc](https://docs.zernio.com/analytics/get-youtube-video-retention)
- RJI: CNN's Jacque Smith says "the bells and whistles and all the shiny things distract from the content, sometimes more than it helps." TikTok tends to promote content made in-app, and "authentic, raw moments often outperform polished content." Most newsrooms use a hybrid: professional editing that mimics TikTok's aesthetic — [RJI report](https://rjionline.org/wp-content/uploads/sites/2/2026/03/How-TikTok-is-Redefining-News-Kaia-Tran-March-2026-RJI.pdf)
- RJI: TikTok is a brand-awareness tool, not a traffic driver. "You can't add a link on videos and in captions" (Dallas Morning News), and users "strongly prefer to remain within the app's ecosystem" (Milwaukee Journal Sentinel) — [RJI report](https://rjionline.org/wp-content/uploads/sites/2/2026/03/How-TikTok-is-Redefining-News-Kaia-Tran-March-2026-RJI.pdf)

**Cover frames**
- The TikTok Direct Post API takes `video_cover_timestamp_ms` to set the cover frame; if it is omitted, the first frame is used — [TikTok Direct Post reference](https://developers.tiktok.com/doc/content-posting-api-reference-direct-post)
- YouTube's thumbnail "Test & Compare" (now "A/B test titles & thumbnails", up to 3 variants) is not available for Shorts — [YouTube Help 13861714](https://support.google.com/youtube/answer/13861714); [YouTube Help 16391400](https://support.google.com/youtube/answer/16391400)

### Inferences
- The current brief spends its first 3 s on an intro (narration deliberately delayed by `INTRO_FRAMES`). That is exactly the window Instagram's skip rate and TikTok's hook data measure. A redesign should open with the lead story's key fact or number, shown as text and spoken, in frame 0, and move branding to a persistent corner mark or the last second.
- Incidental TikTok and Instagram viewing means the viewer did not choose "news". The first frame must say *what happened* and *why it matters* without assuming they know the tracker. The tracker name or brand is secondary.
- Clips under 30 s (current: 23 s / 18 s) sit in the short cluster that performs best per video in the one dataset found. There is no evidence to make the brief longer. If anything, single-story clips of 10–25 s suit the incidental feeds.
- Captions should stay burned in for sound-off viewing, but the 85–92% muted figures are old and come from Facebook. TikTok is a sound-on culture. Treat captions as an accessibility and comprehension baseline rather than a proven reach multiplier.
- Make the last frame able to loop back into the first (no hard "subscribe" outro), because loops count as views and raise `audienceWatchRatio` on Shorts.

### Gaps
- I found no 2025–2026 platform-published retention benchmark for news Shorts or Reels (e.g. "average % viewed for news"). Retention-curve shapes for news specifically are unpublished.
- I found no rigorous study of optimal cut frequency or on-screen text density for news shorts. The advice is anecdotal.
- I found no current (2025–2026) independent measurement of sound-off share on TikTok, Reels or Shorts.
- I found no evidence on end cards or CTAs in news shorts.

## 2. Examples: how news organisations structure shorts, and how AI-made news video is received

### Takeaway
Successful newsroom shorts are mostly single-story, presenter- or personality-led explainers with templated branding. Roundups exist mainly as personality-led daily shows (HugoDécrypte, Local News International) or in-app watch tabs. Audiences remain sceptical of mostly AI-made news and want disclosure. I found no public evidence of a graphics-only automated news-shorts channel growing on these platforms.

### Cited Findings
**Format taxonomy (RJI, 10 US newsrooms)**
- Three formats on TikTok:
  - "Creator-first": memes and challenges, text over visuals, hashtags.
  - "Newsroom-led": repurposed TV. CNN converts 70% of its TikTok content from TV packages.
  - "News-explainer": Milwaukee Journal Sentinel, Denver Post, USA Today.
  - Hosts range from reporters to outside influencers. The LA Times used puppets, and The Marshall Project used multiple personas.
  - [RJI report](https://rjionline.org/wp-content/uploads/sites/2/2026/03/How-TikTok-is-Redefining-News-Kaia-Tran-March-2026-RJI.pdf)
- Series work: a Milwaukee Journal Sentinel three-part TikTok series on a principal's strip-search scandal reached 850,000 viewers on one video, "dwarfing" the print reach — [RJI report](https://rjionline.org/wp-content/uploads/sites/2/2026/03/How-TikTok-is-Redefining-News-Kaia-Tran-March-2026-RJI.pdf)
- Branding: "News organizations can make their brand consistent on TikTok by implementing templated color schemes, logo placement and typography. Branding can preserve brand identity even when videos are screen-recorded or reshared across other platforms" — [RJI report](https://rjionline.org/wp-content/uploads/sites/2/2026/03/How-TikTok-is-Redefining-News-Kaia-Tran-March-2026-RJI.pdf)
- Benchmarks and metrics: legacy outlets consider about 100,000 views per video respectable, and the Milwaukee Journal Sentinel targets about 20,000. The LA Times values shares and comments over views ("Sometimes it's easier to get views than it is to get shares and comments") — [RJI report](https://rjionline.org/wp-content/uploads/sites/2/2026/03/How-TikTok-is-Redefining-News-Kaia-Tran-March-2026-RJI.pdf)

**Publishers' own vertical feeds (Nieman Lab, 25 Nov 2025)**
- The NYT Watch tab autoplays curated vertical video, each linked to its story ("We're not trying to be TikTok").
- The Economist's subscriber-only Shorts tab launched in March 2025, and vertical consumption in the app "more than doubled" in a year.
- At Newsday, about a third of video views are vertical.
- WaPo's video director Micah Gelman bets on "the right stories for the right platform at the right time".
- Instagram shows an ad after about 8 Reels, and TikTok/Facebook Reels after about 3.
- [Nieman Lab](https://www.niemanlab.org/2025/11/news-publishers-embrace-vertical-video-with-in-app-watch-tabs/)

**Washington Post / personality-led**
- Dave Jorgenson left the Post in 2025 to launch Local News International with former Post video leads. The plan: five short-form videos a week plus one long-form video a month — [Tubefilter, 22 Jul 2025](https://www.tubefilter.com/2025/07/22/dave-jorgenson-local-news-international-leaves-washington-post/)
- Press Gazette (Feb 2026) links the exit to cuts. Executive editor Matt Murray's memo said video had not kept pace with how consumers get news, and the audience followed the personality — [Press Gazette](https://pressgazette.co.uk/publishers/digital-journalism/how-dave-jorgenson-took-the-washington-post-video-audience-with-him/)

**HugoDécrypte (France), the daily-roundup counter-example**
- "Actus du jour" summarises the day's news in about 10 minutes (long-form roundup on YouTube, clipped to other platforms). The brand counts about 20 million cumulative subscribers across platforms — [RTBF](https://www.rtbf.be/article/c-est-une-grosse-responsabilite-rencontre-avec-hugodecrypte-la-reference-de-l-information-chez-les-jeunes-11635270)
- HugoDécrypte reaches 22% of French under-35s (DNR 2025) — [DNR 2025](https://reutersinstitute.politics.ox.ac.uk/digital-news-report/2025/dnr-executive-summary)

**European public broadcasters / Spanish-language**
- Saperas & Carrasco-Campos (2025, *Estudos em Comunicação* 40) compared the TikTok formats of BBC News, RTVE Noticias and Franceinfo (March 2023 sample) — [UVaDOC](https://uvadoc.uva.es/handle/10324/75844)
- Maroto-González et al. (Frontiers in Communication, Sept 2024, older) studied France TV, BBC and SVT on TikTok. Platform-specific content predominates and many videos run under one minute — [Frontiers](https://www.frontiersin.org/journals/communication/articles/10.3389/fcomm.2024.1410306/text)

**AI-made news**
- DNR 2025: audiences "remain broadly sceptical" of mainly AI-produced news and accept journalists using AI in a supporting role. Expected net effects of AI-made news: cheaper +29, more up to date +16, easier to understand +7, less transparent −8, less accurate −8, less trustworthy −18 — [DNR 2025 executive summary](https://reutersinstitute.politics.ox.ac.uk/digital-news-report/2025/dnr-executive-summary)
- Reuters Institute Generative AI and News Report (7 Oct 2025; Argentina, Denmark, France, Japan, UK, US): AI use for news is rising while trust in AI-generated journalism stays low. Audiences value human oversight and transparency — [Reuters Institute](https://reutersinstitute.politics.ox.ac.uk/generative-ai-and-news-report-2025-how-people-think-about-ais-role-journalism-and-society); [Nieman Lab, Oct 2025](https://www.niemanlab.org/2025/10/people-are-using-chatgpt-twice-as-much-as-they-were-last-year-theyre-still-just-as-skeptical-of-ai-in-news/)
- Futuri study, as reported by trade press: viewers are least comfortable with AI covering international affairs, politics and opinion, and 90% want clear disclosure of AI use. This comes from a vendor, and I saw it only via a search summary — [RBR](https://rbr.com/?p=279940)
- Channel 1 (AI-avatar news startup, demo Dec 2023, older): reviewers found the avatars impressive but uncanny. Channel 1 said it would show an on-screen icon for AI-generated programming. I found no audience reception study — [The Register, Dec 2023](https://www.theregister.com/2023/12/15/channel_1_ai_news/)
- Academic work summarised by RJI: when young adults choose their AI news presenters, participants from marginalised groups found same-gender and same race/ethnicity presenters more relatable and trustworthy — [RJI](https://rjionline.org/news/new-research-reveals-who-young-adults-choose-to-deliver-news-when-ai-gives-them-control/)
- TikTok asks creators to disclose AI-generated content under its integrity guidelines — [TikTok Support](https://support.tiktok.com/en/using-tiktok/creating-videos/ai-generated-content)

### Inferences
- Watchboard's graphics-only, AI-narrated format is closest to the "creator-first" pattern of text over visuals, without the personality that drives the strongest 2025–2026 news-video growth. A face is out of scope, and an avatar would hit the AI-presenter trust problem. The levers left are a recognisable, consistent series identity (template, colours, a recurring opener line) and data-driven hooks such as a surprising number or a map moment.
- The data most consistent with Watchboard's strengths (KPI figures, maps, source tiers) is the "surprising statistic" hook RJI cites. Lead with a KPI that moved, not with a headline.
- Keep the AI label visible. Distrust is highest for politics and international affairs, which is Watchboard's core content, and disclosure is the expectation.

### Gaps
- I found nothing concrete for 2025–2026 on the short-video formats of Reuters, AP, BBC News, NowThis, Axios, Semafor, The Economist (beyond its tab), WSJ, Bloomberg, AJ+, Le Monde, El País, Animal Político, N+, DW Español or BBC Mundo: caption style, length, one story versus roundup. These need direct inspection of their accounts.
- A search summary attributed to a 2024 Spanish study the claim that El País and El Mundo run 14- and 12-person audiovisual teams. Another summary attributed to a 2025 study the claim that only 2.83% of 705 Spanish local papers were on TikTok at the start of 2021–2024. I could not confirm which paper each came from, so treat both as unverified.
- I found no audience-reception data for any fully automated news-shorts channel.

## 3. Daily roundup versus single-story clips

### Takeaway
I found no rigorous head-to-head study. Platform mechanics favour single-story clips: TikTok and Reels distribute each video to non-followers on its own merits, judged on the first 3 s, completion and shares. A roundup's hook can only sell one story, and everything after it is a "drop-off risk". Roundups that work are personality-led habits (HugoDécrypte, twice-daily local updates), not anonymous graphics.

### Cited Findings
- Evidence on per-video performance by length clusters at 0–30 s and 15–20 min, with mid-length weak (APAC news YouTube, Nov 2025–Feb 2026, Tubular via trade press) — [PPC Land](https://ppc.land/news-publishers-are-posting-at-the-wrong-time-and-the-data-proves-it/)
- The Las Vegas Review-Journal's consistent twice-daily video update is credited with building habitual viewing (case study, undated) — [Twipe](https://www.twipemobile.com/how-publishers-have-taken-advantage-of-short-form-video/)
- Repurposing one story into several platform formats is a documented practice (HugoDécrypte), per a search summary of an event write-up — [Mpelembe summary](https://mpelembe.net/index.php/video-strategy-for-future-news-formats/)
- RJI's documented hits are single-story (the 850k-view three-part series on one story). Newsrooms pick one story with compelling visuals or sound bites "from the hundreds of daily breaking news clips" — [RJI report](https://rjionline.org/wp-content/uploads/sites/2/2026/03/How-TikTok-is-Redefining-News-Kaia-Tran-March-2026-RJI.pdf)
- Short versus long at the same publisher (2024, older): BuzzFeed's and WIRED's most-viewed Shorts trailed their most-viewed long-form videos (5.3M vs 77M and 31M vs 64M) — [VideoWeek, Feb 2024](https://videoweek.com/2024/02/19/why-short-form-video-is-an-ambivalent-investment-for-publishers/)
- Instagram Trial Reels (`trial_params`, added to the Content Publishing API in late 2025) are shown only to non-followers. With `graduation_strategy` `SS_PERFORMANCE` they graduate to followers automatically if they perform well. This is a built-in way to test variants without spamming followers — [Meta Content Publishing docs](https://developers.facebook.com/docs/instagram-platform/content-publishing/); stricter, unpublished trial cap per [Ayrshare](https://www.ayrshare.com/docs/apis/post/social-networks/instagram)

### Inferences
- Recommended experiment: keep one daily roundup on the channels people subscribe to (Telegram, Bluesky followers). On algorithmic surfaces (Shorts, Reels, TikTok), post 1–3 single-story cuts rendered from the same slides, each 10–25 s and opening on that story's key figure. The pipeline already renders per-tracker slides, so this is a composition change, not new content.
- Bluesky's 25-videos-a-day cap and Instagram's 50–100 posts a day leave plenty of room. The constraint is noise for followers, so single-story clips on Bluesky should be few, perhaps only the top story.
- Measure split versus roundup on YouTube, where retention data is available through the API, and with Instagram Trial Reels, not on Bluesky or Telegram at 17 and 6 followers.

### Gaps
- No study compares a multi-story brief with its split single-story clips on views, completion or shares. This is the key unknown, and Watchboard would have to test it itself.

## 4. Platform facts for automated posting (2025–2026)

### Takeaway
YouTube Shorts became much easier to automate at zero cost in 2025–2026. The upload cost fell from about 1600 units to about 100 units (Dec 2025), uploads moved to their own quota bucket (June 2026), and on 2 Nov 2026 Google lifted the rule that forced uploads from unverified API projects to private. Bluesky supports VTT caption tracks and alt text natively. TikTok's API still forces private posts until an audit, and its UX rules assume a human choosing settings for each post. Instagram and Threads are fully automatable for professional accounts.

### Cited Findings
**YouTube (Data API v3)**
- 4 Dec 2025: "a change in the quota cost of a video upload from approximately 1600 units to approximately 100 units." 1 June 2026: "API calls to the videos.insert and search.list methods will be charged to their own respective quota buckets" — [YouTube Data API revision history](https://developers.google.com/youtube/v3/revision_history)
- The current `videos.insert` page says "1 unit per call, with default limits of 100 uploads per day and 100 per minute per project", max file 256 GiB, MIME `video/*` — [videos.insert](https://developers.google.com/youtube/v3/docs/videos/insert). The older quota calculator still listed 1600 units, so sources conflict; the revision history is the authority — [quota calculator](https://developers.google.com/youtube/v3/determine_quota_cost)
- 2 Nov 2026: "Videos uploaded through the videos.insert method from unverified API projects are no longer restricted" to private, reversing the policy of 28 July 2020 — [revision history](https://developers.google.com/youtube/v3/revision_history). The `videos` resource now reads "Videos uploaded from unverified API projects are not restricted to private viewing mode" — [videos resource](https://developers.google.com/youtube/v3/docs/videos)
- 30 Oct 2024: `status.containsSyntheticMedia` lets the channel owner disclose realistic Altered or Synthetic content on insert or update — [revision history](https://developers.google.com/youtube/v3/revision_history); [videos resource](https://developers.google.com/youtube/v3/docs/videos)
- `captions.insert` (upload a separate caption track) costs 400 units — [captions.insert](https://developers.google.com/youtube/v3/docs/captions/insert)
- Shorts: up to 3 minutes, square or taller (from 15 Oct 2024) — [PetaPixel](https://petapixel.com/2024/10/04/youtube-shorts-expands-video-length-to-three-minutes/)
- View counting: from 31 Mar 2025 a Shorts view counts on every start or replay, and "engaged views" (the old definition) drive YPP — [TechCrunch](https://techcrunch.com/2025/03/26/youtube-is-changing-how-youtube-shorts-views-are-counted). From late Aug 2026 public views count "the moment a video begins to play" across long-form, Live and Shorts — [revision history](https://developers.google.com/youtube/v3/revision_history)

**TikTok (Content Posting API)**
- Unaudited clients can post only to private accounts or as `SELF_ONLY` (error `unaudited_client_can_only_post_to_private_accounts`), and "up to 5 users to post in a 24 hour window". Public posting requires an audit — [Direct Post reference](https://developers.tiktok.com/doc/content-posting-api-reference-direct-post); [Content Sharing Guidelines](https://developers.tiktok.com/doc/content-sharing-guidelines)
- `post_info`:
  - `privacy_level` (required, from `creator_info`)
  - `title` (up to 2,200 UTF-16 runes)
  - `disable_comment`, `disable_duet`, `disable_stitch`
  - `video_cover_timestamp_ms`
  - `brand_content_toggle` and `brand_organic_toggle` (required)
  - `is_aigc` (optional boolean; labels the post "Creator labeled as AI-generated")
  - Rate limit: 6 requests per minute per user token. The daily API post cap is unpublished (error `spam_risk_too_many_posts`).
  - [Direct Post reference](https://developers.tiktok.com/doc/content-posting-api-reference-direct-post)
- UX rules: the user must manually pick privacy from a dropdown with "no default value". Interaction toggles start unchecked. A preview is required. Upload only after "the user has expressly consent[ed]". Clients "should not add promotional watermarks/logos to creators' content" — [Content Sharing Guidelines](https://developers.tiktok.com/doc/content-sharing-guidelines)

**Instagram Reels (Graph API) and Facebook Reels**
- Requires an Instagram professional account and `instagram_content_publish` (or `instagram_business_content_publish`). The video comes from a public `video_url` fetched at publish time, or a resumable upload to `rupload.facebook.com` (Facebook Login for Business apps only). Rate limit: "100 API-published posts within a 24-hour moving period" on one page versus 50 elsewhere on the same page (conflict; check the `content_publishing_limit` endpoint). `trial_params.graduation_strategy` is `MANUAL` or `SS_PERFORMANCE` — [Meta Content Publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing/)
- Reels API specs, third-party summary of Meta's reference: 3 s to 15 min, 300 MB, 9:16 recommended. Only 5–90 s 9:16 videos were said to be eligible for the Reels tab, which is unverified — [AdaptlyPost](https://adaptlypost.com/blog/instagram-reels-api-max-length-file-size)
- Facebook Reels Publishing API guide: 9:16, 1080×1920 recommended, 24–60 fps, 3–90 s — [Meta Reels Publishing API](https://developers.facebook.com/docs/video-api/guides/reels-publishing). Several sources say Facebook removed the 90 s cap in June 2025, raising the limit to 4 GB; unconfirmed for the API — [GoHighLevel ideas board](https://ideas.gohighlevel.com/social-planner/p/social-planner-enforcing-outdated-facebook-reels-limits-90s-duration-cap-and-1gb)
- Insights: `ig_reels_avg_watch_time`, `reels_skip_rate` (first 3 s), `views`; from Dec 2025 also `crossposted_views` and `facebook_views`. `plays` and `ig_reels_aggregated_all_plays_count` are being deprecated — [Instagram Media Insights](https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights/); [Meta blog, Dec 2025](https://developers.facebook.com/blog/post/2025/12/03/instragram-api-updates/)

**Threads (API)**
- 250 API-published posts per profile per 24 h. Video up to 300 s and 1 GB (MP4 H.264/AAC per third-party guides) — [Threads API overview](https://developers.facebook.com/docs/threads/overview); [Threads posts](https://developers.facebook.com/docs/threads/posts/)

**Bluesky**
- 25 videos or 10 GB per account per day (launch, 11 Sep 2024; "may tweak") — [Bluesky blog](https://bsky.social/about/blog/09-11-2024-video)
- 3 min and 100 MB from app v1.99 (March 2025) — [MacRumors](https://www.macrumors.com/2025/03/11/bluesky-extends-video-limit-latest-app-update/)
- 10 min and 300 MB, uploads "2–3x faster", per a Bluesky post of 25 Aug 2026 reported by AndroidHeadlines (not confirmed from Bluesky docs) — [AndroidHeadlines](https://www.androidheadlines.com/2026/08/blueskys-new-10-minute-video-limit-is-a-direct-shot-at-tiktok.html)
- Current per-account limits can be read via `app.bsky.video.getUploadLimits` — [Bluesky API docs](https://docs.bsky.app/docs/api/app-bsky-video-get-upload-limits)
- `app.bsky.embed.video`:
  - video blob: `video/mp4` only
  - `captions`: up to 20 items, each a `text/vtt` blob of 20,000 bytes or less with a required `lang`
  - `alt`: maxGraphemes 1000, maxLength 10000
  - optional `aspectRatio`
  - [lexicon via pub.dev](https://pub.dev/documentation/lexicon/1.0.3/docs/appBskyEmbedVideo-constant.html); desktop users can attach a VTT under alt text ([Kapwing](https://kapwing.com/resources/how-to-post-videos-on-bluesky))
- Discovery: Bluesky launched custom video feeds including "Trending Videos" (Jan 2025) and a Videos tab on profiles (v1.97) — [TechCrunch, 27 Jan 2025](https://techcrunch.com/2025/01/27/bluesky-adds-video-to-user-profiles); [Engadget](https://www.engadget.com/social-media/bluesky-adds-a-video-tab-to-user-profiles-193929994.html)

**Telegram (Bot API)**
- Bots can send videos up to 50 MB ("may be changed in the future"). `supports_streaming` flags streamable video. Video captions run 0–1024 characters after entity parsing — [Bot API sendVideo](https://core.telegram.org/bots/api#sendvideo); [aiogram docs](https://docs.aiogram.dev/en/v3.31.0/api/methods/send_video.html)

**Mastodon**
- Typical default video limit is 99 MB with no running-time limit; MP4, M4V, MOV or WebM; admins can change it — [fedi.tips](https://fedi.tips/?p=1038)
- One report of uploads over about 68 MB failing on mastodon.social despite the advertised 99 MB — [Mastodon GitHub discussion](https://www.github.com/mastodon/mastodon/discussions/26709)

**Caption tracks: separate file versus burned-in**
- Separate caption tracks are supported by YouTube (`captions.insert`, 400 units) and Bluesky (VTT inside the embed). The TikTok, Instagram, Threads and Telegram APIs reviewed expose no caption-file field — [captions.insert](https://developers.google.com/youtube/v3/docs/captions/insert); [Bluesky lexicon](https://pub.dev/documentation/lexicon/1.0.3/docs/appBskyEmbedVideo-constant.html); [TikTok Direct Post](https://developers.tiktok.com/doc/content-posting-api-reference-direct-post); [Meta Content Publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing/)

### Inferences
- YouTube Shorts is the cheapest new channel. As of 2 Nov 2026, an unverified Google Cloud project can publish publicly, and one upload a day is far under the 100-upload bucket. Uploading a caption track costs 400 of the 10,000 daily units. Setting `containsSyntheticMedia` is cheap insurance for the AI voice, though YouTube's A/S label targets *realistic* synthetic content, so whether a generic TTS narrator requires it is a judgement call. The YouTube Analytics API then gives retention curves, which neither Bluesky nor Telegram provides.
- On Bluesky, attach the narration as a VTT `captions` track built from the ElevenLabs alignment that already exists, plus an alt text of up to 1000 graphemes describing the on-screen headlines and KPIs. Do this alongside, or instead of, burned-in captions for that platform, so viewers can toggle them and screen-reader users get the KPI text.
- TikTok's audit and UX rules (manual privacy choice with no default, explicit consent per upload, preview) describe a human-in-the-loop tool, so a fully unattended bot is unlikely to pass the audit. Manual posting, or a draft-upload flow where a human taps publish, stays the realistic route. If posting, set `is_aigc=true`.
- The Instagram adapter already exists and Meta publishes via public URL, which the pipeline already provides through the `daily-video` release asset. With a professional account, Reels and Trial Reels are the best free A/B lab, because `reels_skip_rate` measures the hook directly.
- Threads (250 posts/day, 5 min) and Mastodon (99 MB) are low-effort extra outlets for the same MP4. The current 30 s MP4 is well under every size cap, including Telegram's 50 MB.

### Gaps
- I could not confirm from Bluesky's own docs whether the 10-minute/300 MB limit applies through the API, or the current daily cap. `getUploadLimits` returns live values.
- I found no documentation that Bluesky's public API exposes video view counts. Bluesky appears to expose only likes, reposts, replies and quotes (unverified).
- Telegram `sendVideoNote` limits and whether bots can read channel post view counts were not verified.
- The 50 versus 100 posts/24 h Instagram limit remains contradictory in Meta's docs.
- The current Facebook Reels API duration limit is unclear.

## 5. Safe zones at 1080×1920 (UI overlay areas)

### Takeaway
No platform publishes official organic safe-zone pixels. The figures in circulation are community or ad-derived. The consensus: keep critical text inside a centred ~900×1400 box, keep clear of the bottom 320 px (more for ads: about 660–672 px), the right 120 px (action buttons) and the top 108–270 px.

### Cited Findings
- Cross-platform core: 900×1400 centred in 1080×1920 — [AdaptlyPost safe zones 2026](https://adaptlypost.com/blog/social-media-safe-zones-2026-complete-guide)
- TikTok organic, most cited: 108 px top, 320 px bottom, 60 px left, 120 px right. An ad layout: 240 px top, 660 px bottom, 120 px sides — [AdaptlyPost](https://adaptlypost.com/blog/social-media-safe-zones-2026-complete-guide); [Upload-Post checker](https://www.upload-post.com/tools/safe-zone-checker/)
- Instagram Reels: 14% top (about 269 px), 35% bottom (672 px), 6% sides (about 65 px), described as Meta's ad percentages — [Socialync](https://www.socialync.io/tools/safe-zones/instagram-reels); computed, not official, per [Adwave](https://adwave.com/tools/safe-zones). Alternative figure: 1010×1280 zone, 220 px from top and 420 px from bottom — [Ignite Social Media](https://www.ignitesocialmedia.com/content-creation/what-are-the-safe-zones-for-tiktoks-and-instagram-reels/)
- YouTube Shorts: a 984×1500 central zone with a 120 px top margin, or 288 px top and 672 px bottom in the ad layout — [Reap](https://reap.video/blog/short-form-video-safe-zones); [AdaptlyPost](https://adaptlypost.com/blog/social-media-safe-zones-2026-complete-guide)
- Meta's Ads Manager has a "Safe zone" guardrail overlay, the most authoritative check for Meta placements — [Adwave](https://adwave.com/tools/safe-zones)

### Inferences
- The current caption position (top-centre, 300 px from the top) clears every top margin listed, including Reels' 269 px and Shorts' 288 px ad layout. Headline, KPI and photo elements should stay above y≈1600 (bottom 320 px) and preferably above y≈1250 for Reels/Shorts with long descriptions, and away from the right 120 px.
- Use one template that respects the strictest union (about 270 top, 672 bottom, 120 right) so a single render serves Reels, Shorts, TikTok and Bluesky.

### Gaps
- No official 2025–2026 organic safe-zone spec was found from TikTok, Instagram or YouTube. All numbers are community or ad-derived and change with app UI updates.

## 6. Growth and measurement for a small automated account

### Takeaway
The algorithms reward watch time or completion, shares or sends, and originality. Hashtags help search, not reach, and Instagram now caps them at 5. Re-uploads carrying another platform's watermark are demoted. Watchboard's audience is tiny (about 17 Bluesky followers, 6 Telegram members, per the task context), so follower-based A/B tests have no statistical power. Testing only makes sense on surfaces that distribute to non-followers and expose retention via API: YouTube Analytics, Instagram Insights, and Trial Reels.

### Cited Findings
- Mosseri (Instagram, 2025): "The top three signals that matter most for ranking are watch time, likes and sends… pay close attention to average watch time, likes per reach, and sends per reach" — [Social Media Today](https://www.socialmediatoday.com/news/instagram-shares-algorithm-insights-2025/738034/). Sends per reach = how many viewers sent it to a friend by DM; tied to reaching non-followers — [Search Engine Journal](https://www.searchenginejournal.com/instagram-algorithm-shift-why-sends-matter-more-than-ever/521389/)
- Originality: Instagram replaces copies with originals in recommendations and removes aggregators from them (2022, older) — [Instagram Creators blog](https://creators.instagram.com/blog/recommendations-and-originality). 2026 follow-up: "watermarks, minor crops, or basic reposts are unlikely to qualify as original" — [PetaPixel, 30 Apr 2026](https://petapixel.com/2026-04-30/new-instagram-policies-target-reposted-content/)
- Hashtags: Instagram capped hashtags at 5 per post and Reel (reported Dec 2025). Mosseri says hashtags help search but "don't increase your reach" — [Social Media Today](https://www.socialmediatoday.com/news/instagram-implements-new-limits-on-hashtag-use/808309/); [Business Today, 19 Dec 2025](https://www.businesstoday.in/technology/news/story/no-more-hashtag-stuffing-instagram-limits-hashtag-usage-to-just-5-per-reel-and-post-507444-2025-12-19). One blog disputes that the cap is universal — [Lilach Bullock](https://www.lilachbullock.com/why-instagram-only-lets-you-use-5-hashtags-some-posts/)
- TikTok newsroom practice: about five relevant topic and location hashtags; TikTok search is used like a search engine (Creator Search Insights) — [RJI report](https://rjionline.org/wp-content/uploads/sites/2/2026/03/How-TikTok-is-Redefining-News-Kaia-Tran-March-2026-RJI.pdf)
- The RJI report states that TikTok "never shows two videos in a row made with the same audio or by the same creator" (report's claim, not verified with TikTok) — [RJI report](https://rjionline.org/wp-content/uploads/sites/2/2026/03/How-TikTok-is-Redefining-News-Kaia-Tran-March-2026-RJI.pdf)
- YouTube measurement: Analytics API core metric `engagedViews`. Retention curve via `elapsedVideoTimeRatio` (0.01–1.0, up to 100 points) and `audienceWatchRatio`, aggregated over the date range with no per-day breakdown (third-party docs); `creatorContentType=SHORTS` filters Shorts — [YouTube Analytics metrics](https://developers.google.com/youtube/analytics/metrics); [Zernio](https://docs.zernio.com/analytics/get-youtube-video-retention)
- YouTube A/B: "A/B test titles & thumbnails" (up to 3 titles, thumbnails or combinations) is not available for Shorts thumbnails — [YouTube Help](https://support.google.com/youtube/answer/16391400); [YouTube Help 13861714](https://support.google.com/youtube/answer/13861714). YouTube announced testing up to three *video versions*, Shorts included, as "coming soon" (not confirmed live) — [PPC Land](https://ppc.land/youtube-to-test-up-to-3-versions-of-one-video-on-real-viewers-shorts-too/)
- Instagram measurement: `ig_reels_avg_watch_time`, `reels_skip_rate`, `views` (all marked estimated or in development) — [Instagram Media Insights](https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights/)
- Pivot-to-video caution: in 2015 Facebook "used artificial metrics — inflated video engagement data counting 3-second clips as full views". The RJI author argues the current shift is more sustainable because 48-country data show all platform news growth comes from video-led networks — [RJI report](https://rjionline.org/wp-content/uploads/sites/2/2026/03/How-TikTok-is-Redefining-News-Kaia-Tran-March-2026-RJI.pdf)

### Inferences
- Watchboard's current channels (Bluesky, Telegram) are follower-graph channels with no retention metrics. Growth from about 17 followers needs at least one algorithmic surface. YouTube Shorts (now free and public via API) and Instagram Reels (adapter exists) are the cheapest to automate. TikTok stays manual.
- Automatic hook testing: render two cuts per day that differ only in the first 3 s (e.g. KPI-number opener versus map opener versus question). Post one as a regular Reel and one as a Trial Reel (`SS_PERFORMANCE`), and compare `reels_skip_rate` and `ig_reels_avg_watch_time` over weeks. On YouTube, compare `audienceWatchRatio` at 3 s and 50% across alternating days (the repo already alternates cuts by ISO week). Expect weeks of data before any signal, because per-video variance on these platforms is "feast or famine" (RJI).
- Upload natively to each platform from the clean master. Never repost a file carrying another platform's watermark, and add no promotional logos in TikTok's case. Keep a consistent in-frame series identity instead (templated colours and type, which RJI recommends because it survives screen-recording).
- Optimise for "sends": a single, shareable fact per clip (a striking KPI with source) is more sendable than a 4-story montage.
- Posting at a consistent time builds habit (the twice-daily update case). The current cron start time drifts (median 05:54 UTC per CLAUDE.md), which works against a predictable slot.

### Gaps
- I found no platform-published evidence for 2025–2026 that posting-time consistency affects distribution on TikTok, Reels or Shorts.
- Bluesky and Telegram offer no retention or watch-time metrics through their APIs (not fully verified). Engagement counts and UTM clicks are the only proxies.
- I found no evidence on whether cross-posting the *same clean file* to several platforms is penalised (as opposed to watermarked reposts).

## 7. Accessibility: caption quality, reading speed, contrast, alt text, description of on-screen text

### Takeaway
Broadcast subtitle norms put comfortable reading at about 140–180 wpm (about 12–17 characters per second), with at most 2 lines of up to about 42 characters. Watchboard's narration budget (about 12.6 chars/s) and 2-line × 20-character caption pages are within these limits. The open risks are three simultaneous text layers (headline, KPI, captions) and KPIs that appear on screen but are not spoken, which blind users cannot get unless alt text or narration describes them.

### Cited Findings
- BBC guideline, via secondary summaries: about 160–180 wpm (about 15–17 cps). BBC line length is defined as a percentage of screen width — [subtitle-toolset guide](https://subtitle-toolset.pages.dev/guides/subtitle-reading-speed/)
- Netflix: sources conflict between 17 and 20 cps for adult content (13 or 17 for children). Maximum 42 characters per line, 2 lines — [subtitle-toolset guide](https://subtitle-toolset.pages.dev/guides/subtitle-reading-speed/); [Middlebury](https://www.middlebury.edu/institute/advancing-your-career/career-guide/top-three-video-subtitling-mistakes-beginners-make); [Netflix Timed Text Style Guide](https://backlothelp.netflix.com/hc/en-us/articles/219375728)
- IBC paper (BBC research, older): about 140 wpm is commonly cited as optimum and 180–200 wpm as maximum, and published research "varies wildly in quality" — [IBC](https://ibc.org/the-impact-of-subtitle-display-rate-on-enjoyment-under-normal-television-viewing-conditions/1031.article)
- Bluesky video alt text: up to 1000 graphemes. Caption tracks: VTT, up to 20 languages — [Bluesky lexicon via pub.dev](https://pub.dev/documentation/lexicon/1.0.3/docs/appBskyEmbedVideo-constant.html)
- TikTok newsrooms note that TikTok's automatic captions are inconsistent — [RJI report](https://rjionline.org/wp-content/uploads/sites/2/2026/03/How-TikTok-is-Redefining-News-Kaia-Tran-March-2026-RJI.pdf)
- The Marshall Project uses video to reach low-literacy readers: "video storytelling would be better to reach people who might not be able to read thousands of words" — [RJI report](https://rjionline.org/wp-content/uploads/sites/2/2026/03/How-TikTok-is-Redefining-News-Kaia-Tran-March-2026-RJI.pdf)

### Inferences
- Keep spoken pace at or under about 14 chars/s (the current budget). Avoid showing a headline block, a KPI block and karaoke captions all at once: a viewer reading the captions cannot also read a different on-screen headline. Either make the caption the headline (spoken = shown), or show the headline only while narration is silent.
- Anything shown but not spoken (KPI values, source tier, dates) needs a text equivalent. Use Bluesky `alt` (1000 graphemes), the YouTube description or caption track, and the Telegram caption. Alternatively, narrate the KPI. That serves as audio description for text on screen.
- Burned-in amber-on-dark captions at 68 px DejaVu Sans Bold are a reasonable contrast choice. A semi-opaque box behind captions guards against bright photo backgrounds (no source found on the exact contrast ratio to target in video; WCAG's 4.5:1 for text is the usual reference, not verified here).

### Gaps
- I did not retrieve the BBC Subtitle Guidelines or the WCAG/W3C media accessibility pages directly. Figures above are from secondary summaries.
- I found no platform guidance on caption contrast or size for vertical video.
- I found no research on reading speed for *karaoke-style* (word-highlight) captions versus classic subtitles.
