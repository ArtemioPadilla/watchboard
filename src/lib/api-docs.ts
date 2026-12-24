/**
 * api-docs.ts — every command and tool name that /api/ and /skill/ show.
 *
 * They are data so that something runs them: tests/live/docs-examples.live.test.ts,
 * every week, against the published site. On 24 Dec 2026 the skill's install
 * command saved a 404 page as SKILL.md, the MCP example did not start, its
 * seven tool names did not exist and the "Python CLI" was not in the repository.
 */
export const API_BASE = 'https://watchboard.dev/api/v1';

/** One shell command per endpoint; each prints something. */
export const CURL_EXAMPLES = {
  trackers: `curl -sf ${API_BASE}/trackers.json | jq '.trackers[:2]'`,
  tracker: `curl -sf ${API_BASE}/trackers/gaza-war.json | jq '.meta.heroHeadline'`,
  breaking: `curl -sf ${API_BASE}/breaking.json | jq '.items[] | .breakingSince + "  " + .headline'`,
  kpis: `curl -sf ${API_BASE}/kpis/ukraine-war.json | jq '.kpis[] | .label + ": " + .value + " (checked " + .lastUpdated + ")"'`,
  events: `curl -sf ${API_BASE}/events/iran-conflict.json | jq '.events[:3]'`,
  eventPage: `curl -sf ${API_BASE}/events/ukraine-war/1.json | jq '{total, page, pages, next}'`,
  search: `curl -sf ${API_BASE}/search-index.json | jq '.count'`,
  count: `# How many conflict topics are followed today
curl -sf ${API_BASE}/trackers.json |
  jq '[.trackers[] | select(.domain=="conflict" and .status=="active" and (.paused | not))] | length'`,
} as const;

export const JS_EXAMPLE = `// The urgent news of the last 72 hours
const res = await fetch('${API_BASE}/breaking.json');
const data = await res.json();
data.items.forEach(item => {
  console.log(\`\${item.name}: \${item.headline}\`);
});`;

export const PYTHON_EXAMPLE = `import json, urllib.request

# The figures of one topic, each with the day it was last checked
with urllib.request.urlopen('${API_BASE}/kpis/gaza-war.json') as r:
    data = json.load(r)
for kpi in data['kpis']:
    print(f"{kpi['label']}: {kpi['value']} ({kpi['lastUpdated']})")`;

export const SKILL_INSTALL = `mkdir -p ~/.claude/skills/watchboard
curl -sfL https://watchboard.dev/skill/SKILL.md \\
  -o ~/.claude/skills/watchboard/SKILL.md`;

/** What runs inside mcp/ of a clone, after the clone itself. */
export const MCP_COMMANDS = 'npm ci && npm run build && npm start';
export const MCP_CLONE = 'git clone --depth 1 https://github.com/ArtemioPadilla/watchboard.git';

/** The tools mcp/server.ts registers; tests/docs-examples.test.ts compares. */
export const MCP_TOOLS: readonly (readonly [name: string, what: string])[] = [
  ['list_trackers', 'Every topic: status, paused or not, last update'],
  ['get_tracker_summary', 'Headline, latest digest and counts of one topic'],
  ['get_tracker_events', 'Its events, newest first, with sources and status'],
  ['get_breaking_news', 'Topics with urgent news now'],
  ['search_events', 'Events of every topic that say a word'],
  ['get_tracker_kpis', 'Its figures, each with its date and source'],
  ['get_tracker_claims', 'Disputed questions: each side and its sources'],
  ['get_tracker_graph', 'Related topics, people and shared stories'],
  ['get_entity', 'A person, group or place, by name or Wikidata id'],
  ['get_happening', 'One story told by several topics'],
];
