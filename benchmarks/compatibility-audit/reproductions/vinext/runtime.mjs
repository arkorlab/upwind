// Independent startup probes. All edits are made to new temporary fixture copies.
// No product source is patched. Each application and changed variant is isolated.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const runtimeCases = [
  'relay',
  'relay-generated',
  'middleware',
  'middleware-request',
  'og',
  'og-request',
  'metadata',
];

export function prepareNative(next, manifest) {
  const src = join(next, 'test/e2e/prerender-native-module');
  for (const file of [
    'bindings',
    'native-addon',
    'native-addon-wrapper',
    'pnpm-workspace.yaml',
    '.npmrc',
  ])
    cpSync(join(src, file), file, { recursive: true });
  Object.assign(
    manifest.dependencies,
    JSON.parse(readFileSync(join(src, 'package.json'))).dependencies,
  );
}

export function addRelay(manifest) {
  Object.assign(manifest.devDependencies, {
    'relay-runtime': '21.0.1',
    'relay-compiler': '21.0.1',
    '@types/relay-runtime': '20.1.1',
  });
}

function moveTimer(file, regex, marker) {
  const source = readFileSync(file, 'utf8');
  const [timer] = source.match(regex) ?? [];
  if (!timer || !source.includes(marker)) throw new Error('unexpected timer source');
  writeFileSync(file, source.replace(timer, '').replace(marker, marker + '\n  ' + timer));
}

export function runtimeSetup(next, caseId) {
  const copy = (fixture, names) => {
    for (const src of names) cpSync(join(next, 'test/e2e', fixture, src), src, { recursive: true });
  };
  if (caseId.startsWith('native')) {
    copy('prerender-native-module', [
      'pages',
      'users.json',
      'bindings',
      'native-addon',
      'native-addon-wrapper',
    ]);
  } else if (caseId.startsWith('relay')) {
    copy('relay-graphql-swc-single-project', [
      'pages',
      'queries',
      'next.config.js',
      'relay.config.js',
      'schema.graphql',
    ]);
    if (caseId === 'relay-generated')
      writeFileSync(
        'queries/pagesQuery.js',
        "export {default} from './__generated__/pagesQuery.graphql'\n",
      );
  } else if (caseId.startsWith('middleware')) {
    const source = join(next, 'test/e2e/middleware-general/app');
    copy('middleware-general/app', ['lib', 'pages', 'node_modules/shared-package']);
    cpSync(join(source, 'middleware-node.js'), 'middleware.js');
    const init = readFileSync(join(next, 'test/e2e/middleware-general/test/index.test.ts'), 'utf8');
    const routes = init.slice(
      init.indexOf('async redirects()'),
      init.indexOf('      },\n      packageJson:'),
    );
    if (!routes.includes("source: '/rewrite-3'")) throw new Error('unexpected routing');
    writeFileSync(
      'next.config.js',
      'module.exports = { experimental: { webpackBuildWorker: true },\n' + routes + '}\n',
    );
    if (caseId === 'middleware-request')
      moveTimer(
        'middleware.js',
        /await new Promise\(\(resolve\) => \{\n  setTimeout\(resolve, 100\)\n\}\)/,
        'export async function middleware(request) {',
      );
  } else if (caseId.startsWith('og')) {
    copy('app-dir/use-cache-og-image-top-level-await', ['app', 'og', 'posts', 'next.config.js']);
    if (caseId === 'og-request')
      moveTimer(
        'og/generate-image.tsx',
        /await new Promise\(\(resolve\) => setTimeout\(resolve, 5000\)\)/,
        'export async function generateImage(text: string) {',
      );
  } else if (caseId === 'metadata') {
    copy('app-dir/use-cache-metadata-route-handler', [
      'app',
      'og',
      'posts',
      'assets',
      'next.config.js',
    ]);
  } else throw new Error('unknown control');
}

export function middlewareVars(caseId) {
  return caseId.startsWith('middleware')
    ? { ANOTHER_MIDDLEWARE_TEST: 'asdf2', STRING_ENV_VAR: 'asdf3', MIDDLEWARE_TEST: 'asdf' }
    : {};
}

// A diagnostic intervention after the original Vite build and preview. Expose
// only the upstream fixture's public sample font and text to the Worker VFS.
// No remote resources and no changes to any package or application source.
export function addFiles(files) {
  const worker = '.cloudflare/output/v1/workers/default';
  const config = join(worker, 'worker.config.json');
  const data = JSON.parse(readFileSync(config));
  if (data.manifest.type !== 'partial') throw new Error('unexpected worker format');
  for (const name of files) {
    const dest = join(worker, 'bundle', name);
    if (existsSync(dest) || data.manifest.modules[name]) throw new Error('module already packaged');
    mkdirSync(join(dest, '..'), { recursive: true });
    cpSync(name, dest);
    data.manifest.modules[name] = { type: name.endsWith('.ttf') ? 'data' : 'text' };
  }
  writeFileSync(config, JSON.stringify(data));
}

const checks = [
  '/opengraph-image',
  '/custom-font/opengraph-image',
  '/first-post',
  '/first-post/opengraph-image',
  '/icon',
  '/apple-icon',
  '/twitter-image',
  '/deferred/icon',
  '/variants',
  '/sitemap.xml',
  '/products/sitemap/1.xml',
  '/robots.txt',
  '/manifest.webmanifest',
];

export async function runtimeHttp(base, caseId, log) {
  const paths = caseId.startsWith('native')
    ? ['/', '/blog/first', '/blog/second']
    : caseId.startsWith('relay')
      ? ['/']
      : caseId.startsWith('middleware')
        ? ['/redirect-to-somewhere', '/ssr-page', '/test-node-fs']
        : caseId === 'metadata'
          ? checks
          : ['/first-post', '/first-post/opengraph-image'];
  const rows = [];
  for (const path of paths) {
    const response = await fetch(base + path, {
      redirect: 'manual',
      signal: AbortSignal.timeout(90000),
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    const row = { path, status: response.status, type: response.headers.get('content-type') };
    const location = response.headers.get('location');
    if (location) row.to = new URL(location, base).pathname;
    if (caseId.startsWith('native'))
      row.marker = bytes.includes(path === '/' ? 'index page' : 'blog page');
    if (path === '/' && caseId.startsWith('relay')) row.greeting = bytes.includes('Hello, World!');
    if (path === '/first-post') row.firstPost = bytes.includes('First Post');
    if (row.type === 'image/png')
      row.png = bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
    rows.push(row);
  }
  const events = readFileSync(log, 'utf8');
  const signals = [
    'ERR_RUNTIME_FAILURE',
    'Disallowed operation called within global scope',
    'Minified exception occurred',
    'in graphql',
    'bindings: found no package.json',
    "readAll '/bundle/assets/typewr__.ttf'",
    'no such file or directory',
  ].filter((s) => events.includes(s));
  return { signals, rows };
}
