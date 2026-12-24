/** What /api/ and /skill/ say exists, exists here; the commands themselves run weekly (tests/live/docs-examples.live.test.ts). */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CURL_EXAMPLES, MCP_COMMANDS, MCP_TOOLS } from '../src/lib/api-docs';
import { eventPages } from '../src/lib/public-api';

const skill = readFileSync('public/skill/SKILL.md', 'utf8');
const generator = readFileSync('scripts/generate-api.ts', 'utf8');

describe('the documented API, skill and MCP server', () => {
  it('the tools on the page are the ones the server registers', () => {
    const registered = [...readFileSync('mcp/server.ts', 'utf8').matchAll(/registerTool\(\s*"([a-z_]+)"/g)].map((m) => m[1]);
    expect(MCP_TOOLS.map(([name]) => name)).toEqual(registered);
  });

  it('the MCP commands are scripts of its package', () => {
    const { scripts } = JSON.parse(readFileSync('mcp/package.json', 'utf8'));
    expect(MCP_COMMANDS).toBe('npm ci && npm run build && npm start');
    expect(scripts.build).toBeTruthy();
    expect(scripts.start).toContain('dist/server.js');
  });

  it('every address in the examples and in SKILL.md is one the generator writes', () => {
    const written = [...generator.matchAll(/writeOut\([`']([^`']+)[`']/g)].map((m) => m[1].replace(/\$\{slug\}/g, '{slug}'));
    written.push(eventPages('{slug}', [])[0].path.replace('/1.json', '/{n}.json'));
    const named = [
      ...[...skill.matchAll(/^\| `\/([^`]+)` \|/gm)].map((m) => m[1]),
      ...[...Object.values(CURL_EXAMPLES).join('\n').matchAll(/api\/v1\/(\S+?\.json)/g)].map((m) => m[1].replace(/^(trackers|kpis|events)\/[a-z-]+/, '$1/{slug}').replace(/\/\d+\.json/, '/{n}.json')),
    ];
    expect(named.length).toBeGreaterThan(10);
    for (const n of named) expect(written, n).toContain(n);
  });

  it('the slugs in the examples are topics of ours', () => {
    for (const m of (Object.values(CURL_EXAMPLES).join('\n') + skill).matchAll(/api\/v1\/(?:trackers|kpis|events)\/([a-z][a-z-]+)[./]/g)) {
      expect(existsSync(`trackers/${m[1]}/tracker.json`), m[1]).toBe(true);
    }
  });

  it('SKILL.md is a skill: a name, and a description of when to use it', () => {
    const front = /^---\nname: watchboard\ndescription: (.+)\n---\n/.exec(skill);
    expect(front?.[1].length).toBeGreaterThan(60);
    expect(front?.[1].length).toBeLessThanOrEqual(1024);
    expect(front?.[1]).not.toMatch(/: /);
  });
});
