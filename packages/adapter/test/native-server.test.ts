import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { packPrerenders } from '@stayingupwind/core/bundle';
import { rolldown } from 'rolldown';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';

/**
 * The server of `.arkor/node`, whole and in a process of its own, over a Function that is written
 * here: what it does as a process, which none of its parts shows.
 */

const FUNCTION = `
import { writeSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    writeSync(1, 'asked ' + pathname + '\\n');
    if (pathname === '/ttl') return new Response(process.env.NEXT_PRIVATE_RESPONSE_CACHE_TTL);
    if (pathname === '/id') return new Response(process.env.NEXT_DEPLOYMENT_ID);
    if (pathname === '/slow') await sleep(400);
    if (pathname === '/never') await new Promise(() => {});
    return new Response('answered ' + request.url);
  },
};
export const closeNodeBridge = () => Promise.resolve(true);
export const configureImageCache = () => {};
export const configureImageEncoder = () => {};
export const ownRequestHost = () => undefined;
`;
const MANIFEST = {
  format: 'upwind-node',
  v: 1,
  projectDir: 'files/project',
  distDir: 'files/project/.next',
  // What the project calls every build of its own.
  deploymentId: 'my-v1',
  buildId: 'build',
  nextVersion: '16.5.3',
  generatedAt: '2026-01-01T00:00:00.000Z',
};
/** What the server reads of a build without a route. */
const RUNTIME = {
  deploymentId: 'dpl_4Fixture2Minima1AppXy',
  config: { basePath: '' },
  entrypoints: [],
  staticFiles: [],
  routing: {
    beforeMiddleware: [],
    middlewareMatchers: [],
    beforeFiles: [],
    afterFiles: [],
    dynamicRoutes: [],
    onMatch: [],
    fallback: [],
    rsc: {},
    shouldNormalizeNextData: false,
  },
  prerenders: packPrerenders([]),
};
const LISTENING = /listening on (http:\S+)/u;
/** Longer than two signals of one stop are ever apart (`signals.ts`). */
const ANOTHER_STOP_MS = 1100;

async function bundled(source: string, file: string): Promise<void> {
  await using bundle = await rolldown({
    input: fileURLToPath(new URL(source, import.meta.url)),
    platform: 'node',
    external: [/^node:/u],
    plugins: [
      {
        name: 'authored-function',
        resolveId: (id) => (id === 'arkor:native-function' ? id : undefined),
        load: (id) => (id === 'arkor:native-function' ? FUNCTION : undefined),
      },
    ],
  });
  await bundle.write({ file, format: 'esm', codeSplitting: false });
}

async function ended(exited: Promise<unknown[]>): Promise<never> {
  throw new Error(`the server ended: ${String(await exited)}`);
}

/** The server started, and listening: where, and what it has printed so far. */
async function started(artifact: string, given: Readonly<Record<string, string>>) {
  const child = spawn(process.execPath, [path.join(artifact, 'server.mjs')], {
    cwd: artifact,
    env: { ...process.env, PORT: '0', UPWIND_NODE_HOSTNAME: '127.0.0.1', ...given },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  onTestFinished(() => {
    child.kill('SIGKILL');
  });
  const printed: string[] = [];
  child.stdout.on('data', (chunk: Buffer) => {
    printed.push(chunk.toString());
  });
  const exited = once(child, 'exit');
  const said = async (line: string): Promise<void> => {
    while (!printed.join('').includes(line))
      await Promise.race([once(child.stdout, 'data'), ended(exited)]);
  };
  await said('listening on');
  return { child, origin: LISTENING.exec(printed.join(''))?.[1] ?? '', said, exited };
}

/** The body of an answer, or that the connection was cut before it came whole. */
async function answerTo(url: string): Promise<string> {
  try {
    const response = await fetch(url);
    return await response.text();
  } catch {
    return 'cut';
  }
}

describe('the native server as a process', () => {
  let artifact: string;

  beforeAll(async () => {
    const temporary = await realpath(tmpdir());
    artifact = await mkdtemp(path.join(temporary, 'upwind-native-server-'));
    await mkdir(path.join(artifact, MANIFEST.projectDir), { recursive: true });
    await writeFile(path.join(artifact, 'manifest.json'), JSON.stringify(MANIFEST));
    await writeFile(path.join(artifact, 'runtime.json'), JSON.stringify(RUNTIME));
    await bundled('../src/native/server.ts', path.join(artifact, 'server.mjs'));
    await bundled('../../cache/src/native/worker.ts', path.join(artifact, 'cache-worker.mjs'));
  });

  afterAll(async () => {
    await rm(artifact, { recursive: true, force: true });
  });

  /** What Next.js keeps in front of the runtime cache would outlive an invalidation. */
  it.each([
    ['unset or empty', '', '1'],
    ['of the operator', '5000', '5000'],
  ])('has Next.js keep no page of its own, with a setting %s', async (_whose, given, kept) => {
    const { origin } = await started(artifact, { NEXT_PRIVATE_RESPONSE_CACHE_TTL: given });

    await expect(answerTo(`${origin}/ttl`)).resolves.toBe(kept);
  });

  /** A project that names its `deploymentId` gives it to one build after another. */
  it('keeps the cache of this build alone, under the id the project did not choose', async () => {
    const caches = path.join(artifact, 'caches');
    const { origin } = await started(artifact, { UPWIND_NODE_CACHE_DIR: caches });

    await expect(answerTo(`${origin}/id`)).resolves.toBe(MANIFEST.deploymentId);
    await expect(readdir(caches)).resolves.toStrictEqual([RUNTIME.deploymentId]);
  });

  it.each(['SIGINT', 'SIGTERM'] as const)(
    'drains once for a %s that arrives twice, and exits 0',
    async (signal) => {
      const { child, origin, said, exited } = await started(artifact, {});
      const answer = answerTo(`${origin}/slow`);
      await said('asked /slow');

      child.kill(signal);
      await sleep(20);
      child.kill(signal);

      await expect(answer).resolves.toBe(`answered ${origin}/slow`);
      await expect(exited).resolves.toStrictEqual([0, null]);
    },
  );

  it('ends for a Ctrl+C that comes again later, and for no SIGTERM', async () => {
    const { child, origin, said, exited } = await started(artifact, {});
    const answer = answerTo(`${origin}/never`);
    await said('asked /never');

    child.kill('SIGINT');
    await sleep(ANOTHER_STOP_MS);
    child.kill('SIGTERM');
    await sleep(50);

    expect([child.exitCode, child.signalCode]).toStrictEqual([null, null]);

    child.kill('SIGINT');

    await expect(exited).resolves.toStrictEqual([130, null]);
    await expect(answer).resolves.toBe('cut');
  });
});
