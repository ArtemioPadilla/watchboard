import { useEffect, useRef, type MutableRefObject } from 'react';
import { t } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';
import type { TelemetryState } from './mission-helpers';
import { formatMET, phaseText } from './mission-helpers';

interface Props {
  telemetryRef: MutableRefObject<TelemetryState>;
  vehicle: string;
  onTrackSpacecraft?: () => void;
}

export default function MissionIdentity({ telemetryRef, vehicle, onTrackSpacecraft }: Props) {
  const locale = useLocale();
  const rafRef = useRef<number>(0);
  const phaseRef = useRef<HTMLDivElement>(null);
  const metRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const tick = () => {
      const now = telemetryRef.current;
      if (phaseRef.current) phaseRef.current.textContent = phaseText(now, locale);
      if (metRef.current) metRef.current.textContent = `MET ${formatMET(now.metSeconds)}`;
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [telemetryRef, locale]);

  return (
    <div className="mission-panel wb-panel">
      <div className="mission-name">{vehicle}</div>
      <div ref={phaseRef}>{t('globe.preLaunch', locale)}</div>
      <div ref={metRef} className="mission-note">MET 00:00:00:00</div>
      {onTrackSpacecraft && (
        <button type="button" className="wb-pill" onClick={onTrackSpacecraft}>{t('globe.track', locale)}</button>
      )}
    </div>
  );
}
