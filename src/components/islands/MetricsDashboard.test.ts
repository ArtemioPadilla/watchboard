import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RunLog, runLogPage, RUN_LOG_PAGE_SIZE } from './MetricsDashboard';

const entries = Array.from({ length: 60 }, (_, i) => ({
  file: `runs/${i}.json`,
  timestamp: new Date(Date.UTC(2026, 11, 8, 0, 0, 0) - i * 3600_000).toISOString(),
  status: 'success' as const,
  trackerCount: 3,
  errorCount: 0,
  pipeline: 'hourly' as const,
}));

const render = (list = entries, initialPage = 0) => renderToStaticMarkup(createElement(RunLog, {
  entries: list,
  expandedFile: null,
  loadedRuns: new Map(),
  loadingFile: null,
  onToggle: () => {},
  initialPage,
}));

describe('runLogPage', () => {
  it('slices newest-first pages and clamps out-of-range pages', () => {
    expect(runLogPage(60, 0, 25)).toEqual({ page: 0, pageCount: 3, start: 0, end: 25 });
    expect(runLogPage(60, 2, 25)).toEqual({ page: 2, pageCount: 3, start: 50, end: 60 });
    expect(runLogPage(60, 9, 25).page).toBe(2);
    expect(runLogPage(60, -3, 25).page).toBe(0);
    expect(runLogPage(0, 0, 25)).toEqual({ page: 0, pageCount: 1, start: 0, end: 0 });
  });
});

describe('RunLog (F-10: /metrics/ was 79,400 px of unpaginated rows)', () => {
  it('renders one page of rows, not all of them, with a pager', () => {
    const html = render();
    const rows = html.match(/data-run-entry=/g) ?? [];
    expect(rows).toHaveLength(RUN_LOG_PAGE_SIZE);
    expect(html).toContain('data-testid="run-log-pager"');
    expect(html).toContain(`1–${RUN_LOG_PAGE_SIZE} of 60`);
    expect(html).toContain('Run Log · 60 runs');
  });

  it('the last page holds the remainder', () => {
    const html = render(entries, 2);
    expect(html.match(/data-run-entry=/g)).toHaveLength(10);
    expect(html).toContain('51–60 of 60');
  });

  it('names each row by its file: two runs of the same second stay two rows', () => {
    const twins = entries.slice(0, 4).map((e) => ({ ...e, timestamp: '2026-12-23T17:56:00Z' }));
    const names = [...render(twins).matchAll(/data-run-entry="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(names).size).toBe(4);
  });

  it('no pager when everything fits', () => {
    const html = render(entries.slice(0, 5));
    expect(html.match(/data-run-entry=/g)).toHaveLength(5);
    expect(html).not.toContain('run-log-pager');
  });
});
