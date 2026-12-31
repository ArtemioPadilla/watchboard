import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  isPushSupported,
  needsHomeScreen,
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
import { isName, loadFollows } from '../../lib/follows';
import { namesNow } from '../../lib/follow-client';
import { alertGroups, alertName, type AlertTopic } from '../../lib/alert-groups';
import type { Locale } from '../../i18n/locales';


type ListState = 'idle' | 'loading' | 'ready' | 'failed';
type SubscriptionState = 'loading' | 'unsupported' | 'install' | 'denied' | 'unsubscribed' | 'subscribed';

/**
 * The panel the bell opens (static/AlertsBell.astro). It draws nothing until
 * somebody asks for it, and its own code comes with the first press.
 *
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
  const [trackers, setTrackers] = useState<AlertTopic[]>([]);
  /** What the reader follows by its name, with or without alerts. */
  const [names, setNames] = useState<AlertTopic[]>([]);
  const asked = useRef(new Set<string>());
  const [list, setList] = useState<ListState>('idle');
  const [state, setState] = useState<SubscriptionState>('loading');
  const [selectedTrackers, setSelectedTrackers] = useState<Set<string>>(new Set());
  const [categories, setCategories] = useState<Set<string>>(new Set(['breaking', 'daily']));
  const [isOpen, setIsOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The topic (or the edition) the panel was opened for: kept when the saved choice arrives after it. */
  const askedFor = useRef<string | undefined>(undefined);

  const [query, setQuery] = useState('');
  // As chosen when the panel opened or its list arrived, not on every press: a chip does not move away from the finger.
  const first = useMemo(() => {
    const page = document.querySelector<HTMLElement>('[data-tracker-slug]')?.dataset.trackerSlug;
    return [...(askedFor.current ? [askedFor.current] : []), ...(page ? [page] : []), ...selectedTrackers, ...loadFollows()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, list, state]);
  const grouped = useMemo(() => alertGroups(trackers, first, query), [trackers, first, query]);

  // Check current subscription status on mount
  useEffect(() => {
    if (!isPushSupported()) {
      setState(needsHomeScreen() ? 'install' : 'unsupported');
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
      setTrackers(await res.json() as AlertTopic[]);
      setList('ready');
    } catch {
      setList('failed');
    }
  }, []);

  /** From the bell, from a topic's "alert me if something urgent happens" or from the end of the edition. */
  const open = useCallback((topic?: string) => {
    setIsOpen(true);
    setQuery('');
    setError(null);
    askedFor.current = topic;
    if (topic === EDITION_ALERT) setCategories((prev) => (editionCategoriesOf([...prev]).length ? prev : new Set(prev).add(editionCategory(locale))));
    else if (topic) setSelectedTrackers((prev) => new Set(prev).add(topic));
    // 'loading' may last: it waits for the service worker, and a slow one must
    // not leave the press without an answer.
    if (state !== 'subscribed') {
      if (topic) setCategories(new Set(topic === EDITION_ALERT ? ['breaking', editionCategory(locale)] : ['breaking']));
      // Who follows topics most likely wants alerts of those too; nothing is sent until they press the button.
      if (topic !== EDITION_ALERT) setSelectedTrackers((prev) => (prev.size > (topic ? 1 : 0) ? prev : new Set([...prev, ...loadFollows()])));
    }
    if (state !== 'denied' && !needsHomeScreen() && (list === 'idle' || list === 'failed')) void loadList();
  }, [state, list, loadList, locale]);

  // The bell or another part of the page asks for the panel, even before this code had arrived.
  useEffect(() => {
    if (state === 'unsupported') return;
    const asked = () => { const topic = takePendingAlerts(); if (topic !== undefined) open(topic || undefined); };
    asked();
    window.addEventListener(OPEN_ALERTS_EVENT, asked);
    return () => window.removeEventListener(OPEN_ALERTS_EVENT, asked);
  }, [state, open]);

  // Names are no list to choose from: the panel shows the ones this reader has.
  useEffect(() => {
    if (!isOpen) return;
    const own = [...new Set([...selectedTrackers, ...loadFollows()])].filter(isName);
    if (own.every((q) => asked.current.has(q))) return;
    own.forEach((q) => asked.current.add(q));
    const base = import.meta.env.BASE_URL || '/';
    void namesNow(base.endsWith('/') ? base : `${base}/`, own).then((all) => setNames(all.map((n) => ({ slug: n.slug, shortName: n.name, nameEs: n.nameEs }))));
  }, [isOpen, selectedTrackers]);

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
    setSelectedTrackers((prev) => new Set([...[...prev].filter(isName), ...trackers.map(t => t.slug)]));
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
  if (!isOpen) return null;
  return createPortal(
    <Panel title={w.title} close={w.close} onClose={() => setIsOpen(false)}>
      {state === 'denied' || state === 'install' ? <p className="push-denied-msg">{state === 'install' ? w.install : w.blocked}</p> : (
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
                <button key={cat} type="button" aria-pressed={categories.has(cat)} className="wb-pill push-cat-btn" onClick={() => toggleCategory(cat)}>{w[cat]}</button>
              ))}
            </div>
          </div>

          <div className="push-tracker-picker">
            <div className="push-picker-header">
              <span className="push-label">{w.topics} ({[...selectedTrackers].filter((s) => !isName(s)).length}{list === 'ready' ? `/${trackers.length}` : ''})</span>
              <div className="push-select-btns">
                <button type="button" onClick={selectAll} className="wb-pill wb-pill--text">{w.all}</button>
                <button type="button" onClick={selectNone} className="wb-pill wb-pill--text">{w.none}</button>
              </div>
            </div>

            {list === 'ready' && <input type="search" className="push-filter" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={w.filter} aria-label={w.filter} autoComplete="off" />}
            <div className="push-tracker-groups" aria-busy={list === 'loading'}>
              {list === 'loading' && <p className="push-denied-msg">{w.loading}</p>}
              {list === 'failed' && (
                <p className="push-denied-msg">{w.failed}{' '}<button type="button" className="wb-pill wb-pill--text" onClick={() => void loadList()}>{w.retry}</button></p>
              )}
              {names.length > 0 && (
                <div className="push-group" data-testid="push-names">
                  <h4 className="push-group-label">{w.names}</h4>
                  <div className="push-group-items">
                    {names.map((n) => (
                      <button key={n.slug} type="button" data-slug={n.slug} aria-pressed={selectedTrackers.has(n.slug)} className="wb-pill push-tracker-chip" onClick={() => toggleTracker(n.slug)}>{alertName(n, locale)}</button>
                    ))}
                  </div>
                </div>
              )}
              {list === 'ready' && query.trim() && grouped.length === 0 && <p className="push-denied-msg" role="status">{w.nothing}</p>}
              {grouped.map(({ id, items }) => (
                <div key={id} className="push-group" data-group={id}>
                  <h4 className="push-group-label">{id === 'yours' ? w.yours : id === 'found' ? w.found : w.domains[id] ?? id}</h4>
                  <div className="push-group-items">
                    {items.map((t) => (
                      <button key={t.slug} type="button" data-slug={t.slug} aria-pressed={selectedTrackers.has(t.slug)} className="wb-pill push-tracker-chip" onClick={() => toggleTracker(t.slug)}>
                        {t.icon && <span className="push-tracker-icon" aria-hidden="true">{t.icon}</span>}
                        {alertName(t, locale)}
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
                <button type="button" className="wb-pill wb-pill--main" onClick={handleUpdate} disabled={saving}>{saving ? w.saving : w.save}</button>
                <button type="button" className="wb-pill push-stop" onClick={handleUnsubscribe} disabled={saving}>{w.stop}</button>
              </>
            ) : (
              <button type="button" className="wb-pill wb-pill--main" onClick={handleSubscribe} disabled={saving || (chosen === 0 && !edition)}>{saving ? w.enabling : w.enable}</button>
            )}
          </div>
        </>
      )}
    </Panel>,
    document.body,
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
          <button type="button" onClick={onClose} className="wb-pill wb-pill--icon push-close-btn" aria-label={close}>&times;</button>
        </div>
        <div className="push-modal-body">{children}</div>
      </div>
    </div>
  );
}
