import { type ChildProcess, execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { readProject } from '../src/project.ts';
import { type BatchTrace, RemoteSession } from '../src/session.ts';
import type { SyncOptions } from '../src/sync.ts';

export interface Target {
  url: string;
  /** Where the harness writes its edits. */
  root: string;
  batches: BatchTrace[];
  stop: () => Promise<void>;
  /** Bytes sent and received, where the target can tell. */
  transferred?: () => { in: number; out: number };
  /** One exchange with the other end, through the same connection as everything else. */
  ping?: () => Promise<unknown>;
}

export interface TargetOptions {
  root: string;
  port: number;
  host: string;
  sshConfig?: string;
  /** Prefix for a local dev server, such as `taskset -c 0,1`. */
  localPrefix: string[];
  sync?: Partial<SyncOptions>;
  mutagen: string;
  devCommand?: string;
}

async function waitFor(port: number, child?: ChildProcess) {
  for (let i = 0; i < 6000; i += 1) {
    const open = await new Promise<boolean>((done) => {
      const socket = connect(port, 'localhost');
      socket.on('connect', () => (socket.destroy(), done(true)));
      socket.on('error', () => done(false));
    });
    if (open) return;
    if (child && child.exitCode !== null) throw new Error(`exited with ${child.exitCode}`);
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`nothing listens on ${port}`);
}

/** `next dev` on this machine, with no part of the prototype. */
async function local({ root, port, localPrefix, devCommand }: TargetOptions): Promise<Target> {
  const project = readProject(root, devCommand);
  const command = project.dev.replaceAll('$PORT', String(port));
  const child = spawn(
    [...localPrefix, 'bash', '-c'][0]!,
    [...localPrefix, 'bash', '-c'].slice(1).concat(command),
    {
      cwd: root,
      stdio: process.env.UR_LOG ? 'inherit' : 'ignore',
      detached: true,
    },
  );
  // A run that is interrupted must not leave a server for the next one to find.
  const kill = () => {
    if (child.exitCode === null) process.kill(-child.pid!, 'SIGTERM');
  };
  process.on('exit', kill);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => process.exit(1));
  await waitFor(port, child);
  return {
    url: `http://localhost:${port}`,
    root,
    batches: [],
    stop: async () => {
      process.kill(-child.pid!, 'SIGTERM');
      await once(child, 'exit');
    },
  };
}

/** The prototype. */
async function prototype({
  root,
  port,
  host,
  sshConfig,
  sync,
  devCommand,
}: TargetOptions): Promise<Target> {
  const session = new RemoteSession({
    host,
    project: readProject(root, devCommand),
    sshArgs: sshConfig ? ['-F', sshConfig] : [],
    ...(sync && { sync }),
  });
  const batches: BatchTrace[] = [];
  session.on('batch', (batch) => batches.push(batch));
  session.on('warning', (text) => console.error('warning:', text));
  if (process.env.UR_LOG) session.on('log', (text) => process.stderr.write(text));
  await session.connect();
  await session.sync();
  await session.install();
  await session.forward(port);
  await session.startDev(port);
  return {
    url: `http://localhost:${port}`,
    root,
    batches,
    transferred: () => session.transferred,
    ping: () => session.request('ping'),
    stop: () => session.stop(),
  };
}

const REMOTE_DIRECTORY = '.upwind-remote-baseline';

/** `ssh` for the baselines: one connection for the commands, and its own for the forwarded port. */
function sshTools({ host, sshConfig }: TargetOptions) {
  const base = [...(sshConfig ? ['-F', sshConfig] : []), '-o', 'BatchMode=yes'];
  return {
    run: (command: string) =>
      execFileSync('ssh', [...base, host, command], { encoding: 'utf8', maxBuffer: 1 << 28 }),
    hold: (command: string, args: string[] = []) =>
      spawn('ssh', [...base, ...args, host, command], {
        stdio: ['pipe', process.env.UR_LOG ? 'inherit' : 'ignore', 'inherit'],
      }),
  };
}

