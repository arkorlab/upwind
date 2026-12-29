import { writeFileSync } from 'node:fs';
import path from 'node:path';

import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import { compareCodeUnits } from '@stayingupwind/core/util';
import { createWorldOver } from '@stayingupwind/workflow/client';
import {
  DISPATCH_DEPLOYMENT_HEADER,
  DISPATCH_MISSING_HEADER,
  WORKFLOW_HOOK_TOKEN_BINDING,
  WORKFLOW_PROJECT_BINDING,
  WORKFLOW_RUN_BINDING,
  type WorkflowNamespaces,
} from '@stayingupwind/workflow/protocol';

import type { DeployOptions } from '../../src/deploy/args.ts';
import type { CloudflareCredentials } from '../../src/deploy/credentials.ts';
import {
  AGENT_KEY_MIN_LENGTH,
  OWNER_KEY,
  READINESS_PATH,
} from '../../src/deploy/workers/protocol.ts';
import { ownVersion } from '../../src/manifest.ts';
import {
  bundleOf,
  deployableFunction,
  moduleOf,
  projectDir,
  workflowsOf,
  writeBundle,
} from './bundle.ts';
import {
  bindingText,
  type FakeCloudflare,
  fakeCloudflare,
  type FakeScript,
  type FakeVersion,
  selectedVersion,
  textBindings,
} from './fake-cloudflare.ts';
import { projectWith } from './project.ts';
import {
  AGENT_BINDINGS_HEADER,
  AGENT_KEY,
  type Dispatch,
  type RunningStack,
  runStack,
} from './workers/stack.ts';

/**
 * An account a deploy runs against from end to end: Cloudflare's API in memory (`fakeCloudflare`),
 * and behind the `workers.dev` names it routes, the Workers a deploy uploads as they run.
 *
 * The agent is the bundled agent under Miniflare, over the stores and the cache authority of a
 * running stack (`runStack`), reached only with the key the account last gave it — the one an
 * upload carried, or one set alone — and asked with the text bindings of the version that upload
 * made, as Cloudflare's own copy of the agent would be. The edge is
 * answered here, from the version Cloudflare would route a request to: its readiness from the
 * pointer that version was uploaded with, and whether the manifest that pointer names is in the
 * stack's stores; the site's pages as the test says (`site`), a 200 where it says nothing. The
 * project's bucket keeps its objects in the stack's, so the API and the agent see the same ones.
 *
 * The World of the project's workflows runs as well, reached by the agent only where the agent was
 * uploaded bound to it, and by a test as a deployment's Functions reach it (`world`). What it
 * delivers goes where the dispatcher last uploaded would send it: to a workflow Function bound there
 * under its deployment's id, and on the account still.
 */

const BEARER = 'Bearer ';
const OVERRIDE_HEADER = 'cloudflare-workers-version-overrides';
/** Headers the forwarded request sets itself, or carries a key it must not. */
const NOT_FORWARDED = new Set(['authorization', 'content-length', 'host']);

export interface LiveAccount {
  readonly fake: FakeCloudflare;
  readonly stack: RunningStack;
  readonly credentials: CloudflareCredentials;
  /** Every key the agent was asked with and took. */
  readonly keys: Set<string>;
  /** The version override each request to the edge named, by its path; `-` for none. */
  readonly overrides: string[];
  /** The World of the project's workflows, as a deployment's Functions reach it. */
  readonly world: ReturnType<typeof createWorldOver>;
  /** Its namespaces, for what only a deploy asks of it. */
  readonly namespaces: WorkflowNamespaces;
  /** The workflow Functions deliveries were made to, by their Workers' names, in order. */
  readonly delivered: string[];
  /** What the site answers besides the edge's readiness; a 200 wherever it answers nothing. */
  site?:
    | ((request: Request, version: FakeVersion) => Promise<Response> | Response | undefined)
    | undefined;
  /** What a run reaches the account with, and a clock that moves only as the run waits. */
  readonly io: {
    readonly fetch: typeof fetch;
    readonly sleep: (ms: number) => Promise<void>;
    readonly now: () => number;
  };
  dispose(): Promise<void>;
}

interface UploadedBinding {
  readonly type: string;
  readonly name: string;
  readonly service?: string;
}

/** What a version of a Worker was uploaded bound to. */
export function boundIn(version: FakeVersion | undefined): readonly UploadedBinding[] {
  return (version?.metadata['bindings'] ?? []) as readonly UploadedBinding[];
}

