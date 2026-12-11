/**
 * What the judge reads a reviewed case's failure messages by (`reviewed.ts`): each message must answer
 * to its reading's symptom, so a case that fails in another way is read again.
 */

/** What a reviewed failure looks like: each of the case's failure messages must answer to it. */
export type Symptom = (message: string) => boolean;

/** A message that answers to any of `symptoms`: a case that fails one of a few recorded ways. */
export function anyOf(...symptoms: readonly Symptom[]): Symptom {
  return (message) => symptoms.some((symptom) => symptom(message));
}

/** A message that holds each of `parts`, in that order. */
export function inOrder(...parts: readonly string[]): Symptom {
  return (message) => {
    let from = 0;
    for (const part of parts) {
      const at = message.indexOf(part, from);
      if (at === -1) {
        return false;
      }
      from = at + part.length;
    }
    return true;
  };
}

/** Whether a failure was thrown, by the first frame of its stack, at one of `lines` of `file`. */
function thrownAt(message: string, file: string, lines: readonly string[]): boolean {
  const frame = message.split('\n').find((line) => line.trimStart().startsWith('at '));
  return frame !== undefined && lines.some((line) => frame.includes(`${file}:${line}:`));
}

/** What `x-vercel-cache` is expected to say, where a reading names no other value. */
const CACHE_STATES: readonly string[] = ['HIT', 'MISS', 'PRERENDER'];

/**
 * A response header the test reads, which is not there: `toBe(…)` given `null` where one of `values`
 * was expected, thrown at one of `lines` of `file`.
 */
export function headerMissing(
  file: string,
  lines: readonly string[],
  values: readonly string[] = CACHE_STATES,
): Symptom {
  return (message) => {
    return (
      values.some((value) => message.includes(`Expected: "${value}"\nReceived: null\n`)) &&
      thrownAt(message, file, lines)
    );
  };
}

/**
 * What an Edge probe of `inject-instrumentation` received where the Node.js runtime's registrations
 * share its global: the two entries expected, then the same two again, and no other change, thrown
 * at one of `lines` of `file`.
 */
export function registrationsAddedUp(file: string, lines: readonly string[]): Symptom {
  const diff = [
    'Error: expect(received).toEqual(expected) // deep equality',
    '',
    '- Expected  - 0',
    '+ Received  + 2',
    '',
    '  Object {',
    '    "injected": Array [',
    '      "first",',
    '      "second",',
    '+     "first",',
    '+     "second",',
    '    ],',
    '',
  ].join('\n');
  return (message) => message.startsWith(diff) && thrownAt(message, file, lines);
}

/**
 * What Next.js's harness throws where a case asks for the deployment's runtime logs, which it reads
 * only with Vercel's CLI (`getRuntimeLogs`, `test/lib/next-modes/next-deploy.ts`).
 */
const RUNTIME_LOGS_REFUSED =
  'Error: Runtime logs are only available for deployments made or inspected with the Vercel CLI (not with NEXT_TEST_DEPLOY_SCRIPT_PATH).';

/**
 * The harness's refusal of the runtime logs as the case's own failure: its error, and nothing else,
 * thrown first at `position` (line and column) of `next-deploy.ts`.
 */
export function runtimeLogsRefused(position: string): Symptom {
  return (message) => {
    const [error, frame] = message.split('\n', 2);
    return (
      error === RUNTIME_LOGS_REFUSED &&
      frame?.startsWith('    at NextDeployInstance.getRuntimeLogs (') === true &&
      frame.endsWith(`/test/lib/next-modes/next-deploy.ts:${position})`)
    );
  };
}

const SPANS_NOT_CAPTURED =
  /^Error: The spans of trace\(s\) .+ weren't completely captured within \d+ms\.$/u;

/**
 * A span capture that read the runtime logs (`test/lib/otel-span-capture.ts`) and was refused at
 * every poll: nothing captured, and each poll, in order, failed with the harness's refusal alone. A
 * capture that read anything, or failed to read for another reason at any poll, is not this.
 */
