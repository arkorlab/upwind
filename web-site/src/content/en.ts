import type { Copy } from './copy.ts';

const DOCS = 'https://www.stayingupwind.com/docs';
const SKILL = 'https://www.stayingupwind.com/SKILL.md';

/*
 * The prompts for a coding agent. Each is read by an agent that sees nothing else of this page, and
 * by the reader first: it says what to run, what not to touch and what to report. How to run it is the
 * Agent Skill's to say (`public/SKILL.md`). All of them but the last two begin with the diagnosis, which
 * writes nothing; the first goes on to build a copy.
 */
const CHECK = `Work on my own app, not on a clone of Upwind's repository. If this workspace has more than one Next.js app, ask me which one.

1. Read ${SKILL} and do its step 1, the read-only diagnosis (\`upwind migrate --dry-run --json\`), on the app, with the command given there: it starts from an empty directory, not from the app's. It writes nothing to the app, installs nothing into it and runs none of its code.
2. From that output, not from memory, tell me: the Next.js and Node.js versions it found and whether Upwind supports them, what it would change in each file, and every step it leaves to me.`;

const LIMITS = `Do not edit a file, upgrade Next.js, sign in anywhere or deploy. Say what you could not check, and do not call the app ready because one command succeeded.

Then offer to try it in a disposable copy of the app, as steps 2 to 4 of SKILL.md say. Wait for my answer before you do.`;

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
    title: 'Upwind — Next.js deployment adapter for Cloudflare Workers',
    description:
      'Upwind is an open-source Next.js deployment adapter by Arkor. It runs your own next build through the Next.js Adapter API, and the result runs on Cloudflare Workers or Node.js. For Next.js 16.2 and later 16.x.',
    siteName: 'Upwind',
    ogImageAlt:
      'Upwind — an open-source Next.js deployment adapter for Cloudflare Workers and Node.js',
  },
  nav: {
    skipToContent: 'Skip to content',
    docs: 'Docs',
    repository: 'GitHub',
    npm: 'npm',
  },
  hero: {
    tagline: 'An open-source Next.js deployment adapter for Cloudflare Workers and Node.js.',
    body: 'Upwind runs inside your own `next build`, through the Next.js Adapter API, and writes a deployment bundle — every route, prerender and static file by content, and the Functions that run the application’s code. The build talks to nothing and needs no credentials: what comes out is a directory. `upwind deploy` puts it on a Cloudflare account of your own, or another host can take it.',
    commandCaption: 'Start an application',
    commandNote:
      'Writes a Next.js 16 application with Tailwind 4, wired to Upwind, and installs it.',
    primary: 'Read it on GitHub',
    secondary: 'Packages on npm',
  },
  agent: {
    title: 'Can your Next.js app run on Cloudflare Workers?',
    body: 'Keep your app and its own `next build`. Your coding agent can tell you what would change, and try it in a disposable copy, before it touches a file of yours.',
    goalsLabel: 'What do you want to do?',
    goals: {
      try_app: {
        label: 'Try it on my existing app',
        prompt: `Try Upwind, a Next.js deployment adapter (https://github.com/arkorlab/upwind), on my existing Next.js app, and tell me whether the app can run on Cloudflare Workers.

Follow steps 1 to 4 of ${SKILL}. Work on my own app, not on a clone of Upwind's repository. If this workspace has more than one Next.js app, ask me which one.

1. Diagnose the app first, with the command given there, which starts from an empty directory. The diagnosis (\`upwind migrate --dry-run --json\`) writes nothing to the app. If the app does not fit, stop and tell me why.
2. If it fits, build it and check it in a disposable copy, and open real pages there.
3. Tell me which pages answered and what was in them, what failed, what is left to me, and what you did not test. Do not call the app ready because one command succeeded.

Do not edit a file of my project, upgrade Next.js, sign in anywhere or deploy.`,
      },
      keep_vercel: {
        label: 'Try it and keep Vercel',
        prompt: `My Next.js app is deployed on Vercel and must keep deploying there. Check what it would take to also build it for Cloudflare Workers with Upwind, a Next.js deployment adapter (https://github.com/arkorlab/upwind).

${CHECK}
3. Read ${DOCS}/deploy/vercel.md and show me the \`next.config\` change that names Upwind's adapter everywhere but on Vercel.
4. List the Vercel features the app uses, such as storage, cron jobs or \`vercel.json\` settings, and what each would need on Cloudflare.

Leave \`vercel.json\`, \`.vercel/\` and the Vercel project's settings as they are. ${LIMITS}`,
      },
      opennext: {
        label: 'Move from OpenNext',
        prompt: `My Next.js app runs on Cloudflare with OpenNext. Check whether it can move to Upwind, a Next.js deployment adapter (https://github.com/arkorlab/upwind).

${CHECK}
3. List every call of \`getCloudflareContext\` in the app and what replaces it, and every binding of the Wrangler configuration with how the output marks it: ready, manual, not supported or not needed.
4. Tell me which parts of the OpenNext setup would become unused. Do not remove them.

Leave the deployment that runs now as it is. ${LIMITS}`,
      },
      cache_components: {
        label: 'Use Cache Components',
        prompt: `I want to use Next.js Cache Components in my app and run it on Cloudflare Workers with Upwind, a Next.js deployment adapter (https://github.com/arkorlab/upwind).

${CHECK}
3. Read ${DOCS}/concepts/caching.md. Tell me whether \`cacheComponents\` is on in the app's \`next.config\`, where the app uses \`"use cache"\`, \`cacheLife\` and \`cacheTag\`, and what invalidates each entry.
4. Say how you would test an invalidation: a page that answers 200 does not show that it changes after \`revalidateTag\` or \`updateTag\`.

${LIMITS}`,
      },
      debug: {
        label: 'Look into an error',
        prompt: `Something fails in my Next.js app that uses Upwind, a Next.js deployment adapter (https://github.com/arkorlab/upwind). Find the cause. If I have not told you which command or page fails, and how, ask me first.

1. Work on my own app, not on a clone of Upwind's repository. Reproduce the failure once and keep the whole output.
2. Look for the message in ${DOCS}/resources/troubleshooting.md.
3. Check the installed versions of Node.js, \`next\`, \`upwind\` and \`@stayingupwind/adapter\`. The last two must be the same.
4. Tell me the cause and what shows it, then the smallest fix. If you are not sure, say so and say what would settle it.

Do not run the same command again without a reason to expect another result. Do not edit a file, upgrade a package, sign in anywhere or deploy before I agree. Leave secrets out of anything you show me.`,
      },
      new_app: {
        label: 'Create a new app',
        prompt: `Create a new Next.js app with Upwind, a Next.js deployment adapter (https://github.com/arkorlab/upwind). Ask me for its name first.

1. Read ${DOCS}/get-started/quick-start.md. Node.js must be 24.10 or later; if it is not, stop and tell me.
2. Run \`npm create upwind@latest <name>\`, or the same with the package manager I use. Do not create it inside an existing app, or over a directory that has files in it.
3. Start its \`dev\` script, wait until \`/__upwind/health\` on that port answers 200, open the page, and stop the server.
4. Run its \`build\` script, then \`upwind preview --check\`.
5. Tell me what was created, the versions installed, and what each step printed that I should know.

Do not sign in anywhere or deploy.`,
      },
    },
    repositoryLabel: 'Your app’s GitHub repository (optional)',
    repositoryHint:
      'Not Upwind’s. It is added to the prompt below and to the links that open an agent. This page fetches nothing from it and sends it nowhere else.',
    repositoryInvalid:
      'Write it as `owner/name`, or paste its GitHub address. The prompt leaves it out until then.',
    repositoryUpwind:
      'That is Upwind’s own repository. Name your app’s, or leave this empty. The prompt leaves it out.',
    repositoryLine:
      'My app is the GitHub repository {repository}. If the code in this workspace is not that repository, tell me before you do anything else.',
    promptLabel: 'The prompt',
    copyPrompt: 'Copy prompt',
    copied: 'Copied',
    copyFailed: 'Not copied: copy the selected text',
    openIn: 'Open in',
    openInNote:
      'A link opens the agent’s site or app with this prompt filled in, and nothing runs until you send it. Codex needs its desktop app. If nothing opens, copy the prompt.',
    commandLabel: 'Or run it yourself',
    commandNote:
      'In your app’s directory, with Node.js 24.10 or later. It prints what would change and writes nothing. It sends anonymous usage data unless `UPWIND_TELEMETRY_DISABLED=1` is set.',
    newAppCommandNote:
      'With Node.js 24.10 or later. It sends anonymous usage data unless `UPWIND_TELEMETRY_DISABLED=1` is set.',
    copyCommand: 'Copy command',
    skill: 'What the agent will follow: SKILL.md',
    more: 'Use Upwind with coding agents',
  },
  bundle: {
    title: 'What a build writes',
    body: 'Next.js calls the adapter through its own Adapter API — `modifyConfig` before the build, `onBuildComplete` after it — and everything a deployment needs is written under one directory, `.arkor/`.',
    items: [
      {
        term: '`bundle.json`',
        description:
          'Entrypoints, prerenders, routing tables, header rules, cache-life profiles: what to serve, and what may be served out of storage rather than by a Function.',
      },
      {
        term: 'Blobs, by content',
        description:
          'Every prerendered shell and static file addressed by the hash of what is in it, so a deployment that changed one page ships one blob.',
      },
      {
        term: 'The `app` Function',
        description:
          'The application’s own code, bundled with its pages, route handlers and cache.',
      },
      {
        term: 'The `middleware` Function',
        description:
          'The project’s `proxy.ts`, built on its own, so a request that only needs a rewrite never wakes the application.',
      },
    ],
    note: 'The adapter makes no service calls, and no build needs an account to produce a bundle.',
  },
  dev: {
    title: 'Development, with the front door in place',
    body: 'A deployment has an edge in front of it, and the platform’s own paths are the edge’s to answer. Under `next dev` there is no edge. `upwind dev` is that front door locally: it holds the port, answers its own paths, and hands every other request to the project’s own Next.js — the same dev bundler, the same HMR, the same error overlay.',
    endpoints: [
      {
        term: '`/__upwind`',
        description:
          'What this run is: the versions, the address, the project directory, the adapter it named.',
      },
      {
        term: '`/__upwind/health`',
        description: '`200` once Next.js is ready, `503` while it is starting.',
      },
    ],
    note: 'Both are answered by the front door rather than by the application, which is why they answer while the application is still compiling — and while a compile of it is failing.',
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
  footer: {
    builtWith:
      'Upwind is made by Arkor. This site is a Next.js application, built by `upwind build` and hosted on Arkor.',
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
