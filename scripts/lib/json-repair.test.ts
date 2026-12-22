import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { jsonErrorOffset, repairJson } from './json-repair';

const FIXTURE = readFileSync(join(__dirname, '../../tests/fixtures/broken-json/nato-meta-2026-12-21.json.txt'), 'utf8');

describe('repairJson', () => {
  it('closes the quote that cost the night of 2026-12-21 and changes nothing else', () => {
    expect(jsonErrorOffset(FIXTURE)).not.toBeNull();
    const r = repairJson(FIXTURE)!;
    expect(r.fixes.map((f) => f.kind)).toEqual(['close-string']);
    expect(r.text.length).toBe(FIXTURE.length + 1);
    const meta = JSON.parse(r.text);
    expect(meta.heroSubtitle).toMatch(/two new bases\.$/);
    expect(meta.heroHeadline).toBeTruthy();
  });

  it('leaves a valid file as it is, byte for byte', () => {
    const text = '{\n  "a": "x \\"y\\" z",\n  "b": [1, 2]\n}\n';
    expect(repairJson(text)).toEqual({ text, fixes: [] });
  });

  it.each([
    ['inner quotes', '{\n  "title": "The "Donroe" doctrine",\n  "b": 1\n}', { title: 'The "Donroe" doctrine', b: 1 }],
    ['inner quotes in the last value', '{\n  "b": 1,\n  "title": "He said "no"."\n}', { b: 1, title: 'He said "no".' }],
    ['trailing comma', '[\n  {"a": 1},\n  {"a": 2},\n]\n', [{ a: 1 }, { a: 2 }]],
    ['missing comma between objects', '[\n  {"a": 1}\n  {"a": 2}\n]', [{ a: 1 }, { a: 2 }]],
    ['missing comma between fields', '{\n  "a": "x"\n  "b": true\n  "c": 3\n}', { a: 'x', b: true, c: 3 }],
    ['raw tab', '{"a": "x\ty"}', { a: 'x\ty' }],
    ['unclosed id with a comma', '{\n  "id": "some-event-id,\n  "b": 1\n}', { id: 'some-event-id', b: 1 }],
    ['two slips in one file', '[\n  {"t": "Ends here.},\n  {"a": 1}\n  {"a": 2}\n]', null],
  ])('%s', (_name, text, expected) => {
    const r = repairJson(text as string);
    if (expected === null) expect(r).toBeNull();
    else expect(JSON.parse(r!.text)).toEqual(expected);
  });

  it('refuses what has more than one reading: a cut sentence, a cut file, prose', () => {
    // The sentence stops mid-air: closing it would file half a claim.
    expect(repairJson('{\n  "a": "The army said the,\n  "b": 1\n}')).toBeNull();
    expect(repairJson('[\n  {"a": 1},\n  {"a": ')).toBeNull();
    expect(repairJson('I could not find any news today.')).toBeNull();
    expect(repairJson('')).toBeNull();
  });

  it('never turns a number, a list or a literal into a text', () => {
    for (const v of ['2', '1.5', '[]', 'true', '{}']) expect(repairJson(`{\n  "a": "${v},\n  "b": 1\n}`), v).toBeNull();
  });

  it('refuses one stray quote inside a word, an id or a URL', () => {
    for (const v of ['struck Khazeen G"as Co', 'houthis-threaten-"saudi-ports', 'https://bsk"y.app/x', 'launched "toward Riyadh']) {
      expect(repairJson(`{\n  "a": "${v}",\n  "b": 1\n}`), v).toBeNull();
    }
  });

  it('never closes a string over the next field on the same line', () => {
    expect(repairJson('{"a": "Ends. , "b": "x", "c": 1}')).toBeNull();
  });
});
