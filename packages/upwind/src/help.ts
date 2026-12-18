/**
 * What `upwind <command> --help` prints, and what a command that was not understood is told.
 *
 * A command's own help leads with what the command is for, then the few ways it is most often run,
 * then the options it takes — its own and none of another's. `upwind --help` keeps the list of every
 * command (`cli.ts`). A mistyped command or option is answered with the likeliest one meant and where
 * its help is, never with every command's text again: a page of usage under one wrong letter hides
 * the line that says what was wrong.
 *
 * Nothing typed is repeated back unless it reads as a word a command or an option could have been.
 * A value pasted in the wrong place — a token, a password — is the one thing a terminal's scrollback
 * and a CI log must not be handed again.
 */

/** Where every command is documented, by the anchor its heading has. */
const DOCS = 'https://www.stayingupwind.com/docs/reference/cli';

export interface CommandHelp {
  /** What the command is for, in one line. */
  readonly summary: string;
  readonly usage: readonly string[];
  /** The ways it is most often run, each with what it does. */
  readonly examples: readonly (readonly [command: string, what: string])[];
  /** Its options, each as its flags are written and what it does. */
  readonly options: readonly (readonly [flags: string, what: string])[];
  /** What else a run needs or reads, in a line or two. */
  readonly notes?: readonly string[] | undefined;
}

const HELP_OPTION = ['-h, --help', 'Print this'] as const;
const DIRECTORY_NOTE = '`directory` is the project; the current directory when none is given.';
const PORT_FLAG = '-p, --port <port>';
const ENV_FILE_FLAG = '--env-file <file>';
/** How short a word may be and still be matched to one meant: shorter ones match too much. */
const SHORTEST_MATCHED = 3;
/** Up to this long, a word is one edit from the one meant; longer, two. */
const SHORT_WORD = 4;

