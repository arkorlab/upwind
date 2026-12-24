import { EndedError, type Ledger, type Made } from './ledger.ts';
import { appOf, type Kind } from './names.ts';

/**
 * Which of Cloudflare's operations a CLI's request may be, and what is asked in its place.
 *
 * The CLIs run beside the applications they deploy: `opennextjs-cloudflare deploy` imports the
 * application's own configuration into itself, and so do `vinext-cloudflare deploy` and wrangler. A
 * token any of them held would be the applications' too, and it can write every Worker on the
 * account. So none of them holds it. Each is told an API that is on this machine — the relay — which
 * holds the token and asks Cloudflare for the operations below, on the names this job gave out, and
 * for nothing else.
 *
 * A request is taken apart and a new one is put together from the parts that were recognized: the
 * path is never passed on as it came. A list is answered from what the job itself made, which is all
 * a deployment has any business seeing of the account.
 */

/** A request to the API, with its account taken off and its path in decoded parts. */
export interface Request {
  readonly method: string;
  readonly parts: readonly string[];
  readonly query: URLSearchParams;
}

/** How a request's body is to be read before it is sent. */
export type BodyRule =
  /** There is none to send. */
  | { readonly as: 'none' }
  /** Bytes of the application's own: an object, or files of an upload session. */
  | { readonly as: 'bytes' }
  /** A Worker's code and configuration (`upload.ts`). */
  | { readonly as: 'upload'; readonly preview: boolean }
  /** JSON, rewritten as this says; what it throws refuses the request. */
  | { readonly as: 'json'; readonly rewrite: (body: unknown) => unknown };

export type Verdict =
  | { readonly kind: 'refuse'; readonly why: string }
  /** Answered here, with this for the envelope's `result`. */
  | {
      readonly kind: 'answer';
      readonly result: unknown;
      readonly info?: Readonly<Record<string, unknown>>;
    }
  | {
      readonly kind: 'send';
      /** Below the account. */
      readonly path: string;
      readonly query: URLSearchParams;
      readonly body: BodyRule;
      readonly app: string | undefined;
      /** Authorized by what the CLI sent, an upload session's token, and not by the account's. */
      readonly session?: boolean;
      /** Headers of the CLI's that go with it, beside the body's type. */
      readonly headers: readonly string[];
      /** What to do before it is sent, and with the `result` of its answer. */
      readonly before?: () => void;
      readonly after?: (result: unknown) => void;
    };

/** The Worker OpenNext fills its cache through, run as a remote preview: never uploaded as one. */
const PREVIEW_WORKER = 'open-next-cache-populate';
/** An id Cloudflare gave: a version's, or a namespace's. */
const ID = /^[\w-]{1,64}$/u;
/** The queries the CLIs send, each passed on where its value is a word or a number. */
const QUERIES: ReadonlySet<string> = new Set([
  'base64',
  'bindings_inherit',
  'deployable',
  'direction',
  'excludeScript',
  'force',
  'order',
  'page',
  'per_page',
]);
const QUERY_VALUE = /^[\w-]{0,40}$/u;

/** Refused, and why: said to the CLI, and counted against the run. */
export class PolicyRefusalError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PolicyRefusalError';
  }
}

function refuse(why: string): never {
  throw new PolicyRefusalError(why);
}

function objectOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : refuse('the body is not an object');
}

function pathOf(...parts: readonly string[]): string {
  // `encodeURIComponent` leaves a dot as it is, and a URL reads `..` as a step up.
  if (parts.some((part) => part === '' || part === '.' || part === '..')) {
    refuse('a path with an empty or a dot segment');
  }
  return parts.map((part) => `/${encodeURIComponent(part)}`).join('');
}

function queryOf(query: URLSearchParams): URLSearchParams {
  const kept = new URLSearchParams();
  for (const [name, value] of query) {
    if (!QUERIES.has(name) || !QUERY_VALUE.test(value)) {
      refuse(`the query ${name}`);
    }
    kept.append(name, value);
  }
  return kept;
}

/** Where a Worker answers: on `workers.dev` or not, and nothing else a body may carry. */
function reachOf(value: unknown): unknown {
  const reach = objectOf(value);
  return {
    enabled: reach['enabled'] === true,
    previews_enabled: reach['previews_enabled'] === true,
  };
}

export class Policy {
  readonly #ledger: Ledger;
  /** What the CLIs know the account by. */
  readonly #account: string;
  /** The account's name on `workers.dev`, read once for the whole job. */
  readonly #subdomain: string;

  constructor(ledger: Ledger, account: string, subdomain: string) {
    this.#ledger = ledger;
    this.#account = account;
    this.#subdomain = subdomain;
  }

