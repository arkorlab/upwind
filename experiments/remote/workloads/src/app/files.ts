/**
 * Every file of the generated application, by its shape and seed: the same ones write the same
 * bytes. What the harness edits are constants and marked regions of ordinary modules (`edits.ts`
 * beside this names each), so an edit is of a file as large, and as connected, as its neighbours.
 */
import { randomFrom, sample, seedOf } from '../random.ts';
import type { Route, Workload } from '../workload.ts';
import { EDITS } from './edits.ts';
import { clientModule, numbered, packageFor, RECORD_SOURCE, serverModule, sizeOf } from './modules.ts';
import { DEV_PACKAGES, type Shape } from './shape.ts';

export interface AppFile {
  readonly path: string;
  readonly text: string;
}

export interface App {
  readonly name: string;
  readonly seed: number;
  readonly shape: Shape;
}

const LAYERS = 4;

/** Up to `count` modules of the layer under this one's, so that no module imports itself. */
function lower(app: App, pool: string, at: number, total: number, count: number): number[] {
  const perLayer = Math.ceil(total / LAYERS);
  const layer = Math.floor(at / perLayer);
  if (layer === LAYERS - 1 || (layer + 1) * perLayer >= total) return [];
  const from = (layer + 1) * perLayer;
  const random = randomFrom(seedOf(app.seed, `imports of ${pool} ${at}`));
  return sample(random, Math.min(perLayer, total - from), count).map((each) => each + from);
}

const uiPath = (at: number): string => `@/components/ui/${numbered('u', at)}`;
const servicePath = (at: number): string => `@/server/services/${numbered('s', at)}`;

export function routesOf({ shape }: App): Route[] {
  const area = (at: number): string => numbered('area', at % shape.areas);
  return [
    ...Array.from({ length: shape.pages }, (_, at): Route => {
      const name = numbered('r', at);
      const url = `/${area(at)}/${name}${isDynamic(at) ? '/42' : ''}`;
      return { name, area: area(at), url, kind: 'page' };
    }),
    ...Array.from({ length: shape.handlers }, (_, at): Route => {
      const name = numbered('h', at);
      return { name, area: area(at), url: `/api/${area(at)}/${name}`, kind: 'handler' };
    }),
    ...Array.from({ length: shape.workflows }, (_, at): Route => {
      const name = numbered('w', at);
      return { name, area: area(at), url: `/api/workflows/${name}`, kind: 'handler' };
    }),
  ];
}

/** Two pages of every five take a parameter. */
function isDynamic(at: number): boolean {
  return at % 5 === 2 || at % 5 === 4;
}

export function workloadFor(app: App): Workload {
  return {
    name: app.name,
    routes: routesOf(app),
    edits: EDITS,
    state: { value: '[data-probe=state]', change: '[data-probe=increment]' },
    identity: '[data-probe=identity]',
    commands: {
      install: ['pnpm', 'install', '--offline', '--frozen-lockfile'],
      dev: ['node_modules/.bin/next', 'dev', '--hostname', 'localhost', '--port', '{port}'],
      build: ['node_modules/.bin/next', 'build'],
      typecheck: ['node_modules/.bin/tsc', '--noEmit', '--incremental', 'false'],
      test: ['node', '--test', 'tests/*.test.ts'],
    },
  };
}