/** Every command's help, by its name. */
export const COMMAND_HELP: Readonly<Record<string, CommandHelp>> = {
  migrate: {
    summary: 'Make an existing Next.js app ready for upwind, saying first what it would change',
    usage: [
      'upwind migrate [directory] [--dry-run | --apply] [--json]',
      'upwind init — the same command',
    ],
    examples: [
      [
        'npx upwind@latest migrate',
        'Diagnose the app here, show the changes, and ask before writing',
      ],
      ['upwind migrate --dry-run', 'Diagnose and show the changes; write nothing'],
      ['upwind migrate --apply', 'Write the changes without asking, as a script would'],
    ],
    options: [
      ['--dry-run', 'Read and say; write nothing, install nothing, run nothing of the project'],
      ['--apply', 'Write the changes it shows, without asking'],
      ['--json', 'Print one JSON report on stdout; writes only with --apply'],
      HELP_OPTION,
    ],
    notes: [
      DIRECTORY_NOTE,
      'It changes package.json (upwind and @stayingupwind/adapter, the dev and build scripts), next.config and .gitignore — nothing else.',
      'New apps start with create-upwind instead: pnpm create upwind.',
    ],
  },
  dev: {
    summary: "Run the project's own Next.js development server behind upwind",
    usage: ['upwind dev [directory] [-p <port>] [-H <host>] [--remote-ai]'],
    examples: [
      ['upwind dev', 'Serve on http://127.0.0.1:3000, with /__upwind answered by upwind'],
      ['upwind dev -p 4000', 'Serve on another port'],
      ['upwind dev -H 0.0.0.0', 'Be reachable from other machines on the network'],
    ],
    options: [
      [PORT_FLAG, 'Port to listen on (default: $PORT, else 3000)'],
      ['-H, --hostname <host>', 'Hostname to bind (default: 127.0.0.1)'],
      ['--remote-ai', 'Run declared Workers AI bindings on your Cloudflare account'],
      HELP_OPTION,
    ],
    notes: [
      DIRECTORY_NOTE,
      'Requests for /__upwind are answered by upwind itself and never reach Next.js.',
    ],
  },
  build: {
    summary: "Run the project's own `next build` with the deployment adapter",
    usage: ['upwind build [directory] [--target <cloudflare|node>]'],
    examples: [
      ['upwind build', 'Write the deployment bundle under .arkor/'],
      ['upwind build --target=node', 'Write a native Node.js artifact under .arkor/node/'],
    ],
    options: [['--target <target>', '`cloudflare` (default) or native `node`'], HELP_OPTION],
    notes: [
      DIRECTORY_NOTE,
      'To deploy the same build later, build with `upwind deploy --build-only` instead: `upwind deploy --prebuilt` deploys only what that wrote.',
    ],
  },
  start: {
    summary: 'Serve the native Node.js artifact `upwind build --target=node` wrote',
    usage: ['upwind start [directory] [-p <port>] [-H <host>] [options]'],
    examples: [
      ['upwind build --target=node && upwind start', 'Build, then serve with Node.js'],
      ['upwind start --origin https://example.com', 'Name the public origin behind a proxy'],
    ],
    options: [
      [PORT_FLAG, 'Port to listen on (default: $PORT, else 3000)'],
      ['-H, --hostname <host>', 'Hostname to bind (default: $UPWIND_NODE_HOSTNAME, else 0.0.0.0)'],
      ['--origin <url>', 'Trusted public origin'],
      ['--cache-dir <dir>', 'Persistent cache directory'],
      ['--keepAliveTimeout <ms>', "Idle connection lifetime after an answer (default: Node.js's)"],
      [ENV_FILE_FLAG, 'Variables for the server; may repeat'],
      HELP_OPTION,
    ],
    notes: [DIRECTORY_NOTE, 'Needs no Cloudflare account or runtime.'],
  },
  preview: {
    summary: 'Serve the build `upwind build` wrote on this machine, as a deployment serves it',
    usage: ['upwind preview [directory] [-p <port>] [--check | --crons] [--env-file <file>]...'],
    examples: [
      ['upwind build && upwind preview', 'Build, then serve it at http://localhost:3000'],
      ['upwind preview --check', 'Ask every route, file and Function of the build once, and end'],
      ['upwind preview --check --json', 'The same, as one JSON object on stdout'],
    ],
    options: [
      [
        '-p, --port <port>',
        'Port to listen on (default: $PORT, else 3000; any free one for --check)',
      ],
      ['--check', 'Ask the build once and end, rather than serve it'],
      ['--json', 'With --check: print one JSON result on stdout, everything else on stderr'],
      ['--crons', "Fire the build's cron jobs on their schedules while it serves"],
      [ENV_FILE_FLAG, 'Secrets for the Functions; may repeat, a later file wins'],
      HELP_OPTION,
    ],
    notes: [
      DIRECTORY_NOTE,
      'It builds nothing, deploys nothing and listens on the loopback alone.',
    ],
  },
  inspect: {
    summary: 'Ask one path of the build served on this machine, and say how it was served',
    usage: ['upwind inspect <path> [directory] [--env-file <file>]... [--json]'],
    examples: [
      ['upwind inspect /', 'The home page, as an anonymous GET and as a browser navigation'],
      ['upwind inspect /blog/hello --json', 'The same for another path, as one JSON object'],
    ],
    options: [
      [ENV_FILE_FLAG, 'Secrets for the Functions; may repeat, a later file wins'],
      ['--json', 'Print one JSON result on stdout, everything else on stderr'],
      HELP_OPTION,
    ],
    notes: [
      '`path` is a path of the build `upwind build` wrote, from "/": never a URL, never followed.',
      "It says each answer's status, x-nextjs-cache, and the edge's decision, reason and cache source; what no header says is unknown.",
    ],
  },
  deploy: {
    summary: 'Build the project and deploy it to a Cloudflare account of your own',
    usage: ['upwind deploy [directory] [--dry-run] [--build-only | --prebuilt] [options]'],
    examples: [
      ['upwind deploy --dry-run', 'Build, then say what a deploy would change; changes nothing'],
      ['upwind deploy', 'Build and deploy; needs CLOUDFLARE_API_TOKEN'],
      ['upwind deploy --build-only', 'Build for a deploy in a job that holds no credentials'],
      ['upwind deploy --prebuilt', 'Deploy what --build-only built, without building again'],
      ['upwind deploy --dry-run --json', 'The plan as one JSON object on stdout'],
    ],
    options: [
      ['--dry-run', 'Say what a deploy would do and change nothing'],
      ['--build-only', 'Build for a deploy and stop'],
      ['--prebuilt', 'Deploy what --build-only built'],
      ['--json', 'Print one JSON result on stdout, everything else on stderr'],
      [ENV_FILE_FLAG, 'Secrets for every Function; may repeat, a later file wins'],
      ['--keep <n>', 'Deployments kept to roll back to (default: deploy.keep, else 5)'],
      ['--message <text>', 'What the deployment is noted as'],
      ['--reset-cache-key', 'Give the runtime cache a new key'],
      HELP_OPTION,
    ],
    notes: [
      DIRECTORY_NOTE,
      'Reads CLOUDFLARE_API_TOKEN, and CLOUDFLARE_ACCOUNT_ID where the token reaches more than one account, from the environment; the `deploy` settings from upwind.config.ts.',
    ],
  },
  deployments: {
    summary: "List the project's deployments on the account, and where each stands",
    usage: ['upwind deployments [directory] [--json]'],
    examples: [
      ['upwind deployments', 'The live deployment, those kept to roll back to, and the rest'],
      ['upwind deployments --json', 'The same, as one JSON object on stdout'],
    ],
    options: [['--json', 'Print one JSON result on stdout'], HELP_OPTION],
    notes: [DIRECTORY_NOTE, 'Reads CLOUDFLARE_API_TOKEN from the environment; changes nothing.'],
  },
  rollback: {
    summary: 'Give the edge back to an earlier deployment, once it passes its checks',
    usage: ['upwind rollback [directory] [--to <deployment>] [--env-file <file>]...'],
    examples: [
      ['upwind rollback', 'Go back to the newest deployment before the live one'],
      ['upwind rollback --to dpl_…', 'Go back to the one `upwind deployments` names'],
    ],
    options: [
      ['--to <deployment>', 'The deployment to go back to (default: the one before)'],
      [ENV_FILE_FLAG, 'Where CRON_SECRET is read from; may repeat'],
      HELP_OPTION,
    ],
    notes: [DIRECTORY_NOTE, 'Reads CLOUDFLARE_API_TOKEN from the environment.'],
  },
  destroy: {
    summary: 'Delete everything `upwind deploy` made for the project on the account',
    usage: ['upwind destroy [directory] --yes [--include-storage]'],
    examples: [
      ['upwind destroy --yes', "Delete the project's Workers and upwind's own stores"],
      [
        'upwind destroy --yes --include-storage',
        'And the storage deploy.storage made, with its data',
      ],
    ],
    options: [
      ['--yes', 'Delete everything a deploy made; nothing is deleted without it'],
      ['--include-storage', 'And the storage deploy.storage names, with its data'],
      HELP_OPTION,
    ],
    notes: [
      DIRECTORY_NOTE,
      'What deploy.bindings refers to is never deleted: it is the account’s, not the project’s.',
    ],
  },
};

