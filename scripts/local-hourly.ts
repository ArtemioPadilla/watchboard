/**
 * local-hourly.ts
 *
 * Local orchestrator for the Watchboard hourly breaking-news pipeline.
 * Replaces the GitHub Actions workflow with a local cron job using Bedrock.
 *
 * Pipeline:
 * 1. git pull --rebase, then the scan state from state/light-scan and
 *    state/hourly-scan (ADR-0005: it is not on main)
 * 2. RSS poll (hourly-scan.ts)
 * 3. Pre-filter + dedup (inline)
 * 4. AI triage via Bedrock Sonnet
 * 5. For each tracker update: AI data update via Bedrock
 * 6. Validate JSON (Zod)
 * 7. Write digests + tweet text
 * 8. git commit + push (trackers), then the heavy scan's state to state/hourly-scan
 * 9. Trigger deploy workflow
 *
 * Usage: npx tsx scripts/local-hourly.ts
 */

import { execSync, spawnSync } from 'child_process';
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import {
  BedrockRuntimeClient,
  InvokeModelCommand,
} from '@aws-sdk/client-bedrock-runtime';
import {
  type Candidate,
  type ActionPlan,
  PATHS,
  loadManifest,
  saveManifest,
} from './hourly-types.js';
import {
  buildTriagePrompt,
  parseTriageResponse,
  buildActionPlan,
  collectRecentEventTitles,
} from './hourly-triage.js';
import {
  validateThumbnail,
  resolveSourceUrl,
  safeFetchText,
  ThumbnailDeduplicator,
} from './thumbnail-utils.js';
import { defaultDeps, pull as pullState, push as pushState, type StateName } from './ci/state-branch.js';

// --- Constants ---

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// Bedrock uses its own inference-profile ids, not the public model names, so
// this cannot read CLAUDE_MODEL. Overridable via BEDROCK_MODEL; the default is
// left as-is on purpose — an id that does not exist in the account fails only
// at call time, so changing it needs a check against the caller's Bedrock
// access, not a guess from here.
const BEDROCK_MODEL = process.env.BEDROCK_MODEL || 'us.anthropic.claude-sonnet-4-20250514-v1:0';
const BEDROCK_REGION = process.env.AWS_REGION || 'us-east-1';
const MAX_TRIAGE_TOKENS = 2048;
const MAX_UPDATE_TOKENS = 4096;
const CANDIDATES_PATH = '/tmp/hourly-candidates.json';
const ACTION_PLAN_PATH = '/tmp/hourly-action-plan.json';
/**
 * The scan state this script reads, and the one it writes (ADR-0004 /
 * ADR-0005). It does the heavy scan's job, so it pushes the heavy scan's
 * branch (heavy-state.json, heavy-triage.json) and only that one: state.json,
 * the pending queue, the triage log and alerts.json are the light scan's
 * (state/light-scan), telegram-sent.json is telegram-notify's
 * (state/telegram). The push is lease-guarded, so a CI heavy run that
 * pushed in between is never overwritten; this run's state is then refused.
 */
const STATE_READ: StateName[] = ['light-scan', 'hourly-scan'];
const STATE_WRITTEN: StateName = 'hourly-scan';

// --- Bedrock Client ---

const bedrock = new BedrockRuntimeClient({ region: BEDROCK_REGION });

async function callBedrock(prompt: string, maxTokens: number): Promise<string> {
  const body = JSON.stringify({
    anthropic_version: 'bedrock-2023-05-31',
    max_tokens: maxTokens,
    messages: [{ role: 'user', content: prompt }],
  });

  const command = new InvokeModelCommand({
    modelId: BEDROCK_MODEL,
    contentType: 'application/json',
    accept: 'application/json',
    body: new TextEncoder().encode(body),
  });

  const response = await bedrock.send(command);
  const responseBody = JSON.parse(new TextDecoder().decode(response.body));
  const text = responseBody?.content?.[0]?.text;
  if (typeof text !== 'string') {
    throw new Error('Unexpected Bedrock response shape: ' + JSON.stringify(responseBody).slice(0, 200));
  }
  return text;
}

