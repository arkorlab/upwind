import { once } from 'node:events';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { rolldown } from 'rolldown';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';

import { appBundleOptions } from '../src/app-bundle.ts';
import { withClientsPerRequest } from '../src/connection-clients.ts';
import { carryEmbeddedWasm } from '../src/embedded-wasm.ts';
import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';
import { withPackageFixes } from '../src/package-fixes.ts';
import { FUNCTION_BANNER } from '../src/patches/banner.ts';
import { WASM_ENTRY_MODULE, WasmCollector, wasmEntrySource, wasmModuleName } from '../src/wasm.ts';
import { type RedisWire, startRedisWire } from './redis-wire.ts';

const ADAPTER_MODULES = fileURLToPath(new URL('../node_modules', import.meta.url));
const REQUEST_CONTEXT = fileURLToPath(
  new URL('../../runtime/src/request-context.ts', import.meta.url),
);
const RUNTIME = '/runtime/connection-clients.ts';
const RUNTIME_CALL = `require(${JSON.stringify(RUNTIME)})`;
const CALL = /require\("\/runtime\/connection-clients\.ts"\)\.(?<name>\w+)/gu;
const REQUEST_TIMEOUT_MS = 10_000;

/** What of the runtime `source` calls once the build has been over it, in the order it does. */
function callsIn(source: string): (string | undefined)[] {
  const served = withClientsPerRequest(source, RUNTIME)?.toString() ?? '';
  return [...served.matchAll(CALL)].map((match) => match.groups?.['name']);
}