function* projectFiles(app: App): Generator<AppFile> {
  const { shape } = app;
  const workflow = 'workflow' in shape.packages;
  yield {
    path: 'package.json',
    text: `${JSON.stringify(
      {
        name: app.name,
        version: '0.0.0',
        private: true,
        type: 'module',
        scripts: { dev: 'next dev', build: 'next build', typecheck: 'tsc --noEmit' },
        dependencies: shape.packages,
        devDependencies: DEV_PACKAGES,
      },
      null,
      2,
    )}\n`,
  };
  yield {
    path: 'pnpm-workspace.yaml',
    text: `packages: []\n# No install script is needed to develop this application.\nstrictDepBuilds: false\n`,
  };
  yield {
    path: '.gitignore',
    text: 'node_modules/\n.next/\n.env.local\nnext-env.d.ts\n*.tsbuildinfo\n.well-known/\n.workflow-data/\n',
  };
  yield {
    path: 'tsconfig.json',
    text: `${JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2023',
          lib: ['dom', 'dom.iterable', 'esnext'],
          module: 'esnext',
          moduleResolution: 'bundler',
          strict: true,
          noEmit: true,
          incremental: true,
          esModuleInterop: true,
          isolatedModules: true,
          resolveJsonModule: true,
          skipLibCheck: true,
          allowImportingTsExtensions: true,
          allowJs: true,
          jsx: 'react-jsx',
          plugins: [{ name: 'next' }],
          paths: { '@/*': ['./*'] },
        },
        include: ['next-env.d.ts', '**/*.ts', '**/*.tsx', '.next/types/**/*.ts', '.next/dev/types/**/*.ts'],
        exclude: ['node_modules'],
      },
      null,
      2,
    )}\n`,
  };
  yield {
    path: 'postcss.config.mjs',
    text: "export default { plugins: { '@tailwindcss/postcss': {} } };\n",
  };
  yield {
    path: 'next.config.ts',
    text: `import type { NextConfig } from 'next';
${workflow ? "import { withWorkflow } from 'workflow/next';\n" : ''}
const config: NextConfig = {
  // A worktree is beside others of the same repository: none of them is another's root.
  turbopack: { root: import.meta.dirname },
  env: { CONFIG_REVISION: 'base' },
${shape.cacheComponents ? '  cacheComponents: true,\n  partialPrefetching: true,\n' : ''}  // These write to the worktree, where only the harness and its agents should.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
    // Off, unless the harness asks for it: whether it pays is one of the things measured.
    turbopackSeedCacheFromWorktree: process.env['WORKLOAD_SEED_CACHE'] === '1',
  },
};

export default ${workflow ? 'withWorkflow(config)' : 'config'};
`,
  };
}

