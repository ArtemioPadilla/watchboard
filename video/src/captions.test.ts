import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  alignmentToWords,
  assColor,
  assTime,
  breakLines,
  buildCaptionPages,
  escapeAssText,
  estimateWidthPx,
  fitToVideo,
  isAlignment,
  joinSpokenDomain,
  paginate,
  toAss,
  DEFAULT_MAX_CHARS_PER_LINE,
  type Alignment,
  type CaptionWord,
} from './captions.js';
import { checkPages, parseCliArgs } from './build-captions.js';

/**
 * A synthetic `/with-timestamps` alignment: every character takes `cps`
 * seconds, a `<break time="Xs" />` tag is echoed character by character and
 * its pause is added after it — the less convenient of the two ways the API
 * may treat tags, so the parser is tested against it.
 */
function align(text: string, cps = 0.07): Alignment {
  const characters: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  let t = 0;
  const re = /<break time="([\d.]+)s"\s*\/>/g;
  let last = 0;
  const push = (s: string, step: number) => {
    for (const c of s) {
      characters.push(c);
      starts.push(Number(t.toFixed(3)));
      t += step;
      ends.push(Number(t.toFixed(3)));
    }
  };
  for (const m of text.matchAll(re)) {
    push(text.slice(last, m.index), cps);
    push(m[0], 0);
    t += Number(m[1]);
    last = m.index! + m[0].length;
  }
  push(text.slice(last), cps);
  return { characters, character_start_times_seconds: starts, character_end_times_seconds: ends };
}

const SCRIPT =
  'Saudi Coalition Airstrikes Hit Four Provinces. <break time="0.6s" />' +
  'First Gerbera Drone Crashes Near Cernița. <break time="0.6s" />' +
  'FBI Confirms Cybersecurity Incident. <break time="0.7s" />' +
  'These and 122 more, with full timelines and sources, at watchboard dot dev.';

const words = (...spec: Array<[string, number, number]>): CaptionWord[] =>
  spec.map(([text, startMs, endMs]) => ({ text, startMs, endMs }));

describe('alignment → words', () => {
  it('starts each word at its first character and ends it at its last', () => {
    const w = alignmentToWords(align('Hit Four', 0.1));
    expect(w).toEqual([
      { text: 'Hit', startMs: 0, endMs: 300 },
      { text: 'Four', startMs: 400, endMs: 800 },
    ]);
  });

  it('never shows a <break> tag, whether or not the API echoes its characters', () => {
    const echoed = alignmentToWords(align(SCRIPT));
    const texts = echoed.map((w) => w.text);
    expect(texts.join(' ')).not.toMatch(/break|time=|<|>/);
    expect(texts).toContain('Provinces.');
    expect(texts).toContain('First');

    // The other way: tags stripped from the alignment altogether.
    const plain = SCRIPT.replace(/<break[^>]*>/g, '');
    expect(alignmentToWords(align(plain)).map((w) => w.text)).toEqual(texts);
  });

  it('keeps accents and glues stray punctuation to the word before', () => {
    const w = alignmentToWords(align('Cernița <break time="0.5s" />. Next'));
    expect(w.map((x) => x.text)).toEqual(['Cernița.', 'Next']);
  });

  it('adds the lead-in the mix delays the voice by', () => {
    const raw = alignmentToWords(align(SCRIPT));
    const delayed = alignmentToWords(align(SCRIPT), 3000);
    expect(delayed[0].startMs).toBe(3000);
    delayed.forEach((w, i) => {
      expect(w.startMs - raw[i].startMs).toBe(3000);
      expect(w.endMs - raw[i].endMs).toBe(3000);
    });
  });

  it('rejects alignments whose arrays disagree or carry no time', () => {
    const a = align('Hi there');
    expect(isAlignment(a)).toBe(true);
    expect(isAlignment({ ...a, character_end_times_seconds: a.character_end_times_seconds.slice(1) })).toBe(false);
    expect(isAlignment({ ...a, character_start_times_seconds: a.characters.map(() => Number.NaN) })).toBe(false);
    expect(isAlignment({ characters: [], character_start_times_seconds: [], character_end_times_seconds: [] })).toBe(false);
    expect(isAlignment(null)).toBe(false);
    expect(isAlignment('nope')).toBe(false);
  });
});

