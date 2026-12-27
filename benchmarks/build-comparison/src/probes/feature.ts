/**
 * What a probe reports: one result per feature, made of named checks.
 *
 * A feature passes only when every one of its checks did. A probe that throws is a failed check
 * like any other, so a bug in a probe can never read as a feature that works.
 */

export interface Check {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface FeatureResult {
  readonly feature: string;
  readonly title: string;
  readonly ok: boolean;
  /** Why the probe did not run. A skipped probe is neither a pass nor a failure. */
  readonly skipped?: string;
  readonly checks: readonly Check[];
  /** Raw observations worth keeping beside the verdict: timings, identifiers, headers. */
  readonly evidence: Readonly<Record<string, unknown>>;
}

export interface ProbeContext {
  readonly initialResponse?: import('../lib/http.ts').HttpResult;
  /** No trailing slash. */
  readonly baseUrl: string;
  /** Wall-clock time just before the server process was started. */
  readonly serverStartedAtMs: number;
  /** What `app/edit-token.js` held when this build was made. */
  readonly editToken: string;
  /** The fixture's own source directory, for constants a probe shares with it. */
  readonly fixtureDir: string;
  /** Also load the page in a browser. Slower, so only the preflight asks for it. */
  readonly browser: boolean;
}

export interface FeatureRecorder {
  check: (name: string, ok: boolean, detail: string) => boolean;
  note: (key: string, value: unknown) => void;
  done: () => FeatureResult;
}

export function recorder(feature: string, title: string): FeatureRecorder {
  const checks: Check[] = [];
  const evidence: Record<string, unknown> = {};
  return {
    check(name, ok, detail) {
      checks.push({ name, ok, detail });
      return ok;
    },
    note(key, value) {
      evidence[key] = value;
    },
    done() {
      return {
        feature,
        title,
        ok: checks.length > 0 && checks.every((check) => check.ok),
        checks,
        evidence,
      };
    },
  };
}

/** Runs a probe so that an exception inside it becomes a failed check, not a crash. */
export async function guarded(
  feature: string,
  title: string,
  probe: (record: FeatureRecorder) => Promise<void>,
): Promise<FeatureResult> {
  const record = recorder(feature, title);
  try {
    await probe(record);
  } catch (error) {
    record.check(
      'the probe ran to its end',
      false,
      error instanceof Error ? (error.stack ?? error.message) : String(error),
    );
  }
  return record.done();
}

export function round(ms: number | undefined): number | undefined {
  return ms === undefined ? undefined : Math.round(ms * 10) / 10;
}
