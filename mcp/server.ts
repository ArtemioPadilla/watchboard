#!/usr/bin/env node
/**
 * Watchboard MCP Server
 *
 * Exposes Watchboard intelligence data (every tracker under trackers/ —
 * conflicts, politics, culture, science and more) to AI agents via the Model
 * Context Protocol.
 *
 * Data is read from the trackers/ directory JSON files — no backend needed.
 * Designed to run locally via stdio transport.
 *
 * Every tool answers with compact JSON of at most CHARACTER_LIMIT characters;
 * lists are cut at item boundaries and say so (`total`, `returned`,
 * `truncated`). Errors are JSON too (`{"error": ...}`) with isError set.
 */

import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { fileURLToPath } from "node:url";
import {
  CHARACTER_LIMIT,
  DEFAULT_BREAKING_LIMIT,
  DEFAULT_DIGESTS_PER_TRACKER,
  DEFAULT_EVENT_LIMIT,
  MAX_BREAKING_LIMIT,
  MAX_DIGESTS_PER_TRACKER,
  MAX_EVENT_LIMIT,
  boundedList,
  boundedObject,
  pausedOf,
  createStore,
  entityAnswer,
  filterTrackers,
  happeningAnswer,
  resolveRepoRoot,
  trackerGraphAnswer,
  type DigestEntry,
  type GraphAnswer,
  type Store,
} from "./lib.js";

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

function text(body: string) {
  return { content: [{ type: "text" as const, text: body }] };
}

function errorResult(message: string) {
  return { content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }], isError: true };
}

function graphResult(answer: GraphAnswer) {
  if (answer.ok) return text(answer.text);
  const body = answer.candidates ? { error: answer.error, candidates: answer.candidates } : { error: answer.error };
  return { content: [{ type: "text" as const, text: boundedObject(body) }], isError: true };
}

function notFound(slug: string) {
  return errorResult(`Tracker "${slug}" not found. Use list_trackers to see available trackers.`);
}

