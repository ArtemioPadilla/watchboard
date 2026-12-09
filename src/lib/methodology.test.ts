import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { LICENCE_REPO_URL } from './licence';
import {
  DATA_LICENSE_URL,
  EMBED_REQUEST_LABEL,
  PIPELINE_NUMBERS,
  REPO_URL,
  correctionIssueUrl,
  embedPermissionIssueUrl,
  tierRows,
} from './methodology';
import { HIGH_THRESHOLD } from './keyword-match';
import { MAJOR_OUTLETS, TIER_SCALE } from './source-tiers';

describe('methodology page data', () => {
  it('quotes the tier rules from the table, not a copy', () => {
    const rows = tierRows();
    expect(rows.map((r) => r.tier)).toEqual([1, 2, 3, 4]);
    for (const r of rows) expect(r.rule).toBe(TIER_SCALE[r.tier]);
    expect(rows[1].listedCount).toBe(MAJOR_OUTLETS.length);
    expect(rows[1].listed).toContain('Reuters');
    expect(rows[3].listed).toContain('news.google.com');
    expect(rows[0].listed.some((h) => h === '*.gov')).toBe(true);
  });

  it('uses the thresholds the light scan uses', () => {
    expect(PIPELINE_NUMBERS.lightScanHigh).toBe(HIGH_THRESHOLD);
  });

  it('links the existing data-correction issue template', () => {
    const url = new URL(correctionIssueUrl('iran-conflict'));
    expect(url.searchParams.get('template')).toBe('data-correction.yml');
    expect(url.searchParams.get('tracker')).toBe('iran-conflict');
    expect(existsSync('.github/ISSUE_TEMPLATE/data-correction.yml')).toBe(true);
  });

  it('links the embed-permission template, which applies the embed-request label', () => {
    const url = new URL(embedPermissionIssueUrl('iran-conflict'));
    expect(url.searchParams.get('template')).toBe('embed-permission.yml');
    expect(url.searchParams.get('tracker')).toBe('iran-conflict');
    const form = parse(readFileSync('.github/ISSUE_TEMPLATE/embed-permission.yml', 'utf8'));
    expect(form.labels).toEqual([EMBED_REQUEST_LABEL]);
    // The tracker query parameter prefills the field with that id.
    expect(form.body.some((b: { id?: string }) => b.id === 'tracker')).toBe(true);
    const required = form.body
      .filter((b: { type: string }) => b.type === 'checkboxes')
      .flatMap((b: { attributes: { options: Array<{ required?: boolean }> } }) => b.attributes.options);
    expect(required.length).toBeGreaterThan(0);
    expect(required.every((o: { required?: boolean }) => o.required)).toBe(true);
  });

  it('points at a data licence notice that exists and keeps MIT to the code', () => {
    expect(LICENCE_REPO_URL).toBe(REPO_URL);
    expect(DATA_LICENSE_URL).toBe(`${REPO_URL}/blob/main/LICENSE-DATA.md`);
    const notice = readFileSync('LICENSE-DATA.md', 'utf8');
    expect(notice).toMatch(/All rights reserved/);
    expect(notice).toContain('The MIT licence does **not** cover');
    expect(notice).toContain('template=embed-permission.yml');
    expect(readFileSync('LICENSE', 'utf8')).toMatch(/^MIT License/);
  });
});
