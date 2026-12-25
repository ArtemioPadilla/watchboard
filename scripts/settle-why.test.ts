import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderAcronymPrompt, renderWhyPrompt } from './prompts/why-it-matters';
import { repeatsTitle, settleWhy, withoutWhy } from './settle-why';

let root: string;
const put = (rel: string, v: unknown) => {
  mkdirSync(join(root, rel, '..'), { recursive: true });
  writeFileSync(join(root, rel), typeof v === 'string' ? v : JSON.stringify(v, null, 2) + '\n');
};
const git = (...a: string[]) => execFileSync('git', a, { cwd: root, stdio: 'pipe' });
const DAY = 'trackers/unifil/data/events/2026-12-20.json';
const ev = (id: string, over: Record<string, unknown> = {}) => ({
  id, year: 'Dec 20, 2026', title: 'UN chief visits peacekeepers in Naqoura', type: 'diplomatic',
  detail: 'António Guterres met commanders of the UN force in southern Lebanon.', sources: [], ...over,
});
const why = (id: string) => (JSON.parse(readFileSync(join(root, DAY), 'utf8')) as { id: string; whyItMatters?: string }[]).find((e) => e.id === id)?.whyItMatters;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'why-'));
  put('trackers/unifil/tracker.json', { slug: 'unifil', name: 'UNIFIL', description: 'The UN force in Lebanon', temporal: 'live' });
  put('trackers/unifil/data/kpis.json', [{ id: 'troops', label: 'Peacekeepers', value: '10,500', lastUpdated: '2026-12-18' }]);
  put('trackers/unifil/data/events/2026-12-01.json', [ev('mandate', { year: 'Dec 1, 2026', title: 'Security Council confirms the mandate ends on Dec 31', detail: 'Troops leave in phases through 2027.' })]);
  put(DAY, [ev('old', { whyItMatters: 'An old sentence with 999,999 in it that nobody touched tonight.' })]);
  git('init', '-q'); git('add', '-A'); git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('settle-why', () => {
  it('keeps a sentence whose facts are in the event, the KPIs or the last weeks, and takes out the rest', () => {
    const before = JSON.parse(readFileSync(join(root, DAY), 'utf8'));
    put(DAY, [
      ...before,
      ev('good', { whyItMatters: 'The force he is visiting has days left: its mandate ends on December 31 and its 10,500 peacekeepers leave through 2027.' }),
      ev('figure', { whyItMatters: 'The force he is visiting has lost 412 soldiers since its deployment in southern Lebanon.' }),
      ev('name', { whyItMatters: 'The visit answers a demand that President Macron made of the force in Lebanon.' }),
      ev('sells', { whyItMatters: 'This is an unprecedented development for the UN force in southern Lebanon.' }),
      ev('again', { whyItMatters: 'The UN chief visits the peacekeepers who are in Naqoura.' }),
      ev('list', { whyItMatters: ['not', 'a', 'text'] }),
    ]);
    const out = settleWhy(root, { base: 'HEAD' });
    expect(out.map((o) => [o.id, o.kept])).toEqual([['good', true], ['figure', false], ['name', false], ['sells', false], ['again', false], ['list', false]]);
    expect(out[1].reason).toContain('412');
    expect(out[2].reason).toContain('Macron');
    expect(why('good')).toMatch(/^The force/);
    expect(['figure', 'name', 'sells', 'again', 'list'].map(why)).toEqual([undefined, undefined, undefined, undefined, undefined]);
    // Not this run's sentence: not its business.
    expect(why('old')).toMatch(/999,999/);
  });

  it('an event keeps everything else, and its layout, when its sentence goes', () => {
    const compact = JSON.stringify([ev('old', { whyItMatters: 'An old sentence with 999,999 in it that nobody touched tonight.' }), ev('bad', { whyItMatters: 'It cost 77,000 dollars a day to keep it there.' })]);
    put(DAY, compact);
    settleWhy(root, { base: 'HEAD' });
    const text = readFileSync(join(root, DAY), 'utf8');
    expect(text).not.toContain('\n');
    expect(JSON.parse(text)[1]).toEqual(ev('bad'));
  });

  it('counts the new events that report deaths and came without a sentence', () => {
    const before = JSON.parse(readFileSync(join(root, DAY), 'utf8'));
    put(DAY, [...before, ev('visit'), ev('deaths', { title: 'Shelling kills two peacekeepers' }), ev('told', { title: 'Shelling kills three peacekeepers', whyItMatters: 'x' })]);
    expect(withoutWhy(root, 'HEAD')).toEqual(['unifil/deaths']);
    expect(withoutWhy(root, 'HEAD', 'other')).toEqual([]);
  });

  it('reads events of timeline eras too, and only the tracker asked for', () => {
    put('trackers/unifil/data/timeline.json', [{ era: '2026', events: [ev('era-bad', { whyItMatters: 'It cost 77,000 dollars a day to keep it there.' })] }]);
    expect(settleWhy(root, { base: 'HEAD', tracker: 'other' })).toEqual([]);
    expect(settleWhy(root, { base: 'HEAD', dryRun: true })).toHaveLength(1);
    expect(readFileSync(join(root, 'trackers/unifil/data/timeline.json'), 'utf8')).toContain('77,000');
    settleWhy(root, { base: 'HEAD' });
    expect(readFileSync(join(root, 'trackers/unifil/data/timeline.json'), 'utf8')).not.toContain('77,000');
  });

  it('knows a title said twice', () => {
    expect(repeatsTitle('Rail traffic over the Crimean Bridge was suspended.', 'Rail traffic over Crimean Bridge suspended after attack')).toBe(true);
    expect(repeatsTitle('It is the only rail link left between Russia and Crimea.', 'Rail traffic over Crimean Bridge suspended after attack')).toBe(false);
  });
});

describe('the field reaches both pipelines', () => {
  it('in the prompt and in the check, before Zod', () => {
    expect(renderWhyPrompt()).toContain('whyItMatters');
    // Until 2026-12-24 it said "most events need none", and 2 of 447 new events in four days had one.
    expect(renderWhyPrompt()).toMatch(/WRITE IT on every new event/);
    expect(renderAcronymPrompt()).toContain('the first time');
    for (const wf of ['update-data.yml', 'hourly-scan.yml']) {
      const src = readFileSync(`.github/workflows/${wf}`, 'utf8');
      expect(src, wf).toContain('set-output-file.sh why /tmp/why.txt');
      expect(src, wf).toMatch(/\$\{\{ steps\.(onto|ctx)\.outputs\.why \}\}/);
      expect(src, wf).toContain('npx tsx scripts/settle-why.ts --base HEAD');
    }
  });
});
