/**
 * OpenNext for Cloudflare: the fixture's own `next build`, post-processed into one Worker.
 *
 * `opennextjs-cloudflare build` runs `pnpm run build` as a child, with standalone output forced,
 * then patches and bundles what `next build` wrote into `.open-next/`. It does not use Next.js's
 * Adapter API. What it writes is not yet the upload: `.open-next/worker.js` is an entry that
 * Wrangler bundles when it deploys, so that step is run too (as a dry run, which uploads nothing)
 * and its time is counted as adapter work.
 */
import { filesUnder } from '../lib/artifacts.ts';
import { readNextBuildTrace } from '../lib/next-trace.ts';
import type { Target } from './types.ts';

const UPLOAD = '.build-comparison-upload';
/** Written by Wrangler beside the bundle, and by OpenNext beside the assets; uploaded with neither. */
const NOT_UPLOADED =
  /(?:\.map$|(?:^|\/)README\.md$|(?:^|\/)(?:_headers|_redirects|\.assetsignore)$)/u;

export const opennext: Target = {
  name: 'opennext',
  title: 'OpenNext',
  summary:
    '`@opennextjs/cloudflare`: the fixture’s own `next build` with standalone output, post-processed into one Cloudflare Worker that Wrangler bundles.',
  packages: ['next', '@opennextjs/cloudflare', '@opennextjs/aws', 'wrangler', 'react'],
  bundler: 'Turbopack for `next build`; esbuild for the server bundle and for Wrangler’s own pass',
  localServer:
    '`opennextjs-cloudflare preview`: fills the local R2 and D1, then `wrangler dev` in `workerd`',
  build: [
    {
      name: 'opennextjs-cloudflare build',
      phase: 'framework',
      command: ['opennextjs-cloudflare', 'build'],
    },
    {
      name: 'wrangler deploy --dry-run',
      phase: 'adapter',
      command: ['wrangler', 'deploy', '--dry-run', '--outdir', UPLOAD],
      // Tells Wrangler this is not a request to hand the deploy over to OpenNext's own command.
      env: { OPEN_NEXT_DEPLOY: 'true' },
    },
  ],
  async splitPhases(appDir, steps) {
    const [build, bundle] = steps;
    if (build === undefined || bundle === undefined) {
      throw new Error('the build did not run both of its steps');
    }
    const trace = await readNextBuildTrace(appDir, build);
    return {
      frameworkMs: trace.nextBuildMs,
      adapterMs: build.wallMs - trace.nextBuildMs + bundle.wallMs,
      otherMs: undefined,
      method:
        'Framework build is the `next-build` span of Next.js’s own `.next/trace-build`, written by the `next build` that `opennextjs-cloudflare build` runs. Adapter work is the rest of that command — reading its configuration before, patching and bundling after, and `pnpm` and Next.js’s CLI starting up in between, which cannot be told apart from it — plus the whole of `wrangler deploy --dry-run`, which makes the bundle a deploy uploads.',
    };
  },
  clean: ['.next', '.open-next', '.wrangler', 'cache', UPLOAD],
  // Wrangler keeps the local R2 bucket, D1 database and Durable Objects here across restarts.
  runtimeState: ['.wrangler/state'],
  serve: (port, sparePort) => ({
    name: 'opennextjs-cloudflare preview',
    command: [
      'opennextjs-cloudflare',
      'preview',
      '--ip',
      '127.0.0.1',
      '--port',
      String(port),
      '--inspector-port',
      String(sparePort),
    ],
    // Miniflare otherwise asks workers.cloudflare.com for a `request.cf` object at start.
    env: { CLOUDFLARE_CF_FETCH_ENABLED: 'false' },
  }),
  async artifacts(appDir) {
    const uploaded = async (directory: string) =>
      (await filesUnder(appDir, directory)).filter((file) => !NOT_UPLOADED.test(file.path));
    return {
      worker: [{ label: 'the Worker', files: await uploaded(UPLOAD) }],
      assets: [...(await uploaded('.open-next/assets')), ...(await uploaded('.open-next/cache'))],
      notes: [
        'The Worker is not minified: Wrangler minifies only where its configuration says `minify`, and the one OpenNext’s generator writes does not.',
        'Worker: what `wrangler deploy --dry-run --outdir` wrote, less the source map — the modules a deploy uploads. Assets: `.open-next/assets`, less `_headers`, plus the cache seed in `.open-next/cache` (the prerendered pages), which a deploy copies into R2.',
      ],
    };
  },
  changes: [
    {
      kind: 'dependency',
      what: 'Added `@opennextjs/cloudflare` and, as a dev dependency, `wrangler`.',
      why: 'The adapter and the tool it bundles and serves with.',
    },
    {
      kind: 'configuration',
      what: 'Added `open-next.config.ts`, `wrangler.jsonc` and `public/_headers`. The build script stays `next build`; the build command is `opennextjs-cloudflare build`, which runs it.',
      why: 'What `opennextjs-cloudflare migrate` writes, reproduced from the package’s templates (the command itself asks for a Cloudflare login). The R2 incremental cache is what serves the prerendered `/`: without it the page is rendered on demand.',
    },
    {
      fixture: 'cache-components',
      kind: 'configuration',
      what: 'In `open-next.config.ts` and `wrangler.jsonc`: a Durable Object queue and a D1 tag cache beside the R2 incremental cache.',
      why: 'The package’s documented recipe for a site that revalidates. `revalidateTag` needs a tag cache.',
    },
    {
      fixture: 'cache-components',
      kind: 'configuration',
      what: "`experimental.maxPostponedStateSize: '25mb'` in `next.config.mjs`. Not part of OpenNext’s documented setup.",
      why: 'Without it Next.js 16.5.3 asks `node:zlib` to inflate the page’s resume data with a 500 MiB limit, `workerd` refuses any limit above 128 MiB, Next.js falls back to a data-only resume, and the dynamic parts never reach the document: only the shell does.',
    },
  ],
  gaps: [
    {
      fixture: 'cache-components',
      feature: 'tag-stale-shell',
      why: 'Revalidating the tag of the `"use cache"` entry in the prerendered shell never replaces the shell: the request that regenerates it hangs in `workerd` and is cancelled. The tag of the entry read at request time does work. The build itself warns that Cache Components are not fully supported on Cloudflare yet.',
    },
    {
      fixture: 'cache-components',
      feature: 'tag-expire-shell',
      why: 'For the same reason, once the shell is expired rather than marked stale there is no old one to serve, and the page answers 500.',
    },
    {
      fixture: 'cache-components',
      feature: 'streaming',
      why: 'Passes only with the undocumented `maxPostponedStateSize` setting above, as does every other feature that reads a dynamic part of the page.',
    },
  ],
};
