import { readFile } from 'node:fs/promises';
import nodeModule from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  type DocumentRewriteHint,
  documentRewriteHintSchema,
  documentRewriteHintsSchema,
  exclusiveRewriteHints,
  rewriteHintConflict,
  rewriteHintsOf,
  rootRewriteHintSchema,
} from '@stayingupwind/core/bundle';
import { type CronJob, cronPathSchema, cronsSchema } from '@stayingupwind/core/cron';
import * as z from '@stayingupwind/core/schema';
import { parse as parseJsonc, type ParseError, printParseErrorCode } from 'jsonc-parser';

import { exists } from './fs.ts';
import { checkedPlugins, type UpwindPlugin } from './plugins.ts';

/**
 * What a project declares about its deployment beyond `next.config`.
 *
 * Next.js's adapter API hands the adapter the build's outputs and its config, and nothing else: a
 * cron job is not something `next build` knows about, so it is read from a file of the project's
 * own. Four are looked for, in this order, and **the first one that exists is the only one read**:
 *
 * | File               | Why it is here                                                         |
 * | ------------------ | ---------------------------------------------------------------------- |
 * | `upwind.config.ts` | this adapter's own, typed, and able to compute what it declares         |
 * | `upwind.jsonc`     | the same, with comments — the shape `wrangler.jsonc` has                |
 * | `upwind.json`      | the same, plain                                                        |
 * | `vercel.json`      | what a project moving here already has                                 |
 *
 * The first that exists wins whole; the files are not merged. Merging would mean deciding which
 * file wins a key neither of them meant to share, and nothing here guesses: a project with both
 * an `upwind.json` and a `vercel.json` is one that has moved, and what it declares to this
 * adapter is in the file named after it.
 *
 * Only `crons` is read from `vercel.json`. The rest of that file is Vercel's deployment
 * configuration — rewrites, headers, redirects, regions — and those are taken from `next.config`,
 * where Next.js resolves them and where the build already records them. Reading them twice, from
 * two files with two sets of semantics, is how a deployment comes to serve something neither file
 * describes.
 */

/** Read in this order; the first that exists is the one read. */
export const CONFIG_FILES = [
  'upwind.config.ts',
  'upwind.jsonc',
  'upwind.json',
  'vercel.json',
] as const;
const VERCEL_CONFIG = 'vercel.json';

/**
 * The names this build looks for, in order: this adapter's own, then any the host still answers to,
 * then `vercel.json`.
 *
 * A host that once read the same file under a different name has projects that wrote it, and a
 * build that stopped looking would read no configuration at all from them — which is not nothing
 * but an empty one: the crons such a project declared would be taken as withdrawn and its schedule
 * dropped. Its names go after this adapter's, which is what makes them the older spelling rather
 * than a second way to say the same thing, and before `vercel.json`, where a platform's own file
 * has always come.
 */
export function configFileOrder(hostConfigFiles: readonly string[] = []): readonly string[] {
  const own = CONFIG_FILES.filter((name) => name !== VERCEL_CONFIG);
  return [...own, ...hostConfigFiles, VERCEL_CONFIG];
}

/**
 * What a project asks of how its routes are spread across Functions (`AdapterOptions.functions`):
 * `false` keeps every route in one, whatever it weighs; `true` asks for the split on the host's
 * budgets; an object asks for it on budgets of its own, within what the host allows
 * (`SplitOptions.projects`). Left out, the host decides.
 */
export type ProjectSplit =
  | boolean
  | { readonly maxMiB?: number | undefined; readonly maxCodeMiB?: number | undefined };

export interface ProjectConfig {
  /** The file the configuration came from, relative to the project directory; for messages. */
  readonly file: string | undefined;
  readonly plugins?: readonly UpwindPlugin[] | undefined;
  readonly crons: readonly CronJob[];
  /**
   * How many cron jobs a `vercel.json` beside `file` declares, where `file` says nothing of `crons`:
   * jobs that ran until `file` was added, and that nothing reads now. `crons: []` in `file` says
   * they are withdrawn, and leaves none here.
   */
  readonly cronsNotRead?: number | undefined;
  readonly rootRewriteHint?: string | undefined;
  readonly documentRewriteHint?: DocumentRewriteHint | undefined;
  readonly documentRewriteHints?: DocumentRewriteHint[] | undefined;
  /** Read from this adapter's own files and a host's, never from `vercel.json`. */
  readonly split?: ProjectSplit | undefined;
  /**
   * How `upwind deploy` puts the project on a Cloudflare account of its own (`deploySchema`). The
   * build reads none of it: it is here so that the one file a project configures upwind in, read
   * the one way this reads it, says both.
   */
  readonly deploy?: DeployConfig | undefined;
}

