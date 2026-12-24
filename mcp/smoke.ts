/**
 * MCP smoke test: start the real server over stdio against the real
 * trackers/ data and call every tool the way a client would.
 *
 *   npx tsx smoke.ts              # both variants (needs `npm run build` first)
 *   npx tsx smoke.ts --variant tsx
 *   npx tsx smoke.ts --variant dist
 *
 * Why it exists: `npm run build && npm start` answered every tool with `[]`
 * for months because the compiled server looked for mcp/trackers, and
 * nothing ever ran it — the subpackage job only type-checks. A type check
 * cannot see a wrong directory, an empty list or a response cut in half, so
 * this compares what the server says with what is on disk:
 *
 *   - list_trackers returns every non-draft tracker found on disk
 *   - get_breaking_news returns every breaking tracker found on disk
 *   - every tool response is valid JSON and at most 50,000 characters,
 *     including the maximum limits and every tracker's events/KPIs/claims
 *   - search_events comes back newest first
 *   - get_tracker_graph, get_entity and get_happening (ON-08, relations ON-12) agree with
 *     ontology/ and tracker.json read here independently of graph.ts:
 *     neighbours, shared happenings, every happening's events, every
 *     entity's event and tracker counts, and drafts never appear
 *   - a bad WATCHBOARD_ROOT makes the process exit non-zero
 *
 * The server is started from the OS temp directory, not from the repo, so a
 * root resolved from the working directory cannot mask a broken lookup.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MCP_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(MCP_DIR, "..");
const LIMIT = 50_000;
const EXPECTED_TOOLS = [
  "list_trackers",
  "get_tracker_summary",
  "get_tracker_events",
  "get_breaking_news",
  "search_events",
  "get_tracker_kpis",
  "get_tracker_claims",
  "get_tracker_graph",
  "get_entity",
  "get_happening",
];

type Variant = { name: string; command: string; args: string[] };

const VARIANTS: Record<string, Variant> = {
  tsx: {
    name: "tsx server.ts",
    command: process.execPath,
    args: [join(MCP_DIR, "node_modules", "tsx", "dist", "cli.mjs"), join(MCP_DIR, "server.ts")],
  },
  dist: { name: "node dist/server.js", command: process.execPath, args: [join(MCP_DIR, "dist", "server.js")] },
};

// ── Expectations read straight from disk ──

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

const onDisk = readdirSync(join(REPO_ROOT, "trackers"), { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(REPO_ROOT, "trackers", d.name, "tracker.json")))
  .map((d) => {
    const cfg = readJson(join(REPO_ROOT, "trackers", d.name, "tracker.json")) as { slug: string; status: string; frozen?: unknown };
    const metaPath = join(REPO_ROOT, "trackers", d.name, "data", "meta.json");
    const meta = existsSync(metaPath) ? (readJson(metaPath) as { breaking?: boolean }) : {};
    return { slug: cfg.slug, status: cfg.status, breaking: meta.breaking === true && !cfg.frozen };
  });
const expectedTrackers = onDisk.filter((t) => t.status !== "draft");
const expectedBreaking = onDisk.filter((t) => t.status === "active" && t.breaking);

// ── Ontology graph expectations (ON-08), straight from ontology/ ──

const published = new Set(expectedTrackers.map((t) => t.slug));
const ONTOLOGY = join(REPO_ROOT, "ontology");
const listJson = (dir: string, re: RegExp) => (existsSync(dir) ? readdirSync(dir).filter((f) => re.test(f)).sort() : []);

type DiskHappening = { id: string; members: Array<{ tracker: string; event: string }> };
const diskHappenings = listJson(join(ONTOLOGY, "happenings"), /^\d{4}-\d{2}\.json$/).flatMap(
  (f) => (readJson(join(ONTOLOGY, "happenings", f)) as { happenings: DiskHappening[] }).happenings,
);
/** A happening is public when at least two of its trackers are. */
const publicMembers = (h: DiskHappening) => h.members.filter((m) => published.has(m.tracker));
const publicHappenings = diskHappenings.filter((h) => publicMembers(h).length >= 2);

