import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHARACTER_LIMIT, createStore, entityAnswer, happeningAnswer, trackerGraphAnswer } from "./lib.js";
import { ENTITY_PAGE_MIN_FACTS, entityPageIndexable } from "./graph.js";

function write(path: string, value: unknown): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
}

/**
 * Three trackers (one a draft) and the ontology files the graph reads:
 * alpha and bravo tell the same fact (hp_20260501_aaaaaa); the draft tells
 * another one with alpha, which must not surface.
 */
function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "wb-mcp-graph-"));
  const tracker = (slug: string, status: string, extra: Record<string, unknown> = {}) =>
    write(join(root, "trackers", slug, "tracker.json"), { slug, name: `${slug} tracker`, shortName: slug, domain: "conflict", status, ...extra });
  tracker("alpha", "active", {
    topics: ["armed-conflict"],
    related: [
      { slug: "bravo", relation: "parallel" },
      { slug: "draft-one", relation: "context" },
      { slug: "missing", relation: "context" },
    ],
  });
  tracker("bravo", "archived", { related: [{ slug: "alpha", relation: "parallel" }] });
  tracker("draft-one", "draft", { related: [{ slug: "alpha", relation: "context" }] });

  write(join(root, "ontology", "topics.json"), {
    version: 1,
    topics: [{ id: "armed-conflict", label: { en: "Armed conflict", es: "Conflicto armado", fr: "Conflit armé", pt: "Conflito armado" } }],
  });
  write(join(root, "ontology", "entities", "states.json"), {
    version: 1,
    kind: "state",
    entities: [
      { id: "Q794", kind: "state", labels: { en: "Iran", es: "Irán" }, aliases: { en: ["Islamic Republic of Iran"] } },
      { id: "Q1", kind: "state", labels: { en: "Georgia" } },
    ],
  });
  write(join(root, "ontology", "entities", "places.json"), {
    version: 1,
    kind: "place",
    entities: [
      { id: "Q2", kind: "place", labels: { en: "Georgia" }, description: "US state" },
      { id: "Q99", kind: "place", labels: { en: "Nowhere" } },
    ],
  });
  // Not a catalog file: must be ignored.
  write(join(root, "ontology", "entities", "overrides.json"), { entities: [{ id: "Q3", kind: "state", labels: { en: "Bogus" } }] });
  write(join(root, "ontology", "event-entities", "alpha.json"), {
    version: 1,
    tracker: "alpha",
    catalog: "x",
    events: {
      a1: { entities: ["Q794", "Q1", "Q2"] },
      a2: { entities: ["Q794"] },
      a3: { entities: ["Q794", "Q404"] },
    },
  });
  write(join(root, "ontology", "event-entities", "bravo.json"), {
    version: 1,
    tracker: "bravo",
    catalog: "x",
    events: { b1: { entities: ["Q794", "Q2"] } },
  });
  write(join(root, "ontology", "event-entities", "draft-one.json"), {
    version: 1,
    tracker: "draft-one",
    catalog: "x",
    events: { d1: { entities: ["Q794", "Q99"] } },
  });
  write(join(root, "ontology", "event-entities", "_summary.json"), { version: 1 });
  write(join(root, "ontology", "happenings", "2026-05.json"), {
    version: 1,
    month: "2026-05",
    happenings: [
      {
        id: "hp_20260501_aaaaaa",
        date: "2026-05-01",
        title: "Shared fact",
        members: [
          { tracker: "alpha", event: "a1", date: "2026-05-01", title: "Alpha tells it" },
          { tracker: "bravo", event: "b1", date: "2026-05-02", title: "Bravo tells it" },
        ],
        sources: [{ url: "https://example.org/a", name: "Example", tier: 2 }],
        articles: ["example.org/a"],
      },
      {
        id: "hp_20260503_bbbbbb",
        date: "2026-05-03",
        title: "Told by a draft",
        members: [
          { tracker: "alpha", event: "a2", date: "2026-05-03", title: "a2" },
          { tracker: "draft-one", event: "d1", date: "2026-05-03", title: "d1" },
        ],
        sources: [],
        articles: ["example.org/b"],
      },
    ],
  });
  write(join(root, "ontology", "happenings", "audit.json"), { pairs: [] });
  write(join(root, "ontology", "related-audit.json"), { pairs: [{ a: "alpha", b: "bravo", shared: 7 }] });
  return root;
}

test("get_tracker_graph: typed neighbours with evidence, topics, entities, shared happenings; no drafts", () => {
  const store = createStore(fixture());
  const answer = trackerGraphAnswer(store.loadGraph().graph, "alpha");
  assert.ok(answer.ok);
  const json = JSON.parse(answer.text);
  assert.deepEqual(json.neighbours, [
    { slug: "bravo", name: "bravo", relation: "parallel", evidence: { sharedArticles: 7, sharedHappenings: 1 } },
  ]);
  assert.deepEqual(json.topics, [{ id: "armed-conflict", label: "Armed conflict" }]);
  // Q404 is not in the catalog; Q794 is named by all three events.
  assert.deepEqual(
    json.topEntities.map((e: { id: string; events: number }) => [e.id, e.events]),
    [["Q794", 3], ["Q1", 1], ["Q2", 1]],
  );
  assert.equal(json.total, 1);
  assert.deepEqual(json.happenings, [
    { id: "hp_20260501_aaaaaa", date: "2026-05-01", title: "Shared fact", event: "a1", trackers: ["bravo"] },
  ]);
  assert.ok(answer.text.length <= CHARACTER_LIMIT);
});

