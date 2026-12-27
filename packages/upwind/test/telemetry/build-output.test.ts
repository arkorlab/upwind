import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { type CapturedEvent, startTelemetry } from '@stayingupwind/telemetry';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { noteBuildOutput } from '../../src/telemetry.ts';

describe('what a build is reported to have written', () => {
  const temp = { directory: '' };

  beforeAll(async () => {
    temp.directory = await mkdtemp(path.join(os.tmpdir(), 'upwind-build-output-'));
  });

  afterAll(async () => {
    await rm(temp.directory, { recursive: true, force: true });
  });

  it('is the artifact the build wrote, even where only the adapter chose its target', async () => {
    const delivered: CapturedEvent[] = [];
    const exit: { listener?: (code: number) => void } = {};
    const telemetry = startTelemetry({
      tool: 'upwind',
      version: '0.0.0',
      key: 'phc_test',
      fromSources: false,
      // Its own environment, not this process's: CI turns telemetry off in every job.
      env: { NODE_ENV: 'test', UPWIND_TELEMETRY_CONFIG_DIR: temp.directory },
      print: () => {
        // The notice is not this test's to read.
      },
      deliver: (events) => {
        delivered.push(...events);
      },
      onExit: (listener) => {
        exit.listener = listener;
      },
    });
    telemetry.start('build');
    // An older Workers bundle beside it, from a build before this one.
    await mkdir(path.join(temp.directory, '.arkor/node'), { recursive: true });
    await writeFile(path.join(temp.directory, '.arkor/bundle.json'), '{}');
    const longAgo = Date.now() - 60_000;
    await utimes(path.join(temp.directory, '.arkor/bundle.json'), longAgo / 1000, longAgo / 1000);
    const startedAt = Date.now();
    await writeFile(
      path.join(temp.directory, '.arkor/node/manifest.json'),
      JSON.stringify({ format: 'upwind-node', v: 1 }),
    );

    await noteBuildOutput(temp.directory, startedAt);
    exit.listener?.(0);

    expect(delivered.at(-1)?.properties).toMatchObject({
      build_output: 'node',
      native_artifact_written: true,
      native_artifact_format: 'upwind-node',
    });
  });
});
