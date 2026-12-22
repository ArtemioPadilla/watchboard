import { describe, expect, it } from 'vitest';
import { mergeInto, sameIncident, settleNewEvents, type Ev } from './event-merge';

const NOW = '2026-12-20T10:00:00.000Z';
const scmp = { name: 'SCMP', tier: 2, url: 'https://www.scmp.com/news/world/article/1/israel-protests' };
const guardian = { name: 'The Guardian', tier: 2, url: 'https://www.theguardian.com/world/2026/dec/19/israel-protests-police-injured' };
const blog = { name: 'Some blog', tier: 3, url: 'https://someblog.net/2026/12/19/x' };

const ev = (id: string, title: string, sources: unknown[], extra: Ev = {}): Ev => ({
  id, year: 'Dec 19, 2026', title, type: 'political', detail: 'd', sources, ...extra,
});

describe('sameIncident (the linter\'s duplicate rule, ±2 days)', () => {
  const old = { date: '2026-12-19', event: ev('a', 'Six police officers injured in Tel Aviv protests against the government', [scmp]) };
  it('matches a near-identical title within two days', () => {
    expect(sameIncident({ date: '2026-12-20', event: ev('b', 'Six police officers injured as protests against the government hit Tel Aviv', [guardian]) }, old)).toBe(true);
  });
  it('does not match outside the window or on a different figure', () => {
    expect(sameIncident({ date: '2026-12-23', event: ev('b', 'Six police officers injured in Tel Aviv protests against the government', [guardian]) }, old)).toBe(false);
    expect(sameIncident({ date: '2026-12-19', event: ev('b', 'Nine police officers injured in Tel Aviv protests against the government', [guardian]) }, { date: '2026-12-19', event: ev('a', '6 police officers injured in Tel Aviv protests against the government', [scmp]) })).toBe(false);
  });
  it('matches a shared article with a similar title, not a shared live blog', () => {
    const live = { name: 'AJ', tier: 2, url: 'https://www.aljazeera.com/news/liveblog/2026/12/19/live-israel' };
    const t1 = 'Israel strikes Beirut southern suburb Dahiyeh';
    const t2 = 'Israeli jets hit Beirut southern suburb Dahiyeh after warning';
    expect(sameIncident({ date: '2026-12-19', event: ev('b', t2, [live]) }, { date: '2026-12-19', event: ev('a', t1, [live]) })).toBe(false);
    const art = { name: 'AJ', tier: 2, url: 'https://www.aljazeera.com/news/2026/12/19/israel-strikes-beirut' };
    expect(sameIncident({ date: '2026-12-21', event: ev('b', t2, [art]) }, { date: '2026-12-19', event: ev('a', t1, [art]) })).toBe(true);
  });
  it('needs more than a similar title two days apart', () => {
    const t = 'Israeli strike hits Beirut southern suburb';
    expect(sameIncident({ date: '2026-12-21', event: ev('b', t, [guardian]) }, { date: '2026-12-19', event: ev('a', t, [scmp]) })).toBe(false);
    expect(sameIncident({ date: '2026-12-20', event: ev('b', t, [guardian]) }, { date: '2026-12-19', event: ev('a', t, [scmp]) })).toBe(true);
  });
});

describe('mergeInto', () => {
  it('adds sources by URL once, keeps media, stamps lastUpdated', () => {
    const old = ev('a', 't', [scmp], { media: [] });
    const fresh = ev('b', 't', [{ ...scmp, url: `${scmp.url}?utm_source=x` }, guardian], { media: [{ type: 'image', url: guardian.url, thumbnail: 'https://i.guim.co.uk/img/x.jpg' }] });
    expect(mergeInto(old, fresh, NOW)).toEqual([guardian.url]);
    expect((old.sources as unknown[]).length).toBe(2);
    expect(old.media).toHaveLength(1);
    expect(old.lastUpdated).toBe(NOW);
  });

  it('clears the old event\'s mark when the second source meets the bar', () => {
    const old = ev('a', 'Two killed in Tel Aviv protests', [blog], { status: 'unverified', eventConfidence: 'unverified' });
    mergeInto(old, ev('b', 'x', [guardian]), NOW);
    expect(old.status).toBeUndefined();
    expect(old.eventConfidence).toBe('official_claim');
  });

  it('keeps a mark the agent explained by a doubt about the claim', () => {
    const old = ev('a', 'Two killed in Tel Aviv protests', [blog], { status: 'unverified', confidenceReason: 'Police deny the toll.' });
    mergeInto(old, ev('b', 'x', [guardian]), NOW);
    expect(old.status).toBe('unverified');
  });

  it('clears a mark whose note spoke of the first source only, unless the new report was not read either', () => {
    const marked = () => ev('a', 'Two killed in Tel Aviv protests', [blog], { status: 'unverified', confidenceReason: 'Single source; the page could not be opened.' });
    const old = marked();
    mergeInto(old, ev('b', 'x', [guardian]), NOW);
    expect([old.status, old.confidenceReason]).toEqual([undefined, undefined]);
    const still = marked();
    mergeInto(still, ev('b', 'x', [guardian], { confidenceReason: 'The Guardian page could not be opened.' }), NOW);
    expect(still.status).toBe('unverified');
  });
});

describe('settleNewEvents', () => {
  it('merges the duplicate, cleans and marks the rest, and reports the id map', () => {
    const oldEv = ev('protests-dec-19', 'Six police officers injured in Tel Aviv protests against the government', [scmp], { status: 'unverified' });
    const dup = ev('protests-guardian', 'Six police officers injured as protests against the government hit Tel Aviv', [guardian]);
    const other = ev('strike-kills-3', 'Strike kills 3 in Gaza City', [blog], { detail: 'A strike killed three. The article could not be opened by this job.' });
    const partitions = new Map<string, Ev[]>([
      ['2026-12-19', [oldEv]],
      ['2026-12-20', [dup, other]],
    ]);
    const res = settleNewEvents(partitions, (date) => date === '2026-12-20', NOW);
    expect(res.merged).toEqual({ 'protests-guardian': 'protests-dec-19' });
    expect(res.files.get('2026-12-20')!.map((e) => e.id)).toEqual(['strike-kills-3']);
    expect(res.files.get('2026-12-19')![0].sources).toHaveLength(2);
    expect(res.files.get('2026-12-19')![0].status).toBeUndefined();
    const kept = res.files.get('2026-12-20')![0];
    expect(kept.detail).toBe('A strike killed three.');
    expect(kept.confidenceReason).toMatch(/could not be opened/);
    expect(kept.status).toBe('unverified'); // a tier 3 source alone, and a source it could not read
    expect(res.actions.map((a) => a.kind).sort()).toEqual(['cleaned', 'marked', 'merged']);
  });

  it('changes nothing when the run added nothing that needs it', () => {
    const partitions = new Map<string, Ev[]>([['2026-12-20', [ev('ok', 'Parliament passes budget', [guardian])]]]);
    const res = settleNewEvents(partitions, () => true, NOW);
    expect(res.files.size).toBe(0);
    expect(res.actions).toEqual([]);
  });
});
