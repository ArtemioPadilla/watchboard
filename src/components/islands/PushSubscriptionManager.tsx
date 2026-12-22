import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  isPushSupported,
  subscribeToPush,
  unsubscribeFromPush,
  updatePreferences,
  getCurrentSubscription,
  getLocalPrefs,
} from '../../lib/push-client';
import IslandErrorBoundary from './shared/IslandErrorBoundary';
import { IslandErrorFallback } from './shared/IslandErrorFallback';
import { useFocusTrap } from './Onboarding/useFocusTrap';
import { ALERTS_TEXT } from '../../lib/alerts-text';
import { OPEN_ALERTS_EVENT, takePendingAlerts } from '../../lib/open-alerts';
import { EDITION_ALERT, editionCategoriesOf, editionCategory } from '../../lib/edition-alerts';
import { loadFollows } from '../../lib/follows';
import { scrollWithin } from '../../lib/scroll-within';
import type { Locale } from '../../i18n/translations';

interface TrackerInfo {
  slug: string;
  shortName: string;
  nameEs?: string;
  icon?: string;
  domain?: string;
}

type ListState = 'idle' | 'loading' | 'ready' | 'failed';
type SubscriptionState = 'loading' | 'unsupported' | 'denied' | 'unsubscribed' | 'subscribed';

/**
 * The list of topics is fetched when the panel opens. It used to travel in
 * every page of the site as this island's prop: 24 KB in each of 21,000 pages,
 * for a panel most readers never open.
 */
export default function PushSubscriptionManager({ locale = 'en' }: { locale?: Locale }) {
  return (
    <IslandErrorBoundary fallback={<IslandErrorFallback feature="push notification settings" />}>
      <PushSubscriptionManagerInner locale={locale} />
    </IslandErrorBoundary>
  );
}