describe('the spoken address reads as one on screen', () => {
  it('joins "watchboard dot dev" and "watchboard punto dev"', () => {
    for (const dot of ['dot', 'punto']) {
      const w = joinSpokenDomain(words(['at', 0, 100], ['watchboard', 200, 600], [dot, 700, 800], ['dev.', 900, 1100]));
      expect(w).toEqual(words(['at', 0, 100], ['watchboard.dev.', 200, 1100]));
    }
  });

  it('leaves the words alone when they are not the address', () => {
    const w = words(['watchboard', 0, 100], ['is', 200, 300], ['dev', 400, 500]);
    expect(joinSpokenDomain(w)).toEqual(w);
  });
});

describe('line breaking', () => {
  it('fills lines up to the limit without splitting a word', () => {
    const w = words(['Saudi', 0, 1], ['Coalition', 2, 3], ['Airstrikes', 4, 5], ['Hit', 6, 7]);
    const lines = breakLines(w, 20).map((l) => l.map((x) => x.text).join(' '));
    expect(lines).toEqual(['Saudi Coalition', 'Airstrikes Hit']);
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(20);
  });

  it('gives a word longer than a line a line of its own', () => {
    const w = words(['A', 0, 1], ['Moldova-Transnistria-Gagauzia', 2, 3], ['B', 4, 5]);
    expect(breakLines(w, 20).map((l) => l.map((x) => x.text))).toEqual([['A'], ['Moldova-Transnistria-Gagauzia'], ['B']]);
  });
});

describe('pages', () => {
  const pages = buildCaptionPages({ alignment: align(SCRIPT), delayMs: 3000, videoSeconds: 23.06 });

  it('never has more than two lines of at most the line length (except one long word)', () => {
    expect(pages.length).toBeGreaterThan(3);
    for (const p of pages) {
      expect(p.lines.length).toBeLessThanOrEqual(2);
      for (const l of p.lines) {
        const s = l.map((w) => w.text).join(' ');
        if (l.length > 1) expect(s.length).toBeLessThanOrEqual(DEFAULT_MAX_CHARS_PER_LINE);
      }
    }
  });

  it('leaves no word orphaned on a page of its own', () => {
    // Greedy filling gave "Saudi Coalition / Airstrikes Hit Four" + "Provinces."
    for (const p of pages) expect(p.lines.flat().length, JSON.stringify(p.lines)).toBeGreaterThan(1);
    expect(pages.map((p) => p.lines.map((l) => l.map((w) => w.text).join(' ')).join(' / '))).toContain('Hit Four Provinces.');
  });

  it('keeps every word, in order, exactly once', () => {
    const shown = pages.flatMap((p) => p.lines.flat().map((w) => w.text)).join(' ');
    expect(shown).toBe(
      'Saudi Coalition Airstrikes Hit Four Provinces. First Gerbera Drone Crashes Near Cernița. ' +
        'FBI Confirms Cybersecurity Incident. These and 122 more, with full timelines and sources, at watchboard.dev.',
    );
  });

  it('never puts two headlines on one page', () => {
    for (const p of pages) {
      const text = p.lines.flat().map((w) => w.text);
      // A sentence end may only be the last word of its page.
      text.slice(0, -1).forEach((t) => expect(t).not.toMatch(/[.!?]$/));
    }
  });

  it('starts no caption before the voice and ends none after the video', () => {
    expect(pages[0].startMs).toBe(3000);
    expect(pages[pages.length - 1].endMs).toBeLessThanOrEqual(23060);
    expect(checkPages(pages, 3000, 23.06)).toBeNull();
  });

  it('shows each caption while its words are heard, and one page at a time', () => {
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      const ws = p.lines.flat();
      expect(p.startMs).toBe(ws[0].startMs);
      expect(p.endMs).toBeGreaterThanOrEqual(Math.min(ws[ws.length - 1].endMs, 23060));
      if (i > 0) expect(p.startMs).toBeGreaterThanOrEqual(pages[i - 1].endMs);
    }
  });

  it('follows a shorter lead-in too', () => {
    const short = buildCaptionPages({ alignment: align(SCRIPT), delayMs: 2000, videoSeconds: 18.05 });
    expect(short[0].startMs).toBe(2000);
    expect(short[short.length - 1].endMs).toBeLessThanOrEqual(18050);
  });

  it('starts a new page at a pause even mid-sentence', () => {
    const p = paginate(words(['One', 0, 200], ['two', 300, 500], ['three', 1200, 1400]));
    expect(p.map((x) => x.lines.flat().map((w) => w.text).join(' '))).toEqual(['One two', 'three']);
    expect(p[0].endMs).toBe(900); // held 400 ms after "two", before "three" at 1200
  });

  it('drops a page that would start in the last instant and clips the last one', () => {
    const p = paginate(words(['Early.', 0, 500], ['Late', 9900, 10200]));
    const fit = fitToVideo(p, 10000);
    expect(fit.map((x) => x.lines.flat()[0].text)).toEqual(['Early.']);
    expect(fitToVideo(paginate(words(['Long', 9000, 9800])), 10000)[0].endMs).toBe(10000);
  });

  it('checkPages names a caption before the voice or past the end', () => {
    const p = paginate(words(['Hi.', 1000, 1500]));
    expect(checkPages(p, 2000)).toMatch(/before the voice/);
    expect(checkPages(p, 0, 1.6)).toMatch(/past the video/);
    expect(checkPages([], 0)).toMatch(/no caption/);
  });
});

