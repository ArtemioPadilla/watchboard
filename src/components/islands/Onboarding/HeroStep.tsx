import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from './useFocusTrap';

interface HeroStepProps {
  variant: 'intro' | 'tiers' | 'closing' | 'mobile' | 'interests';
  title: string;
  body: string;
  stepLabel?: string;
  isFirst: boolean;
  isLast: boolean;
  primaryLabel: string;
  backLabel: string;
  skipLabel: string;
  onPrimary: () => void;
  onBack: () => void;
  onSkip: () => void;
  children?: React.ReactNode;
  /**
   * false = the first-visit invitation: a card in the corner that leaves the
   * page usable (no backdrop, no focus trap, nothing inert, focus not
   * stolen). The steps after "Take the tour" are modal (F-05 / A11Y-01).
   */
  modal?: boolean;
  /** Move focus to the primary button on mount. Defaults to `modal`. */
  focusOnMount?: boolean;
}

export default function HeroStep({
  variant,
  title,
  body,
  stepLabel,
  isFirst,
  isLast,
  primaryLabel,
  backLabel,
  skipLabel,
  onPrimary,
  onBack,
  onSkip,
  children,
  modal = true,
  focusOnMount = modal,
}: HeroStepProps) {
  const primaryRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // Unique per mount: two tours on one page used to share one id.
  const titleId = useId();
  const bodyId = useId();

  // Modal steps: page behind inert, Tab cycles inside, focus restored after.
  useFocusTrap(rootRef, modal);

  useEffect(() => {
    if (focusOnMount) primaryRef.current?.focus();
  }, [focusOnMount]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // The invitation is not modal: Escape elsewhere on the page belongs to
      // whatever has focus there (alerts, dossier, search), not to the tour.
      if (!modal && !rootRef.current?.contains(document.activeElement)) return;
      e.preventDefault();
      onSkip();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSkip, modal]);

  const isMobileSheet = variant === 'mobile';

  if (!modal) {
    return createPortal(
      <div
        ref={rootRef}
        role="dialog"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        data-testid="tour-invite"
        style={styles.invite}
      >
        {stepLabel && <div style={styles.stepLabel}>{stepLabel}</div>}
        <h2 id={titleId} style={styles.inviteTitle}>{title}</h2>
        <p id={bodyId} style={styles.inviteBody}>{body}</p>
        <div style={styles.inviteFooter}>
          <button type="button" onClick={onSkip} className="wb-pill">
            {skipLabel}
          </button>
          <button ref={primaryRef} type="button" onClick={onPrimary} className="wb-pill wb-pill--main">
            {primaryLabel}
          </button>
        </div>
      </div>,
      document.body,
    );
  }

  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      data-testid="tour-dialog"
      style={styles.backdrop}
    >
      <div style={isMobileSheet ? styles.mobileSheet : styles.panel}>
        {stepLabel && <div style={styles.stepLabel}>{stepLabel}</div>}
        {variant === 'intro' && <div style={styles.iconRow}>🌐 📺 🔍</div>}
        {variant === 'tiers' && (
          <div style={styles.tiersRow}>
            <TierBadge color="var(--tier-1)" label="T1" />
            <TierBadge color="var(--tier-2)" label="T2" />
            <TierBadge color="var(--tier-3)" label="T3" />
            <TierBadge color="var(--tier-4)" label="T4" />
          </div>
        )}
        <h2 id={titleId} style={styles.title}>{title}</h2>
        <p id={bodyId} style={styles.body}>{body}</p>
        {children}
        <div style={styles.footer}>
          {!isFirst && !isMobileSheet && (
            <button type="button" onClick={onBack} className="wb-pill">
              {backLabel}
            </button>
          )}
          <button ref={primaryRef} type="button" onClick={onPrimary} className="wb-pill wb-pill--main">
            {primaryLabel}
          </button>
        </div>
        {!isLast && (
          <button type="button" onClick={onSkip} className="wb-pill wb-pill--text tour-skip">
            {skipLabel}
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}

function TierBadge({ color, label }: { color: string; label: string }) {
  return (
    <div style={{ ...tierBadgeStyles.cell, borderColor: color }}>
      <div style={{ ...tierBadgeStyles.label, color }}>{label}</div>
    </div>
  );
}

const tierBadgeStyles: Record<string, React.CSSProperties> = {
  cell: {
    flex: 1,
    border: '1px solid',
    borderRadius: 'var(--radius-panel)',
    padding: '10px 4px',
    textAlign: 'center',
  },
  label: {
    fontFamily: 'var(--font-text)',
    fontSize: 'var(--size-body)',
    fontWeight: 600,
  },
};

const styles: Record<string, React.CSSProperties> = {
  backdrop: {
    position: 'fixed',
    inset: 0,
    background: 'var(--scrim)',
    backdropFilter: 'blur(6px)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    // Above the feedback FAB (1000), which used to sit on top of the sheet.
    zIndex: 2000,
  },
  invite: {
    position: 'fixed',
    right: 24,
    // Clear of the feedback FAB in the same corner (bottom 1.5rem, 44 px).
    bottom: 84,
    zIndex: 2000,
    width: 360,
    maxWidth: 'calc(100vw - 48px)',
    background: 'var(--bg-card)',
    border: '1px solid var(--border-light)',
    borderRadius: 'var(--radius-panel)',
    padding: '16px 18px 14px',
    boxShadow: 'var(--shadow-panel)',
    fontFamily: 'var(--font-text)',
  },
  inviteTitle: {
    fontFamily: 'var(--font-title)',
    fontSize: 'var(--size-title)',
    fontWeight: 600,
    color: 'var(--text-primary)',
    margin: '0 0 6px',
  },
  inviteBody: {
    fontSize: 'var(--size-control)',
    color: 'var(--text-secondary)',
    lineHeight: 1.45,
    margin: '0 0 12px',
  },
  inviteFooter: {
    display: 'flex',
    gap: 8,
    justifyContent: 'flex-end',
  },
  panel: {
    background: 'var(--bg-card)',
    border: '1px solid var(--border-light)',
    borderRadius: 'var(--radius-panel)',
    padding: '28px 28px 20px',
    maxWidth: 480,
    width: '90%',
    textAlign: 'center',
    fontFamily: 'var(--font-text)',
    position: 'relative',
  },
  mobileSheet: {
    background: 'var(--bg-card)',
    border: '1px solid var(--border-light)',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: '24px 20px 32px',
    width: '100%',
    maxWidth: '100%',
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    textAlign: 'center',
    fontFamily: 'var(--font-text)',
  },
  stepLabel: {
    fontFamily: 'var(--font-text)',
    fontSize: 'var(--size-note)',
    color: 'var(--text-secondary)',
    marginBottom: 12,
  },
  iconRow: {
    fontSize: 'var(--size-headline)',
    letterSpacing: '0.5rem',
    marginBottom: 16,
  },
  tiersRow: {
    display: 'flex',
    gap: 8,
    margin: '8px 0 16px',
  },
  title: {
    fontFamily: 'var(--font-title)',
    fontSize: 'var(--size-headline)',
    fontWeight: 600,
    color: 'var(--text-primary)',
    margin: '0 0 10px',
  },
  body: {
    fontSize: 'var(--size-control)',
    color: 'var(--text-secondary)',
    lineHeight: 1.5,
    margin: '0 0 20px',
  },
  footer: {
    display: 'flex',
    gap: 10,
    justifyContent: 'center',
  },
};
