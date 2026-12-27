import { builtinModules } from 'node:module';

import js from '@eslint/js';
import vitest from '@vitest/eslint-plugin';
import type { Linter } from 'eslint';
import prettierConfig from 'eslint-config-prettier';
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';
import importX from 'eslint-plugin-import-x';
import nodePlugin from 'eslint-plugin-n';
import perfectionist from 'eslint-plugin-perfectionist';
import promisePlugin from 'eslint-plugin-promise';
import redos from 'eslint-plugin-redos';
import regexp from 'eslint-plugin-regexp';
import security from 'eslint-plugin-security';
import sonarjs from 'eslint-plugin-sonarjs';
import unicorn from 'eslint-plugin-unicorn';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Everything on, then a short and justified opt-out list. Type-aware throughout: the rules that
 * catch the mistakes worth catching all need types.
 */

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
 * The adapter runs under Node inside `next build`, and the CLIs are Node processes of their own; the
 * runtime runs in a Function, where `nodejs_compat` gives it the Node built-ins it does use.
 */
const NODE_ONLY_FILES = [
  'packages/adapter/**/*.ts',
  ...CLI_FILES,
  'packages/auth/scripts/**/*.ts',
  'packages/sdk/scripts/**/*.ts',
  'tools/**/*.{ts,mts}',
  // What runs a local stack: Node, around the Workers it bundles.
  'packages/local/src/*.ts',
  'packages/local/test/**/*.ts',
  '*.config.ts',
  '**/*.config.ts',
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

/**
 * Plugin `configs` maps are index signatures typed as unions of legacy and flat shapes; resolve one
 * flat-config entry or fail loudly at load time. The cast is the single typed boundary to plugins.
 */
function configOf(configs: Record<string, unknown> | undefined, name: string): Linter.Config {
  const config = configs?.[name];
  if (config === undefined) {
    throw new Error(`ESLint plugin config "${name}" is missing.`);
  }
  return config as Linter.Config;
}

const NODE_BUILTINS = builtinModules.flatMap((name) =>
  name.startsWith('_') ? [] : [name, `node:${name}`],
);

/** Syntax no TypeScript here is written in. */
const RESTRICTED_SYNTAX = [
  { selector: 'TSEnumDeclaration', message: 'Use string literal unions instead of enums.' },
  {
    selector: 'TSParameterProperty',
    message: 'Parameter properties are not erasable syntax; declare fields explicitly.',
  },
  {
    selector: 'ExportDefaultDeclaration > ArrowFunctionExpression',
    message: 'Default-export a named function declaration, not an arrow function.',
  },
];

/**
 * zod's `z`, imported as a namespace in a package an application may compile into itself. zod's
 * entry hands its whole namespace out as the binding `z`, and Turbopack keeps everything behind
 * that binding once a module names it; imported as a namespace, the same calls leave what nothing
 * reads behind. Bundlers that shake either are no reason to write it the other way here.
 */
const ZOD_NAMESPACE_SYNTAX = [
  "ImportDeclaration[source.value='zod'][importKind!='type'] > ImportSpecifier[imported.name='z'][importKind!='type']",
  "ImportDeclaration[source.value='zod'][importKind!='type'] > ImportDefaultSpecifier",
].map((selector) => {
  return {
    selector,
    message: "Import zod as `import * as z from 'zod'`, which a bundler can shake.",
  };
});

export default defineConfig([
  globalIgnores([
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
  ]),

  // 1. Base JavaScript rules: everything on, then a short, justified opt-out list.
  {
    files: ['**/*.{ts,tsx,mts}'],
    ...js.configs.all,
  },
  {
    files: ['**/*.{ts,tsx,mts}'],
    rules: {
      camelcase: 'off', // `@typescript-eslint/naming-convention` owns naming; external field names (Sentry) stay as-is
      'capitalized-comments': 'off', // comments quote identifiers and URLs
      'class-methods-use-this': 'off', // Function/Durable Object handlers are shape-driven
      'consistent-return': 'off', // TypeScript `noImplicitReturns` covers this precisely
      'default-case': 'off', // `@typescript-eslint/switch-exhaustiveness-check` is stricter
      'func-style': ['error', 'declaration', { allowArrowFunctions: true }],
      'id-length': 'off', // short names are fine for indices and callbacks
      'init-declarations': 'off', // `let` without initializer is idiomatic for streaming state
      'max-classes-per-file': ['error', 3], // Function entry files export several classes
      'max-lines': ['error', { max: 500, skipBlankLines: true, skipComments: true }],
      'max-lines-per-function': 'off', // sonarjs cognitive complexity is the better signal
      'max-params': ['error', 4],
      'max-statements': 'off', // sonarjs cognitive complexity is the better signal
      'no-await-in-loop': 'off', // sequential origin requests are intentional in the prover
      'no-console': 'error',
      'no-continue': 'off',
      'no-duplicate-imports': 'off', // import-x/no-duplicates handles type-only imports correctly
      'require-atomic-updates': 'off', // false positives on sequential awaits in stream loops
      'no-inline-comments': 'off',
      'no-magic-numbers': 'off', // replaced by the TypeScript-aware variant below
      'no-negated-condition': 'off', // stylistic; unicorn owns the useful cases
      'no-plusplus': ['error', { allowForLoopAfterthoughts: true }],
      'no-shadow': 'off', // replaced by the TypeScript-aware variant below
      'no-ternary': 'off',
      'no-undefined': 'off', // `undefined` is the idiomatic "absent" value with exactOptionalPropertyTypes
      'no-underscore-dangle': 'off', // Next.js internals (`__next_f`, `_rsc`) appear in string constants
      'no-use-before-define': 'off', // replaced by the TypeScript-aware variant below
      'no-void': ['error', { allowAsStatement: true }],
      'no-warning-comments': ['error', { terms: ['todo', 'fixme', 'xxx'], location: 'anywhere' }],
      'one-var': 'off',
      'prefer-destructuring': 'off',
      'prefer-named-capture-group': 'off', // regexp plugin governs regex quality
      'arrow-body-style': 'off', // unicorn/consistent-arrow-return-style is the single source of truth
      'sort-imports': 'off', // oxfmt sorts imports
      'sort-keys': 'off', // perfectionist sorts objects where it matters
    },
  },

  // 2. TypeScript: strict + stylistic, type-aware, with extra rigor.
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    // Plain JavaScript config files (e.g. postcss.config.mjs) get no type-aware rules.
    files: ['**/*.{js,mjs,cjs}'],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    files: ['**/*.{ts,tsx,mts}'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-exports': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { fixStyle: 'inline-type-imports', prefer: 'type-imports' },
      ],
      '@typescript-eslint/explicit-module-boundary-types': 'error',
      '@typescript-eslint/naming-convention': [
        'error',
        { selector: 'default', format: ['camelCase'], leadingUnderscore: 'allow' },
        { selector: 'variable', format: ['camelCase', 'UPPER_CASE', 'PascalCase'] },
        { selector: 'function', format: ['camelCase', 'PascalCase'] },
        { selector: 'parameter', format: ['camelCase', 'PascalCase'], leadingUnderscore: 'allow' },
        { selector: 'typeLike', format: ['PascalCase'] },
        { selector: 'enumMember', format: ['PascalCase'] },
        { selector: 'import', format: ['camelCase', 'PascalCase'] },
        { selector: ['objectLiteralProperty', 'typeProperty', 'classProperty'], format: null },
      ],
      '@typescript-eslint/no-floating-promises': ['error', { ignoreVoid: false }],
      '@typescript-eslint/no-magic-numbers': [
        'error',
        {
          ignore: [-1, 0, 1, 2],
          ignoreArrayIndexes: true,
          ignoreDefaultValues: true,
          ignoreEnums: true,
          ignoreNumericLiteralTypes: true,
          ignoreReadonlyClassProperties: true,
          ignoreTypeIndexes: true,
        },
      ],
      '@typescript-eslint/no-misused-promises': [
        'error',
        { checksVoidReturn: { attributes: false } },
      ],
      '@typescript-eslint/no-restricted-types': [
        'error',
        {
          types: {
            '{}': { message: 'Use a precise object type or `Record<string, never>`.' },
            object: { message: 'Use a precise object type or `Record<string, unknown>`.' },
          },
        },
      ],
      '@typescript-eslint/no-shadow': 'error',
      '@typescript-eslint/no-unnecessary-condition': 'error',
      '@typescript-eslint/no-use-before-define': [
        'error',
        { functions: false, typedefs: false, ignoreTypeReferences: true },
      ],
      '@typescript-eslint/require-array-sort-compare': 'error',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/strict-boolean-expressions': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { considerDefaultExhaustiveForUnions: false, requireDefaultForNonUnion: true },
      ],
      'no-restricted-syntax': ['error', ...RESTRICTED_SYNTAX],
    },
  },

  // 3. Cross-plugin quality layers.
  configOf(unicorn.configs, 'all'),
  configOf(sonarjs.configs, 'recommended'),
  configOf(security.configs, 'recommended'),
  configOf(regexp.configs, 'flat/recommended'),
  configOf(promisePlugin.configs, 'flat/recommended'),
  // What a regular expression costs in the worst case, decided by `recheck` rather than guessed at
  // from the pattern's shape. This is the half the `regexp` rules above do not have: they look for
  // one match attempt that backtracks, and a pattern whose attempt is linear but is attempted from
  // every position in the subject is quadratic all the same — which is what CodeQL reports as
  // `js/polynomial-redos`, and what neither `no-super-linear-backtracking` nor
  // `no-super-linear-move` says a word about. A regular expression in this repository reads a
  // document, a header or a URL somebody else wrote, so the subject is theirs to choose.
  //
  // `ignoreErrors` off because the rule's own default is to say nothing when it could not decide,
  // and a check that has quietly stopped checking is the one outcome worth less than no check at
  // all: it would read as a clean run. A pattern it cannot answer for is reported as that.
  {
    files: ['**/*.{ts,tsx,mts}'],
    plugins: { redos },
    rules: { 'redos/no-vulnerable': ['error', { ignoreErrors: false }] },
  },
  configOf(perfectionist.configs, 'recommended-natural'),
  {
    files: ['**/*.{ts,tsx,mts}'],
    rules: {
      // Alphabetical ordering of declarations, object literals and type members destroys
      // semantic grouping; perfectionist is kept for collections where order carries no meaning.
      'perfectionist/sort-classes': 'off',
      'perfectionist/sort-exports': 'off', // oxfmt owns import/export order
      'perfectionist/sort-imports': 'off',
      'perfectionist/sort-interfaces': 'off',
      'perfectionist/sort-jsx-props': 'off',
      'perfectionist/sort-modules': 'off',
      'perfectionist/sort-named-exports': 'off',
      'perfectionist/sort-named-imports': 'off',
      'perfectionist/sort-object-types': 'off',
      'perfectionist/sort-objects': 'off',
      'perfectionist/sort-union-types': 'off',
      'promise/no-multiple-resolved': 'error',
      'promise/no-nesting': 'error',
      'sonarjs/cognitive-complexity': ['error', 15],
      'sonarjs/no-duplicate-string': 'error',
      'sonarjs/no-identical-functions': 'error',
      'unicorn/filename-case': [
        'error',
        { case: 'kebabCase', ignore: [/^\[.*\]/u, /^_/u, /\.d\.ts$/u] },
      ],
      'perfectionist/sort-switch-case': 'off', // case order follows the protocol, not the alphabet
      'security/detect-object-injection': 'off', // flags every computed access; TypeScript covers it
      'security/detect-unsafe-regex': 'off', // star height is not a cost; `redos/no-vulnerable` decides the worst case
      'unicorn/comment-content': 'off', // prose casing in comments is not a code-quality signal
      'unicorn/no-break-in-nested-loop': 'off', // `switch` inside parser loops is idiomatic
      'unicorn/no-non-function-verb-prefix': 'off', // zod schema names such as `createSiteRequestSchema` are nouns
      'unicorn/prefer-iterator-to-array': 'off', // `Iterator#toArray` is not in the ES2024 lib the tsconfigs name
      // Small request-path predicates keep direct comparisons without allocating an array per call.
      'unicorn/prefer-includes-over-repeated-comparisons': 'off',
      'unicorn/prefer-number-coercion': 'off', // `parseInt` with an explicit radix is intentional for tolerant header parsing
      'unicorn/consistent-boolean-name': 'off', // rejects idiomatic predicates (`startsWith`, `equals`)
      'unicorn/import-style': 'off',
      'unicorn/name-replacements': 'off', // dictionary renames conflict with Next.js/Workers conventions (ctx, params)
      'unicorn/no-array-front-mutation': 'off', // queues are FIFO by definition
      'unicorn/no-asterisk-prefix-in-documentation-comments': 'off', // standard JSDoc style
      'unicorn/no-await-expression-member': 'off',
      'unicorn/no-barrel-files': 'off', // package subpath entry points are barrels by design
      'unicorn/no-null': 'off', // React and Next.js APIs return `null`
      'unicorn/no-unreadable-new-expression': 'off', // `new URL(x).host` is idiomatic
      'unicorn/prefer-error-is-error': 'off', // `Error.isError` is not in the ES2024 lib the tsconfigs name
      'unicorn/prefer-uint8array-base64': 'off', // `Uint8Array#toBase64` is not in the ES2024 lib the tsconfigs name
      'unicorn/single-line-block-comment-style': 'off', // single-line JSDoc is idiomatic
      'unicorn/try-complexity': 'off', // a complexity budget of 1 per try block is unworkable for stream pumps
      'unicorn/prefer-top-level-await': 'off', // not valid in Next.js modules
      'unicorn/prevent-abbreviations': 'off', // Next.js conventions (`props`, `params`, `env`, `ref`)
      // unicorn 76 rewrote a family of rules that want a function's shape changed, and the four
      // below are settled one at a time rather than together: two are a setting this repository
      // disagrees with, and two are the rule itself.
      //
      // A guard that wraps up to three statements is a positive case — "when this applies, do
      // these" — and not a function body pushed sideways. At the default of one, both rules ask for
      // the remaining `if` of a two-branch loop to become a `continue` that falls off the end
      // anyway (`parseCacheControl`), and for two parallel conditionals over the same chunk to
      // become an early return (`request-body`). At four the wrapping really has become the
      // function, and the one site that reaches it now reads like the two guards above it.
      'unicorn/prefer-continue': ['error', { maximumStatements: 3 }],
      'unicorn/prefer-early-return': ['error', { maximumStatements: 3 }],
      // These two have no setting that fits. `prefer-ternary` wants `if (c) { return a; } return b;`
      // written as one ternary; that guard chain — one `if` per reason, in the order a reader meets
      // them — is the shape of nearly every classifier here, and `only-single-line` still asks for
      // 61 of them. `prefer-combined-guards` wants separately-reasoned guards merged with `||`,
      // which costs `filterShellResponseHeaders` the three distinct reasons it skips a header for.
      // The autofix is the second argument: it wrote `cond ? true : (…)` and `!(a > b)`, which
      // `unicorn/prefer-logical-operator-over-ternary` and `sonarjs/no-inverted-boolean-check` then
      // reject, and put both branches of `completeByItself` — a classified prerender and an
      // unclassified one — on one line, which is the distinction that function exists to draw.
      // Ternaries that do get written are still governed: `no-nested-ternary`,
      // `prefer-minimal-ternary` and `prefer-logical-operator-over-ternary` stay on.
      'unicorn/prefer-combined-guards': 'off',
      'unicorn/prefer-ternary': 'off',
      // unicorn 77 reports under six rules on code that 76 passed, and these two are off. Neither has
      // a setting.
      //
      // `no-manually-wrapped-comments` wants a comment's sentence on one line, for an editor to
      // wrap. Comments here are wrapped near the column the code is, as CONTRIBUTING.md asks, and
      // its fix would join 527 of them into lines far past it. It does not read a line with a
      // backtick or a bracket in it as prose, so the comments that keep their wrapping are the
      // ones that name code — two styles where there is one now.
      'unicorn/no-manually-wrapped-comments': 'off',
      // `no-unnecessary-array-flat-map` also wants `cond ? [x] : []` written `cond ? x : []`, and
      // every `flatMap` here that it reports is that one-or-none. The brackets are what say so:
      // both branches are lists, and `x` stays one item if its type becomes a list later, where the
      // unwrapped form would quietly flatten it. Its other case, `.flatMap((x) => [y])` for `.map`,
      // goes with it — nothing here is that.
      'unicorn/no-unnecessary-array-flat-map': 'off',
    },
  },

  // 3b. Import hygiene (import-x is ESLint 10 compatible; eslint-plugin-import is not).
  {
    files: ['**/*.{ts,tsx,mts}'],
    plugins: { 'import-x': importX },
    settings: {
      'import-x/resolver-next': [createTypeScriptImportResolver({ alwaysTryTypes: true })],
    },
    rules: {
      'import-x/no-anonymous-default-export': 'error',
      'import-x/no-cycle': 'error',
      'import-x/no-default-export': 'error',
      'import-x/no-duplicates': ['error', { 'prefer-inline': true }],
      'import-x/no-self-import': 'error',
      'import-x/no-useless-path-segments': ['error', { noUselessIndex: true }],
    },
  },

  // The adapter writes the bundle and says what it did while `next build` runs.
  {
    files: ['packages/adapter/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    // The adapter reads and writes the build output Next.js hands it, on a Node version without
    // Temporal, so every path it touches comes from that output rather than from a literal.
    //
    // Its regular expressions read the same output: a path under `.next`, a line of a bundle trace,
    // or the compiled source of Next.js itself, which the patches match to rewrite. What a quadratic
    // match would cost is a developer's own build, over input that developer chose — and the
    // patterns the patches match by are held byte for byte against every supported Next.js release
    // (`check:patches`), which rewriting them for a cost nobody pays would put at risk. The rule
    // stays on for `packages/core` and the runtime, where the subject is a document, a header or a
    // URL somebody else wrote.
    files: ['packages/adapter/**/*.ts'],
    rules: {
      'redos/no-vulnerable': 'off',
      'security/detect-non-literal-fs-filename': 'off',
      'unicorn/prefer-temporal': 'off',
    },
  },

  // The modules of the adapter that write JavaScript: the entry tables it feeds the bundlers, the
  // rewrites the patches apply, and the `define` values Rolldown substitutes as source.
  //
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
  {
    files: ['*.config.ts', '**/*.config.{ts,mts}', 'eslint.config.ts'],
    rules: {
      '@typescript-eslint/no-magic-numbers': 'off',
      'import-x/no-default-export': 'off',
      'max-lines': 'off',
      'sonarjs/no-duplicate-string': 'off',
      // A config file is loaded for its default export, which is the call that builds it.
      'unicorn/no-top-level-side-effects': 'off',
    },
  },
  {
    files: ['**/*.d.ts'],
    rules: { 'import-x/no-default-export': 'off' },
  },

  // Node-only files: the adapter, and this repository's own configuration.
  {
    files: NODE_ONLY_FILES,
    ...configOf(nodePlugin.configs, 'flat/recommended-module'),
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: NODE_ONLY_FILES,
    rules: {
      'n/no-missing-import': 'off', // TypeScript resolves these
      'n/no-process-env': 'off',
      'n/no-unpublished-import': 'off',
    },
  },

  // A CLI is a program a developer runs, and it says so on the terminal it was run from.
  // The paths it reads and writes are the ones under the project it was pointed at.
  // It ends the process with the code something else reads back: `upwind dev`'s supervisor, or
  // whoever started `create-upwind` and the install it ran.
  // A restart is an exit code rather than an exception, because Next.js's dev tooling exits from inside.
  //
  // After the Node-only config above, which is what turns `n/no-process-exit` on: in a flat config
  // the later entry decides.
  {
    files: CLI_FILES,
    rules: {
      'n/no-process-exit': 'off',
      'no-console': 'off',
      'security/detect-child-process': 'off', // the commands are this program's own names, never a user's
      'security/detect-non-literal-fs-filename': 'off',
      // `git` and `pnpm` are reached the way a developer reaches them, through their own PATH. An
      // absolute path would run something other than the tool they use.
      'sonarjs/no-os-command-from-path': 'off',
      'unicorn/no-process-exit': 'off',
      'unicorn/prefer-temporal': 'off', // the Node version this runs on has no Temporal
    },
  },

  // The tools are programs a maintainer runs, and what they have to say is the whole of their
  // output. The paths they touch are under a directory they made themselves, or under a package
  // they just fetched — neither is a literal anyone could have written here.
  {
    files: ['tools/**/*.{ts,mts}'],
    rules: {
      'no-console': 'off',
      'security/detect-non-literal-fs-filename': 'off',
    },
  },

  // A local stack serves the build it is told to, from wherever it was told it is, on a Node version
  // without Temporal; its suites build the stacks they ask in directories of their own.
  {
    files: ['packages/local/src/*.ts', 'packages/local/test/**/*.ts'],
    rules: {
      'security/detect-non-literal-fs-filename': 'off',
      'unicorn/prefer-temporal': 'off',
    },
  },

  // A build script is the same kind of program: it says what it produced, and the only paths it
  // touches are the ones it is about to write, under its own package.
  {
    files: ['packages/auth/scripts/**/*.ts', 'packages/sdk/scripts/**/*.ts'],
    rules: {
      'no-console': 'off',
      'security/detect-child-process': 'off', // `tsc`, resolved from this package's own install
      'security/detect-non-literal-fs-filename': 'off',
    },
  },

  // Five entry points whose whole subject is one value, which is the one they export by default:
  // `import db from '@stayingupwind/sdk/db'` is the line this package exists to make possible, and
  // `import { db }` would be the same word twice.
  {
    files: ['packages/sdk/src/{db,kv,blob,durable-object,ai}.ts'],
    rules: { 'import-x/no-default-export': 'off' },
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
    rules: { 'import-x/no-nodejs-modules': 'error' },
  },

  // The native cache is explicitly Node-only. Worker thread messages are not window messages.
  {
    files: ['packages/cache/src/native/**/*.ts', 'packages/cache/test/native/**/*.ts'],
    rules: {
      'no-restricted-imports': 'off',
      'import-x/no-nodejs-modules': 'off',
      'unicorn/require-post-message-target-origin': 'off',
    },
  },

  // This local Worker has nodejs_compat; its async context attributes only its own reads.
  // Other Workers and Node built-ins retain their existing restrictions.
  {
    files: ['packages/local/src/workers/edge.ts'],
    rules: {
      'import-x/no-nodejs-modules': ['error', { allow: ['node:async_hooks'] }],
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
    rules: { 'import-x/no-default-export': 'off' },
  },

  // A Worker's logger writes each line to the console, which is where a Worker's logs are read.
  {
    files: [
      'packages/{cache,workflow}/src/logger.ts',
      'packages/edge/src/{blob,observability}/logger.ts',
    ],
    rules: { 'no-console': 'off' },
  },

  // An application may compile `@stayingupwind/host` into itself, so its zod is a namespace.
  {
    files: ['packages/host/**/*.ts'],
    rules: { 'no-restricted-syntax': ['error', ...RESTRICTED_SYNTAX, ...ZOD_NAMESPACE_SYNTAX] },
  },

  // The suites. A literal in a test is the case it is about, and the same literal across tests is
  // the same case: naming either would hide what each test asks.
  {
    files: TEST_FILES,
    ...configOf(vitest.configs, 'all'),
  },
  {
    files: TEST_FILES,
    rules: {
      '@typescript-eslint/no-magic-numbers': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
      'max-lines': 'off',
      'sonarjs/no-duplicate-string': 'off',
      'sonarjs/no-clear-text-protocols': 'off', // `http://` literals are test data
      'sonarjs/no-hardcoded-ip': 'off', // IP literals are test data
      'unicorn/prefer-https': 'off', // `http://` literals are test data
      // `expectTypeOf` asserts at typecheck rather than at runtime; a test that makes one is not a
      // test without assertions.
      'vitest/expect-expect': [
        'error',
        { assertFunctionNames: ['expect', 'expectTypeOf', 'assert'] },
      ],
      'vitest/max-expects': ['error', { max: 8 }],
      'vitest/no-hooks': 'off',
      'vitest/prefer-describe-function-title': 'off', // a title names a behaviour, not only a function
      'vitest/prefer-expect-assertions': 'off',
      'vitest/require-mock-type-parameters': 'off',
    },
  },

  // Prettier last: it turns off every stylistic rule the formatter owns.
  {
    // This fixed public compiler input deliberately retains one server-only selection marker.
    files: ['tools/native-pages-handler-profile/fixture/pages/index.js'],
    rules: { 'unicorn/no-global-object-property-assignment': 'off' },
  },
  prettierConfig,
]);