function PushSubscriptionManagerInner({ locale }: { locale: Locale }) {
  const w = ALERTS_TEXT[locale] ?? ALERTS_TEXT.en;
  const [trackers, setTrackers] = useState<TrackerInfo[]>([]);
  const [list, setList] = useState<ListState>('idle');
  const [state, setState] = useState<SubscriptionState>('loading');
  const [selectedTrackers, setSelectedTrackers] = useState<Set<string>>(new Set());
  const [categories, setCategories] = useState<Set<string>>(new Set(['breaking', 'daily']));
  const [isOpen, setIsOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The topic (or the edition) the panel was opened for: kept when the saved choice arrives after it. */
  const askedFor = useRef<string | undefined>(undefined);

  // Group trackers by domain
  const grouped = useMemo(() => {
    const groups: Record<string, TrackerInfo[]> = {};
    for (const t of trackers) {
      const domain = t.domain || 'other';
      if (!groups[domain]) groups[domain] = [];
      groups[domain].push(t);
    }
    return groups;
  }, [trackers]);

  // Check current subscription status on mount
  useEffect(() => {
    if (!isPushSupported()) {
      setState('unsupported');
      return;
    }

    if (Notification.permission === 'denied') {
      setState('denied');
      return;
    }

    getCurrentSubscription().then(sub => {
      if (sub) {
        setState('subscribed');
        const prefs = getLocalPrefs();
        if (prefs) {
          const asked = askedFor.current;
          setSelectedTrackers(new Set(asked && asked !== EDITION_ALERT ? [...prefs.trackers, asked] : prefs.trackers));
          setCategories(new Set(asked === EDITION_ALERT && !editionCategoriesOf(prefs.categories).length ? [...prefs.categories, editionCategory(locale)] : prefs.categories));
        }
      } else {
        setState('unsubscribed');
      }
    }).catch(() => setState('unsubscribed'));
  }, []);

  const loadList = useCallback(async () => {
    setList('loading');
    try {
      const base = import.meta.env.BASE_URL || '/';
      const res = await fetch(`${base.endsWith('/') ? base : `${base}/`}api/push-trackers.json`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setTrackers(await res.json() as TrackerInfo[]);
      setList('ready');
    } catch {
      setList('failed');
    }
  }, []);

  /** From the bell, from a topic's "alert me if something urgent happens" or from the end of the edition. */
  const open = useCallback((topic?: string) => {
    setIsOpen(true);
    setError(null);
    askedFor.current = topic;
    if (topic === EDITION_ALERT) setCategories((prev) => (editionCategoriesOf([...prev]).length ? prev : new Set(prev).add(editionCategory(locale))));
    else if (topic) setSelectedTrackers((prev) => new Set(prev).add(topic));
    // 'loading' may last: it waits for the service worker, and a slow one must
    // not leave the press without an answer.
    if (state !== 'subscribed') {
      if (topic) setCategories(new Set(topic === EDITION_ALERT ? ['breaking', editionCategory(locale)] : ['breaking']));
      // Who follows topics most likely wants alerts of those; nothing is sent until they press the button.
      else setSelectedTrackers((prev) => (prev.size ? prev : new Set(loadFollows())));
    }
    if (state !== 'denied' && (list === 'idle' || list === 'failed')) void loadList();
  }, [state, list, loadList, locale]);

  // The topic it was opened for, in sight among a hundred others.
  useEffect(() => {
    if (!isOpen || list !== 'ready' || !askedFor.current || askedFor.current === EDITION_ALERT) return;
    const chip = document.querySelector<HTMLElement>(`.push-tracker-chip[data-slug="${CSS.escape(askedFor.current)}"]`);
    if (chip) scrollWithin(chip, { behavior: 'instant' });
  }, [isOpen, list]);

  // Another part of the page may ask for the panel, even before this island was ready.
  useEffect(() => {
    if (state === 'unsupported') return;
    const asked = () => { const topic = takePendingAlerts(); if (topic) open(topic); };
    asked();
    window.addEventListener(OPEN_ALERTS_EVENT, asked);
    return () => window.removeEventListener(OPEN_ALERTS_EVENT, asked);
  }, [state, open]);

  const toggleTracker = useCallback((slug: string) => {
    setSelectedTrackers(prev => {
      const next = new Set(prev);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });
  }, []);

  const toggleCategory = useCallback((cat: string) => {
    setCategories(prev => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  }, []);

  /** Asked for in the page's language; whoever has it in the other one turns that off. */
  const toggleEdition = useCallback(() => {
    setCategories((prev) => {
      const had = editionCategoriesOf([...prev]);
      return new Set(had.length ? [...prev].filter((c) => !had.includes(c)) : [...prev, editionCategory(locale)]);
    });
  }, [locale]);

  const selectAll = useCallback(() => {
    setSelectedTrackers(new Set(trackers.map(t => t.slug)));
  }, [trackers]);

  const selectNone = useCallback(() => {
    setSelectedTrackers(new Set());
  }, []);

  const handleSubscribe = useCallback(async () => {
    if (selectedTrackers.size === 0 && editionCategoriesOf([...categories]).length === 0) {
      setError(w.pickOne);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await subscribeToPush([...selectedTrackers], [...categories]);
      setState('subscribed');
      setIsOpen(false);
    } catch (e: any) {
      if (e.message?.includes('denied')) setState('denied');
      else setError(w.error);
    } finally {
      setSaving(false);
    }
  }, [selectedTrackers, categories, w]);

  const handleUpdate = useCallback(async () => {
    if (selectedTrackers.size === 0 && editionCategoriesOf([...categories]).length === 0) {
      setError(w.pickOne);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await updatePreferences([...selectedTrackers], [...categories]);
      setIsOpen(false);
    } catch {
      setError(w.error);
    } finally {
      setSaving(false);
    }
  }, [selectedTrackers, categories, w]);

  const handleUnsubscribe = useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      await unsubscribeFromPush();
      setState('unsubscribed');
      setSelectedTrackers(new Set());
      setIsOpen(false);
    } catch {
      setError(w.error);
    } finally {
      setSaving(false);
    }
  }, [w]);

  // Don't render anything if push isn't supported
  if (state === 'unsupported') return null;

  const chosen = selectedTrackers.size;
  const edition = editionCategoriesOf([...categories]).length > 0;
  return (
    <>
      <button
        type="button"
        onClick={() => open()}
        className="push-bell-btn"
        title={state === 'subscribed' ? w.bellOn : w.bell}
        aria-label={state === 'subscribed' ? w.bellOn : w.bell}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {state === 'subscribed' && <span className="push-bell-dot" />}
      </button>

      {isOpen && createPortal(
        <Panel title={w.title} close={w.close} onClose={() => setIsOpen(false)}>
          {state === 'denied' ? <p className="push-denied-msg">{w.blocked}</p> : (
            <>
              <button type="button" aria-pressed={edition} className={`push-edition ${edition ? 'active' : ''}`} onClick={toggleEdition}>
                <span className="push-edition-mark" aria-hidden="true">{edition ? '✓' : ''}</span>
                <span className="push-edition-name">{w.edition}</span>{' '}
                <span className="push-edition-note">{w.editionNote}</span>
              </button>

              <div className="push-categories" role="group" aria-labelledby="push-about">
                <span className="push-label" id="push-about">{w.about}</span>
                <div className="push-cat-toggles">
                  {(['breaking', 'daily'] as const).map((cat) => (
                    <button key={cat} type="button" aria-pressed={categories.has(cat)} className={`push-cat-btn ${categories.has(cat) ? 'active' : ''}`} onClick={() => toggleCategory(cat)}>{w[cat]}</button>
                  ))}
                </div>
              </div>

              <div className="push-tracker-picker">
                <div className="push-picker-header">
                  <span className="push-label">{w.topics} ({chosen}{list === 'ready' ? `/${trackers.length}` : ''})</span>
                  <div className="push-select-btns">
                    <button type="button" onClick={selectAll} className="push-link-btn">{w.all}</button>
                    <button type="button" onClick={selectNone} className="push-link-btn">{w.none}</button>
                  </div>
                </div>

                <div className="push-tracker-groups" aria-busy={list === 'loading'}>
                  {list === 'loading' && <p className="push-denied-msg">{w.loading}</p>}
                  {list === 'failed' && (
                    <p className="push-denied-msg">{w.failed}{' '}<button type="button" className="push-link-btn" onClick={() => void loadList()}>{w.retry}</button></p>
                  )}
                  {Object.entries(grouped).map(([domain, items]) => (
                    <div key={domain} className="push-group">
                      <div className="push-group-label">{w.domains[domain] ?? domain}</div>
                      <div className="push-group-items">
                        {items.map((t) => (
                          <button key={t.slug} type="button" data-slug={t.slug} aria-pressed={selectedTrackers.has(t.slug)} className={`push-tracker-chip ${selectedTrackers.has(t.slug) ? 'selected' : ''}`} onClick={() => toggleTracker(t.slug)}>
                            {t.icon && <span className="push-tracker-icon" aria-hidden="true">{t.icon}</span>}
                            {(locale === 'es' && t.nameEs) || t.shortName}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {error && <p className="push-error" role="alert">{error}</p>}

              <div className="push-modal-actions">
                {state === 'subscribed' ? (
                  <>
                    <button type="button" className="push-action-btn primary" onClick={handleUpdate} disabled={saving}>{saving ? w.saving : w.save}</button>
                    <button type="button" className="push-action-btn danger" onClick={handleUnsubscribe} disabled={saving}>{w.stop}</button>
                  </>
                ) : (
                  <button type="button" className="push-action-btn primary" onClick={handleSubscribe} disabled={saving || (chosen === 0 && !edition)}>{saving ? w.enabling : w.enable}</button>
                )}
              </div>
            </>
          )}
        </Panel>,
        document.body,
      )}
    </>
  );
}

/** The dialog: the page behind is inert, Esc and a press outside close it, focus goes back to the opener. */
function Panel({ title, close, onClose, children }: { title: string; close: string; onClose: () => void; children: React.ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useFocusTrap(root);
  useEffect(() => { heading.current?.focus(); }, []);
  return (
    <div ref={root} className="push-overlay" onClick={onClose} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <div className="push-modal" role="dialog" aria-modal="true" aria-labelledby="push-title" onClick={(e) => e.stopPropagation()}>
        <div className="push-modal-header">
          <h3 id="push-title" ref={heading} tabIndex={-1}>{title}</h3>
          <button type="button" onClick={onClose} className="push-close-btn" aria-label={close}>&times;</button>
        </div>
        <div className="push-modal-body">{children}</div>
      </div>
    </div>
  );
}
