/**
 * D-03 (owner decision D3, #476): shock templates for opening a tracker within
 * hours. The CLIs run against fixture trackers/ trees, the nightly resolve
 * runs as the real bash from update-data.yml, and the workflows are checked to
 * call the CLIs in the right order — a string match alone would keep passing
 * after the scripts stopped working, and a script test alone after the
 * workflows stopped calling them.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { main as runDraft } from '../../scripts/ci/draft-tracker';
import { main as runTemplate } from '../../scripts/ci/tracker-template';
import { TEMPLATE_DIR, TRACKER_TEMPLATE_KINDS } from '../../scripts/lib/tracker-templates';
import { buildApprovalIssueBody } from '../../scripts/lib/draft-tracker';
import { loadAllTrackers } from '../../scripts/lib/load-trackers-node';

const REPO = process.cwd();
const wf = (name: string) => readFileSync(`.github/workflows/${name}`, 'utf8');
const stepNames = (src: string) => [...src.matchAll(/\n\s+- name: (.+)/g)].map(m => m[1].trim());
const step = (src: string, name: string) => {
  const s = src.split(/\n\s+- name: /).find(x => x.startsWith(`${name}\n`));
  if (!s) throw new Error(`step "${name}" not found`);
  return s;
};
/** The `run: |` body of a step, dedented. */
const runOf = (src: string, name: string) => {
  const lines = step(src, name).split('\n');
  const at = lines.findIndex(l => /^\s+run: \|\s*$/.test(l));
  const body = lines.slice(at + 1);
  const indent = Math.min(...body.filter(l => l.trim()).map(l => l.match(/^ */)![0].length));
  return body.map(l => l.slice(indent)).join('\n');
};

let root: string;
let logs: string[];
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'shock-'));
  logs = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const deps = (env: NodeJS.ProcessEnv = {}) => ({
  gh: () => '',
  env: { BRIEF_FILE: join(root, 'brief.md'), ...env },
  root,
  templateRoot: REPO,
  log: (m: string) => logs.push(m),
  now: () => new Date('2026-12-09T10:00:00Z'),
});
const cfgPath = (slug: string) => join(root, 'trackers', slug, 'tracker.json');
const readCfg = (slug: string) => JSON.parse(readFileSync(cfgPath(slug), 'utf8'));
const brief = () => readFileSync(join(root, 'brief.md'), 'utf8');

/** Fill the topic-specific fields the way the create agent is asked to. */
function fillIn(slug: string) {
  const c = readCfg(slug);
  Object.assign(c, { name: 'Oaxaca Earthquake 2026', shortName: 'Oaxaca Quake', description: 'M7.4 earthquake in Oaxaca.', tags: ['Oaxaca', 'earthquake'], region: 'north-america', country: 'MX' });
  c.map.bounds = { lonMin: -98.6, lonMax: -93.8, latMin: 15.6, latMax: 18.7 };
  c.map.center = { lon: -96.7, lat: 17.1 };
  c.globe.cameraPresets = { overview: { lon: -96.7, lat: 17.1, alt: 600000, pitch: -90, heading: 0, label: 'Oaxaca' } };
  c.ai.systemPrompt = c.ai.systemPrompt.replace(/^FILL:.*$/m, 'The M7.4 Oaxaca earthquake of 9 Dec 2026.');
  c.ai.searchContext = 'Oaxaca earthquake December 2026';
  c.ai.coordValidation = { lonMin: -99.6, lonMax: -92.8, latMin: 14.6, latMax: 19.7 };
  writeFileSync(cfgPath(slug), JSON.stringify(c));
}

const quake = JSON.stringify({
  suggestedSlug: 'oaxaca-earthquake-2026',
  suggestedDomain: 'disaster',
  suggestedName: 'Oaxaca Earthquake 2026',
  triggerEvent: { summary: 'A magnitude 7.4 earthquake struck Oaxaca.', sources: ['https://apnews.com/x'] },
});