/** Which of the stack's agents is bound to what this version of the account's was uploaded with. */
function agentRunning(version: FakeVersion): string {
  return boundIn(version).some((binding) => binding.name === WORKFLOW_PROJECT_BINDING)
    ? 'agent-with-workflows'
    : 'agent';
}

const HTTP_GONE = 410;

/** The project's dispatcher, as the account holds it now. */
function dispatcherOf(fake: FakeCloudflare, project: string, delivered: string[]): Dispatch {
  return (headers) => {
    const deploymentId = headers.get(DISPATCH_DEPLOYMENT_HEADER);
    const dispatcher = fake.scripts.get(`${project}-workflow-dispatch`)?.versions[0];
    const workflow = boundIn(dispatcher).find(
      (binding) => binding.type === 'service' && binding.name === deploymentId,
    )?.service;
    if (workflow === undefined) {
      return new Response(null, { status: HTTP_GONE, headers: { [DISPATCH_MISSING_HEADER]: '1' } });
    }
    if (!fake.scripts.has(workflow)) {
      return new Response(`the dispatcher is bound to ${workflow}, which is not there`, {
        status: 500,
      });
    }
    delivered.push(workflow);
    return new Response(null, { status: 204 });
  };
}

/** The World's objects of a running stack, as a Function is bound to them. */
async function worldIn(stack: RunningStack): Promise<WorkflowNamespaces> {
  const [run, hookToken, project] = await Promise.all(
    [WORKFLOW_RUN_BINDING, WORKFLOW_HOOK_TOKEN_BINDING, WORKFLOW_PROJECT_BINDING].map((binding) =>
      stack.mf.getDurableObjectNamespace(binding, 'workflow'),
    ),
  );
  return { run, hookToken, project } as unknown as WorkflowNamespaces;
}

/** The agent: the stack's, asked with the stack's own key once the account's has been checked. */
async function forwardToAgent(
  account: LiveAccount,
  request: Request,
  version: FakeVersion,
  held: string | undefined,
): Promise<Response> {
  if (held === undefined || held.length < AGENT_KEY_MIN_LENGTH) {
    return new Response('the agent holds no key', { status: 503 });
  }
  const header = request.headers.get('authorization') ?? '';
  const given = header.startsWith(BEARER) ? header.slice(BEARER.length) : '';
  if (given !== held) {
    return new Response(null, { status: 401 });
  }
  account.keys.add(given);
  const target = await account.stack.url(agentRunning(version));
  const url = new URL(request.url);
  const headers = new Headers({
    authorization: `${BEARER}${AGENT_KEY}`,
    [AGENT_BINDINGS_HEADER]: JSON.stringify(textBindings(version)),
  });
  for (const [name, value] of request.headers) {
    if (!NOT_FORWARDED.has(name)) {
      headers.set(name, value);
    }
  }
  const body =
    request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();
  return fetch(new URL(`${url.pathname}${url.search}`, target), {
    method: request.method,
    headers,
    ...(body !== undefined && { body }),
  });
}

/** The pointer a version of the edge was uploaded with, read loosely. */
export function pointerOf(version: FakeVersion): { manifestId?: string; deploymentId?: string } {
  const text = bindingText(version, 'POINTER');
  const pointer: unknown = text === undefined ? undefined : JSON.parse(text);
  if (typeof pointer !== 'object' || pointer === null) {
    return {};
  }
  const manifestId: unknown = Reflect.get(pointer, 'manifestId');
  const app: unknown = Reflect.get(pointer, 'app');
  const deploymentId: unknown =
    typeof app === 'object' && app !== null ? Reflect.get(app, 'deploymentId') : undefined;
  return {
    ...(typeof manifestId === 'string' && { manifestId }),
    ...(typeof deploymentId === 'string' && { deploymentId }),
  };
}

