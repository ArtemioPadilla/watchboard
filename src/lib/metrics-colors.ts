/** Colours that are data on /metrics/: one per section of a tracker's files, one per channel. */
export const INVENTORY_COLORS: Record<string, string> = {
  kpis: '#3498db',
  timeline: '#a86cc1',
  mapPoints: '#2ecc71',
  mapLines: '#1abc9c',
  claims: '#f39c12',
  political: '#e74c3c',
  casualties: '#e67e22',
  events: '#9b59b6',
};

export const CHANNEL_COLORS = { bluesky: '#338ced', telegram: '#e76624' } as const;
