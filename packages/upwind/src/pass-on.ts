import type { ChildProcess } from 'node:child_process';

/**
 * Passes a signal this process was sent on to a child it waits for, except a Ctrl+C on Windows. The
 * console gives that one to both, and `kill` there is no signal: it ends the child at once, with
 * everything it has in progress.
 */
export function passOn(child: Pick<ChildProcess, 'kill'>, signal: NodeJS.Signals): void {
  if (signal === 'SIGINT' && process.platform === 'win32') return;
  child.kill(signal);
}
