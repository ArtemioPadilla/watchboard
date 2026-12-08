import { describe, expect, it } from 'vitest';
import { cycleTarget, inertSiblings } from './dialog-a11y';

describe('cycleTarget', () => {
  const items = ['take-tour', 'skip'];

  it('wraps from the last element to the first on Tab', () => {
    expect(cycleTarget(items, 'skip', false)).toBe('take-tour');
  });

  it('wraps from the first element to the last on Shift+Tab', () => {
    expect(cycleTarget(items, 'take-tour', true)).toBe('skip');
  });

  it('lets the browser move focus between elements in the middle', () => {
    expect(cycleTarget(['a', 'b', 'c'], 'a', false)).toBeNull();
    expect(cycleTarget(['a', 'b', 'c'], 'c', true)).toBeNull();
  });

  it('pulls focus back in when it is outside the dialog', () => {
    expect(cycleTarget(items, 'page-link', false)).toBe('take-tour');
    expect(cycleTarget(items, null, true)).toBe('skip');
  });

  // The bug this replaces: with the old trap, Tab from the first of two
  // buttons was answered by a second dialog's trap and never reached "skip".
  it('never keeps Tab on the same element when there are two', () => {
    for (const current of items) {
      const target = cycleTarget(items, current, false);
      expect(target === null ? items[items.indexOf(current) + 1] : target).not.toBe(current);
    }
  });

  it('has nothing to do in an empty dialog', () => {
    expect(cycleTarget([], null, false)).toBeNull();
  });
});

class FakeEl {
  inert = false;
  constructor(public name: string, public kids: FakeEl[] = []) {}
  contains(other: FakeEl | null): boolean {
    if (!other) return false;
    return other === this || this.kids.some((k) => k.contains(other));
  }
}

describe('inertSiblings', () => {
  it('makes everything except the dialog host inert and undoes only its own work', () => {
    const dialog = new FakeEl('dialog');
    const app = new FakeEl('app');
    const fab = new FakeEl('fab');
    const otherModalBackground = new FakeEl('already-inert');
    otherModalBackground.inert = true;
    const body = { children: [app, dialog, fab, otherModalBackground] };

    const undo = inertSiblings(dialog, body);
    expect(app.inert).toBe(true);
    expect(fab.inert).toBe(true);
    expect(dialog.inert).toBe(false);

    undo();
    expect(app.inert).toBe(false);
    expect(fab.inert).toBe(false);
    // Not ours to release.
    expect(otherModalBackground.inert).toBe(true);
  });

  it('keeps the ancestor that contains the dialog live', () => {
    const dialog = new FakeEl('dialog');
    const host = new FakeEl('host', [dialog]);
    const app = new FakeEl('app');
    inertSiblings(dialog, { children: [app, host] });
    expect(host.inert).toBe(false);
    expect(app.inert).toBe(true);
  });
});
