/** The days of a mission's flight, once it is over; null while it flies or before. */
import type { MissionTrajectory } from './schemas';
import type { TimeWindow } from './time-window';

export function flightWindow(m: Pick<MissionTrajectory, 'launchTime' | 'splashdownTime'>, today: string): TimeWindow | null {
  const [start, end] = [m.launchTime, m.splashdownTime].map((x) => (x ?? '').slice(0, 10));
  return start && end && end < today ? { start, end } : null;
}
