#!/usr/bin/env node
import { captureException, note, startTelemetry } from '@stayingupwind/telemetry';

import { type CreateRequest, parseCreateRequest } from './args.ts';
import { create } from './create.ts';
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

const USAGE = `create-upwind — a Next.js application wired to upwind

Usage
  pnpm create upwind [directory]

Options
      --skip-install  Write the application, install nothing
      --no-git        Do not make a first commit
      --no-agents-md  Do not write AGENTS.md
      --use-npm       Install with npm
      --use-pnpm      Install with pnpm
      --use-yarn      Install with yarn
      --use-bun       Install with bun
      --no-telemetry  Send no anonymous usage data for this run
  -v, --version       Print create-upwind's version
  -h, --help          Print this
      --              Everything after this is the directory, even \`--help\`

Asked for no directory, it asks for one — or takes \`my-upwind-app\` when nothing is there to ask.

create-upwind reports anonymous usage data, as upwind does. \`--no-telemetry\` turns it off for a
run, UPWIND_TELEMETRY_DISABLED=1 or DO_NOT_TRACK=1 wherever they are set, and
\`upwind telemetry disable\` for this machine.
`;

function fail(message: string, withUsage: boolean): never {
  console.error(`create-upwind: ${message}`);
  if (withUsage) {
    console.error(`\n${USAGE}`);
  }
  process.exit(1);
}

/** The flags a run was given, by name: what was asked of it, and none of what it was told. */
function flagsOf(args: readonly string[]): string[] {
  const end = args.indexOf('--');
  const options = end === -1 ? args : args.slice(0, end);
  const names = options
    .filter((arg) => arg.startsWith('-'))
    .map((arg) => arg.split('=', 1)[0] ?? arg);
  return [...new Set(names)].toSorted((a, b) => a.localeCompare(b));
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
    refusedByFlag: request === undefined ? flags.includes('--no-telemetry') : !request.telemetry,
  });
  telemetry.start(request?.answer ?? 'create', { flags, argument_count: args.length });
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let request;
  try {
    request = parseCreateRequest(args);
  } catch (error) {
    await startRun(args, undefined);
    note({ usage_error: true });
    fail(error instanceof Error ? error.message : String(error), true);
  }
  await startRun(args, request);
  if (request.answer === 'help') {
    console.log(USAGE);
    return;
  }
  if (request.answer === 'version') {
    console.log((await ownVersion()) ?? 'unknown');
    return;
  }
  await create(request);
}

try {
  await main();
} catch (error) {
  captureException(error);
  console.error(error instanceof Error ? `create-upwind: ${error.message}` : error);
  process.exitCode = 1;
}
