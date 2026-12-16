/**
 * Files the formats download at run time, pinned by sha256: the Natural Earth
 * 1:10m shapes (geo-crop.ts NATURAL_EARTH) and the Kokoro-82M voice model.
 * A file that is already there with the right hash is kept (the workflow
 * caches the directories); a download whose hash differs is deleted and the
 * step fails, so a moved or tampered file never reaches a render.
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { join } from 'node:path';
import { NATURAL_EARTH } from './geo-crop.js';

export interface Pinned {
  file: string;
  url: string;
  sha256: string;
}

/** Kokoro-82M (Apache-2.0) in ONNX, from kokoro-onnx's model release; read by tts_kokoro.py from KOKORO_DIR. */
export const KOKORO: Record<'model' | 'voices', Pinned> = {
  model: {
    file: 'kokoro-v1.0.onnx',
    url: 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx',
    sha256: '7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5',
  },
  voices: {
    file: 'voices-v1.0.bin',
    url: 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin',
    sha256: 'bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d',
  },
};

export const GEO: Pinned[] = [NATURAL_EARTH.countries, NATURAL_EARTH.rivers];

export async function sha256Of(path: string): Promise<string> {
  const h = createHash('sha256');
  await pipeline(createReadStream(path), h);
  return h.digest('hex');
}

/** Makes `dir/file` the pinned file: kept when its hash matches, else downloaded and checked. */
export async function ensurePinned(p: Pinned, dir: string, fetchImpl: typeof fetch = fetch): Promise<'kept' | 'downloaded'> {
  mkdirSync(dir, { recursive: true });
  const dest = join(dir, p.file);
  if (existsSync(dest) && (await sha256Of(dest)) === p.sha256) return 'kept';
  const res = await fetchImpl(p.url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`${p.url}: HTTP ${res.status}`);
  const tmp = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body as unknown as WebReadableStream<Uint8Array>), createWriteStream(tmp));
  const got = await sha256Of(tmp);
  if (got !== p.sha256) {
    rmSync(tmp, { force: true });
    throw new Error(`${p.file}: sha256 ${got}, expected ${p.sha256} — not used`);
  }
  renameSync(tmp, dest);
  return 'downloaded';
}