function* sharedFiles(app: App): Generator<AppFile> {
  const { seed, shape } = app;
  const installed = Object.keys(shape.packages);
  yield { path: 'lib/record.ts', text: RECORD_SOURCE };
  yield {
    path: 'lib/format.ts',
    text: `/** Every page shows a label of this module's: a change to it is a change to all of them. */
const FORMAT_REVISION = 'base';

export function labelOf(name: string): string {
  return \`\${name} \${FORMAT_REVISION}\`;
}

export function amountOf(value: number): string {
  return new Intl.NumberFormat('en', { maximumFractionDigits: 2 }).format(value / 100);
}
`,
  };
  yield {
    path: 'app/globals.css',
    text: `@import 'tailwindcss';

:root {
  --surface: #ffffff;
  --text: #0f172a;
}

body {
  background: var(--surface);
  color: var(--text);
}

/* Clipped, so that a width that is a revision changes what is painted and not where the page is. */
.probe-clip {
  position: relative;
  height: 2px;
  overflow: hidden;
  background: #38bdf8;
}

.probe-global {
  width: 1px;
  height: 2px;
}
`,
  };
  yield {
    path: 'app/layout.tsx',
    text: `import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import './globals.css';

export const metadata: Metadata = { title: '${app.name}' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
`,
  };
  yield {
    path: 'app/page.tsx',
    text: `import Link from 'next/link';

export default function Home() {
  return (
    <main className="p-8">
      <h1>${app.name}</h1>
      <Link prefetch={false} href="/area0000/r0000">First page</Link>
    </main>
  );
}
`,
  };
  for (let at = 0; at < shape.areas; at += 1) {
    const area = numbered('area', at);
    yield {
      path: `app/${area}/layout.tsx`,
      text: `import type { ReactNode } from 'react';

import { View } from '${uiPath(at % shape.ui)}';

const LAYOUT_TEXT = 'base';

export default function AreaLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto max-w-5xl p-6">
      <header className="flex gap-4 border-b pb-4">
        <span>${area}</span>
        <span data-probe="layout">{LAYOUT_TEXT}</span>
      </header>
      <View value={${at + 3}} />
      {children}
    </div>
  );
}
`,
    };
  }
  for (let at = 0; at < shape.ui; at += 1) {
    const name = `ui/${numbered('u', at)}`;
    const random = randomFrom(seedOf(seed, `size of ${name}`));
    yield {
      path: `components/${name}.tsx`,
      text: clientModule({
        seed,
        name,
        bytes: sizeOf(random, shape.moduleKib),
        imports: lower(app, 'ui', at, shape.ui, 2).map(uiPath),
        installed,
      }),
    };
  }
  // The barrel most applications have. A quarter of the pages import through it.
  yield {
    path: 'components/ui/index.ts',
    text: `${Array.from({ length: shape.ui }, (_, at) => numbered('u', at))
      .map((name) => `export { View as ${name.toUpperCase()} } from './${name}';`)
      .join('\n')}\n`,
  };
  for (let at = 0; at < shape.services; at += 1) {
    const name = `services/${numbered('s', at)}`;
    const random = randomFrom(seedOf(seed, `size of ${name}`));
    yield {
      path: `server/${name}.ts`,
      text: serverModule({
        seed,
        name,
        bytes: sizeOf(random, shape.moduleKib),
        imports: lower(app, 'services', at, shape.services, 3).map(servicePath),
        package: packageFor(at, seed, installed),
      }),
    };
  }
  for (let at = 0; at < 8; at += 1) {
    yield {
      path: `tests/record${at}.test.ts`,
      text: `import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mix, rowOf } from '../lib/record.ts';

test('rows of ${at} are the same whenever they are made', () => {
  let value = ${at};
  for (let id = 0; id < 3_000_000; id += 1) {
    const row = rowOf(id, 'order');
    value = mix(value, row.total + row.tags.length);
  }
  assert.ok(Number.isInteger(value));
  assert.deepEqual(rowOf(${at}, 'order'), rowOf(${at}, 'order'));
});
`,
    };
  }
}

/** A route's own server modules, over the services it shares with other routes. */
function* routeServer(app: App, route: string): Generator<AppFile> {
  const { seed, shape } = app;
  const random = randomFrom(seedOf(seed, `server of ${route}`));
  const names = Array.from({ length: shape.ownServer }, (_, at) => numbered('m', at));
  // Its own modules call one another; the services are shared out among them.
  const services = sample(random, shape.services, shape.servicesPerRoute);
  for (const [at, name] of names.entries()) {
    yield {
      path: `server/routes/${route}/${name}.ts`,
      text: serverModule({
        seed,
        name: `${route}/${name}`,
        bytes: sizeOf(random, shape.moduleKib),
        imports: [
          ...[2 * at + 1, 2 * at + 2]
            .filter((next) => next < names.length)
            .map((next) => `./${numbered('m', next)}`),
          ...services.filter((_, index) => index % names.length === at).map(servicePath),
        ],
        package: null,
      }),
    };
  }
  yield {
    path: `server/routes/${route}/records.ts`,
    text: `import { rowOf } from '@/lib/record';

import { run } from './m0000';

const DATA_REVISION = 'base';

export async function loadRecords() {
${shape.cacheComponents ? "  'use cache';\n" : ''}  await Promise.resolve();
  const rows = Array.from({ length: 12 }, (_, id) => rowOf(id + ${seedOf(seed, route) % 9973}, '${route}'));
  return { revision: DATA_REVISION, rows: rows.map((row) => ({ id: row.id, amount: run(row) })) };
}
`,
  };
}