// --- Helpers ---

function log(msg: string) {
  console.log(`[local-hourly] ${new Date().toISOString()} ${msg}`);
}

function run(cmd: string, opts: { cwd?: string; timeout?: number } = {}): string {
  try {
    return execSync(cmd, {
      cwd: opts.cwd || ROOT,
      encoding: 'utf8',
      timeout: opts.timeout || 60_000,
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
  } catch (err: any) {
    const stderr = err.stderr?.toString()?.trim() || '';
    const stdout = err.stdout?.toString()?.trim() || '';
    throw new Error(`Command failed: ${cmd}\nstdout: ${stdout}\nstderr: ${stderr}`);
  }
}

// --- Step 1: Git pull ---

function gitPull(): boolean {
  try {
    // Stash any dirty state (e.g. state.json from previous run) before pull
    try { run('git stash --include-untracked'); } catch {}
    run('git pull --rebase origin main');
    // Restore stashed changes
    try { run('git stash pop'); } catch {}
    log('Git pull successful');
    return true;
  } catch (err: any) {
    log(`Git pull failed: ${err.message}`);
    // Try to abort rebase if stuck
    try { run('git rebase --abort'); } catch {}
    // Try to restore stash
    try { run('git stash pop'); } catch {}
    return false;
  }
}

// --- Step 2: RSS Poll ---

async function rssPoll(): Promise<Candidate[]> {
  log('Running RSS poll...');
  try {
    run('npx tsx scripts/hourly-scan.ts', { timeout: 120_000 });
  } catch (err: any) {
    log(`RSS poll failed: ${err.message}`);
    return [];
  }

  if (!existsSync(CANDIDATES_PATH)) {
    log('No candidates file produced');
    return [];
  }

  const candidates: Candidate[] = JSON.parse(readFileSync(CANDIDATES_PATH, 'utf8'));
  log(`RSS poll found ${candidates.length} candidates`);
  return candidates;
}

// --- Step 3: Pre-filter + dedup ---

function preFilter(candidates: Candidate[]): Candidate[] {
  // Collect recent event titles for dedup
  const recentTitles = new Set<string>();
  const context = collectRecentEventTitles(3);
  for (const titles of context.values()) {
    for (const t of titles) recentTitles.add(t.toLowerCase().trim());
  }

  const seen = new Set<string>();
  const filtered: Candidate[] = [];

  for (const c of candidates) {
    const titleLower = (c.title || '').toLowerCase().trim();
    if (recentTitles.has(titleLower)) continue;
    const titleKey = titleLower.substring(0, 60);
    if (seen.has(titleKey)) continue;
    seen.add(titleKey);
    filtered.push(c);
  }

  // Sort: matched tracker first, then by timestamp desc
  filtered.sort((a, b) => {
    if (a.matchedTracker && !b.matchedTracker) return -1;
    if (!a.matchedTracker && b.matchedTracker) return 1;
    return (b.timestamp || '').localeCompare(a.timestamp || '');
  });

  const capped = filtered.slice(0, 30);
  log(`Pre-filter: ${candidates.length} -> ${capped.length} candidates`);

  // Write filtered candidates back
  writeFileSync(CANDIDATES_PATH, JSON.stringify(capped, null, 2));
  return capped;
}

// --- Step 4: AI Triage ---

async function aiTriage(candidates: Candidate[]): Promise<ActionPlan> {
  if (candidates.length === 0) {
    return { updates: [], newTrackers: [], scannedAt: new Date().toISOString(), candidateCount: 0, discardedCount: 0 };
  }

  const context = collectRecentEventTitles(3);
  const prompt = buildTriagePrompt(candidates, context);

  log(`Calling Bedrock for triage (${candidates.length} candidates)...`);
  const rawResponse = await callBedrock(prompt, MAX_TRIAGE_TOKENS);

  const triageResults = parseTriageResponse(rawResponse);
  if (triageResults.length === 0) {
    log('WARNING: Triage returned no parseable results');
    log('Raw response: ' + rawResponse.slice(0, 500));
  }

  const plan = buildActionPlan(candidates, triageResults);
  writeFileSync(ACTION_PLAN_PATH, JSON.stringify(plan, null, 2));
  log(`Triage: ${plan.updates.length} updates, ${plan.newTrackers.length} new trackers, ${plan.discardedCount} discarded`);
  return plan;
}

// --- Step 5: Data Updates ---

function loadSchemasCondensed(): string {
  // Same condensed schema from the GitHub workflow
  return `# Watchboard Schema Reference (condensed)
# TimelineEventSchema fields:
#   id: string (kebab-case)
#   year: string (coerced) — format: "Mon DD, YYYY" e.g. "Apr 13, 2026"
#   title: string
#   type: string
#   active?: boolean
#   detail: string
#   sources: Array<{name: string, tier: 1|2|3|4, url?: string, pole?: "western"|"middle_eastern"|"eastern"|"international"}>
#   media?: Array<{type: "image"|"video"|"article", url: string, caption?: string, source?: string, thumbnail?: string}>
#   confidence?: "high"|"medium"|"low"
#   eventConfidence?: "verified"|"official_claim"|"disputed"|"unverified"
#   lastUpdated?: string

# MapPointSchema fields:
#   id: string, lon: number, lat: number, cat: string, label: string, sub: string
#   tier: 1|2|3|4, date: string (YYYY-MM-DD, no future dates)
#   lastUpdated?: string

# MapLineSchema fields:
#   id: string, from: [lon,lat], to: [lon,lat], cat: string, label: string
#   date: string (YYYY-MM-DD, no future dates)
#   weaponType?: string, time?: string (HH:MM)
#   RULE: if cat is "strike" or "retaliation", weaponType AND time are REQUIRED

# KpiSchema fields:
#   id: string, label: string, value: string, color: "red"|"amber"|"blue"|"green"
#   source: string, contested: boolean
#   lastUpdated?: string`;
}

const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

/**
 * Extract og:image or twitter:image from HTML string.
 * Handles both attribute orders and single-line HTML.
 */
function extractOgImage(html: string): string | null {
  // Try multiple patterns — sites vary in attribute order
  const patterns = [
    /property=["']og:image["']\s+content=["']([^"']+)["']/i,
    /content=["']([^"']+)["']\s+property=["']og:image["']/i,
    /property=["']og:image["'][^>]*content=["']([^"']+)["']/i,
    /content=["']([^"']+)["'][^>]*property=["']og:image["']/i,
    /name=["']twitter:image(?::src)?["']\s+content=["']([^"']+)["']/i,
    /content=["']([^"']+)["']\s+name=["']twitter:image(?::src)?["']/i,
    /name=["']twitter:image(?::src)?["'][^>]*content=["']([^"']+)["']/i,
    /content=["']([^"']+)["'][^>]*name=["']twitter:image(?::src)?["']/i,
    /"image"\s*:\s*\[?\s*\{[^}]*"url"\s*:\s*"([^"]+)"/i, // JSON-LD schema.org
  ];
  for (const pat of patterns) {
    const match = html.match(pat);
    if (match?.[1] && match[1].startsWith('http')) return match[1];
  }
  return null;
}

/**
 * Cascading thumbnail extraction with validation.
 *
 * Pipeline:
 * 1. Resolve source URL (Google News blobs → real article)
 * 2. Extract og:image via multiple methods
 * 3. Validate extracted thumbnail (blocklist, path patterns, hotlink)
 * 4. Return null instead of garbage (null > trash)
 */
async function extractThumbnail(url: string, dedup?: ThumbnailDeduplicator): Promise<string | null> {
  // Step 0: Resolve Google News and other opaque URLs
  const resolvedUrl = await resolveSourceUrl(url);
  const fetchUrl = resolvedUrl !== url ? resolvedUrl : url;
  if (resolvedUrl !== url) {
    log(`  Resolved Google News URL → ${resolvedUrl.substring(0, 80)}`);
  }

  let candidate: string | null = null;

  // Method 1: Direct fetch with real browser User-Agent
  // (SSRF-safe native fetch — scheme allowlist, private-IP blocklist,
  //  capped redirects, AbortSignal timeout. See thumbnail-utils.ts.)
  {
    const html = await safeFetchText(fetchUrl, {
      timeoutMs: 8_000,
      headers: { 'User-Agent': BROWSER_UA, 'Accept': 'text/html' },
    });
    if (html) candidate = extractOgImage(html);
  }

  // Method 2: Google AMP/cache version
  if (!candidate) {
    try {
      const domain = new URL(fetchUrl).hostname.replace('www.', '');
      const ampUrl = `https://www.google.com/amp/s/${domain}${new URL(fetchUrl).pathname}`;
      const html = await safeFetchText(ampUrl, {
        timeoutMs: 6_000,
        headers: { 'User-Agent': BROWSER_UA },
      });
      if (html) candidate = extractOgImage(html);
    } catch {}
  }

  // Method 3: Try oembed endpoint
  if (!candidate) {
    try {
      const oembedUrl = `https://noembed.com/embed?url=${encodeURIComponent(fetchUrl)}`;
      const json = await safeFetchText(oembedUrl, { timeoutMs: 5_000 });
      if (json) {
        const data = JSON.parse(json);
        if (data.thumbnail_url) candidate = data.thumbnail_url;
      }
    } catch {}
  }

  // No candidate found at all
  if (!candidate) {
    return null;
  }

  // Step 3: Validate the extracted thumbnail
  const validation = await validateThumbnail(candidate);
  if (!validation.url) {
    log(`  Rejected thumbnail: ${validation.rejectedReason} — ${candidate.substring(0, 80)}`);
    return null;
  }

  // Step 4: Dedup check (optional, catches repeated generic images)
  if (dedup) {
    const dedupResult = dedup.check(candidate);
    if (!dedupResult.valid) {
      log(`  Rejected thumbnail (dedup): ${dedupResult.reason} — ${candidate.substring(0, 80)}`);
      return null;
    }
  }

  return candidate;
}

async function prefetchMedia(sources: string[]): Promise<Array<{url: string; thumbnail: string; source: string}>> {
  const results: Array<{url: string; thumbnail: string; source: string}> = [];
  const dedup = new ThumbnailDeduplicator(3);

  for (const articleUrl of sources.slice(0, 5)) {
    try {
      const thumbnail = await extractThumbnail(articleUrl, dedup);
      const sourceName = new URL(articleUrl).hostname.replace('www.', '');
      // Only include if we got a valid thumbnail
      if (thumbnail) {
        results.push({ url: articleUrl, thumbnail, source: sourceName });
      } else {
        // Still include the source but without a thumbnail
        results.push({ url: articleUrl, thumbnail: '', source: sourceName });
      }
    } catch {
      results.push({ url: articleUrl, thumbnail: '', source: 'unknown' });
    }
  }

  return results;
}

interface DataUpdateResult {
  eventsFile: string;
  events: any[];
  meta: { heroHeadline: string; lastUpdated: string };
  mapPoints?: any[];
  kpis?: any[];
  sections: string[];
}

async function updateTrackerData(
  tracker: string,
  updateData: { events: Array<{ summary: string; sources: string[]; timestamp: string }> },
): Promise<DataUpdateResult | null> {
  const trackerDir = join(ROOT, 'trackers', tracker);
  const configPath = join(trackerDir, 'tracker.json');

  if (!existsSync(configPath)) {
    log(`Tracker ${tracker} not found — skipping`);
    return null;
  }

  const config = readFileSync(configPath, 'utf8');
  const allSources = updateData.events.flatMap(e => e.sources);
  const media = await prefetchMedia(allSources);
  const today = new Date().toISOString().split('T')[0];
  const schemas = loadSchemasCondensed();

  // Read existing events for today to avoid duplicates
  const eventsFile = join(trackerDir, 'data', 'events', `${today}.json`);
  let existingEvents: any[] = [];
  if (existsSync(eventsFile)) {
    try { existingEvents = JSON.parse(readFileSync(eventsFile, 'utf8')); } catch {}
  }

  const prompt = `You are updating the Watchboard tracker "${tracker}" with breaking news events.

SCHEMA REFERENCE:
${schemas}

TRACKER CONFIG:
${config}

EXISTING EVENTS TODAY (do NOT duplicate these):
${JSON.stringify(existingEvents.map(e => ({ id: e.id, title: e.title })), null, 2)}

TRIAGE DATA:
${JSON.stringify(updateData, null, 2)}

PRE-FETCHED MEDIA (use these directly):
${JSON.stringify(media, null, 2)}

Respond with ONLY valid JSON (no markdown fences), in this exact format:
{
  "events": [
    {
      "id": "kebab-case-unique-id",
      "year": "${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}",
      "title": "...",
      "type": "update",
      "detail": "...",
      "sources": [{"name": "...", "tier": 1, "url": "...", "pole": "western"}],
      "media": [{"type": "image", "url": "...", "caption": "...", "source": "...", "thumbnail": "..."}],
      "confidence": "medium",
      "eventConfidence": "verified"
    }
  ],
  "meta": {
    "heroHeadline": "Short headline for the tracker hero section",
    "lastUpdated": "${new Date().toISOString()}"
  },
  "sections": ["events", "meta"]
}

Rules:
- IDs must be unique kebab-case, not matching any existing event IDs
- year MUST be a string like "Apr 13, 2026"
- Every source MUST have name, tier (1-4), url, and pole
- No future dates (today is ${today})
- media should use the pre-fetched thumbnails
- Only include sections you actually modified`;

  log(`Calling Bedrock for ${tracker} data update...`);
  try {
    const rawResponse = await callBedrock(prompt, MAX_UPDATE_TOKENS);

    // Parse JSON from response
    let text = rawResponse.trim();
    const fenceMatch = text.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/);
    if (fenceMatch) text = fenceMatch[1].trim();

    const braceStart = text.indexOf('{');
    const braceEnd = text.lastIndexOf('}');
    if (braceStart === -1 || braceEnd <= braceStart) {
      log(`Failed to parse update response for ${tracker}`);
      return null;
    }

    const result: DataUpdateResult = JSON.parse(text.slice(braceStart, braceEnd + 1));
    result.eventsFile = eventsFile;
    return result;
  } catch (err: any) {
    log(`Data update failed for ${tracker}: ${err.message}`);
    return null;
  }
}

function writeTrackerUpdate(tracker: string, result: DataUpdateResult): string[] {
  const trackerDir = join(ROOT, 'trackers', tracker);
  const dataDir = join(trackerDir, 'data');
  const eventsDir = join(dataDir, 'events');
  const sections: string[] = [];

  // Write events
  if (result.events && result.events.length > 0) {
    mkdirSync(eventsDir, { recursive: true });
    let existing: any[] = [];
    if (existsSync(result.eventsFile)) {
      try { existing = JSON.parse(readFileSync(result.eventsFile, 'utf8')); } catch {}
    }
    if (!Array.isArray(existing)) existing = [];

    // Merge by ID
    const existingIds = new Set(existing.map((e: any) => e.id));
    const newEvents = result.events.filter((e: any) => !existingIds.has(e.id));
    const merged = [...existing, ...newEvents];
    writeFileSync(result.eventsFile, JSON.stringify(merged, null, 2));
    sections.push('events');
    log(`  Wrote ${newEvents.length} new events to ${tracker}`);
  }

  // Update meta
  if (result.meta) {
    const metaPath = join(dataDir, 'meta.json');
    let meta: any = {};
    if (existsSync(metaPath)) {
      try { meta = JSON.parse(readFileSync(metaPath, 'utf8')); } catch {}
    }
    if (result.meta.heroHeadline) {
      meta.heroHeadline = result.meta.heroHeadline;
      meta.provenance = { method: 'llm', model: 'claude', generatedAt: new Date().toISOString(), pipeline: 'local-hourly' };
    }
    meta.lastUpdated = result.meta.lastUpdated || new Date().toISOString();
    writeFileSync(metaPath, JSON.stringify(meta, null, 2));
    sections.push('meta');
  }

  // Update update-log
  const logPath = join(dataDir, 'update-log.json');
  let updateLog: any = { lastRun: '', sections: {} };
  if (existsSync(logPath)) {
    try { updateLog = JSON.parse(readFileSync(logPath, 'utf8')); } catch {}
  }
  updateLog.lastRun = new Date().toISOString();
  for (const s of sections) {
    updateLog.sections[s] = { lastRun: updateLog.lastRun, status: 'updated' };
  }
  writeFileSync(logPath, JSON.stringify(updateLog, null, 2));

  return sections;
}

// --- Step 6: Validate ---

function validateTrackerJSON(tracker: string): boolean {
  const dataDir = join(ROOT, 'trackers', tracker, 'data');
  const files = [
    ...readdirSync(join(dataDir, 'events')).filter(f => f.endsWith('.json')).map(f => join(dataDir, 'events', f)),
    join(dataDir, 'meta.json'),
    join(dataDir, 'kpis.json'),
  ].filter(f => existsSync(f));

  for (const f of files) {
    try {
      JSON.parse(readFileSync(f, 'utf8'));
    } catch (err) {
      log(`INVALID JSON: ${f}`);
      return false;
    }
  }
  return true;
}

// --- Step 7: Digests ---

function writeDigestEntry(tracker: string, summary: string): void {
  const digestPath = join(ROOT, 'trackers', tracker, 'data', 'digests.json');
  let digests: any[] = [];
  if (existsSync(digestPath)) {
    try { digests = JSON.parse(readFileSync(digestPath, 'utf8')); } catch {}
  }

  const today = new Date().toISOString().split('T')[0];
  const existing = digests.findIndex((d: any) => d.source === 'breaking' && d.date === today);
  const entry = {
    date: today,
    title: 'Breaking: ' + summary.substring(0, 80),
    summary: summary.substring(0, 200),
    sectionsUpdated: ['events', 'meta'],
    source: 'breaking',
    provenance: { method: 'llm', model: 'claude', generatedAt: new Date().toISOString(), pipeline: 'local-hourly' },
  };

  if (existing >= 0) {
    digests[existing] = entry;
  } else {
    digests.unshift(entry);
  }
  writeFileSync(digestPath, JSON.stringify(digests, null, 2));
}

// --- Step 8: Git commit + push ---

function gitCommitAndPush(trackers: string[]): boolean {
  if (trackers.length === 0) return true;

  try {
    // Add all modified tracker dirs
    for (const tracker of trackers) {
      run(`git add trackers/${tracker}/`);
    }
    // Never public/_hourly/: a directory-wide add made this script a second
    // writer of every light-scan file there, and since ADR-0005 the scan
    // state is not on main at all (it is gitignored; pushHeavyState sends it).
    run('git add public/_social/ || true');

    // Check if there are changes
    try {
      run('git diff --cached --quiet');
      log('No changes to commit');
      return true;
    } catch {
      // There are changes — good
    }

    const msg = `chore(hourly-local): update ${trackers.join(', ')} ${new Date().toISOString()}`;
    run(`git commit -m "${msg}"`);

    // Push with retry
    for (let i = 0; i < 3; i++) {
      try {
        run('git pull --rebase origin main');
        run('git push');
        log('Push successful');
        return true;
      } catch (err: any) {
        log(`Push attempt ${i + 1} failed: ${err.message}`);
        if (i < 2) {
          // Wait a bit before retry
          execSync('sleep 2');
        }
      }
    }
    log('Failed to push after 3 attempts');
    return false;
  } catch (err: any) {
    log(`Git commit/push failed: ${err.message}`);
    return false;
  }
}

/** The heavy scan's state to its own branch (ADR-0005), lease-guarded. */
async function pushHeavyState(): Promise<boolean> {
  const code = await pushState(defaultDeps(ROOT), STATE_WRITTEN);
  if (code !== 0) log(`State push to ${STATE_WRITTEN} failed (exit ${code}) — see the ::error:: above`);
  return code === 0;
}

// --- Step 9: Trigger deploy ---

function triggerDeploy(): void {
  try {
    run('gh workflow run deploy.yml --repo ArtemioPadilla/watchboard --ref main');
    log('Deploy triggered');
  } catch (err: any) {
    log(`Deploy trigger failed: ${err.message}`);
  }
}

// --- Main Pipeline ---

async function main() {
  const startTime = Date.now();
  log('=== Starting hourly scan ===');

  // Step 1: Git pull
  if (!gitPull()) {
    log('ABORT: Git pull failed');
    process.exit(1);
  }
  // The scan state is on state/* branches, not main (ADR-0005). Without it
  // the poll would triage the whole queue again.
  try {
    for (const name of STATE_READ) await pullState(defaultDeps(ROOT), name);
  } catch (err: any) {
    log(`ABORT: could not pull the scan state: ${err.message}`);
    process.exit(1);
  }

  // Step 2: RSS poll
  const rawCandidates = await rssPoll();
  if (rawCandidates.length === 0) {
    log('No candidates — done');
    process.exit(0);
  }

  // Step 3: Pre-filter
  const candidates = preFilter(rawCandidates);
  if (candidates.length === 0) {
    log('All candidates filtered — done');
    process.exit(0);
  }

  // Step 4: AI triage
  const plan = await aiTriage(candidates);
  if (plan.updates.length === 0 && plan.newTrackers.length === 0) {
    log('No actions after triage — done');
    process.exit(0);
  }

  // Step 5: Data updates
  const updatedTrackers: string[] = [];
  for (const update of plan.updates) {
    log(`Processing update for ${update.tracker}...`);
    try {
      // Force garbage collection between trackers to prevent OOM
      if (global.gc) global.gc();
      const result = await updateTrackerData(update.tracker, update);
    if (result) {
      writeTrackerUpdate(update.tracker, result);

      // Step 6: Validate
      if (validateTrackerJSON(update.tracker)) {
        updatedTrackers.push(update.tracker);

        // Step 7: Write digest + manifest
        const summary = update.events[0]?.summary || 'Breaking update';
        writeDigestEntry(update.tracker, summary);

        // Update hourly manifest (triggers Telegram workflow on push)
        const manifest = loadManifest();
        manifest.updates.push({
          tracker: update.tracker,
          action: 'update',
          eventIds: result.events?.map((e: any) => e.id).filter(Boolean) || [],
          sections: result.sections || ['events', 'meta'],
          tweetId: null,
          timestamp: new Date().toISOString(),
        });
        saveManifest(manifest);

        log(`  ✓ ${update.tracker} updated and validated`);
      } else {
        log(`  ✗ ${update.tracker} failed validation — reverting`);
        run(`git checkout -- trackers/${update.tracker}/`);
      }
    }
    } catch (err: any) {
      log(`  ✗ ${update.tracker} CRASHED: ${err.message}`);
      // Revert any partial changes for this tracker
      try { run(`git checkout -- trackers/${update.tracker}/`); } catch {}
    }
  }

  // Note: new_tracker creation is complex (needs full tracker scaffolding)
  // For now, log them and handle manually or via GitHub workflow_dispatch
  if (plan.newTrackers.length > 0) {
    log(`New trackers suggested (not auto-created): ${plan.newTrackers.map(t => t.suggestedSlug).join(', ')}`);
  }

  // Step 8: Commit and push
  if (updatedTrackers.length > 0) {
    if (gitCommitAndPush(updatedTrackers)) {
      await pushHeavyState();
      // Step 9: Trigger deploy
      triggerDeploy();
    }
  }

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  log(`=== Done in ${elapsed}s — ${updatedTrackers.length} trackers updated ===`);
}

// --- Entry point ---

main().catch(err => {
  log(`FATAL: ${err.message}`);
  console.error(err);
  process.exit(1);
});
