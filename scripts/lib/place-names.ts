/**
 * place-names.ts — the place a map label names: "Kharan — 7 TTP Militants
 * Killed (Aug 16)" is about Kharan, "Shwegu Township" about Shwegu. Shared by
 * the check (place-check.ts) and by the script that builds its list of known
 * places (scripts/geo/build-known-places.ts), so both ask for the same name.
 */
import { placeKey } from '../../src/lib/known-places.js';

/** Words that say what kind of place it is; the known-places list has the bare name. */
const KIND = /(?:\s+(?:township|city|town|village|municipality|camp|idp camp|refugee camp|border crossing|crossing|border|airport|international airport|area|region|port|axis|front))+$/;

/** "Shwegu Township" → "shwegu"; a name of its own ("Atlantic City") is looked up whole first. */
export function bareName(key: string): string {
  return key.replace(KIND, '');
}

/**
 * The places a label names, normalised: the subject (each side of " / "),
 * where it is ("Boya, North Waziristan", "Ber (Timbuktu)") and what follows
 * the dash, which is mostly what happened there.
 */
export function labelPlaces(label: string): { subject: string[]; within: string[]; after: string[] } {
  const brackets = [...label.matchAll(/\(([^)]*)\)/g)].map((m) => m[1]);
  const [head, ...tail] = label.replace(/\([^)]*\)/g, ' ').split(/\s+[—–-]\s+|:\s+/);
  const [first, ...then] = head.split(/,\s+/);
  const names = (s: string) => s.split(/\s*[/&]\s*/).map(placeKey).filter((x) => x.length >= 3 && !/^\d/.test(x));
  return { subject: names(first), within: [...then, ...brackets.flatMap((b) => b.split(/,\s+/))].flatMap(names), after: tail.flatMap(names) };
}

/** "Bara → Hamrat al-Wiz (6 Sep)": the two ends a line's label names, or null. */
export function labelEnds(label: string): { from: string; to: string } | null {
  const m = label.replace(/\([^)]*\)/g, ' ').match(/^(?:.*?:\s+)?([^→:]+?)\s*→\s*([^→:]+?)(?:\s+[—–]\s+.*)?$/);
  return m ? { from: m[1].trim(), to: m[2].trim() } : null;
}