/** The name `source` has for the field its client of undici keeps its pipelining under. */
function pipeliningField(source: string): string | undefined {
  return /get pipelining\s*\(\)\s*\{\s*return this\[(?<kept>[\w$]+)\]/u.exec(source)?.groups?.[
    'kept'
  ];
}

/**
 * What the build gives the class of undici's client, its pipelining kept under `field`: the class
 * says what it is, hands each request to the runtime, and asks it for its pipelining.
 */
function clientServed(field: string | undefined): string {
  return [
    `static{${RUNTIME_CALL}.undiciClientKind(this)}`,
    `dispatch(opts,handler){return ${RUNTIME_CALL}.undiciClientPerRequest(this,[opts,handler],()=>super.dispatch(opts,handler))}`,
    `get[${String(field)}](){return ${RUNTIME_CALL}.undiciPipelining(this)}`,
    `set[${String(field)}](value){${RUNTIME_CALL}.undiciPipelining(this,value)}`,
  ].join('');
}

/** `file`, as a minified chunk has it: everything it imports left out. */
async function minified(file: string): Promise<string> {
  await using bundle = await rolldown({
    input: file,
    platform: 'node',
    external: (id) => id !== file,
    // What the package's own files say of side effects is no matter here.
    treeshake: false,
  });
  const { output } = await bundle.generate({ format: 'cjs', minify: true });
  return output[0].code;
}

describe('withClientsPerRequest', () => {
  it.each([
    ['ioredis', 'built/Redis.js', ['statePerRequest']],
    ['mariadb', 'lib/pool.js', ['mariadbPool']],
    ['mongodb', 'lib/cmap/connection_pool.js', ['statePerRequest']],
    ['mongodb', 'lib/mongo_client.js', ['heldForOthers']],
    ['mongodb', 'lib/sdam/monitor.js', ['monitorPerRequest']],
    ['mysql2', 'lib/base/pool.js', ['statePerRequest']],
    ['nodemailer', 'dist/cjs/smtp-pool/index.js', ['statePerRequest']],
    ['sequelize-pool', 'lib/Pool.js', ['statePerRequest']],
    ['tarn', 'dist/Pool.js', ['statePerRequest']],
    [
      'undici',
      'lib/dispatcher/client.js',
      [
        'undiciClientMade',
        'undiciClientKind',
        'undiciClientPerRequest',
        'undiciPipelining',
        'undiciPipelining',
      ],
    ],
    ['undici', 'lib/dispatcher/pool.js', ['undiciPoolPerRequest']],
    ['undici', 'lib/dispatcher/round-robin-pool.js', ['undiciPoolPerRequest']],
    ['ws', 'lib/websocket.js', ['upgradeRequest']],
  ])('finds the client of %s in %s, as it is published and minified', async (name, file, calls) => {
    const source = path.join(ADAPTER_MODULES, name, file);

    expect(callsIn(await readFile(source, 'utf8'))).toStrictEqual(calls);
    expect(callsIn(await minified(source))).toStrictEqual(calls);
  });

  it('has the client of undici served by the runtime, as it is published and minified', async () => {
    const source = path.join(ADAPTER_MODULES, 'undici/lib/dispatcher/client.js');
    const published = await readFile(source, 'utf8');
    const chunk = await minified(source);

    expect(pipeliningField(published)).toBe('kPipelining');
    expect(withClientsPerRequest(published, RUNTIME)?.toString()).toContain(
      `${clientServed('kPipelining')}get pipelining`,
    );
    expect(withClientsPerRequest(chunk, RUNTIME)?.toString()).toContain(
      `${clientServed(pipeliningField(chunk))}get pipelining`,
    );
    // And told what each is made with, as the first thing its constructor does of its own.
    expect(withClientsPerRequest(published, RUNTIME)?.toString()).toContain(
      `this[kUrl]=util.parseOrigin((${RUNTIME_CALL}.undiciClientMade(this,arguments),url))`,
    );
  });

  it.each(['lib/dispatcher/agent.js', 'lib/dispatcher/proxy-agent.js'])(
    'leaves %s of undici as it is: what an agent reaches an origin through is served per request',
    async (file) => {
      const source = path.join(ADAPTER_MODULES, 'undici', file);

      expect(withClientsPerRequest(await readFile(source, 'utf8'), RUNTIME)).toBeUndefined();
    },
  );

  it.each([
    [
      'undici 5 and 6, whose setter goes on in another way',
      `get pipelining () {
    return this[kPipelining]
  }

  set pipelining (value) {
    this[kPipelining] = value
    resume(this, true)
  }`,
      'kPipelining',
    ],
    [
      'undici 8 in a chunk Turbopack minified',
      'get pipelining(){return this[H]}set pipelining(a){this[H]=a,this[_](!0)}',
      'H',
    ],
  ])('gives that of %s the same', (_release, source, field) => {
    expect(pipeliningField(source)).toBe(field);
    expect(withClientsPerRequest(source, RUNTIME)?.toString()).toBe(
      `${clientServed(field)}${source}`,
    );
  });

  it.each([
    [
      'undici 5 to 8',
      `throw new InvalidArgumentError('unsupported keepAlive, use pipelining=0 instead')
    }
    this[kUrl] = util.parseOrigin(url)
    this[kConnector] = connect`,
      'this[kUrl] = util.parseOrigin(url)',
      `this[kUrl]=util.parseOrigin((${RUNTIME_CALL}.undiciClientMade(this,arguments),url))`,
    ],
    [
      'undici 8 in a chunk Turbopack minified',
      'if(void 0!==k)throw new f("unsupported keepAlive, use pipelining=0 instead");this[p]=g.parseOrigin(a),this[$]=b',
      'this[p]=g.parseOrigin(a)',
      `this[p]=g.parseOrigin((${RUNTIME_CALL}.undiciClientMade(this,arguments),a))`,
    ],
  ])('tells the runtime what a client of %s is made with', (_release, source, origin, told) => {
    expect(source).toContain(origin);
    expect(withClientsPerRequest(source, RUNTIME)?.toString()).toBe(
      source.replace(origin, () => told),
    );
  });

  it.each([
    [
      'mongodb 4 and 5',
      `this[kMonitorId] = undefined;
        this.s = {
            state: common_1.STATE_CLOSED
        };
        this.address = server.description.address;`,
      ',require("/runtime/connection-clients.ts").monitorPerRequest(this,[kConnection,kMonitorId,"rttPinger","s"]);',
    ],
    [
      'mongodb 4 and 5',
      `this[kMetrics] = new metrics_1.ConnectionPoolMetrics();
        this[kProcessingWaitQueue] = false;`,
      ',require("/runtime/connection-clients.ts").statePerRequest(this,[kConnections,kPending,kCheckedOut,kMinPoolSizeTimer,kWaitQueue,kProcessingWaitQueue]);',
    ],
    [
      'nodemailer before 10',
      'this._connectionCounter = 0;\n\n        this.idling = true;',
      ',require("/runtime/connection-clients.ts").statePerRequest(this,["_closed","_queue","_connections","_connectionCounter","_pending","idling"]);',
    ],
    [
      'mariadb before 3.4',
      "this.on('validateSize', this._sizeHandler);\n    this._sizeHandler();\n  }",
      '();return require("/runtime/connection-clients.ts").mariadbPool(this,this.opts);\n  }',
    ],
    [
      'typeorm 0.3',
      `async initialize() {
        if (this.isInitialized)
            throw new error_1.CannotConnectAlreadyConnectedError(this.name);`,
      `initialize(){return require("/runtime/connection-clients.ts").heldForOthers(this.upwindInitialize())}async upwindInitialize(){
        if (this.isInitialized)
            throw new error_1.CannotConnectAlreadyConnectedError(this.name);`,
    ],
    [
      'typeorm 1, minified',
      'async initialize(){if(this.isInitialized||this.isInitializing)throw new e.CannotConnectAlreadyConnectedError;this.isInitializing=!0;',
      'initialize(){return require("/runtime/connection-clients.ts").heldForOthers(this.upwindInitialize())}async upwindInitialize(){if(this.isInitialized||this.isInitializing)throw new e.CannotConnectAlreadyConnectedError;this.isInitializing=!0;',
    ],
    [
      'bullmq 5 and 6',
      'this.initializing = this.init();',
      'this.initializing=require("/runtime/connection-clients.ts").heldForOthers(this.init());',
    ],
    [
      'ws 7, which has the request it makes end itself',
      `opts.headers = { 'Sec-WebSocket-Key': key };const key = randomBytes(16).toString('base64');
  const get = isSecure ? https.get : http.get;`,
      ' = require("/runtime/connection-clients.ts").upgradeGet(isSecure ? https.get : http.get);',
    ],
  ])('finds that of %s', (_release, source, end) => {
    expect(withClientsPerRequest(source, RUNTIME)?.toString().endsWith(end)).toBe(true);
  });

  it.each([
    // A constructor that goes on in another way than those it knows: the call would land inside it.
    'this._freeConnections = new Queue();this._connectionQueue = new Queue(null, { capacity: 5 });',
    'this._connectionCounter = 0; this._waiting = []; this.idling = true;',
    // The options ioredis documents.
    'const redis = new Redis({ lazyConnect: true });',
    // An application's own `initialize()`, which begins as typeorm's does: in a class that has an
    // `_initialize()` already, and in an object literal, where no second method can follow the first.
    'class Store { async initialize() { if (this.isInitialized) return; await this._initialize(); } async _initialize() {} }',
    'const store = { isInitialized: false, async initialize() { if (this.isInitialized) return; this.isInitialized = true; } };',
    // What sends an ordinary request, and picks how as `ws` does.
    "headers['Sec-WebSocket-Key'] = key; const request = isHttps ? https.request : http.request;",
    // A setting of the same name in a class of an application's own: kept in a field it names
    // outright, read with nothing after it that sets it, and set under another key than it is read by.
    'class Queue { get pipelining() { return this._pipelining; } set pipelining(value) { this._pipelining = value; } }',
    'class Queue { get pipelining() { return this[kDepth]; } }',
    'class Queue { get pipelining() { return this[kDepth]; } set pipelining(value) { this[kOther] = value; } }',
    // A class of an application's own that is made as undici's pool is, with nothing beside it that
    // undici says of its own.
    'class Store { constructor(name, { connections, timeout }) { this.connections = connections; } }',
    // An origin read as undici's client reads its own, with nothing of undici beside it; and beside
    // what its client says, kept in no field.
    'class Upstream { constructor(url) { this[kOrigin] = urls.parseOrigin(url); } }',
    "if (keepAlive) throw new Error('unsupported keepAlive, use pipelining=0 instead'); const origin = util.parseOrigin(url);",
  ])('leaves alone what is none of them: %s', (source) => {
    expect(withClientsPerRequest(source, RUNTIME)).toBeUndefined();
  });
});

describe('withPackageFixes', () => {
  it('has mysql2 read rows without compiling a parser for them', async () => {
    const file = path.join(ADAPTER_MODULES, 'mysql2/lib/connection_config.js');
    const fixed = withPackageFixes(await readFile(file, 'utf8'), file)?.toString();

    expect(fixed).toContain('this.disableEval=!0;');
    expect(fixed).not.toMatch(/this\.disableEval\s*=\s*(?!!0)/u);
    expect(withPackageFixes(await minified(file), 'chunk.js')?.toString()).toMatch(
      /this\.disableEval=!0[,;}]/u,
    );
  });

  it.each([
    [
      'this.disableEval=!!e.disableEval}static mergeFlags(e,t){',
      'this.disableEval=!0}static mergeFlags(e,t){',
    ],
    [
      '(this.typeCast=e.typeCast,this.disableEval=!!e.disableEval)',
      '(this.typeCast=e.typeCast,this.disableEval=!0)',
    ],
    ['this.disableEval = Boolean(\n  options.disableEval\n)\n  }', 'this.disableEval=!0\n  }'],
  ])('ends mysql2’s option where its statement does: %s', (source, fixed) => {
    expect(withPackageFixes(source, 'chunk.js')?.toString()).toBe(fixed);
  });

  it.each([
    // A comparison with a field of the name, which is no assignment to it.
    'if (this.disableEval === true) return;',
    'if (this.disableEval == other.disableEval) return;',
    // A value that is more than the option made a boolean, or another's option.
    'this.disableEval = Boolean(parse(options.disableEval));',
    'this.disableEval = Boolean(options.disableEval) || fallback;',
    'this.disableEval = options.disableEval ?? false\n  }',
    'this.disableEval = Boolean(options.noEval);',
    'this.disableEval = on ? strict : loose;',
    // Where cutting the value at the first `;`, `:` or `]` left code that does not parse.
    "this.disableEval = options['a;b'];",
    'ok ? this.disableEval = !!options.disableEval : rest;',
    'list = [this.disableEval = on];',
    // A statement that no `;` ends, which the next line may go on with.
    'this.disableEval = !!options.disableEval\n  this.next = 1',
    'this.disableEval = first\n  ? second : third',
  ])('leaves alone a field of the name that is not written as mysql2’s is: %s', (source) => {
    expect(withPackageFixes(source, 'chunk.js')).toBeUndefined();
  });

  it('loads http2-wrapper where a TLS socket has none of what Node.js keeps in one', () => {
    const line =
      'module.exports = new TLSSocket(new PassThrough())._handle._parentWrap.constructor;';

    expect(
      withPackageFixes(line, 'http2-wrapper/source/utils/js-stream-socket.js')?.toString(),
    ).toBe('module.exports = new TLSSocket(new PassThrough())._handle?._parentWrap?.constructor;');
  });

  it('has pdfjs-dist load the worker published beside it, wherever its setting says it is', () => {
    const line = `const worker = await import(
      /*webpackIgnore: true*/
      /*@vite-ignore*/
      this.workerSrc);`;
    const at = '/app/node_modules/pdfjs-dist';

    expect(withPackageFixes(line, `${at}/legacy/build/pdf.mjs`)?.toString()).toBe(
      'const worker = await import("./pdf.worker.mjs");',
    );
    expect(withPackageFixes(line, `${at}/build/pdf.min.mjs`)?.toString()).toBe(
      'const worker = await import("./pdf.worker.min.mjs");',
    );
    // In a chunk there is no file beside it.
    expect(withPackageFixes(line, '/app/.next/server/chunks/1.js')).toBeUndefined();
  });

  it('loads pdfjs-dist 5 where there is no DOMMatrix, which reading a text needs none of', () => {
    const chunk = '/app/.next/server/chunks/1.js';
    const warns = 'warn("Cannot polyfill `DOMMatrix`, rendering may be broken.");';

    // As it is published, and as a minifier leaves it.
    expect(
      withPackageFixes(`${warns}\nconst SCALE_MATRIX = new DOMMatrix();`, chunk)?.toString(),
    ).toBe(`${warns}\nconst SCALE_MATRIX =globalThis.DOMMatrix&&new DOMMatrix();`);
    expect(withPackageFixes(`${warns}const a=16,b=new DOMMatrix,c=1;`, chunk)?.toString()).toBe(
      `${warns}const a=16,b=globalThis.DOMMatrix&&new DOMMatrix(),c=1;`,
    );
    // What it makes as it draws, which is after the canvas it would have stopped at.
    expect(
      withPackageFixes(
        `${warns}let m = new DOMMatrix(matrix); this.#m ??= new DOMMatrix();`,
        chunk,
      ),
    ).toBeUndefined();
    // The application's own, which is to fail where there is none.
    expect(withPackageFixes('const own = new DOMMatrix();', chunk)).toBeUndefined();
  });
});

