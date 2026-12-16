import { readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  activeTelemetry,
  createTelemetry,
  describeRefusal,
  DOCS_URL,
  note,
  type Properties,
  readState,
  stateDirectory,
  statePath,
  writeState,
} from '@stayingupwind/telemetry';

import { ownVersion } from './manifest.ts';

/**
 * What the CLI reports about itself, beyond what the telemetry package reports of every run: the
 * shape of the arguments a command was given, the project it ran in, and what a build produced —
 * and `upwind telemetry`, which is how a developer sees and changes all of it.
 *
 * Arguments are reported by the names of the flags this CLI defines and never by their values:
 * `--message` is worth knowing about, and what a deployment was noted as is not this project's
 * business. A flag it does not define is counted and not named, since what was typed there could be
 * anything — a value given to the wrong command, a typo of a secret.
 */

/** Every flag any command defines, as it is spelled on a command line. */
const KNOWN_FLAGS: ReadonlySet<string> = new Set([
  '--build-only',
  '--cache-dir',
  '--check',
  '--crons',
  '--dry-run',
  '--env-file',
  '--help',
  '--hostname',
  '--include-storage',
  '--keep',
  '--keepAliveTimeout',
  '--message',
  '--origin',
  '--port',
  '--prebuilt',
  '--remote-ai',
  '--reset-cache-key',
  '--target',
  '--to',
  '--version',
  '--yes',
  '-H',
  '-h',
  '-p',
  '-v',
]);

/** A flag's name: `--port=3000` is `--port`, and `-p3000` is `-p`. */
function flagName(arg: string): string {
  if (!arg.startsWith('--')) {
    return arg.slice(0, 2);
  }
  const equals = arg.indexOf('=');
  return equals === -1 ? arg : arg.slice(0, equals);
}

/** The flags a command was given, by name where this CLI defines them, and how many there were. */
export function argumentProperties(args: readonly string[]): Properties {
  const end = args.indexOf('--');
  const options = end === -1 ? args : args.slice(0, end);
  const named = options
    .filter((arg) => arg.startsWith('-') && arg !== '-')
    .map((arg) => flagName(arg));
  const known = named.filter((name) => KNOWN_FLAGS.has(name));
  return {
    flags: [...new Set(known)].toSorted((a, b) => a.localeCompare(b)),
    unknown_flag_count: named.length - known.length,
    argument_count: args.length,
  };
}

/** The project a command runs in, on every event from here on. */
export function noteProject(projectDir: string): void {
  activeTelemetry()?.project(projectDir);
}

function count(value: unknown): number {
  if (Array.isArray(value)) {
    return value.length;
  }
  return typeof value === 'object' && value !== null ? Object.keys(value).length : 0;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/** A JSON file's object, or nothing where it is not there or not one. */
async function readRecord(file: string): Promise<Record<string, unknown> | undefined> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return undefined;
  }
  try {
    return record(JSON.parse(text) as unknown);
  } catch {
    return undefined;
  }
}

