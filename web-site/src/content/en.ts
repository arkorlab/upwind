import { INSPECT_PROMPT, TRY_PROMPT } from './check.ts';
import type { Copy } from './copy.ts';

const DOCS = 'https://upwind.surf/docs';
const SKILL = 'https://upwind.surf/SKILL.md';

/*
 * The prompts for a coding agent. Each is read by an agent that sees nothing else of this page, and
 * by the reader first: it says what to run, what not to touch and what to report. How to run it is the
 * Agent Skill's to say (`public/SKILL.md`). The first tries Upwind on a copy of the app; the four after
 * it begin with the diagnosis, which writes nothing.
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
    title: 'Upwind — The open-source Next.js adapter',
    description:
      'Upwind is the open-source Next.js adapter. Deploy your existing Next.js app to Cloudflare Workers or your own Node.js server, and keep your next build, Cache Components and Partial Prerendering.',
    siteName: 'Upwind',
    ogImageAlt: 'Upwind — a Next.js deployment adapter and the runtime that serves what it builds',
  },
  nav: {
    skipToContent: 'Skip to content',
    docs: 'Docs',
    repository: 'GitHub',
    stars: '{count} stars',
    npm: 'npm',
  },
  hero: {
    title: ['The open-source', 'Next.js adapter.'],
    body: [
      'Deploy your existing Next.js app to Cloudflare Workers or Node.js.',
      'Keep your `next build`, Cache Components and streaming.',
    ],
    builtOn: 'Built on the official Next.js Adapter API.',
    badge: 'Tested daily against Next.js’s official test suite',
  },
  why: {
    title: 'Why Upwind?',
    items: {
      build: {
        term: 'Your own `next build`',
        description:
          'Upwind takes its output through the official Next.js Adapter API. No fork and no reimplementation.',
      },
      plain: {
        term: 'Deploy plain Next.js as it is',
        description: 'No code to rewrite. Removing Upwind is one small diff.',
      },
      cache: {
        term: 'Cache Components and PPR',
        description: '`"use cache"`, streaming and revalidation by tag work on Workers.',
      },
      hosts: {
        term: 'No vendor lock-in',
        description:
          'Build the same Next.js app for Cloudflare Workers or, with `upwind build --target=node`, for a Node.js server.',
      },
    },
    compare: 'See the three side by side',
    fromOpennext: 'Moving from OpenNext',
  },
  proof: {
    title: 'Compared with OpenNext and vinext, under the same conditions.',
    body: 'One app with Cache Components, built with each tool and served locally on {date}.',
    check: 'Check',
    checks: {
      shell: 'Static shell arrives first',
      stream: 'Dynamic content streams',
      cache: '`"use cache"` holds',
      revalidate: 'Revalidation by tag',
    },
    pass: 'pass',
    fail: 'fail',
    legend:
      '“fail” means the check did not pass under these conditions, not that the tool lacks the feature. On a plain app with a static page, a cookie-dependent page and an Open Graph image, all three passed every check.',
    notedPass: 'Only with a setting that OpenNext’s setup guide does not mention.',
    notedFail: 'vinext renders the shell on request, not in the build.',
    report: 'See details',
    daily: {
      title: 'Tested nightly.',
      body: 'Next.js’s own deployment tests run against Upwind every night, on Cloudflare’s runtime and on Node.js. Each Next.js release in the supported range is built every day.',
      runs: 'See the runs',
    },
  },
  agent: {
    goals: {
      try_app: {
        label: 'Try it on my app',
        summary:
          'Installs, builds and checks a temporary copy of your app. You get what worked, what failed and what was not tested. Your project stays as it is.',
        prompt: TRY_PROMPT.en,
      },
      check_app: {
        label: 'Check without building',
        summary:
          'Reads your app and stops. You get the proposed changes, the blockers and what still needs testing.',
        prompt: INSPECT_PROMPT.en,
      },
      keep_vercel: {
        label: 'Try it and keep Vercel',
        summary:
          'Checks what building for Workers would take while Vercel keeps deploying. You get a report before anything changes.',
        prompt: `My Next.js app is deployed on Vercel and must keep deploying there. Check what it would take to also build it for Cloudflare Workers with Upwind, a Next.js deployment adapter (https://github.com/arkorlab/upwind).

${CHECK}
3. Read ${DOCS}/deploy/vercel.md and show me the \`next.config\` change that names Upwind's adapter everywhere but on Vercel.
4. List the Vercel features the app uses, such as storage, cron jobs or \`vercel.json\` settings, and what each would need on Cloudflare.

Leave \`vercel.json\`, \`.vercel/\` and the Vercel project's settings as they are. ${LIMITS}`,
      },
      opennext: {
        label: 'Move from OpenNext',
        summary:
          'Checks whether the app can move from OpenNext. You get each `getCloudflareContext` call and binding with what replaces it, and the running deployment stays as it is.',
        prompt: `My Next.js app runs on Cloudflare with OpenNext. Check whether it can move to Upwind, a Next.js deployment adapter (https://github.com/arkorlab/upwind).

${CHECK}
3. List every call of \`getCloudflareContext\` in the app and what replaces it, and every binding of the Wrangler configuration with how the output marks it: ready, manual, not supported or not needed.
4. Tell me which parts of the OpenNext setup would become unused. Do not remove them.

Leave the deployment that runs now as it is. ${LIMITS}`,
      },
      cache_components: {
        label: 'Use Cache Components',
        summary:
          'Reads where your app uses Cache Components. You get what invalidates each entry, and how to test an invalidation.',
        prompt: `I want to use Next.js Cache Components in my app and run it on Cloudflare Workers with Upwind, a Next.js deployment adapter (https://github.com/arkorlab/upwind).

${CHECK}
3. Read ${DOCS}/concepts/caching.md. Tell me whether \`cacheComponents\` is on in the app's \`next.config\`, where the app uses \`"use cache"\`, \`cacheLife\` and \`cacheTag\`, and what invalidates each entry.
4. Say how you would test an invalidation: a page that answers 200 does not show that it changes after \`revalidateTag\` or \`updateTag\`.

${LIMITS}`,
      },
      debug: {
        label: 'Look into an error',
        summary:
          'Reproduces the failure once and looks it up. You get the cause, what shows it and the smallest fix.',
        prompt: `Something fails in my Next.js app that uses Upwind, a Next.js deployment adapter (https://github.com/arkorlab/upwind). Find the cause. If I have not told you which command or page fails, and how, ask me first.

1. Work on my own app, not on a clone of Upwind's repository. Reproduce the failure once and keep the whole output.
2. Look for the message in ${DOCS}/resources/troubleshooting.md.
3. Check the installed versions of Node.js, \`next\`, \`upwind\` and \`@stayingupwind/adapter\`. The last two must be the same.
4. Tell me the cause and what shows it, then the smallest fix. If you are not sure, say so and say what would settle it.

Do not run the same command again without a reason to expect another result. Do not edit a file, upgrade a package, sign in anywhere or deploy before I agree. Leave secrets out of anything you show me.`,
      },
      new_app: {
        label: 'Create a new app',
        summary: 'Asks for a name, then creates a new Next.js app with Upwind.',
        prompt: `Create a new Next.js app with Upwind, a Next.js deployment adapter (https://github.com/arkorlab/upwind). Ask me for its name first.

1. Read ${DOCS}/get-started/quick-start.md. Node.js must be 24.10 or later; if it is not, stop and tell me.
2. Run \`npm create upwind@latest <name>\`, or the same with the package manager I use. Do not create it inside an existing app, or over a directory that has files in it.
3. Start its \`dev\` script, wait until \`/__upwind/health\` on that port answers 200, open the page, and stop the server.
4. Run its \`build\` script, then \`upwind preview --check\`.
5. Tell me what was created, the versions installed, and what each step printed that I should know.

Do not sign in anywhere or deploy.`,
      },
    },
    title: 'Let your agents handle everything.',
    choose: 'What the agent should do',
    copyPrompt: 'Copy prompt',
    promptCopied: 'Prompt copied',
    copied: 'Use it with your app open.',
    copyFailed: 'Not copied. Select the prompt and copy it.',
    showPrompt: 'Show the prompt',
    guide: 'Read the guide',
    allAgents: 'Read how to use Upwind with a coding agent',
    copyCommand: 'Copy',
    commandFailed: 'Not copied. The command is selected: copy it from there.',
    commandCopied: 'Copied',
  },
  supported: {
    title: 'Is your app supported?',
    note: 'Run it in your app’s directory, in bash or zsh, with Node.js 24.10 or later. npx starts in an empty directory, so the app’s `.npmrc` does not choose what is downloaded. It writes nothing to the app, and sends anonymous usage data unless `UPWIND_TELEMETRY_DISABLED=1` is set.',
    groups: { next: 'Next.js', platform: 'Storage and services', languages: 'Other languages' },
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
    conditions: {
      images: 'transforms with one line of config',
      database: 'new per project',
      kv: 'new per project',
      blob: 'new per project',
    },
    clients: 'Considering Upwind for client work?',
    more: 'Everything Upwind supports',
  },
  commands: {
    title: 'Or do it by hand.',
    items: {
      dev: 'Your own Next.js dev server, with a D1 database, KV and R2 that work on your laptop.',
      build: 'Your own `next build` with the adapter plugged in. No account, no credentials.',
      preview: 'Serves the build on your machine the way a deployment would.',
      deploy:
        'Puts it on your Cloudflare account. The site switches over once the new deployment answers, and `upwind rollback` goes back.',
    },
    reference: 'CLI reference',
    hosts: 'Building a hosting platform?',
  },
  open: {
    title: '100% open-source.',
    body: 'If you like Upwind, give it a star. It helps other developers find it.',
    star: 'Star on GitHub',
    contributing: 'Contribute',
    issues: 'Report a bug',
    releases: 'Release status',
    packages: 'Packages',
    licence: { label: 'Licence', conjunction: 'or' },
  },
  start: {
    title: 'Start deploying your app today.',
    newApp: 'Create a new Next.js app and deploy it to Cloudflare Workers with Upwind.',
    print: 'Katsushika Hokusai, The Great Wave off Kanagawa, c. 1830–32. The Met, Open Access.',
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
    existingApp: 'Try it on an existing app',
    troubleshooting: 'Troubleshooting',
  },
} satisfies Copy;
