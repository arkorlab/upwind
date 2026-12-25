import { fileURLToPath } from 'node:url';

import { type Plugin, RolldownMagicString } from 'rolldown';

import { jsLiteral } from './codegen.ts';

/**
 * The clients beside PostgreSQL's (`database-pools.ts`) that an application makes once, at module
 * scope, each made to serve every request from connections of its own: `mysql2`'s pool, `mariadb`'s,
 * the MongoDB driver's — and so `mongoose`'s —, `tarn`, which `knex` and `mssql` keep their connections
 * in, `sequelize-pool`, `redis`, `ioredis` — and so `bullmq` — and `nodemailer`'s pool.
 *
 * On Workers a connection belongs to the request that opened it, and what a client hands the next one
 * is a connection it can neither write to nor close: the query is never answered, and the request ends
 * after ten seconds in a 502. The runtime's `connection-clients.ts` says how each is kept apart.
 *
 * Each is found by its own code's words rather than by the package it is in. Next.js leaves `mongodb`
 * out of its chunks and bundles the others into them, under no name, and which it does with one is for
 * the application's configuration to change. A minifier keeps the names of properties, so the lines
 * below read the same in either place. A release that writes them otherwise is left as it is.
 */
interface ClientCode {
  /** The line, in the package's file or in a minified chunk. */
  readonly line: RegExp;
  /** What it becomes, `runtime` being the expression of the runtime's module. */
  readonly served: (
    line: string,
    runtime: string,
    groups: Readonly<Record<string, string>>,
  ) => string;
}

const NEW = String.raw`\s*=\s*new\s+[\w$.]+(?:\(\s*\))?`;
/** Between two statements of a source, or two expressions of a minified chunk. */
const NEXT = String.raw`\s*[,;]\s*`;
const FALSE = String.raw`\s*=\s*(?:false|!1)`;
const TRUE = String.raw`\s*=\s*(?:true|!0)`;
/** Nothing more of the last one: a call can only follow what is whole. */
const ENDS = String.raw`(?=[^\S\n]*(?:[,;)}\n]|$))`;

/**
 * A client whose constructor ends in `end`, its state in `fields`. The call is joined to the last of
 * them by a comma: a statement of its own in a source, one more expression in a minified chunk.
 */
function stateAfter(end: string, fields: string, keep = 'statePerRequest'): ClientCode {
  return {
    // eslint-disable-next-line security/detect-non-literal-regexp -- built from the literals of the table below.
    line: new RegExp(`${end}${ENDS}`, 'gu'),
    served: (line, runtime) => `${line},${runtime}.${keep}(this,${fields})`,
  };
}

/** `(16).toString('base64');const request =`: the key `ws` sends, and what comes after it. */
const AFTER_WS_KEY = String.raw`(?<=\(16\)\.toString\(["'\x60]base64["'\x60]\)${NEXT}(?:(?:const|let|var)\s+)?[\w$]+\s*=\s*)`;

/**
 * What `ws` sends the request with that opens a WebSocket: `http.request`, or `https.request`. Not a
 * pool, but as little use to a Function as it is written (`websocket-client.ts`).
 */
function requestSentBy(method: string, sent: string): ClientCode {
  const send = String.raw`[\w$]+\s*\?\s*[\w$.()]+\.${method}\s*:\s*[\w$.()]+\.${method}\b`;
  return {
    // eslint-disable-next-line security/detect-non-literal-regexp -- built from the literals of the table below.
    line: new RegExp(`${AFTER_WS_KEY}${send}`, 'gu'),
    served: (line, runtime) => `${runtime}.${sent}(${line})`,
  };
}

/** How the constructor of a MongoDB server's monitor goes on, in every release. */
const MONITOR_CLOSED = String.raw`this\.s\s*=\s*\{\s*state:\s*[\w$.]+\s*\}${NEXT}this\.address\s*=\s*[\w$]+\.description\.address`;

const IOREDIS_STATE = jsLiteral([
  'status',
  'connector',
  'stream',
  'dataHandler',
  'condition',
  'commandQueue',
  'offlineQueue',
  'prevCondition',
  'prevCommandQueue',
  'retryAttempts',
  'manuallyClosing',
  'connectionEpoch',
  'staleWatch',
  'reconnectTimeout',
  'socketTimeoutTimer',
  '_autoPipelines',
  '_runningAutoPipelines',
]);

/** What `line`'s last group begins, kept going for the requests that wait for it. */
function heldFor(line: string): ClientCode {
  return {
    // eslint-disable-next-line security/detect-non-literal-regexp -- one of the literals of the table below.
    line: new RegExp(line, 'gu'),
    served: (_line, runtime, { field, begun }) => `${field}=${runtime}.heldForOthers(${begun})`,
  };
}

