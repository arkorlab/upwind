/**
 * Writes the larger applications the published build benchmark does not have, each with one target's
 * setup laid over it, exactly as `benchmarks/build-comparison` lays it over `core`.
 *
 *   node generate.mjs <work dir> [fixture,…] [no-prerender]
 *
 * many-routes  60 static pages, 40 pages that read a cookie, 20 route handlers, 30 client components
 * mostly-ssr   50 pages that read a cookie, 10 route handlers, one static page
 * mostly-static  500 prerendered pages of one dynamic segment and 10 static pages, one cookie page
 * core-ts      the published benchmark's `core` in TypeScript, set up as `create-next-app` does: the
 *              published fixture is JavaScript, so its `next build` has nothing to type-check, and
 *              vinext's build never type-checks. Not in the default list; install it with
 *              `pnpm install --no-frozen-lockfile`, since it adds typescript and the types.
 *
 * The published benchmark turns vinext's prerendering on, which `vinext init` leaves off unless it is
 * asked. `no-prerender` writes vinext's configuration as it is without `--prerender` and without a CDN
 * cache: a shorter build that leaves static pages to be rendered on request.
 */
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BENCH = path.resolve(import.meta.dirname, '../../../build-comparison');
const [workDir, only = 'many-routes,mostly-ssr,mostly-static', vinextPrerender] =
  process.argv.slice(2);
if (workDir === undefined) throw new Error('usage: node generate.mjs <work dir> [fixture,…]');

const COMPONENTS = 30;
const component = (n) => `'use client';
import { useState } from 'react';

const LABELS = ${JSON.stringify(Array.from({ length: 20 }, (_, i) => `Item ${n}-${i}: the quick brown fox jumps over the lazy dog`))};

export function Widget${n}() {
  const [open, setOpen] = useState(false);
  return (
    <section>
      <button type="button" onClick={() => setOpen(!open)}>Widget ${n}</button>
      {open ? <ul>{LABELS.map((label) => <li key={label}>{label}</li>)}</ul> : null}
    </section>
  );
}
`;
const widgets = (n) => [n % COMPONENTS, (n + 7) % COMPONENTS, (n + 13) % COMPONENTS];
const imports = (n, up) =>
  widgets(n)
    .map((w) => `import { Widget${w} } from '${up}components/widget-${w}';`)
    .join('\n');
const body = (n) =>
  widgets(n)
    .map((w) => `<Widget${w} />`)
    .join('');
const staticPage = (n, up = '../') => `${imports(n, up)}
export const metadata = { title: 'Static ${n}' };
export default function Page() {
  return <main><h1 data-page="static-${n}">Static ${n}</h1>${body(n)}</main>;
}
`;
const cookiePage = (n, up = '../') => `import { cookies } from 'next/headers';
${imports(n, up)}
export default async function Page() {
  const user = (await cookies()).get('bench_user')?.value ?? 'nobody';
  return <main><h1 data-page="ssr-${n}">Hello {user} from ${n}</h1><time>{new Date().toISOString()}</time>${body(n)}</main>;
}
`;
const handler = (n) => `export const dynamic = 'force-dynamic';
export function GET(request) {
  return Response.json({ handler: ${n}, path: new URL(request.url).pathname, at: Date.now() });
}
`;
const slugPage = (count) => `${imports(1, '../../')}
export const dynamicParams = false;
export function generateStaticParams() {
  return Array.from({ length: ${count} }, (_, index) => ({ slug: \`post-\${index}\` }));
}
export default async function Page({ params }) {
  const { slug } = await params;
  return <main><h1 data-page="slug">{slug}</h1>{Array.from({ length: 20 }, (_, i) => <p key={i}>Paragraph {i} of {slug}. The quick brown fox jumps over the lazy dog.</p>)}${body(1)}</main>;
}
`;

const range = (n) => Array.from({ length: n }, (_, i) => i);
const FIXTURES = {
  'many-routes': { statics: 60, cookies: 40, handlers: 20, slugs: 0 },
  'mostly-ssr': { statics: 0, cookies: 50, handlers: 10, slugs: 0 },
  'mostly-static': { statics: 10, cookies: 1, handlers: 0, slugs: 500 },
};

