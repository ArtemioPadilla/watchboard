/**
 * status-page.ts — /es/estado/: whether the site is working, in a few
 * sentences and in Spanish. /metrics/ has every chart, in English; a reader
 * who asked "is this kept up?" got 1,600 lines of panels they could not read
 * (31 Dec 2026). Same files, same rules (site-status.ts). Pure; the page
 * reads the files. Written at each deploy, several times a day.
 */
import { peopleVisits, statusDays, statusSummary, type RunRecord, type StatusDay } from './site-status';

export interface StatusFiles {
  runs: readonly RunRecord[];
  problems: number;
  /** When the watchdog last looked. */
  checkedAt?: string;
  figures?: { live: number; stale: number };
  sample?: { day: string; checked: number; same: number };
  visits?: Parameters<typeof peopleVisits>[0];
}
export interface StatusPage {
  ok: boolean;
  headline: string;
  /** The last daily update failed or never came: true whatever the watchdog has open. */
  nightFailed: boolean;
  checkedAt?: string;
  days: (StatusDay & { label: string })[];
  facts: { title: string; text: string }[];
}

export const STATUS_DAYS = 14;
const n = (x: number): string => x.toLocaleString('en-US'); // 1,234: as the site writes numbers in Spanish
const plural = (x: number, one: string, many: string): string => `${n(x)} ${x === 1 ? one : many}`;
const DAY_LABEL: Record<StatusDay['state'], string> = { ok: 'sin fallas', failed: 'con alguna falla', missing: 'sin la actualización diaria', none: 'sin registro' };
const dayEs = (d: string): string => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', timeZone: 'UTC' });

/** What the page opens with: written at the deploy, and again in the browser with the problems of this moment (status-client.ts). */
export function statusHeadline(problems: number, nightFailed: boolean): { ok: boolean; headline: string } {
  if (problems > 0) return { ok: false, headline: `Hay ${plural(problems, 'problema abierto', 'problemas abiertos')}` };
  return nightFailed ? { ok: false, headline: 'La última actualización diaria falló' } : { ok: true, headline: 'El sitio se está actualizando' };
}

export function statusPage(f: StatusFiles, now: Date): StatusPage {
  const since = new Date(now.getTime() - STATUS_DAYS * 864e5).toISOString();
  const recent = f.runs.filter((r) => r.timestamp >= since);
  const s = statusSummary(recent, now);
  const nightFailed = s.failing;
  const days = statusDays(recent, now, STATUS_DAYS).map((d) => ({ ...d, label: `${dayEs(d.date)}: ${DAY_LABEL[d.state]}` }));
  const bad = days.filter((d) => d.state === 'failed' || d.state === 'missing').length;
  const last = [...recent].filter((r) => r.status === 'success').map((r) => r.timestamp).sort().at(-1);
  const facts: StatusPage['facts'] = [];
  facts.push({
    title: 'Actualizaciones',
    text: `${last ? `La última que terminó bien fue el ${dayEs(last)}. ` : ''}En ${STATUS_DAYS} días terminaron bien ${n(s.ok)} de ${n(s.total)}; ${bad ? `${plural(bad, 'día tuvo', 'días tuvieron')} alguna falla` : 'ningún día tuvo fallas'}.`,
  });
  if (f.figures) {
    facts.push({ title: 'Cifras al día', text: `${n(f.figures.live - f.figures.stale)} de las ${n(f.figures.live)} cifras de temas en curso se revisaron hace poco. Las otras ${n(f.figures.stale)} llevan más tiempo del que deberían.` });
  }
  if (f.sample?.checked) {
    const wrong = f.sample.checked - f.sample.same;
    facts.push({ title: 'Cifras comprobadas al azar', text: `El ${dayEs(f.sample.day)} comparamos ${n(f.sample.checked)} cifras con la página que citan: ${n(f.sample.same)} coincidían${wrong ? ` y ${n(wrong)} no` : ''}.` });
  }
  const v = peopleVisits(f.visits ?? null, 7);
  if (v) facts.push({ title: 'Quién nos lee', text: `En los últimos 7 días contamos ${plural(v.people, 'visita', 'visitas')} de personas. Otras ${n(v.automated)} parecen de programas automáticos y no las sumamos.` });
  return {
    ...statusHeadline(f.problems, nightFailed),
    nightFailed,
    ...(f.checkedAt ? { checkedAt: f.checkedAt } : {}),
    days,
    facts,
  };
}