const CLIENTS: readonly ClientCode[] = [
  // mysql2 2 and 3
  stateAfter(
    String.raw`this\._freeConnections${NEW}${NEXT}this\._connectionQueue${NEW}`,
    jsLiteral([
      '_allConnections',
      '_freeConnections',
      '_connectionQueue',
      '_removeIdleTimeoutConnectionsTimer',
    ]),
  ),
  // sequelize-pool 6 to 8
  stateAfter(
    String.raw`this\._availableObjects\s*=\s*\[\]${NEXT}this\._removeIdleScheduled${FALSE}`,
    jsLiteral([
      '_count',
      '_pendingAcquires',
      '_inUseObjects',
      '_availableObjects',
      '_removeIdleScheduled',
      '_removeIdleTimer',
    ]),
  ),
  // tarn 3
  stateAfter(
    String.raw`this\.interval\s*=\s*null${NEXT}this\.eventId\s*=\s*1\b`,
    jsLiteral([
      'used',
      'free',
      'pendingCreates',
      'pendingAcquires',
      'pendingDestroys',
      'pendingRetryTimers',
      'pendingValidations',
      'interval',
    ]),
  ),
  // mongodb 6 to 8
  stateAfter(
    String.raw`this\.metrics${NEW}${NEXT}this\.processingWaitQueue${FALSE}`,
    jsLiteral([
      'connections',
      'pending',
      'checkedOut',
      'minPoolSizeTimer',
      'waitQueue',
      'processingWaitQueue',
    ]),
  ),
  stateAfter(
    String.raw`this\.monitorId\s*=\s*(?:undefined|void 0)${NEXT}${MONITOR_CLOSED}`,
    jsLiteral(['connection', 'monitorId', 'rttPinger', 's']),
    'monitorPerRequest',
  ),
  // mongodb 4 and 5, whose fields are symbols of each module's own
  stateAfter(
    String.raw`this\[kMetrics\]${NEW}${NEXT}this\[kProcessingWaitQueue\]${FALSE}`,
    '[kConnections,kPending,kCheckedOut,kMinPoolSizeTimer,kWaitQueue,kProcessingWaitQueue]',
  ),
  stateAfter(
    String.raw`this\[kMonitorId\]\s*=\s*undefined${NEXT}${MONITOR_CLOSED}`,
    '[kConnection,kMonitorId,"rttPinger","s"]',
    'monitorPerRequest',
  ),
  // What `connect()` of either waits for, and any request that calls it meanwhile
  heldFor(String.raw`(?<field>this\.connectionLock)\s*=\s*(?<begun>this\._connect\(\))`),
  // bullmq's own connection, which its queues wait for before they use the `ioredis` client in it
  heldFor(String.raw`(?<field>this\.initializing)\s*=\s*(?<begun>this\.init\(\))`),
  {
    // typeorm 0.3 and 1, whose data source is of no use to anyone once half of this is done
    line: /async initialize\(\)\s*\{(?=\s*if\s*\(this\.isInitialized\b)/gu,
    served: (_line, runtime) =>
      `initialize(){return ${runtime}.heldForOthers(this._initialize())}async _initialize(){`,
  },
  // nodemailer 6 to 11, asked for a `pool`
  stateAfter(
    String.raw`this\._connectionCounter\s*=\s*0${NEXT}(?:this\._pending\s*=\s*0${NEXT})?this\.idling${TRUE}`,
    jsLiteral(['_closed', '_queue', '_connections', '_connectionCounter', '_pending', 'idling']),
  ),
  {
    // ioredis 4 to 6, as its constructor asks whether to connect at once: a request's own state is
    // that of a client which waits for its first command to. Not its cluster, which asks the same and
    // keeps its state otherwise.
    line: /this\.options\.lazyConnect(?=[\s){?]*this\.setStatus\()/gu,
    served: (line, runtime) =>
      `(this.isCluster||(this.status="wait",${runtime}.statePerRequest(this,${IOREDIS_STATE})),${line})`,
  },
  {
    // `@redis/client` 1, 5 and 6, which `redis` 4 to 6 make their clients with. What the factory is read
    // from is a variable in the source, and the call that loads its module where a minifier has put
    // it in the place of that variable.
    // eslint-disable-next-line sonarjs/super-linear-regex -- run once per build over a package's file or a chunk, never over anything a request carries
    line: /(?<name>[\w$]+\.create(?:Client|ClientPool|Cluster|Sentinel))\s*=\s*(?<create>[^\s,;=][^,;=]*?\.(?:default|RedisClientPool)\.create)\b/gu,
    served: (_line, runtime, { name, create }) => `${name}=${runtime}.redisClients(${create})`,
  },
  {
    // mariadb 3, at the end of its pool's constructor
    line: /this\.on\((?<quote>["'`])validateSize\k<quote>\s*,\s*this\.(?<fill>\w+)\)\s*[,;]\s*this\.\k<fill>\(\)(?=[\s;]*\})/gu,
    served: (line, runtime) => `${line};return ${runtime}.mariadbPool(this,this.opts)`,
  },
  requestSentBy('request', 'upgradeRequest'),
  // `ws` 7 has the request ended as it is made.
  requestSentBy('get', 'upgradeGet'),
];

/** What each of them has in it somewhere, asked before any is looked for. */
const WORDS =
  /_connectionQueue|_removeIdleScheduled|pendingRetryTimers|[pP]rocessingWaitQueue|[mM]onitorId|connectionLock|this\.initializing|isInitialized|_connectionCounter|lazyConnect|\.create(?:Client|ClientPool|Cluster|Sentinel)\b|validateSize|Sec-WebSocket-Key/u;

/** `source`, the clients in it calling `runtime`; `undefined` where it has none. */
export function withClientsPerRequest(
  source: string,
  runtime: string,
): RolldownMagicString | undefined {
  const rewritten = new RolldownMagicString(source);
  let found = false;
  for (const { line, served } of CLIENTS) {
    for (const match of source.matchAll(line)) {
      const [text] = match;
      found = true;
      rewritten.overwrite(
        match.index,
        match.index + text.length,
        served(text, `require(${jsLiteral(runtime)})`, match.groups ?? {}),
      );
    }
  }
  return found ? rewritten : undefined;
}

/** Makes the clients a Function's code holds serve each request from connections of its own. */
export function connectionClientsPlugin(): Plugin {
  const runtime = fileURLToPath(import.meta.resolve('@stayingupwind/runtime/connection-clients'));
  return {
    name: 'upwind-connection-clients',
    transform: {
      filter: { code: WORDS },
      handler(source) {
        const code = withClientsPerRequest(source, runtime);
        return code === undefined ? null : { code };
      },
    },
  };
}
