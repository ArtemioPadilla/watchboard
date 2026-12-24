/**
 * The parameters of a shared view (view-state.ts), on their own: the home page
 * only asks whether an address has any, and reading view-state.ts for that
 * brought the whole validator (26 KB) before the first picture.
 */
export const VIEW_STATE_KEYS = [
  'lat', 'lon', 'alt', 'zoom', 'heading', 'pitch', 'layers', 'event', 'from', 'date', 'tracker', 'sel', 'hide',
] as const;
