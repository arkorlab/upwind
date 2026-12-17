import { readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * What of an error leaves the machine: its kind, the Node.js code it carries, the frames of its stack
 * that are upwind's own published code, and which public packages it passed through — by name alone
 * — and nothing else.
 *
 * Never its message. A message says whatever its writer put in it, and a command's errors are written
 * about the developer's project: its name, its hostnames, a value from its configuration, a package
 * of its own. No redaction can be trusted to find all of those, so none is attempted; which error it
 * was is said instead by where it was thrown, which the frames of upwind's own code show. Next.js's
 * telemetry sends error codes and no messages for the same reason.
 *
 * Every other frame is left out entirely, not shortened: a file of the project's own, or of a package
 * in its `node_modules` that is not one of the public ones named here, has a name that is the
 * project's.
 */

/** How many frames of a stack, and how many causes of an error, are kept. */
const MAX_FRAMES = 30;
const MAX_CAUSES = 4;

/**
 * Where a frame is kept whole: in the bundle each command ships, whose file names are the bundler's
 * and whose functions are upwind's. A path proves only where a file is installed, not that it is the
 * file a release published — so a frame anywhere else in a package, even one of upwind's, is never
 * reported by its file or function.
 */
const OWN_BUNDLES: readonly string[] = [
  'node_modules/upwind/dist/',
  'node_modules/create-upwind/dist/',
];

/**
 * The lines of a file of the bundle this process runs, by its path; nothing for any other file.
 *
 * A stack is only text — the project's code can write one, and a formatter it installs writes every
 * one — so a frame that says it is upwind's own is believed only where the bundle bears it out: its
 * file is one the running bundle has, its line and column are in that file, and its function's name is
 * written there. What passes is text a release published.
 */
export type BundleReader = (file: string) => readonly string[] | undefined;

/** The directory the running bundle was loaded from: `dist/` of `upwind` or `create-upwind`. */
const OWN_DIRECTORY = import.meta.dirname;
const ownFiles = new Map<string, readonly string[] | undefined>();

function readOwnFile(file: string): readonly string[] | undefined {
  const relative = path.relative(OWN_DIRECTORY, file);
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    return undefined;
  }
  if (!ownFiles.has(file)) {
    let lines: readonly string[] | undefined;
    try {
      lines = readFileSync(file, 'utf8').split('\n');
    } catch {
      lines = undefined;
    }
    ownFiles.set(file, lines);
  }
  return ownFiles.get(file);
}

/** Node.js's public modules, by the name a frame gives them after `node:`. */
const BUILTIN_MODULES: ReadonlySet<string> = new Set(
  builtinModules.map((name) => (name.startsWith('node:') ? name.slice('node:'.length) : name)),
);

/** What a frame says in place of a function it does not name. */
const UNNAMED: ReadonlySet<string> = new Set(['<node>', '<package>']);

/**
 * The public packages an error can be said to have passed through, by exact name, and by name alone:
 * the frame is `node_modules/next`, with no file, function or line. Any other package — a scope's
 * lookalike, an alias, a fork — is left out entirely.
 */
const PUBLIC_PACKAGES: ReadonlySet<string> = new Set([
  '@stayingupwind/adapter',
  '@stayingupwind/auth',
  '@stayingupwind/core',
  '@stayingupwind/runtime',
  '@stayingupwind/sdk',
  'create-upwind',
  'next',
  'react',
  'react-dom',
  'upwind',
]);

/** The kinds of error JavaScript and Node.js define; any other is a class someone named. */
const KNOWN_TYPES: ReadonlySet<string> = new Set([
  'AbortError',
  'AggregateError',
  'Error',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'SystemError',
  'TimeoutError',
  'TypeError',
  'URIError',
  'ZodError',
]);

/**
 * The codes an error is reported with: the system's own (`ENOENT`, `EACCES`, as Node.js lists them),
 * the resolver's, and a fixed list of Node.js's and undici's that a command meets. Not every code that
 * looks like one: a library or a project can name its own errors anything (`ACME_PRIVATE_BILLING`),
 * and any other code is reported as `other`.
 */
const KNOWN_CODES: ReadonlySet<string> = new Set([
  ...Object.keys(os.constants.errno),
  'EAI_AGAIN',
  'EAI_FAIL',
  'EAI_NONAME',
  'ENOTFOUND',
  'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
  'ERR_FS_EISDIR',
  'ERR_FS_FILE_TOO_LARGE',
  'ERR_IMPORT_ATTRIBUTE_MISSING',
  'ERR_INTERNAL_ASSERTION',
  'ERR_INVALID_ARG_TYPE',
  'ERR_INVALID_ARG_VALUE',
  'ERR_INVALID_PACKAGE_CONFIG',
  'ERR_INVALID_PACKAGE_TARGET',
  'ERR_INVALID_STATE',
  'ERR_INVALID_URL',
  'ERR_MODULE_NOT_FOUND',
  'ERR_OUT_OF_RANGE',
  'ERR_PACKAGE_PATH_NOT_EXPORTED',
  'ERR_PARSE_ARGS_INVALID_OPTION_VALUE',
  'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL',
  'ERR_PARSE_ARGS_UNKNOWN_OPTION',
  'ERR_REQUIRE_ASYNC_MODULE',
  'ERR_REQUIRE_ESM',
  'ERR_SOCKET_TIMEOUT',
  'ERR_STREAM_PREMATURE_CLOSE',
  'ERR_UNHANDLED_ERROR',
  'ERR_UNKNOWN_FILE_EXTENSION',
  'ERR_UNSUPPORTED_DIR_IMPORT',
  'ERR_UNSUPPORTED_ESM_URL_SCHEME',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_SOCKET',
]);