  #judged(request: Request): Verdict {
    const [area = '', what = '', ...rest] = request.parts;
    switch (`${area}/${what}`) {
      case 'r2/buckets': {
        return this.#r2(request, rest);
      }
      case 'storage/kv': {
        return rest[0] === 'namespaces'
          ? this.#kv(request, rest.slice(1))
          : refuse('something of KV beside its namespaces');
      }
      case 'workers/assets': {
        return this.#assets(request, rest);
      }
      case 'workers/domains': {
        // An application of this suite has a route, and no custom domain.
        return request.method === 'GET' ? listed([]) : refuse('custom domains are not made');
      }
      case 'workers/scripts': {
        return this.#scripts(request, rest);
      }
      case 'workers/services': {
        return this.#readWorker(request, rest);
      }
      case 'workers/subdomain': {
        return request.method === 'GET' && rest.length === 0
          ? { kind: 'answer', result: { subdomain: this.#subdomain } }
          : refuse('the subdomain is only read');
      }
      case 'workers/workers': {
        return this.#workers(request, rest);
      }
      default: {
        return refuse('an operation this suite has no use for');
      }
    }
  }

  /** Files of an upload session: many in a form, or one by its hash, as the session's token says. */
  #assets(request: Request, rest: readonly string[]): Verdict {
    const [what, hash, ...more] = rest;
    const named = hash === undefined || ID.test(hash);
    return named && what === 'upload' && more.length === 0 && request.method === 'POST'
      ? { ...this.#send(request, undefined, { as: 'bytes' }), session: true }
      : refuse('assets are only uploaded');
  }

  #send(
    request: Request,
    app: Made | undefined,
    body: BodyRule,
  ): Extract<Verdict, { kind: 'send' }> {
    return {
      kind: 'send',
      path: pathOf(...request.parts),
      query: queryOf(request.query),
      body,
      app: app?.name,
      headers: [],
    };
  }

