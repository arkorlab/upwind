import { errorType } from '@stayingupwind/telemetry';

/**
 * A failed run's summary, for the person who ran it to read and — if they choose — paste into an
 * issue: the version of upwind and of Node.js, the operating system, the command, the stage it
 * failed at, an identifier for the failure, and the command to run next.
 *
 * Every field is one of a fixed set of words or a version number, never free text: no message, no
 * path, no user or host name, no account, no token, no line of a log. A message can hold any of
 * those, so it stays where it was printed, above the summary, and the summary is safe to copy
 * whole. Nothing here is sent anywhere — it is printed on stderr, and put in a `--json` result.
 */

export interface Diagnostics {
  readonly upwind: string;
  readonly node: string;
  readonly os: string;
  readonly command: string;
  /** Where the run stopped: one of the stages a command names (`recordStage`). */
  readonly stage: string;
  /** What stopped it: an error's kind and a code its library defines, or the stage's own name. */
  readonly error: string;
  /** What to run next, as a command with no path or value of the user's in it. */
  readonly next: string | undefined;
}

/** A stage is a word of this CLI's own, never anything typed. */
const STAGE = /^[a-z][a-z-]{0,39}$/u;
/** A code an error carries that its library defines: `ENOENT`, `ERR_INVALID_ARG_TYPE`. */
const ERROR_CODE = /^[A-Z][A-Z\d_]{1,47}$/u;
/** A Cloudflare API error code: a number. */
const API_CODE = /^\d{1,6}$/u;

const state: { stage: string | undefined } = { stage: undefined };

/** Where the run has got to; the last one recorded is the one a failure is reported at. */
export function recordStage(stage: string): void {
  if (STAGE.test(stage)) {
    state.stage = stage;
  }
}

/** The stage recorded last; for a test. */
export function recordedStage(): string | undefined {
  return state.stage;
}

/** Forget the stage; for a test, which runs more than one command in a process. */
export function resetStage(): void {
  state.stage = undefined;
}

const PLAN = 'upwind deploy --dry-run';
const LIST = 'upwind deployments';

/** What to run next, by where a command stopped: a command alone, never a path or a value. */
const NEXT_BY_STAGE: Readonly<Record<string, string>> = {
  'adapter-mismatch': PLAN,
  'build-failed': 'upwind build',
  'checks-failed': 'upwind preview --check',
  'no-credentials': PLAN,
  'refused-before-build': PLAN,
  'refused-by-account': PLAN,
  'refused-locally': PLAN,
  'stale-build': 'upwind deploy --build-only',
  unconfirmed: LIST,
  'not-switched': LIST,
  'first-failing': LIST,
  'live-failing': LIST,
  overtaken: LIST,
};

/** The identifier of what was thrown: its kind, and a code its library defines. */
export function errorIdentifier(error: unknown): string {
  if (error instanceof Error && error.name === 'CloudflareApiError') {
    const codes = (error as Error & { readonly codes?: unknown }).codes;
    const listed = Array.isArray(codes)
      ? codes.map(String).filter((code) => API_CODE.test(code))
      : [];
    return listed.length === 0 ? 'cloudflare-api' : `cloudflare-api-${listed.join('-')}`;
  }
  const type = errorType(error);
  const code =
    error instanceof Error ? (error as Error & { readonly code?: unknown }).code : undefined;
  return typeof code === 'string' && ERROR_CODE.test(code) ? `${type}:${code}` : type;
}

/** A run's summary, from what it recorded and how it ended. */
export function diagnosticsOf(input: {
  readonly version: string | undefined;
  readonly command: string;
  readonly exitCode: number;
  readonly error?: unknown;
  /** What to run next, where the stage alone does not say it: words of this CLI's own, as the rest are. */
  readonly next?: string | undefined;
}): Diagnostics {
  const stage = state.stage ?? (input.error === undefined ? 'finished' : 'unexpected');
  return {
    upwind: input.version ?? 'unknown',
    node: process.versions.node,
    os: `${process.platform} ${process.arch}`,
    command: input.command,
    stage,
    error:
      input.error === undefined ? `exit-${String(input.exitCode)}` : errorIdentifier(input.error),
    next: input.next ?? NEXT_BY_STAGE[stage] ?? `upwind ${input.command} --help`,
  };
}

/** The summary as it is printed, on two lines under one that says what it is. */
export function describeDiagnostics(diagnostics: Diagnostics): string {
  const fields = [
    `upwind ${diagnostics.upwind}`,
    `Node.js ${diagnostics.node}`,
    diagnostics.os,
    `command ${diagnostics.command}`,
    `stage ${diagnostics.stage}`,
    `error ${diagnostics.error}`,
  ];
  return [
    'upwind: summary of this failure, with no secrets, paths, account or log in it — yours to share if you choose:',
    `  ${fields.join(' · ')}`,
    ...(diagnostics.next === undefined ? [] : [`  next: ${diagnostics.next}`]),
  ].join('\n');
}
