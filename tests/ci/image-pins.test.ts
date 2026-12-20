/**
 * The self-host image's base and the Python sets are pinned, and something
 * moves the pins (security audit round 3, N8).
 *
 * The runtime stage was `nginx:1.27-alpine` for twenty months: a floating
 * minor tag that upstream stopped rebuilding in April 2025, published daily
 * by docker-publish.yml. A digest says exactly what is served; Dependabot's
 * `docker` ecosystem is what keeps a digest from going stale the same way.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { parse } from 'yaml';

const dockerfile = readFileSync('Dockerfile', 'utf8');
const dependabot = parse(readFileSync('.github/dependabot.yml', 'utf8')) as {
  updates: Array<{ 'package-ecosystem': string; directory: string; ignore?: Array<{ 'dependency-name': string; 'update-types'?: string[] }> }>;
};
const entry = (eco: string, dir: string) => dependabot.updates.find((u) => u['package-ecosystem'] === eco && u.directory === dir);

describe('Dockerfile', () => {
  const froms = [...dockerfile.matchAll(/^FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/gim)].map((m) => ({ image: m[1], stage: m[2] }));

  it('serves from nginx pinned by full version and digest', () => {
    const runtime = froms.find((f) => f.stage === 'runtime');
    expect(runtime, 'a stage named runtime').toBeDefined();
    expect(runtime!.image).toMatch(/^nginx:\d+\.\d+\.\d+-alpine@sha256:[0-9a-f]{64}$/);
  });

  it('has no other base than the Node build stage', () => {
    expect(froms.map((f) => f.image.replace(/@.*$/, '').replace(/:.*$/, '')).sort()).toEqual(['nginx', 'node']);
  });
});

describe('Dependabot', () => {
  it('watches the Docker image, leaving Node majors to a person and nginx on its stable branch', () => {
    const docker = entry('docker', '/');
    expect(docker, 'a docker entry for /').toBeDefined();
    expect(docker!.ignore).toContainEqual({ 'dependency-name': 'node', 'update-types': ['version-update:semver-major'] });
    // Odd nginx minors are the mainline branch; the image follows stable (#692).
    const nginx = (docker!.ignore as { 'dependency-name': string; versions?: string[] }[]).find((i) => i['dependency-name'] === 'nginx');
    expect(nginx?.versions).toContain('1.31.x');
    expect(nginx?.versions?.every((v) => /^1\.\d*[13579]\.x$/.test(v))).toBe(true);
  });

  it('watches the pinned Python requirements, in the directory that holds them', () => {
    const pip = dependabot.updates.filter((u) => u['package-ecosystem'] === 'pip');
    expect(pip.map((u) => u.directory)).toEqual(['/video/src/formats']);
    for (const u of pip) {
      const dir = u.directory.replace(/^\//, '');
      expect(existsSync(dir), dir).toBe(true);
      const reqs = readdirSync(dir).filter((f) => /^requirements.*\.txt$/.test(f));
      expect(reqs.length, `${dir} holds a requirements file`).toBeGreaterThan(0);
      // Every line is an exact pin: that is what a version update can move.
      for (const f of reqs) {
        const lines = readFileSync(`${dir}/${f}`, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
        expect(lines.filter((l) => !/^[A-Za-z0-9_.-]+==[\w.+!-]+$/.test(l)), f).toEqual([]);
      }
    }
  });

  it('still covers actions and the three npm packages', () => {
    expect(entry('github-actions', '/')).toBeDefined();
    for (const d of ['/', '/video', '/mcp']) expect(entry('npm', d), `npm ${d}`).toBeDefined();
  });
});
