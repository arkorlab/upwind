// Unit-test diagnostic only. Never use this shim on a benchmark application.
import { ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.argv[2]
  ? pathToFileURL(resolve(process.argv[2]) + '/')
  : new URL('../../../build-comparison/', import.meta.url);
const { startFakeApp } = await import(new URL('test/fake-app.ts', root));
const { probeStaticShellFirst } = await import(new URL('src/probes/cache-components.ts', root));
const original = ServerResponse.prototype.write;
let count = 0;
ServerResponse.prototype.write = function (chunk, ...rest) {
  const written = original.call(this, chunk, ...rest);
  if (typeof chunk === 'string' && chunk.includes('data-bench="shell-end"')) {
    count++;
    // The client and server share this event loop. Delay its first socket read.
    setImmediate(() => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 650));
  }
  return written;
};
try {
  for (let i = 1; i <= 5; i++) {
    const app = await startFakeApp('cache-components', { faults: ['revalidation-ignored'] });
    try {
      const result = await probeStaticShellFirst({
        baseUrl: app.baseUrl,
        fixtureDir: new URL('fixtures/cache-components', root).pathname,
      });
      console.log(
        JSON.stringify({
          trial: i,
          stalls: count,
          ok: result.ok,
          timings: result.evidence.timingsMs,
          failed: result.checks.filter((c) => !c.ok).map((c) => c.name),
        }),
      );
    } finally {
      await app.close();
    }
  }
} finally {
  ServerResponse.prototype.write = original;
}
