import path from 'node:path';
import { parseArgs } from 'node:util';

import { deploymentIdSchema } from '@stayingupwind/core/bundle';

/**
 * What `upwind deploy` understands.
 *
 * A directory, and how much of a deploy to do: build and deploy (the default), build only
 * (`--build-only`, for a job that holds no credentials), deploy what a build left (`--prebuilt`,
 * for the job that does), or plan without changing anything (`--dry-run`). Secrets come from the
 * environment and from each `--env-file`; the account and its token from the environment alone,
 * never from a flag, which a shell's history would keep.
 *
 * Strict, like the other commands' parsers: a flag this does not implement is an error rather than
 * a deploy that ignored it.
 */

export interface DeployOptions {
  readonly projectDir: string;
  /** Deploy the bundle a build already left, without building. */
  readonly prebuilt: boolean;
  /** Build for a deploy, and stop. */
  readonly buildOnly: boolean;
  /** Files of secrets, in the order given; a later one wins. */
  readonly envFiles: readonly string[];
  /** `deploy.keep`, for this run. */
  readonly keep: number | undefined;
  /** What the deployment is noted as, beside its id. */
  readonly message: string | undefined;
  /** Say what would be done, and change nothing. */
  readonly dryRun: boolean;
  /**
   * Give the runtime cache a new key where its two Workers hold different ones and a deployment is
   * live, which closes the cache to every deployment but this one.
   */
  readonly resetCacheKey: boolean;
  /** Print one JSON result on stdout, and everything else on stderr (`output.ts`). */
  readonly json?: boolean | undefined;
}

export type DeployRequest =
  | { readonly answer: 'help' | 'version' }
  | { readonly answer: undefined; readonly options: DeployOptions };

const MAX_KEEP = 50;
/**
 * How long a message may be, in UTF-16 units: at most 600 bytes of UTF-8, inside the 1000 Cloudflare
 * keeps of a version's or a deployment's message, so neither is ever cut.
 */
const MAX_MESSAGE = 200;

function keepOf(raw: string | undefined): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const keep = Number(raw);
  if (!/^\d+$/u.test(raw) || keep > MAX_KEEP) {
    throw new Error(`--keep takes a whole number from 0 to ${MAX_KEEP}, and was given ${raw}`);
  }
  return keep;
}

export function parseDeployRequest(args: readonly string[]): DeployRequest {
  const { values, positionals } = parseArgs({
    args: [...args],
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      prebuilt: { type: 'boolean' },
      'build-only': { type: 'boolean' },
      'env-file': { type: 'string', multiple: true },
      keep: { type: 'string' },
      message: { type: 'string' },
      'dry-run': { type: 'boolean' },
      'reset-cache-key': { type: 'boolean' },
      json: { type: 'boolean' },
    },
    allowPositionals: true,
    strict: true,
  });
  if (values.help === true) {
    return { answer: 'help' };
  }
  if (values.version === true) {
    return { answer: 'version' };
  }
  if (positionals.length > 1) {
    throw new Error(
      `\`upwind deploy\` takes at most one directory, and was given ${positionals.length}`,
    );
  }
  const prebuilt = values.prebuilt === true;
  const buildOnly = values['build-only'] === true;
  if (prebuilt && buildOnly) {
    throw new Error('--prebuilt deploys a build and --build-only stops before deploying; give one');
  }
  const message = values.message;
  if (message !== undefined && message.length > MAX_MESSAGE) {
    throw new Error(`--message is ${message.length} characters, over the ${MAX_MESSAGE} kept`);
  }
  const projectDir = path.resolve(positionals[0] ?? '.');
  return {
    answer: undefined,
    options: {
      projectDir,
      prebuilt,
      buildOnly,
      envFiles: (values['env-file'] ?? []).map((file) => path.resolve(file)),
      keep: keepOf(values.keep),
      message,
      dryRun: values['dry-run'] === true,
      resetCacheKey: values['reset-cache-key'] === true,
      json: values.json === true,
    },
  };
}

