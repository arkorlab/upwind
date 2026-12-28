import { DOCS_URL } from '@stayingupwind/telemetry';

import type { OptionSpec } from './help/options.ts';

/**
 * Every public command of `upwind`, as its help describes it: what it is for, how it is run, the
 * ways it is most often run, its options in groups, and the environment it reads. One definition,
 * which the help is rendered from (`help.ts`) and each command's parser reads its options with
 * (`command-args.ts`) — so that what a command's help says it takes and what it takes are the same
 * list.
 *
 * The words are for someone reading `--help` for the first time: what a thing does, in a line, and
 * nothing of how. How is the documentation's, which each page links to.
 */

const DOCS = 'https://upwind.surf/docs';

export interface VariableSpec {
  readonly name: string;
  readonly description: string;
  readonly note?: string | undefined;
  /** Left out of `--help`, for `--help-all`. */
  readonly advanced?: boolean | undefined;
}

export interface CommandSpec {
  readonly name: string;
  /** Another name the same command answers to. */
  readonly aliases?: readonly string[] | undefined;
  /** What it is, in the list of commands. */
  readonly summary: string;
  /** What it is for, in a sentence at the head of its page. */
  readonly description: string;
  readonly usage: readonly string[];
  readonly examples: readonly Example[];
  /** Examples `--help-all` shows after the others: of options `--help` leaves out. */
  readonly advancedExamples?: readonly Example[] | undefined;
  readonly options: readonly OptionSpec[];
  readonly environment?: readonly VariableSpec[] | undefined;
  /** Commands of its own, for one that has them. */
  readonly subcommands?: readonly (readonly [name: string, what: string])[] | undefined;
  /** Lines under the rest: what else to know, in a sentence each. */
  readonly notes?: readonly string[] | undefined;
  readonly docs: string;
}

/** A command line, and what it does. */
type Example = readonly [command: string, what: string];

/** Where `upwind --help` lists a command. */
export type CommandSection = 'Develop' | 'Deploy' | 'Project';

const TOKEN: VariableSpec = {
  name: 'CLOUDFLARE_API_TOKEN',
  description: 'API token for your Cloudflare account',
  note: 'or a cf or wrangler login',
};
const ACCOUNT: VariableSpec = {
  name: 'CLOUDFLARE_ACCOUNT_ID',
  description: 'Which account, where the token or login reaches more than one',
};
const ENV_FILE: OptionSpec = {
  long: 'env-file',
  value: 'file',
  description: 'Read secrets from a file',
  repeatable: true,
};
const PORT: OptionSpec = {
  long: 'port',
  short: 'p',
  value: 'port',
  description: 'Port to listen on',
  default: '$PORT or 3000',
};
const JSON_OUTPUT = 'Print the result as JSON on stdout';
const BUILD_OPTIONS = 'Build options';
/** The bundler of a build, on the two commands that build: the one option of `next build`'s they take. */
const WEBPACK: OptionSpec = {
  long: 'webpack',
  description: 'Build with webpack, as next build --webpack does',
};
const DEPLOYMENT_OPTIONS = 'Deployment options';

function docsOf(command: string): string {
  return `${DOCS}/reference/cli#upwind-${command}`;
}

