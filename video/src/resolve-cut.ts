#!/usr/bin/env tsx
/**
 * resolve-cut.ts — which cut today's breaking brief publishes (#243, owner
 * decision V1: a week each). Run by daily-video.yml before the render; writes
 * `cut=daily|hook`, `composition=…` and `reason=…` to GITHUB_OUTPUT, and the
 * same to the step summary. Never fails: an unreadable variable alternates.
 *
 * Usage: npx tsx src/resolve-cut.ts [--date YYYY-MM-DD]
 * Env:   VIDEO_CUT (repo variable, optional), GITHUB_OUTPUT, GITHUB_STEP_SUMMARY
 */
import { appendFileSync } from 'node:fs';
import { resolveCut, selectCut } from './select-cut.js';

const i = process.argv.indexOf('--date');
const dateArg = i >= 0 ? process.argv[i + 1] : undefined;
const date = dateArg && /^\d{4}-\d{2}-\d{2}$/.test(dateArg) ? new Date(`${dateArg}T12:00:00Z`) : new Date();

const { cut, reason } = resolveCut(process.env.VIDEO_CUT, date);
const { compositionId } = selectCut('breaking', { VIDEO_CUT: cut });
console.log(`[cut] ${date.toISOString().slice(0, 10)}: ${cut} (${compositionId}) — ${reason}`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `cut=${cut}\ncomposition=${compositionId}\nreason=${reason}\n`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Video cut\n\n\`${cut}\` (${compositionId}) — ${reason}\n`);
