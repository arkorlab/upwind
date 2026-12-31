import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import migrate from '@oxlint/migrate';
import type { Linter } from 'eslint';

import eslintConfig from '../eslint.config.ts';

/**
 * `.oxlintrc.json`, derived from `eslint.config.ts`: `pnpm oxlint-config:generate` writes it, and
 * `pnpm oxlint-config:check` fails when it no longer says what the ESLint config makes of it.
 *
 * oxlint runs the rules it implements natively over the whole repository in seconds, where ESLint
 * takes more than ten minutes; `pnpm lint:fast` and CI's `oxlint` job use it for a first answer.
 * It is a subset and never the verdict — ESLint still runs every rule — so it has to report nothing
 * ESLint would not: a first answer that cries wolf teaches people to ignore it. Each rule cut to
 * keep it that way is in `DIVERGENT`, with what oxlint reported on a tree ESLint passes.
 *
 * No JavaScript plugins: oxlint's are an alpha that cannot give a plugin's rule the type information
 * several of this config's (`sonarjs`) ask for. What only a plugin has — `redos`, `regexp`,
 * `security`, `sonarjs`, `perfectionist` — is therefore ESLint's alone.
 *
 * The type-aware rules of typescript-eslint are in, and run with `--type-aware`
 * (`pnpm lint:fast --type-aware`), through tsgolint: typescript-go, the compiler TypeScript 7 is.
 * Without the flag they are skipped, and nothing has to be built first.
 *
 * tsgolint gives a file the program of the tsconfig whose root files include it, and one that is only
 * imported gets the compiler's defaults instead: a newer built-in is then an error type, and the
 * `no-unsafe-*` rules report each use of it. That is not a divergence of the rules; name the file in
 * its tsconfig's `include`.
 */

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const CONFIG_FILE = path.join(REPO_ROOT, '.oxlintrc.json');

/**
 * Rules oxlint implements, but not as ESLint does here: on a tree ESLint passes (2026-12-31, oxlint
 * 1.100.0 and tsgolint 7.1.2000, `--type-aware`), oxlint reported each of them, as many times as the
 * reason says. When oxlint reports something ESLint does not, the rule belongs here, with its count.
 */
const DIVERGENT: Readonly<Record<string, string>> = {
  'vitest/no-conditional-in-test': '2063: counts `??` and the like in a test as a conditional',
  'unicorn/no-useless-undefined': '1023: takes `resolve(undefined)` and the like as useless',
  'unicorn/consistent-function-scoping': '47: wants helpers inside callbacks hoisted',
  'unicorn/prefer-number-properties': '43: asks for `Number.NaN`',
  'unicorn/prefer-string-raw': '37: asks for it on a string with any escaped backslash',
  'unicorn/no-array-callback-reference': '21: a type guard or function handed to an array method',
  // oxlint has no `n` plugin, and takes a directive naming one of its rules for one naming none.
  'unicorn/no-abusive-eslint-disable': '7: an `eslint-disable` naming an `n/` rule',
  'no-inner-declarations': '4: a function declared in a block, which strict mode scopes to it',
  'unicorn/no-immediate-mutation': '4: a `Map` or `Set` added to after it is built from a list',
  'unicorn/prefer-includes': '3: `some()` over a tuple whose element type `includes` would refuse',
  'no-unsafe-optional-chaining': '2, in one test file',
  'unicorn/no-array-method-this-argument': "2: reads a store's own `find(a, b)` as `Array#find`",
  'unicorn/no-typeof-undefined': '2: `typeof` of a global that may not be declared at all',
  'unicorn/no-useless-switch-case': '2: a `case undefined:` written out beside `default:`',
  'vitest/no-conditional-expect': '2: an `expect` in a helper, outside any test',
  'promise/no-return-wrap': '1: `Promise.resolve()` returned from a callback that is not a `then`',
  'unicorn/explicit-timer-delay': '1: `setTimeout(resolve)`',
  'unicorn/prefer-array-index-of': '1: `findIndex` over a tuple whose element type is narrower',
  'unicorn/prefer-export-from': '1: an import that is also used in the module',
  'unicorn/prefer-single-call': "1: a stream's `push`, which takes one chunk",
  'unicorn/prefer-type-error': '1: an `instanceof` guard of an error class',
  'unicorn/require-module-specifiers': '1: the `export {}` that ends a declaration file',
  'unicorn/require-post-message-target-origin': '1: a worker thread, which has no origin',
};

