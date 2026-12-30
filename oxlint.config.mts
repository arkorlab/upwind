import { builtinModules } from 'node:module';

import * as regexp from 'eslint-plugin-regexp';
import security from 'eslint-plugin-security';
import { defineConfig } from 'oxlint';

/**
 * The two commands a developer runs: one in front of a dev server, one that writes a project — and
 * the telemetry both of them report, which is a part of each of them.
 */
const CLI_FILES = [
  'packages/upwind/**/*.ts',
  'packages/create-upwind/**/*.ts',
  'packages/telemetry/**/*.ts',
];
/**
 * What has to hold wherever it is evaluated, so it can be read by both of the above — and, for the
 * SDK and the auth wrapper, by an application, which is a Function as often as it is a development
 * server. The restriction that follows from it — no Node.js built-ins — is what holds the auth
 * package to reading its secret off the environment rather than off the disk the CLI keeps it on.
 */
const RUNTIME_NEUTRAL_FILES = [
  'packages/auth/src/**/*.ts',
  'packages/core/**/*.ts',
  // Read by an edge, by the cache behind it and by whatever deploys to them, each of which may run
  // as a Worker or under Node.
  'packages/host/**/*.ts',
  // Run by whatever deploys a build, which may be a Worker or a command under Node.
  'packages/deploy/**/*.ts',
  // A Worker's, and a Function's: the cache's authority and gateways, and the client a Function
  // reaches them with. Its adapter preset runs under Node, and says so where it imports a built-in.
  'packages/cache/**/*.ts',
  // A Worker's: the edge in front of a deployment. Where it compresses a document as it goes out, it
  // reads the one built-in the Workers runtime gives it for that, and says so.
  'packages/edge/**/*.ts',
  // A local stack's own Workers. The rest of `packages/local` runs them from Node, listed below.
  'packages/local/src/workers/**/*.ts',
  // The Workers `upwind deploy` puts on an account; the command around them runs under Node.
  'packages/upwind/src/deploy/workers/**/*.ts',
  // A Worker's, and a Function's: the World's objects, and the client a Function reaches them with.
  // What the client keeps for as long as one delivery takes it keeps in the one built-in for that,
  // which a Function has, and says so.
  'packages/workflow/**/*.ts',
  'packages/sdk/src/**/*.ts',
];
/** The suites, and what they share, wherever a package or a tool keeps them. */
const TEST_FILES = ['**/*.{test,spec}.{ts,mts}', '**/test/**/*.{ts,mts}'];
const NODE_BUILTINS = builtinModules.flatMap((name) =>
  name.startsWith('_') ? [] : [name, `node:${name}`],
);

