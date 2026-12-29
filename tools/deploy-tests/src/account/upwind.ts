import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { bundleProject, readBundle } from '../bundle-project.ts';
import { type Adapter, type Deployed, type Deployment, upwindRequests } from './adapter.ts';
import { RELAY_ENV } from './client.ts';
import { cloudflareVariables } from './opennext.ts';
import { applicationEnv, run } from './run.ts';

/**
 * upwind, deployed by its own command as a project runs it: `upwind deploy --prebuilt`, from the
 * packages of this checkout installed as a release is, of the bundle the hook has built.
 */

/** Where the packed `upwind` and its adapter are installed, once for a shard. */
export const INSTALLED_ENV = 'ADAPTER_TEST_UPWIND_DIR';

const DEPLOY_DIRECTORY = '.adapter-deploy';
/** What a build for a deploy notes beside its bundle, without which `--prebuilt` takes none. */
const BUILD_NOTE = 'upwind-deploy.json';
/** Where the edge says which deployment it serves; it renders nothing of the application's. */
const READINESS_PATH = '/__upwind/deployment';
const NO_FILE = '/_next/static/none';

/** The directory `upwind deploy` is run in: a project's settings, around the build that is there. */
async function projectFor(deployment: Deployment, installed: string): Promise<string> {
  const { appDir, name, host } = deployment;
  const built = await bundleProject(appDir, process.env['NEXT_DEPLOYMENT_ID'], 'account');
  const bundle = await readBundle(built);
  const { version } = JSON.parse(
    readFileSync(path.join(installed, 'node_modules', 'upwind', 'package.json'), 'utf8'),
  ) as { readonly version: string };
  writeFileSync(
    path.join(built, '.arkor', BUILD_NOTE),
    JSON.stringify({
      v: 1,
      deploymentId: bundle.deploymentId,
      upwind: version,
      // eslint-disable-next-line unicorn/prefer-temporal -- the suite runs on Node.js 24, which has none.
      builtAt: new Date().toISOString(),
    }),
  );
  const dir = path.join(appDir, DEPLOY_DIRECTORY);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, private: true }));
  writeFileSync(
    path.join(dir, 'upwind.json'),
    JSON.stringify({
      deploy: {
        name,
        hostnames: [host],
        // A file and not `/`: a page asked for here is one the suite did not ask for, and some
        // suites count how often theirs are rendered.
        checks: [bundle.staticFiles[0]?.pathname ?? NO_FILE],
        secrets: deployment.env.map((entry) => entry.name),
      },
    }),
  );
  symlinkSync(path.join(installed, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  symlinkSync(path.join(built, '.arkor'), path.join(dir, '.arkor'), 'dir');
  return dir;
}

async function deploy(deployment: Deployment): Promise<Deployed> {
  const installed = process.env[INSTALLED_ENV];
  if (installed === undefined || installed === '') {
    throw new Error(`${INSTALLED_ENV} does not say where upwind is installed`);
  }
  const { name, relay, deadline } = deployment;
  const dir = await projectFor(deployment, installed);
  const { deploymentId, functions } = await readBundle(dir);
  const count = 1 + Object.keys(functions.split ?? {}).length;
  await relay.admitted(name, upwindRequests(count), deadline);
  const variables = Object.fromEntries(deployment.env.map((entry) => [entry.name, entry.value]));
  await run(
    process.execPath,
    [
      '--import',
      path.join(import.meta.dirname, 'through-relay.ts'),
      path.join(installed, 'node_modules', 'upwind', 'dist', 'cli.js'),
      'deploy',
      dir,
      '--prebuilt',
    ],
    {
      cwd: dir,
      env: applicationEnv({
        ...variables,
        ...cloudflareVariables(relay.api),
        [RELAY_ENV]: process.env[RELAY_ENV],
        UPWIND_TELEMETRY_DISABLED: '1',
      }),
      deadline,
    },
  );
  return { script: `${name}-edge`, ready: { path: READINESS_PATH, holds: deploymentId } };
}

export const upwind: Adapter = { deploy };