const EMPTY_PROJECT_CONFIG: ProjectConfig = { file: undefined, crons: [] };

/**
 * The keys this adapter reads today.
 *
 * Unknown keys are ignored rather than refused: a `vercel.json` is full of keys that are none of
 * this adapter's business, and an `upwind.json` written against a later version should not fail a
 * build on the one key this version has never heard of. What is *known* is validated strictly — a
 * cron with a schedule that cannot be run fails the build here rather than silently never
 * firing.
 */
const projectConfigSchema = z.object({
  crons: cronsSchema.optional(),
});

/**
 * `functions`, which only this adapter's own files carry. `vercel.json` has a `functions` too, and
 * there it is Vercel's per-file settings — memory, duration, regions — keyed by glob: read through
 * this schema it would fail the build of every project that moved here with one. So it is not read
 * from that file at all, and a budget a project writes in its own file is held to exactly these
 * keys, since a misspelled one would be a budget silently not applied.
 */
const splitBudgetSchema = z
  .object({
    maxMiB: z.number().positive().optional(),
    maxCodeMiB: z.number().positive().optional(),
  })
  .strict();
const functionsSchema = z.object({ split: z.union([z.boolean(), splitBudgetSchema]).optional() });

/**
 * A project's name on its Cloudflare account: the prefix of every Worker, namespace and bucket
 * `upwind deploy` makes for it. Short enough that a Function's Worker — this, the deployment's
 * 25-character label and a role — is still one DNS label of 63 characters, which is what a
 * `workers.dev` hostname needs a Worker's name to be; lowercase, since a hostname is.
 */
