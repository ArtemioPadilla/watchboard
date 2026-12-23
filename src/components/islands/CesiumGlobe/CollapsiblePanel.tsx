import type { ReactNode } from 'react';
import { tf } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';
import { useCollapsible } from './useCollapsible';

interface Props {
  id: string;
  label: string;
  defaultExpanded: boolean;
  children: ReactNode;
}

/**
 * The expanded content is never clipped. It used to carry a max-height
 * measured once on expand, so a flyout opened later was cut. Collapsing
 * renders the button instead, so there was no animation to keep.
 */
export default function CollapsiblePanel({ id, label, defaultExpanded, children }: Props) {
  const locale = useLocale();
  const [isExpanded, toggle] = useCollapsible(id, defaultExpanded);
  const name = tf(isExpanded ? 'panel.collapse' : 'panel.expand', locale, { name: label });
  if (!isExpanded) {
    return (
      <button type="button" className="wb-pill wb-pill--over" onClick={toggle} aria-expanded={false} aria-label={name}>
        {label}<span aria-hidden="true">{'\u25B8'}</span>
      </button>
    );
  }
  return (
    <div className="globe-fold">
      <button type="button" className="globe-fold-close" onClick={toggle} aria-expanded={true} aria-label={name} title={name}>
        <span aria-hidden="true">{'\u25BE'}</span>
      </button>
      {children}
    </div>
  );
}
