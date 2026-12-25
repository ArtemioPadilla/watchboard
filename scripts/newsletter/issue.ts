/**
 * issue.ts — the weekly newsletter issue, built from the repo's own data with
 * no language model (docs/proposals/newsletter.md, "Diseño del boletín").
 *
 * Every line comes from a file:
 *   - the trackers of the week: digests.json, hollow digests left out
 *     (isHollowDigest), ranked by computeActivity() (src/lib/activity-index.ts),
 *     the text cut at a whole sentence (fitSummary / newsText, social-weekly.ts)
 *   - figures that changed: kpis.json rows with a non-zero deltaDetail whose
 *     lastUpdated is at most 7 days old (kpiAgeDays, src/lib/kpi-freshness.ts)
 *   - corrections of the week: src/data/corrections.json
 *   - footer: the AI label (disclosureLine, src/lib/ai-disclosure.ts), the
 *     methodology and corrections links, why you get this, Resend's one-click
 *     unsubscribe placeholder and the postal address (CAN-SPAM)
 *
 * One issue per (locale, topic): `overview` covers every tracker,
 * `topic:<slug>` a single one, for who chose it alone (plan 4.3), a domain
 * topic only that domain's trackers (src/lib/newsletter.ts explains why one
 * email per topic). An issue with no tracker that recorded news is not built:
 * no email that week rather than an empty one.
 *
 * Spanish uses a tracker's data-es digest only when the caller found it
 * current (src/lib/locale-data.ts); otherwise the English text goes out marked
 * "(en inglés)", as the site does.
 *
 * Pure: no I/O, the clock is passed in. build.ts reads the files.
 */
import { computeActivity, type ActivityEvent } from '../../src/lib/activity-index.js';
import { correctionsUrl, disclosureLine, SITE_URL } from '../../src/lib/ai-disclosure.js';
import type { Correction } from '../../src/lib/corrections.js';
import { kpiAgeDays } from '../../src/lib/kpi-freshness.js';
import {
  RESEND_UNSUBSCRIBE_PLACEHOLDER,
  TOPIC_LABELS,
  newsletterPath,
  privacyPath,
  storySlug,
  type NewsletterLocale,
  type NewsletterSubject,
  type NewsletterTopic,
} from '../../src/lib/newsletter.js';
import { isHollowDigest } from '../lib/social-judge.js';
import { fitSummary, newsText } from '../lib/social-weekly.js';

export interface IssueDigest {
  date?: string;
  title?: string;
  summary?: string;
  sectionsUpdated?: string[];
}

export interface IssueKpi {
  id: string;
  label: string;
  value: string;
  delta?: string;
  deltaDetail?: { value: number; direction: 'up' | 'down' | 'flat'; period: string };
  lastUpdated?: string;
  dayCounter?: unknown;
}

export interface IssueTracker {
  slug: string;
  name: string;
  domain?: string;
  status?: string;
  temporal?: 'live' | 'historical' | string;
  updateIntervalDays?: number;
  breaking?: boolean;
  digests: IssueDigest[];
  kpis?: IssueKpi[];
  /** Events of the last weeks (any shape with a date and sources' tiers). */
  events?: ActivityEvent[];
  /** Spanish digests/KPIs — only when locale-data says they are current. */
  es?: { digests?: IssueDigest[]; kpis?: IssueKpi[] };
}

export interface IssueOptions {
  now: Date;
  locale: NewsletterLocale;
  topic: NewsletterSubject;
  corrections?: readonly Correction[];
  /** Required by CAN-SPAM; send.ts refuses to send without it. */
  postalAddress?: string;
  site?: string;
  maxTrackers?: number;
  maxKpis?: number;
}

export interface IssueRow {
  slug: string;
  name: string;
  score: number;
  date: string;
  text: string;
  translated: boolean;
  url: string;
}

export interface Issue {
  /** Stable broadcast name: re-running the same week never creates a second one. */
  name: string;
  locale: NewsletterLocale;
  topic: NewsletterSubject;
  from: string;
  to: string;
  subject: string;
  previewText: string;
  html: string;
  text: string;
  rows: IssueRow[];
  kpiLines: string[];
  corrections: string[];
}

const DAY_MS = 86_400_000;

