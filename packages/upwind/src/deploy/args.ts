import path from 'node:path';

import { deploymentIdSchema } from '@stayingupwind/core/bundle';

import { type Answer, parseCommandArgs } from '../command-args.ts';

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
  /** Build with webpack, as `upwind build --webpack` does (`build/args.ts`). */
  readonly webpack?: boolean | undefined;
  /** Files of secrets, in the order given; a later one wins. */
  readonly envFiles: readonly string[];
  /** `deploy.keep`, for this run. */
  readonly keep: number | undefined;
  /** What the deployment is noted as, beside its id. */
  readonly message: string | undefined;
  /** Say what would be done, and change nothing. */
  readonly dryRun: boolean;
  /** Deploy the prerendered pages as files alone, as a site of its own (`static-assets-run.ts`). */
  readonly staticAssets?: true | undefined;
  /**
   * Give the runtime cache a new key where its two Workers hold different ones and a deployment is
   * live, which closes the cache to every deployment but this one.
   */
  readonly resetCacheKey: boolean;
  /** Print one JSON result on stdout, and everything else on stderr (`output.ts`). */
  readonly json?: boolean | undefined;
}

export type DeployRequest =
  | { readonly answer: Answer }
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
  const given = parseCommandArgs('deploy', args);
  const { answer, positionals } = given;
  if (answer !== undefined) {
    return { answer };
  }
  if (positionals.length > 1) {
    throw new Error(
      `\`upwind deploy\` takes at most one directory, and was given ${positionals.length}`,
    );
  }
  const prebuilt = given.flag('prebuilt');
  const buildOnly = given.flag('build-only');
  if (prebuilt && buildOnly) {
    throw new Error('--prebuilt deploys a build and --build-only stops before deploying; give one');
  }
  const webpack = given.flag('webpack');
  if (prebuilt && webpack) {
    // Refused rather than ignored: the build is made already, and by whichever bundler made it.
    throw new Error(
      '--prebuilt deploys a build as it was made and --webpack is for making one; give --webpack to the run that builds, `upwind deploy --build-only --webpack`',
    );
  }
  const message = given.value('message');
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
      ...(webpack && { webpack: true }),
      envFiles: given.values('env-file').map((file) => path.resolve(file)),
      keep: keepOf(given.value('keep')),
      message,
      dryRun: given.flag('dry-run'),
      ...(given.flag('static-assets') && { staticAssets: true as const }),
      resetCacheKey: given.flag('reset-cache-key'),
      json: given.flag('json'),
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
  | { readonly answer: Answer }
  | { readonly answer: undefined; readonly options: DestroyOptions };

/** What `upwind destroy` understands: a directory, `--yes`, and `--include-storage`. */
export function parseDestroyRequest(args: readonly string[]): DestroyRequest {
  const given = parseCommandArgs('destroy', args);
  const { answer, positionals } = given;
  if (answer !== undefined) {
    return { answer };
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
      yes: given.flag('yes'),
      includeStorage: given.flag('include-storage'),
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
  | { readonly answer: Answer }
  | { readonly answer: undefined; readonly options: DeploymentsOptions };

export type RollbackRequest =
  | { readonly answer: Answer }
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
  const given = parseCommandArgs('deployments', args);
  const { answer, positionals } = given;
  if (answer !== undefined) {
    return { answer };
  }
  return {
    answer: undefined,
    options: { projectDir: directoryOf('deployments', positionals), json: given.flag('json') },
  };
}

/** What `upwind rollback` understands: a directory, the deployment to go back to, env files. */
export function parseRollbackRequest(args: readonly string[]): RollbackRequest {
  const given = parseCommandArgs('rollback', args);
  const { answer, positionals } = given;
  if (answer !== undefined) {
    return { answer };
  }
  const to = given.value('to');
  if (to !== undefined && !deploymentIdSchema.safeParse(to).success) {
    throw new Error(`--to takes a deployment's id, dpl_ and 21 more, and was given ${to}`);
  }
  return {
    answer: undefined,
    options: {
      projectDir: directoryOf('rollback', positionals),
      to,
      envFiles: given.values('env-file').map((file) => path.resolve(file)),
    },
  };
}
