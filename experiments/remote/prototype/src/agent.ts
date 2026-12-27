#!/usr/bin/env node
/**
 * The remote side of one session. It owns the session's copy of the source, installs its
 * dependencies, runs its dev server, and answers one client over a UNIX socket that only SSH reaches.
 *
 * It outlives the connection: a dropped network leaves the dev server and its memory as they are,
 * and the next connection finds them.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { connect, createServer } from 'node:net';
import { cpus, totalmem } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

import {
  type Change,
  Connection,
  decodeFiles,
  Frame,
  hashOf,
  statOf,
  Streams,
} from './protocol.ts';

const [sessionDirectory, socketPath] = process.argv.slice(2) as [string, string];
const source = join(sessionDirectory, 'src');
const staging = join(sessionDirectory, 'staging');
const statePath = join(sessionDirectory, 'state.json');
mkdirSync(source, { recursive: true });
rmSync(staging, { recursive: true, force: true });
mkdirSync(staging, { recursive: true });

interface Entry {
  hash: string;
  size: number;
  ctimeMs: number;
}
interface State {
  files: Record<string, Entry>;
  installed?: string;
}
const state: State = existsSync(statePath)
  ? (JSON.parse(readFileSync(statePath, 'utf8')) as State)
  : { files: {} };
const files = new Map(Object.entries(state.files));

let saving: NodeJS.Timeout | undefined;
function saveSoon() {
  saving ??= setTimeout(save, 1000);
}
function save() {
  clearTimeout(saving);
  saving = undefined;
  state.files = Object.fromEntries(files);
  writeFileSync(`${statePath}.tmp`, JSON.stringify(state));
  renameSync(`${statePath}.tmp`, statePath);
}

/** Refuses a path that would leave the session, itself or through a symlink already in the tree. */
function inside(path: string): string {
  const full = resolve(source, path);
  if (!full.startsWith(source + sep)) throw new Error(`path leaves the session: ${path}`);
  let parent = dirname(full);
  while (!existsSync(parent)) parent = dirname(parent);
  const real = realpathSync(parent);
  if (real !== realSource && !real.startsWith(realSource + sep)) {
    throw new Error(`path leaves the session through a link: ${path}`);
  }
  return full;
}
const realSource = realpathSync(source);

/** What is on the disk for a path the client once sent. Something here may have changed it since. */
function currentHash(path: string): string | undefined {
  const known = files.get(path);
  try {
    const full = join(source, path);
    const stat = lstatSync(full);
    if (stat.isSymbolicLink()) return `link:${readlinkSync(full)}`;
    if (!stat.isFile()) return undefined;
    if (known && known.size === stat.size && known.ctimeMs === stat.ctimeMs) return known.hash;
    return hashOf(readFileSync(full), stat.mode);
  } catch {
    return undefined;
  }
}

function record(path: string, hash: string) {
  const stat = lstatSync(join(source, path));
  files.set(path, { hash, size: stat.size, ctimeMs: stat.ctimeMs });
}

let staged = 0;
/** Applies a batch in order. Returns the paths whose patch had another base than this copy. */
function apply(payload: Buffer): { stale: string[]; errors: string[] } {
  const stale: string[] = [];
  const errors: string[] = [];
  // Contents are written beside the tree first and then renamed into it one after the other, so the
  // dev server never reads half a file and sees a batch's changes as close together as possible.
  const ready: (() => void)[] = [];
  for (const { change, body } of decodeFiles(payload)) {
    try {
      const full = inside(change.path);
      if (change.op === 'delete') ready.push(() => remove(change.path, full));
      else if (change.op === 'link') {
        inside(join(dirname(change.path), change.target));
        ready.push(() => {
          rmSync(full, { recursive: true, force: true });
          mkdirSync(dirname(full), { recursive: true });
          symlinkSync(change.target, full);
          record(change.path, `link:${change.target}`);
        });
      } else {
        let content: Uint8Array = body;
        if (change.op === 'patch') {
          const stat = statOf(full);
          const old = stat?.isFile() ? readFileSync(full) : Buffer.alloc(0);
          if (hashOf(old, stat?.mode ?? 0) !== change.base) {
            stale.push(change.path);
            continue;
          }
          content = Buffer.concat([
            old.subarray(0, change.head),
            body,
            old.subarray(old.length - change.tail),
          ]);
        }
        const temporary = join(staging, String(staged++));
        writeFileSync(temporary, content, { mode: change.mode });
        chmodSync(temporary, change.mode);
        ready.push(() => {
          makeRoom(full);
          renameSync(temporary, full);
          record(change.path, change.hash);
        });
      }
    } catch (error) {
      errors.push(`${change.path}: ${(error as Error).message}`);
    }
  }
  for (const step of ready) {
    try {
      step();
    } catch (error) {
      errors.push((error as Error).message);
    }
  }
  saveSoon();
  return { stale, errors };
}