function* page(app: App, at: number): Generator<AppFile> {
  const { seed, shape } = app;
  const installed = Object.keys(shape.packages);
  const name = numbered('r', at);
  const area = numbered('area', at % shape.areas);
  const random = randomFrom(seedOf(seed, `page ${name}`));
  yield* routeServer(app, name);

  const own = Array.from({ length: shape.ownClients }, (_, index) => numbered('c', index));
  for (const client of own) {
    yield {
      path: `features/${name}/${client}.tsx`,
      text: clientModule({
        seed,
        name: `${name}/${client}`,
        bytes: sizeOf(random, shape.moduleKib),
        imports: sample(random, shape.ui, 1).map(uiPath),
        installed,
      }),
    };
  }
  const ui = sample(random, shape.ui, shape.uiPerPage).map((each) => numbered('u', each));
  const imports =
    at % 4 === 3
      ? `import { ${ui.map((each) => each.toUpperCase()).join(', ')} } from '@/components/ui';`
      : ui
          .map((each) => `import { View as ${each.toUpperCase()} } from '@/components/ui/${each}';`)
          .join('\n');
  yield {
    path: `features/${name}/logic.ts`,
    text: `const LOGIC_REVISION = 'base';

export function describe(count: number): string {
  return \`\${LOGIC_REVISION}\${count < 0 ? ' below zero' : ''}\`;
}
`,
  };
  yield { path: `features/${name}/extra.ts`, text: "export const extra: string = 'base';\n" };
  yield {
    path: `features/${name}/probe.module.css`,
    text: `.probe {\n  width: 1px;\n  height: 2px;\n}\n`,
  };
  yield {
    path: `features/${name}/actions.ts`,
    text: `'use server';

const ACTION_REVISION = 'base';

export async function submit(count: number) {
  await Promise.resolve();
  return { revision: ACTION_REVISION, count };
}
`,
  };
  yield {
    path: `features/${name}/panel.tsx`,
    text: `'use client';

import { useState, useTransition } from 'react';

${imports}
${own.map((client) => `import { View as ${client.toUpperCase()} } from './${client}';`).join('\n')}
import { submit } from './actions';
import { extra } from './extra';
import { describe } from './logic';
import styles from './probe.module.css';

const CLIENT_TEXT = 'base';

export function Panel({ value }: { value: number }) {
  const [count, setCount] = useState(0);
  const [saved, setSaved] = useState('none');
  const [pending, startTransition] = useTransition();
  const save = () => {
    startTransition(async () => {
      const result = await submit(count);
      setSaved(result.revision);
    });
  };
  return (
    <section className="space-y-4 py-4">
      <p data-probe="client-text">{CLIENT_TEXT}</p>
      <p data-probe="client-logic">{describe(count)}</p>
      <p data-probe="extra">{extra}</p>
      <div className="probe-clip"><div data-probe="css" className={styles.probe} /></div>
      <div className="probe-clip"><div data-probe="tailwind" className="h-1 w-[1px]" /></div>
      <div className="probe-clip"><div data-probe="css-global" className="probe-global" /></div>
      <button type="button" data-probe="increment" onClick={() => { setCount(count + 1); }}>Count</button>
      <output data-probe="state">{count}</output>
      <button type="button" data-probe="submit" aria-busy={pending} onClick={save}>Save</button>
      <output data-probe="action">{saved}</output>
${[...ui, ...own].map((each, index) => `      <${each.toUpperCase()} value={value + ${index}} />`).join('\n')}
    </section>
  );
}
`,
  };
  const dynamic = isDynamic(at);
  const pageFile = `app/${area}/${name}/${dynamic ? '[id]/' : ''}page.tsx`;
  yield {
    path: pageFile,
    text: `${dynamic ? "import { Suspense } from 'react';\n\n" : ''}import { View } from '@/features/${name}/page-body';
${
  dynamic
    ? `
async function Selected({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <p>Selected {id}</p>;
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <View>
      <Suspense fallback={<p>Loading</p>}>
        <Selected params={params} />
      </Suspense>
    </View>
  );
}
`
    : `
export default function Page() {
  return <View />;
}
`
}`,
  };
  yield {
    path: `features/${name}/page-body.tsx`,
    text: `import type { ReactNode } from 'react';

import { amountOf, labelOf } from '@/lib/format';
import { loadRecords } from '@/server/routes/${name}/records';

import { Panel } from './panel';

const SERVER_TEXT = 'base';

export async function View({ children }: { children?: ReactNode }) {
  const { revision, rows } = await loadRecords();
  return (
    <main data-route="${name}">
      <h1 data-probe="shared-util">{labelOf('${name}')}</h1>
      <p data-probe="server-text">{SERVER_TEXT}</p>
      <p data-probe="server-data">{revision}</p>
      <p data-probe="config">{process.env['CONFIG_REVISION']}</p>
      <p data-probe="identity">{process.env['WORKLOAD_ID'] ?? 'none'}</p>
      {children}
      <table>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>{row.id}</td>
              <td>{amountOf(row.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Panel value={rows[0]?.amount ?? 0} />
    </main>
  );
}
`,
  };
}