const T = {
  en: {
    weekly: 'Watchboard Weekly',
    lead: 'The trackers that moved most this week',
    one: 'What happened this week',
    figures: 'Figures that changed',
    corrections: 'Corrections',
    english: '',
    more: 'Open the tracker',
    briefings: 'Every daily briefing',
    why: (topic: string, url: string) => `You get this because you confirmed a subscription to “${topic}” at ${url}.`,
    unsubscribe: 'Unsubscribe in one click',
    privacy: 'Privacy notice',
    correctionsLink: 'Corrections log',
    preview: (n: number) => `${n} tracker${n === 1 ? '' : 's'} with news this week.`,
    range: (from: string, to: string) => `${from} to ${to}`,
  },
  es: {
    weekly: 'Watchboard semanal',
    lead: 'Los trackers que más se movieron esta semana',
    one: 'Qué pasó esta semana',
    figures: 'Cifras que cambiaron',
    corrections: 'Correcciones',
    english: ' (en inglés)',
    more: 'Abrir el tracker',
    briefings: 'Todos los resúmenes diarios',
    why: (topic: string, url: string) => `Recibes esto porque confirmaste una suscripción a «${topic}» en ${url}.`,
    unsubscribe: 'Darte de baja en un clic',
    privacy: 'Aviso de privacidad',
    correctionsLink: 'Registro de correcciones',
    preview: (n: number) => `${n} tracker${n === 1 ? '' : 's'} con noticias esta semana.`,
    range: (from: string, to: string) => `del ${from} al ${to}`,
  },
} as const;

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** utm_* for every link (proposal: utm_source=newsletter&utm_medium=email). */
export function withUtm(url: string, campaign: string): string {
  const u = new URL(url);
  u.searchParams.set('utm_source', 'newsletter');
  u.searchParams.set('utm_medium', 'email');
  u.searchParams.set('utm_campaign', campaign);
  return u.toString();
}

function weekDigests(digests: readonly IssueDigest[], from: string, to: string): IssueDigest[] {
  return digests
    .filter((d) => d.date && d.date >= from && d.date <= to && !isHollowDigest(d))
    .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
}

function sentenceCut(text: string): string {
  // fitSummary keeps whole sentences within a post's length (~280): the
  // newsletter uses the same cut so an issue never ends mid-sentence.
  return fitSummary(text, (s) => s);
}

function formatDelta(k: IssueKpi): string {
  // `delta` is free display text and can run to a paragraph; the structured
  // deltaDetail is the short form.
  if (k.delta && k.delta.trim() && k.delta.trim().length <= 60) return k.delta.trim();
  const d = k.deltaDetail!;
  const sign = d.direction === 'down' ? '−' : d.direction === 'up' ? '+' : '±';
  return `${sign}${Math.abs(d.value).toLocaleString('en-US')} ${d.period}`.trim();
}