/** A file may take the place of a directory, or a directory that of a file, when a branch changes. */
function makeRoom(full: string) {
  const parent = dirname(full);
  if (!existsSync(parent)) {
    let blocker = parent;
    while (!statOf(blocker)) blocker = dirname(blocker);
    if (!lstatSync(blocker).isDirectory()) {
      unlinkSync(blocker);
      files.delete(relative(source, blocker));
    }
    mkdirSync(parent, { recursive: true });
  }
  if (statOf(full)?.isDirectory()) {
    rmSync(full, { recursive: true });
    const under = `${relative(source, full)}/`;
    for (const path of files.keys()) if (path.startsWith(under)) files.delete(path);
  }
}

function remove(path: string, full: string) {
  files.delete(path);
  // A directory by now, whose own files are named one by one.
  if (statOf(full)?.isDirectory()) return;
  rmSync(full, { force: true });
  // Git has no empty directories, and an empty one left here would still be a route segment.
  for (let parent = dirname(full); parent !== source; parent = dirname(parent)) {
    try {
      rmdirSync(parent);
    } catch {
      break;
    }
  }
}

/** Compares the client's whole tree with this copy, removes what it no longer has, and asks for the rest. */
function reconcile(manifest: Record<string, string>) {
  const need: string[] = [];
  for (const [path, hash] of Object.entries(manifest)) {
    if (currentHash(path) !== hash) need.push(path);
    else if (!files.has(path)) record(path, hash);
  }
  let deleted = 0;
  // Only what a client sent is removed. What was generated here (`next-env.d.ts`, `.next`) stays.
  for (const path of [...files.keys()]) {
    if (path in manifest) continue;
    remove(path, inside(path));
    deleted += 1;
  }
  saveSoon();
  return { need, deleted };
}

/** Files the client sent that something on this machine has changed since: a codegen, or Next.js itself. */
const changedHere = () =>
  [...files].filter(([path, { hash }]) => currentHash(path) !== hash).map(([path]) => path);

// ---- processes ----------------------------------------------------------------------------------

let client: { connection: Connection; streams: Streams } | undefined;
const recentLog: string[] = [];
function log(text: string) {
  recentLog.push(text);
  if (recentLog.length > 200) recentLog.shift();
  client?.connection.send(Frame.LOG, 0, text);
}

function run(command: string, cwd: string, env: Record<string, string>): ChildProcess {
  const child = spawn('bash', ['-c', command], {
    cwd: join(source, cwd),
    env: { ...process.env, ...env },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout!.on('data', (chunk: Buffer) => log(chunk.toString()));
  child.stderr!.on('data', (chunk: Buffer) => log(chunk.toString()));
  return child;
}

let dev: { child: ChildProcess; port: number; startedAt: number; key: string } | undefined;

const listening = (port: number) =>
  new Promise<boolean>((done) => {
    const socket = connect(port, 'localhost');
    socket.on('connect', () => (socket.destroy(), done(true)));
    socket.on('error', () => done(false));
  });

async function startDev(options: {
  command: string;
  cwd: string;
  port: number;
  env: Record<string, string>;
}) {
  const key = JSON.stringify([options.command, options.cwd, options.env]);
  if (dev && dev.key === key && dev.child.exitCode === null) {
    return { port: dev.port, reused: true, ms: 0 };
  }
  await stopDev();
  let { port } = options;
  while (await listening(port)) port += 1;
  const started = performance.now();
  const child = run(options.command.replaceAll('$PORT', String(port)), options.cwd, {
    ...options.env,
    PORT: String(port),
    FORCE_COLOR: '1',
  });
  const mine = { child, port, startedAt: Date.now(), key };
  dev = mine;
  child.on('exit', (code, signal) => {
    if (dev !== mine) return;
    dev = undefined;
    client?.connection.json(Frame.EVENT, 0, { event: 'dev-exit', code, signal });
  });
  while (!(await listening(port))) {
    if (child.exitCode !== null) throw new Error(`the dev command exited with ${child.exitCode}`);
    await new Promise((r) => setTimeout(r, 20));
  }
  return { port, reused: false, ms: performance.now() - started };
}

/**
 * Lays the sessions of one repository out as Git lays out its worktrees, with the two small files that
 * Next.js reads to find them. A project that turned `turbopackSeedCacheFromWorktree` on then gets the
 * cache of another session from Next.js itself, with its own checks of what may be reused.
 */
function linkWorktree({ repository, root }: { repository: string; root: string }) {
  const administration = join(
    sessionDirectory,
    '..',
    '..',
    'repositories',
    repository,
    '.git',
    'worktrees',
    basename(sessionDirectory),
  );
  mkdirSync(administration, { recursive: true });
  const dotGit = join(source, root, '.git');
  writeFileSync(join(administration, 'gitdir'), `${dotGit}\n`);
  writeFileSync(dotGit, `gitdir: ${realpathSync(administration)}\n`);
}

/** A dev server nobody is connected to costs memory. Its cache is on the disk, so it starts again fast. */
let idleMinutes = 0;
let leftAt = Date.now();
setInterval(() => {
  if (dev && !client && idleMinutes > 0 && Date.now() - leftAt > idleMinutes * 60_000) {
    log(`stopped the dev server after ${idleMinutes} minutes without a connection\n`);
    void stopDev();
  }
}, 5000).unref();

async function stopDev() {
  const stopping = dev;
  dev = undefined;
  if (!stopping || stopping.child.exitCode !== null) return;
  const exited = new Promise((r) => stopping.child.on('exit', r));
  const signal = (name: NodeJS.Signals) => {
    try {
      process.kill(-stopping.child.pid!, name);
    } catch {
      /* already gone */
    }
  };
  // SIGTERM first: Turbopack writes its cache out on the way down.
  signal('SIGTERM');
  const timer = setTimeout(signal, 8000, 'SIGKILL');
  await exited;
  clearTimeout(timer);
}

async function install(options: { command: string; cwd: string; key: string }) {
  if (state.installed === options.key) return { skipped: true, ms: 0 };
  const started = performance.now();
  const child = run(options.command, options.cwd, { CI: '1' });
  const code = await new Promise((r) => child.on('exit', r));
  if (code !== 0) throw new Error(`\`${options.command}\` exited with ${code}`);
  state.installed = options.key;
  save();
  return { skipped: false, ms: performance.now() - started };
}

/** Memory and CPU of the dev server's process group, from /proc. PSS, so shared pages count once. */
function usage() {
  const pids: number[] = [];
  let rss = 0;
  let pss = 0;
  let ticks = 0;
  const group = dev?.child.pid;
  for (const name of group ? readdirSync('/proc') : []) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = readFileSync(`/proc/${name}/stat`, 'utf8');
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      if (Number(fields[2]) !== group) continue;
      pids.push(Number(name));
      ticks += Number(fields[11]) + Number(fields[12]);
      const rollup = readFileSync(`/proc/${name}/smaps_rollup`, 'utf8');
      rss += Number(/^Rss:\s+(\d+)/m.exec(rollup)?.[1] ?? 0);
      pss += Number(/^Pss:\s+(\d+)/m.exec(rollup)?.[1] ?? 0);
    } catch {
      /* the process ended while it was read */
    }
  }
  return {
    pids,
    rssMiB: rss / 1024,
    pssMiB: pss / 1024,
    cpuSeconds: ticks / 100,
    agentRssMiB: process.memoryUsage().rss / 1048576,
    machine: { cpus: cpus().length, model: cpus()[0]?.model, memoryMiB: totalmem() / 1048576 },
    devUptimeSeconds: dev ? (Date.now() - dev.startedAt) / 1000 : 0,
  };
}

