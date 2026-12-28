/** /metrics/ panel: thirty figures a week opened at the page they cite (scripts/metrics/figure-sample.ts). Says what the draw cannot see: the figures that link no page. */
import type { FigureSampleFile } from '../../../lib/figure-sample';
import { Panel } from './ObservabilityPanels';

const link = { color: 'var(--accent-blue)' };

export function FigureSamplePanel({ data }: { data: FigureSampleFile | null }) {
  const w = data?.weeks.at(-1);
  const off = data?.latest.filter((f) => f.result === 'differs') ?? [];
  return (
    <Panel title="Figures against their source" testId="figure-sample" subtitle={w && `Last draw: ${w.day}`}>
      {!data || !w ? <p>No draw yet.</p> : (
        <>
          <p>Every week {w.checked} figures are drawn at random and opened at the page they cite. This week <strong>{w.same} of {w.checked}</strong> say the same{w.unreadable > 0 && `; ${w.unreadable} more pages refused to be read by a program`}.</p>
          <p>Only {w.linked.toLocaleString('en-US')} of the {w.figures.toLocaleString('en-US')} figures on the site link their page. The rest name a source without a link, and this draw cannot check them.</p>
          {off.length > 0 && (
            <>
              <p>Not found on the page cited (a mistake here, or a page that has changed since):</p>
              <ul>{off.map((f) => <li key={`${f.tracker}/${f.section}/${f.id}`}><a href={`/${f.tracker}/`} style={link}>{f.label}</a>: {f.value} · <a href={f.url} target="_blank" rel="noopener noreferrer" style={link}>page cited</a></li>)}</ul>
            </>
          )}
          {data.weeks.length > 1 && <p>Earlier weeks: {data.weeks.slice(-9, -1).reverse().map((x) => `${x.day}: ${x.same} of ${x.checked}`).join(' · ')}</p>}
        </>
      )}
    </Panel>
  );
}
