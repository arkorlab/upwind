import { describe, expect, it } from 'vitest';

import {
  headerMissing,
  indentationOnly,
  runtimeLogsRefused,
  spansNeverRead,
} from '../src/symptoms.ts';

/** An inline snapshot's failure, as Jest writes it: its diff, then the stack. */
function snapshotFailure(diff: readonly string[]): string {
  return [
    'Error: expect(received).toMatchInlineSnapshot(snapshot)',
    '',
    'Snapshot name: `build output 1`',
    '',
    '- Snapshot  - 2',
    '+ Received  + 2',
    '',
    ...diff,
    '    at Object.toMatchInlineSnapshot (/home/runner/work/upwind/upwind/nextjs/test/e2e/app-dir/x/x.test.ts:10:5)',
  ].join('\n');
}

describe('a snapshot whose lines differ in their indentation alone', () => {
  it('is read so where only the indentation changed', () => {
    expect(indentationOnly(snapshotFailure(['-   a', '+ a', '-   b', '+ b']))).toBe(true);
  });

  /** cubic: an unchanged line that begins with `at` was taken for the stack, hiding what followed. */
  it('is not read so where a line after an unchanged `at` line changed', () => {
    const diff = ['-   a', '+ a', '    at the build step', '-   b', '+ c'];

    expect(indentationOnly(snapshotFailure(diff))).toBe(false);
  });

  /** cubic: a line that merely ends like a location is not a frame either. */
  it.each([
    '    at the build step:12:34',
    '      at Object.<anonymous> (/home/runner/app/build.js:3:9)',
  ])('is not read so where a change follows the unchanged line %j', (unchanged) => {
    const diff = ['-   a', '+ a', unchanged, '-   b', '+ c'];

    expect(indentationOnly(snapshotFailure(diff))).toBe(false);
  });

  it.each([
    '    at Object.toMatchInlineSnapshot (/home/runner/x.test.ts:10:5)',
    '    at /home/runner/x.test.ts:10:5',
    '    at processTicksAndRejections (node:internal/process/task_queues:104:5)',
    '    at file:///home/runner/x.test.mjs:10:5',
  ])('ends the diff at the frame %j', (frame) => {
    // The frame comes before a change, which only it can leave out.
    expect(indentationOnly(snapshotFailure(['-   a', '+ a', frame, '-   b', '+ c']))).toBe(true);
  });

  it('stops at the stack, whatever follows it', () => {
    const message = `${snapshotFailure(['-   a', '+ a'])}\n-   not a change\n+ of the snapshot`;

    expect(indentationOnly(message)).toBe(true);
  });
});

const AT = '/home/runner/work/upwind/upwind/nextjs/test';

/** `compression`'s header, expected to say `expected`, missing at `line`. */
function missingAt(expected: string, line: number): string {
  return `Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: "${expected}"\nReceived: null\n    at Object.toBe (${AT}/e2e/compression/compression.test.ts:${String(line)}:54)`;
}

describe('a response header that is not there', () => {
  it('reads x-vercel-cache’s states where no value is named', () => {
    const symptom = headerMissing('compression.test.ts', ['27']);

    expect(symptom(missingAt('HIT', 27))).toBe(true);
    expect(symptom(missingAt('gzip', 27))).toBe(false);
  });

  it('reads only the values named, at the lines named', () => {
    const symptom = headerMissing('compression.test.ts', ['27'], ['gzip']);

    expect(symptom(missingAt('gzip', 27))).toBe(true);
    expect(symptom(missingAt('HIT', 27))).toBe(false);
    expect(symptom(missingAt('gzip', 30))).toBe(false);
  });
});

const REFUSED =
  'Error: Runtime logs are only available for deployments made or inspected with the Vercel CLI (not with NEXT_TEST_DEPLOY_SCRIPT_PATH).';

describe('the harness refusing to read the runtime logs', () => {
  const refused = [
    REFUSED,
    `    at NextDeployInstance.getRuntimeLogs (${AT}/lib/next-modes/next-deploy.ts:1305:13)`,
    `    at getRuntimeLogs (${AT}/e2e/app-dir/otel-span-end/otel-span-end.test.ts:25:42)`,
  ].join('\n');

  it('is read where the harness threw it first, at the position named', () => {
    expect(runtimeLogsRefused('1305:13')(refused)).toBe(true);
    expect(runtimeLogsRefused('1306:13')(refused)).toBe(false);
  });

  it('is not read behind another error, or thrown elsewhere', () => {
    const elsewhere = refused.replace('NextDeployInstance.getRuntimeLogs', 'other');

    expect(runtimeLogsRefused('1305:13')(`Error: another\n${refused}`)).toBe(false);
    expect(runtimeLogsRefused('1305:13')(elsewhere)).toBe(false);
  });
});

/** A span capture's failure with these polls, having captured `captured`. */
function capture(polls: readonly string[], captured = '(none)'): string {
  return [
    "Error: The spans of trace(s) 0123 weren't completely captured within 360000ms.",
    'Missing expected spans: [Next.request]',
    "Spans that haven't ended: []",
    'Captured so far:',
    captured,
    'Polls:',
    ...polls,
    `    at diagnostic (${AT}/lib/otel-span-capture.ts:223:10)`,
  ].join('\n');
}

const POLL_1 = `poll 1: reading failed: ${REFUSED}`;
const POLL_2 = `poll 2: reading failed: ${REFUSED}`;

describe('a span capture that never read the runtime logs', () => {
  it('is read where every poll, in order, was refused and nothing was captured', () => {
    expect(spansNeverRead(capture([POLL_1, POLL_2]))).toBe(true);
  });

  it.each([
    ['a poll read the logs', [POLL_1, 'poll 2: 0 span(s), 0 not ended, missing []'], '(none)'],
    ['a poll failed otherwise', [POLL_1, 'poll 2: reading failed: Error: timed out'], '(none)'],
    ['something was captured', [POLL_1], '[trace A] GET (Next.request)'],
    ['the polls are out of order', [POLL_2], '(none)'],
    ['nothing was polled', [], '(none)'],
  ])('is not read where %s', (_, polls, captured) => {
    expect(spansNeverRead(capture(polls, captured))).toBe(false);
  });
});
