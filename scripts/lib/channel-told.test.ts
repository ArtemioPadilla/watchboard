import { describe, expect, it } from 'vitest';
import { toldInChannel } from './channel-told';
import type { SentLog } from './telegram-updates';

const NOW = new Date('2026-12-28T10:31:00Z');
// What these words weighed in the light scan's triage log of that day; others count as rare.
const pool = { distinctiveIdf: 6.3, idf: new Map(Object.entries({
  28: 7.1, ukraine: 4.7, strik: 4.8, inside: 6.9, russia: 4.9, using: 6.7, ballistic: 6.5, missile: 5.4, first: 5, time: 5.1, zelensky: 6.2, struck: 6.6, russian: 4.7,
  plant: 6.3, exclusively: 8.9, ukrainian: 6, made: 6.3, missil: 6.3, includ: 5.8, sunday: 6.9, president: 4.7, volodymyr: 7.2, donald: 5.7, trump: 3.8, arranca: 9.3,
  ofensiva: 8.7, contra: 5.8, cuba: 4.4, confirma: 7.3, ataque: 5.9, precision: 7.1, base: 6.8, militar: 6, habana: 7.9, presidente: 7, lune: 7.1, diciembre: 5.8,
  ejercito: 6.8, estad: 6.3, unid: 6.6, lanzo: 8.9, ataqu: 6.7, programa: 8, dron: 5.8, misil: 8.1,
})) };
const log = (text: string, sentAt: string, titles = [text]): SentLog => ({ entries: [{
  key: 'hourly::x::1', status: 'sent', sentAt, telegramMessageId: 7,
  post: { tracker: 'x', eventIds: [], titles, said: [text], deaths: 0, kinds: [], head: '', foot: '', text, viaPhoto: true, updates: [], touchedAt: sentAt },
}] });

describe('toldInChannel', () => {
  const own = 'Ukraine struck a Russian plant using exclusively Ukrainian-made missiles, including its own ballistic missiles, for the first time on Sunday, President Volodymyr Zelensky said';
  const alert = 'Ukraine strikes inside Russia using its own ballistic missile for first time, Zelensky says - CNN';
  const cuba = 'El presidente Donald Trump dijo el lunes 28 de diciembre que el ejército de Estados Unidos lanzó ataques de precisión contra el programa de drones y misiles de Cuba, y el secretario de Defensa, Pete Hegseth, dijo que se destruyeron drones de ataque aéreos y marítimos';
  const arranca = 'Donald Trump arranca ofensiva contra Cuba: Confirma ataque de precisión a base militar de La Habana - El Financiero';

  it('the two alerts of 28 December that repeated a message', () => {
    expect(toldInChannel(alert, log(own, '2026-12-28T02:10:00Z'), 'en', pool, new Date('2026-12-28T02:31:00Z'))).toMatchObject({ messageId: 7 });
    expect(toldInChannel(arranca, log(cuba, '2026-12-28T09:14:00Z', ['US strikes Cuba']), 'es', pool, NOW)).toMatchObject({ messageId: 7 });
  });

  it('not another story, an older message, one never sent, or a higher toll', () => {
    expect(toldInChannel('Russia launches ballistic missile attack on Kyiv', log(own, '2026-12-28T09:00:00Z'), 'en', pool, NOW)).toBeNull();
    expect(toldInChannel(alert, log(own, '2026-12-27T09:00:00Z'), 'en', pool, NOW)).toBeNull();
    const waiting = log(own, '2026-12-28T09:00:00Z');
    waiting.entries[0].status = 'rejected';
    expect(toldInChannel(alert, waiting, 'en', pool, NOW)).toBeNull();
    const flood = (n: number) => `Floods in Ecuador's Esmeraldas province kill at least ${n} people`;
    expect(toldInChannel(flood(12), log(flood(12), '2026-12-28T09:00:00Z'), 'en', pool, NOW)).not.toBeNull();
    expect(toldInChannel(flood(31), log(flood(12), '2026-12-28T09:00:00Z'), 'en', pool, NOW)).toBeNull();
    expect(toldInChannel(alert, { entries: [] }, 'en', pool, NOW)).toBeNull();
  });
});