/** An account, empty, and the stack behind it; one per test, since a bucket has one owner mark. */
export async function liveAccount(project: string): Promise<LiveAccount> {
  const fake = fakeCloudflare();
  const delivered: string[] = [];
  const stack = await runStack({ dispatch: dispatcherOf(fake, project, delivered) });
  const namespaces = await worldIn(stack);
  const edgeState = await stack.mf.getKVNamespace('EDGE_STATE', 'agent');
  const artifacts = await stack.mf.getR2Bucket('ARTIFACTS', 'agent');
  const clock = { now: 0 };
  const account: LiveAccount = {
    fake,
    stack,
    credentials: { apiToken: 'token', accountId: undefined },
    keys: new Set(),
    overrides: [],
    world: createWorldOver(() => namespaces),
    namespaces,
    delivered,
    io: {
      fetch: fake.fetch,
      sleep: (ms) => {
        clock.now += ms;
        return Promise.resolve();
      },
      now: () => clock.now,
    },
    dispose: () => stack.dispose(),
  };
  fake.linkBucket(`${project}-artifacts`, {
    get: async (key) => {
      const object = await artifacts.get(key);
      if (object === null) {
        return;
      }
      return {
        bytes: new Uint8Array(await object.arrayBuffer()),
        contentType: object.httpMetadata?.contentType ?? 'application/octet-stream',
      };
    },
    put: async (key, bytes, contentType) => {
      await artifacts.put(key, bytes, { httpMetadata: { contentType } });
    },
    delete: async (key) => {
      await artifacts.delete(key);
    },
    isEmpty: async () => (await artifacts.list({ limit: 1 })).objects.length === 0,
  });
  fake.workersDev.set(`${project}-agent`, (request, version, script) =>
    forwardToAgent(account, request, version, script.secrets.get('AGENT_KEY')),
  );
  fake.workersDev.set(`${project}-edge`, async (request, version) => {
    const url = new URL(request.url);
    account.overrides.push(`${url.pathname} ${request.headers.get(OVERRIDE_HEADER) ?? '-'}`);
    if (url.pathname !== READINESS_PATH) {
      return account.site?.(request, version) ?? new Response('a page');
    }
    const { manifestId, deploymentId } = pointerOf(version);
    const kv = manifestId !== undefined && (await edgeState.get(`manifest:${manifestId}`)) !== null;
    const r2 =
      manifestId !== undefined && (await artifacts.head(`manifests/${manifestId}.json`)) !== null;
    return Response.json({ deploymentId, manifestId, versionId: version.id, manifest: { kv, r2 } });
  });
  return account;
}

/**
 * A Worker a person made, live on the account in place of any other of its name: with code, a
 * secret and a message of theirs, and nothing a deploy leaves on a version.
 */
export function ownWorker(account: LiveAccount, name: string): FakeScript {
  const script: FakeScript = {
    name,
    versions: [
      {
        id: `their-version-of-${name}`,
        number: 1,
        metadata: {},
        modules: ['worker.js'],
        annotations: { 'workers/message': 'my own' },
      },
    ],
    deployments: [
      {
        id: `their-deployment-of-${name}`,
        versions: [{ version_id: `their-version-of-${name}`, percentage: 100 }],
      },
    ],
    subdomain: { enabled: true, previews_enabled: false },
    migrationTag: undefined,
    secrets: new Map([['THEIR_KEY', 'theirs']]),
  };
  account.fake.scripts.set(name, script);
  return script;
}

/** A project with the adapter a deploy reads its settings with; its package has its name. */
export async function deployableProject(
  project: string,
  deploy?: unknown,
  packageName: string = project,
): Promise<string> {
  const dir = projectDir();
  projectWith({
    dir,
    adapterVersion: await ownVersion(),
    packageName,
    config: { file: undefined, crons: [], ...(deploy !== undefined && { deploy }) },
  });
  return dir;
}

/** A build of a new deployment in the project, as `upwind deploy --build-only` leaves one. */
export function buildIn(
  dir: string,
  {
    workflows = false,
    ...extra
  }: Pick<Partial<DeploymentBundle>, 'crons'> & { readonly workflows?: boolean } = {},
): DeploymentBundle {
  const app = deployableFunction(dir);
  const { function: workflowFunction, workflow } = workflowsOf(dir);
  const bundle = bundleOf(app, {
    ...extra,
    ...(workflows && { workflow, functions: { app, workflow: workflowFunction } }),
  });
  const robots = moduleOf(dir, 'robots.txt', 'text', `User-agent: *\n# ${bundle.deploymentId}\n`);
  const built = {
    ...bundle,
    staticFiles: [
      {
        pathname: '/robots.txt',
        blob: { ...robots.blob, contentType: 'text/plain; charset=utf-8' },
        immutable: false,
      },
    ],
  };
  writeBundle(dir, built);
  const note = { v: 1, deploymentId: built.deploymentId, upwind: '0.4.0', builtAt: 'now' };
  writeFileSync(path.join(dir, '.arkor/upwind-deploy.json'), JSON.stringify(note));
  return built;
}

/**
 * A build whose page loads a script of its own name, as each build's chunks are its own; and, where
 * asked, a file of its `public/` beside it.
 */
