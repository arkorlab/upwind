import type { Copy } from './copy.ts';

/**
 * The site in English, served on the bare path.
 *
 * Claims only what the packages do: every sentence here is one a reader can check against the
 * readmes this page links to, and none of it describes a host's control plane, a price or a roadmap.
 *
 * Backticks are inline code. `components/prose.tsx` is what turns them into `<code>`, so a name
 * written between them is set in the mono face in both languages and in neither's markup.
 */
export const en = {
  meta: {
    title: 'Upwind — a Next.js deployment adapter',
    description:
      'Upwind runs inside next build and writes a deployment bundle: every route, prerender and static file by content, and the Functions that serve them. For Next.js 16.2 and every 16 after it.',
    siteName: 'Upwind',
    ogImageAlt: 'Upwind — a Next.js deployment adapter and the runtime that serves what it builds',
  },
  nav: {
    skipToContent: 'Skip to content',
    docs: 'Docs',
    repository: 'GitHub',
    npm: 'npm',
  },
  hero: {
    title: ['Next.js on', 'your own', 'heading.'],
    body: 'Upwind takes the `next build` you already run to your own Cloudflare account, or to any Node.js server. No fork. No rewrite.',
    copyCommand: 'Copy',
    copied: 'Copied',
    copyFailed: 'Copy failed',
  },
  steps: {
    dev: {
      title: 'upwind dev',
      body: 'Your own Next.js dev server. Same Turbopack, same hot reload, plus a D1 database, KV and R2 that work on your laptop.',
    },
    build: {
      title: 'upwind build',
      body: 'Your own `next build` with the adapter plugged in. Out comes one directory. No account, no credentials.',
    },
    preview: {
      title: 'upwind preview',
      body: 'Serves that build on your machine the way a deployment would, with the edge in front and the cache behind.',
    },
    deploy: {
      title: 'upwind deploy',
      body: 'To a Cloudflare account that belongs to you. The site switches over once the new deployment answers, and `upwind rollback` goes back.',
    },
    leave: {
      title: 'Turn back any time.',
      body: 'Leaving takes one diff: two scripts, two devDependencies and the adapter line.',
    },
  },
  serves: {
    title: 'What it serves',
    body: 'One bundle per build, whatever the application turned out to be made of.',
    items: [
      {
        term: 'App Router',
        description:
          'Server Components and streaming, with a prerendered shell served from storage and resumed by the Function.',
      },
      {
        term: 'Pages Router',
        description:
          'Including the `_next/data` outputs the client router asks for by name, under the build id.',
      },
      {
        term: 'Images',
        description:
          '`/_next/image`, optimized at the edge, in the formats and sizes the application configured.',
      },
      {
        term: '`proxy.ts`',
        description:
          'A project’s proxy becomes a Function of its own, run before a request reaches the application.',
      },
      {
        term: 'Scheduled work',
        description:
          'Cron jobs declared beside `next.config`, checked at build time and carried into the bundle.',
      },
      {
        term: 'Static export',
        description:
          '`output: export` writes the same bundle with the server parts empty, every document served from storage.',
      },
      {
        term: 'WebAssembly',
        description: 'A compiled module travels with the Function whose code reads it.',
      },
      {
        term: '`next/og`',
        description:
          'Open Graph images, drawn by the build where a route is static and by the Function where it is not — including the card this page shares.',
      },
    ],
    rangeLabel: 'Next.js',
    rangeNote:
      'The range the adapter’s rewrites of Next.js’s own output are held to, on every release in it and against the canary.',
  },
  packages: {
    title: 'One release, one generation',
    body: 'Every package here is versioned with the others and published from one signed tag — so what scaffolds a project and what runs it are always of the same generation.',
    summaries: {
      upwind:
        'The CLI. `upwind dev` runs the project’s Next.js behind Upwind’s front door; `upwind build` is the project’s own `next build` with the adapter named.',
      adapter:
        'Runs inside `next build`, writes the bundle, and builds the Functions that serve what it wrote.',
      runtime:
        'What a deployment’s Function contains: the routing tables, middleware, prerenders and cache used to serve your app.',
      core: 'The vocabulary the others speak — the bundle’s shape, the cache’s terms, and the protocol between an edge and a Function.',
      sdk: 'An application’s own D1, KV and R2, read the same way locally and in a deployment, with nothing to configure.',
      auth: 'Better Auth with nothing to configure: the config beside your app is mounted for you and handed the project’s own database. In development, while you have configured neither OAuth credentials nor a signing key, Upwind answers as the provider itself and no request leaves your machine.',
      create: '`pnpm create upwind`, and the application it writes.',
    },
    npmLabel: 'npm',
    readmeLabel: 'Readme',
  },
  status: {
    title: 'Before 1.0',
    body: 'Early software, and it says so rather than letting you find out.',
    points: [
      'The deployment bundle carries a version of its own, and its shape is expected to change before it settles.',
      'No release carries a compatibility shim for the minor before it.',
      'A build nobody here has seen is the most useful thing you can send: what your application does that this does not serve yet.',
    ],
    licence: { label: 'Licence', conjunction: 'or', note: ', at the recipient’s option' },
    contributing: 'How to contribute',
    issues: 'Report a bug',
  },
  start: {
    title: 'Ready to go?',
    body: 'One command writes a Next.js 16 application with Tailwind 4, wired to Upwind, and installs it.',
    docs: 'Read the docs',
    mascot: 'Oddphin, the mascot of Arkor, which makes Upwind',
  },
  footer: {
    builtWith: 'This site is a Next.js application, built by `upwind build` and hosted on Arkor.',
    docs: 'Docs',
    repository: 'GitHub',
    npm: 'npm',
    licence: 'Licence',
  },
  notFound: {
    title: 'Not here',
    body: 'There is no page at that address.',
    home: 'Back to the front page',
  },
} satisfies Copy;
