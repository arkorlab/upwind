/* eslint-disable unicorn/no-keyword-prefix -- `className` and `class_name` are what Cloudflare names a Durable Object's class by. */
/**
 * Cloudflare's API as the lifecycle of a Durable Object owner depends on it, held in memory: what
 * `fake-cloudflare.ts` leaves out because no deploy needs it yet.
 *
 * A Worker has an id of its own, new each time one is made under a name, and tags. A Durable Object
 * namespace has an id too, made when a migration (or an `exports` entry) first provisions a class
 * and gone — with every object in it — when its Worker is deleted: a Worker made again under the
 * same name gets another namespace, with another id and nothing in it. That is the part a local
 * workerd cannot show, which keys an object's storage by the Worker's and the class's names.
 *
 * A caller reaches it through a connection of its own (`connect`), which is what stands for one
 * process: a fault can lose a write's answer, keep a write from being sent, or end the process at
 * either point, after which nothing of that connection reaches the account again. Every write the
 * account took is kept with the connection that made it, so a suite can say who changed what.
 *
 * What it answers follows Cloudflare's published API schema and the documentation of Durable
 * Object migrations; none of it was checked against an account.
 */

const BASE_PATH = '/client/v4';
const ACCOUNT = /^\/accounts\/[^/]+/u;
const PAGE = 100;

/** What happens to one write of a connection, counted from 0. */
export type FaultMode =
  /** Never reached the account; the process goes on. */
  | 'unsent'
  /** Taken by the account, its answer lost; the process goes on. */
  | 'lost'
  /** The process ended as it sent: not taken, and nothing after it is sent. */
  | 'crash-unsent'
  /** The process ended once it had sent: taken, and nothing after it is sent. */
  | 'crash-lost'
  /** Given up on by the process, which goes on, and taken by the account later (`deliverLate`). */
  | 'late';

export interface Fault {
  readonly write: number;
  readonly mode: FaultMode;
}

export interface Connection {
  readonly by: string;
  readonly fetch: typeof fetch;
  /** How many writes it has tried to send. */
  readonly writes: number;
}

interface UploadedBinding {
  readonly type: string;
  readonly name: string;
  readonly service?: string;
  readonly class_name?: string;
  readonly script_name?: string;
  readonly namespace_id?: string;
}

export interface StoredWorker {
  readonly id: string;
  readonly name: string;
  readonly madeBy: string;
  tags: readonly string[];
  migrationTag: string | undefined;
  /** Whether its classes are declared (`exports`) rather than migrated to. */
  declared: boolean;
  /** The `workers/tag` of its newest upload; nothing for a Worker with no code yet. */
  uploaded: string | undefined;
  bindings: readonly UploadedBinding[];
}

export interface StoredNamespace {
  readonly id: string;
  readonly script: string;
  readonly className: string;
  readonly sqlite: boolean;
  readonly madeBy: string;
  /** How often each object of the namespace was reached: what stands for its stored data. */
  readonly objects: Map<string, number>;
}

/** A write the account took. */
export interface Taken {
  readonly by: string;
  readonly method: string;
  readonly path: string;
}

/** A namespace that is gone, and whose connection deleted it. */
export interface Removed {
  readonly namespace: StoredNamespace;
  readonly by: string;
}

interface UploadMetadata {
  readonly bindings?: readonly UploadedBinding[];
  readonly annotations?: Readonly<Record<string, string>>;
  readonly tags?: readonly string[];
  readonly migrations?: {
    readonly new_tag: string;
    readonly old_tag?: string;
    readonly steps: readonly {
      readonly new_sqlite_classes?: readonly string[];
      readonly deleted_classes?: readonly string[];
    }[];
  };
  readonly exports?: Readonly<Record<string, { readonly type: string; readonly storage?: string }>>;
}

