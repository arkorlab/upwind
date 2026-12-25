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
    title: ['Next.js on', 'Cloudflare', 'Workers.'],
    body: 'Upwind is the open-source Next.js adapter. Ask your coding agent what would change in your app. The first check edits nothing and needs no Cloudflare account.',
    copyPrompt: 'Copy prompt for my agent',
    copied: 'Copied. Paste it into your agent with your app open.',
    copyFailed: 'Not copied. Select the prompt below and copy it.',
    readPrompt: 'Read the prompt',
    cli: 'Use the CLI',
  },
  handoff: {
    ask: {
      title: 'Ask your agent.',
      body: 'One prompt. Your agent reads your app, runs the read-only diagnosis and stops.',
      promptLabel: 'The prompt',
      openIn: 'Open in',
      openInNote:
        'A link opens that agent with the prompt filled in. Nothing runs until you send it. Codex needs its desktop app.',
      repositoryLabel: 'Your app’s GitHub repository (optional)',
      repositoryHint:
        'Not Upwind’s. It is added to the prompt and to the links that open an agent. This page fetches nothing from it and sends it nowhere else.',
      repositoryInvalid:
        'Write it as `owner/name`, or paste its GitHub address. The prompt leaves it out until then.',
      repositoryUpwind:
        'That is Upwind’s own repository. Name your app’s, or leave this empty. The prompt leaves it out.',
      repositoryLine:
        'My app is the GitHub repository {repository}. If the code in this workspace is not that repository, tell me before you do anything else.',
      skill: 'What the agent follows: SKILL.md',
    },
    reply: {
      title: 'Read the reply.',
      body: 'The answer comes back in your agent, not on this site. It has four parts.',
      caption: 'The shape of a reply, not a real one',
      rows: [
        {
          term: 'Versions',
          description: 'The Next.js and Node.js it found, and whether Upwind supports them.',
        },
        { term: 'Changes', description: 'What would change, file by file.' },
        { term: 'Left to you', description: 'The steps no command does for you.' },
        { term: 'Not checked', description: 'What it could not verify.' },
      ],
    },
    decide: {
      title: 'Then you decide.',
      body: 'Nothing has changed yet. Pick what happens next, or stop here.',
      options: {
        copy: 'Try it in a disposable copy',
        vercel: 'Keep Vercel live and try Workers',
        deploy: 'Deploy to your own Cloudflare account',
        compare: 'Compare with OpenNext and vinext',
      },
    },
    goals: {
      title: 'Start somewhere else.',
      body: 'Each prompt is written for one job and says where to stop.',
      guide: 'Read the guide',
    },
    why: {
      title: 'No fork. No rewrite.',
      body: 'Your app stays plain Next.js.',
      items: {
        build: {
          term: 'Your own `next build`',
          description:
            'Upwind plugs into the official Next.js Adapter API. Nothing in your pages imports it.',
        },
        cache: {
          term: 'Cache Components',
          description:
            '`use cache` and tag revalidation run on Workers. The guide has an app that proves it.',
        },
        account: {
          term: 'Your own account',
          description:
            'Deploy to a Cloudflare account that belongs to you, or to a Node.js server.',
        },
        leave: {
          term: 'One diff to leave',
          description: 'Two scripts, two devDependencies and the adapter line.',
        },
      },
    },
  },
  agent: {
    goals: {
      check_app: {
        label: 'Check my existing app',
        prompt: `Check what would change if my existing Next.js app ran on Cloudflare Workers with Upwind, an open-source Next.js adapter (https://github.com/arkorlab/upwind). Diagnose only.

${CHECK}

${LIMITS}`,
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
    copyPrompt: 'Copy prompt',
    copied: 'Copied',
    copyFailed: 'Not copied',
    copyCommand: 'Copy',
    commandCopied: 'Copied',
  },
  commands: {
    title: 'Or do it by hand.',
    body: 'The check is one command. After it, four more, each your own Next.js with one thing added.',
    checkLabel: 'Check an existing app',
    checkNote:
      'In your app’s directory, with Node.js 24.10 or later. It writes nothing. It sends anonymous usage data unless `UPWIND_TELEMETRY_DISABLED=1` is set.',
    items: {
      dev: 'Your own Next.js dev server, with a D1 database, KV and R2 that work on your laptop.',
      build: 'Your own `next build` with the adapter plugged in. No account, no credentials.',
      preview: 'Serves the build on your machine the way a deployment would.',
      deploy:
        'Puts it on your Cloudflare account. The site switches over once the new deployment answers, and `upwind rollback` goes back.',
    },
    reference: 'CLI reference',
  },
  serves: {
    title: 'What it serves.',
    body: 'One bundle per build, whatever your app is made of.',
    items: {
      app_router: 'App Router',
      pages_router: 'Pages Router',
      cache_components: 'Cache Components',
      images: '`next/image`',
      proxy: '`proxy.ts`',
      og: '`next/og`',
      static_export: 'Static export',
      websockets: 'WebSockets',
      scheduled: 'Cron jobs',
      database: 'D1',
      kv: 'KV',
      blob: 'R2',
      auth: 'Better Auth',
      rust: 'Rust',
      go: 'Go',
    },
    rangeLabel: 'Next.js',
    more: 'Everything Upwind supports',
  },
  open: {
    title: 'Open source, before 1.0.',
    body: 'The bundle format can still change between releases. A build nobody here has seen is the most useful thing you can send.',
    star: 'Star on GitHub',
    contributing: 'Contribute',
    issues: 'Report a bug',
    releases: 'Release status',
    packages: 'Packages',
    licence: { label: 'Licence', conjunction: 'or', note: ', at your option' },
  },
  start: {
    title: 'See what would change.',
    body: 'Your agent checks your app and edits nothing. Starting fresh? One command writes a Next.js 16 app wired to Upwind.',
    newApp: 'New app',
    docs: 'Read the docs',
    mascot: 'Oddphin, the mascot of Arkor, which makes Upwind',
  },
  footer: {
    builtWith: 'This site is a Next.js application, built by `upwind build` and hosted on Arkor.',
    groups: { start: 'Start', deploy: 'Deploy', reference: 'Reference', project: 'Project' },
    docs: 'Docs',
    repository: 'GitHub',
    npm: 'npm',
    licence: 'Licence',
  },
  notFound: {
    title: 'Not here',
    body: 'There is no page at that address.',
    home: 'Back to the front page',
    docs: 'Documentation',
    existingApp: 'Check an existing app',
    troubleshooting: 'Troubleshooting',
  },
} satisfies Copy;