export interface DestroyOptions {
  readonly projectDir: string;
  /** That everything is to be deleted: nothing is without it. */
  readonly yes: boolean;
  /** Delete the stores the application asked for, with their data, as well. */
  readonly includeStorage: boolean;
}

export type DestroyRequest =
  | { readonly answer: 'help' | 'version' }
  | { readonly answer: undefined; readonly options: DestroyOptions };

/** What `upwind destroy` understands: a directory, `--yes`, and `--include-storage`. */
export function parseDestroyRequest(args: readonly string[]): DestroyRequest {
  const { values, positionals } = parseArgs({
    args: [...args],
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      yes: { type: 'boolean' },
      'include-storage': { type: 'boolean' },
    },
    allowPositionals: true,
    strict: true,
  });
  if (values.help === true) {
    return { answer: 'help' };
  }
  if (values.version === true) {
    return { answer: 'version' };
  }
  if (positionals.length > 1) {
    throw new Error(
      `\`upwind destroy\` takes at most one directory, and was given ${positionals.length}`,
    );
  }
  return {
    answer: undefined,
    options: {
      projectDir: path.resolve(positionals[0] ?? '.'),
      yes: values.yes === true,
      includeStorage: values['include-storage'] === true,
    },
  };
}

export interface DeploymentsOptions {
  readonly projectDir: string;
  /** Print one JSON result on stdout (`output.ts`). */
  readonly json?: boolean | undefined;
}

export interface RollbackOptions {
  readonly projectDir: string;
  /** The deployment to go back to; the newest one before the live one that can be, when absent. */
  readonly to: string | undefined;
  /** `--env-file`, in the order given: where `CRON_SECRET` is read from, beside the environment. */
  readonly envFiles?: readonly string[] | undefined;
}

export type DeploymentsRequest =
  | { readonly answer: 'help' | 'version' }
  | { readonly answer: undefined; readonly options: DeploymentsOptions };

export type RollbackRequest =
  | { readonly answer: 'help' | 'version' }
  | { readonly answer: undefined; readonly options: RollbackOptions };

/** The one directory a command takes, resolved; the current one where none is given. */
function directoryOf(command: string, positionals: readonly string[]): string {
  if (positionals.length > 1) {
    throw new Error(
      `\`upwind ${command}\` takes at most one directory, and was given ${positionals.length}`,
    );
  }
  return path.resolve(positionals[0] ?? '.');
}

/** What `upwind deployments` understands: a directory. */
export function parseDeploymentsRequest(args: readonly string[]): DeploymentsRequest {
  const { values, positionals } = parseArgs({
    args: [...args],
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      json: { type: 'boolean' },
    },
    allowPositionals: true,
    strict: true,
  });
  if (values.help === true) {
    return { answer: 'help' };
  }
  if (values.version === true) {
    return { answer: 'version' };
  }
  return {
    answer: undefined,
    options: { projectDir: directoryOf('deployments', positionals), json: values.json === true },
  };
}

/** What `upwind rollback` understands: a directory, the deployment to go back to, env files. */
export function parseRollbackRequest(args: readonly string[]): RollbackRequest {
  const { values, positionals } = parseArgs({
    args: [...args],
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      to: { type: 'string' },
      'env-file': { type: 'string', multiple: true },
    },
    allowPositionals: true,
    strict: true,
  });
  if (values.help === true) {
    return { answer: 'help' };
  }
  if (values.version === true) {
    return { answer: 'version' };
  }
  const { to } = values;
  if (to !== undefined && !deploymentIdSchema.safeParse(to).success) {
    throw new Error(`--to takes a deployment's id, dpl_ and 21 more, and was given ${to}`);
  }
  return {
    answer: undefined,
    options: {
      projectDir: directoryOf('rollback', positionals),
      to,
      envFiles: (values['env-file'] ?? []).map((file) => path.resolve(file)),
    },
  };
}
