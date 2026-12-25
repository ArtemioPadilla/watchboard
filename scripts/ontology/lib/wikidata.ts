/**
 * wikidata.ts — the one door to Wikidata for the ontology scripts.
 *
 * Only the public SPARQL endpoint (query.wikidata.org) is used. Entity
 * search goes through its `wikibase:mwapi` EntitySearch service, which runs
 * wbsearchentities on Wikidata's side: the action API itself rate-limits
 * shared egress addresses (HTTP 429 from www.wikidata.org/w/api.php), the
 * query service does not, and one SPARQL request can carry a whole batch.
 *
 * Etiquette (https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits):
 * one request at a time, at least MIN_INTERVAL_MS apart, a descriptive
 * User-Agent naming the project (no personal data), and backoff on 429/5xx
 * honouring Retry-After.
 */
export const USER_AGENT = 'WatchboardOntologySeed/1.0 (https://github.com/ArtemioPadilla/watchboard; ontology catalog build)';
export const SPARQL_ENDPOINT = 'https://query.wikidata.org/sparql';
export const MIN_INTERVAL_MS = 1500;
export const LANGS = ['en', 'es', 'fr', 'pt'] as const;
export type Lang = (typeof LANGS)[number];

let last = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface SparqlBinding { [v: string]: { type: string; value: string; 'xml:lang'?: string } }

export async function sparql(query: string, { retries = 5 }: { retries?: number } = {}): Promise<SparqlBinding[]> {
  for (let attempt = 0; ; attempt++) {
    const wait = last + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    let res: Response | null = null;
    try {
      res = await fetch(SPARQL_ENDPOINT, {
        method: 'POST',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/sparql-results+json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ query }).toString(),
        signal: AbortSignal.timeout(90_000),
      });
    } catch (err) {
      if (attempt >= retries) throw err;
    }
    if (res && res.ok) {
      const json = (await res.json()) as { results: { bindings: SparqlBinding[] } };
      return json.results.bindings;
    }
    if (res && res.status !== 429 && res.status < 500) throw new Error(`SPARQL HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    if (attempt >= retries) throw new Error(`SPARQL failed after ${retries + 1} attempts (HTTP ${res?.status ?? 'network'})`);
    const retryAfter = Number(res?.headers.get('retry-after'));
    await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 5000 * 2 ** attempt);
  }
}

export const qidOf = (uri: string): string => uri.replace(/^.*\/entity\//, '');

/** Escape a string for a SPARQL literal. */
export const lit = (s: string): string => JSON.stringify(s);

export interface Labels { labels: Partial<Record<Lang, string>>; aliases: Partial<Record<Lang, string[]>>; description?: string; descriptionEs?: string }

/**
 * Labels and aliases in en/es/fr/pt plus the English and Spanish descriptions for a set
 * of items, in batches. Returns QID → Labels.
 */
export async function fetchLabels(qids: string[], batch = 80): Promise<Map<string, Labels>> {
  const out = new Map<string, Labels>();
  const get = (q: string) => {
    let cur = out.get(q);
    if (!cur) out.set(q, (cur = { labels: {}, aliases: {} }));
    return cur;
  };
  // "mul" is Wikidata's language-neutral default label (most people's names
  // now live only there); it fills English when English has none.
  const langs = [...LANGS, 'mul'].map((l) => `"${l}"`).join(', ');
  const mulLabel = new Map<string, string>();
  const mulAliases = new Map<string, string[]>();
  for (let i = 0; i < qids.length; i += batch) {
    const values = qids.slice(i, i + batch).map((q) => `wd:${q}`).join(' ');
    for (const r of await sparql(`SELECT ?item ?v WHERE { VALUES ?item { ${values} } ?item rdfs:label ?v . FILTER(LANG(?v) IN (${langs})) }`)) {
      const q = qidOf(r.item.value);
      if (r.v['xml:lang'] === 'mul') mulLabel.set(q, r.v.value);
      else get(q).labels[r.v['xml:lang'] as Lang] = r.v.value;
    }
    for (const r of await sparql(`SELECT ?item ?v WHERE { VALUES ?item { ${values} } ?item skos:altLabel ?v . FILTER(LANG(?v) IN (${langs})) }`)) {
      const q = qidOf(r.item.value);
      if (r.v['xml:lang'] === 'mul') { mulAliases.set(q, [...(mulAliases.get(q) ?? []), r.v.value]); continue; }
      const cur = get(q);
      const lang = r.v['xml:lang'] as Lang;
      cur.aliases[lang] = [...new Set([...(cur.aliases[lang] ?? []), r.v.value])].sort();
    }
    for (const r of await sparql(`SELECT ?item ?v WHERE { VALUES ?item { ${values} } ?item schema:description ?v . FILTER(LANG(?v) IN ("en", "es")) }`)) {
      get(qidOf(r.item.value))[r.v['xml:lang'] === 'es' ? 'descriptionEs' : 'description'] = r.v.value;
    }
  }
  for (const [q, label] of mulLabel) {
    const cur = get(q);
    if (!cur.labels.en) cur.labels.en = label;
    else if (label !== cur.labels.en) cur.aliases.en = [...new Set([...(cur.aliases.en ?? []), label])].sort();
  }
  for (const [q, list] of mulAliases) {
    const cur = get(q);
    cur.aliases.en = [...new Set([...(cur.aliases.en ?? []), ...list])].sort();
  }
  return out;
}
