import { expect, it } from 'vitest';
import { economyOnPage } from './topic-files';

it('the economy of the spreadsheet is the one on the page, with the day of each figure and its source', () => {
  const texts: Record<string, string> = { '.econ-label': 'Petróleo Brent, por barril', '.econ-value': 'US$93.05', '.econ-change': '▲ +1.2 % desde el lunes' };
  const card = { dataset: { source: 'FRED', checked: '2026-12-30', day: '2026-12-29' }, querySelector: (s: string) => (s in texts ? { textContent: texts[s] } : s.includes('a') ? { href: 'https://f.test/' } : null) };
  expect(economyOnPage({ querySelectorAll: () => [card] } as never)).toEqual([
    { label: 'Petróleo Brent, por barril', value: 'US$93.05', change: '+1.2 % desde el lunes', source: 'FRED', sourceUrl: 'https://f.test/', lastUpdated: '2026-12-30', dataDate: '2026-12-29' },
  ]);
});
