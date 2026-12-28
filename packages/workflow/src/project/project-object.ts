import { DurableObject } from 'cloudflare:workers';

import type { ProjectObject, RunReport, RunStart, WorkflowEnv } from '../env.ts';
import { hasEnded, type RunStatus } from '../events.ts';
import { outcomeOf } from '../failures.ts';
import { COMING_MS } from '../grants.ts';
import type { DeploymentStanding, RunListPage, RunListQuery, WorldOutcome } from '../protocol.ts';
import { limitOf } from '../run/pages.ts';
import { SchemaOnDemand } from '../schema-on-demand.ts';
import { runStub } from '../stubs.ts';

/**
 * What the World knows of the project as a whole, in the one object there is of this class: the
 * deployments a run may start on, and the list of its runs.
 *
 * A run is on the list from the moment it is let start (`admit`), and its own object reports each
 * change of its status after (`report`). The list is what `runs.list` pages through, and what says
 * whether a deployment still has runs to finish: one that is taken down lets no more start and is
 * kept until the last of them has ended (`retire`), since a run goes on with the code it began with.
 *
 * Every run writes here twice or three times in its life, so the rows are kept to one for each, and
 * the one index covers the runs still under way alone.
 */

const STATEMENTS: readonly string[] = [
  // Nothing says that a deployment was retired but its absence.
  `CREATE TABLE IF NOT EXISTS deployments (
    deployment_id TEXT PRIMARY KEY,
    state TEXT NOT NULL
  ) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS live (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    deployment_id TEXT NOT NULL
  )`,
  // By its id, which begins with when it was made. `revision` is of the last report, 0 for a run
  // that was let start and has said nothing since; `active` is 1 until it says that it ended.
  `CREATE TABLE IF NOT EXISTS runs (
    run_id TEXT PRIMARY KEY,
    workflow_name TEXT NOT NULL,
    status TEXT NOT NULL,
    deployment_id TEXT NOT NULL,
    let_in_at INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    active INTEGER NOT NULL
  ) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS unfinished_runs ON runs (deployment_id) WHERE active = 1`,
];

/** Runs may start on it. */
const ACTIVE = 'active';
/** It is being taken down: a run of its own may start others on it, and nothing else may. */
const DRAINING = 'draining';

/** The most silent runs asked at a time whether they came to be, for one deployment. */
const ASKED_AT_ONCE = 25;

export class WorkflowProject extends DurableObject<WorkflowEnv> implements ProjectObject {
  readonly #sql: SchemaOnDemand;

  constructor(ctx: DurableObjectState, env: WorkflowEnv) {
    super(ctx, env);
    this.#sql = new SchemaOnDemand(ctx.storage, { statements: STATEMENTS, probe: 'runs' });
  }

