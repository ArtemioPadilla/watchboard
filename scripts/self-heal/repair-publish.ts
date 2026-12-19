#!/usr/bin/env tsx
/**
 * repair-publish.ts — what happens after the self-heal repair session
 * (self-heal.yml, job `repair`).
 *
 * The session (Read/Write/Edit/Glob/Grep, no shell) edits the working tree
 * and writes .self-heal/diagnosis.md, first line "FIXED: yes|no". Then:
 *
 *   - a change outside .github/workflows/ → commit to a new branch
 *     self-heal/<workflow>-<date>-<sig>, push it with GITHUB_TOKEN, open a PR
 *     (never merged automatically), dispatch Tests and E2E on the branch
 *     (a PR opened with GITHUB_TOKEN starts no workflow by itself);
 *   - a change that touches .github/workflows/ → GITHUB_TOKEN cannot push it
 *     (GitHub refuses workflow-file changes without the `workflows`
 *     permission, which the token never has), so the diff goes into an issue
 *     for a human to apply;
 *   - no change, or the PR cannot be opened → an issue with the diagnosis.
 * Issues are deduplicated by signature: an open issue with the same
 * signature id gets a comment instead. The private ops chat gets the link.
 *
 * Usage: repair-publish.ts --dir <repair dir with meta.json> [--repo <work tree>] [--dry-run]
 *
 * self-heal.yml runs this file from a clean checkout of the commit the
 * session started from (.self-heal/publisher) and points --repo at the tree
 * the session edited: the session can rewrite scripts/self-heal/, so the code
 * that publishes with GITHUB_TOKEN never comes from that tree (security
 * audit round 2, N1). ops-alert.sh is taken from next to this file for the
 * same reason. Without --repo the tree is this file's own repository.
 * Env:   GITHUB_TOKEN/GH_TOKEN, GITHUB_REPOSITORY, GITHUB_SERVER_URL,
 *        GITHUB_RUN_ID, TELEGRAM_* (ops-alert.sh).
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

/** The repository this file belongs to (where ops-alert.sh is read from). */
const SELF_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** The work tree to publish: --repo, else this file's own repository. */
const ROOT = (() => {
  const i = process.argv.indexOf('--repo');
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : SELF_ROOT;
})();

/** Paths the session may leave behind that are never part of a fix. */
export const NOISE = [/^\.self-heal\//, /^\.claude\//, /^node_modules\//, /^public\/_hourly\//];

export interface RepairMeta { workflow: string; signature: string; sigId: string; runIds: number[]; reason: string }

export interface Diagnosis { fixed: boolean; text: string }

export function parseDiagnosis(raw: string | null): Diagnosis {
  if (!raw || !raw.trim()) return { fixed: false, text: 'The repair session wrote no diagnosis (.self-heal/diagnosis.md is missing or empty).' };
  const [first, ...rest] = raw.trim().split('\n');
  const fixed = /^FIXED:\s*yes\b/i.test(first.trim());
  return { fixed, text: (/^FIXED:/i.test(first.trim()) ? rest.join('\n') : raw).trim().slice(0, 6000) };
}

/** Changed paths of `git status --porcelain`, noise dropped. */
export function changedFiles(porcelain: string): string[] {
  return porcelain
    .split('\n')
    .filter(Boolean)
    .map((l) => l.slice(3).replace(/^"|"$/g, '').split(' -> ').pop()!)
    .filter((f) => !NOISE.some((re) => re.test(f)));
}

export type Outcome = 'pr' | 'issue-workflow-change' | 'issue-no-fix' | 'issue-pr-refused';

/** What to publish, from the diagnosis and the changed files. */
export function chooseOutcome(d: Diagnosis, files: string[]): Exclude<Outcome, 'issue-pr-refused'> {
  if (!files.length) return 'issue-no-fix';
  if (files.some((f) => f.startsWith('.github/workflows/'))) return 'issue-workflow-change';
  return d.fixed ? 'pr' : 'issue-no-fix';
}

export const branchName = (m: RepairMeta, date: string) => `self-heal/${m.workflow.replace(/\.ya?ml$/, '')}-${date.replace(/-/g, '')}-${m.sigId}`;
export const issueTitle = (m: RepairMeta) => `[self-heal] ${m.workflow} falla igual una y otra vez (${m.sigId})`;

export function prBody(m: RepairMeta, d: Diagnosis, files: string[], runUrl: string, server: string, repo: string, branch: string, testsDispatched: string[]): string {
  return [
    '## Qué falló',
    '',
    `\`${m.workflow}\` falló de la misma forma en ${m.runIds.length} corridas seguidas en \`main\`:`,
    ...m.runIds.map((id) => `- ${server}/${repo}/actions/runs/${id}`),
    '',
    `Firma: \`${m.signature}\` (\`${m.sigId}\`)`,
    '',
    '## Diagnóstico de la sesión de reparación',
    '',
    d.text,
    '',
    '## Archivos',
    '',
    ...files.map((f) => `- \`${f}\``),
    '',
    '## Antes de fusionar',
    '',
    '- **No se fusiona automáticamente.** Lo abrió el vigilante de self-heal con una sesión de Claude sin shell ni web; revísalo como cualquier otro PR.',
    '- Un PR abierto con `GITHUB_TOKEN` no dispara ningún workflow por sí solo, así que sus checks no arrancan solos. ' +
      (testsDispatched.length
        ? `El vigilante despachó ${testsDispatched.map((w) => `\`${w}\``).join(' y ')} sobre la rama \`${branch}\` (pestaña Actions).`
        : `No se pudieron despachar las pruebas sobre la rama \`${branch}\`.`),
    `- Para correrlos a mano: \`gh workflow run test.yml --ref ${branch}\` y \`gh workflow run e2e.yml --ref ${branch}\`, o empujar cualquier commit a la rama desde tu máquina (eso sí dispara los checks del PR).`,
    '',
    `Corrida del vigilante: ${runUrl}`,
  ].join('\n');
}

