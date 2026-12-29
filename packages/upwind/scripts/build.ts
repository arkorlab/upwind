import { cp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { rolldown } from 'rolldown';

import { writeShipped } from './shipped.ts';

/**
 * The CLI as a published package reads: one JavaScript module with a hashbang.
 *
 * It has to be JavaScript. Node strips the types from a `.ts` file only outside `node_modules`, and a
 * copy installed from a registry is inside one — where the sources a workspace links are not, which is
 * why `bin` names `src/cli.ts` here and `publishConfig.bin` names this output there.
 *
 * `@stayingupwind/core` is bundled in for the same reason: it is published as the TypeScript it is, so
 * an installed copy of this CLI could not import it at runtime. `next` is not bundled and must not be
 * — the whole point is that the Next.js a run drives is the project's own, resolved from the project
 * at startup. Neither is `miniflare`, which carries a runtime binary for the platform it was
 * installed on: there is nothing for a bundler to do with that.
 *
 * `@stayingupwind/local`, which `upwind preview` serves a build with, is bundled in as the core is:
 * it is not published at all. What it imports at runtime stays the installed packages it is —
 * Rolldown, whose parser it reads JSON imports with, and `tldts`, whose list of public suffixes is
 * data under a licence of its own — so both are dependencies of this package rather than code in
 * its `dist/`. So is `@cloudflare/workers-auth`, which the deploy commands read a `cf` or Wrangler
 * login with: it finds a keychain's native binding where its CLI installed it, at runtime.
 *
 * The resources entry is the module `upwind build` tells the processes below it to
 * `--import` (`src/resources/entry-path.ts`), which has to be a file of its own for a child to be
 * able to name it. The WebSocket development preload is another public entry, so a project can
 * keep its own `next dev` command. Rolldown shares their common code in adjacent chunks.
 */

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT_DIR = path.join(ROOT, 'dist');
/** The Agent Skill, kept at the repository's root, where one who opens the repository finds it. */
const SKILLS_DIR = path.join(ROOT, '../../skills');

async function main(): Promise<void> {
  await rm(OUT_DIR, { recursive: true, force: true });
  const build = await rolldown({
    input: {
      cli: path.join(ROOT, 'src/cli.ts'),
      'root-hints-entry': path.join(ROOT, 'src/build/root-hints-entry.ts'),
      'resources-entry': path.join(ROOT, 'src/resources/entry.ts'),
      'websocket-dev': path.join(ROOT, 'src/websocket-dev.ts'),
    },
    platform: 'node',
    // The Workers' sources are reached only by a run from this repository's sources
    // (`src/deploy/shipped.ts`); the published command reads `dist/shipped/` instead.
    external: [
      /^next(\/|$)/u,
      /^node:/u,
      /^miniflare$/u,
      /^wrangler$/u,
      /^@cloudflare\/workers-auth(\/|$)/u,
      /^rolldown(\/|$)/u,
      /^tldts$/u,
      /^ws$/u,
      // What `upwind migrate` reads a Wrangler configuration with, installed as the adapter installs
      // them: jsonc-parser's `main` is a UMD module whose parts are `require`d by name at runtime,
      // which a bundle of it cannot find.
      /^jsonc-parser$/u,
      /^smol-toml$/u,
      // And what it reads a `pnpm-workspace.yaml` with, a dependency of this package as those two are.
      /^yaml$/u,
    ],
  });
  // No `banner`: the hashbang is `src/cli.ts`'s own and Rolldown carries it to the top of the
  // bundle. Adding one as well makes two, which is a syntax error — and Rolldown answers that by
  // emitting the banner alone.
  const { output } = await build.write({
    dir: OUT_DIR,
    format: 'esm',
    entryFileNames: '[name].js',
    chunkFileNames: '[name]-[hash].js',
  });
  await build.close();
  const entry = output.find((chunk) => chunk.fileName === 'cli.js');
  if (entry?.type !== 'chunk') {
    // The name `publishConfig.bin` points at. A build that emitted something else is not one to
    // publish, and saying so here is cheaper than finding out from an installed copy.
    throw new Error('the build produced no dist/cli.js');
  }
  const bytes = Buffer.byteLength(entry.code);
  console.log(`dist/cli.js: ${String(bytes)} bytes, ${String(output.length)} chunk(s)`);
  // What `upwind deploy` and `upwind preview` run, bundled once here rather than on every machine
  // they run on.
  const shipped = await writeShipped(path.join(OUT_DIR, 'shipped'));
  const preview = Object.keys(shipped.preview ?? {}).join(', ');
  console.log(
    `dist/shipped: ${Object.keys(shipped.workers).join(', ')}, the cache host, the workflow World's client, and a preview's ${preview}`,
  );
  // The Skill of the release it ships with, readable without a network, and where `npx skills sync`
  // looks for the Skills of a project's dependencies.
  await cp(SKILLS_DIR, path.join(OUT_DIR, 'skills'), { recursive: true });
}

await main();
