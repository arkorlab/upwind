/* eslint-disable unicorn/no-keyword-prefix -- `className` is `deploy.bindings`' key for Wrangler's `class_name`. */
import path from 'node:path';

import { parse as parseJsonc, type ParseError } from 'jsonc-parser';
import { parse as parseToml } from 'smol-toml';

import { EXISTING_BINDING_KINDS } from '../deploy/existing-bindings.ts';
import { NotProjectFileError, readProjectFile } from './files.ts';

/**
 * What a project's Wrangler configuration asks of Cloudflare, sorted by what `upwind deploy` can do
 * with each part of it: what `deploy.bindings` binds as it is (`ready`), what a person has to move
 * themselves (`manual`), what no deploy of upwind does yet (`unsupported`), and what the move makes
 * unnecessary (`not-needed`).
 *
 * It is read and never run, and never written. What is said of it is its shape alone — each
 * binding's name and kind, the Workers and classes it names — and never a value: an id is named by
 * where it is in the file, a variable by its name, and a connection string not at all.
 */

/** The files Wrangler reads, in the order it looks for them. */
const WRANGLER_FILES = ['wrangler.json', 'wrangler.jsonc', 'wrangler.toml'] as const;

const NOT_NEEDED = 'not-needed';

export type Readiness = 'ready' | 'manual' | 'unsupported' | typeof NOT_NEEDED;

export interface WranglerItem {
  /** Where in the file: `hyperdrive[0]`, `env.staging.services[1]`, `main`. */
  readonly at: string;
  /** The binding's name, where it is a binding. */
  readonly name: string | undefined;
  /** What it is, in Wrangler's word for it. */
  readonly kind: string;
  readonly readiness: Readiness;
  /** What to do, or why nothing can be. */
  readonly note: string;
  /** The `deploy.bindings` entry it would be, where it is `ready`: identifiers alone, ids as placeholders. */
  readonly binding?: Readonly<Record<string, string>> | undefined;
}

export interface WranglerReport {
  readonly file: string;
  readonly items: readonly WranglerItem[];
}

type Table = Readonly<Record<string, unknown>>;