/**
 * An application that makes each client once, at module scope, as its documentation has it. `tarn`
 * keeps connections of the application's own here, as `knex` has it keep a database's. An `instance` is
 * an application of its own, whose clients its first visit makes, whatever that visit asks for.
 */
const APPLICATION = String.raw`
import { createConnection } from 'node:net';
import { createClient } from 'redis';
import Redis from 'ioredis';
import { Pool } from 'tarn';
import WebSocket from 'ws';
import { afterResponse, installRequestContext, withRequestContext } from ${JSON.stringify(REQUEST_CONTEXT)};

installRequestContext();
const { host, port } = __REDIS__;
const instances = new Map();
const make = () => ({
  ioredis: new Redis({ host, port }),
  redis: createClient({ socket: { host, port } }).on('error', () => {}).connect(),
  tarn: new Pool({
    min: 0,
    max: 1,
    create: () => new Promise((resolve, reject) => {
      const socket = createConnection({ host, port }, () => resolve(socket));
      socket.on('error', reject);
    }),
    destroy: (socket) => socket.destroy(),
  }),
});

const ask = {
  nothing: () => 'nothing',
  async ioredis(key, { ioredis }) {
    await ioredis.set(key, 'kept');
    return ioredis.get(key);
  },
  async redis(key, clients) {
    const redis = await clients.redis;
    await redis.set(key, 'kept');
    return redis.get(key);
  },
  async tarn(key, { tarn }) {
    const socket = await tarn.acquire().promise;
    const answered = new Promise((resolve) => socket.once('data', (data) => resolve(String(data))));
    socket.write('*3\r\n$3\r\nSET\r\n$' + key.length + '\r\n' + key + '\r\n$4\r\nkept\r\n');
    const answer = await answered;
    tarn.release(socket);
    return answer === '+OK\r\n' ? 'kept' : answer;
  },
  // Made for the visit, since a WebSocket is a connection of the request that opened it.
  ws: (key) => new Promise((resolve) => {
    const said = [];
    const socket = new WebSocket(__ECHO__ + key, 'chat', { headers: { authorization: 'Bearer ' + key } });
    socket.on('open', () => {
      socket.send('text');
      socket.send(new Uint8Array(100_000));
    });
    socket.on('message', (data, isBinary) => {
      said.push(isBinary ? data.length : String(data));
      if (said.length === 3) socket.close(1000, 'done');
    });
    socket.on('error', (error) => resolve(String(error)));
    socket.on('close', (code, reason) => resolve([socket.protocol, ...said, code, reason].join()));
  }),
};

export async function handle(request, ctx) {
  const url = new URL(request.url);
  const context = { headers: {}, url: request.url, afterResponse, waitUntil: (work) => ctx.waitUntil(work) };
  const { client, key, instance } = Object.fromEntries(url.searchParams);
  try {
    return await withRequestContext(context, async () => {
      if (!instances.has(instance)) instances.set(instance, make());
      return new Response(await ask[client](key, instances.get(instance)));
    });
  } catch (error) {
    return new Response(String(error?.stack ?? error), { status: 500 });
  }
}
`;

