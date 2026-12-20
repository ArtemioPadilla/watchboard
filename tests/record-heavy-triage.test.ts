import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { Candidate } from '../scripts/hourly-types.js';
import { buildHeavyTriageEntries, tally, CONFIDENCE_FLOOR } from '../scripts/record-heavy-triage.js';
import { appendTriageEntries, readTriageLog, recordHeavyDecisions, heavyTriagePath } from '../src/lib/triage-log.js';

const NOW = new Date('2026-12-08T06:00:00.000Z');

const cand = (url: string, matchedTracker: string | null = null): Candidate => ({
  title: `title ${url}`, url, source: 'src', timestamp: '2026-12-08T04:00:00.000Z', matchedTracker, feedOrigin: 'rss',
});

const existing = new Set(['iran-conflict', 'gaza-war', 'old-arc']);
const base = {
  trackerExists: (s: string) => existing.has(s),
  trackerStatus: (s: string) => (s === 'old-arc' ? 'archived' : 'active'),
  now: NOW,
  model: 'test-model',
};

describe('buildHeavyTriageEntries (P-09)', () => {
  it('logs one heavy entry per candidate: cited by an update, by a new tracker, or by nothing', () => {
    const candidates = [cand('https://a.test/1', 'iran-conflict'), cand('https://a.test/2'), cand('https://a.test/3', 'gaza-war')];
    const plan = {
      updates: [{ tracker: 'iran-conflict', events: [{ summary: 'Strike on X', sources: ['https://a.test/1'], timestamp: '2026-12-08T03:00:00Z' }] }],
      newTrackers: [{
        suggestedSlug: 'paraguay-crisis', suggestedName: 'Paraguay crisis', suggestedDomain: 'politics', suggestedRegion: 'latam',
        triggerEvent: { summary: 'President resigns', sources: ['https://a.test/2'], timestamp: '2026-12-08T02:00:00Z' },
      }],
      discardedCount: 1,
    };
    const entries = buildHeavyTriageEntries({ ...base, candidates, plan });

    expect(entries).toHaveLength(3);
    expect(entries.every((e) => e.scanType === 'heavy' && e.model === 'test-model' && e.timestamp === NOW.toISOString())).toBe(true);
    const byUrl = new Map(entries.map((e) => [e.candidate.url, e]));
    expect(byUrl.get('https://a.test/1')).toMatchObject({ decision: 'update', confidence: CONFIDENCE_FLOOR.update });
    expect(byUrl.get('https://a.test/1')!.candidate.matchedTracker).toBe('iran-conflict');
    expect(byUrl.get('https://a.test/2')).toMatchObject({ decision: 'new_tracker', confidence: CONFIDENCE_FLOOR.new_tracker });
    expect(byUrl.get('https://a.test/2')!.candidate.matchedTracker).toBe('paraguay-crisis');
    expect(byUrl.get('https://a.test/2')!.reason).toContain('Paraguay crisis');
    // gaza-war got no update, but this candidate was discarded on its own
    // account, not because of its tracker (the old discarded/ log's rule).
    expect(byUrl.get('https://a.test/3')).toMatchObject({ decision: 'discard', confidence: 0 });
    expect(byUrl.get('https://a.test/3')!.reason).toMatch(/not cited/);
    expect(tally(entries)).toEqual({ update: 1, new_tracker: 1, defer: 0, discard: 1 });
  });

  it('does not count a candidate as acted on when its tracker got an update citing something else', () => {
    const candidates = [cand('https://a.test/1', 'iran-conflict'), cand('https://a.test/2', 'iran-conflict')];
    const plan = { updates: [{ tracker: 'iran-conflict', events: [{ summary: 's', sources: ['https://a.test/1'] }] }] };
    const entries = buildHeavyTriageEntries({ ...base, candidates, plan });
    expect(entries.map((e) => e.decision)).toEqual(['update', 'discard']);
  });

  it('logs what parse-triage-plan drops as a discard with the reason, never as an update', () => {
    const candidates = [cand('https://a.test/1'), cand('https://a.test/2'), cand('https://a.test/3'), cand('https://a.test/4')];
    const plan = {
      updates: [
        { tracker: 'sahel', events: [{ summary: 'typo slug', sources: ['https://a.test/1'] }] },
        { tracker: 'old-arc', events: [{ summary: 'archived', sources: ['https://a.test/2'] }] },
        { tracker: 'a";id;"', events: [{ summary: 'injection', sources: ['https://a.test/3'] }] },
      ],
      newTrackers: [{ suggestedSlug: 'gaza-war', triggerEvent: { summary: 'exists', sources: ['https://a.test/4'] } }],
    };
    const entries = buildHeavyTriageEntries({ ...base, candidates, plan });
    expect(entries.map((e) => e.decision)).toEqual(['discard', 'discard', 'discard', 'discard']);
    expect(entries[0].reason).toMatch(/unknown-tracker/);
    expect(entries[1].reason).toMatch(/inactive-tracker/);
    expect(entries[2].reason).toMatch(/invalid-slug/);
    expect(entries[2].reason).not.toContain(';id;');
    expect(entries[3].reason).toMatch(/tracker-exists/);
  });

  it('logs an update for a frozen tracker as a discard with reason frozen-tracker', () => {
    const candidates = [cand('https://a.test/1')];
    const plan = { updates: [{ tracker: 'gaza-war', events: [{ summary: 'quiet story', sources: ['https://a.test/1'] }] }] };
    const entries = buildHeavyTriageEntries({ ...base, candidates, plan, trackerFrozen: (s: string) => s === 'gaza-war' });
    expect(entries.map((e) => e.decision)).toEqual(['discard']);
    expect(entries[0].reason).toMatch(/frozen-tracker/);
  });

  it('matches plan sources to candidates ignoring a trailing slash or fragment', () => {
    const candidates = [cand('https://a.test/story/')];
    const plan = { updates: [{ tracker: 'gaza-war', events: [{ summary: 's', sources: ['https://a.test/story#top'] }] }] };
    const entries = buildHeavyTriageEntries({ ...base, candidates, plan });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ decision: 'update' });
    expect(entries[0].candidate.url).toBe('https://a.test/story/');
  });

  it('still logs an update whose source is not among the candidates, or that cites none', () => {
    const plan = {
      updates: [{
        tracker: 'gaza-war',
        events: [
          { summary: 'From elsewhere', sources: ['https://b.test/x'], timestamp: '2026-12-08T01:00:00Z' },
          { summary: 'No source one', sources: [] },
          { summary: 'No source two' },
        ],
      }],
    };
    const entries = buildHeavyTriageEntries({ ...base, candidates: [], plan });
    expect(entries).toHaveLength(3);
    expect(entries.every((e) => e.decision === 'update' && e.candidate.matchedTracker === 'gaza-war')).toBe(true);
    expect(entries[0].candidate).toMatchObject({ url: 'https://b.test/x', source: 'b.test', timestamp: '2026-12-08T01:00:00.000Z' });
    expect(entries[0].reason).toMatch(/source not among the candidates/);
    expect(entries[1].candidate.url).toBe('');
    expect(entries[1].reason).toMatch(/cites no source/);
  });

  it('ranks a URL cited twice by the strongest decision and names the other', () => {
    const candidates = [cand('https://a.test/1')];
    const plan = {
      updates: [
        { tracker: 'nope', events: [{ summary: 'dropped', sources: ['https://a.test/1'] }] },
        { tracker: 'gaza-war', events: [{ summary: 'kept', sources: ['https://a.test/1'] }] },
        { tracker: 'iran-conflict', events: [{ summary: 'kept too', sources: ['https://a.test/1'] }] },
      ],
    };
    const [e] = buildHeavyTriageEntries({ ...base, candidates, plan });
    expect(e.decision).toBe('update');
    expect(e.candidate.matchedTracker).toBe('gaza-war');
    expect(e.reason).toContain('also cited by: discard nope, update iran-conflict');
  });

  it('uses a confidence the plan supplies, within [0, 1]', () => {
    const plan = { updates: [{ tracker: 'gaza-war', events: [
      { summary: 'a', sources: ['https://a.test/1'], confidence: 0.93 },
      { summary: 'b', sources: ['https://a.test/2'], confidence: 7 },
    ] }] };
    const entries = buildHeavyTriageEntries({ ...base, candidates: [cand('https://a.test/1'), cand('https://a.test/2')], plan });
    expect(entries.map((e) => e.confidence)).toEqual([0.93, CONFIDENCE_FLOOR.update]);
  });

  it('survives a malformed plan: every candidate is a discard', () => {
    const entries = buildHeavyTriageEntries({ ...base, candidates: [cand('https://a.test/1')], plan: { updates: 'x', newTrackers: [null, 3] } });
    expect(entries.map((e) => e.decision)).toEqual(['discard']);
  });

  // The acceptance test for P-09: the decisions reach triage-log.json, which
  // is what /breaking-news-audit/ and the latency ledger read.
  it('reaches triage-log.json through heavy-triage.json on the next light-scan append', () => {
    const dir = mkdtempSync(join(tmpdir(), 'heavy-triage-'));
    const main = join(dir, 'triage-log.json');
    const now = new Date();
    const candidates = [cand('https://a.test/1'), cand('https://a.test/2')];
    const plan = { updates: [{ tracker: 'gaza-war', events: [{ summary: 's', sources: ['https://a.test/1'] }] }] };
    const entries = buildHeavyTriageEntries({ ...base, now, candidates, plan });

    expect(recordHeavyDecisions(entries, heavyTriagePath(main))).toBe(2);
    expect(readTriageLog(main).entries).toHaveLength(0);

    // The light scan's own call, unchanged: appendTriageEntries(entries, path).
    appendTriageEntries([], main);
    const log = readTriageLog(main);
    expect(log.entries.map((e) => [e.scanType, e.decision, e.candidate.url])).toEqual([
      ['heavy', 'update', 'https://a.test/1'],
      ['heavy', 'discard', 'https://a.test/2'],
    ]);
    expect(JSON.parse(readFileSync(main, 'utf8')).entries).toHaveLength(2);
  });

  it('ignores light entries found in heavy-triage.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'heavy-triage-'));
    const main = join(dir, 'triage-log.json');
    const light = { ...buildHeavyTriageEntries({ ...base, now: new Date(), candidates: [cand('https://a.test/1')], plan: {} })[0], scanType: 'light' as const };
    writeFileSync(heavyTriagePath(main), JSON.stringify({ version: 1, lastPruned: '', entries: [light] }));
    appendTriageEntries([], main);
    expect(readTriageLog(main).entries).toHaveLength(0);
  });
});