const NODE_MODULES = 'node_modules/';

/** One frame of a stack, as PostHog's error tracking reads a frame it is not asked to resolve. */
export interface Frame {
  readonly platform: 'custom';
  readonly lang: 'javascript';
  readonly function: string;
  readonly filename: string;
  readonly lineno: number | undefined;
  readonly colno: number | undefined;
  readonly in_app: boolean;
  readonly resolved: true;
}

/** How much of a frame may be reported, by where its file is. */
type Origin =
  | { readonly kind: 'own'; readonly file: string; readonly filename: string }
  | { readonly kind: 'node'; readonly filename: string }
  | { readonly kind: 'package'; readonly name: string };

/** The package a path in `node_modules` is in: one segment, or two for a scoped name. */
function packageName(published: string): string {
  const [first = '', second = ''] = published.slice(NODE_MODULES.length).split('/', 2);
  return first.startsWith('@') ? `${first}/${second}` : first;
}

/** A frame's file as a path on disk: an ES module's is a `file:` URL. */
function pathOf(location: string): string | undefined {
  if (!location.startsWith('file:')) {
    return location;
  }
  try {
    return fileURLToPath(location);
  } catch {
    return undefined;
  }
}

function originOf(location: string): Origin | undefined {
  if (location.startsWith('node:')) {
    // A module of Node.js's own by its public name, and any other — `node:internal/...` — as one.
    const name = location.slice('node:'.length);
    return { kind: 'node', filename: BUILTIN_MODULES.has(name) ? location : 'node:internal' };
  }
  const file = pathOf(location);
  if (file === undefined) {
    return undefined;
  }
  const normalized = file.replaceAll('\\', '/');
  const at = normalized.lastIndexOf(NODE_MODULES);
  if (at === -1) {
    return undefined;
  }
  const published = normalized.slice(at);
  if (OWN_BUNDLES.some((prefix) => published.startsWith(prefix))) {
    return { kind: 'own', file, filename: published };
  }
  const name = packageName(published);
  return PUBLIC_PACKAGES.has(name) ? { kind: 'package', name } : undefined;
}

/**
 * A frame's function, by its own name alone. V8 writes a method as `Receiver.method [as alias]`, and
 * the receiver's type and the property it was reached through can be the caller's — a class of the
 * project's, called into public code — so both are left out.
 */
function functionName(written: string): string {
  let name = written.startsWith('async ') ? written.slice('async '.length) : written;
  const alias = name.indexOf(' [as ');
  if (alias !== -1) {
    name = name.slice(0, alias);
  }
  if (name.startsWith('new ')) {
    return 'new';
  }
  return name.split('.').at(-1) ?? name;
}

/** A frame that names only where it is: a package, or a module of Node.js. */
function placeOnly(filename: string, placeholder: string): Frame {
  return {
    platform: 'custom',
    lang: 'javascript',
    function: placeholder,
    filename,
    lineno: undefined,
    colno: undefined,
    in_app: false,
    resolved: true,
  };
}

/**
 * A frame of upwind's own bundle, where the bundle bears it out (`BundleReader`): a file it does not
 * have, or a line or column that file does not, is no frame of it, and a function's name it does not
 * contain is not reported.
 */
function ownFrame(
  origin: { readonly file: string; readonly filename: string },
  written: { readonly name: string; readonly row: number; readonly column: number },
  read: BundleReader,
): Frame | undefined {
  const lines = read(origin.file);
  const line = lines?.[written.row - 1];
  if (line === undefined || written.column < 1 || written.column > line.length + 1) {
    return undefined;
  }
  const name = functionName(written.name);
  return {
    platform: 'custom',
    lang: 'javascript',
    function: lines?.some((text) => text.includes(name)) === true ? name : '<anonymous>',
    filename: origin.filename,
    lineno: written.row,
    colno: written.column,
    in_app: true,
    resolved: true,
  };
}

