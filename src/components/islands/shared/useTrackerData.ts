import { useEffect, useState } from 'react';
import { fetchTrackerData } from '../../../lib/tracker-data-client';
import type { TrackerDataPayload } from '../../../lib/tracker-data-payload';

export interface TrackerDataState {
  data: TrackerDataPayload | null;
  error: Error | null;
}

/** The dashboard payload at `url`, shared by every island of the page. */
export function useTrackerData(url: string): TrackerDataState {
  const [state, setState] = useState<TrackerDataState>({ data: null, error: null });

  useEffect(() => {
    let cancelled = false;
    setState({ data: null, error: null });
    fetchTrackerData(url).then(
      (data) => { if (!cancelled) setState({ data, error: null }); },
      (err: unknown) => {
        const error = err instanceof Error ? err : new Error(String(err));
        console.error('[tracker data]', error);
        if (!cancelled) setState({ data: null, error });
      },
    );
    return () => { cancelled = true; };
  }, [url]);

  return state;
}
