/** report-client.ts — sends the form of /report/ and /es/reportar/ to the Worker. */
import { REPORT_API, REPORT_KINDS, reportOutcome, reportPage } from './report';

export function installReportForm(doc: Document, win: Window): void {
  const form = doc.querySelector<HTMLFormElement>('[data-report-form]');
  const status = doc.querySelector<HTMLElement>('[data-report-status]');
  if (!form || !status) return;
  form.hidden = false;
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  const asked = new URLSearchParams(win.location.search).get('kind');
  if (REPORT_KINDS.some((k) => k === asked)) field('kind').value = asked!;
  // The page the reader comes from is the one the report is about, nearly always.
  if (doc.referrer.startsWith(win.location.origin)) field('page').value = doc.referrer;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = form.querySelector('button')!;
    const data = Object.fromEntries(new FormData(form));
    button.disabled = true;
    status.textContent = form.dataset.sending ?? '';
    const page = String(data.page ?? '').replace(win.location.origin, '');
    const outcome = await fetch(REPORT_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...data, page: reportPage(page), locale: form.dataset.locale }),
    }).then((r) => reportOutcome(r.status), () => 'error' as const);
    status.textContent = form.dataset[outcome] ?? '';
    button.disabled = false;
    if (outcome === 'sent') form.hidden = true;
  });
}
