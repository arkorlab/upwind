/** The machine and the toolchain a set of results was measured on. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import os from 'node:os';

import { BENCH_ROOT, fixtureDir } from './workspace.ts';

export interface Environment {
  readonly node: string;
  /** As it runs in an application, which names the version it is installed and built with. */
  readonly pnpm: string | undefined;
  /** Inherited by every build and every server, so part of what was measured. */
  readonly nodeOptions: string | undefined;
  readonly platform: string;
  readonly arch: string;
  readonly kernel: string;
  readonly os: string | undefined;
  readonly cpuModel: string | undefined;
  readonly logicalCpus: number;
  readonly totalMemoryBytes: number;
  /** The commit of this repository the harness and fixtures were read from. */
  readonly commit: string | undefined;
  readonly commitDirty: boolean | undefined;
}

function attempt(read: () => string): string | undefined {
  try {
    return read().trim();
  } catch {
    return undefined;
  }
}

export function describeEnvironment(): Environment {
  const release = attempt(() => readFileSync('/etc/os-release', 'utf8'));
  const status = attempt(() =>
    execFileSync('git', ['status', '--porcelain', '--', '.'], {
      cwd: BENCH_ROOT,
      encoding: 'utf8',
    }),
  );
  return {
    node: process.version,
    pnpm: attempt(() =>
      execFileSync('pnpm', ['--version'], { encoding: 'utf8', cwd: fixtureDir('core') }),
    ),
    nodeOptions: process.env['NODE_OPTIONS'],
    platform: process.platform,
    arch: process.arch,
    kernel: os.release(),
    os: release === undefined ? undefined : /^PRETTY_NAME="?([^"\n]*)"?$/mu.exec(release)?.[1],
    cpuModel: os.cpus()[0]?.model,
    logicalCpus: os.availableParallelism(),
    totalMemoryBytes: os.totalmem(),
    commit: attempt(() =>
      execFileSync('git', ['rev-parse', 'HEAD'], { cwd: BENCH_ROOT, encoding: 'utf8' }),
    ),
    commitDirty: status === undefined ? undefined : status !== '',
  };
}
