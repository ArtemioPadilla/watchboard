/**
 * Link and image addresses in tracker data are http(s) (security audit
 * round 3, N11).
 *
 * `sources[].url`, `media[].url` and `media[].thumbnail` are written by
 * agents that read the web and rendered as `href` and `src` on every
 * surface. The schema took any string, so a `javascript:` address would have
 * passed validation and become the link behind a source name.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HttpUrlSchema, MediaItemSchema, SourceSchema, isHttpUrlOrEmpty } from '../src/lib/schemas';

// Built at run time so the file holds no address a scanner would take for a live one.
const js = ['java', 'script'].join('') + ':alert(1)';

describe('isHttpUrlOrEmpty', () => {
  it('accepts http and https, in any letter case, and the empty string (no link)', () => {
    for (const ok of ['https://www.reuters.com/world/x', 'http://example.org/a?b=c#d', 'HTTPS://EXAMPLE.ORG/', 'https://www.bnpb.go.id/storage/a b.jpeg', '']) {
      expect(isHttpUrlOrEmpty(ok), ok).toBe(true);
    }
  });

  it('refuses every other scheme, relative and protocol-relative addresses, and padded ones', () => {
    const bad = [js, js.toUpperCase(), ` ${js}`, `\t${js}`, 'java\nscript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:msgbox(1)', 'file:///etc/passwd', 'ftp://example.org/x', 'blob:https://example.org/1', '//example.org/x', '/local/path', 'example.org/x', ' https://example.org/', 'about:blank'];
    for (const v of bad) expect(isHttpUrlOrEmpty(v), JSON.stringify(v)).toBe(false);
  });
});

describe('the data schemas', () => {
  it('a source url must be http(s) when present', () => {
    expect(SourceSchema.safeParse({ name: 'Reuters', tier: 2, url: 'https://www.reuters.com/x' }).success).toBe(true);
    expect(SourceSchema.safeParse({ name: 'Reuters', tier: 2 }).success).toBe(true);
    expect(SourceSchema.safeParse({ name: 'Reuters', tier: 2, url: '' }).success).toBe(true);
    const r = SourceSchema.safeParse({ name: 'Reuters', tier: 2, url: js });
    expect(r.success).toBe(false);
    expect(r.error!.issues[0]).toMatchObject({ path: ['url'], message: 'must be an http(s) URL' });
  });

  it('a media url and its thumbnail must be http(s)', () => {
    const ok = { type: 'image', url: 'https://example.org/a.jpg', thumbnail: 'https://example.org/t.jpg' };
    expect(MediaItemSchema.safeParse(ok).success).toBe(true);
    expect(MediaItemSchema.safeParse({ type: 'image', url: 'https://example.org/a.jpg' }).success).toBe(true);
    expect(MediaItemSchema.safeParse({ ...ok, url: js }).success).toBe(false);
    expect(MediaItemSchema.safeParse({ ...ok, thumbnail: 'data:image/svg+xml,<svg onload=alert(1)>' }).success).toBe(false);
    expect(MediaItemSchema.safeParse({ ...ok, thumbnail: '/local.png' }).success).toBe(false);
    expect(HttpUrlSchema.safeParse(42).success).toBe(false);
  });
});

describe('the corpus', () => {
  it('holds no url or thumbnail the rule refuses (so the rule fails no file that passed before)', () => {
    const bad: string[] = [];
    let seen = 0;
    const walk = (v: unknown, key: string, file: string) => {
      if (Array.isArray(v)) {
        for (const x of v) walk(x, key, file);
      } else if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) walk(x, k, file);
      } else if ((key === 'url' || key === 'thumbnail') && typeof v === 'string') {
        seen++;
        if (!isHttpUrlOrEmpty(v)) bad.push(`${file}: ${key} = ${JSON.stringify(v).slice(0, 80)}`);
      }
    };
    const visit = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) visit(p);
        else if (e.name.endsWith('.json')) walk(JSON.parse(readFileSync(p, 'utf8')), '', p);
      }
    };
    visit('trackers');
    expect(bad).toEqual([]);
    expect(seen).toBeGreaterThan(50_000);
  }, 120_000);
});
