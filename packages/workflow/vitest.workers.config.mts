import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

import {
  WORKFLOW_COMPATIBILITY_FLAGS,
  WORKFLOW_DISPATCH_BINDING,
  WORKFLOW_HOOK_TOKEN_BINDING,
  WORKFLOW_HOOK_TOKEN_CLASS,
  WORKFLOW_PROJECT_BINDING,
  WORKFLOW_PROJECT_CLASS,
  WORKFLOW_PROJECT_NAME_BINDING,
  WORKFLOW_RUN_BINDING,
  WORKFLOW_RUN_CLASS,
} from './src/protocol.ts';

/**
 * This Worker itself, as Miniflare's `kCurrentWorker` names it: by the registered symbol that is, and
 * not imported, because knip runs this file where Miniflare does not load.
 */
const CURRENT_WORKER = Symbol.for('miniflare.kCurrentWorker') as never;

/** The newest compatibility date the workerd bundled with the installed Miniflare accepts. */
const TEST_COMPATIBILITY_DATE = '2026-09-11';

/**
 * The World's suites, in the `workerd` its objects run in: a deployment's client on one side, the
 * project's objects on the other, and the project's dispatcher between them and the workflow Function
 * a suite stands in for (`test/workers/main.ts`).
 */
export default defineConfig({
  plugins: [
    cloudflareTest({
      main: './test/workers/main.ts',
      miniflare: {
        compatibilityDate: TEST_COMPATIBILITY_DATE,
        // `nodejs_compat` for the client, which is a Function's; the rest as the World is uploaded.
        compatibilityFlags: ['nodejs_compat', ...WORKFLOW_COMPATIBILITY_FLAGS],
        bindings: { [WORKFLOW_PROJECT_NAME_BINDING]: 'site' },
        /* eslint-disable unicorn/no-keyword-prefix -- Miniflare's option name. */
        durableObjects: {
          [WORKFLOW_RUN_BINDING]: { className: WORKFLOW_RUN_CLASS, useSQLite: true },
          [WORKFLOW_HOOK_TOKEN_BINDING]: { className: WORKFLOW_HOOK_TOKEN_CLASS, useSQLite: true },
          [WORKFLOW_PROJECT_BINDING]: { className: WORKFLOW_PROJECT_CLASS, useSQLite: true },
        },
        /* eslint-enable unicorn/no-keyword-prefix */
        serviceBindings: { [WORKFLOW_DISPATCH_BINDING]: CURRENT_WORKER },
      },
    }),
  ],
  test: {
    name: 'workflow:workers',
    include: ['test/workers/**/*.test.ts'],
    // Each file's first test creates the databases Miniflare keeps its storage in, about thirty writes
    // that each wait for the disk: past the default 5 s where one takes 200 ms.
    testTimeout: 60_000,
    // Plugin 1.4.0 cannot read the host's module cache (cloudflare/workers-sdk#16163).
    fsModuleCache: false,
  },
});
