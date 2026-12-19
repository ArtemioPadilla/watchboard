/**
 * scripts/ci/pin-actions.ts: what it rewrites, what it leaves alone, and how
 * it reads `git ls-remote`. No network: the resolver is injected.
 */
import { describe, it, expect, vi } from 'vitest';
import { parseUses, pinText, shaFromLsRemote } from '../../scripts/ci/pin-actions';

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);

describe('pin-actions', () => {
  it('parses owner/repo[/path]@ref and skips local and docker refs', () => {
    expect(parseUses('actions/checkout@v5')).toEqual({ repo: 'actions/checkout', action: 'actions/checkout', ref: 'v5' });
    expect(parseUses('github/codeql-action/init@v3')).toEqual({ repo: 'github/codeql-action', action: 'github/codeql-action/init', ref: 'v3' });
    expect(parseUses('./.github/actions/decider-serve')).toBeNull();
    expect(parseUses('docker://alpine:3')).toBeNull();
    expect(parseUses('checkout@v5')).toBeNull();
  });

  it('rewrites tags to `@<sha> # <tag>`, keeps indentation, quotes and pinned refs', () => {
    const text = [
      'jobs:',
      '  a:',
      '    steps:',
      '      - uses: actions/checkout@v5',
      '        with: { ref: main }',
      "      - uses: 'actions/setup-node@v5'",
      `      - uses: actions/cache@${SHA_B} # v4`,
      '      - uses: ./.github/actions/decider-serve',
      '      - name: x',
      '        uses: docker/login-action@v3 # login',
      '      - run: echo "uses: actions/checkout@v5"',
    ].join('\n');
    const resolve = vi.fn((_repo: string, ref: string) => (ref === 'v3' ? SHA_B : SHA_A));
    const out = pinText(text, 'wf.yml', resolve);
    const lines = out.text.split('\n');
    expect(lines[3]).toBe(`      - uses: actions/checkout@${SHA_A} # v5`);
    expect(lines[5]).toBe(`      - uses: 'actions/setup-node@${SHA_A}' # v5`);
    expect(lines[6]).toBe(`      - uses: actions/cache@${SHA_B} # v4`);
    expect(lines[7]).toBe('      - uses: ./.github/actions/decider-serve');
    expect(lines[9]).toBe(`        uses: docker/login-action@${SHA_B} # v3`);
    expect(lines[10]).toBe('      - run: echo "uses: actions/checkout@v5"');
    expect(out.changes.map((c) => c.line)).toEqual([4, 6, 10]);
    expect(resolve).toHaveBeenCalledWith('actions/checkout', 'v5');
  });

  it('leaves a ref it cannot resolve untouched and reports it', () => {
    const text = '      - uses: some/action@v1';
    const out = pinText(text, 'wf.yml', () => { throw new Error('no tag'); });
    expect(out.text).toBe(text);
    expect(out.unresolved).toEqual([{ file: 'wf.yml', line: 1, uses: 'some/action@v1', error: 'no tag' }]);
  });

  it('prefers the peeled commit of an annotated tag', () => {
    const ls = `${SHA_A}\trefs/tags/v1\n${SHA_B}\trefs/tags/v1^{}\n`;
    expect(shaFromLsRemote(ls, 'v1')).toBe(SHA_B);
    expect(shaFromLsRemote(`${SHA_A}\trefs/tags/v5\n`, 'v5')).toBe(SHA_A);
    expect(shaFromLsRemote(`${SHA_A}\trefs/heads/main\n`, 'main')).toBe(SHA_A);
    expect(shaFromLsRemote('', 'v9')).toBeNull();
  });
});