function* handler(app: App, at: number): Generator<AppFile> {
  const name = numbered('h', at);
  yield* routeServer(app, name);
  yield {
    path: `app/api/${numbered('area', at % app.shape.areas)}/${name}/route.ts`,
    text: `import { loadRecords } from '@/server/routes/${name}/records';

const HANDLER_REVISION = 'base';

export async function GET(request: Request) {
  const { rows } = await loadRecords();
  const { searchParams } = new URL(request.url);
  return Response.json({ route: '${name}', revision: HANDLER_REVISION, asked: searchParams.get('n'), rows });
}
`,
  };
}

/** Workflows of two steps or so, each started by a route handler of its own. */
function* workflows(app: App): Generator<AppFile> {
  const { workflows: count, workflowSteps, services } = app.shape;
  for (let at = 0; at < workflowSteps; at += 1) {
    const name = numbered('step', at);
    yield {
      path: `workflows/steps/${name}.ts`,
      text: `import { rowOf } from '@/lib/record';
import { run } from '${servicePath(seedOf(app.seed, name) % services)}';

export async function ${name}(id: number) {
  'use step';
  await Promise.resolve();
  return run(rowOf(id, '${name}'));
}
`,
    };
  }
  for (let at = 0; at < count; at += 1) {
    const name = numbered('w', at);
    const steps = Array.from({ length: workflowSteps }, (_, step) => step)
      .filter((step) => step % count === at)
      .map((step) => numbered('step', step));
    yield {
      path: `workflows/${name}.ts`,
      text: `${steps.map((step) => `import { ${step} } from './steps/${step}';`).join('\n')}

export async function ${name}(id: number) {
  'use workflow';
  let value = id;
${steps.map((step) => `  value = await ${step}(value);`).join('\n')}
  return value;
}
`,
    };
    yield {
      path: `app/api/workflows/${name}/route.ts`,
      text: `import { start } from 'workflow/api';

import { ${name} } from '@/workflows/${name}';

export async function POST() {
  const run = await start(${name}, [${at}]);
  return Response.json({ route: '${name}', run: run.runId });
}

export function GET() {
  return Response.json({ route: '${name}' });
}
`,
    };
  }
}

/** Every file of the application but its lockfile. */
export function* appFiles(app: App): Generator<AppFile> {
  yield* projectFiles(app);
  yield* sharedFiles(app);
  for (let at = 0; at < app.shape.pages; at += 1) yield* page(app, at);
  for (let at = 0; at < app.shape.handlers; at += 1) yield* handler(app, at);
  yield* workflows(app);
  yield { path: 'workload.json', text: `${JSON.stringify(workloadFor(app), null, 1)}\n` };
}
