import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { LICENCE_REPO_URL } from './licence';
import {
  DATA_LICENSE_URL,
  REUSE_REQUEST_LABEL,
  PIPELINE_NUMBERS,
  REPO_URL,
  correctionIssueUrl,
  reuseRequestIssueUrl,
  tierRows,
  TIER_RULE_ES,
} from './methodology';
import { HIGH_THRESHOLD } from './keyword-match';
import { MOMENTUM_MIN_SOURCES } from '../../scripts/lib/alert-worthiness';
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

  it('the Spanish rules name the outlets and bodies the English ones do', () => {
    for (const tier of [1, 2, 3, 4] as const) {
      const names = (s: string) => (s.match(/\(([^)]*)\)/)?.[1] ?? '').replace('Amnesty', 'Amnistía').replace(/[.…]+$/, '');
      expect(names(TIER_RULE_ES[tier])).toBe(names(TIER_SCALE[tier]));
    }
  });

  it('uses the thresholds the light scan uses', () => {
    expect(PIPELINE_NUMBERS.lightScanHigh).toBe(HIGH_THRESHOLD);
    expect(PIPELINE_NUMBERS.alertMomentumMinSources).toBe(MOMENTUM_MIN_SOURCES);
  });

  it('links the existing data-correction issue template', () => {
    const url = new URL(correctionIssueUrl('iran-conflict'));
    expect(url.searchParams.get('template')).toBe('data-correction.yml');
    expect(url.searchParams.get('tracker')).toBe('iran-conflict');
    expect(existsSync('.github/ISSUE_TEMPLATE/data-correction.yml')).toBe(true);
  });

  it('links the reuse-request template, which applies the existing embed-request label', () => {
    const url = new URL(reuseRequestIssueUrl('iran-conflict'));
    expect(url.searchParams.get('template')).toBe('embed-permission.yml');
    expect(url.searchParams.get('tracker')).toBe('iran-conflict');
    const form = parse(readFileSync('.github/ISSUE_TEMPLATE/embed-permission.yml', 'utf8'));
    expect(form.labels).toEqual([REUSE_REQUEST_LABEL]);
    // Decision LI: the template is for data/text reuse, and says embedding needs no request.
    expect(form.name).toBe('Data or text reuse request');
    expect(form.body[0].attributes.value).toContain('Embedding a tracker card needs no permission.');
    expect(form.description).not.toMatch(/embed/i);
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
    // Decision LI: embedding the unmodified card is free, in both languages,
    // and is no longer listed among the uses that need permission.
    const allowed = notice.slice(notice.indexOf('## What you may do without asking'), notice.indexOf('## What needs permission'));
    const needs = notice.slice(notice.indexOf('## What needs permission'), notice.indexOf('## How to ask'));
    expect(allowed).toContain('**Embed a tracker card**');
    expect(allowed).toContain('unmodified');
    expect(needs).not.toMatch(/embedding a Watchboard card/);
    expect(needs).toMatch(/training, fine-tuning or evaluating an AI model/);
    expect(notice).toContain('**Insertar una tarjeta es libre**');
    expect(notice).not.toMatch(/plantilla de permiso de inserción|embed permission template/);
    expect(readFileSync('LICENSE', 'utf8')).toMatch(/^MIT License/);
  });
});
