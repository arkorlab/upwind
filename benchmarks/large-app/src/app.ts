/**
 * What the generated application is made of: every file, by the options that ask for it.
 *
 * Its server code is `lib/`: a pool of shared modules, of which each route imports some, and modules
 * of each route's own. Its routes are pages rendered per request and route handlers, each of which
 * answers a number computed through those modules; its prerendered pages hold text. Nothing in it is
 * random but by the seed, so the same options write the same application.
 */
import {
  CORE_SOURCE,
  type Density,
  moduleSource,
  prose,
  PROSE_SOURCE,
  randomFrom,
  seedOf,
} from './modules.ts';

/** What makes the adapter look for native code and Workers in what it bundled. */
export const TRIGGERS = [
  'og',
  'native-trace',
  'worker-threads',
  'worker-threads-in-pages',
  'dynamic-import',
] as const;
export type Trigger = (typeof TRIGGERS)[number];

export interface AppOptions {
  readonly seed: number;
  /** Pages rendered per request, each a route of its own. */
  readonly routes: number;
  /** Route handlers, each a route of its own. */
  readonly handlers: number;
  /** Prerendered pages, and the number of dynamic routes they are divided among. */
  readonly pages: number;
  readonly pageRoutes: number;
  /** Text in each prerendered page. Its HTML holds it twice, and its RSC payload once more. */
  readonly pageKib: number;
  /** Server modules only one route imports, for every route and handler. */
  readonly routeModules: number;
  /** Server modules in the pool, and how many of them each route and handler imports. */
  readonly sharedModules: number;
  readonly sharedPerRoute: number;
  /** Client components of each page's own, which the server renders too. */
  readonly clientModules: number;
  /** Small client components that every page may render, as those of a design system are. */
  readonly sharedClientModules: number;
  /** The source of each of these modules. */
  readonly moduleKib: number;
  readonly density: Density;
  /** Data files every route's trace lists. */
  readonly tracedFiles: number;
  readonly triggers: readonly Trigger[];
}

export const DEFAULTS: AppOptions = {
  seed: 1,
  routes: 20,
  handlers: 0,
  pages: 20,
  pageRoutes: 1,
  pageKib: 2,
  routeModules: 4,
  sharedModules: 0,
  sharedPerRoute: 0,
  clientModules: 0,
  sharedClientModules: 0,
  moduleKib: 32,
  density: 'dense',
  tracedFiles: 0,
  triggers: [],
};

export interface AppFile {
  readonly path: string;
  readonly text: string;
}

const KIB = 1024;

function numbered(prefix: string, at: number): string {
  return `${prefix}${String(at).padStart(4, '0')}`;
}

/** What a request to the application may ask for, of everything the options wrote. */
export interface Routes {
  /** The routes that answer a number: `lib/<name>/answer.js` works out the same one. */
  readonly answering: readonly { readonly name: string; readonly kind: 'page' | 'handler' }[];
  /** Each prerendered page, as its path is written in it. */
  readonly prerendered: readonly string[];
  /** The routes of the triggers, each with something its response holds. */
  readonly triggers: readonly { readonly path: string; readonly holds: string }[];
}

export function routesOf(options: AppOptions): Routes {
  const names = (prefix: string, length: number): string[] =>
    Array.from({ length }, (_, at) => numbered(prefix, at));
  const responses: Readonly<Record<Trigger, readonly { path: string; holds: string }[]>> = {
    og: [{ path: '/api/trigger-og', holds: 'PNG' }],
    'native-trace': [],
    'worker-threads': [{ path: '/api/trigger-worker', holds: '"isMainThread":true' }],
    'worker-threads-in-pages': [],
    'dynamic-import': ['a', 'b'].map((name) => {
      return { path: `/api/trigger-import?name=${name}`, holds: `"loaded":"${name}"` };
    }),
  };
  return {
    answering: [
      ...names('r', options.routes).map((name) => ({ name, kind: 'page' as const })),
      ...names('h', options.handlers).map((name) => ({ name, kind: 'handler' as const })),
    ],
    prerendered: pagesOf(options).flatMap(({ route, count }) =>
      Array.from({ length: count }, (_, id) => `${route}/${id}`),
    ),
    triggers: options.triggers.flatMap((trigger) => responses[trigger]),
  };
}

