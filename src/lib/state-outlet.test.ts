import { expect, it } from 'vitest';
import { stateOutlet } from './state-outlet';

it('says whose outlet it is in the language of the page, and nothing of the others', () => {
  expect(stateOutlet({ name: 'TASS', url: 'https://tass.com/economy/1' }, 'en')).toBe('state outlet (Russia)');
  expect(stateOutlet({ name: 'Al Jazeera', url: 'https://www.aljazeera.com/news/1' }, 'en')).toBe('outlet funded by the government of Qatar');
  expect(stateOutlet({ name: 'TASS', url: 'https://tass.com/economy/1' }, 'es')).toBe('medio del Estado (Rusia)');
  expect(stateOutlet({ name: 'TASS', url: 'https://tass.com/economy/1' }, 'fr')).toBe('média d’État (Russie)');
  expect(stateOutlet({ name: 'SANA', url: 'https://sana.sy/x' }, 'pt')).toBe('veículo estatal (Síria)');
  expect(stateOutlet({ name: 'Reuters', url: 'https://www.reuters.com/x' }, 'en')).toBeUndefined();
});