describe('the ASS file', () => {
  const pages = buildCaptionPages({ alignment: align(SCRIPT), delayMs: 3000, videoSeconds: 23.06 });

  it('formats times in centiseconds and colours as BGR', () => {
    expect(assTime(0)).toBe('0:00:00.00');
    expect(assTime(3005)).toBe('0:00:03.01');
    expect(assTime(83_456)).toBe('0:01:23.46');
    expect(assColor('#f0c060')).toBe('&H60C0F0&');
    expect(() => assColor('red')).toThrow();
  });

  it('cannot be steered by a headline', () => {
    expect(escapeAssText('a {\\b1} b\\N')).toBe('a (/b1) b/N');
  });

  it('is a 1080×1920 script with a top-centre, outlined, bold style', () => {
    const ass = toAss(pages);
    expect(ass).toMatch(/PlayResX: 1080\nPlayResY: 1920/);
    expect(ass).toMatch(/WrapStyle: 2/);
    const style = ass.split('\n').find((l) => l.startsWith('Style: Caption,'))!;
    const f = style.slice('Style: '.length).split(',');
    expect(f[1]).toBe('DejaVu Sans');
    expect(Number(f[2])).toBeGreaterThanOrEqual(60); // large
    expect(f[7]).toBe('-1'); // bold
    expect(Number(f[16])).toBeGreaterThanOrEqual(4); // outline
    expect(f[18]).toBe('8'); // top centre
    // Clear of the top UI the players draw, above the slide's image card (40 %).
    expect(Number(f[21])).toBeGreaterThanOrEqual(250);
    expect(Number(f[21])).toBeLessThan(1920 * 0.4 - 2 * 90);
  });

  it('with highlight, colours each word in turn with no gap between events', () => {
    const ass = toAss(pages);
    const events = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
    const total = pages.reduce((n, p) => n + p.lines.flat().length, 0);
    expect(events).toHaveLength(total);
    for (const e of events) expect(e.match(/\{\\c&H60C0F0&\}/g)).toHaveLength(1);
    expect(events[0]).toContain('{\\c&H60C0F0&}Saudi{\\r} Coalition\\NAirstrikes');
    expect(events[0]).toMatch(/^Dialogue: 0,0:00:03\.00,/);
    // Within a page, each word's event ends where the next one starts.
    const t = (e: string, i: number) => e.split(',')[i];
    expect(t(events[0], 2)).toBe(t(events[1], 1));
  });

  it('without highlight, one event per page', () => {
    const events = toAss(pages, { highlight: false }).split('\n').filter((l) => l.startsWith('Dialogue:'));
    expect(events).toHaveLength(pages.length);
    expect(events.join('\n')).not.toContain('\\c&H');
  });

  it('shrinks a line too wide for the frame instead of running off it', () => {
    const scaleOf = (ass: string) => Number(/\{\\fscx(\d+)\\fscy\1\}/.exec(ass)?.[1] ?? 100);
    // One long compound name alone on its line.
    const long = scaleOf(toAss(paginate(words(['Moldova-Transnistria-Gagauzia-Conflict', 0, 900])), { highlight: false }));
    expect(long).toBeLessThan(100);
    expect(long).toBeGreaterThanOrEqual(50);
    // A line of capitals that fits the character limit but not the 900 px.
    expect(scaleOf(toAss(paginate(words(['WMWMWMWMWM', 0, 100], ['WMWMWMWMW', 200, 300])), { highlight: false }))).toBeLessThan(100);
    // An ordinary headline is left at full size.
    expect(toAss(pages, { highlight: false })).not.toContain('\\fscx');
  });

  it('estimates widths in the right order', () => {
    expect(estimateWidthPx('WMWMWMWMWM', 68)).toBeGreaterThan(estimateWidthPx('ABCDEFGHIK', 68));
    expect(estimateWidthPx('ABCDEFGHIK', 68)).toBeGreaterThan(estimateWidthPx('abcdeghkno', 68));
    expect(estimateWidthPx('These and 122 more,', 68)).toBeLessThan(900);
  });
});

