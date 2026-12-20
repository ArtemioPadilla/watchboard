import { describe, it, expect } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import {
  fetchGkgStream,
  gkgFileUrls,
  parseGkgCsv,
  parseLastUpdate,
  pickGkgCandidates,
  stampToMs,
  unzipFirstEntry,
  MIN_GDELT_SCORE,
  type GkgRow,
} from './gdelt-gkg';

/** A one-entry zip as GDELT ships them: deflated, sizes in the central directory. */
function makeZip(name: string, content: string, method: 0 | 8 = 8): Buffer {
  const raw = Buffer.from(content, 'utf8');
  const data = method === 8 ? deflateRawSync(raw) : raw;
  const nameBuf = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(method, 8);
  // Sizes left 0 here, as a data-descriptor archive does: the reader must use the central directory.
  local.writeUInt16LE(nameBuf.length, 26);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(method, 10);
  cd.writeUInt32LE(data.length, 20);
  cd.writeUInt32LE(raw.length, 24);
  cd.writeUInt16LE(nameBuf.length, 28);
  cd.writeUInt32LE(0, 42);
  const cdOffset = local.length + nameBuf.length + data.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length + nameBuf.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([local, nameBuf, data, cd, nameBuf, eocd]);
}

/** One GKG 2.1 row (27 tab-separated columns). */
function gkgRow(o: { date: string; domain: string; url: string; title: string; themes?: string; lang?: string }): string {
  const c = Array.from({ length: 27 }, () => '');
  c[0] = `${o.date}-1`;
  c[1] = o.date;
  c[2] = '1';
  c[3] = o.domain;
  c[4] = o.url;
  c[7] = o.themes ?? 'KILL;ARMEDCONFLICT;';
  c[25] = o.lang ? `srclc:${o.lang};eng:GT-${o.lang.toUpperCase()} 1.0` : '';
  c[26] = `<PAGE_LINKS>x</PAGE_LINKS><PAGE_TITLE>${o.title}</PAGE_TITLE>`;
  return c.join('\t');
}

