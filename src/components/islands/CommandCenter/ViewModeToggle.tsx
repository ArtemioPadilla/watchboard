import { memo } from 'react';
import { t, type TranslationKey } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';

export type ViewMode = 'operations' | 'geographic' | 'domain';

interface Props {
  mode: ViewMode;
  onChange: (mode: ViewMode) => void;
}

const MODES: { id: ViewMode; label: TranslationKey }[] = [
  { id: 'operations', label: 'cc.viewOps' },
  { id: 'geographic', label: 'cc.viewGeo' },
  { id: 'domain', label: 'cc.viewDomain' },
];

export default memo(function ViewModeToggle({ mode, onChange }: Props) {
  const locale = useLocale();
  return (
    <div className="cc-feed-tabs" role="tablist" aria-label={t('cc.viewLabel', locale)}>
      {MODES.map(m => (
        <button
          key={m.id}
          type="button"
          role="tab"
          aria-selected={mode === m.id}
          className={`cc-feed-tab${mode === m.id ? ' is-active' : ''}`}
          onClick={() => onChange(m.id)}
        >
          {t(m.label, locale)}
        </button>
      ))}
    </div>
  );
});
