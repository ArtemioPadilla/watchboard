import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { compareDesign, countDesign, measureDesign, undefinedTokens, type DesignBaseline } from '../scripts/lib/design-rules';

const css = fs.readFileSync('src/styles/global.css', 'utf8');
const root = css.match(/:root\s*\{([^}]*)\}/)![1];
const token = (name: string) => root.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1].trim();
const design = fs.readFileSync('DESIGN.md', 'utf8');
const front = design.split('---')[1];
const stated = (name: string) => front.match(new RegExp(`^\\s+${name}: "([^"]+)"`, 'm'))?.[1];

describe('DESIGN.md', () => {
  it('states the colours and corners the site uses', () => {
    const same: Record<string, string> = {
      background: 'bg-primary', surface: 'bg-secondary', 'surface-raised': 'bg-card', 'surface-hover': 'bg-card-hover',
      outline: 'border', 'outline-strong': 'border-light', 'on-background': 'text-primary', 'on-background-muted': 'text-secondary',
      here: 'accent-amber', alert: 'accent-red', live: 'accent-green', link: 'accent-blue',
      mark: 'radius-mark', panel: 'radius-panel', pill: 'radius-pill',
    };
    for (const [name, t] of Object.entries(same)) expect([name, stated(name)]).toEqual([name, token(t)]);
  });

  it('states the five sizes', () => {
    const sizes = [...front.matchAll(/^\s+(\w+): \{ fontFamily: "([^"]+)", fontSize: "([^"]+)"/gm)].map((m) => [m[1], m[3]]);
    expect(sizes).toHaveLength(5);
    for (const [name, size] of sizes) expect([name, size]).toEqual([name, token(`size-${name}`)]);
  });

  it('names only tokens that exist', () => {
    const named = [...design.matchAll(/`(--[a-z0-9-]+)`/g)].map((m) => m[1].slice(2));
    expect(named.length).toBeGreaterThan(10);
    expect(named.filter((n) => !token(n))).toEqual([]);
  });
});

describe('a panel over a map', () => {
  it('is never fully opaque: Chromium would stop drawing the globe under one that scrolls', () => {
    const alpha = Number(token('panel-solid')!.match(/^rgba\([^)]*,\s*([\d.]+)\)$/)?.[1]);
    expect(alpha).toBeGreaterThan(0.95);
    expect(alpha).toBeLessThan(1);
  });
});

describe('the design rules', () => {
  it('count what they say', () => {
    expect(countDesign("a { color: #fff; background: rgba(0, 0, 0, .5); font-family: 'JetBrains Mono', monospace; text-transform: uppercase; transition: all .2s }"))
      .toEqual({ colors: 2, mono: 1, uppercase: 1, transitionAll: 1 });
    expect(countDesign("<i style={{ color: '#12345678', textTransform: 'uppercase', transition: 'all 0.2s', fontFamily: 'monospace' }}>&#9654;</i>"))
      .toEqual({ colors: 1, mono: 1, uppercase: 1, transitionAll: 1 });
  });

  it('do not count tokens, comments, anchors or entities', () => {
    const clean = ':root { --x: #fff; } /* #abc */ .a { color: var(--x); transition: color .2s; } <a href="/map#add">&#8594;</a>\n// was #000\n';
    expect(countDesign(clean)).toEqual({ colors: 0, mono: 0, uppercase: 0, transitionAll: 0 });
  });

  it('read only tokens somebody sets', () => {
    expect(undefinedTokens(["a { font: 600 var(--size-heading)/1.2 var(--here); gap: var(--gone, 4px); } :root { --here: x; }"])).toEqual(['--size-heading']);
    const files = (fs.readdirSync('src', { recursive: true }) as string[]).filter((f) => /\.(css|astro|tsx?)$/.test(f) && !/\.test\.tsx?$/.test(f));
    expect(undefinedTokens(files.map((f) => fs.readFileSync(`src/${f}`, 'utf8')))).toEqual([]);
  });

  it('are kept: no file goes over what design-baseline.json allows', () => {
    const baseline = JSON.parse(fs.readFileSync('design-baseline.json', 'utf8')) as DesignBaseline;
    // Over? Use the tokens in DESIGN.md. A colour of the data belongs in src/lib/.
    expect(compareDesign(measureDesign(), baseline).over).toEqual([]);
  });
});
