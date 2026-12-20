#!/usr/bin/env node
import { captureException, note, startTelemetry } from '@stayingupwind/telemetry';

import { type CreateRequest, flagsOf, parseCreateRequest } from './args.ts';
import { create } from './create.ts';
import { createHelpText } from './help.ts';
import { PromptCancelledError } from './prompt.ts';
import { ownVersion } from './version.ts';

/**
 * `create-upwind` — one command, one template, one question.
 *
 * `pnpm create upwind` (and `npm create upwind`, and the others) reach this program, and it writes a
 * Next.js application that upwind can run: Next.js and React as real dependencies, because upwind
 * runs the *project's* Next.js and has none of its own, the adapter that turns a build into a
 * deployment bundle, and Tailwind, because an application with no way to style it is a demonstration
 * rather than a start.
 */

/** An option as it is spelled, without its value: the one part of what was typed said back. */
const OPTION_WORD = /^-{1,2}[A-Za-z][\w-]{0,31}$/u;

/** What was wrong with the arguments, in a line, repeating no value that was typed. */
function usageError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  if ('code' in error && error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
    const typed = /^Unknown option '([^']*)'/u.exec(error.message)?.[1] ?? '';
    return OPTION_WORD.test(typed) ? `it does not take ${typed}` : 'it does not take that option';
  }
  return error.message;
}

/** What was not understood, and where the help is: never the whole help again under it. */
function fail(message: string): never {
  console.error(
    `create-upwind: ${message}\nRun \`create-upwind --help\` for its examples and options.`,
  );
  process.exit(1);
}

/** This run's telemetry, unless its own arguments said not to — even ones it could not parse. */
async function startRun(
  args: readonly string[],
  request: CreateRequest | undefined,
): Promise<void> {
  const flags = flagsOf(args);
  const telemetry = startTelemetry({
    tool: 'create-upwind',
    version: await ownVersion(),
    refusedByFlag:
      request === undefined ? flags.known.includes('--no-telemetry') : !request.telemetry,
  });
  telemetry.start(request?.answer ?? 'create', {
    flags: flags.known,
    unknown_flag_count: flags.unknown,
    argument_count: args.length,
  });
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let request;
  try {
    request = parseCreateRequest(args);
  } catch (error) {
    await startRun(args, undefined);
    note({ usage_error: true });
    fail(usageError(error));
  }
  // Help is printed and nothing else is done: no telemetry, not even its first notice.
  if (request.answer === 'help' || request.answer === 'help-all') {
    process.stdout.write(createHelpText(request.answer === 'help-all'));
    return;
  }
  await startRun(args, request);
  if (request.answer === 'version') {
    console.log((await ownVersion()) ?? 'unknown');
    return;
  }
  await create(request);
}

try {
  await main();
} catch (error) {
  if (!(error instanceof PromptCancelledError)) {
    captureException(error);
  }
  console.error(error instanceof Error ? `create-upwind: ${error.message}` : error);
  process.exitCode = 1;
}
