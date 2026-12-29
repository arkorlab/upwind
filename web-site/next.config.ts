import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import type { NextConfig } from 'next';

/**
 * The size the adapter brings the app Function within, unless the host names one.
 *
 * With every page body in it, the app Function is past 64 MiB, so the adapter leaves the largest
 * bodies to bundle storage only until the Function is just inside its limit — and the docs are
 * compiled into the Function, so every page added eats into what is left. Arkor took the Function
 * while it was 270–330 KB inside 64 MiB, and has failed the step after the build (`step_failed`)
 * since the docs grew it to about 130 KB inside. 60 MiB leaves room for the docs to grow, at the
 * cost of a few more pages read from bundle storage. Set here, before the adapter is loaded and
 * reads it, so a plain `next build` — which is what Arkor runs — takes it too; a value the host
 * sets wins (`UPWIND_FUNCTION_LIMIT_BYTES`).
 */
process.env['UPWIND_FUNCTION_LIMIT_BYTES'] ||= String(60 * 1024 * 1024);

/**
 * The deployment adapter, resolved from this project.
 *
 * `next build` loads the adapter by path, and resolves that path from Next.js's own module rather
 * than from here — so a bare package name would be looked for beside Next.js, where a strict
 * `node_modules` does not have it. Resolving it here names the copy this project installed.
 *
 * `import.meta.url` holds however Next.js reads this file. Read as ES modules it is this file; read
 * the way Next.js reads a `next.config.ts` by default — transpiled to CommonJS by SWC — it becomes
 * `pathToFileURL(__filename)`, and the filename that build compiles under is in this directory. Both
 * resolve from the project, which is the only place that has the adapter. Basing it on the current
 * directory instead would be wrong for a `next build ./some-app` run from anywhere else.
 *
 * An explicit `NEXT_ADAPTER_PATH` is the build's choice, including a host's configured adapter.
 * Leave it to Next.js's environment default. The installed copy below is only the fallback for a
 * plain `next build` that names none — from CI, from a script, or from another build tool.
 *
 * **Except on Vercel**, which builds this site too, from the same commit. An adapter named in a build
 * takes the deployment over: the build writes a bundle Vercel does not read,
 * and, on Next.js 16.3, stops writing the file traces Vercel's own build does
 * (`next-server.js.nft.json`). `VERCEL` is
 * set on every build Vercel runs, and this is the line that has to notice, because a `next.config`
 * that names an adapter outranks anything the environment says — including the nothing `upwind build`
 * says there.
 */
const vercel = process.env['VERCEL'];
const onVercel = vercel !== undefined && vercel !== '';
const namedAdapter = process.env['NEXT_ADAPTER_PATH'];
const environmentNamesAdapter = namedAdapter !== undefined && namedAdapter !== '';
const installedAdapter = createRequire(import.meta.url).resolve('@stayingupwind/adapter');

// The CLI names the project's own adapter and supplies a cache host. For that pairing only,
// let the site choose the size range of prerenders the host can serve from bundle storage.
const cliWithStorage =
  process.env['UPWIND_BUILD_SPLIT_ROUTING'] === '1' &&
  namedAdapter === installedAdapter &&
  Boolean(process.env['UPWIND_CACHE_HOST_MODULE']) &&
  !process.env['UPWIND_UNSHIPPED_PRERENDER_BODIES'];

/**
 * The documentation is Markdown under `src/content/docs/`, compiled when it is imported: a page is a
 * module like any other, so `next dev` recompiles one the moment it is saved, and a build carries the
 * compiled page rather than a Markdown parser or a highlighter (`scripts/docs/`).
 */
const DOCS_LOADER = {
  loader: fileURLToPath(new URL('scripts/docs/loader.cjs', import.meta.url)),
  options: {
    siteUrl: 'https://upwind.surf',
    contentDir: fileURLToPath(new URL('src/content/docs', import.meta.url)),
    repositoryPath: 'web-site/src/content/docs',
  },
};

const config: NextConfig = {
  ...(!onVercel && cliWithStorage
    ? { adapterPath: fileURLToPath(new URL('scripts/site-adapter.mjs', import.meta.url)) }
    : onVercel || environmentNamesAdapter
      ? {}
      : { adapterPath: installedAdapter }),
  compiler: {
    // This hook runs once before static generation, including on a plain next build on Vercel.
    async runAfterProductionCompile({ projectDir }) {
      const { writeAvatars } = await import('./scripts/avatars.ts');
      await writeAvatars(projectDir, fetch);
    },
  },
  turbopack: {
    rules: {
      // A RegExp, which matches part of the path: Turbopack's project root can be the workspace's,
      // and a glob is matched against the whole path from there.
      '*.md': {
        condition: { path: /(?:^|\/)src\/content\/docs\// },
        loaders: [DOCS_LOADER],
        as: '*.js',
      },
    },
  },
  /*
   * PostHog's paths end in a slash (`/e/`, `/flags/`), and Next.js would answer each of them at
   * `/wind/…/` with a redirect to the path without it — one more round trip for every event the
   * analytics relay forwards (`app/wind/[...path]/route.ts`; PostHog, "Next.js rewrites reverse
   * proxy"). Pages keep that redirect: the proxy makes it for every path it matches
   * (`middleware.ts`, `withoutTrailingSlash`).
   */
  skipTrailingSlashRedirect: true,
  /*
   * A page that moved, in both languages and as Markdown. `resources/common-questions` was a second
   * page of questions beside the FAQ, and is part of it now under the same headings: a browser keeps
   * a link's fragment across the redirect, so a link to one of its answers still opens that answer.
   */
  redirects() {
    return Promise.resolve(
      ['/docs/<page>', '/ja/docs/<page>', '/docs/<page>.md', '/docs/<page>.ja.md'].map((path) => ({
        source: path.replace('<page>', 'resources/common-questions'),
        destination: path.replace('<page>', 'resources/faq'),
        permanent: true,
      })),
    );
  },
  /*
   * The Agent Skill (`public/SKILL.md`, written by `scripts/skill.mjs`), as text: a file whose type
   * is not said is a download, which an agent's fetch tool may refuse to read.
   */
  async headers() {
    // next dev skips the production hook. Draw local defaults without waiting for GitHub.
    if (process.env.NODE_ENV === 'development') {
      const { writeAvatars } = await import('./scripts/avatars.ts');
      await writeAvatars(fileURLToPath(new URL('.', import.meta.url)));
    }
    return [
      {
        source: '/SKILL.md',
        headers: [{ key: 'content-type', value: 'text/markdown; charset=utf-8' }],
      },
    ];
  },
  webpack(webpackConfig: { module: { rules: unknown[] } }) {
    webpackConfig.module.rules.push({
      test: /\.md$/u,
      include: DOCS_LOADER.options.contentDir,
      use: [DOCS_LOADER],
      type: 'javascript/auto',
    });
    return webpackConfig;
  },
  experimental: {
    /*
     * The root layout of this site is `app/[locale]/layout.tsx`, because English is served on the
     * bare path and Japanese under `/ja`. A URL that matches no route therefore has no layout above
     * it to render a 404 inside, and `app/global-not-found.tsx` is that page — a whole document,
     * which this flag is what enables (Next.js, "not-found").
     */
    globalNotFound: true,
  },
};

export default config;
