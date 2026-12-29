import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { targetKind } from '../../src/build/run.ts';
import { COMMANDS } from '../../src/commands.ts';
import { answerOf, answerProperties, type InspectedAnswer } from '../../src/inspect/answer.ts';
import {
  argumentProperties,
  bundleProperties,
  nativeArtifactProperties,
  runTelemetryCommand,
} from '../../src/telemetry.ts';
import { PLAIN, UNSUPPORTED, written } from '../migrate/fixtures.ts';

const CLI = path.join(import.meta.dirname, '../../src/cli.ts');
const COMPLETED = '[upwind telemetry] command completed ';

/** What a run of the CLI would send as it ends: printed, and sent nowhere, in debug mode. */
function completed(...args: string[]): Record<string, unknown> {
  const state = mkdtempSync(path.join(os.tmpdir(), 'upwind-telemetry-state-'));
  const { stderr } = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      DO_NOT_TRACK: '',
      UPWIND_TELEMETRY_CONFIG_DIR: state,
      UPWIND_TELEMETRY_DEBUG: '1',
      UPWIND_TELEMETRY_DISABLED: '',
    },
  });
  return JSON.parse(stderr.slice(stderr.lastIndexOf(COMPLETED) + COMPLETED.length)) as Record<
    string,
    unknown
  >;
}

/** An answer `upwind inspect` heard, of this status. */
function heard(status: number): InspectedAnswer {
  return answerOf({
    request: 'x',
    status,
    headers: new Headers(),
    bytes: 0,
    document: undefined,
    headersMs: 0,
    totalMs: 0,
  });
}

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

  it('names every flag a command defines, those no list here was told of among them', () => {
    const flags = COMMANDS.flatMap((command) => command.options.map(({ long }) => `--${long}`));

    expect(flags).toContain('--apply');
    expect(argumentProperties(flags)).toMatchObject({ unknown_flag_count: 0 });
  });

  it('tells what migrate did from what it was asked to do, and says where a failure stopped', () => {
    const app = written(PLAIN);

    // `--apply` writes the first time, and has nothing to write the second.
    expect([
      completed('migrate', app, '--dry-run', '--json'),
      completed('migrate', app, '--apply'),
      completed('migrate', app, '--apply'),
      completed('migrate', written(UNSUPPORTED), '--apply'),
      completed('inspect', '/', app),
    ]).toMatchObject([
      { flags: ['--dry-run', '--json'], applied: false, next_support: 'supported' },
      { flags: ['--apply'], apply: true, applied: true, written_count: 3, change_count: 3 },
      { flags: ['--apply'], apply: true, applied: false, change_count: 0, success: true },
      { applied: false, next_support: 'unsupported', failure_stage: 'not-migratable' },
      { success: false, failure_stage: 'no-build' },
    ]);
  });

  it('reports an answer that is an error as one, though inspect was answered', () => {
    expect(answerProperties([heard(500), heard(200)])).toStrictEqual({
      answer_count: 2,
      unanswered_count: 0,
      answer_status_classes: ['2xx', '5xx'],
    });
    expect(answerProperties([heard(500), 'x: not answered: /home/acme'])).toStrictEqual({
      answer_count: 1,
      unanswered_count: 1,
      answer_status_classes: ['5xx'],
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

    printed.length = 0;

    await expect(runTelemetryCommand(['status'])).resolves.toBe(0);
    expect(printed).toContain(
      'upwind: Telemetry is off because it was turned off with `upwind telemetry disable`.',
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
