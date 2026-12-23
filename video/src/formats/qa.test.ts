import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { layoutProblems, mediaProblems, parseLoudness, qaLines, sampleTimes, type MediaFacts, type TextBox } from './qa';
import { SFX, passSamples, tickSamples, wav } from './sfx';
import { kickerScale, kpiMeta } from './beats';
import { TRACKER_NAMES_ES } from '../../../src/lib/tracker-names-es';

const box = (over: Partial<TextBox> = {}, x = 100, y = 400, w = 300, h = 40): TextBox => ({
  text: 'Some text', lines: [{ x, y, w, h }], layer: 'ui', fontSize: 30, color: [255, 255, 255], opacity: 1, clipped: false, behind: [10, 12, 20], ...over,
});
const rules = (b: TextBox[], level = 'error') => layoutProblems(b).filter((p) => p.level === level).map((p) => p.rule);

describe('layoutProblems', () => {
  it('passes a text inside the free area', () => expect(layoutProblems([box()])).toEqual([]));

  // Every brief with a KPI drew its source line at y 1415-1437 until 2026-12-22.
  it("fails a text under the apps' buttons, off the frame, or cut by its container", () => {
    expect(rules([box({}, 98, 1415, 323, 22)])).toEqual(['safe-zone']);
    expect(rules([box({}, 900, 400, 300, 40)])).toEqual(['cut-off']);
    expect(rules([box({ clipped: true })])).toEqual(['cut-off']);
  });

  it('only warns about a place label near the edge, which moves with the map', () => {
    expect(rules([box({ layer: 'map' }, 900, 400, 300, 40)])).toEqual([]);
    expect(rules([box({ layer: 'map' }, 900, 400, 300, 40)], 'warning')).toEqual(['cut-off']);
  });

  it('fails two texts on top of each other, not a decorative mark or a text still fading in', () => {
    expect(rules([box(), box({ text: 'Another' }, 150, 410)])).toEqual(['overlap']);
    expect(rules([box(), box({ text: '“' }, 150, 410)])).toEqual([]);
    expect(rules([box(), box({ text: 'Another', opacity: 0.3 }, 150, 410)])).toEqual([]);
    expect(rules([box(), box({ text: 'Another' }, 100, 460)])).toEqual([]);
  });

  // Published on 2026-12-23: "SERBIA", the label's second line, 3 px into the headline, 2 % of the label's area.
  it('fails a second line that only grazes the text below it', () => {
    const label = box({ text: 'EXPLOSIONES EN FÁBRICA DE SERBIA', lines: [{ x: 114, y: 282, w: 470, h: 26 }, { x: 114, y: 319, w: 113, h: 26 }] });
    expect(rules([label, box({ text: 'Sube a 20 el saldo' }, 84, 342, 682, 63)])).toEqual(['overlap']);
    expect(rules([box({ text: 'CUBA' }, 114, 282, 70, 26), box({ text: 'Sube a 20 el saldo' }, 84, 342, 682, 63)])).toEqual([]);
  });

  it('keeps the row above the headline on one line for every tracker name', () => {
    const free = 866; // theme.ts SAFE
    const width = (l: string, r: string) => (l.length + r.length) * 18.8 * kickerScale(l, r, free) + 14 + 48;
    for (const name of Object.values(TRACKER_NAMES_ES)) {
      expect(width(name, '2/3 · 22 DIC'), name).toBeLessThanOrEqual(free);
      expect(width(`${name} · EXPLICADO`, '22 DIC'), name).toBeLessThanOrEqual(free);
    }
    expect(kickerScale('CUBA', '3/3 · 22 DIC', free)).toBe(1);
  });

  it('fails a text nobody can read against what is behind it', () => {
    expect(rules([box({ color: [40, 44, 55] })])).toEqual(['contrast']);
    expect(rules([box({ color: [82, 86, 96] })], 'warning')).toEqual(['contrast']);
  });
});

