import { NO_API_ROOM } from './account/client.ts';

/**
 * What a run keeps of a shard's suites for a compatibility record, and nothing more: which suites the
 * shard was to run, and for each suite that ran, every case's name and status. A case's messages are
 * left out — they quote the application's URLs, its output and whatever else the suite printed — but
 * a case that failed only because Jest's `test.failing` saw its body complete says so (`failure`):
 * that is how a case upstream expects to fail on its own provider reads where the body did what it
 * asked of a deployment here. The messages are read where the run ran, to judge it (`judge.ts`),
 * and are not kept.
 */

/** Jest's own words for a `test.failing` case whose body completed. */
const FAILING_TEST_PASSED = 'Failing test passed even though it was supposed to fail';

/** One case of a suite, as kept. */
export interface KeptCase {
  readonly ancestorTitles: readonly string[];
  readonly title: string;
  readonly fullName: string;
  /** Jest's status for the case, as it wrote it: `passed`, `failed`, `pending` and the rest. */
  readonly status: string;
  /**
   * For a failed case only: `failing-test-passed` where Jest's refusal of a `test.failing` case whose
   * body completed is all it failed with. Account runs also distinguish a deployment
   * blocked by the API budget or a timed-out API call from an assertion failure.
   */
  readonly failure?: 'failing-test-passed' | 'api-budget' | 'api-timeout' | 'other';
}

/** One case of a suite as Jest wrote it: its names and status, and what it failed with. */
export interface JestCase extends Omit<KeptCase, 'failure'> {
  /** For a failed case only; empty for any other. */
  readonly failureMessages: readonly string[];
}

/** One suite's result as Jest wrote it, with every case's messages. */
export interface JestSuite extends Omit<KeptSuite, 'cases'> {
  readonly cases: readonly JestCase[];
}

/** One suite's result, as kept. */
export interface KeptSuite {
  readonly path: string;
  /** Jest's status for the file: `passed` or `failed`. */
  readonly status: string;
  /** Whether Jest said the run was interrupted, or that the file could not run at all. */
  readonly interrupted: boolean;
  readonly runtimeError: boolean;
  readonly cases: readonly KeptCase[];
}

export function blockedByApi(entry: KeptCase): boolean {
  return (
    entry.status === 'failed' && (entry.failure === 'api-budget' || entry.failure === 'api-timeout')
  );
}

/**
 * The suites a `run-tests.js --print-tests` listing names, one a line, in its order. A path may hold
 * spaces: the generator templates under `{{ toFileName name }}` are suites the manifest runs too.
 * One that steps up a directory is no suite of the checkout's, and a file is read by each.
 */
export function listedSuites(listing: string): string[] {
  return listing
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^test\/.+\.test\.[jt]sx?$/u.test(line) && !line.split('/').includes('..'));
}

function recordOf(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`${what} is not an object`);
  }
  return value as Record<string, unknown>;
}

function stringOf(value: unknown, what: string): string {
  if (typeof value !== 'string') {
    throw new TypeError(`${what} is not a string`);
  }
  return value;
}

function stringsOf(value: unknown, what: string): string[] {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    throw new TypeError(`${what} is not a list of strings`);
  }
  return value as string[];
}

function arrayOf(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new TypeError(`${what} is not a list`);
  }
  return value;
}

/** A failed case's failure, as kept: Jest's `test.failing` refusal alone, or anything else. */
export function failureOf(messages: readonly string[]): 'failing-test-passed' | 'other' {
  return messages.length === 1 && messages[0]?.includes(FAILING_TEST_PASSED) === true
    ? 'failing-test-passed'
    : 'other';
}

function jestCase(value: unknown): JestCase {
  const entry = recordOf(value, 'a case');
  const status = stringOf(entry['status'], "a case's status");
  return {
    ancestorTitles: stringsOf(entry['ancestorTitles'], "a case's ancestor titles"),
    title: stringOf(entry['title'], "a case's title"),
    fullName: stringOf(entry['fullName'], "a case's full name"),
    status,
    failureMessages:
      status === 'failed'
        ? stringsOf(entry['failureMessages'] ?? [], "a case's failure messages")
        : [],
  };
}

/** One suite can deploy several applications. Only the cases whose setup was blocked
 * are inconclusive. An ordinary assertion, Worker validation error or build failure still counts. */
function accountFailure(messages: readonly string[]): KeptCase['failure'] {
  const [message] = messages;
  if (messages.length !== 1 || message?.includes('Custom deploy script failed:') !== true) return;
  if (message.includes(NO_API_ROOM)) return 'api-budget';
  // The CLI can retry a slow request successfully. Require the deployment itself to
  // have failed and the API to have timed out, not just a retry notice.
  if (
    message.includes('node --import exited 1') &&
    message.split('\n').some((line) => {
      return (
        line.startsWith('upwind: ') &&
        line.includes('/accounts/') &&
        line.includes('failed: there was no answer for ') &&
        !line.endsWith('; trying again')
      );
    })
  ) {
    return 'api-timeout';
  }
  return undefined;
}

function keptCase({ failureMessages, ...kept }: JestCase, account: boolean): KeptCase {
  if (kept.status !== 'failed') return kept;
  const blocked = account ? accountFailure(failureMessages) : undefined;
  return { ...kept, failure: blocked ?? failureOf(failureMessages) };
}

/**
 * One suite's result as the run wrote it (`<suite>.results.json`, Jest's own JSON), with what each
 * case failed with: for judging the run where it ran (`judge.ts`), never to be kept. The file's
 * entry is the one Jest wrote for this suite, by its path.
 */
export function jestSuite(path: string, raw: unknown): JestSuite {
  const file = recordOf(raw, `the result of ${path}`);
  const entries = arrayOf(file['testResults'], `the test results of ${path}`).map((entry) =>
    recordOf(entry, `a test result of ${path}`),
  );
  const own = entries.find((entry) => {
    const name = stringOf(entry['name'], `the name of a test result of ${path}`);
    return name === path || name.endsWith(`/${path}`);
  });
  if (own === undefined) {
    throw new TypeError(`the result of ${path} holds no entry for it`);
  }
  return {
    path,
    status: stringOf(own['status'], `the status of ${path}`),
    interrupted: file['wasInterrupted'] === true,
    runtimeError:
      typeof file['numRuntimeErrorTestSuites'] === 'number' &&
      file['numRuntimeErrorTestSuites'] > 0,
    cases: arrayOf(own['assertionResults'], `the cases of ${path}`).map((entry) => jestCase(entry)),
  };
}

/** One suite's result as the run wrote it, kept as above: no case's messages. */
export function keptSuite(path: string, raw: unknown, target?: string): KeptSuite {
  const suite = jestSuite(path, raw);
  return { ...suite, cases: suite.cases.map((entry) => keptCase(entry, target === 'account')) };
}