/** `    at name (file:1:2)`, `    at file:1:2` and `    at async name (file:1:2)`, read by hand. */
function parseFrame(line: string, read: BundleReader): Frame | undefined {
  const trimmed = line.trim();
  if (!trimmed.startsWith('at ')) {
    return undefined;
  }
  let body = trimmed.slice('at '.length);
  let name = '<anonymous>';
  const open = body.lastIndexOf(' (');
  if (open !== -1 && body.endsWith(')')) {
    name = body.slice(0, open);
    body = body.slice(open + ' ('.length, -1);
  }
  // `file:line:column`, read from the right: a Windows path has a colon of its own, after its drive.
  const parts = body.split(':');
  const column = Number(parts.pop());
  const row = Number(parts.pop());
  const numbered = Number.isSafeInteger(column) && Number.isSafeInteger(row) && parts.length > 0;
  const origin = originOf(numbered ? parts.join(':') : body);
  switch (origin?.kind) {
    case 'package': {
      return placeOnly(`${NODE_MODULES}${origin.name}`, '<package>');
    }
    case 'node': {
      return placeOnly(origin.filename, '<node>');
    }
    case 'own': {
      return numbered ? ownFrame(origin, { name, row, column }, read) : undefined;
    }
    case undefined: {
      return undefined;
    }
  }
}

/**
 * The public frames of a stack, outermost first and the failing one last, as PostHog orders them.
 *
 * Only what follows the error's own header is read: V8 writes `Name: message` above the frames, and
 * a message can have lines of its own, shaped like frames or not. A stack that does not begin with
 * that header — one a formatter of someone else's wrote, or whose message changed after it was
 * written — gives no frames at all, rather than frames that might be the message. So does a stack
 * that is not a string, which `Error.prepareStackTrace` is free to make it.
 */
export function framesOf(
  stack: unknown,
  header: string,
  read: BundleReader = readOwnFile,
): Frame[] {
  if (typeof stack !== 'string' || !stack.startsWith(`${header}\n`)) {
    return [];
  }
  const frames = stack
    .slice(header.length + 1)
    .split('\n')
    .map((line) => parseFrame(line, read))
    .filter((frame): frame is Frame => frame !== undefined)
    // A run of frames inside one package, or one module of Node.js, is one passage through it.
    .filter(
      (frame, index, all) =>
        !UNNAMED.has(frame.function) || all[index - 1]?.filename !== frame.filename,
    )
    .slice(0, MAX_FRAMES);
  return frames.toReversed();
}

/**
 * The stack formatter in place as this module loaded, before any of the project's code ran: Node.js's
 * own (a function, from Node.js 22), or none.
 */
const LOADED_FORMATTER: unknown = Reflect.get(Error, 'prepareStackTrace');

/**
 * Whether the stack is still written by the formatter the process started with. A project that
 * replaces `Error.prepareStackTrace` — its configuration runs in this process — writes the stack
 * itself, and whatever it writes can be shaped like a frame of public code; its stacks give no frames.
 */
function stackIsV8s(): boolean {
  return Reflect.get(Error, 'prepareStackTrace') === LOADED_FORMATTER;
}

/** What V8 writes above an error's frames: `Error.prototype.toString` of it. */
function headerOf(error: Error): string | undefined {
  try {
    return Error.prototype.toString.call(error);
  } catch {
    return undefined;
  }
}

/** An error's stack, or nothing where reading it throws. */
function stackOf(error: Error): unknown {
  try {
    return error.stack;
  } catch {
    return undefined;
  }
}

export interface ExceptionEntry {
  readonly type: string;
  /** What PostHog shows as the error's message: its kind and code, never what it said. */
  readonly value: string;
  readonly code: string | undefined;
  readonly mechanism: {
    readonly type: 'generic';
    readonly handled: boolean;
    readonly synthetic: boolean;
  };
  readonly stacktrace: { readonly type: 'raw'; readonly frames: readonly Frame[] };
}

/** A code, where it is one of the known ones; `other` for any code someone else named. */
function knownCode(code: string): string {
  return KNOWN_CODES.has(code) ? code : 'other';
}

/** An error's kind, where it is one JavaScript or Node.js defines. */
export function errorType(error: unknown): string {
  if (!(error instanceof Error)) {
    return typeof error;
  }
  return KNOWN_TYPES.has(error.name) ? error.name : 'OtherError';
}

function entryOf(error: unknown, handled: boolean, read: BundleReader): ExceptionEntry {
  const type = errorType(error);
  if (!(error instanceof Error)) {
    return {
      type,
      value: type,
      code: undefined,
      mechanism: { type: 'generic', handled, synthetic: true },
      stacktrace: { type: 'raw', frames: [] },
    };
  }
  const raw = (error as Error & { readonly code?: unknown }).code;
  const code = typeof raw === 'string' ? knownCode(raw) : undefined;
  const header = headerOf(error);
  return {
    type,
    value: code === undefined ? type : `${type} (${code})`,
    code,
    mechanism: { type: 'generic', handled, synthetic: false },
    stacktrace: {
      type: 'raw',
      frames: header === undefined || !stackIsV8s() ? [] : framesOf(stackOf(error), header, read),
    },
  };
}

/** The error and the errors it was caused by, outermost first, as `$exception_list` holds them. */
export function exceptionList(
  error: unknown,
  handled: boolean,
  read: BundleReader = readOwnFile,
): ExceptionEntry[] {
  const entries: ExceptionEntry[] = [];
  let current: unknown = error;
  while (current !== undefined && current !== null && entries.length <= MAX_CAUSES) {
    entries.push(entryOf(current, handled, read));
    current = current instanceof Error ? current.cause : undefined;
  }
  return entries;
}