/** A WebSocket server that says who came, and then what it is told. It refuses `/none`. */
async function startEcho(): Promise<{ readonly server: WebSocketServer; readonly url: string }> {
  const server = new WebSocketServer({
    host: '127.0.0.1',
    port: 0,
    perMessageDeflate: { threshold: 0 },
    handleProtocols: () => 'chat',
    verifyClient: ({ req }: { readonly req: IncomingMessage }) => req.url !== '/none',
  });
  server.on('connection', (socket, request) => {
    socket.send(`${request.url ?? ''} ${request.headers.authorization ?? 'nobody'}`);
    socket.on('message', (data, isBinary) => {
      socket.send(data, { binary: isBinary });
    });
  });
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return { server, url: `ws://127.0.0.1:${String(port)}/` };
}

describe('module-scope clients in workerd', { timeout: 60_000 }, () => {
  let root: string | undefined;
  let wire: RedisWire | undefined;
  let echo: WebSocketServer | undefined;
  let runtime: Miniflare | undefined;

  beforeAll(async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'upwind-connection-clients-'));
    root = directory;
    await symlink(ADAPTER_MODULES, path.join(directory, 'node_modules'), 'dir');
    const entry = path.join(directory, 'application.mjs');
    await writeFile(entry, APPLICATION);
    const started = await startRedisWire();
    wire = started;
    const echoing = await startEcho();
    echo = echoing.server;
    const options = appBundleOptions(
      directory,
      entry,
      {
        patch: {
          projectDir: directory,
          distDir: path.join(directory, '.next'),
          chunks: [],
          instrumentation: undefined,
          wasm: [],
        },
        wasm: new WasmCollector(),
      },
      {
        patches: [],
        stubs: [],
        externals: new Set(),
        unresolved: new Set(),
        wasm: [],
        linked: new Set(),
        vmImporters: new Set(),
      },
    );
    await using bundle = await rolldown({
      ...options,
      transform: {
        ...options.transform,
        define: {
          ...options.transform?.define,
          __ECHO__: JSON.stringify(echoing.url),
          __REDIS__: JSON.stringify({ host: '127.0.0.1', port: started.port }),
        },
      },
    });
    const { output } = await bundle.generate({
      format: 'cjs',
      codeSplitting: false,
      banner: FUNCTION_BANNER,
    });
    runtime = new Miniflare(
      convertV4MiniflareOptions({
        name: 'connection-clients',
        compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
        compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
        modulesRoot: '/bundle',
        modules: [
          {
            type: 'ESModule',
            path: '/bundle/main.mjs',
            contents:
              "import application from './application.cjs';\nexport default { fetch: (request, env, ctx) => application.handle(request, ctx) };\n",
          },
          { type: 'CommonJS', path: '/bundle/application.cjs', contents: output[0].code },
        ],
        cf: false,
        telemetry: { enabled: false },
        log: new Log(LogLevel.NONE),
      }),
    );
  });

  afterAll(async () => {
    try {
      await runtime?.dispose();
    } finally {
      echo?.close();
      try {
        await wire?.close();
      } finally {
        if (root !== undefined) await rm(root, { recursive: true, force: true });
      }
    }
  });

  async function visit(client: string, key: string, instance = client): Promise<string> {
    if (runtime === undefined) throw new Error('no runtime');
    const query = new URLSearchParams({ client, key, instance });
    const response = await runtime.dispatchFetch(`https://app.test/?${query}`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    return response.text();
  }

  it.each(['ioredis', 'redis', 'tarn'])(
    'serves every request of %s from a connection of its own',
    async (client) => {
      const together = Array.from(
        { length: 6 },
        (_, index) => `${client}-together-${String(index)}`,
      );

      // The first of an isolate, at once; then one after another.
      await expect(
        Promise.all(together.map(async (key) => visit(client, key))),
      ).resolves.toStrictEqual(together.map(() => 'kept'));

      const later = [`${client}-second`, `${client}-third`];
      for (const key of later) {
        await expect(visit(client, key)).resolves.toBe('kept');
      }

      const connections = [...together, ...later].map((key) => {
        const asked = wire?.commands.filter(({ command }) => command[1] === key) ?? [];
        return [...new Set(asked.map(({ connection }) => connection))];
      });

      // One each, whatever it asked over it, and no two the same.
      expect(connections.every((of) => of.length === 1)).toBe(true);
      expect(new Set(connections.flat()).size).toBe(together.length + later.length);
    },
  );

  it('hands on a client whose first visit left before it was connected', async () => {
    await expect(visit('nothing', 'any', 'left')).resolves.toBe('nothing');
    await expect(visit('redis', 'after-one-left', 'left')).resolves.toBe('kept');
    await expect(visit('redis', 'after-two', 'left')).resolves.toBe('kept');
  });

  it('opens a WebSocket with ws, and says when a server refuses it', async () => {
    const visits = ['one', 'two', 'none'].map(async (key) => visit('ws', key));

    await expect(Promise.all(visits)).resolves.toStrictEqual([
      'chat,/one Bearer one,text,100000,1000,done',
      'chat,/two Bearer two,text,100000,1000,done',
      'Error: Unexpected server response: 401',
    ]);
  });
});

