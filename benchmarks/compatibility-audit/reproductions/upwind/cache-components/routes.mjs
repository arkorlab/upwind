// Adds one page per hypothesis to a copy of the benchmark's cache-components fixture.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const app = path.join(process.argv[2], 'app');
const HOLES = {
  headers: [
    'A hole that only reads `headers()`: what OpenNext’s own e2e page has.',
    `async function Hole() { const agent = (await headers()).get('user-agent'); return <p data-bench="dynamic-fast" data-id={crypto.randomUUID()}>{agent ? 'a client' : 'nobody'}</p>; }`,
  ],
  connection: [
    'A hole that only waits for `connection()`.',
    `async function Hole() { await connection(); return <p data-bench="dynamic-fast" data-id={crypto.randomUUID()}>dynamic</p>; }`,
  ],
  timer: [
    'A hole that waits for `connection()` and then 400 ms.',
    `async function Hole() { await connection(); await new Promise((resolve) => { setTimeout(resolve, 400); }); return <p data-bench="dynamic-fast" data-id={crypto.randomUUID()}>dynamic</p>; }`,
  ],
  runtime: [
    'A hole that waits for `connection()` and then reads a `"use cache"` entry.',
    `async function Hole() { await connection(); const entry = await getRuntimeEntry(); return <p><code data-bench="cached-runtime" data-id={entry.id}>{entry.createdAt}</code></p>; }`,
  ],
};
const page = (life, name, [why, hole]) => `import { cacheLife, cacheTag } from 'next/cache';
import { connection } from 'next/server';
import { headers } from 'next/headers';
import { Suspense } from 'react';
import { getRuntimeEntry } from '../cached';

// ${why}
async function getEntry(route) {
  'use cache';
  cacheTag('bench-shell');
  ${life === 'max' ? "cacheLife('max');" : '// the default cacheLife'}
  return { createdAt: new Date().toISOString(), id: crypto.randomUUID(), route };
}
${hole}
export default async function Page() {
  const entry = await getEntry('${name}');
  return (
    <main>
      <p><code data-bench="cached-shell" data-id={entry.id}>{entry.createdAt}</code></p>
      ${hole === '' ? '' : '<Suspense fallback={<p>Loading…</p>}><Hole /></Suspense>'}
    </main>
  );
}
`;
const write = (name, text) => {
  mkdirSync(path.join(app, name), { recursive: true });
  writeFileSync(path.join(app, name, 'page.jsx'), text);
};
for (const [name, hole] of Object.entries(HOLES))
  write(`hole-${name}`, page('max', `hole-${name}`, hole));
write('hole-headers-default-life', page('default', 'hole-headers-default-life', HOLES.headers));
write('no-hole', page('max', 'no-hole', ['No hole at all: the whole page is prerendered.', '']));
// A shell whose cached data takes a second to make: who waits for it, the build or the first visitor?
write(
  'slow-shell',
  `import { cacheLife, cacheTag } from 'next/cache';
import { connection } from 'next/server';
import { Suspense } from 'react';

async function getEntry() {
  'use cache';
  cacheTag('bench-slow-shell');
  cacheLife('max');
  await new Promise((resolve) => { setTimeout(resolve, 1000); });
  return { createdAt: new Date().toISOString(), id: crypto.randomUUID() };
}
async function Hole() { await connection(); await new Promise((resolve) => { setTimeout(resolve, 400); }); return <p data-bench="dynamic-fast" data-id={crypto.randomUUID()}>dynamic</p>; }
export default async function Page() {
  const entry = await getEntry();
  return (
    <main>
      <p><code data-bench="cached-shell" data-id={entry.id}>{entry.createdAt}</code></p>
      <Suspense fallback={<p>Loading…</p>}><Hole /></Suspense>
    </main>
  );
}
`,
);
mkdirSync(path.join(app, 'api/expire'), { recursive: true });
writeFileSync(
  path.join(app, 'api/expire/route.js'),
  `import { revalidateTag } from 'next/cache';
export async function POST(request) {
  const tag = new URL(request.url).searchParams.get('tag');
  revalidateTag(tag, { expire: 0 });
  return Response.json({ revalidated: true, tag });
}
`,
);
