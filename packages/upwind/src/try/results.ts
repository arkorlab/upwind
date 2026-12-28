/** The JSON object a command of this CLI printed; nothing where it printed none. */
export function resultIn(stdout: string): Readonly<Record<string, unknown>> | undefined {
  try {
    return JSON.parse(stdout) as Readonly<Record<string, unknown>>;
  } catch {
    return undefined;
  }
}

/** What a result says went wrong, where it says. */
export function errorIn(result: Readonly<Record<string, unknown>> | undefined): string | undefined {
  const error = result?.['error'] as { readonly message?: unknown } | undefined;
  return typeof error?.message === 'string' ? error.message : undefined;
}

interface CheckJson {
  readonly build: { readonly judged: number; readonly passed: number };
  readonly failures?: { path: string; reason: string }[];
  readonly notJudged?: { path: string; reason: string }[];
  readonly notAsked?: { path: string; reason: string }[];
  readonly deployChecks?: { path: string; ok: boolean; reason?: string }[];
  readonly warnings?: string[];
}

/** Trust only a finished preview with internally consistent counts. */
export function checkIn(
  result: Readonly<Record<string, unknown>> | undefined,
): CheckJson | undefined {
  const check = result as unknown as CheckJson | undefined;
  const build = check?.build;
  if (
    build === undefined ||
    !Number.isSafeInteger(build.judged) ||
    !Number.isSafeInteger(build.passed) ||
    build.passed < 0 ||
    build.passed > build.judged
  ) {
    return undefined;
  }
  return check;
}
