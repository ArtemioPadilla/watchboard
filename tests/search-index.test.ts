/**
 * The index of the site as Pagefind makes it with `pagefind.yml`, on a few
 * small pages built with the classes of the real ones, and what the search
 * page finds in it.
 */
import { gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as pagefind from 'pagefind';
import { parse } from 'yaml';

const { exclude_selectors: excludeSelectors } = parse(fs.readFileSync('pagefind.yml', 'utf8')) as { exclude_selectors: string[] };

describe('pagefind.yml', () => {
  it('every class it leaves out is one the site still has', () => {
    const src = execFileSync('git', ['grep', '-h', '-E', 'class|data-latest', '--', 'src/**/*.astro'], { encoding: 'utf8', maxBuffer: 64e6 });
    const names = excludeSelectors.flatMap((s) => [...s.matchAll(/[.[]([a-z][\w-]*)/g)].map((m) => m[1]));
    expect(names.length).toBeGreaterThan(20);
    expect(names.filter((n) => !new RegExp(`['"\\s]${n}[\\s'"=]`).test(src))).toEqual([]);
  });

  it('keeps what the page says and none of its labels', async () => {
    const { index } = await pagefind.createIndex({ excludeSelectors });
    const page = `<html lang="es"><body><a class="skip-link">Ir al contenido principal</a><div class="sh">Hoy Temas</div><main>
      <div class="event-main"><header><div class="event-badges">Diplomacia</div><h1>Sheinbaum recibe a Xi</h1><div class="event-meta">Compartir</div></header>
      <section class="event-detail"><p>Se vieron en Shenzhen.</p></section>
      <section class="event-why"><h2 id="w">Por qué importa</h2><p>Reabre el comercio.</p></section>
      <section class="event-how"><h2 id="h">Cómo lo sabemos</h2></section></div>
      <aside class="event-aside"><h2 id="l">Lo último en Sheinbaum</h2><h2 id="f">Seguir Sheinbaum</h2></aside>
      <div class="event-more">También en</div></main></body></html>`;
    await index!.addHTMLFile({ url: '/es/x/', content: page });
    const { files } = await index!.getFiles();
    await index!.deleteIndex();
    const text = gunzipSync(Buffer.from(files.find((f) => f.path.startsWith('fragment/'))!.content)).toString('utf8');
    const { content, anchors } = JSON.parse(text.slice(text.indexOf('{'))) as { content: string; anchors: { id: string }[] };
    expect(content.replace(/\s+/g, ' ').trim()).toBe('Sheinbaum recibe a Xi. Se vieron en Shenzhen. Reabre el comercio.');
    expect(anchors.map((a) => a.id)).toEqual([]);
  });
});