export function buildIssue(trackers: readonly IssueTracker[], opts: IssueOptions): Issue | null {
  const { now, locale, topic } = opts;
  const t = T[locale];
  const site = (opts.site ?? SITE_URL).replace(/\/$/, '');
  const to = isoDay(now);
  const from = isoDay(new Date(now.getTime() - 6 * DAY_MS));
  const campaign = `weekly-${to}`;
  const maxTrackers = opts.maxTrackers ?? 5;
  const maxKpis = opts.maxKpis ?? 6;
  const story = storySlug(topic);
  const covers = (tr: IssueTracker): boolean => (story !== undefined ? tr.slug === story : topic === 'overview' || tr.domain === topic);
  const topicLabel = story === undefined ? TOPIC_LABELS[topic as NewsletterTopic][locale] : trackers.find(covers)?.name ?? story;

  const candidates = trackers
    .filter((tr) => tr.status !== 'draft')
    .filter(covers)
    .map((tr) => {
      const week = weekDigests(tr.digests, from, to);
      if (week.length === 0) return null;
      // The newest digest that says something once its "nothing found"
      // sentences are dropped.
      const lead = week.find((d) => newsText(d.summary ?? ''));
      if (!lead) return null;
      const sections = new Set(week.flatMap((d) => d.sectionsUpdated ?? []).filter((s) => s !== 'meta'));
      const activity = computeActivity(
        {
          events: tr.events ?? [],
          breaking: tr.breaking,
          sectionsUpdatedCount: sections.size,
          kpiDeltaCount: (tr.kpis ?? []).filter((k) => k.deltaDetail && k.deltaDetail.value !== 0).length,
          latestDigestDate: week[0].date ?? null,
          temporal: tr.temporal,
          updateIntervalDays: tr.updateIntervalDays,
        },
        now,
      );

      let text = newsText(lead.summary ?? '');
      let translated = locale === 'en';
      if (locale === 'es') {
        const esLead = (tr.es?.digests ?? []).find((d) => d.date === lead.date && d.summary && d.summary.trim());
        if (esLead) {
          text = esLead.summary!.replace(/\s+/g, ' ').trim();
          translated = true;
        }
      }
      const path = locale === 'es' ? `/es/${tr.slug}/` : `/${tr.slug}/`;
      const row: IssueRow = {
        slug: tr.slug,
        name: tr.name,
        score: activity.score,
        date: lead.date!,
        text: sentenceCut(text),
        translated,
        url: withUtm(`${site}${path}`, campaign),
      };
      return { row, tracker: tr, updates: week.length };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.row.score - a.row.score || b.updates - a.updates || a.row.slug.localeCompare(b.row.slug));

  if (candidates.length === 0) return null;
  const chosen = candidates.slice(0, maxTrackers);

  // Figures that changed in the chosen trackers, KPIs re-verified this week.
  const kpiLines: string[] = [];
  for (const { tracker } of chosen) {
    const esKpis = new Map((tracker.es?.kpis ?? []).map((k) => [k.id, k]));
    for (const k of tracker.kpis ?? []) {
      if (!k.deltaDetail || k.deltaDetail.value === 0 || k.dayCounter) continue;
      const age = kpiAgeDays({ lastUpdated: k.lastUpdated }, now);
      if (age === null || age > 7) continue;
      const shown = locale === 'es' ? esKpis.get(k.id) : k;
      const kpi = shown ?? k;
      const mark = locale === 'es' && !shown ? t.english : '';
      kpiLines.push(`${tracker.name} — ${kpi.label}: ${kpi.value} (${formatDelta(k)})${mark}`);
      if (kpiLines.length >= maxKpis) break;
    }
    if (kpiLines.length >= maxKpis) break;
  }

  const inTopic = new Set(chosen.map((c) => c.tracker.slug));
  const allInTopic = new Set(
    trackers.filter(covers).map((tr) => tr.slug),
  );
  const correctionLines = (opts.corrections ?? [])
    .filter((c) => c.date >= from && c.date <= to)
    .filter((c) => topic === 'overview' || c.trackers.includes('*') || c.trackers.some((s) => allInTopic.has(s) || inTopic.has(s)))
    .map((c) => `${c.date}: ${c.fixed[locale]}`);

  const lead = story === undefined ? t.lead : t.one;
  const header = topic === 'overview' ? t.weekly : `${t.weekly} · ${topicLabel}`;
  const subject = `${header} · ${t.range(from, to)}`;
  const previewText = t.preview(candidates.length);
  const subscribeUrl = `${site}${newsletterPath(locale)}`;
  const why = t.why(topicLabel, subscribeUrl.replace(/^https?:\/\//, ''));
  const briefingsUrl = withUtm(`${site}/briefing/`, campaign);
  const correctionsHref = withUtm(correctionsUrl(locale, site), campaign);
  const privacyHref = `${site}${privacyPath(locale)}`;
  const address = (opts.postalAddress ?? '').trim();

  // ── text ──
  const textParts: string[] = [`${subject}`, previewText, '', `## ${lead}`];
  for (const r of chosen.map((c) => c.row)) {
    textParts.push('', `${r.name} (${r.date})${r.translated ? '' : t.english}`, r.text, r.url);
  }
  if (kpiLines.length) textParts.push('', `## ${t.figures}`, ...kpiLines.map((l) => `- ${l}`));
  if (correctionLines.length) {
    textParts.push('', `## ${t.corrections}`, ...correctionLines.map((l) => `- ${l}`), correctionsHref);
  }
  textParts.push(
    '',
    `${t.briefings}: ${briefingsUrl}`,
    '',
    '—',
    disclosureLine({ kind: 'ai', locale, format: 'text', site }),
    `${t.correctionsLink}: ${correctionsHref}`,
    why,
    `${t.unsubscribe}: ${RESEND_UNSUBSCRIBE_PLACEHOLDER}`,
    `${t.privacy}: ${privacyHref}`,
  );
  if (address) textParts.push(address);
  const text = textParts.join('\n');

  // ── html ──
  const rowsHtml = chosen
    .map(({ row: r }) => `<tr><td style="padding:12px 0;border-bottom:1px solid #e5e5e5">
<p style="margin:0 0 4px;font-weight:bold"><a href="${escapeHtml(r.url)}" style="color:#111">${escapeHtml(r.name)}</a> <span style="color:#777;font-weight:normal;font-size:13px">${escapeHtml(r.date)}${r.translated ? '' : escapeHtml(t.english)}</span></p>
<p style="margin:0">${escapeHtml(r.text)}</p>
<p style="margin:4px 0 0;font-size:13px"><a href="${escapeHtml(r.url)}">${escapeHtml(t.more)}</a></p>
</td></tr>`)
    .join('\n');
  const kpiHtml = kpiLines.length
    ? `<h2 style="font-size:17px;margin:24px 0 8px">${escapeHtml(t.figures)}</h2><ul style="padding-left:18px;margin:0">${kpiLines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>`
    : '';
  const corrHtml = correctionLines.length
    ? `<h2 style="font-size:17px;margin:24px 0 8px">${escapeHtml(t.corrections)}</h2><ul style="padding-left:18px;margin:0">${correctionLines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul><p style="font-size:13px"><a href="${escapeHtml(correctionsHref)}">${escapeHtml(t.correctionsLink)}</a></p>`
    : '';
  const html = `<!DOCTYPE html>
<html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f4f4f4">
<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(previewText)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f4"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#fff;font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111">
<tr><td style="padding:24px 24px 0">
<p style="margin:0;font-size:12px;color:#c0392b;font-weight:bold;letter-spacing:.05em">WATCHBOARD</p>
<h1 style="font-size:22px;margin:4px 0">${escapeHtml(header)}</h1>
<p style="margin:0 0 4px;color:#555">${escapeHtml(t.range(from, to))} · ${escapeHtml(previewText)}</p>
<p style="margin:0;font-size:12px;color:#777"><i>${escapeHtml(disclosureLine({ kind: 'ai', locale, format: 'text', site }))}</i></p>
</td></tr>
<tr><td style="padding:8px 24px 0"><h2 style="font-size:17px;margin:16px 0 0">${escapeHtml(lead)}</h2>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rowsHtml}</table>
${kpiHtml}${corrHtml}
<p style="margin:24px 0 0"><a href="${escapeHtml(briefingsUrl)}">${escapeHtml(t.briefings)}</a></p>
</td></tr>
<tr><td style="padding:24px;font-size:12px;color:#666;border-top:1px solid #e5e5e5">
<p style="margin:0 0 6px">${disclosureLine({ kind: 'ai', locale, format: 'html', site })} · <a href="${escapeHtml(correctionsHref)}">${escapeHtml(t.correctionsLink)}</a></p>
<p style="margin:0 0 6px">${escapeHtml(why)}</p>
<p style="margin:0 0 6px"><a href="${RESEND_UNSUBSCRIBE_PLACEHOLDER}">${escapeHtml(t.unsubscribe)}</a> · <a href="${escapeHtml(privacyHref)}">${escapeHtml(t.privacy)}</a> · <a href="${escapeHtml(withUtm(`${site}${locale === 'es' ? '/es/' : '/'}`, campaign))}">watchboard.dev</a></p>
${address ? `<p style="margin:0">${escapeHtml(address)}</p>` : ''}
</td></tr>
</table></td></tr></table>
</body></html>`;

  return {
    name: `watchboard-weekly-${to}-${locale}-${topic.replace(':', '-')}`,
    locale,
    topic,
    from,
    to,
    subject,
    previewText,
    html,
    text,
    rows: chosen.map((c) => c.row),
    kpiLines,
    corrections: correctionLines,
  };
}

/** What send.ts checks before handing an issue to the provider. */
export function issueProblems(issue: Issue): string[] {
  const out: string[] = [];
  for (const [part, body] of [['html', issue.html], ['text', issue.text]] as const) {
    if (!body.includes(RESEND_UNSUBSCRIBE_PLACEHOLDER)) out.push(`${part}: no one-click unsubscribe link`);
    if (!body.includes(disclosureLine({ kind: 'ai', locale: issue.locale, format: 'text' }).split(' · ')[0])) {
      out.push(`${part}: no AI label`);
    }
  }
  if (issue.rows.length === 0) out.push('no trackers');
  return out;
}
