import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * What a machine remembers about telemetry between runs: whether its developer turned it off, the
 * random name its events go by, and whether it has been told that they are sent at all.
 *
 * One small JSON file under the user's configuration directory, shared by `upwind` and
 * `create-upwind`, so that turning telemetry off with one turns it off for both. Read and written
 * synchronously: it is a few hundred bytes read once as a command starts, and a run that could not
 * read or write it still runs — a configuration directory this process may not write to is a reason
 * to send nothing persistent, never a reason to fail a build.
 */

/** The file's own shape. Every field is optional: a file an older release wrote is still read. */
export interface TelemetryState {
  /** `false` once a developer ran `upwind telemetry disable`; nothing until they said anything. */
  readonly enabled?: boolean | undefined;
  /** The random UUID this machine's events go by. Never derived from anything about the machine. */
  readonly anonymousId?: string | undefined;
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
    notifiedAt: stringOrUndefined(record['notifiedAt']),
  };
}

/** Whether the state was written. A machine this cannot write to is told nothing about it. */
export function writeState(file: string, state: TelemetryState): boolean {
  try {
    mkdirSync(path.dirname(file), { recursive: true });

    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    return true;
  } catch {
    return false;
  }
}

/**
 * The state with an anonymous ID in it, written back when it had none.
 *
 * `persisted` says whether the ID will be the same on the next run: where the file could not be
 * written, every run is a new machine, and the events say so rather than counting it as one.
 */
export function withAnonymousId(
  file: string,
  state: TelemetryState,
): { readonly state: TelemetryState; readonly created: boolean; readonly persisted: boolean } {
  if (state.anonymousId !== undefined) {
    return { state, created: false, persisted: true };
  }
  const next: TelemetryState = { ...state, anonymousId: randomUUID() };
  return { state: next, created: true, persisted: writeState(file, next) };
}
