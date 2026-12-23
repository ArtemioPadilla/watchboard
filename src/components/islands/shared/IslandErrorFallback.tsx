// src/components/islands/shared/IslandErrorFallback.tsx
// Tasteful dark card shown when a heavy island throws.
// Pure presentational — no React state, safe to render inside any boundary.
import type { CSSProperties } from 'react';

interface Props {
  feature: string;
  /** Optional override for the section/container element. Defaults to <div>. */
  as?: 'div' | 'section';
  /** Extra style merged onto the card root (e.g. flex sizing for full-bleed islands). */
  style?: CSSProperties;
}

const cardStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 12,
  minHeight: 220,
  padding: '32px 24px',
  margin: '16px auto',
  maxWidth: 480,
  background: 'var(--panel-solid)',
  border: '1px solid var(--border-light)',
  borderRadius: 'var(--radius-panel)',
  color: 'var(--text-primary)',
  fontFamily: 'var(--font-text)',
  textAlign: 'center',
};

const titleStyle: CSSProperties = { font: '600 var(--size-title)/1.25 var(--font-title)', margin: 0 };

const bodyStyle: CSSProperties = {
  fontSize: 'var(--size-control)',
  lineHeight: 1.5,
  color: 'var(--text-secondary)',
  margin: 0,
  maxWidth: 360,
};

function reload() {
  if (typeof window !== 'undefined') window.location.reload();
}

export function IslandErrorFallback({ feature, as = 'div', style }: Props) {
  const Tag = as;
  return (
    <Tag style={{ ...cardStyle, ...style }} role="alert" aria-live="polite">
      <p style={titleStyle}>This part did not load</p>
      <p style={bodyStyle}>
        Something went wrong loading {feature}. Reload to retry.
      </p>
      <button type="button" onClick={reload} className="wb-pill">
        Reload
      </button>
    </Tag>
  );
}
