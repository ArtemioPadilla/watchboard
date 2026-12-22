import { describe, expect, it } from 'vitest';
import { loadStatementIndex } from '../../src/lib/ontology/statements-node';
import { validateProposals, type EventRecord } from './statements-write';
import { collect, leadingName, officeCandidate, rateCandidate, REVIEWED_OFFICES } from './statements-seed';

// The real catalog and subjects: these titles are the corpus's (2026-12-20).
const idx = loadStatementIndex(process.cwd(), { fresh: true });
const ev = (title: string, date = '2026-11-05'): EventRecord => ({ id: 'e', date, title, detail: '', sources: [] });
const MX = 'Q96';
const CL = 'Q298';
const GB = 'Q145';
const MM = 'Q836';

describe('rateCandidate', () => {
  const ok: Array<[string, string | null, string, string]> = [
    ['Banxico unexpectedly cuts policy rate 25bp to 6.25% on a split 3-2 vote', MX, 'local:banxico', '6.25%'],
    ['Fed Raises Interest Rates to 3.75%–4.00%, First Hike in Over Three Years', null, 'Q53536', '3.75-4.00%'],
    ['Fed Holds at 3.75-4.00% in 10-2 Split Vote; Cook and Hammack Dissent in Favor of a Hike', null, 'Q53536', '3.75-4.00%'],
    ['Banxico Cuts Benchmark Rate to 6.5% in Split Vote, Signals End of Two-Year Easing Cycle', MX, 'local:banxico', '6.5%'],
    ['Central Bank Raises Policy Rate to 4.75%, First Hike Since 2022', CL, 'local:central-bank-of-chile', '4.75%'],
    ['ECB raises key interest rates by 25 bps, deposit rate to 2.75%', null, 'Q8901', '2.75%'],
    ['Bank of England Raises Bank Rate to 4% in 8–1 Vote as CPI Inflation Seen Near 5% in 2027', GB, 'local:bank-of-england', '4%'],
  ];
  for (const [title, country, subject, value] of ok) {
    it(title.slice(0, 60), () => {
      expect(rateCandidate(ev(title), idx, country)).toMatchObject({ property: 'policyRate', subject, value });
    });
  }
  it('skips expectations, probabilities and two-rate titles', () => {
    expect(rateCandidate(ev('ECB Markets Signal Possible Rate Hike to 2.5% by Year-End as Iran War Stokes Inflation'), idx, null)).toMatch(/expectations/);
    expect(rateCandidate(ev('ECB June 11 Rate Hike at 99% Market Probability — Deposit Rate Expected to Rise to 2.25%'), idx, null)).toMatch(/probability/);
    expect(rateCandidate(ev('Central Bank Holds Rates at 19%/20%; Raises 2026 Inflation Forecast to 16–17%'), idx, 'Q79')).toMatch(/two rates/);
    expect(rateCandidate(ev('Mortgage rates rise to 7% as buyers retreat'), idx, null)).toBeNull();
  });
});

describe('officeCandidate', () => {
  it('reads who took which office of which country', () => {
    expect(officeCandidate(ev("Gadi Eisenkot wins Knesset confidence vote and is sworn in as Israel's prime minister, ending Netanyahu's tenure"), idx, null)).toMatchObject({
      property: 'headOfGovernment',
      subject: 'Q801',
      value: 'Gadi Eisenkot',
    });
    expect(officeCandidate(ev('András Baka Sworn In as President of Hungary'), idx, null)).toMatchObject({ property: 'headOfState', subject: 'Q28', value: 'András Baka' });
    expect(officeCandidate(ev('Andy Burnham Becomes Prime Minister, Sweeping Cabinet Reshuffle'), idx, GB)).toMatchObject({ subject: GB, value: 'Andy Burnham' });
    expect(officeCandidate(ev('Min Aung Hlaing Officially Sworn In as President — China and India Attend Inauguration'), idx, MM)).toMatchObject({ subject: MM, value: 'Min Aung Hlaing' });
    expect(officeCandidate(ev("Keiko Fujimori inaugurated as Peru's first elected woman president; vows crackdown"), idx, null)).toMatchObject({ subject: 'Q419', value: 'Keiko Fujimori' });
  });
  it('a shortened name the catalog knows resolves to the catalog person', () => {
    expect(officeCandidate(ev('De la Espriella Sworn In as President at Historic First Inauguration Outside Bogotá'), idx, 'Q739')).toMatchObject({ value: 'De la Espriella' });
    expect(idx.person('De la Espriella')).toMatchObject({ id: 'Q137204778', label: 'Abelardo de la Espriella' });
  });
  it('refuses regional offices, superlatives, titles without a name, deputies', () => {
    expect(officeCandidate(ev("St-Pierre Plamondon sworn in as Quebec's 34th premier"), idx, 'Q16')).toMatch(/not a state/);
    expect(officeCandidate(ev('SCOTUS Birthright Citizenship Arguments: Bipartisan Skepticism; Trump Becomes First Sitting President to Attend Oral Arguments'), idx, 'Q30')).toBeNull();
    expect(officeCandidate(ev("Iraqi Parliament Approves Cabinet — Iraq's Youngest PM Sworn In"), idx, 'Q796')).toBeNull();
    expect(officeCandidate(ev('Amran Sworn In as Vice President of Indonesia'), idx, 'Q252')).toBeNull();
  });
  it('leadingName stops at the verb', () => {
    expect(leadingName('José Antonio Kast Inaugurated as President')).toBe('José Antonio Kast');
    expect(leadingName('The new president')).toBeNull();
  });
});

describe('REVIEWED_OFFICES', () => {
  it('pass the same checks as the rest, on events the corpus still has', () => {
    const reviewed = collect(process.cwd(), idx).candidates.filter((c) => c.rule === 'reviewed');
    expect(reviewed.map((c) => c.event.id)).toEqual(REVIEWED_OFFICES.map((r) => r.eventId));
    for (const c of reviewed) {
      const res = validateProposals([c.proposal], { idx, events: new Map([[c.event.id, c.event]]), tracker: c.tracker, pipeline: 'seed', now: new Date('2026-12-22T00:00:00Z') });
      expect(res.rejected, c.event.id).toEqual([]);
      expect(res.accepted[0].validFrom).toBe(c.proposal.validFrom);
    }
  });
});
