import { randomUUID } from 'node:crypto';

import { type Consent, consentOf, isSet } from './consent.ts';
import { environmentProperties } from './environment.ts';
import { errorType, exceptionList } from './errors.ts';
import {
  batchBodies,
  batchUrl,
  type CapturedEvent,
  POSTHOG_HOST,
  POSTHOG_PROJECT_KEY,
  sendDetached,
} from './posthog.ts';
import { isVersion, projectProperties } from './project.ts';
import type { Properties } from './properties.ts';
import {
  ensureIdentity,
  type Identity,
  readState,
  stateDirectory,
  statePath,
  updateState,
} from './state.ts';

/**
 * One run's telemetry: the events a command captures, and their delivery when it ends.
 *
 * A run records three kinds of event. `command started` as the command is understood; `command
 * completed` as the process exits, with how long it ran, what it exited with and everything the
 * command noted along the way (`note`); and `$exception`, PostHog's own, for an error a command
 * failed with. A run that never completes — a machine switched off under it — is the started event
 * with no completion after it, which is itself something worth counting.
 *
 * Nothing waits for delivery (`sendDetached`), and nothing here throws: every method of a run that
 * records nothing is a method that does nothing, so a command calls them without asking first.
 */

export type Tool = 'upwind' | 'create-upwind';

/** Where a run's events go. */
export type Delivery = 'posthog' | 'debug' | 'off';

export interface TelemetryOptions {
  readonly tool: Tool;
  readonly version: string | undefined;
  readonly env?: NodeJS.ProcessEnv | undefined;
  /** The run's own arguments asked for no telemetry (`create-upwind --no-telemetry`). */
  readonly refusedByFlag?: boolean | undefined;
  /** Overrides for a test: what is sent where, and when it is. */
  readonly key?: string | undefined;
  readonly host?: string | undefined;
  readonly deliver?: ((events: readonly CapturedEvent[]) => void) | undefined;
  readonly send?: ((url: string, body: string) => void) | undefined;
  readonly print?: ((text: string) => void) | undefined;
  readonly now?: (() => number) | undefined;
  readonly onExit?: ((listener: (code: number) => void) => void) | undefined;
  /** Whether this runs from this repository's TypeScript rather than from a published release. */
  readonly fromSources?: boolean | undefined;
}

export interface Telemetry {
  readonly consent: Consent;
  readonly delivery: Delivery;
  /** The random ID this machine's events go by, where anything is recorded. */
  readonly anonymousId: string | undefined;
  /** The file `upwind telemetry` reads and writes. */
  readonly statePath: string;
  /** The command this run is, and what was asked of it; records `command started`. */
  start: (command: string, properties?: Properties) => void;
  /** Properties for `command completed`, merged over what was noted before. */
  note: (properties: Properties) => void;
  /** The project the command runs in, on every event from here on. */
  project: (projectDir: string) => void;
  capture: (event: string, properties?: Properties) => void;
  captureException: (error: unknown, properties?: Properties) => void;
  /** Deliver what was captured so far, for a command that will run for a long time yet. */
  flush: () => void;
  /** Record `command completed` and deliver everything; called by the `exit` event. */
  finish: (exitCode: number) => void;
}

export const DOCS_URL = 'https://github.com/arkorlab/upwind/blob/main/docs/telemetry.md';

/** What the first run on a machine prints, before anything is sent from it. */
function noticeOf(tool: Tool): string {
  const forRun = tool === 'create-upwind' ? ', `--no-telemetry` for one run,' : '';
  return `Attention: ${tool} collects anonymous telemetry about how it is used — which commands run, how
long they take, whether they succeed, and on what kind of machine and project — and never the
contents of a project or anything that names you. It helps decide what to fix and build next.
Turn it off with \`upwind telemetry disable\`${forRun} or UPWIND_TELEMETRY_DISABLED=1 or DO_NOT_TRACK=1.
${DOCS_URL}
`;
}

function deliveryOf(consent: Consent, env: NodeJS.ProcessEnv, fromSources: boolean): Delivery {
  const debug = isSet(env['UPWIND_TELEMETRY_DEBUG']);
  // Debug mode shows what would be sent and sends nothing, so it is also how a release that names no
  // project yet is checked before it does.
  const permitted = consent.enabled || (debug && consent.by === 'unconfigured');
  if (!permitted) {
    return 'off';
  }
  if (debug) {
    return 'debug';
  }
  // A run from this repository's sources is upwind's own development, its CI, or a fixture built
  // against the workspace: none of it is anyone using upwind.
  return fromSources ? 'off' : 'posthog';
}

function printEvents(print: (text: string) => void, events: readonly CapturedEvent[]): void {
  for (const event of events) {
    print(
      `[upwind telemetry] ${event.event} ${JSON.stringify({ distinct_id: event.distinctId, timestamp: event.timestamp, ...event.properties }, null, 2)}\n`,
    );
  }
}

/**
 * The tool's own version as a published release names it — `0.6.0`, `0.7.0-canary.2` — and `other`
 * for a build of anyone's own, whose version may say whose it is.
 */
function releaseOf(version: string | undefined): string | undefined {
  if (version === undefined) {
    return undefined;
  }
  return isVersion(version) ? version : 'other';
}

/** This machine's identity, where anything is recorded; nothing is made or saved where not. */
function identityOf(delivery: Delivery, file: string): Identity | undefined {
  return delivery === 'off' ? undefined : ensureIdentity(file);
}

