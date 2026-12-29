import { describe, expect, it } from 'vitest';

import { unloadedOf } from '../../src/preview/unloaded.ts';

const PATH = '/api/thumbnail';
const FAILED = 'answered 500 to OPTIONS, which a Route Handler answers once its code has loaded';
const INSTEAD = 'use another package, or build for Node.js with `upwind build --target=node`';

const KNOWN = [
  [
    'the addon of sharp',
    'Error: Failed to load external module sharp-20c6a5da84e2135f/index.mjs: Error: Could not load the "sharp" module using the linuxnull-x64 runtime',
    'it loads a native Node.js addon, which no Worker does',
  ],
  [
    'an addon named by its file',
    "Error: Cannot find module './build/Release/addon.node'",
    'it loads a native Node.js addon, which no Worker does',
  ],
  [
    'an addon the build knew of',
    "Error: Workers cannot load sqlite3's native addon, node_sqlite3.node. D1 is SQLite on Workers",
    'it loads a native Node.js addon, which no Worker does',
  ],
  [
    'code made out of strings',
    'EvalError: Code generation from strings disallowed for this context',
    'it makes code out of strings, which no Worker does',
  ],
] as const;

describe('a Route Handler that does not load', () => {
  it.each(KNOWN)('fails for want of %s, with what to do instead', (_, logged, why) => {
    const reason = `${FAILED}: ${logged}`;
    const failures = [{ path: PATH, reason: `${reason} — ${why}: ${INSTEAD}` }];

    expect(unloadedOf([{ path: PATH, reason }])).toStrictEqual(failures);
  });

  it.each([
    'Error: DATABASE_URL is not set',
    "Error: Cannot find module './env.node.js'",
    "Error: Cannot find module 'some.node-client'",
  ])('fails as it was said where that is not known: %s', (logged) => {
    const failure = { path: PATH, reason: `${FAILED}: ${logged}` };

    expect(unloadedOf([failure])).toStrictEqual([failure]);
  });
});
