import type { TelemetryState } from './state.ts';

/**
 * Whether this run reports anything, and if not, who said so.
 *
 * Telemetry is on unless something says otherwise, and four things can, in this order:
 *
 * - `DO_NOT_TRACK`, the convention a developer sets once for every tool that honours it;
 * - `UPWIND_TELEMETRY_DISABLED`, this project's own variable, for a machine or a CI job;
 * - `upwind telemetry disable`, remembered for this machine (`state.ts`);
 * - a run asked with a flag of its own, `create-upwind --no-telemetry`.
 *
 * And one thing that is nobody's choice: a release built with no PostHog project to send to
 * (`POSTHOG_PROJECT_KEY`) reports nothing, and says that instead of pretending otherwise.
 */

export type DisabledBy =
  | 'DO_NOT_TRACK'
  | 'UPWIND_TELEMETRY_DISABLED'
  | 'config'
  | 'flag'
  | 'unconfigured';

export type Consent =
  | { readonly enabled: true }
  | { readonly enabled: false; readonly by: DisabledBy };

/** Values that mean "no" for a variable whose presence means "yes". */
const FALSE_WORDS: ReadonlySet<string> = new Set(['', '0', 'false', 'no', 'off']);

/** Whether an environment variable is set to something that means it. */
export function isSet(value: string | undefined): boolean {
  return value !== undefined && !FALSE_WORDS.has(value.trim().toLowerCase());
}

export interface ConsentInputs {
  readonly env: NodeJS.ProcessEnv;
  readonly state: TelemetryState;
  /** A run whose own arguments asked for no telemetry. */
  readonly refusedByFlag?: boolean | undefined;
  /** Whether this build has a project to send to at all. */
  readonly configured: boolean;
}

export function consentOf(inputs: ConsentInputs): Consent {
  const { env, state } = inputs;
  if (isSet(env['DO_NOT_TRACK'])) {
    return { enabled: false, by: 'DO_NOT_TRACK' };
  }
  if (isSet(env['UPWIND_TELEMETRY_DISABLED'])) {
    return { enabled: false, by: 'UPWIND_TELEMETRY_DISABLED' };
  }
  if (state.enabled === false) {
    return { enabled: false, by: 'config' };
  }
  if (inputs.refusedByFlag === true) {
    return { enabled: false, by: 'flag' };
  }
  if (!inputs.configured) {
    return { enabled: false, by: 'unconfigured' };
  }
  return { enabled: true };
}

/** What `upwind telemetry status` says of a refusal. */
export function describeRefusal(by: DisabledBy): string {
  switch (by) {
    case 'DO_NOT_TRACK': {
      return 'DO_NOT_TRACK is set';
    }
    case 'UPWIND_TELEMETRY_DISABLED': {
      return 'UPWIND_TELEMETRY_DISABLED is set';
    }
    case 'config': {
      return 'it was turned off with `upwind telemetry disable`';
    }
    case 'flag': {
      return 'this run was asked not to';
    }
    case 'unconfigured': {
      return 'this build of upwind names no PostHog project to send to';
    }
  }
}
