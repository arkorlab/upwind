import type { ListWorkflowRunsParams, WorkflowRun } from '@workflow/world';

import type { WorldOutcome } from '../protocol.ts';
import type { Calls } from './calls.ts';

/**
 * `runs.list`: the project's object has the runs' ids, in order, and each run is read from an object
 * of its own.
 *
 * So a page costs a call for every run on it, and is held to fewer of them than the SDK lets a caller
 * ask for; it says so (`hasMore`), as any page does that is not the last. The list hears of a run's
 * status from the run, a moment after it changed: a page asked for by status leaves out a run that
 * has another by the time it is read.
 */

const USUAL_RUNS = 20;
const MOST_RUNS = 100;
/** Runs read at once. */
const READ_AT_ONCE = 6;
/** The most a page's payloads come to together, beyond the runs read as it was reached: 16 MiB. */
const PAGE_BYTES = 16_777_216;

export interface RunPage {
  readonly data: WorkflowRun[];
  readonly cursor: string | null;
  readonly hasMore: boolean;
}

function bytesOf(run: WorkflowRun): number {
  return [run.input, run.output, run.error]
    .filter((payload) => payload instanceof Uint8Array)
    .reduce((total, payload) => total + payload.byteLength, 0);
}

/** A run of the list's; nothing for one that never came to be, or was deleted meanwhile. */
async function runIfThere(
  calls: Calls,
  runId: string,
  resolveData: string | undefined,
): Promise<WorkflowRun | undefined> {
  return calls.run(runId, async (run): Promise<WorldOutcome<WorkflowRun | undefined>> => {
    const outcome = await run.getRun(runId, resolveData);
    return !outcome.ok && outcome.failure.name === 'WorkflowRunNotFoundError'
      ? { ok: true, value: undefined }
      : (outcome as WorldOutcome<WorkflowRun>);
  });
}

export async function listRuns(
  calls: Calls,
  { pagination, resolveData, status, workflowName }: ListWorkflowRunsParams = {},
): Promise<RunPage> {
  const statuses = status === undefined ? undefined : [status].flat();
  const limit = Math.min(pagination?.limit ?? USUAL_RUNS, MOST_RUNS);
  const { cursor, hasMore, runIds } = await calls.projectValue((project) =>
    project.listRuns({ workflowName, statuses, pagination: { ...pagination, limit } }),
  );
  const data: WorkflowRun[] = [];
  let bytes = 0;
  for (let at = 0; at < runIds.length; at += READ_AT_ONCE) {
    if (bytes > PAGE_BYTES) {
      return { data, cursor: runIds[at - 1] ?? null, hasMore: true };
    }
    const runs = await Promise.all(
      runIds.slice(at, at + READ_AT_ONCE).map((runId) => runIfThere(calls, runId, resolveData)),
    );
    for (const run of runs) {
      if (run !== undefined && (statuses === undefined || statuses.includes(run.status))) {
        bytes += bytesOf(run);
        data.push(run);
      }
    }
  }
  return { data, cursor, hasMore };
}
