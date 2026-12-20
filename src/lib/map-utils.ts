// ── Sparkline generator for economic data SVGs ──
export function generateSparkline(data: number[], w: number, h: number): string {
  if (data.length < 2) return `0,${(h / 2).toFixed(1)} ${w.toFixed(1)},${(h / 2).toFixed(1)}`;
  const min = Math.min(...data) * 0.98;
  const max = Math.max(...data) * 1.02;
  const range = max - min || 1;
  return data
    .map((v, i) => {
      const x = (i / (data.length - 1)) * w;
      const y = h - ((v - min) / range) * h;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

// ── Map category definitions ──
export interface MapCategory {
  id: string;
  label: string;
  color: string;
}

// No fallback palette: every tracker with a map declares its own categories
// (TrackerConfigSchema), and a category it did not declare resolves to the
// neutral "Other" of src/lib/map-style.ts. The old fallback was the Iran
// tracker's ("US/Israel Strikes", "Iranian Retaliation"…), shown on any map.
