import { useState, useMemo } from 'react';
import { trackEvent } from '../../lib/analytics';
import type { StrikeItem, Asset } from '../../lib/schemas';
import { tierClass, tierLabelShort } from '../../lib/tier-utils';
import { MIL_TABS } from '../../lib/constants';
import { t as translate, type Locale } from '../../i18n/translations';
import { useLocale } from '../../i18n/useLocale';
import IslandErrorBoundary from './shared/IslandErrorBoundary';
import { IslandErrorFallback } from './shared/IslandErrorFallback';

function strikeIcon(icon: string): string {
  return icon === 'target' ? '\u25CE' : icon === 'retaliation' ? '\u26A1' : icon === 'asset' ? '\u25C6' : '\u2726';
}

const MONTH_INDEX: Record<string, number> = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
  Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
};

/**
 * Parse "Feb 28", "Mar 1, 08:10", "Mar 1–2", "Jun 13, 2025" etc. into a Date.
 * Uses an explicit 4-digit year from the string when present; otherwise falls
 * back to the provided year (derived from the item's data, not hardcoded).
 */
function parseTimeField(time: string, fallbackYear: number): Date | null {
  const match = time.match(/^([A-Z][a-z]{2})\s+(\d{1,2})/);
  if (!match) return null;
  const monthIdx = MONTH_INDEX[match[1]];
  if (monthIdx === undefined) return null;
  const yearMatch = time.match(/\b(\d{4})\b/);
  const year = yearMatch ? parseInt(yearMatch[1], 10) : fallbackYear;
  return new Date(year, monthIdx, parseInt(match[2], 10));
}

/** Best-available year for an item without an explicit year in `time`. */
function itemFallbackYear(item: StrikeItem): number {
  if (item.lastUpdated) {
    const y = new Date(item.lastUpdated).getFullYear();
    if (Number.isFinite(y)) return y;
  }
  return new Date().getFullYear();
}

function computeDateRange(strikes: StrikeItem[], retaliation: StrikeItem[]): string {
  const allItems = [...strikes, ...retaliation];
  let earliest: Date | null = null;
  let latest: Date | null = null;

  for (const item of allItems) {
    const d = parseTimeField(item.time, itemFallbackYear(item));
    if (!d) continue;
    if (!earliest || d < earliest) earliest = d;
    if (!latest || d > latest) latest = d;
  }

  if (!earliest || !latest) return '';

  const fmtShort = (d: Date) =>
    d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  if (earliest.getTime() === latest.getTime()) return fmtShort(earliest);

  if (earliest.getMonth() === latest.getMonth()) {
    return `${fmtShort(earliest)}\u2013${latest.getDate()}`;
  }
  return `${fmtShort(earliest)}\u2013${fmtShort(latest)}`;
}

interface Props {
  strikeTargets: StrikeItem[];
  retaliationData: StrikeItem[];
  assetsData: Asset[];
  tabs?: { id: string; label: string }[];
  /**
   * `lang` for each list, and for the tab labels (tracker.json text, English):
   * set by the dashboard on a localized page when the file was served in
   * English (fallback-lang.ts). Absent = the page language.
   */
  langs?: { strikes?: string; retaliation?: string; assets?: string; tabs?: string };
  /**
   * Page locale, known at build time. Without it the server render (and so
   * the HTML crawlers and no-JS readers get) said "Military Operations" on
   * /es/ until hydration (audit round 3, SEO #5c).
   */
  locale?: Locale;
}

export default function MilitaryTabs(props: Props) {
  return (
    <IslandErrorBoundary fallback={<IslandErrorFallback feature="the military detail tabs" />}>
      <MilitaryTabsInner {...props} />
    </IslandErrorBoundary>
  );
}

function MilitaryTabsInner({ strikeTargets, retaliationData, assetsData, tabs, langs = {}, locale: pageLocale }: Props) {
  const milTabs = tabs ?? MIL_TABS;
  const hookLocale = useLocale();
  const locale = pageLocale ?? hookLocale;
  const [activeTab, setActiveTab] = useState('strikes');

  const dateRange = useMemo(
    () => computeDateRange(strikeTargets, retaliationData),
    [strikeTargets, retaliationData],
  );

  const renderStrikeList = (items: StrikeItem[], lang?: string) => (
    <ul className="strike-list" lang={lang}>
      {items.map((s, i) => (
        <li key={i} className="strike-item">
          <div className={`strike-icon ${s.icon}`}>{strikeIcon(s.icon)}</div>
          <div className="strike-body">
            <div className="strike-name">{s.name}</div>
            <div className="strike-detail">{s.detail}</div>
          </div>
          <div className="strike-meta">
            <span>{s.time || ''}</span>
            <span className={`source-chip ${tierClass(s.tier)}`} style={{ fontSize: '0.5rem' }}>
              {tierLabelShort(s.tier)}
            </span>
          </div>
        </li>
      ))}
    </ul>
  );

  return (
    <section className="section" id="sec-military">
      <div className="section-header">
        <span className="section-num">03</span>
        <h2 className="section-title">{translate('section.militaryOperations', locale)}</h2>
        {dateRange && <span className="section-count">{dateRange}</span>}
      </div>
      <div className="tab-row" role="tablist" aria-label={translate('section.militaryTabsLabel', locale)}>
        {milTabs.map(t => (
          <button
            key={t.id}
            role="tab"
            aria-selected={activeTab === t.id}
            aria-controls={`tabpanel-${t.id}`}
            id={`tab-${t.id}`}
            lang={langs.tabs}
            className={`tab-btn ${activeTab === t.id ? 'active' : ''}`}
            onClick={() => {
              trackEvent('military_tab_switched', { tab_id: t.id });
              setActiveTab(t.id);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`tabpanel-${activeTab}`} aria-labelledby={`tab-${activeTab}`}>
        {activeTab === 'strikes' && renderStrikeList(strikeTargets, langs.strikes)}
        {activeTab === 'retaliation' && renderStrikeList(retaliationData, langs.retaliation)}
        {activeTab === 'assets' && (
          <div className="asset-grid" lang={langs.assets}>
            {assetsData.map((a, i) => (
              <div key={i} className="asset-card">
                <div className="asset-type">{a.type}</div>
                <div className="asset-name">{a.name}</div>
                <div className="asset-detail">{a.detail}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