type Rules = Record<string, Linter.RuleEntry>;

interface OxlintConfig {
  rules?: Rules | undefined;
  overrides?: { rules?: Rules | undefined }[] | undefined;
  [key: string]: unknown;
}

/**
 * A regular expression in a rule's options, as oxlint takes one: a string, which oxlint
 * compiles with Rust's `regex` crate as it stands (`deserialize_regex_vec`). The migration hands
 * it over as the `RegExp` the ESLint config holds, which JSON would make `{}`.
 *
 * The flags go into the string: `i`, `m` and `s` as the same inline flags, and `u` as nothing,
 * since that engine is Unicode-aware throughout. A flag it has no equivalent for is refused, not
 * dropped: dropping one changes what the pattern matches, and an ignore pattern that lost its `i`
 * would have oxlint report the files ESLint leaves alone. The pattern itself is read by the other
 * engine, whose `\w`, `\d` and `\b` are Unicode's rather than ASCII's; where that has oxlint report
 * a file ESLint passes, it is a divergence like those above.
 */
function pattern(regex: RegExp): string {
  const unknown = regex.flags.replaceAll(/[imsu]/gu, '');
  if (unknown !== '') {
    throw new Error(`${String(regex)}: oxlint has no equivalent of the flags \`${unknown}\``);
  }
  const inline = regex.flags.replace('u', '');
  return inline === '' ? regex.source : `(?${inline})${regex.source}`;
}

/**
 * A value of the config as it is written out: a regular expression as its `pattern()`, and an
 * object with its keys sorted. The migration orders keys by how the ESLint config is cut into
 * blocks (one that only adds settings moved an override's `plugins` from after its `globals` to
 * before them), and the check compares bytes: two changes that each passed it would fail together.
 * Arrays keep their order, which is meaning: later overrides win, and an ignore pattern can negate.
 */
function written(value: unknown): unknown {
  if (value instanceof RegExp) {
    return pattern(value);
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return value;
  }
  const record = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(record)
      // By code unit, not `localeCompare`: the file has to come out the same on every machine.
      .toSorted((a, b) => Number(a > b) - Number(a < b))
      .map((key) => [key, record[key]]),
  );
}

/** A rules table with the divergent rules left out. */
function curated(rules: Rules | undefined): Rules | undefined {
  if (rules === undefined) {
    return undefined;
  }
  return Object.fromEntries(
    Object.entries(rules).filter(([name]) => !Object.hasOwn(DIVERGENT, name)),
  );
}

type Override = NonNullable<OxlintConfig['overrides']>[number];

function curatedOverride(override: Override): Override {
  return { ...override, rules: curated(override.rules) };
}

async function generated(): Promise<string> {
  const config = (await migrate(eslintConfig, undefined, {
    jsPlugins: false,
    typeAware: true,
  })) as OxlintConfig;
  const result: OxlintConfig = {
    ...config,
    // The migration sets `options.typeAware`, which would make every run type-aware; the flag is
    // left to the command, so a run without it needs neither the declarations nor the time.
    options: undefined,
    rules: curated(config.rules),
    overrides: config.overrides?.map((override) => curatedOverride(override)),
  };
  return `${JSON.stringify(result, (_key, value: unknown) => written(value), 2)}\n`;
}

async function main(mode: string): Promise<number> {
  const text = await generated();
  if (mode === 'generate') {
    writeFileSync(CONFIG_FILE, text);
    return 0;
  }
  if (mode === 'check') {
    if (readFileSync(CONFIG_FILE, 'utf8') === text) {
      return 0;
    }
    console.error(
      '.oxlintrc.json is not what eslint.config.ts makes of it; run `pnpm oxlint-config:generate`.',
    );
    return 1;
  }
  console.error('usage: oxlint-config.mts generate|check');
  return 2;
}

process.exitCode = await main(process.argv[2] ?? '');
