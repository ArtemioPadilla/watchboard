/**
 * front-failures.ts — front-tier strings (meta.json, kpis.json) the reply
 * checks keep rejecting.
 *
 * A rejected string stays pending and goes back to the model first thing in
 * the next run, which is right once and useless forever: the long
 * `footerNote` of four Mexico/US trackers was rejected in every run from
 * 2026-12-14 to 12-17 for the same reason, so their `/es/` heroes stayed in
 * English while every run went green. Now each run records the front strings
 * it saw rejected; a string rejected in two runs is reported to the private
 * ops chat with the reason (at most once a week per string), and accepting
 * it clears the record.
 *
 * The file is `i18n/state/front-failures-{locale}.json`, written by the apply
 * step and committed with the translation memory. It is under `i18n/` so the
 * run's undo of model edits (`undoModelEdits`) restores it to HEAD first.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { TIERS } from './priority.js';
import type { ResponseCheck, TableItem } from './string-table.js';

export const FRONT_FAILURES_DIR = 'i18n/state';
export const frontFailuresPath = (root: string, locale: string): string => join(root, FRONT_FAILURES_DIR, `front-failures-${locale}.json`);

/** Runs a string must fail in before it is reported. */
export const ALERT_AFTER_FAILURES = 2;
/** A string still failing is reported again after this many days. */
export const REALERT_DAYS = 7;
/** A record not seen for this long is dropped (its English changed or the tracker moved on). */
export const FORGET_DAYS = 30;

const DAY_MS = 86_400_000;

export interface FrontFailure {
  count: number;
  firstSeen: string;
  lastSeen: string;
  reason: string;
  /** Field hint, e.g. `meta.json footerNote`. */
  f: string;
  /** `slug/rel` of the first place the string occurs. */
  src?: string;
  /** The English, cut to 120 characters. */
  text: string;
  alertedAt?: string;
}

export interface FrontFailures {
  version: 1;
  locale: string;
  /** sha256 of the English string → its record. */
  items: Record<string, FrontFailure>;
}

export const emptyFrontFailures = (locale: string): FrontFailures => ({ version: 1, locale, items: {} });

export function readFrontFailures(root: string, locale: string): FrontFailures {
  const p = frontFailuresPath(root, locale);
  if (!existsSync(p)) return emptyFrontFailures(locale);
  try {
    const raw = JSON.parse(readFileSync(p, 'utf8')) as Partial<FrontFailures>;
    if (raw.version !== 1 || raw.locale !== locale || !raw.items || typeof raw.items !== 'object') return emptyFrontFailures(locale);
    return { version: 1, locale, items: raw.items as Record<string, FrontFailure> };
  } catch {
    return emptyFrontFailures(locale);
  }
}

export function serializeFrontFailures(f: FrontFailures): string {
  const items: Record<string, FrontFailure> = {};
  for (const k of Object.keys(f.items).sort()) items[k] = f.items[k];
  return JSON.stringify({ version: 1, locale: f.locale, items }, null, 2) + '\n';
}

export function writeFrontFailures(root: string, f: FrontFailures): void {
  const p = frontFailuresPath(root, f.locale);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, serializeFrontFailures(f));
}

/**
 * Fold one run's checks into the record. `checks[i]` is the check of
 * `chunks[i]`. Rejected front strings count up, accepted ones are cleared,
 * strings the model left out are not counted (it ran out of turns, which the
 * run reports on its own). Returns the records to alert on now (their
 * `alertedAt` is set) and whether the record changed.
 */
export function recordFrontRun(
  state: FrontFailures,
  chunks: TableItem[][],
  checks: Array<Pick<ResponseCheck, 'accepted' | 'rejected'>>,
  now: number,
): { changed: boolean; alerts: FrontFailure[] } {
  const day = new Date(now).toISOString().slice(0, 10);
  const before = serializeFrontFailures(state);
  chunks.forEach((chunk, i) => {
    const check = checks[i];
    if (!check) return;
    const accepted = new Set(check.accepted.map((a) => a.item.hash));
    for (const item of chunk) {
      if (item.tier !== TIERS.front) continue;
      if (accepted.has(item.hash)) {
        delete state.items[item.hash];
        continue;
      }
      const rej = check.rejected.find((r) => r.id === item.id || r.id.startsWith(`${item.id}.`));
      if (!rej) continue;
      const prev = state.items[item.hash];
      state.items[item.hash] = {
        count: (prev?.count ?? 0) + 1,
        firstSeen: prev?.firstSeen ?? day,
        lastSeen: day,
        reason: rej.reason,
        f: item.f,
        src: item.src ?? prev?.src,
        text: item.text.slice(0, 120),
        ...(prev?.alertedAt ? { alertedAt: prev.alertedAt } : {}),
      };
    }
  });
  for (const [k, v] of Object.entries(state.items)) {
    if (now - Date.parse(`${v.lastSeen}T00:00:00Z`) > FORGET_DAYS * DAY_MS) delete state.items[k];
  }
  const alerts: FrontFailure[] = [];
  for (const v of Object.values(state.items)) {
    if (v.count < ALERT_AFTER_FAILURES || v.lastSeen !== day) continue;
    if (v.alertedAt && now - Date.parse(`${v.alertedAt}T00:00:00Z`) < REALERT_DAYS * DAY_MS) continue;
    v.alertedAt = day;
    alerts.push(v);
  }
  return { changed: serializeFrontFailures(state) !== before, alerts };
}

/** One line for the private ops chat. Names the tracker, the field, the reason and the start of the English. */
export function frontAlertText(locale: string, alerts: FrontFailure[]): string {
  const examples = alerts
    .slice(0, 3)
    .map((a) => `${a.src ?? '?'} ${a.f.split(' ').slice(1).join(' ')}: ${a.reason} ×${a.count} ("${a.text.slice(0, 60)}${a.text.length > 60 ? '…' : ''}")`)
    .join('; ');
  const more = alerts.length > 3 ? `; and ${alerts.length - 3} more` : '';
  return (
    `⚠️ Translation (${locale}): ${alerts.length} front-page string(s) rejected in ${ALERT_AFTER_FAILURES}+ runs, so those /${locale}/ heroes or KPI strips stay in English. ` +
    `${examples}${more}. Record: ${FRONT_FAILURES_DIR}/front-failures-${locale}.json`
  );
}
