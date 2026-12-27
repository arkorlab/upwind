import type { RolldownMagicString } from 'rolldown';

/**
 * What the Function's bundler changes in the files of the database drivers as it loads them
 * (`database-pools.ts`, which says what for): each by the name of its package and its own path there.
 */

/** A file, changed; `scope` is the runtime's module with the classes served per request, in quotes. */
export type Change = (code: RolldownMagicString, scope: string) => RolldownMagicString;

const MODULE_EXPORTS = 'module.exports';

/** Has the class a CommonJS module exports as `exported` served per request. */
function serving(exported: string, scoped: string): Change {
  return (code, scope) => code.append(`\n${exported}=require(${scope}).${scoped}(${exported});`);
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

const CHANGES: ReadonlyMap<string, Change> = new Map([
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
    // `mysql2` reads rows with code it makes from strings, unless told not to, and Workers refuse
    // that: "Code generation from strings disallowed for this context".
    'mysql2/lib/connection_config.js',
    (code) => code.replaceAll('Boolean(options.disableEval)', 'true'),
  ],
  ['mysql2/lib/pool.js', serving(MODULE_EXPORTS, 'scopedMysqlPool')],
  // As it is imported and required since release 10, and before.
  ['nodemailer/dist/cjs/smtp-pool/index.js', servedMailPool],
  ['nodemailer/dist/esm/smtp-pool/index.js', servingDefault('SMTPPool', 'scopedMailPool')],
  ['nodemailer/lib/smtp-pool/index.js', servedMailPool],
  ['sequelize-pool/lib/Pool.js', serving('exports.Pool', 'scopedSequelizePool')],
]);

/** What the files of `CHANGES` end in: every other file is left out by its name. */
export const CHANGED_FILES = [
  /[\\/](?:built|smtp-pool)[\\/]index\.js$/u,
  /[\\/]lib[\\/](?:bulk[\\/]common|connection_config|mongo_client|[Pp]ool)\.js$/u,
] as const;

/** What is changed in `file` of the package `name`, if anything is. */
export function changeOf(name: string, file: string): Change | undefined {
  return CHANGES.get(`${name}/${file}`);
}
