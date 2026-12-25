/**
 * report.ts — "Report a problem" without an account (/report/, /es/reportar/):
 * what the form posts and what the Worker accepts (worker/handlers/report.ts
 * imports it, so the two cannot disagree). Pure.
 */
import type { NewsletterLocale } from './newsletter';

export const REPORT_API = 'https://push.watchboard.dev/report';
export const REPORT_KINDS = ['data', 'broken', 'photo', 'security', 'other'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export const REPORT_MESSAGE_MIN = 10;
export const REPORT_MESSAGE_MAX = 2000;
export const REPORT_CONTACT_MAX = 200;
const PAGE_MAX = 300;
/** Days a report waits in the Worker before it is deleted, delivered or not. */
export const REPORT_TTL_DAYS = 30;

export interface Report { kind: ReportKind; page: string; message: string; contact: string; locale: NewsletterLocale }

const clean = (v: unknown, max: number): string =>
  // eslint-disable-next-line no-control-regex
  (typeof v === 'string' ? v : '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max);

/** The page the report is about, as an address of this site; anything else is dropped. */
export function reportPage(raw: unknown): string {
  const text = clean(raw, 1000);
  if (!text) return '';
  try {
    const url = new URL(text, 'https://watchboard.dev');
    return url.hostname === 'watchboard.dev' ? `${url.pathname}${url.hash}`.slice(0, PAGE_MAX) : '';
  } catch {
    return '';
  }
}

/** A report ready to keep, or null when it says nothing or its kind is not one of ours. */
export function parseReport(body: unknown): Report | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  const kind = REPORT_KINDS.find((k) => k === b.kind);
  const message = clean(b.message, REPORT_MESSAGE_MAX);
  if (!kind || message.length < REPORT_MESSAGE_MIN) return null;
  return { kind, page: reportPage(b.page), message, contact: clean(b.contact, REPORT_CONTACT_MAX).replace(/\n/g, ' '), locale: b.locale === 'es' ? 'es' : 'en' };
}

/** What the private ops chat gets. Plain text: it was written by a stranger. */
export function reportMessage(r: Report, at: string): string {
  return [
    `Reader report · ${r.kind} · ${r.locale} · ${at.slice(0, 16).replace('T', ' ')} UTC`,
    ...(r.page ? [`https://watchboard.dev${r.page}`] : []),
    '', r.message,
    ...(r.contact ? ['', `Contact: ${r.contact}`] : []),
  ].join('\n');
}

export type ReportOutcome = 'sent' | 'short' | 'limit' | 'error';

export function reportOutcome(status: number): ReportOutcome {
  if (status === 202) return 'sent';
  if (status === 400) return 'short';
  return status === 429 || status === 503 ? 'limit' : 'error';
}
