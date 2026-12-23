import path from 'node:path';

import { exists } from './fs.ts';

/** Static exports carry no server modules. Otherwise the server runtime determines how to load them. */
export async function serverBundler(
  distDir: string,
  exported: boolean,
): Promise<'turbopack' | 'webpack' | undefined> {
  if (exported) return undefined;
  const server = path.join(distDir, 'server');
  const [turbopack, webpack] = await Promise.all([
    exists(path.join(server, 'chunks', 'ssr', '[turbopack]_runtime.js')),
    exists(path.join(server, 'webpack-runtime.js')),
  ]);
  if (turbopack && webpack) {
    throw new Error(
      '@stayingupwind/adapter: found both Turbopack and Webpack server runtimes; clean the build output',
    );
  }
  if (turbopack) return 'turbopack';
  if (webpack) return 'webpack';
  throw new Error('@stayingupwind/adapter: no supported Turbopack or Webpack server runtime found');
}
