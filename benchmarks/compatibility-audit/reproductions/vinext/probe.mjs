import { spawn, spawnSync } from 'node:child_process';
// Run in an empty directory outside the repository. Linux and Node 24.
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';

import {
  runtimeCases,
  prepareNative,
  addRelay,
  addFiles,
  middlewareVars,
  runtimeSetup,
  runtimeHttp,
} from './runtime.mjs';
const next = resolve(process.argv[2]);
const root = process.cwd();
const git = spawnSync('git', ['-C', next, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
if (git.stdout?.trim() !== '975316f40fa35190800c810527eeeeba42f09310')
  throw new Error('unexpected Next.js checkout');
if (
  process.argv[3] !== '--preview-only' &&
  ['package.json', 'pnpm-workspace.yaml', 'node_modules'].some((file) => existsSync(file))
) {
  throw new Error('run from a fresh directory outside the repository');
}
const pinned = JSON.parse(
  readFileSync(
    join(import.meta.dirname, '../../../../tools/deploy-tests/adapters/vinext/package.json'),
  ),
);
const manifest = { ...pinned, packageManager: 'pnpm@12.9.1', dependencies: { next: '16.5.3' } };
const statusCheck = process.argv[3] === '--http';
const formCheck = process.argv[3] === '--form' || process.argv[4] === 'form';
const nativeCheck = process.argv[3] === '--native';
const runtimeCheck =
  ['--runtime', '--runtime-node'].includes(process.argv[3]) ||
  process.argv[4] === 'middleware-request';
if (runtimeCheck) addRelay(manifest);
if (statusCheck || formCheck || runtimeCheck)
  Object.assign(manifest.devDependencies, {
    '@types/react': '19.2.18',
    '@types/node': '20.17.7',
    typescript: '6.0.2',
  });
const vars = {
  CI: '1',
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  NEXT_TELEMETRY_DISABLED: '1',
  WRANGLER_SEND_METRICS: 'false',
  CLOUDFLARE_CF_FETCH_ENABLED: 'false',
  NEXT_DEPLOYMENT_ID: 'independent-audit',
  RAYON_NUM_THREADS: '2',
  UV_THREADPOOL_SIZE: '2',
};
function cmd(binary, args, file, extra = {}) {
  const output = openSync(file, 'w');
  const { status, signal, error } = spawnSync(binary, args, {
    env: { ...vars, ...extra },
    stdio: ['ignore', output, output],
    timeout: 600000,
  });
  closeSync(output);
  if (error || signal) throw error || new Error(signal);
  return status;
}
if (!existsSync('node_modules')) {
  if (nativeCheck) prepareNative(next, manifest);
  writeFileSync('package.json', JSON.stringify(manifest));
  writeFileSync('pnpm-workspace.yaml', '\nstrictDepBuilds: false\n', { flag: 'a' });
  const { status } = spawnSync('pnpm', ['install', '--no-frozen-lockfile', '--prod=false'], {
    stdio: 'inherit',
  });
  if (status !== 0) throw new Error('install failed');
}
const script = 'node_modules/.bin/';
const nextFixture = join(next, 'test/e2e/app-dir');
function setup(caseId) {
  if (cmd('cp', ['-al', '../node_modules', '.'], 'copy.log')) throw new Error('copy failed');
  writeFileSync('package.json', JSON.stringify(manifest));
  if (runtimeCheck || nativeCheck) return runtimeSetup(next, caseId);
  if (statusCheck) {
    const source = join(next, 'test/e2e/prerendered-http-status-codes');
    for (const src of ['app', 'next.config.js'])
      cpSync(join(source, src), src, { recursive: true });
    return;
  }
  if (caseId === 'form') {
    const source = join(next, 'test/e2e/next-form/default');
    for (const src of ['app', 'pages']) cpSync(join(source, src), src, { recursive: true });
    writeFileSync(
      'next.config.js',
      'module.exports = { typescript: { ignoreBuildErrors: true } };',
    );
    return;
  }
  if (caseId === 'skew') {
    const dir = join(nextFixture, 'segment-cache/deployment-skew');
    for (const src of ['app', 'components', 'next.config.js'])
      cpSync(join(dir, src), src, { recursive: true });
    return;
  }
  mkdirSync('app');
  writeFileSync(
    'app/layout.jsx',
    'export default function Layout({children}) {return <html><body>{children}</body></html>}',
  );
  if (caseId === 'cache') {
    writeFileSync(
      'next.config.js',
      'module.exports={cacheComponents:true,partialPrefetching:true}',
    );
    writeFileSync(
      'app/page.jsx',
      `import { Suspense } from 'react';
import { navigation, prefetch } from 'next/cache';
async function Part(){await prefetch();await navigation();return <span>cache-probe</span>}
export default function Page(){return <Suspense fallback="waiting"><Part/></Suspense>}`,
    );
  } else if (caseId.startsWith('font')) {
    const file = 'font2_roboto-mono-regular.woff2';
    cpSync(join(nextFixture, 'next-font/fonts', file), 'app/' + file);
    const src = caseId === 'font' ? file : './' + file;
    writeFileSync(
      'app/page.jsx',
      `import localFont from 'next/font/local';
const f = localFont({src:'${src}'});
export default function Page(){return <p className={f.className}>font-probe</p>}`,
    );
  } else {
    throw new Error(caseId);
  }
}
const deploy = { __NEXT_TEST_MODE: 'e2e', VINEXT_NEXT_DEPLOY_CACHE_CONTROL: '1' };
async function http(server, id, caseId, variation = String(id)) {
  const env = { ...vars, ...middlewareVars(caseId), NODE_ENV: 'production' };
  if (!id) delete env.NEXT_DEPLOYMENT_ID;
  const port =
    process.argv[3] === '--preview-only' && runtimeCheck
      ? 35892
      : (server === 'next' ? 35841 : 35842) +
        (statusCheck ? 10 : formCheck ? 20 : runtimeCheck ? 30 : nativeCheck ? 40 : 0);
  const log = 'serve-' + variation + '.log';
  const output = openSync(log, 'w');
  const args =
    server === 'next'
      ? ['start', '-H', '127.0.0.1', '-p', String(port)]
      : ['preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'];
  const child = spawn(script + server, args, {
    env,
    detached: true,
    stdio: ['ignore', output, output],
  });
  closeSync(output);
  try {
    for (let i = 0; i < 1800; i++) {
      await sleep(100);
      const logs = stripVTControlCharacters(readFileSync(log, 'utf8'));
      if (child.exitCode !== null || child.signalCode !== null) {
        return logs.includes('Neither NEXT_PUBLIC_BUILD_ID nor NEXT_DEPLOYMENT_ID is set')
          ? 'missing-id'
          : 'server-exit';
      }
      if (server === 'next' ? /Ready in/.test(logs) : /Local:/.test(logs)) {
        const base = 'http://127.0.0.1:' + port;
        if (statusCheck) {
          const { statuses } = await import('./status.mjs');
          return await statuses(base);
        }
        if (runtimeCheck || nativeCheck) return await runtimeHttp(base, caseId, log);
        if (caseId === 'form') {
          const { traceForm } = await import('./trace-form.mjs');
          return await traceForm(base);
        }
        const res = {};
        for (const path of caseId === 'skew' ? ['/dynamic-page', '/static-page'] : ['/']) {
          const doc = await fetch(base + path, { signal: AbortSignal.timeout(90000) });
          const body = await doc.text();
          res[path] = { status: doc.status };
          if (caseId === 'skew') {
            const flight = await fetch(base + path + '?_rsc=', {
              headers: { rsc: '1' },
              signal: AbortSignal.timeout(90000),
            });
            Object.assign(res[path], {
              flight: flight.status,
              type: flight.headers.get('content-type'),
              deployment: flight.headers.get('x-nextjs-deployment-id'),
            });
            await flight.arrayBuffer();
          } else {
            res[path].marker = body.includes(caseId === 'cache' ? 'cache-probe' : 'font-probe');
          }
        }
        return res;
      }
    }
    return 'timeout';
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      process.kill(-child.pid, 'SIGTERM');
      for (
        let attempt = 0;
        attempt < 100 && child.exitCode === null && child.signalCode === null;
        attempt++
      )
        await sleep(100);
      if (child.exitCode === null && child.signalCode === null) process.kill(-child.pid, 'SIGKILL');
    }
  }
}
if (process.argv[3] === '--preview-only') {
  const caseId = process.argv[4];
  if (!['font-relative', 'skew', 'form', 'middleware-request'].includes(caseId))
    throw new Error('unknown case');
  process.chdir(caseId + '-vite');
  const result = { caseId, server: 'vite', phase: 'preview' };
  if (caseId === 'skew') result.original = await http('vite', false, caseId);
  if (caseId === 'middleware-request') {
    addFiles(['package.json']);
    result.manifest = await http('vite', true, caseId, 'manifest');
  } else result.served = await http('vite', true, caseId);
  console.log(JSON.stringify(result));
  process.exit(0);
}
const runtimeNode = process.argv[3] === '--runtime-node';
for (const caseId of nativeCheck
  ? ['native', 'native-static']
  : runtimeCheck
    ? runtimeCases
    : formCheck
      ? ['form']
      : statusCheck
        ? ['status', 'static-assets']
        : ['cache', 'font', 'font-relative', 'skew']) {
  for (const server of ['next', 'vite']) {
    if (
      runtimeCheck &&
      ((server === 'next') !== runtimeNode || (runtimeNode && caseId.includes('-')))
    )
      continue;
    if (server === 'next' && ['font-relative', 'static-assets', 'native-static'].includes(caseId))
      continue;
    if (process.argv[4] && process.argv[4] !== caseId + '-' + server) continue;
    process.chdir(root);
    const dir = caseId + '-' + server;
    mkdirSync(dir);
    process.chdir(dir);
    setup(caseId);
    if (
      server === 'vite' &&
      cmd(
        script + 'vinext',
        [
          'init',
          '--platform=cloudflare',
          caseId === 'static-assets' || caseId === 'native-static'
            ? '--cdn-cache=static-assets'
            : '--cdn-cache=data-cache',
          '--data-cache=kv',
          '--image-optimization=cloudflare-images',
          '--no-install',
          '--skip-check',
          '--skip-css-modules',
          '--force',
        ],
        'init.log',
        deploy,
      )
    )
      throw new Error('init failed');
    if (server === 'vite') {
      const app = JSON.parse(readFileSync('package.json'));
      app.devDependencies.cf = manifest.devDependencies.cf;
      writeFileSync('package.json', JSON.stringify(app));
    }
    const build = cmd(script + server, ['build'], 'build.log', {
      ...middlewareVars(caseId),
      ...(server === 'vite' ? deploy : {}),
    });
    const result = { caseId, server, build };
    if (build === 0) {
      if (server === 'vite') {
        const app = JSON.parse(readFileSync('package.json'));
        delete app.type;
        writeFileSync('package.json', JSON.stringify(app));
        const { renameSync } = await import('node:fs');
        renameSync('vite.config.ts', 'vite.config.mts');
        const { configurePreview } =
          await import('../../../../tools/deploy-tests/src/account/local.ts');
        configurePreview(
          'vinext',
          process.cwd(),
          Object.entries({ NEXT_PRIVATE_LOCAL_DEV: '1', ...middlewareVars(caseId) }).map(
            ([name, value]) => ({ name, value }),
          ),
        );
        if (caseId === 'skew') result.original = await http(server, false, caseId);
      }
      result.served = await http(server, true, caseId);
      if (server === 'vite' && caseId === 'middleware-request') {
        addFiles(['package.json']);
        result.manifest = await http(server, true, caseId, 'manifest');
      }
      if (server === 'vite' && ['metadata', 'og-request'].includes(caseId)) {
        if (caseId === 'metadata') {
          addFiles(['assets/typewr__.ttf']);
          result.font = await http(server, true, caseId, 'font');
        }
        addFiles(['posts/first-post.txt', 'posts/second-post.txt']);
        result.posts = await http(server, true, caseId, 'posts');
      }
    } else {
      result.failure = readFileSync('build.log', 'utf8')
        .split('\n')
        .filter((l) => /MISSING_EXPORT|failed to resolve import|\bError:/.test(l))
        .slice(0, 2)
        .map((l) => l.trim().slice(0, 94));
    }
    console.log(JSON.stringify(result));
  }
}
