/**
 * The article photo a brief story may show. Downloaded at prep time into the
 * render's public folder (never committed: news photos are not ours to
 * redistribute beyond showing them credited, as the old brief did), and only
 * kept when the bytes really are an image of a usable size — an og:image is
 * often a 1×1 tracker, a logo or an HTML error page.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sniffImage } from '../../../scripts/lib/image-probe.js';

export const PHOTO_MIN = { width: 640, height: 320 };
const MAX_BYTES = 8 * 1024 * 1024;

export interface FetchedPhoto {
  file: string;
  width: number;
  height: number;
}

export function photoProblem(info: { format?: string; width?: number; height?: number } | undefined): string | null {
  if (!info) return 'not an image';
  if (!['jpeg', 'png', 'webp'].includes(info.format ?? '')) return `format ${info.format} not drawn`;
  if (!info.width || !info.height) return 'size unknown';
  if (info.width < PHOTO_MIN.width || info.height < PHOTO_MIN.height) return `${info.width}×${info.height} is too small`;
  const ratio = info.width / info.height;
  if (ratio < 0.9 || ratio > 3) return `aspect ${ratio.toFixed(2)} does not fit the band`;
  return null;
}

export async function fetchPhoto(url: string, dir: string, name: string, fetchImpl: typeof fetch = fetch): Promise<FetchedPhoto | { problem: string }> {
  try {
    const res = await fetchImpl(url, {
      signal: AbortSignal.timeout(15_000),
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; WatchboardVideo/1.0)', accept: 'image/avif,image/webp,image/png,image/jpeg,*/*;q=0.5' },
      redirect: 'follow',
    });
    if (!res.ok) return { problem: `HTTP ${res.status}` };
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) return { problem: `${(buf.length / 1e6).toFixed(1)} MB is too large` };
    const info = sniffImage(buf);
    const problem = photoProblem(info);
    if (problem) return { problem };
    const ext = info!.format === 'jpeg' ? 'jpg' : info!.format;
    mkdirSync(dir, { recursive: true });
    const file = `${name}.${ext}`;
    writeFileSync(join(dir, file), buf);
    return { file, width: info!.width!, height: info!.height! };
  } catch (err) {
    return { problem: String((err as Error)?.message ?? err).slice(0, 120) };
  }
}
