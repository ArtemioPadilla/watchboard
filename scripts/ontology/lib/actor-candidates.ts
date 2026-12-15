/**
 * actor-candidates.ts — the frequent proper nouns of the corpus, the pool
 * the ON-04 actor catalog is drawn from. Deterministic and offline.
 *
 * Titles are Title Case ("Iran Submits 14-Point Peace Proposal"), so
 * capitalisation says nothing there; `detail` is sentence case, so a run of
 * capitalised words that does not open a sentence is a name. Each run loses
 * leading honorifics and offices ("Prime Minister", "Gen.") and leading
 * country words ("Iranian Foreign Minister Abbas Araghchi" → "Abbas
 * Araghchi"); the remaining term is counted once per event and per tracker.
 */

/** Words that may sit inside a name without being capitalised. */
const CONNECTORS = new Set(['of', 'al', 'el', 'bin', 'ibn', 'de', 'del', 'da', 'do', 'dos', 'la', 'le', 'van', 'von', 'for', 'the']);

/** Offices and honorifics stripped from the front of a run. */
export const TITLE_WORDS = new Set(
  (
    'president presidents vice prime minister ministers foreign defense defence interior finance secretary secretary-general general gen gen. lt lt. col col. maj ' +
    'supreme leader king queen crown prince princess emir sheikh shaikh ayatollah grand chief commander deputy acting former then ' +
    'mr mr. mrs ms dr dr. sen sen. senator rep rep. representative governor gov gov. mayor pope cardinal archbishop bishop judge justice ' +
    'spokesman spokesperson ambassador envoy special speaker chairman chairwoman chair director head opposition ' +
    'state sir lord field marshal admiral adm adm. brig brig. sgt capt capt. lieutenant colonel major'
  ).split(/\s+/),
);

/** Capitalised words that are never names on their own. */
export const NON_NAME_WORDS = new Set(
  (
    'the a an this that these those it its in on at by for with from to of and or but as if when while after before during since until ' +
    'however meanwhile also although despite following according amid under over between among within without about against ' +
    'january february march april may june july august september october november december ' +
    'monday tuesday wednesday thursday friday saturday sunday day week month year today yesterday ' +
    'he she they we i his her their our you no not yes all both each other some many most more several few one two three'
  ).split(/\s+/),
);

/** Last words that make a run an organisation's name. */
const ORG_NOUNS = new Set(
  'forces force ministry council department agency party army navy guard corps court bank office commission committee union organization organisation front movement cartel command authority assembly service services police'.split(' '),
);

/** Words that start names ("New York", "North Korea") but are not names on their own. */
const NAME_PREFIXES = new Set('north south east west northern southern eastern western central new old upper lower greater'.split(' '));

const WORD = /[\p{Lu}\p{Ll}\p{Lt}][\p{L}\p{M}'’.-]*|\d[\d,.]*|[^\s\p{L}\p{N}]+/gu;
const isCap = (w: string) => /^\p{Lu}/u.test(w);
const isAcronym = (w: string) => /^\p{Lu}{2,6}s?$/u.test(w);

export interface TermCount {
  term: string;
  events: number;
  trackers: number;
}

function cleanToken(w: string): string {
  return w.replace(/[’']s$/u, '').replace(/[.,;:]+$/u, '');
}

/** The name-like runs of one sentence-case text. */
export function namesIn(text: string, stripLeading: (w: string) => boolean = () => false): string[] {
  const out: string[] = [];
  for (const sentence of text.split(/(?<=[.!?])\s+(?=\p{Lu})|[\n;:()"“”]+/u)) {
    const toks = sentence.match(WORD) ?? [];
    let run: string[] = [];
    const flush = () => {
      while (run.length && CONNECTORS.has(run[run.length - 1].toLowerCase())) run.pop();
      // Drop honorifics and offices, and a country word only when an office
      // follows it ("Iranian Foreign Minister X" → "X", but "Israel Defense
      // Forces" stays whole).
      // A run that ends in an organisation noun is a name as a whole
      // ("Israel Defense Forces", "Foreign Ministry").
      const orgName = run.length > 1 && ORG_NOUNS.has(run[run.length - 1].toLowerCase());
      for (;;) {
        if (orgName) break;
        const w = run[0]?.toLowerCase();
        if (w === undefined) break;
        if (TITLE_WORDS.has(w) || NON_NAME_WORDS.has(w)) run.shift();
        else if (stripLeading(run[0]) && run[1] && TITLE_WORDS.has(run[1].toLowerCase())) run.shift();
        else break;
      }
      if (run.length && run.length <= 5) {
        const term = run.join(' ').replace(/\s+-\s+/g, '-');
        if (!(run.length === 1 && NAME_PREFIXES.has(term.toLowerCase())) && term.length >= 3) out.push(term);
      }
      run = [];
    };
    toks.forEach((raw, i) => {
      const w = cleanToken(raw);
      const possessive = /[’']s$/u.test(raw);
      if (w && isCap(w) && /\p{L}/u.test(w)) {
        // A capitalised word that opens the sentence is a name only if the
        // next word is capitalised too ("Iran's Foreign Ministry"); "Iran
        // submitted" is ambiguous enough to leave to other mentions.
        if (i === 0 && !isAcronym(w)) {
          const next = toks[1] ? cleanToken(toks[1]) : '';
          if (!next || !isCap(next) || possessive) return;
        }
        run.push(w);
        if (possessive || /[,.;:]$/u.test(raw)) flush();
      } else if (run.length && CONNECTORS.has(w.toLowerCase()) && !/[,.;:]$/u.test(raw)) {
        run.push(w.toLowerCase());
      } else {
        flush();
      }
    });
    flush();
  }
  return out;
}

/**
 * Count every term across events: how many events and how many distinct
 * trackers mention it. Sorted by events, then trackers, then term.
 */
export function countTerms(events: { tracker: string; detail: string }[], stripLeading?: (w: string) => boolean): TermCount[] {
  const ev = new Map<string, number>();
  const tr = new Map<string, Set<string>>();
  for (const e of events) {
    for (const term of new Set(namesIn(e.detail, stripLeading))) {
      ev.set(term, (ev.get(term) ?? 0) + 1);
      let s = tr.get(term);
      if (!s) tr.set(term, (s = new Set()));
      s.add(e.tracker);
    }
  }
  return [...ev]
    .map(([term, events]) => ({ term, events, trackers: tr.get(term)!.size }))
    .sort((a, b) => b.events - a.events || b.trackers - a.trackers || a.term.localeCompare(b.term));
}
