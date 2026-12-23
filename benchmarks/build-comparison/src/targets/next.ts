/** The baseline: the fixture as it is, built by `next build` and served by `next start`. */
import { filesUnder } from '../lib/artifacts.ts';
import { splitByNextTrace } from './phases.ts';
import type { Target } from './types.ts';

export const next: Target = {
  name: 'next',
  title: 'Next.js',
  summary: 'Plain `next build`, served by `next start` on Node.js. The reference for behaviour.',
  packages: ['next', 'react', 'react-dom'],
  bundler: 'Turbopack (the Next.js 16 default)',
  localServer: '`next start` (Node.js)',
  build: [{ name: 'next build', phase: 'framework', command: ['next', 'build'] }],
  splitPhases: (appDir, steps) =>
    splitByNextTrace(appDir, steps, {
      adapter: false,
      wrapper: 'No adapter. Outside is Next.js’s own CLI starting up.',
    }),
  clean: ['.next'],
  runtimeState: [],
  serve: (port) => ({
    name: 'next start',
    command: ['next', 'start', '--port', String(port), '--hostname', '127.0.0.1'],
  }),
  async artifacts(appDir) {
    return {
      worker: undefined,
      assets: [
        ...(await filesUnder(appDir, '.next/static')),
        ...(await filesUnder(appDir, 'public')),
      ],
      reference: [
        {
          label: '.next/server (Node.js server output, not a Worker)',
          files: await filesUnder(appDir, '.next/server'),
        },
      ],
      notes: [
        'Builds no Worker. `.next/server` is what `next start` loads on Node.js and is listed for reference only.',
      ],
    };
  },
  changes: [],
  gaps: [],
};
