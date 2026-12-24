import type { TrackerCardData } from '../../../lib/tracker-directory-utils';
import { compareRows } from '../../../lib/topic-facts';
import { t, tf, trackerHref, type Locale } from '../../../i18n/translations';
import { useTrackerDetails } from './useTrackerDetail';

interface Props {
  trackers: TrackerCardData[];
  compareSlugs: string[];
  onClose: () => void;
  onRemove: (slug: string) => void;
  basePath: string;
  locale: Locale;
}

/** Two topics or more, side by side, by what all of them have (topic-facts.ts). */
export default function ComparePanel({ trackers, compareSlugs, onClose, onRemove, basePath, locale }: Props) {
  const { details, loading } = useTrackerDetails(compareSlugs);
  const compared = compareSlugs.flatMap((slug) => trackers.find((x) => x.slug === slug) ?? []);
  if (compared.length < 2) return null;
  const known = compared.filter((x) => details.has(x.slug));
  const table = known.length >= 2 ? compareRows(known.map((x) => ({ ...x, facts: details.get(x.slug)!.facts })), locale) : null;

  return (
    <div className="cc-compare" data-testid="compare-panel">
      <div className="cc-compare-panel">
        <div className="cc-compare-head">
          <h2 className="cc-compare-title">{t('compare.comparing', locale)} {compared.length} {t('compare.trackers', locale)}</h2>
          <button type="button" onClick={onClose} className="wb-pill" aria-label={t('compare.closePanel', locale)}>{t('compare.close', locale)}</button>
        </div>
        <div className="cc-compare-scroll">
          {table && !loading ? (
            <>
              {!table.shared && <p className="cc-compare-none" data-testid="compare-none">{t('compare.noFigures', locale)}</p>}
              <table>
                <thead>
                  <tr>
                    <td />
                    {known.map((x) => (
                      <th key={x.slug} scope="col">
                        <div className="cc-compare-name">
                          <span aria-hidden="true">{x.icon}</span>
                          <a href={trackerHref(basePath, x.slug, locale)}>{x.shortName}</a>
                          <button
                            type="button"
                            onClick={() => onRemove(x.slug)}
                            className="cc-compare-remove"
                            aria-label={tf('sidebar.removeFromComparison', locale, { name: x.shortName })}
                            title={tf('sidebar.removeFromComparison', locale, { name: x.shortName })}
                          >
                            ×
                          </button>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {table.rows.map((r) => (
                    <tr key={r.id} data-row={r.id}>
                      <th scope="row">{r.label}</th>
                      {r.cells.map((c, i) => (
                        <td key={known[i].slug}>
                          <span lang={c.lang}>{c.text}</span>
                          {c.note && <small lang={c.note.lang}>{c.note.text}</small>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : <p className="cc-compare-none" role="status">{t(loading ? 'compare.loading' : 'compare.noFigures', locale)}</p>}
        </div>
      </div>
    </div>
  );
}
