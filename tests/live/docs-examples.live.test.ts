/**
 * Runs what /api/ and /skill/ tell people to run, against the published site
 * (live-tests.yml, weekly). A command that fails or prints nothing is a wrong
 * page: on 24 Dec 2026 four of them were.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { CURL_EXAMPLES, JS_EXAMPLE, MCP_COMMANDS, PYTHON_EXAMPLE, SKILL_INSTALL } from '../../src/lib/api-docs';
import { liveDescribe, liveIt } from '../helpers/live';

const TIMEOUT = 90_000;
const bash = (script: string, env: NodeJS.ProcessEnv = {}) =>
  execFileSync('bash', ['-c', `set -eo pipefail\n${script}`], { encoding: 'utf8', maxBuffer: 1 << 28, timeout: TIMEOUT, env: { ...process.env, ...env } }).trim();

liveDescribe('the examples of the documentation', () => {
  for (const [name, command] of Object.entries(CURL_EXAMPLES)) {
    // jq '… | head' closes nothing here: the whole answer is read.
    liveIt(`curl: ${name}`, () => { expect(bash(command)).toMatch(/\S/); }, TIMEOUT);
  }

  liveIt('JavaScript', () => {
    execFileSync(process.execPath, ['--input-type=module', '-e', JS_EXAMPLE], { timeout: TIMEOUT });
  }, TIMEOUT);

  liveIt('Python', () => {
    expect(execFileSync('python3', ['-c', PYTHON_EXAMPLE], { encoding: 'utf8', timeout: TIMEOUT })).toMatch(/: .+\(\d{4}-\d{2}-\d{2}/);
  }, TIMEOUT);

  liveIt('the skill installs a skill, and its own commands answer', () => {
    const home = mkdtempSync(join(tmpdir(), 'skill-'));
    try {
      bash(SKILL_INSTALL, { HOME: home });
      const md = readFileSync(join(home, '.claude/skills/watchboard/SKILL.md'), 'utf8');
      expect(md).toMatch(/^---\nname: watchboard\n/);
      for (const line of /```bash\n([\s\S]+?)```/.exec(md)![1].trim().split('\n')) expect(bash(line), line).toMatch(/\S/);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 4 * TIMEOUT);

  liveIt('the MCP server starts with the commands of the page', () => {
    const hello = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'docs-test', version: '1' } } });
    // The clone is this checkout. stdin stays open for the time a start takes, then closes the server.
    const r = spawnSync('bash', ['-c', `${MCP_COMMANDS.replace('npm start', `(printf '%s\\n' "$HELLO"; sleep 10) | npm start`)}`], {
      cwd: 'mcp', encoding: 'utf8', timeout: 4 * TIMEOUT, env: { ...process.env, HELLO: hello },
    });
    expect(r.stdout, r.stderr).toContain('watchboard-mcp-server');
  }, 4 * TIMEOUT);
});
