import assert from 'node:assert/strict';

import { compareCodeUnits } from '@stayingupwind/core/util';

import { deploymentLabel, type ProjectNames } from '../src/deploy/names.ts';
import { say, type Version, type WorkflowVersion } from './check-deploy-build.ts';
import {
  expectValue,
  expectWorkflows,
  uniqueToken,
  resume,
  running,
  startRun,
} from './check-workflows.ts';

/**
 * The workflows of a project across its deployments, on a real account: what `check-deploy.ts` does
 * with the three builds of `fixtures/next-workflow`, deployed in turn over an application that has
 * none. Every workflow of the fixture is run on the first and the second, and two runs are left in
 * the middle of things on the first while the others take its place: one asleep, and one that waits
 * to be resumed until its deployment is past `--keep`, and only its workflow Function is left of it.
 */

export interface Build {
  readonly version: Version;
  readonly dir: string;
  readonly deploymentId: string;
  /** What its home page says. */
  readonly home: string;
}

/** The project, as `check-deploy.ts` deploys and reads it. */
interface Project {
  readonly site: URL;
  readonly names: ProjectNames;
  readonly builds: Readonly<Record<WorkflowVersion, Build>>;
  readonly deploy: (build: Build, ...extra: readonly string[]) => void;
  /** Roll back to a deployment; what the command exited with. */
  readonly rollback: (build: Build) => number;
  /** What `upwind deployments` prints. */
  readonly listed: () => string;
  readonly expectServing: (build: Build) => Promise<void>;
  readonly expectUnreachable: (workers: readonly string[]) => Promise<void>;
  /** The project's Workers on the account, by name. */
  readonly workers: () => Promise<ReadonlySet<string>>;
}

/** Long enough that a run started before a deploy sleeps while the deploy switches the site. */
const ASLEEP_SECONDS = 45;

/** Naps, some at once: enough of them for an alarm that comes late once in a hundred to be among. */
const NAP_ROUNDS = 10;
const NAPS_AT_ONCE = 10;
const NAP_SECONDS = 2;
const SECOND_MS = 1000;

/** The roles of the Functions a deployment still has. */
async function rolesOf(project: Project, build: Build): Promise<string[]> {
  const label = `-${deploymentLabel(build.deploymentId)}-`;
  return [...(await project.workers())]
    .filter((name) => name.includes(label))
    .map((name) => name.slice(name.indexOf(label) + label.length))
    .toSorted(compareCodeUnits);
}

/** How many seconds a run took that sleeps for `NAP_SECONDS`. */
async function napTaken(site: URL, build: Build): Promise<number> {
  const began = performance.now();
  const runId = await startRun(site, 'nap', NAP_SECONDS);
  await expectValue(site, runId, { before: build.deploymentId, after: build.deploymentId });
  return (performance.now() - began) / SECOND_MS;
}

/**
 * How long many short sleeps took. Cloudflare may run an alarm up to a minute late, which no run on
 * this machine shows, and which nothing here is held to: the World sets one that is late again after
 * a second (`packages/workflow/src/run/alarm.ts`), and this says what comes of that.
 */
async function timeNaps(site: URL, build: Build): Promise<void> {
  const took: number[] = [];
  for (let round = 0; round < NAP_ROUNDS; round += 1) {
    const naps = Array.from({ length: NAPS_AT_ONCE }, () => napTaken(site, build));
    took.push(...(await Promise.all(naps)));
  }
  const sorted = took.toSorted((one, other) => one - other);
  const [first, half, last] = [0, took.length / 2 - 1, took.length - 1].map((at) =>
    sorted[at]?.toFixed(1),
  );
  say(
    `${String(took.length)} runs that slept for ${String(NAP_SECONDS)} s took ${String(first)} to ${String(last)} s, and half of them no more than ${String(half)} s`,
  );
}

export async function workflowScenario(project: Project): Promise<void> {
  const { deploy, expectServing, names, site } = project;
  const { w1, w2, w3 } = project.builds;
  const onW1 = { before: w1.deploymentId, after: w1.deploymentId };

  deploy(w1);
  await expectServing(w1);
  await expectWorkflows(site, w1.deploymentId);
  await timeNaps(site, w1);
  await project.expectUnreachable([
    names.workflow,
    names.workflowDispatch,
    ...[...(await project.workers())].filter((name) => name.endsWith('-wf')),
  ]);

  const token = uniqueToken();
  const waiting = await startRun(site, 'handover', token);
  const asleep = await startRun(site, 'nap', ASLEEP_SECONDS);
  await running(site, waiting);
  await running(site, asleep);

  deploy(w2);
  await expectServing(w2);
  await expectWorkflows(site, w2.deploymentId);
  await expectValue(site, asleep, onW1);
  say('a run that slept across a deploy finished on the deployment it began on');

  deploy(w3, '--keep', '1');
  await expectServing(w3);
  assert.deepEqual(await rolesOf(project, w1), ['wf'], 'what is left of w1, past --keep 1');
  const listed = project.listed().split('\n');
  const ofW1 = listed.find((line) => line.includes(w1.deploymentId)) ?? 'nothing';
  assert.ok(ofW1.includes('runs left'), `upwind deployments says of w1: ${ofW1}`);
  assert.equal(await resume(site, token, { by: 'w3' }), waiting);
  await expectValue(site, waiting, { ...onW1, by: 'w3' });
  say('a run resumed from the third deployment finished on the first, whose application is gone');

  deploy(w3, '--keep', '1');
  assert.deepEqual(await rolesOf(project, w1), [], 'w1 has no runs left, and Functions');

  assert.equal(project.rollback(w2), 0, 'rolling back to w2 failed');
  await expectServing(w2);
  const onW2 = { before: w2.deploymentId, after: w2.deploymentId };
  await expectValue(site, await startRun(site, 'nap', 1), onW2);
  await expectValue(site, waiting, { ...onW1, by: 'w3' });
  say('runs start on what was rolled back to, and those that ended are still there to read');
}
