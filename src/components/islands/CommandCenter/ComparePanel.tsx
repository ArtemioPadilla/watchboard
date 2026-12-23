import { memo } from 'react';
import type { TrackerCardData } from '../../../lib/tracker-directory-utils';
import { buildDateline } from '../../../lib/tracker-directory-utils';
import { t, trackerHref, type TranslationKey } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';

interface Props {
  trackers: TrackerCardData[];
  compareSlugs: string[];
  onClose: () => void;
  onRemove: (slug: string) => void;
  basePath: string;
}

const MAX_KPIS_SHOWN = 3;

function resolveComparedTrackers(
  trackers: TrackerCardData[],
  compareSlugs: string[],
): TrackerCardData[] {
  const bySlug = new Map(trackers.map(tr => [tr.slug, tr]));
  return compareSlugs
    .map(slug => bySlug.get(slug))
    .filter((tr): tr is TrackerCardData => tr !== undefined);
}

function buildKpiRows(compared: TrackerCardData[]): Array<{ label: string; values: (string | null)[] }> {
  const allLabels: string[] = [];
  const seen = new Set<string>();

  for (const tr of compared) {
    for (const kpi of tr.topKpis) {
      const normalized = kpi.label.toLowerCase();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        allLabels.push(kpi.label);
      }
    }
  }

  return allLabels.slice(0, MAX_KPIS_SHOWN).map(label => ({
    label,
    values: compared.map(tr => {
      const match = tr.topKpis.find(k => k.label.toLowerCase() === label.toLowerCase());
      return match ? match.value : null;
    }),
  }));
}

const ComparePanel = memo(function ComparePanel({
  trackers,
  compareSlugs,
  onClose,
  onRemove,
  basePath,
}: Props) {
  // Hook must run unconditionally — keep it above the early returns.
  const locale = useLocale();

  if (compareSlugs.length < 2) return null;

  const compared = resolveComparedTrackers(trackers, compareSlugs);
  if (compared.length < 2) return null;

  const kpiRows = buildKpiRows(compared);

  return (
    <div className="cc-compare">
      <div className="cc-compare-panel">
        {/* Header */}
        <div className="cc-compare-head">
          <span className="cc-compare-title">
            {t('compare.comparing', locale)} {compared.length} {t('compare.trackers', locale)}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="wb-pill"
            aria-label={t('compare.closePanel', locale)}
          >
            {t('compare.close', locale)}
          </button>
        </div>

        {/* Table */}
        <div className="cc-compare-scroll">
          <table>
            <thead>
              <tr>
                <th />
                {compared.map(tr => (
                  <th key={tr.slug} scope="col">
                    <div className="cc-compare-name">
                      <span aria-hidden="true">{tr.icon || ''}</span>
                      <a href={trackerHref(basePath, tr.slug, locale)}>{tr.shortName}</a>
                      <button
                        type="button"
                        onClick={() => onRemove(tr.slug)}
                        className="cc-compare-remove"
                        aria-label={`${t('compare.removeFrom', locale)} — ${tr.shortName}`}
                        title={t('compare.remove', locale)}
                      >
                        ×
                      </button>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {/* Duration row */}
              <tr>
                <th scope="row">{t('compare.duration', locale)}</th>
                {compared.map(tr => (
                  <td key={tr.slug}>
                    {buildDateline(tr, locale)}
                  </td>
                ))}
              </tr>
              {/* KPI rows */}
              {kpiRows.map(row => (
                <tr key={row.label}>
                  <th scope="row">{row.label}</th>
                  {row.values.map((val, i) => (
                    <td key={compared[i].slug}>
                      {val ?? <span className="cc-compare-none">—</span>}
                    </td>
                  ))}
                </tr>
              ))}
              {/* Region row */}
              <tr>
                <th scope="row">{t('compare.region', locale)}</th>
                {compared.map(tr => (
                  <td key={tr.slug}>
                    {tr.region ? t(`region.${tr.region}` as TranslationKey, locale) : <span className="cc-compare-none">—</span>}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
});

export default ComparePanel;