describe('draft-tracker.ts scaffold (hourly new_tracker)', () => {
  it('picks the template from the triage entry and writes a draft from it', () => {
    expect(runDraft(['scaffold', 'oaxaca-earthquake-2026'], deps({ ENTRY_DATA: quake }))).toBe(0);
    const c = readCfg('oaxaca-earthquake-2026');
    expect(c).toMatchObject({ slug: 'oaxaca-earthquake-2026', status: 'draft', startDate: '2026-12-09', template: { kind: 'disaster', version: 1 } });
    expect(c.globe.layout).toBe('disaster');
    expect(existsSync(join(root, 'trackers/oaxaca-earthquake-2026/data/kpis.json'))).toBe(true);
    expect(brief()).toMatch(/^TEMPLATE: disaster v1/);
  });

  it('writes no tracker and a from-scratch brief when no template fits', () => {
    const entry = JSON.stringify({ suggestedDomain: 'science', suggestedName: 'Comet 3I/ATLAS' });
    expect(runDraft(['scaffold', 'comet-3i-atlas'], deps({ ENTRY_DATA: entry }))).toBe(0);
    expect(existsSync(join(root, 'trackers', 'comet-3i-atlas'))).toBe(false);
    expect(brief()).toMatch(/^TEMPLATE: none/);
  });

  it('fails open when the template cannot be applied', () => {
    mkdirSync(join(root, 'trackers', 'oaxaca-earthquake-2026'), { recursive: true });
    expect(runDraft(['scaffold', 'oaxaca-earthquake-2026'], deps({ ENTRY_DATA: quake }))).toBe(0);
    expect(logs.join('\n')).toContain('::warning::could not scaffold');
    expect(brief()).toMatch(/^TEMPLATE: none/);
  });
});

describe('draft-tracker.ts mark / approve with a template', () => {
  const slug = 'oaxaca-earthquake-2026';
  beforeEach(() => {
    runDraft(['scaffold', slug], deps({ ENTRY_DATA: quake }));
  });

  it('mark refuses a scaffold whose placeholders were not filled', () => {
    expect(runDraft(['mark', slug], deps())).toBe(1);
    expect(logs.join('\n')).toMatch(/::error::.*disaster template placeholders.*map\.bounds/);
  });

  it('mark accepts it once the topic fields are filled', () => {
    fillIn(slug);
    expect(runDraft(['mark', slug], deps())).toBe(0);
    expect(readCfg(slug).ai.updatePolicy.escalation).toEqual([1, 1, 1, 1, 1, 3, 7, 14, 30]);
  });

  it('approve activates the draft and clears lastRun so the next nightly takes it', () => {
    fillIn(slug);
    const logPath = join(root, 'trackers', slug, 'data', 'update-log.json');
    writeFileSync(logPath, JSON.stringify({ lastRun: '2026-12-09T09:00:00Z', consecutiveQuietRuns: 3, sections: { events: { status: 'updated' } } }));
    expect(runDraft(['approve', slug], deps())).toBe(0);
    expect(readCfg(slug).status).toBe('active');
    const log = JSON.parse(readFileSync(logPath, 'utf8'));
    expect(log.lastRun).toBeUndefined();
    expect(log.consecutiveQuietRuns).toBe(0);
    expect(log.sections.events).toEqual({ status: 'updated' });
    // Idempotent.
    expect(runDraft(['approve', slug], deps())).toBe(0);
  });

  it('approve refuses a draft that still holds placeholders, and leaves it a draft', () => {
    expect(runDraft(['approve', slug], deps())).toBe(1);
    expect(readCfg(slug).status).toBe('draft');
  });

  it('mark and approve refuse a tracker without tags (the light scan cannot route news to it)', () => {
    fillIn(slug);
    const c = readCfg(slug);
    delete c.tags;
    writeFileSync(cfgPath(slug), JSON.stringify(c));
    expect(runDraft(['mark', slug], deps())).toBe(1);
    expect(logs.join('\n')).toMatch(/::error::.*tags/);
    expect(runDraft(['approve', slug], deps())).toBe(1);
    expect(readCfg(slug).status).toBe('draft');
  });

  it('approve refuses an archived tracker', () => {
    fillIn(slug);
    const c = readCfg(slug);
    c.status = 'archived';
    writeFileSync(cfgPath(slug), JSON.stringify(c));
    expect(runDraft(['approve', slug], deps())).toBe(1);
  });
});

