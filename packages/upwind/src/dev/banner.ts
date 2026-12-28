import { existsSync } from 'node:fs';
import path from 'node:path';

import { SECURITY_RELEASE_URL, securityFloorOf } from '@stayingupwind/core/next';
import { UPWIND_INTERNAL_PREFIX } from '@stayingupwind/core/paas';

import { isVercelsOwnBuild } from '../build/vercel.ts';
import { localChecks } from '../local-checks.ts';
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

export function printListening(session: DevSession, remoteAi = false): void {
  const version = session.upwindVersion === undefined ? '' : ` ${session.upwindVersion}`;
  console.log('');
  console.log(`  upwind${version} dev`);
  console.log('  Starting the same Next.js server you get with `next dev`.');
  console.log('  Upwind adds local storage in .upwind/. Nothing gets deployed.');
  if (remoteAi) {
    console.log('  With --remote-ai, Workers AI requests use your Cloudflare account.');
  }
  console.log('');
  console.log(`  - Local:     ${session.address ?? ''}`);
  console.log(`  - Status:    ${session.address ?? ''}${UPWIND_INTERNAL_PREFIX}`);
  console.log('');
}

export function printReady(session: DevSession, target: DevTarget): void {
  const elapsed = readyInMs(session);
  const took = elapsed === undefined ? '' : ` in ${elapsed}ms`;
  const next = session.nextVersion === undefined ? 'Next.js' : `Next.js ${session.nextVersion}`;
  console.log(`  ✓ ${next} ready${took}`);
  printSecurityNotice(session.nextVersion);
  // A Node.js or Vercel build could leave preview serving an old Workers bundle.
  if (
    target === 'cloudflare' &&
    session.adapterPath !== undefined &&
    process.env['UPWIND_BUILD_TARGET'] !== 'node' &&
    !isVercelsOwnBuild()
  ) {
    const { build, check, preview } = localChecks(session.projectDir);
    // Returning to dev after a build is a good time to show how to open that build.
    // Preview itself checks the bundle and warns if the sources have changed since.
    if (existsSync(path.join(session.projectDir, '.arkor/bundle.json'))) {
      console.log('  Want to try the last Workers build locally? Stop dev with Ctrl-C and run');
      console.log(`    ${preview}`);
    } else {
      console.log('  Want to test on Workers locally? Stop dev with Ctrl-C and run');
      console.log(`    ${build} && ${check}`);
    }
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
