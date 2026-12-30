import path from 'node:path';

import { NO_CREDENTIALS } from './credentials.ts';
import { isHostBound } from './env.ts';

/**
 * What `upwind deploy` can refuse before it builds: everything a deploy would stop on later that the
 * project and the environment already say — no token for a deploy that needs one, an adapter that
 * is missing or of another version, settings no deploy could use, a secret `deploy.secrets` names
 * that nothing sets. A build takes minutes; each of these takes none, and was found after it.
 *
 * Each is said the same way, on stderr: what is wrong, that nothing was built or changed and
 * whatever is live stays live, how to fix it, and the command to run again. A token is never asked
 * for or printed: where there is neither one nor a login of `cf` or Wrangler, the person is told to
 * log in with one of those, or pointed at Cloudflare's own guide to making a token and told to set
 * it in the environment — where `takeCredentials` reads it, and from where it never reaches the
 * project's configuration or its build.
 */

/** Cloudflare's own guide to making an API token. */
export const TOKEN_GUIDE =
  'https://developers.cloudflare.com/fundamentals/api/get-started/create-token/';
/** The permissions a deploy's token needs, as Upwind's documentation lists them. */
export const PERMISSIONS_DOC = 'https://upwind.surf/docs/deploy/cloudflare#create-an-api-token';

/** The stage a refusal of the project's own settings is reported at. */
const REFUSED = 'refused-before-build';

/** One reason a deploy stops before it builds, and how to fix it. */
export interface Refusal {
  /** A word of this CLI's own for it, never anything the project said: for the summary. */
  readonly stage: string;
  readonly problem: string;
  readonly fix: string;
}

/** What a deploy's mode is, as its flags give it, and the project and files it was given. */
export interface DeployMode {
  readonly dryRun: boolean;
  readonly buildOnly: boolean;
  readonly prebuilt: boolean;
  readonly staticAssets?: true | undefined;
  readonly projectDir?: string | undefined;
  readonly envFiles?: readonly string[] | undefined;
  /** The build is webpack's: a run without the flag builds with Turbopack, which is another build. */
  readonly webpack?: boolean | undefined;
}

/** A single quote inside single quotes, as a POSIX shell is given one. */
const ESCAPED_QUOTE = String.raw`'\''`;
/** A word a POSIX shell takes as it is: no quotes needed. */
const PLAIN_WORD = /^[\w+,./:=@-]+$/u;

/**
 * A path as a shell is given it: from the current directory where it is under it, whole where it is
 * not, quoted where a shell would split it, and never read as an option.
 */
function pathWord(file: string, cwd: string): string {
  const relative = path.relative(cwd, file);
  let shown = relative.startsWith('..') ? file : relative;
  if (shown === '') {
    shown = '.';
  }
  const safe = shown.startsWith('-') ? `./${shown}` : shown;
  if (PLAIN_WORD.test(safe)) {
    return safe;
  }
  const quoted = safe.replaceAll("'", () => ESCAPED_QUOTE);
  return `'${quoted}'`;
}

/**
 * The command that runs the same deploy again: in the mode it was asked for, of the same project,
 * with the same bundler and the same env files, and nothing else that was typed — no message, no
 * value of another option.
 */
export function rerunCommand(mode: DeployMode, cwd = process.cwd()): string {
  return deployCommand(mode, cwd, [
    ...(mode.dryRun ? ['--dry-run'] : []),
    ...(mode.buildOnly ? ['--build-only'] : []),
    ...(mode.prebuilt ? ['--prebuilt'] : []),
  ]);
}

function deployCommand(mode: DeployMode, cwd: string, flags: readonly string[]): string {
  const directory =
    mode.projectDir === undefined || path.resolve(mode.projectDir) === path.resolve(cwd)
      ? []
      : [pathWord(mode.projectDir, cwd)];
  const site = mode.staticAssets === true ? ['--static-assets'] : [];
  // Kept in every command this names: without it the run builds with Turbopack, which fails a
  // project whose `next.config` has a `webpack` function and no `turbopack` settings.
  const bundler = mode.webpack === true ? ['--webpack'] : [];
  const files = (mode.envFiles ?? []).flatMap((file) => ['--env-file', pathWord(file, cwd)]);
  return ['upwind deploy', ...directory, ...site, ...flags, ...bundler, ...files].join(' ');
}

