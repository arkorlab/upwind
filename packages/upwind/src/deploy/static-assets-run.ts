import { setJson } from '../output.ts';
import type { DeployOptions } from './args.ts';
import { buildForDeploy } from './build.ts';
import { createCloudflareClient } from './cloudflare/client.ts';
import {
  noSuchWorker,
  publishStaticSite,
  readStaticSite,
  serveStaticSite,
  STATIC_ASSETS_TAG,
  type StaticSiteVersion,
  staticSiteVersion,
  uploadStaticFiles,
} from './cloudflare/static-assets.ts';
import { type AccountScope, accountSubdomain, createWorker } from './cloudflare/workers.ts';
import { type DeploySettings, readDeploySettings } from './config.ts';
import type { CloudflareCredentials } from './credentials.ts';
import { projectNames } from './names.ts';
import { readBundle } from './preflight.ts';
import { unknownOutcome } from './project-lock.ts';
import { missingToken, type Refusal, reportRefusals, unreadSettings } from './readiness.ts';
import { type DeployIo, messageOf, reportProblems, scopeOf, stageIs } from './run.ts';
import { shippedStaticSite } from './shipped.ts';
import { type PreparedStaticSite, prepareStaticAssets } from './static-assets-package.ts';
import { serverReferences, staticAssetsPlan } from './static-assets-plan.ts';
import { UNREACHED } from './uploads.ts';

/**
 * `upwind deploy --static-assets`: an application whose every page is prerendered, deployed as files
 * and one small Worker (`workers/static.ts`), with none of what a standard deploy needs of an
 * account. It is a site of its own, `<project>-static`, beside the standard one where there is one:
 * neither deploy reads or changes the other's.
 *
 * It is published all at once and with nothing checked first: there is no Function to fail, and
 * no version is held at no traffic to be asked. So everything that can be refused is refused before
 * — of the settings before the build, of the build before the account is read — and what goes wrong
 * with the publishing itself is said for what it is: refused, or perhaps made.
 */

/** The stage of what is refused of the settings, before a build. */
const BEFORE_BUILD = 'refused-before-build';

/** A run that goes no further: how far it got, what stops it, and what the command exits with. */
class StoppedError extends Error {
  readonly stage: string;
  readonly problems: readonly string[];
  readonly exitCode: number;

  constructor(
    stage: string,
    problems: readonly string[],
    options: ErrorOptions & { readonly exitCode?: number } = {},
  ) {
    super(problems.join('; '), options);
    this.name = 'StoppedError';
    this.stage = stage;
    this.problems = problems;
    this.exitCode = options.exitCode ?? 1;
  }
}

/** What a step throws is what stops the run there. */
async function at<T>(stage: string, step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (error) {
    throw error instanceof StoppedError
      ? error
      : new StoppedError(stage, [messageOf(error)], { cause: error });
  }
}

/** Options of a deploy that say something of a deployment a static site does not have. */
function conflictingOptions(options: DeployOptions): readonly string[] {
  return [
    options.prebuilt && '--prebuilt',
    options.buildOnly && '--build-only',
    options.resetCacheKey && '--reset-cache-key',
    options.keep !== undefined && '--keep',
    options.envFiles.length > 0 && '--env-file',
    options.message !== undefined && '--message',
  ].filter((name) => name !== false);
}

/** Settings of `deploy` that a site of files alone would not do as they say. */
function unsupportedSettings(settings: DeploySettings): readonly string[] {
  return [
    !settings.workersDev && 'deploy.workersDev: false',
    settings.hostnames.length > 0 && 'deploy.hostnames',
    settings.storage.length > 0 && 'deploy.storage',
    settings.bindings.length > 0 && 'deploy.bindings',
    settings.secrets.length > 0 && 'deploy.secrets',
    settings.cspNonce !== undefined && 'deploy.cspNonce',
    settings.images && 'deploy.images',
    settings.checks.some((check) => check !== '/') && 'deploy.checks',
  ].filter((name) => name !== false);
}

