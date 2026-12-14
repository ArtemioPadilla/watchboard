import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { canDecide, dispatchDraft, publishBoard, type Gh } from './story-queue';
import { emptyState, type Story } from './lib/story-queue';

const NOW = new Date('2026-12-14T12:00:00Z');

// CI runners set GITHUB_REPOSITORY; the fake gh keys below assume it is empty.
beforeAll(() => { vi.stubEnv('GITHUB_REPOSITORY', ''); });
afterAll(() => { vi.unstubAllEnvs(); });

function fakeGh(answers: Record<string, string> = {}, fail: RegExp | null = null) {
  const calls: Array<{ args: string[]; input?: string }> = [];
  const gh: Gh = (args, input) => {
    calls.push({ args, input });
    const key = args.slice(0, 2).join(' ');
    if (fail && fail.test(args.join(' '))) throw new Error('gh failed');
    return answers[key] ?? '';
  };
  return { gh, calls };
}

describe('publishBoard', () => {
  it('creates the board the first time and returns its number', () => {
    const { gh, calls } = fakeGh({ 'issue create': 'https://github.com/o/r/issues/612\n' });
    expect(publishBoard(emptyState(NOW), 'body', gh)).toBe(612);
    expect(calls[0].args).toContain('--body-file');
    expect(calls[0].input).toBe('body');
  });

  it('edits the open board instead of opening another', () => {
    const { gh, calls } = fakeGh({ 'api repos//issues/612': 'open' });
    expect(publishBoard({ ...emptyState(NOW), boardIssue: 612 }, 'b2', gh)).toBe(612);
    expect(calls.map((c) => c.args[0] + ' ' + c.args[1])).toEqual(['api repos//issues/612', 'issue edit']);
  });

  it('opens a new board when the old one was closed, and throws when gh gives no URL', () => {
    const closed = fakeGh({ 'api repos//issues/612': 'closed', 'issue create': 'https://github.com/o/r/issues/700' });
    expect(publishBoard({ ...emptyState(NOW), boardIssue: 612 }, 'b', closed.gh)).toBe(700);
    expect(() => publishBoard(emptyState(NOW), 'b', fakeGh({ 'issue create': 'oops' }).gh)).toThrow();
  });
});

describe('dispatchDraft', () => {
  const story = { slug: 'tunisia-saied-protest-crisis', name: 'Tunisia protests', topic: 'Protests; `rm -rf` "quoted"', country: 'TN', domain: 'governance' } as Story;

  it('dispatches init-tracker.yml as a draft with no seed, arguments as data', () => {
    const { gh, calls } = fakeGh();
    dispatchDraft(story, gh, '2026-12-14');
    const a = calls[0].args;
    expect(a.slice(0, 3)).toEqual(['workflow', 'run', 'init-tracker.yml']);
    expect(a).toContain('draft=true');
    expect(a).toContain('auto_seed=false');
    expect(a).toContain('start_date=2026-12-14');
    expect(a).toContain('topic=Tunisia protests: Protests; `rm -rf` "quoted"');
  });
});

describe('canDecide', () => {
  it('accepts write access or more, nothing else', () => {
    expect(canDecide('owner', fakeGh({ 'api repos//collaborators/owner/permission': 'admin' }).gh)).toBe(true);
    expect(canDecide('someone', fakeGh({ 'api repos//collaborators/someone/permission': 'read' }).gh)).toBe(false);
    expect(canDecide('x', fakeGh({}, /permission/).gh)).toBe(false);
    expect(canDecide('bad name;', fakeGh().gh)).toBe(false);
  });
});
