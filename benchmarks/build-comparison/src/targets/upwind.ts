/**
 * Upwind: the fixture's own `next build`, with `@stayingupwind/adapter` on Next.js's Adapter API.
 *
 * `upwind deploy --build-only` runs the project's `next build` with the adapter named and the runtime cache's
 * host wired in; the adapter does its work inside that build, in `onBuildComplete`, and writes
 * `.arkor/`. `upwind preview` then serves `.arkor/` under Miniflare the way a deployment is
 * served: an edge Worker in front, the runtime cache behind it, the build's Function last.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { ArtifactFile } from '../lib/artifacts.ts';
import { splitByNextTrace } from './phases.ts';
import type { Target } from './types.ts';

interface BlobRef {
  readonly sha256: string;
}

interface Bundle {
  readonly deploymentId?: string;
  readonly functions: Readonly<
    Record<string, { readonly modules: readonly { name: string; type: string; blob: BlobRef }[] }>
  >;
  readonly staticFiles: readonly { readonly pathname: string; readonly blob: BlobRef }[];
  readonly prerenders: readonly {
    readonly pathname: string;
    readonly body?: BlobRef;
    readonly postponed?: BlobRef;
  }[];
}

/**
 * The Workers `upwind deploy` puts on an account beside a build's own Functions. They ship
 * prebuilt inside the `upwind` package and are the same for every application. A deploy uploads
 * `edge` and `agent` every time, and the other three only where what they ship has changed. A
 * deployment does not serve without them, so they are weighed with it.
 */
const SHARED_WORKERS = ['edge', 'cache', 'cache-read', 'prefetch', 'agent'];
const SHIPPED = 'node_modules/upwind/dist/shipped';

function blobPath(blob: BlobRef): string {
  return path.join('.arkor', 'blobs', blob.sha256);
}

export const upwind: Target = {
  name: 'upwind',
  title: 'Upwind',
  summary:
    'The fixture’s own `next build`, with `@stayingupwind/adapter` on the Adapter API writing a deployment bundle (`.arkor/`) for Cloudflare Workers.',
  packages: ['next', 'upwind', '@stayingupwind/adapter', 'react'],
  bundler: 'Turbopack for `next build`; Rolldown for the Function, inside the adapter',
  localServer:
    '`upwind preview`: edge, runtime cache and the app Function in `workerd` (Miniflare)',
  build: [
    {
      name: 'upwind deploy --build-only',
      phase: 'framework',
      command: ['upwind', 'deploy', '--build-only'],
    },
  ],
  splitPhases: (appDir, steps) =>
    splitByNextTrace(appDir, steps, {
      adapter: true,
      wrapper:
        'Adapter work is that span: Next.js handing the build to the adapter, and the adapter bundling the Function and writing `.arkor/`. Outside both is the `upwind` command and Next.js’s own CLI starting up.',
    }),
  clean: ['.next', '.arkor', '.upwind'],
  // The preview keeps its state in a temporary directory of its own and removes it when stopped.
  runtimeState: [],
  serve: (port) => ({
    name: 'upwind preview',
    command: ['upwind', 'preview', '--port', String(port)],
    // Miniflare otherwise asks workers.cloudflare.com for a `request.cf` object at start.
    env: { CLOUDFLARE_CF_FETCH_ENABLED: 'false' },
    // The preview's port opens a moment before its deployment is in place. A request in that
    // moment is answered 404, and in 0.7.0 so is every request for about ten seconds after it.
    readyLog: /^upwind: serving /mu,
  }),
  async artifacts(appDir) {
    const bundle = JSON.parse(
      await readFile(path.join(appDir, '.arkor', 'bundle.json'), 'utf8'),
    ) as Bundle;
    // The preview command can also serve a plain `upwind build`, which --prebuilt rejects.
    const note = JSON.parse(
      await readFile(path.join(appDir, '.arkor', 'upwind-deploy.json'), 'utf8'),
    ) as { deploymentId?: string };
    if (!note.deploymentId || note.deploymentId !== bundle.deploymentId) {
      throw new Error('the build note and bundle must identify the same deployment');
    }
    const functions = Object.entries(bundle.functions).map(([name, definition]) => ({
      label: `${name} Function (built by this build)`,
      files: definition.modules.map((module): ArtifactFile => ({
        path: blobPath(module.blob),
        label: `${name} Function: ${module.name}`,
        javascript: module.type === 'esm' || module.type === 'commonjs',
      })),
    }));
    // A blob named by several routes is stored once.
    const stored = new Map<string, ArtifactFile>();
    for (const file of bundle.staticFiles) {
      stored.set(file.blob.sha256, { path: blobPath(file.blob), label: file.pathname });
    }
    for (const prerender of bundle.prerenders) {
      for (const [kind, blob] of [
        ['prerender', prerender.body],
        ['postponed state', prerender.postponed],
      ] as const) {
        if (blob !== undefined && !stored.has(blob.sha256)) {
          stored.set(blob.sha256, {
            path: blobPath(blob),
            label: `${prerender.pathname} (${kind})`,
          });
        }
      }
    }
    return {
      worker: [
        ...functions,
        {
          label:
            'shared Workers shipped in the `upwind` package (edge, cache, cache-read, prefetch, agent)',
          files: SHARED_WORKERS.map((name) => ({ path: `${SHIPPED}/${name}.mjs` })),
        },
      ],
      assets: [...stored.values()],
      notes: [
        'Worker: every module of every Function in `.arkor/bundle.json`, plus the five Workers `upwind deploy` uploads from its own package, the edge and the agent with every deploy and the other three where they changed (identical for every application; they do not come out of the build that was timed). Assets: every static file, prerender body and postponed state the bundle names, each stored once — what a deploy stages in the project’s bucket.',
        'The timed command is `upwind deploy --build-only`. It sets a deployment ID, leaves prefetch segments out of the Function and writes the note needed by `--prebuilt`. No account is used.',
      ],
    };
  },
  changes: [
    {
      kind: 'dependency',
      what: 'Added dev dependencies `upwind` and `@stayingupwind/adapter`.',
      why: 'The CLI, and the adapter it names to `next build`.',
    },
    {
      kind: 'configuration',
      what: 'The build script is `upwind build` instead of `next build`. `next.config.mjs` is unchanged.',
      why: '`upwind build` names the adapter to the project’s own `next build` and supplies the runtime cache’s host. A plain `next build` with `adapterPath` writes a bundle without that host, in which every `"use cache"` read is a miss.',
    },
  ],
  gaps: [],
};