describe('tracker-template.ts (init-tracker.yml)', () => {
  it('scaffolds an active tracker from the requested kind and start date', () => {
    const d = deps({ START_DATE: '2026-11-30' });
    expect(runTemplate(['scaffold', 'honduras-election-2026', 'election'], d)).toBe(0);
    expect(readCfg('honduras-election-2026')).toMatchObject({ status: 'active', startDate: '2026-11-30', domain: 'governance', template: { kind: 'election' } });
    expect(brief()).toMatch(/^TEMPLATE: election v1/);
  });

  it('rejects an unknown kind, an invalid slug and a bad start date', () => {
    expect(runTemplate(['scaffold', 'x-y', 'pandemic'], deps())).toBe(2);
    expect(runTemplate(['scaffold', 'a";id;"', 'war'], deps())).toBe(2);
    expect(runTemplate(['scaffold', 'x-y', 'war'], deps({ START_DATE: 'yesterday' }))).toBe(1);
  });

  it('check fails on placeholders and passes once filled', () => {
    runTemplate(['scaffold', 'oaxaca-earthquake-2026', 'disaster'], deps());
    expect(runTemplate(['check', 'oaxaca-earthquake-2026'], deps())).toBe(1);
    fillIn('oaxaca-earthquake-2026');
    expect(runTemplate(['check', 'oaxaca-earthquake-2026'], deps())).toBe(0);
  });

  it('check still validates a from-scratch tracker against the schema', () => {
    mkdirSync(join(root, 'trackers', 'p'), { recursive: true });
    const c = JSON.parse(readFileSync('trackers/paraguay-pena-impeachment/tracker.json', 'utf8'));
    writeFileSync(cfgPath('p'), JSON.stringify(c));
    expect(runTemplate(['check', 'p'], deps())).toBe(0);
    delete c.shortName;
    writeFileSync(cfgPath('p'), JSON.stringify(c));
    expect(runTemplate(['check', 'p'], deps())).toBe(1);
  });
});