async function remoteDev(options: TargetOptions, directory: string) {
  const { port } = options;
  const project = readProject(options.root, options.devCommand);
  const ssh = sshTools(options);
  ssh.run(`cd ${directory} && CI=1 ${project.install} >/dev/null 2>&1`);
  const command = project.dev.replaceAll('$PORT', String(port));
  // `cat` ends with the connection, and takes the dev server's group with it.
  const child = ssh.hold(
    `(cd ${directory}/${project.app} && exec setsid bash -c '${command}') & pid=$!; cat >/dev/null; kill -TERM -$pid; for i in $(seq 40); do kill -0 -$pid 2>/dev/null || exit 0; sleep 0.2; done; kill -KILL -$pid`,
    ['-L', `${port}:localhost:${port}`],
  );
  const stop = async () => {
    child.stdin!.end();
    await once(child, 'exit');
  };
  // The forwarded port answers before the dev server does, so ask the other end.
  ssh.run(
    `for i in $(seq 1500); do (exec 3<>/dev/tcp/localhost/${port}) 2>/dev/null && exit 0; sleep 0.02; done; exit 1`,
  );
  return { ssh, stop, url: `http://localhost:${port}` };
}

/** Mutagen for the files and `ssh -L` for the browser: what a person can put together today. */
async function mutagen(options: TargetOptions): Promise<Target> {
  const { root, host, sshConfig } = options;
  const directory = `${REMOTE_DIRECTORY}/mutagen`;
  const ssh = sshTools(options);
  // Mutagen takes a directory to find `ssh` in, and no configuration file for it.
  const tools = mkdtempSync(join(tmpdir(), 'ur-ssh-'));
  for (const name of ['ssh', 'scp']) {
    writeFileSync(
      join(tools, name),
      `#!/bin/sh\nPATH=/usr/bin:/bin exec ${name} ${sshConfig ? `-F '${sshConfig}'` : ''} "$@"\n`,
      { mode: 0o755 },
    );
  }
  const env = {
    ...process.env,
    MUTAGEN_DATA_DIRECTORY: '/tmp/ur-mutagen',
    MUTAGEN_SSH_PATH: tools,
  };
  const command = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync(options.mutagen, args, { env, encoding: 'utf8' });
    if (status !== 0) throw new Error(`mutagen ${args[0]}: ${stdout}${stderr}`);
    return stdout;
  };
  const home = ssh.run('pwd').trim();
  ssh.run(`rm -rf ${directory}; mkdir -p ${directory}`);
  // The daemon connects, not the command, so it has to be started with this environment.
  spawnSync(options.mutagen, ['sync', 'terminate', '--all'], { env });
  spawnSync(options.mutagen, ['daemon', 'stop'], { env });
  command(
    'sync',
    'create',
    '--mode=one-way-replica',
    '--ignore-vcs',
    '--ignore=node_modules,.next,next-env.d.ts,AGENTS.md,CLAUDE.md,*.tsbuildinfo',
    ...(process.env.UR_MUTAGEN_ARGS?.split(' ') ?? []),
    root,
    `${host}:${home}/${directory}`,
  );
  command('sync', 'flush', '--all');
  const dev = await remoteDev(options, directory);
  return {
    url: dev.url,
    root,
    batches: [],
    stop: async () => {
      await dev.stop();
      command('sync', 'terminate', '--all');
      command('daemon', 'stop');
    },
  };
}

/**
 * No synchronization: the harness writes into the remote copy itself, which only a lab on one machine
 * allows. The browser's traffic still crosses the link. This is the best a remote dev server can do,
 * and leaves out what an editor over SSH would spend to send the save.
 */
async function remoteFirst(options: TargetOptions): Promise<Target> {
  const directory = `${REMOTE_DIRECTORY}/first`;
  const ssh = sshTools(options);
  const home = ssh.run('pwd').trim();
  // Not over SSH: the harness has written files there as the user it runs as.
  rmSync(`${home}/${directory}`, { recursive: true, force: true });
  ssh.run(`mkdir -p ${directory}`);
  execFileSync('rsync', [
    '-a',
    '--exclude=node_modules',
    '--exclude=.next',
    '--exclude=.git',
    `${options.root}/`,
    `${home}/${directory}/`,
  ]);
  execFileSync('chown', ['-R', 'remote:', `${home}/${directory}`]);
  const dev = await remoteDev(options, directory);
  return { url: dev.url, root: `${home}/${directory}`, batches: [], stop: dev.stop };
}

export const TARGETS = { local, prototype, mutagen, 'remote-first': remoteFirst };
export type TargetName = keyof typeof TARGETS;
