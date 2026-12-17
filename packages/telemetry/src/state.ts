import { randomUUID } from 'node:crypto';
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * What a machine remembers about telemetry between runs: whether its developer turned it off, the
 * random name its events go by, the secret its projects' IDs are hashed with, and whether it has been
 * told that events are sent at all.
 *
 * One small JSON file under the user's configuration directory, shared by `upwind` and
 * `create-upwind`, so that turning telemetry off with one turns it off for both. Read and written
 * synchronously: it is a few hundred bytes read as a command starts, and a run that could not read
 * or write it still runs — a configuration directory this process may not write to is a reason to
 * send nothing persistent, never a reason to fail a build.
 *
 * Several commands can run at once, and a refusal must survive all of them. So every change is made
 * under a lock, to the file as it is at that moment rather than to a copy read earlier
 * (`updateState`), and lands by replacing the file whole: a reader never sees half of one, and a
 * write that fails leaves the one before it.
 */

/** The file's own shape. Every field is optional: a file an older release wrote is still read. */
export interface TelemetryState {
  /** `false` once a developer ran `upwind telemetry disable`; nothing until they said anything. */
  readonly enabled?: boolean | undefined;
  /** The random UUID this machine's events go by. Never derived from anything about the machine. */
  readonly anonymousId?: string | undefined;
  /**
   * The random secret a project's ID is hashed with (`projectIdOf`). Never sent: an event carries
   * the anonymous ID, and a salt anyone holding the events knew would let them confirm a guess at
   * which repository a project is.
   */
  readonly projectSalt?: string | undefined;
  /** When the notice that telemetry is collected was first printed here. */
  readonly notifiedAt?: string | undefined;
}

const FILE_NAME = 'telemetry.json';

/**
 * The directory the state lives in, by the conventions of each platform.
 *
 * `UPWIND_TELEMETRY_CONFIG_DIR` first, which is what a test and a locked-down machine use to put it
 * somewhere else; then `XDG_CONFIG_HOME`, which a developer who set it expects every tool to honour;
 * then the platform's own place.
 */
export function stateDirectory(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
  home: string = os.homedir(),
): string {
  const named = env['UPWIND_TELEMETRY_CONFIG_DIR'];
  if (named !== undefined && named !== '') {
    return named;
  }
  const xdg = env['XDG_CONFIG_HOME'];
  if (xdg !== undefined && xdg !== '') {
    return path.join(xdg, 'upwind');
  }
  if (platform === 'win32') {
    const appData = env['APPDATA'];
    return path.join(
      appData === undefined || appData === '' ? path.join(home, 'AppData', 'Roaming') : appData,
      'upwind',
    );
  }
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'Preferences', 'upwind');
  }
  return path.join(home, '.config', 'upwind');
}

export function statePath(directory: string): string {
  return path.join(directory, FILE_NAME);
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** The state in the file, or an empty one where there is no file or it is not one this reads. */
export function readState(file: string): TelemetryState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return {};
  }
  const record = parsed as Record<string, unknown>;
  return {
    enabled: typeof record['enabled'] === 'boolean' ? record['enabled'] : undefined,
    anonymousId: stringOrUndefined(record['anonymousId']),
    projectSalt: stringOrUndefined(record['projectSalt']),
    notifiedAt: stringOrUndefined(record['notifiedAt']),
  };
}

/** How long a change waits for another process's, and when a lock is taken to be abandoned. */
const LOCK_WAIT_MS = 2000;
const LOCK_STALE_MS = 10_000;
const LOCK_RETRY_MS = 10;

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)), 0, 0, ms);
}

function errorCode(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
}

/**
 * Take the lock beside the file, or say it could not be had. A lock older than any change takes is
 * one a process left behind when it was killed, and is taken over.
 */
function acquire(lock: string): boolean {
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx'));
      return true;
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') {
        return false;
      }
    }
    try {
      if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) {
        rmSync(lock, { force: true });
        continue;
      }
    } catch {
      // Released between the two calls: try again at once.
      continue;
    }
    if (Date.now() > deadline) {
      return false;
    }
    sleepSync(LOCK_RETRY_MS);
  }
}

/**
 * Change the state as it is now, under the lock, and replace the file with the result. What the
 * change returns is what was written, or nothing where nothing could be: no lock, no directory, a
 * disk that refused the write — in which case the file is as it was.
 */
export function updateState(
  file: string,
  change: (current: TelemetryState) => TelemetryState,
): TelemetryState | undefined {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
  } catch {
    return undefined;
  }
  const lock = `${file}.lock`;
  if (!acquire(lock)) {
    return undefined;
  }
  const temporary = `${file}.${String(process.pid)}.${randomUUID()}.tmp`;
  try {
    const next = change(readState(file));
    writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    renameSync(temporary, file);
    return next;
  } catch {
    rmSync(temporary, { force: true });
    return undefined;
  } finally {
    rmSync(lock, { force: true });
  }
}

/** A machine's identity: the ID its events go by, and the secret its projects are hashed with. */
export interface Identity {
  readonly anonymousId: string;
  readonly projectSalt: string;
  /** Whether this run made the ID: the machine's first. */
  readonly created: boolean;
  /** Whether the next run will have the same: where the file could not be written, it will not. */
  readonly persisted: boolean;
}

/**
 * This machine's identity, made and saved the first time it is asked for. Made under the lock and
 * merged into the file as it is then, so that a refusal saved a moment before survives it.
 */
export function ensureIdentity(file: string): Identity {
  const known = readState(file);
  if (known.anonymousId !== undefined && known.projectSalt !== undefined) {
    return {
      anonymousId: known.anonymousId,
      projectSalt: known.projectSalt,
      created: false,
      persisted: true,
    };
  }
  let created = false;
  const saved = updateState(file, (current) => {
    created = current.anonymousId === undefined;
    return {
      ...current,
      anonymousId: current.anonymousId ?? randomUUID(),
      projectSalt: current.projectSalt ?? randomUUID(),
    };
  });
  if (saved?.anonymousId === undefined || saved.projectSalt === undefined) {
    return {
      anonymousId: randomUUID(),
      projectSalt: randomUUID(),
      created: true,
      persisted: false,
    };
  }
  return {
    anonymousId: saved.anonymousId,
    projectSalt: saved.projectSalt,
    created,
    persisted: true,
  };
}
