import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  boundedList,
  pausedOf,
  boundedObject,
  createStore,
  filterTrackers,
  isSafeSlug,
  isWatchboardRoot,
  loadEventTypeResolver,
  normalizeRawType,
  resolveRepoRoot,
} from "./lib.js";

function write(path: string, value: unknown): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
}

/** A miniature repo: trackers/<slug>/tracker.json + data/, plus mcp/dist/. */
function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "wb-mcp-"));
  const tracker = (slug: string, status = "active") =>
    write(join(root, "trackers", slug, "tracker.json"), { slug, name: slug, shortName: slug, domain: "conflict", status });
  tracker("alpha");
  tracker("zulu");
  tracker("hidden", "draft");
  // alpha sorts first but only has old matches; zulu has the newest one.
  write(join(root, "trackers", "alpha", "data", "events", "2026-01-01.json"), [
    { id: "a1", year: "2026", title: "Ceasefire talks open", type: "diplomacy", detail: "", sources: [] },
    { id: "a2", year: "2026", title: "Ceasefire collapses", type: "diplomacy", detail: "", sources: [] },
  ]);
  write(join(root, "trackers", "alpha", "data", "events", "2026-06-01.json"), [
    // Free-text date that would sort wrongly as a string; the partition day is what counts.
    { id: "a3", date: "Jun 1, 2026", year: "2026", title: "Second ceasefire", type: "diplomacy", detail: "", sources: [] },
  ]);
  write(join(root, "trackers", "zulu", "data", "events", "2026-12-07.json"), [
    { id: "z1", year: "2026", title: "Unrelated", type: "strike", detail: "", sources: [] },
    { id: "z2", year: "2026", title: "Truce", type: "diplomacy", detail: "A CEASEFIRE is announced", sources: [] },
  ]);
  write(join(root, "trackers", "hidden", "data", "events", "2026-12-08.json"), [
    { id: "h1", year: "2026", title: "Ceasefire in a draft", type: "diplomacy", detail: "", sources: [] },
  ]);
  write(join(root, "trackers", "zulu", "data", "kpis.json"), "{ not json");
  mkdirSync(join(root, "mcp", "dist"), { recursive: true });
  return root;
}

test("resolveRepoRoot walks up from mcp/dist to the repository root", () => {
  const root = fixture();
  // The compiled server lives in mcp/dist; the old resolve(__dirname, "..") gave mcp/.
  assert.equal(resolveRepoRoot({ startDirs: [join(root, "mcp", "dist")] }), root);
  assert.equal(resolveRepoRoot({ startDirs: [join(root, "mcp")] }), root);
});

test("resolveRepoRoot tries later start directories when the first has no repo above it", () => {
  const root = fixture();
  const elsewhere = mkdtempSync(join(tmpdir(), "wb-elsewhere-"));
  assert.equal(resolveRepoRoot({ startDirs: [elsewhere, join(root, "mcp")] }), root);
});

test("resolveRepoRoot honours a valid WATCHBOARD_ROOT and rejects an invalid one", () => {
  const root = fixture();
  const elsewhere = mkdtempSync(join(tmpdir(), "wb-elsewhere-"));
  assert.equal(resolveRepoRoot({ override: root, startDirs: [elsewhere] }), root);
  // An invalid override is an error even when a valid root is reachable: no silent fallback.
  assert.throws(
    () => resolveRepoRoot({ override: elsewhere, startDirs: [join(root, "mcp")] }),
    /WATCHBOARD_ROOT=.* is not a Watchboard repository/,
  );
});

test("resolveRepoRoot fails with a clear message when no root exists", () => {
  const elsewhere = mkdtempSync(join(tmpdir(), "wb-elsewhere-"));
  assert.throws(() => resolveRepoRoot({ startDirs: [elsewhere] }), /set WATCHBOARD_ROOT/);
});

test("a trackers/ directory without tracker.json files is not a root", () => {
  const dir = mkdtempSync(join(tmpdir(), "wb-empty-"));
  mkdirSync(join(dir, "trackers", "nothing"), { recursive: true });
  assert.equal(isWatchboardRoot(dir), false);
});

