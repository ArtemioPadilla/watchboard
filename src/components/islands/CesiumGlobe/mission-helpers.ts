import { Cartesian3, Cartographic, JulianDate } from 'cesium';
import type { MissionPhase } from '../../../lib/schemas';
import { t, tf, type Locale } from '../../../i18n/translations';
import { formatDate } from '../../../lib/timeline-bar-utils';

// ── Types ──

export interface TelemetryState {
  /** null where the flight has no data (mission-frame.ts missionStage). */
  altitudeKm: number | null;
  velocityKmS: number | null;
  distToMoonKm: number | null;
  metSeconds: number;
  currentPhase: MissionPhase | null;
  phaseProgress: number;
  overallProgress: number;
}

export const EMPTY_TELEMETRY: TelemetryState = {
  altitudeKm: null,
  velocityKmS: null,
  distToMoonKm: null,
  metSeconds: 0,
  currentPhase: null,
  phaseProgress: 0,
  overallProgress: 0,
};

// ── Telemetry computation ──

/** `position` and `moon` in the globe's axes, metres; null where nothing is known. */
export function computeTelemetry(
  position: Cartesian3 | null,
  velocityKmS: number | null,
  moon: Cartesian3,
  launchJd: JulianDate,
  currentJd: JulianDate,
  splashdownJd: JulianDate,
  phases: MissionPhase[],
): TelemetryState {
  const altitudeKm = position && Math.max(0, Cartographic.fromCartesian(position).height / 1000);
  const distToMoonKm = position && Cartesian3.distance(position, moon) / 1000;

  const metSeconds = JulianDate.secondsDifference(currentJd, launchJd);

  const totalDuration = JulianDate.secondsDifference(splashdownJd, launchJd);
  const overallProgress = Math.max(0, Math.min(1, metSeconds / totalDuration));

  let currentPhase: MissionPhase | null = null;
  let phaseProgress = 0;
  for (const phase of phases) {
    const phaseStart = JulianDate.fromIso8601(phase.start);
    const phaseEnd = JulianDate.fromIso8601(phase.end);
    if (
      JulianDate.greaterThanOrEquals(currentJd, phaseStart) &&
      JulianDate.lessThan(currentJd, phaseEnd)
    ) {
      currentPhase = phase;
      const phaseDuration = JulianDate.secondsDifference(phaseEnd, phaseStart);
      const phaseElapsed = JulianDate.secondsDifference(currentJd, phaseStart);
      phaseProgress = Math.max(0, Math.min(1, phaseElapsed / phaseDuration));
      break;
    }
  }

  // After splashdown the mission is over, not about to start: the panel said
  // "Pre-Launch, 0 m, 0 m/s" next to a "MISSION COMPLETE" KPI (audit F0).
  if (phases.length > 0 && JulianDate.greaterThanOrEquals(currentJd, splashdownJd)) {
    return {
      altitudeKm,
      velocityKmS,
      distToMoonKm,
      metSeconds: totalDuration,
      currentPhase: currentPhase ?? phases[phases.length - 1],
      phaseProgress: 1,
      overallProgress: 1,
    };
  }

  return { altitudeKm, velocityKmS, distToMoonKm, metSeconds, currentPhase, phaseProgress, overallProgress };
}

// ── Formatters ──

export function formatMET(totalSeconds: number): string {
  const neg = totalSeconds < 0;
  const abs = Math.abs(Math.floor(totalSeconds));
  const days = Math.floor(abs / 86400);
  const hours = Math.floor((abs % 86400) / 3600);
  const minutes = Math.floor((abs % 3600) / 60);
  const seconds = abs % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const str = `${pad(days)}:${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  return neg ? `-${str}` : str;
}

export function formatDistance(km: number | null, noData: string): string {
  if (km === null) return noData;
  if (km < 1) return `${Math.round(km * 1000)} m`;
  if (km < 100) return `${km.toFixed(1)} km`;
  return `${Math.round(km).toLocaleString('en-US')} km`;
}

export function formatVelocity(kmS: number | null, noData: string): string {
  if (kmS === null) return noData;
  if (kmS < 1) return `${Math.round(kmS * 1000)} m/s`;
  return `${kmS.toFixed(2)} km/s`;
}

/** Where the mission is, in words: its phase, or the day it ended. */
export function phaseText(now: TelemetryState, locale: Locale): string {
  if (!now.currentPhase) return t('globe.preLaunch', locale);
  return now.overallProgress >= 1 ? tf('globe.missionOver', locale, { date: formatDate(now.currentPhase.end.slice(0, 10), locale) }) : now.currentPhase.label;
}