describe('build-captions CLI', () => {
  it('parses its flags leniently, like the merge step reads the sidecar', () => {
    expect(parseCliArgs(['--alignment', 'a.json', '--out', 'c.ass', '--delay-ms', '3000', '--video-seconds', '23.06'])).toEqual({
      alignment: 'a.json', out: 'c.ass', delayMs: 3000, videoSeconds: 23.06, highlight: true,
    });
    expect(parseCliArgs(['--alignment', 'a', '--out', 'b', '--delay-ms', 'x', '--video-seconds', ''])).toMatchObject({ delayMs: 0, videoSeconds: undefined });
    expect(() => parseCliArgs(['--out', 'b'])).toThrow(/required/);
  });

  const cli = fileURLToPath(new URL('./build-captions.ts', import.meta.url));
  const run = (args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', cli, ...args], { encoding: 'utf8' });
  // No arguments is a usage error (exit 2) once tsx loads the script at all.
  const tsxAvailable = run([]).status === 2;

  it.skipIf(!tsxAvailable)('writes the ASS file from the narration sidecar, and nothing from a bad one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'captions-'));
    const good = join(dir, 'narration-en.mp3.alignment.json');
    writeFileSync(good, JSON.stringify({ text: SCRIPT, alignment: align(SCRIPT) }));
    const out = join(dir, 'captions-en.ass');
    const ok = run(['--alignment', good, '--delay-ms', '3000', '--video-seconds', '23.06', '--out', out]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(readFileSync(out, 'utf8')).toMatch(/^\[Script Info\]/);

    const bad = join(dir, 'bad.json');
    writeFileSync(bad, JSON.stringify({ alignment: { characters: ['a'] } }));
    const out2 = join(dir, 'never.ass');
    const r = run(['--alignment', bad, '--out', out2]);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/not an ElevenLabs alignment/);
    expect(existsSync(out2)).toBe(false);
  });

  it.skipIf(!tsxAvailable)('runs when reached through a symlink instead of exiting 0 having written nothing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'captions-link-'));
    const link = join(dir, 'build-captions.ts');
    symlinkSync(cli, link);
    const a = join(dir, 'a.json');
    writeFileSync(a, JSON.stringify({ alignment: align('Hello there.') }));
    const out = join(dir, 'c.ass');
    const r = spawnSync(process.execPath, ['--import', 'tsx', link, '--alignment', a, '--out', out], { encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(out)).toBe(true);
  });
});
