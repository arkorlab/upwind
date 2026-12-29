import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { type DeploymentBundle, deploymentBundleSchema } from '@stayingupwind/core/bundle';
import { note } from '@stayingupwind/telemetry';

import { FAILED_SINCE, failedSince } from '../build/failed.ts';
import { assertWorkerCliBundle, BUNDLE_PATH } from '../deploy/preflight.ts';
import { recordStage } from '../diagnostics.ts';
import { localChecks } from '../local-checks.ts';
import { setJson } from '../output.ts';
import { terminal } from '../terminal.ts';
import { staleness } from './staleness.ts';

/** The build of a project that a preview or an inspection serves, and whether it is still its last. */

export interface Build {
  readonly bundleDir: string;
  readonly bundle: DeploymentBundle;
}

/** The build in the project, or nothing where no build is there to serve. */
async function readBuild(projectDir: string): Promise<Build | undefined> {
  const file = path.join(projectDir, BUNDLE_PATH);
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch {
    return undefined;
  }
  const parsed = deploymentBundleSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    throw new Error(
      `${BUNDLE_PATH} in ${projectDir} is no bundle this upwind reads (${parsed.error.message}); build it again with \`upwind build\``,
    );
  }
  assertWorkerCliBundle(parsed.data);
  return { bundleDir: path.dirname(file), bundle: parsed.data };
}

/** What says that the build is not of the project as it is now. */
export async function ageOf(projectDir: string, build: Build): Promise<string[]> {
  const failed = await failedSince(build.bundleDir);
  const stale = await staleness(projectDir, build.bundleDir);
  return [...(failed ? [FAILED_SINCE] : []), ...(stale === undefined ? [] : [stale])];
}

/**
 * The build to serve; nothing, once said, where there is none. Where it is to be judged, nothing
 * either once a later build failed: what a check says of the build before is not true of the project.
 */
export async function buildToServe(
  projectDir: string,
  judged: boolean,
): Promise<Build | undefined> {
  const build = await readBuild(projectDir);
  if (build === undefined) {
    note({ stage: 'no-build' });
    recordStage('no-build');
    const screen = terminal(process.stderr);
    const command = localChecks(projectDir).build;
    const reason = `upwind: Couldn't read ${BUNDLE_PATH} in ${projectDir}.`;
    if (screen.interactive) {
      console.error(reason);
      console.error(screen.indent('Create a Workers build first, then try again.'));
      console.error(`    ${screen.cyan(command)}`);
    } else {
      console.error(`${reason} Run \`${command}\` to create a Workers build, then try again.`);
    }
    return undefined;
  }
  if (judged && (await failedSince(build.bundleDir))) {
    recordStage('build-failed');
    console.error(`upwind: ${FAILED_SINCE}`);
    setJson({
      error: { message: FAILED_SINCE },
      warnings: await ageOf(projectDir, build),
    });
    return undefined;
  }
  return build;
}
