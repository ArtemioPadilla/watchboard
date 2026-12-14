#!/usr/bin/env tsx
/**
 * build-captions.ts — the ASS subtitle file for one narrated cut.
 *
 * CLI (run from the repository root by daily-video.yml, after the mix):
 *   npx tsx video/src/build-captions.ts --alignment video/output/narration-en.mp3.alignment.json \
 *     --delay-ms 3000 --video-seconds 23.06 --out video/output/captions-en.ass
 *
 * The alignment file is what scripts/narrate-elevenlabs.ts saved beside the
 * MP3 it mixed (`{ alignment: {characters, character_start_times_seconds,
 * character_end_times_seconds}, ... }`), so the captions can only describe a
 * voice that exists. `--delay-ms` is the same `.delay-ms` value the mix used.
 *
 * Exit codes: 0 written · 1 the alignment is missing, malformed or yields no
 * caption that fits the video (nothing is written) · 2 bad arguments.
 */
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCaptionPages, isAlignment, toAss, type CaptionPage } from './captions.js';

export interface CliArgs {
  alignment: string;
  out: string;
  delayMs: number;
  videoSeconds?: number;
  highlight: boolean;
}

export function parseCliArgs(argv: string[]): CliArgs {
  const get = (flag: string) => {
    const i = argv.indexOf(flag);
    return i === -1 ? undefined : argv[i + 1];
  };
  const alignment = get('--alignment');
  const out = get('--out');
  if (!alignment || !out) throw new Error('--alignment <json> and --out <file.ass> are required');
  const rawDelay = (get('--delay-ms') ?? '0').trim();
  // Same leniency as the merge step: a bad sidecar value means "no delay".
  const delayMs = /^\d+$/.test(rawDelay) ? Number(rawDelay) : 0;
  const rawSecs = get('--video-seconds');
  const secs = rawSecs === undefined || rawSecs.trim() === '' ? NaN : Number(rawSecs);
  return {
    alignment,
    out,
    delayMs,
    videoSeconds: Number.isFinite(secs) && secs > 0 ? secs : undefined,
    highlight: !argv.includes('--no-highlight'),
  };
}

/** What the caption file must satisfy before it is burned in. */
export function checkPages(pages: CaptionPage[], delayMs: number, videoSeconds?: number): string | null {
  if (pages.length === 0) return 'no caption fits the video';
  if (pages[0].startMs < delayMs) return `first caption at ${pages[0].startMs} ms, before the voice starts (${delayMs} ms)`;
  const last = pages[pages.length - 1];
  if (videoSeconds && last.endMs > videoSeconds * 1000) return `last caption ends at ${last.endMs} ms, past the video`;
  for (let i = 1; i < pages.length; i++) {
    if (pages[i].startMs < pages[i - 1].endMs) return `captions ${i} and ${i + 1} overlap`;
  }
  return null;
}

function main(): void {
  let args: CliArgs;
  try {
    args = parseCliArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`::error::build-captions: ${(e as Error).message}`);
    process.exit(2);
  }
  let alignment: unknown;
  try {
    const raw = JSON.parse(readFileSync(args.alignment, 'utf8'));
    alignment = raw && typeof raw === 'object' && 'alignment' in raw ? raw.alignment : raw;
  } catch (e) {
    console.error(`::error::build-captions: cannot read ${args.alignment}: ${(e as Error).message}`);
    process.exit(1);
  }
  if (!isAlignment(alignment)) {
    console.error(`::error::build-captions: ${args.alignment} is not an ElevenLabs alignment`);
    process.exit(1);
  }
  const pages = buildCaptionPages({ alignment, delayMs: args.delayMs, videoSeconds: args.videoSeconds });
  const problem = checkPages(pages, args.delayMs, args.videoSeconds);
  if (problem) {
    console.error(`::error::build-captions: ${problem}`);
    process.exit(1);
  }
  mkdirSync(dirname(args.out), { recursive: true });
  const tmp = `${args.out}.part`;
  writeFileSync(tmp, toAss(pages, { highlight: args.highlight }));
  renameSync(tmp, args.out);
  const last = pages[pages.length - 1];
  console.log(
    `[captions] ${pages.length} pages, ${(pages[0].startMs / 1000).toFixed(2)}s–${(last.endMs / 1000).toFixed(2)}s` +
      (args.videoSeconds ? ` of ${args.videoSeconds.toFixed(2)}s` : '') +
      ` → ${args.out}`,
  );
  for (const p of pages) {
    console.log(`  ${(p.startMs / 1000).toFixed(2)}  ${p.lines.map((l) => l.map((w) => w.text).join(' ')).join(' / ')}`);
  }
}

// Compared through realpath: a symlinked path to this file must still run it,
// not import it and exit 0 having written nothing.
const invokedDirectly = (() => {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (invokedDirectly) main();
