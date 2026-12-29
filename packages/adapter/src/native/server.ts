import { readFile } from 'node:fs/promises';
/* eslint-disable n/no-process-exit, unicorn/no-process-exit -- emitted executable owns its process and shutdown deadline */
import { createServer, type IncomingMessage } from 'node:http';
import path from 'node:path';

import {
  type DeploymentBundle,
  type PackedPrerenders,
  type Prerender,
  unpackPrerenders,
} from '@stayingupwind/core/bundle';
import { FORWARDED_FOR_HEADER } from '@stayingupwind/core/request';
import { TaskGroup } from '@stayingupwind/runtime/native';
import entry, {
  closeNodeBridge,
  configureImageCache,
  configureImageEncoder,
  ownRequestHost,
} from 'arkor:native-function';

// Private host sources are embedded into the published executable, never imported by its user.
import { createNativeCache } from '../../../cache/src/native/index.ts';
import {
  cacheEntryIdsOf,
  seedEntriesOf,
  seededGenerationAt,
} from '../../../deploy/src/cache-seed.ts';
import {
  RESPONSE_CACHE_TTL_BINDING,
  RESPONSE_CACHE_TTL_MS,
} from '../../../host/src/bindings/index.ts';
import { NativeConnections } from './connections.ts';
import { drainNativeWork } from './drain.ts';
import { nativeOrigin, nativeRequest, writeNativeResponse } from './http.ts';
import { keepAliveTimeoutOf, listeningOn } from './listening.ts';
import { onStop } from './signals.ts';
import { logUncaughtErrors } from './uncaught.ts';

const SHUTDOWN_MS = 30_000;
const DEFAULT_PORT = 3000;
const MAX_PORT = 65_535;
const HTTP_BAD_REQUEST = 400;
const HTTP_INTERNAL_ERROR = 500;
const ROOT = import.meta.dirname;
/** An id that names a directory. */
const IDENTITY = /^[\w~-]+$/u;

interface NativeManifest {
  readonly format: 'upwind-node';
  readonly v: 1;
  readonly projectDir: string;
  readonly distDir: string;
  readonly deploymentId: string;
  readonly buildId: string;
  readonly nextVersion: string;
  readonly generatedAt: string;
  readonly imageCacheBytes?: number;
  /** What `next.config` sets of the image encoder (`image-options.ts`), for the encoder to judge. */
  readonly imageEncoder?: Readonly<Record<string, unknown>>;
  /** `false` where `next.config` sets `compress: false` (`compress-field.ts`). */
  readonly compress?: false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function manifestOf(fields: unknown): NativeManifest {
  if (!isRecord(fields)) throw new Error('invalid native manifest');
  if (fields['format'] !== 'upwind-node' || fields['v'] !== 1)
    throw new Error('unsupported native artifact format');
  for (const field of [
    'projectDir',
    'distDir',
    'deploymentId',
    'buildId',
    'nextVersion',
    'generatedAt',
  ]) {
    if (typeof fields[field] !== 'string' || fields[field] === '')
      throw new Error(`invalid native manifest ${field}`);
  }
  if (!IDENTITY.test(String(fields['deploymentId'])))
    throw new Error('invalid native deployment identity');
  const imageCacheBytes = fields['imageCacheBytes'];
  if (
    imageCacheBytes !== undefined &&
    (typeof imageCacheBytes !== 'number' ||
      !Number.isSafeInteger(imageCacheBytes) ||
      imageCacheBytes < 0)
  )
    throw new Error('invalid native manifest imageCacheBytes');
  if (fields['imageEncoder'] !== undefined && !isRecord(fields['imageEncoder']))
    throw new Error('invalid native manifest imageEncoder');
  if (fields['compress'] !== undefined && fields['compress'] !== false)
    throw new Error('invalid native manifest compress');
  for (const field of ['projectDir', 'distDir']) {
    const relative = String(fields[field]);
    const absolute = path.resolve(ROOT, relative);
    if (path.isAbsolute(relative) || !absolute.startsWith(`${ROOT}${path.sep}`))
      throw new Error('native artifact path escapes its root');
  }
  return fields as unknown as NativeManifest;
}

function portOf(value: string | undefined): number {
  if (value === undefined || value === '') return DEFAULT_PORT;
  const port = /^\d+$/u.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(port) || port < 0 || port > MAX_PORT)
    throw new Error('PORT must be a whole number from 0 to 65535');
  return port;
}

/**
 * Whom a request of the server's own is for, where it was given no origin (`ownRequestHost`): the
 * host they asked, and their address. Next.js makes it with the headers the application was handed.
 */
function ownRequest(
  req: IncomingMessage,
): { readonly origin: URL; readonly visitor: string | undefined } | undefined {
  const host = ownRequestHost(req.headers);
  return host === undefined
    ? undefined
    : {
        origin: nativeOrigin(`http://${host}`),
        visitor: req.headersDistinct[FORWARDED_FOR_HEADER]?.[0],
      };
}

function report(error: unknown): void {
  console.error('upwind: native request failed', error);
}

