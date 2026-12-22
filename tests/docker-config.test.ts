// tests/docker-config.test.ts
//
// Static guards for the self-host image (BX-03 of the 2026-12 review). The
// image itself is only built in docker-publish.yml; these catch the three
// regressions that review found, without a 20-minute build:
//   - `docker compose up` crash-looping: the read-only root's tmpfs mounts
//     were root-owned and nginx runs as uid 101;
//   - tests/docker-smoke.sh not catching that, because it never ran the image
//     the way compose does;
//   - an 8.9 GB image: `RUN chown -R` over dist/ stored the site twice.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

/** uid/gid of the `nginx` user in nginx:*-alpine, which the image runs as. */
const NGINX_ID = '101';

/** Entries of the `tmpfs:` list under the watchboard service. */
export function composeTmpfs(yaml: string): string[] {
  const lines = yaml.split('\n');
  const start = lines.findIndex((l) => /^\s+tmpfs:\s*$/.test(l));
  if (start === -1) return [];
  const indent = lines[start].search(/\S/);
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    if (line.search(/\S/) <= indent) break;
    const m = line.match(/^\s*-\s*["']?([^"'#]+?)["']?\s*(#.*)?$/);
    if (!m) break;
    out.push(m[1].trim());
  }
  return out;
}

/** The READ_ONLY_FLAGS bash array in tests/docker-smoke.sh, one flag per line. */
export function smokeReadOnlyFlags(script: string): string[] {
  const m = script.match(/^READ_ONLY_FLAGS=\(\n([\s\S]*?)\n\)/m);
  if (!m) return [];
  return m[1]
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
}

/** Parses `/path:uid=101,gid=101` into its path and options. */
function tmpfsOptions(entry: string): { path: string; opts: Record<string, string> } {
  const [path, rest = ''] = entry.split(/:(.*)/s);
  const opts: Record<string, string> = {};
  for (const kv of rest.split(',').filter(Boolean)) {
    const [k, v = ''] = kv.split('=');
    opts[k] = v;
  }
  return { path, opts };
}

describe('docker-compose.yml', () => {
  const compose = read('docker-compose.yml');
  const tmpfs = composeTmpfs(compose);

  it('runs with a read-only root and tmpfs mounts', () => {
    expect(compose).toMatch(/^\s+read_only:\s*true\s*$/m);
    expect(tmpfs.map((e) => tmpfsOptions(e).path)).toEqual(
      expect.arrayContaining(['/var/cache/nginx', '/run']),
    );
  });

  // nginx creates client_temp etc. in /var/cache/nginx and its pid file in
  // /run; a root-owned tmpfs there is `mkdir() ... (13: Permission denied)`
  // and, with `restart: unless-stopped`, a crash loop.
  it.each(['/var/cache/nginx', '/run'])('mounts %s as tmpfs owned by the nginx user', (path) => {
    const entry = tmpfs.find((e) => tmpfsOptions(e).path === path);
    expect(entry, `${path} missing from tmpfs`).toBeDefined();
    const { opts } = tmpfsOptions(entry!);
    expect(opts.uid).toBe(NGINX_ID);
    expect(opts.gid).toBe(NGINX_ID);
  });
});

describe('tests/docker-smoke.sh', () => {
  const script = read('tests/docker-smoke.sh');

  it('runs the image a second time exactly as compose does', () => {
    const tmpfs = composeTmpfs(read('docker-compose.yml'));
    const expected = ['--read-only', ...tmpfs.map((e) => `--tmpfs ${e}`)];
    expect(smokeReadOnlyFlags(script)).toEqual(expected);
    expect(script).toMatch(/^run_mode "[^"]*" "\$\{READ_ONLY_FLAGS\[@\]\}"$/m);
  });

  // The word it looked for ("hero") left the page with the rewrite of
  // 2026-12-22, and no image was published until the next pull request that
  // happened to touch a file the image depends on.
  it("looks for something a topic's page still has", () => {
    const marker = script.match(/^check "\/iran-conflict\/" 200 '([^']+)'/m)?.[1];
    expect(marker).toBeTruthy();
    expect(read('src/components/static/TrackerDashboard.astro')).toContain(marker!);
  });

  it('fails when the image is far bigger than the site it serves', () => {
    expect(script).toMatch(/MAX_OVERHEAD_MB=/);
    expect(script).toMatch(/overhead_mb" -le "\$MAX_OVERHEAD_MB"/);
  });
});

describe('Dockerfile runtime stage', () => {
  const dockerfile = read('Dockerfile');
  const runtime = dockerfile.slice(dockerfile.search(/^FROM nginx:\S+ AS runtime/m));
  // Join continuation lines so a multi-line RUN reads as one instruction.
  const instructions = runtime.replace(/\\\n/g, ' ').split('\n');

  it('sets the site owner with COPY --chown', () => {
    const copyDist = instructions.find((l) => /^COPY\b.*\/app\/dist\b/.test(l));
    expect(copyDist).toMatch(/--chown=(nginx|101):(nginx|101)/);
  });

  // A chown in its own layer rewrites every file it touches: the 3.3 GB site
  // was stored twice and the image weighed 8.9 GB.
  it('never chowns the site directory in a RUN layer', () => {
    const runs = instructions.filter((l) => /^RUN\b/.test(l));
    for (const run of runs) {
      expect(run).not.toMatch(/chown[^&;]*\/usr\/share\/nginx\/html/);
    }
  });
});

describe('docker/nginx.conf', () => {
  // mime.types already maps wasm; a second mapping in the same http block
  // makes nginx warn `duplicate extension "wasm"` on every start.
  it('does not redeclare extensions mime.types already has', () => {
    const conf = read('docker/nginx.conf');
    const types = conf.match(/^\s*types\s*\{([\s\S]*?)\}/m);
    expect(types).not.toBeNull();
    const extensions = types![1]
      .split('\n')
      .map((l) => l.replace(/#.*/, '').trim())
      .filter(Boolean)
      .flatMap((l) => l.replace(/;$/, '').split(/\s+/).slice(1));
    expect(extensions).not.toContain('wasm');
    expect(extensions).toEqual(expect.arrayContaining(['glb', 'czml', 'geojson']));
  });
});