/** The dynamic routes the prerendered pages are divided among, and how many pages each has. */
function pagesOf({ pages, pageRoutes }: AppOptions): { route: string; count: number }[] {
  const routes = Math.min(pageRoutes, pages);
  return Array.from({ length: routes }, (_, at) => {
    return {
      route: numbered('s', at),
      count: Math.floor(pages / routes) + (at < pages % routes ? 1 : 0),
    };
  });
}

/** The state every module reads: the fields its functions name, and one that turns them round. */
const STATE = `{ trace: false, total: 11, rank: 7, weight: 5, offset: 3, margin: 13, limit: 17, count: 19, score: 23, depth: 29, ratio: 31 }`;

/** Which of the shared modules a route imports: some of the pool, the same ones for the same seed. */
export function sharedOf(options: AppOptions, route: string): number[] {
  const { sharedModules, sharedPerRoute } = options;
  const wanted = Math.min(sharedModules, sharedPerRoute);
  if (wanted === sharedModules) return Array.from({ length: sharedModules }, (_, at) => at);
  const random = randomFrom(seedOf(options.seed, `shared of ${route}`));
  const picked = new Set<number>();
  while (picked.size < wanted) picked.add(Math.floor(random() * sharedModules));
  return [...picked].toSorted((a, b) => a - b);
}

function* sharedPool(options: AppOptions): Generator<AppFile> {
  for (let at = 0; at < options.sharedModules; at += 1) {
    const name = numbered('s', at);
    yield {
      path: `lib/shared/${name}.js`,
      text: moduleSource({
        seed: options.seed,
        name: `shared/${name}`,
        bytes: options.moduleKib * KIB,
        density: options.density,
        imports: [],
        core: '../core.js',
      }),
    };
  }
}

/** A route's own modules, each importing the two after it, and an entry over them and the shared. */
function* routeModules(options: AppOptions, route: string): Generator<AppFile> {
  const names = Array.from({ length: options.routeModules }, (_, at) => numbered('m', at));
  for (const [at, name] of names.entries()) {
    yield {
      path: `lib/${route}/${name}.js`,
      text: moduleSource({
        seed: options.seed,
        name: `${route}/${name}`,
        bytes: options.moduleKib * KIB,
        density: options.density,
        imports: [2 * at + 1, 2 * at + 2]
          .filter((next) => next < names.length)
          .map((next) => `./${numbered('m', next)}.js`),
        core: '../core.js',
      }),
    };
  }
  const own = names.length === 0 ? [] : [`./${numbered('m', 0)}.js`];
  const shared = sharedOf(options, route).map((at) => `../shared/${numbered('s', at)}.js`);
  const all = [...own, ...shared];
  yield {
    path: `lib/${route}/answer.js`,
    text: `import { mix } from '../core.js';
${all.map((specifier, at) => `import { run as run${at} } from '${specifier}';`).join('\n')}
const runs = [${all.map((_, at) => `run${at}`).join(', ')}];
const state = ${STATE};
/** What this route answers for \`n\`: every module it imports has a part in it. */
export function answer(n) {
  let value = mix(n, ${seedOf(options.seed, route)});
  for (const run of runs) value = mix(value, run(state, value));
  return value;
}
`,
  };
}

