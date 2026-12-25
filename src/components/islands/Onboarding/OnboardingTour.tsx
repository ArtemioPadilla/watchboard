import { DESKTOP_STEPS } from '../../../lib/onboarding-steps';
import { t } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';
import { useOnboardingController } from './useOnboardingController';
import AreaChips from '../shared/AreaChips';
import HeroStep from './HeroStep';
import SpotlightStep from './SpotlightStep';
import type { Area } from '../../../lib/areas';

export const TOUR_REPLAY_EVENT = 'watchboard:start-tour';

interface OnboardingTourProps {
  areas: Area[];
  follows: readonly string[];
  onToggleArea: (area: Area) => void;
}

export default function OnboardingTour({ areas, follows, onToggleArea }: OnboardingTourProps) {
  const locale = useLocale();
  const { active, stepIdx, showCompletionToast, finish, goNext, goBack } =
    useOnboardingController(DESKTOP_STEPS.length, 'desktop', TOUR_REPLAY_EVENT);

  if (!active && !showCompletionToast) return null;

  if (showCompletionToast && !active) {
    return (
      <div role="status" aria-live="polite" style={toastStyles}>
        {t('tour.closing.toast', locale)}
      </div>
    );
  }

  const step = DESKTOP_STEPS[stepIdx];
  const isFirst = stepIdx === 0;
  const isLast = stepIdx === DESKTOP_STEPS.length - 1;
  const stepLabel = `${stepIdx + 1} / ${DESKTOP_STEPS.length}`;
  const title = t(step.titleKey, locale);
  const body = t(step.bodyKey, locale);

  if (step.type === 'spotlight' && step.anchor) {
    return (
      <SpotlightStep
        anchor={step.anchor}
        title={title}
        body={body}
        stepLabel={stepLabel}
        isFirst={isFirst}
        backLabel={t('tour.back', locale)}
        nextLabel={t('tour.next', locale)}
        skipLabel={t('tour.skip', locale)}
        onBack={goBack}
        onNext={goNext}
        onSkip={finish}
      />
    );
  }

  if (step.type === 'interests') {
    const primaryLabel = t('tour.next', locale);
    return (
      <HeroStep
        variant="interests"
        title={title}
        body={body}
        stepLabel={stepLabel}
        isFirst={isFirst}
        isLast={isLast}
        primaryLabel={primaryLabel}
        backLabel={t('tour.back', locale)}
        skipLabel={t('tour.skip', locale)}
        onPrimary={goNext}
        onBack={goBack}
        onSkip={finish}
      >
        <AreaChips areas={areas} follows={follows} locale={locale} onToggle={onToggleArea} compact />
      </HeroStep>
    );
  }

  // Hero / closing variants
  const variant = step.id === 'hero-tiers'
    ? 'tiers'
    : step.id === 'hero-closing'
    ? 'closing'
    : 'intro';

  const primaryLabel = isFirst
    ? t('tour.takeTheTour', locale)
    : isLast
    ? t('tour.startExploring', locale)
    : t('tour.next', locale);

  // The first step is an invitation, not a modal: the page stays usable until
  // the visitor opts in (F-05).
  // Every step after "Take the tour" is a modal dialog (A11Y-01).
  return (
    <HeroStep
      variant={variant}
      title={title}
      body={body}
      stepLabel={stepLabel}
      isFirst={isFirst}
      isLast={isLast}
      primaryLabel={primaryLabel}
      backLabel={t('tour.back', locale)}
      skipLabel={t('tour.skip', locale)}
      onPrimary={goNext}
      onBack={goBack}
      onSkip={finish}
      modal={!isFirst}
      focusOnMount
    />
  );
}

const toastStyles: React.CSSProperties = {
  position: 'fixed',
  bottom: 24,
  right: 24,
  background: 'var(--bg-card)',
  border: '1px solid var(--border)',
  borderRadius: 8,
  padding: '10px 14px',
  fontFamily: "var(--font-text)",
  fontSize: '0.75rem',
  color: 'var(--text-secondary)',
  zIndex: 9999,
  boxShadow: 'var(--shadow-panel)',
};
