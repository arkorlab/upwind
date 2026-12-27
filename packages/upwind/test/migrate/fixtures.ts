import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * Next.js apps as people bring them to `upwind migrate`, each as the files it has: written into a
 * directory of its own for each test, so that a test may change them and the next finds them as
 * they were. Kept as text here rather than as files of the repository, which its own linters,
 * formatter and type-checker would read as its own.
 */

export type Fixture = Readonly<Record<string, string>>;

const json = (value: unknown): string => `${JSON.stringify(value, undefined, 2)}\n`;

/** What `next` says of itself once installed: what migrate reads its version from. */
const installedNext = (version: string): Fixture => {
  return {
    'node_modules/next/package.json': json({ name: 'next', version }),
  };
};

const NEXT_CONFIG_TS = `import type { NextConfig } from 'next';

// The site's own settings.
const nextConfig: NextConfig = {
  reactStrictMode: true,
  images: { remotePatterns: [{ hostname: 'cdn.example.com' }] },
};

export default nextConfig;
`;

/** An app made with `create-next-app`, with a flag on its dev script that `upwind dev` takes. */
export const PLAIN: Fixture = {
  'package.json': json({
    name: 'shop',
    version: '0.1.0',
    private: true,
    packageManager: 'pnpm@12.18.0',
    engines: { node: '>=24' },
    scripts: {
      dev: 'next dev --port 4000',
      build: 'next build',
      start: 'next start',
      lint: 'eslint',
    },
    dependencies: { next: '16.5.3', react: '19.3.1', 'react-dom': '19.3.1' },
    devDependencies: { typescript: '^6.0.3' },
    files: ['app'],
  }),
  'next.config.ts': NEXT_CONFIG_TS,
  '.gitignore': '/node_modules\n/.next/\n',
  'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
  'app/page.tsx': 'export default function Page() {\n  return <p>shop</p>;\n}\n',
  ...installedNext('16.5.3'),
};

/** An app that keeps deploying to Vercel while it moves, with cron jobs Vercel runs. */
export const VERCEL: Fixture = {
  'next.config.ts': NEXT_CONFIG_TS,
  '.gitignore': '/node_modules\n/.next/\n.vercel\n',
  ...installedNext('16.5.3'),
  'package.json': json({
    name: 'shop',
    private: true,
    scripts: { dev: 'next dev', build: 'next build' },
    dependencies: { next: '^16.4.0', react: '19.3.1', 'react-dom': '19.3.1' },
  }),
  'package-lock.json': json({ lockfileVersion: 3 }),
  'vercel.json': json({
    crons: [
      { path: '/api/nightly', schedule: '0 3 * * *' },
      { path: '/api/digest', schedule: '0 8 * * 1' },
    ],
    regions: ['iad1'],
  }),
  '.vercel/project.json': json({ projectId: 'prj_x', orgId: 'team_x' }),
};

/**
 * An app on OpenNext and Wrangler, with Hyperdrive, Workers it calls, a Durable Object of another
 * Worker's and one of its own, a Secrets Store secret, Images, a KV namespace, variables, a cron and
 * an environment of its own — the app #630 describes.
 */