export function issueBody(m: RepairMeta, d: Diagnosis, outcome: Outcome, diff: string, runUrl: string, server: string, repo: string, branch = ''): string {
  const why: Record<Outcome, string> = {
    pr: '',
    'issue-no-fix': 'La sesión de reparación no encontró un arreglo dentro del repositorio (o decidió no tocar nada). Hace falta una persona.',
    'issue-workflow-change': 'La sesión propuso un cambio en `.github/workflows/`. `GITHUB_TOKEN` no puede empujar cambios a workflows (GitHub exige el permiso `workflows`), así que el parche va aquí para aplicarlo a mano.',
    'issue-pr-refused': 'La sesión escribió un arreglo y la rama se empujó, pero GitHub no dejó abrir el PR con `GITHUB_TOKEN` (Settings → Actions → General → "Allow GitHub Actions to create and approve pull requests"). Ábrelo a mano desde la rama.',
  };
  return [
    why[outcome],
    ...(outcome === 'issue-pr-refused' && branch ? ['', `Rama: \`${branch}\``] : []),
    '',
    `\`${m.workflow}\` falló de la misma forma en ${m.runIds.length} corridas seguidas en \`main\`:`,
    ...m.runIds.map((id) => `- ${server}/${repo}/actions/runs/${id}`),
    '',
    `Firma: \`${m.signature}\` (\`${m.sigId}\`)`,
    '',
    '## Diagnóstico',
    '',
    d.text,
    ...(diff ? ['', '## Parche propuesto', '', '```diff', diff.slice(0, 50_000), '```'] : []),
    '',
    `Corrida del vigilante: ${runUrl}`,
  ].join('\n');
}

// ── I/O ──────────────────────────────────────────────────────────────────

// The work tree's .git/config and hooks were checked after the session
// (confine-agent-writes.ts); these settings are a second line all the same.
const git = (args: string[]) =>
  execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  }).trim();

async function api(method: string, path: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  const r = await fetch(`${process.env.GITHUB_API_URL || 'https://api.github.com'}/repos/${repo}${path}`, {
    method,
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await r.text();
  let json: Record<string, unknown> = {};
  try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text.slice(0, 300) }; }
  return { status: r.status, json };
}