const DEPLOY_NAME = /^[a-z](?:[a-z\d]|-(?!-)){0,22}[a-z\d]$/u;
/** A hostname as the edge is reached on it: lowercase labels, at least two of them. */
const HOSTNAME =
  /^(?=.{1,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/u;
/** A binding an application reads, as a Function's environment names it. */
const BINDING_NAME = /^[A-Za-z_$][\w$]{0,63}$/u;
/** A variable's name, as an environment carries one. */
const VARIABLE_NAME = /^[A-Za-z_]\w{0,127}$/u;
/** How many old deployments a project may keep to roll back to; each costs its Functions' Workers. */
const MAX_KEPT_DEPLOYMENTS = 50;
/** How many hostnames, secrets and checks a project may list: far past any one project's. */
const MAX_HOSTNAMES = 100;
const MAX_SECRETS = 100;
const MAX_CHECKS = 20;
/** The statuses a check may expect: an answer, and never a server's failure, which always fails. */
const MIN_EXPECTED_STATUS = 200;
const MAX_EXPECTED_STATUS = 499;
/** How many statuses one check may expect: a page's own, and the few a redirect may be sent with. */
const MAX_EXPECTED_STATUSES = 10;

/** How many existing resources a project may bind its Functions to: far past any one project's. */
const MAX_BINDINGS = 64;
/** A Worker's name on an account, as Cloudflare takes one: one DNS label, lowercase. */
const WORKER_NAME = /^[a-z\d](?:[a-z\d_-]{0,61}[a-z\d])?$/u;
/** An exported name of a module: an entrypoint, or a Durable Object's class. */
const EXPORT_NAME = /^[A-Za-z_$][\w$]{0,127}$/u;
/** An account resource's identifier as Cloudflare writes one: 32 lowercase hexadecimal digits. */
const RESOURCE_ID = /^[\da-f]{32}$/u;
/** A D1 database's identifier as Cloudflare writes one: a UUID, in lowercase. */
const DATABASE_ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u;
/** An R2 bucket's name: 3 to 63 lowercase letters, digits and hyphens, with no hyphen at an end. */
const BUCKET_NAME = /^[a-z\d][a-z\d-]{1,61}[a-z\d]$/u;
/** The jurisdiction a bucket was made in, in Cloudflare's word for it: `eu`, `fedramp`. */
const JURISDICTION = /^[a-z][a-z-]{0,31}$/u;
/** A secret's name in a Secrets Store. */
const STORE_SECRET_NAME = /^[\w-]{1,255}$/u;

const hostnameSchema = z.string().regex(HOSTNAME);
const bindingNameSchema = z.string().regex(BINDING_NAME);
const variableNameSchema = z.string().regex(VARIABLE_NAME);
const storageKindSchema = z.union([z.literal('d1'), z.literal('kv'), z.literal('r2')]);
const nonceModeSchema = z.union([z.literal('enforce'), z.literal('report-only')]);

/**
 * A resource that is already on the account, which every Function is bound to and nothing of a
 * deploy makes, changes or deletes: a KV namespace and a D1 database, by their ids; an R2 bucket, by
 * its name and the jurisdiction it was made in, where it has one; a Hyperdrive configuration, by its
 * id; another Worker, by its name and the entrypoint it exports, where one is named; a Durable
 * Object namespace another Worker defines, by its class and that Worker's name; a secret of a
 * Secrets Store, by the store's id and the secret's name; and Cloudflare Images. Each is held to the
 * identifiers Cloudflare's own API takes for it, and nothing else is passed through: an entry of
 * Wrangler's own configuration is not one of these.
 *
 * The first three go by `deploy.storage`'s words for them. That setting makes a new, empty store;
 * this is how a project keeps the one it has, as an application that comes from OpenNext or vinext
 * has to.
 */
const bindingSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('kv'), id: z.string().regex(RESOURCE_ID) }).strict(),
  z
    .object({
      type: z.literal('r2'),
      bucket: z.string().regex(BUCKET_NAME),
      jurisdiction: z.string().regex(JURISDICTION).optional(),
    })
    .strict(),
  z.object({ type: z.literal('d1'), id: z.string().regex(DATABASE_ID) }).strict(),
  z.object({ type: z.literal('hyperdrive'), id: z.string().regex(RESOURCE_ID) }).strict(),
  z
    .object({
      type: z.literal('service'),
      service: z.string().regex(WORKER_NAME),
      entrypoint: z.string().regex(EXPORT_NAME).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('durable-object'),
      // eslint-disable-next-line unicorn/no-keyword-prefix -- Cloudflare's and Wrangler's own name for it, `class_name`.
      className: z.string().regex(EXPORT_NAME),
      scriptName: z.string().regex(WORKER_NAME),
    })
    .strict(),
  z
    .object({
      type: z.literal('secrets-store-secret'),
      storeId: z.string().regex(RESOURCE_ID),
      secretName: z.string().regex(STORE_SECRET_NAME),
    })
    .strict(),
  z.object({ type: z.literal('images') }).strict(),
]);
const bindingsSchema = z
  .record(z.string().regex(BINDING_NAME), bindingSchema)
  .refine(
    (bindings) => Object.keys(bindings).length <= MAX_BINDINGS,
    `expected at most ${String(MAX_BINDINGS)} bindings`,
  );

/**
 * A path a check requests: held to the rule a cron job's path is, for the same reason — it is asked
 * of the deployment, and may name no other host.
 */
const checkPathSchema = cronPathSchema;

/**
 * A check: a path, judged as it always was — it fails where nothing answers it, where no deployment
 * does, or where it is answered with a server error — or a path and the statuses it expects, which
 * fails as well where it is answered with any other. `expect` names statuses below 500 alone: a
 * server error is a failure whatever a check says, and an answer with no deployment behind it fails
 * whatever its status.
 */
const expectedStatusesSchema = z
  .array(z.number().int().min(MIN_EXPECTED_STATUS).max(MAX_EXPECTED_STATUS))
  .min(1)
  .max(MAX_EXPECTED_STATUSES);
const expectingCheckSchema = z
  .object({ path: checkPathSchema, expect: expectedStatusesSchema })
  .strict();
const checkSchema = z.union([checkPathSchema, expectingCheckSchema]);

/**
 * `deploy`: how `upwind deploy` puts the project on a Cloudflare account of its own. Only this
 * adapter's own files carry it, and every key is held to exactly what is written here: a misspelled
 * one would be a setting a deployment silently went without.
 *
 * The storage an application is given is named here, never guessed from its code. A binding listed
 * is made on the account, under the project's name, and bound to every Function of every
 * deployment; one that is not listed is not there, whatever the code reads.
 */
