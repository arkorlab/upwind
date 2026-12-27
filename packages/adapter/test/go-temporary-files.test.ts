import { readFile } from 'node:fs/promises';

import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { describe, expect, it } from 'vitest';

import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';

const source = `import fs from 'node:fs';
import { promisify } from 'node:util';
import { installTemporaryFiles } from './temporary-files.mjs';
export default { async fetch(req, env) {
  const id = new URL(req.url).pathname.slice(1);
  const lifetime = new AbortController();
  const guest = {};
  const retire = installTemporaryFiles(guest, lifetime.signal);
  const open = promisify(guest.open);
  const fd = await open('/tmp/shared', 'wx+', 0o600);
  const bytes = new TextEncoder().encode(id);
  await promisify(guest.write)(fd, bytes, 0, bytes.length, null);
  await env.gate.fetch('https://gate.test');
  const read = new Uint8Array(bytes.length);
  await promisify(guest.read)(fd, read, 0, read.length, 0);
  if (id === 'first') lifetime.abort(); else retire();
  let closed = false;
  try { fs.fstatSync(fd); } catch (error) { closed = error.code === 'EBADF'; }
  return Response.json({ value: new TextDecoder().decode(read), closed });
}};`;

describe('the Go temporary filesystem', () => {
  it('keeps overlapping Go temporary paths private and closes leaked descriptors on abort and return', async () => {
    const both = Promise.withResolvers<undefined>();
    let arrivals = 0;
    const bridge = await readFile(
      new URL('../src/go-http/temporary-files.mjs', import.meta.url),
      'utf8',
    );
    const runtime = new Miniflare(
      convertV4MiniflareOptions({
        name: 'go-tmp',
        compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
        compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
        modulesRoot: '/bundle',
        modules: [
          { type: 'ESModule', path: '/bundle/worker.mjs', contents: source },
          { type: 'ESModule', path: '/bundle/temporary-files.mjs', contents: bridge },
        ],
        cf: false,
        telemetry: { enabled: false },
        serviceBindings: {
          async gate() {
            arrivals += 1;
            if (arrivals === 2) both.resolve(undefined);
            await both.promise;
            return new Response(null);
          },
        },
      }),
    );
    try {
      await runtime.ready;
      await Promise.all(
        ['first', 'second'].map(async (value) => {
          const response = await runtime.dispatchFetch(`https://tmp.test/${value}`, {
            signal: AbortSignal.timeout(5000),
          });

          await expect(response.json()).resolves.toStrictEqual({ value, closed: true });
        }),
      );
    } finally {
      both.resolve(undefined);
      await runtime.dispose();
    }
  });
});