  #stateOf(deploymentId: string): string | undefined {
    return this.#sql.rows<{ state: string }>(
      'SELECT state FROM deployments WHERE deployment_id = ?',
      deploymentId,
    )[0]?.state;
  }

  #live(): string | undefined {
    return this.#sql.rows<{ deployment_id: string }>('SELECT deployment_id FROM live')[0]
      ?.deployment_id;
  }

  #unfinished(deploymentId: string): number {
    return (
      this.#sql.rows<{ count: number }>(
        'SELECT count(*) AS count FROM runs WHERE deployment_id = ? AND active = 1',
        deploymentId,
      )[0]?.count ?? 0
    );
  }

  /**
   * Take runs off the list that were let start and never came to be — their start failed between the
   * two — so that they do not keep their deployment. Each is asked for at its own object, and only
   * once it is past coming.
   */
  async #dropAbsent(deploymentId: string): Promise<void> {
    const before = Date.now() - COMING_MS;
    const silent = this.#sql
      .rows<{ run_id: string }>(
        `SELECT run_id FROM runs
         WHERE deployment_id = ? AND active = 1 AND revision = 0 AND let_in_at < ? LIMIT ?`,
        deploymentId,
        before,
        ASKED_AT_ONCE,
      )
      .map((row) => row.run_id);
    const standings = await Promise.all(
      silent.map(async (runId) => runStub(this.env, runId).standing()),
    );
    for (const [index, runId] of silent.entries()) {
      if (standings[index] === 'absent') {
        // Not one that was let in again since it was read (`admit`): it is on its way once more.
        this.#sql.exec(
          'DELETE FROM runs WHERE run_id = ? AND revision = 0 AND let_in_at < ?',
          runId,
          before,
        );
      }
    }
  }

  // ---- Runs ----------------------------------------------------------------------------------

  admit({ deploymentId, runId, workflowName }: RunStart): Promise<boolean> {
    const known = this.#sql.rows<{ deployment_id: string; active: number }>(
      'SELECT deployment_id, active FROM runs WHERE run_id = ?',
      runId,
    )[0];
    if (known !== undefined) {
      const again = known.deployment_id === deploymentId && known.active === 1;
      if (again) {
        // On its way from now on, a start that failed before it made its run and is made again.
        this.#sql.exec(
          'UPDATE runs SET let_in_at = ? WHERE run_id = ? AND revision = 0',
          Date.now(),
          runId,
        );
      }
      return Promise.resolve(again);
    }
    const state = this.#stateOf(deploymentId);
    if (state !== ACTIVE && (state !== DRAINING || this.#unfinished(deploymentId) === 0)) {
      return Promise.resolve(false);
    }
    this.#sql.exec(
      `INSERT INTO runs (run_id, workflow_name, status, deployment_id, let_in_at, revision, active)
       VALUES (?, ?, 'pending', ?, ?, 0, 1)`,
      runId,
      workflowName,
      deploymentId,
      Date.now(),
    );
    return Promise.resolve(true);
  }

  /** Note a run's status, unless a later one was noted: reports may pass each other on the way. */
  report({ deploymentId, revision, runId, status, workflowName }: RunReport): Promise<void> {
    const known = this.#sql.rows<{ revision: number }>(
      'SELECT revision FROM runs WHERE run_id = ?',
      runId,
    )[0];
    const ended = hasEnded({ status: status as RunStatus });
    if (known === undefined) {
      this.#sql.exec(
        `INSERT INTO runs (run_id, workflow_name, status, deployment_id, let_in_at, revision, active)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        runId,
        workflowName,
        status,
        deploymentId,
        Date.now(),
        revision,
        ended ? 0 : 1,
      );
    } else if (known.revision < revision) {
      // `active` is named only where it changes: naming it writes the index again.
      this.#sql.exec(
        `UPDATE runs SET status = ?, revision = ? ${ended ? ', active = 0' : ''} WHERE run_id = ?`,
        status,
        revision,
        runId,
      );
    }
    return Promise.resolve();
  }

  forget(runId: string): Promise<void> {
    if (this.#sql.exists()) {
      this.#sql.exec('DELETE FROM runs WHERE run_id = ?', runId);
    }
    return Promise.resolve();
  }

  /** A page of the runs, newest first unless asked the other way: by their ids, as each begins. */
  listRuns(query: RunListQuery): Promise<WorldOutcome<RunListPage>> {
    return outcomeOf(() => {
      const { pagination, statuses, workflowName } = query;
      const limit = limitOf(pagination);
      const ascending = pagination?.sortOrder === 'asc';
      const conditions = ['1 = 1'];
      const values: SqlStorageValue[] = [];
      if (workflowName !== undefined) {
        conditions.push('workflow_name = ?');
        values.push(workflowName);
      }
      if (statuses !== undefined) {
        // Empty for no status at all, which is a set no run is in.
        conditions.push(`status IN (${statuses.map(() => '?').join(', ')})`);
        values.push(...statuses);
        if (statuses.every((status) => !hasEnded({ status: status as RunStatus }))) {
          // Which has the index of the unfinished runs read, rather than every run there is.
          conditions.push('active = 1');
        }
      }
      if (pagination?.cursor !== undefined && pagination.cursor !== '') {
        conditions.push(ascending ? 'run_id > ?' : 'run_id < ?');
        values.push(pagination.cursor);
      }
      const rows = this.#sql.rows<{ run_id: string }>(
        `SELECT run_id FROM runs WHERE ${conditions.join(' AND ')}
         ORDER BY run_id ${ascending ? 'ASC' : 'DESC'} LIMIT ?`,
        ...values,
        limit + 1,
      );
      const runIds = rows.slice(0, limit).map((row) => row.run_id);
      return { runIds, cursor: runIds.at(-1) ?? null, hasMore: rows.length > limit };
    });
  }

  // ---- Deployments ---------------------------------------------------------------------------

  register(deploymentId: string): Promise<void> {
    this.#sql.exec(
      `INSERT INTO deployments (deployment_id, state) VALUES (?, ?)
       ON CONFLICT (deployment_id) DO UPDATE SET state = excluded.state`,
      deploymentId,
      ACTIVE,
    );
    return Promise.resolve();
  }

  makeLive(deploymentId: string): Promise<void> {
    this.#sql.exec(
      `INSERT INTO live (id, deployment_id) VALUES (1, ?)
       ON CONFLICT (id) DO UPDATE SET deployment_id = excluded.deployment_id`,
      deploymentId,
    );
    return Promise.resolve();
  }

  liveDeployment(callerDeploymentId?: string): Promise<string | undefined> {
    const live = this.#live();
    if (live !== undefined || callerDeploymentId === undefined) return Promise.resolve(live);
    // An existing site adding workflows has no live World deployment during its first checks.
    // Resolve `latest` for the calling Function alone. Registering a candidate must never make it
    // the target of another deployment's runs, even if its checks fail and it stays registered.
    return Promise.resolve(
      this.#stateOf(callerDeploymentId) === ACTIVE ? callerDeploymentId : undefined,
    );
  }

  holds(deploymentId: string): Promise<boolean> {
    return Promise.resolve(this.#stateOf(deploymentId) !== undefined);
  }

  /**
   * Take a deployment down: it lets no more runs start but those its own runs do, and is forgotten
   * once it has none left to finish, which the answer says. One that still has some is asked for
   * again later, and until then its code has to stay.
   */
  async retire(deploymentId: string): Promise<DeploymentStanding> {
    if (this.#live() === deploymentId) {
      // Whatever asked for it: a project whose live deployment lets no run start answers nobody's.
      return { unfinishedRuns: this.#unfinished(deploymentId), retired: false };
    }
    if (this.#stateOf(deploymentId) !== undefined) {
      this.#sql.exec(
        'UPDATE deployments SET state = ? WHERE deployment_id = ?',
        DRAINING,
        deploymentId,
      );
      await this.#dropAbsent(deploymentId);
    }
    const unfinishedRuns = this.#unfinished(deploymentId);
    if (unfinishedRuns === 0 && this.#sql.exists()) {
      // In one turn with the count: a start that comes after finds a deployment that is not there.
      this.#sql.exec('DELETE FROM deployments WHERE deployment_id = ?', deploymentId);
    }
    return { unfinishedRuns, retired: unfinishedRuns === 0 };
  }
}