export function spansNeverRead(message: string): boolean {
  const lines = message.split('\n');
  const polls = lines.indexOf('Polls:');
  if (
    polls === -1 ||
    !SPANS_NOT_CAPTURED.test(lines[0] ?? '') ||
    lines[polls - 2] !== 'Captured so far:' ||
    lines[polls - 1] !== '(none)'
  ) {
    return false;
  }
  const after = lines.slice(polls + 1);
  const stack = after.findIndex((line) => line.startsWith('    at '));
  const read = stack === -1 ? after : after.slice(0, stack);
  return (
    read.length > 0 &&
    read.every(
      (line, index) => line === `poll ${index + 1}: reading failed: ${RUNTIME_LOGS_REFUSED}`,
    )
  );
}

/**
 * A frame of the stack Jest prints after a snapshot's diff: indented four spaces, `at` a location —
 * an absolute path, a `file:` URL or a `node:` module, ending in its line and column — or at a
 * function with its location in parentheses. A line of the snapshot that begins with `at` is shown
 * behind the diff's own two spaces: taken for the stack's start, it hid every change after it. Only
 * one indented exactly two spaces, and naming such a location, still reads as a frame.
 */
const STACK_FRAME =
  /^ {4}at (?:[^ ()][^()]* \()?(?:\/|file:\/\/|node:|[A-Za-z]:\\)[^()]*:\d+:\d+\)?$/u;

/** The lines an inline snapshot's failure marks removed and added, in order. */
function snapshotChanges(
  message: string,
): { readonly removed: readonly string[]; readonly added: readonly string[] } | undefined {
  const lines = message.split('\n');
  const start = lines.findIndex((line) => line.startsWith('+ Received'));
  if (
    start === -1 ||
    !message.includes('toMatchInlineSnapshot') ||
    lines[start - 1]?.startsWith('- Snapshot') !== true
  ) {
    return undefined;
  }
  const diff = lines.slice(start + 1);
  const end = diff.findIndex((line) => STACK_FRAME.test(line));
  const changed = end === -1 ? diff : diff.slice(0, end);
  const removed: string[] = [];
  const added: string[] = [];
  // An empty line is marked by its sign alone, with no space after it.
  for (const line of changed) {
    if (line === '-' || line.startsWith('- ')) {
      removed.push(line.slice(2));
    } else if (line === '+' || line.startsWith('+ ')) {
      added.push(line.slice(2));
    }
  }
  return { removed, added };
}

/**
 * An inline snapshot that differs from what was received in each line's leading whitespace and in
 * nothing else: the lines Jest marks removed and added, in order, are the same once that is taken
 * off.
 */
export function indentationOnly(message: string): boolean {
  const changes = snapshotChanges(message);
  const removed = changes?.removed.map((line) => line.trimStart()) ?? [];
  const added = changes?.added.map((line) => line.trimStart()) ?? [];
  return removed.length > 0 && removed.join('\n') === added.join('\n');
}

/** An inline snapshot that differs from what was received in exactly these lines. */
export function snapshotDiffers(removed: readonly string[], added: readonly string[]): Symptom {
  return (message) => {
    const changes = snapshotChanges(message);
    return (
      changes?.removed.join('\n') === removed.join('\n') &&
      changes.added.join('\n') === added.join('\n')
    );
  };
}

/**
 * A URL Vercel's build directory was expected in, received for the same file in another: what
 * follows `file:///vercel/path0/` is the end of what was received, encoding and all.
 */
export function inAnotherDirectory(message: string): boolean {
  const expected = /Expected: "file:\/\/\/vercel\/path0\/([^"]+)"/u.exec(message)?.[1];
  const received = /Received: "(file:\/\/\/[^"]+)"/u.exec(message)?.[1];
  return expected !== undefined && received?.endsWith(`/${expected}`) === true;
}
