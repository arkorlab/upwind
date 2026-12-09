import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { checkCustomWebpackChunks, checkWebpackChunkLayout } from '../src/webpack-chunk-layout.ts';

const root = path.resolve('external-dist', 'server', 'chunks');

function compilation(chunkFile: string, outputPath = root) {
  const entry = { files: new Set(['../pages/ssr.js']) };
  const runtime = { files: new Set(['../webpack-runtime.js']) };
  const javascript = { info: { javascriptModule: false } };
  return {
    outputOptions: { path: outputPath },
    chunks: [entry, runtime, { files: new Set(['../styles.css', chunkFile]) }],
    entrypoints: new Map([
      [
        'pages/ssr',
        {
          getEntrypointChunk: () => entry,
          getRuntimeChunk: () => runtime,
        },
      ],
    ]),
    getAsset: (file: string) => (file.endsWith('.css') ? { info: {} } : javascript),
  };
}

describe('custom Webpack server chunks', () => {
  it('accepts a nested chunk and leaves entry modules, runtime and CSS in their own places', () => {
    expect(() => {
      checkWebpackChunkLayout(compilation('shared/ssr.482a.js'), root);
    }).not.toThrow();
  });

  it('wraps a custom hook using the compiler path Next chose for an absolute distDir', () => {
    const project = path.resolve('app');
    const absoluteDistDir = path.join(project, 'custom-next');
    const actualRoot = path.join(project, absoluteDistDir, 'server', 'chunks');
    const config: Parameters<typeof checkCustomWebpackChunks>[0] = {
      webpack: (base: unknown) => base,
    };
    checkCustomWebpackChunks(config);
    const server = { dev: false, nextRuntime: 'nodejs' } as Parameters<
      NonNullable<typeof config.webpack>
    >[1];
    const result = config.webpack?.({ output: { path: actualRoot } }, server) as {
      plugins: [{ apply: (compiler: unknown) => void }];
    };
    const tap =
      vi.fn<(name: string, inspect: (build: ReturnType<typeof compilation>) => void) => void>();
    result.plugins[0].apply({ hooks: { emit: { tap } } });
    const inspect = tap.mock.calls[0]?.[1];

    expect(tap).toHaveBeenCalledExactlyOnceWith('UpwindServerChunks', expect.any(Function));
    expect(() => {
      inspect?.(compilation('lazy/one.js', actualRoot));
    }).not.toThrow();
    expect(() => {
      inspect?.(compilation('lazy/one.js', root));
    }).toThrow('"lazy/one.js"');
  });

  it.each(['../lazy/one.js', '../chunks/one.js', './one.js', 'nested/../one.js', 'one.cjs'])(
    'refuses a JavaScript asset whose emitted name %s cannot be used as the traced chunk key',
    (name) => {
      expect(() => {
        checkWebpackChunkLayout(compilation(name), root);
      }).toThrow(JSON.stringify(name));
    },
  );

  it('uses the Next build output even when the custom compiler changes its output directory', () => {
    const changed = path.resolve('other-output');

    expect(() => {
      checkWebpackChunkLayout(compilation('one.js', changed), root);
    }).toThrow('"one.js"');
  });
});
