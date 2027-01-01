/** The Spanish narrator: what tts_qwen.py accepts as read, its word times, and what happens without it. */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { QWEN, WHISPER } from './pinned';

const DIR = import.meta.dirname;
/** Runs an expression with tts_qwen.py's functions (standard library only). */
const py = (expr: string, arg: unknown = null) =>
  JSON.parse(execFileSync('python3', ['-I', '-c', `import json,sys;sys.path.insert(0,sys.argv[1]);from tts_qwen import *;x=json.loads(sys.argv[2]);print(json.dumps(${expr}))`, DIR, JSON.stringify(arg)], { encoding: 'utf8' }));

describe('tts_qwen.py', () => {
  it('says figures as words', () => {
    expect(py('[words_of(n) for n in x]', [0, 16, 31, 100, 141, 1000, 2026, 4568, 74944, 1_000_000, 8_680_000])).toEqual([
      'cero', 'dieciseis', 'treinta y uno', 'cien', 'ciento cuarenta y uno', 'mil', 'dos mil veintiseis', 'cuatro mil quinientos sesenta y ocho',
      'setenta y cuatro mil novecientos cuarenta y cuatro', 'un millon', 'ocho millones seiscientos ochenta mil',
    ]);
  });

  it('takes the same figure written two ways as read', () => {
    for (const [a, b] of [['4,568 muertos', 'cuatro mil quinientos sesenta y ocho muertos'], ['51.7 %', '51,7 por ciento'], ['74944 personas', '74.944 personas'], ['Hezbolá', 'hezbola']]) {
      expect(py('heard(x[0], x[1])', [a, b]), `${a} / ${b}`).toBe(1);
    }
  });

  it('refuses a line with a part missing or added', () => {
    const line = 'El ejército de Israel dice que atacó un cargamento de armas destinado a Hezbolá en Trípoli, Líbano.';
    expect(py('heard(x, x[:60]) < HEARD', line)).toBe(true);
    expect(py('heard(x, x + " y luego otra cosa que nadie escribió") < HEARD', line)).toBe(true);
    expect(py('heard(x, x.replace("Trípoli", "Tripolí")) >= HEARD', line)).toBe(true);
  });

  it('gives every written word a time, in order, inside the line', () => {
    const words = py('word_times(x[0], x[1], 4.0)', ['Hungría: 4,568 votos en 16 años.', [['Hungría', 0.0], ['cuatro', 0.9], ['mil', 1.1], ['votos', 2.0], ['en', 2.4], ['dieciséis', 2.6], ['años', 3.3]]]) as { w: string; s: number; e: number }[];
    expect(words.map((w) => w.w)).toEqual(['Hungría:', '4,568', 'votos', 'en', '16', 'años.']);
    expect(words[1].s).toBe(0.9);
    expect(words[2].s).toBe(2);
    words.forEach((w, i) => {
      expect(w.e).toBeGreaterThan(w.s);
      if (i) expect(w.s).toBe(words[i - 1].e);
    });
    expect(words.at(-1)!.e).toBe(4);
  });
});

describe('the narrator in the workflow', () => {
  const wf = readFileSync(join(DIR, '../../../.github/workflows/video-formats.yml'), 'utf8');
  it('has his sample and its text in the repository', () => {
    expect(existsSync(join(DIR, 'voices/es-narrator.wav'))).toBe(true);
    expect(readFileSync(join(DIR, 'voices/es-narrator.txt'), 'utf8').trim()).not.toBe('');
  });
  it('pins every file to a revision, and the cache key names both', () => {
    for (const p of [...QWEN, ...WHISPER]) expect(p.url).toMatch(/\/resolve\/[0-9a-f]{40}\//);
    const rev = (u: string) => u.match(/\/resolve\/([0-9a-f]{8})/)![1];
    const keys = [...wf.matchAll(/key: (video-formats-narrator-\S+)/g)].map((m) => m[1]);
    expect(keys).toHaveLength(2);
    for (const k of keys) {
      expect(k).toContain(rev(QWEN[0].url));
      expect(k).toContain(rev(WHISPER[0].url));
    }
  });
  it('tells the private chat when the substitute voice was used', () => {
    expect(wf).toMatch(/steps\.es_cut\.outputs\.fallback != ''/);
    expect(wf).toContain('went out with the substitute voice');
  });
});