/** The project's settings, or why there is no point in a build. */
async function readyToBuild(
  options: DeployOptions,
  credentials: CloudflareCredentials | undefined,
): Promise<DeploySettings | readonly Refusal[]> {
  const conflicts = conflictingOptions(options);
  const refusals: Refusal[] = [];
  if (conflicts.length > 0) {
    refusals.push({
      stage: BEFORE_BUILD,
      problem: `--static-assets cannot be used with ${conflicts.join(', ')}`,
      fix: 'leave them out: a static site has no deployments of its own, no secrets and no runtime cache',
    });
  }
  if (credentials === undefined && !options.dryRun) {
    refusals.push(missingToken());
  }
  let settings: DeploySettings;
  try {
    settings = await readDeploySettings(options.projectDir);
  } catch (error) {
    return [...refusals, unreadSettings(messageOf(error))];
  }
  setJson({ project: settings.project });
  const unsupported = unsupportedSettings(settings);
  if (unsupported.length > 0) {
    refusals.push({
      stage: BEFORE_BUILD,
      problem: `Static Assets supports workers.dev without custom domains, bindings, secrets or other runtime settings, and the project sets ${unsupported.join(', ')}`,
      fix: `take them out of ${settings.file ?? 'upwind.config.ts'}, or deploy without --static-assets`,
    });
  }
  return refusals.length > 0 ? refusals : settings;
}

/** The project built, and what of it goes on the account; nothing past this is the project's code. */
async function buildSite(options: DeployOptions): Promise<PreparedStaticSite> {
  const built = await at('build-failed', () => buildForDeploy(options.projectDir, {}, options));
  if ('exitCode' in built) {
    const { exitCode } = built;
    const problem = `the build exited with ${String(exitCode)}; nothing on the account was changed`;
    throw new StoppedError('build-failed', [problem], { exitCode });
  }
  setJson({ deploymentId: built.deploymentId });
  return at('refused-locally', async () => {
    const { bundle, bundleDir } = await readBundle(options.projectDir);
    const problems = staticAssetsPlan(bundle, await serverReferences(bundle, bundleDir));
    if (problems.length > 0) {
      throw new StoppedError('refused-locally', problems);
    }
    return prepareStaticAssets(bundle, bundleDir);
  });
}

/** The account the site goes to, once it is known to take it. */
async function accountFor(
  credentials: CloudflareCredentials | undefined,
  workerName: string,
  io: DeployIo,
): Promise<{
  readonly scope: AccountScope;
  readonly subdomain: string;
  readonly worker: SiteWorker;
}> {
  const scope = await scopeOf(credentials, io);
  if (scope === undefined) {
    throw new Error('no Cloudflare account was selected');
  }
  const subdomain = await accountSubdomain(scope);
  if (subdomain === undefined) {
    throw new Error(
      "the account has no workers.dev subdomain, where a static site is served; choose one in Cloudflare's settings for Workers",
    );
  }
  const site = await readStaticSite(scope, workerName);
  if (site?.ours === false) {
    throw new Error(
      `will not replace ${workerName}: it is not an Upwind Static Assets Worker. Choose another deploy.name`,
    );
  }
  return { scope, subdomain, worker: { name: workerName, id: site?.id } };
}

/** The site's Worker on the account, as it is before this deploy. */
interface SiteWorker {
  readonly name: string;
  /** Cloudflare's ID for it; none where no deploy has made it yet. */
  readonly id: string | undefined;
}

/**
 * The site's Worker made, with its tag and nothing in it, for the files to be sent for: Cloudflare
 * refuses that where the name was taken since it was read, by another deploy or by anybody.
 */
async function claim(scope: AccountScope, name: string): Promise<string> {
  try {
    return await createWorker(scope, name, UNREACHED, [STATIC_ASSETS_TAG]);
  } catch (error) {
    const problem = `nothing was published: making ${name} failed: ${messageOf(error)}`;
    throw new StoppedError('deploying', [problem], { cause: error });
  }
}

/** What is said of a site `upwind destroy`, or anybody, deleted while its deploy ran. */
function deletedMeanwhile(name: string): string {
  return `${name} was deleted while this deploy ran. Deploy again to make it anew, unless another Worker has its name now`;
}

/** The files sent, and the version made that publishes them. */
async function prepared(
  scope: AccountScope,
  name: string,
  site: PreparedStaticSite,
  io: DeployIo,
): Promise<StaticSiteVersion> {
  const { files, headers, table } = site;
  const completion = await uploadStaticFiles({
    scope,
    name,
    files,
    uploadClient: (apiToken) =>
      createCloudflareClient({ apiToken, fetch: io.fetch, sleep: io.sleep }),
  });
  return staticSiteVersion({ script: await shippedStaticSite(), table, headers, completion });
}

/**
 * The site published; the ID of the Worker it is on.
 *
 * No lock is held, so its Worker may be deleted while the files are sent, which may take minutes, and
 * another made under the name. So the version is uploaded to the Worker's ID, not to its name, and a
 * first deploy makes the Worker, to have one, before it sends a file (`claim`): a site `upwind
 * destroy` deleted stays deleted, and another Worker of its name is left as it is. The files alone
 * are sent for the name, and are no Worker's until a version names them.
 *
 * That upload is the last step, and is asked for once: again, it could take the site back from a
 * deploy made since, and its answer would say nothing of the first. So an answer that never came to
 * it, or that says only that Cloudflare failed, leaves the site as it was or as this run made it, and
 * no one here can tell which.
 */
