/**
 * Onboarding state management via localStorage.
 * Whether the reader took the tour of the map.
 */

// ─── Tour persistence (added by onboarding redesign) ───

export const TOUR_KEY_DESKTOP = 'watchboard-tour-desktop-v1';
export const TOUR_KEY_MOBILE = 'watchboard-tour-mobile-v1';

export type TourSurface = 'desktop' | 'mobile';

export interface TourState {
  completed: boolean;
  completedAt?: string;
  lastStepIndex?: number;
  replayCount: number;
}

const DEFAULT_TOUR_STATE: TourState = {
  completed: false,
  replayCount: 0,
};

const LEGACY_KEYS = ['watchboard-welcomed', 'watchboard-welcome-dismissed'];
let migrationRun = false;

function tourKey(surface: TourSurface): string {
  return surface === 'desktop' ? TOUR_KEY_DESKTOP : TOUR_KEY_MOBILE;
}

function runLegacyMigrationOnce(): void {
  if (migrationRun) return;
  migrationRun = true;
  try {
    const hadLegacy = LEGACY_KEYS.some((k) => localStorage.getItem(k) != null);
    if (!hadLegacy) return;
    for (const surface of ['desktop', 'mobile'] as TourSurface[]) {
      if (localStorage.getItem(tourKey(surface)) == null) {
        // completedAt intentionally omitted — these users never saw the new
        // tour, so showing a "Last completed:" date in the help panel would lie.
        const state: TourState = { completed: true, replayCount: 0 };
        localStorage.setItem(tourKey(surface), JSON.stringify(state));
      }
    }
    for (const k of LEGACY_KEYS) localStorage.removeItem(k);
  } catch {
    // localStorage unavailable; tour will simply re-prompt
  }
}

export function getTourState(surface: TourSurface): TourState {
  runLegacyMigrationOnce();
  try {
    const raw = localStorage.getItem(tourKey(surface));
    if (!raw) return { ...DEFAULT_TOUR_STATE };
    const parsed = JSON.parse(raw) as Partial<TourState>;
    return {
      completed: !!parsed.completed,
      completedAt: parsed.completedAt,
      lastStepIndex: parsed.lastStepIndex,
      replayCount: typeof parsed.replayCount === 'number' ? parsed.replayCount : 0,
    };
  } catch {
    return { ...DEFAULT_TOUR_STATE };
  }
}

export function isTourCompleted(surface: TourSurface): boolean {
  return getTourState(surface).completed;
}

export function markTourComplete(surface: TourSurface): void {
  try {
    const prev = getTourState(surface);
    const next: TourState = {
      completed: true,
      completedAt: new Date().toISOString(),
      replayCount: prev.replayCount,
    };
    localStorage.setItem(tourKey(surface), JSON.stringify(next));
  } catch {}
}

export function resetTour(surface: TourSurface): void {
  try {
    const prev = getTourState(surface);
    const next: TourState = {
      completed: false,
      replayCount: prev.replayCount + (prev.completed ? 1 : 0),
    };
    localStorage.setItem(tourKey(surface), JSON.stringify(next));
  } catch {}
}

// Test-only: reset module-level migration latch so tests can re-trigger migration.
export function __resetMigrationForTests(): void {
  migrationRun = false;
}
