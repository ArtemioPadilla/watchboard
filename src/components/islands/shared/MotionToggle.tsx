import { t } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';
import { useMotionPreference } from './useMotionPreference';

interface Props {
  className?: string;
  style?: React.CSSProperties;
}

/**
 * The visible pause/play control WCAG 2.2.2 asks for on content that moves
 * by itself for more than five seconds (globe rotation, broadcast cycle,
 * ticker, stories). One shared preference: pressing it on any surface stops
 * every one of them, and it starts pressed when the OS asks for reduced
 * motion.
 */
export default function MotionToggle({ className = '', style }: Props) {
  const locale = useLocale();
  const { still, toggle } = useMotionPreference();
  const label = still ? t('motion.play', locale) : t('motion.pause', locale);
  return (
    <button
      type="button"
      className={`motion-toggle ${className}`.trim()}
      style={style}
      aria-pressed={still}
      aria-label={t('motion.pause', locale)}
      title={label}
      data-testid="motion-toggle"
      onClick={(e) => { e.stopPropagation(); toggle(); }}
    >
      <span aria-hidden="true">{still ? '▶' : '❚❚'}</span>
    </button>
  );
}