async function main(): Promise<void> {
  const manifestText = await readFile(path.join(ROOT, 'manifest.json'), 'utf8');
  const manifest = manifestOf(JSON.parse(manifestText));
  const raw = JSON.parse(await readFile(path.join(ROOT, 'runtime.json'), 'utf8')) as Omit<
    DeploymentBundle,
    'prerenders'
  > & { readonly prerenders: PackedPrerenders };
  const bundle = {
    ...raw,
    generatedAt: manifest.generatedAt,
    prerenders: unpackPrerenders<Prerender>(raw.prerenders),
  };
  // The build's own id and not the application's, which a project that writes it down gives to one
  // build after another: a cache belongs to a single build (`createNativeCache`).
  const scopeId = bundle.deploymentId;
  if (typeof scopeId !== 'string' || !IDENTITY.test(scopeId))
    throw new Error('invalid native build identity');
  // Resolve the writable directory before adopting the copied project's working directory.
  const defaultCache = path.resolve('.upwind/node-cache');
  const outsideArtifact = defaultCache.startsWith(`${ROOT}${path.sep}`)
    ? path.resolve(ROOT, '../.upwind/node-cache')
    : defaultCache;
  const cacheRoot = path.resolve(process.env['UPWIND_NODE_CACHE_DIR'] ?? outsideArtifact);
  // The images it makes, beside the deployments' caches: one directory every deployment the root
  // serves shares, as an image of a URL of the internet is the same for each, and an image of a path
  // of the application is kept under the deployment that answered it (`image-cache.ts`).
  configureImageCache({
    directory: path.join(cacheRoot, 'images'),
    maxBytes: manifest.imageCacheBytes,
  });
  configureImageEncoder(manifest.imageEncoder ?? {});
  const originValue = process.env['UPWIND_NODE_ORIGIN'];
  const origin = originValue === undefined ? undefined : nativeOrigin(originValue);
  const hostname = process.env['UPWIND_NODE_HOSTNAME'] ?? '0.0.0.0';
  const port = portOf(process.env['PORT']);
  const keepAliveTimeout = keepAliveTimeoutOf(process.env['UPWIND_NODE_KEEP_ALIVE_TIMEOUT']);
  const seeds = await seedEntriesOf(bundle, cacheEntryIdsOf(bundle), {
    scopeId,
    generatedAt: seededGenerationAt(bundle, Date.now()),
  });
  const cache = await createNativeCache({
    directory: path.join(cacheRoot, scopeId),
    scopeId,
    buildId: manifest.buildId,
    deploymentId: scopeId,
    // eslint-disable-next-line unicorn/no-missing-local-resource -- emitted beside this executable
    workerUrl: new URL('cache-worker.mjs', import.meta.url),
    seed: { entries: seeds, blobsDirectory: path.join(ROOT, 'blobs') },
  });
  Reflect.set(process.env, 'NODE_ENV', 'production');
  process.env['NEXT_RUNTIME'] = 'nodejs';
  process.env['NEXT_DEPLOYMENT_ID'] = manifest.deploymentId;
  // The runtime cache answers for every page. Next.js's own, in front of it, would go on answering
  // with a page that has been invalidated, for the ten seconds it keeps one.
  if ((process.env[RESPONSE_CACHE_TTL_BINDING] ?? '') === '')
    process.env[RESPONSE_CACHE_TTL_BINDING] = RESPONSE_CACHE_TTL_MS;
  process.chdir(path.resolve(ROOT, manifest.projectDir));
  const tasks = new TaskGroup(report);
  const requests = new TaskGroup(report);
  const env = { UPWIND_NODE_CACHE: cache.binding };
  // Compressed as `next start` compresses, unless `next.config` sets `compress: false`.
  const answering = { compress: manifest.compress !== false };
  const server = createServer();
  const connections = new NativeConnections(server);
  server.on('request', (req, res) => {
    connections.carry(res);
    let request: Request;
    try {
      const own = origin === undefined ? ownRequest(req) : undefined;
      request = nativeRequest(req, res, origin ?? own?.origin, own?.visitor);
    } catch {
      res.writeHead(HTTP_BAD_REQUEST, {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'private, no-store',
      });
      res.end('Bad Request');
      return;
    }
    const answered = async (): Promise<void> => {
      try {
        await writeNativeResponse(
          req,
          res,
          await entry.fetch(request, env, { waitUntil: tasks.waitUntil }),
          answering,
        );
      } catch (error) {
        if (request.signal.aborted) return;
        report(error);
        if (res.headersSent) {
          res.destroy(error instanceof Error ? error : new Error('native response failed'));
        } else {
          res.writeHead(HTTP_INTERNAL_ERROR, {
            'content-type': 'text/plain; charset=utf-8',
            'cache-control': 'private, no-store',
          });
          res.end('Internal Server Error');
        }
      }
    };
    requests.waitUntil(answered());
  });
  if (keepAliveTimeout !== undefined) server.keepAliveTimeout = keepAliveTimeout;
  const signals = onStop(() => {
    const deadline = Date.now() + SHUTDOWN_MS;
    const remaining = (): number => Math.max(0, deadline - Date.now());
    const forced = setTimeout(() => {
      server.closeAllConnections();
      // Accepted JavaScript cannot be forcibly cancelled safely inside the same process.
      process.exit(1);
    }, SHUTDOWN_MS);
    const drain = async (): Promise<void> => {
      await connections.close();
      const drained = await drainNativeWork({
        requests,
        tasks,
        closeBridge: closeNodeBridge,
        remaining,
      });
      await cache.close();
      clearTimeout(forced);
      process.exit(drained ? 0 : 1);
    };
    void drain().catch((error: unknown) => {
      report(error);
      process.exit(1);
    });
  });
  let listening: string | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, hostname, () => {
        server.off('error', reject);
        // Before any request is taken: the first render may already read the port.
        const address = server.address();
        if (address !== null && typeof address !== 'string')
          listening = listeningOn(address, process.env, origin);
        // Not ahead of this: what fails a server that is still starting has to end it.
        logUncaughtErrors();
        resolve();
      });
    });
  } catch (error) {
    signals.release();
    await closeNodeBridge(0);
    await cache.close();
    throw error;
  }
  if (listening !== undefined) console.log(`upwind: native server listening on ${listening}`);
}

try {
  await main();
} catch (error) {
  report(error);
  process.exit(1);
}
