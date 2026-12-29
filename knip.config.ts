import type { KnipConfig } from 'knip';

/**
 * Dead-code detection for every workspace package: CI fails on an unused file, an unused
 * dependency or an export nothing imports, and on a setting below that no longer excuses anything.
 *
 * What a package's own `exports` names is not asked about: its readers are applications and a
 * host's own code, none of which is in this repository. `packages/edge` and `packages/cache` name
 * every module of theirs (`./internal/*`), so an export unused there is found by reading alone.
 */
const config: KnipConfig = {
  // An export only its own file uses is live code: it costs a word, not a function to maintain.
  ignoreExportsUsedInFile: true,
  treatConfigHintsAsErrors: true,
  workspaces: {
    // The native server, the Rust route's Webpack loader and the module that makes its instances are
    // loaded by generated paths.
    // The database drivers `test/database-*.test.ts` bundle, the mailer of `test/mail-pools.test.ts`,
    // shiki's engine in `test/embedded-wasm.test.ts` and the SSH client in `test/ssh2.test.ts` are
    // imported by the applications these write, not by a module of their own, and
    // `test/http2-wrapper.test.ts` bundles its package from where it is installed.
    // `test/published-types.ts` is read by `tsc` alone: it holds the main entry's declarations to the
    // sources.
    'packages/adapter': {
      entry: [
        'src/native/server.ts',
        // Phinbel loads these through its own entry and the compiler's loader paths.
        'dist/phinbel/dist/{config.js,core.js,next-boundary.js,webpack.js,*.cjs,adapters/**/*.{js,cjs}}',
        'src/rust-routes/instances.mjs',
        'src/rust-routes/webpack-wasm-loader.mjs',
        'test/published-types.ts',
      ],
      ignoreDependencies: [
        // Phinbel bundles the codec inputs and uses webpack's types at build time.
        '@agntn/compressions',
        'readable-stream',
        'webpack',
        // The resolver selects the fallback and the plugin factory loads unplugin.
        'crc-universal',
        'unplugin',
        '@neondatabase/serverless',
        '@shikijs/engine-oniguruma',
        'arkor',
        'bluebird',
        'bottleneck',
        'drizzle-orm',
        'es6-promise',
        'http2-wrapper',
        'ioredis',
        'mariadb',
        'mysql2',
        'nodemailer',
        'p-queue',
        'p-queue-6',
        'p-queue-9',
        'pg',
        'postgres',
        'postgres-4',
        'redis',
        'redis-4',
        'redis-5',
        'rsvp',
        'sequelize-pool',
        'ssh2',
        'ssh2-1',
        'tarn',
        'undici',
        'undici-6',
        'undici-7',
        'ws-7',
      ],
    },
    // Three entry points, and `exports` names the `dist` they are built into — the same arrangement
    // as the SDK below, and named here for the same reason.
    'packages/auth': { entry: ['src/{index,next,client}.ts'] },
    'packages/core': {},
    'packages/host': {},
    'packages/deploy': {},
    // The Workers pool loads the dispatch handler and Durable Objects by this entrypoint.
    'packages/workflow': { entry: ['test/workers/main.ts'] },
    'packages/cache': {
      // The native file-safety regression creates a FIFO with the host's own utility.
      ignoreBinaries: ['mkfifo'],
    },
    'packages/edge': { ignoreDependencies: ['arkor'] },
    // A local stack's Workers are bundled by path (`bundleWorker`), so nothing imports them.
    'packages/local': { entry: ['src/workers/{agent,edge,outbound}.ts'] },
    // `templates/` is what this package copies, not what it runs: files nothing imports, on purpose.
    'packages/create-upwind': { ignore: ['templates/**'] },
    // `arkor:*` are the modules the adapter generates beside the runtime and resolves for it, not an
    // npm package.
    'packages/runtime': {
      // The native compiler selects these through build-time aliases rather than source imports, the
      // last two in place of the module of the same exports a Worker has (`emit.ts`).
      entry: ['src/native/{function,environment,cache-host,entry,image-source-fetch}.ts'],
      ignoreDependencies: ['arkor'],
    },
    // `exports` names the `dist` the SDK entry points are built into — so the sources behind
    // them are named here rather than looked for through files this has not built.
    'packages/sdk': {
      entry: [
        'src/{index,db,kv,blob,durable-object,ai,workflow,service,logs,websocket,errors}.ts',
        'scripts/check-ai-types.ts',
        'test/consumer-types/errors.ts',
        'test/consumer-types/logs.ts',
        'test/consumer-types/service.ts',
        'test/consumer-types/websocket.ts',
      ],
    },
    'packages/upwind': {
      entry: [
        // `upwind build` tells Next.js to preload these modules by path.
        'src/build/root-hints-entry.ts',
        'src/resources/entry.ts',
        // The Workers a deploy ships are bundled by path, too.
        'src/deploy/workers/{agent,edge}.ts',
        // A program the star question's suite runs under a PTY, by path.
        'test/star/driver.ts',
      ],
      // Imported by `@stayingupwind/local`, which the command's `dist` bundles, and kept out of that
      // bundle for the Public Suffix List it carries: the command installs it instead.
      ignoreDependencies: ['tldts'],
    },
    // The readers, and the server a local target serves a fixture with, are started as child
    // processes by path, so nothing here imports them.
    'tools/deploy-tests': {
      entry: [
        'src/read-env.ts',
        'src/read-suite-env.ts',
        'src/install-npm.ts',
        'src/serve-cloudflare.ts',
        'src/runner-watchdog.ts',
        // A job's on an account, started by a script, by a hook or by the workflow.
        'src/account/{install-upwind,job,keep,probe,record,summarize,through-relay,write-plan}.ts',
        'src/account/check-hooks.ts',
        'test/account/fake-network.ts',
      ],
      // Local release-verification fixtures use the host's GnuPG installation.
      ignoreBinaries: ['gpg', 'gpgconf'],
    },
    // The file-safety regression creates a FIFO with the host's own utility.
    'tools/vocabulary': { ignoreBinaries: ['mkfifo'] },
  },
  // Applications the matrix builds with a Next.js of their own, not code of this repository's — and
  // the site, which is an application too: its own project, its own lockfile, and its own install of
  // the published packages, none of which this workspace's dependency graph knows anything about.
  ignore: [
    'fixtures/**',
    'web-site/**',
    'examples/next-cache-components/**',
    'examples/next-go/**',
    'examples/next-rust/**',
    // The build comparison's fixtures and scripts: run by path, outside this workspace, against
    // installs it makes for itself in a directory outside this repository.
    'benchmarks/**',
    // Pinned public compiler inputs are copied into an isolated CI project with its own install.
    'tools/native-pages-handler-profile/fixture/**',
    // Applications a coding agent is asked to try upwind on, each installed where it is copied to.
    'tools/agent-eval/cases/**',
    // Cases copied out of Next.js's own suite, which the deploy tests write into its checkout.
    'tools/deploy-tests/supplements/**',
    // Copied beside each application the deploy tests put on an account, and resolved there.
    'tools/deploy-tests/adapters/**',
  ],
};

export default config;