describe('tracker discovery ignores the templates', () => {
  it('no tracker directory is a template, and the template slugs are not trackers', () => {
    const dirs = readdirSync('trackers', { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
    expect(dirs.filter(d => d.startsWith('template-') || d.startsWith('_'))).toEqual([]);
    const slugs = loadAllTrackers().map(t => t.slug);
    expect(slugs.length).toBeGreaterThan(100);
    for (const k of TRACKER_TEMPLATE_KINDS) expect(slugs).not.toContain(`template-${k}`);
  });

  it('the registry glob and the nightly loop only read trackers/*/tracker.json', () => {
    expect(readFileSync('src/lib/tracker-registry.ts', 'utf8')).toContain("'../../trackers/*/tracker.json'");
    expect(runOf(wf('update-data.yml'), 'Resolve eligible trackers')).toContain('for config in trackers/*/tracker.json; do');
    expect(TEMPLATE_DIR.startsWith('trackers')).toBe(false);
    for (const k of TRACKER_TEMPLATE_KINDS) expect(existsSync(join(TEMPLATE_DIR, k, 'tracker.json'))).toBe(false);
  });
});

describe('nightly resolve (update-data.yml) for a daily tracker', () => {
  function tracker(slug: string, interval: number, lastRunHoursAgo: number | null) {
    mkdirSync(join(root, 'trackers', slug, 'data'), { recursive: true });
    writeFileSync(join(root, 'trackers', slug, 'tracker.json'), JSON.stringify({ slug, status: 'active', ai: { updateIntervalDays: interval } }));
    const log: Record<string, unknown> = { sections: {} };
    if (lastRunHoursAgo !== null) log.lastRun = new Date(Date.now() - lastRunHoursAgo * 3600_000).toISOString();
    writeFileSync(join(root, 'trackers', slug, 'data', 'update-log.json'), JSON.stringify(log));
  }
  function resolve(): string[] {
    const out = join(root, 'gh-output');
    writeFileSync(out, '');
    const r = spawnSync('bash', ['-e', '-c', runOf(wf('update-data.yml'), 'Resolve eligible trackers')], {
      cwd: root,
      env: { ...process.env, GITHUB_OUTPUT: out, MANUAL_SLUG: 'all' },
      encoding: 'utf8',
    });
    expect(r.status, r.stderr).toBe(0);
    const line = readFileSync(out, 'utf8').split('\n').find(l => l.startsWith('slugs_json='))!;
    return JSON.parse(line.slice('slugs_json='.length));
  }

  it('takes a daily tracker last run 21 h ago (two nightlies GitHub started 21 h apart)', () => {
    tracker('daily-21h', 1, 21);
    tracker('daily-3h', 1, 3);
    tracker('weekly-2d', 7, 48);
    tracker('weekly-7d', 7, 7 * 24 - 3);
    tracker('approved-shock', 1, null);
    expect(resolve().sort()).toEqual(['approved-shock', 'daily-21h', 'weekly-7d']);
  });
});

describe('workflows', () => {
  it('init-tracker.yml offers the four templates, default none', () => {
    const src = wf('init-tracker.yml');
    const input = src.slice(src.indexOf('\n      template:\n'), src.indexOf('\npermissions:'));
    expect(input).toContain("default: 'none'");
    for (const k of ['none', ...TRACKER_TEMPLATE_KINDS]) expect(input).toContain(`\n          - ${k}\n`);
  });

  it('init-tracker.yml scaffolds after the slug check and before the agent, and the agent reads the brief', () => {
    const src = wf('init-tracker.yml');
    const names = stepNames(src);
    const at = (n: string) => names.indexOf(n);
    expect(at('Verify tracker does not already exist')).toBeLessThan(at('Scaffold from shock template'));
    expect(at('Scaffold from shock template')).toBeLessThan(at('Initialize tracker with Claude Code'));
    const scaffold = step(src, 'Scaffold from shock template');
    expect(scaffold).toMatch(/\n\s+id: template\n/);
    expect(scaffold).toContain("if: github.event.inputs.template != '' && github.event.inputs.template != 'none'");
    expect(scaffold).toContain('npx tsx scripts/ci/tracker-template.ts scaffold "$TRACKER_SLUG" "$INIT_TEMPLATE"');
    expect(scaffold).toContain('bash scripts/ci/set-output-file.sh brief "$BRIEF_FILE"');
    const agent = step(src, 'Initialize tracker with Claude Code');
    expect(agent).toContain('${{ steps.template.outputs.brief ||');
    expect(agent).toContain('WITH A TEMPLATE');
    expect(runOf(src, 'Validate tracker config schema')).toContain('npx tsx scripts/ci/tracker-template.ts check "$TRACKER_SLUG"');
  });

  it('hourly-scan.yml scaffolds the draft before the create agent, which reads the brief', () => {
    const src = wf('hourly-scan.yml');
    const names = stepNames(src);
    expect(names.indexOf('Scaffold new tracker from template')).toBeLessThan(names.indexOf('Create new tracker'));
    const scaffold = step(src, 'Scaffold new tracker from template');
    expect(scaffold).toContain("if: matrix.entry.type == 'new_tracker'");
    expect(scaffold).toMatch(/\n\s+id: template\n/);
    expect(scaffold).toContain('ENTRY_DATA: ${{ matrix.entry.data }}');
    expect(scaffold).toContain('npx tsx scripts/ci/draft-tracker.ts scaffold "$TRACKER"');
    expect(step(src, 'Create new tracker')).toContain('${{ steps.template.outputs.brief }}');
  });

  it('approve-tracker.yml approves, pushes, deploys, starts the first update and closes the issue', () => {
    const src = wf('approve-tracker.yml');
    expect(src).toContain('TRACKER_SLUG: ${{ github.event.inputs.slug }}');
    expect(runOf(src, 'Approve')).toContain('npx tsx scripts/ci/draft-tracker.ts approve "$TRACKER_SLUG"');
    const names = stepNames(src);
    expect(names.indexOf('Approve')).toBeLessThan(names.indexOf('Commit and push'));
    expect(names.indexOf('Commit and push')).toBeLessThan(names.indexOf('Publish and start the first update'));
    const publish = runOf(src, 'Publish and start the first update');
    expect(publish).toContain('gh workflow run deploy.yml --ref main');
    expect(publish).toContain('gh workflow run update-data.yml --ref main -f tracker_slug="$TRACKER_SLUG"');
    expect(src).toMatch(/\n {2}actions: write/);
    // The nightly's manual path is what the dispatch relies on.
    expect(wf('update-data.yml')).toMatch(/\n {6}tracker_slug:\n/);
  });

  it('the approval issue leads with the one-line command', () => {
    const body = buildApprovalIssueBody({
      slug: 'oaxaca-earthquake-2026', config: { name: 'Oaxaca' }, entry: {}, seedRequested: false, repo: 'o/r',
    });
    expect(body).toContain('gh workflow run approve-tracker.yml -f slug=oaxaca-earthquake-2026');
    expect(body.indexOf('approve-tracker.yml')).toBeLessThan(body.indexOf('Or by hand'));
  });

  it('the runbook documents the approval command and the timeline', () => {
    const doc = readFileSync('docs/runbooks/shock-tracker.md', 'utf8');
    expect(doc).toContain('gh workflow run approve-tracker.yml -f slug=');
    expect(doc).toContain('gh workflow run init-tracker.yml');
    for (const k of TRACKER_TEMPLATE_KINDS) expect(doc).toContain(`\`${k}\``);
  });
});