/** Every command `suggestCommand` may name, beside those with help of their own. */
const OTHER_COMMANDS: readonly string[] = ['init', 'telemetry'];

function table(rows: readonly (readonly [string, string])[]): string[] {
  const width = Math.max(...rows.map(([left]) => left.length));
  return rows.map(([left, right]) => `  ${left.padEnd(width)}  ${right}`);
}

/** The anchor a command's heading has on the CLI reference. */
function docsOf(command: string): string {
  return `${DOCS}#upwind-${command}`;
}

/** What `upwind <command> --help` prints. */
export function commandHelp(command: string): string | undefined {
  const help = COMMAND_HELP[command];
  if (help === undefined) {
    return undefined;
  }
  const summary = help.summary.charAt(0).toLowerCase() + help.summary.slice(1);
  const lines = [
    `upwind ${command} — ${summary}`,
    '',
    'Usage',
    ...help.usage.map((usage) => `  ${usage}`),
    '',
    'Examples',
    ...table(help.examples),
    '',
    'Options',
    ...table(help.options),
  ];
  if (help.notes !== undefined && help.notes.length > 0) {
    lines.push('', ...help.notes);
  }
  lines.push('', `More: ${docsOf(command)}`, 'Every command: upwind --help');
  return lines.join('\n');
}

/** Every command `upwind` takes, in the order the usage lists them. */
export function commandNames(): readonly string[] {
  return [...Object.keys(COMMAND_HELP), ...OTHER_COMMANDS];
}

