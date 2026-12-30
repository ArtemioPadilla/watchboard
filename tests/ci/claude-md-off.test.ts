/**
 * A session of a workflow does not load CLAUDE.md, unless its work is the code.
 *
 * On 2026-12-30 a session that answers one word cost 0.41 with it and 0.05
 * without: 90,000 tokens, written to the cache once per session and read
 * again at every turn, in about 125 sessions a day. The weekly window ran out
 * on 25 December and three nightlies did nothing.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

const WF = '.github/workflows';
const OFF = 'CLAUDE_CODE_DISABLE_CLAUDE_MDS';

/** `file#job#step id` → why it reads the guide. */
const READS_THE_GUIDE: Record<string, string> = {
  'self-heal.yml#repair#session': 'writes a fix to the code of this repository',
  'self-review.yml#review#analyse': 'judges the code against its own rules',
};

type Env = Record<string, unknown>;
interface Step { id?: string; name?: string; uses?: string; env?: Env }

const sessions = readdirSync(WF).filter((f) => f.endsWith('.yml')).flatMap((file) => {
  const wf = parse(readFileSync(join(WF, file), 'utf8'), { merge: true }) as { env?: Env; jobs?: Record<string, { env?: Env; steps?: Step[] }> };
  return Object.entries(wf.jobs ?? {}).flatMap(([job, j]) => (j.steps ?? [])
    .filter((s) => s.uses?.startsWith('anthropics/claude-code-action@'))
    .map((s) => ({ key: `${file}#${job}#${s.id ?? s.name}`, off: String({ ...wf.env, ...j.env, ...s.env }[OFF] ?? '') === '1' })));
});

describe('CLAUDE.md in the workflows', () => {
  it('finds the sessions', () => expect(sessions.length).toBeGreaterThan(25));

  it('only the sessions that work on the code load it', () => {
    expect(sessions.filter((s) => !s.off).map((s) => s.key).sort()).toEqual(Object.keys(READS_THE_GUIDE).sort());
  });
});