const deploySchema = z
  .object({
    /** The project's name on the account; the package's own name, made to fit, when absent. */
    name: z.string().regex(DEPLOY_NAME).optional(),
    /** Whether the edge answers on its `workers.dev` name; it does unless this says no. */
    workersDev: z.boolean().optional(),
    /** Every other hostname a route or a custom domain sends to the edge, attached by hand. */
    hostnames: z.array(hostnameSchema).max(MAX_HOSTNAMES).optional(),
    /** How many deployments before the live one stay ready to roll back to. */
    keep: z.number().int().min(0).max(MAX_KEPT_DEPLOYMENTS).optional(),
    /** The storage every Function is bound to, by binding name: a database, a namespace, a bucket. */
    storage: z.record(bindingNameSchema, storageKindSchema).optional(),
    /** Variables read from the environment on every deploy and given to every Function, as secrets. */
    secrets: z.array(variableNameSchema).max(MAX_SECRETS).optional(),
    /** Whether `next/image` is given Cloudflare Images; it is not unless this says so. */
    images: z.boolean().optional(),
    /**
     * What a new deployment is asked for before it is made the live one; `/` when absent. Each is a
     * path, or `{ path, expect }` with the statuses that path is meant to answer with.
     */
    checks: z.array(checkSchema).min(1).max(MAX_CHECKS).optional(),
    /** A nonce the edge mints for each document, as a deployment's policy would carry one. */
    cspNonce: z
      .object({ mode: nonceModeSchema.optional(), strictDynamic: z.boolean().optional() })
      .strict()
      .optional(),
    /** Whether Cloudflare keeps the Functions' logs; it does not unless this says so. */
    logs: z.boolean().optional(),
    /**
     * Resources already on the account, by the binding name every Function reads each under: never
     * made, changed or deleted by a deploy, a rollback or a destroy (`bindingSchema`).
     */
    bindings: bindingsSchema.optional(),
  })
  .strict();

/** What `upwind deploy` reads of a project's configuration, as `deploySchema` reads it. */
export type DeployConfig = z.infer<typeof deploySchema>;

const upwindConfigSchema = projectConfigSchema
  .extend({
    // Keep the original objects for checkedPlugins. A schema copying just the known fields
    // would discard a plugin's state and any methods on its prototype.
    plugins: z.unknown().optional(),
    rootRewriteHint: rootRewriteHintSchema.optional(),
    documentRewriteHint: documentRewriteHintSchema.optional(),
    documentRewriteHints: documentRewriteHintsSchema.optional(),
    functions: functionsSchema.optional(),
    deploy: deploySchema.optional(),
  })
  .refine(exclusiveRewriteHints, rewriteHintConflict);

/**
 * The shape a project's own configuration is written in — `upwind.config.ts`, `upwind.jsonc`,
 * `upwind.json`, or a name its host reads (`configFileOrder`): the input of the schema those files
 * are read with, so that the type and the reader cannot drift apart. A config that exports a
 * function returns one of these, or a promise of one.
 *
 * Meant for a type-only import (`import type`, then `satisfies UpwindConfig`), which Node strips
 * with the rest of the types: the file still needs nothing of this package when the build
 * evaluates it. The type differs from the reader in two ways. A key it does not name fails
 * `satisfies`, where the build ignores it, because checked against this version that key is one
 * this version does not read. And it is the shape alone: what a type cannot say, the reader still
 * checks when the build reads the file — that each path is one (from `/` but not `//`, printable
 * ASCII, at most 512 characters), that each schedule can be run, that there are no more than
 * `MAX_CRONS_PER_PROJECT` jobs and no path twice on one schedule, and that a budget is positive.
 *
 * The published main entry carries a standalone copy of this type (`types/index.d.ts`), which
 * `test/published-types.ts` holds to this one. The generic `project-config` subpath declares its
 * file reader API separately, without the adapter's configuration schema.
 */
export interface UpwindConfig extends Omit<z.input<typeof upwindConfigSchema>, 'plugins'> {
  /** Run in order after the adapter's plugins, before Next.js compiles the production build. */
  plugins?: readonly UpwindPlugin[] | undefined;
}