const operations: Record<string, (options: any) => unknown> = {
  reconcile: ({ manifest }) => reconcile(manifest),
  install,
  worktree: linkWorktree,
  idle: ({ minutes }) => void (idleMinutes = minutes),
  dev: startDev,
  'stop-dev': stopDev,
  usage,
  ping: () => ({}),
  'changed-here': changedHere,
  read: ({ path }) => readFileSync(inside(path)).toString('base64'),
  shutdown: async () => {
    await stopDev();
    save();
    setTimeout(() => process.exit(0), 50);
  },
};

// ---- the client's connection --------------------------------------------------------------------

rmSync(socketPath, { force: true });
const server = createServer({ allowHalfOpen: true }, (socket) => {
  // One client at a time: a reconnecting one takes over from the connection it lost.
  if (client) {
    client.streams.closeAll();
    client.connection.socket.destroy();
  }
  const connection: Connection = new Connection(socket, (type, id, payload) => {
    if (streams.handle(type, id, payload)) return;
    if (type === Frame.FILES) {
      const started = performance.now();
      const { stale, errors } = apply(payload);
      connection.json(Frame.FILES_ACK, id, { stale, errors, applyMs: performance.now() - started });
    } else if (type === Frame.OPEN) {
      if (!dev) return connection.send(Frame.RESET, id);
      const upstream = connect({
        port: dev.port,
        host: 'localhost',
        noDelay: true,
        allowHalfOpen: true,
      });
      streams.add(id, upstream);
    } else if (type === Frame.REQUEST) {
      const { op, ...options } = JSON.parse(payload.toString());
      Promise.resolve()
        .then(() => operations[op]!(options))
        .then(
          (value) => connection.json(Frame.RESPONSE, id, { value }),
          (error: Error) => connection.json(Frame.RESPONSE, id, { error: error.message }),
        );
    }
  });
  const streams = new Streams(connection);
  const mine = { connection, streams };
  client = mine;
  connection.json(Frame.EVENT, 0, {
    event: 'hello',
    dev: dev && { port: dev.port },
    log: recentLog.slice(-20),
  });
  const gone = () => {
    streams.closeAll();
    if (client !== mine) return;
    client = undefined;
    leftAt = Date.now();
  };
  socket.on('error', gone);
  socket.on('end', () => socket.end());
  socket.on('close', gone);
});
server.listen(socketPath, () => chmodSync(socketPath, 0o600));
process.on('SIGTERM', () => void operations.shutdown!({}));
