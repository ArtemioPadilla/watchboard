/** offices-node.ts — the register of offices from disk, once per root (offices.ts). A file that fails its schema stops the build. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OfficeFileSchema, officeRegister, officeRole, personKey, type OfficeEntry, type OfficeRegister } from './offices';

export const OFFICES_FILE = 'ontology/statements/offices.json';

export function readOffices(root: string = process.cwd()): OfficeEntry[] {
  const p = join(root, OFFICES_FILE);
  return existsSync(p) ? OfficeFileSchema.parse(JSON.parse(readFileSync(p, 'utf8'))).people : [];
}

const cache = new Map<string, OfficeRegister>();
export function loadOffices(root: string = process.cwd()): OfficeRegister {
  if (!cache.has(root)) cache.set(root, officeRegister(readOffices(root)));
  return cache.get(root)!;
}

/** The Spanish of a role the register wrote; undefined for any other text. */
export function officeRoleEs(name: string, role: string, root?: string): string | undefined {
  const e = loadOffices(root).get(personKey(name));
  return e?.officeEs && officeRole(e) === role ? officeRole(e, 'es') : undefined;
}
