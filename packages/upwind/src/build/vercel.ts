import { ADAPTER_PATH_ENV } from '../dev/adapter.ts';
import type { BuildOptions } from './args.ts';

/**
 * A build on Vercel, where the one thing this command adds is the one thing not to do.
 *
 * Vercel sets `VERCEL` on every build it runs, and a build there is Vercel's. An adapter named in it
 * takes the deployment over: `next build` writes a bundle under `.arkor/`, which Vercel does not
 * read — and on the Next.js this repository builds against, 16.3, it stops writing the file traces
 * Vercel's own build does (`next-server.js.nft.json` and `next-minimal-server.js.nft.json` are
 * absent from `.next/` when an adapter is named, and written when none is). So on Vercel this
 * command is the project's own `next build` and nothing else: no adapter, and no storage published
 * for one (`storageEnv` in `run.ts`).
 *
 * `NEXT_ADAPTER_PATH` still wins, for the build that means it. A job that runs on Vercel to produce
 * a bundle rather than a Vercel deployment names the adapter in the environment and gets one, which
 * is the same sentence this command has always honoured.
 */
export function isVercelsOwnBuild(): boolean {
  const named = process.env[ADAPTER_PATH_ENV];
  if (named !== undefined && named !== '') {
    return false;
  }
  const vercel = process.env['VERCEL'];
  return vercel !== undefined && vercel !== '';
}

/**
 * Whether `upwind build`, asked for this, is that build of Vercel's: not where it was asked for the
 * Node.js server, which the adapter writes wherever it is built.
 *
 * Such a build runs on the Node.js Next.js runs on, and not only on upwind's own (`cli.ts`). A
 * project on Vercel keeps the version it was made with, 22 for many, until somebody changes it, and
 * its deployments must not stop when `upwind build` becomes its `build` script.
 */
export function buildsForVercel(options: BuildOptions): boolean {
  const target = options.target ?? process.env['UPWIND_BUILD_TARGET'];
  return target !== 'node' && isVercelsOwnBuild();
}
