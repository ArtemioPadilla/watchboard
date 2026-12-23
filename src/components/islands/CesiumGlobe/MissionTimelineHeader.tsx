import { useRef, useEffect, type MutableRefObject } from 'react';
import { t } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';
import type { TelemetryState } from './mission-helpers';
import type { MissionPhase } from '../../../lib/schemas';

// `MissionPhase` used to be declared again here, as
// `{ label, startTime, endTime }`, while the schema every caller builds from
// says `{ id, label, start, end }` — so the prop never type-checked (two of
// the type baseline's entries) even though nothing broke at runtime: this
// component reads only `label`. The canonical type is the one in schemas.ts.
interface Props {
  telemetryRef: MutableRefObject<TelemetryState>;
  vehicle: string;
  phases: MissionPhase[];
}

export default function MissionTimelineHeader({ telemetryRef, vehicle, phases }: Props) {
  const locale = useLocale();
  const progressRef = useRef<HTMLDivElement>(null);
  const phaseRef = useRef<HTMLSpanElement>(null);
  const altRef = useRef<HTMLElement>(null);
  const velRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let raf: number;
    const update = () => {
      const now = telemetryRef.current;
      if (progressRef.current) {
        progressRef.current.style.width = `${(now.overallProgress ?? 0) * 100}%`;
      }
      if (phaseRef.current) phaseRef.current.textContent = now.currentPhase?.label ?? t('globe.preLaunch', locale);
      if (altRef.current) altRef.current.textContent = formatDistanceKm(now.altitudeKm ?? 0);
      if (velRef.current) velRef.current.textContent = formatVelocityKmS(now.velocityKmS ?? 0);
      raf = requestAnimationFrame(update);
    };
    raf = requestAnimationFrame(update);
    return () => cancelAnimationFrame(raf);
  }, [telemetryRef, locale]);

  return (
    <div className="mission-bar">
      <div className="mission-bar-now">
        <b>{vehicle}</b>
        <span ref={phaseRef}>{t('globe.preLaunch', locale)}</span>
        <span>{t('globe.altitude', locale)} <b ref={altRef}>0 km</b></span>
        <span>{t('globe.velocity', locale)} <b ref={velRef}>0 m/s</b></span>
      </div>
      <div className="mission-bar-phases">
        {phases.map((phase, i) => (
          <span key={i}>{phase.label.length > 14 ? phase.label.slice(0, 12) + '\u2026' : phase.label}</span>
        ))}
      </div>
      <div className="mission-bar-track"><div ref={progressRef} /></div>
    </div>
  );
}

function formatDistanceKm(km: number): string {
  if (km >= 1000) return `${Math.round(km).toLocaleString()} km`;
  if (km >= 1) return `${km.toFixed(1)} km`;
  return `${Math.round(km * 1000)} m`;
}

function formatVelocityKmS(kmS: number): string {
  if (kmS >= 1) return `${kmS.toFixed(1)} km/s`;
  return `${Math.round(kmS * 1000)} m/s`;
}
