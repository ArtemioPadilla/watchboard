import { expect, it } from 'vitest';
import { KINDS } from './network';
import { traceKind } from './kind-shape';

it('draws each kind with an outline of its own', () => {
  const drawn = KINDS.map((kind) => {
    const calls: string[] = [];
    const pen = new Proxy({}, { get: (_, name) => (...args: number[]) => calls.push(`${String(name)}(${args.map((a) => a.toFixed(1))})`) });
    traceKind(pen as Parameters<typeof traceKind>[0], kind, 0, 0, 10);
    return calls.join(' ');
  });
  expect(new Set(drawn).size).toBe(KINDS.length);
});