export default defineConfig({
  jsPlugins: [
    './tools/oxlint-rules.mjs',
    'eslint-plugin-security',
    'eslint-plugin-regexp',
    'eslint-plugin-redos',
  ],
  ignorePatterns: [
    '**/node_modules/**',
    '**/dist/**',
    '**/.next/**',
    '**/.arkor/**',
    // A worktree an agent put under its own tool directory: a second checkout of this repository is
    // not a second thing to lint (`.gitignore` says the same for git).
    '.claude/worktrees/**',
    // An application this repository writes for somebody else, not one it runs: it is held to the
    // conventions of a Next.js project, which are not these.
    'packages/create-upwind/templates/**',
    // Applications `tools/next-matrix` builds with a Next.js of their own. They are input to a
    // build, not code of this repository's: what they may say is Next.js's to decide, and a
    // `"use cache"` directive or a `?module` import is not this configuration's business.
    'fixtures/**',
    // The project's own site: an application outside this workspace, on the published packages and
    // its own lockfile. This configuration is type-aware and written for Node, and nothing in it
    // knows what a React component or a Server Action is; `next build` is what checks that project.
    'web-site/**',
    // The standalone Next.js examples each have their own install and TypeScript project.
    'examples/next-cache-components/**',
    'examples/next-go/**',
    'examples/next-rust/**',
    // The build comparison: applications other tools build with a Next.js, a Vite and a Wrangler of
    // their own, and the scripts that time them. A project outside this workspace, with nothing
    // installed here and its own `tsc`; what its fixtures may say is for those tools to decide.
    'benchmarks/**',
    // Cases copied out of Next.js's own suite, run inside its checkout by the deploy tests: its code,
    // kept as upstream wrote it (`tools/deploy-tests/src/population.ts`).
    'tools/deploy-tests/supplements/**',
    // Applications a coding agent is asked to try upwind on, each installed where it is copied to.
    'tools/agent-eval/cases/**',
    // What is copied beside a test application, and resolved there: nothing here has its packages.
    'tools/deploy-tests/adapters/**',
  ],
  plugins: ['typescript', 'unicorn', 'oxc', 'import', 'promise', 'node'],
  categories: { correctness: 'error', suspicious: 'error' },
  rules: {
    'no-console': 'error',
    // TypeScript checks returns with noImplicitReturns. Boundary code narrows external data.
    'typescript/consistent-return': 'off',
    'typescript/no-unsafe-type-assertion': 'off',
    'typescript/no-unsafe-class-instance-assignment': 'off',
    // Next.js internals use leading underscores. Nested helpers often belong to their caller.
    'no-underscore-dangle': 'off',
    'unicorn/consistent-function-scoping': 'off',
    'import/no-default-export': 'error',
    'typescript/no-floating-promises': ['error', { ignoreVoid: false }],
    'typescript/no-misused-promises': 'error',
    'typescript/no-explicit-any': 'error',
    'typescript/no-unnecessary-condition': 'error',
    'typescript/strict-boolean-expressions': 'error',
    'typescript/restrict-template-expressions': ['error', { allowNumber: true }],
    'typescript/no-unsafe-assignment': 'error',
    'typescript/no-unsafe-member-access': 'error',
    'typescript/no-unsafe-call': 'error',
    'typescript/no-unsafe-argument': 'error',
    'typescript/no-unsafe-return': 'error',
  },
  overrides: [
    // The workspace tsconfigs exclude JavaScript. Keep the syntax checks on those files.
    {
      files: ['**/*.{js,mjs,cjs}'],
      rules: {
        'typescript/no-floating-promises': 'off',
        'typescript/strict-boolean-expressions': 'off',
        'typescript/no-unsafe-assignment': 'off',
        'typescript/no-unsafe-member-access': 'off',
        'typescript/no-unsafe-call': 'off',
        'typescript/no-unsafe-argument': 'off',
        'typescript/no-unsafe-return': 'off',
      },
    },
    // The standalone profiler uses toSorted and indexed access outside the root tsconfig.
    {
      files: ['tools/native-pages-handler-profile/format.mts'],
      rules: { 'typescript/no-unsafe-call': 'off', 'typescript/no-unsafe-return': 'off' },
    },
    {
      files: ['tools/native-pages-handler-profile/options.mts'],
      rules: { 'typescript/no-unnecessary-condition': 'off' },
    },
    // CompressionFormat varies across the Node and DOM declarations.
    {
      files: ['packages/host/test/splice-document.test.ts'],
      rules: { 'typescript/no-unnecessary-type-assertion': 'off' },
    },
    {
      files: ['tools/next-matrix/src/websocket.ts'],
      rules: { 'import/no-named-as-default': 'off' },
    },
    {
      files: ['**/*.{ts,tsx,mts}'],
      rules: {
        'upwind/named-default-function': 'error',
        ...security.configs.recommended.rules,
        ...regexp.configs.recommended.rules,
        // Indexed reads are checked by TypeScript. recheck measures regex cost instead of star height.
        'security/detect-object-injection': 'off',
        'security/detect-unsafe-regex': 'off',
        'redos/no-vulnerable': ['error', { ignoreErrors: false }],
        // Only value imports can form a cycle in emitted JavaScript.
        'import/no-cycle': ['error', { ignoreTypes: true }],
        'import/no-duplicates': ['error', { preferInline: true }],
        'import/no-self-import': 'error',
        'import/no-anonymous-default-export': 'error',
        'typescript/explicit-module-boundary-types': 'error',
        'typescript/consistent-type-exports': 'error',
        'typescript/consistent-type-imports': [
          'error',
          { fixStyle: 'inline-type-imports', prefer: 'type-imports' },
        ],
        'typescript/require-array-sort-compare': 'error',
        'typescript/switch-exhaustiveness-check': [
          'error',
          { considerDefaultExhaustiveForUnions: false, requireDefaultForNonUnion: true },
        ],
        'upwind/no-enum': 'error',
        'upwind/no-parameter-property': 'error',
      },
    },
    // The adapter matches Next.js build output rather than request data.
    { files: ['packages/adapter/**/*.ts'], rules: { 'redos/no-vulnerable': 'off' } },
    // Build tools and local stacks work with paths supplied by the developer.
    {
      files: [
        ...CLI_FILES,
        'tools/**/*.{ts,mts}',
        'packages/{adapter,auth/scripts,sdk/scripts}/**/*.ts',
        'packages/local/src/*.ts',
        'packages/local/test/**/*.ts',
      ],
      rules: { 'security/detect-non-literal-fs-filename': 'off' },
    },
    {
      files: [...CLI_FILES, 'packages/{auth,sdk}/scripts/**/*.ts'],
      rules: { 'security/detect-child-process': 'off' },
    },
    { files: ['tools/oxlint-rules.mjs'], rules: { 'import/no-default-export': 'off' } },
    {
      files: [
        'tools/native-pages-handler-profile/fixture/**/*.{js,mjs}',
        'packages/adapter/src/rust-routes/webpack-wasm-loader.mjs',
      ],
      rules: { 'import/no-default-export': 'off', 'oxc/no-this-in-exported-function': 'off' },
    },
    { files: ['packages/adapter/src/rust-routes/instances.mjs'], rules: { 'no-shadow': 'off' } },
    {
      files: [
        'packages/runtime/src/function.ts',
        'packages/adapter/test/middleware-flight.test.ts',
      ],
      rules: { 'import/no-unassigned-import': 'off' },
    },
    {
      files: ['packages/upwind/src/resources/bun-workers.ts'],
      rules: { 'unicorn/require-post-message-target-origin': 'off' },
    },
    {
      files: ['packages/adapter/types/index.d.ts'],
      rules: { 'unicorn/require-module-specifiers': 'off' },
    },
    {
      files: [
        'packages/upwind/test/migrate/blockers.test.ts',
        'packages/adapter/test/page-bodies.test.ts',
      ],
      rules: { 'vitest/no-conditional-expect': 'off' },
    },
    {
      files: ['packages/upwind/test/named-stores.test.ts'],
      rules: { 'no-unsafe-optional-chaining': 'off' },
    },

    {
      files: [
        ...CLI_FILES,
        'tools/**/*.{ts,mts}',
        'packages/{adapter,auth/scripts,sdk/scripts}/**/*.ts',
      ],
      rules: { 'no-console': 'off' },
    },
    { files: ['**/*.config.{ts,mts}', '**/*.d.ts'], rules: { 'import/no-default-export': 'off' } },
    // `JSON.stringify` is an escape for JSON, and JSON is not JavaScript: it leaves `<`, `>` and the
    // two line separators U+2028 and U+2029 as themselves, so a value that carries one ends the
    // literal it was meant to sit inside. Every value these modules embed comes from the build output
    // rather than from a literal here, and `jsLiteral` (`codegen.ts`) is what escapes one for the
    // source it is written into. Nothing in these files writes JSON as JSON — that is `manifests.ts`
    // and `index.ts`, and the messages that quote a value are `dev-prefix.ts`'s.
    {
      files: [
        'packages/adapter/src/edge.ts',
        'packages/adapter/src/function.ts',
        'packages/adapter/src/patches/*.ts',
        'packages/adapter/src/wasm.ts',
      ],
      rules: {
        'no-restricted-properties': [
          'error',
          {
            object: 'JSON',
            property: 'stringify',
            message: 'Generated JavaScript embeds a value through `jsLiteral` (`codegen.ts`).',
          },
        ],
      },
    },

    // Five entry points whose whole subject is one value, which is the one they export by default:
    // `import db from '@stayingupwind/sdk/db'` is the line this package exists to make possible, and
    // `import { db }` would be the same word twice.
    {
      files: ['packages/sdk/src/{db,kv,blob,durable-object,ai}.ts'],
      rules: { 'import/no-default-export': 'off' },
    },

    // What both of the others are built on: it must hold wherever it is evaluated.
    {
      files: RUNTIME_NEUTRAL_FILES,
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: NODE_BUILTINS.map((name) => {
              return {
                name,
                message: 'This package must stay runtime-neutral: no Node.js built-in modules.',
              };
            }),
          },
        ],
      },
    },

    // The packages that serve a deployment are refused a Node.js built-in by its resolved name as well
    // as by the specifiers above, as they are wherever they are developed beside a host.
    {
      files: [
        'packages/{cache,deploy,edge,host,workflow}/**/*.ts',
        'packages/local/src/workers/**/*.ts',
        'packages/upwind/src/deploy/workers/**/*.ts',
      ],
      rules: { 'import/no-nodejs-modules': 'error' },
    },
    // The native cache is explicitly Node-only. Worker thread messages are not window messages.
    {
      files: ['packages/cache/src/native/**/*.ts', 'packages/cache/test/native/**/*.ts'],
      rules: {
        'no-restricted-imports': 'off',
        'import/no-nodejs-modules': 'off',
        'unicorn/require-post-message-target-origin': 'off',
      },
    },

    // This local Worker has nodejs_compat; its async context attributes only its own reads.
    // Other Workers and Node built-ins retain their existing restrictions.
    {
      files: ['packages/local/src/workers/edge.ts'],
      rules: {
        'import/no-nodejs-modules': ['error', { allow: ['node:async_hooks'] }],
        'no-restricted-imports': [
          'error',
          {
            paths: NODE_BUILTINS.filter((name) => name !== 'node:async_hooks').map((name) => {
              return {
                name,
                message: 'This package must stay runtime-neutral: no Node.js built-in modules.',
              };
            }),
          },
        ],
      },
    },
    // A Worker's entry is loaded for its default export, which is the Worker.
    {
      files: [
        'packages/cache/src/prefetch/worker.ts',
        'packages/cache/src/standalone/{read-worker,worker}.ts',
        'packages/edge/src/{blob,standalone}/worker.ts',
        'packages/local/src/workers/{agent,edge,outbound}.ts',
        'packages/upwind/src/deploy/workers/{agent,edge}.ts',
        'packages/workflow/src/{dispatcher,worker}.ts',
      ],
      rules: { 'import/no-default-export': 'off' },
    },

    // A Worker's logger writes each line to the console, which is where a Worker's logs are read.
    {
      files: [
        'packages/{cache,workflow}/src/logger.ts',
        'packages/edge/src/{blob,observability}/logger.ts',
      ],
      rules: { 'no-console': 'off' },
    },

    { files: ['packages/host/**/*.ts'], rules: { 'upwind/namespace-zod': 'error' } },
    {
      files: TEST_FILES,
      plugins: ['typescript', 'unicorn', 'oxc', 'import', 'promise', 'node', 'vitest'],
      rules: {
        'vitest/require-mock-type-parameters': 'off',
        'vitest/expect-expect': [
          'error',
          { assertFunctionNames: ['expect', 'expectTypeOf', 'assert'] },
        ],
        'vitest/max-expects': ['error', { max: 8 }],
        'vitest/no-focused-tests': 'error',
      },
    },
  ],
});
