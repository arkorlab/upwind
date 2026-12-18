import type { Activation } from './activate.ts';
import { type CheckResult, describeResult } from './path-checks.ts';

/**
 * What a run that checks a deployment and switches the edge to it came to: said to the person who
 * ran it, in the order they need it — where it is live, how long it took and how each check was
 * answered, first; what was cleaned up after — and handed, as an outcome, to whatever reads the run
 * after it (a `--json` result), which nothing of the exit code depends on.
 *
 * Each way it can end is told apart, with what to do next where there is anything to do: a new
 * deployment live; the one live already, confirmed again, which made nothing new; a first
 * deployment live and failing, with nothing to have kept serving instead; a deployment that failed
 * and was not switched to; one switched to that did not answer as itself in time
 * (`UNCONFIRMED_EXIT`); and a run another change of the edge overtook.
 */

/** The exit code of a deployment made live without the edge answering as it in time. */
export const UNCONFIRMED_EXIT = 3;

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;

/**
 * What a run came to, for whatever reads it after the run — a `--json` result, and nothing that
 * changes how the run ends: the exit code is the run's alone.
 *
 * `live` is a new deployment, switched to and answering as itself; `already-live` is a run of the
 * deployment that was live already, confirmed again, which made nothing new. A run whose exit code
 * is 0 is one or the other, and only the first is a deployment made.
 */
export type DeployOutcome =
  | {
      readonly kind: 'live' | 'already-live';
      readonly deploymentId: string;
      readonly url: string;
      readonly checks: readonly CheckResult[];
    }
  | {
      /** A project's first deployment, live from its upload, failing its checks. */
      readonly kind: 'first-failing';
      readonly deploymentId: string;
      readonly url: string;
      readonly checks: readonly CheckResult[];
    }
  | {
      /**
       * Live and failing its checks, and not the project's first: switched to, or the one live
       * already, run again and not answering as it should — or one that run could not confirm at
       * all. The edge serves it; what came before it was kept.
       */
      readonly kind: 'live-failing';
      readonly deploymentId: string;
      readonly url: string;
      readonly checks: readonly CheckResult[];
    }
  | {
      /** Failing its checks, and not switched to: the edge serves what it did. */
      readonly kind: 'not-switched';
      readonly deploymentId: string;
      readonly liveVersion: string;
      readonly liveDeployment: string | undefined;
      readonly checks: readonly CheckResult[];
    }
  | {
      /** Given the traffic, and not answering as itself in time (`UNCONFIRMED_EXIT`). */
      readonly kind: 'unconfirmed';
      readonly deploymentId: string;
      readonly url: string;
    }
  | {
      /** The edge's deployment changed under the run, which switched nothing. */
      readonly kind: 'overtaken';
      readonly deploymentId: string;
      readonly checks: readonly CheckResult[];
    };

/** What a report of a check-then-switch knows beside the activation, to say what to do next. */
export interface ReportContext {
  /** Whether the deployment was the project's first, live from its upload with nothing to keep. */
  readonly first?: boolean | undefined;
  /** The deployment the edge served before, where the run knew it. */
  readonly previous?: string | undefined;
  /**
   * What to run to confirm a switched deployment that did not answer in time, without deploying it
   * again; nothing for a run with no such command (a rollback).
   */
  readonly confirmWith?: string | undefined;
}

/** What a check-then-switch came to, said; what the command exits with. */
export function report(
  activation: Activation,
  deploymentId: string,
  origin: URL,
  context: ReportContext = {},
): number {
  switch (activation.kind) {
    case 'live': {
      console.log(`upwind: ${deploymentId} is live at ${origin.href}`);
      return 0;
    }
    case 'unconfirmed': {
      // Only a deploy names a command that confirms it: run after a rollback, a deploy of the bundle
      // on this machine would put that bundle back, not confirm the deployment rolled back to.
      const confirm =
        context.confirmWith === undefined
          ? ''
          : `; ${context.confirmWith} confirms it without deploying it again`;
      console.error(
        [
          `upwind: ${deploymentId} was given the edge's traffic, and ${origin.host} did not answer as it in time; it may still be on its way`,
          '  it is switched, and not confirmed: the deployments before it were kept',
          `  next: \`upwind deployments\` says what the edge serves${confirm}, and \`upwind rollback\` goes back`,
        ].join('\n'),
      );
      return UNCONFIRMED_EXIT;
    }
    case 'kept': {
      const before = context.previous === undefined ? '' : `, of ${context.previous}`;
      console.error(
        `upwind: ${deploymentId} failed its checks, and nothing was switched: the edge serves version ${activation.versionId}${before} as before`,
      );
      for (const reason of activation.reasons) {
        console.error(`  - ${reason}`);
      }
      console.error(
        '  next: fix what failed and run it again; `upwind preview --check` asks the same checks of a build on this machine',
      );
      return 1;
    }
    case 'failing': {
      console.error(
        context.first === true
          ? `upwind: ${deploymentId} is live, and failed its checks — it is the project's first deployment, so there was none to keep serving instead:`
          : `upwind: ${deploymentId} is live, and failed its checks:`,
      );
      for (const reason of activation.reasons) {
        console.error(`  - ${reason}`);
      }
      console.error(
        context.first === true
          ? '  next: fix what failed and deploy again; `upwind destroy --yes` takes the project down meanwhile'
          : '  next: fix what failed and deploy again, or go back with `upwind rollback`',
      );
      return 1;
    }
    case 'overtaken': {
      console.error(
        `upwind: the edge's deployment changed while this run checked ${deploymentId}; this run switched nothing and put nothing back — run it again`,
      );
      for (const reason of activation.reasons) {
        console.error(`  - ${reason}`);
      }
      return 1;
    }
  }
}

/** How long, from milliseconds: `48 s`, `3 min 12 s`. */
export function took(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / MS_PER_SECOND));
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  return minutes === 0
    ? `${String(seconds)} s`
    : `${String(minutes)} min ${String(seconds % SECONDS_PER_MINUTE)} s`;
}

/** Under the line that says where it is live: how long it took, and how each check was answered. */
export function summarize(
  run: { readonly startedAt?: number | undefined; readonly now?: (() => number) | undefined },
  checks: readonly CheckResult[],
): void {
  const now = run.now ?? Date.now;
  if (run.startedAt !== undefined) {
    console.log(`  took ${took(now() - run.startedAt)}`);
  }
  if (checks.length > 0) {
    console.log(`  checks: ${checks.map((checked) => describeResult(checked)).join('; ')}`);
  }
}

/** What an activation came to, as a run's outcome. */
export function outcomeOf(
  activation: Activation,
  deploymentId: string,
  origin: URL,
  input: {
    readonly checks: readonly CheckResult[];
    readonly previous: string | undefined;
    /** Whether it was the project's first deployment, with nothing before it to keep serving. */
    readonly first: boolean;
  },
): DeployOutcome {
  const url = origin.href;
  const { checks } = input;
  switch (activation.kind) {
    case 'live': {
      return { kind: 'live', deploymentId, url, checks };
    }
    case 'unconfirmed': {
      return { kind: 'unconfirmed', deploymentId, url };
    }
    case 'kept': {
      return {
        kind: 'not-switched',
        deploymentId,
        liveVersion: activation.versionId,
        liveDeployment: input.previous,
        checks,
      };
    }
    case 'failing': {
      return { kind: input.first ? 'first-failing' : 'live-failing', deploymentId, url, checks };
    }
    case 'overtaken': {
      return { kind: 'overtaken', deploymentId, checks };
    }
  }
}
