# Watchboard MCP Server

An [MCP (Model Context Protocol)](https://modelcontextprotocol.io/) server that exposes **Watchboard intelligence data** to AI agents. Query every tracker in your clone (well over a hundred) covering global conflicts, politics, culture, science, and more — directly from Claude Desktop, Cursor, or any MCP-compatible client.

## Quick Start

### Claude Desktop

Add to your Claude Desktop configuration (`~/Library/Application Support/Claude/claude_desktop_config.json` on macOS):

```json
{
  "mcpServers": {
    "watchboard": {
      "command": "npx",
      "args": ["tsx", "/path/to/watchboard/mcp/server.ts"]
    }
  }
}
```

### Claude Code

```bash
claude mcp add watchboard -- npx tsx /path/to/watchboard/mcp/server.ts
```

### Cursor

Add to `.cursor/mcp.json` in your project:

```json
{
  "mcpServers": {
    "watchboard": {
      "command": "npx",
      "args": ["tsx", "/path/to/watchboard/mcp/server.ts"]
    }
  }
}
```

> **Note:** Replace `/path/to/watchboard` with the absolute path to your Watchboard repository clone. Install the dependencies first (below); the server reads the data from that clone.

## Installation

From a clone of the repository:

```bash
cd mcp/
npm ci
```

That is enough for the `npx tsx .../mcp/server.ts` configurations above. To run the compiled server instead, build it first — there is no `dist/` in the repository:

```bash
npm run build
npm start                      # = node dist/server.js
```

and point your client at it with `"command": "node", "args": ["/path/to/watchboard/mcp/dist/server.js"]`.

### Where the data comes from

The server finds the repository by walking up from its own location (then from the working directory) to the first directory holding `trackers/*/tracker.json`, so both `mcp/server.ts` and `mcp/dist/server.js` find the clone they live in, whatever directory the client starts them from. To read another checkout, set `WATCHBOARD_ROOT=/path/to/watchboard`.

If no repository is found — or `WATCHBOARD_ROOT` points somewhere without trackers — the server prints the reason on stderr and exits with status 1 instead of answering every tool with empty data.

## Available Tools

| Tool | Arguments | Description |
|------|-----------|-------------|
| `list_trackers` | `domain?`, `status?` (`active`\|`archived`), `sort?` (`name`\|`lastUpdated`\|`activity`) | Trackers with slugs, domains, status, last update and activity index |
| `get_tracker_summary` | `slug` | Headline, day count, KPI and claim counts, latest digest |
| `get_tracker_events` | `slug`, `limit?` (1-100, default 20), `offset?` | Events, newest first, with sources, media links and `status: "unverified"` when they are below the sourcing bar; the ones known only by month or year come last |
| `get_breaking_news` | `limit?` (1-50, default 10), `digestsPerTracker?` (0-20, default 3) | Active trackers flagged breaking, most recently updated first, with their latest breaking digests |
| `search_events` | `query`, `tracker?`, `limit?` (1-100, default 20) | Keyword search over titles, details and types, newest first across all trackers |
| `get_tracker_kpis` | `slug` | Structured KPI data: casualty counts, economic indicators, metrics |
| `get_tracker_claims` | `slug` | Contested claims with opposing perspectives (sideA vs sideB) |
| `get_tracker_graph` | `slug` | Typed related trackers (with shared-article and shared-happening counts), topics, the entities its events name most, and the happenings it shares with other trackers |
| `get_entity` | `query` | A state, person, organization, armed group or place by Wikidata id or name (en/es/fr/pt, accents ignored): its trackers, happenings, event and fact counts |
| `get_happening` | `id`, or `tracker` + `event` | One fact told by several trackers: each tracker's event, the entities named and the union of sources |

### Response format

Every tool answers with compact JSON of at most 50,000 characters. Lists come in an envelope that says whether anything was left out, and are cut between items, never in the middle of the JSON:

```json
{ "tracker": "gaza-war", "total": 20, "returned": 20, "truncated": false, "events": [ ... ] }
```

When `truncated` is `true`, a `hint` names the argument that narrows the request. For `get_breaking_news`, `total` is the number of breaking trackers, which can exceed `limit`. Errors are JSON as well — `{"error": "Tracker \"x\" not found. ..."}` — with the MCP `isError` flag set.

## Available Resources

| URI | Description |
|-----|-------------|
| `watchboard://trackers` | List of all trackers with metadata |
| `watchboard://tracker/{slug}` | Full data for a specific tracker |
| `watchboard://rss` | Latest digest entries across all trackers |

## Example Queries

Once connected, you can ask your AI agent things like:

- *"What's the latest breaking news on Watchboard?"*
- *"Give me a summary of the Gaza war tracker"*
- *"Show me the KPIs for the Ukraine war"*
- *"Search for events about ceasefire across all trackers"*
- *"What are the contested claims in the Iran conflict?"*
- *"List all active conflict trackers"*

## How It Works

The MCP server reads data directly from the `trackers/` directory JSON files — the same data that powers the Watchboard website. No backend or API keys are needed.

Each tracker has:
- `tracker.json` — Configuration (name, domain, status, etc.)
- `data/meta.json` — Current headline, day count, breaking status
- `data/kpis.json` — Key performance indicators
- `data/claims.json` — Contested claims with opposing perspectives
- `data/digests.json` — Daily digest summaries
- `data/events/*.json` — Daily event files with detailed entries

## Data Update Frequency

Watchboard data is updated nightly (the pipeline starts at **14:00 UTC**), and breaking news more often. The MCP server reads whatever data is on disk, so running `git pull` will get you the latest data.

## Development

```bash
# Run in development mode with auto-reload
npm run dev

# Unit tests (root lookup, response bounds, search order)
npm test

# Build for production
npm run build

# Smoke test: starts the server over stdio — from source with tsx and from
# dist/ with node — against the real trackers/ data and checks every tool.
# Run `npm run build` first. CI runs the same thing (.github/workflows/mcp-smoke.yml).
npm run smoke

# Test with MCP Inspector
npx @modelcontextprotocol/inspector node dist/server.js
```

## Requirements

- Node.js 18+ (CI runs 22)
- The Watchboard repository cloned locally (for tracker data)

## License

The server's code is MIT, like the rest of Watchboard's code ([LICENSE](../LICENSE)). The data it serves is not: tracker data and text are © Watchboard, all rights reserved. Querying it for your own use and research is fine, and so is quoting short excerpts with attribution ("Watchboard (watchboard.dev), AI-generated summary") and a link; republishing the data, building a dataset or product from it, training an AI model on it or any commercial use needs permission ([reuse request template](https://github.com/ArtemioPadilla/watchboard/issues/new?template=embed-permission.yml)). Embedding a tracker card unmodified is free (see [watchboard.dev/embeds](https://watchboard.dev/embeds/)), but that is the site's card, not data taken from this server. See [LICENSE-DATA.md](../LICENSE-DATA.md).
