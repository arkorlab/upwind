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

/** The same of an ES module, which exports the class as its default, once declared or as it is. */
function servingDefault(name: string, scoped: string): Change {
  const declared = `export default class ${name} `;
  const exported = `export default ${scoped}(${name});`;
  return (code, scope) => {
    const change = code.original.includes(declared)
      ? code.replace(declared, `class ${name} `).append(`\n${exported}`)
      : code.replace(`export default ${name};`, exported);
    return change.prepend(`import{${scoped}}from ${scope};`);
  };
}

/** `mariadb`'s own pool: a CommonJS module until 3.4, an ES module since. */
const servedMariadb: Change = (code, scope) => {
  const change = code.original.includes('export default Pool;')
    ? servingDefault('Pool', 'scopedMariadbPool')
    : serving(MODULE_EXPORTS, 'scopedMariadbPool');
  return change(code, scope);
};

const servedBottleneck = serving(MODULE_EXPORTS, 'scopedBottleneck');
const servedBottleneckConnection = serving(MODULE_EXPORTS, 'scopedBottleneckConnection');

/** Has Bottleneck's modules, which are served, for what is all of them in one, for older engines. */
const bottleneckModules: Change = (code) =>
  code.overwrite(0, code.original.length, `${MODULE_EXPORTS}=require('./lib/index.js');`);

/** `p-queue`: a CommonJS module until release 6, an ES module since. */
const servedPQueue: Change = (code, scope) => {
  const change = code.original.includes('exports.default = PQueue;')
    ? serving('exports.default', 'scopedPQueue')
    : servingDefault('PQueue', 'scopedPQueue');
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

/**
 * ssh2 has two native addons, and does without either: `sshcrypto.node`, whose ciphers and MACs are
 * then `node:crypto`'s, and that of `cpu-features`, by which it decides where ChaCha20-Poly1305 goes
 * among the ciphers it offers. It loads each in a `try` with nothing in its `catch`, written the same
 * in every release from 1.0. Without that statement ssh2 is as it is where neither was compiled.
 *
 * On Workers alone the load would fail, and be caught (`native-stubs.ts`). But on a host that runs
 * Containers, the addon of `cpu-features` would take a route to one, which ssh2 has no need of. And
 * where a route does go to one, for another package's addon, the analysis of it (`node-proof.ts`)
 * refuses a load that is caught, and one of an addon that was never compiled.
 */
function withoutAddon(load: RegExp): Change {
  return (code) => {
    const [statement] = load.exec(code.original) ?? [];
    return statement === undefined ? code : code.replace(statement, '');
  };
}

/**
 * ssh2 deflates and inflates a connection packet by packet, in turn, which no public call of
 * `node:zlib` does: it takes the class behind Node.js's streams, and drives that. The one behind
 * workerd's does the same, but `init` is `initialize` there, and what is assigned to `onerror` in
 * Node.js is handed to `setErrorHandler`, which tells it the message last. Only a connection the
 * application asks to compress (`algorithms.compress`) ever makes one.
 */
const nodeZlibHandle: Change = (code) => {
  const handle = 'createInflate()._handle.constructor';
  return code.replace(
    handle,
    `((Handle) => 'init' in Handle.prototype ? Handle : class extends Handle {
  init(...settings) { this.initialize(...settings); }
  set onerror(handler) {
    this.setErrorHandler((errno, code, message) => handler.call(this, message, errno, code));
  }
})(${handle})`,
  );
};

const CHANGES: ReadonlyMap<string, Change> = new Map([
  ['bluebird/js/release/async.js', serving(MODULE_EXPORTS, 'scopedBluebirdQueue')],
  ['bottleneck/es5.js', bottleneckModules],
  ['bottleneck/lib/index.js', servedBottleneck],
  ['bottleneck/lib/IORedisConnection.js', servedBottleneckConnection],
  ['bottleneck/lib/RedisConnection.js', servedBottleneckConnection],
  // All of it in one as well, but Redis.
  ['bottleneck/light.js', servedBottleneck],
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
  ['p-queue/dist/index.js', servedPQueue],
  ['pg-cloudflare/dist/index.js', serving('exports.CloudflareSocket', 'scopedCloudflareSocket')],
  ['rsvp/dist/rsvp.js', nodePromises],
  ['sequelize-pool/lib/Pool.js', serving('exports.Pool', 'scopedSequelizePool')],
  [
    'sequelize/lib/dialects/abstract/connection-manager.js',
    serving(MODULE_EXPORTS, 'lastingConnections'),
  ],
  [
    'ssh2/lib/protocol/constants.js',
    withoutAddon(/try \{\s+cpuInfo = require\('cpu-features'\)\(\);\s+\} catch \{\}/u),
  ],
  [
    'ssh2/lib/protocol/crypto.js',
    withoutAddon(
      /try \{\s+binding = require\('\.\/crypto\/build\/Release\/sshcrypto\.node'\);[^}]+\} = binding\);\s+\} catch \{\}/u,
    ),
  ],
  ['ssh2/lib/protocol/zlib.js', nodeZlibHandle],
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

/** The files of ssh2 that load its addons. */
export const SSH2_ADDON_LOADS = /[\\/]lib[\\/]protocol[\\/](?:constants|crypto)\.js$/u;

/** What the files of `CHANGES` end in, and Prisma's: every other file is left out by its name. */
export const CHANGED_FILES = [
  /[\\/](?:built|mailer|smtp-pool)[\\/]index\.js$/u,
  /[\\/](?:p-queue|pg-cloudflare)[\\/]dist[\\/]index\.js$/u,
  /[\\/]bottleneck[\\/](?:es5|lib[\\/](?:index|(?:IO)?RedisConnection)|light)\.js$/u,
  /[\\/]dist[\\/](?:es6-promise|Pool|rsvp)\.js$/u,
  /[\\/]release[\\/]async\.js$/u,
  /[\\/]lib[\\/](?:bulk[\\/]common|connection_config|mongo_client|[Pp]ool)\.js$/u,
  /[\\/]operations[\\/]execute_operation\.js$/u,
  /[\\/]abstract[\\/]connection-manager\.js$/u,
  /[\\/]lib[\\/](?:core[\\/]connect|(?:dispatcher[\\/])?client|(?:web[\\/])?fetch[\\/]index)\.js$/u,
  /[\\/]lib[\\/]protocol[\\/]zlib\.js$/u,
  SSH2_ADDON_LOADS,
  PRISMA_CLIENT,
] as const;

/** The releases of ssh2 that connect from workerd: a later one may not go on without its addons. */
const SSH2_RELEASES = /^[12]\./u;

/** What is changed in `file` of a package, if anything is. */
export function changeOf(
  { name, version = '' }: { readonly name: string; readonly version: string | undefined },
  file: string,
): Change | undefined {
  if (name === '@prisma/client' && PRISMA_CLIENT.test(`/${file}`)) return promptPrisma;
  if (name === 'ssh2' && !SSH2_RELEASES.test(version)) return undefined;
  return CHANGES.get(`${name}/${file}`);
}
