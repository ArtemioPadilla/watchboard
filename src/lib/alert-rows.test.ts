import { describe, expect, it } from 'vitest';
import { alertRows, alertTitle } from './alert-rows';
import type { AlertEntry } from './alerts-file';

const entry = (id: string, title: string, score = 0.9, tracker = 'gaza-war') => ({ id, title, score, tracker, severity: score > 0.9 ? 'critical' : 'elevated' }) as AlertEntry;

describe('alerts as rows', () => {
  it('shows the headline, not the link, the entities or the rest of the post', () => {
    expect(alertTitle('Israeli strike kills two in Gaza https://aje.news/nxnboj')).toBe('Israeli strike kills two in Gaza');
    expect(alertTitle('⚡️Russian attacks kill 14 across Ukraine.\n\nThe casualties came amid a broad…')).toBe('Russian attacks kill 14 across Ukraine.');
    expect(alertTitle('IDF chief &#x27;ashamed&#x27; of failure')).toBe("IDF chief 'ashamed' of failure");
    expect(alertTitle('¿Qué pasó en Gaza?')).toBe('¿Qué pasó en Gaza?');
  });
  it('folds the same headline from two places, with the worst severity', () => {
    const rows = alertRows([
      entry('1', 'Israeli strike kills two in Gaza as children’s hospital generator fails', 0.86),
      entry('2', 'Two killed in Damascus'),
      entry('3', "Israeli strike kills two in Gaza as children's hospital generator fails https://aje.news/x", 0.95, 'israel-palestine'),
    ]);
    expect(rows.map((r) => [r.id, r.repeats, r.severity])).toEqual([['1', 1, 'critical'], ['2', 0, 'elevated']]);
  });
});
