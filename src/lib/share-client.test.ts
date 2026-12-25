import { describe, expect, it, vi } from 'vitest';
import { shareOrCopy } from './share-client';

const nav = (share?: () => Promise<void>, write: () => Promise<void> = async () => {}) => ({ share, clipboard: { writeText: vi.fn(write) } }) as unknown as Navigator & { clipboard: { writeText: ReturnType<typeof vi.fn> } };

describe('sharing a page', () => {
  it("uses the phone's menu, or copies the address where there is none", async () => {
    expect(await shareOrCopy('u', 't', nav(async () => {}))).toBe('shared');
    const n = nav();
    expect(await shareOrCopy('u', 't', n)).toBe('copied');
    expect(n.clipboard.writeText).toHaveBeenCalledWith('u');
  });
  it('copies nothing when the reader closes the menu, and says when it could not', async () => {
    const n = nav(async () => { throw Object.assign(new Error(), { name: 'AbortError' }); });
    expect(await shareOrCopy('u', 't', n)).toBe('cancelled');
    expect(n.clipboard.writeText).not.toHaveBeenCalled();
    expect(await shareOrCopy('u', 't', nav(undefined, async () => { throw new Error(); }))).toBe('failed');
  });
});