export interface Provider {
  readonly workers: Map<string, StoredWorker>;
  readonly namespaces: Map<string, StoredNamespace>;
  readonly buckets: Map<string, Map<string, Uint8Array>>;
  readonly taken: Taken[];
  readonly removed: Removed[];
  /** Every namespace ever provisioned, those since removed included. */
  readonly provisioned: StoredNamespace[];
  /** Waited on before each request is answered: what a suite orders two processes' requests by. */
  gate:
    | ((by: string, request: { readonly method: string; readonly write: boolean }) => Promise<void>)
    | undefined;
  /** Reads of a path that matches are answered 503, as an account that cannot be read. */
  unreadable: RegExp | undefined;
  connect(by: string, fault?: Fault): Connection;
  /** Every write a connection gave up on arrives now, in the order they were sent. */
  deliverLate(): Promise<readonly number[]>;
  namespaceOf(script: string, className: string): StoredNamespace | undefined;
  /**
   * A request through the site: the edge's service binding to a Function, and that Function's
   * binding to an object, reached once. How often the object has been reached, this time included.
   */
  serve(edge: string, binding: string, key: string): number;
  /** What somebody other than upwind does to the account: a person by hand, or another tool. */
  readonly outside: {
    makeWorker(
      name: string,
      input?: { readonly tags?: readonly string[]; readonly className?: string },
    ): StoredWorker;
    deleteWorker(name: string): void;
  };
}

function envelope(result: unknown, resultInfo?: unknown): Response {
  return Response.json({
    success: true,
    errors: [],
    messages: [],
    result,
    ...(resultInfo !== undefined && { result_info: resultInfo }),
  });
}

function refusal(status: number, code: number, message: string): Response {
  return Response.json(
    { success: false, errors: [{ code, message }], messages: [], result: null },
    { status },
  );
}

function notFound(what: string): Response {
  return refusal(404, 10_007, `${what} not found`);
}

function writes(method: string): boolean {
  return method !== 'GET' && method !== 'HEAD';
}

interface Route {
  readonly method: string;
  readonly path: RegExp;
  readonly answer: (input: {
    readonly by: string;
    readonly request: Request;
    readonly match: RegExpExecArray;
    readonly url: URL;
  }) => Promise<Response> | Response;
}

