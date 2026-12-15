import json, sys, time, urllib.request
"""Asks a Strands Decider server to route the labelled light-scan candidates.

  python scripts/eval/decider/run_eval.py hybrid|full <port> <out.jsonl> [limit]

hybrid: the tracker question offers the keyword shortlist (results/kw.json) plus "none".
full:   it offers all active trackers in corpus.json plus "none" (≈6k tokens per request).
See docs/proposals/decision-models.md.
"""
FIX = 'tests/fixtures/scan-scoring/'
RES = 'scripts/eval/decider/results/'
mode, port, out, limit = sys.argv[1], int(sys.argv[2]), sys.argv[3], int(sys.argv[4]) if len(sys.argv) > 4 else 10**9
corpus = json.load(open(FIX + 'corpus.json'))
cands = json.load(open(FIX + 'candidates.json'))['candidates'][:limit]
kw = {x['id']: x for x in json.load(open(RES + 'kw.json'))}
desc = {t['slug']: (t['keywords'][-1] + '. ' + ', '.join(t['keywords'][:-1]) + '. ' + (t.get('searchContext') or ''))[:160] for t in corpus}
ROUTE = {
  'alert': 'Breaking news: a new hard event such as deaths, strikes or attacks, disasters, arrests, resignations or removals, election results, launches, or a major official decision.',
  'queue': 'Relevant but not breaking: a follow-up, statement, analysis, explainer, video, live blog, feature or opinion piece.',
  'discard': 'Not news for a world-events tracker: sport, shopping, celebrity, markets or unrelated local crime.',
}
def ask(state, questions):
    req = urllib.request.Request(f'http://localhost:{port}/v1/systemone', data=json.dumps({'state': state, 'questions': questions}).encode(), headers={'content-type': 'application/json'})
    t = time.time(); r = json.load(urllib.request.urlopen(req, timeout=600)); return r, (time.time() - t) * 1000
res = []
with open(out, 'w') as f:
    for c in cands:
        opts = list(desc) if mode == 'full' else kw[c['id']]['shortlist']
        state = {'headline': c['title'], 'publisher': c['source'], 'source tier (1 official, 4 unverified)': c.get('sourceTier', 4)}
        q = {'route': {'type': 'choice', 'instructions': 'How should a news-monitoring scan route this headline?', 'criteria': ROUTE}}
        if opts:
            crit = {s: desc[s] for s in opts}; crit['none'] = 'No tracker in this list covers this story.'
            q['tracker'] = {'type': 'choice', 'instructions': 'Which news tracker does this headline belong to?', 'criteria': crit}
        r, ms = ask(state, q)
        a = r['answers']
        tr = a.get('tracker', {}).get('choice', 'none') if 'tracker' in a else 'none'
        rt = a['route']['choice']
        decision = 'discard' if tr == 'none' or rt == 'discard' else rt
        row = {'id': c['id'], 'decision': decision, 'tracker': '' if tr == 'none' else tr, 'route': rt, 'route_conf': a['route'].get('confidence'),
               'tracker_conf': a.get('tracker', {}).get('confidence'), 'route_probs': a['route'].get('probabilities'), 'ms': round(ms), 'tokens': r['usage']['input_tokens']}
        f.write(json.dumps(row) + '\n'); f.flush()
        print(c['id'], decision, row['tracker'], row['ms'], 'ms', row['tokens'], 'tok', file=sys.stderr)
