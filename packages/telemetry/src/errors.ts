import os from 'node:os';

/**
 * What of an error leaves the machine: its kind, the Node.js code it carries, and the frames of its
 * stack that are public code — upwind's own, and Next.js's and React's — and nothing else.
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

/** The packages whose frames are kept: upwind's own, and the framework it runs. */
const OWN_PACKAGES: readonly string[] = [
  'node_modules/upwind/',
  'node_modules/create-upwind/',
  'node_modules/@stayingupwind/',
];
const PUBLIC_PACKAGES: readonly string[] = [
  ...OWN_PACKAGES,
  'node_modules/next/',
  'node_modules/react/',
  'node_modules/react-dom/',
];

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

/** Where a frame's file is, if it is one that may be named: a public package's path, or Node.js's. */
function publicFile(
  location: string,
): { readonly filename: string; readonly inApp: boolean } | undefined {
  const file = location.startsWith('file://') ? location.slice('file://'.length) : location;
  if (file.startsWith('node:')) {
    return { filename: file, inApp: false };
  }
  const normalized = file.replaceAll('\\', '/');
  const at = normalized.lastIndexOf(NODE_MODULES);
  if (at === -1) {
    return undefined;
  }
  const published = normalized.slice(at);
  if (PUBLIC_PACKAGES.every((prefix) => !published.startsWith(prefix))) {
    return undefined;
  }
  return {
    filename: published,
    inApp: OWN_PACKAGES.some((prefix) => published.startsWith(prefix)),
  };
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

/** `    at name (file:1:2)`, `    at file:1:2` and `    at async name (file:1:2)`, read by hand. */
function parseFrame(line: string): Frame | undefined {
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
  const file = publicFile(numbered ? parts.join(':') : body);
  if (file === undefined) {
    return undefined;
  }
  return {
    platform: 'custom',
    lang: 'javascript',
    function: functionName(name),
    filename: file.filename,
    lineno: numbered ? row : undefined,
    colno: numbered ? column : undefined,
    in_app: file.inApp,
    resolved: true,
  };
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
export function framesOf(stack: unknown, header: string): Frame[] {
  if (typeof stack !== 'string' || !stack.startsWith(`${header}\n`)) {
    return [];
  }
  const frames = stack
    .slice(header.length + 1)
    .split('\n')
    .map((line) => parseFrame(line))
    .filter((frame): frame is Frame => frame !== undefined)
    .slice(0, MAX_FRAMES);
  return frames.toReversed();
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

function entryOf(error: unknown, handled: boolean): ExceptionEntry {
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
      frames: header === undefined ? [] : framesOf(stackOf(error), header),
    },
  };
}

/** The error and the errors it was caused by, outermost first, as `$exception_list` holds them. */
export function exceptionList(error: unknown, handled: boolean): ExceptionEntry[] {
  const entries: ExceptionEntry[] = [];
  let current: unknown = error;
  while (current !== undefined && current !== null && entries.length <= MAX_CAUSES) {
    entries.push(entryOf(current, handled));
    current = current instanceof Error ? current.cause : undefined;
  }
  return entries;
}
