import path from 'node:path';

import { type Plugin, RolldownMagicString } from 'rolldown';

import { parseChunk } from './chunk-ast.ts';
import { jsLiteral } from './codegen.ts';
import {
  type ExternalPackagesConfig,
  externalizePackages,
  type OwningPackage,
  owningPackage,
} from './database-pools.ts';
import { nativeOperationGuards } from './dynamic-loads.ts';
import { required, walk } from './native-ast.ts';
import type { AppliedPatch } from './patches/index.ts';

/**
 * `ssh2`, whose two native addons are optional, and what a Worker's build does with it.
 *
 * ssh2 loads each addon in a `try` whose empty `catch` goes on without it:
 *
 * - `sshcrypto.node`, which its install script compiles where it can, and which it installs without
 *   where it cannot ("Failed to build optional crypto binding"). The ciphers and MACs it has are then
 *   `node:crypto`'s, which Workers have too.
 * - `cpu-features`, one of its `optionalDependencies`, which says whether the processor has AES
 *   instructions. All ssh2 decides by it is where ChaCha20-Poly1305 goes among the ciphers it offers.
 *
 * Which of the two are compiled is the install's to decide, and a Worker's build ended in a way of its
 * own for each outcome, none of them ssh2 on Workers. With both compiled, as npm 11 and Bun do, the
 * load of `sshcrypto.node` was refused, since a `catch` alone does not prove that what follows it
 * runs on Workers (`native-operations.ts`). With `cpu-features` alone, as npm 11 does on Node.js 26,
 * where ssh2 1.17's own does not compile, the routes that reach ssh2 were packaged for a Container.
 * With neither, as pnpm and npm 12 do, which run no install script unasked, `cpufeatures.node` could
 * not be resolved.
 *
 * What follows these two loads is known: ssh2 connects from workerd without them. So each throws
 * what `require` throws for a module that is not there, whatever the install has, and ssh2 goes on
 * as on any machine that has neither. Nothing is exported in an addon's place.
 *
 * - The package is left out of the server chunks (`serverExternalPackages`), as postgres.js is
 *   (`database-pools.ts`), so that its files reach the Function's bundler as it publishes them. In a
 *   chunk, `cpu-features` is a module of its own that Next.js leaves to the runtime, and nothing says
 *   that ssh2 alone asks for it.
 * - Only a load in a `try` whose `catch` keeps its failure in (`nativeOperationGuards`), in ssh2's
 *   own file, of the releases below. Any other is classified as it was, `cpu-features` asked for by
 *   the application or by another package among them.
 * - The class ssh2 compresses with, which it takes from the private handle of a zlib stream, is
 *   given the names Node.js's has (`WORKERS_ZLIB_HANDLE`).
 *
 * Only for the Cloudflare target: a Node.js server loads the addons its install compiled.
 */

const SSH2 = 'ssh2';

/**
 * The releases whose fallback is known: 1.x and 2.x, each of which loads the two as 1.0.0 did.
 * Before 1.0, ssh2 was another client, on `ssh2-streams`.
 */
function knownRelease(version: string | undefined): boolean {
  return version !== undefined && /^[12]\./u.test(version);
}

/** What stands in a file of ssh2's in place of `[start, end)`. */
interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** The loads of `addon` that `source` goes on without, each made the throw it would be. */
function withoutAddon(source: string, addon: string): Edit[] {
  const program = parseChunk(source);
  const guards = nativeOperationGuards(program);
  const message = jsLiteral(`Cannot find module '${addon}'`);
  const text = `(()=>{throw Object.assign(new Error(${message}),{code:"MODULE_NOT_FOUND"})})()`;
  return walk(program)
    .filter((node) => required(node) === addon && guards.get(node.start) === 'plain')
    .map(({ start, end }) => ({ start, end, text }));
}

