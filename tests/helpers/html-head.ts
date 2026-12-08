/** Minimal <head> readers for SEO assertions on rendered or built HTML. */

export function head(html: string): string {
  const end = html.indexOf('</head>');
  return end === -1 ? html : html.slice(0, end);
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([a-zA-Z:-]+)\s*=\s*"([^"]*)"/g)) out[m[1].toLowerCase()] = m[2];
  return out;
}

function tags(html: string, name: 'link' | 'meta'): Record<string, string>[] {
  return [...head(html).matchAll(new RegExp(`<${name}\\b[^>]*>`, 'gi'))].map((m) => attrs(m[0]));
}

export function canonicals(html: string): string[] {
  return tags(html, 'link').filter((a) => a.rel === 'canonical').map((a) => a.href);
}

export function hreflangs(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of tags(html, 'link')) if (a.rel === 'alternate' && a.hreflang) out[a.hreflang] = a.href;
  return out;
}

export function robots(html: string): string | undefined {
  return tags(html, 'meta').find((a) => a.name === 'robots')?.content;
}

export function title(html: string): string | undefined {
  return head(html).match(/<title>([^<]*)<\/title>/)?.[1];
}

/** The full hreflang set expected on a localized route (`/` or `/{slug}/`). */
export function fullHreflangSet(site: string, path: string): Record<string, string> {
  const p = path === '/' ? '' : path.replace(/^\//, '');
  return {
    en: `${site}/${p}`,
    es: `${site}/es/${p}`,
    fr: `${site}/fr/${p}`,
    pt: `${site}/pt/${p}`,
    'x-default': `${site}/${p}`,
  };
}
