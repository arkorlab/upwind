import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';
import { type BundledApp, bundledApp } from './bundled-app.ts';

/** Imports what a package or a server chunk may of the modules that are Workers' own. */
const CHUNK = `
import { EmailMessage } from 'cloudflare:email';
import { connect } from 'cloudflare:sockets';
import * as workers from 'cloudflare:workers';

export async function found() {
  const { env } = await import('cloudflare:workers');
  return {
    named: [typeof EmailMessage, typeof connect],
    whole: typeof workers.DurableObject,
    required: typeof require('cloudflare:sockets').connect,
    environment: env.TEXT,
  };
}
`;

const MAIN = `
  import app from './app.cjs';

  export default { fetch: async () => Response.json(await app.found()) };
`;

describe("the modules of Workers' own, in the code a Function carries as CommonJS", () => {
  let root: string | undefined;
  let app: BundledApp | undefined;
  let runtime: Miniflare | undefined;

  beforeAll(async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'upwind-workers-modules-'));
    root = directory;
    const chunk = path.join(directory, 'chunk.js');
    await writeFile(chunk, CHUNK);
    app = await bundledApp(directory, chunk);
    runtime = new Miniflare(
      convertV4MiniflareOptions({
        name: 'workers-modules',
        compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
        compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
        modulesRoot: '/bundle',
        modules: [
          { type: 'ESModule', path: '/bundle/main.mjs', contents: MAIN },
          { type: 'CommonJS', path: '/bundle/app.cjs', contents: app.code },
        ],
        bindings: { TEXT: 'its text' },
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
      if (root !== undefined) await rm(root, { recursive: true, force: true });
    }
  });

  it('are what an import, an `import()` and a `require` of each answer', async () => {
    const response = await runtime?.dispatchFetch('http://function.test/');

    await expect(response?.json()).resolves.toStrictEqual({
      named: ['function', 'function'],
      whole: 'function',
      required: 'function',
      environment: 'its text',
    });
  });

  it('are told to the audit of what the Function resolves', () => {
    expect([...(app?.externals ?? [])]).toStrictEqual(
      expect.arrayContaining(['cloudflare:email', 'cloudflare:sockets', 'cloudflare:workers']),
    );
  });
});