/** Client components: markup with the classes and handlers such components have. */
function clientSource(options: AppOptions, name: string, kib = options.moduleKib): string {
  const random = randomFrom(seedOf(options.seed, `client/${name}`));
  const number = (most: number): number => 1 + Math.floor(random() * most);
  const parts: string[] = [];
  let size = 0;
  while (size < kib * KIB) {
    const at = parts.length;
    const part = `function Part${at}({ start, onPick }) {
  const [open, setOpen] = useState(start % ${1 + number(5)} === 0);
  const items = Array.from({ length: (start % ${number(3)}) + 1 }, (_, i) => ({ id: i, label: '${prose(random, 12).trim()} ' + (start + i * ${number(90)}) }));
  return (
    <section className="flex items-center gap-${number(9)} rounded-lg px-${number(9)} text-slate-${number(9)}00" data-part="${at}">
      <button type="button" onClick={() => { setOpen(!open); onPick(start + ${number(999)}); }}>{open ? '${prose(random, 9).trim()}' : '${prose(random, 9).trim()}'}</button>
      {open ? <ul className="grid gap-${number(9)}">{items.map((item) => <li key={item.id}>{item.label}</li>)}</ul> : null}
    </section>
  );
}`;
    parts.push(part);
    size += part.length;
  }
  return `'use client';
import { useState } from 'react';
${parts.join('\n')}
const parts = [${parts.map((_, at) => `Part${at}`).join(', ')}];
export function Client({ start }) {
  const [picked, setPicked] = useState(start);
  const Part = parts[picked % parts.length];
  return <Part key={picked} start={picked} onPick={setPicked} />;
}
`;
}

/** The client components of every page: whichever of them it renders, its manifest lists them all. */
function* sharedClients(options: AppOptions): Generator<AppFile> {
  const names = Array.from({ length: options.sharedClientModules }, (_, at) => numbered('c', at));
  if (names.length === 0) return;
  for (const name of names) {
    yield { path: `lib/clients/${name}.js`, text: clientSource(options, `clients/${name}`, 1) };
  }
  yield {
    path: 'lib/clients/any.js',
    text: `${names.map((name, at) => `import { Client as Client${at} } from './${name}.js';`).join('\n')}
const all = [${names.map((_, at) => `Client${at}`).join(', ')}];
export function AnyClient({ n }) {
  const Client = all[n % all.length];
  return <Client start={n} />;
}
`,
  };
}

function* renderedPage(options: AppOptions, route: string): Generator<AppFile> {
  yield* routeModules(options, route);
  const clients = Array.from({ length: options.clientModules }, (_, at) => numbered('c', at));
  for (const name of clients) {
    yield { path: `app/${route}/${name}.js`, text: clientSource(options, `${route}/${name}`) };
  }
  const threads = options.triggers.includes('worker-threads-in-pages');
  yield {
    path: `app/${route}/page.js`,
    text: `import { headers } from 'next/headers';
${threads ? "import { isMainThread } from 'node:worker_threads';\n" : ''}import { answer } from '../../lib/${route}/answer.js';
${clients.map((name, at) => `import { Client as Client${at} } from './${name}.js';`).join('\n')}
${options.sharedClientModules > 0 ? "import { AnyClient } from '../../lib/clients/any.js';" : ''}
export default async function Page() {
  const n = Number((await headers()).get('x-n') ?? 1);
  return <main data-route="${route}"${threads ? ' data-main-thread={String(isMainThread)}' : ''}><output data-answer={answer(n)}>{answer(n)}</output>${clients.map((_, at) => `<Client${at} start={answer(n + ${at})} />`).join('')}${options.sharedClientModules > 0 ? '<AnyClient n={answer(n)} />' : ''}</main>;
}
`,
  };
}

function* handler(options: AppOptions, route: string): Generator<AppFile> {
  yield* routeModules(options, route);
  yield {
    path: `app/api/${route}/route.js`,
    text: `import { answer } from '../../../lib/${route}/answer.js';
export function GET(request) {
  const n = Number(new URL(request.url).searchParams.get('n') ?? 1);
  return Response.json({ route: '${route}', answer: answer(n) });
}
`,
  };
}

