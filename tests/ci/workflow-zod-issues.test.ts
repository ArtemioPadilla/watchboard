// Zod 4 removed `ZodError.errors`; the list is `ZodError.issues` (it already
// was in zod 3, `.errors` was an alias). The workflows validate tracker data
// with `npx tsx -e "..."` scripts embedded in YAML, which no type check ever
// sees. In update-data.yml such a script reading `result.error.errors.slice`
// throws a TypeError on the first invalid file, before it writes
// /tmp/zod-error-count.txt; the step ends in `|| true` and reads a missing
// count as zero, so invalid data would be reported `valid=true` and committed.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const WF_DIR = join(ROOT, '.github/workflows');
const workflows = readdirSync(WF_DIR).filter((f) => /\.ya?ml$/.test(f));

describe('inline Zod scripts in workflows', () => {
  it('finds the workflows that validate with Zod (a moved directory must not empty this test)', () => {
    const withZod = workflows.filter((f) => readFileSync(join(WF_DIR, f), 'utf8').includes('safeParse('));
    expect(withZod.length).toBeGreaterThanOrEqual(4);
  });

  it('read ZodError.issues, never the removed ZodError.errors', () => {
    const offenders: string[] = [];
    for (const f of workflows) {
      readFileSync(join(WF_DIR, f), 'utf8').split('\n').forEach((line, i) => {
        if (/\.error\??\.errors\b/.test(line)) offenders.push(`${f}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('the installed zod has no `errors` alias, so the guard above is load-bearing', () => {
    const r = z.object({ a: z.string() }).safeParse({});
    expect(r.success).toBe(false);
    if (r.success) return;
    expect(r.error.issues.map((i) => i.path.join('.'))).toEqual(['a']);
    expect((r.error as unknown as { errors?: unknown }).errors).toBeUndefined();
  });
});
