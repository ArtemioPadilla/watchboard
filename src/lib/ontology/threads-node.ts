/**
 * ontology/threads-node.ts — the stories several topics share
 * (`ontology/threads.json`, threads.ts), read once per build from
 * process.cwd(). One writer: scripts/ontology/build-threads.ts and the
 * edition's `finish` step, both in edition.yml.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isNamed, ThreadFileSchema, type ThreadFile, type ThreadRecord } from './threads';

export const THREADS_FILE = 'ontology/threads.json';
export type NamedThread = ThreadRecord & { title: { en: string; es: string }; intro: { en: string; es: string } };

let memo: { root: string; file: ThreadFile | null } | null = null;

/** The file, or null when it does not exist. One that does not validate stops the build: it is ours. */
export function loadThreadFile(root = process.cwd(), { fresh = false }: { fresh?: boolean } = {}): ThreadFile | null {
  if (!fresh && memo?.root === root) return memo.file;
  const path = join(root, THREADS_FILE);
  const file = existsSync(path) ? ThreadFileSchema.parse(JSON.parse(readFileSync(path, 'utf8'))) : null;
  memo = { root, file };
  return file;
}

/** The stories with a name, the latest first: the only ones a page may show. */
export function namedThreads(root = process.cwd()): NamedThread[] {
  return (loadThreadFile(root)?.threads ?? []).filter(isNamed);
}