async function publish(
  scope: AccountScope,
  worker: SiteWorker,
  site: PreparedStaticSite,
  io: DeployIo,
): Promise<string> {
  const { name } = worker;
  const unpublished = (error: unknown): StoppedError => {
    const why = messageOf(error);
    const asItWas =
      worker.id === undefined
        ? `nothing was published: ${why}. ${name} is on the account with nothing in it, for the next deploy to fill or \`upwind destroy\` to delete`
        : `nothing was published, and ${name} is as it was: ${why}`;
    const problem = noSuchWorker(error)
      ? `nothing was published: ${deletedMeanwhile(name)}`
      : asItWas;
    return new StoppedError('deploying', [problem], { cause: error });
  };
  const id = worker.id ?? (await claim(scope, name));
  let version: StaticSiteVersion;
  try {
    version = await prepared(scope, name, site, io);
  } catch (error) {
    throw unpublished(error);
  }
  try {
    await publishStaticSite(scope, id, version);
  } catch (error) {
    throw unknownOutcome(error)
      ? new StoppedError(
          'unconfirmed',
          [
            `${name} may already have this build: its upload was sent, and Cloudflare did not say what became of it (${messageOf(error)}). Check the Worker's deployments on Cloudflare and your build inputs before retrying. A retry rebuilds the current project`,
          ],
          { cause: error },
        )
      : unpublished(error);
  }
  return id;
}

/** Build, check and publish; what the site's address is, or nothing for a run that only says. */
async function deploySite(
  options: DeployOptions,
  settings: DeploySettings,
  credentials: CloudflareCredentials | undefined,
  io: DeployIo,
): Promise<string | undefined> {
  const site = await buildSite(options);
  const workerName = projectNames(settings.project).staticSite;
  const plan = {
    resources: { workers: 1, kv: 0, r2: 0 },
    workerName,
    pages: Object.keys(site.table.pages).length,
    files: site.files.length,
  };
  setJson({ plan: { ...plan, accountRead: false }, warnings: [...site.warnings] });
  console.log(
    `upwind: Static Assets plan: ${String(plan.pages)} pages, as ${String(plan.files)} files and one routing Worker, ${workerName}; no KV or R2`,
  );
  for (const warning of site.warnings) {
    console.warn(`upwind: warning: ${warning}`);
  }
  if (options.dryRun) {
    return undefined;
  }
  const { scope, subdomain, worker } = await at('refused-by-account', () =>
    accountFor(credentials, workerName, io),
  );
  setJson({ plan: { ...plan, accountRead: true } });
  stageIs('deploying');
  const id = await publish(scope, worker, site, io);
  try {
    await serveStaticSite(scope, id);
  } catch (error) {
    // The first deploy of a site leaves it with no address here; one published before has its own.
    const problem = noSuchWorker(error)
      ? deletedMeanwhile(workerName)
      : `${workerName} has this build, and may have no address: turning on workers.dev for it failed: ${messageOf(error)}. Deploy again, or turn it on in the Worker's settings on Cloudflare`;
    throw new StoppedError('activation-failed', [problem], { cause: error });
  }
  return `https://${workerName}.${subdomain}.workers.dev`;
}

/** What `upwind deploy --static-assets` exits with. */
export async function runStaticAssetsDeploy(
  options: DeployOptions,
  credentials: CloudflareCredentials | undefined,
  io: DeployIo,
): Promise<number> {
  const ready = await readyToBuild(options, credentials);
  if (!('project' in ready)) {
    stageIs(ready[0]?.stage ?? BEFORE_BUILD);
    setJson({ problems: ready.map((refusal) => refusal.problem) });
    reportRefusals(ready, options);
    return 1;
  }
  try {
    const url = await deploySite(options, ready, credentials, io);
    if (url === undefined) {
      stageIs('dry-run');
      console.log('upwind: a dry run: nothing on the account was changed');
      return 0;
    }
    setJson({ url });
    console.log(`upwind: the site is published at ${url}`);
    stageIs('deployed');
    return 0;
  } catch (error) {
    const stopped =
      error instanceof StoppedError ? error : new StoppedError('deploying', [messageOf(error)]);
    stageIs(stopped.stage);
    setJson({ problems: [...stopped.problems] });
    reportProblems(stopped.problems);
    return stopped.exitCode;
  }
}
