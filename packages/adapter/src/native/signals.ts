/** How long after the first signal another one is still the same stop. */
const ONE_STOP_MS = 1000;
/** What a process ended by `SIGINT` exits with, as a shell reports it. */
const INTERRUPTED = 130;

/**
 * Calls `stop` for the first `SIGINT` or `SIGTERM`, and hears the ones after it: a signal nothing
 * listens for ends the process, and every answer under way with it. One Ctrl+C, or one stop of a
 * service, arrives more than once: from the terminal or the service manager, which signals the whole
 * process group, and from `upwind start` and a package manager, which each pass theirs on.
 *
 * A Ctrl+C that comes later is a person done waiting, and ends the server. A later `SIGTERM` is not:
 * what sends those has `SIGKILL` for it.
 */
export function onStop(stop: () => void): { release(): void } {
  let stoppedAt: number | undefined;
  const asked = (signal: NodeJS.Signals): void => {
    if (stoppedAt === undefined) {
      stoppedAt = performance.now();
      stop();
    } else if (signal === 'SIGINT' && performance.now() - stoppedAt > ONE_STOP_MS) {
      // eslint-disable-next-line n/no-process-exit, unicorn/no-process-exit -- the server is a process of its own
      process.exit(INTERRUPTED);
    }
  };
  process.on('SIGINT', asked);
  process.on('SIGTERM', asked);
  return {
    release: () => {
      process.off('SIGINT', asked);
      process.off('SIGTERM', asked);
    },
  };
}
