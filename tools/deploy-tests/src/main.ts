import path from 'node:path';

import {
  buildForAccount,
  buildWith,
  deployToAccount,
  releaseFromAccount,
} from './account/serve.ts';
import { buildFile, bundleProject } from './bundle-project.ts';
import { claimProject, releaseProject } from './claim.ts';
import { createClient } from './client.ts';
import { readConfig, readProjectConfig } from './config.ts';
import { deployFixture, preflight } from './deploy.ts';
import { hookDeadline, hookOver, hookSignal } from './hook.ts';
import { servedLog, serveLocally, stopLocally } from './local-server.ts';
import { isCompared, isLocal, type LocalTarget, targetOf } from './target.ts';

/**
 * The commands the three hooks of Next.js's deploy-mode contract are made of.
 *
 *   node src/main.ts preflight              would a run get as far as its first deployment?
 *   node src/main.ts build [directory]      install and build with an adapter that is not upwind
 *   node src/main.ts bundle [directory]     print the bundle the build here wrote
 *   node src/main.ts deploy [directory]     deploy the application here; print its URL
 *   node src/main.ts release [directory]    give the project back (the cleanup hook)
 *
 * Where a deployment goes is `ADAPTER_TEST_TARGET`'s to say (`target.ts`): a host over its public API;
 * a Cloudflare account, by the adapter `ADAPTER_TEST_ADAPTER` names; or a server of this machine's, on
 * Cloudflare's runtime or on Node.js's, built by upwind, by another adapter to compare it with or by Next.js alone —
 * which `deploy` starts, and `release` stops.
 *
 * The contract reserves standard output for the URL, so everything else this says goes to standard
 * error — including every failure. The deploy hook passes it on to the suite's log as it happens, which
 * is the one place a failure is sure to be read: the logs hook is not called when setup itself failed.
 */

const USAGE = 'usage: node src/main.ts <preflight|build|bundle|deploy|release> [directory]';
/** How far down a `cause` chain a failure is followed. */
const MAX_CAUSES = 5;
const COMMANDS = ['preflight', 'build', 'bundle', 'deploy', 'release'] as const;
type Command = (typeof COMMANDS)[number];

function say(message: string): void {
  console.error(message);
}

/**
 * A failure with what caused it under it.
 *
 * Nothing here is read as it happens: the suite's harness shows this hours later through the logs
 * hook, so a message that dropped the `cause` would be a message nobody can act on — and the causes
 * are the interesting half (a child process's output, a refusal's code and status).
 */
function reported(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const said = [error.message];
  // Bounded, because a chain that points back at itself is a tool that never finishes saying why it
  // failed. Nothing here builds one; nothing here has to be the thing that proves it.
  for (let cause: unknown = error.cause; cause !== undefined && said.length <= MAX_CAUSES;) {
    if (cause instanceof Error) {
      said.push(cause.message);
      cause = cause.cause;
      continue;
    }
    // Whatever it is, it is not an `Error` and not this tool's: shown as JSON rather than as
    // `[object Object]`, which is what stringifying it would otherwise say.
    said.push(typeof cause === 'string' ? cause : JSON.stringify(cause));
    cause = undefined;
  }
  return said.join('\n  caused by: ');
}

function commandOf(value: string | undefined): Command {
  // Asked before the configuration is read, so that a typo is answered with the usage rather than with
  // the first variable that happens to be missing.
  if (value === undefined || !COMMANDS.includes(value as Command)) {
    throw new Error(USAGE);
  }
  return value as Command;
}

/** A command for a server of this machine's: no host to ask, no project to claim, no credential to read. */
async function local(
  command: Exclude<Command, 'bundle'>,
  appDir: string,
  target: LocalTarget,
): Promise<void> {
  switch (command) {
    case 'build': {
      if (!isCompared(target)) {
        throw new Error('the deploy hook builds for this target itself');
      }
      await buildWith(target, appDir, { deadline: hookDeadline(process.env), images: true });
      return;
    }
    case 'preflight': {
      say(`nothing to check before a run on ${target}: no host is asked`);
      return;
    }
    case 'release': {
      if (await stopLocally(appDir)) {
        // What the server said as the suite ran. The suite's harness passes the cleanup hook's
        // output on into the suite's own, which a run prints for a failing suite alone: where a
        // test that saw a 500 finds the stack behind it. The logs hook is asked before the tests.
        say(`=== the server ===\n${servedLog(appDir)}`);
      }
      return;
    }
    case 'deploy': {
      const url = await serveLocally({
        appDir,
        target,
        log: say,
        deadline: hookDeadline(process.env),
      });
      // The one thing on standard output: the harness reads it as the deployment's URL.
      process.stdout.write(`${url}\n`);
    }
  }
}

/** A command for a Cloudflare account, reached through the shard's relay (`account/relay.ts`). */
async function account(command: Exclude<Command, 'bundle'>, appDir: string): Promise<void> {
  const deadline = hookDeadline(process.env);
  switch (command) {
    case 'preflight': {
      say('nothing to check from here: the workflow asks the account itself (`account/job.ts`)');
      return;
    }
    case 'build': {
      await buildForAccount(appDir, deadline);
      return;
    }
    case 'release': {
      await releaseFromAccount(appDir);
      return;
    }
    case 'deploy': {
      process.stdout.write(`${await deployToAccount({ appDir, deadline, log: say })}\n`);
    }
  }
}

async function main(argv: readonly string[]): Promise<void> {
  const [first, directory] = argv;
  const command = commandOf(first);
  const appDir = directory ?? process.cwd();
  const target = targetOf();
  if (command === 'bundle') {
    // Where the deploy hook reads the build's markers from: the package the build wrote it in, in a
    // workspace (`bundleProject`) — its bundle, or for Node.js its native artifact's description.
    // Nothing of the host's is asked, so no configuration is read.
    const projectDir = await bundleProject(appDir, process.env['NEXT_DEPLOYMENT_ID'], target);
    process.stdout.write(`${buildFile(projectDir, target)}\n`);
    return;
  }
  if (target === 'account') {
    await account(command, path.resolve(appDir));
    return;
  }
  if (isLocal(target)) {
    await local(command, path.resolve(appDir), target);
    return;
  }
  if (command === 'build') {
    throw new Error('the deploy hook builds for this target itself');
  }
  if (command === 'release') {
    // No token asked for: giving the project back is a file on this machine, and a cleanup hook that
    // demanded a credential would fail on a run whose credential is already gone.
    releaseProject(readProjectConfig(), appDir);
    return;
  }
  const config = readConfig();
  const deadline = command === 'deploy' ? hookDeadline(process.env) : undefined;
  const client = createClient(config, hookSignal(deadline));
  switch (command) {
    case 'preflight': {
      await preflight({ client, config, log: say });
      return;
    }
    case 'deploy': {
      claimProject(config, appDir);
      try {
        const deployment = await deployFixture({ appDir, client, config, log: say, deadline });
        // The one thing on standard output: the harness reads it as the deployment's URL.
        process.stdout.write(`${deployment.url}\n`);
      } catch (error) {
        // The tests never run, so the cleanup hook the harness would have called is not coming.
        releaseProject(config, appDir);
        // A call the hook's end cut short says only that it was aborted: what ended it is said here.
        throw hookOver(deadline) && !String(error).includes("the suite's hook timeout")
          ? new Error("the suite's hook timeout came first", { cause: error })
          : error;
      }
    }
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  say(reported(error));
  process.exitCode = 1;
}