describe('the model\'s reasons (2026-12-20, round-3 audit agents #5)', () => {
  it('records decisions[] reason and confidence per candidate; the plan still decides', () => {
    const candidates = [cand('https://a.test/1', 'iran-conflict'), cand('https://a.test/2'), cand('https://a.test/3/'), cand('https://a.test/4')];
    const plan = {
      decisions: [
        { url: 'https://a.test/1', decision: 'update', tracker: 'iran-conflict', confidence: 0.85, reason: 'New strike, not in recent titles', publishedAt: '2026-12-08T03:00:00Z' },
        { url: 'https://a.test/2', decision: 'discard', tracker: null, confidence: 0.9, reason: 'Opinion piece' },
        { url: 'https://a.test/3', decision: 'update', tracker: 'gaza-war', confidence: 0.7, reason: 'Toll rises' },
        { url: 'not-a-url-but-a-key', decision: 'discard', confidence: 2, reason: '' },
      ],
      updates: [{ tracker: 'iran-conflict', events: [{ summary: 'Strike on X', sources: ['https://a.test/1'], timestamp: '2026-12-08T03:00:00Z' }] }],
    };
    const byUrl = new Map(buildHeavyTriageEntries({ ...base, candidates, plan }).map((e) => [e.candidate.url, e]));
    expect(byUrl.get('https://a.test/1')).toMatchObject({ decision: 'update', confidence: 0.85 });
    expect(byUrl.get('https://a.test/1')!.reason).toMatch(/\[model: New strike, not in recent titles\]/);
    expect(byUrl.get('https://a.test/2')).toMatchObject({ decision: 'discard', confidence: 0.9, reason: 'heavy triage: discard — Opinion piece' });
    // Trailing slash and all: matched by URL key. Said update, the plan did not carry it.
    expect(byUrl.get('https://a.test/3/')!.reason).toMatch(/Toll rises \(decisions\[\] said update gaza-war, but no plan entry cites this URL\)/);
    // No decision for it: the old wording.
    expect(byUrl.get('https://a.test/4')).toMatchObject({ decision: 'discard', confidence: 0, reason: 'heavy triage: not cited by any update or new tracker in the plan' });
  });
});
