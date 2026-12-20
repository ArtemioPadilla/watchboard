/**
 * LayerInfo — the pieces every layer panel shares (2D map, globe toolbar,
 * globe mobile sheet): the group heading, the "i" button and the note that
 * says where a layer's data comes from and how old it is. Source, license
 * and dates come from src/lib/layer-groups.ts, which reads the registries.
 */
import { useCallback, useState } from 'react';
import type { LayerGroup, LayerOrigin } from '../../../lib/layer-groups';
import { refreshInterval } from '../../../lib/layer-groups';
import { formatSnapshotDate } from './SourceStatusChip';
import { t, tf, type TranslationKey } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';

const GROUP_KEY: Record<LayerGroup, TranslationKey> = {
  tracker: 'layers.group.tracker',
  live: 'layers.group.live',
  reference: 'layers.group.reference',
};

/** The date a row shows next to its name: a snapshot's capture day or a static file's retrieval day. */
export function originDate(origin: LayerOrigin | undefined): string | undefined {
  if (!origin) return undefined;
  if (origin.kind === 'snapshot') return origin.date;
  if (origin.kind === 'static') return origin.date;
  return undefined;
}

/** One open note per panel: opening another closes the first. */
export function useLayerInfo(): { open: string | null; toggle: (key: string) => void } {
  const [open, setOpen] = useState<string | null>(null);
  const toggle = useCallback((key: string) => setOpen(prev => (prev === key ? null : key)), []);
  return { open, toggle };
}

export function LayerGroupHeading({ group, id, className }: { group: LayerGroup; id: string; className: string }) {
  const locale = useLocale();
  return <div className={className} id={id}>{t(GROUP_KEY[group], locale)}</div>;
}

/** The day a row shows, formatted for the page's locale. */
export function LayerDate({ origin, className }: { origin: LayerOrigin | undefined; className: string }) {
  const locale = useLocale();
  const date = originDate(origin);
  if (!date) return null;
  return <span className={className} data-layer-date={date}>{formatSnapshotDate(date, locale)}</span>;
}

export function LayerInfoButton({ name, open, onToggle, controls, className = 'layer-info-btn' }: {
  name: string;
  open: boolean;
  onToggle: () => void;
  controls: string;
  className?: string;
}) {
  const locale = useLocale();
  const label = tf('layers.infoAbout', locale, { name });
  return (
    <button
      type="button"
      className={`${className}${open ? ' open' : ''}`}
      onClick={(e) => { e.stopPropagation(); onToggle(); }}
      aria-expanded={open}
      aria-controls={controls}
      aria-label={label}
      title={label}
    >
      i
    </button>
  );
}

export function LayerInfoNote({ id, origin, className = 'layer-info' }: { id: string; origin: LayerOrigin; className?: string }) {
  const locale = useLocale();
  let summary: string;
  switch (origin.kind) {
    case 'tracker':
      summary = t('layers.info.tracker', locale);
      break;
    case 'computed':
      summary = t('layers.info.computed', locale);
      break;
    case 'snapshot':
      summary = tf('layers.info.snapshot', locale, { date: formatSnapshotDate(origin.date, locale) });
      break;
    case 'static':
      summary = origin.date
        ? tf('layers.info.static', locale, { date: formatSnapshotDate(origin.date, locale) })
        : t('layers.info.staticUndated', locale);
      break;
    case 'feed':
      summary = tf('layers.info.feed', locale, { every: refreshInterval(origin.ttlMs) });
      if (origin.requiresKey) summary += ` ${t('layers.info.needsKey', locale)}`;
      break;
  }
  const attributed = origin.kind === 'snapshot' || origin.kind === 'static' || origin.kind === 'feed';
  return (
    <div id={id} className={className} role="note" data-origin={origin.kind}>
      <p>{summary}</p>
      {attributed && (
        <dl>
          <dt>{t('layers.info.source', locale)}</dt>
          <dd>
            {origin.url
              ? <a href={origin.url} target="_blank" rel="noopener noreferrer">{origin.source}</a>
              : origin.source}
          </dd>
          <dt>{t('layers.info.license', locale)}</dt>
          <dd>{origin.license}</dd>
        </dl>
      )}
    </div>
  );
}
