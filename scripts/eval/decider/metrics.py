"""Precision and recall per class, as tests/scan-scoring.test.ts measures them, for the
keyword routing and for each results file given, plus the two combined policies.

  python scripts/eval/decider/metrics.py scripts/eval/decider/results/e2b-hybrid.jsonl
"""
import json, sys, statistics
cands = {c['id']: c for c in json.load(open('tests/fixtures/scan-scoring/candidates.json'))['candidates']}
kw = {x['id']: x['kw'] for x in json.load(open('scripts/eval/decider/results/kw.json'))}
def measure(pred, ids):
    acc = {k: {'tp': 0, 'p': 0, 'e': 0} for k in ('alert', 'queue', 'discard', 'actionable')}
    for i in ids:
        g, w = pred[i], cands[i]['expected']
        right = g['tracker'] in w['trackers']
        acc[g['decision']]['p'] += 1; acc[w['decision']]['e'] += 1
        if g['decision'] == w['decision'] and (g['decision'] == 'discard' or right): acc[g['decision']]['tp'] += 1
        ga, wa = g['decision'] != 'discard', w['decision'] != 'discard'
        acc['actionable']['p'] += ga; acc['actionable']['e'] += wa
        if ga and wa and right: acc['actionable']['tp'] += 1
    return {k: (v['tp'] / v['p'] if v['p'] else 0, v['tp'] / v['e'] if v['e'] else 0) for k, v in acc.items()}
def show(name, m):
    print(f'{name:28s} ' + '  '.join(f"{k} P{p:.2f} R{r:.2f}" for k, (p, r) in m.items()))
runs = {}
for f in sys.argv[1:]:
    rows = [json.loads(l) for l in open(f)]
    runs[f] = {r['id']: r for r in rows}
ids = sorted(set.intersection(*[set(r) for r in runs.values()])) if runs else sorted(cands)
print('n =', len(ids))
show('keywords (today)', measure(kw, ids))
for f, r in runs.items():
    show(f.split('/')[-1], measure(r, ids))
    ms = [r[i]['ms'] for i in ids]; print(' ' * 29 + f'latency median {statistics.median(ms):.0f} ms, p90 {sorted(ms)[int(len(ms)*.9)]:.0f} ms, tokens median {statistics.median([r[i]["tokens"] for i in ids]):.0f}')

def policy_a(r, k):
    """The model decides actionable vs discard and the tracker; alert only when keywords alert too."""
    if r['decision'] == 'discard': return r
    return {'decision': 'alert' if k['decision'] == 'alert' else 'queue', 'tracker': r['tracker']}
def policy_b(r, k):
    """As A, but a keyword alert is never downgraded: public alerts stay exactly as today."""
    if k['decision'] == 'alert': return {'decision': 'alert', 'tracker': k['tracker']}
    if r['decision'] == 'discard': return r
    return {'decision': 'queue', 'tracker': r['tracker']}
for f, r in runs.items():
    show(f.split('/')[-1] + ' + policy A', measure({i: policy_a(r[i], kw[i]) for i in ids}, ids))
    show(f.split('/')[-1] + ' + policy B', measure({i: policy_b(r[i], kw[i]) for i in ids}, ids))
