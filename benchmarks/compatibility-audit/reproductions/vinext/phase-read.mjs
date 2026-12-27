// Probe production builds made by phase-control.sh. No browser or application patches.
import { spawn } from 'node:child_process';
import { readFileSync, globSync, openSync, closeSync, existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';

const mode = process.argv[2];
if (!['next', 'data-cache', 'static-assets'].includes(mode)) throw new Error('unknown profile');
process.chdir(mode);
const native = mode === 'next';
const port = native ? 36785 : 36784;
const base = 'http://127.0.0.1:' + port;
const paths = globSync('app/**/{page.tsx,route.ts}')
  .map((file) =>
    file
      .replace(/^app/, '')
      .replace(/\/(?:page.tsx|route.ts)$/, '')
      .replace('[slug]', 'example'),
  )
  .filter((p) => p !== '/cookies/exercise')
  .sort();
const dir = 'dist/server/prerendered-routes';
const fromNext = native ? globSync('.next/server/route-cache/**/*.{html,body}') : [];
const workerAssets = '.cloudflare/output/v1/workers/default/assets/_vinext/static-cache';
const packaged = globSync(workerAssets + '/*.html').map((f) => readFileSync(f, 'utf8'));
const snapshots = new Map();
for (const path of paths) {
  const file = native
    ? fromNext.find((f) => f.endsWith('/$' + path + '.html') || f.endsWith('/$' + path + '.body'))
    : [dir + path + '.html', dir + path + '.body'].find((f) => existsSync(f));
  if (file) snapshots.set(path, readFileSync(file, 'utf8'));
}

function signals(path, body) {
  if (!body) return {};
  if (path.startsWith('/routes/')) {
    try {
      const { value, message1, message2, search } = JSON.parse(body);
      return { phase: value, first: message1, second: message2, search };
    } catch {
      return { phase: 'not-json' };
    }
  }
  const html = body
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  const id = (name) => html.match(new RegExp(' id="' + name + '"[^>]*>([^<]*)<'))?.[1].trim();
  return {
    phase: id('layout'),
    page: id('page'),
    inner: id('inner'),
    fallback: id('fallback'),
    first: id('first') ?? id('value'),
    second: id('second'),
    cookie: id('x-sentinel'),
  };
}

async function request(path, round) {
  const query =
    path.startsWith('/search/') ||
    path.endsWith('search_params_server') ||
    path.endsWith('/dynamic-url')
      ? '?sentinel=sample' + round
      : '';
  const start = performance.now();
  const response = await fetch(base + path + query, {
    headers: { accept: 'text/html' },
    redirect: 'manual',
    signal: AbortSignal.timeout(60000),
  });
  const decoder = new TextDecoder();
  const timings = {};
  let body = '';
  for await (const chunk of response.body) {
    body += decoder.decode(chunk, { stream: true });
    const ms = Math.round(performance.now() - start);
    if (/id="layout"/.test(body)) timings.layout ??= ms;
    if (body.includes('<p>hello IO</p>')) timings.content ??= ms;
  }
  body += decoder.decode();
  const s = signals(path, body);
  const valueMatches = query ? s.first === 'sample' + round || s.search === query : undefined;
  return {
    status: response.status,
    ...s,
    valueMatches,
    delivered: path === '/cases/task' ? timings : undefined,
    same: body === snapshots.get(path),
    packaged: packaged.includes(body),
  };
}

const output = openSync('phase-preview.log', 'w');
const started = Date.now();
const server = spawn(
  native ? 'node_modules/.bin/next' : 'node_modules/.bin/vite',
  native
    ? ['start', '-H', '127.0.0.1', '-p', String(port)]
    : ['preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: 'production',
      CI: '1',
      NEXT_TELEMETRY_DISABLED: '1',
      WRANGLER_SEND_METRICS: 'false',
      CLOUDFLARE_CF_FETCH_ENABLED: 'false',
      NEXT_DEPLOYMENT_ID: 'independent-audit',
      RAYON_NUM_THREADS: '2',
      UV_THREADPOOL_SIZE: '2',
    },
    detached: true,
    stdio: ['ignore', output, output],
  },
);
closeSync(output);
try {
  for (let i = 0; ; i++) {
    await sleep(100);
    if (server.exitCode !== null || server.signalCode !== null || i === 1800)
      throw new Error('preview not ready');
    if (
      (native ? /Ready in/ : /Local:/).test(
        stripVTControlCharacters(readFileSync('phase-preview.log', 'utf8')),
      )
    )
      break;
  }
  for (const path of paths) {
    const snapshot = snapshots.get(path);
    const prior = signals(path, snapshot);
    const rows = [];
    for (let i = 1; i <= 5; i++) rows.push(await request(path, i));
    const unique = (k) => [...new Set(rows.map((r) => r[k]).filter((v) => v !== undefined))];
    const count = (k) => unique(k).length;
    const distinct = (k) => unique(k).join('|') || '-';
    const phase = (k) => distinct(k).replaceAll('at buildtime', 'B').replaceAll('at runtime', 'R');
    const example =
      path === '/date/now/cached'
        ? rows.map((r) => (Number(r.first) < started ? 'before' : 'after'))
        : null;
    const matches = (k) =>
      prior[k] !== undefined ? rows.filter((r) => r[k] === prior[k]).length : null;
    const row = {
      mode,
      path,
      status: distinct('status'),
      snapshot: snapshot !== undefined,
      storedPhase: prior.phase ?? null,
      snapshotContainsMessage:
        path === '/cases/task' ? (snapshot?.includes('<p>hello IO</p>') ?? false) : null,
      sameBody: rows.filter((r) => r.same).length,
      servedAsset: rows.filter((r) => r.packaged).length,
      phase: phase('phase'),
      page: phase('page'),
      inner: phase('inner'),
      fallback: phase('fallback'),
      firstDistinct: count('first'),
      secondDistinct: count('second'),
      firstMatchesSnapshot: matches('first'),
      secondMatchesSnapshot: matches('second'),
      queryMatch:
        rows[0].valueMatches === undefined ? null : rows.filter((r) => r.valueMatches).length,
      clock: example ? [...new Set(example)].join('|') : null,
    };
    console.log(
      JSON.stringify({
        ...row,
        taskTiming: rows[0].delivered ? rows.map((r) => r.delivered) : undefined,
      }),
    );
  }
} finally {
  if (server.exitCode === null && server.signalCode === null) process.kill(-server.pid, 'SIGTERM');
}