export const OPEN_NEXT: Fixture = {
  'package.json': json({
    name: 'forge',
    private: true,
    scripts: {
      dev: 'next dev --turbopack',
      build: 'next build',
      preview: 'opennextjs-cloudflare build && opennextjs-cloudflare preview',
      deploy: 'opennextjs-cloudflare build && opennextjs-cloudflare deploy',
    },
    dependencies: { next: '16.5.0', react: '19.3.1', 'react-dom': '19.3.1' },
    devDependencies: { '@opennextjs/cloudflare': '^1.9.0', wrangler: '^4.40.0' },
  }),
  'bun.lock': '{}\n',
  'next.config.ts': `import { initOpenNextCloudflareForDev } from '@opennextjs/cloudflare';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['isomorphic-git'],
};

export default nextConfig;

initOpenNextCloudflareForDev();
`,
  'open-next.config.ts':
    "import { defineCloudflareConfig } from '@opennextjs/cloudflare';\nexport default defineCloudflareConfig();\n",
  'app/api/repos/route.ts': `import { getCloudflareContext } from '@opennextjs/cloudflare';

export async function GET() {
  const { env } = getCloudflareContext();
  return Response.json(await env.DB.prepare('select 1').all());
}
`,
  'wrangler.jsonc': `// The app's Worker, as OpenNext deploys it.
{
  "name": "forge",
  "main": ".open-next/worker.js",
  "compatibility_date": "2026-11-01",
  "assets": { "directory": ".open-next/assets", "binding": "ASSETS" },
  "hyperdrive": [
    { "binding": "HYPERDRIVE", "id": "0123456789abcdef0123456789abcdef", "localConnectionString": "postgres://user:hunter2@localhost/forge" },
  ],
  "services": [
    { "binding": "IMAGES_API", "service": "image-worker", "entrypoint": "ImageApi" },
    { "binding": "SELF", "service": "forge" },
  ],
  "durable_objects": {
    "bindings": [
      { "name": "REPOS", "class_name": "Repository", "script_name": "git-worker" },
      { "name": "SESSIONS", "class_name": "PreviewSession" },
    ],
  },
  "secrets_store_secrets": [
    { "binding": "STRIPE_KEY", "store_id": "fedcba9876543210fedcba9876543210", "secret_name": "stripe_key" },
  ],
  "images": { "binding": "IMAGES" },
  "kv_namespaces": [{ "binding": "CACHE", "id": "abcdefabcdefabcdefabcdefabcdefab" }],
  "vars": { "PUBLIC_ORIGIN": "https://forge.example.com" },
  "triggers": { "crons": ["0 * * * *"] },
  "env": {
    "staging": {
      "hyperdrive": [{ "binding": "HYPERDRIVE", "id": "11111111111111111111111111111111" }],
    },
  },
}
`,
  ...installedNext('16.5.0'),
};

/** An app whose config is wrapped, and whose Wrangler configuration is TOML with a Worker entry of its own. */
export const COMPLEX: Fixture = {
  'package.json': json({
    name: 'docs',
    type: 'module',
    scripts: { dev: 'dotenv -e .env.local -- next dev', build: 'next build --webpack' },
    dependencies: { next: '16.4.6' },
  }),
  'yarn.lock': '',
  'next.config.mjs': `import withBundleAnalyzer from '@next/bundle-analyzer';
import { withSentryConfig } from '@sentry/nextjs';

export default withSentryConfig(
  withBundleAnalyzer({ enabled: process.env.ANALYZE === 'true' })({
    output: 'standalone',
  }),
  { silent: true },
);
`,
  'wrangler.toml': `name = "docs"
main = "src/worker.ts"

[[services]]
binding = "SEARCH"
service = "search-worker"

[[queues.producers]]
binding = "JOBS"
queue = "jobs"
`,
  ...installedNext('16.4.6'),
};

/** An app on a Next.js upwind does not build. */
export const UNSUPPORTED: Fixture = {
  'package.json': json({
    name: 'legacy',
    scripts: { dev: 'next dev', build: 'next build' },
    dependencies: { next: '^15.3.0' },
  }),
  'next.config.js': 'module.exports = {\n  reactStrictMode: true,\n};\n',
  ...installedNext('15.3.4'),
};

/** A pnpm workspace with the app under `apps/web`, and a root that declares no Next.js. */
export const MONOREPO: Fixture = {
  'package.json': json({ name: 'acme', private: true, scripts: { build: 'turbo build' } }),
  'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n",
  'pnpm-lock.yaml': '',
  'apps/web/package.json': json({
    name: 'web',
    scripts: { dev: 'next dev', build: 'next build' },
    dependencies: { next: '16.5.3' },
  }),
  'apps/web/next.config.js': 'module.exports = {};\n',
  ...installedNext('16.5.3'),
};

/** The fixture written into a directory of its own; the directory. */
export function written(fixture: Fixture): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'upwind-migrate-'));
  for (const [file, text] of Object.entries(fixture)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  }
  return dir;
}