function buildServer(store: Store): McpServer {
  const server = new McpServer({
    name: "watchboard-mcp-server",
    version: "1.0.0",
  });

  // ── Tools ──

  server.registerTool(
    "list_trackers",
    {
      title: "List Watchboard Trackers",
      description: `List Watchboard trackers with their slugs, names, domains, status, and last update dates.

Use the slug value to query specific trackers with other tools.

Domains include (non-exhaustive): conflict, governance, economy, security, human-rights, disaster, science, space, culture, history.
Status values: active (updated regularly), archived (historical, no longer updated). Drafts are never listed.

Args:
  - domain (optional): only trackers of this domain (exact match, e.g. "conflict")
  - status (optional): "active" | "archived"
  - topic (optional): only trackers with this topic id from the topic vocabulary (ontology/topics.json), e.g. "nuclear-weapons", "migration", "elections"
  - sort (optional): "name" (default) | "lastUpdated" | "activity" (most active first)

Returns:
  { domain, status, topic, sort, total, returned, truncated, hint?,
    trackers: [{ slug, name, shortName, domain, status, paused, pausedSince?, pausedReason?, region, country, tags, topics, lastUpdated, activity }] }
  paused is true for an active topic that has had no news for weeks and is not being updated.
  topics are 2-6 ids from the topic vocabulary; tags are free text.
  activity is the 0-100 activity index from public/api/v1/trackers.json (null when the API has not been generated).
  If truncated is true the list was cut at ${CHARACTER_LIMIT} characters: narrow it with domain or status.

Examples:
  - "Show me all active conflict trackers" → domain="conflict", status="active"
  - "Which trackers cover migration?" → topic="migration"
  - "What is moving right now?" → sort="activity"`,
      inputSchema: {
        domain: z.string().min(1).max(64).optional().describe("Only trackers of this domain, e.g. 'conflict'"),
        status: z.enum(["active", "archived"]).optional().describe("Only trackers with this status"),
        topic: z
          .string()
          .regex(/^[a-z0-9-]{1,64}$/)
          .optional()
          .describe("Only trackers with this topic id (ontology/topics.json), e.g. 'nuclear-weapons'"),
        sort: z
          .enum(["name", "lastUpdated", "activity"])
          .optional()
          .describe("Order of the result: name (default), lastUpdated (newest first) or activity (highest activity index first)"),
      },
      annotations: READ_ONLY,
    },
    async ({ domain, status, topic, sort }) => {
      const configs = filterTrackers(store.loadAllTrackerConfigs(), { domain, status, topic });
      const activityBySlug = store.loadActivityIndex();
      const trackers = configs.map((t) => ({
        slug: t.slug,
        name: t.name,
        shortName: t.shortName,
        domain: t.domain,
        status: t.status,
        ...pausedOf(t),
        region: t.region,
        country: t.country,
        tags: t.tags,
        topics: t.topics ?? [],
        lastUpdated: store.getLastUpdated(t.slug),
        activity: activityBySlug.get(t.slug) ?? null,
      }));
      if (sort === "activity") {
        trackers.sort((a, b) => (b.activity ?? -1) - (a.activity ?? -1) || a.name.localeCompare(b.name));
      } else if (sort === "lastUpdated") {
        trackers.sort((a, b) => (b.lastUpdated ?? "").localeCompare(a.lastUpdated ?? "") || a.name.localeCompare(b.name));
      } else {
        trackers.sort((a, b) => a.name.localeCompare(b.name));
      }

      return text(
        boundedList(
          "trackers",
          trackers,
          { domain: domain ?? null, status: status ?? null, topic: topic ?? null, sort: sort ?? "name" },
          { hint: "Narrow the list with the domain, status or topic arguments." },
        ),
      );
    },
  );

  server.registerTool(
    "get_tracker_summary",
    {
      title: "Get Tracker Summary",
      description: `Get a high-level summary for a specific Watchboard tracker including its latest digest, headline, KPI highlights, and day count.

Args:
  - slug (string): Tracker slug (e.g. "gaza-war", "ukraine-war", "sinaloa-fragmentation")

Returns:
  {
    slug, name, shortName, domain, status, paused, pausedSince?, pausedReason?, dayCount, dateline,
    headline, subtitle, lastUpdated, breaking,
    latestDigest: { date, title, summary },
    kpiCount, claimCount, eventCount, eventDaysAvailable
  }

Examples:
  - "What's the latest on Gaza?" → slug="gaza-war"
  - "Give me a summary of the Ukraine conflict" → slug="ukraine-war"`,
      inputSchema: {
        slug: z.string().min(1).describe("Tracker slug (e.g. 'gaza-war', 'ukraine-war')"),
      },
      annotations: READ_ONLY,
    },
    async ({ slug }) => {
      const config = store.loadTrackerConfig(slug);
      if (!config) return notFound(slug);

      const meta = store.loadTrackerMeta(slug);
      const digests = store.loadTrackerDigests(slug);

      return text(
        boundedObject({
          slug: config.slug,
          name: config.name,
          shortName: config.shortName,
          domain: config.domain,
          status: config.status,
          ...pausedOf(config),
          dayCount: meta?.dayCount,
          dateline: meta?.dateline,
          headline: meta?.heroHeadline,
          subtitle: meta?.heroSubtitle,
          lastUpdated: meta?.lastUpdated,
          breaking: meta?.breaking ?? false,
          latestDigest: digests.length > 0 ? digests[0] : null,
          kpiCount: store.loadTrackerKpis(slug).length,
          claimCount: store.loadTrackerClaims(slug).length,
          eventCount: store.countEvents(slug),
          eventDaysAvailable: store.countEventDays(slug),
        }),
      );
    },
  );

  server.registerTool(
    "get_tracker_events",
    {
      title: "Get Tracker Events",
      description: `Get recent events for a Watchboard tracker. Events are sorted most-recent-first and include titles, dates, types, details, sources, and media links.

Args:
  - slug (string): Tracker slug
  - limit (number, optional): Max events to return (1-${MAX_EVENT_LIMIT}, default ${DEFAULT_EVENT_LIMIT})
  - offset (number, optional): Events to skip, to read the following ones (default 0)

Returns:
  { tracker, offset, total, returned, truncated, hint?,
    events: [{ id, date?, year, title, type, typeId, detail, status?, sources: [{ name, tier, url?, pole }], media?: [...] }] }
  total counts every event of the topic. status "unverified" marks one below the sourcing bar: say so when you quote it.
  Events known only by month or year have no date and come after the dated ones; year is their date as text.
  A source without \`url\` is a name nobody linked: say so when quoting it.

Examples:
  - "Latest 10 events from Gaza" → slug="gaza-war", limit=10
  - "Recent Ukraine events" → slug="ukraine-war"`,
      inputSchema: {
        slug: z.string().min(1).describe("Tracker slug"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_EVENT_LIMIT)
          .default(DEFAULT_EVENT_LIMIT)
          .describe(`Maximum events to return (1-${MAX_EVENT_LIMIT}, default ${DEFAULT_EVENT_LIMIT})`),
        offset: z.number().int().min(0).default(0).describe("Events to skip (default 0)"),
      },
      annotations: READ_ONLY,
    },
    async ({ slug, limit, offset }) => {
      if (!store.loadTrackerConfig(slug)) return notFound(slug);
      const events = store.loadTrackerEvents(slug, limit, offset);
      return text(boundedList("events", events, { tracker: slug, offset }, { total: store.countEvents(slug), hint: "Ask for the following ones with offset, or lower limit." }));
    },
  );

  server.registerTool(
    "get_breaking_news",
    {
      title: "Get Breaking News",
      description: `Get active Watchboard trackers flagged breaking=true in their metadata, most recently updated first, each with its latest breaking digest entries.

Args:
  - limit (number, optional): Max trackers (1-${MAX_BREAKING_LIMIT}, default ${DEFAULT_BREAKING_LIMIT})
  - digestsPerTracker (number, optional): Latest breaking digests per tracker (0-${MAX_DIGESTS_PER_TRACKER}, default ${DEFAULT_DIGESTS_PER_TRACKER})

Returns:
  { total, returned, truncated, hint?,
    items: [{ tracker, trackerName, headline, subtitle, lastUpdated, breakingDigestCount, breakingDigests: [{ date, title, summary }] }] }
  total is the number of breaking trackers; items is empty when none is breaking.`,
      inputSchema: {
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_BREAKING_LIMIT)
          .default(DEFAULT_BREAKING_LIMIT)
          .describe(`Maximum trackers to return (1-${MAX_BREAKING_LIMIT}, default ${DEFAULT_BREAKING_LIMIT})`),
        digestsPerTracker: z
          .number()
          .int()
          .min(0)
          .max(MAX_DIGESTS_PER_TRACKER)
          .default(DEFAULT_DIGESTS_PER_TRACKER)
          .describe(`Latest breaking digests per tracker (0-${MAX_DIGESTS_PER_TRACKER}, default ${DEFAULT_DIGESTS_PER_TRACKER})`),
      },
      annotations: READ_ONLY,
    },
    async ({ limit, digestsPerTracker }) => {
      const items: Array<{
        tracker: string;
        trackerName: string;
        headline?: string;
        subtitle?: string;
        lastUpdated?: string;
        breakingDigestCount: number;
        breakingDigests: DigestEntry[];
      }> = [];

      for (const cfg of store.loadAllTrackerConfigs().filter((t) => t.status === "active" && !t.frozen)) {
        const meta = store.loadTrackerMeta(cfg.slug);
        if (!meta?.breaking) continue;
        const breakingDigests = store
          .loadTrackerDigests(cfg.slug)
          .filter((d) => d.source === "breaking")
          .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
        items.push({
          tracker: cfg.slug,
          trackerName: cfg.shortName,
          headline: meta.heroHeadline,
          subtitle: meta.heroSubtitle,
          lastUpdated: meta.lastUpdated,
          breakingDigestCount: breakingDigests.length,
          breakingDigests: breakingDigests.slice(0, digestsPerTracker),
        });
      }
      items.sort((a, b) => (b.lastUpdated ?? "").localeCompare(a.lastUpdated ?? "") || a.tracker.localeCompare(b.tracker));

      return text(
        boundedList(
          "items",
          items.slice(0, limit),
          {},
          { total: items.length, hint: "Raise limit to see more trackers; lower digestsPerTracker if the size cap was hit." },
        ),
      );
    },
  );

  server.registerTool(
    "search_events",
    {
      title: "Search Events",
      description: `Search for events across Watchboard trackers by keyword. Searches event titles, details, and types. Results are newest first across all trackers searched. Optionally filter to a specific tracker.

Args:
  - query (string): Search keywords (case-insensitive substring)
  - tracker (string, optional): Limit search to a specific tracker slug
  - limit (number, optional): Max results (1-${MAX_EVENT_LIMIT}, default ${DEFAULT_EVENT_LIMIT})

Returns:
  { query, tracker, total, returned, truncated, hint?,
    results: [{ id, date, year, title, type, typeId, detail, tracker, sources: [...], media?: [...] }] }
  The search stops at limit, so total is at most limit, not every match in the archive.

Examples:
  - "Find events about ceasefire" → query="ceasefire"
  - "Drone strikes in Gaza" → query="drone strike", tracker="gaza-war"
  - "Trump events across all trackers" → query="trump"`,
      inputSchema: {
        query: z.string().min(1).max(200).describe("Search keywords (case-insensitive, matches titles and details)"),
        tracker: z.string().optional().describe("Optional: limit search to a specific tracker slug"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_EVENT_LIMIT)
          .default(DEFAULT_EVENT_LIMIT)
          .describe(`Maximum results to return (1-${MAX_EVENT_LIMIT}, default ${DEFAULT_EVENT_LIMIT})`),
      },
      annotations: READ_ONLY,
    },
    async ({ query, tracker, limit }) => {
      if (tracker && !store.loadTrackerConfig(tracker)) return notFound(tracker);
      const results = store.searchEvents(query, tracker, limit);
      return text(
        boundedList(
          "results",
          results,
          { query, tracker: tracker ?? null },
          { hint: "Add a tracker filter or lower the limit argument." },
        ),
      );
    },
  );

  server.registerTool(
    "get_tracker_kpis",
    {
      title: "Get Tracker KPIs",
      description: `Get structured KPI (Key Performance Indicator) data for a Watchboard tracker. KPIs include casualty counts, economic indicators, military metrics, and other quantitative data points.

Args:
  - slug (string): Tracker slug

Returns:
  { tracker, total, returned, truncated,
    kpis: [{ id, label, value, color, source, sourceUrl?, contested, contestNote?, delta?, trend?, lastUpdated? }] }
  A KPI without \`sourceUrl\` has no page linked to its source: say so when quoting it.

Examples:
  - "Gaza casualty numbers" → slug="gaza-war"
  - "Ukraine war metrics" → slug="ukraine-war"`,
      inputSchema: {
        slug: z.string().min(1).describe("Tracker slug"),
      },
      annotations: READ_ONLY,
    },
    async ({ slug }) => {
      if (!store.loadTrackerConfig(slug)) return notFound(slug);
      return text(boundedList("kpis", store.loadTrackerKpis(slug), { tracker: slug }));
    },
  );

  server.registerTool(
    "get_tracker_claims",
    {
      title: "Get Tracker Contested Claims",
      description: `Get contested claims for a Watchboard tracker. Each claim presents opposing perspectives (sideA vs sideB) on a disputed question, with optional resolution notes.

This is useful for understanding narratives, propaganda, and information warfare around a conflict or topic.

Args:
  - slug (string): Tracker slug

Returns:
  { tracker, total, returned, truncated,
    claims: [{ id, question, sideA: { label, text }, sideB: { label, text }, sources?: [{ name, url, date?, tier }], resolution?, lastUpdated? }] }
  A claim without \`sources\` has no page linked to its positions: say so when quoting it.

Examples:
  - "What are the disputed claims in Gaza?" → slug="gaza-war"
  - "Contested narratives in Ukraine" → slug="ukraine-war"`,
      inputSchema: {
        slug: z.string().min(1).describe("Tracker slug"),
      },
      annotations: READ_ONLY,
    },
    async ({ slug }) => {
      if (!store.loadTrackerConfig(slug)) return notFound(slug);
      return text(boundedList("claims", store.loadTrackerClaims(slug), { tracker: slug }));
    },
  );

  // ── Ontology graph (ON-08): the same graph as /api/v1/graph/, read from ontology/ ──

  server.registerTool(
    "get_tracker_graph",
    {
      title: "Get Tracker Graph",
      description: `Get a tracker's place in the Watchboard graph: its typed related trackers, its topics, the entities its events name most, and the happenings (facts several trackers tell) it shares with other trackers.

Built from the repository's ontology files without a model, like /api/v1/graph/trackers/{slug}.json.

Args:
  - slug (string): Tracker slug

Returns:
  { slug, name, status, topics: [{ id, label }],
    neighbours: [{ slug, name, relation, evidence: { sharedArticles, sharedHappenings } }],
    eventsWithEntities, entityCount, topEntities: [{ id, kind, label, events }],
    relations: [{ type, direction, event: { tracker, event }, other: { tracker, event, date, title, happening? } }],
    total, returned, truncated, hint?,
    happenings: [{ id, date, title, event, trackers }] }
  A neighbour reads "{slug} is the {relation} of this tracker" (predecessor, successor, continuation, component, parallel, context).
  sharedArticles is null for a link written by hand that no audit measured. Happenings are newest first; event is this tracker's event id, trackers the other trackers telling it.
  relations (ON-12): causes / respondsTo between one of this tracker's events and another event, newest first; "out" reads "this event {type} the other".

Examples:
  - "Which trackers are related to the Iran conflict, and how?" → slug="iran-conflict"
  - "Who are the key actors in Sudan?" → slug="sudan-conflict"`,
      inputSchema: {
        slug: z.string().min(1).describe("Tracker slug"),
      },
      annotations: READ_ONLY,
    },
    async ({ slug }) => graphResult(trackerGraphAnswer(store.loadGraph().graph, slug)),
  );

  server.registerTool(
    "get_entity",
    {
      title: "Get Entity",
      description: `Get an entity (state, person, organization, armed group or place) from the Watchboard catalog: the trackers whose events name it, the happenings it appears in, and how many events and distinct facts mention it.

Look it up by Wikidata id ("Q794") or by a label or alias in English, Spanish, French or Portuguese ("Iran", "Irán", "IRGC"); case and accents do not matter. A name shared by several entities returns an error listing them with their ids.

Args:
  - query (string): Wikidata id (Q…), local id (x_…) or a name

Returns:
  { id, kind, labels: { en, es?, fr?, pt? }, description?, events, facts,
    trackers: [{ slug, name, events }],
    page: { indexable, minFacts, minTrackers },
    total, returned, truncated, hint?,
    happenings: [{ id, date, title, trackers }] }
  facts counts happenings once plus the events no happening groups; page.indexable says whether the entity clears the public-page threshold (facts ≥ minFacts told by ≥ minTrackers trackers).

Examples:
  - "Which trackers follow Hezbollah?" → query="Hezbollah"
  - "What has Q7459020 been involved in?" → query="Q7459020"`,
      inputSchema: {
        query: z.string().min(1).max(200).describe("Wikidata id (Q…), local id (x_…) or a name or alias"),
      },
      annotations: READ_ONLY,
    },
    async ({ query }) => {
      const { graph, input } = store.loadGraph();
      return graphResult(entityAnswer(graph, input.entities, query));
    },
  );

  server.registerTool(
    "get_happening",
    {
      title: "Get Happening",
      description: `Get a happening: one fact in the world told by events of several trackers, with each tracker's event (id, date, title), the entities those events name and the union of their sources.

Look it up by id (hp_YYYYMMDD_xxxxxx, from get_tracker_graph or get_entity), or by one of its events: tracker + event id. An event that no other tracker tells is not a happening, and that is an error.

Args:
  - id (optional): happening id
  - tracker, event (optional): a tracker slug and one of its event ids

Returns:
  { id, date, title, events: [{ tracker, event, date, title }], entities: [{ id, kind, label }], sources: [{ url, name?, tier? }],
    relations: [{ type: "causes" | "respondsTo", direction: "out" | "in", event: { tracker, event }, other: { tracker, event, date, title, happening? } }] }

relations (ON-12) link a member event to another event: "out" reads "this event {type} the other" (causes: led to it; respondsTo: reacts to it), "in" the reverse. They come from what the later event's own text says it follows; a tracker's are also on get_tracker_graph.

Examples:
  - "Which other trackers covered this event?" → tracker="iran-conflict", event="<event id>"
  - "Show happening hp_20260501_05b975" → id="hp_20260501_05b975"`,
      inputSchema: {
        id: z.string().regex(/^hp_\d{8}_[0-9a-f]{6}$/).optional().describe("Happening id, e.g. hp_20260501_05b975"),
        tracker: z.string().min(1).optional().describe("Tracker slug, with event"),
        event: z.string().min(1).optional().describe("Event id within the tracker, with tracker"),
      },
      annotations: READ_ONLY,
    },
    async ({ id, tracker, event }) => graphResult(happeningAnswer(store.loadGraph().graph, { id, tracker, event })),
  );

  // ── Resources ──

  server.registerResource(
    "all_trackers",
    "watchboard://trackers",
    {
      description: "List of all Watchboard trackers with metadata",
      mimeType: "application/json",
    },
    async () => {
      const trackers = store
        .loadAllTrackerConfigs()
        .filter((t) => t.status !== "draft")
        .map((t) => ({
          slug: t.slug,
          name: t.name,
          shortName: t.shortName,
          domain: t.domain,
          status: t.status,
          region: t.region,
          country: t.country,
          lastUpdated: store.getLastUpdated(t.slug),
        }));
      return {
        contents: [{ uri: "watchboard://trackers", mimeType: "application/json", text: JSON.stringify(trackers, null, 2) }],
      };
    },
  );

  const trackerTemplate = new ResourceTemplate("watchboard://tracker/{slug}", {
    list: async () => ({
      resources: store
        .loadAllTrackerConfigs()
        .filter((t) => t.status !== "draft")
        .map((t) => ({
          uri: `watchboard://tracker/${t.slug}`,
          name: `${t.shortName} Tracker`,
          description: `${t.name} — ${t.domain}`,
          mimeType: "application/json",
        })),
    }),
  });

  server.registerResource(
    "tracker_data",
    trackerTemplate,
    {
      description: "Full data for a specific Watchboard tracker including meta, KPIs, claims, and recent digests",
      mimeType: "application/json",
    },
    async (uri, variables) => {
      const slug = (variables.slug as string) ?? uri.href.match(/watchboard:\/\/tracker\/(.+)/)?.[1];
      if (!slug) {
        return { contents: [{ uri: uri.href, mimeType: "text/plain", text: "Error: Could not parse tracker slug from URI." }] };
      }
      const config = store.loadTrackerConfig(slug);
      if (!config) {
        return { contents: [{ uri: uri.href, mimeType: "text/plain", text: `Error: Tracker "${slug}" not found.` }] };
      }
      const data = {
        config,
        meta: store.loadTrackerMeta(slug),
        kpis: store.loadTrackerKpis(slug),
        claims: store.loadTrackerClaims(slug),
        digests: store.loadTrackerDigests(slug),
        recentEvents: store.loadTrackerEvents(slug, 10),
      };
      return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(data, null, 2) }] };
    },
  );

  server.registerResource(
    "rss_feed",
    "watchboard://rss",
    {
      description: "Latest digest entries across all trackers (equivalent to RSS feed content)",
      mimeType: "application/json",
    },
    async () => {
      const items: Array<{ tracker: string; trackerName: string; date: string; title: string; summary: string; source?: string }> = [];
      for (const cfg of store.loadAllTrackerConfigs().filter((t) => t.status !== "draft")) {
        for (const digest of store.loadTrackerDigests(cfg.slug)) {
          items.push({
            tracker: cfg.slug,
            trackerName: cfg.shortName,
            date: digest.date,
            title: digest.title,
            summary: digest.summary,
            source: digest.source,
          });
        }
      }
      items.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
      return {
        contents: [{ uri: "watchboard://rss", mimeType: "application/json", text: JSON.stringify(items.slice(0, 50), null, 2) }],
      };
    },
  );

  return server;
}

// ── Start Server ──

async function main(): Promise<void> {
  let repoRoot: string;
  try {
    repoRoot = resolveRepoRoot({
      override: process.env.WATCHBOARD_ROOT,
      startDirs: [fileURLToPath(new URL(".", import.meta.url)), process.cwd()],
    });
  } catch (error) {
    // Refuse to start rather than answer every tool with empty data.
    console.error(`Watchboard MCP server: ${(error as Error).message}`);
    process.exit(1);
  }

  const store = createStore(repoRoot, (file, error) => {
    console.error(`Watchboard MCP server: could not parse ${file}: ${(error as Error).message}`);
  });
  const server = buildServer(store);
  await server.connect(new StdioServerTransport());
  console.error(`Watchboard MCP server running via stdio (data: ${store.trackersDir})`);
}

main().catch((error: unknown) => {
  console.error("Server error:", error);
  process.exit(1);
});