describe('gdelt-gkg', () => {
  it('reads the GKG file and its time from lastupdate.txt (English and translated)', () => {
    const txt =
      '36820 6eb3 http://data.gdeltproject.org/gdeltv2/20261220054500.export.CSV.zip\n' +
      '36625 ff8a http://data.gdeltproject.org/gdeltv2/20261220054500.mentions.CSV.zip\n' +
      '1783033 1cde http://data.gdeltproject.org/gdeltv2/20261220054500.gkg.csv.zip\n';
    expect(parseLastUpdate(txt)).toEqual({ url: 'http://data.gdeltproject.org/gdeltv2/20261220054500.gkg.csv.zip', stamp: '20261220054500' });
    expect(parseLastUpdate('1 x http://data.gdeltproject.org/gdeltv2/20261220053000.translation.gkg.csv.zip')?.stamp).toBe('20261220053000');
    expect(parseLastUpdate('Your search was not valid')).toBeNull();
    expect(stampToMs('20261220054500')).toBe(Date.parse('2026-12-20T05:45:00Z'));
  });

  it('lists the quarter-hour files back to the window start, newest first, capped', () => {
    const latest = 'http://data.gdeltproject.org/gdeltv2/20261220054500.gkg.csv.zip';
    const urls = gkgFileUrls(latest, '20261220054500', new Date('2026-12-20T05:10:00Z'), 8);
    // lastupdate.txt lists http:// URLs, which answer 301 to https://.
    expect(urls).toEqual([
      'https://data.gdeltproject.org/gdeltv2/20261220054500.gkg.csv.zip',
      'https://data.gdeltproject.org/gdeltv2/20261220053000.gkg.csv.zip',
      'https://data.gdeltproject.org/gdeltv2/20261220051500.gkg.csv.zip',
      'https://data.gdeltproject.org/gdeltv2/20261220050000.gkg.csv.zip',
    ]);
    expect(gkgFileUrls(latest, '20261220054500', new Date('2026-12-19T00:00:00Z'), 8)).toHaveLength(8);
  });

  it('unzips deflated and stored entries using the central directory sizes', () => {
    expect(unzipFirstEntry(makeZip('a.csv', 'hello\tworld\n')).toString()).toBe('hello\tworld\n');
    expect(unzipFirstEntry(makeZip('a.csv', 'stored', 0)).toString()).toBe('stored');
    expect(() => unzipFirstEntry(Buffer.from('not a zip'))).toThrow(/end of central directory/);
  });

  it('parses titled rows with their date, URL, domain, themes and language; skips untitled and malformed rows', () => {
    const csv = [
      gkgRow({ date: '20261220054500', domain: 'apnews.com', url: 'https://apnews.com/a', title: 'Israeli forces kill 11 in Gaza &amp; cold deaths rise' }),
      gkgRow({ date: '20261220054500', domain: 'x.com', url: 'https://x.com/b', title: '' }),
      gkgRow({ date: '20261220054500', domain: 'elpais.com', url: 'https://elpais.com/c', title: 'C&#xE1;rtel de Sinaloa: nueva ola de violencia', lang: 'spa' }),
      'short\tline',
    ].join('\n');
    const rows = parseGkgCsv(csv);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ timestamp: '2026-12-20T05:45:00.000Z', url: 'https://apnews.com/a', domain: 'apnews.com', title: 'Israeli forces kill 11 in Gaza & cold deaths rise' });
    expect(rows[0].themes).toEqual(['KILL', 'ARMEDCONFLICT']);
    expect(rows[1]).toMatchObject({ title: 'Cártel de Sinaloa: nueva ola de violencia', sourceLanguage: 'spa' });
  });

  it('keeps only routed rows above the score floor, one per URL and per syndicated headline, listed outlets first, capped', () => {
    const row = (url: string, title: string, ts = '2026-12-20T05:00:00.000Z'): GkgRow => ({ url, title, timestamp: ts, domain: new URL(url).hostname, themes: [] });
    const rows = [
      row('https://ghanamma.com/1', 'Nepal, Syria demand UN probe of Israeli strike – Ghanamma.com'),
      row('https://laosnews.net/1', 'Nepal, Syria demand UN probe of Israeli strike'),
      row('https://apnews.com/1', 'Syria demands UN probe after strike kills peacekeepers'),
      row('https://local.example/1', 'Banbury police to hold drop-in'),
      row('https://apnews.com/1', 'Syria demands UN probe after strike kills peacekeepers'),
    ];
    const route = (r: GkgRow) => ({
      tracker: r.url.includes('local') ? 'papua-riots-2026' : 'syria',
      score: r.url.includes('local') ? MIN_GDELT_SCORE - 0.08 : 0.5,
      known: r.url.includes('apnews'),
    });
    const picked = pickGkgCandidates(rows, route, 10);
    expect(picked.map((p) => p.row.url)).toEqual(['https://apnews.com/1', 'https://ghanamma.com/1']);
    expect(pickGkgCandidates(rows, route, 1)).toHaveLength(1);
    expect(pickGkgCandidates(rows, () => ({ tracker: null, score: 1, known: true }))).toEqual([]);
  });

  it('fetches the newest files of a stream; a missing quarter hour is skipped, not fatal', async () => {
    const zip = makeZip('20261220054500.gkg.csv', gkgRow({ date: '20261220054500', domain: 'apnews.com', url: 'https://apnews.com/a', title: 'Ukraine says Russian drones hit Kharkiv power plant' }));
    const calls: string[] = [];
    const fetchImpl = async (url: string) => {
      calls.push(url);
      if (url.endsWith('lastupdate.txt')) return new Response('1 x http://data.gdeltproject.org/gdeltv2/20261220054500.gkg.csv.zip\n');
      if (url.includes('20261220054500')) return new Response(new Uint8Array(zip));
      return new Response('nope', { status: 404 });
    };
    const r = await fetchGkgStream({
      lastUpdateUrl: 'http://data.gdeltproject.org/gdeltv2/lastupdate.txt',
      since: new Date('2026-12-20T05:20:00Z'),
      maxFiles: 8,
      budgetMs: 10_000,
      fetchImpl: fetchImpl as never,
    });
    expect(calls).toHaveLength(4); // lastupdate + 05:45, 05:30, 05:15
    expect(r.files).toEqual({ attempted: 3, ok: 1 });
    expect(r.failed.map((f) => f.reason)).toEqual(['HTTP 404', 'HTTP 404']);
    expect(r.rows.map((x) => x.title)).toEqual(['Ukraine says Russian drones hit Kharkiv power plant']);
  });

  it('fails the stream when lastupdate.txt does not answer', async () => {
    await expect(fetchGkgStream({
      lastUpdateUrl: 'http://data.gdeltproject.org/gdeltv2/lastupdate.txt',
      since: new Date(), maxFiles: 2, budgetMs: 1_000,
      fetchImpl: (async () => new Response('down', { status: 503 })) as never,
    })).rejects.toThrow(/lastupdate HTTP 503/);
  });
});