function configError(file: string, detail: string): Error {
  return new Error(`@stayingupwind/adapter: ${file}: ${detail}`);
}

/** The issues, as one line per issue naming where in the file it was. */
function describeIssues(error: z.SchemaError): string {
  return error.issues
    .map((issue) => {
      const at = issue.path.length === 0 ? '' : `${issue.path.join('.')}: `;
      return `${at}${issue.message}`;
    })
    .join('; ');
}

function describeJsoncErrors(errors: readonly ParseError[]): string {
  return errors
    .map((error) => `${printParseErrorCode(error.error)} at offset ${error.offset}`)
    .join('; ');
}

/**
 * A JSON file, with comments and trailing commas where the name says so.
 *
 * `jsonc-parser` is asked for its errors rather than left to recover from them: a comma it healed
 * over is a line the author wrote and the build ignored.
 */
function parseJsonFile(file: string, source: string, jsonc: boolean): unknown {
  if (!jsonc) {
    try {
      return JSON.parse(source);
    } catch (error) {
      throw configError(file, error instanceof Error ? error.message : String(error));
    }
  }
  const errors: ParseError[] = [];
  const value: unknown = parseJsonc(source, errors, {
    allowTrailingComma: true,
    disallowComments: false,
  });
  if (errors.length > 0) {
    throw configError(file, describeJsoncErrors(errors));
  }
  return value;
}