/**
 * An application that asks another server through `undici`: by the pool undici keeps for every caller,
 * by one of the application's own, by a pool and an agent it allows a single connection, by a client
 * it made itself, and by one of a class it made from undici's. Each is made once, and so is one
 * object for every visit.
 */
const ASKS_BY_UNDICI = `
import { Agent, Client, Pool, request } from 'undici';
import { afterResponse, installRequestContext, withRequestContext } from ${JSON.stringify(REQUEST_CONTEXT)};

installRequestContext();
const pool = new Pool(__ORIGIN__);
const narrow = new Pool(__ORIGIN__, { connections: 1 });
const agent = new Agent({ connections: 1 });
const client = new Client(__ORIGIN__);
let connected = 0;
client.on('connect', () => { connected += 1; });
class Mine extends Client {}
const mine = new Mine(__ORIGIN__);
const text = async (answer) => (await answer).body.text();
const get = (key) => ({ path: '/' + key, method: 'GET' });
const ask = {
  shared: (key) => text(request(__ORIGIN__ + '/' + key)),
  // With how many connections the pool was found, which earlier visits would have left it.
  own: async (key) => {
    const found = pool.stats.connected;
    return (await text(pool.request(get(key)))) + ', found ' + found;
  },
  narrow: (key) => text(narrow.request(get(key))),
  agent: (key) => text(request(__ORIGIN__ + '/' + key, { dispatcher: agent })),
  client: (key) => text(client.request(get(key))),
  // And how often the client the application made has said that it connected.
  heard: async (key) => (await ask.client(key)) + ', heard ' + connected,
  mine: (key) => text(mine.request(get(key))),
  // Several in one visit, each a while after the one before was answered: undici frees a connection
  // a turn of the event loop after its answer.
  async inTurn(key) {
    const answers = [];
    for (const count of [1, 2, 3, 4]) {
      answers.push(await ask.shared(key + '-' + count));
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return answers.join(' ');
  },
  // And several at once, through the pool that has one connection for them.
  atOnce: async (key) => (await Promise.all([1, 2, 3].map((count) => ask.narrow(key + '-' + count)))).join(' '),
};

export async function handle(visit, ctx) {
  const { by, key } = Object.fromEntries(new URL(visit.url).searchParams);
  const context = { headers: {}, url: visit.url, afterResponse, waitUntil: (work) => ctx.waitUntil(work) };
  try {
    return await withRequestContext(context, async () => new Response(await ask[by](key)));
  } catch (error) {
    return new Response(String(error?.stack ?? error), { status: 500 });
  }
}
`;

