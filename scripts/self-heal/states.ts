/**
 * states.ts — the state entities of the ontology catalog
 * (ontology/entities/states.json, ON-04), for scripts/self-heal/country-trackers.ts.
 * A missing or unreadable file gives none, with a warning: the pulse then has
 * no country signal and the light scan no country fan-out, as before.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { StateEntity } from './country-trackers';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function loadStates(root: string = ROOT, log: (m: string) => void = console.warn): StateEntity[] {
  try {
    const f = JSON.parse(readFileSync(join(root, 'ontology', 'entities', 'states.json'), 'utf8')) as { entities?: StateEntity[] };
    if (Array.isArray(f?.entities)) return f.entities;
  } catch {
    /* fall through */
  }
  log('::warning::ontology/entities/states.json is missing or unreadable — no country trackers (pulse country signal, light-scan country fan-out)');
  return [];
}
