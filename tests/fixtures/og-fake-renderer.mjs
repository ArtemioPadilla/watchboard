/**
 * Stand-in for src/lib/og-render-worker.mjs in tests (og-render-pool.test.ts,
 * og-routes.test.ts). Speaks the same IPC protocol; argv[2] picks a behaviour:
 *
 *   echo                 reply with the bytes "PNG:" + svg
 *   abort-always         process.abort() on every request (glibc-style SIGABRT)
 *   abort-on:<text>      abort when the SVG contains <text>, else echo
 *   abort-once:<file>    abort the first time (creates <file>), echo afterwards
 *   error                reply { ok: false } like resvg rejecting an SVG
 *   hang                 never reply
 *   track:<dir>:<ms>     echo after <ms>, recording how many requests are in
 *                        flight across all children (files in <dir>)
 */
import { existsSync, writeFileSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

const [mode, ...rest] = (process.argv[2] ?? 'echo').split(':');
const arg = rest.join(':');

const echo = (id, svg, extra = {}) =>
  process.send({ id, ok: true, png: new Uint8Array(Buffer.from(`PNG:${svg}`)), ...extra });

process.on('message', ({ id, svg }) => {
  switch (mode) {
    case 'abort-always':
      process.abort();
      break;
    case 'abort-on':
      if (svg.includes(arg)) process.abort();
      echo(id, svg);
      break;
    case 'abort-once':
      if (!existsSync(arg)) {
        writeFileSync(arg, String(process.pid));
        process.abort();
      }
      echo(id, `${svg}|pid=${process.pid}`);
      break;
    case 'error':
      process.send({ id, ok: false, error: 'Error: SVG data parsing failed' });
      break;
    case 'hang':
      break;
    case 'track': {
      const [dir, ms] = [arg.slice(0, arg.lastIndexOf(':')), Number(arg.slice(arg.lastIndexOf(':') + 1))];
      const mine = join(dir, `${process.pid}-${id}`);
      writeFileSync(mine, '');
      const inFlight = readdirSync(dir).length;
      setTimeout(() => {
        unlinkSync(mine);
        process.send({ id, ok: true, png: new Uint8Array(Buffer.from(`PNG:${svg}|inFlight=${inFlight}|pid=${process.pid}`)) });
      }, ms);
      break;
    }
    default:
      echo(id, svg);
  }
});

process.on('disconnect', () => process.exit(0));
