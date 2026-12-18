import { optionSections } from '../../upwind/src/help/options.ts';
import {
  type HelpPage,
  type HelpRow,
  renderPage,
  type Style,
  styleFor,
} from '../../upwind/src/help/render.ts';
import { COMMON_OPTIONS, CREATE_OPTIONS } from './args.ts';

/**
 * What `create-upwind --help` prints: laid out by `upwind`'s own help renderer, which this bundles,
 * so that the first command someone runs and every one after it read the same way — what it is
 * for, how it is run, the ways it is most often run, then its options in groups.
 */

const DOCS = 'https://www.stayingupwind.com/docs/reference/create-upwind';

const END_OF_OPTIONS: HelpRow = {
  term: '    --',
  description: 'End the options; the rest is the directory',
};

/**
 * `create-upwind --help`, or with `all` its `--help-all`: the advanced options too, and the ones
 * every run takes.
 */
export function createPage(all = false): HelpPage {
  const options = CREATE_OPTIONS.filter((option) => all || option.advanced !== true);
  const [common] = optionSections(COMMON_OPTIONS);
  return {
    description: 'Create a Next.js app, set up to run, build and deploy with upwind.',
    usage: ['pnpm create upwind [directory] [options]'],
    examples: [
      { term: 'pnpm create upwind', description: 'Ask for a name, then create it' },
      { term: 'pnpm create upwind my-app', description: 'Create the app in my-app' },
      { term: 'pnpm create upwind my-app --skip-install', description: 'Install nothing' },
    ],
    sections: [
      ...optionSections(options),
      {
        title: 'Environment variables',
        rows: [
          { term: 'UPWIND_TELEMETRY_DISABLED', description: 'Set to 1 to send no usage data' },
          { term: 'DO_NOT_TRACK', description: 'Set to 1 to send no usage data' },
        ],
      },
      ...(all ? [{ title: 'Other options', rows: [...(common?.rows ?? []), END_OF_OPTIONS] }] : []),
    ],
    footer: [
      'Without a --use-* option, it installs with the package manager that started it.',
      `Docs: ${DOCS}`,
      ...(all ? [] : ['All options: create-upwind --help-all']),
    ],
  };
}

/** The help, in the style given. */
export function renderCreateHelp(style: Style, all = false): string {
  return renderPage(createPage(all), style);
}

/** The help, styled for this process's stdout and environment. */
export function createHelpText(all = false): string {
  return renderCreateHelp(styleFor(process.stdout, process.env), all);
}
