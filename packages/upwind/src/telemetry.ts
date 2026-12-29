import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import {
  activeTelemetry,
  createTelemetry,
  describeRefusal,
  DOCS_URL,
  isVersion,
  note,
  type Properties,
  choicePath,
  saveChoice,
  stateDirectory,
  statePath,
} from '@stayingupwind/telemetry';

import { COMMANDS } from './commands.ts';
import { helpText } from './help.ts';
import { ownVersion } from './manifest.ts';

/** What a build writes: a Workers bundle, or a native Node.js artifact. */
const BUNDLE_FILE = '.arkor/bundle.json';
const NATIVE_FILE = '.arkor/node/manifest.json';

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

const HELP_ALL = '--help-all';

/**
 * Every flag any command defines, as it is spelled on a command line: read from the definition each
 * command's parser and help read, so that a flag added there is one reported here.
 */
const KNOWN_FLAGS: ReadonlySet<string> = new Set([
  '--help',
  '--version',
  '-h',
  '-v',
  HELP_ALL,
  ...COMMANDS.flatMap((command) => {
    return command.options.flatMap((option) => {
      return [
        `--${option.long}`,
        ...(option.negatable === true ? [`--no-${option.long}`] : []),
        ...(option.short === undefined ? [] : [`-${option.short}`]),
      ];
    });
  }),
]);

/** The short flags whose value can follow them in the same word: `-p3000`, `-H0.0.0.0`. */
const VALUE_FLAGS: ReadonlySet<string> = new Set(['-H', '-p']);

/**
 * A word's flags by name: `--port=3000` is `--port`, `-hv` is `-h` and `-v`, and `-p3000` is `-p`
 * and its value.
 */
function flagNames(arg: string): string[] {
  if (arg.startsWith('--')) {
    const equals = arg.indexOf('=');
    return [equals === -1 ? arg : arg.slice(0, equals)];
  }
  const names: string[] = [];
  for (const letter of arg.slice(1)) {
    const name = `-${letter}`;
    names.push(name);
    if (VALUE_FLAGS.has(name)) {
      break;
    }
  }
  return names;
}

