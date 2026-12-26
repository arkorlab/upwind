import { fileURLToPath } from 'node:url';

import { type Plugin, RolldownMagicString } from 'rolldown';

import { jsLiteral } from './codegen.ts';

/**
 * The clients beside PostgreSQL's and those of `redis` (`database-pools.ts`) that an application makes
 * once, at module scope, each made to serve every request from connections of its own: `mysql2`'s pool,
 * `mariadb`'s, the MongoDB driver's — and so `mongoose`'s —, `tarn`, which `knex` and `mssql` keep
 * their connections in, `sequelize-pool`, `ioredis` — and so `bullmq` — and `nodemailer`'s pool. And
 * `undici`'s pools and clients.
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
  /** What the file has besides, where the line alone could be another package's. */
  readonly beside?: RegExp;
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

/** `get pipelining () { return this[kPipelining] }`: how undici's client says the setting it has. */
const PIPELINING_READ = String.raw`get pipelining\s*\(\)\s*\{\s*return this\[(?<kept>[\w$]+)\];?\s*\}`;
/** And how it goes on, taking another: the same field, given what the setter is given. */
const PIPELINING_SET = String.raw`\s*set pipelining\s*\((?<given>[\w$]+)\)\s*\{\s*this\[\k<kept>\]\s*=\s*\k<given>\b`;

/** `constructor (callback, delay, arg) {`: how one of undici's own timers is made. */
const TIMER_MADE = String.raw`constructor\s*\(\s*(?<callback>[\w$]+)\s*,\s*(?<delay>[\w$]+)\s*,\s*(?<told>[\w$]+)\s*\)\s*\{`;
/** What it keeps of the three and does next, in undici 6.20 to 8. */
const TIMER_KEPT = String.raw`\s*this\._onTimeout\s*=\s*\k<callback>[\s,;]+this\._idleTimeout\s*=\s*\k<delay>[\s,;]+this\._timerArg\s*=\s*\k<told>[\s,;]+this\.refresh\(\)`;
/**
 * And in undici 5.18 to 6.19, which says between the two what state the timer is in: by two fields
 * up to 5.20, and by one since.
 */
const TIMER_KEPT_BEFORE = String.raw`\s*this\.callback\s*=\s*\k<callback>[\s,;]+this\.delay\s*=\s*\k<delay>[\s,;]+this\.opaque\s*=\s*\k<told>[^}]*?this\.refresh\(\)`;

