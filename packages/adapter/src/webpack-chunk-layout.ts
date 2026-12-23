import path from 'node:path';

import type { BuildConfig } from './build-config.ts';
import { isUnder } from './fs.ts';

interface WebpackChunk {
  readonly files: ReadonlySet<string>;
}

interface ServerCompilation {
  readonly outputOptions: { readonly path: string };
  readonly chunks: Iterable<WebpackChunk>;
  readonly entrypoints: ReadonlyMap<
    string,
    {
      getEntrypointChunk(): WebpackChunk;
      getRuntimeChunk(): WebpackChunk;
    }
  >;
  getAsset(file: string): { readonly info: { readonly javascriptModule?: boolean } } | undefined;
}

interface Compiler {
  readonly hooks: {
    readonly emit: { tap(name: string, inspect: (compilation: ServerCompilation) => void): void };
  };
}

/**
 * Next writes the entry modules and bootstraps beside its chunk directory. Every other JS
 * chunk, including a shared initial chunk, is loaded by the server runtime's filename table.
 * Compare the *emitted* Webpack name to the key derived from the Next trace: a function-valued
 * chunkFilename and a name containing ".." must satisfy the same contract as a plain template.
 */
export function checkWebpackChunkLayout(compilation: ServerCompilation, chunkDir: string): void {
  const roots = new Set<WebpackChunk>();
  for (const entry of compilation.entrypoints.values()) {
    roots.add(entry.getEntrypointChunk());
    roots.add(entry.getRuntimeChunk());
  }
  for (const chunk of compilation.chunks) {
    if (roots.has(chunk)) continue;
    for (const name of chunk.files) {
      // Webpack annotates the JS it emits for a chunk, including CommonJS (javascriptModule: false).
      if (compilation.getAsset(name)?.info.javascriptModule === undefined) continue;
      const file = path.resolve(compilation.outputOptions.path, name);
      const key = path.relative(chunkDir, file).split(path.sep).join('/');
      if (
        key !== name ||
        !name.endsWith('.js') ||
        !isUnder(chunkDir, file) ||
        name.includes('\\')
      ) {
        throw new Error(
          `@stayingupwind/adapter: cannot bundle Webpack server chunk ${JSON.stringify(name)}. Set output.chunkFilename to a relative .js filename under server/chunks without "." or ".." segments.`,
        );
      }
    }
  }
}

/** A project can customize Webpack's output in its configuration hook. The built-in Next.js
 * layout needs no hook: adding one there would turn off Next.js's default Webpack build workers.
 */
export function checkCustomWebpackChunks(config: Pick<BuildConfig, 'webpack' | 'output'>): void {
  const previous = config.webpack;
  if (!previous || config.output === 'export') return;
  config.webpack = function webpack(base: { output: { path: string } }, context) {
    // Capture the actual compiler directory before the project can change it. Next resolves
    // its output from distDir itself, including external and absolute distDir settings.
    const chunkDir =
      !context.dev && context.nextRuntime === 'nodejs' ? base.output.path : undefined;
    // Next invokes a project's hook with the resolved config as its receiver.
    // eslint-disable-next-line unicorn/no-this-outside-of-class -- preserve the project's hook receiver.
    const result = previous.call(this, base, context) as { plugins?: unknown[] };
    if (chunkDir !== undefined) {
      result.plugins = [
        ...(result.plugins ?? []),
        {
          apply(compiler: Compiler) {
            compiler.hooks.emit.tap('UpwindServerChunks', (compilation) => {
              checkWebpackChunkLayout(compilation, chunkDir);
            });
          },
        },
      ];
    }
    return result;
  };
}
