/**
 * ReplayBar — the controls of "How it unfolded" (useStoryReplay), at the top
 * of the selection card, which shows each step's item as the replay selects
 * it: which step of how many, its day and title (the event's, when the item
 * is one), previous / play-pause / next, and the end. The step's title is
 * announced to screen readers; focus goes to the bar when the replay starts.
 */
import { useEffect, useRef } from 'react';
import type { ReplayStep } from '../../../lib/story-replay';
import { formatShortDate, t, tf } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';
import './replay-bar.css';

interface Props {
  step: ReplayStep;
  index: number;
  total: number;
  playing: boolean;
  onPrev: () => void;
  onNext: () => void;
  onToggle: () => void;
  onClose: () => void;
  /** The step titles are English on a localized page. */
  titleLang?: string;
  /**
   * The selected item's own label, which the card shows under the bar: a
   * step title equal to it is only announced, not shown twice.
   */
  itemLabel?: string;
}

export default function ReplayBar({ step, index, total, playing, onPrev, onNext, onToggle, onClose, titleLang, itemLabel }: Props) {
  const locale = useLocale();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  // Esc ends the replay (the selection's own Esc then finds nothing to clear).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="replay-bar"
      role="region"
      aria-label={t('replay.start', locale)}
      data-testid="replay-bar"
    >
      <div className="replay-bar-head">
        <span className="replay-bar-name">{t('replay.start', locale)}</span>
        <span className="replay-bar-count" data-testid="replay-count">{tf('replay.step', locale, { i: index + 1, n: total })}</span>
        <time className="replay-bar-day" dateTime={step.day}>{formatShortDate(step.day, locale)}</time>
      </div>
      <p
        className={`replay-bar-title${itemLabel === step.title ? ' replay-bar-title--sr' : ''}`}
        aria-live="polite"
        lang={titleLang}
        data-testid="replay-title"
      >
        {step.title}
      </p>
      <div className="replay-bar-actions">
        <button type="button" className="wb-pill wb-pill--icon" onClick={onPrev} disabled={index === 0} aria-label={t('replay.prev', locale)} title={t('replay.prev', locale)}>&#9664;</button>
        <button type="button" className="wb-pill wb-pill--icon" onClick={onToggle} aria-label={playing ? t('timeline.pause', locale) : t('timeline.play', locale)} title={playing ? t('timeline.pause', locale) : t('timeline.play', locale)} data-testid="replay-toggle">
          {playing ? '❚❚' : '▶'}
        </button>
        <button type="button" className="wb-pill wb-pill--icon" onClick={onNext} disabled={index >= total - 1} aria-label={t('replay.next', locale)} title={t('replay.next', locale)} data-testid="replay-next">&#9654;&#9654;</button>
        <button type="button" className="replay-bar-close wb-pill" onClick={onClose} data-testid="replay-close">{t('replay.close', locale)}</button>
      </div>
    </div>
  );
}