describe('mediaProblems', () => {
  const good: MediaFacts = { duration: 43.2, expected: 43.1, bytes: 10e6, bright: Array(80).fill(200), fps: 2, lufs: -14.2, truePeak: -1.4, voice: [{ chars: 170, seconds: 11, rms: -20 }] };
  const found = (over: Partial<MediaFacts>) => mediaProblems({ ...good, ...over }).map((p) => p.rule);

  it('passes a sound file', () => expect(mediaProblems(good)).toEqual([]));

  // The English cut handed to the check with the Spanish plan (4 s longer) passed.
  it("fails a file that does not last what its plan does", () => {
    expect(found({ expected: 47.2 })).toEqual(['duration']);
    expect(found({ duration: NaN })).toContain('duration');
  });

  it('fails a black stretch, also at the end, and a file no frame could be read from', () => {
    expect(found({ bright: [...Array(40).fill(200), 5, 5, ...Array(40).fill(200)] })).toEqual(['black']);
    expect(found({ bright: [...Array(40).fill(200), 5, 5] })).toEqual(['black']);
    expect(found({ bright: [] })).toEqual(['black']);
  });

  it('fails loudness off target or not measured, a silent voice and a cut one', () => {
    expect(found({ lufs: -22 })).toEqual(['loudness']);
    expect(found({ lufs: null })).toEqual(['loudness']);
    expect(found({ truePeak: 0.4 })).toEqual(['loudness']);
    expect(found({ voice: [{ chars: 170, seconds: 11, rms: -70 }] })).toEqual(['voice']);
    expect(found({ voice: [{ chars: 170, seconds: 2, rms: -20 }] })).toEqual(['voice']);
  });

  it('reads the summary ffmpeg prints last', () => {
    const log = 'I: -30.0 LUFS\nSummary:\n\n  Integrated loudness:\n    I:         -14.1 LUFS\n  True peak:\n    Peak:       -1.5 dBFS\n';
    expect(parseLoudness(log)).toEqual({ lufs: -14.1, truePeak: -1.5 });
    expect(parseLoudness('nothing')).toEqual({ lufs: null, truePeak: null });
  });
});

describe('qaLines', () => {
  it('says one problem once, with the frames it is on', () => {
    const p = { level: 'error' as const, rule: 'overlap', text: '"a" and "b" overlap' };
    expect(qaLines('brief', [{ t: 3, problems: [p] }, { t: 5, problems: [p] }])).toEqual(['**brief**: ❌ 1 problem', '- ❌ overlap: "a" and "b" overlap (at 3.0 s, 5.0 s)']);
    expect(qaLines('brief', [{ t: 3, problems: [] }])).toEqual(['**brief**: ✅ passed']);
  });

  it('samples inside the slot, in order', () => {
    for (const [a, b] of [[0, 3], [10, 25]]) {
      const t = sampleTimes(a, b);
      expect(t).toEqual([...t].sort((x, y) => x - y));
      expect(t[0]).toBeGreaterThan(a);
      expect(t[2]).toBeLessThan(b);
    }
  });
});

describe('sounds', () => {
  it('are the same every run, short, unclipped, and end on silence', () => {
    for (const make of [tickSamples, passSamples]) {
      const x = make();
      expect(make()).toEqual(x);
      expect(x.length / SFX.rate).toBeLessThan(0.6);
      expect(Math.max(...x.map(Math.abs))).toBeLessThanOrEqual(0.9001);
      expect(Math.abs(x[x.length - 1])).toBe(0);
    }
  });

  it('are written as 16-bit mono WAV', () => {
    const b = Buffer.from(wav(tickSamples()));
    expect([b.toString('ascii', 0, 4), b.toString('ascii', 8, 16)]).toEqual(['RIFF', 'WAVEfmt ']);
    expect(b.readUInt32LE(24)).toBe(SFX.rate);
    expect(b.readUInt32LE(40)).toBe(b.length - 44);
  });
});

describe('kpiMeta', () => {
  it('keeps one line: the source without its parentheses, else the date alone', () => {
    expect(kpiMeta('OCHA (Dec 20, 2026)', 'as of DEC 20', 600)).toBe('OCHA · as of DEC 20');
    expect(kpiMeta('Gaza medical sources via WAFA', 'as of DEC 20', 400)).toBe('as of DEC 20');
    expect(kpiMeta(undefined, undefined, 400)).toBe('');
  });
});

it('the workflow posts nothing before the check has passed', () => {
  const yml = readFileSync(join(__dirname, '../../../.github/workflows/video-formats.yml'), 'utf8');
  const steps = yml.split(/\n      - name: /).slice(1);
  const at = (name: string) => steps.findIndex((s) => s.startsWith(name));
  const posting = steps.flatMap((s, i) => (/post-video-social\.ts "|telegram-video-post\.ts "|host-release-asset\.ts/.test(s.replace(/^\s*#.*$/gm, '')) ? [i] : []));
  expect(posting.length).toBe(4);
  for (const i of posting) {
    expect(i).toBeGreaterThan(at('Check the video'));
    expect(steps[i]).toMatch(/\n        if: .*(steps\.qa\.outputs\.ok == 'true'|steps\.es_cut\.outputs\.file != '')/);
  }
  expect(steps[at('Make the Spanish cut')]).toContain("steps.qa.outputs.ok == 'true'");
});
