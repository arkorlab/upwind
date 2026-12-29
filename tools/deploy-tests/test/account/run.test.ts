import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { applicationEnv, NO_NEXT_ADAPTER, run } from '../../src/account/run.ts';

describe('a command of a deployment', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'deploy-tests-run-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("ends with everything it started where the hook's time is over", async () => {
    const mark = path.join(root, 'mark');
    // The work two processes down, as a package manager's is.
    const script = `sh -c 'sleep 1; touch "${mark}"; true'; true`;
    const options = { cwd: root, env: process.env, deadline: Date.now() + 200 };

    await expect(run('sh', ['-c', script], options)).rejects.toThrow('hook timeout came first');

    await sleep(1200);

    expect(existsSync(mark)).toBe(false);
  });

  it('says how it ended where it failed by itself', async () => {
    const options = { cwd: root, env: process.env };

    await expect(run('sh', ['-c', 'exit 3'], options)).rejects.toThrow('sh -c exited 3');
    await expect(run('sh', ['-c', 'true'], options)).resolves.toBeUndefined();
    await expect(run(path.join(root, 'nothing'), [], options)).rejects.toThrow('ENOENT');
  });
});

describe('the environment of a build by another adapter', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('names no Next.js adapter, and says there is none', () => {
    // As the suites themselves run: they register the cases of a deployment by an adapter.
    vi.stubEnv('NEXT_ENABLE_ADAPTER', '1');
    vi.stubEnv('NEXT_ADAPTER_PATH', '/upwind/adapter.js');
    const environment = applicationEnv(NO_NEXT_ADAPTER);

    expect(environment).toMatchObject({ NEXT_ENABLE_ADAPTER: '0' });
    expect(environment).not.toHaveProperty('NEXT_ADAPTER_PATH');
  });
});
