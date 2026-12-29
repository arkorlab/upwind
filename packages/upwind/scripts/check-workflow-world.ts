import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { command, succeed } from './check-deploy-build.ts';

/**
 * The World a deploy puts on an account, held to the Workflow SDK's own suite for Worlds
 * (`@workflow/world-testing`): the SDK's server, running the SDK's workflows, on this World
 * (`workflow-world-under-test.ts`) in place of the SDK's local one. What a World owes the SDK is the
 * SDK's to say, and moves with its releases, which `--suite` names another of.
 *
 * The suite is installed with npm into a directory of its own, with no package's install script run:
 * it brings the whole SDK, which nothing else in this repository needs. Nothing here holds a
 * credential or reaches an account.
 *
 *   node scripts/check-workflow-world.ts [--suite <version>]
 */

/** The suite that `workflow` 5.13.2 was released with. */
const SUITE = '5.1.19';
/**
 * Tests that pass with that suite, below which it no longer asks what it did. What it skips is for a
 * World that claims what this one does not: a fence in the event log, which a later version of the
 * contract has, and a key on each delivery, for deliveries made over a public route.
 */
const PASSING = 18;
const TEST_MS = 60_000;
/** The deployment the suite's server stands for, as a Function is told which it is of. */
const DEPLOYMENT = 'dpl_4Fixture2Minima1AppXy';

const WORLD = fileURLToPath(new URL('workflow-world-under-test.ts', import.meta.url));
const { version: VITEST } = createRequire(import.meta.url)('vitest/package.json') as {
  readonly version: string;
};

interface Report {
  readonly testResults: readonly {
    readonly assertionResults: readonly { readonly fullName: string; readonly status: string }[];
  }[];
}

/** A project of the suite alone, that runs it on the World here. */
async function install(dir: string, suite: string): Promise<void> {
  const files = {
    'package.json': JSON.stringify({
      private: true,
      type: 'module',
      dependencies: { '@workflow/world-testing': suite, vitest: VITEST },
    }),
    'vitest.config.mjs': `export default { test: { testTimeout: ${String(TEST_MS)} } };\n`,
    'world.test.mjs': [
      "import { createTestSuite } from '@workflow/world-testing';",
      `createTestSuite(${JSON.stringify(WORLD)});\n`,
    ].join('\n'),
  };
  for (const [name, text] of Object.entries(files)) {
    await writeFile(path.join(dir, name), text);
  }
  succeed('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund'], dir);
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { suite: { type: 'string' } }, strict: true });
  process.env['NEXT_DEPLOYMENT_ID'] = DEPLOYMENT;
  const dir = await mkdtemp(path.join(os.tmpdir(), 'upwind-workflow-world-'));
  try {
    await install(dir, values.suite ?? SUITE);
    const report = path.join(dir, 'report.json');
    const args = ['run', '--reporter=verbose', '--reporter=json', `--outputFile.json=${report}`];
    const vitest = path.join(dir, 'node_modules', '.bin', 'vitest');
    const { status } = command(vitest, args, { cwd: dir });
    const { testResults } = JSON.parse(await readFile(report, 'utf8')) as Report;
    const tests = testResults.flatMap((file) => file.assertionResults);
    const passed = tests.filter((test) => test.status === 'passed');
    const skipped = tests.filter((test) => test.status !== 'passed');
    assert.equal(status, 0, `the suite exited ${String(status)}`);
    assert.ok(passed.length >= PASSING, `only ${String(passed.length)} tests of the suite passed`);
    console.log(
      [
        `check-workflow-world: ${String(passed.length)} passed, and these are not for this World:`,
        ...skipped.map((test) => test.fullName),
      ].join('\n  '),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

await main();