test("get_tracker_graph: a draft or unknown slug is an error", () => {
  const { graph } = createStore(fixture()).loadGraph();
  assert.equal(trackerGraphAnswer(graph, "draft-one").ok, false);
  assert.equal(trackerGraphAnswer(graph, "nope").ok, false);
});

test("get_entity by id and by alias in any language, accents ignored", () => {
  const { graph, input } = createStore(fixture()).loadGraph();
  for (const q of ["Q794", "irán", "IRAN", "islamic republic of iran"]) {
    const answer = entityAnswer(graph, input.entities, q);
    assert.ok(answer.ok, q);
    const json = JSON.parse(answer.text);
    assert.equal(json.id, "Q794");
    // a1 and b1 are one fact (the happening), a2 and a3 one each; the draft's d1 does not count.
    assert.equal(json.events, 4);
    assert.equal(json.facts, 3);
    assert.deepEqual(json.trackers, [
      { slug: "alpha", name: "alpha", events: 3 },
      { slug: "bravo", name: "bravo", events: 1 },
    ]);
    assert.deepEqual(json.happenings.map((h: { id: string }) => h.id), ["hp_20260501_aaaaaa"]);
    assert.deepEqual(json.page, { indexable: false, minFacts: ENTITY_PAGE_MIN_FACTS, minTrackers: 2 });
  }
});

test("get_entity: an ambiguous name lists the candidates; unknown and unused entities are errors", () => {
  const { graph, input } = createStore(fixture()).loadGraph();
  const ambiguous = entityAnswer(graph, input.entities, "Georgia");
  assert.equal(ambiguous.ok, false);
  assert.ok(!ambiguous.ok && ambiguous.candidates?.length === 2);
  // Q99 is only named by the draft tracker; Q3 only appears in overrides.json.
  const unused = entityAnswer(graph, input.entities, "Q99");
  assert.ok(!unused.ok && /no event of a published tracker/.test(unused.error));
  assert.equal(entityAnswer(graph, input.entities, "Bogus").ok, false);
  assert.equal(entityAnswer(graph, input.entities, "Atlantis").ok, false);
});

test("get_happening by id or by one of its events; draft members and draft-only facts are gone", () => {
  const { graph } = createStore(fixture()).loadGraph();
  const byId = happeningAnswer(graph, { id: "hp_20260501_aaaaaa" });
  const byEvent = happeningAnswer(graph, { tracker: "bravo", event: "b1" });
  assert.ok(byId.ok && byEvent.ok);
  assert.equal(byId.text, byEvent.text);
  const json = JSON.parse(byId.text);
  assert.deepEqual(json.events.map((e: { tracker: string }) => e.tracker), ["alpha", "bravo"]);
  // Q794 is named by both members, the Georgia place by both, the Georgia state by alpha only.
  assert.deepEqual(json.entities.map((e: { id: string }) => e.id), ["Q794", "Q2", "Q1"]);
  assert.deepEqual(json.sources, [{ url: "https://example.org/a", name: "Example", tier: 2 }]);
  // With its draft member dropped, the second happening has one tracker left and is not a shared fact.
  assert.equal(happeningAnswer(graph, { id: "hp_20260503_bbbbbb" }).ok, false);
  assert.equal(happeningAnswer(graph, { tracker: "alpha", event: "a3" }).ok, false);
  assert.equal(happeningAnswer(graph, {}).ok, false);
});

test("entity page threshold: facts and trackers both required", () => {
  assert.equal(entityPageIndexable({ facts: ENTITY_PAGE_MIN_FACTS, trackers: 2 }), true);
  assert.equal(entityPageIndexable({ facts: ENTITY_PAGE_MIN_FACTS - 1, trackers: 5 }), false);
  assert.equal(entityPageIndexable({ facts: 500, trackers: 1 }), false);
});

test("the graph is cached for a minute and rebuilt after", () => {
  const store = createStore(fixture());
  const first = store.loadGraph(1_000);
  assert.equal(store.loadGraph(30_000), first);
  assert.notEqual(store.loadGraph(1_000 + 61_000), first);
});

test("a repository without ontology files answers with an empty graph, not a crash", () => {
  const root = mkdtempSync(join(tmpdir(), "wb-mcp-graph-empty-"));
  write(join(root, "trackers", "solo", "tracker.json"), { slug: "solo", name: "Solo", shortName: "Solo", domain: "x", status: "active" });
  const { graph } = createStore(root).loadGraph();
  const answer = trackerGraphAnswer(graph, "solo");
  assert.ok(answer.ok);
  assert.deepEqual(JSON.parse(answer.text).neighbours, []);
});