/** How `pg-cloudflare`'s socket begins to be destroyed, and what it does then: says so, and ends. */
const SOCKET_DESTROYED = String.raw`destroy\s*\(\s*(?<reason>[\w$]+)\s*\)\s*\{`;
const SOCKET_ENDED = String.raw`[^}]*?this\.destroyed${TRUE}${NEXT}(?:return\s+)?this\.end\(\)`;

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
    // typeorm 0.3 and 1, whose data source is of no use to anyone once half of this is done. It is
    // found by the error only it throws: `async initialize() { if (this.isInitialized) return; … }`
    // is an application's code too, in a class that has an `_initialize()` of its own, which would
    // have been called in place of this one, and in an object literal, where a second method written
    // after the first is no syntax at all. The method it goes on in has a name nothing else has.
    line: /async initialize\(\)\s*\{(?=\s*if\s*\(this\.isInitialized\b[^)]*\)\s*throw new [\w$.]*\bCannotConnectAlreadyConnectedError\b)/gu,
    served: (_line, runtime) =>
      `initialize(){return ${runtime}.heldForOthers(this.upwindInitialize())}async upwindInitialize(){`,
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
    // mariadb 3, at the end of its pool's constructor
    line: /this\.on\((?<quote>["'`])validateSize\k<quote>\s*,\s*this\.(?<fill>\w+)\)\s*[,;]\s*this\.\k<fill>\(\)(?=[\s;]*\})/gu,
    served: (line, runtime) => `${line};return ${runtime}.mariadbPool(this,this.opts)`,
  },
  requestSentBy('request', 'upgradeRequest'),
  // `ws` 7 has the request ended as it is made.
  requestSentBy('get', 'upgradeGet'),
  {
    // undici 5 to 8, in its client's class, ahead of `get pipelining () { return this[kPipelining] }`.
    // The class says that it is undici's client, and gives each request to the runtime, which has it
    // sent by a client of the request being served (`undiciClientMade` says what fails without).
    // And its pipelining, a field under a symbol, is given an accessor that asks the runtime
    // (`undiciPipelining`): what the client was told where it serves one request alone, and none for
    // any other, which so keeps no connection once its answer is read. It is the setting of
    // HTTP/1.1, and undici speaks nothing else here: workerd's `node:tls` never says which protocol
    // a server agreed to, and HTTP/2 is spoken to one that agreed to it.
    // eslint-disable-next-line security/detect-non-literal-regexp -- the two literals above.
    line: new RegExp(`${PIPELINING_READ}(?=${PIPELINING_SET})`, 'gu'),
    served: (line, runtime, { kept }) => {
      return [
        `static{${runtime}.undiciClientKind(this)}`,
        `dispatch(opts,handler){return ${runtime}.undiciClientPerRequest(this,[opts,handler],()=>super.dispatch(opts,handler))}`,
        `get[${kept}](){return ${runtime}.undiciPipelining(this)}`,
        `set[${kept}](value){${runtime}.undiciPipelining(this,value)}`,
        line,
      ].join('');
    },
  },
  {
    // And in its constructor, `this[kUrl] = util.parseOrigin(url)`: the runtime is told what the
    // client is being made with, before the origin is read. A pool sets its origin in the same
    // words, and the runtime knows it for no client.
    line: /this\[(?<url>[\w$]+)\]\s*=\s*(?<parse>[\w$.]+\.parseOrigin)\((?<origin>[\w$]+)\)/gu,
    beside: /unsupported keepAlive, use pipelining=0 instead/u,
    served: (_line, runtime, { url, parse, origin }) =>
      `this[${url}]=${parse}((${runtime}.undiciClientMade(this,arguments),${origin}))`,
  },
  {
    // undici's pools: what one holds of its connections is kept once for each request, which the
    // pool has the runtime see to around each request it is given (`undiciPoolPerRequest` says what
    // fails without). `constructor (origin, { connections, …`: the class is given a `dispatch`
    // ahead of it.
    line: /constructor(?=\s*\(\s*[\w$]+\s*,\s*\{\s*connections\b)/gu,
    beside: /invalid connections/u,
    served: (line, runtime) =>
      `dispatch(opts,handler){return ${runtime}.undiciPoolPerRequest(this,()=>super.dispatch(opts,handler))}${line}`,
  },
  {
    // undici's balanced pool: the requests that wait for one of its pools are kept once for each
    // request, as a pool's own are (`undiciBalancedPoolPerRequest` says what fails without).
    // `constructor (upstreams = [], { factory = …`: the class is given a `dispatch` ahead of it.
    line: /constructor(?=\s*\(\s*[\w$]+\s*=\s*\[\]\s*,\s*\{\s*factory\b)/gu,
    beside: /factory must be a function/u,
    served: (line, runtime) =>
      `dispatch(opts,handler){return ${runtime}.undiciBalancedPoolPerRequest(this,()=>super.dispatch(opts,handler))}${line}`,
  },
  {
    // The socket `pg` connects through on Workers (`pg-cloudflare`): destroyed before it is
    // connected, it says so at once (`cloudflareSocketDestroyed` says what fails without).
    // `destroy(reason) { …; this.destroyed = true; return this.end(); }`, in 1.1.0 to 1.4.1.
    // eslint-disable-next-line security/detect-non-literal-regexp -- the two literals above.
    line: new RegExp(`${SOCKET_DESTROYED}(?=${SOCKET_ENDED})`, 'gu'),
    beside: /cloudflare:sockets/u,
    served: (line, runtime, { reason }) =>
      `${line}${runtime}.cloudflareSocketDestroyed(this,${reason});`,
  },
  {
    // undici's timers of its own, by which a client waits for a server's headers, for the rest of a
    // body and for a connection: one list of them in the module, looked through from one timer that
    // is set when the list gets its first. A request's timer ends with the request on Workers, so
    // the runtime has each wait by a timer of the request that makes it (`undiciTimer` says what
    // fails without). The constructor of the class hands it over and does nothing more: the timer
    // is never in the list.
    // eslint-disable-next-line security/detect-non-literal-regexp -- the three literals above.
    line: new RegExp(`${TIMER_MADE}(?=${TIMER_KEPT}|${TIMER_KEPT_BEFORE})`, 'gu'),
    served: (line, runtime, { callback, delay, told }) =>
      `${line}${runtime}.undiciTimer(this,${callback},${delay},${told});return;`,
  },
];

/**
 * What each of them has in it somewhere, asked before any is looked for. Two are the ends of words
 * that begin with either case (`processingWaitQueue`, `monitorId`).
 */
const WORDS =
  /_connectionQueue|_removeIdleScheduled|pendingRetryTimers|rocessingWaitQueue|onitorId|connectionLock|this\.initializing|isInitialized|_connectionCounter|lazyConnect|validateSize|Sec-WebSocket-Key|get pipelining|invalid connections|factory must be a function|_timerArg|this\.opaque\s*=|cloudflare:sockets/u;

/** `source`, the clients in it calling `runtime`; `undefined` where it has none. */
export function withClientsPerRequest(
  source: string,
  runtime: string,
): RolldownMagicString | undefined {
  const rewritten = new RolldownMagicString(source);
  let found = false;
  for (const { line, served, beside } of CLIENTS) {
    if (beside?.test(source) === false) continue;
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
