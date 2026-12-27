import { type ChildProcess, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { connect, createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Project } from './project.ts';
import { Connection, encodeFiles, Frame, Streams } from './protocol.ts';
import { type Batch, DEFAULT_SYNC, SourceTree, type SyncOptions } from './sync.ts';

const AGENT_FILES = ['agent.ts', 'protocol.ts'];

export interface SessionOptions {
  /** Anything `ssh` takes as a destination, a `Host` of `~/.ssh/config` included. */
  host: string;
  sshArgs?: string[];
  project: Project;
  sync?: Partial<SyncOptions>;
  env?: Record<string, string>;
  remoteNode?: string;
}

export interface BatchTrace {
  seq: number;
  paths: string[];
  bytes: number;
  /** All on this machine's clock. `ackedAt - sentAt - applyMs` is what the network took. */
  seenAt: number;
  readAt: number;
  sentAt: number;
  ackedAt: number;
  applyMs: number;
}

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/**
 * A development session on another machine. Events: `log` (text), `batch` (BatchTrace), `state`
 * (connected | disconnected), `dev-exit`, `warning` (text).
 */
export class RemoteSession extends EventEmitter {
  readonly options: SessionOptions;
  readonly tree: SourceTree;
  readonly #scratch = mkdtempSync(join(tmpdir(), 'upwind-remote-'));
  #ssh: ChildProcess | undefined;
  #connection: Connection | undefined;
  #streams: Streams | undefined;
  #servers: Server[] = [];
  #nextId = 1;
  #requests = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  #batches = new Map<number, { batch: Batch; sentAt: number; bytes: number; done: () => void }>();
  #synced = false;
  #closed = false;
  #reconnecting = false;
  #heartbeat: NodeJS.Timeout | undefined;
  /** Bytes of the connections that were replaced. */
  #past = { in: 0, out: 0 };

  constructor(options: SessionOptions) {
    super();
    this.options = options;
    const { root, git } = options.project;
    this.tree = new SourceTree(root, git, { ...DEFAULT_SYNC, ...options.sync }, (batch) => {
      // While disconnected, or before the first sync, the comparison on connecting covers this change.
      if (this.#synced) void this.#send(batch);
    });
  }

  get transferred() {
    return {
      in: this.#past.in + (this.#connection?.bytesIn ?? 0),
      out: this.#past.out + (this.#connection?.bytesOut ?? 0),
    };
  }

  get sshPid() {
    return this.#ssh?.pid;
  }

  /** Connects, starting the agent if it is not running. */
  async connect(): Promise<{ dev?: { port: number } }> {
    const sources = AGENT_FILES.map((name) =>
      readFileSync(join(import.meta.dirname, name), 'utf8'),
    );
    const version = createHash('sha256').update(sources.join('\0')).digest('hex').slice(0, 12);
    const { id } = this.options.project;
    const socketDirectory = `/tmp/upwind-remote-${id}`;
    const remoteSocket = `${socketDirectory}/agent.sock`;
    const localSocket = join(this.#scratch, `s${this.#nextId++}`);
    const node = this.options.remoteNode ?? 'node';
    // The agent comes over standard input and only when it is not there yet, so a reconnection is
    // one SSH handshake and one exchange. `flock` keeps two connections from both starting one.
    const bootstrap = `
      umask 077; base="$HOME/.upwind-remote"; agent="$base/agent/${version}"; session="$base/sessions/${id}"
      mkdir -p "$session" ${socketDirectory}; [ -O ${socketDirectory} ] || { echo "ERROR ${socketDirectory} belongs to someone else"; exit 1; }
      if [ -f "$agent/${AGENT_FILES.at(-1)}" ]; then echo HAVE; else echo NEED; mkdir -p "$agent"
        ${AGENT_FILES.map((name, i) => `head -c ${Buffer.byteLength(sources[i]!)} > "$agent/${name}.part" && mv "$agent/${name}.part" "$agent/${name}"`).join('\n')}
      fi
      exec 9>"$session/lock"; flock 9
      if ! { [ -f "$session/pid" ] && kill -0 "$(cat "$session/pid")" 2>/dev/null && [ -S ${remoteSocket} ]; }; then
        rm -f ${remoteSocket}
        setsid ${node} "$agent/agent.ts" "$session" ${remoteSocket} >>"$session/agent.log" 2>&1 </dev/null 9>&- &
        echo $! > "$session/pid"
        for i in $(seq 500); do [ -S ${remoteSocket} ] && break; sleep 0.02; done
      fi
      flock -u 9; [ -S ${remoteSocket} ] || { echo "ERROR the agent did not start"; tail -5 "$session/agent.log"; exit 1; }
      echo READY; exec cat >/dev/null`;
    const ssh = spawn(
      'ssh',
      [
        '-T',
        '-o',
        'BatchMode=yes',
        '-o',
        'ExitOnForwardFailure=yes',
        '-o',
        'ServerAliveInterval=5',
        '-o',
        'ServerAliveCountMax=3',
        '-o',
        'Compression=no',
        '-o',
        'ControlMaster=no',
        '-o',
        'ControlPath=none',
        ...(this.options.sshArgs ?? []),
        '-L',
        `${localSocket}:${remoteSocket}`,
        this.options.host,
        `bash -c ${quote(bootstrap)}`,
      ],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    );
    this.#ssh = ssh;
    let errors = '';
    ssh.stdin.on('error', () => {});
    ssh.stderr.setEncoding('utf8').on('data', (text: string) => (errors += text));
    let output = '';
    await new Promise<void>((ready, failed) => {
      ssh.on('error', failed);
      ssh.on('exit', (code) =>
        failed(new Error(`ssh exited with ${code}: ${errors.trim()} ${output.trim()}`)),
      );
      ssh.stdout.setEncoding('utf8').on('data', (text: string) => {
        output += text;
        if (output.includes('NEED\n')) {
          output = output.replace('NEED\n', '');
          ssh.stdin.write(sources.join(''));
        }
        if (output.includes('READY\n')) ready();
      });
    });

    const socket = connect(localSocket);
    socket.setNoDelay(true);
    let hello!: (value: { dev?: { port: number } }) => void;
    const greeted = new Promise<{ dev?: { port: number } }>((r) => (hello = r));
    const connection = new Connection(socket, (type, id, payload) => {
      if (this.#streams?.handle(type, id, payload)) return;
      if (type === Frame.LOG) this.emit('log', payload.toString());
      else if (type === Frame.RESPONSE) {
        const { value, error } = JSON.parse(payload.toString());
        const request = this.#requests.get(id);
        this.#requests.delete(id);
        if (error === undefined) request?.resolve(value);
        else request?.reject(new Error(error));
      } else if (type === Frame.FILES_ACK) this.#acknowledged(id, JSON.parse(payload.toString()));
      else if (type === Frame.EVENT) {
        const event = JSON.parse(payload.toString());
        if (event.event === 'hello') hello(event);
        else this.emit(event.event, event);
      }
    });
    this.#connection = connection;
    this.#streams = new Streams(connection);
    const lost = () => {
      if (this.#connection !== connection) return;
      this.#lost();
    };
    socket.on('error', lost);
    socket.on('close', lost);
    ssh.removeAllListeners('exit').on('exit', lost);
    const greeting = await Promise.race([
      greeted,
      once(socket, 'close').then(() =>
        Promise.reject(new Error('the connection closed before the agent answered')),
      ),
    ]);
    // SSH notices a dead network after 15 seconds. A frame that is not answered in 4 says so sooner.
    this.#heartbeat = setInterval(() => {
      const timer = setTimeout(lost, 4000);
      this.request('ping').then(
        () => clearTimeout(timer),
        () => clearTimeout(timer),
      );
    }, 2000);
    this.emit('state', 'connected');
    return greeting;
  }

  #disconnect() {
    clearInterval(this.#heartbeat);
    this.#synced = false;
    this.#past = this.transferred;
    const connection = this.#connection;
    this.#connection = undefined;
    connection?.socket.destroy();
    this.#streams?.closeAll();
    this.#streams = undefined;
    this.#ssh?.removeAllListeners('exit');
    this.#ssh?.kill();
    for (const { reject } of this.#requests.values()) reject(new Error('disconnected'));
    this.#requests.clear();
    for (const { done } of this.#batches.values()) done();
    this.#batches.clear();
  }

  #lost() {
    this.#disconnect();
    if (this.#closed || this.#reconnecting) return;
    this.#reconnecting = true;
    this.emit('state', 'disconnected');
    void (async () => {
      for (let wait = 100; !this.#closed; wait = Math.min(wait * 2, 5000)) {
        try {
          await this.connect();
          await this.sync();
          break;
        } catch (error) {
          this.#disconnect();
          this.emit('warning', `reconnecting: ${(error as Error).message}`);
          await new Promise((r) => setTimeout(r, wait));
        }
      }
      this.#reconnecting = false;
    })();
  }

  request<T = unknown>(op: string, options: Record<string, unknown> = {}): Promise<T> {
    const connection = this.#connection;
    if (!connection) return Promise.reject(new Error('disconnected'));
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      this.#requests.set(id, { resolve, reject });
      connection.json(Frame.REQUEST, id, { op, ...options });
    });
  }

  #send(batch: Batch): Promise<void> {
    const seq = this.#nextId++;
    const payload = encodeFiles(batch.changes, batch.bodies);
    return new Promise((done) => {
      this.#batches.set(seq, { batch, sentAt: performance.now(), bytes: payload.length, done });
      this.#connection!.send(Frame.FILES, seq, payload);
    });
  }

  #acknowledged(seq: number, answer: { stale: string[]; errors: string[]; applyMs: number }) {
    const sent = this.#batches.get(seq);
    if (!sent) return;
    this.#batches.delete(seq);
    for (const error of answer.errors) this.emit('warning', `not written on the remote: ${error}`);
    if (answer.stale.length > 0)
      for (const again of this.tree.whole(answer.stale)) void this.#send(again);
    const { batch, sentAt, bytes, done } = sent;
    done();
    this.emit('batch', {
      seq,
      bytes,
      sentAt,
      paths: batch.changes.map(({ path }) => path),
      seenAt: batch.seenAt,
      readAt: batch.readAt,
      ackedAt: performance.now(),
      applyMs: answer.applyMs,
    } satisfies BatchTrace);
  }

  /** Makes the remote copy the same as the local tree, sending only what differs. */
  async sync() {
    const started = performance.now();
    this.tree.refresh();
    const manifest = this.tree.manifest();
    // From here every change is sent as it happens. One that the comparison also names is sent twice,
    // in order, which is harmless.
    this.#synced = true;
    const { need, deleted } = await this.request<{ need: string[]; deleted: number }>('reconcile', {
      manifest,
    });
    let bytes = 0;
    const sending: Promise<void>[] = [];
    for (const batch of this.tree.whole(need)) {
      bytes += batch.bodies.reduce((sum, body) => sum + body.length, 0);
      sending.push(this.#send(batch));
    }
    await Promise.all(sending);
    return {
      files: Object.keys(manifest).length,
      sent: need.length,
      deleted,
      bytes,
      ms: performance.now() - started,
    };
  }

  install(project = this.options.project) {
    const { install: command, installKey: key } = project;
    return this.request<{ skipped: boolean; ms: number }>('install', { command, cwd: '.', key });
  }

  async startDev(port: number) {
    const { dev: command, app: cwd, git, repository } = this.options.project;
    if (git) await this.request('worktree', { repository, root: '.' });
    return this.request<{ port: number; reused: boolean; ms: number }>('dev', {
      command,
      cwd,
      port,
      env: this.options.env ?? {},
    });
  }

  /** Listens on localhost only, on both of its addresses, and carries each connection to the dev server. */
  async forward(port: number): Promise<number> {
    const accept = (socket: Socket) => {
      const connection = this.#connection;
      if (!connection || !this.#streams) return socket.destroy();
      socket.setNoDelay(true);
      const id = this.#nextId++;
      connection.send(Frame.OPEN, id);
      this.#streams.add(id, socket);
    };
    for (const host of ['127.0.0.1', '::1']) {
      const server = createServer({ allowHalfOpen: true }, accept);
      const listening = new Promise<void>((done, failed) => {
        server.on('error', failed);
        server.listen(port, host, done);
      });
      try {
        await listening;
        this.#servers.push(server);
      } catch (error) {
        if (host === '127.0.0.1') throw error;
      }
      if (port === 0) port = (server.address() as { port: number }).port;
    }
    return port;
  }

  /** Leaves the remote session running. `stop` ends it. */
  async close() {
    this.#closed = true;
    for (const server of this.#servers) server.close();
    this.#disconnect();
    this.tree.close();
    rmSync(this.#scratch, { recursive: true, force: true });
  }

  async stop() {
    await this.request('shutdown');
    await this.close();
  }
}