export function buildWith(
  dir: string,
  chunk: string,
  publicFile?: string,
  extra: Pick<Partial<DeploymentBundle>, 'crons'> = {},
): DeploymentBundle {
  const bundle = bundleOf(deployableFunction(dir), extra);
  const script = moduleOf(dir, `${chunk}.js`, 'text', `console.log(${JSON.stringify(chunk)});\n`);
  const shipped = publicFile === undefined ? undefined : moduleOf(dir, publicFile, 'text', chunk);
  const built = {
    ...bundle,
    staticFiles: [
      {
        pathname: `/_next/static/chunks/${chunk}.js`,
        blob: { ...script.blob, contentType: 'text/javascript; charset=utf-8' },
        immutable: true,
      },
      ...(shipped === undefined
        ? []
        : [
            {
              pathname: `/${publicFile ?? ''}`,
              blob: { ...shipped.blob, contentType: 'text/plain; charset=utf-8' },
              immutable: false,
            },
          ]),
    ],
  };
  writeBundle(dir, built);
  const note = { v: 1, deploymentId: built.deploymentId, upwind: '0.4.0', builtAt: 'now' };
  writeFileSync(path.join(dir, '.arkor/upwind-deploy.json'), JSON.stringify(note));
  return built;
}

/** A deploy of what the project's build left, all the way to the account. */
export function deployOptions(dir: string, overrides: Partial<DeployOptions> = {}): DeployOptions {
  return {
    projectDir: dir,
    prebuilt: true,
    buildOnly: false,
    envFiles: [],
    keep: undefined,
    message: undefined,
    dryRun: false,
    resetCacheKey: false,
    ...overrides,
  };
}

export function sorted(values: Iterable<string>): string[] {
  return [...values].toSorted(compareCodeUnits);
}

/** The Worker of that name on the account; a failure where there is none. */
export function scriptOn(account: LiveAccount, name: string): FakeScript {
  const script = account.fake.scripts.get(name);
  if (script === undefined) {
    throw new Error(`the account has no ${name}`);
  }
  return script;
}

/** The deployment an edge serves now, as the version its traffic goes to names it. */
export function servedBy(account: LiveAccount, edge: string): string | undefined {
  const script = account.fake.scripts.get(edge);
  const version =
    script === undefined ? undefined : selectedVersion(script, new Request('https://example.com/'));
  return version === undefined ? undefined : pointerOf(version).deploymentId;
}

/** The manifest an edge serves by now, as the stores hold it. */
export async function servedManifest(
  account: LiveAccount,
  edge: string,
): Promise<{ readonly staticFiles?: Record<string, unknown> }> {
  const version = selectedVersion(scriptOn(account, edge), new Request('https://example.com/'));
  const { manifestId } = version === undefined ? {} : pointerOf(version);
  const state = await account.stack.mf.getKVNamespace('EDGE_STATE', 'agent');
  const manifest = await state.get(`manifest:${String(manifestId)}`);
  return JSON.parse(manifest ?? '{}') as { readonly staticFiles?: Record<string, unknown> };
}

/** The keys the project's bucket holds, as the agent and the API see them. */
export async function bucketKeys(account: LiveAccount): Promise<string[]> {
  const bucket = await account.stack.mf.getR2Bucket('ARTIFACTS', 'agent');
  return (await bucket.list()).objects.map((object) => object.key);
}

/** The owner mark in the project's bucket written again, as another version of upwind leaves it. */
export async function writeOwnerMarkOf(account: LiveAccount, mark: unknown): Promise<void> {
  const bucket = await account.stack.mf.getR2Bucket('ARTIFACTS', 'agent');
  await bucket.put(OWNER_KEY, JSON.stringify(mark));
}

/** What the owner mark in the project's bucket says; nothing where there is none. */
export async function ownerMarkOf(account: LiveAccount): Promise<
  | {
      readonly project: string;
      readonly package?: string;
      readonly made: Record<string, string>;
      readonly pending: string[];
    }
  | undefined
> {
  const bucket = await account.stack.mf.getR2Bucket('ARTIFACTS', 'agent');
  const object = await bucket.get(OWNER_KEY);
  return object === null
    ? undefined
    : ((await object.json()) as {
        readonly project: string;
        readonly package?: string;
        readonly made: Record<string, string>;
        readonly pending: string[];
      });
}

/** Change what the owner mark says of the stores, as a run stopped part way would leave it. */
export async function rewriteOwnerMark(
  account: LiveAccount,
  edit: (mark: { made: Record<string, string>; pending: string[] }) => void,
): Promise<void> {
  const mark = await ownerMarkOf(account);
  if (mark === undefined) {
    throw new Error('the project has no owner mark to rewrite');
  }
  const next = { ...mark, made: { ...mark.made }, pending: [...mark.pending] };
  edit(next);
  await writeOwnerMarkOf(account, next);
}
