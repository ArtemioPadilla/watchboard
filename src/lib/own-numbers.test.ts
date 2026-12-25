import { expect, it } from 'vitest';
import { ownNumbers, withOwnNumbers } from './own-numbers';

it('keeps a French figure on one line, and leaves a year beside a count alone', () => {
  expect(ownNumbers('près de 13 000 nomades, 1 250 000 déplacés et 6,2 %', 'fr')).toBe('près de 13\u202f000 nomades, 1\u202f250\u202f000 déplacés et 6,2\u202f%');
  expect(ownNumbers('en 2024 300 personnes', 'fr')).toBe('en 2024 300 personnes');
  expect(ownNumbers('13 000', 'es')).toBe('13 000');
  expect(withOwnNumbers([{ detail: '2 640 morts', tier: 2, sources: [{ url: 'https://x.org/1 000' }] }], 'fr')[0].detail).toBe('2\u202f640 morts');
});
