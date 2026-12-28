import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readRecords } from '../../src/account/records.ts';

const RECORD = path.resolve(import.meta.dirname, '../../src/account/record.ts');
const A = 'test/e2e/a/a.test.ts';
const B = 'test/e2e/b/b.test.ts';
const suites = new Set([A, B]);

describe('what the deploy hooks recorded', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'upwind-records-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  /** One application's record, as the hook's script writes it where it ends; how that exits. */
  function record(suite: string, stage: string, split?: readonly string[]): number | null {
    const bundle = split === undefined ? '' : path.join(root, 'bundle.json');
    if (split !== undefined) {
      const beside = Object.fromEntries(split.map((name) => [name, {}]));
      const functions = { app: {}, ...(split.length > 0 && { split: beside }) };
      writeFileSync(bundle, JSON.stringify({ functions }));
    }
    const env = {
      ...process.env,
      ADAPTER_TEST_RECORDS_DIR: path.join(root, 'records'),
      JEST_SUITE_NAME: `deploy:1/16:e2e:${suite}`,
    };
    return spawnSync(process.execPath, [RECORD, stage, bundle], { env }).status;
  }

  it('say what stopped an application, and across how many Functions one was split', () => {
    const exits = [
      record(A, 'served', ['app-2', 'app-3']),
      record(A, 'served', ['app-2']),
      record(B, 'served', []),
      record(B, 'build'),
      record('test/e2e/c/c.test.ts', 'served', ['app-2']),
    ];

    expect(exits).toStrictEqual([0, 0, 0, 0, 0]);
    expect(readRecords(path.join(root, 'records'), suites)).toStrictEqual({
      deployments: 4,
      stopped: { [B]: 'build' },
      split: { [A]: 3 },
    });
  });

  // They were written among the applications' own code, which may have written anything there.
  it.each([1, 0, -2, 2.5, 1000, '3', null, { app: 3 }])('say of %j no split', (functions) => {
    const file = path.join(root, 'a.json');
    writeFileSync(file, JSON.stringify({ suite: A, stage: 'served', functions }));

    expect(readRecords(root, suites)).toStrictEqual({ deployments: 1, stopped: {}, split: {} });
  });
});
