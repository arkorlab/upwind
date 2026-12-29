import { existsSync } from 'node:fs';
import path from 'node:path';

import { SECURITY_RELEASE_URL, securityFloorOf } from '@stayingupwind/core/next';
import { UPWIND_INTERNAL_PREFIX } from '@stayingupwind/core/paas';

import { isVercelsOwnBuild } from '../build/vercel.ts';
import { localChecks } from '../local-checks.ts';
import { terminal, type Terminal } from '../terminal.ts';
import type { DevTarget } from './next-startup.ts';
import { type DevSession, readyInMs } from './session.ts';

/**
 * What a run says about itself.
 *
 * `next dev` prints its own banner from the parent process this one replaces, so nothing would print
 * it here. Print at the two moments a developer is waiting for: the address as
 * soon as it is bound — `/__upwind` answers from that moment, before a single module is compiled —
 * and how long Next.js took once it is ready.
 *
 * A warning follows the second of those when the version it names is one with known
 * vulnerabilities in it.
 */

export function printListening(
  session: DevSession,
  remoteAi = false,
  restarted = false,
  screen = terminal(),
): void {
  const address = session.address ?? '';
  if (restarted && screen.interactive) {
    console.log(screen.row('Local', address, true));
    return;
  }
  const status = address + UPWIND_INTERNAL_PREFIX;
  const version = session.upwindVersion === undefined ? '' : ` ${session.upwindVersion}`;
  console.log('');
  if (screen.interactive) {
    console.log(screen.heading('upwind dev') + screen.dim(version));
    console.log('');
    console.log(screen.row('Local', address, true));
    console.log(screen.row('Status', status));
    console.log('');
  } else {
    console.log(`  upwind${version} dev`);
  }
  console.log(screen.indent('Same Next.js server as `next dev`.'));
  console.log(screen.indent('Upwind adds local storage in .upwind/. Nothing gets deployed.'));
  if (remoteAi) {
    console.log(
      screen.indent('With --remote-ai, Workers AI requests use your Cloudflare account.'),
    );
  }
  if (!screen.interactive) {
    console.log('');
    console.log(`  - Local:     ${address}`);
    console.log(`  - Status:    ${status}`);
  }
  console.log('');
}

export function printReady(
  session: DevSession,
  target: DevTarget,
  restarted = false,
  screen = terminal(),
): void {
  const elapsed = readyInMs(session);
  const took = elapsed === undefined ? '' : ` in ${elapsed}ms`;
  const next = session.nextVersion === undefined ? 'Next.js' : `Next.js ${session.nextVersion}`;
  const ready = screen.bold(`✓ ${next} ready`);
  console.log(`  ${ready}${took}`);
  printSecurityNotice(session.nextVersion);
  // A config save restarts the worker. Keep the current URL and readiness, skip the tour.
  if (restarted && screen.interactive) return;
  // A Node.js or Vercel build could leave preview serving an old Workers bundle.
  if (
    target === 'cloudflare' &&
    session.adapterPath !== undefined &&
    process.env['UPWIND_BUILD_TARGET'] !== 'node' &&
    !isVercelsOwnBuild()
  ) {
    showNextStep(session.projectDir, screen);
  }
}

const COMMAND_INDENT = '  '.repeat(2);

function showNextStep(projectDir: string, screen: Terminal): void {
  const { build, check, preview } = localChecks(projectDir);
  const previous = existsSync(path.join(projectDir, '.arkor/bundle.json'));
  if (screen.interactive) console.log('');
  const action = previous ? 'Try your last Workers build locally' : 'Test on Workers locally';
  console.log(screen.indent(`${action} after Ctrl-C`));
  const command = previous ? preview : `${build} && ${check}`;
  const split =
    !previous && screen.interactive && command.length + COMMAND_INDENT.length > screen.width;
  const lines = split ? [build, check] : [command];
  for (const line of lines) {
    console.log(`${COMMAND_INDENT}${screen.cyan(line)}`);
  }
}

/**
 * The version this run is on, when it is older than the newest release that carried security fixes.
 *
 * `SECURITY_FLOOR` is `@stayingupwind/core/next`'s, which is what the adapter warns against once a
 * build is written as well: one claim about one Next.js release, declared once, with the first
 * canary carrying the same fixes beside it for a canary numbered past it. What a development
 * run adds to it is what only a development run has — `next dev` optimizes `/_next/image` itself,
 * where a deployment answers that path without Next.js in it, and that is this process.
 *
 * In this run's own words rather than the banner's, because it is a warning and not a line of the
 * banner: `upwind: …` on `console.warn`, as every other warning of this CLI is. Said rather than
 * refused — the run is the developer's, and a project held to an older Next.js for reasons of its
 * own still has to be runnable. A version that cannot be read is not judged at all.
 */
function printSecurityNotice(nextVersion: string | undefined): void {
  const floor = nextVersion === undefined ? undefined : securityFloorOf(nextVersion);
  if (floor === undefined) {
    return;
  }
  console.warn(
    `upwind: Next.js ${nextVersion} is older than ${floor.version}, the first ${floor.canary ? 'canary' : 'release'} with the newest security fixes that upwind knows of, and a development run is the one that optimizes images itself — ${SECURITY_RELEASE_URL}`,
  );
}
