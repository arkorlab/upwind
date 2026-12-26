/**
 * Hands an adapter what `saved.ts save` kept of a build, in a process of its own: what the adapter
 * takes, without the memory Next.js still holds from its own part. `measure.ts --saved` runs this.
 *
 *   node src/replay.ts <app> [--adapter <dist/index.js>] [--split-mib 40]
 *
 * `--split-mib` has the adapter split the routes into Functions of that size, as a host that can
 * route to several configures it to (`functions.split`).
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { deserialize } from 'node:v8';

import { HANDED_FILE } from './generate.ts';
import { DEPLOYMENT } from './saved.ts';

interface AdapterModule {
  readonly default: Adapter;
  readonly createAdapter: (options: {
    readonly functions: {
      readonly split: { readonly maxMiB: number; readonly maxCodeMiB: number };
    };
  }) => Adapter;
}
interface Adapter {
  readonly name: string;
  readonly getCapabilities?: (asked: { readonly config: unknown }) => unknown;
  readonly onBuildComplete: (handed: unknown) => Promise<void>;
}

const { values, positionals } = parseArgs({
  options: { adapter: { type: 'string' }, 'split-mib': { type: 'string' } },
  allowPositionals: true,
});
const app = path.resolve(positionals[0] ?? '.');
const require = createRequire(path.join(app, 'package.json'));
const file = path.resolve(values.adapter ?? require.resolve('@stayingupwind/adapter'));
const handed = deserialize(readFileSync(path.join(app, HANDED_FILE))) as {
  readonly projectDir: string;
  readonly config: unknown;
};
// Every path in it is absolute. In a copy of the application, the adapter would read the build of the
// one it was copied from, and write over what that one has in `.arkor`.
const built = handed.projectDir;
if (!existsSync(built) || realpathSync(built) !== realpathSync(app)) {
  throw new Error(`${app} holds a build of ${built}: save one of its own`);
}

process.chdir(app);
// What `upwind build` sets for the adapter, but for what it measures itself.
Object.assign(process.env, {
  ...DEPLOYMENT,
  NODE_ENV: 'production',
  UPWIND_BUILD_SPLIT_ROUTING: '1',
  UPWIND_CACHE_HOST_MODULE: path.join(
    path.dirname(require.resolve('upwind/package.json')),
    'dist/shipped/cache-host.mjs',
  ),
});
const { default: standard, createAdapter } = (await import(
  pathToFileURL(file).href
)) as AdapterModule;
const split = values['split-mib'];
const adapter =
  split === undefined
    ? standard
    : createAdapter({
        functions: { split: { maxMiB: Number(split), maxCodeMiB: Number(split) } },
      });
adapter.getCapabilities?.({ config: handed.config });
// As Next.js says it: `watched.ts` counts the adapter's time and memory from this line.
process.stdout.write(`  Running onBuildComplete from ${adapter.name}\n`);
await adapter.onBuildComplete(handed);
