import type { ChildProcess } from 'node:child_process';

import { UPWIND_BUILD_NOTES_ENV } from '@stayingupwind/core/paas';

import { memoryKills, whyKilled } from './killed.ts';
import { notesFile } from './notes.ts';
import { type BuildReport, reportOf } from './report.ts';
import { BuildUsage } from './usage.ts';

/** A build that has ended. */
export interface EndedBuild {
  readonly exitCode: number;
  readonly report: BuildReport;
  readonly workersBundle?: boolean;
  /** What to say of one that was ended, and so could not say anything itself. */
  readonly killed?: string | undefined;
}

/** Watches one build, from the moment this is made. */
export class BuildWatch {
  readonly #fromMs = Date.now();
  readonly #kills = memoryKills();
  readonly #notes = notesFile();
  readonly #usage = BuildUsage.watch();

  /** What is known of the build: how long it took, and what else can be read of it. */
  #result(failed: boolean): Pick<EndedBuild, 'report' | 'workersBundle'> {
    const toMs = Date.now();
    try {
      // Before anything else that may not be readable: their file is not to be left behind.
      const notes = this.#notes?.take() ?? {};
      const moments = this.#usage?.stop();
      return {
        report: reportOf({ fromMs: this.#fromMs, toMs, moments, notes, failed }),
        ...(!failed && notes.workersBundle === true && { workersBundle: true }),
      };
    } catch {
      // A file or a directory that this may not read: not a reason for a build that went well to fail.
      return { report: { durationMs: toMs - this.#fromMs, phases: [] } };
    }
  }

  /** What the build is to be given in its environment. */
  get env(): Readonly<Record<string, string>> {
    return this.#notes === undefined ? {} : { [UPWIND_BUILD_NOTES_ENV]: this.#notes.file };
  }

  /** Ends the watching, with the process of the build that ended, or that never started. */
  end({ exitCode, signalCode }: Pick<ChildProcess, 'exitCode' | 'signalCode'>): EndedBuild {
    const failed = exitCode !== 0;
    return {
      // A build that ended on a signal chose no code of its own, and produced nothing: a failure.
      exitCode: exitCode ?? 1,
      ...this.#result(failed),
      ...(failed && { killed: whyKilled(signalCode, this.#kills, memoryKills()) }),
    };
  }
}
