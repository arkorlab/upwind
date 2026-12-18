import { type OptionSpec, optionSections } from '../../upwind/src/help/options.ts';
import { type HelpPage, renderPage, type Style, styleFor } from '../../upwind/src/help/render.ts';

/**
 * What `create-upwind --help` prints: laid out by `upwind`'s own help renderer, which this bundles,
 * so that the first command someone runs and every one after it read the same way — what it is
 * for, how it is run, the ways it is most often run, then its options in groups.
 */

const PACKAGE_MANAGER = 'Package manager';

/** Every option `create-upwind` takes, as its help shows them. */
export const CREATE_OPTIONS: readonly OptionSpec[] = [
  { long: 'skip-install', description: 'Write the app, and install nothing' },
  {
    long: 'git',
    negatable: true,
    description: 'Create a Git repo with a first commit',
    default: 'on',
  },
  {
    long: 'agents-md',
    negatable: true,
    description: 'Write AGENTS.md, for coding agents',
    default: 'on',
  },
  { long: 'use-npm', description: 'Install with npm', group: PACKAGE_MANAGER },
  { long: 'use-pnpm', description: 'Install with pnpm', group: PACKAGE_MANAGER },
  { long: 'use-yarn', description: 'Install with Yarn', group: PACKAGE_MANAGER },
  { long: 'use-bun', description: 'Install with Bun', group: PACKAGE_MANAGER },
  {
    long: 'telemetry',
    negatable: true,
    description: 'Send anonymous usage data',
    default: 'on',
  },
];

const DOCS = 'https://www.stayingupwind.com/docs/reference/create-upwind';

export function createPage(): HelpPage {
  return {
    description: 'Create a Next.js app, set up to run, build and deploy with upwind.',
    usage: ['pnpm create upwind [directory] [options]'],
    examples: [
      { term: 'pnpm create upwind', description: 'Ask for a name, then create it' },
      { term: 'pnpm create upwind my-app', description: 'Create the app in my-app' },
      { term: 'pnpm create upwind my-app --skip-install', description: 'Install nothing' },
    ],
    sections: [
      ...optionSections(CREATE_OPTIONS),
      {
        title: 'Environment variables',
        rows: [
          { term: 'UPWIND_TELEMETRY_DISABLED', description: 'Set to 1 to send no usage data' },
          { term: 'DO_NOT_TRACK', description: 'Set to 1 to send no usage data' },
        ],
      },
    ],
    footer: [
      'Without a --use-* option, it installs with the package manager that started it.',
      `Docs: ${DOCS}`,
    ],
  };
}

/** The help, in the style given. */
export function renderCreateHelp(style: Style): string {
  return renderPage(createPage(), style);
}

/** The help, styled for this process's stdout and environment. */
export function createHelpText(): string {
  return renderCreateHelp(styleFor(process.stdout, process.env));
}