/** How long the server takes over an answer it is asked to be slow with. */
const SLOW_MS = 50;

/** What a server was asked: for what, over which of its connections, and to keep that one or not. */
interface Asked {
  readonly url: string | undefined;
  readonly connection: number | undefined;
  readonly keep: string | undefined;
}

/** A server that answers with what it was asked for, and remembers how each request came. */
async function startAnswering(): Promise<{
  readonly server: Server;
  readonly origin: string;
  readonly asked: Asked[];
}> {
  const connections = new Map<Socket, number>();
  const asked: Asked[] = [];
  const server = createServer((request, response) => {
    asked.push({
      url: request.url,
      connection: connections.get(request.socket),
      keep: request.headers.connection,
    });
    // One that is slow to answer is still being answered when the next request arrives.
    setTimeout(
      () => response.end(`asked ${request.url ?? ''}`),
      request.url?.startsWith('/slow') === true ? SLOW_MS : 0,
    );
  });
  server.on('connection', (socket) => connections.set(socket, connections.size));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return { server, origin: `http://127.0.0.1:${String(port)}`, asked };
}

describe('undici in workerd', { timeout: 60_000 }, () => {
  let root: string | undefined;
  let answering: Awaited<ReturnType<typeof startAnswering>> | undefined;
  let runtime: Miniflare | undefined;

  beforeAll(async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'upwind-undici-'));
    root = directory;
    await symlink(ADAPTER_MODULES, path.join(directory, 'node_modules'), 'dir');
    const entry = path.join(directory, 'application.mjs');
    await writeFile(entry, ASKS_BY_UNDICI);
    const started = await startAnswering();
    answering = started;
    const wasm = new WasmCollector();
    const options = appBundleOptions(
      directory,
      entry,
      {
        patch: {
          projectDir: directory,
          distDir: path.join(directory, '.next'),
          chunks: [],
          instrumentation: undefined,
          wasm: [],
        },
        wasm,
      },
      {
        patches: [],
        stubs: [],
        externals: new Set(),
        unresolved: new Set(),
        wasm: [],
        linked: new Set(),
        vmImporters: new Set(),
      },
    );
    await using bundle = await rolldown({
      ...options,
      transform: {
        ...options.transform,
        define: { ...options.transform?.define, __ORIGIN__: JSON.stringify(started.origin) },
      },
    });
    const { output } = await bundle.generate({
      format: 'cjs',
      codeSplitting: false,
      banner: FUNCTION_BANNER,
    });
    // undici holds its HTTP parser as WebAssembly, which is carried as a Function carries it.
    await carryEmbeddedWasm([output[0]], wasm);
    runtime = new Miniflare(
      convertV4MiniflareOptions({
        name: 'undici',
        compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
        compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
        modulesRoot: '/bundle',
        modules: [
          {
            type: 'ESModule',
            path: '/bundle/main.mjs',
            contents: `import './${WASM_ENTRY_MODULE}';\nimport application from './application.cjs';\nexport default { fetch: (request, env, ctx) => application.handle(request, ctx) };\n`,
          },
          { type: 'CommonJS', path: '/bundle/application.cjs', contents: output[0].code },
          {
            type: 'ESModule',
            path: `/bundle/${WASM_ENTRY_MODULE}`,
            contents: wasmEntrySource(wasm.modules),
          },
          ...wasm.modules.map(({ sha256, bytes }) => {
            return {
              type: 'CompiledWasm' as const,
              path: `/bundle/${wasmModuleName(sha256)}`,
              contents: Uint8Array.from(bytes),
            };
          }),
        ],
        cf: false,
        telemetry: { enabled: false },
        log: new Log(LogLevel.NONE),
      }),
    );
  });

  afterAll(async () => {
    try {
      await runtime?.dispose();
    } finally {
      answering?.server.close();
      if (root !== undefined) await rm(root, { recursive: true, force: true });
    }
  });

  async function visit(by: string, key: string): Promise<string> {
    if (runtime === undefined) throw new Error('no runtime');
    const query = new URLSearchParams({ by, key });
    const response = await runtime.dispatchFetch(`https://app.test/?${query}`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    return response.text();
  }

  /** What the server has been asked since it had been asked `before` times. */
  function askedSince(before: number): Asked[] {
    if (answering === undefined) throw new Error('no server');
    return answering.asked.slice(before);
  }

  it('asks over connections the request that asks opened, and leaves the next none', async () => {
    // One visit after another, through the pool undici keeps for every caller; then several at once.
    for (const key of ['first', 'second', 'third']) {
      await expect(visit('shared', key)).resolves.toBe(`asked /${key}`);
    }
    const together = ['a', 'b', 'c', 'd'].map((letter) => `together-${letter}`);

    await expect(
      Promise.all(together.map(async (key) => visit('shared', key))),
    ).resolves.toStrictEqual(together.map((key) => `asked /${key}`));

    // A pool the application made once, which each visit finds with no connection left in it.
    for (const key of ['own-first', 'own-second']) {
      await expect(visit('own', key)).resolves.toBe(`asked /${key}, found 0`);
    }
    const asked = askedSince(0);

    // No two visits came over the same connection, and each kept its own while it lasted.
    expect(asked).toHaveLength(9);
    expect(new Set(asked.map(({ connection }) => connection)).size).toBe(asked.length);
    expect(asked.map(({ keep }) => keep)).toStrictEqual(asked.map(() => 'keep-alive'));
  });

  it('uses a connection again for what the request that opened it asks next', async () => {
    const before = askedSince(0).length;

    await expect(visit('inTurn', 'turn')).resolves.toBe(
      'asked /turn-1 asked /turn-2 asked /turn-3 asked /turn-4',
    );

    const inTurn = askedSince(before);

    expect(inTurn).toHaveLength(4);
    expect(new Set(inTurn.map(({ connection }) => connection)).size).toBe(1);

    // What waits for the one connection of a pool is sent over it, by the request it waits in.
    await expect(visit('atOnce', 'once')).resolves.toBe(
      'asked /once-1 asked /once-2 asked /once-3',
    );

    const atOnce = askedSince(before + inTurn.length);

    expect(atOnce).toHaveLength(3);
    expect(new Set(atOnce.map(({ connection }) => connection)).size).toBe(1);
  });

  it.each(['narrow', 'agent', 'client'])(
    'has no request wait for the connection of another, through a %s of one connection',
    async (by) => {
      // More at once than the pool has connections, each answered slowly: on Node.js the others wait
      // for the first, which here is a connection of a request that is gone when it is free.
      const keys = ['a', 'b', 'c', 'd', 'e'].map((letter) => `slow-${by}-${letter}`);
      const before = askedSince(0).length;

      await expect(Promise.all(keys.map(async (key) => visit(by, key)))).resolves.toStrictEqual(
        keys.map((key) => `asked /${key}`),
      );

      // And each over a connection of its own request.
      expect(new Set(askedSince(before).map(({ connection }) => connection)).size).toBe(
        keys.length,
      );
    },
  );

  it('serves each request by a client of its own where the application made one', async () => {
    const keys = ['client-first', 'client-second', 'client-third'];
    const before = askedSince(0).length;
    const heard = [];
    for (const key of keys) heard.push(await visit('heard', key));
    const asked = askedSince(before);

    // What each said of its connection, the one the application made was heard to say.
    expect(heard.map((answer) => answer.replace(/^.*heard /u, ''))).toHaveLength(keys.length);
    expect(new Set(heard.map((answer) => answer.replace(/^.*heard /u, ''))).size).toBe(keys.length);
    expect(heard.map((answer) => answer.replace(/, heard .*$/u, ''))).toStrictEqual(
      keys.map((key) => `asked /${key}`),
    );
    expect(asked.map(({ keep }) => keep)).toStrictEqual(keys.map(() => 'keep-alive'));
    expect(new Set(asked.map(({ connection }) => connection)).size).toBe(keys.length);
  });

  it('keeps no connection in a client of a class made from that of undici', async () => {
    // What its constructor takes is its own, so it is not made again: one object for every request.
    const keys = ['mine-first', 'mine-second', 'mine-third'];
    const before = askedSince(0).length;
    for (const key of keys) {
      await expect(visit('mine', key)).resolves.toBe(`asked /${key}`);
    }
    const asked = askedSince(before);

    // The next visit would be given a connection of a request that is gone.
    expect(asked.map(({ keep }) => keep)).toStrictEqual(keys.map(() => 'close'));
    expect(new Set(asked.map(({ connection }) => connection)).size).toBe(keys.length);
  });
});