/** No token and no login, where the deploy has to reach the account. */
export function missingToken(): Refusal {
  return {
    stage: 'no-credentials',
    problem: `${NO_CREDENTIALS}, and a deploy reaches your Cloudflare account with one of them`,
    fix: `log in with \`cf auth login\` or \`wrangler login\`; or make an API token (${TOKEN_GUIDE}) with the permissions upwind deploy needs (${PERMISSIONS_DOC}), and set CLOUDFLARE_API_TOKEN in this shell's environment or your CI's secrets — never in upwind.config.ts or the repository`,
  };
}

/** The project's settings could not be read: no adapter, an adapter of another version, a bad name. */
export function unreadSettings(detail: string): Refusal {
  const version = /install the same version of both|install matching upwind packages/u.test(detail);
  return {
    stage: version ? 'adapter-mismatch' : REFUSED,
    problem: detail,
    fix: version
      ? 'install `upwind` and `@stayingupwind/adapter` at the same version, with the project’s package manager'
      : 'fix what the message names in the project, then run it again',
  };
}

/** A secret `deploy.secrets` or an `--env-file` gives that no Function can be given. */
export function unusableSecrets(detail: string): Refusal {
  return {
    stage: REFUSED,
    problem: detail,
    fix: 'set each name deploy.secrets lists in the environment or an --env-file, with a value a Worker variable can hold',
  };
}

/** A binding of `deploy.bindings` that cannot be bound as it is written. */
export function unusableBinding(problem: string, file = 'upwind.config.ts'): Refusal {
  return { stage: REFUSED, problem, fix: `change deploy.bindings in ${file}` };
}

/** What of the settings alone no deploy could use; none where nothing is wrong. */
export function settingsRefusals(settings: {
  readonly workersDev: boolean;
  readonly hostnames: readonly string[];
  readonly storage: readonly { readonly name: string }[];
  readonly file: string | undefined;
}): Refusal[] {
  const file = settings.file ?? 'upwind.config.ts';
  const refusals: Refusal[] = [];
  if (!settings.workersDev && settings.hostnames.length === 0) {
    refusals.push({
      stage: REFUSED,
      problem:
        'deploy.workersDev is false and deploy.hostnames names nothing, so nothing would reach the edge',
      fix: `set deploy.workersDev to true, or list the hostnames the site is reached on in deploy.hostnames, in ${file}`,
    });
  }
  const taken = settings.storage.map(({ name }) => name).filter((name) => isHostBound(name));
  if (taken.length > 0) {
    refusals.push({
      stage: REFUSED,
      problem: `deploy.storage names ${taken.join(', ')}, which the host binds in every Function itself`,
      fix: `give the storage another name in ${file}`,
    });
  }
  return refusals;
}

/**
 * Say why a deploy stopped before it built, and that nothing changed: what is wrong, how to fix each,
 * and what to run again.
 */
export function reportRefusals(refusals: readonly Refusal[], mode: DeployMode): void {
  const lines = [
    `upwind: the deploy stopped before building: nothing was built, nothing on the account changed, and whatever is live stays live.`,
  ];
  for (const refusal of refusals) {
    lines.push(`  - ${refusal.problem}`, `    fix: ${refusal.fix}`);
  }
  lines.push(`  then run: ${rerunCommand(mode)}`);
  if (!mode.dryRun && refusals.some((refusal) => refusal.stage === 'no-credentials')) {
    const plan = deployCommand(mode, process.cwd(), ['--dry-run']);
    lines.push(`  to see the plan without an account: ${plan}`);
  }
  console.error(lines.join('\n'));
}
