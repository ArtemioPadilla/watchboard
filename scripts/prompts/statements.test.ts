import { afterEach, describe, expect, it } from 'vitest';
import { rmSync } from 'node:fs';
import { loadStatementIndex } from '../../src/lib/ontology/statements-node';
import { makeRoot } from '../../tests/fixtures/statements-root';
import { appendStatements, trackerEvents, validateProposals } from '../ontology/statements-write';
import { STATEMENTS_INSTRUCTIONS, buildStatementsPrompt } from './statements';

let root = '';
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('buildStatementsPrompt', () => {
  it('lists the recorded facts, the contradicted roles and the reporting rules', () => {
    root = makeRoot();
    const res = validateProposals(
      [
        { property: 'headOfGovernment', subject: 'Israel', value: 'Gadi Eisenkot', validFrom: '2026-12-10', eventId: 'eisenkot-sworn-in' },
        { property: 'policyRate', subject: 'Banxico', value: '6.25%', validFrom: '2026-11-05', eventId: 'banxico-cut' },
      ],
      { idx: loadStatementIndex(root, { fresh: true }), events: trackerEvents(root, 'israel-watch'), tracker: 'israel-watch', pipeline: 'seed', now: new Date('2026-12-20T00:00:00Z') },
    );
    appendStatements(root, res.accepted);
    const p = buildStatementsPrompt('israel-watch', root, '2026-12-20');
    expect(p).toContain('- Head of government of Israel: Gadi Eisenkot since 2026-12-10 (Times of Israel)');
    expect(p).toContain('- Policy rate of Bank of Mexico: 6.25% since 2026-11-05 (Reuters) — KPI banxico-rate is written from it');
    expect(p).toContain('- netanyahu (Benjamin Netanyahu): its role says prime minister of Israel, but Gadi Eisenkot holds that office since 2026-12-10.');
    expect(p).not.toContain('- eisenkot (');
    expect(p).toContain(STATEMENTS_INSTRUCTIONS);
    // A step output, not a prompt block: no shell substitutions for the workflow to mangle.
    expect(p).not.toMatch(/\$\(|\$\{\{/);
  });
  it('says so when nothing is recorded', () => {
    root = makeRoot();
    expect(buildStatementsPrompt('israel-watch', root, '2026-12-20')).toContain('Recorded now: none for this tracker.');
  });
});
