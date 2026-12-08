// AI-01 / S-01 regression guards for the workflow files.
//
// claude-code-action's inputs (`prompt:`, `claude_args:`) are handed to the
// action as-is: no shell ever sees them. A `$(cat /tmp/schemas.txt)` there
// reaches the model as those literal characters. That is what happened to the
// hourly act agent (job 145558049924): no schema, no tracker config, no media,
// and "today is $(date -u +%Y-%m-%d)" — with every run reported green.
// Dynamic content has to arrive as a `${{ steps.<id>.outputs.<name> }}`
// expression, which GitHub does expand in action inputs.
import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const WF_DIR = join(ROOT, '.github/workflows');

/** Inputs that only claude-code-action reads and that never pass through a shell. */
const AGENT_INPUTS = ['prompt', 'direct_prompt', 'override_prompt', 'claude_args'];

/**
 * Shell syntax that means someone expected a shell to run: `$(...)` command
 * substitution and `${VAR}` parameter expansion. `${{ ... }}` (a GitHub
 * expression, which is expanded) is not matched.
 */
const SHELL_ISM = /\$\(|\$\{(?!\{)/;

export interface YamlValue {
  key: string;
  line: number; // 1-based line of the key
  value: string;
}

/**
 * Values of every `<key>:` in a YAML file, block scalars included. Dependency
 * free on purpose: the repo has no direct YAML parser, and the shapes in our
 * workflows are `key: inline`, `key: |` and `key: >-` followed by lines
 * indented deeper than the key.
 */
export function valuesOf(yaml: string, keys: string[]): YamlValue[] {
  const lines = yaml.split('\n');
  const keyRe = new RegExp(`^(\\s*)(?:-\\s+)?(${keys.join('|')}):(?:\\s+(.*))?$`);
  const out: YamlValue[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(keyRe);
    if (!m) continue;
    const indent = m[1].length;
    const body: string[] = [];
    const inline = (m[3] ?? '').trim();
    if (inline && !/^[|>][-+]?\d*(\s+#.*)?$/.test(inline)) body.push(inline);
    let j = i + 1;
    for (; j < lines.length; j++) {
      const l = lines[j];
      if (l.trim() === '') { body.push(''); continue; }
      if (l.length - l.trimStart().length <= indent) break;
      body.push(l.trim());
    }
    out.push({ key: m[2], line: i + 1, value: body.join('\n').trim() });
    i = j - 1;
  }
  return out;
}

const workflows = readdirSync(WF_DIR)
  .filter(f => f.endsWith('.yml') || f.endsWith('.yaml'))
  .map(f => ({ name: f, src: readFileSync(join(WF_DIR, f), 'utf8') }));

describe('valuesOf', () => {
  const yaml = [
    'jobs:',
    '  a:',
    '    steps:',
    '      - uses: anthropics/claude-code-action@v1',
    '        with:',
    '          claude_args: "--max-turns 5"',
    '          prompt: |',
    '            Line one',
    '',
    '            Today is $(date -u +%Y-%m-%d)',
    '      - run: echo $(date)',
    '      - with:',
    '          prompt: >-',
    '            folded ${{ steps.x.outputs.y }}',
  ].join('\n');

  it('reads inline values and block scalars up to the next shallower line', () => {
    const v = valuesOf(yaml, AGENT_INPUTS);
    expect(v.map(x => [x.key, x.line])).toEqual([['claude_args', 6], ['prompt', 7], ['prompt', 13]]);
    expect(v[0].value).toBe('"--max-turns 5"');
    expect(v[1].value).toBe('Line one\n\nToday is $(date -u +%Y-%m-%d)');
    expect(v[2].value).toBe('folded ${{ steps.x.outputs.y }}');
  });

  it('flags the literal substitution, and only it', () => {
    const bad = valuesOf(yaml, AGENT_INPUTS).filter(v => SHELL_ISM.test(v.value));
    expect(bad.map(v => v.line)).toEqual([7]);
  });

  it('matches shell syntax but not GitHub expressions', () => {
    expect(SHELL_ISM.test('$(cat /tmp/x)')).toBe(true);
    expect(SHELL_ISM.test('${HOME}/x')).toBe(true);
    expect(SHELL_ISM.test('${{ steps.run.outputs.today }}')).toBe(false);
    expect(SHELL_ISM.test('costs $5 (or more)')).toBe(false);
  });
});

describe('agent prompts in .github/workflows', () => {
  const found = workflows.flatMap(w => valuesOf(w.src, AGENT_INPUTS).map(v => ({ ...v, file: w.name })));

  it('finds the prompts (an extractor that finds nothing would pass everything)', () => {
    const prompts = found.filter(v => v.key === 'prompt');
    expect(prompts.length).toBeGreaterThanOrEqual(12);
    for (const f of ['hourly-scan.yml', 'seed-tracker.yml', 'init-tracker.yml', 'batch-init-trackers.yml']) {
      expect(prompts.some(p => p.file === f), f).toBe(true);
    }
    expect(prompts.every(p => p.value.length > 0)).toBe(true);
  });

  it('contain no shell substitution, which the action would pass to the model verbatim', () => {
    const offenders = found
      .filter(v => SHELL_ISM.test(v.value))
      .map(v => `${v.file}:${v.line} ${v.key}: ${v.value.split('\n').find(l => SHELL_ISM.test(l))}`);
    expect(offenders).toEqual([]);
  });

  it('every step output a prompt reads is produced by a step with that id', () => {
    for (const w of workflows) {
      for (const v of valuesOf(w.src, AGENT_INPUTS)) {
        for (const m of v.value.matchAll(/\$\{\{\s*steps\.([\w-]+)\.outputs\.([\w-]+)\s*\}\}/g)) {
          expect(w.src, `${w.name}:${v.line} reads steps.${m[1]}.outputs.${m[2]}`).toMatch(
            new RegExp(`\\n\\s+id: ${m[1]}\\n`),
          );
        }
      }
    }
  });
});

describe('hourly-scan.yml act job (S-01)', () => {
  const src = readFileSync(join(WF_DIR, 'hourly-scan.yml'), 'utf8');
  const runs = valuesOf(src, ['run']);

  it('never interpolates the triage plan into a shell script', () => {
    expect(runs.length).toBeGreaterThan(10);
    const offenders = runs.filter(r => /\$\{\{\s*(matrix\.entry|needs\.scan\.outputs)/.test(r.value));
    expect(offenders.map(r => `hourly-scan.yml:${r.line}`)).toEqual([]);
  });

  it('validates slugs before building the matrix, and again at the top of the act job', () => {
    const parse = src.split(/\n\s+- name: /).find(s => s.startsWith('Parse triage results\n'));
    expect(parse).toMatch(/npx tsx scripts\/ci\/parse-triage-plan\.ts /);
    const act = src.slice(src.indexOf('\n  act:\n'));
    const firstStep = act.split(/\n\s+- /)[1];
    expect(firstStep).toMatch(/^name: Check tracker slug\n/);
    expect(firstStep).toContain('^[a-z0-9][a-z0-9-]{0,59}$');
  });
});

describe('scripts/ci/parse-triage-plan.ts', () => {
  const run = (plan: unknown) => {
    const dir = mkdtempSync(join(tmpdir(), 'triage-'));
    const planPath = join(dir, 'plan.json');
    const outPath = join(dir, 'matrix.json');
    const ghOut = join(dir, 'gh-output');
    writeFileSync(planPath, JSON.stringify(plan));
    writeFileSync(ghOut, '');
    const r = spawnSync(join(ROOT, 'node_modules/.bin/tsx'), ['scripts/ci/parse-triage-plan.ts', planPath, outPath], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, GITHUB_OUTPUT: ghOut },
    });
    return { r, matrix: JSON.parse(readFileSync(outPath, 'utf8')), ghOut: readFileSync(ghOut, 'utf8') };
  };

  it('drops `a";id;"` and writes only well-formed outputs', () => {
    const { r, matrix, ghOut } = run({
      updates: [{ tracker: 'iran-conflict', events: [] }],
      newTrackers: [{ suggestedSlug: 'a";id;"', triggerEvent: {} }],
    });
    expect(r.status, r.stderr).toBe(0);
    expect(matrix.map((e: { tracker: string }) => e.tracker)).toEqual(['iran-conflict']);
    expect(r.stderr).toContain('invalid-slug');
    // Every line is key=value: the logs that used to land here are on stderr.
    const lines = ghOut.trimEnd().split('\n');
    expect(lines.map(l => l.split('=')[0])).toEqual(['has_actions', 'plan_json']);
    expect(lines[0]).toBe('has_actions=true');
    expect(ghOut).not.toContain(';id;');
  }, 20_000);

  it('reports no actions when every entry is dropped', () => {
    const { r, matrix, ghOut } = run({ updates: [], newTrackers: [{ suggestedSlug: '$(id)' }] });
    expect(r.status, r.stderr).toBe(0);
    expect(matrix).toEqual([]);
    expect(ghOut).toBe('has_actions=false\nplan_json=[]\n');
  }, 20_000);
});

describe('scripts/ci/set-output-file.sh', () => {
  const setOutput = (name: string, content: string | null) => {
    const dir = mkdtempSync(join(tmpdir(), 'ghout-'));
    const file = join(dir, 'in.txt');
    const ghOut = join(dir, 'gh-output');
    if (content !== null) writeFileSync(file, content);
    writeFileSync(ghOut, '');
    const r = spawnSync('bash', [join(ROOT, 'scripts/ci/set-output-file.sh'), name, file], {
      encoding: 'utf8',
      env: { ...process.env, GITHUB_OUTPUT: ghOut },
    });
    return { r, out: readFileSync(ghOut, 'utf8') };
  };

  /** Parse $GITHUB_OUTPUT the way the runner does for `name<<DELIM` entries. */
  const parse = (out: string) => {
    const lines = out.split('\n');
    const m = lines[0].match(/^([\w-]+)<<(.+)$/);
    expect(m).not.toBeNull();
    const end = lines.indexOf(m![2], 1);
    expect(end).toBeGreaterThan(0);
    return { name: m![1], delim: m![2], value: lines.slice(1, end).join('\n'), rest: lines.slice(end + 1).join('\n') };
  };

  it('round-trips multi-line content that contains EOF and a would-be delimiter', () => {
    const content = 'line 1\nEOF\nprompt<<EOF\n$(id) `id` ${{ x }}\n';
    const { r, out } = setOutput('schemas', content);
    expect(r.status, r.stderr).toBe(0);
    const p = parse(out);
    expect(p.name).toBe('schemas');
    expect(p.delim).toMatch(/^ghadelim_[0-9a-f]{32}$/);
    expect(p.value).toBe(content.replace(/\n$/, ''));
    expect(p.rest).toBe('');
  });

  it('closes the delimiter on its own line when the file has no final newline', () => {
    const { r, out } = setOutput('config', '{"slug":"x"}');
    expect(r.status, r.stderr).toBe(0);
    expect(parse(out).value).toBe('{"slug":"x"}');
  });

  it('uses a fresh delimiter each call', () => {
    expect(parse(setOutput('a', 'x\n').out).delim).not.toBe(parse(setOutput('a', 'x\n').out).delim);
  });

  it('fails rather than set an empty prompt section', () => {
    for (const content of [null, '']) {
      const { r, out } = setOutput('schemas', content);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain('missing or empty');
      expect(out).toBe('');
    }
  });
});
