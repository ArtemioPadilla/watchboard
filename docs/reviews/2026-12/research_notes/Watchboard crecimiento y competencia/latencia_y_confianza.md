# Latency of breaking-news detection and trust/SEO treatment of AI-generated news (Watchboard, Dec 2026)

Scope note: research done 7 Dec 2026 with a limited budget of about 20 web searches and fetches. Most findings come from search-result summaries of primary pages. Pages fetched in full: Google Search Central "using gen AI content" and the Article 50 text at artificialintelligenceact.eu. Repo facts are taken from `/home/user/watchboard/CLAUDE.md`: the GDACS ingest, the ReliefWeb 403 trap, and the April 2026 X suspension. They are labelled "(repo)".

## (A1) Which open sources give the earliest signal, and with what lag?

### Takeaway
No single free source is both fast and reliable. The cheapest fast layer for a GitHub-Actions pipeline is structured hazard feeds (USGS within minutes, GDACS), GDELT 2.0's 15-minute cycle, and a Bluesky Jetstream WebSocket. Wire RSS is no longer a usable "first" signal: Reuters has had no public RSS since 2020. X is now pay-per-use and is a platform-risk liability for Watchboard. ReliefWeb needs a registered appname, and unregistered ones have been cut off since 1 Nov 2025.

### Cited Findings
**GDELT 2.0**
- GDELT 2.0 Events and GKG update every 15 minutes. GDELT says there is "minimal latency between article publication and monitoring", but gives no measured end-to-end figure. — [GDELT blog (via search summary)](https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/); [py-gdelt data sources](https://rbozydar.github.io/py-gdelt/getting-started/data-sources)
- Update files land at :00, :15, :30 and :45 past the hour. — [py-gdelt data sources](https://rbozydar.github.io/py-gdelt/getting-started/data-sources)
- DOC 2.0 API timeline modes count matching-article volume in 15-minute increments. By default DOC searches the last 3 months and GEO 2.0 the last 24 hours, and both can be extended with `timespan`. A later post extends DOC search back to 1 Jan 2017. — [GDELT DOC 2.0 API debuts](https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/); [DOC 2.0 updates](https://blog.gdeltproject.org/doc-2-0-updates-1-5-year-searching-and-updated-mobile-interface/)
- For 15-minute resolution on events, use the `DATEADDED` field. Event date fields are daily. — [GDELT Event Codebook V2.0](https://www.scribd.com/document/455525001/GDELT-Event-Codebook-V2-0-pdf)
- GDELT has announced GDELT 3.0 ("coming soon"). A dataset-registry listing for the AWS copy says "Not currently being updated", so verify which mirror is live. — [GDELT 3.0 coming soon](https://blog.gdeltproject.org/gdelt-3-0-coming-soon/); [CASRAI guide](https://casrai.org/guides/gdelt)

**USGS**
- USGS feeds and notifications share one processing system. Posting takes about 2.5 minutes for California events, about 8 minutes for other US events (older FAQ), and about 20 minutes on average for events outside the US, where networks are sparse. GeoJSON feeds add up to about 1 minute of caching. — [USGS FAQ: how quickly is earthquake info posted](https://www.usgs.gov/faqs/how-quickly-earthquake-information-posted-usgs-website-and-sent-out-earthquake-notification)
- Email notifications for a large quake can take up to 45 minutes to reach the last subscriber, so poll the feed rather than relying on notifications. — [USGS FAQ](https://www.usgs.gov/faqs/how-fast-does-earthquake-information-get-posted-web-site-get-sent-out-earthquake-notification)

**ReliefWeb**
- ReliefWeb API v2 requires an approved `appname` on every request. From 1 Nov 2025, appnames that were never requested are disabled. Generic names must be replaced with "more specific and harder-to-guess values". — [ReliefWeb API docs](https://apidoc.reliefweb.int/); [ReliefWeb blog: upcoming changes](https://reliefweb.int/blogpost/upcoming-changes-reliefweb-api-what-you-need-know); [rw-api-dev announcement](https://groups.google.com/g/rw-api-dev/c/9gHsMK4HF6M)
- (repo) CLAUDE.md lists "ReliefWeb's 403 on plain fetches" as a known trap. This is consistent with the appname enforcement. — `/home/user/watchboard/CLAUDE.md`

**Wire RSS and Google News RSS**
- Reuters stopped producing public RSS (feeds.reuters.com) in June 2020. The common workaround is Google News RSS filtered to Reuters, which is not a Reuters feed. These are vendor sources, not Reuters itself. — [Feeder.co](https://feeder.co/knowledge-base/rss-content/reuters-rss-feeds/); [FiveFilters](https://www.fivefilters.org/category/feed-control/page/2/)

**Bluesky Jetstream**
- Bluesky runs public Jetstream v2 instances in two regions (for example `wss://jetstream.us-east.bsky.network`). They serve the live tail plus Replay and Snapshotting. Jetstream is a JSON-simplified, filterable view of the firehose. — [bsky.network Jetstream docs](https://bsky.network/docs/jetstream); [Bluesky blog: Jetstream](https://docs.bsky.app/blog/jetstream)

**X API**
- The X API is now pay-per-usage: no subscriptions, prepaid credits, and per-endpoint prices shown in the Developer Console. — [X docs: pricing](https://docs.x.com/x-api/getting-started/pricing)
- Secondary sources report the following. None was verified on X's own pages.
  - Pay-per-use launched formally around Feb 2026 after a closed beta from Oct 2025. — [TechCrunch Oct 2025](https://techcrunch.com/2025/10/21/x-is-testing-a-pay-per-use-pricing-model-for-its-api); [Gigazine Feb 2026](https://gigazine.net/gsc_news/en/20260209-x-api-pay-per-use)
  - Pay-per-use reads are capped at 3M posts per month. — [Blotato](https://www.blotato.com/blog/twitter-api-pricing)
  - Legacy Basic ($200/mo) was migrated after 1 Jun 2026. — [Blotato](https://www.blotato.com/blog/twitter-api-pricing)
  - Enterprise is reportedly about $42k+/mo. — [Blotato](https://www.blotato.com/blog/twitter-api-pricing)

**Polymarket**
- Crypto press reports that Polymarket takes about 80 minutes to fully reprice after major news. No primary study is named, so treat this as unverified. — [CryptoBriefing](https://cryptobriefing.com/polymarket-repricing-lag-80-minutes/)
- A March 2026 arXiv paper (Tsang & Yang) measures how fast prices absorbed three timestamped shocks: the Biden–Trump debate, the assassination attempt and Biden's withdrawal. — [arXiv 2603.03152](https://arxiv.org/html/2603.03152v2)
- A blog analysis of 412 markets claims that 47% of the price move happens in the 36 hours before the news is public. It is not peer reviewed. — [DEV Community](https://dev.to/fatherson/half-of-every-polymarket-price-move-happens-before-the-news-goes-public-on-chain-evidence-from-412-17hp)

### Inferences
- For Watchboard's 15-minute light scan, the GDELT DOC API in `timelinevol` mode per tracker query is a natural burst signal. Its 15-minute granularity matches the scan cadence, so latency is bounded at about 15–30 minutes after publication. It will not beat Bluesky or Telegram, but it adds multilingual corroboration volume.
- USGS is already the fastest authoritative source for quakes outside the US (about 20 minutes). Nothing open beats it for confirmation.
- A Jetstream WebSocket needs a long-lived process, which a 15-minute cron job cannot hold. A cheap alternative is a 15-minute Replay from a cursor, since Jetstream supports replay. This keeps the polling model and recovers the gap.
- X is a poor detection input for Watchboard. The price is per read, the 3M/mo cap is reported, and the account was already suspended once in April 2026 (repo). Bluesky, Telegram and GDELT give most of the value.
- Fix ReliefWeb by requesting a specific appname rather than retrying plain fetches.

### Gaps
- No measured GDACS alert latency was found. GDACS is already ingested via RSS (repo).
- No source covered ACLED cadence or access tiers in 2026. My background knowledge is that ACLED releases weekly, but this was not verified this session.
- AP News RSS availability in 2026 is unconfirmed. Google News RSS terms and lag were not verified.
- Telegram public-channel scraping limits and terms in 2026 were not researched.
- Wikipedia "current events" or recent-changes edit bursts as a signal: no rigorous latency study was found. The only hit was a product pitch citing Moat et al. (2013) on pageviews.
- A published end-to-end GDELT ingestion latency figure was not found.

## (A2) Detection techniques: bursts, multi-source corroboration, reliability, dedup; what published systems achieve

### Takeaway
Published evidence is thin and mostly vendor-sourced. Reuters Tracer, a peer-reviewed system on Twitter data, reported a median lead of about 27 minutes over mainstream media on unexpected events, and no lead on expected ones. Dataminr's "23 minutes ahead" figure for bin Laden is an anecdote. A 2026 paper warns that latency conclusions flip depending on how event samples are curated.

### Cited Findings
- Reuters Tracer (an automated news-production system built on large-scale Twitter data) was "almost always ahead of mainstream media, except in the case of expected news". It reported a 27-minute lead on unexpected events versus official news media. — [Liu et al., Reuters Tracer, arXiv 1711.04068](https://arxiv.org/pdf/1711.04068)
- Osborne & Dredze (2014) found Twitter the timeliest social-media source for breaking news, trailing only newswire. This is as cited in the May 2026 paper below. — [arXiv 2605.21521](https://arxiv.org/html/2605.21521)
- "Same Pipeline, Opposite Conclusions" (arXiv, May 2026) argues that hand-curated event samples drive very different latency results. In its own smaller sample, social media and news were tied at the median. — [arXiv 2605.21521](https://arxiv.org/html/2605.21521)
- Dataminr's bin Laden alert came about 23 minutes before major news organisations. A TIME editor said alerts sometimes arrived "10 minutes before I see anything... on Twitter or anywhere else". Both are anecdotes. — [Wikipedia: Dataminr](https://en.wikipedia.org/wiki/Dataminr); [Dataminr TIME case study](https://go.dataminr.com/resources/dataminr-case-study-time-magazine)
- Dataminr says its first-stage models run in 7.8 ms per input. That is processing speed, not lead time. — [Dataminr blog](https://www.dataminr.com/resources/blog/the-multi-dimensional-value-of-public-twitter-data-for-real-time-event-detection/)

### Inferences
- Realistic targets for an open-source stack without X firehose access: social-first detection minutes to tens of minutes ahead of wire coverage for unexpected events, and no advantage for scheduled events (votes, summits). Expected events should be pre-registered as scheduled items rather than "detected".
- The Tracer design maps onto Watchboard's existing pipeline: cluster candidates, score newsworthiness and veracity, then summarise. Concretely:
  - Cluster candidates across sources by entity, place and time window, using gazetteer geo plus keyword index.
  - Require at least two independent sources, or one tier-1/2 source, before an "update" decision.
  - Weight sources by their historical precision, measured from triage-log outcomes (which candidates later got `resolved: true` in alerts.json).
- Burst detection: compare the current 15-minute GDELT `timelinevol` or candidate count per tracker against a rolling baseline (for example a z-score or Kleinberg-style burst model). This beats keyword thresholds alone for "novelty". (Design suggestion, not a sourced benchmark.)
- Measure Watchboard's own lead time, given the 2026 critique of curated samples. Log `firstSeenAt` per candidate, then compare it with the first tier-1/2 URL timestamp for the same cluster. The data is already in `triage-log.json` and `alerts.json`.

### Gaps
- No independent, systematic measurement of Dataminr lead time was found.
- No 2024–2026 academic benchmark of LLM-based triage latency or precision for event detection was located within the budget.

## (B1) Google Search / Google News treatment of AI-generated news; fate of AI news sites 2025–2026

### Takeaway
Google does not penalise AI use as such. It penalises "many pages generated... without adding value", under the scaled content abuse policy introduced in March 2024. It also expects AI content to be fact-checked by humans before publishing. Google News eligibility hinges on transparency: dates, bylines, author and publisher information, and no fabricated authors. AI content farms keep multiplying: NewsGuard counted 3,006 as of March 2026, growing by 300–500 a month.

### Cited Findings
**Google Search guidance**
- Google's gen-AI guidance says AI is useful "when researching a topic, and to add structure to original content". It warns that "using generative AI tools or other similar tools to generate many pages without adding value for users may violate" the scaled content abuse policy. It also says: "It is critical to manually factcheck and review all AI-generated content for accuracy and trustworthiness before publishing". This covers titles, meta descriptions, structured data and alt text. — [Google Search Central: Using gen AI content](https://developers.google.com/search/docs/fundamentals/using-gen-ai-content)
- The same page says "Sharing information about how a piece of content was created can help give your readers more context". IPTC `DigitalSourceType: TrainedAlgorithmicMedia` metadata is mandatory only for AI images in Merchant Center. — [Google Search Central: Using gen AI content](https://developers.google.com/search/docs/fundamentals/using-gen-ai-content)
- The scaled content abuse policy, introduced in the March 2024 core update, targets many pages made "for the primary purpose of manipulating Search rankings and not helping users", "no matter whether content is produced through automation, human efforts, or some combination". — [Google Search Central blog, Mar 2024](https://developers.google.com/search/blog/2024/03/core-update-spam-policies)
- Google's Feb 2023 guidance says "Appropriate use of AI or automation is not against our guidelines". It advises against giving AI an author byline, while Google News publishers should still provide bylines and author information. — [Google Search Central blog, Feb 2023](https://developers.google.com/search/blog/2023/02/google-search-and-ai-content)

**Google News**
- Google News policies expect dates, bylines, author and publisher information. Violations can lead to removal, and repeated violations to loss of eligibility. Google also says unbylined pieces under a "distinctive editorial philosophy" need not hurt an otherwise authoritative source. — [Google News policies](https://support.google.com/news/publisher-center/answer/6204050?hl=en); [Search Engine Land](https://searchengineland.com/google-publishes-google-news-transparency-policy-for-publishers-349105)
- Fabricated creator profiles (AI headshots, made-up names, false credentials) are treated as deception. This comes from a secondary report, and its date and wording were unverified. — [Benzinga](https://www.benzinga.com/node/63616064)

**2026 spam updates (secondary sources, not confirmed on Google's pages)**
- A Sept 2026 spam update reportedly started 24 Sept with scaled content abuse in scope. — [SEJ](https://www.searchenginejournal.com/why-googles-spam-problem-is-getting-worse/563258/)
- August 2026 spam update case studies show sites hit for programmatic and AI content. — [GSQi](https://gsqi.com/marketing-blog/august-2026-google-spam-update-case-studies/)
- A May 2026 clarification reportedly extended scaled content abuse to "all search formats". — [WebProNews](https://www.webpronews.com/google-tightens-rules-on-ai-search-manipulation/)

**AI content farms (NewsGuard and others)**
- NewsGuard's AI Tracking Center (updated 17 Mar 2026) counts 3,006 AI content-farm sites, more than double the year before, growing by 300–500 a month. On 12 Mar 2026 NewsGuard launched a real-time detection datastream with Pangram Labs. — [NewsGuard press release](https://newsguardtech.com/press/newsguard-launches-real-time-ai-content-farm-detection-datastream-to-counter-onslaught-of-ai-slop-in-news); [NewsGuard AI Tracking Center](https://www.newsguardtech.com/special-reports/ai-tracking-center/)
- Earlier NewsGuard counts were 125 sites in May 2023 and 1,121 in Nov 2024. NewsGuard's framework for "Unreliable AI-Generated News" (UAIN) sites keys on content being "entirely or mostly generated by AI" with "no significant human oversight" and no disclosure. — [NewsGuard 2023 framework](https://www.newsguardtech.com/press/newsguard-now-identifies-125-news-and-information-websites-generated-by-ai-develops-framework-for-defining-unreliable-ai-generated-news-and-information-sources/)
- Journalist Jean-Marc Manach reportedly identified more than 8,300 AI-generated news sites in French and more than 300 in English. This is a secondary report. — [CMSWire](https://www.cmswire.com/digital-experience/googles-new-ai-spam-detector-judges-networks-not-pages-high-ai-sites-are-already-slipping/)

### Inferences
- Watchboard's main SEO risk is pattern-matching to "scaled content", not AI use. The risk factors are 125 trackers, nightly AI rewrites, programmatic pages per tracker, locale and era, and thin about pages. Mitigations:
  - Noindex thin or derivative pages (empty sections, draft trackers, near-duplicate locale pages without translation).
  - Keep primary-source citations visible.
  - Show human review where it really happens.
- The NewsGuard UAIN criteria (mostly AI, no human oversight, no disclosure) are where Watchboard stands apart. The provenance badge already discloses AI. Adding a named human editor, a corrections log and a published methodology page would move Watchboard out of the UAIN profile.
- Do not invent human bylines. Use an organisational byline ("Watchboard desk") plus provenance, which fits Google's "don't give AI a byline" advice. Pair it with a real, named editor-in-charge on the about or methodology page.

### Gaps
- There is no explicit Google News rule on AI-written articles' eligibility. It depends on transparency compliance.
- Google's 2026 spam-update announcements were not verified on Google's own pages within the budget.
- No 2025–2026 data on deindexing of specific AI news sites was found.

## (B2) Labelling norms: EU AI Act Art. 50, press standards

### Takeaway
Article 50(4) has applied since 2 August 2026. Deployers publishing AI-generated or manipulated text "to inform the public on matters of public interest" must disclose it, unless the text "has undergone a process of human review or editorial control" and "a natural or legal person holds editorial responsibility". Both conditions must be met. The Digital Omnibus did not delay 50(4): it gave only 50(2) watermarking a grace period to 2 Dec 2026, for systems already on the market. The Commission's Code of Practice on AI-generated-content transparency (10 Jun 2026) operationalises this.

### Cited Findings
**Article 50 text and timing**
- Art. 50(4) second subparagraph: deployers of AI that generates or manipulates text published to inform the public on matters of public interest must disclose that it is artificially generated. This does not apply "where the AI-generated content has undergone a process of human review or editorial control and where a natural or legal person holds editorial responsibility for the publication of the content". — [AI Act Art. 50](https://artificialintelligenceact.eu/article/50/)
- Art. 50(5): information must be given in "a clear and distinguishable manner at the latest at the time of the first interaction or exposure", meeting accessibility requirements. — [AI Act Art. 50](https://artificialintelligenceact.eu/article/50/)
- Art. 50 applies from 2 August 2026 (Art. 113). — [AI Act Art. 50](https://artificialintelligenceact.eu/article/50/); [Addleshaw Goddard, 18 Jun 2026](https://www.addleshawgoddard.com/en/insights/insights-briefings/2026/technology/eu-ai-act-code-practice-marking-labelling-ai-generated-content/)

**Digital Omnibus**
- Political agreement was reached on 7 May 2026. Generative systems placed on the market before 2 Aug 2026 got a grace period for Art. 50(2) machine-readable marking until 2 Dec 2026; the original proposal was 2 Feb 2027. Art. 50(1), (3) and (4) are unchanged and apply from 2 Aug 2026. — [Simmons & Simmons](https://www.simmons-simmons.com/en/publications/cmoveo6ke00icuxskpgueb0od/ai-omnibus-update); [Taylor Wessing](https://taylorwessing.com/en/insights-and-events/insights/2026/05/the-eu-digital-omnibus-on-ai-what-the-political-deal-means); [Usercentrics](https://usercentrics.com/knowledge-hub/eu-ai-act-high-risk-delay-article-50-transparency-consent/)
- Final adoption details conflict across sources. One reports EP endorsement on 16 Jun 2026 and Council adoption on 29 Jun 2026. Another names it Regulation (EU) 2026/1744 in force 27 Jul 2026. Verify against the Official Journal. — [Gibson Dunn](https://www.gibsondunn.com/eu-ai-act-omnibus-agreement); [White & Case](https://www.whitecase.com/insight/eu-agrees-digital-omnibus-deal-simplify-ai-rules)

**Code of Practice**
- The Commission published the Code of Practice on Transparency of AI-Generated Content on 10 Jun 2026. It is voluntary. Section 2, for deployers, covers deepfakes and public-interest text under Art. 50(4). On 8 Jul 2026 the Commission concluded that the code adequately covers Art. 50(2), (4) and (5). Signing is a way to demonstrate compliance, not automatic compliance. — [Commission: Code of practice](https://digital-strategy.ec.europa.eu/en/policies/code-practice-ai-generated-content); [Commission opinion](https://digital-strategy.ec.europa.eu/en/library/commission-opinion-assessment-code-practice-transparency-ai-generated-content); [Jones Day, Jun 2026](https://www.jonesday.com/de/insights/2026/06/european-commission-publishes-final-code-of-practice-on-marking-and-labelling-aigenerated-content)
- A legal practitioner's operational guidance on Art. 50 was published in Aug 2026. — [Ropes & Gray, Aug 2026](https://www.ropesgray.com/en/insights/viewpoints/2026/08/102nfqm/you-talkin-to-me-operationalising-the-eu-ai-acts-transparency-obligations)

### Inferences
- Watchboard's nightly and hourly AI text is published without per-item human review, and it informs the public on matters of public interest (conflicts, politics). So the human-review exemption does not apply, and the disclosure obligation does for EU audiences. The existing "AI · Claude" provenance badge in the hero and per digest is the right mechanism.
- To meet 50(5), the label must be visible at first exposure on every surface that shows AI text, not only on the hero. Surfaces include:
  - RSS items, the social posts and video captions
  - the alerts panel
  - API output (`/api/v1`)
  - Telegram and Bluesky posts
- A missing-provenance state should default to "AI-generated" rather than "No provenance recorded" for text produced by the pipeline.
- If Watchboard later adds human sign-off for some content (for example the weekly digest), only that content could drop the label. The exemption requires both actual review and a named natural or legal person holding editorial responsibility. That argues for a named editor of record on the methodology page.

### Gaps
- The full Code of Practice text was not read, including its specific label wording and icon recommendations for text.
- AP, Reuters and IPSO AI standards were not retrieved within the budget. My background knowledge is that AP's 2023 standards treat AI output as "unvetted source material", but this was unverified this session, so it is not used as a cited finding.

## (B3) Which trust signals measurably increase reader trust?

### Takeaway
Measured evidence says AI disclosure lowers trust in a given story (small but significant effects). Audiences are far more comfortable with human-led news: only 12% are comfortable with fully AI-made news, versus 19% with human oversight and 45% for mostly-human work with AI help. Disclosure also increases readers' source-checking. The practical lesson: disclose, as the law requires, but pair disclosure with visible human accountability, primary-source links and an explanation of why AI is used. Do not rely on the label alone.

### Cited Findings
**Reuters Institute 2026**
- Generative AI and News Report 2026 (nine countries): about 12% are comfortable with news made entirely by AI and about 19% with "mostly AI with some human oversight". This has hardly changed since 2024. Acceptance is 45% for mostly-human news with AI help and 67% for fully human. Discomfort is highest for commentary and opinion. — [Reuters Institute: Generative AI and News Report 2026](https://reutersinstitute.politics.ox.ac.uk/generative-ai-and-news-report-2026-standalone-tools-information-infrastructure); [Nieman Lab, Nov 2026](https://www.niemanlab.org/2026/11/ai-is-becoming-an-information-gateway-audiences-still-dont-want-it-making-their-news/)
- Digital News Report 2026: overall trust in news is 37%, the lowest since 2015. 10% use AI chatbots for news weekly, up from 7%. — [DNR 2026 executive summary](https://reutersinstitute.politics.ox.ac.uk/digital-news-report/2026/dnr-executive-summary)

**Disclosure experiments**
- Trusting News newsroom experiments found that disclosing AI use generally decreased trust in the specific story, with small but significant effects for some use cases (transcription, document analysis, drafting, summarising). Its AI Trust Kit offers disclosure-wording guidance. — [Trusting News](https://trustingnews.org/new-research-how-ai-disclosures-in-news-help-and-also-hurt-trust-with-audiences/)
- "Full Disclosure, Less Trust?" (arXiv Jan 2026, ACM FAccT 2026, n=40) found:
  - Detailed AI disclosures lowered self-reported trust and subscription intent.
  - One-line disclosures did not.
  - Both one-line and detailed disclosures increased source-checking behaviour.
  — [arXiv 2601.09620](https://arxiv.org/html/2601.09620v1)
- A peer-reviewed survey experiment (Oct 2025) found audiences rate AI-labelled news as less trustworthy even when they do not judge it less accurate or fair. — [UMN: "Or they could just not use it"](https://experts.umn.edu/en/publications/or-they-could-just-not-use-it-the-dilemma-of-ai-disclosure-for-au/)
- UVA Darden commentary (Cian) recommends explaining how AI improved human work. This is an opinion, not a tested result. — [Darden Ideas to Action](https://ideas.darden.virginia.edu/AI-disclosure-dilemma)

### Inferences
- Keep the provenance badge short (one line). Put the detail on a linked methodology page rather than inline. The FAccT 2026 result suggests short labels cost less trust and still prompt source-checking.
- Watchboard's distinctive assets are the per-item source tiers and links to primary sources. They suit an audience that checks sources after seeing a disclosure. Making source links one click from every AI sentence turns disclosure-triggered scepticism into verification.
- Human oversight moves comfort only from about 12% to 19%. A token "reviewed by" without substance will not rescue trust, and if the review is not real it would undermine the Art. 50 exemption claim. Present the real controls instead:
  - schema validation
  - tier checks (`check-source-tiers.ts`)
  - the public audit page (`/breaking-news-audit/`)
  - a corrections log
- Avoid AI-written commentary or opinion framing, where discomfort is highest. Keep the AI voice descriptive.

### Gaps
- No experimental evidence was found on corrections policies, named editors, methodology pages or timestamps specifically raising trust. The searches returned disclosure studies only. Trust Project or Trusting News "trust indicator" studies would be the next place to look.

## (B4) Platform rules: X automation, Bluesky automated accounts, Telegram

### Takeaway
X's automation rules (updated April 2026) hold account owners responsible for all automated actions. They restrict automated replies and mentions and ban automation that manipulates trends or duplicates content across accounts. No mandatory "automated" label requirement was found. Watchboard was already suspended once (April 2026) for "inauthentic behavior". Bluesky and Telegram bot-labelling rules were not confirmed within the budget.

### Cited Findings
- X automation rules (updated April 2026):
  - Automation means accounts or apps taking repeated actions without a person actively performing each one.
  - "You are ultimately responsible for the actions taken with your account, or by applications associated with your account."
  - Violations can lead to suspension.
  - Automated replies and mentions are allowed only with opt-in and one per user interaction.
  - Automation may not be used to influence trending topics.
  — [X Help: Automation rules](https://help.x.com/en/rules-and-policies/x-automation)
- The X authenticity policy covers "automated or scripted accounts that do not comply with our Developer Policy". It allows up to 10 accounts for "different, non-duplicative purposes". The only mandatory label found is the PCF label for parody, commentary and fan accounts. — [X Help: Authenticity](https://help.x.com/en/rules-and-policies/authenticity)
- (repo) Watchboard's X account was suspended in April 2026 for "inauthentic behavior". `hot_take` and `meme` types were removed, the account was reduced to one voice, and fr/pt translations were dropped. X posting now requires `X_POSTING_ENABLED` plus human approval. — `/home/user/watchboard/CLAUDE.md`
- Bluesky: labels flow through labeler services and a separate `subscribeLabels` stream. Community automod tools apply labels from Jetstream rules. No official automated-account label requirement was found in the results. — [Bluesky moderation architecture](https://docs.bsky.app/blog/blueskys-moderation-architecture)

### Inferences
- On X, the April 2026 X rules plus Watchboard's suspension history support the current human-approval gate. Also mark the account as automated in its profile ("automated by" setting or bio). This was not verified as mandatory, but it is low-cost and consistent with "authenticity".
- On Bluesky, self-labelling posts or the profile as automated is a low-cost transparency step. It also helps with EU Art. 50(5) "first exposure" disclosure for posts reaching EU users.

### Gaps
- Bluesky Community Guidelines on bots and automated-account self-labels were not retrieved.
- Telegram channel rules for automated or AI content were not retrieved.
- Whether X now offers or mandates an "Automated" account label in 2026 is unconfirmed.