type DiskRelation = { type: string; from: { tracker: string; event: string }; to: { tracker: string; event: string } };
const diskRelations = listJson(join(ONTOLOGY, "relations"), /^\d{4}-\d{2}\.json$/).flatMap(
  (f) => (readJson(join(ONTOLOGY, "relations", f)) as { relations: DiskRelation[] }).relations,
);
/** A relation is public when both its ends are in published trackers. */
const publicRelations = diskRelations.filter((r) => published.has(r.from.tracker) && published.has(r.to.tracker));

const catalogIds = new Set(
  listJson(join(ONTOLOGY, "entities"), /^[a-z-]+\.json$/)
    .filter((f) => f !== "overrides.json")
    .flatMap((f) => (readJson(join(ONTOLOGY, "entities", f)) as { entities: Array<{ id: string }> }).entities.map((e) => e.id)),
);
/** entity id → events naming it and the trackers of those events, published trackers only. */
const entityMentions = new Map<string, { events: number; trackers: Set<string> }>();
for (const f of listJson(join(ONTOLOGY, "event-entities"), /^[a-z0-9-]+\.json$/)) {
  const file = readJson(join(ONTOLOGY, "event-entities", f)) as { tracker: string; events: Record<string, { entities: string[] }> };
  if (!published.has(file.tracker)) continue;
  for (const ev of Object.values(file.events)) {
    for (const id of new Set(ev.entities)) {
      if (!catalogIds.has(id)) continue;
      const m = entityMentions.get(id) ?? { events: 0, trackers: new Set<string>() };
      m.events++;
      m.trackers.add(file.tracker);
      entityMentions.set(id, m);
    }
  }
}

// ── Reporting ──

let failures = 0;
function check(ok: boolean, label: string, detail = ""): void {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
}

// ── Tool calls ──

type ToolResult = { text: string; json: any; isError: boolean };

async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  const res = (await client.callTool({ name, arguments: args })) as {
    content?: Array<{ type: string; text?: string }>;
    isError?: boolean;
  };
  const text = (res.content ?? []).map((c) => c.text ?? "").join("");
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { text, json, isError: res.isError === true };
}

/** Every response: parseable JSON, within the size cap, not an error. */
function wellFormed(label: string, r: ToolResult, { quiet = false } = {}): boolean {
  const problems: string[] = [];
  if (r.json === undefined) problems.push(`invalid JSON (starts ${JSON.stringify(r.text.slice(0, 80))})`);
  if (r.text.length > LIMIT) problems.push(`${r.text.length} chars > ${LIMIT}`);
  if (r.isError) problems.push(`isError: ${r.text.slice(0, 200)}`);
  if (problems.length > 0 || !quiet) check(problems.length === 0, label, problems.join("; ") || `${r.text.length} chars`);
  return problems.length === 0;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}/;