export function fakeProvider(): Provider {
  const workers = new Map<string, StoredWorker>();
  const namespaces = new Map<string, StoredNamespace>();
  const buckets = new Map<string, Map<string, Uint8Array>>();
  const taken: Taken[] = [];
  const removed: Removed[] = [];
  const provisioned: StoredNamespace[] = [];
  const held: (() => Promise<Response>)[] = [];
  const switches: Pick<Provider, 'gate' | 'unreadable'> = {
    gate: undefined,
    unreadable: undefined,
  };
  let ids = 0;
  const nextId = (prefix: string): string => {
    ids += 1;
    return `${prefix}-${String(ids)}`;
  };

  const namespaceOf = (script: string, className: string): StoredNamespace | undefined => {
    for (const namespace of namespaces.values()) {
      if (namespace.script === script && namespace.className === className) {
        return namespace;
      }
    }
    return undefined;
  };

  /** Every namespace a Worker's classes have. */
  function namespacesOf(script: string): StoredNamespace[] {
    const own: StoredNamespace[] = [];
    for (const namespace of namespaces.values()) {
      if (namespace.script === script) {
        own.push(namespace);
      }
    }
    return own;
  }

  function makeWorker(name: string, by: string, tags: readonly string[]): StoredWorker {
    const made: StoredWorker = {
      id: nextId('worker'),
      name,
      madeBy: by,
      tags: [...tags],
      migrationTag: undefined,
      declared: false,
      uploaded: undefined,
      bindings: [],
    };
    workers.set(name, made);
    return made;
  }

  function provision(script: string, className: string, by: string): StoredNamespace {
    const namespace: StoredNamespace = {
      id: nextId('namespace'),
      script,
      className,
      sqlite: true,
      madeBy: by,
      objects: new Map(),
    };
    namespaces.set(namespace.id, namespace);
    provisioned.push(namespace);
    return namespace;
  }

  function removeNamespace(namespace: StoredNamespace, by: string): void {
    namespaces.delete(namespace.id);
    removed.push({ namespace, by });
  }

  /** The namespace a binding reaches from the Worker that holds it; nothing where it reaches none. */
  function reached(holder: string, binding: UploadedBinding): StoredNamespace | undefined {
    if (binding.namespace_id !== undefined) {
      return namespaces.get(binding.namespace_id);
    }
    return namespaceOf(binding.script_name ?? holder, binding.class_name ?? '');
  }

  /** Why Cloudflare would refuse the upload; nothing where it would take it. */
  function uploadRefusal(name: string, metadata: UploadMetadata): Response | undefined {
    const worker = workers.get(name);
    const { migrations, exports: declared } = metadata;
    if (migrations !== undefined) {
      if (declared !== undefined || worker?.declared === true) {
        return refusal(400, 10_021, 'a Worker declares its classes or migrates to them, not both');
      }
      if ((migrations.old_tag ?? '') !== (worker?.migrationTag ?? '')) {
        return refusal(412, 10_079, 'the migration tag precondition failed');
      }
      const again = migrations.steps
        .flatMap((step) => step.new_sqlite_classes ?? [])
        .find((className) => namespaceOf(name, className) !== undefined);
      if (again !== undefined) {
        return refusal(400, 10_074, `the class ${again} already has a namespace`);
      }
    }
    if (declared !== undefined || worker?.declared === true) {
      const undeclared = namespacesOf(name).find(
        (namespace) => declared?.[namespace.className] === undefined,
      );
      if (undeclared !== undefined) {
        return refusal(
          400,
          10_021,
          `provisioned_class_missing_from_config: ${undeclared.className}`,
        );
      }
    }
    const broken = (metadata.bindings ?? []).find((binding) => {
      const other = binding.script_name !== undefined && binding.script_name !== name;
      const named = other || binding.namespace_id !== undefined;
      return (
        binding.type === 'durable_object_namespace' && named && reached(name, binding) === undefined
      );
    });
    return broken === undefined
      ? undefined
      : refusal(400, 10_061, `the binding ${broken.name} names no class that has a namespace`);
  }

  function upload(name: string, by: string, metadata: UploadMetadata): Response {
    const refused = uploadRefusal(name, metadata);
    if (refused !== undefined) {
      return refused;
    }
    const worker = workers.get(name) ?? makeWorker(name, by, []);
    const steps = metadata.migrations?.steps ?? [];
    const declared = Object.entries(metadata.exports ?? {});
    const created = [
      ...steps.flatMap((step) => step.new_sqlite_classes ?? []),
      ...declared
        .filter(
          ([className, entry]) =>
            entry.type === 'durable-object' && namespaceOf(name, className) === undefined,
        )
        .map(([className]) => className),
    ];
    for (const className of created) {
      provision(name, className, by);
    }
    const deleted = steps.flatMap((step) => step.deleted_classes ?? []);
    for (const className of deleted) {
      const gone = namespaceOf(name, className);
      if (gone !== undefined) {
        removeNamespace(gone, by);
      }
    }
    if (metadata.migrations !== undefined) {
      worker.migrationTag = metadata.migrations.new_tag;
    }
    if (declared.length > 0) {
      worker.declared = true;
    }
    if (metadata.tags !== undefined) {
      worker.tags = [...metadata.tags];
    }
    worker.uploaded = metadata.annotations?.['workers/tag'];
    worker.bindings = metadata.bindings ?? [];
    return envelope({ id: name, tag: worker.id, exports_reconciliation: { created } });
  }

  /** The Workers that reach this one: by a service binding, or by a class it implements. */
  function referencing(name: string): readonly string[] {
    return [...workers.values()]
      .filter((other) => {
        return (
          other.name !== name &&
          other.bindings.some(
            (binding) => binding.service === name || reached(other.name, binding)?.script === name,
          )
        );
      })
      .map((other) => other.name);
  }

  function deleteWorker(name: string, by: string): void {
    workers.delete(name);
    for (const namespace of namespacesOf(name)) {
      removeNamespace(namespace, by);
    }
  }

  const workerRoutes: readonly Route[] = [
    {
      method: 'GET',
      path: /^\/workers\/scripts$/u,
      answer: () => envelope([...workers.values()].map((worker) => ({ id: worker.name }))),
    },
    {
      method: 'POST',
      path: /^\/workers\/workers$/u,
      answer: async ({ by, request }) => {
        const body = (await request.json()) as { name: string; tags?: readonly string[] };
        if (workers.has(body.name)) {
          return refusal(409, 10_040, 'a Worker of that name exists');
        }
        const made = makeWorker(body.name, by, body.tags ?? []);
        return envelope({ id: made.id, name: made.name, tags: made.tags });
      },
    },
    {
      method: 'GET',
      path: /^\/workers\/workers\/([^/]+)$/u,
      answer: ({ match }) => {
        const worker = workers.get(match[1] ?? '');
        return worker === undefined
          ? notFound('worker')
          : envelope({ id: worker.id, name: worker.name, tags: worker.tags });
      },
    },
    {
      method: 'PUT',
      path: /^\/workers\/scripts\/([^/]+)$/u,
      answer: async ({ by, request, match }) => {
        const form = await request.formData();
        const metadata = JSON.parse(await (form.get('metadata') as Blob).text()) as UploadMetadata;
        return upload(match[1] ?? '', by, metadata);
      },
    },
    {
      method: 'DELETE',
      path: /^\/workers\/scripts\/([^/]+)$/u,
      answer: ({ by, match, url }) => {
        const name = match[1] ?? '';
        if (!workers.has(name)) {
          return notFound('script');
        }
        const others = referencing(name);
        if (others.length > 0 && url.searchParams.get('force') !== 'true') {
          return refusal(409, 10_064, `${name} is still referenced by ${others.join(', ')}`);
        }
        deleteWorker(name, by);
        return envelope(null);
      },
    },
    {
      method: 'GET',
      path: /^\/workers\/services\/([^/]+)$/u,
      answer: ({ match }) => {
        const worker = workers.get(match[1] ?? '');
        return worker === undefined
          ? notFound('service')
          : envelope({
              default_environment: {
                script: { migration_tag: worker.migrationTag ?? '', tag: worker.uploaded ?? '' },
              },
            });
      },
    },
    {
      method: 'GET',
      path: /^\/workers\/durable_objects\/namespaces$/u,
      answer: ({ url }) => {
        const page = Number(url.searchParams.get('page') ?? '1');
        const perPage = Number(url.searchParams.get('per_page') ?? String(PAGE));
        const all = [...namespaces.values()].map((namespace) => {
          return {
            id: namespace.id,
            name: `${namespace.script}_${namespace.className}`,
            script: namespace.script,
            class: namespace.className,
            use_sqlite: namespace.sqlite,
          };
        });
        return envelope(all.slice((page - 1) * perPage, page * perPage), {
          page,
          per_page: perPage,
          total_pages: Math.max(1, Math.ceil(all.length / perPage)),
        });
      },
    },
  ];

  const bucketRoutes: readonly Route[] = [
    {
      method: 'POST',
      path: /^\/r2\/buckets$/u,
      answer: async ({ request }) => {
        const body = (await request.json()) as { name: string };
        if (buckets.has(body.name)) {
          return refusal(409, 10_004, 'the bucket exists');
        }
        buckets.set(body.name, new Map());
        return envelope({ name: body.name });
      },
    },
    {
      method: 'GET',
      path: /^\/r2\/buckets\/([^/]+)$/u,
      answer: ({ match }) => {
        const name = match[1] ?? '';
        return buckets.has(name) ? envelope({ name }) : notFound('bucket');
      },
    },
    {
      method: 'DELETE',
      path: /^\/r2\/buckets\/([^/]+)$/u,
      answer: ({ match }) => {
        const bucket = buckets.get(match[1] ?? '');
        if (bucket === undefined) {
          return notFound('bucket');
        }
        if (bucket.size > 0) {
          return refusal(409, 10_008, 'the bucket is not empty');
        }
        buckets.delete(match[1] ?? '');
        return envelope(null);
      },
    },
    {
      method: 'GET',
      path: /^\/r2\/buckets\/([^/]+)\/objects\/(.+)$/u,
      answer: ({ match }) => {
        const bytes = buckets.get(match[1] ?? '')?.get(match[2] ?? '');
        return bytes === undefined
          ? new Response('', { status: 404 })
          : new Response(bytes as Uint8Array<ArrayBuffer>);
      },
    },
    {
      method: 'PUT',
      path: /^\/r2\/buckets\/([^/]+)\/objects\/(.+)$/u,
      answer: async ({ request, match }) => {
        const bucket = buckets.get(match[1] ?? '');
        if (bucket === undefined) {
          return notFound('bucket');
        }
        bucket.set(match[2] ?? '', new Uint8Array(await request.arrayBuffer()));
        return envelope({ key: match[2] });
      },
    },
    {
      method: 'DELETE',
      path: /^\/r2\/buckets\/([^/]+)\/objects\/(.+)$/u,
      answer: ({ match }) => {
        const bucket = buckets.get(match[1] ?? '');
        if (bucket === undefined) {
          return notFound('bucket');
        }
        bucket.delete(match[2] ?? '');
        return envelope(null);
      },
    },
  ];

  const routes = [...workerRoutes, ...bucketRoutes];

  async function answer(by: string, request: Request, url: URL): Promise<Response> {
    const path = decodeURI(url.pathname.slice(BASE_PATH.length));
    const rest = path.replace(ACCOUNT, '');
    if (!writes(request.method) && switches.unreadable?.test(rest) === true) {
      return refusal(503, 10_000, 'the account could not be read');
    }
    for (const route of routes) {
      const match = route.method === request.method ? route.path.exec(rest) : null;
      if (match !== null) {
        const response = await route.answer({ by, request, match, url });
        if (response.ok && writes(request.method)) {
          taken.push({ by, method: request.method, path: rest });
        }
        return response;
      }
    }
    return refusal(404, 7003, `no route for ${request.method} ${path}`);
  }

  const provider: Provider = {
    workers,
    namespaces,
    buckets,
    taken,
    removed,
    provisioned,
    get gate() {
      return switches.gate;
    },
    set gate(value) {
      switches.gate = value;
    },
    get unreadable() {
      return switches.unreadable;
    },
    set unreadable(value) {
      switches.unreadable = value;
    },
    namespaceOf,
    connect(by, fault) {
      const state = { writes: 0, gone: false };
      const send: typeof fetch = async (input, init) => {
        if (state.gone) {
          throw new TypeError(`${by} has ended`);
        }
        const request = new Request(input, init);
        const write = writes(request.method);
        await switches.gate?.(by, { method: request.method, write });
        const mode = write && fault?.write === state.writes ? fault.mode : undefined;
        if (write) {
          state.writes += 1;
        }
        if (mode === 'late') {
          const copy = request.clone();
          held.push(() => answer(by, copy, new URL(copy.url)));
          throw new TypeError(`${by}: ${request.method} was given up on`);
        }
        if (mode === 'unsent' || mode === 'crash-unsent') {
          state.gone = mode === 'crash-unsent';
          throw new TypeError(`${by}: ${request.method} was not sent`);
        }
        const response = await answer(by, request, new URL(request.url));
        if (mode === 'lost' || mode === 'crash-lost') {
          state.gone = mode === 'crash-lost';
          throw new TypeError(`${by}: the answer to ${request.method} was lost`);
        }
        return response;
      };
      return {
        by,
        fetch: send,
        get writes() {
          return state.writes;
        },
      };
    },
    async deliverLate() {
      const statuses: number[] = [];
      for (const deliver of held.splice(0)) {
        statuses.push((await deliver()).status);
      }
      return statuses;
    },
    serve(edge, binding, key) {
      const app = workers.get(edge)?.bindings.find((candidate) => candidate.type === 'service');
      const holder = workers.get(app?.service ?? '');
      const bound = holder?.bindings.find((candidate) => candidate.name === binding);
      const namespace =
        holder === undefined || bound === undefined ? undefined : reached(holder.name, bound);
      if (namespace === undefined) {
        throw new Error(`${edge} reaches no namespace through ${binding}`);
      }
      const count = (namespace.objects.get(key) ?? 0) + 1;
      namespace.objects.set(key, count);
      return count;
    },
    outside: {
      makeWorker(name, input = {}) {
        const made = makeWorker(name, 'outside', input.tags ?? []);
        if (input.className !== undefined) {
          provision(name, input.className, 'outside');
          made.migrationTag = 'v1';
        }
        return made;
      },
      deleteWorker(name) {
        deleteWorker(name, 'outside');
      },
    },
  };
  return provider;
}