  /** The application something is made or read for, by its name. */
  #owned(kind: Kind, name = ''): Made {
    const made = this.owner(kind, name) ?? refuse(`a ${kind} this job did not name`);
    if (made.ending) {
      throw new EndedError();
    }
    return made;
  }

  /** One Worker of the application's, read. */
  #readWorker(request: Request, rest: readonly string[]): Verdict {
    const made = this.#owned('script', rest[0]);
    return rest.length === 1 && request.method === 'GET'
      ? this.#send(request, made, { as: 'none' })
      : refuse('this is only read');
  }

  #scripts(request: Request, rest: readonly string[]): Verdict {
    const { method } = request;
    const [name, what, ...more] = rest;
    if (name === undefined) {
      return method === 'GET'
        ? listed(
            this.#ledger
              .all()
              .flatMap((made) => [...made.scripts].map((script) => ({ id: script }))),
          )
        : refuse('Workers are only listed');
    }
    if (name === PREVIEW_WORKER) {
      return this.#preview(request, [what, ...more].join('/'));
    }
    const made = this.#owned('script', name);
    const creates = {
      before: () => {
        made.scripts.add(name);
      },
    };
    const none: BodyRule = { as: 'none' };
    const upload: BodyRule = { as: 'upload', preview: false };
    switch ([method, what, ...more.map(() => ':id')].filter(Boolean).join(' ')) {
      case 'PUT': {
        return { ...this.#send(request, made, upload), ...creates };
      }
      case 'POST versions': {
        return { ...this.#send(request, made, upload), ...creates };
      }
      case 'DELETE': {
        return {
          ...this.#send(request, made, none),
          after: () => {
            made.scripts.delete(name);
          },
        };
      }
      case 'GET deployments':
      case 'GET schedules':
      case 'GET settings':
      case 'GET subdomain':
      case 'GET versions': {
        return this.#send(request, made, none);
      }
      case 'GET versions :id': {
        return ID.test(more[0] ?? '')
          ? this.#send(request, made, none)
          : refuse('not a version id');
      }
      case 'POST subdomain': {
        return this.#send(request, made, { as: 'json', rewrite: reachOf });
      }
      case 'POST assets-upload-session':
      case 'POST deployments': {
        return this.#send(request, made, { as: 'json', rewrite: objectOf });
      }
      case 'PUT schedules': {
        return this.#send(request, made, {
          as: 'json',
          rewrite: (crons) => {
            return Array.isArray(crons) && crons.length === 0
              ? []
              : refuse('a test application runs on no schedule');
          },
        });
      }
      case 'PUT secrets': {
        return this.#send(request, made, {
          as: 'json',
          rewrite: (body) => {
            const secret = objectOf(body);
            return secret['type'] === 'secret_text'
              ? { name: secret['name'], text: secret['text'], type: 'secret_text' }
              : refuse('a secret is a text');
          },
        });
      }
      default: {
        return refuse('an operation on a Worker this suite has no use for');
      }
    }
  }

  /**
   * OpenNext's cache is filled through a Worker run as a remote preview, by a name that is the same
   * in every project. A preview is no Worker of the account's: its code runs for whoever holds the
   * token it is answered with, and for a while.
   */
  #preview(request: Request, what: string): Verdict {
    if (what === 'subdomain/edge-preview' && request.method === 'GET') {
      return this.#send(request, undefined, { as: 'none' });
    }
    return what === 'edge-preview' && request.method === 'POST'
      ? {
          ...this.#send(request, undefined, { as: 'upload', preview: true }),
          headers: ['cf-preview-upload-config-token'],
        }
      : refuse('a preview is only started');
  }

  #workers(request: Request, rest: readonly string[]): Verdict {
    if (request.method !== 'POST' || rest.length > 0) {
      return this.#readWorker(request, rest);
    }
    // The name is in the body: whose it is, and that it was asked for, is settled as that is read.
    return this.#send(request, undefined, {
      as: 'json',
      rewrite: (body) => {
        const { name, subdomain } = objectOf(body);
        if (typeof name !== 'string') {
          return refuse('a Worker without a name');
        }
        this.#owned('script', name).scripts.add(name);
        return { name, subdomain: reachOf(subdomain ?? {}) };
      },
    });
  }

  #kv(request: Request, rest: readonly string[]): Verdict {
    const { method } = request;
    const [id] = rest;
    if (id === undefined) {
      if (method === 'GET') {
        return listed(
          this.#ledger
            .all()
            .flatMap((made) => [...made.kv].map(([key, title]) => ({ id: key, title }))),
        );
      }
      let title = '';
      let app: Made | undefined;
      return method === 'POST'
        ? {
            ...this.#send(request, undefined, {
              as: 'json',
              rewrite: (body) => {
                title = String(objectOf(body)['title']);
                app = this.#owned('kv', title);
                return { title };
              },
            }),
            before: () => {
              app?.asked.kv.add(title);
            },
            after: (result) => {
              const made = objectOf(result)['id'];
              if (typeof made === 'string' && ID.test(made)) {
                app?.kv.set(made, title);
                app?.asked.kv.delete(title);
              }
            },
          }
        : refuse('namespaces are only listed and made');
    }
    const made = this.ownerOfKv(id);
    return method === 'DELETE' && made !== undefined && rest.length === 1
      ? {
          ...this.#send(request, made, { as: 'none' }),
          after: () => {
            made.kv.delete(id);
          },
        }
      : refuse('a namespace this job did not make, or something in one');
  }

  #r2(request: Request, rest: readonly string[]): Verdict {
    const { method } = request;
    const [name, what, ...key] = rest;
    if (name === undefined) {
      if (method === 'GET') {
        return {
          kind: 'answer',
          result: {
            buckets: this.#ledger
              .all()
              .flatMap((made) => [...made.buckets].map((bucket) => ({ name: bucket }))),
          },
        };
      }
      return method === 'POST'
        ? this.#send(request, undefined, {
            as: 'json',
            rewrite: (body) => {
              const bucket = String(objectOf(body)['name']);
              this.#owned('bucket', bucket).buckets.add(bucket);
              return { name: bucket };
            },
          })
        : refuse('buckets are only listed and made');
    }
    const made = this.#owned('bucket', name);
    if (what === undefined) {
      const send = this.#send(request, made, { as: 'none' });
      if (method === 'DELETE') {
        return {
          ...send,
          after: () => {
            made.buckets.delete(name);
          },
        };
      }
      return method === 'GET' ? send : refuse('a bucket is only read and deleted');
    }
    if (what !== 'objects' || key.length === 0 || !['DELETE', 'GET', 'PUT'].includes(method)) {
      return refuse('something of a bucket beside its objects');
    }
    return this.#send(request, made, { as: method === 'PUT' ? 'bytes' : 'none' });
  }

  /** The application of this job something is named for; nothing where it is not one's own. */
  owner(kind: Kind, name: string): Made | undefined {
    return this.#ledger.of(appOf(kind, name)?.name);
  }

  /** The application of this job a KV namespace was made for. */
  ownerOfKv(id: string): Made | undefined {
    return this.#ledger.all().find((made) => made.kv.has(id));
  }

  /** What to do with a request to the account's part of the API. */
  judge(request: Request): Verdict {
    try {
      return this.#judged(request);
    } catch (error) {
      if (error instanceof PolicyRefusalError) {
        return { kind: 'refuse', why: error.message };
      }
      throw error;
    }
  }

  /** What to do with a request that names no account: who is asking, which is all that is told. */
  judgeUnscoped(request: Request): Verdict {
    const [first, ...rest] = request.parts;
    const account = { id: this.#account, name: 'deploy-tests' };
    if (request.method === 'GET' && rest.length === 0) {
      if (first === 'accounts') {
        return listed([account]);
      }
      if (first === 'memberships') {
        return listed([{ id: this.#account, account }]);
      }
    }
    return { kind: 'refuse', why: 'only the account is reached' };
  }
}

/** A list of one page, as the API answers one. */
function listed(result: readonly unknown[]): Verdict {
  return {
    kind: 'answer',
    result,
    info: {
      page: 1,
      per_page: Math.max(result.length, 1),
      count: result.length,
      total_count: result.length,
      total_pages: 1,
    },
  };
}
