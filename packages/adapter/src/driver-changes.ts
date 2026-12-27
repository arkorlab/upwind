import type { RolldownMagicString } from 'rolldown';

/**
 * What the Function's bundler changes in the files of the database drivers, and of a few packages
 * besides, as it loads them (`database-pools.ts`, which says what for): each by the name of its
 * package and its own path there.
 */

/** A file, changed; `scope` is the runtime's module with the classes served per request, in quotes. */
export type Change = (code: RolldownMagicString, scope: string) => RolldownMagicString;

const MODULE_EXPORTS = 'module.exports';

/**
 * Has the class a CommonJS module exports as `exported` served per request. A release that exports it
 * by another name, as MongoDB's driver did before release 4, is another client: it is left as it is.
 */
function serving(exported: string, scoped: string): Change {
  return (code, scope) => {
    return code.original.includes(`${exported} = `)
      ? code.append(`\n${exported}=require(${scope}).${scoped}(${exported});`)
      : code;
  };
}

/** The same of an ES module, which exports the class as its default. */
function servingDefault(name: string, scoped: string): Change {
  return (code, scope) => {
    return code
      .replace(`export default ${name};`, `export default ${scoped}(${name});`)
      .prepend(`import{${scoped}}from ${scope};`);
  };
}

/** `mariadb`'s own pool: a CommonJS module until 3.4, an ES module since. */
const servedMariadb: Change = (code, scope) => {
  const change = code.original.includes('export default Pool;')
    ? servingDefault('Pool', 'scopedMariadbPool')
    : serving(MODULE_EXPORTS, 'scopedMariadbPool');
  return change(code, scope);
};

const servedMailPool = serving(MODULE_EXPORTS, 'scopedMailPool');
const lastingMailer = serving(MODULE_EXPORTS, 'lastingMailer');

/**
 * Prisma's client for Workers (`runtime = "workerd"`) gathers the queries of a transaction, and
 * lookups by a unique field, and sends them from a timer, which the first request to ask has set. A
 * client made at module scope sent those of other requests from that one as well: an interactive
 * transaction, whose connection is its own request's, never ended, or failed with "Cannot perform
 * I/O on behalf of a different request". They go out as soon as the code that asks has run, as they
 * do in Node.js, where Prisma has `process.nextTick` for the timer.
 */
const promptPrisma: Change = (code) => {
  const timer = /setTimeout\((\(\)=>\{\w+\(\.\.\.\w+\)\}),0\)/u.exec(code.original);
  return timer === null ? code : code.replace(timer[0], `queueMicrotask(${String(timer[1])})`);
};

/** undici's client, given what is undici's own of what it is made of, which is in `core`. */
function servedUndiciClient(core: string): Change {
  const parts = ['errors', 'request', 'symbols'].map((name) => `require("${core}/${name}.js")`);
  const args = [MODULE_EXPORTS, ...parts].join(',');
  return (code, scope) =>
    code.append(`\n${MODULE_EXPORTS}=require(${scope}).fetchingUndiciClient(${args});`);
}

/** undici's `fetch`, whose streams `node:stream` can be asked about on Workers, too. */
const servedUndiciFetch: Change = (code, scope) =>
  code.replace('new ReadableStream(', `require(${scope}).observedStream(`);

/**
 * `es6-promise` and `rsvp` keep the callbacks of all their promises in one queue, as Bluebird does
 * (`bluebird-queue.ts` in the runtime). In Node.js `process.nextTick` empties it, in the request that
 * is being served; but they took Workers for a browser, by its `self`, and had a timer do it.
 */
const nodePromises: Change = (code) => code.replace("typeof self === 'undefined' && ", '');