/**
 * ssh2 deflates and inflates a connection packet by packet, in turn, which no public call of
 * `node:zlib` does: it takes the class behind Node.js's streams, and drives that. The one behind
 * workerd's does the same, but `init` is `initialize` there, and what is assigned to `onerror` in
 * Node.js is handed to `setErrorHandler`, which tells it the message last. Only a connection the
 * application asks to compress (`algorithms.compress`) ever makes one.
 */
const ZLIB_HANDLE = 'createInflate()._handle.constructor';
const WORKERS_ZLIB_HANDLE = `((Handle)=>"init" in Handle.prototype?Handle:class extends Handle{init(...settings){this.initialize(...settings)}set onerror(handler){this.setErrorHandler((errno,code,message)=>handler.call(this,message,errno,code))}})(${ZLIB_HANDLE})`;

function withWorkersZlib(source: string): Edit[] {
  const start = source.indexOf(ZLIB_HANDLE);
  if (start === -1 || start !== source.lastIndexOf(ZLIB_HANDLE)) return [];
  return [{ start, end: start + ZLIB_HANDLE.length, text: WORKERS_ZLIB_HANDLE }];
}

/** What is rewritten in each of ssh2's files, by its path in the package; and what the record says. */
type Rewrites = ReadonlyMap<
  string,
  { readonly note: string; readonly edits: (source: string) => Edit[] }
>;
const WITHOUT_ADDONS: Rewrites = new Map([
  [
    'lib/protocol/constants.js',
    {
      note: 'without cpu-features',
      edits: (source: string) => withoutAddon(source, 'cpu-features'),
    },
  ],
  [
    'lib/protocol/crypto.js',
    {
      note: 'without sshcrypto.node',
      edits: (source: string) => withoutAddon(source, './crypto/build/Release/sshcrypto.node'),
    },
  ],
]);
const FOR_WORKERS: Rewrites = new Map([
  ...WITHOUT_ADDONS,
  ['lib/protocol/zlib.js', { note: "compressing with workerd's zlib", edits: withWorkersZlib }],
]);

function rewriting(rewrites: Rewrites, onApplied?: (applied: AppliedPatch) => void): Plugin {
  const packages = new Map<string, OwningPackage | undefined>();
  return {
    name: 'upwind-ssh2',
    transform: {
      filter: { id: /\/lib\/protocol\/(?:constants|crypto|zlib)\.js$/u },
      async handler(source, id) {
        const owner = await owningPackage(id, packages);
        if (owner?.name !== SSH2 || !knownRelease(owner.version)) return null;
        const rewrite = rewrites.get(path.relative(owner.directory, id).split(path.sep).join('/'));
        const edits = rewrite?.edits(source) ?? [];
        if (rewrite === undefined || edits.length === 0) return null;
        const code = new RolldownMagicString(source);
        for (const { start, end, text } of edits) code.overwrite(start, end, text);
        onApplied?.({
          patch: SSH2,
          file: id,
          result: { contents: code.toString(), edits: edits.length, notes: [rewrite.note] },
        });
        return { code };
      },
    },
  };
}

/**
 * Rewrite ssh2 as this module describes, in an app Function's bundle and in the bundle of the ES
 * modules its chunks link (`linked-externals.ts`). `onApplied` is told of each file rewritten, for
 * the dependency record.
 */
export function ssh2Plugin(onApplied: (applied: AppliedPatch) => void): Plugin {
  return rewriting(FOR_WORKERS, onApplied);
}

/**
 * The two loads alone, in the graph that says which addons a Node Container has to have
 * (`node-proof.ts`), where a route goes for the addon of another package and takes ssh2 along. It has
 * to have neither of ssh2's. That graph is only read: the Container carries ssh2 as it is published,
 * and with each addon the install compiled, which ssh2 loads there.
 */
export function ssh2AddonsPlugin(): Plugin {
  return rewriting(WITHOUT_ADDONS);
}

/** Leave ssh2 out of the server chunks, for the Function's bundler to load its files as above. */
export function externalizeSsh2(config: ExternalPackagesConfig): void {
  externalizePackages(config, [SSH2]);
}
