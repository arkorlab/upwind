import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { deploymentEnvironment } from '../fixture-env.ts';
import { withinHook } from '../hook.ts';
import {
  type Adapter,
  type AdapterName,
  adapterName,
  type BuildOptions,
  type Built,
} from './adapter.ts';
import { relayClient, relayUrl } from './client.ts';
import { buildNext } from './next.ts';
import { opennext } from './opennext.ts';
import { served } from './served.ts';
import { upwind } from './upwind.ts';
import { vinext } from './vinext.ts';

/**
 * An application of the suite, deployed to a Cloudflare account by one of the adapters and served
 * on a hostname of its own; and taken down again once its tests are over.
 *
 * Every application is new to the account: its Workers, its stores and its hostname are made for it
 * and deleted after it, so no cache, no route and no Durable Object of an earlier one is ever in
 * its way.
 */

const ADAPTERS: Readonly<Record<AdapterName, Adapter>> = { upwind, opennext, vinext };

/** Where an application's name is kept between the hooks. */
const NAME_FILE = '.adapter-account.json';
/** Where the markers the suite's harness reads are kept until the hook puts them in its log. */
export const MARKERS_FILE = '.adapter-build-markers.log';

/** How long a route may take to be there: longer than any took to be, and far inside the hook. */
const SERVED_MS = 300_000;

/** Install and build an application, for what does not take the hook's own build: `next` is no adapter. */
export async function buildWith(
  name: AdapterName | 'next',
  appDir: string,
  options: BuildOptions,
): Promise<void> {
  const build = name === 'next' ? buildNext : ADAPTERS[name].build;
  if (build === undefined) {
    throw new Error(`${name} is built by the hook itself`);
  }
  const { buildId }: Built = await build(appDir, options);
  if (buildId === '') {
    throw new Error('the build names no build id');
  }
  // None of them puts its assets below the content-addressed path the suite would look for.
  writeFileSync(
    path.join(appDir, MARKERS_FILE),
    `BUILD_ID: ${buildId}\nDEPLOYMENT_ID: ${process.env['NEXT_DEPLOYMENT_ID'] ?? ''}\nNEXT_SUPPORTS_IMMUTABLE_ASSETS: 0\n`,
  );
}

export async function buildForAccount(appDir: string, deadline: number | undefined): Promise<void> {
  await buildWith(adapterName(), appDir, { deadline, images: false });
}

export async function deployToAccount(options: {
  readonly appDir: string;
  readonly deadline: number | undefined;
  readonly log: (message: string) => void;
}): Promise<string> {
  const { appDir, deadline, log } = options;
  const adapter = ADAPTERS[adapterName()];
  const relay = relayClient(relayUrl());
  const { entries, said } = await deploymentEnvironment(appDir, process.env);
  log(`environment: ${said}`);
  const { name, host } = await relay.claim();
  writeFileSync(path.join(appDir, NAME_FILE), JSON.stringify({ name }));
  try {
    await relay.admitted(name, adapter.cost, deadline);
    const { script, ready } = await adapter.deploy({
      appDir,
      name,
      host,
      env: entries,
      relay,
      deadline,
    });
    await relay.route(name, script);
    await served({
      url: new URL(ready.path, `https://${host}`),
      ready,
      until: withinHook(Date.now() + SERVED_MS, deadline),
      fetch,
      wait: sleep,
      now: Date.now,
    });
  } catch (error) {
    // The tests never run, so the cleanup hook the harness would have called is not coming.
    await releaseFromAccount(appDir);
    throw error;
  }
  return `https://${host}`;
}

/** Take an application down; nothing to do for one that was never named. */
export async function releaseFromAccount(appDir: string): Promise<void> {
  const file = path.join(appDir, NAME_FILE);
  if (!existsSync(file)) {
    return;
  }
  const { name } = JSON.parse(readFileSync(file, 'utf8')) as { readonly name: string };
  await relayClient(relayUrl()).release(name);
  rmSync(file, { force: true });
}