/** The flags a command was given, by name where this CLI defines them, and how many there were. */
export function argumentProperties(args: readonly string[]): Properties {
  const end = args.indexOf('--');
  const options = end === -1 ? args : args.slice(0, end);
  const named = options
    .filter((arg) => arg.startsWith('-') && arg !== '-')
    .flatMap((arg) => flagNames(arg));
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

/**
 * The values a bundle's fields can take, as `@stayingupwind/core`'s schema defines them. A bundle is a
 * file anyone can edit, and read here before anything validates it, so a value outside these is
 * counted as `other` rather than reported as whatever it says.
 */
const ENTRYPOINT_RUNTIMES: ReadonlySet<string> = new Set(['edge', 'go', 'python']);
const ENTRYPOINT_KINDS: ReadonlySet<string> = new Set([
  'app-page',
  'app-route',
  'pages',
  'pages-api',
]);
const SOURCE_LANGUAGES: ReadonlySet<string> = new Set(['rust']);
const MIDDLEWARE_RUNTIMES: ReadonlySet<string> = new Set(['go']);
const NATIVE_FORMATS: ReadonlySet<string> = new Set(['upwind-node']);

/** A value, where it is one of the known ones; `other`, where it is something else. */
function fixedValue(value: unknown, values: ReadonlySet<string>): string {
  return typeof value === 'string' && values.has(value) ? value : 'other';
}

/** How many of a list's entries say each known value of one of their fields. */
function tally(
  list: unknown,
  field: string,
  values: ReadonlySet<string>,
  absent: string,
): Record<string, number> {
  const counts: Record<string, number> = {};
  if (!Array.isArray(list)) {
    return counts;
  }
  for (const entry of list) {
    const value = record(entry)[field];
    const key = value === undefined ? absent : fixedValue(value, values);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/** Middleware that names no runtime is the edge's. */
function middlewareRuntime(middleware: unknown): string | undefined {
  if (middleware === undefined) {
    return undefined;
  }
  const runtime = record(middleware)['runtime'];
  return runtime === undefined ? 'edge' : fixedValue(runtime, MIDDLEWARE_RUNTIMES);
}

/** A version a file says, where it is one; `other`, where it says something else. */
function versionIn(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  return isVersion(value) ? value : 'other';
}

/**
 * What a build produced, counted: routes, prerenders, files, Functions and the platform features
 * it asks a host for. Read from `.arkor/bundle.json` as JSON and not through the bundle's schema —
 * a count of what is there is worth having from a bundle the schema would refuse, too.
 */
export async function bundleProperties(projectDir: string): Promise<Properties> {
  const bundle = await readRecord(path.join(projectDir, BUNDLE_FILE));
  if (bundle === undefined) {
    return { bundle_written: false };
  }
  const functions = record(bundle['functions']);
  const staticFiles = bundle['staticFiles'];
  return {
    bundle_written: true,
    bundle_version: typeof bundle['v'] === 'number' ? bundle['v'] : undefined,
    bundle_next_version: versionIn(bundle['nextVersion']),
    entrypoint_count: count(bundle['entrypoints']),
    // An entrypoint that names no runtime is Node.js's, and one that names no language JavaScript's.
    entrypoint_runtimes: tally(bundle['entrypoints'], 'runtime', ENTRYPOINT_RUNTIMES, 'nodejs'),
    entrypoint_kinds: tally(bundle['entrypoints'], 'kind', ENTRYPOINT_KINDS, 'other'),
    entrypoint_languages: tally(
      bundle['entrypoints'],
      'sourceLanguage',
      SOURCE_LANGUAGES,
      'javascript',
    ),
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
  const manifest = await readRecord(path.join(projectDir, NATIVE_FILE));
  if (manifest === undefined) {
    return { native_artifact_written: false };
  }
  return {
    native_artifact_written: true,
    native_artifact_format: fixedValue(manifest['format'], NATIVE_FORMATS),
    native_artifact_version: typeof manifest['v'] === 'number' ? manifest['v'] : undefined,
  };
}

/** Whether anything this run notes will be reported: nothing is read for a run that reports none. */
function reporting(): boolean {
  const telemetry = activeTelemetry();
  return telemetry !== undefined && telemetry.delivery !== 'off';
}

/** Some filesystems keep a file's time to the second or two; a build is longer than that. */
const MTIME_SLACK_MS = 2000;

async function modifiedAt(file: string): Promise<number> {
  try {
    return (await stat(file)).mtimeMs;
  } catch {
    return 0;
  }
}

/**
 * What a build wrote, noted for the command that ran it — judged by what the build wrote, not by
 * what it was asked for: an adapter's own configuration can choose the native target inside the
 * build, where this process never hears of it. Whichever artifact the build wrote since it began
 * is the one it produced.
 */
export async function noteBuildOutput(projectDir: string, since: number): Promise<void> {
  if (!reporting()) {
    return;
  }
  const [bundle, native] = await Promise.all([
    modifiedAt(path.join(projectDir, BUNDLE_FILE)),
    modifiedAt(path.join(projectDir, NATIVE_FILE)),
  ]);
  const after = since - MTIME_SLACK_MS;
  if (native >= after && native >= bundle) {
    note({ build_output: 'node', ...(await nativeArtifactProperties(projectDir)) });
    return;
  }
  if (bundle >= after) {
    note({ build_output: 'cloudflare', ...(await bundleProperties(projectDir)) });
    return;
  }
  note({ build_output: 'none' });
}

/** The bundle a deploy is about to deploy, counted, for a run that reports. */
export async function noteBundle(projectDir: string): Promise<void> {
  if (reporting()) {
    note(await bundleProperties(projectDir));
  }
}

/** `upwind telemetry`: what is collected, and the switch for it. Records nothing itself. */
export async function runTelemetryCommand(args: readonly string[]): Promise<number> {
  const [action = 'status', ...rest] = args;
  if (action === '--help' || action === '-h' || action === HELP_ALL) {
    process.stdout.write(helpText('telemetry', action === HELP_ALL));
    return 0;
  }
  if (action === '--version' || action === '-v') {
    console.log((await ownVersion()) ?? 'unknown');
    return 0;
  }
  if (rest.length > 0 || !['disable', 'enable', 'status'].includes(action)) {
    console.error(
      'upwind: `upwind telemetry` takes status, enable or disable.\nRun `upwind telemetry --help` for its examples.',
    );
    return 1;
  }
  const file = statePath(stateDirectory(process.env));
  if (action !== 'status') {
    const enabled = action === 'enable';
    // To a file of its own, which no other command writes: nothing running at the same moment can
    // undo it.
    if (!saveChoice(file, enabled)) {
      console.error(`upwind: could not write ${choicePath(file)}`);
      return 1;
    }
    if (enabled) {
      console.log('upwind: Saved your preference to share anonymous usage data on this machine.');
    }
  }
  // What a run would decide now, asked of a run that delivers nothing and never finishes. Not for a
  // machine that has just said no: deciding would be nothing to say, and nothing to write.
  if (action === 'disable') {
    console.log('upwind: Telemetry is off. Upwind will stop sending usage data from this machine.');
    console.log(`Saved in ${choicePath(file)}.`);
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
  if (!now.consent.enabled) {
    console.log(`upwind: Telemetry is off because ${describeRefusal(now.consent.by)}.`);
  } else if (now.delivery === 'off') {
    console.log("upwind: You're running Upwind from source. We don't send usage data from here.");
  } else if (now.delivery === 'debug') {
    console.log('upwind: Debug mode prints usage events here. Nothing gets sent.');
  } else {
    console.log(
      `upwind: Telemetry is on. We send anonymous usage data under a random ID (${String(now.anonymousId)}).`,
    );
    console.log('Want to turn it off? Run `upwind telemetry disable`.');
  }
  console.log(`Settings file: ${choicePath(file)}\nWhat we collect: ${DOCS_URL}`);
  return 0;
}

const LOOPBACK: ReadonlySet<string> = new Set(['127.0.0.1', '::1', 'localhost']);
const ANY_ADDRESS: ReadonlySet<string> = new Set(['0.0.0.0', '::']);

/** What a hostname a server was asked to bind is, without saying which. */
export function hostnameKind(hostname: string | undefined): string {
  if (hostname === undefined) {
    return 'default';
  }
  if (ANY_ADDRESS.has(hostname)) {
    return 'any';
  }
  return LOOPBACK.has(hostname) ? 'loopback' : 'other';
}
