import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { resolveStructuredOutput, structuredOutputFromExecution } from './structured-output';

const report = { searches: 6, kpis: [{ id: 'a', outcome: 'verified' }] };
// What claude-code-action writes for a session that reported, then went over
// --max-turns: the result message still carries the report (#642).
const overrun = JSON.stringify([
  { type: 'system', subtype: 'init' },
  { type: 'assistant', message: { content: [{ type: 'text', text: 'done' }] } },
  { type: 'result', subtype: 'error_max_turns', num_turns: 36, structured_output: report },
]);

describe('structuredOutputFromExecution', () => {
  it('reads the report from the last result message (JSON array or JSON lines)', () => {
    expect(JSON.parse(structuredOutputFromExecution(overrun))).toEqual(report);
    const lines = (JSON.parse(overrun) as unknown[]).map((m) => JSON.stringify(m)).join('\n');
    expect(JSON.parse(structuredOutputFromExecution(lines))).toEqual(report);
  });

  it('is empty without a file, without a result, or for a result with no report', () => {
    expect(structuredOutputFromExecution(null)).toBe('');
    expect(structuredOutputFromExecution('')).toBe('');
    expect(structuredOutputFromExecution('not json')).toBe('');
    expect(structuredOutputFromExecution(JSON.stringify([{ type: 'result', subtype: 'error_max_turns' }]))).toBe('');
  });
});

describe('resolveStructuredOutput', () => {
  it('prefers the step output when it is JSON', () => {
    expect(resolveStructuredOutput('{"x":1}', overrun)).toEqual({ json: '{"x":1}', source: 'output' });
  });

  it('falls back to the execution file when the action dropped the output', () => {
    for (const step of [undefined, '', '   ', 'garbage']) {
      const r = resolveStructuredOutput(step, overrun);
      expect(r.source).toBe('execution');
      expect(JSON.parse(r.json)).toEqual(report);
    }
  });

  it('says none when neither has a report', () => {
    expect(resolveStructuredOutput('', null)).toEqual({ json: '', source: 'none' });
  });
});

describe('CLI', () => {
  it('writes the recovered report, warns, and sets source/found outputs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'so-'));
    const exec = join(dir, 'exec.json');
    const out = join(dir, 'sub', 'report.json');
    const gho = join(dir, 'gh-output');
    writeFileSync(exec, overrun);
    writeFileSync(gho, '');
    const r = spawnSync('npx', ['tsx', 'scripts/ci/structured-output.ts', '--out', out, '--label', 'scout'], {
      encoding: 'utf8',
      env: { ...process.env, STRUCTURED_OUTPUT: '', EXECUTION_FILE: exec, GITHUB_OUTPUT: gho },
    });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('::warning::scout:');
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual(report);
    expect(readFileSync(gho, 'utf8')).toBe('source=execution\nfound=true\n');
  }, 30_000);

  it('writes an empty file and found=false when there is nothing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'so-'));
    const out = join(dir, 'report.json');
    const gho = join(dir, 'gh-output');
    writeFileSync(gho, '');
    const r = spawnSync('npx', ['tsx', 'scripts/ci/structured-output.ts', '--out', out], {
      encoding: 'utf8',
      env: { ...process.env, STRUCTURED_OUTPUT: '', EXECUTION_FILE: join(dir, 'missing.json'), GITHUB_OUTPUT: gho },
    });
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(out, 'utf8')).toBe('');
    expect(readFileSync(gho, 'utf8')).toBe('source=none\nfound=false\n');
  }, 30_000);
});
