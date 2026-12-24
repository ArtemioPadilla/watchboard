import { describe, it, expect } from 'vitest';
import { claimStanding, claimStatusMeta, openFirst, resolveClaimStatus, sideName, CLAIM_STATUSES, STANDING_MAX } from './claim-status';
import { ClaimSchema } from './schemas';

const base = { id: 'c', question: 'q', sideA: { label: 'a', text: 'a' }, sideB: { label: 'b', text: 'b' }, resolution: 'r' };

describe('resolveClaimStatus', () => {
  it('infers contested for legacy rows', () => {
    expect(resolveClaimStatus({})).toBe('contested');
    expect(resolveClaimStatus({ status: undefined })).toBe('contested');
  });
  it('treats an unknown string as contested rather than trusting it', () => {
    expect(resolveClaimStatus({ status: 'maybe' as never })).toBe('contested');
    expect(claimStatusMeta({ status: 'MAYBE' as never }).status).toBe('contested');
  });
  it('passes through every known status', () => {
    for (const s of CLAIM_STATUSES) expect(resolveClaimStatus({ status: s })).toBe(s);
  });
  it('carries icon and tone', () => {
    expect(claimStatusMeta({ status: 'retracted' })).toMatchObject({ status: 'retracted', tone: 'red' });
    expect(claimStatusMeta({})).toMatchObject({ status: 'contested', tone: 'amber' });
  });
});

describe('what the answer says about the status (audit h1a 13, h4b 10)', () => {
  const st = (resolution: string) => resolveClaimStatus({ resolution });
  it('a question its own answer closes is not contested', () => {
    expect(st('Confirmed by DNA — government confirmation stands; body-double claims unsupported')).toBe('resolved');
    expect(st('Experimentally resolved in favor of quantum mechanics.')).toBe('resolved');
    expect(st('No peer-reviewed evidence supports an MMR-autism link.')).toBe('unsupported');
  });
  it('and one that is only partly closed still is', () => {
    for (const r of ['Partially resolved with contested denial', 'EFFECTIVELY CLOSED — Commercial traffic has halted', 'RESOLVED for now (Aug 28, 2026)', 'Resolved with a split answer. The coroner', 'Legally settled as constitutional. Politically contested: the ACA'] ) expect(st(r), r).toBe('contested');
  });
  it('puts what is open before what was answered', () => {
    expect(openFirst([{ resolution: 'Resolved. A' }, { resolution: 'Talks go on.' }]).map((c) => c.resolution)).toEqual(['Talks go on.', 'Resolved. A']);
  });
});

describe('where it stands', () => {
  it('says nothing when the answer is only that there is none', () => {
    expect(claimStanding('Unresolved.')).toBeUndefined();
    expect(claimStanding('Unresolved — annual reviews will continue until 2036.')).toBe('Annual reviews will continue until 2036.');
    expect(claimStanding('Sin resolver. El Tribunal decide en enero.')).toBe('El Tribunal decide en enero.');
  });
  it('drops the headings of the run log and keeps two sentences', () => {
    expect(claimStanding('JUNE 5 UPDATE — MAY JOBS BLOWOUT: No official recession. Payrolls rose 172,000. More. And more.')).toBe('No official recession. Payrolls rose 172,000.');
    expect(claimStanding('Unresolved and escalating as of Sep 4, 2026. A widening bloc of federations has withdrawn its support.')).toBe('A widening bloc of federations has withdrawn its support.');
    expect(claimStanding('June 7 status: The talks go on.')).toBe('The talks go on.');
    expect(claimStanding('UNCONFIRMED — The leak sent markets rallying.')).toBe('Unconfirmed — The leak sent markets rallying.');
    expect(claimStanding(`${'A clause about the case, '.repeat(700)}end.`)!.length).toBeLessThanOrEqual(STANDING_MAX + 1);
  });
  it('names a side without judging it', () => {
    expect(sideName('UN / Health Authorities (validated)')).toBe('UN / Health Authorities');
    expect(sideName('Mexico (Sheinbaum government)')).toBe('Mexico (Sheinbaum government)');
  });
});

describe('ClaimSchema.status', () => {
  it('accepts the taxonomy and stays optional', () => {
    expect(ClaimSchema.parse(base).status).toBeUndefined();
    expect(ClaimSchema.parse({ ...base, status: 'unverifiable' }).status).toBe('unverifiable');
  });
  it('rejects free text', () => {
    expect(ClaimSchema.safeParse({ ...base, status: 'maybe' }).success).toBe(false);
  });
});
