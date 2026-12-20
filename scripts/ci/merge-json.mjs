#!/usr/bin/env node
// Structural unions for hourly-scan rebase conflicts, so neither side's entries
// are lost (a whole-file --ours/--theirs silently drops the other side).
//   metrics-index : key = file, sort by timestamp, drop entries older than 90 days
//   by-id         : key = id; main's order first, then the job's new ids; job wins on a shared id
//   by-id-main-wins: same, but main wins on a shared id (social queue: the poster's
//                   "posted" status must never be overwritten by an older copy)
//   digests       : key = date + '::' + title, sort by date descending
//   event-entities: ontology/event-entities/{tracker}.json — three-way by event id: main's
//                   file plus the ids the job set or removed against the base (stage :1)
//   happenings    : ontology/happenings/{YYYY-MM}.json — three-way by happening id; a job
//                   happening that shares a member with one of main's is dropped (main wins,
//                   the next write-time pass or the weekly rebuild regroups it)
// Usage: merge-json.mjs <mode> <ours(main)> <theirs(job)> <out> [base]. Exit 2 on input of the wrong shape.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const [mode, oursPath, theirsPath, outPath, basePath] = process.argv.slice(2);
const read = p => JSON.parse(readFileSync(p, 'utf8'));
let main, job;
try { main = read(oursPath); job = read(theirsPath); } catch (e) { console.error(`merge-json: ${e.message}`); process.exit(2); }
// Ontology files (scripts/ontology/ingest-graph.ts writes them at ingestion):
// objects, not arrays, re-serialised in the writers' own one-line-per-entry format.
if (mode === 'event-entities' || mode === 'happenings') {
  let base = null;
  try { base = basePath && existsSync(basePath) ? read(basePath) : null; } catch { base = null; }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (mode === 'event-entities') {
    if (!main?.events || !job?.events || typeof main.events !== 'object' || typeof job.events !== 'object') { console.error('merge-json: not an event-entities file'); process.exit(2); }
    const baseEv = base?.events && typeof base.events === 'object' ? base.events : {};
    const out = { ...main.events };
    for (const [id, v] of Object.entries(job.events)) if (!same(baseEv[id], v)) out[id] = v;
    for (const id of Object.keys(baseEv)) if (!(id in job.events)) delete out[id];
    const lines = Object.keys(out).sort().map(id => `    ${JSON.stringify(id)}: ${JSON.stringify(out[id])}`);
    writeFileSync(outPath, `{\n  "version": 1,\n  "tracker": ${JSON.stringify(main.tracker)},\n  "catalog": ${JSON.stringify(main.catalog)},\n  "events": {\n${lines.join(',\n')}\n  }\n}\n`);
  } else {
    if (!Array.isArray(main?.happenings) || !Array.isArray(job?.happenings)) { console.error('merge-json: not a happenings month file'); process.exit(2); }
    const baseById = new Map((Array.isArray(base?.happenings) ? base.happenings : []).map(h => [h.id, h]));
    const jobById = new Map(job.happenings.map(h => [h.id, h]));
    const out = new Map(main.happenings.map(h => [h.id, h]));
    for (const id of baseById.keys()) if (!jobById.has(id)) out.delete(id);
    const owned = new Map();
    for (const h of out.values()) for (const m of h.members) owned.set(`${m.tracker}/${m.event}`, h.id);
    for (const [id, h] of jobById) {
      if (same(baseById.get(id), h)) continue;
      if (h.members.some(m => { const o = owned.get(`${m.tracker}/${m.event}`); return o && o !== id; })) continue;
      out.set(id, h);
      for (const m of h.members) owned.set(`${m.tracker}/${m.event}`, id);
    }
    const list = [...out.values()].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    writeFileSync(outPath, `{\n  "version": 1,\n  "month": ${JSON.stringify(main.month)},\n  "happenings": [\n${list.map(h => `    ${JSON.stringify(h)}`).join(',\n')}\n  ]\n}\n`);
  }
  process.exit(0);
}
if (!Array.isArray(main) || !Array.isArray(job)) { console.error('merge-json: both sides must be JSON arrays'); process.exit(2); }
const keyOf = { 'metrics-index': e => e.file, 'by-id': e => e.id, 'by-id-main-wins': e => e.id, digests: e => `${e.date}::${e.title}` }[mode];
if (!keyOf) { console.error(`merge-json: unknown mode ${mode}`); process.exit(2); }
const merged = new Map();
for (const e of main) merged.set(keyOf(e), e);
// Map keeps first-insertion order; job's value wins unless main must.
for (const e of job) if (mode !== 'by-id-main-wins' || !merged.has(keyOf(e))) merged.set(keyOf(e), e);
let out = [...merged.values()];
if (mode === 'metrics-index') {
  const cutoff = new Date(Date.now() - 90 * 86400000).toISOString();
  out = out.filter(e => e.timestamp >= cutoff).sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
}
if (mode === 'digests') out.sort((a, b) => String(b.date).localeCompare(String(a.date)));
writeFileSync(outPath, JSON.stringify(out, null, 2) + '\n');
