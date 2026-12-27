// Repeat the complete negative control five times on the specified harness revision.
import { loadavg } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = pathToFileURL(resolve(process.argv[2]) + '/');
const { startFakeApp } = await import(new URL('test/fake-app.ts', root));
const { runProbes } = await import(new URL('src/probes/index.ts', root));
for (let attempt = 1; attempt <= 5; attempt++) {
  const app = await startFakeApp('cache-components', { faults: ['revalidation-ignored'] });
  try {
    const load = loadavg()[0];
    const report = await runProbes('cache-components', {
      baseUrl: app.baseUrl,
      serverStartedAtMs: app.startedAtMs,
      editToken: 'bench-edit-initial',
      fixtureDir: new URL('fixtures/cache-components', root).pathname,
      browser: false,
    });
    const failed = report.features.filter((f) => !f.ok);
    const evidence = Object.fromEntries(
      report.features
        .filter((f) => ['shell-arrival', 'streaming'].includes(f.feature))
        .map((f) => [f.feature, f.evidence]),
    );
    console.log(
      JSON.stringify({
        attempt,
        load,
        failed: failed.map((f) => f.feature),
        details: failed
          .filter((f) => f.feature !== 'tag-revalidation')
          .flatMap((f) => f.checks.filter((c) => !c.ok)),
        evidence,
      }),
    );
  } finally {
    await app.close();
  }
}
