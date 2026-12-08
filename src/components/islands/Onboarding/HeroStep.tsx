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
          <button type="button" onClick={onSkip} style={styles.secondary}>
            {skipLabel}
          </button>
          <button ref={primaryRef} type="button" onClick={onPrimary} style={styles.primary}>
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
            <TierBadge color="var(--tier-1, #2ecc71)" label="T1" />
            <TierBadge color="var(--tier-2, #58a6ff)" label="T2" />
            <TierBadge color="var(--tier-3, #f39c12)" label="T3" />
            <TierBadge color="var(--tier-4, #e74c3c)" label="T4" />
          </div>
        )}
        <h2 id={titleId} style={styles.title}>{title}</h2>
        <p id={bodyId} style={styles.body}>{body}</p>
        {children}
        <div style={styles.footer}>
          {!isFirst && !isMobileSheet && (
            <button type="button" onClick={onBack} style={styles.secondary}>
              {backLabel}
            </button>
          )}
          <button ref={primaryRef} type="button" onClick={onPrimary} style={styles.primary}>
            {primaryLabel}
          </button>
        </div>
        {!isLast && (
          <button type="button" onClick={onSkip} style={styles.skip}>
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
    borderRadius: 6,
    padding: '10px 4px',
    textAlign: 'center',
  },
  label: {
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.95rem',
    fontWeight: 700,
  },
};

const styles: Record<string, React.CSSProperties> = {
  backdrop: {
    position: 'fixed',
    inset: 0,
    background: 'rgba(0, 0, 0, 0.7)',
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
    background: 'var(--bg-card, #161b22)',
    border: '1px solid var(--border, #30363d)',
    borderRadius: 10,
    padding: '16px 18px 14px',
    boxShadow: '0 8px 32px rgba(0,0,0,0.45)',
    fontFamily: "'DM Sans', sans-serif",
  },
  inviteTitle: {
    fontFamily: "'DM Sans', sans-serif",
    fontSize: '0.95rem',
    fontWeight: 700,
    color: 'var(--text-primary, #e6edf3)',
    margin: '0 0 6px',
  },
  inviteBody: {
    fontSize: '0.78rem',
    color: 'var(--text-secondary, #8b949e)',
    lineHeight: 1.45,
    margin: '0 0 12px',
  },
  inviteFooter: {
    display: 'flex',
    gap: 8,
    justifyContent: 'flex-end',
  },
  panel: {
    background: 'var(--bg-card, #161b22)',
    border: '1px solid var(--border, #30363d)',
    borderRadius: 12,
    padding: '28px 28px 20px',
    maxWidth: 480,
    width: '90%',
    textAlign: 'center',
    fontFamily: "'DM Sans', sans-serif",
    position: 'relative',
  },
  mobileSheet: {
    background: 'var(--bg-card, #161b22)',
    border: '1px solid var(--border, #30363d)',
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
    fontFamily: "'DM Sans', sans-serif",
  },
  stepLabel: {
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.55rem',
    color: 'var(--text-muted, #8b949e)',
    letterSpacing: '0.12em',
    marginBottom: 12,
  },
  iconRow: {
    fontSize: '1.4rem',
    letterSpacing: '0.5rem',
    marginBottom: 16,
  },
  tiersRow: {
    display: 'flex',
    gap: 8,
    margin: '8px 0 16px',
  },
  title: {
    fontFamily: "'Cormorant Garamond', serif",
    fontSize: '1.4rem',
    fontWeight: 700,
    color: 'var(--text-primary, #e6edf3)',
    margin: '0 0 10px',
  },
  body: {
    fontSize: '0.85rem',
    color: 'var(--text-secondary, #8b949e)',
    lineHeight: 1.5,
    margin: '0 0 20px',
  },
  footer: {
    display: 'flex',
    gap: 10,
    justifyContent: 'center',
  },
  primary: {
    background: '#1f6feb',
    color: '#fff',
    fontFamily: "'DM Sans', sans-serif",
    fontSize: '0.78rem',
    fontWeight: 600,
    padding: '8px 18px',
    borderRadius: 6,
    border: 'none',
    cursor: 'pointer',
  },
  secondary: {
    background: 'transparent',
    color: 'var(--text-secondary, #8b949e)',
    fontFamily: "'DM Sans', sans-serif",
    fontSize: '0.78rem',
    fontWeight: 500,
    padding: '8px 14px',
    borderRadius: 6,
    border: '1px solid var(--border, #30363d)',
    cursor: 'pointer',
  },
  skip: {
    position: 'absolute',
    top: 8,
    right: 12,
    background: 'transparent',
    color: 'var(--text-muted, #8b949e)',
    fontFamily: "'DM Sans', sans-serif",
    fontSize: '0.65rem',
    fontWeight: 500,
    padding: '4px 8px',
    border: 'none',
    cursor: 'pointer',
    textDecoration: 'underline',
  },
};