function* prerenderedPages(options: AppOptions): Generator<AppFile> {
  const routes = pagesOf(options);
  if (routes.length > 0) yield { path: 'lib/prose.js', text: PROSE_SOURCE };
  for (const { route, count } of routes) {
    yield {
      path: `app/${route}/[id]/page.js`,
      text: `import { prose } from '../../../lib/prose.js';
export const dynamicParams = false;
export function generateStaticParams() {
  return Array.from({ length: ${count} }, (_, id) => ({ id: String(id) }));
}
export default async function Page({ params }) {
  const { id } = await params;
  return <main data-page={'${route}/' + id}>{prose(Number(id) + ${seedOf(options.seed, route) % 1_000_000}, ${options.pageKib * KIB})}</main>;
}
`,
    };
  }
}

/** The routes that make the adapter analyse what it bundled, each by what it imports. */
function* triggers(options: AppOptions): Generator<AppFile> {
  const asked = new Set(options.triggers);
  if (asked.has('og')) {
    yield {
      path: 'app/api/trigger-og/route.js',
      text: `import { ImageResponse } from 'next/og';
export function GET() {
  return new ImageResponse(<div style={{ display: 'flex' }}>large app</div>, { width: 64, height: 64 });
}
`,
    };
  }
  if (asked.has('worker-threads')) {
    yield {
      path: 'app/api/trigger-worker/route.js',
      text: `import { isMainThread, threadId } from 'node:worker_threads';
export function GET(request) {
  return Response.json({ isMainThread, threadId, url: new URL(request.url).pathname });
}
`,
    };
  }
  if (asked.has('dynamic-import')) {
    yield {
      path: 'app/api/trigger-import/route.js',
      text: `const loaders = { a: () => import('../../../lib/lazy/a.js'), b: () => import('../../../lib/lazy/b.js') };
export async function GET(request) {
  const name = new URL(request.url).searchParams.get('name') === 'b' ? 'b' : 'a';
  const { name: loaded } = await loaders[name]();
  return Response.json({ loaded });
}
`,
    };
    yield { path: 'lib/lazy/a.js', text: "export const name = 'a';\n" };
    yield { path: 'lib/lazy/b.js', text: "export const name = 'b';\n" };
  }
}

function nextConfig(options: AppOptions): string {
  const included = [
    ...(options.tracedFiles > 0 ? ['./data/**/*'] : []),
    // A native addon in a trace, as a package with one beside its JavaScript leaves it there.
    ...(options.triggers.includes('native-trace') ? ['./native/addon.node'] : []),
  ];
  return `/** @type {import('next').NextConfig} */
export default {
  outputFileTracingRoot: import.meta.dirname,
  turbopack: { root: import.meta.dirname },
${included.length === 0 ? '' : `  outputFileTracingIncludes: { '/*': ${JSON.stringify(included)} },\n`}};
`;
}

/** Every file of the application but its manifest, one at a time: together they may be gigabytes. */
export function* appFiles(options: AppOptions): Generator<AppFile> {
  yield { path: 'next.config.mjs', text: nextConfig(options) };
  yield {
    path: 'app/layout.js',
    text: `export const metadata = { title: 'large app' };
export default function Layout({ children }) {
  return <html lang="en"><body>{children}</body></html>;
}
`,
  };
  yield {
    path: 'app/page.js',
    text: `export default function Page() {
  return <main data-page="home">home</main>;
}
`,
  };
  yield { path: 'lib/core.js', text: CORE_SOURCE };
  yield* sharedPool(options);
  yield* sharedClients(options);
  for (let at = 0; at < options.routes; at += 1) yield* renderedPage(options, numbered('r', at));
  for (let at = 0; at < options.handlers; at += 1) yield* handler(options, numbered('h', at));
  yield* prerenderedPages(options);
  yield* triggers(options);
  if (options.triggers.includes('native-trace')) {
    // Never loaded: what is traced decides whether the bundle is analysed, not what the file holds.
    yield { path: 'native/addon.node', text: 'not a native addon\n' };
  }
  for (let at = 0; at < options.tracedFiles; at += 1) {
    const random = randomFrom(seedOf(options.seed, `data/${at}`));
    yield { path: `data/${numbered('d', at)}.txt`, text: `${prose(random, KIB)}\n` };
  }
}
