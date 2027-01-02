/**
 * Which days the network shows, and the film: the window of the URL, the
 * months of activity it needs, playing it from the first day on file, and the
 * days and news of the name in view.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ExplorerEvent, ExplorerIndex } from '../../../lib/ontology/explorer';
import { ACTIVITY_START, monthsFor, monthsUntil, SPAN_DAYS, type ActivityDays, type Span } from '../../../lib/ontology/activity';
import type { ExplorerState } from '../../../lib/ontology/explorer-view';
import { refOf } from '../../../lib/ontology/network';
import { addDays, daysBetween } from '../../../lib/time-window';
import { useMotionPreference } from '../shared/useMotionPreference';
import { getActivity, getRows, type RowsFile } from './graph-data';

/** Days a second while it plays, and what a page that keeps still does instead: a week at a time. */
const TICK_MS = 125;
const STILL_TICK_MS = 1200;
const DAY = 864e5;
const dayNumber = (d: string): number => Date.parse(`${d}T00:00:00Z`) / DAY;

interface Got { days: ActivityDays; heads: ReadonlyMap<string, ExplorerEvent>; months: readonly string[] }

/** The months asked for so far; what is on the screen stays while more arrives. */
function useActivity(base: string, months: string[], attempt: number) {
  const [got, setGot] = useState<Got | null>(null);
  const [failed, setFailed] = useState(false);
  const key = months.join(' ');
  useEffect(() => {
    if (!key) return;
    let live = true;
    setFailed(false);
    getActivity(key.split(' '), base).then((a) => live && setGot(a)).catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [key, base, attempt]);
  return { got, failed };
}

export interface Days {
  /** False for all time, and until the index says what day it is. */
  timed: boolean;
  span: Span;
  day: string;
  last: string;
  long: number;
  got: Got | null;
  failed: boolean;
  playing: boolean;
  play: () => void;
  setDay: (d: string) => void;
  setSpan: (s: Span) => void;
  /** Bars under the drawing: the news of each day, of everybody or of the name in view. */
  daily: readonly number[];
  /** Every news item of the name in view, by number, and the ones of these days. */
  rows: RowsFile | null;
  numbers: number[] | null;
  /** First and last day shown, as days since 1970. */
  range: [number, number] | null;
}

export function useDays(state: ExplorerState, names: ExplorerIndex | null, focus: string | undefined, update: (p: Partial<ExplorerState>) => void, base: string, attempt: number): Days {
  const { span } = state;
  const last = names?.asOf ?? '';
  const timed = span !== 'all' && !!last && state.node?.k !== 'h';
  const long = span === 'all' ? 7 : SPAN_DAYS[span];
  const bounded = useCallback((d: string) => { const first = addDays(ACTIVITY_START, long - 1); return d > last ? last : d < first ? first : d; }, [last, long]);
  const [moved, setMoved] = useState<string>();
  const [playing, setPlaying] = useState(false);
  const { still } = useMotionPreference();
  const day = timed ? bounded(moved ?? state.date ?? last) : last;
  // Playing needs every month; a day needs its own and those it is compared with.
  const wanted = useMemo(() => (!timed ? [] : playing ? monthsUntil(last) : monthsFor(day, span as '7d' | '30d')), [timed, playing, last, day, span]);
  const { got, failed } = useActivity(base, wanted, attempt);
  const ready = !!got && wanted.every((m) => got.months.includes(m));

  // The link follows once the reader has stopped: a film would write it eight times a second.
  useEffect(() => {
    if (moved === undefined || playing) return;
    const id = setTimeout(() => { update({ date: moved === last ? undefined : moved }); setMoved(undefined); }, 350);
    return () => clearTimeout(id);
  }, [moved, playing, last, update]);
  useEffect(() => {
    if (!playing || !ready) return;
    const id = setTimeout(() => {
      const next = bounded(addDays(day, still ? 7 : 1));
      setMoved(next);
      if (next >= last) setPlaying(false);
    }, still ? STILL_TICK_MS : TICK_MS);
    return () => clearTimeout(id);
  }, [playing, ready, day, still, last, bounded]);

  const [own, setOwn] = useState<{ ref: string; file: RowsFile }>();
  const wantsRows = timed && focus && focus[0] !== 'h' ? focus : '';
  useEffect(() => {
    if (!wantsRows) return;
    let live = true;
    getRows(refOf(wantsRows), base).then((file) => live && setOwn({ ref: wantsRows, file })).catch(() => undefined);
    return () => { live = false; };
  }, [wantsRows, base, attempt]);
  const rows = own && own.ref === wantsRows ? own.file : null;
  const daily = useMemo(() => {
    if (!rows) return names?.daily ?? [];
    const out = new Array<number>(daysBetween(ACTIVITY_START, last) + 1).fill(0);
    const first = dayNumber(ACTIVITY_START);
    for (const [, d] of rows.rows) if (d !== null && d - first in out) out[d - first]++;
    return out;
  }, [rows, names, last]);
  const range = useMemo((): [number, number] | null => (timed ? [dayNumber(day) - long + 1, dayNumber(day)] : null), [timed, day, long]);
  const numbers = useMemo(() => (rows && range ? rows.rows.filter(([, d]) => d !== null && d >= range[0] && d <= range[1]).map(([n]) => n) : null), [rows, range]);

  return {
    timed, span, day, last, long, got, failed, playing, daily, rows, numbers, range,
    play: () => {
      if (!playing && day >= last) setMoved(bounded(ACTIVITY_START));
      setPlaying(!playing);
    },
    setDay: (d) => { setPlaying(false); setMoved(d); },
    setSpan: (s) => { setPlaying(false); setMoved(undefined); update({ span: s, ...(s === 'all' ? { date: undefined } : {}) }); },
  };
}
