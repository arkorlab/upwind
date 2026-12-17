import type { Properties } from './properties.ts';
import { createTelemetry, type Telemetry, type TelemetryOptions } from './telemetry.ts';

/**
 * Telemetry for `upwind` and `create-upwind`: anonymous, on by default, off with
 * `upwind telemetry disable`, `UPWIND_TELEMETRY_DISABLED=1` or `DO_NOT_TRACK=1`.
 *
 * A command starts one run (`startTelemetry`) and everything below it reports into that run through
 * the functions here, which do nothing when no run was started — a suite that calls a command's code
 * directly, or the development server's own worker process, reports nothing without being asked
 * not to.
 */

export { type Consent, describeRefusal, type DisabledBy, isSet } from './consent.ts';
export { agentOf, ciOf, packageManagerOf } from './environment.ts';
export { batchBodies, type CapturedEvent, POSTHOG_HOST, POSTHOG_PROJECT_KEY } from './posthog.ts';
export {
  isVersion,
  normalizeRemote,
  projectIdOf,
  projectProperties,
  rangeKind,
} from './project.ts';
export { defined, type Properties, type Value } from './properties.ts';
export { errorType, exceptionList, framesOf } from './errors.ts';
export {
  choicePath,
  ensureIdentity,
  readState,
  saveChoice,
  stateDirectory,
  statePath,
  type TelemetryState,
  updateState,
} from './state.ts';
export {
  createTelemetry,
  type Delivery,
  DOCS_URL,
  type Telemetry,
  type TelemetryOptions,
  type Tool,
} from './telemetry.ts';

/** This process's run, once one is started. */
const held: { current?: Telemetry } = {};

/** This process's run. A second call returns the first run: one process is one command. */
export function startTelemetry(options: TelemetryOptions): Telemetry {
  held.current ??= createTelemetry(options);
  return held.current;
}

/** This process's run, if one was started. */
export function activeTelemetry(): Telemetry | undefined {
  return held.current;
}

/** Properties for the command's completion. Nothing, where no run was started. */
export function note(properties: Properties): void {
  held.current?.note(properties);
}

export function capture(event: string, properties?: Properties): void {
  held.current?.capture(event, properties);
}

export function captureException(error: unknown, properties?: Properties): void {
  held.current?.captureException(error, properties);
}

/** Send what was captured so far, for a command that is about to run for a long time. */
export function flush(): void {
  held.current?.flush();
}
