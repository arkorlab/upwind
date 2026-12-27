import { spawnSync } from 'node:child_process';
// Run outside the repository. Two isolated copies of the upstream Nx workspace.
// Changing React is a migration diagnostic only, never an official result.
import { cpSync, readFileSync, writeFileSync, closeSync, openSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { vinextManifest } from '../../../../tools/deploy-tests/src/account/vinext.ts';

const next = resolve(process.argv[2]);
const root = process.cwd();
const git = spawnSync('git', ['-C', next, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
if (git.stdout?.trim() !== '975316f40fa35190800c810527eeeeba42f09310')
  throw new Error('unexpected Next.js checkout');
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  CI: '1',
  NEXT_TELEMETRY_DISABLED: '1',
  WRANGLER_SEND_METRICS: 'false',
  CLOUDFLARE_CF_FETCH_ENABLED: 'false',
  RAYON_NUM_THREADS: '2',
  NX_DAEMON: 'false',
  NX_NO_CLOUD: 'true',
  __NEXT_TEST_MODE: 'e2e',
  VINEXT_NEXT_DEPLOY_CACHE_CONTROL: '1',
  NEXT_DEPLOYMENT_ID: 'independent-audit',
};
function run(file, bin, args) {
  const out = openSync(file, 'w');
  const envForCommand = { ...env };
  if (bin === 'pnpm') {
    for (const key of [
      'HTTP_PROXY',
      'HTTPS_PROXY',
      'NO_PROXY',
      'http_proxy',
      'https_proxy',
      'no_proxy',
      'NODE_EXTRA_CA_CERTS',
      'SSL_CERT_FILE',
    ]) {
      if (process.env[key]) envForCommand[key] = process.env[key];
    }
  }
  const { status, error, signal } = spawnSync(bin, args, {
    env: envForCommand,
    stdio: ['ignore', out, out],
    timeout: 900000,
  });
  closeSync(out);
  if (error || signal) throw error || new Error(signal);
  return status;
}
for (const upgraded of [false, true]) {
  process.chdir(root);
  const dir = upgraded ? 'react-supported' : 'react-original';
  const src = join(next, 'test/e2e/app-dir/nx-handling');
  cpSync(src, dir, { recursive: true, errorOnExist: true, force: false });
  process.chdir(dir);
  const manifest = JSON.parse(readFileSync('package.json'));
  Object.assign(manifest.dependencies, { next: '16.5.3', '@types/node': '26.1.0' });
  manifest.packageManager = 'pnpm@12.9.1';
  const configured = vinextManifest(manifest, []);
  if (upgraded) {
    const installed = vinextManifest(manifest, ['app']);
    for (const name of ['react', 'react-dom', 'react-server-dom-webpack']) {
      if (configured.dependencies[name])
        configured.dependencies[name] = installed.dependencies[name];
      else configured.devDependencies[name] = installed.devDependencies[name];
    }
  }
  writeFileSync('package.json', JSON.stringify(configured));
  writeFileSync('pnpm-workspace.yaml', '\nstrictDepBuilds: false\nnetworkConcurrency: 4\n', {
    flag: 'a',
  });
  if (run('install.log', 'pnpm', ['install', '--prod=false', '--no-frozen-lockfile']))
    throw new Error('installation failed');
  const api = run('api.log', 'node', [
    '--input-type=module',
    '-e',
    "import {renderToReadableStream} from 'react-dom/server'; console.log(typeof renderToReadableStream)",
  ]);
  if (
    run('init.log', 'node_modules/.bin/vinext', [
      'init',
      '--platform=cloudflare',
      '--cdn-cache=data-cache',
      '--data-cache=kv',
      '--image-optimization=cloudflare-images',
      '--no-install',
      '--skip-check',
      '--skip-css-modules',
      '--force',
    ])
  )
    throw new Error('init failed');
  const built = JSON.parse(readFileSync('package.json'));
  built.devDependencies.cf = '1.3.0';
  writeFileSync('package.json', JSON.stringify(built));
  const build = run('build.log', 'node_modules/.bin/vite', ['build']);
  const error = readFileSync('build.log', 'utf8')
    .split('\n')
    .find((line) => /Error:|SyntaxError|not find|not found|must|No (app|pages)/i.test(line));
  console.log(
    JSON.stringify({
      version: configured.dependencies.react,
      api,
      build,
      error: error?.trim().slice(0, 180),
    }),
  );
}
