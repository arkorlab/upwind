// Diagnosis only: rewrites a few assertions, helpers or fixtures of Next.js v16.5.3's deploy-mode tests, in a COPY
// of its checkout, to see what the cases the comparison leaves out do once the part of them that needs
// Vercel is gone. Never run it on the tree whose results are published.
//
//   node patch-tests.mjs <copy-of-the-nextjs-checkout> <patch...>
//
//   vercel-cache   drops the assertions on `x-vercel-cache`, a header only Vercel's CDN sends, from the two
//                  suites whose cases are left out for it. Every other assertion stays.
//   runtime-logs   lets `getRuntimeLogs()` read `.adapter-runtime.log`, which the harness already
//                  writes beside the application, where a deployment was not made with Vercel's CLI.
//   upstream-form  puts back the `next-form` test that `prepare-upstream.ts` rewrites.
//   error-gate     takes `@gate !(deploy && adapter)` off the case that asks for `/_error`, so that Jest
//                  reports what its body does, and prints the answer.
//   random-host    points the cache-components fixture at http://127.0.0.1:39117 instead of
//                  next-data-api-endpoint.vercel.app, for a machine that may not reach it. Serve random
//                  numbers there: node random-host.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [root, ...what] = process.argv.slice(2);
if (root === undefined || what.length === 0) {
  throw new Error('usage: node patch-tests.mjs <copy-of-the-nextjs-checkout> <patch...>');
}
const file = (name) => path.join(root, name);
const APP = 'test/e2e/app-dir/';

if (what.includes('vercel-cache')) {
  for (const name of [
    'cache-components-prerender-matrix/cache-components-prerender-matrix.test.ts',
    'partial-fallback-shell-upgrade/partial-fallback-shell-upgrade.test.ts',
  ]) {
    const source = readFileSync(file(APP + name), 'utf8');
    let dropped = 0;
    const patched = source.replace(
      /^( *)expect\(\s*[\w.]+\.headers\.get\('x-vercel-cache'\)\s*\)\.toBe\([^)]*\);?$/gmu,
      (_, indent) => {
        dropped += 1;
        return `${indent}// audit: an assertion on x-vercel-cache was here`;
      },
    );
    const left = patched.match(/get\('x-vercel-cache'\)/gu)?.length ?? 0;
    writeFileSync(file(APP + name), patched);
    console.log(`${name}: ${dropped} assertions dropped, ${left} left`);
  }
}

if (what.includes('runtime-logs')) {
  const name = 'test/lib/next-modes/next-deploy.ts';
  const source = readFileSync(file(name), 'utf8');
  const before = `    if (!this._vercelCli) {
      throw new Error(
        'Runtime logs are only`;
  if (source.split(before).length !== 2) throw new Error('getRuntimeLogs is not as expected');
  writeFileSync(
    file(name),
    source.replace(
      before,
      () => `    if (!this._vercelCli && process.env.NEXT_TEST_DEPLOY_SCRIPT_PATH) {
      return require('fs').readFileSync(
        require('path').join(this.testDir, '.adapter-runtime.log'),
        'utf8'
      )
    }
${before}`,
    ),
  );
  console.log(`${name}: getRuntimeLogs reads .adapter-runtime.log`);
}

if (what.includes('upstream-form')) {
  const name = 'test/e2e/next-form/default/shared-tests.util.ts';
  writeFileSync(file(name), execFileSync('git', ['-C', root, 'show', `HEAD:${name}`]));
  console.log(`${name}: as upstream has it`);
}

if (what.includes('error-gate')) {
  const name = 'test/e2e/routing-server/router/docs-route-selection/docs-route-selection.test.ts';
  const source = readFileSync(file(name), 'utf8');
  const gate = "  // @gate !(deploy && adapter)\n  it('keeps the reserved";
  const request = "    const response = await next.fetch('/_error')\n";
  if (!source.includes(gate) || !source.includes(request)) throw new Error(`${name} changed`);
  writeFileSync(
    file(name),
    source
      .replace(gate, () => "  it('keeps the reserved")
      .replace(
        request,
        () =>
          `${request}    console.log('AUDIT /_error ->', response.status, JSON.stringify([...response.headers]), (await response.clone().text()).slice(0, 300))\n`,
      ),
  );
  console.log(`${name}: the gate is off`);
}

if (what.includes('random-host')) {
  for (const name of [
    'app/cases/fetch_cached/page.tsx',
    'app/cases/fetch_mixed/page.tsx',
    'app/params/generate-static-params/[slug]/layout.tsx',
    'app/routes/fetch-cached/route.ts',
    'app/routes/fetch-mixed/route.ts',
  ]) {
    const at = file(`${APP}cache-components/${name}`);
    const source = readFileSync(at, 'utf8');
    writeFileSync(
      at,
      source.replaceAll('https://next-data-api-endpoint.vercel.app', 'http://127.0.0.1:39117'),
    );
  }
  console.log('cache-components: random numbers come from 127.0.0.1:39117');
}
