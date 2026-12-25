/** The weekly draw of figures opened at the page they cite: what scripts/metrics/figure-sample.ts writes and /metrics/ shows. */
export interface SampledFigure { tracker: string; section: string; id: string; label: string; value: string; url: string; result: 'same' | 'differs' | 'unreadable' }
export interface SampleWeek { week: string; day: string; checked: number; same: number; differs: number; unreadable: number; /** Figures on the site, and the ones that link their page. */ figures: number; linked: number }
export interface FigureSampleFile { generatedAt: string; latest: SampledFigure[]; weeks: SampleWeek[] }

export function isFigureSample(v: unknown): v is FigureSampleFile {
  const f = v as FigureSampleFile | null;
  return !!f && Array.isArray(f.latest) && Array.isArray(f.weeks) && f.weeks.length > 0;
}