test("searchEvents is newest first across trackers, then stops at the limit", () => {
  const store = createStore(fixture());
  const hits = store.searchEvents("ceasefire", undefined, 10);
  assert.deepEqual(
    hits.map((e) => e.id),
    ["z2", "a3", "a1", "a2"],
  );
  assert.equal(hits[0].tracker, "zulu");
  assert.deepEqual(
    store.searchEvents("ceasefire", undefined, 2).map((e) => e.id),
    ["z2", "a3"],
  );
});

test("searchEvents skips drafts and fills a missing date from the partition", () => {
  const store = createStore(fixture());
  const hits = store.searchEvents("ceasefire", undefined, 10);
  assert.ok(!hits.some((e) => e.tracker === "hidden"));
  assert.equal(hits.find((e) => e.id === "z2")?.date, "2026-12-07");
  assert.equal(hits.find((e) => e.id === "a3")?.date, "Jun 1, 2026");
});

test("a file that does not parse is reported, not silently treated as empty", () => {
  const reported: string[] = [];
  const store = createStore(fixture(), (file) => reported.push(file));
  assert.deepEqual(store.loadTrackerKpis("zulu"), []);
  assert.equal(reported.length, 1);
  assert.match(reported[0], /zulu[\\/]data[\\/]kpis\.json$/);
});

test("slugs that could escape trackers/ are rejected", () => {
  assert.equal(isSafeSlug("../../etc"), false);
  assert.equal(isSafeSlug("a/b"), false);
  assert.equal(isSafeSlug("gaza-war"), true);
  assert.equal(createStore(fixture()).loadTrackerConfig("../trackers/alpha"), undefined);
});

test("boundedList returns everything when it fits", () => {
  const out = JSON.parse(boundedList("items", [1, 2, 3], { tracker: "x" }));
  assert.deepEqual(out, { tracker: "x", total: 3, returned: 3, truncated: false, items: [1, 2, 3] });
});

test("boundedList cuts at item boundaries and stays valid JSON under the limit", () => {
  const items = Array.from({ length: 500 }, (_, i) => ({ id: i, text: "x".repeat(200) }));
  const text = boundedList("items", items, {}, { limit: 10_000, hint: "narrow it" });
  assert.ok(text.length <= 10_000, `${text.length} chars`);
  const out = JSON.parse(text);
  assert.equal(out.truncated, true);
  assert.equal(out.total, 500);
  assert.equal(out.returned, out.items.length);
  assert.ok(out.returned > 0 && out.returned < 500);
  assert.equal(out.hint, "narrow it");
  // Maximal: one more item would not have fitted.
  const oneMore = JSON.stringify({ ...out, returned: out.returned + 1, items: items.slice(0, out.returned + 1) });
  assert.ok(oneMore.length > 10_000);
});

test("boundedList reports a caller-applied limit as truncation", () => {
  const out = JSON.parse(boundedList("items", [1, 2], {}, { total: 35 }));
  assert.equal(out.total, 35);
  assert.equal(out.returned, 2);
  assert.equal(out.truncated, true);
});

test("boundedObject withholds an oversized object as valid JSON", () => {
  const out = JSON.parse(boundedObject({ big: "x".repeat(100) }, 50));
  assert.equal(out.truncated, true);
  assert.match(out.error, /exceeded 50 characters/);
});

// ── Event-type vocabulary (ON-01) ──

function withVocabulary(root: string): string {
  write(join(root, "ontology", "event-types.json"), {
    types: [{ id: "diplomacy.talks" }, { id: "conflict.assault" }, { id: "other" }],
    groups: [{ id: "diplomacy" }, { id: "conflict" }, { id: "other" }],
    aliases: { diplomacy: "diplomacy.talks", strike: "conflict.assault", "peace talks": "diplomacy" },
  });
  return root;
}

test("normalizeRawType matches src/lib/ontology/event-types.ts (same cases as its test)", () => {
  assert.equal(normalizeRawType("  Diplomatic  "), "diplomatic");
  assert.equal(normalizeRawType("Peace\t Talks"), "peace talks");
  assert.equal(normalizeRawType("MILITARY-OP"), "military-op");
});