function isTable(value: unknown): value is Table {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function tablesOf(value: unknown): Table[] {
  return Array.isArray(value) ? value.filter((item) => isTable(item)) : [];
}

function tableOf(value: unknown): Table {
  return isTable(value) ? value : {};
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** A key's place, under the environment it is in where it is in one. */
function placed(scope: string, key: string): string {
  return scope === '' ? key : [scope, key].join('.');
}

/** What one entry of a list comes to, given where it is and the file it is in. */
type Reading = (entry: Table, at: string, file: string, worker: Worker) => WranglerItem;

/** The Worker the file configures: its own name, and whether OpenNext builds it. */
interface Worker {
  readonly name: string | undefined;
  readonly openNext: boolean;
}

/** A placeholder for an account resource's id: where it is, never what it is. */
function idAt(file: string, at: string): string {
  return `<the id at ${at} in ${file}>`;
}

const SAME_STORE_NOTE =
  'deploy.bindings binds the same store, with the data it holds; code reads it by this name, through @stayingupwind/sdk';

const SAME_DATABASE_NOTE = `${SAME_STORE_NOTE}; its migrations stay with \`wrangler d1 migrations apply\`, since upwind deploy applies none`;

const OWN_OBJECT_NOTE =
  'a Durable Object class of the app’s own: upwind deploy refuses a build that has one; run the class in a Worker of your own, deployed with Wrangler, and bind it here with scriptName';

const OWN_WORKER_NOTE =
  'it is this app’s own Worker, which upwind deploy replaces with Workers of its own names: call the code itself, or fetch the site’s address';

/**
 * The bindings OpenNext's own caches and queues go by (`@opennextjs/cloudflare`), which nothing of
 * the application's reads.
 */
const OPEN_NEXT_BINDINGS: ReadonlySet<unknown> = new Set([
  'NEXT_CACHE_DO_PURGE',
  'NEXT_CACHE_DO_QUEUE',
  'NEXT_INC_CACHE_KV',
  'NEXT_INC_CACHE_R2_BUCKET',
  'NEXT_TAG_CACHE_D1',
  'NEXT_TAG_CACHE_DO_SHARDED',
  'NEXT_TAG_CACHE_KV',
  'WORKER_SELF_REFERENCE',
]);

/** One of OpenNext's own bindings, where the project is built with it: upwind has a cache of its own. */
function ofOpenNext(item: WranglerItem, worker: Worker): WranglerItem {
  if (!worker.openNext || !OPEN_NEXT_BINDINGS.has(item.name)) {
    return item;
  }
  return {
    ...item,
    readiness: NOT_NEEDED,
    note: 'OpenNext’s own, for its cache: upwind brings a cache of its own',
    binding: undefined,
  };
}

/**
 * A store Wrangler binds, by `idKey`: the same store in `deploy.bindings`. An entry may name none:
 * `wrangler deploy` makes that store and goes on finding it, and writes what it made into the file
 * only where a person runs it. So the store may well be there, and only the account says which it is.
 */
function storeReading(
  kind: string,
  idKey: string,
  bindingOf: (entry: Table, id: string) => Readonly<Record<string, string>>,
  note = SAME_STORE_NOTE,
): Reading {
  return (entry, at, file) => {
    const common = { at, name: text(entry['binding']), kind };
    if (text(entry[idKey]) === undefined) {
      return {
        ...common,
        readiness: 'manual',
        note: `it names no ${idKey}: take it from the Cloudflare dashboard for deploy.bindings, which binds the same store — or name a new, empty one in deploy.storage`,
      };
    }
    return {
      ...common,
      readiness: 'ready',
      note,
      binding: bindingOf(entry, idAt(file, `${at}.${idKey}`)),
    };
  };
}

/** Each list of bindings Wrangler takes, by the key it is under, and what an entry of it comes to. */
const LISTS: readonly (readonly [readonly string[], Reading])[] = [
  [
    ['hyperdrive'],
    (entry, at, file) => {
      return {
        at,
        name: text(entry['binding']),
        kind: 'hyperdrive',
        readiness: 'ready',
        note: 'deploy.bindings binds the same configuration; localConnectionString is not used, and upwind dev reaches no account',
        binding: { type: 'hyperdrive', id: idAt(file, `${at}.id`) },
      };
    },
  ],
  [
    ['services'],
    (entry, at, _file, worker) => {
      const entrypoint = text(entry['entrypoint']);
      const common = { at, name: text(entry['binding']), kind: 'service' };
      if (worker.name !== undefined && entry['service'] === worker.name) {
        return { ...common, readiness: 'manual', note: OWN_WORKER_NOTE };
      }
      if (entry['props'] !== undefined) {
        // What the Worker is handed as `ctx.props`, which deploy.bindings has no field for. Named,
        // never shown: its values are the project's own.
        return {
          ...common,
          readiness: 'manual',
          note: 'it passes props to the Worker, which deploy.bindings cannot pass yet: bind it without them only where the Worker does without',
        };
      }
      return {
        ...common,
        readiness: 'ready',
        note: 'deploy.bindings binds the same Worker',
        binding: {
          type: 'service',
          service: text(entry['service']) ?? '',
          ...(entrypoint !== undefined && { entrypoint }),
        },
      };
    },
  ],
  [
    ['durable_objects', 'bindings'],
    (entry, at) => {
      const scriptName = text(entry['script_name']);
      const common = { at, name: text(entry['name']), kind: 'durable_object' };
      if (scriptName === undefined) {
        return { ...common, readiness: 'unsupported', note: OWN_OBJECT_NOTE };
      }
      if (entry['environment'] !== undefined) {
        return {
          ...common,
          readiness: 'manual',
          note: 'it names an environment of the Worker that owns it, which deploy.bindings cannot name yet',
        };
      }
      return {
        ...common,
        readiness: 'ready',
        note: 'deploy.bindings binds the namespace the other Worker owns',
        binding: {
          type: 'durable-object',
          className: text(entry['class_name']) ?? '',
          scriptName,
        },
      };
    },
  ],
  [
    ['secrets_store_secrets'],
    (entry, at, file) => {
      return {
        at,
        name: text(entry['binding']),
        kind: 'secrets_store_secret',
        readiness: 'ready',
        note: 'deploy.bindings binds the same secret; the deploy’s token needs Secrets Store Edit to bind it',
        binding: {
          type: 'secrets-store-secret',
          storeId: idAt(file, `${at}.store_id`),
          secretName: text(entry['secret_name']) ?? '',
        },
      };
    },
  ],
  [['kv_namespaces'], storeReading('kv_namespace', 'id', (_entry, id) => ({ type: 'kv', id }))],
  [
    ['r2_buckets'],
    storeReading('r2_bucket', 'bucket_name', (entry) => {
      const jurisdiction = text(entry['jurisdiction']);
      return {
        type: 'r2',
        bucket: text(entry['bucket_name']) ?? '',
        ...(jurisdiction !== undefined && { jurisdiction }),
      };
    }),
  ],
  [
    ['d1_databases'],
    storeReading(
      'd1_database',
      'database_id',
      (_entry, id) => ({ type: 'd1', id }),
      SAME_DATABASE_NOTE,
    ),
  ],
];

/** The entries of a list, by the keys it is under. */
function listAt(config: Table, keys: readonly string[]): Table[] {
  let value: unknown = config;
  for (const key of keys) {
    value = tableOf(value)[key];
  }
  return tablesOf(value);
}

/** What each kind of binding Wrangler takes comes to, in the order its lists are read. */
function bindingItems(file: string, scope: string, config: Table, worker: Worker): WranglerItem[] {
  const items: WranglerItem[] = [];
  for (const [keys, reading] of LISTS) {
    const entries = listAt(config, keys);
    for (const [index, entry] of entries.entries()) {
      const at = `${placed(scope, keys.join('.'))}[${String(index)}]`;
      items.push(ofOpenNext(reading(entry, at, file, worker), worker));
    }
  }
  if (isTable(config['images'])) {
    items.push({
      at: placed(scope, 'images'),
      name: text(config['images']['binding']),
      kind: 'images',
      readiness: 'ready',
      note: 'deploy.bindings binds Images for the app’s own code; deploy.images binds it to the edge for next/image',
      binding: { type: 'images' },
    });
  }
  const variables = Object.keys(tableOf(config['vars']));
  for (const name of variables) {
    items.push({
      at: placed(scope, 'vars'),
      name,
      kind: 'var',
      readiness: 'manual',
      note: 'list it in deploy.secrets and set it in the deploy’s environment, or an --env-file; its value is not read here',
    });
  }
  return items;
}

/** Keys Wrangler takes that no deploy of upwind binds or runs yet, each with what it is. */
const UNSUPPORTED: Readonly<Record<string, string>> = {
  workflows: 'Workflows',
  queues: 'Queues',
  analytics_engine_datasets: 'Analytics Engine',
  vectorize: 'Vectorize',
  ai: 'Workers AI',
  browser: 'Browser Rendering',
  mtls_certificates: 'mTLS certificates',
  dispatch_namespaces: 'dispatch namespaces',
  send_email: 'Email',
  tail_consumers: 'Tail Workers',
  pipelines: 'Pipelines',
  containers: 'Containers',
  unsafe: 'unsafe bindings',
  ratelimits: 'rate limiting',
};

/** What a Worker's own entry comes to: OpenNext's is what upwind replaces, any other is the app's. */
function entryItem(scope: string, main: string): WranglerItem {
  const at = placed(scope, 'main');
  return main.includes('.open-next/')
    ? {
        at,
        name: undefined,
        kind: 'main',
        readiness: NOT_NEEDED,
        note: 'OpenNext’s Worker entry: upwind builds and deploys the app’s Functions itself',
      }
    : {
        at,
        name: undefined,
        kind: 'main',
        readiness: 'unsupported',
        note: 'a Worker entry of your own, in front of Next.js: upwind deploy runs none; move what it does into Route Handlers, or into a Worker of your own on a route beside <name>-edge',
      };
}

/** The parts of a Worker's own configuration — its entry, its schedule, its assets. */
function workerItems(scope: string, config: Table): WranglerItem[] {
  const items: WranglerItem[] = [];
  const main = text(config['main']);
  if (main !== undefined) {
    items.push(entryItem(scope, main));
  }
  const crons = tableOf(config['triggers'])['crons'];
  if (Array.isArray(crons) && crons.length > 0) {
    items.push({
      at: placed(scope, 'triggers.crons'),
      name: undefined,
      kind: 'cron',
      readiness: 'manual',
      note: 'declare each as a cron job in upwind.config.ts (`crons`): upwind sends it to a route as an authenticated GET, not to a scheduled() handler',
    });
  }
  if (isTable(config['assets'])) {
    items.push({
      at: placed(scope, 'assets'),
      name: text(config['assets']['binding']),
      kind: 'assets',
      readiness: NOT_NEEDED,
      note: 'the edge serves public/ and the build’s files itself',
    });
  }
  const unsupported = Object.entries(UNSUPPORTED).filter(([key]) => config[key] !== undefined);
  for (const [key, what] of unsupported) {
    items.push({
      at: placed(scope, key),
      name: undefined,
      kind: key,
      readiness: 'unsupported',
      note: `${what} are not bound by upwind deploy yet`,
    });
  }
  return items;
}

/** The first line of what a parser threw. */
function firstLine(error: unknown): string {
  return error instanceof Error ? (error.message.split('\n', 1)[0] ?? '') : '';
}

/** The file, parsed as its extension says, or why it cannot be. */
function parsed(
  file: string,
  source: string,
): { readonly config: Table } | { readonly why: string } {
  if (file.endsWith('.toml')) {
    try {
      return { config: parseToml(source) };
    } catch (error) {
      return { why: `it is not TOML this can read: ${firstLine(error)}` };
    }
  }
  const errors: ParseError[] = [];
  const value: unknown = parseJsonc(source, errors, { allowTrailingComma: true });
  return errors.length > 0 || !isTable(value)
    ? { why: 'it is not JSON this can read' }
    : { config: value };
}

/** Whether a kind of binding is one `deploy.bindings` takes. */
export function boundByDeploy(kind: string): boolean {
  return (EXISTING_BINDING_KINDS as readonly string[]).includes(kind);
}

/**
 * An item said to be ready only where `deploy.bindings` takes its kind: the diagnosis is held to the
 * kinds a deploy binds (`EXISTING_BINDING_KINDS`), never to a list of its own that could say more.
 */
function heldToDeploy(item: WranglerItem): WranglerItem {
  const type = item.binding?.['type'];
  if (item.readiness !== 'ready' || (type !== undefined && boundByDeploy(type))) {
    return item;
  }
  return {
    ...item,
    readiness: 'unsupported',
    note: 'not a kind deploy.bindings binds',
    binding: undefined,
  };
}

/**
 * An environment's item, as it is, and never ready: `deploy.bindings` has one set for the project,
 * not one for each environment.
 */
function ofEnvironment(item: WranglerItem): WranglerItem {
  if (item.readiness !== 'ready') {
    return item;
  }
  return {
    ...item,
    readiness: 'manual',
    note: `an environment of its own: deploy.bindings has one set for the project — deploy each environment as a project of its own (deploy.name), with its bindings; ${item.note}`,
    binding: undefined,
  };
}

/** Every item of the configuration, its environments' after its own. */
function itemsOf(file: string, config: Table, openNext: boolean): WranglerItem[] {
  const worker = { name: text(config['name']), openNext };
  const items = [...workerItems('', config), ...bindingItems(file, '', config, worker)];
  const environments = Object.entries(tableOf(config['env']));
  for (const [environment, settings] of environments) {
    const scope = `env.${environment}`;
    const table = tableOf(settings);
    // Named after the environment, where it names itself nothing else, as Wrangler names it.
    const ofWorker = worker.name === undefined ? undefined : `${worker.name}-${environment}`;
    const name = text(table['name']) ?? ofWorker;
    const own = [
      ...workerItems(scope, table),
      ...bindingItems(file, scope, table, { name, openNext }),
    ];
    items.push(...own.map((item) => ofEnvironment(item)));
  }
  return items.map((item) => heldToDeploy(item));
}

/** A file system error's code, such as `ENOENT`; nothing for anything else thrown. */
function codeOf(error: unknown): unknown {
  return error instanceof Error && 'code' in error ? error.code : undefined;
}

/** Why a file that is there was not read, naming neither its path nor where a link points. */
function unreadable(error: unknown): string {
  if (error instanceof NotProjectFileError) {
    return error.message;
  }
  const code = codeOf(error);
  return `it could not be read (${typeof code === 'string' ? code : 'unknown error'})`;
}

/**
 * The project's Wrangler configuration, sorted by what can be done with each part: a report, why it
 * could not be read, or nothing where the project has none.
 */
export async function readWrangler(
  projectDir: string,
  /** Whether the project is built with OpenNext, some of whose bindings are its own. */
  openNext = false,
  directory = '.',
): Promise<{ readonly report: WranglerReport } | { readonly why: string } | undefined> {
  // `next build site` can still have `wrangler deploy` run from the package. Only fall back
  // when the site has no configuration of its own, regardless of extension.
  const files =
    directory === '.'
      ? WRANGLER_FILES
      : [...WRANGLER_FILES.map((name) => path.posix.join(directory, name)), ...WRANGLER_FILES];
  for (const file of files) {
    let source: string;
    try {
      source = await readProjectFile(path.join(projectDir, file));
    } catch (error) {
      if (codeOf(error) === 'ENOENT') {
        continue;
      }
      // There, and not read — a link, or a file this cannot open: what it asks of Cloudflare cannot
      // be said, so nothing is planned.
      return { why: `${file}: ${unreadable(error)}` };
    }
    const read = parsed(file, source);
    if ('why' in read) {
      return { why: `${file}: ${read.why}` };
    }
    return { report: { file, items: itemsOf(file, read.config, openNext) } };
  }
  return undefined;
}
