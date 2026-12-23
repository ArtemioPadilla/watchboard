import { useEffect, useRef, type CSSProperties, type MutableRefObject, type RefObject } from 'react';
import { Cartesian3 } from 'cesium';
import { t, type TranslationKey } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';
import { VECTOR_COLORS } from '../../../lib/layer-colors';
import type { TelemetryState } from './mission-helpers';
import { formatDistance, formatVelocity } from './mission-helpers';
import type { VectorSet } from './mission-vectors';
import type { VectorToggles } from './useMissionVectors';

interface Props {
  telemetryRef: MutableRefObject<TelemetryState>;
  vectorsRef?: MutableRefObject<VectorSet | null>;
  vectorToggles?: VectorToggles;
}

function formatAccel(ms2: number): string {
  if (ms2 < 0.0001) return '0 m/s²';
  if (ms2 < 0.01) return ms2.toFixed(4) + ' m/s²';
  if (ms2 < 1) return ms2.toFixed(3) + ' m/s²';
  return ms2.toFixed(2) + ' m/s²';
}

export default function MissionTelemetry({ telemetryRef, vectorsRef, vectorToggles }: Props) {
  const locale = useLocale();
  const rafRef = useRef<number>(0);
  const altRef = useRef<HTMLElement>(null);
  const velRef = useRef<HTMLElement>(null);
  const moonDistRef = useRef<HTMLElement>(null);
  const gEarthRef = useRef<HTMLElement>(null);
  const gMoonRef = useRef<HTMLElement>(null);
  const thrustRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const tick = () => {
      const now = telemetryRef.current;
      if (altRef.current) altRef.current.textContent = formatDistance(now.altitudeKm);
      if (velRef.current) velRef.current.textContent = formatVelocity(now.velocityKmS);
      if (moonDistRef.current) moonDistRef.current.textContent = formatDistance(now.distToMoonKm);

      // Vector magnitudes
      const v = vectorsRef?.current;
      if (v) {
        if (gEarthRef.current) gEarthRef.current.textContent = formatAccel(Cartesian3.magnitude(v.gravityEarth));
        if (gMoonRef.current) gMoonRef.current.textContent = formatAccel(Cartesian3.magnitude(v.gravityMoon));
        if (thrustRef.current) thrustRef.current.textContent = formatAccel(Cartesian3.magnitude(v.thrust));
      }

      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [telemetryRef, vectorsRef]);

  // A force names itself with the colour of its arrow on the globe.
  const force = (key: 'gravityEarth' | 'gravityMoon' | 'thrust', label: TranslationKey, ref: RefObject<HTMLElement | null>) => vectorToggles?.[key] && (
    <div className="mission-force">
      <dt><span className="map-key" style={{ '--key': VECTOR_COLORS[key] } as CSSProperties}>{t(label, locale)}</span></dt>
      <dd ref={ref}>0 m/s²</dd>
    </div>
  );

  return (
    <dl className="mission-panel mission-figures wb-panel">
      <div><dt>{t('globe.altitude', locale)}</dt><dd ref={altRef}>0 km</dd></div>
      <div><dt>{t('globe.velocity', locale)}</dt><dd ref={velRef}>0 m/s</dd></div>
      <div><dt>{t('globe.moonDistance', locale)}</dt><dd ref={moonDistRef}>0 km</dd></div>
      {force('gravityEarth', 'globe.earthGravity', gEarthRef)}
      {force('gravityMoon', 'globe.moonGravity', gMoonRef)}
      {force('thrust', 'globe.thrust', thrustRef)}
    </dl>
  );
}
