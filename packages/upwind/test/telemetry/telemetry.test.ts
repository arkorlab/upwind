import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { targetKind } from '../../src/build/run.ts';
import {
  argumentProperties,
  bundleProperties,
  nativeArtifactProperties,
  runTelemetryCommand,
} from '../../src/telemetry.ts';

describe('what the CLI reports of a run', () => {
  const temp = { directory: '' };

  beforeEach(async () => {
    temp.directory = await mkdtemp(path.join(os.tmpdir(), 'upwind-cli-telemetry-'));
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await rm(temp.directory, { recursive: true, force: true });
  });

  it('reports flags by name, never their values or what follows `--`', () => {
    expect(
      argumentProperties(['app', '--message=secret release', '-p4000', '--', '--help']),
    ).toStrictEqual({ flags: ['--message', '-p'], unknown_flag_count: 0, argument_count: 5 });
  });

  it('reports a cluster of short flags as each of them, and a value glued to its flag as neither', () => {
    expect(argumentProperties(['-hv'])).toMatchObject({
      flags: ['-h', '-v'],
      unknown_flag_count: 0,
    });
    expect(argumentProperties(['-H0.0.0.0'])).toMatchObject({
      flags: ['-H'],
      unknown_flag_count: 0,
    });
    expect(argumentProperties(['-vx'])).toMatchObject({ flags: ['-v'], unknown_flag_count: 1 });
  });

  it('counts a flag it does not define without naming it', () => {
    expect(argumentProperties(['--acme-prod-token=x', '--dry-run'])).toStrictEqual({
      flags: ['--dry-run'],
      unknown_flag_count: 1,
      argument_count: 2,
    });
  });

  it('reports the build target asked for as one of the targets there are, never as typed', () => {
    expect(targetKind(undefined)).toBe('default');
    expect(targetKind('node')).toBe('node');
    expect(targetKind('cloudflare')).toBe('cloudflare');
    expect(targetKind('acme-secret-target')).toBe('other');
  });

  it('counts what a build wrote, and says so when it wrote nothing', async () => {
    await expect(bundleProperties(temp.directory)).resolves.toStrictEqual({
      bundle_written: false,
    });

    await mkdir(path.join(temp.directory, '.arkor'));
    await writeFile(
      path.join(temp.directory, '.arkor/bundle.json'),
      JSON.stringify({
        v: 14,
        nextVersion: '16.5.1',
        projectDir: '',
        entrypoints: [
          { kind: 'app-page', pathname: '/' },
          { kind: 'app-route', pathname: '/api/go', runtime: 'go' },
          { kind: 'app-route', pathname: '/api/rs', sourceLanguage: 'rust' },
          {
            kind: 'acme-kind',
            pathname: '/x',
            runtime: 'private-customer-name',
            sourceLanguage: 'cobol',
          },
        ],
        prerenders: [{}, {}],
        staticFiles: [{}],
        crons: [{}],
        middleware: { matchers: [] },
        functions: { app: {}, middleware: {}, split: { a1: {}, a2: {} } },
      }),
    );

    await expect(bundleProperties(temp.directory)).resolves.toMatchObject({
      bundle_written: true,
      bundle_version: 14,
      bundle_next_version: '16.5.1',
      entrypoint_count: 4,
      entrypoint_runtimes: { nodejs: 2, go: 1, other: 1 },
      entrypoint_kinds: { 'app-page': 1, 'app-route': 2, other: 1 },
      entrypoint_languages: { javascript: 2, rust: 1, other: 1 },
      prerender_count: 2,
      static_file_count: 1,
      cron_count: 1,
      split_function_count: 2,
      has_middleware: true,
      middleware_runtime: 'edge',
      in_subdirectory: false,
    });
  });

  it('reads a native artifact’s format', async () => {
    await expect(nativeArtifactProperties(temp.directory)).resolves.toStrictEqual({
      native_artifact_written: false,
    });

    await mkdir(path.join(temp.directory, '.arkor/node'), { recursive: true });
    await writeFile(
      path.join(temp.directory, '.arkor/node/manifest.json'),
      JSON.stringify({ format: 'upwind-node', v: 1 }),
    );

    await expect(nativeArtifactProperties(temp.directory)).resolves.toStrictEqual({
      native_artifact_written: true,
      native_artifact_format: 'upwind-node',
      native_artifact_version: 1,
    });
  });

  it('turns telemetry off and on for this machine with `upwind telemetry`', async () => {
    vi.stubEnv('UPWIND_TELEMETRY_CONFIG_DIR', temp.directory);
    vi.stubEnv('DO_NOT_TRACK', '');
    vi.stubEnv('UPWIND_TELEMETRY_DISABLED', '');
    const printed: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((text: string) => {
      printed.push(text);
    });
    const file = path.join(temp.directory, 'choice.json');

    await expect(runTelemetryCommand(['disable'])).resolves.toBe(0);
    expect(JSON.parse(await readFile(file, 'utf8'))).toStrictEqual({ enabled: false });
    await expect(runTelemetryCommand(['status'])).resolves.toBe(0);
    expect(printed.join('\n')).toContain(
      'disabled: it was turned off with `upwind telemetry disable`',
    );

    await expect(runTelemetryCommand(['enable'])).resolves.toBe(0);
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ enabled: true });
  });

  it('refuses what it does not understand', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {
      // The usage it prints is not this test's to read.
    });

    await expect(runTelemetryCommand(['off'])).resolves.toBe(1);
    await expect(runTelemetryCommand(['disable', 'now'])).resolves.toBe(1);
  });
});