/** A line that begins a default export, in the syntax of an ES module. */
const DEFAULT_EXPORT = /^[\t ]*export[\t ]+default\b/mu;
/** What may hold such a line as text: a block comment, or a template. */
const HOLDS_LINES = /\/\*|`/u;

/** Whether an export is the default, by itself (`export default`) or of a list (`as default`). */
function isDefault(exported: { readonly kind: string; readonly name: string | null }): boolean {
  return exported.kind === 'Default' || exported.name === 'default';
}

/**
 * Whether the config is written as an ES module: whether it has a default export in that syntax.
 *
 * A line that begins one says so, unless a comment or a template opens above it and may hold the
 * line as text: an example left in a comment made an ES module of a config that ends in
 * `module.exports`, and the build stopped. There, and where no line begins one, because the export
 * may be a list's, the config is parsed. The others are not: the parser takes 6 ms to load, and each
 * render worker of a build reads the config.
 */
async function isEsModule(absolute: string): Promise<boolean> {
  const source = await readFile(absolute, 'utf8');
  const line = DEFAULT_EXPORT.exec(source);
  if (line !== null && !HOLDS_LINES.test(source.slice(0, line.index))) {
    return true;
  }
  const { parseSync } = await import('oxc-parser');
  return parseSync(absolute, source)
    .module.staticExports.flatMap(({ entries }) => entries)
    .some(({ exportName, isType }) => !isType && isDefault(exportName));
}

/**
 * Import the config as the ES module its `export default` says it is.
 *
 * Node goes by the package for what a `.ts` file is. Where `package.json` has no `type`, which is
 * how a Next.js application starts, it takes the file for CommonJS, finds it is not, and starts
 * again, with a warning that tells the reader to change their package — and `upwind dev` would open
 * with it every time. Where the `type` is `commonjs`, it refuses the file. A config written as
 * CommonJS is left to Node, as is every config on Bun, which has neither the question nor the hooks.
 */
async function importConfig(absolute: string): Promise<{ readonly default?: unknown }> {
  const { href } = pathToFileURL(absolute);
  const load = async (): Promise<{ readonly default?: unknown }> =>
    (await import(href)) as { readonly default?: unknown };
  if (process.versions['bun'] !== undefined || !(await isEsModule(absolute))) {
    return load();
  }
  // eslint-disable-next-line n/no-unsupported-features/node-builtins -- Every release of Node 24 has the synchronous hooks.
  const hooks = nodeModule.registerHooks({
    // Known by what is asked for, not by where it is found: Node loads a file by its real path,
    // which is another one where the project is reached through a link, as macOS's `/tmp` is.
    resolve: (specifier, context, nextResolve) => {
      const resolved = nextResolve(specifier, context);
      return specifier === href ? { ...resolved, format: 'module-typescript' } : resolved;
    },
  });
  try {
    return await load();
  } finally {
    hooks.deregister();
  }
}

/**
 * A TypeScript config, evaluated by Node itself.
 *
 * Node strips the types off a `.ts` file outside `node_modules` (24.x; the builder image pins the
 * same version), so the file needs no build step of its own and may import whatever the project
 * can. It has to be erasable syntax — no `enum`, no parameter properties — which is what Node
 * refuses, in its own words, and the build stops there.
 */
async function importConfigModule(file: string, absolute: string): Promise<unknown> {
  let module: { readonly default?: unknown };
  try {
    module = await importConfig(absolute);
  } catch (error) {
    throw configError(file, error instanceof Error ? error.message : String(error));
  }
  if (module.default === undefined) {
    throw configError(file, 'expected a default export');
  }
  if (typeof module.default !== 'function') {
    return module.default;
  }
  // A config may export a function of no arguments, so that what it declares can be computed —
  // and whatever that computation throws is this file's failure, named as this file's.
  try {
    return await (module.default as () => unknown)();
  } catch (error) {
    throw configError(file, error instanceof Error ? error.message : String(error));
  }
}

/** Where the platform's configuration for this build is, if the project wrote one. */
export async function findProjectConfigFile(
  projectDir: string,
  hostConfigFiles: readonly string[] = [],
): Promise<string | undefined> {
  for (const name of configFileOrder(hostConfigFiles)) {
    if (await exists(path.join(projectDir, name))) {
      return name;
    }
  }
  return undefined;
}

/** The selected file's unvalidated value, for tools that read additional project settings. */
export interface ProjectConfigFile {
  readonly file: string | undefined;
  readonly value: unknown;
}

/** Read the same single file as the adapter, including Node-evaluated TypeScript exports. */
export async function readProjectConfigFile(
  projectDir: string,
  hostConfigFiles: readonly string[] = [],
): Promise<ProjectConfigFile> {
  const file = await findProjectConfigFile(projectDir, hostConfigFiles);
  if (file === undefined) return { file: undefined, value: {} };
  const absolute = path.join(projectDir, file);
  const value = file.endsWith('.ts')
    ? await importConfigModule(file, absolute)
    : parseJsonFile(file, await readFile(absolute, 'utf8'), file.endsWith('.jsonc'));
  return { file, value };
}

/** How many cron jobs the project's `vercel.json` declares; none where it cannot be read. */
async function vercelCrons(projectDir: string): Promise<number> {
  try {
    const text = await readFile(path.join(projectDir, VERCEL_CONFIG), 'utf8');
    const { crons } = JSON.parse(text) as { readonly crons?: unknown };
    return Array.isArray(crons) ? crons.length : 0;
  } catch {
    return 0;
  }
}

/**
 * Read the project's configuration, or the empty one when it wrote none.
 *
 * Throws with the file's name on anything it cannot read or cannot honour: the build is where a
 * declaration is refused, because the alternative is a deployment whose cron jobs quietly never
 * fire.
 */
export async function readProjectConfig(
  projectDir: string,
  hostConfigFiles: readonly string[] = [],
): Promise<ProjectConfig> {
  const { file, value } = await readProjectConfigFile(projectDir, hostConfigFiles);
  if (file === undefined) {
    return EMPTY_PROJECT_CONFIG;
  }
  if (file === VERCEL_CONFIG) {
    const parsed = projectConfigSchema.safeParse(value);
    if (!parsed.success) {
      throw configError(file, describeIssues(parsed.error));
    }
    return { file, crons: parsed.data.crons ?? [] };
  }
  const parsed = upwindConfigSchema.safeParse(value);
  if (!parsed.success) {
    throw configError(file, describeIssues(parsed.error));
  }
  const split = parsed.data.functions?.split;
  const { deploy, plugins } = parsed.data;
  const cronsNotRead = parsed.data.crons === undefined ? await vercelCrons(projectDir) : 0;
  return {
    file,
    ...(plugins !== undefined && { plugins: checkedPlugins(plugins, file) }),
    crons: parsed.data.crons ?? [],
    ...(cronsNotRead > 0 && { cronsNotRead }),
    ...rewriteHintsOf(parsed.data),
    ...(split !== undefined && { split }),
    ...(deploy !== undefined && { deploy }),
  };
}
