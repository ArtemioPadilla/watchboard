import { t, type Locale, type TranslationKey } from '../../../i18n/translations';
import { areaFollowed, type Area, type AreaKind } from '../../../lib/areas';

interface Props {
  areas: readonly Area[];
  follows: readonly string[];
  locale: Locale;
  /** Left out where the page draws the chips without React (/topics/, follow-client.ts). */
  onToggle?: (area: Area) => void;
  /** Without the sentence that says what choosing one does. */
  compact?: boolean;
}

const KINDS: readonly [AreaKind, TranslationKey][] = [['domain', 'areas.fields'], ['region', 'areas.regions']];

/** Follow a whole field or region. There is nothing to save: choosing one follows its topics (areas.ts). */
export default function AreaChips({ areas, follows, locale, onToggle, compact }: Props) {
  return (
    <div className="area-chips">
      {!compact && <p className="area-chips-hint">{t('areas.hint', locale)}</p>}
      {KINDS.map(([kind, label]) => (
        <div key={kind} role="group" aria-label={t(label, locale)}>
          <div className="area-chips-label">{t(label, locale)}</div>
          <div className="area-chips-row">
            {areas.filter((a) => a.kind === kind).map((a) => (
              <button
                key={a.value}
                type="button"
                aria-pressed={areaFollowed(a, follows)}
                data-area={`${kind}:${a.value}`}
                data-slugs={onToggle ? undefined : a.slugs.join(' ')}
                className="wb-pill area-chip"
                onClick={onToggle && (() => onToggle(a))}
              >
                {t(`${kind}.${a.value}` as TranslationKey, locale)}
                <span className="wb-count">{a.slugs.length}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