/** Print the notice the first time anything is sent from this machine, and remember that it was. */
function announce(
  tool: Tool,
  delivery: Delivery,
  file: string,
  output: { readonly print: (text: string) => void; readonly now: () => number },
): void {
  if (delivery !== 'posthog') {
    return;
  }
  if (readState(file).notifiedAt !== undefined) {
    return;
  }
  output.print(`${noticeOf(tool)}\n`);
  const at = new Date(output.now()).toISOString();
  updateState(file, (current) => ({ ...current, notifiedAt: current.notifiedAt ?? at }));
}

export function createTelemetry(options: TelemetryOptions): Telemetry {
  const env = options.env ?? process.env;
  const key = options.key ?? POSTHOG_PROJECT_KEY;
  const host = options.host ?? POSTHOG_HOST;
  const now = options.now ?? Date.now;
  const version = releaseOf(options.version);
  const print =
    options.print ??
    ((text: string): void => {
      process.stderr.write(text);
    });
  const file = statePath(stateDirectory(env));
  const consent = consentOf({
    env,
    state: readState(file),
    refusedByFlag: options.refusedByFlag,
    configured: key !== '',
  });
  const delivery = deliveryOf(consent, env, options.fromSources ?? import.meta.url.endsWith('.ts'));
  const identity = identityOf(delivery, file);
  const send =
    options.send ??
    ((url: string, body: string): void => {
      sendDetached(url, body, env);
    });

  const runId = randomUUID();
  const queue: CapturedEvent[] = [];
  let common: Properties = {};
  let noted: Properties = {};
  let command: string | undefined;
  let startedAt: number | undefined;
  let failedWith: string | undefined;
  let finished = false;
  let revoked = false;

  /**
   * Whether the developer has turned telemetry off since this run began — `upwind telemetry
   * disable` in another terminal while a server runs here. Asked before anything is recorded and
   * again before anything is handed over, so that once telemetry is off nothing more is noted, kept
   * or sent, not only nothing sent; what was queued and noted is dropped. The choice is a file of a
   * few bytes, read once per question.
   */
  const refusedSince = (): boolean => {
    if (!revoked && readState(file).enabled === false) {
      revoked = true;
      queue.length = 0;
      noted = {};
    }
    return revoked;
  };

  const recording = (): boolean => identity !== undefined && !refusedSince();

  const deliver =
    options.deliver ??
    ((events: readonly CapturedEvent[]): void => {
      if (delivery === 'debug') {
        printEvents(print, events);
        return;
      }
      for (const body of batchBodies(key, events)) {
        // Asked again before every sender, not only once before the first: a batch split in several
        // takes a launch each, and a choice made while the first started holds for the rest.
        if (refusedSince()) {
          return;
        }
        send(batchUrl(host), body);
      }
    });

  const ensureCommon = (): Properties => {
    if (Object.keys(common).length === 0) {
      common = {
        tool: options.tool,
        tool_version: version,
        $lib: options.tool,
        $lib_version: version,
        // Nobody is identified, so PostHog keeps no person profile for these events, and no
        // location is looked up from the address a request came from.
        $process_person_profile: false,
        $geoip_disable: true,
        run_id: runId,
        is_first_run: identity?.created,
        persistent_id: identity?.persisted,
        ...environmentProperties(env),
      };
    }
    return common;
  };

  const capture = (event: string, properties: Properties = {}): void => {
    if (identity === undefined || !recording()) {
      return;
    }
    try {
      queue.push({
        event,
        distinctId: identity.anonymousId,
        timestamp: new Date(now()).toISOString(),
        properties: { ...ensureCommon(), command, ...properties },
      });
    } catch {
      // A property that could not be read is an event lost, not a command broken.
    }
  };

  const flush = (): void => {
    if (queue.length === 0 || refusedSince()) {
      return;
    }
    const events = queue.splice(0);
    try {
      deliver(events);
    } catch {
      // Delivery is best effort, from the first line to the last.
    }
  };

  const finish = (exitCode: number): void => {
    if (finished || command === undefined) {
      flush();
      return;
    }
    finished = true;
    capture('command completed', {
      ...noted,
      exit_code: exitCode,
      success: exitCode === 0 && failedWith === undefined,
      error_type: failedWith,
      duration_ms: startedAt === undefined ? undefined : now() - startedAt,
    });
    flush();
  };

  return {
    consent,
    delivery,
    anonymousId: identity?.anonymousId,
    statePath: file,
    start: (name, properties = {}) => {
      if (command !== undefined || !recording()) {
        return;
      }
      announce(options.tool, delivery, file, { print, now });
      command = name;
      startedAt = now();
      noted = { ...properties };
      capture('command started', properties);
      const onExit =
        options.onExit ??
        ((listener: (code: number) => void): void => {
          process.once('exit', listener);
        });
      onExit(finish);
    },
    note: (properties) => {
      if (!recording()) {
        return;
      }
      noted = { ...noted, ...properties };
    },
    project: (projectDir) => {
      if (identity === undefined || !recording()) {
        return;
      }
      try {
        // Hashed with the machine's own secret, which no event carries, and not with the ID every
        // event does: a salt the reader of the events knew would let them check a guess.
        common = { ...ensureCommon(), ...projectProperties(projectDir, identity.projectSalt) };
      } catch {
        // What could not be read about the project is left out.
      }
    },
    capture,
    captureException: (error, properties = {}) => {
      // Called from a command's own error handling, before it prints what went wrong, so nothing
      // here may throw or so much as touch the error where nothing is recorded: an error with a
      // stack some formatter made an array of, or a getter that throws, must still reach its
      // developer as it was.
      if (!recording()) {
        return;
      }
      try {
        failedWith ??= errorType(error);
        capture('$exception', {
          ...properties,
          $exception_list: exceptionList(error, true) as unknown as Properties[string],
          $exception_level: 'error',
        });
      } catch {
        failedWith ??= 'Unknown';
      }
    },
    flush,
    finish,
  };
}
