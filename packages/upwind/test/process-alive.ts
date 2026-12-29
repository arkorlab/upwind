import { readFileSync } from 'node:fs';

/**
 * Linux containers can have a PID 1 that never reaps orphans. A zombie still accepts signal 0,
 * but has already exited. The command name in procfs can itself contain spaces or parentheses.
 */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    if (process.platform !== 'linux') return true;
    const stat = readFileSync(`/proc/${String(pid)}/stat`, 'utf8');
    return stat.at(stat.lastIndexOf(')') + 2) !== 'Z';
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ESRCH' || code === 'ENOENT') return false;
    throw error;
  }
}
