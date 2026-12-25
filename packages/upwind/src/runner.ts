/**
 * The end of a server whose runner is gone. `npx upwind preview` and `pnpm exec upwind preview` put
 * the package manager between this process and whoever started it, and a signal sent to that one
 * alone ends it without a word to this one: the server would go on holding its port, under no name
 * its owner knows. So a command that serves until it is stopped takes the runner's end for its own
 * stop, and ends as `SIGTERM` ends it.
 *
 * Only under `npm exec` and `pnpm exec`, whose one job is the command they run. A script (`npm run`)
 * may leave a server in the background on purpose, and a shell may end before what it started. So
 * may a program run by `npx`, which detaches what is to outlive it: that is left alone as well.
 */

const LOOK_MS = 500;

/** Whether this process leads a group of its own, as one that was started detached does. */
function isDetached(): boolean {
  try {
    return process.kill(-process.pid, 0);
  } catch {
    return false;
  }
}

/** Stop this process once the `npx` or `pnpm exec` it was started by has ended. */
export function stopWithRunner(
  env: Readonly<Record<string, string | undefined>> = process.env,
): void {
  const runner = process.ppid;
  // Windows keeps naming the parent once it is gone.
  if (env['npm_command'] !== 'exec' || process.platform === 'win32' || isDetached()) {
    return;
  }
  const looking = setInterval(() => {
    if (process.ppid !== runner) {
      clearInterval(looking);
      process.kill(process.pid, 'SIGTERM');
    }
  }, LOOK_MS);
  looking.unref();
}