const CHANGES: ReadonlyMap<string, Change> = new Map([
  ['bluebird/js/release/async.js', serving(MODULE_EXPORTS, 'scopedBluebirdQueue')],
  ['es6-promise/dist/es6-promise.js', nodePromises],
  ['ioredis/built/index.js', serving(MODULE_EXPORTS, 'scopedIoredis')],
  ['mariadb/lib/pool.js', servedMariadb],
  [
    // A bulk operation asks a client that has connected what its server takes at once.
    'mongodb/lib/bulk/common.js',
    (code, scope) => {
      return code.replaceAll(
        '(0, utils_1.getTopology)(collection)',
        `require(${scope}).bulkTopology(collection, utils_1.getTopology)`,
      );
    },
  ],
  ['mongodb/lib/mongo_client.js', serving('exports.MongoClient', 'scopedMongoClient')],
  [
    'mongodb/lib/operations/execute_operation.js',
    serving('exports.executeOperation', 'lastingOperation'),
  ],
  [
    // `mysql2` reads rows with code it makes from strings, unless told not to, and Workers refuse
    // that: "Code generation from strings disallowed for this context".
    'mysql2/lib/connection_config.js',
    (code) => code.replaceAll('Boolean(options.disableEval)', 'true'),
  ],
  ['mysql2/lib/pool.js', serving(MODULE_EXPORTS, 'scopedMysqlPool')],
  // As it is imported and required since release 10, and before.
  ['nodemailer/dist/cjs/mailer/index.js', lastingMailer],
  ['nodemailer/dist/cjs/smtp-pool/index.js', servedMailPool],
  ['nodemailer/dist/esm/mailer/index.js', servingDefault('Mail', 'lastingMailer')],
  ['nodemailer/dist/esm/smtp-pool/index.js', servingDefault('SMTPPool', 'scopedMailPool')],
  ['nodemailer/lib/mailer/index.js', lastingMailer],
  ['nodemailer/lib/smtp-pool/index.js', servedMailPool],
  ['pg-cloudflare/dist/index.js', serving('exports.CloudflareSocket', 'scopedCloudflareSocket')],
  ['rsvp/dist/rsvp.js', nodePromises],
  ['sequelize-pool/lib/Pool.js', serving('exports.Pool', 'scopedSequelizePool')],
  [
    'sequelize/lib/dialects/abstract/connection-manager.js',
    serving(MODULE_EXPORTS, 'lastingConnections'),
  ],
  ['tarn/dist/Pool.js', serving('exports.Pool', 'scopedTarnPool')],
  // undici's client and its `fetch` have been elsewhere since release 6.
  ['undici/lib/client.js', servedUndiciClient('./core')],
  ['undici/lib/core/connect.js', serving(MODULE_EXPORTS, 'knownConnectors')],
  ['undici/lib/dispatcher/client.js', servedUndiciClient('../core')],
  ['undici/lib/fetch/index.js', servedUndiciFetch],
  ['undici/lib/web/fetch/index.js', servedUndiciFetch],
]);

/** Prisma's client for Workers, as each release from 5 has it: one of these, or several. */
const PRISMA_CLIENT =
  /[\\/]runtime[\\/](?:edge(?:-esm)?|wasm(?:-(?:compiler|engine)-edge)?)\.m?js$/u;

/** What the files of `CHANGES` end in, and Prisma's: every other file is left out by its name. */
export const CHANGED_FILES = [
  /[\\/](?:built|mailer|pg-cloudflare[\\/]dist|smtp-pool)[\\/]index\.js$/u,
  /[\\/]dist[\\/](?:es6-promise|Pool|rsvp)\.js$/u,
  /[\\/]release[\\/]async\.js$/u,
  /[\\/]lib[\\/](?:bulk[\\/]common|connection_config|mongo_client|[Pp]ool)\.js$/u,
  /[\\/]operations[\\/]execute_operation\.js$/u,
  /[\\/]abstract[\\/]connection-manager\.js$/u,
  /[\\/]lib[\\/](?:core[\\/]connect|(?:dispatcher[\\/])?client|(?:web[\\/])?fetch[\\/]index)\.js$/u,
  PRISMA_CLIENT,
] as const;

/** What is changed in `file` of the package `name`, if anything is. */
export function changeOf(name: string, file: string): Change | undefined {
  if (name === '@prisma/client' && PRISMA_CLIENT.test(`/${file}`)) return promptPrisma;
  return CHANGES.get(`${name}/${file}`);
}
