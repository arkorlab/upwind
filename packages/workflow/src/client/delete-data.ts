import type {
  DeleteRunDataResult,
  DeleteRunsDataRequest,
  DeleteRunsDataResult,
} from '@workflow/world';

import { WORKFLOW_RUN_ID, type WorldFailure } from '../protocol.ts';
import { inBatches } from './batches.ts';
import { type Calls, refused } from './calls.ts';

/**
 * `runs.deleteDataMany`, which `run.delete()` and `deleteRuns()` call: each run's object deletes what
 * the run carried, and one that could not is said so of, and fails none of the rest.
 */

/** The most runs one request may name: the SDK's own bound (`DELETE_RUNS_DATA_MAX_RUN_IDS`). */
const MOST_RUNS = 100;

const BAD_REQUEST = 400;

async function deleted(calls: Calls, runId: string): Promise<DeleteRunDataResult> {
  if (!WORKFLOW_RUN_ID.test(runId)) {
    // No run was ever made under it, and no object is there to ask.
    return { runId, outcome: 'not_found' };
  }
  try {
    return (await calls.run(runId, (run) => run.deleteData(runId))) as DeleteRunDataResult;
  } catch (error) {
    const { code, name } = error as WorldFailure;
    if (code === undefined || name !== 'WorkflowWorldError') {
      throw error;
    }
    // Out of reach, which passes: asked again, the run's object deletes what is there, or says that
    // it did.
    return { runId, outcome: 'failed', code, retryable: true };
  }
}

function countOf(results: readonly DeleteRunDataResult[], outcome: string): number {
  return results.filter((result) => result.outcome === outcome).length;
}

export async function deleteRunsData(
  calls: Calls,
  { runIds }: DeleteRunsDataRequest,
): Promise<DeleteRunsDataResult> {
  if (runIds.length === 0 || runIds.length > MOST_RUNS || new Set(runIds).size < runIds.length) {
    throw refused(
      `The data of 1 to ${String(MOST_RUNS)} runs is deleted at a time, each named once`,
      BAD_REQUEST,
    );
  }
  const results = await inBatches(runIds, (runId) => deleted(calls, runId));
  return {
    summary: {
      requested: runIds.length,
      deleted: countOf(results, 'deleted'),
      alreadyDeleted: countOf(results, 'already_deleted'),
      skipped: countOf(results, 'skipped'),
      notCreated: countOf(results, 'not_created'),
      notFound: countOf(results, 'not_found'),
      failed: countOf(results, 'failed'),
    },
    results,
  };
}
