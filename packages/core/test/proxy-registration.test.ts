import { describe, expect, it } from 'vitest';

import { registersHookAheadOfProxy } from '../src/next/index.ts';

/** Which Next.js versions register the instrumentation hook before their Node.js proxy runs. */
describe('the instrumentation hook, ahead of a Node.js proxy', () => {
  it.each(['16.3.0', '16.3.1', '16.4.0-canary.1', '16.5.3', '17.0.0'])(
    'is registered by %s itself',
    (version) => {
      expect(registersHookAheadOfProxy(version)).toBe(true);
    },
  );

  it.each(['16.2.0', '16.2.12', '16.3.0-canary.5', 'latest', ''])(
    'is not known to be by %j',
    (version) => {
      expect(registersHookAheadOfProxy(version)).toBe(false);
    },
  );
});