/** How many of a list's entries say each value of one of their fields. */
function tally(list: unknown, field: string, absent: string): Record<string, number> {
  const counts: Record<string, number> = {};
  if (!Array.isArray(list)) {
    return counts;
  }
  for (const entry of list) {
    const value = record(entry)[field];
    const key = typeof value === 'string' ? value : absent;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

function middlewareRuntime(middleware: unknown): string | undefined {
  if (middleware === undefined) {
    return undefined;
  }
  const runtime = record(middleware)['runtime'];
  return typeof runtime === 'string' ? runtime : 'edge';
}

/**
 * What a build produced, counted: routes, prerenders, files, Functions and the platform features
 * it asks a host for. Read from `.arkor/bundle.json` as JSON and not through the bundle's schema —
 * a count of what is there is worth having from a bundle the schema would refuse, too.
 */
export async function bundleProperties(projectDir: string): Promise<Properties> {
  const bundle = await readRecord(path.join(projectDir, '.arkor/bundle.json'));
  if (bundle === undefined) {
    return { bundle_written: false };
  }
  const functions = record(bundle['functions']);
  const staticFiles = bundle['staticFiles'];
  return {
    bundle_written: true,
    bundle_version: typeof bundle['v'] === 'number' ? bundle['v'] : undefined,
    bundle_next_version:
      typeof bundle['nextVersion'] === 'string' ? bundle['nextVersion'] : undefined,
    entrypoint_count: count(bundle['entrypoints']),
    // An entrypoint that names no runtime is Node.js's, and one that names no language JavaScript's.
    entrypoint_runtimes: tally(bundle['entrypoints'], 'runtime', 'nodejs'),
    entrypoint_kinds: tally(bundle['entrypoints'], 'kind', 'unknown'),
    entrypoint_languages: tally(bundle['entrypoints'], 'sourceLanguage', 'javascript'),
    source_page_count: count(bundle['sourcePages']),
    prerender_count: count(bundle['prerenders']),
    static_file_count: count(staticFiles),
    cron_count: count(bundle['crons']),
    gate_count: count(bundle['gates']),
    durable_object_count: count(bundle['durableObjects']),
    cloudflare_workflow_count: count(bundle['cloudflareWorkflows']),
    split_function_count: count(functions['split']),
    has_middleware: functions['middleware'] !== undefined,
    middleware_runtime: middlewareRuntime(bundle['middleware']),
    has_go_proxy: functions['goProxy'] !== undefined,
    has_workflow_sdk: bundle['workflow'] !== undefined,
    python_function_count: count(functions['python']),
    has_source_maps: bundle['sourceMaps'] !== undefined,
    has_bypass_token: bundle['bypassToken'] !== undefined,
    ai_inference: bundle['aiInference'] === 1,
    resource_changes: bundle['resourceChanges'] === 1,
    in_subdirectory: typeof bundle['projectDir'] === 'string' && bundle['projectDir'] !== '',
  };
}

/** What `upwind build --target=node` produced: whether it wrote an artifact, and of what format. */
export async function nativeArtifactProperties(projectDir: string): Promise<Properties> {
  const manifest = await readRecord(path.join(projectDir, '.arkor/node/manifest.json'));
  if (manifest === undefined) {
    return { native_artifact_written: false };
  }
  return {
    native_artifact_written: true,
    native_artifact_format: typeof manifest['format'] === 'string' ? manifest['format'] : undefined,
    native_artifact_version: typeof manifest['v'] === 'number' ? manifest['v'] : undefined,
  };
}

/** A build's result, noted for the command that ran it. */
export async function noteBuildOutput(projectDir: string, native: boolean): Promise<void> {
  if (activeTelemetry() === undefined) {
    return;
  }
  note(native ? await nativeArtifactProperties(projectDir) : await bundleProperties(projectDir));
}

const TELEMETRY_USAGE = `Usage
  upwind telemetry [status]   Say whether telemetry is on, and why
  upwind telemetry enable     Turn it on for this machine
  upwind telemetry disable    Turn it off for this machine

UPWIND_TELEMETRY_DISABLED=1 or DO_NOT_TRACK=1 turns it off wherever they are set, and
UPWIND_TELEMETRY_DEBUG=1 prints what would be sent instead of sending it.
${DOCS_URL}
`;

/** `upwind telemetry`: what is collected, and the switch for it. Records nothing itself. */
export async function runTelemetryCommand(args: readonly string[]): Promise<number> {
  const [action = 'status', ...rest] = args;
  if (action === '--help' || action === '-h') {
    console.log(TELEMETRY_USAGE);
    return 0;
  }
  if (rest.length > 0 || !['disable', 'enable', 'status'].includes(action)) {
    console.error(
      `upwind: \`upwind telemetry\` takes status, enable or disable\n\n${TELEMETRY_USAGE}`,
    );
    return 1;
  }
  const file = statePath(stateDirectory(process.env));
  if (action !== 'status') {
    const enabled = action === 'enable';
    if (!writeState(file, { ...readState(file), enabled })) {
      console.error(`upwind: could not write ${file}`);
      return 1;
    }
    console.log(`upwind: telemetry is ${enabled ? 'enabled' : 'disabled'} on this machine.`);
  }
  // What a run would decide now, asked of a run that delivers nothing and never finishes. Not for a
  // machine that has just said no: deciding would be nothing to say, and nothing to write.
  if (action === 'disable') {
    console.log(`Nothing more is sent from here. Saved in ${file}.`);
    return 0;
  }
  const now = createTelemetry({
    tool: 'upwind',
    version: await ownVersion(),
    deliver: () => {
      // Asked what it would decide, not to send anything.
    },
    onExit: () => {
      // And never finished: this command reports nothing of itself.
    },
  });
  if (now.consent.enabled) {
    console.log(
      now.delivery === 'off'
        ? 'upwind: telemetry is enabled, and this copy of upwind runs from its sources, so it sends nothing.'
        : `upwind: telemetry is enabled. This machine's events go by the random ID ${String(now.anonymousId)}.`,
    );
  } else {
    console.log(`upwind: telemetry is disabled: ${describeRefusal(now.consent.by)}.`);
  }
  console.log(`Saved in ${file}. Read what is collected at ${DOCS_URL}`);
  return 0;
}