async function smokeVariant(v: Variant): Promise<void> {
  console.log(`\n== ${v.name} (cwd ${tmpdir()}) ==`);
  const transport = new StdioClientTransport({
    command: v.command,
    args: v.args,
    cwd: tmpdir(),
    // Default environment only: no WATCHBOARD_ROOT, so the root must be found
    // from the server's own location.
    env: getDefaultEnvironment(),
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr?.on("data", (chunk) => (stderr += String(chunk)));
  const client = new Client({ name: "watchboard-mcp-smoke", version: "1.0.0" });

  try {
    await client.connect(transport);
  } catch (error) {
    check(false, "server starts and answers initialize", `${(error as Error).message}\n${stderr}`);
    return;
  }

  try {
    const tools = (await client.listTools()).tools.map((t) => t.name);
    const missing = EXPECTED_TOOLS.filter((t) => !tools.includes(t));
    check(missing.length === 0, "tools/list registers every tool", missing.length ? `missing ${missing.join(", ")}` : tools.join(", "));

    // list_trackers — the call that returned [] from the compiled server.
    const list = await call(client, "list_trackers");
    if (wellFormed("list_trackers is valid and bounded", list)) {
      check(
        list.json.total === expectedTrackers.length && list.json.returned > 0,
        "list_trackers counts every tracker on disk",
        `total ${list.json.total}, returned ${list.json.returned}, on disk ${expectedTrackers.length}`,
      );
      // Past ~160 trackers the unfiltered list outgrows the size cap; that is
      // the bound working, as long as the response says so.
      check(
        list.json.truncated ? list.json.returned < list.json.total : list.json.returned === list.json.total,
        "list_trackers returns them all, or says it was truncated",
        `truncated ${list.json.truncated}`,
      );
    }
    const byActivity = await call(client, "list_trackers", { sort: "activity" });
    wellFormed("list_trackers sort=activity", byActivity);
    const conflict = await call(client, "list_trackers", { domain: "conflict", status: "active" });
    if (wellFormed("list_trackers domain=conflict status=active", conflict)) {
      const trackers = conflict.json.trackers as Array<{ domain: string; status: string }>;
      check(
        trackers.length > 0 && trackers.every((t) => t.domain === "conflict" && t.status === "active"),
        "domain/status filters apply",
        `${trackers.length} trackers`,
      );
    }

    // get_breaking_news — used to return 305k characters.
    const breaking = await call(client, "get_breaking_news");
    if (wellFormed("get_breaking_news (defaults)", breaking)) {
      check(
        breaking.json.total === expectedBreaking.length,
        "get_breaking_news counts every breaking tracker on disk",
        `total ${breaking.json.total}, on disk ${expectedBreaking.length}`,
      );
      if (expectedBreaking.length > 0) {
        check(breaking.json.items.length > 0, "get_breaking_news returns items", `${breaking.json.items.length} items`);
      }
    }
    wellFormed(
      "get_breaking_news at maximum limits",
      await call(client, "get_breaking_news", { limit: 50, digestsPerTracker: 20 }),
    );

    // search_events — newest first, bounded at the maximum limit.
    const search = await call(client, "search_events", { query: "ceasefire", limit: 20 });
    if (wellFormed("search_events ceasefire", search)) {
      const results = search.json.results as Array<{ date?: string; tracker: string }>;
      check(results.length > 0, "search_events finds results", `${results.length} results, first ${results[0]?.date} (${results[0]?.tracker})`);
      const isoDays = results.map((r) => r.date ?? "").filter((d) => ISO_DAY.test(d)).map((d) => d.slice(0, 10));
      const sorted = isoDays.every((d, i) => i === 0 || isoDays[i - 1] >= d);
      check(sorted, "search_events results are newest first", isoDays.slice(0, 5).join(", "));
    }
    wellFormed("search_events at maximum limit", await call(client, "search_events", { query: "the", limit: 100 }));

    // Per-tracker tools over every tracker at their maximum sizes.
    let perTrackerOk = 0;
    for (const t of expectedTrackers) {
      const results = [
        await call(client, "get_tracker_summary", { slug: t.slug }),
        await call(client, "get_tracker_events", { slug: t.slug, limit: 100 }),
        await call(client, "get_tracker_kpis", { slug: t.slug }),
        await call(client, "get_tracker_claims", { slug: t.slug }),
      ];
      const names = ["summary", "events", "kpis", "claims"];
      if (results.every((r, i) => wellFormed(`${names[i]} ${t.slug}`, r, { quiet: true }))) perTrackerOk++;
    }
    check(
      perTrackerOk === expectedTrackers.length,
      "summary/events(100)/kpis/claims are valid and bounded for every tracker",
      `${perTrackerOk}/${expectedTrackers.length}`,
    );

    const sample = expectedTrackers[0]?.slug;
    if (sample) {
      const summary = await call(client, "get_tracker_summary", { slug: sample });
      check(summary.json?.slug === sample, `get_tracker_summary ${sample} names its tracker`);
    }

    await smokeGraph(client);

    const missingTracker = await call(client, "get_tracker_summary", { slug: "../../etc" });
    check(
      missingTracker.isError && typeof missingTracker.json?.error === "string",
      "unknown slug is a JSON error with isError",
      missingTracker.text.slice(0, 100),
    );

    const resources = await client.listResources();
    check(
      resources.resources.length >= expectedTrackers.length,
      "resources/list lists the trackers",
      `${resources.resources.length} resources`,
    );
    const all = await client.readResource({ uri: "watchboard://trackers" });
    const allText = (all.contents[0] as { text?: string }).text ?? "";
    check(
      JSON.parse(allText).length === expectedTrackers.length,
      "watchboard://trackers lists every tracker",
    );
  } catch (error) {
    check(false, "smoke run completed", `${(error as Error).stack}\n${stderr}`);
  } finally {
    await client.close();
  }
}

/** ON-08 graph tools against ontology/ and tracker.json read in this file. */
async function smokeGraph(client: Client): Promise<void> {
  check(publicHappenings.length > 0 && entityMentions.size > 0, "ontology files exist on disk", `${publicHappenings.length} happenings, ${entityMentions.size} entities named`);

  let trackersOk = 0;
  const trackerProblems: string[] = [];
  for (const t of expectedTrackers) {
    const r = await call(client, "get_tracker_graph", { slug: t.slug });
    if (!wellFormed(`get_tracker_graph ${t.slug}`, r, { quiet: true })) continue;
    const cfg = readJson(join(REPO_ROOT, "trackers", t.slug, "tracker.json")) as { related?: Array<{ slug: string }> };
    const wantNeighbours = [...new Set((cfg.related ?? []).map((x) => x.slug).filter((s) => published.has(s) && s !== t.slug))].sort();
    const gotNeighbours = (r.json.neighbours as Array<{ slug: string }>).map((n) => n.slug).sort();
    const wantHappenings = publicHappenings.filter((h) => publicMembers(h).some((m) => m.tracker === t.slug)).length;
    // One edge per end in this tracker (ON-12).
    const wantRelations = publicRelations.reduce((n, x) => n + (x.from.tracker === t.slug ? 1 : 0) + (x.to.tracker === t.slug ? 1 : 0), 0);
    const gotRelations = Array.isArray(r.json.relations) ? (r.json.relations as unknown[]).length : -1;
    if (JSON.stringify(wantNeighbours) !== JSON.stringify(gotNeighbours)) trackerProblems.push(`${t.slug} neighbours ${gotNeighbours} ≠ ${wantNeighbours}`);
    else if (r.json.total !== wantHappenings) trackerProblems.push(`${t.slug} happenings ${r.json.total} ≠ ${wantHappenings}`);
    else if (gotRelations !== wantRelations) trackerProblems.push(`${t.slug} relations ${gotRelations} ≠ ${wantRelations}`);
    else trackersOk++;
  }
  check(
    trackersOk === expectedTrackers.length,
    "get_tracker_graph neighbours, happenings and relations match tracker.json, ontology/happenings and ontology/relations for every tracker",
    trackerProblems.slice(0, 3).join("; ") || `${trackersOk}/${expectedTrackers.length}`,
  );

  const drafts = onDisk.filter((t) => t.status === "draft");
  if (drafts.length > 0) {
    const r = await call(client, "get_tracker_graph", { slug: drafts[0].slug });
    check(r.isError, `get_tracker_graph refuses the draft ${drafts[0].slug}`);
  }

  let happeningsOk = 0;
  const happeningProblems: string[] = [];
  for (const h of publicHappenings) {
    const r = await call(client, "get_happening", { id: h.id });
    if (!wellFormed(`get_happening ${h.id}`, r, { quiet: true })) continue;
    const want = publicMembers(h).map((m) => `${m.tracker}/${m.event}`).sort().join(",");
    const got = (r.json.events as Array<{ tracker: string; event: string }>).map((m) => `${m.tracker}/${m.event}`).sort().join(",");
    if (want === got) happeningsOk++;
    else happeningProblems.push(`${h.id}: ${got} ≠ ${want}`);
  }
  check(
    happeningsOk === publicHappenings.length,
    "get_happening returns each happening's published events",
    happeningProblems.slice(0, 3).join("; ") || `${happeningsOk}/${publicHappenings.length}`,
  );
  const hidden = diskHappenings.filter((h) => publicMembers(h).length < 2);
  if (hidden.length > 0) {
    const r = await call(client, "get_happening", { id: hidden[0].id });
    check(r.isError, `get_happening hides ${hidden[0].id} (fewer than two published trackers)`);
  }
  const first = publicHappenings[0];
  if (first) {
    const m = publicMembers(first)[0];
    const r = await call(client, "get_happening", { tracker: m.tracker, event: m.event });
    check(r.json?.id === first.id, "get_happening finds a happening by one of its events", `${m.tracker}/${m.event} → ${r.json?.id}`);
  }

  let entitiesOk = 0;
  const entityProblems: string[] = [];
  for (const [id, want] of entityMentions) {
    const r = await call(client, "get_entity", { query: id });
    if (!wellFormed(`get_entity ${id}`, r, { quiet: true })) continue;
    if (r.json.events === want.events && r.json.trackers.length === want.trackers.size) entitiesOk++;
    else entityProblems.push(`${id}: ${r.json.events} events/${r.json.trackers.length} trackers ≠ ${want.events}/${want.trackers.size}`);
  }
  check(
    entitiesOk === entityMentions.size,
    "get_entity event and tracker counts match ontology/event-entities for every named entity",
    entityProblems.slice(0, 3).join("; ") || `${entitiesOk}/${entityMentions.size}`,
  );
  const byName = await call(client, "get_entity", { query: "irán" });
  check(byName.json?.id === "Q794", "get_entity finds an entity by a Spanish label, accents ignored", `irán → ${byName.json?.id ?? byName.text.slice(0, 100)}`);
  const unknown = await call(client, "get_entity", { query: "no such entity anywhere" });
  check(unknown.isError && typeof unknown.json?.error === "string", "an unknown entity is a JSON error with isError");
}

/** A root that is not a Watchboard repository must stop the process, not serve empty data. */
async function smokeBadRoot(v: Variant): Promise<void> {
  const bad = join(tmpdir(), "watchboard-mcp-smoke-no-such-root");
  const child = spawn(v.command, v.args, {
    cwd: tmpdir(),
    env: { ...getDefaultEnvironment(), WATCHBOARD_ROOT: bad },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (c) => (stderr += String(c)));
  const code = await new Promise<number | null | "timeout">((done) => {
    const timer = setTimeout(() => {
      child.kill();
      done("timeout");
    }, 15_000);
    child.on("exit", (c) => {
      clearTimeout(timer);
      done(c);
    });
  });
  check(
    code !== 0 && code !== "timeout" && code !== null && stderr.includes("WATCHBOARD_ROOT"),
    `${v.name} exits non-zero with an invalid WATCHBOARD_ROOT`,
    `exit ${code}; ${stderr.trim().split("\n")[0]}`,
  );
}

async function main(): Promise<void> {
  const i = process.argv.indexOf("--variant");
  const wanted = i >= 0 ? [process.argv[i + 1]] : ["tsx", "dist"];
  console.log(`repo: ${REPO_ROOT}; ${expectedTrackers.length} trackers, ${expectedBreaking.length} breaking on disk`);
  check(expectedTrackers.length > 0, "trackers exist on disk");

  for (const key of wanted) {
    const v = VARIANTS[key];
    if (!v) {
      check(false, `known variant ${key}`, `use one of ${Object.keys(VARIANTS).join(", ")}`);
      continue;
    }
    if (!existsSync(v.args[v.args.length - 1])) {
      check(false, `${v.name} exists`, key === "dist" ? "run `npm run build` first" : "run `npm ci` first");
      continue;
    }
    await smokeVariant(v);
    await smokeBadRoot(v);
  }

  console.log(failures === 0 ? "\nMCP smoke test passed." : `\nMCP smoke test FAILED: ${failures} check(s).`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