async function openOrCommentIssue(m: RepairMeta, body: string): Promise<string> {
  const list = await api('GET', '/issues?state=open&per_page=100&labels=automation');
  const issues = (Array.isArray(list.json) ? list.json : []) as { number: number; title?: string; html_url: string }[];
  const existing = issues.find((i) => typeof i.title === 'string' && i.title.includes(`(${m.sigId})`));
  if (existing) {
    await api('POST', `/issues/${existing.number}/comments`, { body: `La misma falla volvió a disparar una sesión de reparación.\n\n${body}` });
    return existing.html_url;
  }
  const r = await api('POST', '/issues', { title: issueTitle(m), body, labels: ['automation'] });
  if (r.status >= 300) throw new Error(`issue not created: HTTP ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  return String(r.json.html_url);
}

async function main() {
  const args = process.argv.slice(2);
  const dir = args.includes('--dir') ? args[args.indexOf('--dir') + 1] : join(process.env.RUNNER_TEMP || '/tmp', 'self-heal');
  const dryRun = args.includes('--dry-run');
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) as RepairMeta;
  const diagPath = join(ROOT, '.self-heal', 'diagnosis.md');
  const diagnosis = parseDiagnosis(existsSync(diagPath) ? readFileSync(diagPath, 'utf8') : null);
  const files = changedFiles(git(['status', '--porcelain', '--untracked-files=all']));
  let outcome: Outcome = chooseOutcome(diagnosis, files);
  const server = process.env.GITHUB_SERVER_URL || 'https://github.com';
  const repo = process.env.GITHUB_REPOSITORY || 'ArtemioPadilla/watchboard';
  const runUrl = `${server}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID ?? ''}`;
  const date = new Date().toISOString().slice(0, 10);
  const branch = branchName(meta, date);

  for (const f of files) git(['add', '--', `:(literal)${f}`]);
  const diff = files.length ? git(['diff', '--cached']) : '';
  console.log(`repair-publish: ${files.length} changed file(s): ${files.join(', ') || 'none'}; fixed=${diagnosis.fixed}; outcome=${outcome}`);
  if (dryRun) {
    console.log(diff.slice(0, 5000));
    return;
  }

  let link = '';
  if (outcome === 'pr') {
    git(['-c', 'user.name=watchboard-bot', '-c', 'user.email=bot@watchboard.dev', 'commit', '-q', '-m', `fix(self-heal): ${meta.workflow} (${meta.sigId})\n\n${meta.reason}`]);
    // The workflow restored the remote to GITHUB_TOKEN before this step:
    // claude-code-action revokes the token git was configured with.
    git(['push', '-q', 'origin', `HEAD:refs/heads/${branch}`]);
    const dispatched: string[] = [];
    for (const wf of ['test.yml', 'e2e.yml']) {
      const r = await api('POST', `/actions/workflows/${wf}/dispatches`, { ref: branch });
      if (r.status < 300) dispatched.push(wf);
      else console.log(`::warning::repair-publish: could not dispatch ${wf} on ${branch}: HTTP ${r.status}`);
    }
    const pr = await api('POST', '/pulls', {
      title: `fix(self-heal): ${meta.workflow} — arreglo propuesto (${meta.sigId})`,
      head: branch,
      base: 'main',
      body: prBody(meta, diagnosis, files, runUrl, server, repo, branch, dispatched),
    });
    if (pr.status < 300) link = String(pr.json.html_url);
    else {
      console.log(`::warning::repair-publish: PR not created (HTTP ${pr.status}): ${JSON.stringify(pr.json).slice(0, 200)}`);
      outcome = 'issue-pr-refused';
    }
  }
  if (!link) link = await openOrCommentIssue(meta, issueBody(meta, diagnosis, outcome, diff, runUrl, server, repo, branch));

  const what: Record<Outcome, string> = {
    pr: 'opened a PR with a proposed fix (NOT merged)',
    'issue-workflow-change': 'proposed a workflow change GITHUB_TOKEN cannot push: patch in the issue',
    'issue-no-fix': 'found no fix it could make: diagnosis in the issue',
    'issue-pr-refused': 'pushed a fix branch but could not open the PR: see the issue',
  };
  const text = `🛠 Watchboard self-heal: repair session for ${meta.workflow} ${what[outcome]}\n${link}`;
  console.log(text);
  spawnSync('bash', [join(SELF_ROOT, 'scripts/ci/ops-alert.sh'), text], { stdio: 'inherit' });
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Self-heal repair\n\n- Workflow: \`${meta.workflow}\`\n- Outcome: ${what[outcome]}\n- Link: ${link}\n- Files: ${files.join(', ') || 'none'}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('[repair-publish] fatal:', err);
    spawnSync('bash', [join(SELF_ROOT, 'scripts/ci/ops-alert.sh'), `⚠️ Watchboard self-heal: publishing the repair session's result failed: ${String(err).slice(0, 300)}`], { stdio: 'inherit' });
    process.exit(1);
  });
}
