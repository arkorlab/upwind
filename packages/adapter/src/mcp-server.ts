import path from 'node:path';

import type { Plugin } from 'rolldown';

import {
  type ExternalPackagesConfig,
  type ImportKind,
  type OwningPackage,
  owningPackage,
  workerdTarget,
} from './database-pools.ts';

/**
 * The MCP SDK's server package, which `@next/mcp` serves its route handlers with, and what the
 * build does with it.
 *
 * The package picks the JSON Schema validator its servers check tool input and output with through
 * a subpath it imports by its own name, `@modelcontextprotocol/server/_shims`: the `workerd` export
 * is the Workers validator (`@cfworker/json-schema`, which interprets a schema), and the `node` and
 * `default` exports are Ajv, which compiles a schema into a function with `new Function`. Turbopack
 * bundles the server chunks for Node.js, so a chunk that carried the package would carry Ajv, and
 * workerd refuses the code Ajv generates ("Code generation from strings disallowed for this
 * context"): every call that validated a schema would answer 500.
 *
 * - The package is left out of the server chunks (`serverExternalPackages`), so that each chunk
 *   names it to the runtime and the Function's bundler resolves it, as for postgres.js
 *   (`database-pools.ts`). `@next/mcp` itself stays in the chunks: Turbopack leaves a listed package
 *   out wherever it is imported from, `node_modules` included.
 * - Where the Function's bundler resolves the shims, by `require` or by `import`, it resolves the
 *   subpath's `workerd` export. Only this subpath: the package's entry and its other subpaths, which
 *   have no such export, resolve as they did, and so does every other package.
 *
 * Only for the Cloudflare target, and only in the Function's bundle: `next build` loads the routes
 * on Node.js with the package as it is.
 */

const MCP_SERVER = '@modelcontextprotocol/server';

/** The subpath the package resolves its runtime's shims through, as its `exports` names it. */
const SHIMS = './_shims';

/**
 * Resolve the MCP server's shims to their Workers export, in an app Function's bundle and in the
 * bundle of the ES modules its chunks link (`linked-externals.ts`).
 */
export function mcpServerPlugin(): Plugin {
  const packages = new Map<string, OwningPackage | undefined>();
  return {
    name: 'upwind-mcp-server',
    resolveId: {
      filter: { id: /^@modelcontextprotocol\/server\/_shims$/u },
      async handler(source, importer, options) {
        // eslint-disable-next-line unicorn/no-this-outside-of-class -- Rolldown supplies its plugin context as `this`.
        const resolved = await this.resolve(source, importer, {
          ...options,
          skipSelf: true,
        });
        if (resolved?.external !== false) return null;
        const owner = await owningPackage(resolved.id, packages);
        if (owner?.name !== MCP_SERVER) return null;
        const kind: ImportKind = options.kind === 'require-call' ? 'require' : 'import';
        const target = workerdTarget(owner.exports, kind, SHIMS);
        return target === undefined ? null : path.join(owner.directory, target);
      },
    },
  };
}

/**
 * Leave the MCP server out of the server chunks, for the Function's bundler to resolve as above. Not
 * where the project lists it already, nor where it transpiles it: Next.js refuses a package listed
 * both ways, and a transpiled package is bundled into the chunks whatever is said here.
 */
export function externalizeMcpServer(config: ExternalPackagesConfig): void {
  const own = config.serverExternalPackages ?? [];
  if (own.includes(MCP_SERVER) || config.transpilePackages?.includes(MCP_SERVER) === true) return;
  config.serverExternalPackages = [...own, MCP_SERVER];
}
