# PostHog Configuration Checklist

> **Status (2026-12-24):** closed. Events arrive and the site reads them itself; what follows says, section by section, what is done, replaced or not being done.

## 1. Verify Events Are Flowing

- [x] Visit [watchboard.dev](https://watchboard.dev) and click through 2-3 tracker pages
- [x] Open PostHog dashboard → Activity → confirm events appear (may take 1-2 min)
- [x] Verify `$pageview`, `$pageleave`, and `$autocapture` events are coming in
- [x] Verify custom events. On 2026-12-24, `public/_metrics/traffic.json` has `event_viewed`, `tracker_viewed`, `globe_opened`, `home_map_reached`, `edition_opened` and `radio_layer_toggled` in 30 days. It has none of `map_filter_toggled`, `timeline_event_expanded`, `broadcast_mode_toggled` or `search_performed`: they are sent since `analytics.ts` was rewritten on 2026-12-22 and nobody had used them yet, or they do not arrive. `/metrics/` shows them as soon as one does
- [x] Check that `tracker_slug` appears on `tracker_viewed`, `event_viewed` and `globe_opened`; the other events carry the page (`$current_url`). The full list, with properties, is `ReaderEvents` in `src/lib/analytics.ts`

## 2. Enable Session Recordings

**Not doing** (decision D8): `BaseLayout.astro` sets `disable_session_recording: true`. The steps stay for reference.

- Go to PostHog → Project Settings → Session Replay
- Enable session recording
- Set sampling rate (100% for low traffic, reduce later if needed)
- Optionally enable console log capture and network request capture
- Watch a recording to confirm it captures user interactions

## 3. Enable Heatmaps

**Not doing:** clicks and scrolling are already counted in `public/_metrics/traffic-history.json`, with nothing to set up by hand. The steps stay for reference.

- Go to PostHog → Heatmaps (toolbar)
- Enable the PostHog toolbar on your domain
- View click heatmaps on key pages: homepage, tracker dashboard, globe

## 4. Create Dashboards

**Replaced** by `/metrics/`: visitors, pages, topics, channels, countries and devices are read from PostHog every day (`scripts/metrics/traffic.ts`, `traffic-history.ts`). Optional, for looking inside PostHog itself:

### Overview Dashboard

- Create dashboard: "Watchboard — Overview"
- Add insight: **Unique visitors** (daily/weekly/monthly trend)
- Add insight: **Page views** (daily trend)
- Add insight: **Top pages** (breakdown by `$current_url`)
- Add insight: **Top trackers** (breakdown by `tracker_slug` on `tracker_viewed`)
- Add insight: **Traffic sources** (breakdown by `$referring_domain`)
- Add insight: **Countries** (breakdown by `$geoip_country_name`)
- Add insight: **Devices** (breakdown by `$device_type`: desktop/mobile/tablet)

### Engagement Dashboard

- Create dashboard: "Watchboard — Engagement"
- Add insight: **Globe usage** — count of `globe_opened` events by tracker
- Add insight: **Map filter activity** — count of `map_filter_toggled` by category
- Add insight: **Timeline engagement** — count of `timeline_event_expanded` by page (`$pathname`)
- Add insight: **Search activity** — count of `search_performed` per day
- Add insight: **Broadcast mode usage** — count of `broadcast_mode_toggled`
- Add insight: **Session duration** distribution

## 5. Set Up Funnels

**Not doing:** there are too few readers for a funnel to say anything (696 visits that read something in the 30 days to 2026-12-24). Optional, later:

- **Discovery funnel**: Homepage → Tracker page → Globe (how many users go deep?)
- **Engagement funnel**: Tracker page → Map filter toggle → Timeline expand (do users interact?)
- **Search funnel**: Search page → Search performed → Tracker page (do searches lead to exploration?)

## 6. Set Up Retention

**Replaced** by the `readers` block of `traffic-history.json`: people who came back within 7 and 30 days, and visits by topic.

- Create retention insight: users who visited on Day 0 → returned on Day 1, 7, 30
- Group by `tracker_slug` to see which trackers have the stickiest audience

## 7. Web Vitals (Enabled)

Watchboard collects Core Web Vitals from real users via PostHog's built-in capture. Configured in `src/layouts/BaseLayout.astro` as `capture_performance: { web_vitals: true }` on `posthog.init`.

PostHog auto-buffers and sends LCP, INP (replaces FID), CLS, FCP, and TTFB samples with each `$pageview`. No additional client code required.

Samples are arriving (2,454 `$web_vitals` events in the 30 days to 2026-12-24, `public/_metrics/traffic.json`). How to read them:

- In PostHog → **Web Analytics** → **Web Vitals** tab, confirm samples are arriving (typically 1-2 hours of normal traffic for a meaningful baseline)
- Filter by `$device_type` (desktop vs mobile) — perf budgets differ
- Filter by `$current_url` to compare homepage vs tracker pages
- Watch the **p75 LCP** trend over time as the canonical mobile perf metric
- Cross-check against Cloudflare Web Analytics Core Web Vitals (independent measurement source)

**Tip:** real-user metrics smooth out the variance that simulated Lighthouse runs suffer (~30-40% spread on the same site). Use these for go/no-go on perf changes; reserve Lighthouse for deep dives on individual loads.

## 8. Alerts (Optional)

**Replaced** by the watchdog (`self-heal.yml`), which alerts when the visits history stops or loses a day. Optional:

- Set up alert: notify if daily unique visitors drops below a threshold
- Set up alert: notify if error events spike (via `$exception` autocapture)

## Notes

- **PostHog project API key**: stored as `PUBLIC_POSTHOG_KEY` in GitHub repo environment variables
- **PostHog host**: `https://us.i.posthog.com` (US cloud)
- **Cloudflare Web Analytics**: runs independently — use as a second source of truth for page views/uniques (cookieless, ad-blocker resistant)
- **Privacy**: anonymous-only mode (`person_profiles: 'identified_only'`). No PII collected. Search queries are NOT tracked (only `query_length`).
- **Free tier limits**: 1M events/month, 5K session recordings/month