/**
 * How many single-character edits, or swaps of two neighbours, turn one word into the other: what a
 * typo is, as people make them.
 */
export function editDistance(a: string, b: string): number {
  // The first row and column are the lengths of the prefixes: that many insertions or deletions.
  const rows = Array.from({ length: a.length + 1 }, (_, i) => {
    const row = Array.from({ length: b.length + 1 }, () => 0);
    row[0] = i;
    return row;
  });
  rows[0] = Array.from({ length: b.length + 1 }, (_, j) => j);
  const at = (i: number, j: number): number => rows[i]?.[j] ?? Infinity;
  for (let i = 1; i <= a.length; i += 1) {
    const row = rows[i];
    if (row === undefined) {
      continue;
    }
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(at(i - 1, j) + 1, at(i, j - 1) + 1, at(i - 1, j - 1) + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, at(i - 2, j - 2) + 1);
      }
      row[j] = best;
    }
  }
  return at(a.length, b.length);
}

/** The one candidate the word most likely meant, or nothing where none is close or two are. */
export function closest(word: string, candidates: readonly string[]): string | undefined {
  const typed = word.toLowerCase();
  if (typed.length < SHORTEST_MATCHED) {
    return undefined;
  }
  const prefixed = candidates.filter((candidate) => candidate.startsWith(typed));
  if (prefixed.length === 1) {
    return prefixed[0];
  }
  const allowed = typed.length <= SHORT_WORD ? 1 : 2;
  const scored = candidates
    .map((candidate) => ({ candidate, distance: editDistance(typed, candidate) }))
    .filter(({ distance }) => distance <= allowed)
    .toSorted((a, b) => a.distance - b.distance);
  const [best, next] = scored;
  return best === undefined || next?.distance === best.distance ? undefined : best.candidate;
}

/** A word that reads as a command someone meant, and is safe to say back: no value hides in it. */
const COMMAND_WORD = /^[A-Za-z][A-Za-z-]{0,23}$/u;
/** An option as it is spelled, without its value. */
const OPTION_WORD = /^-{1,2}[A-Za-z][\w-]{0,31}$/u;

/**
 * What an unknown command is told: the likeliest one meant, and where to look. What was typed is
 * said back only where it is a word close to a command — a typo, which is then plainly no secret.
 */
export function unknownCommandMessage(typed: string): string {
  const meant = COMMAND_WORD.test(typed) ? closest(typed, commandNames()) : undefined;
  if (meant === undefined) {
    return 'that is not an upwind command. Run `upwind --help` to see every command.';
  }
  const usage = COMMAND_HELP[meant]?.usage[0];
  return [
    `\`${typed}\` is not an upwind command. Did you mean \`upwind ${meant}\`?`,
    ...(usage === undefined ? [] : [`  ${usage}`]),
    `Run \`upwind ${meant} --help\` for its examples and options.`,
  ].join('\n');
}

/** The flags a command takes, as its help spells them. */
function optionsOf(command: string): string[] {
  const help = COMMAND_HELP[command];
  if (help === undefined) {
    return [];
  }
  return help.options.flatMap(([flags]) => {
    return flags
      .split(',')
      .map((flag) => flag.trim().split(' ', 1)[0] ?? '')
      .filter((flag) => flag.startsWith('--'));
  });
}

interface ParseError {
  readonly code?: unknown;
  readonly message: string;
}

/**
 * What a command whose arguments were not understood is told: what was wrong, the option likeliest
 * meant where an option was not known, and the command's own help — never every command's.
 */
export function usageErrorMessage(command: string, error: ParseError): string {
  const help = `Run \`upwind ${command} --help\` for its examples and options.`;
  if (error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
    const typed = /^Unknown option '([^']*)'/u.exec(error.message)?.[1] ?? '';
    if (!OPTION_WORD.test(typed)) {
      return `\`upwind ${command}\` does not take that option.\n${help}`;
    }
    const meant = typed.startsWith('--') ? closest(typed, optionsOf(command)) : undefined;
    const suggestion = meant === undefined ? '' : ` Did you mean ${meant}?`;
    return `\`upwind ${command}\` does not take ${typed}.${suggestion}\n${help}`;
  }
  return `${error.message}\n${help}`;
}