test("events carry the vocabulary typeId next to the raw type", () => {
  const store = createStore(withVocabulary(fixture()));
  const events = store.loadTrackerEvents("zulu", 10);
  assert.deepEqual(
    events.map((e) => [e.id, e.type, e.typeId]),
    [
      ["z1", "strike", "conflict.assault"],
      ["z2", "diplomacy", "diplomacy.talks"],
    ],
  );
  const hit = store.searchEvents("ceasefire", "zulu", 5)[0];
  assert.equal(hit.typeId, "diplomacy.talks");
});

test("the resolver is case-insensitive, accepts type ids and group aliases, and falls back to other", () => {
  const resolve = loadEventTypeResolver(withVocabulary(fixture()));
  assert.ok(resolve);
  assert.equal(resolve(" STRIKE "), "conflict.assault");
  assert.equal(resolve("Peace Talks"), "diplomacy");
  assert.equal(resolve("conflict.assault"), "conflict.assault");
  assert.equal(resolve("never-seen"), "other");
  assert.equal(resolve("constructor"), "other");
  assert.equal(resolve(undefined), "other");
});

test("without a vocabulary file events are returned unchanged", () => {
  const store = createStore(fixture());
  assert.equal(loadEventTypeResolver(fixture()), null);
  assert.equal("typeId" in store.loadTrackerEvents("zulu", 10)[0], false);
});

test("filterTrackers drops drafts and filters by domain, status and topic", () => {
  const base = { name: "n", shortName: "s", description: "d" };
  const configs = [
    { ...base, slug: "a", domain: "conflict", status: "active" as const, topics: ["armed-conflict", "nuclear-weapons"] },
    { ...base, slug: "b", domain: "conflict", status: "archived" as const, topics: ["armed-conflict"] },
    { ...base, slug: "c", domain: "science", status: "active" as const },
    { ...base, slug: "d", domain: "conflict", status: "draft" as const, topics: ["nuclear-weapons"] },
  ];
  const slugs = (f: Parameters<typeof filterTrackers>[1]) => filterTrackers(configs, f).map((t) => t.slug);
  assert.deepEqual(slugs({}), ["a", "b", "c"]);
  assert.deepEqual(slugs({ topic: "nuclear-weapons" }), ["a"]);
  assert.deepEqual(slugs({ topic: "armed-conflict", status: "archived" }), ["b"]);
  assert.deepEqual(slugs({ domain: "science", topic: "armed-conflict" }), []);
});

test("loadTrackerEvents and countEvents include what a topic had before its daily files", () => {
  const root = mkdtempSync(join(tmpdir(), "wb-mcp-tl-"));
  const data = join(root, "trackers", "old", "data");
  mkdirSync(join(data, "events"), { recursive: true });
  writeFileSync(join(root, "trackers", "old", "tracker.json"), JSON.stringify({ slug: "old", name: "Old", shortName: "Old", status: "active", frozen: { since: "2026-12-15", reason: "Prune: no event in 88 days" } }));
  const ev = (id: string, year: string, extra = {}) => ({ id, year, title: id, type: "x", detail: "needle", sources: [], ...extra });
  writeFileSync(join(data, "events", "2026-12-24.json"), JSON.stringify([ev("today", "Dec 24, 2026", { status: "unverified" })]));
  writeFileSync(join(data, "timeline.json"), JSON.stringify([{ era: "A", events: [ev("first", "1916"), ev("second", "1917")] }]));
  const store = createStore(root);
  assert.equal(store.countEvents("old"), 3);
  assert.deepEqual(store.loadTrackerEvents("old", 10).map((e) => e.id), ["today", "second", "first"]);
  assert.deepEqual(store.loadTrackerEvents("old", 2, 1).map((e) => e.id), ["second", "first"]);
  assert.equal(store.loadTrackerEvents("old", 1)[0].status, "unverified");
  assert.deepEqual(store.searchEvents("needle", undefined, 10).map((e) => e.id), ["today", "second", "first"]);
  assert.deepEqual(pausedOf(store.loadTrackerConfig("old")!), { paused: true, pausedSince: "2026-12-15", pausedReason: "no event in 88 days" });
});
