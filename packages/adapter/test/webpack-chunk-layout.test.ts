import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { checkWebpackChunkLayout } from '../src/webpack-chunk-layout.ts';

const root = path.resolve('external-dist', 'server', 'chunks');

function compilation(chunkFile: string, outputPath = root) {
  const entry = { files: new Set(['../pages/ssr.js']) };
  const runtime = { files: new Set(['../webpack-runtime.js']) };
  return {
    outputOptions: { path: outputPath },
    chunks: [entry, runtime, { files: new Set([chunkFile, '../styles.css']) }],
    entrypoints: new Map([
      [
        'pages/ssr',
        {
          getEntrypointChunk: () => entry,
          getRuntimeChunk: () => runtime,
        },
      ],
    ]),
    getAsset(file: string) {
      return { info: file.endsWith('.css') ? {} : { javascriptModule: false } };
    },
  };
}

describe('custom Webpack server chunks', () => {
  it('accepts a nested chunk and leaves entry modules, runtime and CSS in their own places', () => {
    expect(() => checkWebpackChunkLayout(compilation('shared/ssr.482a.js'), root)).not.toThrow();
  });

  it.each(['../lazy/one.js', '../chunks/one.js', './one.js', 'nested/../one.js', 'one.cjs'])(
    'refuses a JavaScript asset whose emitted name %s cannot be used as the traced chunk key',
    (name) => {
      expect(() => checkWebpackChunkLayout(compilation(name), root)).toThrow(JSON.stringify(name));
    },
  );

  it('uses the Next build output even when the custom compiler changes its output directory', () => {
    const changed = path.resolve('other-output');
    expect(() => checkWebpackChunkLayout(compilation('one.js', changed), root)).toThrow('"one.js"');
  });
});
