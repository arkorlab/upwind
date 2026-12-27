import { spawn } from 'node:child_process';
import path from 'node:path';

import { TOOL_ENV_PREFIXES } from '../config.ts';
import { hookOver } from '../hook.ts';

/**
 * The commands an application is installed, built and deployed by, each in the application's own
 * directory and with everything it says on standard error, since the hook's standard output is the
 * deployment's URL alone.
 */

/** What this tool and the suite's harness are told, and an application is not. */
const NOT_THE_APPLICATIONS: ReadonlySet<string> = new Set(['ADAPTER_DIR', 'NEXT_ADAPTER_PATH']);

export type Variables = Readonly<Record<string, string | undefined>>;

/** This process's environment without the tool's configuration, and with what is given. */
export function applicationEnv(extra: Variables = {}): NodeJS.ProcessEnv {
  const own = Object.entries(process.env).filter(([name]) => {
    return (
      !NOT_THE_APPLICATIONS.has(name) &&
      TOOL_ENV_PREFIXES.every((prefix) => !name.startsWith(prefix))
    );
  });
  return {
    ...Object.fromEntries(own),
    CI: '1',
    // As the hook runs a fixture's own commands: whatever package manager it names, pnpm runs.
    COREPACK_ENABLE_STRICT: '0',
    COREPACK_DEFAULT_TO_LATEST: '0',
    // And its `prebuild` with its `build`, whatever its settings for pnpm say.
    pnpm_config_enable_pre_post_scripts: 'true',
    NEXT_TELEMETRY_DISABLED: '1',
    ...extra,
  };
}

/**
 * What a build that is no Next.js adapter's is told, as upstream's own harness tells Vercel's builder
 * where it runs without one. Four fixtures (`cache-components` and three more) name a stub of an adapter
 * in their `next.config` unless they are told this, or given an adapter: `next build` then runs that
 * stub, and what it leaves is not what OpenNext reads. 66 of its Cache Components cases failed on it.
 */
export const NO_NEXT_ADAPTER = { NEXT_ENABLE_ADAPTER: '0' } as const;

export interface RunOptions {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly deadline?: number | undefined;
}

/** Run a command to its end; it fails where the command does, or where the hook's time is over. */
export async function run(
  file: string,
  args: readonly string[],
  options: RunOptions,
): Promise<void> {
  const { deadline } = options;
  // A process group of its own, so that all of it can be ended: what is started here is a package
  // manager, and the work is done further down.
  const child = spawn(file, args, {
    cwd: options.cwd,
    env: options.env,
    stdio: ['ignore', process.stderr, process.stderr],
    detached: true,
  });
  const end = (): void => {
    if (child.pid !== undefined) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // It is over already.
      }
    }
  };
  const timer =
    deadline === undefined ? undefined : setTimeout(end, Math.max(0, deadline - Date.now()));
  // Being a group of its own, it would outlive this process where that is ended.
  const signals = ['SIGHUP', 'SIGINT', 'SIGTERM'] as const;
  const interrupted = (signal: NodeJS.Signals): void => {
    end();
    process.kill(process.pid, signal);
  };
  for (const signal of signals) {
    process.once(signal, interrupted);
  }
  const what = `${path.basename(file)} ${args[0] ?? ''}`.trim();
  let code: number | null;
  try {
    code = await new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
  } finally {
    clearTimeout(timer);
    for (const signal of signals) {
      process.off(signal, interrupted);
    }
  }
  if (code !== 0 && hookOver(deadline)) {
    throw new Error(`the suite's hook timeout came first, during ${what}`);
  }
  if (code !== 0) {
    throw new Error(`${what} exited ${String(code)}`);
  }
}

/**
 * Install what an application asks for, once more where that fails: suites run side by side on one
 * pnpm store, and one that links a package while another still writes it there finds no file.
 */
export async function install(options: RunOptions): Promise<void> {
  const args = ['install', '--no-frozen-lockfile', '--prod=false'];
  try {
    await run('pnpm', args, options);
  } catch (error) {
    console.error(`${String(error)}; installing once more`);
    await run('pnpm', args, options);
  }
}
