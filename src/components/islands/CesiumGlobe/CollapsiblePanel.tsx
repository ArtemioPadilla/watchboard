import type { ReactNode } from 'react';
import { tf } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';
import { useCollapsible } from './useCollapsible';

interface Props {
  id: string;
  icon: string;
  label: string;
  defaultExpanded: boolean;
  children: ReactNode;
}

/* ── Inline styles ── */

const pillStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  background: 'rgba(10,11,14,0.9)',
  border: '1px solid rgba(255,255,255,0.08)',
  borderRadius: 12,
  padding: '3px 10px',
  cursor: 'pointer',
  color: 'rgba(255,255,255,0.6)',
  fontFamily: "'JetBrains Mono', monospace",
  fontSize: '0.75rem',
  fontWeight: 700,
  letterSpacing: '0.04em',
  textTransform: 'uppercase' as const,
  transition: 'background 0.2s',
  whiteSpace: 'nowrap' as const,
  userSelect: 'none' as const,
};

const pillIconStyle: React.CSSProperties = {
  fontSize: '0.85rem',
  lineHeight: 1,
};

const pillChevronStyle: React.CSSProperties = {
  fontSize: '0.75rem',
  opacity: 0.5,
};

const wrapperStyle: React.CSSProperties = {
  position: 'relative',
};

const collapseToggleStyle: React.CSSProperties = {
  position: 'absolute',
  top: 4,
  right: 4,
  zIndex: 10,
  background: 'none',
  border: 'none',
  cursor: 'pointer',
  color: 'rgba(255,255,255,0.3)',
  fontSize: '0.85rem',
  lineHeight: 1,
  padding: '2px 4px',
  borderRadius: 4,
  transition: 'color 0.15s',
};

/**
 * The expanded content is never clipped. It used to carry a max-height
 * measured once on expand, so a flyout opened later (the toolbar's layer
 * and filter panels) was cut at the height of the icon column. Collapsing
 * renders the pill instead, so there was no animation to keep.
 */
const contentWrapperStyle: React.CSSProperties = { overflow: 'visible' };

export default function CollapsiblePanel({ id, icon, label, defaultExpanded, children }: Props) {
  const locale = useLocale();
  const [isExpanded, toggle] = useCollapsible(id, defaultExpanded);
  if (!isExpanded) {
    return (
      <div
        style={pillStyle}
        onClick={toggle}
        role="button"
        tabIndex={0}
        aria-expanded={false}
        aria-label={tf('panel.expand', locale, { name: label })}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } }}
        onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'rgba(255,255,255,0.1)'; }}
        onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'rgba(10,11,14,0.9)'; }}
      >
        <span style={pillIconStyle}>{icon}</span>
        <span>{label}</span>
        <span style={pillChevronStyle}>{'\u25B8'}</span>
      </div>
    );
  }

  return (
    <div style={wrapperStyle}>
      <button
        style={collapseToggleStyle}
        onClick={toggle}
        aria-expanded={true}
        aria-label={tf('panel.collapse', locale, { name: label })}
        title={tf('panel.collapse', locale, { name: label })}
        onMouseEnter={e => { (e.currentTarget as HTMLElement).style.color = 'rgba(255,255,255,0.7)'; }}
        onMouseLeave={e => { (e.currentTarget as HTMLElement).style.color = 'rgba(255,255,255,0.3)'; }}
      >
        {'\u25BE'}
      </button>
      <div style={contentWrapperStyle}>
        {children}
      </div>
    </div>
  );
}