const TSCONFIG = {
  compilerOptions: {
    target: 'ES2017',
    lib: ['dom', 'dom.iterable', 'esnext'],
    allowJs: true,
    skipLibCheck: true,
    strict: true,
    noEmit: true,
    esModuleInterop: true,
    module: 'esnext',
    moduleResolution: 'bundler',
    resolveJsonModule: true,
    isolatedModules: true,
    jsx: 'react-jsx',
    incremental: true,
    plugins: [{ name: 'next' }],
  },
  include: ['next-env.d.ts', 'app/**/*.ts', 'app/**/*.tsx', '.next/types/**/*.ts'],
  exclude: ['node_modules'],
};
/** `core`'s own files, renamed and with the two annotations `strict` asks for. */
async function coreInTypeScript() {
  const from = path.join(BENCH, 'fixtures/core/app');
  const files = { 'tsconfig.json': JSON.stringify(TSCONFIG, undefined, 2) };
  for (const name of await readdir(from, { recursive: true })) {
    if (!/\.jsx?$/u.test(name)) continue;
    files[`app/${name.replace(/\.js(x?)$/u, '.ts$1')}`] = (
      await readFile(path.join(from, name), 'utf8')
    )
      .replace('({ children })', '({ children }: { children: React.ReactNode })')
      .replace('GET(request)', 'GET(request: Request)');
  }
  return files;
}
const TYPES = {
  '@types/node': '26.1.0',
  '@types/react': '19.3.0',
  '@types/react-dom': '19.3.0',
  typescript: '5.9.3',
};

for (const fixture of only.split(',')) {
  const shape = FIXTURES[fixture];
  const files =
    fixture === 'core-ts'
      ? await coreInTypeScript()
      : {
          'app/layout.jsx': `export const metadata = { title: '${fixture}' };
export default function RootLayout({ children }) {
  return <html lang="en"><body>{children}</body></html>;
}
`,
          'app/page.jsx': staticPage(0, './'),
          'app/edit-token.js': "export const EDIT_TOKEN = 'bench-edit-initial';\n",
          ...Object.fromEntries(
            range(COMPONENTS).map((n) => [`app/components/widget-${n}.jsx`, component(n)]),
          ),
          ...Object.fromEntries(
            range(shape.statics).map((n) => [`app/static-${n}/page.jsx`, staticPage(n)]),
          ),
          ...Object.fromEntries(
            range(shape.cookies).map((n) => [`app/ssr-${n}/page.jsx`, cookiePage(n)]),
          ),
          ...Object.fromEntries(
            range(shape.handlers).map((n) => [`app/api/h${n}/route.js`, handler(n)]),
          ),
          ...(shape.slugs > 0 ? { 'app/posts/[slug]/page.jsx': slugPage(shape.slugs) } : {}),
        };
  for (const target of ['next', 'upwind', 'opennext', 'vinext']) {
    const dir = path.join(workDir, fixture, target);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    for (const name of [
      'next.config.mjs',
      'package.json',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
    ]) {
      await cp(path.join(BENCH, 'fixtures/core', name), path.join(dir, name));
    }
    if (target !== 'next')
      await cp(path.join(BENCH, 'overlays', target, 'core'), dir, { recursive: true });
    if (target === 'vinext' && vinextPrerender === 'no-prerender') {
      const file = path.join(dir, 'vite.config.ts');
      const text = await readFile(file, 'utf8');
      const plain = text
        .replace(/^import \{ staticAssetsAdapter \}.*\n/mu, '')
        .replace(/vinext\(\{[\s\S]*?\n {4}\}\)/u, 'vinext()');
      if (plain.includes('prerender:')) throw new Error('vinext’s prerendering is still on');
      await writeFile(file, plain);
    }
    for (const name of ['package.json', 'wrangler.jsonc', 'cloudflare.config.ts']) {
      const file = path.join(dir, name);
      const text = await readFile(file, 'utf8').catch(() => undefined);
      if (text !== undefined)
        await writeFile(file, text.replaceAll('build-comparison-core', `phases-${fixture}`));
    }
    if (fixture === 'core-ts') {
      const manifest = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));
      manifest.devDependencies = { ...manifest.devDependencies, ...TYPES };
      await writeFile(path.join(dir, 'package.json'), JSON.stringify(manifest, undefined, 2));
    }
    for (const [name, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
      await writeFile(path.join(dir, name), text);
    }
  }
  console.log(`${fixture}: written`);
}
