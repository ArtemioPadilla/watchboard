/**
 * File I/O for source-health.ts. One file per scan, each on its writer's
 * state branch (ADR-0005; scripts/ci/state-branch.ts):
 *   - source-health.json        light scan, state/light-scan
 *   - heavy-source-health.json  heavy scan, state/hourly-scan
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { coerceHealthFile, type ScanName, type SourceHealthFile } from './source-health.js';

const HOURLY_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', '_hourly');

export const SOURCE_HEALTH_PATHS: Record<ScanName, string> = {
  light: join(HOURLY_DIR, 'source-health.json'),
  heavy: join(HOURLY_DIR, 'heavy-source-health.json'),
};

export function loadHealthFile(scan: ScanName, path: string = SOURCE_HEALTH_PATHS[scan], now: Date = new Date()): SourceHealthFile {
  if (!existsSync(path)) return coerceHealthFile(null, scan, now);
  try {
    return coerceHealthFile(JSON.parse(readFileSync(path, 'utf8')), scan, now);
  } catch {
    console.warn(`[source-health] ${path} is not valid JSON; starting a new record`);
    return coerceHealthFile(null, scan, now);
  }
}

export function saveHealthFile(file: SourceHealthFile, path: string = SOURCE_HEALTH_PATHS[file.scan]): void {
  // Sorted keys: the file is diffed by humans and rewritten every run.
  const sources = Object.fromEntries(Object.entries(file.sources).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(path, JSON.stringify({ ...file, sources }, null, 2) + '\n', 'utf8');
}
