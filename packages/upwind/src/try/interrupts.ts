import { rmSync } from 'node:fs';
import { constants } from 'node:os';

import { endPrograms } from './programs.ts';

const SIGNALS: readonly NodeJS.Signals[] = ['SIGHUP', 'SIGINT', 'SIGTERM'];
const SIGNAL_EXIT_BASE = 128;

/** What a process a signal ends exits with, as a shell reports it. */
export function exitCodeOf(signal: NodeJS.Signals): number {
  return SIGNAL_EXIT_BASE + constants.signals[signal];
}

/** The signals that end the run: the first stops what is running and cleans up, a second ends it now. */
export function interrupts(scratch: () => string | undefined): {
  readonly signal: AbortSignal;
  readonly by: () => NodeJS.Signals | undefined;
  readonly release: () => void;
} {
  const controller = new AbortController();
  let by: NodeJS.Signals | undefined;
  const handlers = SIGNALS.map((name) => {
    const handler = (): void => {
      if (by !== undefined) {
        endPrograms();
        const made = scratch();
        if (made !== undefined) {
          // What was just ended may still be writing.
          rmSync(made, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        }
        process.exit(exitCodeOf(name));
      }
      by = name;
      controller.abort(new Error(`stopped by ${name}`));
    };
    process.on(name, handler);
    return [name, handler] as const;
  });
  return {
    signal: controller.signal,
    by: () => by,
    release: () => {
      for (const [name, handler] of handlers) {
        process.off(name, handler);
      }
    },
  };
}