export const COMMANDS: readonly (CommandSpec & { readonly section: CommandSection })[] = [
  {
    name: 'dev',
    section: 'Develop',
    summary: 'Start the development server',
    description: 'Run the Next.js development server with local Upwind bindings.',
    usage: ['upwind dev [directory] [options]'],
    examples: [
      ['upwind dev', 'Start on http://127.0.0.1:3000'],
      ['upwind dev -p 4000', 'Start on another port'],
    ],
    options: [
      PORT,
      {
        long: 'hostname',
        short: 'H',
        value: 'host',
        description: 'Hostname to listen on',
        default: '127.0.0.1',
      },
      {
        long: 'remote-ai',
        description: 'Run Workers AI bindings on your Cloudflare account',
        advanced: true,
      },
    ],
    notes: [
      'Next.js serves pages and /_next. Open /__upwind for Upwind status.',
      'Run `upwind build` then `upwind preview --check` to test on Workers locally.',
    ],
    docs: docsOf('dev'),
  },
  {
    name: 'build',
    section: 'Develop',
    summary: 'Build the app',
    description: 'Build your app with the deployment adapter.',
    usage: ['upwind build [directory] [options]'],
    examples: [
      ['upwind build', 'Write the deployment bundle to .arkor/'],
      ['upwind build --target node', 'Build a Node.js server instead'],
      ['upwind build --report', 'Build, and show what each part of it took'],
    ],
    options: [
      {
        long: 'target',
        value: 'target',
        description: 'What to build for: cloudflare or node',
        default: 'cloudflare',
      },
      WEBPACK,
      { long: 'report', description: 'Show the time, CPU and memory each part of the build took' },
      { long: 'json', description: JSON_OUTPUT },
    ],
    notes: ['To deploy a build later, make it with `upwind deploy --build-only`.'],
    docs: docsOf('build'),
  },
  {
    name: 'preview',
    section: 'Develop',
    summary: 'Serve the build locally, as it runs deployed',
    description: 'Serve your build on this machine, the way a deployment serves it.',
    usage: ['upwind preview [directory] [options]'],
    examples: [
      ['upwind preview', 'Serve the last build on http://localhost:3000'],
      ['upwind preview --check', 'Request every route and file once, then exit'],
    ],
    options: [
      PORT,
      { long: 'check', description: 'Request every route and file once, then exit' },
      ENV_FILE,
      {
        long: 'crons',
        description: "Run the build's cron jobs on their schedules",
        advanced: true,
      },
      { long: 'json', description: 'Print the --check result as JSON on stdout', advanced: true },
    ],
    advancedExamples: [['upwind preview --check --json', 'Print the check as JSON']],
    notes: [
      'It builds nothing: run `upwind build` first. With --check, it listens on any free port.',
    ],
    docs: docsOf('preview'),
  },
  {
    name: 'inspect',
    section: 'Develop',
    summary: 'Show how the build serves one path',
    description:
      "Show how your build serves one path: its status, caching and the edge's decision.",
    usage: ['upwind inspect <path> [directory] [options]'],
    examples: [
      ['upwind inspect /', 'Inspect the home page'],
      ['upwind inspect /blog --json', 'Print the result as JSON'],
    ],
    options: [
      { long: 'json', description: JSON_OUTPUT },
      { ...ENV_FILE, advanced: true },
    ],
    docs: docsOf('inspect'),
  },
  {
    name: 'start',
    section: 'Develop',
    summary: 'Serve a Node.js build',
    description: 'Serve a build made with `upwind build --target node`, with Node.js.',
    usage: ['upwind start [directory] [options]'],
    examples: [['upwind start', 'Serve the Node.js build on port 3000']],
    options: [
      PORT,
      {
        long: 'hostname',
        short: 'H',
        value: 'host',
        description: 'Hostname to listen on',
        default: '0.0.0.0',
      },
      { ...ENV_FILE, description: 'Load variables from a file' },
      {
        long: 'origin',
        value: 'url',
        description: 'Your public origin, behind a proxy',
        advanced: true,
      },
      {
        long: 'cache-dir',
        value: 'dir',
        description: 'Where the persistent cache is kept',
        advanced: true,
      },
      {
        long: 'keepAliveTimeout',
        value: 'ms',
        description: 'Idle connection timeout',
        default: "Node.js's",
        advanced: true,
      },
    ],
    environment: [
      { name: 'PORT', description: 'Port to listen on, where -p is not given' },
      {
        name: 'UPWIND_NODE_HOSTNAME',
        description: 'Hostname to listen on, where -H is not given',
        advanced: true,
      },
    ],
    docs: docsOf('start'),
  },
  {
    name: 'deploy',
    section: 'Deploy',
    summary: 'Build and deploy to your Cloudflare account',
    description: 'Build your app and deploy it to your Cloudflare account.',
    usage: ['upwind deploy [directory] [options]'],
    examples: [
      ['upwind deploy', 'Build and deploy this app'],
      ['upwind deploy --dry-run', 'Show what would change, and change nothing'],
    ],
    options: [
      { long: 'dry-run', description: 'Show the plan, and change nothing' },
      ENV_FILE,
      { long: 'message', value: 'text', description: 'Describe this deployment' },
      {
        long: 'build-only',
        description: 'Build for a later deploy, and stop',
        group: BUILD_OPTIONS,
        advanced: true,
      },
      {
        long: 'prebuilt',
        description: 'Deploy what --build-only built',
        group: BUILD_OPTIONS,
        advanced: true,
      },
      { ...WEBPACK, group: BUILD_OPTIONS, advanced: true },
      {
        long: 'keep',
        value: 'n',
        description: 'Earlier deployments to keep',
        default: 'deploy.keep or 5',
        group: DEPLOYMENT_OPTIONS,
        advanced: true,
      },
      {
        long: 'reset-cache-key',
        description: 'Give the runtime cache a new key',
        group: DEPLOYMENT_OPTIONS,
        advanced: true,
      },
      { long: 'json', description: JSON_OUTPUT, group: 'Output options', advanced: true },
    ],
    advancedExamples: [
      ['upwind deploy --build-only', 'Build in one CI step'],
      ['upwind deploy --prebuilt', 'Deploy that build in a later one'],
    ],
    environment: [
      TOKEN,
      ACCOUNT,
      {
        name: 'UPWIND_NO_STAR_PROMPT',
        description: 'Set to 1 to never be asked to star upwind on GitHub',
        advanced: true,
      },
    ],
    notes: ['Settings come from `deploy` in upwind.config.ts.'],
    docs: `${DOCS}/deploy/cloudflare`,
  },
  {
    name: 'deployments',
    section: 'Deploy',
    summary: "List the project's deployments",
    description: "List your project's deployments, and which one is live.",
    usage: ['upwind deployments [directory] [options]'],
    examples: [['upwind deployments', 'List the deployments, newest first']],
    options: [{ long: 'json', description: JSON_OUTPUT }],
    environment: [TOKEN, ACCOUNT],
    docs: docsOf('deployments'),
  },
  {
    name: 'rollback',
    section: 'Deploy',
    summary: 'Go back to an earlier deployment',
    description: 'Switch back to an earlier deployment, once it passes its checks.',
    usage: ['upwind rollback [directory] [options]'],
    examples: [
      ['upwind rollback', 'Go back to the one before the live one'],
      ['upwind rollback --to <deployment>', 'Go back to a listed deployment'],
    ],
    options: [
      {
        long: 'to',
        value: 'deployment',
        description: 'The deployment to go back to',
        default: 'the one before',
      },
      { ...ENV_FILE, description: 'Read CRON_SECRET from a file', advanced: true },
    ],
    environment: [TOKEN, ACCOUNT],
    docs: docsOf('rollback'),
  },
  {
    name: 'destroy',
    section: 'Deploy',
    summary: 'Delete everything a deploy made',
    description: 'Delete everything `upwind deploy` made for this project on your account.',
    usage: ['upwind destroy [directory] --yes [options]'],
    examples: [
      ['upwind destroy --yes', 'Delete all but deploy.storage'],
      ['upwind destroy --yes --include-storage', 'Delete deploy.storage too, with data'],
    ],
    options: [
      { long: 'yes', description: 'Confirm the deletion; nothing is deleted without it' },
      { long: 'include-storage', description: 'Also delete deploy.storage, with its data' },
    ],
    environment: [TOKEN, ACCOUNT],
    notes: ['What deploy.bindings refers to is never deleted.'],
    docs: docsOf('destroy'),
  },
  {
    name: 'try',
    section: 'Project',
    summary: 'Try upwind on a copy of your app',
    description: 'Try upwind on a copy of your app: set up, install, build and check, then report.',
    usage: ['upwind try [directory] [options]'],
    examples: [
      ['npx upwind@latest try', 'Try this app, and leave it as it is'],
      ['upwind try --path /blog/hello', 'Ask a page of its own, too'],
    ],
    options: [
      { long: 'path', value: 'path', description: 'Ask this page too', repeatable: true },
      { ...ENV_FILE, description: 'Give the copy the variables in a file' },
      { long: 'keep', description: 'Keep the copy, and say where it is' },
      { long: 'json', description: JSON_OUTPUT },
    ],
    notes: [
      'It copies the current commit, deploys nothing, and needs no account.',
      'A page given with --path has to be there: a 404 makes the app one that fails.',
    ],
    docs: docsOf('try'),
  },
  {
    name: 'migrate',
    section: 'Project',
    aliases: ['init'],
    summary: 'Set up an existing Next.js app',
    description: 'Set up an existing Next.js app for upwind, showing each change before making it.',
    usage: ['upwind migrate [directory] [options]'],
    examples: [
      ['npx upwind@latest migrate', 'Check this app; change it once you agree'],
      ['upwind migrate --dry-run', 'Show the changes, and write nothing'],
    ],
    options: [
      { long: 'dry-run', description: 'Show the changes, and write nothing' },
      { long: 'apply', description: 'Write the changes without asking' },
      { long: 'json', description: JSON_OUTPUT, advanced: true },
    ],
    notes: ['`upwind init` is the same command. For a new app, run `pnpm create upwind`.'],
    docs: docsOf('migrate'),
  },
  {
    name: 'telemetry',
    section: 'Project',
    summary: 'Show or change anonymous usage data',
    description: 'Show or change whether upwind sends anonymous usage data from this machine.',
    usage: ['upwind telemetry [status | enable | disable]'],
    examples: [
      ['upwind telemetry', 'Show whether it is on, and why'],
      ['upwind telemetry disable', 'Turn it off on this machine'],
    ],
    subcommands: [
      ['status', 'Show whether it is on, and why (the default)'],
      ['enable', 'Turn it on on this machine'],
      ['disable', 'Turn it off on this machine'],
    ],
    options: [],
    environment: [
      { name: 'UPWIND_TELEMETRY_DISABLED', description: 'Set to 1 to turn it off' },
      { name: 'DO_NOT_TRACK', description: 'Set to 1 to turn it off' },
      {
        name: 'UPWIND_TELEMETRY_DEBUG',
        description: 'Set to 1 to print events, not send them',
        advanced: true,
      },
    ],
    docs: DOCS_URL,
  },
];

/** A command by its name or an alias of it. */
export function commandOf(name: string): CommandSpec | undefined {
  return COMMANDS.find(
    (command) => command.name === name || (command.aliases?.includes(name) ?? false),
  );
}
