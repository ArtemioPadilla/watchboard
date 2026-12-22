/**
 * check-astro-types.mjs — the types of the `.astro` files, in the lines `tsc`
 * would print them. `npm run check-types` runs it after `tsc`, which reads
 * none of them.
 *
 * `astro check` is the tool for this and does not work here: it runs out of
 * memory, and the converter it stands on (`@astrojs/astro2tsx`, a wasm module)
 * loads with the wrong `@emnapi/runtime` in this tree (npm hoists 1.x, the
 * module needs its own 2.x) and then exports nothing. Until 2026-12-22 a name
 * nobody had defined in a component reached production twice: the edition's
 * "Follow" button had no topic, and the first disputed question with a source
 * would have broken the build.
 *
 * So: convert each file ourselves, and hand TypeScript the result as
 * `X.astro.tsx`, which is where `./X.astro` resolves to. One program, ~6 s.
 * The browser scripts of each file are checked too, as `X.astro.<n>.ts`.
 *
 * Plain Node (no tsx): the hook below has to be in place before the import.
 */
import { createRequire, registerHooks } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const at = process.argv.indexOf('--root');
const root = path.resolve(at > 0 ? process.argv[at + 1] : process.cwd());
const requireHere = createRequire(import.meta.url);

// The runtime astro2tsx declares, not the one npm hoisted.
const runtime = pathToFileURL(createRequire(requireHere.resolve('@astrojs/astro2tsx')).resolve('@emnapi/runtime')).href;
registerHooks({
  resolve: (specifier, context, next) => specifier === '@emnapi/runtime' ? { url: runtime, format: 'commonjs', shortCircuit: true } : next(specifier, context),
});
const { convertToTsx } = await import('@astrojs/astro2tsx');
if (typeof convertToTsx !== 'function') throw new Error('@astrojs/astro2tsx exports no convertToTsx: its wasm runtime did not load');

const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const p = path.join(dir, name);
  return statSync(p).isDirectory() ? walk(p) : p.endsWith('.astro') ? [p] : [];
});

/** Virtual file name → { code, file, toSource(offset) }. */
const virtual = new Map();
const problems = [];
for (const file of walk(path.join(root, 'src'))) {
  const source = readFileSync(file, 'utf8');
  const tsx = convertToTsx(source, { filename: file });
  for (const d of tsx.diagnostics.filter((x) => x.severity === 1)) problems.push({ file, source, offset: d.position.start, code: 0, message: d.message });
  virtual.set(`${file}.tsx`, {
    file, source, code: tsx.code, kind: ts.ScriptKind.TSX,
    toSource: (o) => {
      const m = tsx.mappings.find(([start, length]) => o >= start && o < start + length) ?? tsx.mappings.findLast(([start]) => start <= o);
      return m ? m[2] + Math.min(o - m[0], Math.max(0, m[3] - 1)) : 0;
    },
  });
  tsx.scripts.filter((s) => s.type === 'processed-module').forEach((s, i) => virtual.set(`${file}.${i}.ts`, {
    file, source, code: s.content, kind: ts.ScriptKind.TS, toSource: (o) => s.position.start + o,
  }));
}

const config = ts.getParsedCommandLineOfConfigFile(path.join(root, 'tsconfig.check.json'), {}, {
  ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(ts.flattenDiagnosticMessageText(d.messageText, ' ')); },
});
// The template is JSX of Astro's own namespace (the pragma the converter writes), so it is kept, not compiled.
const options = { ...config.options, noEmit: true, jsx: ts.JsxEmit.Preserve, jsxImportSource: undefined };
const host = ts.createCompilerHost(options);
const disk = { fileExists: host.fileExists.bind(host), readFile: host.readFile.bind(host), getSourceFile: host.getSourceFile.bind(host) };
host.getCurrentDirectory = () => root;
host.fileExists = (f) => virtual.has(f) || disk.fileExists(f);
host.readFile = (f) => virtual.get(f)?.code ?? disk.readFile(f);
host.getSourceFile = (f, target, ...rest) => {
  const v = virtual.get(f);
  return v ? ts.createSourceFile(f, v.code, target, true, v.kind) : disk.getSourceFile(f, target, ...rest);
};
const cache = ts.createModuleResolutionCache(root, (x) => x, options);
host.resolveModuleNameLiterals = (literals, containing, redirected, opts, sourceFile) => literals.map((l) => {
  if (l.text.startsWith('.') && l.text.endsWith('.astro')) {
    const resolvedFileName = path.resolve(path.dirname(containing), `${l.text}.tsx`);
    if (virtual.has(resolvedFileName)) return { resolvedModule: { resolvedFileName, extension: ts.Extension.Tsx, isExternalLibraryImport: false } };
  }
  return ts.resolveModuleName(l.text, containing, opts, host, cache, redirected, ts.getModeForUsageLocation(sourceFile, l, opts));
});

const astro = path.dirname(requireHere.resolve('astro/package.json'));
const roots = [...virtual.keys(), path.join(root, 'src/env.d.ts'), path.join(astro, 'env.d.ts'), path.join(astro, 'astro-jsx.d.ts')].filter((f) => virtual.has(f) || existsSync(f));
const program = ts.createProgram(roots, options, host);

for (const [name, v] of virtual) {
  const sf = program.getSourceFile(name);
  for (const d of [...program.getSyntacticDiagnostics(sf), ...program.getSemanticDiagnostics(sf)]) {
    if (d.code === 6196 && String(d.messageText).includes("'ASTRO__")) continue; // a helper type the converter adds
    problems.push({ file: v.file, source: v.source, offset: v.toSource(d.start ?? 0), code: d.code, message: ts.flattenDiagnosticMessageText(d.messageText, '\n') });
  }
}
for (const p of problems) {
  const before = p.source.slice(0, p.offset);
  console.log(`${path.relative(root, p.file)}(${before.split('\n').length},${p.offset - before.lastIndexOf('\n')}): error TS${p.code}: ${p.message}`); // as tsc does: what explains it goes in indented lines
}
console.error(`[check-astro-types] ${virtual.size} files, ${problems.length} error(s)`);
process.exit(problems.length > 0 ? 2 : 0);
